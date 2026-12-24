/**
 * Prüft den „Klaren Weg“: die Regeln hinter Prozessleiste und „Jetzt dran“
 * (`src/lib/klarer-weg.ts`), den Klartext im Protokoll und die Farben der
 * Oberfläche. DB-frei, ohne Uhr.
 *
 * Aufruf: npx tsx scripts/pruefe-klarer-weg.ts
 */

import { readFileSync, readdirSync } from "fs";
import { join } from "path";
import {
  abendeJetzt,
  anmeldungsWeg,
  ausbildungsWeg,
  betriebJetzt,
  dozentJetzt,
  eigeneDatenJetzt,
  fehlendeAngaben,
  formularJetzt,
  formularWeg,
  honorarJetzt,
  honorarStand,
  honorarWeg,
  meinHonorarJetzt,
  meinHonorarWeg,
  mailversandWeg,
  notenJetzt,
  saetzeJetzt,
  schrittKurzform,
  semesterWechsel,
  semesterWeg,
  teilnehmerJetzt,
  ueberleitungWeg,
  unterrichtJetzt,
  zeugnisWeg,
  type JetztDran,
  type ProzessStand,
  type SemesterLage,
} from "../src/lib/klarer-weg";
import { AKTION_TEXT, aktionText } from "../src/lib/protokoll-text";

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
const tag = (t: string) => new Date(`${t}T12:00:00+01:00`);

/** „erledigt,erledigt,aktiv,kommend“ */
const reihe = (s: ProzessStand) => s.schritte.map((x) => x.status).join(",");
const alle: { name: string; stand: ProzessStand }[] = [];
const kaesten: { name: string; dran: JetztDran }[] = [];
function weg(name: string, stand: ProzessStand): ProzessStand {
  alle.push({ name, stand });
  if (stand.jetztDran) kaesten.push({ name, dran: stand.jetztDran });
  return stand;
}
function kasten(name: string, dran: JetztDran): JetztDran {
  kaesten.push({ name, dran });
  return dran;
}

const JETZT = tag("2026-12-23");
const SEMESTER = { bezeichnung: "Frühlingssemester 2027", start: tag("2027-01-26") };

console.log("\n1. Anmeldung: Eingang → Entscheidung → Zusage → Beginn");
{
  const basis = {
    status: "EINGEREICHT" as const,
    eingereichtAm: tag("2026-12-21"),
    entschiedenAm: null,
    mitAkte: true,
    personStatus: "INTERESSENT",
    semester: SEMESTER,
    darfEntscheiden: true,
    darfZuordnen: true,
    zusageMail: true,
    absageMail: null,
    jetzt: JETZT,
  };
  const neu = weg("Anmeldung neu", anmeldungsWeg(basis));
  pruefe("eingereicht: die Entscheidung läuft und liegt bei „Sie“", reihe(neu) === "erledigt,aktiv,kommend,kommend" && neu.jetztDran?.bei === "Sie", neu);
  pruefe("nach zwei Tagen noch nicht „Offen“", neu.jetztDran?.dringlichkeit === undefined);
  const alt = weg("Anmeldung alt", anmeldungsWeg({ ...basis, eingereichtAm: tag("2026-12-10") }));
  pruefe("ab sieben Tagen Wartezeit „Offen“", alt.jetztDran?.dringlichkeit === "wait");
  const fremd = weg("Anmeldung ohne Recht", anmeldungsWeg({ ...basis, darfEntscheiden: false }));
  pruefe("wer nicht entscheiden darf, liest „Schulleitung“", fremd.jetztDran?.bei === "Schulleitung");
  const ohneAkte = weg("Anmeldung ohne Akte", anmeldungsWeg({ ...basis, mitAkte: false }));
  pruefe("ohne Akte liegt sie bei niemandem", ohneAkte.jetztDran?.bei === "Niemand");
  const nein = weg("Anmeldung abgelehnt", anmeldungsWeg({ ...basis, status: "ABGELEHNT", entschiedenAm: JETZT }));
  pruefe(
    "abgelehnt: Zusage und Beginn entfallen, und der Hinweis auf die Absage steht dabei",
    reihe(nein) === "erledigt,erledigt,uebersprungen,uebersprungen" && /persönlich Bescheid/.test(nein.ende?.satz ?? ""),
    nein,
  );
  const neinMail = (absageMail: "GESENDET" | "FEHLER") =>
    weg(`abgelehnt, Absage ${absageMail}`, anmeldungsWeg({ ...basis, status: "ABGELEHNT", entschiedenAm: JETZT, absageMail }));
  pruefe(
    "abgelehnt mit zugestellter Absage: niemand wird mehr zum persönlichen Bescheid aufgefordert",
    /rausgegangen/.test(neinMail("GESENDET").ende?.satz ?? "") && !/persönlich/.test(neinMail("GESENDET").ende?.satz ?? ""),
  );
  pruefe(
    "abgelehnt, aber die Absage kam nicht an: persönlich Bescheid geben",
    /nicht zugestellt/.test(neinMail("FEHLER").ende?.satz ?? "") && /persönlich/.test(neinMail("FEHLER").ende?.satz ?? ""),
  );
  const ohneMail = weg("Anmeldung neu, Zusage-Mail aus", anmeldungsWeg({ ...basis, zusageMail: false }));
  pruefe(
    "ist die Zusage per E-Mail ausgeschaltet, verspricht der Kasten keine",
    /persönlich Bescheid/.test(ohneMail.jetztDran?.unterzeile ?? "") && ohneMail.schritte[2].zusatz === "persönlich",
    ohneMail,
  );
  const ja = weg("Anmeldung angenommen", anmeldungsWeg({ ...basis, status: "ANGENOMMEN", personStatus: "ANGENOMMEN" }));
  pruefe("angenommen mit Semester: nichts zu tun, mit Datum", ja.jetztDran?.bei === "Niemand" && /26\.01\.2027/.test(ja.jetztDran.satz), ja.jetztDran);
  const mittendrin = weg(
    "angenommen ins laufende Semester",
    anmeldungsWeg({ ...basis, status: "ANGENOMMEN", personStatus: "ANGENOMMEN", semester: { bezeichnung: "Herbstsemester 2026", start: tag("2026-09-15") } }),
  );
  pruefe("ins laufende Semester aufgenommen: der Unterricht „läuft bereits“ statt „beginnt am 15.09.“", /läuft bereits/.test(mittendrin.jetztDran?.satz ?? ""));
  const ohneSemester = weg("angenommen ohne Semester", anmeldungsWeg({ ...basis, status: "ANGENOMMEN", personStatus: "ANGENOMMEN", semester: null }));
  pruefe("angenommen ohne Semester: zuordnen, mit Weg zur Teilnehmerliste", ohneSemester.jetztDran?.ziel?.href === "/verwaltung/teilnehmer");
  const aktiv = weg("Anmeldung fertig", anmeldungsWeg({ ...basis, status: "ANGENOMMEN", personStatus: "AKTIV" }));
  pruefe("ist die Person aktiv, ist die Anmeldung abgeschlossen", aktiv.ende?.art === "abgeschlossen" && aktiv.jetztDran === null);
}

