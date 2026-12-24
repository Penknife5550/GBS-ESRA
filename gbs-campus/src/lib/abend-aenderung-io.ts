/**
 * GBS Campus — Abende absagen, verlegen, einzelne Einheiten, Abmeldungen: Datenbank
 *
 * Der IO-Teil zu `abend-aenderung.ts` (Regeln und Texte).
 *
 * Sperren: Verlegen und Anlegen nehmen zuerst die Semesterzeile
 * (`FOR NO KEY UPDATE`, wie `legeAbendeAn`), dann die Terminzeilen
 * (`FOR UPDATE`). Eine Honorar-Abrechnung hält mit jedem Posten eine
 * Fremdschlüssel-Sperre auf ihrem Termin: Entweder sehen wir den Posten und
 * lehnen ab, oder die Abrechnung wartet auf uns und ihre Gegenprobe bemerkt die
 * Änderung (`erstelleAbrechnung`).
 */

import { Prisma } from "@prisma/client";
import {
  abrechnungsSperre,
  aenderungsMail,
  belegtText,
  eintraegeFrage,
  type MailEinheit,
  merkeBekannt,
  type MitgeteilterStand,
  offeneMitteilungen,
  type OffeneMitteilung,
  pruefeTag,
  SCHON_ERFASST,
  tagDeutsch,
  ueberschneidet,
  verschiebe,
} from "@/lib/abend-aenderung";
import { protokolliere } from "@/lib/audit";
import { TAG_MS } from "@/lib/constants";
import { berlinerTag, berlinerZeitpunkt } from "@/lib/datum";
import { prisma } from "@/lib/db";
import { alsTagText } from "@/lib/semester";
import { terminVergangen } from "@/lib/selbstbestaetigung";
import { terminZaehlt } from "@/lib/stundenplan";
import { PERSON_ZAEHLT_AKTIV, TEILNAHME_ZAEHLT } from "@/lib/teilnahme-filter";
import { TERMIN_FINDET_STATT } from "@/lib/termin-filter";

/** Fachliches Nein mit fertigem Satz; die Route antwortet mit `status`. */
export type Nein = { status: 400 | 404 | 409; meldung: string; feld?: string };
export type AenderungErgebnis = { nein: Nein } | { geaendert: number; semesterEndeNeu: string | null };

const nein = (status: Nein["status"], meldung: string, feld?: string): { nein: Nein } => ({ nein: { status, meldung, feld } });

const EINHEIT_FEHLT = "Diesen Abend gibt es nicht mehr. Bitte laden Sie die Seite neu.";

type Tx = Prisma.TransactionClient;

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

async function sperreSemester(tx: Tx, semesterId: string): Promise<{ start: string; ende: string } | null> {
  const zeilen = await tx.$queryRaw<{ start: Date; ende: Date }[]>`
    SELECT "start", "ende" FROM "semester" WHERE "id" = ${semesterId} FOR NO KEY UPDATE`;
  return zeilen[0] ? { start: alsTagText(zeilen[0].start), ende: alsTagText(zeilen[0].ende) } : null;
}

/**
 * Lädt die Einheiten eines Abends unter Zeilensperre. Alle müssen zum selben
 * Semester und zum selben Kalendertag gehören — geändert wird immer ein Abend,
 * nie eine beliebige Auswahl.
 */
async function sperreEinheiten(tx: Tx, terminIds: string[]) {
  const ids = [...new Set(terminIds)].sort();
  await tx.$queryRaw`
    SELECT "id" FROM "unterrichtstermine" WHERE "id" IN (${Prisma.join(ids)}) ORDER BY "id" FOR UPDATE`;
  const einheiten = await tx.unterrichtstermin.findMany({
    where: { id: { in: ids } },
    orderBy: { beginn: "asc" },
    select: {
      id: true,
      semesterId: true,
      beginn: true,
      ende: true,
      verlegtVon: true,
      zuletztVon: true,
      abgesagtAm: true,
      bekanntBeginn: true,
      bekanntAbgesagt: true,
      abrechnungPosten: { select: { abrechnung: { select: { status: true } } } },
      _count: { select: { anwesenheiten: true } },
    },
  });
  if (einheiten.length === 0 || einheiten.length !== ids.length) return nein(404, EINHEIT_FEHLT);
  const [erste] = einheiten;
  if (einheiten.some((e) => e.semesterId !== erste.semesterId || berlinerTag(e.beginn) !== berlinerTag(erste.beginn))) {
    return nein(400, "Bitte ändern Sie immer nur einen Abend auf einmal.");
  }
  return { einheiten };
}

