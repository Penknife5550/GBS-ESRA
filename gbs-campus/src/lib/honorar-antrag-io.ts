/**
 * GBS Campus — Der Honorar-Antrag des Dozenten: Datenbank-Operationen
 *
 * Der Dozent sieht sein Honorar und beantragt es zusammen mit den Fahrtkosten
 * selbst. Ein Antrag IST eine Honorar-Abrechnung mit `erstelltVonId = dozentId`;
 * genehmigt wird er in `honorar-abrechnung-io.ts`.
 *
 * Ändern heißt neu einreichen: Die alte Fassung wird gelöscht und in derselben
 * Transaktion mit derselben Id neu angelegt. So bleiben Posten und Fahrten
 * unveränderlich (Trigger), und Links auf den Antrag gelten weiter. Welche
 * Fassung jemand gesehen hat, sagt `eingereichtAm`.
 *
 * Geprüft und gerechnet wird in `fahrtkosten.ts` (DB-frei), dieselbe Rechnung
 * steht im Formular.
 */

import { randomUUID } from "crypto";
import type { HonorarAbrechnungStatus, Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { protokolliere } from "@/lib/audit";
import { berlinerTag } from "@/lib/datum";
import { satzFuer } from "@/lib/honorar";
import { ladeSatzZeilen } from "@/lib/honorar-io";
import { ladeVerkehrsmittel } from "@/lib/verkehrsmittel-io";
import { TERMIN_FINDET_STATT, TERMIN_FUERS_HONORAR } from "@/lib/termin-filter";
import type { KorrekturFehler } from "@/lib/honorar-korrektur";
import {
  pruefeAntrag,
  type AntragsTag,
  type FahrtEingabe,
  type TagEingabe,
  type VerkehrsmittelZeile,
} from "@/lib/fahrtkosten";
import {
  anlegeKonflikt,
  FAHRT_FELDER,
  fahrtAnzeige,
  legeAbrechnungAn,
  loescheAbrechnung,
  meldeAntrag,
  STORNO_FELDER,
  stornoVorher,
  type AbrechnungPostenAnzeige,
  type BelegAnzeige,
  type FahrtAnzeige,
} from "@/lib/honorar-abrechnung-io";

/** Der Antrag gehört dem Dozenten, wenn er ihn selbst gestellt hat; ändern lässt er sich bis zur Genehmigung. */
const EIGENER_ANTRAG = (dozentId: string) =>
  ({ dozentId, erstelltVonId: dozentId, status: { in: ["OFFEN", "ZURUECKGEGEBEN"] } }) satisfies Prisma.HonorarAbrechnungWhereInput;

// -----------------------------------------------------------------------------
// Was lässt sich beantragen?
// -----------------------------------------------------------------------------

/**
 * Die Unterrichtstage eines Dozenten im Semester, soweit an ihnen noch etwas zu
 * beantragen ist: nicht abgerechnete Einheiten oder noch keine Fahrtkosten.
 * Was in `antragId` steht, zählt als offen — so lässt sich ein Antrag ändern.
 */
async function ladeAntragsTage(
  client: Prisma.TransactionClient,
  e: { dozentId: string; semesterId: string; antragId: string | null; jetzt: Date },
): Promise<AntragsTag[]> {
  const [saetze, termine, andereFahrten] = await Promise.all([
    ladeSatzZeilen(client),
    client.unterrichtstermin.findMany({
      where: { dozentId: e.dozentId, semesterId: e.semesterId, beginn: { lte: e.jetzt }, ...TERMIN_FUERS_HONORAR },
      select: {
        id: true,
        beginn: true,
        kurseinheit: { select: { fach: { select: { bezeichnung: true } } } },
        abrechnungPosten: { select: { abrechnungId: true } },
      },
      orderBy: { beginn: "asc" },
    }),
    // Über alle Semester: Ein Tag ist ein Tag.
    client.honorarFahrt.findMany({
      where: { abrechnung: { dozentId: e.dozentId }, abrechnungId: e.antragId ? { not: e.antragId } : undefined },
      select: { tag: true },
      distinct: ["tag"],
    }),
  ]);

  const beantragt = new Set(andereFahrten.map((f) => f.tag.toISOString().slice(0, 10)));
  const tage = new Map<string, AntragsTag>();
  for (const t of termine) {
    const schluessel = berlinerTag(t.beginn);
    const tag = tage.get(schluessel) ?? { tag: schluessel, einheiten: [], fahrtSchonBeantragt: beantragt.has(schluessel) };
    if (!t.abrechnungPosten || t.abrechnungPosten.abrechnungId === e.antragId) {
      tag.einheiten.push({
        terminId: t.id,
        beginn: t.beginn.toISOString(),
        fach: t.kurseinheit?.fach.bezeichnung ?? null,
        betrag: satzFuer(t.beginn, saetze),
      });
    }
    tage.set(schluessel, tag);
  }
  return [...tage.values()].filter((t) => t.einheiten.length > 0 || !t.fahrtSchonBeantragt);
}

/** Eine Fahrt, wie das Formular sie vorbelegt: Eingaben und die schon hochgeladenen Belege. */
export type FahrtEntwurf = Omit<FahrtEingabe, "belegIds"> & { belege: BelegAnzeige[] };

export type AntragsFormular = {
  semester: { id: string; bezeichnung: string };
  hatBankverbindung: boolean;
  tage: AntragsTag[];
  verkehrsmittel: VerkehrsmittelZeile[];
  /** Wie der Dozent zuletzt gefahren ist — Vorschlag für alle Abende. */
  letzteFahrt: { verkehrsmittelId: string; kmZehntel: number | null; strecke: string | null } | null;
  /** Gesetzt, wenn ein bestehender Antrag geändert wird. */
  antrag: {
    id: string;
    stand: string;
    status: HonorarAbrechnungStatus;
    rueckgabeGrund: string | null;
    bemerkung: string | null;
    tage: { tag: string; honorar: boolean; fahrten: FahrtEntwurf[] }[];
  } | null;
};

/** Alles für das Antragsformular. null: Semester oder Antrag gibt es für diesen Dozenten nicht. */
export async function ladeAntragsFormular(e: {
  dozentId: string;
  semesterId?: string;
  antragId?: string;
}): Promise<AntragsFormular | null> {
  const antrag = e.antragId
    ? await prisma.honorarAbrechnung.findFirst({
        where: { id: e.antragId, ...EIGENER_ANTRAG(e.dozentId) },
        select: {
          id: true,
          semesterId: true,
          status: true,
          eingereichtAm: true,
          rueckgabeGrund: true,
          notiz: true,
          posten: { select: { datum: true } },
          fahrten: FAHRT_FELDER,
        },
      })
    : null;
  if (e.antragId && !antrag) return null;
  const semesterId = antrag?.semesterId ?? e.semesterId;
  if (!semesterId) return null;

  const [semester, person, tage, verkehrsmittel, letzte] = await Promise.all([
    prisma.semester.findUnique({ where: { id: semesterId }, select: { id: true, bezeichnung: true } }),
    prisma.person.findUnique({ where: { id: e.dozentId }, select: { ibanVerschluesselt: true } }),
    ladeAntragsTage(prisma, { dozentId: e.dozentId, semesterId, antragId: antrag?.id ?? null, jetzt: new Date() }),
    ladeVerkehrsmittel(),
    prisma.honorarFahrt.findFirst({
      where: { abrechnung: { dozentId: e.dozentId }, verkehrsmittel: { aktiv: true } },
      orderBy: [{ tag: "desc" }, { reihenfolge: "asc" }],
      select: { verkehrsmittelId: true, kmZehntel: true, strecke: true },
    }),
  ]);
  if (!semester || !person) return null;

  return {
    semester,
    hatBankverbindung: person.ibanVerschluesselt !== null,
    tage,
    // Ein abgeschaltetes Verkehrsmittel steht nicht mehr zur Wahl, auch nicht beim Ändern.
    verkehrsmittel: verkehrsmittel.filter((v) => v.aktiv),
    letzteFahrt: letzte,
    antrag: antrag && {
      id: antrag.id,
      stand: antrag.eingereichtAm.toISOString(),
      status: antrag.status,
      rueckgabeGrund: antrag.rueckgabeGrund,
      bemerkung: antrag.notiz,
      tage: entwurfAusAntrag(antrag.posten, antrag.fahrten.map(fahrtAnzeige)),
    },
  };
}

function entwurfAusAntrag(posten: { datum: Date }[], fahrten: FahrtAnzeige[]): NonNullable<AntragsFormular["antrag"]>["tage"] {
  const tage = new Map<string, { tag: string; honorar: boolean; fahrten: FahrtEntwurf[] }>();
  const hole = (tag: string) => {
    const eintrag = tage.get(tag) ?? { tag, honorar: false, fahrten: [] };
    tage.set(tag, eintrag);
    return eintrag;
  };
  for (const p of posten) hole(berlinerTag(p.datum)).honorar = true;
  for (const f of fahrten) {
    hole(f.tag.toISOString().slice(0, 10)).fahrten.push({
      verkehrsmittelId: f.verkehrsmittelId,
      strecke: f.strecke,
      kmZehntel: f.kmZehntel,
      betragCent: f.art === "BELEG" ? f.betragCent : null,
      belege: f.belege,
    });
  }
  return [...tage.values()];
}

// -----------------------------------------------------------------------------
// Einreichen, neu einreichen, zurückziehen
// -----------------------------------------------------------------------------

export type EinreichErgebnis =
  | { ok: true; id: string; abende: number; summe: number; fahrtkostenCent: number }
  | { ok: false; code: KorrekturFehler; meldung: string; tag?: string };

/** Fachliches Nein mitten in der Transaktion: rollt zurück und kommt als Ergebnis heraus. */
class Abbruch extends Error {
  constructor(readonly ergebnis: Extract<EinreichErgebnis, { ok: false }>) {
    super(ergebnis.meldung);
  }
}

const ANTRAG_WEG =
  "Dieser Antrag lässt sich nicht mehr ändern. Vielleicht ist er inzwischen genehmigt. Bitte neu laden.";

/**
 * Reicht einen Antrag ein — neu, oder als geänderte Fassung von `antragId`.
 *
 * Unter einer Sperre je Dozent: Zwei gleichzeitige Anträge (Doppelklick, zwei
 * Fenster) könnten sonst für denselben Tag zweimal Fahrtkosten bekommen; für das
 * Honorar verhindert das schon der Unique-Schlüssel auf dem Termin.
 *
 * `erwartet` sind die Summen, die der Dozent beim Absenden gesehen hat. Weicht
 * die Rechnung ab (neuer Satz, Abend geändert), entsteht kein Antrag über
 * Zahlen, die er nicht kennt.
 */
export async function reicheAntragEin(
  e: {
    dozentId: string;
    semesterId: string;
    antragId: string | null;
    stand: Date | null;
    tage: TagEingabe[];
    bemerkung: string | null;
    erwartet: { summe: number; fahrtkostenCent: number };
  },
  headers?: Headers,
): Promise<EinreichErgebnis> {
  const jetzt = new Date();
  let angelegt: { id: string; abende: number; summe: number; fahrtkostenCent: number; fahrten: number; belege: number };
  try {
    angelegt = await prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`honorar-antrag:${e.dozentId}`}, 0))`;

        const person = await tx.person.findUnique({ where: { id: e.dozentId }, select: { ibanVerschluesselt: true } });
        if (!person?.ibanVerschluesselt) {
          throw new Abbruch({
            ok: false,
            code: "konflikt",
            meldung: "Bitte tragen Sie zuerst unter „Meine Daten“ Ihre Bankverbindung ein. Ohne sie kann niemand überweisen.",
          });
        }

        const alt = e.antragId
          ? await tx.honorarAbrechnung.findFirst({
              where: { id: e.antragId, semesterId: e.semesterId, ...EIGENER_ANTRAG(e.dozentId) },
              select: { erstelltAm: true },
            })
          : null;
        if (e.antragId && !alt) throw new Abbruch({ ok: false, code: "konflikt", meldung: ANTRAG_WEG });

        const [tage, verkehrsmittel, belege] = await Promise.all([
          ladeAntragsTage(tx, { dozentId: e.dozentId, semesterId: e.semesterId, antragId: e.antragId, jetzt }),
          ladeVerkehrsmittel(tx),
          tx.fahrtBeleg.findMany({
            where: {
              dozentId: e.dozentId,
              inhaltGeloeschtAm: null,
              OR: [{ fahrtId: null }, ...(e.antragId ? [{ fahrt: { abrechnungId: e.antragId } }] : [])],
            },
            select: { id: true, groesse: true },
          }),
        ]);

        const geprueft = pruefeAntrag(e.tage, { tage, verkehrsmittel, belege });
        if (!geprueft.ok) throw new Abbruch({ ok: false, code: geprueft.art, meldung: geprueft.meldung, tag: geprueft.tag });
        if (geprueft.summe !== e.erwartet.summe || geprueft.fahrtkostenCent !== e.erwartet.fahrtkostenCent) {
          throw new Abbruch({
            ok: false,
            code: "konflikt",
            meldung: "Der Betrag hat sich seit dem Öffnen geändert (neuer Satz oder geänderter Abend). Bitte die Seite neu laden und noch einmal prüfen.",
          });
        }

        if (e.antragId) {
          // Bedingt auf die Fassung, die der Dozent vor sich hatte: Eine
          // Genehmigung im selben Moment gewinnt, dann ist hier nichts zu löschen.
          const { count } = await tx.honorarAbrechnung.deleteMany({
            where: { id: e.antragId, eingereichtAm: e.stand ?? undefined, ...EIGENER_ANTRAG(e.dozentId) },
          });
          if (count === 0) throw new Abbruch({ ok: false, code: "konflikt", meldung: ANTRAG_WEG });
        }

        const einheiten = new Map(tage.flatMap((t) => t.einheiten).map((x) => [x.terminId, x]));
        const { id } = await legeAbrechnungAn(
          tx,
          {
            id: e.antragId ?? undefined,
            dozentId: e.dozentId,
            semesterId: e.semesterId,
            summe: geprueft.summe,
            fahrtkostenCent: geprueft.fahrtkostenCent,
            erstelltVonId: e.dozentId,
            erstelltAm: alt?.erstelltAm,
            eingereichtAm: jetzt,
            notiz: e.bemerkung,
          },
          geprueft.terminIds.flatMap((terminId) => {
            const x = einheiten.get(terminId);
            return x ? [{ terminId, datum: new Date(x.beginn), fach: x.fach, betrag: x.betrag }] : [];
          }),
        );

        const fahrten = geprueft.fahrten.map((f) => ({ ...f, id: randomUUID() }));
        await tx.honorarFahrt.createMany({
          data: fahrten.map(({ belegIds: _belege, tag, ...f }, i) => ({ ...f, abrechnungId: id, tag: new Date(tag), reihenfolge: i })),
        });
        for (const f of fahrten) {
          if (f.belegIds.length === 0) continue;
          const { count } = await tx.fahrtBeleg.updateMany({
            where: { id: { in: f.belegIds }, dozentId: e.dozentId, fahrtId: null },
            data: { fahrtId: f.id },
          });
          if (count !== f.belegIds.length) {
            throw new Abbruch({ ok: false, code: "konflikt", meldung: "Ein Beleg ist nicht mehr da. Bitte noch einmal hochladen." });
          }
        }
        return {
          id,
          abende: geprueft.abende,
          summe: geprueft.summe,
          fahrtkostenCent: geprueft.fahrtkostenCent,
          fahrten: fahrten.length,
          belege: fahrten.reduce((n, f) => n + f.belegIds.length, 0),
        };
      },
      { timeout: 20_000 },
    );
  } catch (fehler) {
    if (fehler instanceof Abbruch) return fehler.ergebnis;
    return anlegeKonflikt(fehler);
  }

  const { id, ...zahlen } = angelegt;
  // Strecke und Bemerkung sind Freitext und bleiben draußen: Das Protokoll lässt sich nicht löschen.
  await protokolliere({
    aktion: "HONORAR_ANTRAG_EINGEREICHT",
    objektTyp: "HonorarAbrechnung",
    objektId: id,
    akteurId: e.dozentId,
    nachher: { semesterId: e.semesterId, ...zahlen, erneut: e.antragId !== null },
    headers,
  });
  await meldeAntrag(id, e.dozentId);
  return { ok: true, id, abende: angelegt.abende, summe: angelegt.summe, fahrtkostenCent: angelegt.fahrtkostenCent };
}

/** Der Dozent zieht seinen Antrag zurück: Antrag und Belege sind weg, die Abende wieder offen. */
export async function zieheAntragZurueck(
  e: { dozentId: string; antragId: string },
  headers?: Headers,
): Promise<{ ok: true } | { ok: false; code: KorrekturFehler; meldung: string }> {
  const wo = { id: e.antragId, ...EIGENER_ANTRAG(e.dozentId) };
  const vorher = await prisma.honorarAbrechnung.findFirst({ where: wo, select: STORNO_FELDER });
  if (!vorher || !(await loescheAbrechnung(e.antragId, wo))) {
    return { ok: false, code: "konflikt", meldung: "Dieser Antrag lässt sich nicht mehr zurückziehen. Bitte neu laden." };
  }
  await protokolliere({
    aktion: "HONORAR_ANTRAG_ZURUECKGEZOGEN",
    objektTyp: "HonorarAbrechnung",
    objektId: e.antragId,
    akteurId: e.dozentId,
    vorher: stornoVorher(vorher),
    headers,
  });
  return { ok: true };
}

// -----------------------------------------------------------------------------
// Mein Honorar
// -----------------------------------------------------------------------------

export type MeinAntrag = {
  id: string;
  semester: string;
  status: HonorarAbrechnungStatus;
  summe: number;
  fahrtkostenCent: number;
  eingereichtAm: Date;
  freigegebenAm: Date | null;
  ausgezahltAm: Date | null;
  fibuGesendetAm: Date | null;
  belegNr: string | null;
  rueckgabeGrund: string | null;
  bemerkung: string | null;
  /** Selbst gestellt (dann änderbar) oder von der Verwaltung angelegt. */
  selbst: boolean;
  posten: AbrechnungPostenAnzeige[];
  fahrten: FahrtAnzeige[];
};

export type OffenesHonorar = {
  semesterId: string;
  semester: string;
  einheiten: { terminId: string; beginn: Date; fach: string | null; betrag: number }[];
  /** Tage, an denen das Honorar schon beantragt ist, Fahrtkosten aber nicht. */
  fahrtNachreichbar: number;
};

export type MeinHonorar = {
  hatBankverbindung: boolean;
  offen: OffenesHonorar[];
  /** Tage, an denen er sich abgemeldet hat und die Schule noch nicht geklärt hat, wer unterrichtet hat. */
  ungeklaert: Date[];
  antraege: MeinAntrag[];
};

/** Alles, was ein Dozent über sein Honorar sieht: noch nicht beantragte Abende und seine Anträge. */
export async function ladeMeinHonorar(dozentId: string): Promise<MeinHonorar> {
  const jetzt = new Date();
  const [person, saetze, termine, ungeklaert, antraege] = await Promise.all([
    prisma.person.findUnique({ where: { id: dozentId }, select: { ibanVerschluesselt: true } }),
    ladeSatzZeilen(),
    prisma.unterrichtstermin.findMany({
      where: { dozentId, beginn: { lte: jetzt }, ...TERMIN_FUERS_HONORAR },
      select: {
        id: true,
        beginn: true,
        semester: { select: { id: true, bezeichnung: true } },
        kurseinheit: { select: { fach: { select: { bezeichnung: true } } } },
        abrechnungPosten: { select: { id: true } },
      },
      orderBy: { beginn: "asc" },
    }),
    prisma.unterrichtstermin.findMany({
      where: { dozentId, beginn: { lte: jetzt }, ...TERMIN_FINDET_STATT, ausfallGemeldetAm: { not: null } },
      select: { beginn: true },
      orderBy: { beginn: "asc" },
    }),
    prisma.honorarAbrechnung.findMany({
      where: { dozentId },
      orderBy: { eingereichtAm: "desc" },
      include: {
        semester: { select: { bezeichnung: true } },
        posten: { orderBy: { datum: "asc" }, select: { datum: true, fach: true, betrag: true } },
        fahrten: FAHRT_FELDER,
      },
    }),
  ]);

  const mitFahrt = new Set(antraege.flatMap((a) => a.fahrten.map((f) => f.tag.toISOString().slice(0, 10))));
  const semester = new Map<string, OffenesHonorar & { nachreichTage: Set<string> }>();
  for (const t of termine) {
    const s = semester.get(t.semester.id) ?? {
      semesterId: t.semester.id,
      semester: t.semester.bezeichnung,
      einheiten: [],
      fahrtNachreichbar: 0,
      nachreichTage: new Set<string>(),
    };
    semester.set(t.semester.id, s);
    const tag = berlinerTag(t.beginn);
    if (t.abrechnungPosten) {
      if (!mitFahrt.has(tag)) s.nachreichTage.add(tag);
    } else {
      s.einheiten.push({ terminId: t.id, beginn: t.beginn, fach: t.kurseinheit?.fach.bezeichnung ?? null, betrag: satzFuer(t.beginn, saetze) });
    }
  }

  return {
    hatBankverbindung: person?.ibanVerschluesselt != null,
    offen: [...semester.values()]
      .map(({ nachreichTage, ...s }) => ({ ...s, fahrtNachreichbar: nachreichTage.size }))
      .reverse(),
    ungeklaert: [...new Map(ungeklaert.map((t) => [berlinerTag(t.beginn), t.beginn])).values()],
    antraege: antraege.map((a) => ({
      id: a.id,
      semester: a.semester.bezeichnung,
      status: a.status,
      summe: a.summe,
      fahrtkostenCent: a.fahrtkostenCent,
      eingereichtAm: a.eingereichtAm,
      freigegebenAm: a.freigegebenAm,
      ausgezahltAm: a.ausgezahltAm,
      fibuGesendetAm: a.fibuGesendetAm,
      belegNr: a.belegNr,
      rueckgabeGrund: a.rueckgabeGrund,
      bemerkung: a.notiz,
      selbst: a.erstelltVonId === dozentId,
      posten: a.posten,
      fahrten: a.fahrten.map(fahrtAnzeige),
    })),
  };
}
