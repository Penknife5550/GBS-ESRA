/**
 * Gegenprobe für „Der Dienstagabend“: absagen, verlegen, nachholen, Ferien,
 * Links nach Teams, Abmelden — die Regeln und Texte, ohne Datenbank.
 * Aufruf: npx tsx scripts/pruefe-abend-aenderung.ts
 *
 * Abschnitt 1 geht alle Abfragen von Abenden im Quelltext durch: Wer Abende
 * zählt oder anbietet, muss die abgesagten auslassen (`TERMIN_FINDET_STATT`).
 * Eine vergessene Stelle fiele sonst erst auf, wenn eine Quote nicht stimmt.
 */

import { readdirSync, readFileSync } from "fs";
import { join } from "path";
import {
  abrechnungsSperre,
  aenderungsMail,
  kommendeAenderungen,
  pruefeLink,
  pruefeTag,
  tagHinweis,
  uebrigeHinweise,
  verlegtText,
  verschiebe,
  vorschlagNachholtag,
  type MailEinheit,
} from "../src/lib/abend-aenderung";
import { einheitStand, gruppiereAbende } from "../src/lib/abendplan";
import { berlinerTag, berlinerZeitpunkt, tagPlus, uhrzeit } from "../src/lib/datum";
import { FERIEN_BIS, FERIEN_NRW, unterrichtsfrei } from "../src/lib/ferien";
import { findetStatt, TERMIN_FINDET_STATT } from "../src/lib/termin-filter";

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

/** Zeitpunkt in Berliner Zeit, „2026-10-06 19:00“. */
function am(text: string): Date {
  const [tag, zeit] = text.split(" ");
  const d = berlinerZeitpunkt(tag, zeit);
  if (!d) throw new Error(`kein Zeitpunkt: ${text}`);
  return d;
}

function dateien(ordner: string): string[] {
  return readdirSync(ordner, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? dateien(join(ordner, e.name)) : /\.tsx?$/.test(e.name) ? [join(ordner, e.name)] : [],
  );
}

/** Der Aufruf ab `start` bis zur schließenden Klammer. */
function aufruf(text: string, start: number): string {
  let tiefe = 0;
  for (let i = text.indexOf("(", start); i < text.length; i++) {
    if (text[i] === "(") tiefe++;
    if (text[i] === ")" && --tiefe === 0) return text.slice(start, i + 1);
  }
  return text.slice(start);
}