/** Meldung, wenn eine der `zeiten` in eine andere stattfindende Einheit des Semesters fällt, sonst null. */
async function belegtVon(
  tx: Tx,
  semesterId: string,
  zeiten: { beginn: Date; ende: Date | null }[],
  ausser: string[],
): Promise<string | null> {
  const beginne = zeiten.map((z) => z.beginn.getTime());
  // Eine Einheit geht nie über Mitternacht — ein Tag davor und danach genügt.
  const rundum = await tx.unterrichtstermin.findMany({
    where: {
      semesterId,
      beginn: { gt: new Date(Math.min(...beginne) - TAG_MS), lt: new Date(Math.max(...beginne) + TAG_MS) },
      id: { notIn: ausser },
      ...TERMIN_FINDET_STATT,
    },
    orderBy: { beginn: "asc" },
    select: { beginn: true, ende: true, kurseinheit: { select: { fach: { select: { bezeichnung: true } } } } },
  });
  const andere = rundum.find((r) => zeiten.some((z) => ueberschneidet(r, z)));
  return andere ? belegtText({ ...andere, fach: andere.kurseinheit?.fach.bezeichnung ?? null }) : null;
}

/**
 * Neues Ende einer Einheit am selben Tag, geprüft: nach dem Beginn und nicht in
 * die nächste Einheit hinein. Das Ende ist frei von allem, was am Datum hängt
 * (Honorar, Anwesenheit); den Beginn ändert nur `verlegeAbend`.
 */
export async function pruefeEnde(tx: Tx, terminId: string, bis: string): Promise<{ nein: Nein } | { ende: Date }> {
  const termin = await tx.unterrichtstermin.findUnique({ where: { id: terminId }, select: { semesterId: true, beginn: true, abgesagtAm: true } });
  if (!termin) return nein(404, "Diesen Termin gibt es nicht.");
  const ende = berlinerZeitpunkt(berlinerTag(termin.beginn), bis);
  if (!ende || ende <= termin.beginn) return nein(400, "Das Ende muss nach dem Beginn liegen.", "bis");
  const belegt = termin.abgesagtAm ? null : await belegtVon(tx, termin.semesterId, [{ beginn: termin.beginn, ende }], [terminId]);
  return belegt ? nein(409, belegt, "bis") : { ende };
}

/** Gibt es jemanden, dem man eine Änderung mitteilen müsste? Beim Planen eines leeren Semesters nicht. */
async function hatTeilnehmer(tx: Tx, semesterId: string): Promise<boolean> {
  return (await tx.teilnahme.count({ where: { semesterId, ...TEILNAHME_ZAEHLT, person: PERSON_ZAEHLT_AKTIV } })) > 0;
}

const NICHTS_OFFEN = { bekanntBeginn: null, bekanntAbgesagt: false };

// ---------------------------------------------------------------------------
// Absagen und zurücknehmen
// ---------------------------------------------------------------------------

/**
 * Sagt einen Abend (oder einzelne seiner Einheiten) ab. Auch im Nachhinein: „Am
 * Dienstag war doch niemand da“. Schon abgesagte Einheiten behalten ihren
 * Zeitpunkt, nur der Hinweis wird ersetzt.
 */
