/**
 * Gegenprobe für die Honorar-Abrechnung (DB-frei): der Zahlungsbeleg (Positionen,
 * Summe, IBAN in Vierergruppen), die hinterlegte Grundlage (Recht) und die
 * Korrekturwege aus Code-Review 4 — Sperre des Dozentenwechsels an abgerechneten
 * Abenden und Storno (M11), Nachversand des Belegs an FiBu und DMS mit ehrlicher
 * Rückmeldung (M12) — sowie die HTTP-Codes der Schreibwege und die Oberflächen-
 * Absicherung (Rückfragen, gesperrte Genehmigung, Hinweis ohne Adresse). Die
 * Fahrtkosten selbst: `pruefe-fahrtkosten.ts`, der ganze Weg: `pruefe-honorar-antrag-db.ts`.
 *
 * ACHTUNG beim Erweitern: Eine Prüfung beweist erst dann etwas, wenn sie ROT
 * wird, sobald man die geprüfte Regel entfernt.
 */

import { readFileSync } from "fs";
import {
  baueAbrechnungBelegBloecke,
  baueAbrechnungDmsMail,
  fibuWerte,
  ibanGekuerzt,
  type AbrechnungBelegDaten,
} from "../src/lib/honorar-abrechnung-beleg";
import {
  dozentWechselSperre,
  belegVersandText,
  istBelegVersand,
  nichtEingerichtetText,
  nachversandErgebnis,
  pruefeAbrechnungNachversand,
  statusFuer,
  stornoRueckfrage,
} from "../src/lib/honorar-korrektur";
import { honorarWeg } from "../src/lib/klarer-weg";
import { erzeugePdf } from "../src/lib/pdf";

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

const d = (iso: string) => new Date(iso);

console.log("\n1. Zahlungsbeleg (Positionen, Summe, IBAN)");
const daten: AbrechnungBelegDaten = {
  belegNr: "HONA-2026-07-30-ABCD1234",
  erzeugtAm: d("2026-07-30T10:00:00"),
  dozent: "Dozento, Dora",
  semester: "Herbstsemester 2026",
  statusText: "Genehmigt",
  kontoinhaber: "Dora Dozento",
  iban: "DE02120300000000202051",
  eingereichtVon: "Dozento, Dora",
  eingereichtAm: d("2026-07-29T09:00:00"),
  freigegebenVon: "Schulleita, Sven",
  freigegebenAm: d("2026-07-30T10:00:00"),
  ausgezahltAm: null,
  posten: [
    { datum: d("2026-08-25T19:00:00"), fach: "Bibelkunde Altes Testament", betrag: 60 },
    { datum: d("2026-09-01T19:00:00"), fach: "Kirchengeschichte", betrag: 70 },
  ],
  summe: 130,
  fahrten: [
    { tag: d("2026-08-25T12:00:00"), bezeichnung: "Auto", art: "KILOMETER", strecke: "Bielefeld – Minden und zurück", kmZehntel: 964, satzCent: 30, betragCent: 2892, anlagen: [] },
    { tag: d("2026-09-01T12:00:00"), bezeichnung: "Zug", art: "BELEG", strecke: null, kmZehntel: null, satzCent: null, betragCent: 1480, anlagen: ["HONA-2026-07-30-ABCD1234-Anlage-1.pdf"] },
  ],
  fahrtkostenCent: 4372,
  notiz: "Am 1. September war die Straße gesperrt.",
};
const bloecke = baueAbrechnungBelegBloecke(daten);
const alsText = JSON.stringify(bloecke);
pruefe("der Beleg hat einen Titel-Block", bloecke.some((b) => b.art === "titel"));
pruefe("die Beleg-Nummer steht im Beleg", alsText.includes("HONA-2026-07-30-ABCD1234"));
pruefe("der Dozent steht im Beleg", alsText.includes("Dozento, Dora"));
pruefe("der Kontoinhaber steht im Beleg", alsText.includes("Dora Dozento"));
pruefe("die IBAN steht in Vierergruppen im Beleg", alsText.includes("DE02 1203 0000 0000 2020 51"));
pruefe("beide Positionen (Fach) stehen im Beleg", alsText.includes("Bibelkunde Altes Testament") && alsText.includes("Kirchengeschichte"));
pruefe("die unterschiedlichen Beträge je Abend stehen im Beleg", alsText.includes("60 €") && alsText.includes("70 €"));
pruefe("die Summe des Honorars (130 €) steht im Beleg", alsText.includes("130 €"));
pruefe("der Gesamtbetrag aus Honorar und Fahrtkosten steht zuerst, unter „Zu zahlen“", alsText.includes("173,72 €") && alsText.indexOf("Zu zahlen") < alsText.indexOf("Unterrichtsabend"));
pruefe("Kilometergeld steht mit seiner Rechnung da", alsText.includes("96,4 km × 0,30 €") && alsText.includes("28,92 €") && alsText.includes("Bielefeld – Minden und zurück"));
pruefe("die Zugfahrt verweist auf ihre Anlage", alsText.includes("laut Beleg") && alsText.includes("Anlage 1") && alsText.includes("Anlagen zu diesem Beleg: HONA-2026-07-30-ABCD1234-Anlage-1.pdf"));
pruefe("die Bemerkung des Dozenten steht im Beleg", alsText.includes("Straße gesperrt"));
const ohneFahrt = JSON.stringify(baueAbrechnungBelegBloecke({ ...daten, fahrten: [], fahrtkostenCent: 0, notiz: null }));
pruefe("ohne Fahrten keine Fahrtkosten-Tabelle, und der Betrag ohne Nachkommastellen", !ohneFahrt.includes("Fahrtkosten") && ohneFahrt.includes('"130 €"'));
const nurFahrt = JSON.stringify(baueAbrechnungBelegBloecke({ ...daten, posten: [], summe: 0 }));
pruefe("nur Fahrtkosten: keine leere Honorar-Tabelle", !nurFahrt.includes("Unterrichtsabend") && nurFahrt.includes("43,72 €"));
pruefe("die gekürzte IBAN lässt sich wiedererkennen, aber nicht abschreiben", ibanGekuerzt("DE02120300000000202051") === "DE02 **** 2051");
const portal = JSON.stringify(baueAbrechnungBelegBloecke({ ...daten, iban: ibanGekuerzt(daten.iban), portalKopie: true }));
pruefe("die Kopie aus dem Portal nennt nur die gekürzte IBAN und sagt das", portal.includes("DE02 **** 2051") && !portal.includes("1203") && portal.includes("die IBAN ist gekürzt"));
pruefe("wer eingereicht und wer genehmigt hat, steht im Beleg", alsText.includes("Schulleita, Sven") && alsText.includes("von Dozento, Dora"));
pruefe("der Erstbeleg trägt keinen Nachversand-Vermerk", !alsText.includes("NACHVERSAND"));
const nachText = JSON.stringify(baueAbrechnungBelegBloecke({ ...daten, nachversand: "FIBU" }));
pruefe(
  "Nachversand: das PDF selbst trägt „NACHVERSAND – Kopie … nicht erneut anweisen“ mit der Beleg-Nr",
  nachText.includes(`NACHVERSAND – Kopie des Belegs ${daten.belegNr}, nicht erneut anweisen`),
);
const pdf = erzeugePdf(bloecke);
pruefe("erzeugePdf liefert eine gültige PDF (Kopf %PDF)", pdf.subarray(0, 5).toString("latin1") === "%PDF-");
pruefe("die PDF ist nicht leer", pdf.length > 500);

