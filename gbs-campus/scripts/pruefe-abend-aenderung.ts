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
  gruppiereAusfaelle,
  abrechnungsSperre,
  aenderungsMail,
  belegtText,
  eintraegeFrage,
  kommendeAenderungen,
  merkeBekannt,
  offeneMitteilungen,
  pruefeLink,
  pruefeTag,
  tagHinweis,
  ueberschneidet,
  zeitNach,
  uebrigeHinweise,
  verlegtText,
  verschiebe,
  vorschlagNachholtag,
  type MailEinheit,
} from "../src/lib/abend-aenderung";
import { einheitStand, gruppiereAbende } from "../src/lib/abendplan";
import { berlinerTag, berlinerZeitpunkt, tagPlus, uhrzeit } from "../src/lib/datum";
import { FERIEN_BIS, FERIEN_NRW, unterrichtsfrei } from "../src/lib/ferien";
import { findetStatt, TERMIN_FINDET_STATT, TERMIN_FUERS_HONORAR } from "../src/lib/termin-filter";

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
    ["src/lib/abend-aenderung-io.ts", /where: \{ semesterId \}, orderBy: \{ beginn: "asc" \}, select: MAIL_SELECT/, "E-Mail zur Absage: Sie ist der Anlass"],
    ["src/lib/leistung-io.ts", /where: \{ dozentId, kurseinheitId: \{ not: null \} \}[\s\S]*abgesagtAm: true/, "Noten des Dozenten: ausgefallene Fächer nur, wenn es schon Noten gibt"],
    ["src/lib/leistung-io.ts", /where: \{ dozentId, kurseinheitId, semesterId \}[\s\S]*abgesagtAm: true/, "Noten des Dozenten speichern: dieselbe Regel"],
    ["src/lib/abend-aenderung-io.ts", /count\(\{ where: \{ semesterId: e\.semesterId \} \}\)/, "Reihenfolge beim Anlegen"],
    ["src/app/verwaltung/stundenplan/page.tsx", /abgesagtAm: true/, "Seite „Unterricht“ zeigt „fällt aus“; Quote über findetStatt"],
    ["src/app/meine-daten/daten.ts", /abgesagtAm: true/, "Teilnehmer lesen „fällt aus“; Quote kommt aus dem Lader"],
    ["src/app/dozent/daten.ts", /abgesagtAm: true/, "Dozent liest „fällt aus“; gezählt wird, was der Lader liefert"],
    ["src/app/verwaltung/page.tsx", /where: \{ id: \{ in: /, "Zuletzt: Namen zu Protokolleinträgen"],
  ];
  const benutzt = new Set<number>();
  const vergessen: string[] = [];
  let gefunden = 0;
  const honorar: string[] = [];
  const ohneHonorarFilter: string[] = [];
  for (const datei of dateien("src")) {
    const text = readFileSync(datei, "utf8");
    for (const t of text.matchAll(/unterrichtstermin\s*\.(findMany|findFirst|count|groupBy|aggregate)\(/g)) {
      gefunden++;
      const abfrage = aufruf(text, t.index);
      // Fürs Honorar zählt noch strenger: siehe `TERMIN_FUERS_HONORAR`.
      if (/^src\/lib\/honorar[\w-]*\.ts$/.test(datei)) (/TERMIN_FUERS_HONORAR|ausfallGemeldetAm: \{ not: null \}/.test(abfrage) ? honorar : ohneHonorarFilter).push(abfrage);
      if (/TERMIN_FINDET_STATT|TERMIN_FUERS_HONORAR/.test(abfrage)) continue;
      const i = AUSNAHMEN.findIndex(([d, muster]) => d === datei && muster.test(abfrage));
      if (i >= 0) benutzt.add(i);
      else vergessen.push(`${datei}: ${abfrage.replace(/\s+/g, " ").slice(0, 120)}`);
    }
  }
  pruefe("jede Abfrage lässt abgesagte Abende aus oder steht mit Grund in der Liste", vergessen.length === 0, vergessen);
  pruefe("die Prüfung hat die Abfragen auch gefunden", gefunden >= 25, gefunden);
  pruefe("jede Ausnahme gibt es noch", benutzt.size === AUSNAHMEN.length, AUSNAHMEN.filter((_, i) => !benutzt.has(i)).map((a) => a.slice(0, 1).concat(a[2])));

  pruefe(
    "fürs Honorar zählt kein Abend mit offener Ausfallmeldung; nur der Beleg zum Satz listet alle Unterrichtstage",
    honorar.length === 7 && ohneHonorarFilter.length === 1 && /where: TERMIN_FINDET_STATT,/.test(ohneHonorarFilter[0]) &&
      TERMIN_FUERS_HONORAR.ausfallGemeldetAm === null && TERMIN_FUERS_HONORAR.abgesagtAm === null,
    [honorar.length, ohneHonorarFilter],
  );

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
    { id: "a", beginn: am("2026-10-06 19:00"), ende: am("2026-10-06 20:10"), verlegtVon: null, zuletztVon: null },
    { id: "b", beginn: am("2026-10-06 20:20"), ende: am("2026-10-06 21:30"), verlegtVon: null, zuletztVon: null },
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
  pruefe("und daneben der, der bis eben galt", noch[0].zuletztVon?.getTime() === neu[0].beginn.getTime());
  const zurueck = verschiebe(noch, abend[0].beginn);
  pruefe("zurück am alten Termin ist der Vermerk weg", zurueck.every((n) => n.verlegtVon === null), zurueck);

  const semester = { start: "2026-09-15", ende: "2026-12-01" };
  pruefe("vor dem Semesterbeginn geht nicht", "fehler" in pruefeTag("2026-09-14", semester));
  pruefe("am letzten Tag wird nichts verlängert", JSON.stringify(pruefeTag("2026-12-01", semester)) === '{"verlaengert":false}');
  pruefe("danach wird das Semester verlängert", JSON.stringify(pruefeTag("2026-12-08", semester)) === '{"verlaengert":true}');
  pruefe("mehr als 60 Tage danach nicht mehr", "fehler" in pruefeTag("2027-01-31", semester) && !("fehler" in pruefeTag("2027-01-30", semester)));

  pruefe("Vorschlag: der nächste freie Dienstag, ohne Ferien und belegte Tage", vorschlagNachholtag(semester, ["2026-10-13", "2026-11-03"], "2026-10-06") === "2026-11-10");
  const planSeite = readFileSync("src/app/verwaltung/stundenplan/page.tsx", "utf8");
  pruefe("auch der gerade abgesagte Tag gilt für den Vorschlag als belegt", /vorschlagNachholtag\(grenzen, vorhandene\.map\(\(v\) => v\.tag\), heute\)/.test(planSeite) && vorschlagNachholtag(semester, ["2026-10-13"], "2026-10-06") === "2026-11-03");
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

console.log("\n5b. Zwei Einheiten zur selben Zeit");
{
  const z = (beginn: string, ende: string | null) => ({ beginn: am(`2026-10-13 ${beginn}`), ende: ende ? am(`2026-10-13 ${ende}`) : null });
  const abend = z("19:00", "21:30");
  pruefe("mitten hinein geht nicht, auch wenn der Beginn ein anderer ist", ueberschneidet(abend, z("19:30", "20:40")) && ueberschneidet(z("18:30", "19:10"), abend) && ueberschneidet(z("18:00", "22:00"), abend));
  pruefe("direkt danach oder davor schon", !ueberschneidet(abend, z("21:30", "22:15")) && !ueberschneidet(z("18:00", "19:00"), abend));
  pruefe("ohne Ende gilt eine Unterrichtsstunde", ueberschneidet(z("19:00", null), z("19:40", null)) && !ueberschneidet(z("19:00", null), z("19:45", null)));
  const vorgabe = (...enden: (string | null)[]) => Object.values(zeitNach(enden.map((ende) => ({ ende })))).join("–");
  pruefe(
    "eine weitere Einheit schließt an und dauert mindestens eine Unterrichtsstunde",
    vorgabe() === "19:00–21:30" && vorgabe("20:10") === "20:10–21:30" && vorgabe("20:00", "21:15") === "21:15–22:00" && vorgabe("21:30") === "21:30–22:15" && vorgabe(null) === "19:00–21:30" && vorgabe("23:30") === "23:30–23:59",
    [vorgabe("20:00", "21:15"), vorgabe("23:30")],
  );
  const text = belegtText({ ...abend, fach: "Dogmatik" });
  pruefe("die Meldung nennt die andere Einheit und den Ausweg", text.includes("Dienstag, 13. Oktober, 19:00 bis 21:30 Uhr, Dogmatik") && text.includes("Ende"), text);
}

console.log("\n6. Abgerechnete Abende");
pruefe("nicht abgerechnet: frei", abrechnungsSperre(null) === null);
pruefe("offene oder zurückgegebene Abrechnung: erst stornieren", (["OFFEN", "ZURUECKGEGEBEN"] as const).every((s) => abrechnungsSperre(s)?.includes("stornieren")));
pruefe("genehmigt oder ausgezahlt: nicht mehr zu ändern", ["FREIGEGEBEN", "AUSGEZAHLT"].every((s) => abrechnungsSperre(s as "FREIGEGEBEN")?.includes("nicht mehr ändern")));

pruefe("hängt an einem ausgefallenen Abend ein Eintrag, wird gefragt und gesagt, dass er verschwindet", eintraegeFrage(1).includes("1 Eintrag") && eintraegeFrage(3).includes("3 Einträge") && eintraegeFrage(3).includes("gelöscht"));

console.log("\n6b. „Ich falle aus“");
{
  const t = (id: string, wann: string, dozentId: string, fach: string | null) => ({ id, semesterId: "s1", beginn: am(wann), dozentId, dozentName: dozentId, fach });
  const meldungen = gruppiereAusfaelle([
    t("3", "2026-10-13 19:00", "Dora", "Dogmatik"),
    t("2", "2026-10-06 20:20", "Dora", null),
    t("1", "2026-10-06 19:00", "Dora", "Bibelkunde"),
    t("4", "2026-10-06 19:00", "Emil", "Ethik"),
  ], am("2026-10-01 12:00"));
  pruefe("eine Meldung je Tag und Dozent, der früheste Abend zuerst", meldungen.map((m) => `${m.tag} ${m.dozentName} ${m.terminIds.join("+")}`).join() === "2026-10-06 Dora 1+2,2026-10-06 Emil 4,2026-10-13 Dora 3", meldungen);
  pruefe("sie nennt die Einheiten mit Uhrzeit und Fach", meldungen[0].einheiten === "19:00 Bibelkunde, 20:20", meldungen[0].einheiten);
  const spaeter = gruppiereAusfaelle([t("1", "2026-10-06 19:00", "Dora", null), t("2", "2026-10-06 20:20", "Dora", null), t("3", "2026-10-13 19:00", "Dora", null)], am("2026-10-06 19:30"));
  pruefe("nach dem Beginn bleibt sie als „vorbei“ stehen, die kommenden gehen vor", spaeter.map((m) => `${m.tag} ${m.vorbei}`).join() === "2026-10-13 false,2026-10-06 true", spaeter);
}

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
  const leer = { fach: "Dogmatik", abgesagtAm: null, verlegtVon: null, zuletztVon: null, aenderungHinweis: null };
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
  const spaeter = kommendeAenderungen(
    [{ ...leer, id: "1", beginn: am("2026-10-06 19:00") }, { ...leer, id: "2", fach: "Homiletik", beginn: am("2026-10-06 20:45"), verlegtVon: am("2026-10-06 20:15") }],
    jetzt,
  );
  pruefe("rückt nur die zweite Einheit, steht das Fach dabei — nicht der ganze Abend", spaeter.length === 1 && spaeter[0].satz === "Dienstag, 6. Oktober: Homiletik beginnt um 20:45 Uhr statt um 20:15 Uhr", spaeter);
  const zweimal = [{ ...leer, id: "1", beginn: am("2026-10-20 19:00"), verlegtVon: am("2026-10-06 19:00"), zuletztVon: am("2026-10-13 19:00") }];
  pruefe(
    "zweimal verlegt: Wer mit dem Termin dazwischen rechnet, liest es auch",
    kommendeAenderungen(zweimal, am("2026-10-05 08:00"))[0]?.satz === "Dienstag, 6. Oktober: Der Unterricht ist verlegt auf Dienstag, 20. Oktober, 19:00 Uhr" &&
      kommendeAenderungen(zweimal, am("2026-10-08 08:00"))[0]?.satz === "Dienstag, 13. Oktober: Der Unterricht ist verlegt auf Dienstag, 20. Oktober, 19:00 Uhr" &&
      kommendeAenderungen(zweimal, am("2026-10-14 08:00")).length === 0,
    kommendeAenderungen(zweimal, am("2026-10-08 08:00")),
  );
  const nachgeholt = [{ ...leer, id: "1", beginn: am("2026-10-13 18:00"), verlegtVon: am("2026-10-06 19:00"), zuletztVon: am("2026-10-13 19:00") }];
  pruefe("erst verlegt, dann eine andere Uhrzeit am neuen Tag", kommendeAenderungen(nachgeholt, am("2026-10-08 08:00"))[0]?.satz === "Dienstag, 13. Oktober: Beginn um 18:00 Uhr statt um 19:00 Uhr", kommendeAenderungen(nachgeholt, am("2026-10-08 08:00")));
  const beides = kommendeAenderungen(
    [{ ...leer, id: "1", beginn: am("2026-10-06 19:00"), abgesagtAm: jetzt }, { ...leer, id: "2", fach: "Homiletik", beginn: am("2026-10-13 20:20"), verlegtVon: am("2026-10-06 20:20") }],
    jetzt,
  );
  pruefe("eine Einheit fällt aus, die andere ist verlegt: keine sagt „der Unterricht“", beides.length === 2 && beides.every((b) => !b.satz.includes("Der Unterricht")), beides);
  pruefe("am Abend selbst steht, woher er kommt", verlegtText(am("2026-10-06 19:00"), am("2026-12-08 19:00")) === "verlegt vom Dienstag, 6. Oktober");
}

console.log("\n9. Die vorbereitete E-Mail");
let laufend = 0;
/** Eine Einheit mit dem Stand, den die Teilnehmer kennen (`kannten`), wenn er noch nicht mitgeteilt ist. */
const e = (beginn: string, ende: string, fach: string, mehr: Partial<MailEinheit> & { kannten?: string } = {}): MailEinheit => {
  const { kannten, ...rest } = mehr;
  return {
    id: String(++laufend), beginn: am(beginn), ende: am(`${beginn.split(" ")[0]} ${ende}`), fach, abgesagtAm: null, verlegtVon: null, zuletztVon: null,
    aenderungHinweis: null, bekanntBeginn: kannten ? am(kannten) : null, bekanntAbgesagt: false, ...rest,
  };
};
const absagt = am("2026-10-05 12:00");
{
  const jetzt = am("2026-10-05 12:00");
  const mail = (alle: MailEinheit[], welche = alle[0]) => aenderungsMail({ alle, terminId: welche.id, absender: "Karin Muster", jetzt });
  const naechster = e("2026-10-13 19:00", "21:30", "Dogmatik");

  const absage = mail([e("2026-10-06 19:00", "21:30", "Dogmatik", { abgesagtAm: absagt, kannten: "2026-10-06 19:00", aenderungHinweis: "Wir holen den Abend nach." }), naechster]);
  pruefe("Absage: Betreff sagt alles", absage?.betreff === "Unterricht am Dienstag, 6. Oktober fällt aus", absage?.betreff);
  pruefe(
    "Absage: Anrede, Satz, Hinweis, nächster Abend, Gruß",
    absage?.text ===
      "Hallo {{vorname}},\n\nder Unterricht am Dienstag, 6. Oktober fällt aus.\n\nWir holen den Abend nach.\n\n" +
        "Der nächste Abend ist am Dienstag, 13. Oktober um 19:00 Uhr.\n\nViele Grüße\nKarin Muster",
    absage?.text,
  );
  const teil = mail([e("2026-10-06 19:00", "20:10", "Dogmatik", { abgesagtAm: absagt }), e("2026-10-06 20:20", "21:30", "Homiletik"), naechster]);
  pruefe("Teilabsage: Es steht da, was ausfällt und was bleibt", teil?.betreff === "Dienstag, 6. Oktober: ein Teil des Unterrichts fällt aus" && teil.text.includes("fällt aus: Dogmatik (19:00 bis 20:10 Uhr)") && teil.text.includes("Wie geplant findet statt: Homiletik (20:20 bis 21:30 Uhr)") && !teil.text.includes("nächste Abend"), teil);

  const verlegung = mail([e("2026-12-08 19:00", "21:30", "Dogmatik", { verlegtVon: am("2026-10-06 19:00") })]);
  pruefe("Verlegung: alter und neuer Termin", verlegung?.betreff === "Unterricht am Dienstag, 6. Oktober ist verlegt" && verlegung.text.includes("Dienstag, 8. Dezember, 19:00 bis 21:30 Uhr: Dogmatik"), verlegung);
  pruefe("Verlegung: Weg zum Abmelden, und dass die alte Abmeldung nicht mehr gilt", verlegung?.text.includes("unter „Abende“") === true && verlegung.text.includes("Eine Abmeldung vom alten Termin gilt nicht mehr."));
  const teilVerlegt = mail([e("2026-10-13 20:20", "21:30", "Homiletik", { verlegtVon: am("2026-10-06 20:20") }), e("2026-10-06 19:00", "20:10", "Dogmatik")]);
  pruefe(
    "Teilverlegung: Betreff und Text sagen „ein Teil“, und was am alten Tag bleibt",
    teilVerlegt?.betreff === "Dienstag, 6. Oktober: ein Teil des Unterrichts ist verlegt" &&
      teilVerlegt.text.includes("ein Teil des Unterrichts vom Dienstag, 6. Oktober findet an einem anderen Tag statt:") &&
      teilVerlegt.text.includes("Am Dienstag, 6. Oktober findet wie geplant statt: Dogmatik (19:00 bis 20:10 Uhr)."),
    teilVerlegt,
  );
  const uhr = mail([e("2026-10-06 20:45", "21:55", "Homiletik", { verlegtVon: am("2026-10-06 20:15") }), e("2026-10-06 19:00", "20:10", "Dogmatik")]);
  pruefe(
    "neue Uhrzeit nur für die zweite Einheit: Niemand kommt deshalb zur ersten zu spät",
    uhr?.betreff === "Dienstag, 6. Oktober: neue Uhrzeit für einen Teil des Unterrichts" &&
      uhr.text.includes("20:45 bis 21:55 Uhr: Homiletik (bisher um 20:15 Uhr)") &&
      uhr.text.includes("Wie geplant findet statt: Dogmatik (19:00 bis 20:10 Uhr).") &&
      uhr.text.includes("Wer schon abgemeldet ist, bleibt es."),
    uhr,
  );
  const ganzeUhr = mail([e("2026-10-06 18:30", "19:40", "Dogmatik", { verlegtVon: am("2026-10-06 19:00") }), e("2026-10-06 19:50", "21:00", "Homiletik", { verlegtVon: am("2026-10-06 20:20") })]);
  pruefe("neue Uhrzeit für den ganzen Abend", ganzeUhr?.betreff === "Unterricht am Dienstag, 6. Oktober: neue Uhrzeit" && ganzeUhr.text.includes("beginnt um 18:30 Uhr statt um 19:00 Uhr."), ganzeUhr);

  const zweimal = { verlegtVon: am("2026-10-06 19:00"), zuletztVon: am("2026-10-13 19:00") };
  pruefe("zweite Verlegung nach der E-Mail: Alle rechnen mit dem 13.", mail([e("2026-10-20 19:00", "21:30", "Dogmatik", { ...zweimal, kannten: "2026-10-13 19:00" })])?.betreff === "Unterricht am Dienstag, 13. Oktober ist verlegt");
  pruefe("zweite Verlegung vor der E-Mail: Vom 13. weiß noch niemand", mail([e("2026-10-20 19:00", "21:30", "Dogmatik", { ...zweimal, kannten: "2026-10-06 19:00" })])?.betreff === "Unterricht am Dienstag, 6. Oktober ist verlegt");
  const ersatz = mail([e("2026-10-13 19:00", "21:30", "Dogmatik", { abgesagtAm: absagt, verlegtVon: am("2026-10-06 19:00"), kannten: "2026-10-06 19:00" })]);
  pruefe("verlegt, nicht mitgeteilt und dann abgesagt: alter Tag und Ersatztermin", ersatz?.betreff === "Unterricht am Dienstag, 6. Oktober fällt aus" && ersatz.text.includes("Auch der Ersatztermin am Dienstag, 13. Oktober findet nicht statt."), ersatz);
  const nachholen = mail([e("2026-10-13 19:00", "21:30", "Dogmatik", { verlegtVon: am("2026-10-06 19:00"), kannten: "2026-10-06 19:00", bekanntAbgesagt: true })]);
  pruefe("nachgeholt nach verschickter Absage", nachholen?.betreff === "Unterricht vom Dienstag, 6. Oktober wird nachgeholt" && nachholen.text.includes("Dienstag, 13. Oktober, 19:00 bis 21:30 Uhr"), nachholen);
  const doch = mail([e("2026-10-06 19:00", "21:30", "Dogmatik", { kannten: "2026-10-06 19:00", bekanntAbgesagt: true })]);
  pruefe("„Findet doch statt“ nach verschickter Absage", doch?.betreff === "Unterricht am Dienstag, 6. Oktober findet doch statt" && doch.text.includes("findet doch statt:"), doch);
  const schonWeg = mail([e("2026-10-06 20:20", "21:30", "Homiletik", { abgesagtAm: absagt, kannten: "2026-10-06 20:20" }), e("2026-10-13 19:00", "20:10", "Dogmatik", { verlegtVon: am("2026-10-06 19:00") })]);
  pruefe("was längst verlegt und mitgeteilt ist, macht die Absage des Rests nicht zur halben", schonWeg?.betreff === "Unterricht am Dienstag, 6. Oktober fällt aus", schonWeg?.betreff);
  pruefe("ohne Absage oder Verlegung gibt es keinen Entwurf", mail([naechster]) === null);
}

console.log("\n9b. Die Erinnerung, dass die E-Mail noch fehlt");
{
  const jetzt = am("2026-10-05 12:00");
  const sechster = { beginn: am("2026-10-06 19:00"), abgesagtAm: null, bekanntBeginn: null, bekanntAbgesagt: false };
  const abgesagt = merkeBekannt(sechster, { beginn: sechster.beginn, abgesagt: true });
  pruefe("Absagen: gemerkt wird, dass alle noch mit dem Abend rechnen", abgesagt.bekanntBeginn?.getTime() === sechster.beginn.getTime() && !abgesagt.bekanntAbgesagt);
  pruefe("sofort zurückgenommen: nichts zu sagen", merkeBekannt({ ...abgesagt, beginn: sechster.beginn, abgesagtAm: jetzt }, { beginn: sechster.beginn, abgesagt: false }).bekanntBeginn === null);
  pruefe("nach der E-Mail zurückgenommen: wieder etwas zu sagen", merkeBekannt({ ...sechster, abgesagtAm: jetzt }, { beginn: sechster.beginn, abgesagt: false }).bekanntAbgesagt);
  const vertippt = merkeBekannt(sechster, { beginn: am("2026-10-13 19:00"), abgesagt: false });
  const berichtigt = merkeBekannt({ ...vertippt, beginn: am("2026-10-13 19:00"), abgesagtAm: null }, { beginn: am("2026-10-20 19:00"), abgesagt: false });
  pruefe("zweimal verlegt ohne E-Mail: Es zählt der Tag, den alle kennen", berichtigt.bekanntBeginn?.getTime() === sechster.beginn.getTime());
  pruefe("und zurück am alten Tag ist nichts mehr offen", merkeBekannt({ ...berichtigt, beginn: am("2026-10-20 19:00"), abgesagtAm: null }, { beginn: sechster.beginn, abgesagt: false }).bekanntBeginn === null);
  pruefe("Absage mitgeteilt, verlegt, wieder abgesagt: Es bleibt bei der Absage", merkeBekannt({ beginn: am("2026-10-13 19:00"), abgesagtAm: null, bekanntBeginn: sechster.beginn, bekanntAbgesagt: true }, { beginn: am("2026-10-13 19:00"), abgesagt: true }).bekanntBeginn === null);

  const spaet = e("2026-11-10 19:00", "21:30", "Dogmatik", { kannten: "2026-11-03 19:00", verlegtVon: am("2026-11-03 19:00") });
  const frueh = [
    e("2026-10-06 19:00", "20:10", "Dogmatik", { abgesagtAm: absagt, kannten: "2026-10-06 19:00" }),
    e("2026-10-06 20:20", "21:30", "Homiletik", { abgesagtAm: absagt, kannten: "2026-10-06 20:20" }),
  ];
  const offen = offeneMitteilungen([spaet, ...frueh, e("2026-10-13 19:00", "21:30", "Dogmatik", { abgesagtAm: absagt })], jetzt);
  pruefe("ein Abend steht einmal da, der nächstliegende zuerst, der mitgeteilte gar nicht", offen.map((o) => o.satz).join(" | ") === "Unterricht am Dienstag, 6. Oktober fällt aus | Unterricht am Dienstag, 3. November ist verlegt", offen);
  pruefe("mit dem Stand beider Einheiten, damit nur er als mitgeteilt gilt", offen[0]?.stand.length === 2 && offen[0].stand.every((s) => s.abgesagt) && offen[0].stand[0].beginn === "2026-10-06T17:00:00.000Z", offen[0]);
  pruefe("ist alles vorbei, wird nicht mehr erinnert", offeneMitteilungen(frueh, am("2026-10-06 22:00")).length === 0);
  pruefe("der alte Tag ist vorbei, der neue nicht: Die E-Mail nützt noch", offeneMitteilungen([spaet], am("2026-11-04 08:00")).length === 1);

  const infomail = readFileSync("src/lib/infomail-io.ts", "utf8");
  pruefe("erledigt ist es erst, wenn die E-Mail an alle Teilnehmer geht", /mitgeteilt = await erreichtAlleTeilnehmer\([^)]*\);\s+if \(mitgeteilt\) await schliesseMitteilung/.test(infomail));
  const io = readFileSync("src/lib/abend-aenderung-io.ts", "utf8");
  pruefe("verschickt wird nichts von selbst", !/sendeMail|legeInfomailAn|versende/.test(io));
}