export async function sageAbendAb(e: {
  terminIds: string[];
  hinweis: string | null;
  akteurId: string;
  headers: Headers;
}): Promise<AenderungErgebnis> {
  const ergebnis = await prisma.$transaction(async (tx) => {
    const gesperrt = await sperreEinheiten(tx, e.terminIds);
    if ("nein" in gesperrt) return gesperrt;
    for (const einheit of gesperrt.einheiten) {
      const sperre = abrechnungsSperre(einheit.abrechnungPosten?.abrechnung.status ?? null);
      if (sperre) return nein(409, sperre);
    }
    const { einheiten } = gesperrt;
    const offen = await hatTeilnehmer(tx, einheiten[0].semesterId);
    for (const x of einheiten) {
      await tx.unterrichtstermin.update({
        where: { id: x.id },
        data: {
          abgesagtAm: x.abgesagtAm ?? new Date(),
          aenderungHinweis: e.hinweis,
          ...(offen ? merkeBekannt(x, { beginn: x.beginn, abgesagt: true }) : NICHTS_OFFEN),
        },
      });
    }
    return { ids: einheiten.map((x) => x.id), tag: berlinerTag(einheiten[0].beginn) };
  });
  if ("nein" in ergebnis) return ergebnis;

  await protokolliere({
    aktion: "ABEND_ABGESAGT",
    objektTyp: "Unterrichtstermin",
    objektId: ergebnis.ids[0],
    akteurId: e.akteurId,
    // Der Hinweis ist Freitext und das Protokoll unveränderbar — hier steht nur, dass es einen gibt.
    nachher: { abend: ergebnis.tag, einheiten: ergebnis.ids.length, mitHinweis: e.hinweis !== null },
    headers: e.headers,
  });
  return { geaendert: ergebnis.ids.length, semesterEndeNeu: null };
}

/** „Findet doch statt“: Die Einheiten zählen wieder, samt schon erfasster Anwesenheit. */
export async function nimmAbsageZurueck(e: { terminIds: string[]; akteurId: string; headers: Headers }): Promise<AenderungErgebnis> {
  const ergebnis = await prisma.$transaction(async (tx) => {
    const gesperrt = await sperreEinheiten(tx, e.terminIds);
    if ("nein" in gesperrt) return gesperrt;
    const abgesagte = gesperrt.einheiten.filter((x) => x.abgesagtAm);
    if (abgesagte.length === 0) return nein(409, "Dieser Abend ist nicht abgesagt.");
    const ids = abgesagte.map((x) => x.id);
    const belegt = await belegtVon(tx, abgesagte[0].semesterId, abgesagte, ids);
    if (belegt) return nein(409, belegt);
    const offen = await hatTeilnehmer(tx, abgesagte[0].semesterId);
    for (const x of abgesagte) {
      await tx.unterrichtstermin.update({
        where: { id: x.id },
        data: {
          abgesagtAm: null,
          aenderungHinweis: null,
          ...(offen ? merkeBekannt(x, { beginn: x.beginn, abgesagt: false }) : NICHTS_OFFEN),
        },
      });
    }
    return { ids, tag: berlinerTag(abgesagte[0].beginn) };
  });
  if ("nein" in ergebnis) return ergebnis;

  await protokolliere({
    aktion: "ABEND_ABSAGE_ZURUECKGENOMMEN",
    objektTyp: "Unterrichtstermin",
    objektId: ergebnis.ids[0],
    akteurId: e.akteurId,
    nachher: { abend: ergebnis.tag, einheiten: ergebnis.ids.length },
    headers: e.headers,
  });
  return { geaendert: ergebnis.ids.length, semesterEndeNeu: null };
}

// ---------------------------------------------------------------------------
// Verlegen und nachholen
// ---------------------------------------------------------------------------

/**
 * Verlegt einen Abend auf einen anderen Tag oder eine andere Uhrzeit; ein
 * abgesagter findet damit wieder statt (nachholen). Abmeldungen galten dem alten
 * Tag: Sie bleiben bei einer neuen Uhrzeit und entfallen bei einem neuen Tag (das
 * Blatt und die E-Mail sagen es). Liegt der neue Tag nach dem Semesterende, wird
 * das Semester bis dahin verlängert (die Oberfläche kündigt es an).
 *
 * Hängt an einem abgesagten Abend schon Anwesenheit, hat ihn trotzdem niemand
 * besucht: Mit `eintraegeLoeschen` verschwinden diese Einträge, sonst wird
 * nachgefragt. An einem Abend, der stattgefunden hat, geht es nie.
 */
