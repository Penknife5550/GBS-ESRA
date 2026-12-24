/**
 * Gegenprobe für „Der Dienstagabend“ mit Datenbank: absagen, verlegen, nachholen,
 * abmelden, Aufzeichnung — und dass ein abgesagter Abend nirgends mehr zählt.
 * Aufruf: npx tsx scripts/pruefe-abend-aenderung-db.ts
 *
 * **Dieses Skript schreibt in die Datenbank**, deshalb nur gegen eine örtliche
 * (siehe `pruefeDatenbank`). Es arbeitet in einem eigenen Semester und mit
 * eigenen Personen unter `.invalid`; beides verschwindet am Ende. Nur Leitung und
 * Dozent bleiben stehen: Sie stehen im Protokoll, das sich nicht löschen lässt.
 */

import {
  ladeAenderungsMail,
  legeEinheitAn,
  nimmAbsageZurueck,
  raeumeAbmeldungenAuf,
  sageAbendAb,
  setzeAbmeldung,
  setzeAufzeichnungAlsDozent,
  verlegeAbend,
} from "../src/lib/abend-aenderung-io";
import { anonymisierePerson } from "../src/lib/anonymisierung-io";
import { STATUS } from "../src/lib/constants";
import { berlinerTag, berlinerZeitpunkt, uhrzeit } from "../src/lib/datum";
import { prisma } from "../src/lib/db";
import { erstelleAbrechnung } from "../src/lib/honorar-abrechnung-io";
import {
  bestaetigeEigeneAnwesenheit,
  erfasseAlsDozent,
  erfasseAnwesenheit,
  ladeEigeneDozentTermine,
  ladeEigeneUnterrichtstermine,
  legeAbendeAn,
} from "../src/lib/stundenplan-io";

/** Schutzabfrage vor dem ersten Schreibzugriff — wie in pruefe-einstellungen.ts. */
function pruefeDatenbank(): void {
  const url = process.env.DATABASE_URL ?? "";
  if (!/localhost|host\.docker\.internal|127\.0\.0\.1/.test(url)) {
    console.error("DATABASE_URL fehlt oder zeigt nicht auf eine örtliche Datenbank. Dieses Skript schreibt — Abbruch.");
    process.exit(1);
  }
}

let geprueft = 0;
let fehlgeschlagen = 0;
function pruefe(bezeichnung: string, bedingung: boolean, zusatz?: unknown) {
  geprueft++;
  if (bedingung) console.log(`  ok    ${bezeichnung}`);
  else {
    fehlgeschlagen++;
    console.log(`  FEHLT ${bezeichnung}`);
    if (zusatz !== undefined) console.log("        ", JSON.stringify(zusatz));
  }
}

const CODE = "PRUEF-ABEND";
const adresse = (name: string) => `pruefskript-abend-${name}@example.invalid`;
const am = (tag: string, zeit = "19:00") => berlinerZeitpunkt(tag, zeit) as Date;
const ablehnung = (e: object) => ("nein" in e ? (e.nein as { status: number; meldung: string }) : null);

