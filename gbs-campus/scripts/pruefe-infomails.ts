/**
 * Prüft Gruppen und Infomails: wer in welcher Gruppe ist, Suchen und Ankreuzen,
 * wer eine Infomail bekommt, Text und Platzhalter, der Stand des Versands und
 * die Rechte der Routen. DB-frei, ohne Uhr.
 *
 * Aufruf: npx tsx scripts/pruefe-infomails.ts
 */

import { readFileSync, readdirSync } from "fs";
import { join } from "path";
import { leseVersandFilter, versandAdresse, versandStand, versandWas, VERSAND_ARTEN } from "../src/lib/emails-liste";
import {
  AUTO_GRUPPEN,
  FILTER_LEER,
  bekommtInfomails,
  berechneAutoGruppen,
  beschreibeAuswahl,
  filterePersonen,
  gehoertDazu,
  hakenFuer,
  kurzInfo,
  pruefeGruppe,
  schalteUm,
  vorauswahl,
  type AuswahlDaten,
  type AuswahlPerson,
} from "../src/lib/gruppen";
import { VORGAENGE } from "../src/lib/mail-vorlagen";
import {
  ABBESTELL_PLATZHALTER,
  INFOMAIL_EMPFAENGER_MAX,
  VERSAND_ABSTAND_MS,
  dauerText,
  fusszeile,
  istStartText,
  personenText,
  pruefeInfomail,
  startText,
  zaehleStand,
} from "../src/lib/infomail";
import { neueKennung } from "../src/lib/kennung";
import { infomailSchreiben, infomailWeg } from "../src/lib/klarer-weg";
import { MAIL_VORLAGE, STATUS } from "../src/lib/constants";

let geprueft = 0;
let fehlgeschlagen = 0;
function pruefe(name: string, ok: boolean, ist?: unknown) {
  geprueft++;
  if (ok) console.log(`  ok    ${name}`);
  else {
    fehlgeschlagen++;
    console.log(`  FEHLT ${name}${ist === undefined ? "" : ` — ist: ${JSON.stringify(ist)}`}`);
  }
}
const lies = (pfad: string) => readFileSync(pfad, "utf8");

const person = (id: string, vorname: string, nachname: string, anders: Partial<AuswahlPerson> = {}): AuswahlPerson => ({
  id,
  vorname,
  nachname,
  email: `${id}@example.org`,
  ort: null,
  status: { code: STATUS.AKTIV, bezeichnung: "Aktiv" },
  aktiv: true,
  teilnahmen: [],
  dozent: false,
  mitarbeiter: false,
  abgelehnt: false,
  abbestellt: false,
  ...anders,
});
const interessent = { status: { code: STATUS.INTERESSENT, bezeichnung: "Interessent" }, aktiv: false };

const PERSONEN = [
  person("schueler", "Jörg", "Müller", { teilnahmen: [{ semesterId: "s1", form: "SCHUELER" }], ort: "Groß Lübbe" }),
  person("hoerer", "Anna", "Weiß", { teilnahmen: [{ semesterId: "s1", form: "HOERER" }, { semesterId: "s2", form: "HOERER" }] }),
  person("dozent", "Paul", "Lehrer", { dozent: true, abbestellt: true }),
  person("neu", "Nora", "Neu", interessent),
  person("abgelehnt", "Kai", "Kern", { ...interessent, abgelehnt: true }),
  person("absolvent", "Ella", "Ende", {
    status: { code: STATUS.ABSOLVENT, bezeichnung: "Absolvent" },
    aktiv: false,
    abbestellt: true,
    teilnahmen: [{ semesterId: "s0", form: "SCHUELER" }],
  }),
];
const SEMESTER: AuswahlDaten["semester"] = [
  { id: "s0", bezeichnung: "Frühling 2026", laeuft: false, naechstes: false, kurse: [] },
  { id: "s1", bezeichnung: "Herbst 2026", laeuft: true, naechstes: false, kurse: [{ id: "k1", titel: "Dogmatik I" }] },
  { id: "s2", bezeichnung: "Frühling 2027", laeuft: false, naechstes: true, kurse: [] },
];
const chor = { schluessel: "g1", name: "Chor", beschreibung: "", eigene: true, personIds: ["hoerer", "neu"] };
const DATEN: AuswahlDaten = { personen: PERSONEN, semester: SEMESTER, gruppen: [...berechneAutoGruppen(PERSONEN, SEMESTER), chor] };
const gruppe = (schluessel: string) => DATEN.gruppen.find((g) => g.schluessel === schluessel)?.personIds.join() ?? "fehlt";