export async function verlegeAbend(e: {
  terminIds: string[];
  tag: string;
  beginn: string;
  hinweis: string | null;
  eintraegeLoeschen?: boolean;
  akteurId: string;
  headers: Headers;
}): Promise<AenderungErgebnis> {
  const zeitpunkt = berlinerZeitpunkt(e.tag, e.beginn);
  if (!zeitpunkt) return nein(400, "Bitte einen gültigen Tag und eine Uhrzeit angeben.", "tag");
  const semesterId = (await prisma.unterrichtstermin.findUnique({ where: { id: e.terminIds[0] }, select: { semesterId: true } }))?.semesterId;
  if (!semesterId) return nein(404, EINHEIT_FEHLT);

  const ergebnis = await prisma.$transaction(async (tx) => {
    const semester = await sperreSemester(tx, semesterId);
    if (!semester) return nein(404, EINHEIT_FEHLT);
    const gesperrt = await sperreEinheiten(tx, e.terminIds);
    if ("nein" in gesperrt) return gesperrt;
    const { einheiten } = gesperrt;
    for (const einheit of einheiten) {
      const sperre = abrechnungsSperre(einheit.abrechnungPosten?.abrechnung.status ?? null);
      if (sperre) return nein(409, sperre);
    }
    if (einheiten.some((x) => !x.abgesagtAm && x._count.anwesenheiten > 0)) return nein(409, SCHON_ERFASST);
    const eintraege = einheiten.reduce((summe, x) => summe + x._count.anwesenheiten, 0);
    if (eintraege > 0 && !e.eintraegeLoeschen) return nein(409, `${eintraegeFrage(eintraege)} Bitte bestätigen Sie das.`, "eintraege");

    const pruefung = pruefeTag(e.tag, semester);
    if ("fehler" in pruefung) return nein(400, pruefung.fehler, "tag");

    const neu = verschiebe(einheiten, zeitpunkt);
    if (neu.some((n) => berlinerTag(n.beginn) !== e.tag)) return nein(400, "Bitte eine frühere Uhrzeit wählen: Der Abend ginge über Mitternacht.", "beginn");
    if (neu[0].beginn.getTime() === einheiten[0].beginn.getTime()) {
      return einheiten.some((x) => x.abgesagtAm)
        ? nein(400, "Das ist der abgesagte Termin selbst. Soll der Abend dann doch stattfinden, wählen Sie „Findet doch statt“.", "tag")
        : nein(400, "Der Abend liegt schon auf diesem Termin.", "tag");
    }
    const ids = einheiten.map((x) => x.id);
    const belegt = await belegtVon(tx, semesterId, neu, ids);
    if (belegt) return nein(409, belegt, "tag");

    const offen = await hatTeilnehmer(tx, semesterId);
    // „Ich falle aus“ galt für den alten Tag; eine neue Uhrzeit am selben Tag ändert daran nichts.
    const neuerTag = berlinerTag(einheiten[0].beginn) !== e.tag;
    for (const [i, n] of neu.entries()) {
      const bekannt = merkeBekannt(einheiten[i], { beginn: n.beginn, abgesagt: false });
      await tx.unterrichtstermin.update({
        where: { id: n.id },
        data: {
          beginn: n.beginn,
          ende: n.ende,
          verlegtVon: n.verlegtVon,
          // Zurück auf den Termin, den alle kennen: Das Dazwischen hat niemand mitgeteilt bekommen.
          zuletztVon: bekannt.bekanntBeginn ? n.zuletztVon : null,
          abgesagtAm: null,
          ...(neuerTag ? { ausfallGemeldetAm: null } : {}),
          aenderungHinweis: e.hinweis,
          ...(offen ? bekannt : NICHTS_OFFEN),
        },
      });
    }
    if (eintraege > 0) await tx.anwesenheit.deleteMany({ where: { terminId: { in: ids } } });
    if (neuerTag) await tx.abendAbmeldung.deleteMany({ where: { terminId: { in: ids } } });
    if (pruefung.verlaengert) await verlaengere(tx, semesterId, e.tag);
    return {
      ids,
      eintraege,
      vorher: einheiten[0].beginn,
      nachher: neu[0].beginn,
      semesterVorher: semester.ende,
      semesterEndeNeu: pruefung.verlaengert ? e.tag : null,
    };
  });
  if ("nein" in ergebnis) return ergebnis;

  await protokolliere({
    aktion: "ABEND_VERLEGT",
    objektTyp: "Unterrichtstermin",
    objektId: ergebnis.ids[0],
    akteurId: e.akteurId,
    vorher: { beginn: ergebnis.vorher },
    nachher: {
      beginn: ergebnis.nachher,
      einheiten: ergebnis.ids.length,
      mitHinweis: e.hinweis !== null,
      ...(ergebnis.eintraege > 0 ? { geloeschteAnwesenheiten: ergebnis.eintraege } : {}),
    },
    headers: e.headers,
  });
  await protokolliereVerlaengerung(semesterId, ergebnis.semesterVorher, ergebnis.semesterEndeNeu, e);
  return { geaendert: ergebnis.ids.length, semesterEndeNeu: ergebnis.semesterEndeNeu };
}

