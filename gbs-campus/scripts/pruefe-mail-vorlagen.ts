/**
 * Gegenprobe für den Mailkatalog (DB-frei): die Standardtexte, die Regeln für
 * Anpassungen, was am Ende verschickt wird, Testmail und Kopien — und dass
 * jeder Versand im Quelltext über den Katalog läuft.
 *
 * ACHTUNG beim Erweitern: Eine Prüfung beweist erst dann etwas, wenn sie ROT
 * wird, sobald man die geprüfte Regel in src/lib/mail-vorlagen.ts entfernt.
 */

import { readdirSync, readFileSync } from "fs";
import { join } from "path";
import { MAIL_VORLAGE, ROLLE } from "../src/lib/constants";
import {
  BETREFF_MAX,
  KOPIEN_MAX,
  MAIL_KATALOG,
  TEST_PRAEFIX,
  TEXT_MAX,
  VORGAENGE,
  adressenAusText,
  beispielWerte,
  empfaengerText,
  fuelleVorlage,
  istStandard,
  kopieText,
  mailDefinition,
  normalisiereText,
  pruefeAnpassung,
  pruefeMailText,
  testmailInhalt,
  wirksameVorlage,
  zerlegeVorlage,
  type AnpassungsEingabe,
  type MailAnpassung,
  type MailDefinition,
} from "../src/lib/mail-vorlagen";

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

function def(code: string): MailDefinition {
  const d = mailDefinition(code);
  if (!d) throw new Error(`${code} fehlt im Katalog`);
  return d;
}

const lies = (pfad: string) => readFileSync(pfad, "utf8");
function quelltext(ordner: string): string[] {
  return readdirSync(ordner, { withFileTypes: true }).flatMap((e) => {
    const pfad = join(ordner, e.name);
    return e.isDirectory() ? quelltext(pfad) : /\.(ts|tsx)$/.test(e.name) ? [pfad] : [];
  });
}

const STANDARD: MailAnpassung = { betreff: null, text: null, aktiv: true, rollen: [], kopienAn: [], antwortAn: null };
const eingabe = (d: MailDefinition, anders: Partial<AnpassungsEingabe> = {}): AnpassungsEingabe => ({
  betreff: d.betreff,
  text: d.text,
  aktiv: true,
  rollen: d.empfaenger.art === "ROLLEN" ? [...d.empfaenger.standard] : [],
  kopienAn: [],
  antwortAn: "",
  ...anders,
});