console.log("\n2. Ausbildung einer Person");
{
  const basis = {
    statusCode: "AKTIV",
    statusName: "Aktiv",
    istTerminal: false,
    offeneAnmeldungId: null,
    laufend: { bezeichnung: "Herbstsemester 2026", start: tag("2026-09-15"), dabei: true, abgemeldet: false, lehrjahr: 1 },
    spaeter: null,
    gefaehrdung: null,
    notenOffen: 0,
    darf: { anmeldung: true, status: true, semester: true, noten: true },
    jetzt: JETZT,
  };
  const ruhe = weg("Person ruhig", ausbildungsWeg(basis));
  pruefe("aktiv und unauffällig: liegt beim Teilnehmer", ruhe.jetztDran?.bei === "Teilnehmer" && reihe(ruhe) === "erledigt,erledigt,aktiv,kommend");
  const knapp = weg("Person gefährdet", ausbildungsWeg({ ...basis, gefaehrdung: "Darf nur noch einmal fehlen", notenOffen: 2 }));
  pruefe("gefährdete Anwesenheit geht vor fehlenden Noten und ist dringend", knapp.jetztDran?.dringlichkeit === "critical");
  const offen = weg("Person mit Anmeldung", ausbildungsWeg({ ...basis, statusCode: "INTERESSENT", offeneAnmeldungId: "a1", laufend: null }));
  pruefe("eine offene Anmeldung führt zu ihr", offen.jetztDran?.ziel?.href === "/verwaltung/anmeldungen/a1");
  const ohneRecht = weg("Anmeldung nicht lesbar", ausbildungsWeg({ ...basis, offeneAnmeldungId: "a1", darf: { anmeldung: false, status: false, semester: false, noten: false } }));
  pruefe("ohne ANMELDUNG_LESEN kein Weg dorthin", ohneRecht.jetztDran?.ziel === undefined && ohneRecht.jetztDran?.bei === "Schulleitung");
  const draussen = weg("nicht eingeschrieben", ausbildungsWeg({ ...basis, statusCode: "ANGENOMMEN", laufend: { ...basis.laufend, dabei: false } }));
  pruefe("aufgenommen, aber nicht eingeschrieben: übernehmen", draussen.jetztDran?.ziel?.href === "/verwaltung/teilnehmer");
  const buero = weg(
    "nicht eingeschrieben, Verwaltung",
    ausbildungsWeg({ ...basis, laufend: { ...basis.laufend, dabei: false }, darf: { anmeldung: true, status: false, semester: true, noten: false } }),
  );
  pruefe("übernehmen darf auch die Verwaltung (SEMESTER_VERWALTEN)", buero.jetztDran?.bei === "Sie" && buero.jetztDran.ziel !== undefined);
  const fertig = weg("Absolvent", ausbildungsWeg({ ...basis, statusCode: "ABSOLVENT", istTerminal: true }));
  pruefe("Absolvent: alles erledigt (nicht „abgebrochen“)", fertig.ende?.art === "abgeschlossen" && !reihe(fertig).includes("uebersprungen"));
  const raus = weg("Ausgeschlossen", ausbildungsWeg({ ...basis, statusCode: "AUSGESCHLOSSEN", statusName: "Ausgeschlossen", istTerminal: true }));
  pruefe("anderes Ende: Ausbildung und Abschluss entfallen", raus.ende?.wort === "Ausgeschlossen" && reihe(raus) === "erledigt,erledigt,uebersprungen,uebersprungen");
  weg("Beurlaubt", ausbildungsWeg({ ...basis, statusCode: "BEURLAUBT" }));
  const nein = weg("Interessent", ausbildungsWeg({ ...basis, statusCode: "INTERESSENT", laufend: null }));
  pruefe("Interessent ohne offene Anmeldung: nicht angenommen, nichts zu tun", nein.jetztDran?.bei === "Niemand" && /nicht angenommen/.test(nein.jetztDran.unterzeile ?? ""));
  const neinOhneRecht = weg(
    "Interessent ohne Leserecht",
    ausbildungsWeg({ ...basis, statusCode: "INTERESSENT", laufend: null, darf: { anmeldung: false, status: false, semester: false, noten: false } }),
  );
  pruefe("ohne ANMELDUNG_LESEN steht das Ergebnis nicht da", !/nicht angenommen/.test(JSON.stringify(neinOhneRecht)) && neinOhneRecht.jetztDran?.bei === "Schulleitung");
  const spaeter = weg(
    "fürs nächste Semester aufgenommen",
    ausbildungsWeg({ ...basis, statusCode: "ANGENOMMEN", laufend: { ...basis.laufend, dabei: false }, spaeter: SEMESTER }),
  );
  pruefe("fürs nächste Semester aufgenommen: nichts zu tun — nicht „ins laufende übernehmen“", /26\.01\.2027/.test(spaeter.jetztDran?.satz ?? "") && spaeter.jetztDran?.ziel === undefined, spaeter.jetztDran);
  const abgemeldet = weg("abgemeldet", ausbildungsWeg({ ...basis, laufend: { ...basis.laufend, dabei: false, abgemeldet: true } }));
  pruefe("abgemeldet: zurück geht es über die Überleitung, nicht über die Teilnehmerliste", /Semesterüberleitung/.test(abgemeldet.jetztDran?.unterzeile ?? "") && abgemeldet.jetztDran?.ziel === undefined);
  const vorBeginn = weg("vor dem Beginn", ausbildungsWeg({ ...basis, laufend: { ...basis.laufend, start: tag("2027-01-26") } }));
  pruefe("vor dem Beginn des laufenden Semesters: Datum statt „nimmt teil“", /beginnt am/.test(vorBeginn.jetztDran?.satz ?? ""));
  const niemals = lies("src/lib/klarer-weg.ts");
  pruefe("kein Kasten verspricht, dass jemand „von selbst aktiv“ wird — das tut das Portal nicht", !/von selbst (aktiv|„Aktiv“)/i.test(niemals));
  weg("Note fehlt", ausbildungsWeg({ ...basis, notenOffen: 1 }));
}