async function verlaengere(tx: Tx, semesterId: string, tag: string) {
  await tx.semester.update({ where: { id: semesterId }, data: { ende: new Date(`${tag}T00:00:00.000Z`) } });
}

async function protokolliereVerlaengerung(
  semesterId: string,
  vorher: string,
  neu: string | null,
  e: { akteurId: string; headers: Headers },
) {
  if (!neu) return;
  await protokolliere({
    aktion: "SEMESTER_GEAENDERT",
    objektTyp: "Semester",
    objektId: semesterId,
    akteurId: e.akteurId,
    vorher: { ende: vorher },
    nachher: { ende: neu, anlass: `Abend am ${tagDeutsch(neu)}` },
    headers: e.headers,
  });
}

// ---------------------------------------------------------------------------
// Die vorbereitete E-Mail und die Erinnerung daran
// ---------------------------------------------------------------------------

const MAIL_SELECT = {
  id: true,
  beginn: true,
  ende: true,
  abgesagtAm: true,
  verlegtVon: true,
  zuletztVon: true,
  bekanntBeginn: true,
  bekanntAbgesagt: true,
  aenderungHinweis: true,
  dozentId: true,
  kurseinheit: { select: { fach: { select: { bezeichnung: true } } } },
} satisfies Prisma.UnterrichtsterminSelect;

type MailZeile = Prisma.UnterrichtsterminGetPayload<{ select: typeof MAIL_SELECT }>;

function alsMailEinheit({ kurseinheit, ...t }: MailZeile): MailEinheit & { dozentId: string | null } {
  return { ...t, fach: kurseinheit?.fach.bezeichnung ?? null };
}

/** Alle Einheiten eines Semesters, auch die abgesagten: Sie sind der Anlass, die übrigen stehen daneben. */
async function ladeMailEinheiten(semesterId: string) {
  const zeilen = await prisma.unterrichtstermin.findMany({ where: { semesterId }, orderBy: { beginn: "asc" }, select: MAIL_SELECT });
  return zeilen.map(alsMailEinheit);
}

export type AenderungsEntwurf = {
  betreff: string;
  text: string;
  /** Wer an dem Abend unterrichtet, muss es auch wissen. */
  dozentIds: string[];
  /** Geht mit dem Senden zurück an den Server und schließt die Erinnerung (`schliesseMitteilung`). */
  stand: MitgeteilterStand[];
  /** Fehlt die E-Mail noch? Nein heißt: Sie wird noch einmal geschickt. */
  offen: boolean;
};

/**
 * Betreff, Text und die betroffenen Dozenten zu einem geänderten Abend — für
 * `/verwaltung/emails/neu?abend=…`. null, wenn es nichts zu sagen gibt.
 */
export async function ladeAenderungsMail(terminId: string, absender: string, jetzt: Date): Promise<AenderungsEntwurf | null> {
  if (!UUID.test(terminId)) return null;
  const termin = await prisma.unterrichtstermin.findUnique({ where: { id: terminId }, select: { semesterId: true } });
  if (!termin) return null;
  const alle = await ladeMailEinheiten(termin.semesterId);
  const mail = aenderungsMail({ alle, terminId, absender, jetzt });
  if (!mail) return null;
  const betroffen = alle.filter((t) => mail.betroffen.includes(t.id));
  return {
    betreff: mail.betreff,
    text: mail.text,
    stand: mail.stand,
    dozentIds: [...new Set(betroffen.flatMap((t) => t.dozentId ?? []))],
    offen: betroffen.some((t) => t.bekanntBeginn !== null),
  };
}

/**
 * Absagen und Verlegungen, von denen die Teilnehmer noch nichts per E-Mail wissen —
 * über alle Semester, das nächstliegende zuerst. Für die Aufgabe auf „Heute“.
 */