console.log("\n10. „Ich kann nicht kommen“: ohne Grund, ohne Spur im Protokoll");
{
  const schema = readFileSync("prisma/schema.prisma", "utf8");
  const modell = schema.slice(schema.indexOf("model AbendAbmeldung {"), schema.indexOf("}", schema.indexOf("model AbendAbmeldung {")));
  const felder = [...modell.matchAll(/^\s{2}(\w+)\s+\w/gm)].map((t) => t[1]);
  pruefe("gespeichert wird nur, wer, welcher Abend und wann", felder.join() === "terminId,termin,teilnahmeId,teilnahme,erstelltAm", felder);
  const route = readFileSync("src/app/api/meine-daten/abmeldung/route.ts", "utf8");
  pruefe("die Route nimmt kein weiteres Feld an, auch keinen Grund", /z\.object\(\{ terminId: z\.string\(\)\.uuid\(\), kommt: z\.boolean\(\) \}\)\.strict\(\)/.test(route));
  const schule = readFileSync("src/app/api/stundenplan/abmeldung/route.ts", "utf8");
  pruefe("auch die Schule gibt keinen Grund an und braucht ihr Recht", /kommt: z\.boolean\(\) \}\)\.strict\(\)/.test(schule) && /RECHT\.SEMESTER_VERWALTEN/.test(schule));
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
const ERWARTET = 109;
const gelaufen = geprueft + 1;
pruefe(`alle ${ERWARTET} Prüfungen sind gelaufen`, gelaufen === ERWARTET, gelaufen);

console.log(`\n${geprueft} Prüfungen, ${fehlgeschlagen} fehlgeschlagen.\n`);
process.exit(fehlgeschlagen === 0 ? 0 : 1);