console.log("\n1. Gruppen, die sich von selbst ergeben");
pruefe("Dieses Semester: Schüler und Hörer", gruppe("semester") === "schueler,hoerer", gruppe("semester"));
pruefe("Schüler und Hörer getrennt", gruppe("schueler") === "schueler" && gruppe("hoerer") === "hoerer");
pruefe("Nächstes Semester: wer schon eingetragen ist", gruppe("naechstes") === "hoerer");
pruefe("Interessenten ohne Abgelehnte", gruppe("interessenten") === "neu", gruppe("interessenten"));
pruefe("Dozenten nach Rolle, Absolventen nach Status", gruppe("dozenten") === "dozent" && gruppe("absolventen") === "absolvent");
pruefe(
  "ohne nächstes Semester fehlt dessen Gruppe, ohne laufendes ist „Dieses Semester“ leer",
  (() => {
    const g = berechneAutoGruppen(PERSONEN, [SEMESTER[0]]);
    return !g.some((x) => x.schluessel === "naechstes") && g.find((x) => x.schluessel === "semester")?.personIds.length === 0;
  })(),
);
pruefe("jede hat Namen und Beschreibung", AUTO_GRUPPEN.every((g) => g.name && g.beschreibung));

console.log("\n2. Suchen und filtern");
const suche = (text: string) => filterePersonen(PERSONEN, { ...FILTER_LEER, suche: text }).map((p) => p.id).join();
pruefe("Umlaute, ß und Großschreibung spielen keine Rolle", suche("MULLER") === "schueler" && suche("weiss") === "hoerer" && suche("gross lubbe") === "schueler");
pruefe("Vor- und Nachname in jeder Reihenfolge", suche("müller, jörg") === "schueler" && suche("jö mü") === "schueler");
pruefe("auch die Adresse zählt", suche("hoerer@example") === "hoerer");
pruefe(
  "Semester und Teilnahme gelten zusammen: Hörer dieses Semesters, nicht Schüler",
  filterePersonen(PERSONEN, { ...FILTER_LEER, semesterId: "s1", form: "HOERER" }).map((p) => p.id).join() === "hoerer",
);
pruefe("nach Status", filterePersonen(PERSONEN, { ...FILTER_LEER, status: STATUS.INTERESSENT }).length === 2);
pruefe(
  "hinter dem Namen steht, wer jemand gerade ist",
  PERSONEN.map((p) => kurzInfo(p, "s1")).join() === "Schüler,Hörer,Dozent,Interessent,Anmeldung abgelehnt,Absolvent",
  PERSONEN.map((p) => kurzInfo(p, "s1")),
);

console.log("\n3. Ankreuzen");
const semester = DATEN.gruppen[0].personIds;
const nurEiner = new Set(["schueler", "neu"]);
pruefe("teilweise gewählt ist erkennbar", hakenFuer(semester, nurEiner) === "teil" && hakenFuer(semester, new Set()) === "keine");
pruefe("der erste Klick nimmt alle dazu, die übrigen bleiben", [...schalteUm(semester, nurEiner)].sort().join() === "hoerer,neu,schueler");
pruefe("der zweite nimmt genau diese wieder heraus", [...schalteUm(semester, new Set([...semester, "neu"]))].join() === "neu");
pruefe("eine leere Gruppe wählt niemanden", hakenFuer([], nurEiner) === "keine" && schalteUm([], nurEiner).size === 2);

console.log("\n4. Vorauswahl und Beschreibung");
pruefe("von „Dieses Semester“ aus sind alle Teilnehmer gewählt", vorauswahl("semester", DATEN).join() === "schueler,hoerer");
pruefe(
  "aus dem Unterricht, der Akte und einer eigenen Gruppe",
  vorauswahl("semester:s2", DATEN).join() === "hoerer" && vorauswahl("person:neu", DATEN).join() === "neu" && vorauswahl("g1", DATEN).join() === "hoerer,neu",
);
pruefe("Unbekanntes wählt niemanden", ["", "quatsch", "person:x", "semester:x"].every((an) => vorauswahl(an, DATEN).length === 0));
pruefe("genannt wird die Gruppe, nicht ihre Teile", beschreibeAuswahl(new Set(["schueler", "hoerer"]), DATEN.gruppen) === "Dieses Semester");
pruefe(
  "ein Rest wird gezählt, nie mit Namen genannt",
  beschreibeAuswahl(new Set(["schueler", "hoerer", "abgelehnt"]), DATEN.gruppen) === "Dieses Semester und 1 weitere Person",
  beschreibeAuswahl(new Set(["schueler", "hoerer", "abgelehnt"]), DATEN.gruppen),
);
pruefe("ohne ganze Gruppe steht nur die Zahl", beschreibeAuswahl(new Set(["abgelehnt"]), DATEN.gruppen) === "1 Person");
pruefe(
  "Gruppennamen: Leerzeichen bereinigt, leer und zu lang abgelehnt",
  pruefeGruppe({ name: "  Chor   Mitte ", beschreibung: "" }).werte.name === "Chor Mitte" &&
    Boolean(pruefeGruppe({ name: "  ", beschreibung: "" }).fehler.name) &&
    Boolean(pruefeGruppe({ name: "x".repeat(61), beschreibung: "" }).fehler.name),
);