export async function ladeOffeneMitteilungen(jetzt: Date): Promise<(OffeneMitteilung & { semesterId: string })[]> {
  const semester = await prisma.semester.findMany({
    where: { termine: { some: { bekanntBeginn: { not: null }, OR: [{ beginn: { gt: jetzt } }, { bekanntBeginn: { gt: jetzt } }] } } },
    orderBy: { start: "asc" },
    select: { id: true },
  });
  const je = await Promise.all(
    semester.map(async ({ id }) => offeneMitteilungen(await ladeMailEinheiten(id), jetzt).map((o) => ({ ...o, semesterId: id }))),
  );
  return je.flat();
}

/**
 * Vermerkt, dass die Teilnehmer den genannten Stand kennen. Hat ihn inzwischen
 * jemand geändert, bleibt die Erinnerung: Die E-Mail nannte dann einen alten.
 */
export async function schliesseMitteilung(tx: Tx, stand: readonly MitgeteilterStand[]): Promise<string[]> {
  const geschlossen: string[] = [];
  for (const s of stand) {
    const { count } = await tx.unterrichtstermin.updateMany({
      where: { id: s.id, beginn: new Date(s.beginn), abgesagtAm: s.abgesagt ? { not: null } : null, bekanntBeginn: { not: null } },
      data: NICHTS_OFFEN,
    });
    if (count > 0) geschlossen.push(s.id);
  }
  return geschlossen;
}

/** „Keine E-Mail nötig“: Es wissen schon alle, etwa weil es am Abend davor gesagt wurde. */
export async function mitteilungNichtNoetig(e: { stand: MitgeteilterStand[]; akteurId: string; headers: Headers }): Promise<{ geschlossen: number }> {
  const geschlossen = await prisma.$transaction((tx) => schliesseMitteilung(tx, e.stand));
  if (geschlossen.length > 0) {
    await protokolliere({
      aktion: "ABEND_MITTEILUNG_NICHT_NOETIG",
      objektTyp: "Unterrichtstermin",
      objektId: geschlossen[0],
      akteurId: e.akteurId,
      nachher: { einheiten: geschlossen.length },
      headers: e.headers,
    });
  }
  return { geschlossen: geschlossen.length };
}

/** Gehen Betreff und Text an alle, die sie angehen? Sonst wüsste es ein Teil der Teilnehmer weiter nicht. */
export async function erreichtAlleTeilnehmer(tx: Tx, terminId: string, personIds: ReadonlySet<string>): Promise<boolean> {
  const teilnahmen = await tx.teilnahme.findMany({
    where: { semester: { termine: { some: { id: terminId } } }, ...TEILNAHME_ZAEHLT, person: PERSON_ZAEHLT_AKTIV },
    select: { personId: true },
  });
  return teilnahmen.every((t) => personIds.has(t.personId));
}

// ---------------------------------------------------------------------------
// Eine einzelne Einheit anlegen
// ---------------------------------------------------------------------------

/** Legt eine Einheit an: ein zusätzlicher Abend oder eine zweite Einheit am selben Abend. */
export async function legeEinheitAn(e: {
  semesterId: string;
  tag: string;
  von: string;
  bis: string | null;
  kurseinheitId: string | null;
  dozentId: string | null;
  thema: string | null;
  akteurId: string;
  headers: Headers;
}): Promise<{ nein: Nein } | { id: string; semesterEndeNeu: string | null }> {
  const beginn = berlinerZeitpunkt(e.tag, e.von);
  if (!beginn) return nein(400, "Bitte einen gültigen Tag und eine Uhrzeit angeben.", "tag");
  const ende = e.bis ? berlinerZeitpunkt(e.tag, e.bis) : null;
  if (e.bis && (!ende || ende <= beginn)) return nein(400, "Das Ende muss nach dem Beginn liegen.", "bis");

  const ergebnis = await prisma.$transaction(async (tx) => {
    const semester = await sperreSemester(tx, e.semesterId);
    if (!semester) return nein(404, "Dieses Semester gibt es nicht.");
    const pruefung = pruefeTag(e.tag, semester);
    if ("fehler" in pruefung) return nein(400, pruefung.fehler, "tag");
    const belegt = await belegtVon(tx, e.semesterId, [{ beginn, ende }], []);
    if (belegt) return nein(409, belegt, "von");

    const angelegt = await tx.unterrichtstermin.create({
      data: {
        semesterId: e.semesterId,
        beginn,
        ende,
        kurseinheitId: e.kurseinheitId,
        dozentId: e.dozentId,
        thema: e.thema,
        reihenfolge: await tx.unterrichtstermin.count({ where: { semesterId: e.semesterId } }),
      },
      select: { id: true },
    });
    if (pruefung.verlaengert) await verlaengere(tx, e.semesterId, e.tag);
    return { id: angelegt.id, semesterVorher: semester.ende, semesterEndeNeu: pruefung.verlaengert ? e.tag : null };
  });
  if ("nein" in ergebnis) return ergebnis;

  await protokolliere({
    aktion: "STUNDENPLAN_EINHEIT_ANGELEGT",
    objektTyp: "Unterrichtstermin",
    objektId: ergebnis.id,
    akteurId: e.akteurId,
    nachher: { beginn, kurseinheitId: e.kurseinheitId, dozentId: e.dozentId },
    headers: e.headers,
  });
  await protokolliereVerlaengerung(e.semesterId, ergebnis.semesterVorher, ergebnis.semesterEndeNeu, e);
  return { id: ergebnis.id, semesterEndeNeu: ergebnis.semesterEndeNeu };
}