console.log("\n2. Das Recht HONORAR_ABRECHNEN ist geseedet und den richtigen Rollen zugeordnet");
let seed = "";
try {
  seed = readFileSync("prisma/seed.ts", "utf8");
} catch {
  seed = "";
}
function rechteVon(rolle: string): string {
  const treffer = seed.match(new RegExp(`code: "${rolle}"[\\s\\S]*?rechte: \\[([^\\]]*)\\]`));
  return treffer ? treffer[1] : "";
}
pruefe("seed.ts ist lesbar", seed.length > 0);
pruefe(
  "HONORAR_ABRECHNEN ist als Recht im Bereich FINANZEN angelegt",
  /code: RECHT\.HONORAR_ABRECHNEN,[\s\S]{0,140}bereich: "FINANZEN"/.test(seed),
);
pruefe("die Schulleitung darf abrechnen", rechteVon("SCHULLEITER").includes("HONORAR_ABRECHNEN"));
pruefe("die Verwaltung darf abrechnen", rechteVon("VERWALTUNG").includes("HONORAR_ABRECHNEN"));
pruefe(
  "der Teilnehmer darf NICHT abrechnen",
  rechteVon("TEILNEHMER").length > 0 && !rechteVon("TEILNEHMER").includes("HONORAR_ABRECHNEN"),
);

pruefe(
  "genehmigen darf nur die Schulleitung, beantragen nur der Dozent",
  rechteVon("SCHULLEITER").includes("HONORAR_GENEHMIGEN") &&
    !rechteVon("VERWALTUNG").includes("HONORAR_GENEHMIGEN") &&
    !rechteVon("DOZENT").includes("HONORAR_GENEHMIGEN") &&
    rechteVon("DOZENT").includes("HONORAR_BEANTRAGEN_EIGENE") &&
    !rechteVon("TEILNEHMER").includes("HONORAR_BEANTRAGEN_EIGENE"),
);