console.log("\n1. Kein abgesagter Abend zählt mit: alle Abfragen im Quelltext");
{
  // Datei → Merkmal der Abfrage und warum sie abgesagte Abende sehen darf.
  const AUSNAHMEN: [string, RegExp, string][] = [
    ["src/lib/stundenplan-io.ts", /where: \{ semesterId \}, select: \{ beginn: true \}/, "Anlegen: Ein abgesagter Abend belegt seinen Tag"],
    ["src/lib/abend-aenderung-io.ts", /where: \{ id: \{ in: ids \} \}/, "Ändern: gerade die abgesagten müssen gefunden werden"],
    ["src/lib/abend-aenderung-io.ts", /where: \{ semesterId: termin\.semesterId \},\s+orderBy/, "E-Mail zur Absage: Sie ist der Anlass"],
    ["src/lib/abend-aenderung-io.ts", /count\(\{ where: \{ semesterId: e\.semesterId \} \}\)/, "Reihenfolge beim Anlegen"],
    ["src/app/verwaltung/stundenplan/page.tsx", /abgesagtAm: true/, "Seite „Unterricht“ zeigt „fällt aus“; Quote über findetStatt"],
    ["src/app/meine-daten/daten.ts", /abgesagtAm: true/, "Teilnehmer lesen „fällt aus“; Quote kommt aus dem Lader"],
    ["src/app/dozent/daten.ts", /abgesagtAm: true/, "Dozent liest „fällt aus“; gezählt wird, was der Lader liefert"],
    ["src/app/verwaltung/page.tsx", /where: \{ id: \{ in: /, "Zuletzt: Namen zu Protokolleinträgen"],
  ];
  const benutzt = new Set<number>();
  const vergessen: string[] = [];
  let gefunden = 0;
  for (const datei of dateien("src")) {
    const text = readFileSync(datei, "utf8");
    for (const t of text.matchAll(/unterrichtstermin\s*\.(findMany|findFirst|count|groupBy|aggregate)\(/g)) {
      gefunden++;
      const abfrage = aufruf(text, t.index);
      if (abfrage.includes("TERMIN_FINDET_STATT")) continue;
      const i = AUSNAHMEN.findIndex(([d, muster]) => d === datei && muster.test(abfrage));
      if (i >= 0) benutzt.add(i);
      else vergessen.push(`${datei}: ${abfrage.replace(/\s+/g, " ").slice(0, 120)}`);
    }
  }
  pruefe("jede Abfrage lässt abgesagte Abende aus oder steht mit Grund in der Liste", vergessen.length === 0, vergessen);
  pruefe("die Prüfung hat die Abfragen auch gefunden", gefunden >= 25, gefunden);
  pruefe("jede Ausnahme gibt es noch", benutzt.size === AUSNAHMEN.length, AUSNAHMEN.filter((_, i) => !benutzt.has(i)).map((a) => a.slice(0, 1).concat(a[2])));

  const zeugnis = readFileSync("src/lib/zeugnis-io.ts", "utf8");
  pruefe(
    "Zeugnis: auch die Einträge der Anwesenheit nur von stattfindenden Abenden",
    [...zeugnis.matchAll(/anwesenheit\.findMany\(/g)].every((t) => aufruf(zeugnis, t.index).includes("TERMIN_FINDET_STATT")),
  );
  const unterricht = readFileSync("src/app/verwaltung/stundenplan/page.tsx", "utf8");
  pruefe("Unterricht: Die Quote rechnet ohne abgesagte Abende", /quotenAbende = termineRoh\.filter\(findetStatt\)/.test(unterricht));
  pruefe("Filter und Funktion meinen dasselbe", TERMIN_FINDET_STATT.abgesagtAm === null && findetStatt({ abgesagtAm: null }) && !findetStatt({ abgesagtAm: new Date() }));
}

console.log("\n2. Kalendertage und Uhrzeiten");
pruefe("19 Uhr im Sommer ist 17 Uhr UTC", am("2026-10-06 19:00").toISOString() === "2026-10-06T17:00:00.000Z");
pruefe("19 Uhr im Winter ist 18 Uhr UTC", am("2026-11-03 19:00").toISOString() === "2026-11-03T18:00:00.000Z");
pruefe("die Stunde, die es bei der Umstellung nicht gibt, ist keine Uhrzeit", berlinerZeitpunkt("2027-03-28", "02:30") === null);
pruefe(
  "Unsinn ergibt keinen Zeitpunkt",
  [["2026-02-30", "19:00"], ["2026-10-06", "24:00"], ["2026-10-06", "7:00"], ["", ""], ["06.10.2026", "19:00"]].every(([t, z]) => berlinerZeitpunkt(t, z) === null),
);
pruefe("Tage zählen geht über Monat, Jahr und Schaltjahr", tagPlus("2026-12-29", 7) === "2027-01-05" && tagPlus("2028-02-28", 1) === "2028-02-29");

console.log("\n3. Ferien und Feiertage in NRW");
pruefe("jede Ferienzeit hat Anfang vor Ende, und die Liste ist lückenlos sortiert", FERIEN_NRW.every((f, i) => f.von <= f.bis && (i === 0 || FERIEN_NRW[i - 1].bis < f.von)));
pruefe("erster und letzter Ferientag gehören dazu", unterrichtsfrei("2026-10-17") === "Herbstferien" && unterrichtsfrei("2026-10-31") === "Herbstferien");
pruefe("der Tag davor und danach nicht", unterrichtsfrei("2026-10-16") === null && unterrichtsfrei("2026-11-02") === null);
pruefe("der Pfingstdienstag 2027 ist frei", unterrichtsfrei("2027-05-18") === "Pfingstferien");
pruefe("feste Feiertage gelten in jedem Jahr", unterrichtsfrei("2033-11-01") === "Allerheiligen" && unterrichtsfrei("2035-05-01") === "Tag der Arbeit");
pruefe("die Liste reicht bis zum Sommer 2030", FERIEN_BIS === "2030-08-06", FERIEN_BIS);

console.log("\n4. Links nach Teams");
{
  const gut = pruefeLink("  https://teams.microsoft.com/l/meetup-join/19%3ameeting_x/0?context=%7b%7d ");
  pruefe("ein kopierter Teams-Link geht durch, Leerzeichen am Rand fallen weg", "wert" in gut && gut.wert?.startsWith("https://teams.microsoft.com/l/") === true, gut);
  pruefe("leer heißt: kein Link", ["", "   ", null, undefined].every((l) => { const e = pruefeLink(l); return "wert" in e && e.wert === null; }));
  const schlecht = ["javascript:alert(1)", "http://teams.microsoft.com/x", "teams.microsoft.com/x", "data:text/html,x", "https://name:wort@teams.microsoft.com/", "https://localhost/x", `https://teams.microsoft.com/${"x".repeat(2100)}`];
  pruefe("alles andere wird abgewiesen, mit einem deutschen Satz", schlecht.every((l) => "fehler" in pruefeLink(l)), schlecht.filter((l) => !("fehler" in pruefeLink(l))));
  const knopf = readFileSync("src/app/meine-daten/links.tsx", "utf8");
  pruefe("Links öffnen im neuen Tab, ohne die Herkunft zu verraten", /target="_blank" rel="noopener noreferrer"/.test(knopf));
}

console.log("\n5. Verlegen");
{
  const abend = [
    { id: "a", beginn: am("2026-10-06 19:00"), ende: am("2026-10-06 20:10"), verlegtVon: null },
    { id: "b", beginn: am("2026-10-06 20:20"), ende: am("2026-10-06 21:30"), verlegtVon: null },
  ];
  const neu = verschiebe(abend, am("2026-12-08 18:30"));
  pruefe(
    "beide Einheiten rücken gemeinsam, Abstand und Dauer bleiben — auch über die Zeitumstellung",
    neu.map((n) => `${berlinerTag(n.beginn)} ${uhrzeit(n.beginn)}-${uhrzeit(n.ende as Date)}`).join() === "2026-12-08 18:30-19:40,2026-12-08 19:50-21:00",
    neu,
  );
  pruefe("der ursprüngliche Termin steht dabei", neu[0].verlegtVon?.getTime() === abend[0].beginn.getTime());
  const noch = verschiebe(neu, am("2026-12-15 19:00"));
  pruefe("nach dem zweiten Verlegen steht noch immer der allererste Termin da", noch[0].verlegtVon?.getTime() === abend[0].beginn.getTime());
  const zurueck = verschiebe(noch, abend[0].beginn);
  pruefe("zurück am alten Termin ist der Vermerk weg", zurueck.every((n) => n.verlegtVon === null), zurueck);

  const semester = { start: "2026-09-15", ende: "2026-12-01" };
  pruefe("vor dem Semesterbeginn geht nicht", "fehler" in pruefeTag("2026-09-14", semester));
  pruefe("am letzten Tag wird nichts verlängert", JSON.stringify(pruefeTag("2026-12-01", semester)) === '{"verlaengert":false}');
  pruefe("danach wird das Semester verlängert", JSON.stringify(pruefeTag("2026-12-08", semester)) === '{"verlaengert":true}');
  pruefe("mehr als 60 Tage danach nicht mehr", "fehler" in pruefeTag("2027-01-31", semester) && !("fehler" in pruefeTag("2027-01-30", semester)));

  pruefe("Vorschlag: der nächste freie Dienstag, ohne Ferien und belegte Tage", vorschlagNachholtag(semester, ["2026-10-13", "2026-11-03"], "2026-10-06") === "2026-11-10");
  pruefe("vor dem Semester beginnt der Vorschlag mit dem ersten Dienstag", vorschlagNachholtag(semester, [], "2026-07-01") === "2026-09-15");
  pruefe("ist alles belegt, geht es nach dem Semesterende weiter", vorschlagNachholtag(semester, ["2026-12-01"], "2026-11-30") === "2026-12-08");
  pruefe("lange nach dem Semester gibt es keinen Vorschlag", vorschlagNachholtag(semester, [], "2027-06-01") === null);
  const hinweis = tagHinweis("2026-10-20", semester, ["2026-10-20"]) ?? "";
  pruefe("am Datumsfeld stehen Ferien und schon belegter Tag", hinweis.includes("Herbstferien") && hinweis.includes("schon Unterricht"), hinweis);
  const naechstes = { bezeichnung: "Frühlingssemester 2027", start: "2027-01-05" };
  pruefe(
    "reicht der Nachholtag ins nächste Semester, steht das da — am Tag davor nicht",
    tagHinweis("2027-01-05", { ...semester, naechstes }, [])?.includes("Das Frühlingssemester 2027 beginnt schon am 05.01.2027") === true &&
      tagHinweis("2027-01-04", { ...semester, naechstes }, [])?.includes("beginnt schon") === false,
  );
  pruefe("zu einem gewöhnlichen Dienstag steht nichts", tagHinweis("2026-11-17", semester, []) === null);
}

console.log("\n6. Abgerechnete Abende");
pruefe("nicht abgerechnet: frei", abrechnungsSperre(null) === null);
pruefe("offene Abrechnung: erst stornieren", abrechnungsSperre("OFFEN")?.includes("stornieren") === true);
pruefe("freigegeben oder ausgezahlt: nicht mehr zu ändern", ["FREIGEGEBEN", "AUSGEZAHLT"].every((s) => abrechnungsSperre(s as "FREIGEGEBEN")?.includes("nicht mehr ändern")));

console.log("\n7. Der Plan der Schule");
{
  const jetzt = am("2026-10-05 12:00");
  const plan = gruppiereAbende(
    [
      { beginn: am("2026-09-29 19:00"), abgesagtAm: null },
      { beginn: am("2026-10-06 19:00"), abgesagtAm: jetzt },
      { beginn: am("2026-10-13 19:00"), abgesagtAm: jetzt },
      { beginn: am("2026-10-13 20:20"), abgesagtAm: null },
    ],
    jetzt,
  );
  pruefe("ein ausgefallener Abend bekommt keine Nummer, die übrigen zählen weiter", plan.map((a) => a.nummer).join() === "1,,2", plan.map((a) => a.nummer));
  pruefe("der nächste Abend ist der nächste, der stattfindet — auch wenn eine Einheit fehlt", plan.map((a) => a.markierung).join() === ",,naechster");
  pruefe("Stand: „fällt aus“ auch, wenn schon etwas erfasst war", einheitStand({ vergangen: true, erfasst: 3, gesamt: 20, abgesagt: true }).text === "fällt aus");
  pruefe("ein abgesagter Abend ist keine offene Erfassung", einheitStand({ vergangen: true, erfasst: 0, gesamt: 20, abgesagt: true }).offen === false);
  pruefe("Abgemeldete stehen am geplanten Abend", einheitStand({ vergangen: false, erfasst: 0, gesamt: 20, abgemeldet: 2 }).text === "geplant · 2 abgemeldet");
}

console.log("\n8. Was Teilnehmer und Dozent lesen");
{
  const leer = { fach: "Dogmatik", abgesagtAm: null, verlegtVon: null, aenderungHinweis: null };
  const jetzt = am("2026-10-01 08:00");
  const ganz = kommendeAenderungen(
    [
      { ...leer, id: "1", beginn: am("2026-10-06 19:00"), abgesagtAm: jetzt, aenderungHinweis: "Wir holen ihn nach." },
      { ...leer, id: "2", beginn: am("2026-10-06 20:20"), abgesagtAm: jetzt },
    ],
    jetzt,
  );
  pruefe("fällt der ganze Abend aus, steht es einmal da", ganz.length === 1 && ganz[0].satz === "Dienstag, 6. Oktober: Der Unterricht fällt aus", ganz);
  pruefe("mit dem Hinweis der Schule", ganz[0].hinweis === "Wir holen ihn nach.");
  const teil = kommendeAenderungen([{ ...leer, id: "1", beginn: am("2026-10-06 19:00"), abgesagtAm: jetzt }, { ...leer, id: "2", beginn: am("2026-10-06 20:20") }], jetzt);
  pruefe("fällt nur eine Einheit aus, steht das Fach dabei", teil.length === 1 && teil[0].satz === "Dienstag, 6. Oktober: Dogmatik um 19:00 Uhr fällt aus", teil);
  const verlegt = [{ ...leer, id: "1", beginn: am("2026-12-08 19:00"), verlegtVon: am("2026-10-06 19:00") }];
  const v = kommendeAenderungen(verlegt, jetzt);
  pruefe("verlegt: gemeldet wird am alten Tag, mit dem neuen", v[0]?.satz === "Dienstag, 6. Oktober: Der Unterricht ist verlegt auf Dienstag, 8. Dezember, 19:00 Uhr", v);
  pruefe("ist der alte Tag vorbei, verschwindet die Meldung", kommendeAenderungen(verlegt, am("2026-10-07 08:00")).length === 0);
  pruefe("was mehr als zwei Wochen entfernt ist, steht noch nicht oben", kommendeAenderungen(verlegt, am("2026-09-20 08:00")).length === 0);
  const vorgezogen = [{ ...leer, id: "1", beginn: am("2026-10-06 19:00"), verlegtVon: am("2026-10-20 19:00") }];
  pruefe(
    "vorgezogen: steht rechtzeitig vor dem neuen Tag da, auch wenn der alte noch weit weg ist",
    kommendeAenderungen(vorgezogen, jetzt)[0]?.satz === "Dienstag, 20. Oktober: Der Unterricht ist verlegt auf Dienstag, 6. Oktober, 19:00 Uhr" &&
      kommendeAenderungen(vorgezogen, am("2026-10-08 08:00")).length === 1 &&
      kommendeAenderungen(vorgezogen, am("2026-10-21 08:00")).length === 0,
    kommendeAenderungen(vorgezogen, jetzt),
  );
  const mitRest = kommendeAenderungen([...verlegt, { ...leer, id: "2", fach: "Homiletik", beginn: am("2026-10-06 20:20") }], jetzt);
  pruefe("ist nur eine Einheit verlegt, steht das Fach dabei", mitRest.length === 1 && mitRest[0].satz.startsWith("Dienstag, 6. Oktober: Dogmatik ist verlegt auf"), mitRest);
  pruefe(
    "ein Hinweis steht nur einmal da: oben oder am nächsten Abend",
    uebrigeHinweise(["In der Aula", "In der Aula", null, "Bitte Bibel mitbringen"], [{ schluessel: "x", art: "verlegt", satz: "", hinweis: "In der Aula" }]).join() ===
      "Bitte Bibel mitbringen",
  );
  const zeit = kommendeAenderungen([{ ...leer, id: "1", beginn: am("2026-10-06 18:00"), verlegtVon: am("2026-10-06 19:00") }], jetzt);
  pruefe("nur eine andere Uhrzeit", zeit[0]?.satz === "Dienstag, 6. Oktober: Beginn um 18:00 Uhr statt um 19:00 Uhr", zeit);
  pruefe("am Abend selbst steht, woher er kommt", verlegtText(am("2026-10-06 19:00"), am("2026-12-08 19:00")) === "verlegt vom Dienstag, 6. Oktober");
}

console.log("\n9. Die vorbereitete E-Mail");
{
  const e = (beginn: string, ende: string, fach: string, mehr: Partial<MailEinheit> = {}): MailEinheit => ({
    beginn: am(beginn), ende: am(ende), fach, verlegtVon: null, abgesagt: false, hinweis: null, ...mehr,
  });
  const absage = aenderungsMail({
    betroffen: [e("2026-10-06 19:00", "2026-10-06 21:30", "Dogmatik", { abgesagt: true, hinweis: "Wir holen den Abend nach." })],
    bleiben: [],
    naechsterAbend: am("2026-10-13 19:00"),
    absender: "Karin Muster",
  });
  pruefe("Absage: Betreff sagt alles", absage?.betreff === "Unterricht am Dienstag, 6. Oktober fällt aus", absage?.betreff);
  pruefe(
    "Absage: Anrede, Satz, Hinweis, nächster Abend, Gruß",
    absage?.text ===
      "Hallo {{vorname}},\n\nder Unterricht am Dienstag, 6. Oktober fällt aus.\n\nWir holen den Abend nach.\n\n" +
        "Der nächste Abend ist am Dienstag, 13. Oktober um 19:00 Uhr.\n\nViele Grüße\nKarin Muster",
    absage?.text,
  );
  const teil = aenderungsMail({
    betroffen: [e("2026-10-06 19:00", "2026-10-06 20:10", "Dogmatik", { abgesagt: true })],
    bleiben: [e("2026-10-06 20:20", "2026-10-06 21:30", "Homiletik")],
    naechsterAbend: am("2026-10-13 19:00"),
    absender: "K",
  });
  pruefe("Teilabsage: Es steht da, was ausfällt und was bleibt", teil?.text.includes("fällt aus: Dogmatik (19:00 bis 20:10 Uhr)") === true && teil.text.includes("Wie geplant findet statt: Homiletik (20:20 bis 21:30 Uhr)"), teil?.text);
  const verlegung = aenderungsMail({
    betroffen: [e("2026-12-08 19:00", "2026-12-08 21:30", "Dogmatik", { verlegtVon: am("2026-10-06 19:00") })],
    bleiben: [],
    naechsterAbend: null,
    absender: "K",
  });
  pruefe("Verlegung: alter und neuer Termin", verlegung?.betreff === "Unterricht am Dienstag, 6. Oktober ist verlegt" && verlegung.text.includes("Dienstag, 8. Dezember, 19:00 bis 21:30 Uhr: Dogmatik"), verlegung);
  pruefe("Verlegung: Weg zum Abmelden", verlegung?.text.includes("unter „Abende“") === true);
  pruefe("ohne Absage oder Verlegung gibt es keinen Entwurf", aenderungsMail({ betroffen: [e("2026-10-06 19:00", "2026-10-06 21:30", "Dogmatik")], bleiben: [], naechsterAbend: null, absender: "K" }) === null);
}

console.log("\n10. „Ich kann nicht kommen“: ohne Grund, ohne Spur im Protokoll");
{
  const schema = readFileSync("prisma/schema.prisma", "utf8");
  const modell = schema.slice(schema.indexOf("model AbendAbmeldung {"), schema.indexOf("}", schema.indexOf("model AbendAbmeldung {")));
  const felder = [...modell.matchAll(/^\s{2}(\w+)\s+\w/gm)].map((t) => t[1]);
  pruefe("gespeichert wird nur, wer, welcher Abend und wann", felder.join() === "terminId,termin,teilnahmeId,teilnahme,erstelltAm", felder);
  const route = readFileSync("src/app/api/meine-daten/abmeldung/route.ts", "utf8");
  pruefe("die Route nimmt kein weiteres Feld an, auch keinen Grund", /z\.object\(\{ terminId: z\.string\(\)\.uuid\(\), kommt: z\.boolean\(\) \}\)\.strict\(\)/.test(route));
  pruefe("sie wirkt nur auf die angemeldete Person", /setzeAbmeldung\(benutzer\.id,/.test(route) && /RECHT\.PERSON_BEARBEITEN_EIGENE/.test(route));
  const io = readFileSync("src/lib/abend-aenderung-io.ts", "utf8");
  const teil = io.slice(io.indexOf("export async function setzeAbmeldung"), io.indexOf("export async function raeumeAbmeldungenAuf"));
  pruefe("nichts davon steht im unveränderbaren Protokoll", teil.length > 500 && !teil.includes("protokolliere"));
  pruefe("beim Anonymisieren werden Abmeldungen gelöscht", /abendAbmeldung\.deleteMany\(\{ where: \{ teilnahme: \{ personId \} \} \}\)/.test(readFileSync("src/lib/anonymisierung-io.ts", "utf8")));
  pruefe("der Aufräumlauf löscht alte Abmeldungen", /raeumeAbmeldungenAuf\(abmeldungTage/.test(readFileSync("src/lib/aufraeumen.ts", "utf8")));
}

console.log("\n11. Links und Freitext gehören nicht ins Protokoll");
{
  const io = readFileSync("src/lib/abend-aenderung-io.ts", "utf8");
  const nachher = [...io.matchAll(/protokolliere\(/g)].map((t) => aufruf(io, t.index));
  pruefe("kein Eintrag nennt den Hinweistext oder einen Link", nachher.length >= 6 && nachher.every((a) => !/: e\.(hinweis|link)\b(?! !== null)/.test(a)), nachher.length);
  const route = readFileSync("src/app/api/semester/[id]/online-link/route.ts", "utf8");
  pruefe("der Teams-Link des Semesters steht nur als ja/nein darin", /nachher: \{ onlineLink: link\.wert !== null \}/.test(route));
  pruefe("ebenso die Links am Abend", /onlineLink: daten\.onlineLink !== null/.test(readFileSync("src/app/api/stundenplan/termine/[id]/route.ts", "utf8")));
}

// Soll-Anzahl: fängt lautlos entfallene Prüfungen ab. Beim Ergänzen anheben.
const ERWARTET = 71;
const gelaufen = geprueft + 1;
pruefe(`alle ${ERWARTET} Prüfungen sind gelaufen`, gelaufen === ERWARTET, gelaufen);

console.log(`\n${geprueft} Prüfungen, ${fehlgeschlagen} fehlgeschlagen.\n`);
process.exit(fehlgeschlagen === 0 ? 0 : 1);