// ---------------------------------------------------------------------------
// „Ich kann nicht kommen“
// ---------------------------------------------------------------------------

/**
 * Meldet die Person für den ganzen Abend ab, zu dem `terminId` gehört, oder
 * nimmt das zurück (`kommt`). Betroffen sind die Einheiten dieses Tages, die noch
 * nicht begonnen haben und stattfinden.
 *
 * Bewusst ohne Protokolleintrag: Das Protokoll ist unveränderbar, die Abmeldung
 * soll aber nach einer Frist verschwinden (Aufräumlauf). Wann sie kam, steht bis
 * dahin in `erstelltAm`.
 */
export async function setzeAbmeldung(personId: string, terminId: string, kommt: boolean, jetzt: Date): Promise<AbmeldungErgebnis> {
  return aendereAbmeldung(terminId, kommt, jetzt, {
    teilnahme: (semesterId) => prisma.teilnahme.findUnique({ where: { personId_semesterId: { personId, semesterId } }, select: ABMELDE_SELECT }),
    fremd: "Dieser Abend gehört nicht zu einem Ihrer Semester.",
    abgesagt: "Dieser Abend fällt aus. Sie brauchen sich nicht abzumelden.",
    begonnen: "Der Abend hat schon begonnen. Bitte wenden Sie sich an die Schule.",
  });
}

/**
 * Dasselbe durch die Schule, wenn jemand anruft statt sich im Portal abzumelden.
 * Es entsteht dieselbe Abmeldung: Der Teilnehmer sieht sie und kann sie zurücknehmen.
 */
export async function setzeAbmeldungDurchSchule(teilnahmeId: string, terminId: string, kommt: boolean, jetzt: Date): Promise<AbmeldungErgebnis> {
  return aendereAbmeldung(terminId, kommt, jetzt, {
    teilnahme: (semesterId) =>
      prisma.teilnahme.findFirst({ where: { id: teilnahmeId, semesterId, person: PERSON_ZAEHLT_AKTIV }, select: ABMELDE_SELECT }),
    fremd: "Diese Person gehört an dem Abend nicht zum Semester.",
    abgesagt: "Dieser Abend fällt aus, eine Abmeldung ist nicht nötig.",
    begonnen: "Der Abend hat schon begonnen. Bitte erfassen Sie die Anwesenheit.",
  });
}

export type AbmeldungErgebnis = { nein: Nein } | { abgemeldet: boolean };

const ABMELDE_SELECT = { id: true, abgemeldetAm: true, dabeiAb: true } satisfies Prisma.TeilnahmeSelect;