console.log("\n5. Wer bekommt Infomails?");
const p = (id: string) => PERSONEN.find((x) => x.id === id)!;
pruefe("wer abbestellt hat und nicht zur Schule gehört, bekommt keine", !bekommtInfomails(p("absolvent")));
pruefe("wer zur Schule gehört, bekommt sie trotz Abbestellung", bekommtInfomails(p("dozent")) && gehoertDazu(p("schueler")));
pruefe("Beurlaubte gehören dazu, Interessenten nicht", gehoertDazu({ ...p("neu"), status: { code: STATUS.BEURLAUBT, bezeichnung: "" } }) && !gehoertDazu(p("neu")));

console.log("\n6. Text");
pruefe("ein gewöhnlicher Text ist in Ordnung", Object.keys(pruefeInfomail("Ausfall", "Hallo {{vorname}}, der Abend fällt aus.")).length === 0);
pruefe("ohne Betreff oder Text geht nichts raus", Boolean(pruefeInfomail(" ", "x").betreff) && Boolean(pruefeInfomail("x", " ").text));
pruefe("kein Zeilenumbruch und kein Platzhalter im Betreff", Boolean(pruefeInfomail("a\nBcc: x", "x").betreff) && Boolean(pruefeInfomail("{{vorname}}", "x").betreff));
pruefe("unbekannte und halbe Platzhalter fallen auf", Boolean(pruefeInfomail("a", "{{link}}").text) && Boolean(pruefeInfomail("a", "Hallo {{vorname}").text));
pruefe(
  "jede Person bekommt ihren Namen, auch wenn darin Klammern stehen",
  personenText("Hallo {{vorname}} {{nachname}}", { vorname: "{{nachname}}", nachname: "Li" }, null).startsWith("Hallo {{nachname}} Li\n"),
);
pruefe(
  "der Link zum Abbestellen steht nur bei denen, die nicht dazugehören",
  personenText("x", p("neu"), "https://l").includes("abbestellen: https://l") && !fusszeile(null).includes("abbestellen"),
);
pruefe("Anrede und Gruß allein sind noch keine Nachricht", istStartText(startText("A B"), "A B") && !istStartText(`${startText("A B")}PS`, "A B"));

console.log("\n7. Versand und Stand");
const zahlen = zaehleStand([{ status: "GESENDET", anzahl: 3 }, { status: "BOUNCE", anzahl: 1 }, { status: "FEHLER", anzahl: 1 }, { status: "WARTEND", anzahl: 5 }]);
pruefe("Rückläufer zählen als nicht zugestellt", zahlen.gesamt === 10 && zahlen.gesendet === 3 && zahlen.fehler === 2 && zahlen.wartend === 5);
pruefe("höchstens 25 Mails in der Minute (Microsoft 365 nimmt 30)", 60_000 / VERSAND_ABSTAND_MS <= 25);
pruefe("die Dauer steht in Worten", dauerText(2) === "wenige Sekunden" && dauerText(25) === "etwa eine Minute" && dauerText(INFOMAIL_EMPFAENGER_MAX) === "etwa 20 Minuten");
const weg = (anders: Partial<Parameters<typeof infomailWeg>[0]>) =>
  infomailWeg({ gesamt: 4, gesendet: 4, wartend: 0, fehler: 0, ausgelassen: 0, stehtStill: false, dauer: "wenige Sekunden", darfSenden: true, ...anders });
pruefe("alles verschickt: Der Weg ist zu Ende", weg({}).ende?.wort === "An alle 4 verschickt" && weg({}).jetztDran === null);
pruefe(
  "wer inzwischen abbestellt hat, wird genannt, aber niemand muss etwas tun",
  weg({ gesendet: 3, ausgelassen: 1 }).ende?.wort === "An 3 von 4 verschickt" &&
    weg({ gesendet: 0, ausgelassen: 4 }).ende?.wort === "Nicht gesendet" &&
    zaehleStand([{ status: "AUSGELASSEN", anzahl: 1 }]).fehler === 0 &&
    versandStand("AUSGELASSEN").ton === "grau",
);
pruefe("solange es läuft, muss niemand etwas tun", weg({ gesendet: 1, wartend: 3 }).jetztDran?.bei === "Niemand");
pruefe(
  "steht der Versand still oder kam etwas nicht an, ist jemand dran",
  weg({ gesendet: 1, wartend: 3, stehtStill: true }).jetztDran?.bei === "Sie" &&
    weg({ gesendet: 3, fehler: 1 }).jetztDran?.dringlichkeit === "critical" &&
    weg({ gesendet: 3, fehler: 1, darfSenden: false }).jetztDran?.bei !== "Sie",
);
pruefe(
  "beim Schreiben: erst Empfänger, dann Nachricht, dann senden",
  [
    infomailSchreiben({ empfaenger: 0, nachrichtFertig: true }),
    infomailSchreiben({ empfaenger: 2, nachrichtFertig: false }),
    infomailSchreiben({ empfaenger: 2, nachrichtFertig: true }),
  ]
    .map((s) => s.schritte.findIndex((x) => x.status === "aktiv"))
    .join() === "0,1,2",
);
pruefe("die Kennung aus dem Browser ist eine UUID v4", /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(neueKennung()) && neueKennung() !== neueKennung());