console.log("\n3. Semester: Stundenplan → Teilnehmer → Unterricht → Noten → Zeugnisse");
{
  const basis: SemesterLage = {
    id: "s1",
    bezeichnung: "Herbstsemester 2026",
    start: tag("2026-09-15"),
    istAktuell: true,
    begonnen: true,
    vorbei: false,
    abende: { gehalten: 14, gesamt: 16, letzterAbend: tag("2027-01-19"), wochentag: "dienstags" },
    ohneDozent: 0,
    teilnehmer: 12,
    eingeladen: 0,
    ohneAntwort: 0,
    anwesenheitOffen: 0,
    schueler: 9,
    schuelerOhneNoten: 9,
    zeugnisseOffen: 12,
    folge: null,
    loestAb: null,
  };
  const semester = (name: string, x: Partial<SemesterLage>, noten = true) => weg(`Semester ${name}`, semesterWeg({ ...basis, ...x }, { noten }));
  const zu = { ...basis.abende, gehalten: 16 };
  const lauf = semester("läuft", {});
  pruefe("Unterricht läuft: Schritt 3, Noten erst nach dem letzten Abend", schrittKurzform(lauf) === "Schritt 3 von 5 · Unterricht" && /19\.01\./.test(lauf.jetztDran?.unterzeile ?? ""), lauf.jetztDran);
  pruefe("fehlende Anwesenheit geht vor", /2 Einheiten/.test(semester("Anwesenheit", { anwesenheitOffen: 2 }).jetztDran?.satz ?? ""));
  pruefe("ohne Stundenplan im laufenden Semester dringend", semester("ohne Plan", { abende: { gehalten: 0, gesamt: 0, letzterAbend: null, wochentag: null } }).jetztDran?.dringlichkeit === "critical");
  pruefe(
    "ein vergangenes Semester ohne Stundenplan verlangt nichts mehr",
    semester("vorbei ohne Plan", { vorbei: true, abende: { gehalten: 0, gesamt: 0, letzterAbend: null, wochentag: null } }).ende?.wort === "Vorbei",
  );
  pruefe("Einheiten ohne Dozent werden zuerst besetzt", /noch keinen Dozenten/.test(semester("ohne Dozent", { ohneDozent: 3, anwesenheitOffen: 2 }).jetztDran?.satz ?? ""));
  pruefe("nach dem letzten Abend: Noten, mit Weg", semester("Noten", { abende: zu }).jetztDran?.ziel?.href === "/verwaltung/noten?semester=s1");
  const fremd = semester("Noten ohne Recht", { abende: zu }, false).jetztDran;
  pruefe("ohne NOTEN_VERWALTEN: „Schulleitung“ und kein Knopf", fremd?.bei === "Schulleitung" && fremd.ziel === undefined);
  pruefe("danach die Zeugnisse", semester("Zeugnisse", { abende: zu, schuelerOhneNoten: 0 }).jetztDran?.satz === "12 Zeugnisse ausstellen");
  pruefe("zuletzt abgeschlossen", semester("fertig", { abende: zu, schuelerOhneNoten: 0, zeugnisseOffen: 0 }).ende?.wort === "Semester abgeschlossen");
  const fruehling = { id: "s2", bezeichnung: "Frühlingssemester 2027", start: tag("2027-01-26"), begonnen: false };
  const fertig = { abende: zu, schuelerOhneNoten: 0, zeugnisseOffen: 0 };
  pruefe("abgeschlossen: sagt, was danach kommt", /Frühlingssemester 2027 am .*26\.01\.2027/.test(semester("fertig mit Folge", { ...fertig, folge: fruehling }).ende?.satz ?? ""));
  pruefe("abgeschlossen ohne nächstes Semester: sagt auch das", /noch nicht angelegt/.test(semester("fertig ohne Folge", fertig).ende?.satz ?? ""));
  pruefe("ein früheres Semester kündigt nichts an", semester("früheres fertig", { ...fertig, istAktuell: false }).ende?.satz === undefined);
  const abloesen = semester("begonnen, nicht laufend", { istAktuell: false, loestAb: "Herbstsemester 2026", ohneDozent: 2 });
  pruefe("begonnen, aber nicht als laufend gesetzt: zuerst umstellen, dringend", abloesen.jetztDran?.satz === "Als laufendes Semester setzen" && abloesen.jetztDran.dringlichkeit === "critical" && /Herbstsemester 2026/.test(abloesen.jetztDran.unterzeile ?? ""));
  pruefe("läuft zurzeit gar keines, steht das da", /gilt aber noch keines/.test(semester("keines läuft", { istAktuell: false, loestAb: "" }).jetztDran?.unterzeile ?? ""));
  const wechsel = kasten("Semesterwechsel", semesterWechsel({ bisher: "Herbstsemester 2026", neu: { ...fruehling, begonnen: true } }));
  pruefe("der Wechsel führt zum neuen Semester", wechsel.ziel?.href === "/verwaltung/semester?id=s2" && /26\.01\.2027/.test(wechsel.unterzeile ?? ""));
  pruefe(
    "„Heute“ nennt den Wechsel als erste Aufgabe — das Portal stellt nicht von selbst um",
    /const aufgaben: Aufgabe\[\] = \[\];[\s\S]{0,260}folgeBegonnen[\s\S]{0,260}semesterWechsel\(/.test(lies("src/app/verwaltung/page.tsx")),
  );
  pruefe(
    "vor dem ersten Abend steht bei den Noten kein „9 von 9“",
    semester("ohne Fächer", { abende: { gehalten: 0, gesamt: 10, letzterAbend: tag("2027-05-04"), wochentag: null }, schuelerOhneNoten: 0 }).schritte[3].zusatz === undefined,
  );
  const heute = lies("src/app/verwaltung/page.tsx");
  pruefe(
    "der eigene nächste Schritt des Semesters ist auf „Heute“ eine Aufgabe und steht nicht doppelt da",
    /schluessel: "semester-schritt"/.test(heute) && /semesterSchritt \? \{ \.\.\.weg, jetztDran: null \}/.test(heute),
  );
  const kuenftig = { begonnen: false, istAktuell: false, abende: { gehalten: 0, gesamt: 10, letzterAbend: tag("2027-05-04"), wochentag: "dienstags" } };
  pruefe("vor dem Beginn ohne Teilnehmer: einladen", semester("einladen", { ...kuenftig, teilnehmer: 0 }).jetztDran?.ziel?.href === "/verwaltung/semesterueberleitung");
  pruefe("eingeladen: die Antworten liegen bei den Teilnehmern", semester("wartet", { ...kuenftig, eingeladen: 12, ohneAntwort: 5 }).jetztDran?.bei === "Teilnehmer");
  semester("bereit", kuenftig);
}

console.log("\n4. Noten, Zeugnisse, Unterricht");
{
  const z = {
    semesterId: "s1",
    letzterAbend: tag("2027-01-19"),
    letzterAbendVorbei: true,
    schueler: 9,
    vollstaendig: 9,
    auszustellen: 12,
    ausgestellt: 0,
    dmsOffen: 0,
    dmsEingerichtet: true,
    sperre: null,
    nichtsMehr: null,
  };
  pruefe("Noten vollständig: ausstellen", /12 Dokumente ausstellen/.test(weg("Zeugnis bereit", zeugnisWeg(z)).jetztDran?.satz ?? ""));
  pruefe("vor dem letzten Abend: noch nicht dran", schrittKurzform(weg("Zeugnis früh", zeugnisWeg({ ...z, letzterAbendVorbei: false, vollstaendig: 2 }))) === "Schritt 1 von 4 · Unterricht");
  pruefe("danach fehlende Noten zuerst", weg("Zeugnis Noten", zeugnisWeg({ ...z, vollstaendig: 4 })).jetztDran?.ziel?.text === "Noten eintragen");
  pruefe("alles ausgestellt, DMS offen: nachsenden", weg("Zeugnis DMS", zeugnisWeg({ ...z, auszustellen: 0, ausgestellt: 12, dmsOffen: 2 })).jetztDran?.dringlichkeit === "wait");
  const ohneDms = weg("Zeugnis ohne DMS-Adresse", zeugnisWeg({ ...z, auszustellen: 0, ausgestellt: 12, dmsOffen: 12, dmsEingerichtet: false }));
  pruefe("ohne DMS-Adresse ist der Administrator dran — Nachsenden ginge gar nicht", ohneDms.jetztDran?.bei === "Administrator" && /Alles ausgestellt/.test(ohneDms.jetztDran.satz));
  pruefe("alles fertig", weg("Zeugnis fertig", zeugnisWeg({ ...z, auszustellen: 0, ausgestellt: 12 })).jetztDran === null);
  weg("Zeugnis gesperrt", zeugnisWeg({ ...z, sperre: "Abschlusszeugnisse gibt es erst nach dem sechsten Semester." }));

  const f = (bewertet: number, name = "Bibelkunde") => ({ name, schueler: 9, bewertet });
  pruefe("ein Fach von zweien offen wird genannt", /in 1 Fach$/.test(kasten("Noten 1/2", notenJetzt({ faecher: [f(9), f(3, "Dogmatik")], zeugnisse: "/z" })).satz));
  pruefe("alle bewertet: weiter zu den Zeugnissen", kasten("Noten fertig", notenJetzt({ faecher: [f(9)], zeugnisse: "/z" })).ziel?.href === "/z");
  const dozent = kasten("Noten fertig, Dozent", notenJetzt({ faecher: [f(9)], zeugnisse: null }));
  pruefe("beim Dozenten endet es dort, ohne Knopf", dozent.bei === "Schulleitung" && dozent.ziel === undefined);
  kasten("Noten ohne Schüler", notenJetzt({ faecher: [], zeugnisse: "/z" }));

  const u = { semesterId: "s1", einheiten: 32, ausfaelle: [] as { wer: string; vorbei: boolean }[], mitteilungen: [] as string[], offen: [] as string[], ohneZuordnung: 0, naechsterAbend: "Di, 12. Januar" as string | null };
  pruefe("Unterricht: ohne Abende zuerst anlegen", /^Legen Sie die Unterrichtsabende an/.test(kasten("Plan leer", unterrichtJetzt({ ...u, einheiten: 0 })).satz));
  const ungesagt = kasten("Plan ungesagt", unterrichtJetzt({ ...u, mitteilungen: ["Unterricht am Dienstag, 12. Januar fällt aus", "x"], offen: ["Di., 22.12. Bibelkunde"] }));
  pruefe("eine Absage ohne E-Mail kommt vor allem anderen", /^E-Mail fehlt noch: Unterricht am .* fällt aus$/.test(ungesagt.satz) && /noch 1 weitere Änderung\./.test(ungesagt.unterzeile ?? ""), ungesagt);
  const krank = kasten("Plan Ausfall", unterrichtJetzt({ ...u, ausfaelle: [{ wer: "Daniel Lehrreich am Dienstag, 12. Januar", vorbei: false }, { wer: "x", vorbei: true }], mitteilungen: ["y"] }));
  pruefe("ein ausfallender Dozent geht sogar der E-Mail vor", /^Entscheiden: .*Daniel Lehrreich.* fällt aus$/.test(krank.satz) && /noch 1 weitere Meldung\./.test(krank.unterzeile ?? "") && krank.dringlichkeit === "critical", krank);
  const ungeklaert = kasten("Plan Ausfall vorbei", unterrichtJetzt({ ...u, ausfaelle: [{ wer: "Daniel Lehrreich am Dienstag, 5. Januar", vorbei: true }] }));
  pruefe("nach dem Abend heißt es klären, wer unterrichtet hat", /^Klären: .*Daniel Lehrreich/.test(ungeklaert.satz) && /Wer hat unterrichtet\?.*kein Honorar/.test(ungeklaert.unterzeile ?? ""), ungeklaert);
  const zwei = kasten("Plan offen", unterrichtJetzt({ ...u, offen: ["Di., 22.12. Bibelkunde", "Di., 22.12. Kirchengeschichte"], ohneZuordnung: 3 }));
  pruefe("offene Anwesenheit nennt die älteste und zählt den Rest", /Bibelkunde$/.test(zwei.satz) && /noch 1 weitere Einheit\./.test(zwei.unterzeile ?? ""), zwei);
  pruefe("dann fehlende Zuordnungen", /Fach oder Dozent$/.test(kasten("Plan Lücke", unterrichtJetzt({ ...u, ohneZuordnung: 1 })).satz));
  pruefe("dann der nächste Abend, ohne Aufgabe", kasten("Plan ruhig", unterrichtJetzt(u)).bei === "Niemand");
  pruefe("am Ende die Noten", kasten("Plan fertig", unterrichtJetzt({ ...u, naechsterAbend: null })).ziel?.href === "/verwaltung/noten?semester=s1");
}

console.log("\n5. Semesterüberleitung: Folgesemester → Einladung → Rückmeldung → Beginn");
{
  const basis = {
    semesterId: "s2",
    laufend: "Herbstsemester 2026",
    beginn: "26.01.2027",
    frist: "26.01.2027",
    einzuladen: 0,
    dabei: 0,
    ohneAntwort: 0,
    abgemeldet: 0,
    nichtZugestellt: 0,
    versandLaeuft: false,
  };
  const u = (name: string, x: Partial<typeof basis>) => weg(`Überleitung ${name}`, ueberleitungWeg({ ...basis, ...x }));
  const start = u("Start", { einzuladen: 12 });
  pruefe("vor dem Start: einladen, bei „Sie“", reihe(start) === "erledigt,aktiv,kommend,kommend" && start.jetztDran?.satz === "Laden Sie die 12 Teilnehmer ein");
  pruefe("Nachzügler heißen „noch“", u("Nachzügler", { einzuladen: 1, dabei: 3 }).jetztDran?.satz === "Laden Sie noch 1 Teilnehmer ein");
  pruefe("während des Versands ist niemand dran", u("Versand", { einzuladen: 2, ohneAntwort: 10, versandLaeuft: true }).jetztDran?.bei === "Niemand");
  const kaputt = u("Fehler", { ohneAntwort: 10, nichtZugestellt: 2, einzuladen: 1 });
  pruefe("nicht angekommene Einladungen gehen vor und führen zu den Betroffenen", kaputt.jetztDran?.dringlichkeit === "critical" && kaputt.jetztDran.ziel?.href === "#stand-s2");
  const wartet = u("wartet", { ohneAntwort: 4, dabei: 8 });
  pruefe("offene Antworten liegen bei den Teilnehmern, mit Frist", wartet.jetztDran?.bei === "Teilnehmer" && /26\.01\.2027$/.test(wartet.jetztDran.frist ?? ""));
  pruefe("alle geantwortet: letzter Schritt", schrittKurzform(u("fertig", { dabei: 11, abgemeldet: 1 })) === "Schritt 4 von 4 · Beginn");
  pruefe("niemand einzuladen: sagt es", /niemand/.test(u("leer", {}).jetztDran?.satz ?? ""));
}

console.log("\n6. Honorar");
{
  const basis = {
    status: "OFFEN" as const,
    eingereichtAm: tag("2026-12-01"),
    freigegebenAm: null,
    ausgezahltAm: null,
    anFibu: false,
    fibuEingerichtet: true,
    hatBankverbindung: true,
    darfGenehmigen: true,
    genehmiger: "Schulleitung",
    darfNachsenden: true,
    selbstEingereicht: true,
    darfAbrechnen: true,
    akteHref: "/verwaltung/personen/d1",
  };
  pruefe("eingereicht: genehmigen", weg("Honorar offen", honorarWeg(basis)).jetztDran?.bei === "Sie");
  pruefe("eingereicht ohne Adresse der Buchhaltung: genehmigen geht, der Hinweis steht dabei", /Adresse der Finanzbuchhaltung fehlt/.test(weg("Honorar offen ohne FiBu", honorarWeg({ ...basis, fibuEingerichtet: false })).jetztDran?.unterzeile ?? ""));
  pruefe("ohne Bankverbindung ist der Dozent dran", weg("Honorar ohne IBAN", honorarWeg({ ...basis, hatBankverbindung: false })).jetztDran?.bei === "Dozent");
  pruefe(
    "zurückgeben kann ihn die Schulleitung trotzdem, und nur ihr sagt es die Zeile",
    /Zurückgeben können Sie trotzdem/.test(honorarWeg({ ...basis, hatBankverbindung: false }).jetztDran?.unterzeile ?? "") &&
      !/Zurückgeben/.test(honorarWeg({ ...basis, hatBankverbindung: false, darfGenehmigen: false }).jetztDran?.unterzeile ?? ""),
  );
  pruefe("ohne das Recht: Schulleitung", weg("Honorar ohne Recht", honorarWeg({ ...basis, darfGenehmigen: false })).jetztDran?.bei === "Schulleitung");
  pruefe("das Honorar der Schulleitung genehmigt die Verwaltung", weg("Honorar der Schulleitung", honorarWeg({ ...basis, darfGenehmigen: false, genehmiger: "Verwaltung" })).jetztDran?.bei === "Verwaltung");
  const zurueck = { ...basis, status: "ZURUECKGEGEBEN" as const };
  pruefe("zurückgegeben: Der Dozent berichtigt, Schritt 1", schrittKurzform(weg("Honorar zurück", honorarWeg(zurueck))) === "Schritt 1 von 4 · Eingereicht" && honorarWeg(zurueck).jetztDran?.bei === "Dozent");
  pruefe("von der Verwaltung angelegt und zurückgegeben: stornieren", weg("Honorar zurück, Verwaltung", honorarWeg({ ...zurueck, selbstEingereicht: false })).jetztDran?.bei === "Sie");
  const frei = { ...basis, status: "FREIGEGEBEN" as const, freigegebenAm: tag("2026-12-02") };
  pruefe("genehmigt, aber der Beleg ist nicht bei der Buchhaltung: dringend", weg("Honorar ohne Beleg", honorarWeg(frei)).jetztDran?.dringlichkeit === "critical");
  pruefe("genehmigt ohne Adresse der Buchhaltung: Administrator statt „nachsenden“", weg("Honorar ohne FiBu", honorarWeg({ ...frei, fibuEingerichtet: false })).jetztDran?.bei === "Administrator");
  pruefe("genehmigt mit Beleg: überweisen", weg("Honorar überweisen", honorarWeg({ ...frei, anFibu: true })).jetztDran?.bei === "Buchhaltung");
  pruefe("ausgezahlt: zu Ende", weg("Honorar fertig", honorarWeg({ ...frei, status: "AUSGEZAHLT", ausgezahltAm: JETZT, anFibu: true })).ende?.wort === "Ausgezahlt");

  const zeilen = [
    { dozentId: "d1", genehmigtSonst: false, offenAbende: 3, abrechnungen: [{ id: "a1", status: "OFFEN", erstelltVonId: "d1" }] },
    { dozentId: "d2", genehmigtSonst: false, offenAbende: 0, abrechnungen: [{ id: "a2", status: "FREIGEGEBEN", erstelltVonId: "d2" }, { id: "a3", status: "AUSGEZAHLT", erstelltVonId: null }] },
  ];
  const leitung = { id: "l1", darfAbrechnen: true, darfGenehmigen: true };
  const verwaltung = { id: "v1", darfAbrechnen: true, darfGenehmigen: false };
  const stand = honorarStand("s1", zeilen, leitung);
  pruefe("die Liste wird richtig gezählt", stand.offeneDozenten === 1 && stand.offeneAbende === 3 && stand.zurGenehmigung.ersteId === "a1" && stand.abgerechnet === 3, stand);
  pruefe("Genehmigen vor Auszahlung vor Abrechnen; eine einzelne öffnet direkt", kasten("Honorar Liste", honorarJetzt(stand)).ziel?.href === "/verwaltung/honorar/abrechnungen/a1");
  const fuerVerwaltung = honorarStand("s1", zeilen, verwaltung);
  pruefe("die Verwaltung sieht den Antrag bei anderen, nicht bei sich", fuerVerwaltung.zurGenehmigung.anzahl === 0 && fuerVerwaltung.beiAnderen.anzahl === 1, fuerVerwaltung);
  const leitungUnterrichtet = honorarStand("s1", [{ ...zeilen[0], dozentId: "l1", genehmigtSonst: true, abrechnungen: [{ id: "a4", status: "OFFEN", erstelltVonId: "l1" }] }], leitung);
  pruefe("die Schulleitung bekommt ihr eigenes Honorar nicht zum Genehmigen", leitungUnterrichtet.zurGenehmigung.anzahl === 0 && leitungUnterrichtet.beiAnderen.anzahl === 1, leitungUnterrichtet);
  const nurAbende = honorarStand("s1", [{ ...zeilen[0], abrechnungen: [] }], leitung);
  pruefe("auf der Liste selbst führt kein Knopf auf die Liste", kasten("Honorar auf Liste", honorarJetzt({ ...nurAbende, aufDerListe: true })).ziel === undefined);
  pruefe("ohne Recht kein Knopf", kasten("Honorar nur lesen", honorarJetzt({ ...nurAbende, darfAbrechnen: false })).ziel === undefined);
  kasten("Honorar leer", honorarJetzt(honorarStand("s1", [], leitung)));

  // Derselbe Antrag beim Dozenten
  const mein = { status: "OFFEN" as const, eingereichtAm: tag("2026-12-01"), freigegebenAm: null as Date | null, ausgezahltAm: null as Date | null, anFibu: false, selbst: true, hatBankverbindung: true, genehmiger: "Schulleitung" };
  pruefe("Dozent, eingereicht: liegt bei der Schulleitung", weg("Mein Honorar offen", meinHonorarWeg(mein)).jetztDran?.bei === "Schulleitung");
  pruefe("Dozent, zurückgegeben: er ist dran", weg("Mein Honorar zurück", meinHonorarWeg({ ...mein, status: "ZURUECKGEGEBEN" })).jetztDran?.bei === "Sie");
  pruefe("Dozent, von der Verwaltung angelegt und zurückgegeben: die Verwaltung", weg("Mein Honorar zurück, Verwaltung", meinHonorarWeg({ ...mein, status: "ZURUECKGEGEBEN", selbst: false })).jetztDran?.bei === "Verwaltung");
  pruefe("Dozent, ohne Bankverbindung: führt zu „Meine Daten“", weg("Mein Honorar ohne IBAN", meinHonorarWeg({ ...mein, hatBankverbindung: false })).jetztDran?.ziel?.href === "/meine-daten/ich");
  weg("Mein Honorar genehmigt", meinHonorarWeg({ ...mein, status: "FREIGEGEBEN", freigegebenAm: tag("2026-12-02") }));
  weg("Mein Honorar bei FiBu", meinHonorarWeg({ ...mein, status: "FREIGEGEBEN", freigegebenAm: tag("2026-12-02"), anFibu: true }));
  pruefe("Dozent, ausgezahlt: zu Ende", weg("Mein Honorar fertig", meinHonorarWeg({ ...mein, status: "AUSGEZAHLT", freigegebenAm: tag("2026-12-02"), ausgezahltAm: JETZT, anFibu: true })).ende?.wort === "Ausgezahlt");
  const mh = { hatBankverbindung: true, zurueckgegeben: [] as { id: string; semester: string }[], offen: [{ semesterId: "s1", semester: "Herbst", einheiten: 1, betrag: "50 €" }], wartend: 1, genehmiger: "Verwaltung", genehmigt: 0, hatAntraege: true };
  pruefe("offene Einheiten: beantragen", kasten("Mein Honorar", meinHonorarJetzt(mh)).ziel?.href === "/dozent/honorar/antrag?semester=s1");
  pruefe("ein zurückgegebener Antrag geht vor", kasten("Mein Honorar zurück", meinHonorarJetzt({ ...mh, zurueckgegeben: [{ id: "a1", semester: "Herbst" }] })).ziel?.href === "/dozent/honorar/antrag?antrag=a1");
  pruefe("ohne Bankverbindung erst diese", kasten("Mein Honorar IBAN", meinHonorarJetzt({ ...mh, hatBankverbindung: false })).ziel?.href === "/meine-daten/ich");
  pruefe("wartet: Dran ist, wer genehmigt", kasten("Mein Honorar wartet", meinHonorarJetzt({ ...mh, offen: [] })).bei === "Verwaltung");
  pruefe("wartet ohne Bankverbindung: Dran ist der Dozent, wie beim Antrag darunter", kasten("Mein Honorar wartet ohne IBAN", meinHonorarJetzt({ ...mh, offen: [], hatBankverbindung: false })).bei === "Sie");
  kasten("Mein Honorar genehmigt", meinHonorarJetzt({ ...mh, offen: [], wartend: 0, genehmigt: 1 }));
  kasten("Mein Honorar fertig", meinHonorarJetzt({ ...mh, offen: [], wartend: 0 }));

  const s = { geltend: "50 € je Abend" as string | null, geplant: null as string | null, belegeOffen: 0, dmsEingerichtet: true };
  pruefe("ohne geltenden Satz: genehmigen", kasten("Satz fehlt", saetzeJetzt({ ...s, geltend: null })).bei === "Sie");
  pruefe("offener Beleg wird genannt", /1 Beleg ist/.test(kasten("Satz Beleg", saetzeJetzt({ ...s, belegeOffen: 1 })).satz));
  pruefe("ohne DMS-Postfach fordert er das Nachsenden nicht", kasten("Satz ohne DMS", saetzeJetzt({ ...s, belegeOffen: 1, dmsEingerichtet: false })).bei === "Niemand");
  pruefe("ein geplanter Satz wird angekündigt", /60 €/.test(kasten("Satz geplant", saetzeJetzt({ ...s, geplant: "60 € ab 01.02.2027" })).unterzeile ?? ""));
}

console.log("\n7. Formular, Mailversand, Betrieb");
{
  const f = { version: 2, felder: 30, veroeffentlichtAm: tag("2026-12-01") };
  pruefe("Entwurf: Schritt 1", schrittKurzform(weg("Formular Entwurf", formularWeg({ ...f, status: "ENTWURF", veroeffentlichtAm: null }))) === "Schritt 1 von 3 · Entwurf");
  pruefe("veröffentlicht: nichts zu tun", weg("Formular online", formularWeg({ ...f, status: "VEROEFFENTLICHT" })).jetztDran?.bei === "Niemand");
  pruefe("archiviert: zu Ende", weg("Formular alt", formularWeg({ ...f, status: "ARCHIVIERT" })).ende?.wort === "Archiviert");
  pruefe("ein Entwurf neben der Online-Fassung ist nicht dringend", kasten("Formulare", formularJetzt([{ version: 2, status: "ENTWURF" }, { version: 1, status: "VEROEFFENTLICHT" }])).dringlichkeit === undefined);
  pruefe("ohne Online-Fassung dringend", kasten("Formulare leer", formularJetzt([])).dringlichkeit === "critical");
  kasten("Formulare ruhig", formularJetzt([{ version: 1, status: "VEROEFFENTLICHT" }]));

  const m = { art: "AKTIV" as const, gespeichertAm: tag("2026-12-20"), letzterErfolgAm: null as Date | null };
  pruefe("Zugang gespeichert, noch keine Mail: Testmail", /Testmail/.test(weg("Mail neu", mailversandWeg(m)).jetztDran?.satz ?? ""));
  pruefe("eine Mail von VOR der Änderung zählt nicht", weg("Mail alt", mailversandWeg({ ...m, letzterErfolgAm: tag("2026-12-19") })).jetztDran !== null);
  pruefe("danach eingerichtet", weg("Mail fertig", mailversandWeg({ ...m, letzterErfolgAm: tag("2026-12-21") })).ende?.wort === "Eingerichtet");
  pruefe("Störung ist dringend, die Werte vom Server nicht", weg("Mail gestört", mailversandWeg({ ...m, art: "STOERUNG" })).jetztDran?.dringlichkeit === "critical" && weg("Mail .env", mailversandWeg({ ...m, art: "ENV" })).jetztDran?.dringlichkeit === undefined);

  const b = { ohneEmpfaenger: false, workerAusgefallen: false, nichtZugestellt: 0, wartend: 0, dmsFehlt: false, dmsOffen: 0, fibuFehlt: false, fibuOffen: 0, darfHonorar: true, anmeldegrenze: false };
  pruefe("Betrieb ruhig: „Alles läuft“", kasten("Betrieb ruhig", betriebJetzt(b)).bei === "Niemand");
  pruefe("fehlende Adresse der Buchhaltung: dringend erst, wenn Honorar wartet", kasten("Betrieb FiBu fehlt", betriebJetzt({ ...b, fibuFehlt: true })).dringlichkeit === "wait" && kasten("Betrieb FiBu wartet", betriebJetzt({ ...b, fibuFehlt: true, fibuOffen: 2 })).dringlichkeit === "critical");
  pruefe("mit Adresse heißt es „nachsenden“", /nachsenden$/.test(kasten("Betrieb FiBu offen", betriebJetzt({ ...b, fibuOffen: 1 })).satz));
  const ohneRecht = kasten("Betrieb FiBu offen, Administrator", betriebJetzt({ ...b, fibuOffen: 1, darfHonorar: false }));
  pruefe("wer keine Abrechnung öffnen darf, bekommt keinen Knopf dorthin, sondern den Zuständigen genannt", ohneRecht.bei === "Schulleitung" && ohneRecht.ziel === undefined && betriebJetzt({ ...b, fibuOffen: 1 }).ziel?.href === "/verwaltung/honorar/abrechnungen", ohneRecht);
  const viel = kasten("Betrieb viel", betriebJetzt({ ...b, workerAusgefallen: true, dmsFehlt: true, dmsOffen: 3 }));
  pruefe("das Dringendste zuerst, der Rest gezählt (Belege ohne DMS-Adresse nicht doppelt)", viel.dringlichkeit === "critical" && viel.frist === "Danach wartet noch 1 Punkt: Die DMS-Adresse eintragen", viel);
}

console.log("\n8. Dozent und Teilnehmer");
{
  const abend = { beginn: tag("2027-01-12"), zeile: "19:00 Bibelkunde" };
  const d = { offen: null, notenOffen: ["Bibelkunde"], naechsterAbend: abend as typeof abend | null, hatGehaltene: true };
  pruefe("Dozent: offene Anwesenheit zuerst", kasten("Dozent offen", dozentJetzt({ ...d, offen: { tag: "Dienstag, 22.12.", zeile: "Bibelkunde", stand: "noch niemand erfasst", ziel: "#termin-1" } })).ziel?.href === "#termin-1");
  pruefe("Noten erst nach dem letzten Abend", /^Nächster Abend/.test(kasten("Dozent ruhig", dozentJetzt(d)).satz) && /^Noten eintragen/.test(kasten("Dozent Noten", dozentJetzt({ ...d, naechsterAbend: null })).satz));
  pruefe(
    "Dozent: ein zurückgegebener Honorar-Antrag kommt nach der Anwesenheit, vor allem anderen",
    kasten("Dozent Honorar zurück", dozentJetzt({ ...d, honorarZurueck: [{ id: "a1", semester: "Herbst" }] })).ziel?.href === "/dozent/honorar/antrag?antrag=a1",
  );
  pruefe(
    "Dozent: offenes Honorar drängt nicht, solange noch Abende kommen",
    /^Nächster Abend/.test(dozentJetzt({ ...d, honorarOffen: 3 }).satz) &&
      kasten("Dozent Honorar offen", dozentJetzt({ ...d, notenOffen: [], naechsterAbend: null, honorarOffen: 3 })).ziel?.href.startsWith("/dozent/honorar") === true,
  );
  kasten("Dozent leer", dozentJetzt({ ...d, notenOffen: [], naechsterAbend: null, hatGehaltene: false }));

  const t = { statusCode: "AKTIV", frage: { satz: "Waren Sie am Dienstag da?", zeile: "19:00 · Bibelkunde", weitere: 1 }, fehlend: ["Bankverbindung"], naechsterAbend: abend as typeof abend | null };
  pruefe("Teilnehmer: erst die Frage zum Abend", kasten("Teilnehmer Frage", teilnehmerJetzt(t)).frist === "Danach noch 1 weitere Einheit ohne Eintrag");
  pruefe("dann fehlende Angaben", kasten("Teilnehmer Angaben", teilnehmerJetzt({ ...t, frage: null })).ziel?.href === "/meine-daten/ich");
  pruefe("dann der nächste Abend", /^Nächster Abend/.test(kasten("Teilnehmer ruhig", teilnehmerJetzt({ ...t, frage: null, fehlend: [] })).satz));
  pruefe("frisch aufgenommen: sagt, dass es hier weitergeht", /aufgenommen/.test(kasten("Teilnehmer neu", teilnehmerJetzt({ ...t, statusCode: "ANGENOMMEN", frage: null, fehlend: [], naechsterAbend: null })).satz));

  const p = { telefon: "0571", strasse: "Weg 1", ort: "Minden", hatBankverbindung: false, brauchtBankverbindung: true };
  pruefe("fehlende Bankverbindung zählt nur bei Teilnehmern und Dozenten", fehlendeAngaben(p).join() === "Bankverbindung" && fehlendeAngaben({ ...p, brauchtBankverbindung: false }).length === 0);
  pruefe("leere Felder zählen als fehlend", fehlendeAngaben({ ...p, telefon: "  ", ort: null }).join() === "Telefon,Adresse,Bankverbindung");
  pruefe("eine offene neue Adresse geht vor", /neue@example\.org/.test(kasten("Ich E-Mail", eigeneDatenJetzt({ darfBearbeiten: true, fehlend: ["Telefon"], neueEmail: "neue@example.org" })).unterzeile ?? ""));
  kasten("Ich fehlt", eigeneDatenJetzt({ darfBearbeiten: true, fehlend: ["Telefon", "Adresse"], neueEmail: null }));
  kasten("Ich vollständig", eigeneDatenJetzt({ darfBearbeiten: true, fehlend: [], neueEmail: null }));
  pruefe("ohne Bearbeitungsrecht wird nichts verlangt", kasten("Ich nur lesen", eigeneDatenJetzt({ darfBearbeiten: false, fehlend: ["Telefon"], neueEmail: null })).bei === "Niemand");
  pruefe("Abende: führt zur ersten offenen", kasten("Abende offen", abendeJetzt({ offen: 2, ziel: "#einheit-1" })).ziel?.href === "#einheit-1");
  kasten("Abende fertig", abendeJetzt({ offen: 0, ziel: null }));
}

console.log("\n9. Regeln für alle Vorgänge");
{
  const ohneAntwort = alle.filter(({ stand }) => stand.jetztDran === null && !stand.ende);
  pruefe(`jeder der ${alle.length} Stände sagt, was als Nächstes kommt oder dass er zu Ende ist`, ohneAntwort.length === 0, ohneAntwort.map((x) => x.name));
  const mehrere = alle.filter(({ stand }) => stand.schritte.filter((s) => s.status === "aktiv").length !== (stand.jetztDran ? 1 : 0));
  pruefe("genau ein Schritt läuft, am Ende keiner", mehrere.length === 0, mehrere.map((x) => x.name));
  pruefe("die Kurzform am Handy ist nie leer", alle.every(({ stand }) => schrittKurzform(stand) !== ""));
  const punkt = kaesten.filter(({ dran }) => /[.!]$/.test(dran.satz) || dran.satz.trim() === "");
  pruefe(`die ${kaesten.length} Sätze stehen ohne Punkt am Ende`, punkt.length === 0, punkt.map((x) => x.dran.satz));
  const niemand = kaesten.filter(({ dran }) => dran.bei === "Niemand" && (dran.ziel || dran.dringlichkeit));
  pruefe("ist niemand dran, gibt es keinen Knopf und kein „Offen“", niemand.length === 0, niemand.map((x) => x.name));
  const undef = kaesten.filter(({ dran }) => /undefined|null|NaN/.test(JSON.stringify(dran)));
  pruefe("kein „undefined“ in einem Satz", undef.length === 0, undef.map((x) => x.name));
}

console.log("\n10. Protokoll: Klartext zu jedem Code");
{
  const dateien = (ordner: string): string[] =>
    readdirSync(ordner, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? dateien(join(ordner, e.name)) : /\.tsx?$/.test(e.name) ? [join(ordner, e.name)] : [],
    );
  const codes = new Set<string>();
  for (const datei of [...dateien("src"), ...dateien("scripts").filter((d) => !/pruefe-/.test(d)), ...dateien("prisma")]) {
    // Auch `aktion: bedingung ? "A" : "B"`, über mehrere Zeilen bis zum Komma.
    for (const [, wert] of lies(datei).matchAll(/\baktion:\s*([^,{}]*?"[A-Z_]+"[^,{}]*)[,}]/g)) {
      for (const [, code] of wert.matchAll(/"([A-Z]{3,}(?:_[A-Z0-9]+)*)"/g)) codes.add(code);
    }
  }
  const fehlt = [...codes].filter((c) => !AKTION_TEXT[c]).sort();
  pruefe(`alle ${codes.size} Aktionscodes aus dem Quelltext haben einen Klartext`, codes.size >= 70 && fehlt.length === 0, fehlt);
  pruefe("ein unbekannter Code bleibt sichtbar, statt zu verschwinden", aktionText("GIBT_ES_NICHT") === "GIBT_ES_NICHT");
  const seite = lies("src/app/verwaltung/protokoll/page.tsx");
  pruefe("die Seite zeigt den Klartext und den Code (nach ihm wird gesucht)", seite.includes("{aktionText(eintrag.aktion)}") && seite.includes("{eintrag.aktion}</span>"));
}