console.log("\n3. Dozentenwechsel an einem abgerechneten Abend (M11)");
pruefe("nicht abgerechnet: der Dozent lässt sich frei umhängen", dozentWechselSperre("dozent-a", "dozent-b", null) === null);
pruefe(
  "abgerechnet, aber derselbe Dozent (reine Fach-Korrektur): erlaubt",
  dozentWechselSperre("dozent-a", "dozent-a", "OFFEN") === null,
);
pruefe("abgerechnet, Dozent nicht mitgeschickt: erlaubt", dozentWechselSperre("dozent-a", undefined, "FREIGEGEBEN") === null);
const sperreOffen = dozentWechselSperre("dozent-a", "dozent-b", "OFFEN");
pruefe(
  "OFFENE Abrechnung: anderer Dozent gesperrt, Meldung verweist auf Storno und Zurückgeben",
  sperreOffen !== null && sperreOffen.includes("stornieren") && sperreOffen.includes("zurückgeben"),
  sperreOffen,
);
pruefe("ZURÜCKGEGEBENE Abrechnung: ebenso gesperrt", dozentWechselSperre("dozent-a", "dozent-b", "ZURUECKGEGEBEN") === sperreOffen);
const sperreFrei = dozentWechselSperre("dozent-a", "dozent-b", "FREIGEGEBEN");
pruefe(
  "GENEHMIGTE Abrechnung: gesperrt, ohne Verweis auf einen Storno (den es dafür nicht gibt)",
  sperreFrei !== null && !sperreFrei.includes("stornieren"),
  sperreFrei,
);
pruefe("auch das Entfernen des Dozenten (null) ist bei einem abgerechneten Abend gesperrt", dozentWechselSperre("dozent-a", null, "AUSGEZAHLT") !== null);

console.log("\n4. Nachversand des Zahlungsbelegs: wann erlaubt (M12)");
const mitBeleg = { belegNr: "HONA-2026-07-30-ABCD1234", dmsGesendetAm: null, fibuGesendetAm: null };
pruefe("OFFEN: kein Nachversand (es gibt noch keinen Beleg)", pruefeAbrechnungNachversand({ ...mitBeleg, status: "OFFEN" }, "FIBU") !== null);
pruefe("ZURÜCKGEGEBEN: kein Nachversand", pruefeAbrechnungNachversand({ ...mitBeleg, status: "ZURUECKGEGEBEN" }, "FIBU") !== null);
pruefe("FREIGEGEBEN, Beleg nicht angekommen: Nachversand erlaubt", pruefeAbrechnungNachversand({ ...mitBeleg, status: "FREIGEGEBEN" }, "FIBU") === null);
pruefe("AUSGEZAHLT, Beleg nicht angekommen: Nachversand erlaubt", pruefeAbrechnungNachversand({ ...mitBeleg, status: "AUSGEZAHLT" }, "DMS") === null);
pruefe(
  "bereits gesendet: kein zweiter Versand",
  pruefeAbrechnungNachversand({ ...mitBeleg, status: "FREIGEGEBEN", dmsGesendetAm: d("2026-07-30T10:05:00") }, "DMS") !== null,
);
pruefe(
  "FiBu und DMS zählen getrennt: Was im DMS liegt, kann der Buchhaltung noch fehlen",
  pruefeAbrechnungNachversand({ ...mitBeleg, status: "FREIGEGEBEN", dmsGesendetAm: d("2026-07-30T10:05:00") }, "FIBU") === null,
);
pruefe("ohne Beleg-Nr: kein Nachversand", pruefeAbrechnungNachversand({ status: "FREIGEGEBEN", belegNr: null, dmsGesendetAm: null, fibuGesendetAm: null }, "FIBU") !== null);

console.log("\n5. Nachversand: Ausgang → Antwort der Route");
const gesendet = nachversandErgebnis("HONA-X", "GESENDET", "FIBU");
pruefe("gesendet ⇒ ok mit derselben Beleg-Nr", gesendet.ok && gesendet.belegNr === "HONA-X", gesendet);
const gescheitert = nachversandErgebnis("HONA-X", "FEHLGESCHLAGEN", "FIBU");
pruefe(
  "nicht zugestellt ⇒ 500; die Ursache sieht der Administrator (Betrieb ist nur für ihn erreichbar)",
  !gescheitert.ok &&
    statusFuer(gescheitert.code) === 500 &&
    gescheitert.meldung.includes("Administrator") &&
    gescheitert.meldung.includes("Betrieb"),
  gescheitert,
);
const ohneAdresse = nachversandErgebnis("HONA-X", "KEINE_ADRESSE", "FIBU");
pruefe(
  "keine Adresse ⇒ 500 mit Verweis auf Einstellungen → E-Mail-Versand",
  !ohneAdresse.ok && statusFuer(ohneAdresse.code) === 500 && ohneAdresse.meldung.includes("Adresse der Finanzbuchhaltung") && ohneAdresse.meldung.includes("Einstellungen → E-Mail-Versand"),
  ohneAdresse,
);
const laeuft = nachversandErgebnis("HONA-X", "LAEUFT", "FIBU");
pruefe("läuft gerade (Sperre belegt) ⇒ 409", !laeuft.ok && statusFuer(laeuft.code) === 409, laeuft);
const schon = nachversandErgebnis("HONA-X", "SCHON_GESENDET", "FIBU");
pruefe("inzwischen gesendet ⇒ 409", !schon.ok && statusFuer(schon.code) === 409, schon);
pruefe("unbekannte Abrechnung ⇒ 404", statusFuer("fehlt") === 404);
pruefe("fachliche Eingabe-Ablehnung ⇒ 400, Konflikt ⇒ 409", statusFuer("eingabe") === 400 && statusFuer("konflikt") === 409);

