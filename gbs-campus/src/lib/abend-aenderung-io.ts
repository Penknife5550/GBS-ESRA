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
  type MailEinheit,
  pruefeTag,
  SCHON_ERFASST,
  tagDeutsch,
  verschiebe,
} from "@/lib/abend-aenderung";
import { protokolliere } from "@/lib/audit";
import { TAG_MS } from "@/lib/constants";
import { berlinerTag, berlinerZeitpunkt } from "@/lib/datum";
import { prisma } from "@/lib/db";
import { alsTagText } from "@/lib/semester";
import { terminVergangen } from "@/lib/selbstbestaetigung";
import { terminZaehlt } from "@/lib/stundenplan";
import { TERMIN_FINDET_STATT } from "@/lib/termin-filter";

/** Fachliches Nein mit fertigem Satz; die Route antwortet mit `status`. */
export type Nein = { status: 400 | 404 | 409; meldung: string; feld?: string };
export type AenderungErgebnis = { nein: Nein } | { geaendert: number; semesterEndeNeu: string | null };

const nein = (status: Nein["status"], meldung: string, feld?: string): { nein: Nein } => ({ nein: { status, meldung, feld } });

const EINHEIT_FEHLT = "Diesen Abend gibt es nicht mehr. Bitte laden Sie die Seite neu.";
const BELEGT = "Zu dieser Zeit liegt in diesem Semester schon eine andere Einheit.";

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
      abgesagtAm: true,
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

/** Liegt zu genau dieser Zeit schon eine andere Einheit des Semesters, die stattfindet? */
async function istBelegt(tx: Tx, semesterId: string, zeiten: Date[], ausser: string[]): Promise<boolean> {
  return (
    (await tx.unterrichtstermin.count({
      where: { semesterId, beginn: { in: zeiten }, id: { notIn: ausser }, ...TERMIN_FINDET_STATT },
    })) > 0
  );
}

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
    const ids = gesperrt.einheiten.map((x) => x.id);
    await tx.unterrichtstermin.updateMany({ where: { id: { in: ids } }, data: { aenderungHinweis: e.hinweis } });
    await tx.unterrichtstermin.updateMany({ where: { id: { in: ids }, abgesagtAm: null }, data: { abgesagtAm: new Date() } });
    return { ids, tag: berlinerTag(gesperrt.einheiten[0].beginn) };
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
    if (await istBelegt(tx, abgesagte[0].semesterId, abgesagte.map((x) => x.beginn), ids)) return nein(409, BELEGT);
    await tx.unterrichtstermin.updateMany({ where: { id: { in: ids } }, data: { abgesagtAm: null, aenderungHinweis: null } });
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
 * Termin und werden gelöscht. Liegt der neue Tag nach dem Semesterende, wird das
 * Semester bis dahin verlängert (die Oberfläche kündigt es an).
 */
