/**
 * GBS Campus — Honorar-Abrechnung / Auszahlung: Datenbank-Operationen
 *
 * Eine Abrechnung fasst die gehaltenen Abende eines Dozenten in einem Semester
 * zusammen und friert den Betrag je Abend ein (Posten), dazu die Fahrtkosten.
 * Der Weg: einreichen (OFFEN) → genehmigen (FREIGEGEBEN, Zahlungsbeleg mit IBAN
 * und allen Anlagen an die Finanzbuchhaltung, Archivkopie ans DMS) → als
 * ausgezahlt markieren (AUSGEZAHLT). Statt zu genehmigen kann die Schulleitung
 * zurückgeben (ZURUECKGEGEBEN).
 *
 * Eingereicht wird sie meist vom Dozenten selbst (`honorar-antrag-io.ts`); hier
 * liegt, was die Schule tut. Die Belegdarstellung steht DB-frei in
 * `honorar-abrechnung-beleg.ts`, die Regeln der Korrekturwege in
 * `honorar-korrektur.ts`, wer genehmigen darf in `genehmigungsSperre`.
 */

import { randomUUID } from "crypto";
import { prisma } from "@/lib/db";
import { protokolliere } from "@/lib/audit";
import { erzeugePdf } from "@/lib/pdf";
import { dmsAdresse, fibuAdresse } from "@/lib/mail-konfiguration-io";
import { entschluesseln } from "@/lib/encryption";
import { MAIL_VORLAGE, RECHT, ROLLE } from "@/lib/constants";
import { anlageName, genehmigungsSperre, gesamtText, type FahrtArt } from "@/lib/fahrtkosten";
import type { MailAnhang } from "@/lib/mailer";
import { versendeVorlage } from "@/lib/mail-vorlagen-io";
import { sendeAnRollen } from "@/lib/verteiler";
import { portalLink } from "@/lib/portal-link";
import { abrechnungStatusText, bauePosten, honorarBelegNr, satzFuer } from "@/lib/honorar";
import { ladeSatzZeilen } from "@/lib/honorar-io";
import { mitDmsSperre, sendeBelegAnDms } from "@/lib/dms";
import { ladeAkteurNamen } from "@/lib/personen-namen";
import { TERMIN_FUERS_HONORAR } from "@/lib/termin-filter";
import {
  baueAbrechnungBelegBloecke,
  baueAbrechnungDmsMail,
  fahrtkostenText,
  fibuWerte,
  honorarText,
  ibanGekuerzt,
  nachversandVorspann,
  NACHVERSAND_BETREFF,
  type AbrechnungBelegDaten,
} from "@/lib/honorar-abrechnung-beleg";
import {
  nachversandErgebnis,
  pruefeAbrechnungNachversand,
  type BelegAusgang,
  type BelegVersand,
  type BelegZiel,
  type KorrekturFehler,
  type NachversandErgebnis,
} from "@/lib/honorar-korrektur";
import { HonorarAbrechnungStatus, Prisma } from "@prisma/client";

/** Menschlicher Text zum Abrechnungsstatus — liegt DB-frei in honorar.ts. */
export { abrechnungStatusText };

// -----------------------------------------------------------------------------
// Überblick je Dozent (gehalten / offen / abgerechnet)
// -----------------------------------------------------------------------------

export type AbrechnungKurz = {
  id: string;
  status: HonorarAbrechnungStatus;
  summe: number;
  fahrtkostenCent: number;
  abende: number;
  erstelltVonId: string | null;
};

export type DozentZeile = {
  dozentId: string;
  name: string;
  /** Genehmigt der Dozent sonst selbst (Schulleitung)? Dann entscheidet ersatzweise die Verwaltung. */
  genehmigtSonst: boolean;
  gehalten: number; // gehaltene Abende gesamt
  offenAbende: number; // gehalten und noch nicht abgerechnet
  offenBetrag: number; // je Abend zu dem Satz, der an seinem Datum galt (satzFuer)
  abrechnungen: AbrechnungKurz[];
};

/**
 * Überblick eines Semesters: je Dozent die gehaltenen Abende, davon die noch
 * offenen (nicht abgerechneten) mit Betrag, und die bestehenden Abrechnungen mit
 * Status. So ist auf einen Blick sichtbar, was abgerechnet ist und was nicht.
 */