console.log("\n6. Rückmeldung nach Freigabe/Genehmigung: der echte Ausgang (M12)");
const textFehl = belegVersandText("HONA-X", "FEHLGESCHLAGEN", "FIBU");
pruefe(
  "nicht zugestellt: keine pauschale Ursache „E-Mail noch nicht eingerichtet“",
  !textFehl.includes("noch nicht eingerichtet"),
  textFehl,
);
pruefe(
  "nicht zugestellt: verweist für die Ursache auf den Administrator (Betrieb) und nennt „Beleg erneut senden“",
  textFehl.includes("Administrator") && textFehl.includes("Betrieb") && textFehl.includes("Beleg erneut senden"),
  textFehl,
);
pruefe(
  "keine Adresse: nennt die fehlende und verweist auf Einstellungen → E-Mail-Versand",
  belegVersandText("HONA-X", "KEINE_ADRESSE", "DMS").includes("DMS-Adresse") && belegVersandText("HONA-X", "KEINE_ADRESSE", "FIBU").includes("Einstellungen → E-Mail-Versand"),
);
const textOk = belegVersandText("HONA-X", "GESENDET", "FIBU");
pruefe("gesendet: meldet den Versand ohne Einschränkung", textOk.includes("gesendet") && !textOk.includes("nicht"), textOk);
pruefe(
  "?freigabe= nimmt nur echte Versand-Ausgänge an",
  ["GESENDET", "KEINE_ADRESSE", "FEHLGESCHLAGEN", "LAEUFT"].every((w) => istBelegVersand(w)) &&
    !istBelegVersand("SCHON_GESENDET") &&
    !istBelegVersand("<script>") &&
    !istBelegVersand(undefined),
);
pruefe(
  "ohne Adresse: Hinweis nennt die Einstellungen und den Administrator statt eines Knopfs, der sicher scheitert",
  (["FIBU", "DMS"] as const).every(
    (z) => nichtEingerichtetText(z).includes("Einstellungen → E-Mail-Versand") && nichtEingerichtetText(z).includes("Administrator"),
  ),
);

console.log("\n7. Begleitmails ans DMS und an die Finanzbuchhaltung (Erstversand und Nachversand)");
const mailErst = baueAbrechnungDmsMail(daten);
const mailNach = baueAbrechnungDmsMail({ ...daten, nachversand: "DMS" });
pruefe("der Betreff trägt die Beleg-Nr", mailErst.betreff.includes(daten.belegNr) && mailNach.betreff.includes(daten.belegNr));
pruefe(
  "kein Dozentenname im Betreff (email_versand wird von der Anonymisierung nicht erfasst)",
  !mailErst.betreff.includes("Dozento") && !mailNach.betreff.includes("Dozento"),
  [mailErst.betreff, mailNach.betreff],
);
pruefe("Erstversand: ohne Nachversand-Vermerk", !mailErst.betreff.includes("Nachversand") && !mailErst.text.includes("NACHVERSAND"));
pruefe(
  "Nachversand: Vermerk im Betreff und Warnung vor doppelter Anweisung im Text",
  mailNach.betreff.includes("Nachversand") && mailNach.text.includes("nicht erneut anweisen"),
  mailNach,
);
pruefe("der Anhang heißt wie die Beleg-Nr", mailErst.dateiname === `${daten.belegNr}.pdf`);

const werte = fibuWerte(daten);
pruefe(
  "die Mail an die Finanzbuchhaltung nennt alles: Beträge, jeden Abend, jede Fahrt, die Genehmigung und die Anlagen",
  werte.honorar === "130 € (2 Abende)" &&
    werte.fahrtkosten === "43,72 € (2 Fahrten)" &&
    werte.gesamt === "173,72 €" &&
    werte.abende.split("\n").length === 2 &&
    /Auto · Bielefeld – Minden und zurück · 96,4 km × 0,30 € · 28,92 €/.test(werte.fahrten) &&
    /Schulleita, Sven/.test(werte.genehmigung) &&
    werte.anlagen === `${daten.belegNr}.pdf\n${daten.belegNr}-Anlage-1.pdf`,
  werte,
);
pruefe("die IBAN steht nur im PDF, nie im Mailtext", !JSON.stringify(werte).includes("DE02") && !mailErst.text.includes("DE02"));
pruefe("ohne Fahrten und Bemerkung stehen dort Wörter statt Lücken", (() => {
  const w = fibuWerte({ ...daten, fahrten: [], fahrtkostenCent: 0, notiz: null });
  return w.fahrten === "keine" && w.fahrtkosten === "keine" && w.bemerkung === "–" && w.anlagen === `${daten.belegNr}.pdf`;
})());