export async function verlegeAbend(e: {
  terminIds: string[];
  tag: string;
  beginn: string;
  hinweis: string | null;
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
    if (einheiten.some((x) => x._count.anwesenheiten > 0)) return nein(409, SCHON_ERFASST);

    const pruefung = pruefeTag(e.tag, semester);
    if ("fehler" in pruefung) return nein(400, pruefung.fehler, "tag");

    const neu = verschiebe(einheiten, zeitpunkt);
    if (neu.some((n) => berlinerTag(n.beginn) !== e.tag)) return nein(400, "Bitte eine frühere Uhrzeit wählen: Der Abend ginge über Mitternacht.", "beginn");
    const unveraendert = neu.every((n, i) => n.beginn.getTime() === einheiten[i].beginn.getTime() && !einheiten[i].abgesagtAm);
    if (unveraendert) return nein(400, "Der Abend liegt schon auf diesem Termin.", "tag");
    const ids = einheiten.map((x) => x.id);
    if (await istBelegt(tx, semesterId, neu.map((n) => n.beginn), ids)) return nein(409, BELEGT, "tag");

    for (const n of neu) {
      await tx.unterrichtstermin.update({
        where: { id: n.id },
        data: { beginn: n.beginn, ende: n.ende, verlegtVon: n.verlegtVon, abgesagtAm: null, aenderungHinweis: e.hinweis },
      });
    }
    await tx.abendAbmeldung.deleteMany({ where: { terminId: { in: ids } } });
    if (pruefung.verlaengert) await verlaengere(tx, semesterId, e.tag);
    return {
      ids,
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
    nachher: { beginn: ergebnis.nachher, einheiten: ergebnis.ids.length, mitHinweis: e.hinweis !== null },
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
// Die vorbereitete E-Mail
// ---------------------------------------------------------------------------

/**
 * Betreff, Text und die betroffenen Dozenten zu einem abgesagten oder verlegten
 * Abend — für `/verwaltung/emails/neu?abend=…`. null, wenn es nichts zu sagen gibt.
 */
export async function ladeAenderungsMail(
  terminId: string,
  absender: string,
  jetzt: Date,
): Promise<{ betreff: string; text: string; dozentIds: string[] } | null> {
  if (!UUID.test(terminId)) return null;
  const termin = await prisma.unterrichtstermin.findUnique({
    where: { id: terminId },
    select: { semesterId: true, beginn: true, abgesagtAm: true, verlegtVon: true },
  });
  if (!termin || (!termin.abgesagtAm && !termin.verlegtVon)) return null;

  const alle = await prisma.unterrichtstermin.findMany({
    // Alle Abende: Die abgesagten sind der Anlass, die übrigen stehen daneben.
    where: { semesterId: termin.semesterId },
    orderBy: { beginn: "asc" },
    select: {
      beginn: true,
      ende: true,
      verlegtVon: true,
      abgesagtAm: true,
      aenderungHinweis: true,
      dozentId: true,
      kurseinheit: { select: { fach: { select: { bezeichnung: true } } } },
    },
  });
  const tag = berlinerTag(termin.beginn);
  const amTag = alle.filter((t) => berlinerTag(t.beginn) === tag);
  const gehoertDazu = (t: (typeof alle)[number]) =>
    termin.abgesagtAm
      ? t.abgesagtAm !== null
      : t.abgesagtAm === null && t.verlegtVon !== null && berlinerTag(t.verlegtVon) === berlinerTag(termin.verlegtVon as Date);
  const form = (t: (typeof alle)[number]): MailEinheit => ({
    beginn: t.beginn,
    ende: t.ende,
    fach: t.kurseinheit?.fach.bezeichnung ?? null,
    verlegtVon: t.verlegtVon,
    abgesagt: t.abgesagtAm !== null,
    hinweis: t.aenderungHinweis,
  });
  const betroffen = amTag.filter(gehoertDazu);
  const mail = aenderungsMail({
    betroffen: betroffen.map(form),
    bleiben: amTag.filter((t) => !gehoertDazu(t) && !t.abgesagtAm).map(form),
    naechsterAbend: alle.find((t) => !t.abgesagtAm && t.beginn > jetzt && berlinerTag(t.beginn) > tag)?.beginn ?? null,
    absender,
  });
  return mail && { ...mail, dozentIds: [...new Set(betroffen.flatMap((t) => t.dozentId ?? []))] };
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
    if (await istBelegt(tx, e.semesterId, [beginn], [])) return nein(409, BELEGT, "von");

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
export async function setzeAbmeldung(personId: string, terminId: string, kommt: boolean, jetzt: Date): Promise<{ nein: Nein } | { abgemeldet: boolean }> {
  const termin = await prisma.unterrichtstermin.findUnique({ where: { id: terminId }, select: { semesterId: true, beginn: true, abgesagtAm: true } });
  if (!termin) return nein(404, "Diesen Abend gibt es nicht.");
  if (termin.abgesagtAm) return nein(409, "Dieser Abend fällt aus. Sie brauchen sich nicht abzumelden.");

  const teilnahme = await prisma.teilnahme.findUnique({
    where: { personId_semesterId: { personId, semesterId: termin.semesterId } },
    select: { id: true, abgemeldetAm: true, dabeiAb: true },
  });
  if (!teilnahme || teilnahme.abgemeldetAm || !terminZaehlt(termin.beginn, teilnahme.dabeiAb)) {
    return nein(404, "Dieser Abend gehört nicht zu einem Ihrer Semester.");
  }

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
  if (offen.length === 0) return nein(409, "Der Abend hat schon begonnen. Bitte wenden Sie sich an die Schule.");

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

/** Löscht Abmeldungen, deren Abend länger als `tage` zurückliegt (Aufräumlauf). */
export async function raeumeAbmeldungenAuf(tage: number, jetzt: Date): Promise<number> {
  const { count } = await prisma.abendAbmeldung.deleteMany({
    where: { termin: { beginn: { lt: new Date(jetzt.getTime() - tage * TAG_MS) } } },
  });
  return count;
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