export async function ladeAbrechnungsUebersicht(semesterId: string): Promise<DozentZeile[]> {
  const jetzt = new Date();
  const [saetze, termine, abrechnungen] = await Promise.all([
    ladeSatzZeilen(),
    prisma.unterrichtstermin.findMany({
      where: { semesterId, dozentId: { not: null }, beginn: { lte: jetzt }, ...TERMIN_FUERS_HONORAR },
      select: { dozentId: true, beginn: true, abrechnungPosten: { select: { id: true } } },
    }),
    prisma.honorarAbrechnung.findMany({
      where: { semesterId },
      select: { id: true, dozentId: true, status: true, summe: true, fahrtkostenCent: true, erstelltVonId: true, _count: { select: { posten: true } } },
      orderBy: { eingereichtAm: "asc" },
    }),
  ]);

  const proDozent = new Map<string, { gehalten: number; offenAbende: number; offenBetrag: number }>();
  for (const t of termine) {
    if (!t.dozentId) continue;
    const e = proDozent.get(t.dozentId) ?? { gehalten: 0, offenAbende: 0, offenBetrag: 0 };
    e.gehalten += 1;
    if (!t.abrechnungPosten) {
      e.offenAbende += 1;
      e.offenBetrag += satzFuer(t.beginn, saetze);
    }
    proDozent.set(t.dozentId, e);
  }

  const abrProDozent = new Map<string, AbrechnungKurz[]>();
  for (const a of abrechnungen) {
    const liste = abrProDozent.get(a.dozentId) ?? [];
    liste.push({ id: a.id, status: a.status, summe: a.summe, fahrtkostenCent: a.fahrtkostenCent, abende: a._count.posten, erstelltVonId: a.erstelltVonId });
    abrProDozent.set(a.dozentId, liste);
  }

  const ids = [...new Set([...proDozent.keys(), ...abrechnungen.map((a) => a.dozentId)])];
  const [namen, genehmiger] = await Promise.all([ladeAkteurNamen(ids), ladeGenehmiger(ids)]);

  return ids
    .map((dozentId) => {
      const s = proDozent.get(dozentId) ?? { gehalten: 0, offenAbende: 0, offenBetrag: 0 };
      return {
        dozentId,
        name: namen.get(dozentId) ?? "—",
        genehmigtSonst: genehmiger.has(dozentId),
        gehalten: s.gehalten,
        offenAbende: s.offenAbende,
        offenBetrag: s.offenBetrag,
        abrechnungen: abrProDozent.get(dozentId) ?? [],
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, "de"));
}

/** Was auf „Heute“ zum Honorar ansteht, über alle Semester, das Älteste zuerst. */
export type HonorarAufgaben = {
  zurGenehmigung: { id: string; dozentName: string; semester: string; gesamt: string }[];
  /** Genehmigt, aber der Zahlungsbeleg kam bei der Finanzbuchhaltung nicht an. */
  belegFehlt: { id: string; dozentName: string }[];
  fibuEingerichtet: boolean;
};

export async function ladeHonorarAufgaben(betrachter: Genehmiger): Promise<HonorarAufgaben> {
  const [offen, ohneBeleg, fibu] = await Promise.all([
    prisma.honorarAbrechnung.findMany({
      where: { status: "OFFEN" },
      orderBy: { eingereichtAm: "asc" },
      select: {
        id: true,
        dozentId: true,
        erstelltVonId: true,
        summe: true,
        fahrtkostenCent: true,
        semester: { select: { bezeichnung: true } },
        dozent: { select: { vorname: true, nachname: true, ibanVerschluesselt: true } },
      },
    }),
    prisma.honorarAbrechnung.findMany({
      where: { status: "FREIGEGEBEN", fibuGesendetAm: null },
      orderBy: { freigegebenAm: "asc" },
      select: { id: true, dozent: { select: { vorname: true, nachname: true } } },
    }),
    fibuAdresse(),
  ]);
  const genehmiger = await ladeGenehmiger(offen.map((a) => a.dozentId));
  return {
    zurGenehmigung: offen
      // Ohne Bankverbindung ist der Dozent dran, nicht die Schulleitung.
      .filter(
        (a) =>
          a.dozent.ibanVerschluesselt !== null &&
          genehmigungsSperre({
            akteurId: betrachter.id,
            darfGenehmigen: betrachter.darfGenehmigen,
            darfAbrechnen: betrachter.darfAbrechnen,
            dozentId: a.dozentId,
            erstelltVonId: a.erstelltVonId,
            dozentGenehmigtSonst: genehmiger.has(a.dozentId),
          }) === null,
      )
      .map((a) => ({
        id: a.id,
        dozentName: `${a.dozent.vorname} ${a.dozent.nachname}`,
        semester: a.semester.bezeichnung,
        gesamt: gesamtText(a),
      })),
    belegFehlt: ohneBeleg.map((a) => ({ id: a.id, dozentName: `${a.dozent.vorname} ${a.dozent.nachname}` })),
    fibuEingerichtet: fibu !== null,
  };
}

// -----------------------------------------------------------------------------
// Abrechnung erstellen (Beträge einfrieren)
// -----------------------------------------------------------------------------

export type ErstellenErgebnis =
  | { ok: true; abrechnungId: string; abende: number; summe: number }
  | { ok: false; code: KorrekturFehler; meldung: string };

/** Abbruchsignal der Gegenprobe in `legeAbrechnungAn` (rollt die Transaktion zurück). */
export class ZuordnungGeaendert extends Error {}

/**
 * Legt eine Abrechnung mit ihren eingefrorenen Posten an — gemeinsam für den
 * Antrag des Dozenten und die Abrechnung durch die Verwaltung.
 *
 * Gegenprobe im selben Zug (M11): Zwischen dem Lesen der offenen Abende und
 * diesem Anlegen könnte ein Abend einem anderen Dozenten zugeordnet worden sein —
 * dann stünde er hier in der falschen Abrechnung. Ab dem Anlegen hält jeder
 * Posten eine Fremdschlüssel-Sperre auf seinem Termin; die Umhänge-Route sperrt
 * die Terminzeile (FOR UPDATE) und wartet damit auf uns. Was vorher umgehängt
 * wurde, sieht diese Zählung — ebenso einen Abend, der in der Lücke abgesagt oder
 * verlegt wurde (gleiche Sperre).
 */
export async function legeAbrechnungAn(
  tx: Prisma.TransactionClient,
  daten: Omit<Prisma.HonorarAbrechnungUncheckedCreateInput, "posten"> & { dozentId: string },
  posten: { terminId: string; datum: Date; fach: string | null; betrag: number }[],
): Promise<{ id: string }> {
  const angelegt = await tx.honorarAbrechnung.create({ data: { ...daten, posten: { create: posten } }, select: { id: true } });
  const nochZugeordnet = await tx.unterrichtstermin.count({
    where: { dozentId: daten.dozentId, ...TERMIN_FUERS_HONORAR, OR: posten.map((p) => ({ id: p.terminId, beginn: p.datum })) },
  });
  if (nochZugeordnet !== posten.length) throw new ZuordnungGeaendert();
  return angelegt;
}

/** Die beiden Konflikte beim Anlegen als Meldung; jeder andere Fehler wird weitergeworfen (500 der Route). */
export function anlegeKonflikt(fehler: unknown): { ok: false; code: "konflikt"; meldung: string } {
  if (fehler instanceof ZuordnungGeaendert) {
    return {
      ok: false,
      code: "konflikt",
      meldung: "Die Abrechnung konnte nicht angelegt werden — ein Abend wurde zwischenzeitlich geändert (anderer Dozent, abgesagt oder verlegt). Bitte neu laden.",
    };
  }
  // Nur die Unique-Verletzung auf terminId (P2002) heißt „schon abgerechnet"
  // (Konflikt, 409). Sonst würde ein echter Serverfehler als harmloses
  // fachliches Nein getarnt.
  if (fehler instanceof Prisma.PrismaClientKnownRequestError && fehler.code === "P2002") {
    return {
      ok: false,
      code: "konflikt",
      meldung: "Die Abrechnung konnte nicht angelegt werden — ein Abend wurde zwischenzeitlich schon abgerechnet. Bitte neu laden.",
    };
  }
  throw fehler;
}

/**
 * Die Verwaltung rechnet für einen Dozenten ab, der es nicht selbst beantragt
 * (etwa weil er keinen Zugang hat) — ohne Fahrtkosten. Friert alle
 * gehaltenen, noch nicht abgerechneten Abende als Posten ein (Datum, Fach und
 * der zum jeweiligen Datum geltende Satz — DB-frei in `bauePosten`). Das
 * `@@unique` auf `terminId` sichert gegen Doppel-Abrechnung auch bei parallelen
 * Aufrufen.
 *
 * `erwartet`: Abende und Summe, die die Rückfrage der Oberfläche genannt hat
 * (Stand beim Seitenaufruf). Eingefroren wird aber der Stand beim Klick —
 * beginnt dazwischen ein weiterer Abend oder wird ein Satz rückwirkend
 * genehmigt, entstünde eine Abrechnung mit anderen Zahlen als bestätigt. Dann
 * Konflikt (409) statt Anlegen.
 */
export async function erstelleAbrechnung(
  dozentId: string,
  semesterId: string,
  akteur: { id: string; darfGenehmigen: boolean },
  headers?: Headers,
  erwartet?: { abende: number; summe: number },
): Promise<ErstellenErgebnis> {
  const jetzt = new Date();
  const [saetze, offene] = await Promise.all([
    ladeSatzZeilen(),
    prisma.unterrichtstermin.findMany({
      where: { dozentId, semesterId, beginn: { lte: jetzt }, abrechnungPosten: { is: null }, ...TERMIN_FUERS_HONORAR },
      select: { id: true, beginn: true, kurseinheit: { select: { fach: { select: { bezeichnung: true } } } } },
      orderBy: { beginn: "asc" },
    }),
  ]);

  if (offene.length === 0) {
    return {
      ok: false,
      code: "eingabe",
      meldung: "Für diesen Dozenten gibt es in diesem Semester keine offenen (gehaltenen, noch nicht abgerechneten) Abende.",
    };
  }

  const { posten, summe } = bauePosten(
    offene.map((t) => ({ terminId: t.id, beginn: t.beginn, fach: t.kurseinheit?.fach.bezeichnung ?? null })),
    saetze,
  );
  if (erwartet && (posten.length !== erwartet.abende || summe !== erwartet.summe)) {
    return {
      ok: false,
      code: "konflikt",
      meldung: "Die offenen Abende haben sich seit dem Laden geändert — bitte neu laden und die Zahlen erneut prüfen.",
    };
  }

  try {
    const abrechnung = await prisma.$transaction((tx) =>
      legeAbrechnungAn(tx, { dozentId, semesterId, summe, erstelltVonId: akteur.id }, posten),
    );

    await protokolliere({
      aktion: "HONORAR_ABRECHNUNG_ERSTELLT",
      objektTyp: "HonorarAbrechnung",
      objektId: abrechnung.id,
      akteurId: akteur.id,
      nachher: { dozentId, semesterId, abende: posten.length, summe },
      headers,
    });
    // Wer selbst genehmigen darf, steht schon auf der Seite mit dem Knopf.
    if (!akteur.darfGenehmigen) await meldeAntrag(abrechnung.id, akteur.id);

    return { ok: true, abrechnungId: abrechnung.id, abende: posten.length, summe };
  } catch (fehler) {
    return anlegeKonflikt(fehler);
  }
}

/**
 * Sagt der Schulleitung, dass ein Antrag wartet. Unterrichtet sie selbst, ist für
 * ihren eigenen Antrag die Verwaltung dran (`genehmigungsSperre`) — die bekommt
 * die Mail dann mit. Wirft nie (`sendeAnRollen`).
 */
export async function meldeAntrag(abrechnungId: string, akteurId: string): Promise<{ gesendet: number; ausgeschaltet: boolean }> {
  const a = await ladeAbrechnung(abrechnungId);
  if (!a) return { gesendet: 0, ausgeschaltet: false };
  return sendeAnRollen({
    vorlageCode: MAIL_VORLAGE.HONORAR_BEANTRAGT,
    weitereRollen: a.dozentGenehmigtSonst ? [ROLLE.VERWALTUNG] : undefined,
    ohnePersonId: akteurId,
    werte: {
      dozent: nameLesbar(a.dozentName),
      semester: a.semester,
      honorar: honorarText(a),
      fahrtkosten: fahrtkostenText(a),
      gesamt: gesamtText(a),
      link: portalLink(`/verwaltung/honorar/abrechnungen/${a.id}`),
    },
  });
}

/** „Lehrreich, Daniel“ → „Daniel Lehrreich“, für den Fließtext einer Mail. */
function nameLesbar(name: string): string {
  const [nachname, vorname] = name.split(", ");
  return vorname ? `${vorname} ${nachname}` : name;
}

// -----------------------------------------------------------------------------
// Detail und Liste
// -----------------------------------------------------------------------------

export type AbrechnungPostenAnzeige = { datum: Date; fach: string | null; betrag: number };
export type BelegAnzeige = { id: string; dateiname: string; typ: string; groesse: number; geloescht: boolean };
export type FahrtAnzeige = {
  id: string;
  tag: Date;
  verkehrsmittelId: string;
  bezeichnung: string;
  art: FahrtArt;
  strecke: string | null;
  kmZehntel: number | null;
  satzCent: number | null;
  betragCent: number;
  belege: BelegAnzeige[];
};
export type AbrechnungDetail = {
  id: string;
  dozentId: string;
  dozentName: string;
  hatBankverbindung: boolean;
  semesterId: string;
  semester: string;
  status: HonorarAbrechnungStatus;
  /** Honorar in ganzen Euro, Fahrtkosten in Cent. */
  summe: number;
  fahrtkostenCent: number;
  belegNr: string | null;
  dmsGesendetAm: Date | null;
  fibuGesendetAm: Date | null;
  erstelltVonId: string | null;
  erstelltVon: string | null;
  /** Vom Dozenten selbst eingereicht (nicht von der Verwaltung angelegt). */
  selbstEingereicht: boolean;
  erstelltAm: Date;
  eingereichtAm: Date;
  zurueckgegebenVon: string | null;
  zurueckgegebenAm: Date | null;
  rueckgabeGrund: string | null;
  /** Der Dozent hat selbst das Recht zu genehmigen (siehe `genehmigungsSperre`). */
  dozentGenehmigtSonst: boolean;
  freigegebenVon: string | null;
  freigegebenAm: Date | null;
  ausgezahltVon: string | null;
  ausgezahltAm: Date | null;
  notiz: string | null;
  posten: AbrechnungPostenAnzeige[];
  fahrten: FahrtAnzeige[];
};

/** Die Spalten einer Fahrt samt Belegen — ohne den Dateiinhalt, der bis zu 5 MB groß ist. */
export const FAHRT_FELDER = {
  orderBy: { reihenfolge: "asc" },
  select: {
    id: true,
    tag: true,
    verkehrsmittelId: true,
    bezeichnung: true,
    art: true,
    strecke: true,
    kmZehntel: true,
    satzCent: true,
    betragCent: true,
    belege: {
      orderBy: [{ hochgeladenAm: "asc" }, { id: "asc" }],
      select: { id: true, dateiname: true, typ: true, groesse: true, inhaltGeloeschtAm: true },
    },
  },
} satisfies Prisma.HonorarAbrechnung$fahrtenArgs;

type FahrtZeile = Prisma.HonorarFahrtGetPayload<typeof FAHRT_FELDER>;

export function fahrtAnzeige(f: FahrtZeile): FahrtAnzeige {
  return {
    ...f,
    belege: f.belege.map(({ inhaltGeloeschtAm, ...b }) => ({ ...b, geloescht: inhaltGeloeschtAm !== null })),
  };
}

/** Wer von diesen Personen das Recht hat, Honorar zu genehmigen. */
async function ladeGenehmiger(personIds: string[]): Promise<Set<string>> {
  const rollen = await prisma.personRolle.findMany({
    where: { personId: { in: personIds }, rolle: { rechte: { some: { rechtCode: RECHT.HONORAR_GENEHMIGEN } } } },
    select: { personId: true },
  });
  return new Set(rollen.map((r) => r.personId));
}

export async function ladeAbrechnung(id: string): Promise<AbrechnungDetail | null> {
  const a = await prisma.honorarAbrechnung.findUnique({
    where: { id },
    include: {
      posten: { orderBy: { datum: "asc" }, select: { datum: true, fach: true, betrag: true } },
      fahrten: FAHRT_FELDER,
      dozent: { select: { vorname: true, nachname: true, ibanVerschluesselt: true } },
      semester: { select: { bezeichnung: true } },
    },
  });
  if (!a) return null;

  const [namen, genehmiger] = await Promise.all([
    ladeAkteurNamen([a.erstelltVonId, a.zurueckgegebenVonId, a.freigegebenVonId, a.ausgezahltVonId].filter((x): x is string => !!x)),
    ladeGenehmiger([a.dozentId]),
  ]);

  return {
    id: a.id,
    dozentId: a.dozentId,
    dozentName: `${a.dozent.nachname}, ${a.dozent.vorname}`,
    hatBankverbindung: a.dozent.ibanVerschluesselt !== null,
    semesterId: a.semesterId,
    semester: a.semester.bezeichnung,
    status: a.status,
    summe: a.summe,
    fahrtkostenCent: a.fahrtkostenCent,
    belegNr: a.belegNr,
    dmsGesendetAm: a.dmsGesendetAm,
    fibuGesendetAm: a.fibuGesendetAm,
    erstelltVonId: a.erstelltVonId,
    erstelltVon: a.erstelltVonId ? namen.get(a.erstelltVonId) ?? "—" : null,
    selbstEingereicht: a.erstelltVonId === a.dozentId,
    erstelltAm: a.erstelltAm,
    eingereichtAm: a.eingereichtAm,
    zurueckgegebenVon: a.zurueckgegebenVonId ? namen.get(a.zurueckgegebenVonId) ?? "—" : null,
    zurueckgegebenAm: a.zurueckgegebenAm,
    rueckgabeGrund: a.rueckgabeGrund,
    dozentGenehmigtSonst: genehmiger.has(a.dozentId),
    freigegebenVon: a.freigegebenVonId ? namen.get(a.freigegebenVonId) ?? "—" : null,
    freigegebenAm: a.freigegebenAm,
    ausgezahltVon: a.ausgezahltVonId ? namen.get(a.ausgezahltVonId) ?? "—" : null,
    ausgezahltAm: a.ausgezahltAm,
    notiz: a.notiz,
    posten: a.posten,
    fahrten: a.fahrten.map(fahrtAnzeige),
  };
}

// -----------------------------------------------------------------------------
// Genehmigen (Zahlungsbeleg an die Finanzbuchhaltung, Archivkopie ans DMS)
// -----------------------------------------------------------------------------

/** Wer genehmigt oder zurückgibt, mit den Rechten, auf die es dabei ankommt. */
export type Genehmiger = { id: string; darfGenehmigen: boolean; darfAbrechnen: boolean };

export type GenehmigungsErgebnis =
  | { ok: true; belegNr: string; fibu: BelegVersand; dms: BelegVersand }
  | { ok: false; code: KorrekturFehler; meldung: string };

const VERALTET =
  "Der Antrag wurde seit dem Öffnen geändert oder ist nicht mehr offen. Bitte neu laden und noch einmal prüfen.";
const FEHLT = { ok: false, code: "fehlt", meldung: "Diese Abrechnung gibt es nicht." } as const;

/** Entschlüsselt die IBAN für den Beleg, oder sagt, warum es nicht geht. */
function leseIban(verschluesselt: string | null, abrechnungId: string): { iban: string } | { ok: false; code: KorrekturFehler; meldung: string } {
  if (!verschluesselt) {
    return {
      ok: false,
      code: "konflikt",
      meldung: "Für diesen Dozenten ist keine Bankverbindung hinterlegt. Die IBAN trägt der Dozent selbst unter „Meine Daten“ ein.",
    };
  }
  try {
    return { iban: entschluesseln(verschluesselt) };
  } catch (fehler) {
    console.error("[HONORAR-ABRECHNUNG] IBAN nicht entschlüsselbar für Abrechnung", abrechnungId, fehler);
    return {
      ok: false,
      code: "server",
      meldung: "Die Bankverbindung ist nicht lesbar. Vermutlich passt der Verschlüsselungsschlüssel nicht zu den Daten.",
    };
  }
}

/** Ob diese Person über den Antrag entscheiden darf — dieselbe Regel für Genehmigen und Zurückgeben. */
async function pruefeGenehmiger(
  a: { dozentId: string; erstelltVonId: string | null },
  akteur: Genehmiger,
): Promise<{ ok: false; code: KorrekturFehler; meldung: string } | null> {
  const sperre = genehmigungsSperre({
    akteurId: akteur.id,
    darfGenehmigen: akteur.darfGenehmigen,
    darfAbrechnen: akteur.darfAbrechnen,
    dozentId: a.dozentId,
    erstelltVonId: a.erstelltVonId,
    dozentGenehmigtSonst: (await ladeGenehmiger([a.dozentId])).has(a.dozentId),
  });
  return sperre ? { ok: false, code: "recht", meldung: sperre } : null;
}

/**
 * Genehmigt einen Antrag und schickt den Zahlungsbeleg (mit IBAN im Klartext)
 * samt allen Anlagen an die Finanzbuchhaltung, dazu eine Archivkopie ans DMS. Der
 * Status wird ZUERST gesetzt (die Genehmigung ist die fachliche Tatsache) —
 * scheitert der Versand, bleibt die Abrechnung genehmigt und der Versand sichtbar
 * offen. Nachgeholt wird er über `sendeAbrechnungsBelegNach`.
 *
 * `stand` ist das `eingereichtAm`, das der Genehmiger auf der Seite gesehen hat:
 * Reicht der Dozent dazwischen eine andere Fassung ein, genehmigt niemand
 * ungesehen andere Zahlen.
 *
 * Wer genehmigt, sieht die IBAN nicht; sie wird nur für den Beleg entschlüsselt.
 */
export async function genehmigeAbrechnung(
  abrechnungId: string,
  akteur: Genehmiger,
  stand: Date,
  headers?: Headers,
): Promise<GenehmigungsErgebnis> {
  const a = await prisma.honorarAbrechnung.findUnique({
    where: { id: abrechnungId },
    select: {
      id: true,
      dozentId: true,
      erstelltVonId: true,
      status: true,
      summe: true,
      fahrtkostenCent: true,
      dozent: { select: { vorname: true, email: true, ibanVerschluesselt: true } },
      semester: { select: { bezeichnung: true } },
    },
  });
  if (!a) return FEHLT;
  const nein = await pruefeGenehmiger(a, akteur);
  if (nein) return nein;
  if (a.status !== "OFFEN") return { ok: false, code: "konflikt", meldung: VERALTET };
  const bank = leseIban(a.dozent.ibanVerschluesselt, a.id);
  if (!("iban" in bank)) return bank;

  const jetzt = new Date();
  const belegNr = honorarBelegNr("HONA", jetzt, randomUUID());

  // Atomarer Statuswechsel OFFEN -> FREIGEGEBEN: nur EIN Aufruf gewinnt. Ohne die
  // Bedingung im updateMany könnten zwei nahezu gleichzeitige Genehmigungen (zwei
  // Tabs/Retries) beide durchlaufen und die FiBu DOPPELT anweisen.
  const anspruch = await prisma.honorarAbrechnung.updateMany({
    where: { id: a.id, status: "OFFEN", eingereichtAm: stand },
    data: { status: "FREIGEGEBEN", freigegebenVonId: akteur.id, freigegebenAm: jetzt, belegNr },
  });
  if (anspruch.count === 0) return { ok: false, code: "konflikt", meldung: VERALTET };

  // `belegEnthaeltIban` ist eine Aussage ÜBER den Beleg (er trägt die IBAN), keine
  // Zustellungsbehauptung — ob er ankam, sagen `fibuGesendetAm`/`dmsGesendetAm`.
  // Die IBAN selbst steht nie im Audit (GEHEIM).
  await protokolliere({
    aktion: "HONORAR_ABRECHNUNG_FREIGEGEBEN",
    objektTyp: "HonorarAbrechnung",
    objektId: a.id,
    akteurId: akteur.id,
    nachher: { belegNr, summe: a.summe, fahrtkostenCent: a.fahrtkostenCent, belegEnthaeltIban: true },
    headers,
  });

  const fibu = await versucheVersand(a.id, bank.iban, "FIBU", false);
  // Ist das DMS dasselbe Postfach, hat die Mail an die FiBu es schon erreicht.
  const dms = await versucheVersand(a.id, bank.iban, "DMS", false);

  await versendeVorlage({
    code: MAIL_VORLAGE.HONORAR_GENEHMIGT,
    an: a.dozent.email,
    personId: a.dozentId,
    werte: {
      vorname: a.dozent.vorname,
      semester: a.semester.bezeichnung,
      gesamt: gesamtText(a),
      belegNr,
      link: portalLink("/dozent/honorar"),
    },
  });

  return { ok: true, belegNr, fibu, dms };
}

/** Der Versand direkt nach der Genehmigung: Ein Fehler nimmt sie nicht zurück. */
async function versucheVersand(abrechnungId: string, iban: string, ziel: BelegZiel, nachversand: boolean): Promise<BelegVersand> {
  try {
    const ausgang = await versendeAbrechnungsBeleg(abrechnungId, iban, ziel, nachversand);
    return ausgang === "SCHON_GESENDET" ? "GESENDET" : ausgang;
  } catch (fehler) {
    console.error("[HONORAR-ABRECHNUNG] Beleg konnte nicht erzeugt/versendet werden:", ziel, abrechnungId, fehler);
    return "FEHLGESCHLAGEN";
  }
}

// -----------------------------------------------------------------------------
// Zurückgeben
// -----------------------------------------------------------------------------

export type RueckgabeErgebnis =
  | { ok: true; mail: "GESENDET" | "NICHT_GESENDET" | "AUSGESCHALTET" }
  | { ok: false; code: KorrekturFehler; meldung: string };

/**
 * Gibt einen Antrag mit Begründung an den Antragsteller zurück. Die Begründung
 * ist Freitext und steht deshalb nicht im Protokoll (das sich nicht löschen
 * lässt), sondern am Antrag und in der Mail.
 */
export async function gibAntragZurueck(
  abrechnungId: string,
  akteur: Genehmiger,
  e: { grund: string; stand: Date },
  headers?: Headers,
): Promise<RueckgabeErgebnis> {
  const a = await prisma.honorarAbrechnung.findUnique({
    where: { id: abrechnungId },
    select: {
      id: true,
      dozentId: true,
      erstelltVonId: true,
      summe: true,
      fahrtkostenCent: true,
      semester: { select: { bezeichnung: true } },
    },
  });
  if (!a) return FEHLT;
  const nein = await pruefeGenehmiger(a, akteur);
  if (nein) return nein;

  const { count } = await prisma.honorarAbrechnung.updateMany({
    where: { id: a.id, status: "OFFEN", eingereichtAm: e.stand },
    data: { status: "ZURUECKGEGEBEN", zurueckgegebenVonId: akteur.id, zurueckgegebenAm: new Date(), rueckgabeGrund: e.grund },
  });
  if (count === 0) return { ok: false, code: "konflikt", meldung: VERALTET };

  await protokolliere({
    aktion: "HONORAR_ANTRAG_ZURUECKGEGEBEN",
    objektTyp: "HonorarAbrechnung",
    objektId: a.id,
    akteurId: akteur.id,
    nachher: { summe: a.summe, fahrtkostenCent: a.fahrtkostenCent },
    headers,
  });

  // An den, der ihn gestellt hat: den Dozenten selbst oder die Verwaltung.
  const selbst = a.erstelltVonId === null || a.erstelltVonId === a.dozentId;
  const empfaenger = await prisma.person.findUnique({
    where: { id: selbst ? a.dozentId : (a.erstelltVonId as string) },
    select: { id: true, vorname: true, email: true },
  });
  if (!empfaenger || empfaenger.id === akteur.id) return { ok: true, mail: empfaenger ? "AUSGESCHALTET" : "NICHT_GESENDET" };
  const { gesendet, ausgeschaltet } = await versendeVorlage({
    code: MAIL_VORLAGE.HONORAR_ZURUECKGEGEBEN,
    an: empfaenger.email,
    personId: empfaenger.id,
    werte: {
      vorname: empfaenger.vorname,
      semester: a.semester.bezeichnung,
      gesamt: gesamtText(a),
      grund: e.grund,
      link: portalLink(selbst ? `/dozent/honorar/antrag?antrag=${a.id}` : `/verwaltung/honorar/abrechnungen/${a.id}`),
    },
  });
  return { ok: true, mail: gesendet ? "GESENDET" : ausgeschaltet ? "AUSGESCHALTET" : "NICHT_GESENDET" };
}

// -----------------------------------------------------------------------------
// Der Zahlungsbeleg
// -----------------------------------------------------------------------------

type Anlage = { id: string; name: string; typ: string };

/**
 * Stellt die Daten des Zahlungsbelegs aus den EINGEFRORENEN Posten und Fahrten
 * zusammen, dazu die Liste der Anlagen. Nur „erzeugt am“ ist der Zeitpunkt dieses
 * Aufrufs und der Status der aktuelle. Die IBAN reicht der Aufrufer herein — sie
 * wird bewusst nicht in der Abrechnung gespeichert, beim Nachversand gilt also
 * die dann hinterlegte Bankverbindung (so steht es auch in der Mail).
 */
async function ladeBelegDaten(
  client: Prisma.TransactionClient,
  abrechnungId: string,
  iban: string,
  art: { nachversand?: BelegZiel; portalKopie?: boolean },
): Promise<{ daten: AbrechnungBelegDaten; anlagen: Anlage[]; dmsGesendetAm: Date | null; fibuGesendetAm: Date | null } | null> {
  const a = await client.honorarAbrechnung.findUnique({
    where: { id: abrechnungId },
    include: {
      posten: { orderBy: { datum: "asc" }, select: { datum: true, fach: true, betrag: true } },
      fahrten: FAHRT_FELDER,
      dozent: { select: { vorname: true, nachname: true, kontoinhaber: true } },
      semester: { select: { bezeichnung: true } },
    },
  });
  if (!a?.belegNr || (a.status !== "FREIGEGEBEN" && a.status !== "AUSGEZAHLT")) return null;
  const belegNr = a.belegNr;

  const namen = await ladeAkteurNamen([a.freigegebenVonId, a.erstelltVonId].filter((x): x is string => !!x), client);
  const nameVon = (id: string | null) => (id ? (namen.get(id) ?? null) : null);

  // Durchgezählt über alle Fahrten; eine nach der Auszahlung gelöschte Datei fehlt.
  const anlagen: Anlage[] = [];
  const fahrten = a.fahrten.map((f) => ({
    ...f,
    anlagen: f.belege
      .filter((b) => b.inhaltGeloeschtAm === null)
      .map((b) => {
        const anlage = { id: b.id, name: anlageName(belegNr, anlagen.length + 1, b.typ), typ: b.typ };
        anlagen.push(anlage);
        return anlage.name;
      }),
  }));

  return {
    anlagen,
    dmsGesendetAm: a.dmsGesendetAm,
    fibuGesendetAm: a.fibuGesendetAm,
    daten: {
      belegNr,
      erzeugtAm: new Date(),
      dozent: `${a.dozent.nachname}, ${a.dozent.vorname}`,
      semester: a.semester.bezeichnung,
      statusText: abrechnungStatusText(a.status),
      kontoinhaber: a.dozent.kontoinhaber,
      iban,
      eingereichtVon: nameVon(a.erstelltVonId),
      eingereichtAm: a.eingereichtAm,
      freigegebenVon: nameVon(a.freigegebenVonId),
      freigegebenAm: a.freigegebenAm,
      ausgezahltAm: a.ausgezahltAm,
      posten: a.posten,
      summe: a.summe,
      fahrten,
      fahrtkostenCent: a.fahrtkostenCent,
      notiz: a.notiz,
      ...art,
    },
  };
}

/**
 * Der Zahlungsbeleg zum Herunterladen im Portal, mit gekürzter IBAN — für den
 * Dozenten selbst und für die Schule. null, solange nichts genehmigt ist.
 */
export async function erzeugePortalBeleg(abrechnungId: string): Promise<{ dateiname: string; pdf: Buffer } | null> {
  const a = await prisma.honorarAbrechnung.findUnique({
    where: { id: abrechnungId },
    select: { dozent: { select: { ibanVerschluesselt: true } } },
  });
  if (!a) return null;
  const bank = leseIban(a.dozent.ibanVerschluesselt, abrechnungId);
  const beleg = await ladeBelegDaten(prisma, abrechnungId, "iban" in bank ? ibanGekuerzt(bank.iban) : "nicht mehr hinterlegt", {
    portalKopie: true,
  });
  if (!beleg) return null;
  return { dateiname: `${beleg.daten.belegNr}.pdf`, pdf: erzeugePdf(baueAbrechnungBelegBloecke(beleg.daten)) };
}

/**
 * Erzeugt den Zahlungsbeleg und schickt ihn mit allen Anlagen an die
 * Finanzbuchhaltung oder an das DMS — gemeinsamer Weg für die Genehmigung und den
 * Nachversand (M12).
 *
 * Unter der Sperre wird die Abrechnung frisch gelesen: Ist der Beleg inzwischen
 * gesendet, geht er nicht noch einmal raus (keine doppelte Zahlungsanweisung).
 * Nur der echte Versand setzt den Zeitpunkt — scheitert danach die
 * Sperr-Transaktion (Zeitlimit, Festhalten wirft), wird er außerhalb bedingt
 * nachgetragen und GESENDET gemeldet: FEHLGESCHLAGEN forderte zum Nachsenden auf,
 * also zu einem zweiten Zahlungsbeleg (siehe `mitDmsSperre`).
 *
 * Führen beide Ziele in dasselbe Postfach, geht nur eine Mail raus.
 */
async function versendeAbrechnungsBeleg(
  abrechnungId: string,
  iban: string,
  ziel: BelegZiel,
  nachversand: boolean,
): Promise<BelegAusgang> {
  const [fibu, dms] = await Promise.all([fibuAdresse(), dmsAdresse()]);
  const an = ziel === "FIBU" ? fibu : dms;
  if (!an) return "KEINE_ADRESSE";
  const einPostfach = fibu !== null && fibu.toLowerCase() === dms?.toLowerCase();
  // In einem gemeinsamen Postfach zählt die Zahlungsanweisung, nicht die Archivkopie.
  const alsFibu = ziel === "FIBU" || einPostfach;

  const felder: VersandFeld[] = einPostfach ? ["fibuGesendetAm", "dmsGesendetAm"] : [ziel === "FIBU" ? "fibuGesendetAm" : "dmsGesendetAm"];

  // Gesetzt, sobald der Mailserver den Beleg angenommen hat.
  let gesendetAm = null as Date | null;
  try {
    return await mitDmsSperre(`honorar-abrechnung:${abrechnungId}:${alsFibu ? "FIBU" : "DMS"}`, async (tx): Promise<BelegAusgang> => {
      const beleg = await ladeBelegDaten(tx, abrechnungId, iban, { nachversand: nachversand ? ziel : undefined });
      if (!beleg) return "FEHLGESCHLAGEN";
      if (alsFibu ? beleg.fibuGesendetAm : beleg.dmsGesendetAm) {
        if (einPostfach) await haltFest(tx, abrechnungId, ["dmsGesendetAm"], beleg.fibuGesendetAm as Date);
        return "SCHON_GESENDET";
      }

      const { daten } = beleg;
      const dateiname = `${daten.belegNr}.pdf`;
      const pdf = erzeugePdf(baueAbrechnungBelegBloecke(daten));
      const anlagen = await ladeAnlagen(tx, beleg.anlagen);

      let gesendet: boolean;
      if (alsFibu) {
        const versand = await versendeVorlage({
          code: MAIL_VORLAGE.HONORAR_FIBU,
          an,
          personId: null,
          werte: fibuWerte(daten),
          vorspann: nachversandVorspann(daten),
          betreffZusatz: nachversand ? NACHVERSAND_BETREFF : undefined,
          dateien: [{ dateiname, inhalt: pdf, typ: "application/pdf" }, ...anlagen],
        });
        gesendet = versand.gesendet;
      } else {
        gesendet = await sendeBelegAnDms(an, { ...baueAbrechnungDmsMail(daten), dateiname, pdf, anlagen });
      }
      if (!gesendet) return "FEHLGESCHLAGEN";

      gesendetAm = new Date();
      await haltFest(tx, abrechnungId, felder, gesendetAm);
      return "GESENDET";
    });
  } catch (fehler) {
    const am = gesendetAm;
    if (!am) throw fehler;
    // Der Zahlungsbeleg ist draußen, nur das Festhalten unter der Sperre scheiterte.
    console.error("[HONORAR-ABRECHNUNG] Beleg gesendet, Festhalten unter der Sperre gescheitert — wird nachgetragen:", ziel, abrechnungId, fehler);
    try {
      await haltFest(prisma, abrechnungId, felder, am);
    } catch (nachtragFehler) {
      console.error("[HONORAR-ABRECHNUNG] Versandzeitpunkt nicht nachgetragen — der Beleg ist trotzdem gesendet:", ziel, abrechnungId, nachtragFehler);
    }
    return "GESENDET";
  }
}

type VersandFeld = "fibuGesendetAm" | "dmsGesendetAm";

/** Trägt den Versandzeitpunkt ein, wo noch keiner steht. */
async function haltFest(client: Prisma.TransactionClient, id: string, felder: VersandFeld[], am: Date): Promise<void> {
  for (const feld of felder) {
    await client.honorarAbrechnung.updateMany({ where: { id, [feld]: null }, data: { [feld]: am } });
  }
}

/** Die Dateien zu den Anlagen, in deren Reihenfolge. */
async function ladeAnlagen(client: Prisma.TransactionClient, anlagen: Anlage[]): Promise<MailAnhang[]> {
  if (anlagen.length === 0) return [];
  const dateien = await client.fahrtBeleg.findMany({
    where: { id: { in: anlagen.map((a) => a.id) } },
    select: { id: true, inhalt: true },
  });
  return anlagen.map((a) => {
    const inhalt = dateien.find((d) => d.id === a.id)?.inhalt;
    // Lieber gar nicht senden als eine Zahlungsanweisung, die eine fehlende Anlage nennt.
    if (!inhalt) throw new Error(`Anlage ${a.id} hat keinen Inhalt.`);
    return { dateiname: a.name, inhalt: Buffer.from(inhalt), typ: a.typ };
  });
}

// -----------------------------------------------------------------------------
// Beleg nachsenden (M12)
// -----------------------------------------------------------------------------

/**
 * Sendet den Zahlungsbeleg einer genehmigten oder ausgezahlten Abrechnung erneut
 * an die Finanzbuchhaltung oder das DMS, wenn er dort nicht angekommen ist: aus
 * den eingefrorenen Posten, mit derselben Beleg-Nr und denselben Anlagen. Jeder
 * Versuch, der bis zum Versand kommt, steht im Audit-Log (auch ein gescheiterter).
 */
export async function sendeAbrechnungsBelegNach(
  abrechnungId: string,
  ziel: BelegZiel,
  akteurId: string,
  headers?: Headers,
): Promise<NachversandErgebnis> {
  const a = await prisma.honorarAbrechnung.findUnique({
    where: { id: abrechnungId },
    select: { status: true, belegNr: true, dmsGesendetAm: true, fibuGesendetAm: true, dozent: { select: { ibanVerschluesselt: true } } },
  });
  if (!a) return FEHLT;
  const sperre = pruefeAbrechnungNachversand(a, ziel);
  if (sperre !== null || !a.belegNr) {
    return { ok: false, code: "konflikt", meldung: sperre ?? "Diese Abrechnung hat keine Beleg-Nr." };
  }
  const bank = leseIban(a.dozent.ibanVerschluesselt, abrechnungId);
  if (!("iban" in bank)) return bank;

  let ausgang: BelegAusgang = "FEHLGESCHLAGEN";
  try {
    ausgang = await versendeAbrechnungsBeleg(abrechnungId, bank.iban, ziel, true);
  } catch (fehler) {
    console.error("[HONORAR-ABRECHNUNG] Nachversand des Belegs fehlgeschlagen:", ziel, abrechnungId, fehler);
  }

  if (ausgang === "GESENDET" || ausgang === "FEHLGESCHLAGEN") {
    await protokolliere({
      aktion: "HONORAR_ABRECHNUNG_BELEG_NACHVERSAND",
      objektTyp: "HonorarAbrechnung",
      objektId: abrechnungId,
      akteurId,
      nachher: { belegNr: a.belegNr, ziel, ausgang, belegEnthaeltIban: true },
      headers,
    });
  }

  // Fielen beide Mails aus, genügt ein Klick: Die Archivkopie geht gleich mit. Ob das
  // gelingt, steht im Verlauf; für die Auszahlung zählt nur die Finanzbuchhaltung.
  if (ziel === "FIBU" && ausgang === "GESENDET") await sendeAbrechnungsBelegNach(abrechnungId, "DMS", akteurId, headers);

  return nachversandErgebnis(a.belegNr, ausgang, ziel);
}

// -----------------------------------------------------------------------------
// Storno einer nicht genehmigten Abrechnung (M11)
// -----------------------------------------------------------------------------

export type StornoErgebnis =
  | { ok: true; abende: number; summe: number }
  | { ok: false; code: KorrekturFehler; meldung: string };

/**
 * Die Schule storniert eine Abrechnung, die nicht genehmigt ist: Sie wird
 * gelöscht, Posten und Fahrten per Cascade mit — die Abende sind danach wieder
 * offen und lassen sich neu abrechnen. Das ist der Korrekturweg, den die Sperre
 * im Stundenplan voraussetzt (Dozentenwechsel an einem abgerechneten Abend).
 *
 * Erlaubt bei selbst angelegten OFFENEN und bei zurückgegebenen. Einen Antrag, den
 * der Dozent gestellt hat und der noch wartet, löscht ihm niemand unter der Hand
 * weg: Den gibt die Schulleitung mit einer Begründung zurück. Genehmigte haben
 * ihren Zahlungsbeleg schon herausgegeben — die bleiben unangetastet. Atomar über
 * ein bedingtes deleteMany: Eine gleichzeitige Genehmigung und dieser Storno
 * können nicht beide gewinnen. Die gelöschten Posten stehen im Audit-Log (vorher).
 */
export async function storniereAbrechnung(abrechnungId: string, akteurId: string, headers?: Headers): Promise<StornoErgebnis> {
  const a = await prisma.honorarAbrechnung.findUnique({ where: { id: abrechnungId }, select: STORNO_FELDER });
  if (!a) return FEHLT;

  const geloescht = await loescheAbrechnung(abrechnungId, {
    OR: [
      { status: "ZURUECKGEGEBEN" },
      { status: "OFFEN", OR: [{ erstelltVonId: null }, { erstelltVonId: { not: a.dozentId } }] },
    ],
  });
  if (!geloescht) {
    const noch = await prisma.honorarAbrechnung.findUnique({ where: { id: abrechnungId }, select: { status: true } });
    if (!noch) return { ok: false, code: "fehlt", meldung: "Diese Abrechnung gibt es nicht mehr." };
    return {
      ok: false,
      code: "konflikt",
      meldung:
        noch.status === "OFFEN"
          ? "Diesen Antrag hat der Dozent gestellt. Die Schulleitung kann ihn mit einer Begründung zurückgeben."
          : "Eine genehmigte Abrechnung lässt sich nicht mehr stornieren.",
    };
  }

  await protokolliere({
    aktion: "HONORAR_ABRECHNUNG_STORNIERT",
    objektTyp: "HonorarAbrechnung",
    objektId: abrechnungId,
    akteurId,
    vorher: stornoVorher(a),
    headers,
  });

  return { ok: true, abende: a.posten.length, summe: a.summe };
}

/** Was von einer gelöschten Abrechnung im Protokoll stehen bleibt: Zahlen, kein Freitext. */
export const STORNO_FELDER = {
  dozentId: true,
  semesterId: true,
  status: true,
  summe: true,
  fahrtkostenCent: true,
  erstelltAm: true,
  posten: { orderBy: { datum: "asc" }, select: { terminId: true, datum: true, fach: true, betrag: true } },
  fahrten: { orderBy: { reihenfolge: "asc" }, select: { tag: true, bezeichnung: true, betragCent: true } },
} satisfies Prisma.HonorarAbrechnungSelect;

export function stornoVorher(a: Prisma.HonorarAbrechnungGetPayload<{ select: typeof STORNO_FELDER }>) {
  return {
    dozentId: a.dozentId,
    semesterId: a.semesterId,
    status: a.status,
    summe: a.summe,
    fahrtkostenCent: a.fahrtkostenCent,
    erstelltAm: a.erstelltAm.toISOString(),
    posten: a.posten.map((p) => ({ terminId: p.terminId, datum: p.datum.toISOString(), fach: p.fach, betrag: p.betrag })),
    fahrten: a.fahrten.map((f) => ({ tag: f.tag.toISOString().slice(0, 10), mit: f.bezeichnung, betragCent: f.betragCent })),
  };
}

/** Löscht eine Abrechnung samt den Dateien ihrer Fahrten, wenn sie noch `bedingung` erfüllt. */
export async function loescheAbrechnung(id: string, bedingung: Prisma.HonorarAbrechnungWhereInput): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const belege = await tx.fahrtBeleg.findMany({ where: { fahrt: { abrechnungId: id } }, select: { id: true } });
    const { count } = await tx.honorarAbrechnung.deleteMany({ where: { id, ...bedingung } });
    if (count === 0) return false;
    // Mit der Fahrt fällt der Verweis weg (SetNull); erst danach lässt der Trigger das Löschen zu.
    await tx.fahrtBeleg.deleteMany({ where: { id: { in: belege.map((b) => b.id) }, fahrtId: null } });
    return true;
  });
}