console.log("\n8. Die Regeln sind an den Schreibpfaden verdrahtet (Quelltext)");
function lies(pfad: string): string {
  try {
    return readFileSync(pfad, "utf8");
  } catch {
    return "";
  }
}
const terminPut = lies("src/app/api/stundenplan/termine/[id]/route.ts").split("export async function DELETE")[0];
pruefe(
  "der Termin-PUT prüft den Dozentenwechsel gegen den Abrechnungsposten, unter Zeilensperre (FOR UPDATE)",
  /dozentWechselSperre\(/.test(terminPut) && /honorarAbrechnungPosten/.test(terminPut) && /FOR UPDATE/.test(terminPut),
);
const abrIo = lies("src/lib/honorar-abrechnung-io.ts");
const antragIo = lies("src/lib/honorar-antrag-io.ts");
pruefe(
  "das Anlegen prüft im selben Zug die Dozentenzuordnung der Abende (Gegenprobe) — für Antrag und Verwaltung gemeinsam",
  /export async function legeAbrechnungAn\([\s\S]{0,700}unterrichtstermin\.count\(\{[\s\S]{0,120}dozentId[\s\S]{0,200}throw new ZuordnungGeaendert/.test(abrIo) &&
    /legeAbrechnungAn\(tx,/.test(abrIo) &&
    /legeAbrechnungAn\(/.test(antragIo),
);
pruefe(
  "der Storno löscht atomar nur Zurückgegebene und Offene, die nicht der Dozent selbst gestellt hat (bedingtes deleteMany)",
  /loescheAbrechnung\(abrechnungId, \{\s*OR: \[\s*\{ status: "ZURUECKGEGEBEN" \},\s*\{ status: "OFFEN", OR: \[\{ erstelltVonId: null \}, \{ erstelltVonId: \{ not: a\.dozentId \} \}\] \}/.test(abrIo) &&
    /tx\.honorarAbrechnung\.deleteMany\(\{ where: \{ id, \.\.\.bedingung \} \}\)/.test(abrIo),
);
pruefe(
  "Genehmigung und Nachversand senden über denselben Weg unter der Beleg-Sperre, je Ziel eine",
  (abrIo.match(/versendeAbrechnungsBeleg\(/g) ?? []).length === 3 && /mitDmsSperre\(`honorar-abrechnung:\$\{abrechnungId\}:\$\{alsFibu \? "FIBU" : "DMS"\}`/.test(abrIo),
);
pruefe(
  "genehmigt wird genau die gesehene Fassung: Der Statuswechsel hängt am eingereichtAm aus der Seite",
  (abrIo.match(/status: "OFFEN", eingereichtAm: /g) ?? []).length === 2 && /pruefeGenehmiger\(a, akteur\)/.test(abrIo),
);
pruefe(
  "die Finanzbuchhaltung bekommt den Beleg vor dem DMS, und eine fehlende Anlage bricht den Versand ab",
  abrIo.indexOf('versucheVersand(a.id, bank.iban, "FIBU"') < abrIo.indexOf('versucheVersand(a.id, bank.iban, "DMS"') && /if \(!inhalt\) throw new Error/.test(abrIo),
);
pruefe(
  "unter der Sperre liest der Abrechnungs-Versand über tx und reicht den Nachversand ins PDF",
  /ladeBelegDaten\(tx, abrechnungId, iban, \{ nachversand: nachversand \? ziel : undefined \}\)/.test(abrIo) && /, client\);\n  const nameVon/.test(abrIo) && /notiz: a\.notiz,\s*\.\.\.art,/.test(abrIo),
);
pruefe(
  "scheitert nach der angenommenen Mail die Sperr-Transaktion, wird der Zeitpunkt bedingt nachgetragen (kein FEHLGESCHLAGEN)",
  /honorarAbrechnung\.updateMany\(\{ where: \{ id, \[feld\]: null \}/.test(abrIo) && /if \(!am\) throw fehler;/.test(abrIo) && /haltFest\(prisma, abrechnungId, felder, am\)/.test(abrIo),
);
pruefe(
  "die Schreibwege tragen einen Code: fehlt (404), recht (403), konflikt (409), server (500), eingabe (400)",
  /const FEHLT = \{ ok: false, code: "fehlt", meldung: "Diese Abrechnung gibt es nicht\." \} as const;/.test(abrIo) &&
    (abrIo.match(/if \(!a\) return FEHLT;/g) ?? []).length === 4 &&
    /\{ ok: false, code: "recht", meldung: sperre \}/.test(abrIo) &&
    /code: "server",\s*meldung: "Die Bankverbindung ist nicht lesbar/.test(abrIo) &&
    (abrIo.match(/code: "konflikt", meldung: VERALTET/g) ?? []).length === 3 &&
    /code: "eingabe",\s*meldung: "Für diesen Dozenten gibt es in diesem Semester keine offenen/.test(abrIo) &&
    /code: "konflikt",\s*meldung: "Die Abrechnung konnte nicht angelegt werden — ein Abend wurde zwischenzeitlich schon abgerechnet/.test(abrIo) &&
    /code: "konflikt", meldung: "Nur eine genehmigte Abrechnung kann als ausgezahlt markiert werden\."/.test(abrIo),
);
const schreibRouten = [
  lies("src/app/api/honorar/abrechnungen/route.ts"),
  lies("src/app/api/honorar/abrechnungen/[id]/genehmigen/route.ts"),
  lies("src/app/api/honorar/abrechnungen/[id]/zurueckgeben/route.ts"),
  lies("src/app/api/honorar/abrechnungen/[id]/auszahlen/route.ts"),
];
pruefe(
  "Abrechnen, Genehmigen, Zurückgeben und Auszahlen bilden das fachliche Nein über statusFuer ab (nicht pauschal 400)",
  schreibRouten.every(
    (q) => /if \(!ergebnis\.ok\) return fehler\(ergebnis\.meldung, statusFuer\(ergebnis\.code\)\);/.test(q) && !/fehler\(ergebnis\.meldung, 400\)/.test(q),
  ),
);
const stornoRoute = lies("src/app/api/honorar/abrechnungen/[id]/route.ts");
pruefe(
  "die Storno-Route (DELETE) verlangt HONORAR_ABRECHNEN",
  /export async function DELETE/.test(stornoRoute) && /RECHT\.HONORAR_ABRECHNEN/.test(stornoRoute) && /storniereAbrechnung\(/.test(stornoRoute),
);
const nachsendeRoute = lies("src/app/api/honorar/abrechnungen/[id]/beleg-senden/route.ts");
pruefe(
  "nachsenden darf, wer genehmigt, sonst nur mit HONORAR_ABRECHNEN und BANKVERBINDUNG_LESEN",
  /hatRecht\(benutzer, RECHT\.HONORAR_GENEHMIGEN\) \|\|\s*\(hatRecht\(benutzer, RECHT\.HONORAR_ABRECHNEN\) && hatRecht\(benutzer, RECHT\.BANKVERBINDUNG_LESEN\)\)/.test(nachsendeRoute) &&
    /sendeAbrechnungsBelegNach\(/.test(nachsendeRoute),
);
const entscheiden = lies("src/app/verwaltung/honorar/abrechnungen/[id]/entscheiden.tsx");
const satzForm = lies("src/app/verwaltung/honorar/saetze/satz-form.tsx");
const detailSeite = lies("src/app/verwaltung/honorar/abrechnungen/[id]/page.tsx");
pruefe(
  "Genehmigung (über die Detailseite) und Satz-Formular melden den echten Ausgang (belegVersandText) statt der pauschalen Ursache",
  [detailSeite, satzForm].every((q) => q.includes("belegVersandText(")) &&
    [entscheiden, detailSeite, satzForm].every((q) => q.length > 0 && !q.includes("noch nicht eingerichtet")),
);
pruefe(
  "„Genehmigen“ gibt den Ausgang als ?freigabe= weiter (der Knopf hängt nach dem Statuswechsel aus)",
  /router\.replace\(`\/verwaltung\/honorar\/abrechnungen\/\$\{abrechnungId\}\?freigabe=\$\{antwort\.daten\.fibu\}`\)/.test(entscheiden) &&
    !/router\.refresh\(\)/.test(entscheiden.split("async function zurueckgeben")[0]),
);
pruefe(
  "Genehmigen und Zurückgeben nennen beide den gesehenen Stand, Zurückgeben geht nur mit Grund",
  /rumpf: \{ stand \}/.test(entscheiden) && /rumpf: \{ stand, grund \}/.test(entscheiden) && /!grund\.trim\(\)/.test(entscheiden),
);
pruefe(
  "die Detailseite zeigt den Ausgang nur geprüft (istBelegVersand) und nur, solange er zum Stand passt",
  /istBelegVersand\(sp\.freigabe\)/.test(detailSeite) && /\(freigabe === "GESENDET"\) === \(a\.fibuGesendetAm !== null\)/.test(detailSeite),
);
// Der Kasten „Jetzt dran“ einer offenen Abrechnung, deren Dozent keine IBAN hinterlegt hat.
const ohneIban = honorarWeg({
  status: "OFFEN",
  eingereichtAm: new Date("2026-12-01T12:00:00Z"),
  freigegebenAm: null,
  ausgezahltAm: null,
  anFibu: false,
  fibuEingerichtet: true,
  hatBankverbindung: false,
  darfGenehmigen: true,
  genehmiger: "Schulleitung",
  darfNachsenden: true,
  selbstEingereicht: true,
  darfAbrechnen: true,
  akteHref: "/verwaltung/personen/dozent-1",
}).jetztDran;
pruefe(
  "ohne Bankverbindung gibt es kein „Genehmigen“, sondern den sichtbaren Grund — ohne role=\"alert\"",
  // Der Knopf hängt an der Bankverbindung, und er steht nur an dieser einen Stelle.
  /genehmigbar=\{a\.hatBankverbindung\}/.test(detailSeite) &&
    detailSeite.split("<Entscheiden").length === 2 &&
    /hatBankverbindung: a\.hatBankverbindung,/.test(detailSeite) &&
    /^Gesperrt: keine Bankverbindung hinterlegt\./.test(ohneIban?.unterzeile ?? "") &&
    !/role="alert"/.test(detailSeite),
);
pruefe(
  "der Hinweis ohne IBAN nennt „Meine Daten“ und verlinkt die Akte des Dozenten",
  /unter „Meine Daten“/.test(ohneIban?.unterzeile ?? "") &&
    ohneIban?.bei === "Dozent" &&
    ohneIban?.ziel?.href === "/verwaltung/personen/dozent-1" &&
    /const akteHref = hatRecht\(benutzer, RECHT\.PERSON_LESEN_ALLE\) \? `\/verwaltung\/personen\/\$\{a\.dozentId\}` : null/.test(detailSeite) &&
    /\{!a\.hatBankverbindung && akteHref && \(\s*<Link href=\{akteHref\}/.test(detailSeite),
);
pruefe(
  "ohne Adresse zeigt die Detailseite statt „Beleg erneut senden“ den Grund, je Ziel für sich",
  /\(!eingerichtet \?\s*\(\s*<span[^>]*>\{nichtEingerichtetText\(ziel\)\}/.test(detailSeite) &&
    /ziel="FIBU" eingerichtet=\{fibu !== null\}/.test(detailSeite) &&
    /ziel="DMS" eingerichtet=\{dms !== null\}/.test(detailSeite),
);
pruefe(
  "fehlt der Beleg der Buchhaltung, ist Nachsenden die Hauptaktion und nicht „Als ausgezahlt markieren“",
  /const belegFehlt = a\.status === "FREIGEGEBEN" && a\.fibuGesendetAm === null;/.test(detailSeite) &&
    /\) : belegFehlt \? \(\s*fibu !== null && darfNachsenden \? nachsenden\("FIBU", true\) : undefined/.test(detailSeite),
);
pruefe(
  "ohne Bankverbindung bleibt „Zurückgeben“ stehen, nur „Genehmigen“ fehlt",
  /a\.status === "OFFEN" && sperre === null \? \(\s*<>\s*<Entscheiden/.test(detailSeite) &&
    /\{genehmigbar && \(\s*<button type="button" onClick=\{genehmigen\}/.test(lies("src/app/verwaltung/honorar/abrechnungen/[id]/entscheiden.tsx")),
);
{
  const eigene = stornoRueckfrage({ gesamt: "300 €", abende: 5, fahrten: 0, belege: 0, selbstEingereicht: false });
  const antrag = { gesamt: "412,50 €", abende: 5, fahrten: 3, belege: 1, selbstEingereicht: true };
  const text = stornoRueckfrage(antrag);
  pruefe("Storno einer Abrechnung der Schule: Umfang, wieder offene Abende, kein Wort von Belegen", /5 Abende, 300 €/.test(eigene) && /wieder offen/.test(eigene) && !/Beleg|Nachricht/.test(eigene), eigene);
  pruefe(
    "Storno eines Antrags des Dozenten nennt Fahrten, Belege und dass er keine Nachricht bekommt",
    /5 Abende, 412,50 €/.test(text) && /3 eingetragene Fahrten und 1 hochgeladener Beleg\./.test(text) && /Eine Nachricht bekommt er nicht/.test(text),
    text,
  );
  pruefe(
    "ohne Fahrten bleibt der Satz weg, ein reiner Fahrtkosten-Antrag nennt keine „0 Abende“",
    !/Fahrtkosten:|0 /.test(stornoRueckfrage({ ...antrag, gesamt: "225 €", fahrten: 0, belege: 0 }).replace("Honorar und Fahrtkosten", "")) && /stornieren \(20,40 €\)/.test(stornoRueckfrage({ ...antrag, gesamt: "20,40 €", abende: 0 })),
  );
  pruefe("die Detailseite fragt damit nach", /rueckfrage=\{stornoRueckfrage\(\{[\s\S]*?selbstEingereicht: a\.selbstEingereicht,/.test(detailSeite));
}
pruefe(
  "Altbestand: Was schon an das DMS-Postfach ging, war die Zahlungsanweisung und wird nicht noch einmal gesendet",
  /UPDATE "honorar_abrechnungen" SET "eingereichtAm" = "erstelltAm", "fibuGesendetAm" = "dmsGesendetAm";/.test(lies("prisma/migrations/20261224150000_honorar_antrag_fahrtkosten/migration.sql")),
);
const abrechnenKnopf = lies("src/app/verwaltung/honorar/abrechnungen/abrechnen-knopf.tsx");
const uebersichtAbr = lies("src/app/verwaltung/honorar/abrechnungen/page.tsx");
pruefe(
  "„Abrechnen“ fragt mit Dozent, Abenden und Betrag nach und trägt den Dozenten im aria-label",
  /`Abrechnung für \$\{dozentName\} erstellen \(/.test(abrechnenKnopf) &&
    /\$\{betrag\}\)\? /.test(abrechnenKnopf) &&
    /aria-label=\{`Abrechnen: \$\{dozentName\}`\}/.test(abrechnenKnopf) &&
    /dozentName=\{z\.name\}/.test(uebersichtAbr) &&
    /betrag=\{euro\(z\.offenBetrag\)\}/.test(uebersichtAbr),
);
pruefe(
  "die Detailseite bietet „Beleg erneut senden“ und „Abrechnung stornieren“ an",
  /<BelegNachsendenKnopf/.test(detailSeite) && /<StornierenKnopf/.test(detailSeite),
);
pruefe(
  "die Rückmeldung zur Genehmigung steht als MeldungsBox oben (dauerhafte Live-Region in jedem Stand, nicht erst im Zweig FREIGEGEBEN)",
  /<MeldungsBox\s+meldung=\{\s*freigabeText/.test(detailSeite) &&
    detailSeite.indexOf("<MeldungsBox") < detailSeite.indexOf("<dl") &&
    !/\{freigabeText && \(/.test(detailSeite),
);
pruefe(
  "nach dem Einrichten der Adresse ist „keine Adresse eingerichtet“ überholt",
  /!\(freigabe === "KEINE_ADRESSE" && fibu !== null\)/.test(detailSeite),
);
pruefe(
  "„Abrechnen“ schickt Abende und Summe der Rückfrage mit; weicht der Stand ab, legt erstelleAbrechnung nichts an (409)",
  /rumpf: \{ dozentId, semesterId, erwarteteAbende: abende, erwarteteSumme: summe \}/.test(abrechnenKnopf) &&
    /summe=\{z\.offenBetrag\}/.test(uebersichtAbr) &&
    /if \(erwartet && \(posten\.length !== erwartet\.abende \|\| summe !== erwartet\.summe\)\) \{\s*return \{\s*ok: false,\s*code: "konflikt",/.test(abrIo) &&
    abrIo.indexOf("if (erwartet &&") < abrIo.indexOf("prisma.$transaction((tx) =>\n      legeAbrechnungAn("),
);
pruefe(
  "die Meldung ohne IBAN schickt die Verwaltung nicht auf einen Weg, den es nicht gibt („Meine Daten“ statt „IBAN erfassen“)",
  !/IBAN erfassen/.test(abrIo) && (abrIo.match(/Die IBAN trägt der Dozent selbst unter „Meine Daten“ ein\./g) ?? []).length === 1,
);

{
  // Ungleich lange Vorspänne schieben die Tabelle an jede Stelle der Seite.
  const allein = Array.from({ length: 60 }, (_, n) => n).filter((n) => {
    const pdf = erzeugePdf([
      ...Array.from({ length: n }, () => ({ art: "absatz" as const, text: "x" })),
      { art: "h2", text: "Ueberschrift" },
      { art: "tabelle", kopf: ["Kopf", "Betrag"], breiten: [0.8, 0.2], zeilen: [{ zellen: ["Reihe", "1"] }, { zellen: ["Zweite", "2"] }] },
    ]).toString("latin1");
    return !pdf.split("endstream").some((seite) => ["(Ueberschrift)", "(Kopf)", "(Reihe)"].every((t) => seite.includes(t)));
  });
  pruefe("im PDF stehen Überschrift und Kopf einer Tabelle nie allein unten auf der Seite", allein.length === 0, allein);
}

// Soll-Anzahl: fängt lautlos entfallene Prüfungen ab. Beim Ergänzen anheben.
const ERWARTET = 96;
const gelaufen = geprueft + 1;
pruefe(`alle ${ERWARTET} Prüfungen sind gelaufen`, gelaufen === ERWARTET, gelaufen);

console.log(`\n${geprueft} Prüfungen, ${fehlgeschlagen} fehlgeschlagen.\n`);
process.exit(fehlgeschlagen === 0 ? 0 : 1);