async function main() {
  pruefeDatenbank();
  const beginn = new Date();
  const headers = new Headers();

  const aufraeumen = async () => {
    await prisma.honorarAbrechnung.deleteMany({ where: { semester: { code: CODE } } });
    await prisma.semester.deleteMany({ where: { code: CODE } });
  };
  await aufraeumen();
  const teilnehmerIds: string[] = [];

  try {
    const person = (name: string, vorname: string) =>
      prisma.person.upsert({
        where: { email: adresse(name) },
        update: { statusCode: STATUS.AKTIV, vorname, nachname: "Prüfling" },
        create: { email: adresse(name), vorname, nachname: "Prüfling", statusCode: STATUS.AKTIV },
      });
    const [leitung, dozent, anna, bernd] = await Promise.all([
      person("leitung", "Lea"),
      person("dozent", "Doro"),
      person("anna", "Anna"),
      person("bernd", "Bernd"),
    ]);
    teilnehmerIds.push(anna.id, bernd.id);
    const akteur = { akteurId: leitung.id, headers };
    // Ein vergangener Herbst — so lässt sich auch abrechnen und erfassen.
    const semester = await prisma.semester.create({
      data: { code: CODE, bezeichnung: "Prüfherbst", start: new Date("2025-09-16"), ende: new Date("2025-12-02") },
    });
    const [annas, bernds] = await Promise.all(
      [anna, bernd].map((p) => prisma.teilnahme.create({ data: { personId: p.id, semesterId: semester.id, teilnahmeform: "SCHUELER" } })),
    );
    const abende = () => prisma.unterrichtstermin.findMany({ where: { semesterId: semester.id }, orderBy: { beginn: "asc" } });
    const amTag = async (tag: string) => (await abende()).filter((t) => berlinerTag(t.beginn) === tag);
    const ende = async () => (await prisma.semester.findUniqueOrThrow({ where: { id: semester.id } })).ende.toISOString().slice(0, 10);
    const jetzt = am("2025-12-20", "12:00");

    console.log("\n1. Abende anlegen");
    const erster = await legeAbendeAn({ semesterId: semester.id, anzahl: 10, bis: "21:30", ...akteur });
    // Die Ferien prüft pruefe-abend-aenderung.ts; die Liste beginnt erst mit 2026.
    pruefe("zehn Dienstagabende, 19:00 bis 21:30 Uhr", "angelegt" in erster && erster.angelegt === 10 && (await abende()).every((t) => uhrzeit(t.beginn) === "19:00" && t.ende !== null && uhrzeit(t.ende) === "21:30"), erster);
    const zweiter = await legeAbendeAn({ semesterId: semester.id, anzahl: 10, ...akteur });
    pruefe("ein zweiter Lauf legt nichts doppelt an", "angelegt" in zweiter && zweiter.angelegt === 0 && zweiter.uebersprungen === 10, zweiter);
    const ausserhalb = await legeAbendeAn({ semesterId: semester.id, tage: ["2025-12-09"], ...akteur });
    pruefe("Tage außerhalb des Semesters werden abgelehnt", "fehler" in ausserhalb && ausserhalb.fehler === "ausserhalb", ausserhalb);
    await prisma.unterrichtstermin.updateMany({ where: { semesterId: semester.id }, data: { dozentId: dozent.id } });

    console.log("\n2. Zweite Einheit am selben Abend");
    const zweite = await legeEinheitAn({ semesterId: semester.id, tag: "2025-09-23", von: "20:30", bis: "21:30", kurseinheitId: null, dozentId: null, thema: "Zweite Hälfte", ...akteur });
    pruefe("lässt sich anlegen", "id" in zweite && (await amTag("2025-09-23")).length === 2, zweite);
    const doppelt = await legeEinheitAn({ semesterId: semester.id, tag: "2025-09-23", von: "20:30", bis: null, kurseinheitId: null, dozentId: null, thema: null, ...akteur });
    pruefe("zur selben Zeit nicht noch einmal", ablehnung(doppelt)?.status === 409, doppelt);

    console.log("\n3. Absagen");
    const [a1, a2, a3, a4] = await Promise.all(["2025-09-16", "2025-09-23", "2025-09-30", "2025-10-07"].map(amTag));
    await prisma.anwesenheit.createMany({
      data: [a1, a2, a3].map((a) => ({ terminId: a[0].id, teilnahmeId: annas.id, status: "ANWESEND" as const, erfasstVonId: leitung.id })),
    });
    const quote = async (personId: string) => (await ladeEigeneUnterrichtstermine(personId, jetzt)).find((g) => g.teilnahmeId === (personId === anna.id ? annas.id : bernds.id));
    const vorher = await quote(anna.id);
    pruefe("vorher: drei von elf Einheiten", vorher?.quote.teilgenommen === 3 && vorher.quote.gesamt === 11, vorher?.quote);
    const halb = await sageAbendAb({ terminIds: [a2[1].id], hinweis: "Dozent ist verhindert.", ...akteur });
    pruefe("eine Einheit absagen lässt die andere stehen", "geaendert" in halb && halb.geaendert === 1 && (await amTag("2025-09-23"))[0].abgesagtAm === null, halb);
    const ganz = await sageAbendAb({ terminIds: a1.map((t) => t.id), hinweis: null, ...akteur });
    const nachher = await quote(anna.id);
    pruefe("der Abend zählt weder als besucht noch als gesamt", "geaendert" in ganz && nachher?.quote.teilgenommen === 2 && nachher.quote.gesamt === 9, nachher?.quote);
    pruefe("er steht nicht mehr in der Liste des Teilnehmers und des Dozenten", !nachher?.termine.some((t) => t.id === a1[0].id) && !(await ladeEigeneDozentTermine(dozent.id, jetzt)).some((g) => g.termine.some((t) => t.id === a1[0].id)));
    pruefe("der Eintrag der Anwesenheit ist noch da", (await prisma.anwesenheit.count({ where: { terminId: a1[0].id } })) === 1);
    const erfasst = await erfasseAnwesenheit({ terminId: a1[0].id, eintraege: [{ teilnahmeId: annas.id, status: "GEFEHLT" }], ...akteur });
    const selbst = await bestaetigeEigeneAnwesenheit(bernd.id, a1[0].id, "ANWESEND", headers);
    const vomDozenten = await erfasseAlsDozent({ dozentId: dozent.id, terminId: a1[0].id, eintraege: [{ teilnahmeId: annas.id, status: "GEFEHLT" }], headers });
    pruefe("niemand kann dort noch Anwesenheit eintragen", [erfasst, selbst, vomDozenten].every((e) => JSON.stringify(e).includes("abgesagt")), [erfasst, selbst, vomDozenten]);
    const zweiAbende = await sageAbendAb({ terminIds: [a3[0].id, a4[0].id], hinweis: null, ...akteur });
    pruefe("zwei verschiedene Abende auf einmal gehen nicht", ablehnung(zweiAbende)?.status === 400, zweiAbende);
    pruefe("ein unbekannter Abend auch nicht", ablehnung(await sageAbendAb({ terminIds: ["00000000-0000-4000-8000-000000000000"], hinweis: null, ...akteur }))?.status === 404);

    console.log("\n4. Zurücknehmen");
    const zurueck = await nimmAbsageZurueck({ terminIds: a1.map((t) => t.id), ...akteur });
    pruefe("die Quote ist wieder wie vorher", "geaendert" in zurueck && (await quote(anna.id))?.quote.teilgenommen === 3, zurueck);
    pruefe("ein zweites Mal gibt es nichts zurückzunehmen", ablehnung(await nimmAbsageZurueck({ terminIds: a1.map((t) => t.id), ...akteur }))?.status === 409);

    console.log("\n5. Abmelden");
    const davor = am("2025-10-07", "12:00");
    const ab = await setzeAbmeldung(bernd.id, a4[0].id, false, davor);
    const nochmal = await setzeAbmeldung(bernd.id, a4[0].id, false, davor);
    const zahl = () => prisma.abendAbmeldung.count({ where: { teilnahmeId: bernds.id } });
    pruefe("„Ich kann nicht kommen“, auch zweimal gedrückt nur einmal", "abgemeldet" in ab && ab.abgemeldet && "abgemeldet" in nochmal && (await zahl()) === 1, [ab, nochmal]);
    await setzeAbmeldung(bernd.id, a4[0].id, true, davor);
    pruefe("„Ich komme doch“ nimmt es zurück", (await zahl()) === 0);
    pruefe("nach Beginn geht es nicht mehr", ablehnung(await setzeAbmeldung(bernd.id, a4[0].id, false, am("2025-10-07", "19:05")))?.status === 409);
    pruefe("für einen fremden Abend nicht", ablehnung(await setzeAbmeldung(dozent.id, a4[0].id, false, davor))?.status === 404);
    await prisma.teilnahme.update({ where: { id: bernds.id }, data: { dabeiAb: new Date("2025-10-08") } });
    pruefe("und nicht für einen Abend, bevor man dabei war", ablehnung(await setzeAbmeldung(bernd.id, a4[0].id, false, davor))?.status === 404);
    await prisma.teilnahme.update({ where: { id: bernds.id }, data: { dabeiAb: null } });
    await setzeAbmeldung(bernd.id, a4[0].id, false, davor);
    pruefe("im Protokoll steht davon nichts", (await prisma.auditLog.count({ where: { akteurId: bernd.id, erstelltAm: { gte: beginn } } })) === 0);

    console.log("\n6. Verlegen und nachholen");
    const belegt = await verlegeAbend({ terminIds: [a4[0].id], tag: "2025-11-04", beginn: "19:00", hinweis: null, ...akteur });
    pruefe("auf einen belegten Termin geht nicht", ablehnung(belegt)?.status === 409, belegt);
    const mitEintrag = await verlegeAbend({ terminIds: [a3[0].id], tag: "2025-12-09", beginn: "19:00", hinweis: null, ...akteur });
    pruefe("ein Abend mit erfasster Anwesenheit bleibt, wo er ist", ablehnung(mitEintrag)?.status === 409, mitEintrag);
    const verlegt = await verlegeAbend({ terminIds: [a4[0].id], tag: "2025-12-09", beginn: "18:30", hinweis: "Diesmal in der Aula.", ...akteur });
    const neu = (await amTag("2025-12-09"))[0];
    pruefe("neuer Tag, neue Uhrzeit, gleiche Dauer", neu && uhrzeit(neu.beginn) === "18:30" && neu.ende !== null && uhrzeit(neu.ende) === "21:00", neu);
    pruefe("der alte Termin steht dabei", neu?.verlegtVon?.getTime() === a4[0].beginn.getTime());
    pruefe("das Semester geht jetzt bis dahin, und die Antwort sagt es", (await ende()) === "2025-12-09" && "semesterEndeNeu" in verlegt && verlegt.semesterEndeNeu === "2025-12-09", verlegt);
    pruefe("Abmeldungen vom alten Termin gelten nicht für den neuen", (await zahl()) === 0);
    const zuSpaet = await verlegeAbend({ terminIds: [a4[0].id], tag: "2026-04-07", beginn: "19:00", hinweis: null, ...akteur });
    pruefe("mehr als 60 Tage nach dem Semesterende geht nicht", ablehnung(zuSpaet)?.status === 400, zuSpaet);
    const [a5] = await amTag("2025-10-28");
    await sageAbendAb({ terminIds: [a5.id], hinweis: "Fällt aus.", ...akteur });
    await verlegeAbend({ terminIds: [a5.id], tag: "2025-12-16", beginn: "19:00", hinweis: null, ...akteur });
    const nachgeholt = (await amTag("2025-12-16"))[0];
    pruefe("ein abgesagter Abend findet nach dem Verlegen wieder statt", nachgeholt?.id === a5.id && nachgeholt.abgesagtAm === null && nachgeholt.aenderungHinweis === null, nachgeholt);

    console.log("\n7. Die vorbereitete E-Mail");
    const mailAbsage = await ladeAenderungsMail(a2[1].id, "Lea Prüfling", am("2025-09-22", "12:00"));
    pruefe("Teilabsage: Hinweis und die Einheit, die bleibt", mailAbsage?.text.includes("Dozent ist verhindert.") === true && mailAbsage.text.includes("Wie geplant findet statt"), mailAbsage);
    const mailVerlegt = await ladeAenderungsMail(neu.id, "Lea Prüfling", am("2025-10-06", "12:00"));
    pruefe("Verlegung: neuer Termin und der Dozent als Empfänger", mailVerlegt?.betreff === "Unterricht am Dienstag, 7. Oktober ist verlegt" && mailVerlegt.text.includes("Dienstag, 9. Dezember") && mailVerlegt.dozentIds.join() === dozent.id, mailVerlegt);
    pruefe("zu einem gewöhnlichen Abend gibt es keinen Entwurf", (await ladeAenderungsMail(a3[0].id, "L", jetzt)) === null && (await ladeAenderungsMail("quatsch", "L", jetzt)) === null);

    console.log("\n8. Aufzeichnung");
    const link = "https://example.sharepoint.com/aufzeichnung";
    const gut = await setzeAufzeichnungAlsDozent({ dozentId: dozent.id, terminId: a3[0].id, link, jetzt, headers });
    pruefe("der Dozent trägt sie an seinem Abend ein", "gespeichert" in gut && (await amTag("2025-09-30"))[0].aufzeichnungLink === link, gut);
    pruefe("an einem fremden nicht", ablehnung(await setzeAufzeichnungAlsDozent({ dozentId: anna.id, terminId: a3[0].id, link, jetzt, headers }))?.status === 404);
    pruefe("vor dem Abend nicht", ablehnung(await setzeAufzeichnungAlsDozent({ dozentId: dozent.id, terminId: a3[0].id, link, jetzt: am("2025-09-29"), headers }))?.status === 409);

    console.log("\n9. Abrechnung und Absage zur selben Zeit");
    // Beides gleichzeitig: Entweder gibt es den Posten und keine Absage, oder umgekehrt — nie beides.
    const [a6] = await amTag("2025-11-18");
    const ausgaenge: string[] = [];
    for (let i = 0; i < 12; i++) {
      await prisma.honorarAbrechnung.deleteMany({ where: { semesterId: semester.id } });
      await prisma.unterrichtstermin.update({ where: { id: a6.id }, data: { abgesagtAm: null } });
      await Promise.allSettled([
        erstelleAbrechnung(dozent.id, semester.id, leitung.id, headers),
        new Promise((r) => setTimeout(r, i * 2)).then(() => sageAbendAb({ terminIds: [a6.id], hinweis: null, ...akteur })),
      ]);
      const posten = await prisma.honorarAbrechnungPosten.count({ where: { terminId: a6.id } });
      const abgesagt = (await prisma.unterrichtstermin.findUniqueOrThrow({ where: { id: a6.id } })).abgesagtAm !== null;
      ausgaenge.push(`${posten}${abgesagt ? "a" : "-"}`);
    }
    console.log(`        (Ausgänge: ${ausgaenge.join(" ")})`);
    pruefe("nie steht ein abgesagter Abend in einer Abrechnung", !ausgaenge.includes("1a"), ausgaenge);
    pruefe("und nie geht beides verloren", !ausgaenge.includes("0-"), ausgaenge);
    await prisma.honorarAbrechnung.deleteMany({ where: { semesterId: semester.id } });
    await prisma.unterrichtstermin.update({ where: { id: a6.id }, data: { abgesagtAm: null } });
    const rechnung = await erstelleAbrechnung(dozent.id, semester.id, leitung.id, headers);
    pruefe("abgerechnete Abende lassen sich weder absagen", rechnung.ok && ablehnung(await sageAbendAb({ terminIds: [a6.id], hinweis: null, ...akteur }))?.status === 409, rechnung);
    pruefe("noch verlegen", ablehnung(await verlegeAbend({ terminIds: [a6.id], tag: "2025-12-23", beginn: "19:00", hinweis: null, ...akteur }))?.status === 409);

    console.log("\n10. Protokoll, Fristen, Anonymisieren");
    const audits = await prisma.auditLog.findMany({ where: { akteurId: { in: [leitung.id, dozent.id] }, erstelltAm: { gte: beginn } } });
    const zeitpunkt = (werte: unknown) => typeof (werte as { beginn?: unknown } | null)?.beginn === "string" && !Number.isNaN(Date.parse((werte as { beginn: string }).beginn));
    const umzuege = audits.filter((a) => a.aktion === "ABEND_VERLEGT");
    pruefe("das Protokoll nennt beim Verlegen den alten und den neuen Beginn", umzuege.length > 0 && umzuege.every((a) => zeitpunkt(a.vorher) && zeitpunkt(a.nachher)), umzuege[0]);
    const aktionen = new Set(audits.map((a) => a.aktion));
    pruefe(
      "jede Änderung der Schule steht im Protokoll",
      ["ABEND_ABGESAGT", "ABEND_ABSAGE_ZURUECKGENOMMEN", "ABEND_VERLEGT", "STUNDENPLAN_EINHEIT_ANGELEGT", "STUNDENPLAN_AUFZEICHNUNG_GEAENDERT", "SEMESTER_GEAENDERT"].every((a) => aktionen.has(a)),
      [...aktionen],
    );
    pruefe("Hinweistext und Links nicht", !/Aula|verhindert|sharepoint/.test(JSON.stringify(audits)));
    await prisma.abendAbmeldung.createMany({ data: [a3[0].id, nachgeholt.id].map((terminId) => ({ terminId, teilnahmeId: bernds.id })) });
    await raeumeAbmeldungenAuf(30, am("2025-12-20"));
    const uebrig = await prisma.abendAbmeldung.findMany({ where: { teilnahmeId: bernds.id } });
    pruefe("nach der Frist sind Abmeldungen weg, jüngere bleiben", uebrig.length === 1 && uebrig[0].terminId === nachgeholt.id, uebrig);
    const weg = await anonymisierePerson(bernd.id, leitung.id, headers);
    pruefe("beim Anonymisieren verschwinden sie alle", weg.status === "ok" && (await zahl()) === 0, weg);
  } finally {
    await aufraeumen();
    await prisma.person.deleteMany({ where: { id: { in: teilnehmerIds } } });
    await prisma.person.updateMany({ where: { email: { startsWith: "pruefskript-abend-" } }, data: { statusCode: STATUS.ABSOLVENT } });
    await prisma.$disconnect();
  }

  // Soll-Zahl wie in den übrigen Prüfskripten. Beim Ergänzen anheben.
  const ERWARTET = 45;
  const gelaufen = geprueft + 1;
  pruefe(`alle ${ERWARTET} Prüfungen sind gelaufen`, gelaufen === ERWARTET, gelaufen);
  console.log(`\n${geprueft} Prüfungen, ${fehlgeschlagen} fehlgeschlagen.`);
  process.exit(fehlgeschlagen > 0 ? 1 : 0);
}

main().catch((fehler) => {
  console.error("Abbruch:", fehler);
  process.exit(1);
});