console.log("\n8. Gesamtliste");
pruefe(
  "der Filter überlebt den Weg durch die Adresszeile",
  (() => {
    const f = { suche: "anna", stand: "fehler" as const, art: "infomail", person: "0f0f0f0f-0f0f-4f0f-8f0f-0f0f0f0f0f0f", seite: 3 };
    return JSON.stringify(leseVersandFilter(Object.fromEntries(new URL(versandAdresse(f), "http://x").searchParams))) === JSON.stringify(f);
  })(),
);
pruefe(
  "Unsinn in der Adresszeile gilt als kein Filter",
  JSON.stringify(leseVersandFilter({ stand: "x", art: "x", person: "' OR 1", seite: "-4" })) ===
    JSON.stringify({ suche: "", stand: "", art: "", person: null, seite: 1 }),
);
pruefe("jede Art hat einen Namen, jede Mail sagt, worum es ging", VERSAND_ARTEN.length === VORGAENGE.length + 1 && versandWas("INFOMAIL") === "Infomail" && versandWas(MAIL_VORLAGE.ANMELDUNG_ANGENOMMEN) === "Zusage" && versandWas(null) === "Beleg an das DMS");

console.log("\n9. Rechte und Schutz (Quelltext)");
const routen = (ordner: string): string[] =>
  readdirSync(ordner, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? routen(join(ordner, e.name)) : e.name === "route.ts" ? [join(ordner, e.name).replace(/\\/g, "/")] : [],
  );
{
  const offen = routen("src/app/api/infomails").filter((r) => !/pruefeZugriff\(RECHT\.MAIL_VERTEILER_SENDEN\)/.test(lies(r)));
  pruefe("Infomails verlangen MAIL_VERTEILER_SENDEN, nur das Abbestellen ist offen", offen.join() === "src/app/api/infomails/abbestellen/route.ts", offen);
  const gruppen = [...routen("src/app/api/gruppen"), "src/app/api/personen/[id]/gruppen/route.ts", "src/app/api/personen/[id]/infomails/route.ts"];
  const ohne = gruppen.filter((r) => {
    const text = lies(r);
    const wege = text.match(/export async function (POST|PUT|DELETE)/g)?.length ?? 0;
    return wege === 0 || (text.match(/pruefeZugriff\(RECHT\.PERSON_BEARBEITEN_ALLE\)/g)?.length ?? 0) < 1;
  });
  pruefe("Gruppen ändern nur Konten mit PERSON_BEARBEITEN_ALLE", gruppen.length === 5 && ohne.length === 0, { gruppen: gruppen.length, ohne });
  const io = lies("src/lib/infomail-io.ts");
  pruefe("der Token zum Abbestellen wird in gleichbleibender Zeit verglichen", /timingSafeEqual\(soll, ist\)/.test(io));
  pruefe(
    "gespeichert wird der Platzhalter, nie der persönliche Link",
    /text: personenText\(text, p, gehoertDazu\(p\) \? null : ABBESTELL_PLATZHALTER\)/.test(io) && ABBESTELL_PLATZHALTER.length > 5,
  );
  const audit = io.slice(io.indexOf('aktion: "INFOMAIL_VERSENDET"'), io.indexOf("return { ok: true, id: eingabe.id, anzahl: empfaenger.length, ausgelassen: gewuenscht.size - empfaenger.length, mitgeteilt };\n}"));
  pruefe("das unlöschbare Protokoll enthält weder Betreff noch Text", audit.includes("nachher:") && !/\b(betreff|text)\b\s*[,:}]/.test(audit.replace(/\/\/.*$/gm, "")), audit.slice(0, 400));
}

// Soll-Anzahl: fängt lautlos entfallene Prüfungen ab. Beim Ergänzen anheben.
const ERWARTET = 52;
const gelaufen = geprueft + 1;
pruefe(`alle ${ERWARTET} Prüfungen sind gelaufen`, gelaufen === ERWARTET, gelaufen);

console.log(`\n${geprueft} Prüfungen, ${fehlgeschlagen} fehlgeschlagen.\n`);
process.exit(fehlgeschlagen === 0 ? 0 : 1);