console.log("\n1. Der Katalog");
{
  const codes = MAIL_KATALOG.map((m) => m.code);
  pruefe("jeder Mailcode steht genau einmal im Katalog", [...codes].sort().join() === Object.values(MAIL_VORLAGE).sort().join(), codes);
  pruefe(
    "jeder Vorgang hat Mails, und jede Mail gehört zu einem bekannten Vorgang",
    VORGAENGE.every((v) => MAIL_KATALOG.some((m) => m.vorgang === v.code)) &&
      MAIL_KATALOG.every((m) => VORGAENGE.some((v) => v.code === m.vorgang)),
  );
  const fehlerhaft = MAIL_KATALOG.filter((m) => Object.keys(pruefeMailText(m, m.betreff, m.text)).length > 0);
  pruefe("jeder Standardtext hält die Regeln für Anpassungen selbst ein", fehlerhaft.length === 0, fehlerhaft.map((m) => m.code));
  const nichtNormal = MAIL_KATALOG.filter((m) => normalisiereText(m.text) !== m.text || normalisiereText(m.betreff) !== m.betreff);
  pruefe(
    "jeder Standardtext ist schon normalisiert (sonst gälte unverändertes Speichern als Anpassung)",
    nichtNormal.length === 0,
    nichtNormal.map((m) => m.code),
  );
  const PERSON = /name|mail|adresse|erreichbar|mitteilung|link|felder/i;
  const verraeterisch = MAIL_KATALOG.flatMap((m) => m.platzhalter.filter((p) => p.imBetreff && PERSON.test(p.name)).map((p) => `${m.code}.${p.name}`));
  pruefe("kein Platzhalter mit Personenbezug ist im Betreff erlaubt", verraeterisch.length === 0, verraeterisch);
  const unbenutzt = MAIL_KATALOG.flatMap((m) => m.platzhalter.filter((p) => !m.text.includes(`{{${p.name}}}`)).map((p) => `${m.code}.${p.name}`));
  pruefe("jeder angebotene Platzhalter kommt im Standardtext vor", unbenutzt.length === 0, unbenutzt);

  pruefe(
    "jede Mail erklärt, warum sie immer rausgeht oder was fehlt, wenn sie aus ist — nie beides, nie nichts",
    MAIL_KATALOG.every((m) => Boolean(m.immerAn) !== Boolean(m.wennAus)),
    MAIL_KATALOG.filter((m) => Boolean(m.immerAn) === Boolean(m.wennAus)).map((m) => m.code),
  );

  // Ein persönlicher Link ist der Zugang zum Konto.
  const geheim = MAIL_KATALOG.filter((m) => m.platzhalter.some((p) => p.beispiel.includes("#token=")));
  pruefe("die Mails mit persönlichem Link werden erkannt", geheim.length === 5, geheim.map((m) => m.code));
  pruefe(
    "Mails mit persönlichem Link: Link ist Pflicht, keine Kopie, nicht abschaltbar",
    geheim.every((m) => !m.kopieMoeglich && m.immerAn && m.platzhalter.find((p) => p.beispiel.includes("#token="))?.pflicht),
  );
  const SICHERHEIT = [
    MAIL_VORLAGE.PASSWORT_GEAENDERT,
    MAIL_VORLAGE.BANKVERBINDUNG_GEAENDERT,
    MAIL_VORLAGE.EMAIL_AENDERUNG_HINWEIS,
    MAIL_VORLAGE.EMAIL_AENDERUNG_ADRESSE_BELEGT,
    MAIL_VORLAGE.EMAIL_GEAENDERT_DURCH_VERWALTUNG,
  ];
  pruefe("Sicherheitshinweise lassen sich weder ausschalten noch kopieren", SICHERHEIT.every((c) => def(c).immerAn && !def(c).kopieMoeglich));
  pruefe(
    "der Hinweis „Adresse vergeben“ trägt keinen Namen (Art. 9) — auch nicht als Platzhalter",
    def(MAIL_VORLAGE.EMAIL_AENDERUNG_ADRESSE_BELEGT).platzhalter.every((p) => p.name === "adresse"),
  );
}