async function aendereAbmeldung(
  terminId: string,
  kommt: boolean,
  jetzt: Date,
  wer: {
    teilnahme: (semesterId: string) => Promise<Prisma.TeilnahmeGetPayload<{ select: typeof ABMELDE_SELECT }> | null>;
    fremd: string;
    abgesagt: string;
    begonnen: string;
  },
): Promise<AbmeldungErgebnis> {
  const termin = await prisma.unterrichtstermin.findUnique({ where: { id: terminId }, select: { semesterId: true, beginn: true, abgesagtAm: true } });
  if (!termin) return nein(404, "Diesen Abend gibt es nicht.");
  if (termin.abgesagtAm) return nein(409, wer.abgesagt);

  const teilnahme = await wer.teilnahme(termin.semesterId);
  if (!teilnahme || teilnahme.abgemeldetAm || !terminZaehlt(termin.beginn, teilnahme.dabeiAb)) return nein(404, wer.fremd);

  const tag = berlinerTag(termin.beginn);
  const rundum = await prisma.unterrichtstermin.findMany({
    where: {
      semesterId: termin.semesterId,
      beginn: { gt: new Date(termin.beginn.getTime() - TAG_MS), lt: new Date(termin.beginn.getTime() + TAG_MS) },
      ...TERMIN_FINDET_STATT,
    },
    select: { id: true, beginn: true },
  });
  const offen = rundum.filter((t) => berlinerTag(t.beginn) === tag && !terminVergangen(t.beginn, jetzt)).map((t) => t.id);
  if (offen.length === 0) return nein(409, wer.begonnen);

  if (kommt) {
    await prisma.abendAbmeldung.deleteMany({ where: { teilnahmeId: teilnahme.id, terminId: { in: offen } } });
  } else {
    await prisma.abendAbmeldung.createMany({
      data: offen.map((id) => ({ terminId: id, teilnahmeId: teilnahme.id })),
      skipDuplicates: true,
    });
  }
  return { abgemeldet: !kommt };
}

/**
 * Löscht Abmeldungen und Ausfallmeldungen, deren Abend länger als `tage`
 * zurückliegt (Aufräumlauf). Eine Ausfallmeldung geht nur, wenn der Abend
 * abgesagt ist: Ohne sie zählte ein ungeklärter Abend auf einmal als gehalten
 * und ließe sich abrechnen (`TERMIN_FUERS_HONORAR`).
 */
export async function raeumeAbmeldungenAuf(tage: number, jetzt: Date): Promise<number> {
  const beginn = { lt: new Date(jetzt.getTime() - tage * TAG_MS) };
  const [teilnehmer, dozenten] = await Promise.all([
    prisma.abendAbmeldung.deleteMany({ where: { termin: { beginn } } }),
    prisma.unterrichtstermin.updateMany({
      where: { beginn, ausfallGemeldetAm: { not: null }, abgesagtAm: { not: null } },
      data: { ausfallGemeldetAm: null },
    }),
  ]);
  return teilnehmer.count + dozenten.count;
}

// ---------------------------------------------------------------------------
// Aufzeichnung durch den Dozenten
// ---------------------------------------------------------------------------

/** Der Dozent trägt den Link zur Aufzeichnung an einem eigenen, begonnenen Abend ein. */
export async function setzeAufzeichnungAlsDozent(e: {
  dozentId: string;
  terminId: string;
  link: string | null;
  jetzt: Date;
  headers: Headers;
}): Promise<{ nein: Nein } | { gespeichert: true }> {
  const termin = await prisma.unterrichtstermin.findUnique({
    where: { id: e.terminId },
    select: { dozentId: true, beginn: true, abgesagtAm: true },
  });
  // Fremd und unbekannt klingen gleich — ein Dozent soll fremde Ids nicht abfragen können.
  if (!termin || termin.dozentId !== e.dozentId) return nein(404, "Dieser Abend gehört nicht zu Ihrem Unterricht.");
  if (termin.abgesagtAm) return nein(409, "Dieser Abend ist abgesagt.");
  if (!terminVergangen(termin.beginn, e.jetzt)) return nein(409, "Dieser Abend hat noch nicht stattgefunden.");

  const { count } = await prisma.unterrichtstermin.updateMany({
    where: { id: e.terminId, dozentId: e.dozentId },
    data: { aufzeichnungLink: e.link },
  });
  if (count === 0) return nein(404, "Dieser Abend gehört nicht zu Ihrem Unterricht.");
  await protokolliere({
    aktion: "STUNDENPLAN_AUFZEICHNUNG_GEAENDERT",
    objektTyp: "Unterrichtstermin",
    objektId: e.terminId,
    akteurId: e.dozentId,
    nachher: { aufzeichnung: e.link !== null },
    headers: e.headers,
  });
  return { gespeichert: true };
}