console.log("\n11. Farben: Kontrast nach WCAG 2.1 (Text mindestens 4,5:1)");
{
  const css = lies("src/app/globals.css");
  type Rgba = [number, number, number, number];
  const farbe = (name: string): Rgba => {
    const wert = new RegExp(`--color-${name}:\\s*([^;]+);`).exec(css)?.[1].trim() ?? "";
    const hex = /^#([0-9a-f]{6})$/i.exec(wert)?.[1];
    if (hex) return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)).concat(1) as Rgba;
    const rgb = /^rgb\((\d+) (\d+) (\d+) \/ ([\d.]+)\)$/.exec(wert);
    if (!rgb) throw new Error(`Farbe ${name} nicht lesbar: „${wert}“`);
    return rgb.slice(1).map(Number) as Rgba;
  };
  const auf = (oben: Rgba, unten: Rgba): Rgba => [0, 1, 2].map((i) => oben[i] * oben[3] + unten[i] * (1 - oben[3])).concat(1) as Rgba;
  const hell = (f: Rgba) => {
    const [r, g, b] = f.slice(0, 3).map((x) => (x / 255 <= 0.03928 ? x / 255 / 12.92 : ((x / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const kontrast = (a: Rgba, b: Rgba) => {
    const [x, y] = [hell(a), hell(b)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
  };
  const paare: [string, string, string[]][] = [
    ["ink", "Text", ["card", "surface"]],
    ["ink-2", "Nebentext", ["card", "surface"]],
    ["action-foreground", "Text auf dem Hauptknopf", ["action"]],
    ["critical-foreground", "Text auf dem roten Knopf", ["critical", "critical-hover"]],
    ["critical", "Rot als Text", ["card", "surface"]],
  ];
  for (const [vorn, wozu, hinten] of paare) {
    const werte = hinten.map((h) => kontrast(farbe(vorn), farbe(h)));
    pruefe(`${wozu}: ${werte.map((w) => w.toFixed(1)).join(" / ")}`, werte.every((w) => w >= 4.5));
  }
  for (const ton of ["ok", "wait", "critical", "info"]) {
    const werte = ["card", "surface"].map((g) => kontrast(farbe(ton), auf(farbe(`${ton}-soft`), farbe(g))));
    pruefe(`Statuspille „${ton}“ auf Karte und Grund: ${werte.map((w) => w.toFixed(1)).join(" / ")}`, werte.every((w) => w >= 4.5));
  }
  for (const flaeche of ["neutral-soft", "action-soft"]) {
    const werte = ["card", "surface"].map((g) => kontrast(farbe("ink-2"), auf(farbe(flaeche), farbe(g))));
    pruefe(`Nebentext auf „${flaeche}“: ${werte.map((w) => w.toFixed(1)).join(" / ")}`, werte.every((w) => w >= 4.5));
  }
  pruefe("Platzhalter in Feldern sind so dunkel wie Nebentext", /::placeholder\s*\{\s*color: var\(--color-ink-2\);/.test(css));
  pruefe("Rand der Eingabefelder (ink-2) mindestens 3:1", kontrast(farbe("ink-2"), farbe("card")) >= 3);
}

console.log("\n12. Quelltext: ein Aufbau für alle Seiten");
{
  const seiten = (ordner: string): string[] =>
    readdirSync(ordner, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? seiten(join(ordner, e.name)) : e.name.endsWith(".tsx") ? [join(ordner, e.name)] : []));
  const tsx = [...seiten("src/app"), ...seiten("src/components")];
  const mit = (muster: RegExp) => tsx.filter((d) => muster.test(lies(d)));
  const klein = mit(/text-\[1[1357](?:\.5)?px\]/).filter((d) => !d.endsWith("portal-kopf.tsx"));
  pruefe("keine eigenen Zwischengrößen neben der Schriftskala", klein.length === 0, klein);
  // `ink-3` hat auf Weiß nur etwa 2,8:1 — für Linien und Punkte, nie für Text.
  const blass = tsx.filter((d) => lies(d).split("\n").some((zeile) => /\btext-ink-3\b/.test(zeile) && !zeile.includes("<Icon ")));
  pruefe("das blasse Grau (ink-3) trägt keinen Text", blass.length === 0, blass);
  const marke = mit(/\b(?:text|border)-credo-(?:rot|gelb|gruen|blau)\b/);
  pruefe("die Markenfarben stehen nur in der CREDO-Linie, nicht als Text oder Rahmen", marke.length === 0, marke);
  const rahmen = lies("src/components/rahmen/app-rahmen.tsx");
  pruefe("die Kurzmeldung hängt in beiden Fassungen des Rahmens", rahmen.split("<KurzmeldungsAnzeige />").length === 3);
  // Diese Knöpfe verschwinden mit ihrem Erfolg — ohne Kurzmeldung sähe niemand, dass es geklappt hat.
  const verschwinden = [
    "anmeldungen/entscheidung.tsx",
    "teilnehmer/uebernehmen-knopf.tsx",
    "teilnehmer/einzeln-uebernehmen-knopf.tsx",
    "semesterueberleitung/zusage-knopf.tsx",
    "semesterueberleitung/wieder-aufnehmen-knopf.tsx",
    "honorar/abrechnungen/[id]/auszahlen-form.tsx",
    "honorar/abrechnungen/[id]/stornieren-knopf.tsx",
  ].filter((pfad) => !/kurzmeldung\.ok/.test(lies(`src/app/verwaltung/${pfad}`)));
  pruefe("wer mit seinem Knopf verschwindet, meldet den Erfolg als Kurzmeldung", verschwinden.length === 0, verschwinden);
}

// Soll-Anzahl: fängt lautlos entfallene Prüfungen ab. Beim Ergänzen anheben.
const ERWARTET = 158;
const gelaufen = geprueft + 1;
pruefe(`alle ${ERWARTET} Prüfungen sind gelaufen`, gelaufen === ERWARTET, gelaufen);

console.log(`\n${geprueft} Prüfungen, ${fehlgeschlagen} fehlgeschlagen.\n`);
process.exit(fehlgeschlagen === 0 ? 0 : 1);
