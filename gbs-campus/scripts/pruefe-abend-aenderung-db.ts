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
  erreichtAlleTeilnehmer,
  ladeAenderungsMail,
  ladeOffeneMitteilungen,
  legeEinheitAn,
  mitteilungNichtNoetig,
  nimmAbsageZurueck,
  pruefeEnde,
  raeumeAbmeldungenAuf,
  sageAbendAb,
  setzeAbmeldung,
  setzeAbmeldungDurchSchule,
  setzeAufzeichnungAlsDozent,
  verlegeAbend,
} from "../src/lib/abend-aenderung-io";
import { anonymisierePerson } from "../src/lib/anonymisierung-io";
import { STATUS } from "../src/lib/constants";
import { berlinerTag, berlinerZeitpunkt, uhrzeit } from "../src/lib/datum";
import { prisma } from "../src/lib/db";
import { erstelleAbrechnung } from "../src/lib/honorar-abrechnung-io";
import { erfasseNote, erfasseNoteAlsDozent, ladeEigeneDozentKurseinheiten, ladeNotenUebersicht, ladePersonNoten } from "../src/lib/leistung-io";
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
    const [voll] = await amTag("2025-09-23");
    const hinein = await legeEinheitAn({ semesterId: semester.id, tag: "2025-09-23", von: "20:30", bis: "21:30", kurseinheitId: null, dozentId: null, thema: null, ...akteur });
    pruefe("mitten in eine andere hinein geht nicht, und die Meldung nennt sie", ablehnung(hinein)?.status === 409 && ablehnung(hinein)?.meldung.includes("19:00 bis 21:30 Uhr") === true, hinein);
    const verkehrt = await prisma.$transaction((tx) => pruefeEnde(tx, voll.id, "18:00"));
    const kuerzer = await prisma.$transaction((tx) => pruefeEnde(tx, voll.id, "20:20"));
    pruefe("das Ende der ersten lässt sich vorziehen, aber nicht vor den Beginn", ablehnung(verkehrt)?.status === 400 && "ende" in kuerzer && uhrzeit(kuerzer.ende) === "20:20", [verkehrt, kuerzer]);
    if ("ende" in kuerzer) await prisma.unterrichtstermin.update({ where: { id: voll.id }, data: { ende: kuerzer.ende } });
    const zweite = await legeEinheitAn({ semesterId: semester.id, tag: "2025-09-23", von: "20:30", bis: "21:30", kurseinheitId: null, dozentId: null, thema: "Zweite Hälfte", ...akteur });
    pruefe("lässt sich anlegen", "id" in zweite && (await amTag("2025-09-23")).length === 2, zweite);
    const doppelt = await legeEinheitAn({ semesterId: semester.id, tag: "2025-09-23", von: "20:30", bis: null, kurseinheitId: null, dozentId: null, thema: null, ...akteur });
    pruefe("zur selben Zeit nicht noch einmal", ablehnung(doppelt)?.status === 409, doppelt);
    pruefe("und das Ende der ersten nicht mehr in die zweite hinein", ablehnung(await prisma.$transaction((tx) => pruefeEnde(tx, voll.id, "20:45")))?.status === 409);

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
    const angerufen = await setzeAbmeldungDurchSchule(bernds.id, a4[0].id, false, davor);
    pruefe("ruft jemand an, meldet ihn die Schule genauso ab", "abgemeldet" in angerufen && angerufen.abgemeldet && (await zahl()) === 1, angerufen);
    await setzeAbmeldung(bernd.id, a4[0].id, true, davor);
    pruefe("und er selbst kann es zurücknehmen", (await zahl()) === 0);
    const andere = await prisma.teilnahme.findFirst({ where: { semesterId: { not: semester.id } }, select: { id: true } });
    pruefe(
      "auch die Schule nicht nach Beginn und niemanden aus einem anderen Semester",
      ablehnung(await setzeAbmeldungDurchSchule(bernds.id, a4[0].id, false, am("2025-10-07", "19:05")))?.status === 409 &&
        ablehnung(await setzeAbmeldungDurchSchule(andere?.id ?? "fehlt", a4[0].id, false, davor))?.status === 404,
    );
    await setzeAbmeldung(bernd.id, a4[0].id, false, davor);
    pruefe("im Protokoll steht davon nichts", (await prisma.auditLog.count({ where: { akteurId: bernd.id, erstelltAm: { gte: beginn } } })) === 0);

    console.log("\n6. Verlegen und nachholen");
    const belegt = await verlegeAbend({ terminIds: [a4[0].id], tag: "2025-11-04", beginn: "19:00", hinweis: null, ...akteur });
    pruefe("auf einen belegten Termin geht nicht", ablehnung(belegt)?.status === 409, belegt);
    const mitEintrag = await verlegeAbend({ terminIds: [a3[0].id], tag: "2025-12-09", beginn: "19:00", hinweis: null, ...akteur });
    pruefe("ein Abend mit erfasster Anwesenheit bleibt, wo er ist", ablehnung(mitEintrag)?.status === 409, mitEintrag);
    const trotzdem = await verlegeAbend({ terminIds: [a3[0].id], tag: "2025-12-09", beginn: "19:00", hinweis: null, eintraegeLoeschen: true, ...akteur });
    pruefe("auch mit Bestätigung: Er hat ja stattgefunden", ablehnung(trotzdem)?.status === 409 && (await prisma.anwesenheit.count({ where: { terminId: a3[0].id } })) === 1, trotzdem);
    const spaeterAmTag = await verlegeAbend({ terminIds: [a4[0].id], tag: "2025-10-07", beginn: "19:15", hinweis: null, ...akteur });
    pruefe("nur eine neue Uhrzeit: Wer abgemeldet ist, bleibt es", "geaendert" in spaeterAmTag && (await zahl()) === 1, spaeterAmTag);
    await verlegeAbend({ terminIds: [a4[0].id], tag: "2025-10-07", beginn: "19:00", hinweis: null, ...akteur });
    const zurueckgestellt = (await amTag("2025-10-07"))[0];
    pruefe("zurück auf die alte Uhrzeit, bevor jemand davon wusste: keine Spur, nichts zu melden", zurueckgestellt.verlegtVon === null && zurueckgestellt.zuletztVon === null && zurueckgestellt.bekanntBeginn === null, zurueckgestellt);
    const uebergriff = await verlegeAbend({ terminIds: [a4[0].id], tag: "2025-11-04", beginn: "20:00", hinweis: null, ...akteur });
    pruefe("auch mit anderem Beginn nicht in einen laufenden Abend hinein", ablehnung(uebergriff)?.status === 409, uebergriff);
    const verlegt = await verlegeAbend({ terminIds: [a4[0].id], tag: "2025-12-09", beginn: "18:30", hinweis: "Diesmal in der Aula.", ...akteur });
    const neu = (await amTag("2025-12-09"))[0];
    pruefe("neuer Tag, neue Uhrzeit, gleiche Dauer", neu && uhrzeit(neu.beginn) === "18:30" && neu.ende !== null && uhrzeit(neu.ende) === "21:00", neu);
    pruefe("der alte Termin steht dabei", neu?.verlegtVon?.getTime() === a4[0].beginn.getTime());
    pruefe("das Semester geht jetzt bis dahin, und die Antwort sagt es", (await ende()) === "2025-12-09" && "semesterEndeNeu" in verlegt && verlegt.semesterEndeNeu === "2025-12-09", verlegt);
    pruefe("Abmeldungen vom alten Termin gelten nicht für den neuen", (await zahl()) === 0);
    const zuSpaet = await verlegeAbend({ terminIds: [a4[0].id], tag: "2026-04-07", beginn: "19:00", hinweis: null, ...akteur });
    pruefe("mehr als 60 Tage nach dem Semesterende geht nicht", ablehnung(zuSpaet)?.status === 400, zuSpaet);
    const [a5] = await amTag("2025-10-28");
    await prisma.anwesenheit.create({ data: { terminId: a5.id, teilnahmeId: annas.id, status: "ANWESEND", erfasstVonId: anna.id } });
    await sageAbendAb({ terminIds: [a5.id], hinweis: "Fällt aus.", ...akteur });
    const selberTag = await verlegeAbend({ terminIds: [a5.id], tag: "2025-10-28", beginn: "19:00", hinweis: null, eintraegeLoeschen: true, ...akteur });
    pruefe("Nachholen am abgesagten Termin selbst wird abgewiesen, statt die Absage still zurückzunehmen", ablehnung(selberTag)?.meldung.includes("Findet doch statt") === true, selberTag);
    const gefragt = await verlegeAbend({ terminIds: [a5.id], tag: "2025-12-16", beginn: "19:00", hinweis: null, ...akteur });
    pruefe("hängt an dem ausgefallenen Abend ein Eintrag, wird erst gefragt", ablehnung(gefragt)?.status === 409 && ablehnung(gefragt)?.meldung.includes("1 Eintrag") === true, gefragt);
    const bestaetigt = await verlegeAbend({ terminIds: [a5.id], tag: "2025-12-16", beginn: "19:00", hinweis: null, eintraegeLoeschen: true, ...akteur });
    pruefe("nach der Bestätigung geht es, und der Eintrag ist weg", "geaendert" in bestaetigt && (await prisma.anwesenheit.count({ where: { terminId: a5.id } })) === 0, bestaetigt);
    const nachgeholt = (await amTag("2025-12-16"))[0];
    pruefe("ein abgesagter Abend findet nach dem Verlegen wieder statt", nachgeholt?.id === a5.id && nachgeholt.abgesagtAm === null && nachgeholt.aenderungHinweis === null, nachgeholt);

    console.log("\n7. Die vorbereitete E-Mail");
    const mailAbsage = await ladeAenderungsMail(a2[1].id, "Lea Prüfling", am("2025-09-22", "12:00"));
    pruefe("Teilabsage: Hinweis und die Einheit, die bleibt", mailAbsage?.text.includes("Dozent ist verhindert.") === true && mailAbsage.text.includes("Wie geplant findet statt"), mailAbsage);
    const mailVerlegt = await ladeAenderungsMail(neu.id, "Lea Prüfling", am("2025-10-06", "12:00"));
    pruefe("Verlegung: neuer Termin und der Dozent als Empfänger", mailVerlegt?.betreff === "Unterricht am Dienstag, 7. Oktober ist verlegt" && mailVerlegt.text.includes("Dienstag, 9. Dezember") && mailVerlegt.dozentIds.join() === dozent.id, mailVerlegt);
    pruefe("zu einem gewöhnlichen Abend gibt es keinen Entwurf", (await ladeAenderungsMail(a3[0].id, "L", jetzt)) === null && (await ladeAenderungsMail("quatsch", "L", jetzt)) === null);

    console.log("\n7b. Die Erinnerung an die fehlende E-Mail");
    const vorJahr = am("2025-10-06", "12:00");
    const offene = async (wann = vorJahr) => (await ladeOffeneMitteilungen(wann)).filter((o) => o.semesterId === semester.id);
    const satz = "Unterricht am Dienstag, 7. Oktober ist verlegt";
    const verlegung = (await offene()).find((o) => o.terminId === neu.id);
    pruefe("der verlegte Abend steht darin, solange niemand geschrieben hat", verlegung?.satz === satz && mailVerlegt?.offen === true, await offene());
    pruefe("lange danach nicht mehr", (await offene(am("2026-02-01"))).length === 0);
    const alle = new Set([anna.id, bernd.id]);
    const [ganz2, nurAnna] = await prisma.$transaction((tx) => Promise.all([erreichtAlleTeilnehmer(tx, neu.id, alle), erreichtAlleTeilnehmer(tx, neu.id, new Set([anna.id, dozent.id]))]));
    pruefe("eine E-Mail an einen Teil der Teilnehmer genügt nicht", ganz2 && !nurAnna);
    const alterStand = mailVerlegt?.stand ?? [];
    await verlegeAbend({ terminIds: [neu.id], tag: "2025-12-09", beginn: "18:45", hinweis: null, ...akteur });
    pruefe("wurde der Abend inzwischen noch einmal geändert, zählt die alte E-Mail nicht", (await mitteilungNichtNoetig({ stand: alterStand, ...akteur })).geschlossen === 0 && (await offene()).some((o) => o.terminId === neu.id));
    const neuerStand = (await ladeAenderungsMail(neu.id, "L", vorJahr))?.stand ?? [];
    pruefe("„Keine E-Mail nötig“ schließt sie", (await mitteilungNichtNoetig({ stand: neuerStand, ...akteur })).geschlossen === 1 && !(await offene()).some((o) => o.terminId === neu.id));
    await verlegeAbend({ terminIds: [neu.id], tag: "2025-12-09", beginn: "19:30", hinweis: null, ...akteur });
    const drittes = await ladeAenderungsMail(neu.id, "L", vorJahr);
    pruefe("danach ist jede weitere Änderung wieder neu — gemessen am mitgeteilten Termin", drittes?.betreff === "Unterricht am Dienstag, 9. Dezember: neue Uhrzeit" && drittes.text.includes("um 19:30 Uhr statt um 18:45 Uhr") && drittes.offen, drittes);
    await prisma.teilnahme.updateMany({ where: { semesterId: semester.id }, data: { abgemeldetAm: jetzt, abmeldeGrund: "BIN_RAUS" } });
    const [leer] = await amTag("2025-11-11");
    await sageAbendAb({ terminIds: [leer.id], hinweis: null, ...akteur });
    pruefe("beim Planen ohne Teilnehmer erinnert nichts", (await amTag("2025-11-11"))[0].bekanntBeginn === null);
    await prisma.teilnahme.updateMany({ where: { semesterId: semester.id }, data: { abgemeldetAm: null, abmeldeGrund: null } });

    console.log("\n7c. Noten zu einem Fach, dessen Abende alle ausfallen");
    const kurse = await prisma.kurseinheit.findMany({ take: 2, orderBy: { sortierung: "asc" }, select: { id: true } });
    const [kurs, ohneNoten] = kurse.map((k) => k.id);
    await prisma.unterrichtstermin.update({ where: { id: a3[0].id }, data: { kurseinheitId: kurs } });
    await prisma.unterrichtstermin.update({ where: { id: a2[1].id }, data: { kurseinheitId: ohneNoten, dozentId: dozent.id } });
    const note = (wert: string) => ({ kurseinheitId: kurs, semesterId: semester.id, eintraege: [{ teilnahmeId: annas.id, ergebnis: "BESTANDEN", note: wert }], headers });
    const eingetragen = await erfasseNote({ ...note("2"), akteurId: leitung.id });
    pruefe("Vorbedingung: eine Note ist eingetragen", "gesetzt" in eingetragen && eingetragen.gesetzt === 1, eingetragen);
    await sageAbendAb({ terminIds: [a3[0].id], hinweis: null, ...akteur });
    const uebersicht = await ladeNotenUebersicht(semester.id);
    pruefe("die Notenübersicht zeigt das Fach weiter, einmal, und nur wegen der Note", uebersicht.map((k) => k.kurseinheitId).join() === kurs && uebersicht[0].leistungen[annas.id]?.note === "2", uebersicht);
    pruefe("ebenso Akte und Dozent", (await ladePersonNoten(anna.id, semester.id))?.kurseinheiten[0]?.wert?.note === "2" && (await ladeEigeneDozentKurseinheiten(dozent.id)).flatMap((g) => g.kurseinheiten).map((k) => k.kurseinheitId).join() === kurs);
    const berichtigt = await erfasseNote({ ...note("3"), akteurId: leitung.id });
    const vomDoz = await erfasseNoteAlsDozent({ ...note("1"), dozentId: dozent.id });
    pruefe("und die Note lässt sich berichtigen, von Schulleitung und Dozent", "gesetzt" in berichtigt && "gesetzt" in vomDoz, [berichtigt, vomDoz]);
    const ohne = await erfasseNote({ ...note("1"), kurseinheitId: ohneNoten, akteurId: leitung.id });
    const fremd = await erfasseNoteAlsDozent({ ...note("1"), dozentId: anna.id });
    pruefe("ein ausgefallenes Fach ohne Noten bleibt zu, ein fremdes auch", "fehler" in ohne && ohne.fehler === "kontext_fehlt" && "fehler" in fremd && fremd.fehler === "fremd", [ohne, fremd]);
    await prisma.leistung.deleteMany({ where: { teilnahmeId: annas.id } });
    await nimmAbsageZurueck({ terminIds: [a3[0].id], ...akteur });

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
        erstelleAbrechnung(dozent.id, semester.id, { id: leitung.id, darfGenehmigen: true }, headers),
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
    const rechnung = await erstelleAbrechnung(dozent.id, semester.id, { id: leitung.id, darfGenehmigen: true }, headers);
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
      ["ABEND_ABGESAGT", "ABEND_ABSAGE_ZURUECKGENOMMEN", "ABEND_VERLEGT", "ABEND_MITTEILUNG_NICHT_NOETIG", "STUNDENPLAN_EINHEIT_ANGELEGT", "STUNDENPLAN_AUFZEICHNUNG_GEAENDERT", "SEMESTER_GEAENDERT"].every((a) => aktionen.has(a)),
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
  const ERWARTET = 70;
  const gelaufen = geprueft + 1;
  pruefe(`alle ${ERWARTET} Prüfungen sind gelaufen`, gelaufen === ERWARTET, gelaufen);
  console.log(`\n${geprueft} Prüfungen, ${fehlgeschlagen} fehlgeschlagen.`);
  process.exit(fehlgeschlagen > 0 ? 1 : 0);
}

main().catch((fehler) => {
  console.error("Abbruch:", fehler);
  process.exit(1);
});