// -----------------------------------------------------------------------------
// Als ausgezahlt markieren
// -----------------------------------------------------------------------------

export type AusgezahltErgebnis = { ok: true } | { ok: false; code: KorrekturFehler; meldung: string };

export async function markiereAusgezahlt(
  abrechnungId: string,
  ausgezahltAm: Date,
  akteurId: string,
  headers?: Headers,
): Promise<AusgezahltErgebnis> {
  // Atomarer Statuswechsel FREIGEGEBEN -> AUSGEZAHLT: nur EIN Aufruf gewinnt (kein
  // doppelter Audit-Eintrag/überschriebenes Datum bei parallelen Anfragen).
  const anspruch = await prisma.honorarAbrechnung.updateMany({
    where: { id: abrechnungId, status: "FREIGEGEBEN" },
    data: { status: "AUSGEZAHLT", ausgezahltVonId: akteurId, ausgezahltAm },
  });
  if (anspruch.count === 0) {
    const vorhanden = await prisma.honorarAbrechnung.findUnique({ where: { id: abrechnungId }, select: { status: true } });
    if (!vorhanden) return { ok: false, code: "fehlt", meldung: "Diese Abrechnung gibt es nicht." };
    return { ok: false, code: "konflikt", meldung: "Nur eine genehmigte Abrechnung kann als ausgezahlt markiert werden." };
  }

  await protokolliere({
    aktion: "HONORAR_ABRECHNUNG_AUSGEZAHLT",
    objektTyp: "HonorarAbrechnung",
    objektId: abrechnungId,
    akteurId,
    nachher: { ausgezahltAm: ausgezahltAm.toISOString().slice(0, 10) },
    headers,
  });

  return { ok: true };
}