console.log("\n2. Absage");
{
  const absage = def(MAIL_VORLAGE.ANMELDUNG_ABGELEHNT);
  pruefe("die Absage bietet keinen Platzhalter für den internen Grund", absage.platzhalter.map((p) => p.name).join() === "vorname");
  pruefe("die Absage lässt sich ausschalten", !absage.immerAn);
  const route = lies("src/app/api/anmeldungen/[id]/entscheiden/route.ts");
  const werte = route.slice(route.indexOf("const versand = await versendeVorlage({"), route.indexOf("mailGesendet = versand"));
  pruefe("die Route gibt den Grund nicht an die Mail weiter", werte.length > 0 && !/grund/i.test(werte), werte);
  pruefe(
    "keine Absage an Personen ohne automatische Mails (verstorben, ausgeschlossen) und nur, wenn nicht abgewählt",
    /entscheidung\.absageSenden && person\.status\.automatikMails/.test(route) && /if \(mailVorgesehen\) \{\s*const versand/.test(route),
  );
  pruefe("der Dialog sagt, dass der Grund intern bleibt", /nur intern/i.test(lies("src/app/verwaltung/anmeldungen/entscheidung.tsx")));
}

console.log("\n3. Was sich speichern lässt");
{
  const link = def(MAIL_VORLAGE.MAGIC_LINK);
  const fehler = (d: MailDefinition, anders: Partial<AnpassungsEingabe>) => {
    const p = pruefeAnpassung(d, eingabe(d, anders));
    return p.ok ? {} : p.fehler;
  };
  pruefe("ein Anmeldelink ohne {{link}} wird abgelehnt", /\{\{link\}\}/.test(fehler(link, { text: "Hallo {{vorname}}" }).text ?? ""));
  pruefe("ein unbekannter Platzhalter wird genannt", /\{\{nachname\}\}/.test(fehler(link, { text: "{{nachname}} {{link}}" }).text ?? ""));
  pruefe("eine offene Klammer fällt auf", Boolean(fehler(link, { text: "{{vorname} {{link}}" }).text));
  pruefe("der Name im Betreff wird abgelehnt", Boolean(fehler(link, { betreff: "Zugang für {{vorname}}" }).betreff));
  pruefe("das Semester im Betreff ist erlaubt", !fehler(def(MAIL_VORLAGE.UEBERLEITUNG_EINLADUNG), { betreff: "{{semester}}: dabei?" }).betreff);
  pruefe(
    "ein Zeilenumbruch im Betreff wird abgelehnt (Kopfzeilen einschmuggeln)",
    Boolean(fehler(link, { betreff: "Zugang\nBcc: fremd@example.org" }).betreff),
  );
  pruefe("leerer Betreff und leerer Text werden abgelehnt", Boolean(fehler(link, { betreff: " " }).betreff) && Boolean(fehler(link, { text: "\n" }).text));
  pruefe(
    "zu lange Texte werden abgelehnt",
    Boolean(fehler(link, { betreff: "x".repeat(BETREFF_MAX + 1) }).betreff) && Boolean(fehler(link, { text: `{{link}}${"x".repeat(TEXT_MAX)}` }).text),
  );
  pruefe("ein Anmeldelink lässt sich nicht ausschalten", Boolean(fehler(link, { aktiv: false }).aktiv));
  pruefe("eine Kopie des Anmeldelinks wird abgelehnt", Boolean(fehler(link, { kopienAn: ["buero@example.org"] }).kopienAn));

  const zusage = def(MAIL_VORLAGE.ANMELDUNG_ANGENOMMEN);
  pruefe("eine ungültige Kopie-Adresse wird genannt", /kein-at/.test(fehler(zusage, { kopienAn: ["kein-at"] }).kopienAn ?? ""));
  pruefe(
    `höchstens ${KOPIEN_MAX} Kopien`,
    Boolean(fehler(zusage, { kopienAn: Array.from({ length: KOPIEN_MAX + 1 }, (_, i) => `b${i}@example.org`) }).kopienAn),
  );
  pruefe("eine ungültige Antwortadresse wird abgelehnt", Boolean(fehler(zusage, { antwortAn: "büro" }).antwortAn));
  const neu = def(MAIL_VORLAGE.ANMELDUNG_VERWALTUNG);
  pruefe("eine Mail an die Schule braucht mindestens eine Gruppe", Boolean(fehler(neu, { rollen: [], kopienAn: ["a@example.org"] }).rollen));
  const fremdeRolle = pruefeAnpassung(neu, eingabe(neu, { rollen: [ROLLE.SCHULLEITER, ROLLE.TEILNEHMER] }));
  pruefe(
    "Teilnehmer lassen sich nicht als Empfängergruppe eintragen",
    fremdeRolle.ok && fremdeRolle.anpassung.rollen.join() === ROLLE.SCHULLEITER,
    fremdeRolle,
  );

  const unveraendert = MAIL_KATALOG.filter((d) => {
    const p = pruefeAnpassung(d, eingabe(d));
    return !p.ok || !istStandard(p.anpassung);
  });
  pruefe("unverändert gespeichert ist keine Anpassung — ein besserer Standard kommt dort weiter an", unveraendert.length === 0, unveraendert.map((d) => d.code));
  const windows = pruefeAnpassung(zusage, eingabe(zusage, { text: `${zusage.text.replace(/\n/g, "\r\n")}  \n` }));
  pruefe("Zeilenenden und Leerraum am Rand machen noch keine Anpassung", windows.ok && istStandard(windows.anpassung));
  const locker = pruefeAnpassung(zusage, eingabe(zusage, { text: "Hallo {{ vorname }}!", kopienAn: ["Buero@Example.org", "buero@example.org"] }));
  pruefe(
    "{{ vorname }} mit Leerzeichen wird erkannt; doppelte Adressen fallen zusammen",
    locker.ok && locker.anpassung.text === "Hallo {{vorname}}!" && locker.anpassung.kopienAn.join() === "buero@example.org",
    locker,
  );
  pruefe("Adressen lassen sich mit Komma, Semikolon, Leerzeichen oder Zeile trennen", adressenAusText(" a@x.de, b@x.de;c@x.de\nd@x.de ").length === 4);
}

console.log("\n4. Was verschickt wird");
{
  const zusage = def(MAIL_VORLAGE.ANMELDUNG_ANGENOMMEN);
  const link = def(MAIL_VORLAGE.MAGIC_LINK);
  const neu = def(MAIL_VORLAGE.ANMELDUNG_VERWALTUNG);
  const ohne = wirksameVorlage(zusage, null);
  pruefe("ohne Anpassung gilt der Standard", ohne.text === zusage.text && ohne.aktiv && !ohne.textAngepasst && !ohne.empfaengerAngepasst);
  const mit = wirksameVorlage(zusage, { ...STANDARD, text: "Willkommen, {{vorname}}!", antwortAn: "leitung@example.org" });
  pruefe(
    "eine Anpassung überlagert nur, was sie nennt",
    mit.text === "Willkommen, {{vorname}}!" && mit.betreff === zusage.betreff && mit.textAngepasst && mit.antwortAn === "leitung@example.org",
  );
  const kaputt = wirksameVorlage(link, { ...STANDARD, text: "Hallo {{vorname}}" });
  pruefe("eine gespeicherte Anpassung ohne Pflicht-Link wird nicht verschickt — es gilt der Standard", kaputt.text === link.text && kaputt.anpassungUngueltig);
  const erzwungen = wirksameVorlage(link, { ...STANDARD, aktiv: false, kopienAn: ["fremd@example.org"], antwortAn: "fremd@example.org" });
  pruefe(
    "auch an der Prüfung vorbei gespeichert: Anmeldelink bleibt an, ohne Kopie, ohne fremde Antwortadresse",
    erzwungen.aktiv && erzwungen.kopienAn.length === 0 && erzwungen.antwortAn === null,
  );
  pruefe(
    "unbekannte Rollen in der Datenbank fallen auf den Standard zurück",
    wirksameVorlage(neu, { ...STANDARD, rollen: ["TEILNEHMER"] }).rollen.join() === "SCHULLEITER,VERWALTUNG",
  );
  pruefe(
    "eingesetzte Werte werden nicht noch einmal ersetzt (ein Name „{{link}}“ holt keinen Link)",
    fuelleVorlage("{{name}} {{link}}", { name: "{{link}}", link: "geheim" }) === "{{link}} geheim",
  );
  pruefe("ein fehlender Wert bleibt sichtbar stehen", fuelleVorlage("{{fehlt}}", {}) === "{{fehlt}}");
}

console.log("\n5. Testmail, Vorschau und Kopien");
{
  const BASIS = "https://campus.example.org";
  const rest = MAIL_KATALOG.filter((d) => {
    const { betreff, text } = testmailInhalt(d, d.betreff, d.text, BASIS);
    return /\{\{/.test(betreff + text) || !betreff.startsWith(TEST_PRAEFIX) || !text.includes("Beispiele");
  });
  pruefe("jede Testmail ist gekennzeichnet und lässt keinen Platzhalter offen", rest.length === 0, rest.map((d) => d.code));
  const schulmail = MAIL_KATALOG.flatMap((d) => d.platzhalter).filter((p) => p.beispiel.includes("@") && !/@example\.org$/.test(p.beispiel));
  pruefe("Beispieladressen liegen auf example.org, die niemandem gehört", schulmail.length === 0, schulmail);
  pruefe("Beispiellinks zeigen auf das eigene Portal", beispielWerte(def(MAIL_VORLAGE.MAGIC_LINK), BASIS).link.startsWith(`${BASIS}/anmelden/token`));
  pruefe(
    "die Vorschau zerlegt jeden Text verlustfrei",
    MAIL_KATALOG.every((d) => zerlegeVorlage(d.text).map((t) => (t.art === "text" ? t.text : `{{${t.name}}}`)).join("") === d.text),
  );
  pruefe(
    "die Liste nennt Empfänger und weitere Adressen",
    empfaengerText(def(MAIL_VORLAGE.ANMELDUNG_VERWALTUNG), { rollen: ["SCHULLEITER"], kopienAn: ["a@example.org"] }) ===
      "An Schulleitung und eine weitere Adresse",
  );
  pruefe("eine Kopie nennt in der ersten Zeile, an wen das Original ging", kopieText("a@example.org", "Text").split("\n")[0].includes("a@example.org"));

  const pflege = lies("src/lib/mail-vorlagen-pflege.ts");
  const test = pflege.slice(pflege.indexOf("export async function sendeVorlagenTest"));
  pruefe("die Testmail geht nur an die eigene Adresse, gedrosselt", /an: akteur\.email,/.test(test) && /drosselUeberschritten\(/.test(test));
  const testRoute = lies("src/app/api/einstellungen/mails/[code]/testmail/route.ts");
  pruefe(
    "die Route nimmt nur Betreff und Text entgegen, keine Empfängeradresse",
    /const Eingabe = z\.object\(\{ betreff: z\.string\(\)\.max\(2_000\), text: z\.string\(\)\.max\(50_000\) \}\);/.test(testRoute),
  );
}

console.log("\n6. Ein Versandweg (Quelltext)");
{
  const dateien = quelltext("src").map((pfad) => ({ pfad: pfad.replace(/\\/g, "/"), text: lies(pfad) }));
  const direkt = dateien.filter((d) => /\bsendeMail\(/.test(d.text)).map((d) => d.pfad).sort();
  pruefe(
    "sendeMail rufen nur Mailer, Verteiler, mail-vorlagen-io, die Infomails und der DMS-Versand auf",
    direkt.join() === "src/lib/dms.ts,src/lib/infomail-io.ts,src/lib/mail-vorlagen-io.ts,src/lib/mailer.ts,src/lib/verteiler.ts",
    direkt,
  );
  const io = lies("src/lib/mail-vorlagen-io.ts");
  pruefe("eine ausgeschaltete Mail geht nicht raus", /if \(!vorlage\.aktiv\) return \{ gesendet: false, ausgeschaltet: true \};/.test(io));
  pruefe("Kopien erst nach dem Original und ohne Personenbezug im Versandprotokoll", /if \(gesendet\) await sendeKopien\(/.test(io) && /personId: null, vorlageCode/.test(io));
  const unbenutzt = Object.entries(MAIL_VORLAGE)
    .filter(([name]) => !dateien.some((d) => !/constants\.ts|mail-vorlagen\.ts/.test(d.pfad) && d.text.includes(`MAIL_VORLAGE.${name}`)))
    .map(([name]) => name);
  pruefe("jede Mail im Katalog wird irgendwo verschickt", unbenutzt.length === 0, unbenutzt);
  for (const route of ["route.ts", "testmail/route.ts", "zuruecksetzen/route.ts"]) {
    pruefe(`api/einstellungen/mails/[code]/${route} verlangt MAIL_VORLAGEN_BEARBEITEN`, /pruefeZugriff\(RECHT\.MAIL_VORLAGEN_BEARBEITEN\)/.test(lies(`src/app/api/einstellungen/mails/[code]/${route}`)));
  }
}

// Soll-Anzahl: fängt lautlos entfallene Prüfungen ab. Beim Ergänzen anheben.
const ERWARTET = 58;
const gelaufen = geprueft + 1;
pruefe(`alle ${ERWARTET} Prüfungen sind gelaufen`, gelaufen === ERWARTET, gelaufen);

console.log(`\n${geprueft} Prüfungen, ${fehlgeschlagen} fehlgeschlagen.\n`);
process.exit(fehlgeschlagen === 0 ? 0 : 1);
