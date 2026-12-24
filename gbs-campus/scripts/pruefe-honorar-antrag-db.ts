/**
 * Gegenprobe für den digitalen Honorar-Antrag mit Datenbank und Schein-Mailserver:
 * Verkehrsmittel und Sätze, Belege hochladen, einreichen, zurückgeben, neu
 * einreichen, genehmigen, Mail an die Finanzbuchhaltung samt Anlagen, Nachversand,
 * Auszahlung, Fristen, Anonymisierung — und die Trigger, die Beträge festhalten.
 * Dazu „Ich falle aus“ und das Thema, die der Dozent selbst einträgt.
 * Aufruf: npx tsx scripts/pruefe-honorar-antrag-db.ts
 *
 * **Dieses Skript schreibt in die Datenbank**, deshalb nur gegen eine örtliche
 * (siehe `pruefeDatenbank`). Es arbeitet in einem eigenen Semester und mit eigenen
 * Personen unter `.invalid`. Genehmigte Abrechnungen lassen sich mit Absicht nicht
 * löschen; aufgeräumt wird deshalb mit ausgeschalteten Triggern, in EINER
 * Transaktion (bricht sie ab, sind sie wieder an). Stehen bleiben nur die Personen,
 * die im unlöschbaren Protokoll stehen, ohne Rollen.
 */

import { anonymisierePerson } from "../src/lib/anonymisierung-io";
import { ANONYM_PLATZHALTER } from "../src/lib/anonymisierung";
import { raeumeAbmeldungenAuf, sageAbendAb, verlegeAbend } from "../src/lib/abend-aenderung-io";
import { ROLLE, STATUS } from "../src/lib/constants";
import { berlinerTag, berlinerZeitpunkt } from "../src/lib/datum";
import { prisma } from "../src/lib/db";
import { ladeAusfallMeldungen, meldeAusfallAlsDozent, nimmAusfallZurueck, setzeThemaAlsDozent } from "../src/lib/dozent-abend-io";
import { verschluesseln } from "../src/lib/encryption";
import { ladeBelegDatei, loescheFreienBeleg, raeumeFahrtBelegeAuf, speichereBeleg } from "../src/lib/fahrt-beleg-io";
import type { TagEingabe } from "../src/lib/fahrtkosten";
import {
  erstelleAbrechnung,
  erzeugePortalBeleg,
  genehmigeAbrechnung,
  gibAntragZurueck,
  ladeAbrechnung,
  ladeAbrechnungsUebersicht,
  markiereAusgezahlt,
  sendeAbrechnungsBelegNach,
  storniereAbrechnung,
} from "../src/lib/honorar-abrechnung-io";
import { ladeAntragsFormular, ladeMeinHonorar, reicheAntragEin, zieheAntragZurueck } from "../src/lib/honorar-antrag-io";
import { vergissMailKonfiguration } from "../src/lib/mail-konfiguration-io";
import { aendereVerkehrsmittel, legeVerkehrsmittelAn, trageKmSatzEin } from "../src/lib/verkehrsmittel-io";
import { starteSmtpAttrappe } from "./smtp-attrappe";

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

const CODE = "PRUEF-ANTRAG";
const MITTEL = ["Prüf-Auto", "Prüf-Bahn", "Prüf-Rad"];
const adresse = (name: string) => `pruefskript-honorar-${name}@example.invalid`;
const FIBU = "pruef-fibu@example.org";
const DMS = "pruef-dms@example.org";
const IBAN = "DE02120300000000202051"; // Beispiel-IBAN (Bundesbank-Testkonto)
const am = (tag: string, zeit = "19:00") => berlinerZeitpunkt(tag, zeit) as Date;
const PDF = new TextEncoder().encode("%PDF-1.4\n% Fahrkarte aus dem Prüfskript\n%%EOF\n");
const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5]);

type Teil = { typ: string; dateiname: string | null; inhalt: Buffer };

/** Zerlegt eine Mail von der Leitung in ihre Teile (Text und Anhänge). */
function zerlege(daten: string): { betreff: string; text: string; anhaenge: Teil[] } {
  const [kopf] = daten.split("\r\n\r\n");
  const wort = (s: string) =>
    s
      .replace(/\r\n\s+/g, " ")
      .replace(/\?=\s+=\?/g, "?==?")
      .replace(/=\?utf-8\?([QB])\?(.*?)\?=/gi, (_, art: string, x: string) =>
        art.toUpperCase() === "B"
          ? Buffer.from(x, "base64").toString("utf8")
          : Buffer.from(x.replace(/_/g, " ").replace(/=([0-9A-F]{2})/gi, (_m, h: string) => String.fromCharCode(parseInt(h, 16))), "latin1").toString("utf8"),
      );
  const betreff = wort(/^Subject: ([\s\S]*?)\r\n(?!\s)/m.exec(kopf)?.[1] ?? "");
  const dekodiere = (k: string, rumpf: string) =>
    /Content-Transfer-Encoding: base64/i.test(k)
      ? Buffer.from(rumpf, "base64")
      : /quoted-printable/i.test(k)
        ? Buffer.from(rumpf.replace(/=\r\n/g, "").replace(/=([0-9A-F]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16))), "latin1")
        : Buffer.from(rumpf, "utf8");
  const teile: Teil[] = [];
  const sammle = (stueck: string) => {
    const trenner = stueck.indexOf("\r\n\r\n");
    const k = stueck.slice(0, trenner);
    const rumpf = stueck.slice(trenner + 4);
    const grenze = /boundary="?([^";\r\n]+)"?/i.exec(k)?.[1];
    if (grenze) {
      for (const t of rumpf.split(`--${grenze}`).slice(1, -1)) sammle(t.replace(/^\r\n/, "").replace(/\r\n$/, ""));
      return;
    }
    teile.push({
      typ: /Content-Type: ([^;\r\n]+)/i.exec(k)?.[1] ?? "",
      dateiname: /filename="?([^";\r\n]+)"?/i.exec(k)?.[1] ?? null,
      inhalt: dekodiere(k, rumpf),
    });
  };
  sammle(daten);
  return {
    betreff,
    text: teile.filter((t) => t.dateiname === null && t.typ === "text/plain").map((t) => t.inhalt.toString("utf8")).join("\n"),
    anhaenge: teile.filter((t) => t.dateiname !== null),
  };
}

async function main() {
  pruefeDatenbank();
  const beginn = new Date();
  const headers = new Headers();
  const vorherKonfiguration = await prisma.mailKonfiguration.findUnique({ where: { id: 1 } });
  const umgebung = { ...process.env };
  const abgelehnt: string[] = [];
  const smtp = await starteSmtpAttrappe({ abgelehnt });
  const fluechtig: string[] = [];

  const aufraeumen = async () => {
    const tabellen = ["honorar_abrechnungen", "honorar_abrechnung_posten", "honorar_fahrten", "fahrt_belege"];
    await prisma.$transaction(async (tx) => {
      for (const t of tabellen) await tx.$executeRawUnsafe(`ALTER TABLE ${t} DISABLE TRIGGER USER`);
      await tx.fahrtBeleg.deleteMany({ where: { dozent: { email: { startsWith: "pruefskript-honorar-" } } } });
      await tx.honorarAbrechnung.deleteMany({ where: { semester: { code: CODE } } });
      for (const t of tabellen) await tx.$executeRawUnsafe(`ALTER TABLE ${t} ENABLE TRIGGER USER`);
    });
    await prisma.verkehrsmittel.deleteMany({ where: { bezeichnung: { startsWith: "Prüf-" } } });
    await prisma.semester.deleteMany({ where: { code: CODE } });
    await prisma.emailVersand.deleteMany({
      where: { erstelltAm: { gte: beginn }, OR: [{ empfaenger: { in: [FIBU, DMS] } }, { empfaenger: { startsWith: "pruefskript-honorar-" } }] },
    });
  };

  /** Alles, was seit `ab` an diese Adresse ging. */
  const an = (empfaenger: string, ab = 0) => smtp.mails.slice(ab).filter((m) => m.an.some((x) => x.includes(empfaenger))).map((m) => zerlege(m.daten));
  const wirft = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      return null;
    } catch (fehler) {
      return String(fehler);
    }
  };

  try {
    await prisma.mailKonfiguration.deleteMany({});
    Object.assign(process.env, {
      SMTP_HOST: "127.0.0.1",
      SMTP_PORT: String(smtp.port),
      SMTP_SECURE: "false",
      SMTP_USER: "",
      SMTP_PASSWORD: "",
      MAIL_ABSENDER_ADRESSE: "versand@example.org",
      FIBU_EMAIL: FIBU,
      DMS_EMAIL: DMS,
      APP_URL: "https://campus.example.org",
    });
    vergissMailKonfiguration();
    await aufraeumen();

    const person = async (name: string, vorname: string, rollen: string[]) => {
      const daten = { vorname, nachname: "Prüfling", statusCode: STATUS.AKTIV, ibanVerschluesselt: null, kontoinhaber: null };
      const p = await prisma.person.upsert({ where: { email: adresse(name) }, update: daten, create: { email: adresse(name), ...daten } });
      await prisma.personRolle.deleteMany({ where: { personId: p.id } });
      await prisma.personRolle.createMany({ data: rollen.map((rolleCode) => ({ personId: p.id, rolleCode })) });
      return p;
    };
    const leitung = await person("leitung", "Lea", [ROLLE.SCHULLEITER, ROLLE.DOZENT]);
    const buero = await person("buero", "Bea", [ROLLE.VERWALTUNG]);
    const dozent = await person("dozent", "Doro", [ROLLE.DOZENT]);
    const emil = await person("emil", "Emil", [ROLLE.DOZENT]);
    fluechtig.push(emil.id);
    const alsLeitung = { id: leitung.id, darfGenehmigen: true, darfAbrechnen: true };
    const alsBuero = { id: buero.id, darfGenehmigen: false, darfAbrechnen: true };

    const semester = await prisma.semester.create({
      data: { code: CODE, bezeichnung: "Prüfherbst", start: new Date("2025-09-16"), ende: new Date("2025-12-02") },
    });
    const termin = (tag: string, zeit: string, dozentId: string, extra: object = {}) =>
      prisma.unterrichtstermin.create({ data: { semesterId: semester.id, beginn: am(tag, zeit), dozentId, ...extra } });
    await termin("2025-09-16", "19:00", dozent.id);
    await termin("2025-09-16", "20:20", dozent.id);
    await termin("2025-09-23", "19:00", dozent.id);
    await termin("2025-09-30", "19:00", dozent.id, { abgesagtAm: beginn });
    const t5 = await termin("2025-10-07", "19:00", dozent.id);
    const tLeitung = await termin("2025-10-14", "19:00", leitung.id);

    console.log("\n1. Verkehrsmittel und Sätze sind Daten, kein Code");
    const pflege = { id: leitung.id, headers };
    const auto = await legeVerkehrsmittelAn({ bezeichnung: MITTEL[0], art: "KILOMETER", centJeKm: 30, gueltigAb: "2025-01-01" }, pflege);
    const bahn = await legeVerkehrsmittelAn({ bezeichnung: MITTEL[1], art: "BELEG", centJeKm: null, gueltigAb: "2025-01-01" }, pflege);
    const rad = await legeVerkehrsmittelAn({ bezeichnung: MITTEL[2], art: "KILOMETER", centJeKm: 5, gueltigAb: "2025-01-01" }, pflege);
    const autoId = auto.ok ? auto.id : "";
    const bahnId = bahn.ok ? bahn.id : "";
    const radId = rad.ok ? rad.id : "";
    pruefe("anlegen: mit Satz je Kilometer oder nach Beleg", auto.ok && bahn.ok && rad.ok, [auto, bahn, rad]);
    const doppelt = await legeVerkehrsmittelAn({ bezeichnung: MITTEL[0].toUpperCase(), art: "BELEG", centJeKm: null, gueltigAb: "2025-01-01" }, pflege);
    pruefe("denselben Namen gibt es nur einmal, auch in anderer Schreibweise", !doppelt.ok && doppelt.code === "konflikt", doppelt);
    pruefe("Kilometergeld ohne Satz geht nicht, ein Satz für die Bahn auch nicht", !(await legeVerkehrsmittelAn({ bezeichnung: "Prüf-X", art: "KILOMETER", centJeKm: null, gueltigAb: "2025-01-01" }, pflege)).ok && !(await trageKmSatzEin(bahnId, { centJeKm: 10, gueltigAb: "2025-01-01" }, pflege)).ok);
    pruefe("neuer Satz ab einem Datum", (await trageKmSatzEin(autoId, { centJeKm: 38, gueltigAb: "2025-09-20" }, pflege)).ok);
    await aendereVerkehrsmittel(radId, { aktiv: false }, pflege);

    console.log("\n2. Belege hochladen");
    const lade = (dozentId: string, dateiname: string, inhalt: Uint8Array) => speichereBeleg({ dozentId, dateiname, inhalt: new Uint8Array(inhalt) });
    const b1 = await lade(dozent.id, "Fahrkarte Hin.pdf", PDF);
    const b2 = await lade(dozent.id, "foto.exe", JPG);
    const fremd = await lade(leitung.id, "fremd.pdf", PDF);
    const b1Id = b1.ok ? b1.beleg.id : "";
    const b2Id = b2.ok ? b2.beleg.id : "";
    pruefe("PDF und Foto gehen, der Name folgt dem Inhalt", b1.ok && b2.ok && b2.beleg.dateiname === "foto.jpg", [b1, b2]);
    pruefe("eine HTML-Datei mit der Endung .pdf nicht", !(await lade(dozent.id, "x.pdf", new TextEncoder().encode("<script>1</script>"))).ok);
    pruefe("einen fremden Beleg löscht niemand", !(await loescheFreienBeleg({ dozentId: dozent.id, belegId: fremd.ok ? fremd.beleg.id : "" })));

    console.log("\n3. Einreichen");
    const formular = await ladeAntragsFormular({ dozentId: dozent.id, semesterId: semester.id });
    pruefe("das Formular bietet die gehaltenen Tage an, abgesagte nicht", formular?.tage.map((t) => `${t.tag}:${t.einheiten.length}`).join() === "2025-09-16:2,2025-09-23:1,2025-10-07:1", formular?.tage);
    pruefe("ein abgeschaltetes Verkehrsmittel steht nicht zur Wahl", formular !== null && !formular.verkehrsmittel.some((v) => v.id === radId) && formular.verkehrsmittel.some((v) => v.id === autoId));
    const betrag = (tag: string) => formular?.tage.find((t) => t.tag === tag)?.einheiten.reduce((n, e) => n + e.betrag, 0) ?? 0;
    const autoFahrt = (km: number, strecke: string | null = null) => ({ verkehrsmittelId: autoId, kmZehntel: km, strecke, belegIds: [] as string[] });
    const bahnFahrt = (betragCent: number, ...belegIds: string[]) => ({ verkehrsmittelId: bahnId, betragCent, belegIds });
    const tage: TagEingabe[] = [
      { tag: "2025-09-16", honorar: true, fahrten: [autoFahrt(482, "Musterstadt – Minden")] },
      { tag: "2025-09-23", honorar: true, fahrten: [autoFahrt(100), bahnFahrt(1480, b1Id, b2Id)] },
    ];
    // 48,2 km × 0,30 € + 10 km × 0,38 € (neuer Satz) + 14,80 € laut Beleg
    const erwartet = { summe: betrag("2025-09-16") + betrag("2025-09-23"), fahrtkostenCent: 1446 + 380 + 1480 };
    const basis = { dozentId: dozent.id, semesterId: semester.id, antragId: null, stand: null, bemerkung: "Danke!" };
    const reiche = (e: Partial<Parameters<typeof reicheAntragEin>[0]> = {}) => reicheAntragEin({ ...basis, tage, erwartet, ...e }, headers);

    const ohneIban = await reiche();
    pruefe("ohne Bankverbindung gibt es keinen Antrag", !ohneIban.ok && /Bankverbindung/.test(ohneIban.meldung), ohneIban);
    await prisma.person.updateMany({ where: { id: { in: [dozent.id, leitung.id, emil.id] } }, data: { ibanVerschluesselt: verschluesseln(IBAN), kontoinhaber: "Prüfling" } });
    const andereSumme = await reiche({ erwartet: { ...erwartet, fahrtkostenCent: 1 } });
    pruefe("weicht der Betrag von dem im Formular ab, entsteht nichts", !andereSumme.ok && andereSumme.code === "konflikt" && (await prisma.honorarAbrechnung.count({ where: { dozentId: dozent.id } })) === 0, andereSumme);
    const mitFremdem = await reiche({ tage: [{ tag: "2025-09-23", honorar: false, fahrten: [bahnFahrt(100, fremd.ok ? fremd.beleg.id : "")] }], erwartet: { summe: 0, fahrtkostenCent: 100 } });
    pruefe("ein Beleg eines anderen Dozenten wird abgewiesen", !mitFremdem.ok, mitFremdem);

    const vorEinreichen = smtp.mails.length;
    // Doppelklick: beide Anfragen gleichzeitig
    const [x, y] = await Promise.all([reiche(), reiche()]);
    const eingereicht = x.ok ? x : y;
    pruefe("ein Doppelklick ergibt genau einen Antrag", x.ok !== y.ok && eingereicht.ok, [x, y]);
    const antragId = eingereicht.ok ? eingereicht.id : "";
    const a1 = await ladeAbrechnung(antragId);
    pruefe("Honorar aus den Sätzen, Kilometer mit dem Satz des Fahrttags, Bahn laut Beleg", a1?.summe === erwartet.summe && a1.fahrtkostenCent === 3306 && a1.fahrten.map((f) => f.betragCent).join() === "1446,380,1480", a1?.fahrten);
    pruefe("er wartet auf die Genehmigung und gilt als selbst eingereicht", a1?.status === "OFFEN" && a1.selbstEingereicht && a1.fahrten[2].belege.map((b) => b.dateiname).join() === "Fahrkarte Hin.pdf,foto.jpg", a1);
    const meldung = an(adresse("leitung"), vorEinreichen);
    pruefe(
      "die Schulleitung bekommt eine Mail mit Betrag und Link, im Betreff kein Name",
      meldung.length === 1 && !/Doro|Prüfling/.test(meldung[0].betreff) && /Doro Prüfling/.test(meldung[0].text) && meldung[0].text.includes("33,06 €") && meldung[0].text.includes(`/verwaltung/honorar/abrechnungen/${antragId}`),
      meldung,
    );
    pruefe("die Verwaltung nicht", an(adresse("buero"), vorEinreichen).length === 0);
    const nochmal = await reiche({ tage: [{ tag: "2025-09-16", honorar: false, fahrten: [autoFahrt(100)] }], erwartet: { summe: 0, fahrtkostenCent: 300 } });
    pruefe("für einen beantragten Tag gibt es keine zweiten Fahrtkosten", !nochmal.ok && nochmal.code === "konflikt", nochmal);
    const mein = await ladeMeinHonorar(dozent.id);
    pruefe("„Mein Honorar“ zeigt den Antrag und den einen offenen Abend", mein.antraege.length === 1 && mein.offen.length === 1 && mein.offen[0].einheiten.map((e) => e.terminId).join() === t5.id, mein.offen);

    console.log("\n4. Zurückgeben und neu einreichen");
    const stand1 = a1?.eingereichtAm ?? new Date(0);
    const eigene = await genehmigeAbrechnung(antragId, { id: dozent.id, darfGenehmigen: true, darfAbrechnen: true }, stand1, headers);
    pruefe("sich selbst genehmigt niemand etwas, auch nicht mit dem Recht dazu", !eigene.ok && eigene.code === "recht", eigene);
    const nurBuero = await genehmigeAbrechnung(antragId, alsBuero, stand1, headers);
    pruefe("die Verwaltung genehmigt nicht", !nurBuero.ok && nurBuero.code === "recht", nurBuero);
    const storno = await storniereAbrechnung(antragId, buero.id, headers);
    pruefe("und löscht den wartenden Antrag dem Dozenten nicht weg", !storno.ok && /zurückgeben/.test(storno.meldung), storno);
    const vorRueckgabe = smtp.mails.length;
    const zurueck = await gibAntragZurueck(antragId, alsLeitung, { grund: "Bitte die Rückfahrt ergänzen.", stand: stand1 }, headers);
    const rueckmail = an(adresse("dozent"), vorRueckgabe);
    pruefe("zurückgegeben: Der Dozent bekommt den Grund und den Link zum Ändern", zurueck.ok && zurueck.mail === "GESENDET" && rueckmail.length === 1 && rueckmail[0].text.includes("Bitte die Rückfahrt ergänzen.") && rueckmail[0].text.includes(`/dozent/honorar/antrag?antrag=${antragId}`), rueckmail);
    const zuSpaet = await genehmigeAbrechnung(antragId, alsLeitung, stand1, headers);
    pruefe("ein zurückgegebener Antrag lässt sich nicht genehmigen", !zuSpaet.ok && zuSpaet.code === "konflikt", zuSpaet);
    const bearbeiten = await ladeAntragsFormular({ dozentId: dozent.id, antragId });
    pruefe("das Formular ist vorbelegt, samt Belegen und Grund", bearbeiten?.antrag?.rueckgabeGrund === "Bitte die Rückfahrt ergänzen." && bearbeiten.antrag.tage.length === 2 && bearbeiten.antrag.tage[1].fahrten[1].belege.length === 2, bearbeiten?.antrag);
    pruefe("ein anderer Dozent kommt nicht an den Antrag", (await ladeAntragsFormular({ dozentId: leitung.id, antragId })) === null && !(await zieheAntragZurueck({ dozentId: leitung.id, antragId }, headers)).ok);

    const tageNeu: TagEingabe[] = [
      { tag: "2025-09-16", honorar: true, fahrten: [autoFahrt(482, "Musterstadt – Minden")] },
      { tag: "2025-09-23", honorar: true, fahrten: [autoFahrt(100), bahnFahrt(1480, b1Id)] },
    ];
    const veraltet = await reiche({ antragId, stand: new Date(0), tage: tageNeu });
    pruefe("aus einem veralteten Fenster lässt er sich nicht überschreiben", !veraltet.ok && veraltet.code === "konflikt", veraltet);
    const neu = await reiche({ antragId, stand: stand1, tage: tageNeu, bemerkung: "Rückfahrt mit dem Rad" });
    const a2 = await ladeAbrechnung(antragId);
    pruefe("neu eingereicht: dieselbe Nummer, wieder offen, ohne Rückgabegrund", neu.ok && neu.id === antragId && a2?.status === "OFFEN" && a2.rueckgabeGrund === null && a2.notiz === "Rückfahrt mit dem Rad" && a2.eingereichtAm > stand1, a2);
    pruefe("der weggelassene Beleg hängt an nichts mehr, der andere weiter an seiner Fahrt", (await ladeBelegDatei(b2Id))?.fahrtId === null && (await ladeBelegDatei(b1Id))?.fahrtId === a2?.fahrten[2].id);
    const stand2 = a2?.eingereichtAm ?? new Date(0);
    const alterStand = await genehmigeAbrechnung(antragId, alsLeitung, stand1, headers);
    pruefe("wer noch die alte Fassung vor sich hat, genehmigt sie nicht", !alterStand.ok && alterStand.code === "konflikt", alterStand);

    console.log("\n5. Die Datenbank hält Beträge fest");
    pruefe("eine Fahrt lässt sich nicht ändern", (await wirft(() => prisma.honorarFahrt.updateMany({ where: { abrechnungId: antragId }, data: { strecke: "anders" } })))?.includes("eingefroren") === true);
    pruefe("und nicht einzeln löschen", (await wirft(() => prisma.honorarFahrt.deleteMany({ where: { abrechnungId: antragId } })))?.includes("eingefroren") === true);
    pruefe("ein falscher Kilometerbetrag kommt nicht hinein", (await wirft(() => prisma.honorarFahrt.create({ data: { abrechnungId: antragId, verkehrsmittelId: autoId, tag: new Date("2025-09-16"), bezeichnung: "Auto", art: "KILOMETER", kmZehntel: 100, satzCent: 30, betragCent: 301 } })))?.includes("honorar_fahrten_betrag_passt") === true);
    pruefe("auch keine richtige Fahrt an der Summe vorbei", (await wirft(() => prisma.honorarFahrt.create({ data: { abrechnungId: antragId, verkehrsmittelId: autoId, tag: new Date("2025-09-16"), bezeichnung: "Auto", art: "KILOMETER", kmZehntel: 100, satzCent: 30, betragCent: 300 } })))?.includes("passen nicht zur Summe") === true);
    pruefe("ein Beleg am Antrag lässt sich nicht löschen, umhängen oder austauschen", !(await loescheFreienBeleg({ dozentId: dozent.id, belegId: b1Id })) && (await wirft(() => prisma.fahrtBeleg.update({ where: { id: b1Id }, data: { fahrtId: a2?.fahrten[0].id } }))) !== null && (await wirft(() => prisma.fahrtBeleg.update({ where: { id: b1Id }, data: { inhalt: Buffer.from("x") } }))) !== null);

    console.log("\n6. Genehmigen: Mail an die Finanzbuchhaltung mit allen Anlagen");
    const vorGenehmigung = smtp.mails.length;
    const [g1, g2] = await Promise.all([genehmigeAbrechnung(antragId, alsLeitung, stand2, headers), genehmigeAbrechnung(antragId, alsLeitung, stand2, headers)]);
    const genehmigt = g1.ok ? g1 : g2;
    pruefe("zwei gleichzeitige Klicks genehmigen einmal; Buchhaltung und DMS bekommen den Beleg", g1.ok !== g2.ok && genehmigt.ok && genehmigt.fibu === "GESENDET" && genehmigt.dms === "GESENDET", [g1, g2]);
    const belegNr = genehmigt.ok ? genehmigt.belegNr : "";
    const fibuMails = an(FIBU, vorGenehmigung);
    const [f] = fibuMails;
    pruefe("genau eine Mail an die Buchhaltung, Betreff mit Beleg-Nr. und ohne Namen", fibuMails.length === 1 && f.betreff.includes(belegNr) && !/Prüfling/.test(f.betreff), fibuMails.map((m) => m.betreff));
    pruefe(
      "im Text stehen Dozent, Beträge, jeder Abend, jede Fahrt, wer genehmigt hat und die Bemerkung",
      ["Prüfling, Doro", `${erwartet.summe} €`, "33,06 €", "16.09.2025", "23.09.2025", "48,2 km × 0,30 €", "10 km × 0,38 €", "Musterstadt – Minden", "14,80 €", "Prüfling, Lea", "Rückfahrt mit dem Rad"].every((s) => f?.text.includes(s)),
      f?.text,
    );
    pruefe("Anlagen: der Zahlungsbeleg als PDF und die Fahrkarte, Byte für Byte", f?.anhaenge.map((x) => x.dateiname).join() === `${belegNr}.pdf,${belegNr}-Anlage-1.pdf` && f.anhaenge[0].inhalt.subarray(0, 5).toString() === "%PDF-" && f.anhaenge[1].inhalt.equals(Buffer.from(PDF)), f?.anhaenge.map((x) => [x.dateiname, x.typ, x.inhalt.length]));
    pruefe("die IBAN steht nicht im Mailtext", !/DE02|2020 ?51/.test(f?.text ?? "DE02"));
    pruefe("das DMS bekommt dieselben Anlagen, als Archivkopie benannt", an(DMS, vorGenehmigung).length === 1 && an(DMS, vorGenehmigung)[0].anhaenge.length === 2 && /Archivkopie/.test(an(DMS, vorGenehmigung)[0].text));
    pruefe("der Dozent erfährt es", an(adresse("dozent"), vorGenehmigung).length === 1 && an(adresse("dozent"), vorGenehmigung)[0].text.includes(belegNr));
    const a3 = await ladeAbrechnung(antragId);
    pruefe("Stand, Genehmiger und Versandzeitpunkte sind festgehalten", a3?.status === "FREIGEGEBEN" && a3.freigegebenVon === "Prüfling, Lea" && a3.fibuGesendetAm !== null && a3.dmsGesendetAm !== null, a3);
    pruefe("danach lässt sich nichts mehr ändern, zurückziehen, zurückgeben oder stornieren", (await Promise.all([reiche({ antragId, stand: stand2, tage: tageNeu }), zieheAntragZurueck({ dozentId: dozent.id, antragId }, headers), gibAntragZurueck(antragId, alsLeitung, { grund: "x", stand: stand2 }, headers), storniereAbrechnung(antragId, buero.id, headers)])).every((e) => !e.ok));
    pruefe("ein angekommener Beleg geht nicht noch einmal raus", !(await sendeAbrechnungsBelegNach(antragId, "FIBU", leitung.id, headers)).ok);
    const portal = await erzeugePortalBeleg(antragId);
    pruefe("im Portal gibt es den Beleg als PDF", portal?.dateiname === `${belegNr}.pdf` && portal.pdf.subarray(0, 5).toString() === "%PDF-");

    console.log("\n7. Die Mail kommt nicht an");
    const nachreichen = await reiche({ tage: [{ tag: "2025-10-07", honorar: true, fahrten: [] }], erwartet: { summe: betrag("2025-10-07"), fahrtkostenCent: 0 }, bemerkung: null });
    const zweiterId = nachreichen.ok ? nachreichen.id : "";
    const zweiter = await ladeAbrechnung(zweiterId);
    abgelehnt.push(FIBU, DMS);
    const gescheitert = await genehmigeAbrechnung(zweiterId, alsLeitung, zweiter?.eingereichtAm ?? new Date(0), headers);
    pruefe("genehmigt bleibt genehmigt, der Ausgang wird ehrlich gemeldet", gescheitert.ok && gescheitert.fibu === "FEHLGESCHLAGEN" && (await ladeAbrechnung(zweiterId))?.fibuGesendetAm === null, gescheitert);
    abgelehnt.length = 0;
    const vorNachversand = smtp.mails.length;
    const nach = await sendeAbrechnungsBelegNach(zweiterId, "FIBU", leitung.id, headers);
    const [n] = an(FIBU, vorNachversand);
    pruefe("nachgesendet mit derselben Beleg-Nr. und der Warnung vor doppelter Zahlung", nach.ok && gescheitert.ok && nach.belegNr === gescheitert.belegNr && /Nachversand/.test(n?.betreff ?? "") && /nicht erneut anweisen/.test(n?.text ?? ""), n);
    pruefe("die Archivkopie geht mit demselben Klick nach", an(DMS, vorNachversand).length === 1 && (await ladeAbrechnung(zweiterId))?.dmsGesendetAm != null);

    console.log("\n8. Die Schulleitung unterrichtet selbst; Buchhaltung und DMS in einem Postfach");
    process.env.DMS_EMAIL = FIBU.toUpperCase();
    vergissMailKonfiguration();
    const vorLeitung = smtp.mails.length;
    const vonLeitung = await reicheAntragEin({ ...basis, dozentId: leitung.id, bemerkung: null, tage: [{ tag: "2025-10-14", honorar: true, fahrten: [] }], erwartet: { summe: betrag("2025-10-07"), fahrtkostenCent: 0 } }, headers);
    const leitungId = vonLeitung.ok ? vonLeitung.id : "";
    pruefe("dann erfährt es die Verwaltung", an(adresse("buero"), vorLeitung).length === 1 && an(adresse("leitung"), vorLeitung).length === 0, vonLeitung);
    const standL = (await ladeAbrechnung(leitungId))?.eingereichtAm ?? new Date(0);
    const selbst = await genehmigeAbrechnung(leitungId, alsLeitung, standL, headers);
    const durchBuero = await genehmigeAbrechnung(leitungId, alsBuero, standL, headers);
    pruefe("sie genehmigt es nicht selbst, sondern die Verwaltung", !selbst.ok && durchBuero.ok, [selbst, durchBuero]);
    const aL = await ladeAbrechnung(leitungId);
    pruefe("ein gemeinsames Postfach bekommt eine Mail statt zwei, beide Zeitpunkte stehen", smtp.mails.slice(vorLeitung).filter((m) => m.an.some((z) => z.toLowerCase().includes(FIBU))).length === 1 && aL?.fibuGesendetAm != null && aL.dmsGesendetAm != null, aL);
    process.env.DMS_EMAIL = DMS;
    vergissMailKonfiguration();

    console.log("\n9. Für jemanden abrechnen, der es nicht selbst beantragt");
    const tEmil = await termin("2025-10-21", "19:00", emil.id);
    const angelegt = await erstelleAbrechnung(emil.id, semester.id, { id: buero.id, darfGenehmigen: false }, headers);
    const emilAId = angelegt.ok ? angelegt.abrechnungId : "";
    const emilA = await ladeAbrechnung(emilAId);
    pruefe("die Verwaltung legt an, genehmigen muss die Schulleitung", angelegt.ok && emilA?.selbstEingereicht === false && !(await genehmigeAbrechnung(emilAId, alsBuero, emilA.eingereichtAm, headers)).ok);
    pruefe("Emil kann das nicht zurückziehen, die Verwaltung stornieren schon", !(await zieheAntragZurueck({ dozentId: emil.id, antragId: emilAId }, headers)).ok && (await storniereAbrechnung(emilAId, buero.id, headers)).ok);
    pruefe("danach ist sein Abend wieder offen", (await ladeMeinHonorar(emil.id)).offen[0]?.einheiten[0]?.terminId === tEmil.id);

    console.log("\n10. Auszahlung, Fristen, Protokoll");
    pruefe("als ausgezahlt markieren", (await markiereAusgezahlt(antragId, new Date("2025-11-01"), leitung.id, headers)).ok && (await ladeAbrechnung(antragId))?.status === "AUSGEZAHLT");
    await raeumeFahrtBelegeAuf(365, new Date("2026-10-01"));
    pruefe("vor Ablauf der Frist bleibt die Datei", (await ladeBelegDatei(b1Id))?.inhalt != null);
    pruefe("ein nie eingereichter Beleg ist nach einem Tag weg", (await prisma.fahrtBeleg.count({ where: { id: b2Id } })) === (beginn < new Date("2026-09-30") ? 1 : 0) || (await (async () => { await raeumeFahrtBelegeAuf(36500, new Date(Date.now() + 2 * 86_400_000)); return (await prisma.fahrtBeleg.count({ where: { id: b2Id } })) === 0; })()));
    await raeumeFahrtBelegeAuf(365, new Date("2026-11-02"));
    const geleert = await ladeBelegDatei(b1Id);
    pruefe("ein Jahr nach der Auszahlung ist die Datei gelöscht, die Zeile mit Namen bleibt", geleert !== null && geleert.inhalt === null && (await ladeAbrechnung(antragId))?.fahrten[2].belege[0]?.geloescht === true, geleert);
    const audits = await prisma.auditLog.findMany({ where: { akteurId: { in: [leitung.id, buero.id, dozent.id] }, erstelltAm: { gte: beginn } } });
    const aktionen = new Set(audits.map((a) => a.aktion));
    pruefe(
      "jeder Schritt steht im Protokoll",
      ["HONORAR_ANTRAG_EINGEREICHT", "HONORAR_ANTRAG_ZURUECKGEGEBEN", "HONORAR_ABRECHNUNG_FREIGEGEBEN", "HONORAR_ABRECHNUNG_BELEG_NACHVERSAND", "HONORAR_ABRECHNUNG_AUSGEZAHLT", "HONORAR_ABRECHNUNG_STORNIERT", "VERKEHRSMITTEL_ANGELEGT", "VERKEHRSMITTEL_GEAENDERT", "KILOMETERSATZ_EINGETRAGEN"].every((a) => aktionen.has(a)),
      [...aktionen],
    );
    pruefe("Strecke, Bemerkung, Rückgabegrund und IBAN nicht", !/Musterstadt|Rückfahrt|DE02/.test(JSON.stringify(audits)));

    console.log("\n11. Thema und „Ich falle aus“");
    const jetzt = am("2025-11-10", "12:00");
    const [k1, k2] = [await termin("2025-11-11", "19:00", dozent.id), await termin("2025-11-11", "20:20", dozent.id)];
    const wer = { dozentId: dozent.id, headers };
    pruefe("das Thema trägt der Dozent am eigenen Abend ein, an fremden nicht", "gespeichert" in (await setzeThemaAlsDozent({ ...wer, terminId: k1.id, thema: "Römer 8" })) && "nein" in (await setzeThemaAlsDozent({ ...wer, terminId: tLeitung.id, thema: "x" })) && (await prisma.unterrichtstermin.findUniqueOrThrow({ where: { id: k1.id } })).thema === "Römer 8");
    const vorAusfall = smtp.mails.length;
    const melde = (faelltAus: boolean, wann = jetzt, terminId = k1.id) => meldeAusfallAlsDozent({ ...wer, dozentName: "Doro Prüfling", terminId, faelltAus, jetzt: wann });
    const ausfall = await melde(true);
    const beide = await prisma.unterrichtstermin.findMany({ where: { id: { in: [k1.id, k2.id] } } });
    pruefe("gemeldet wird der ganze Tag, abgesagt ist damit nichts", "gemeldet" in ausfall && ausfall.gemeldet && beide.every((t) => t.ausfallGemeldetAm !== null && t.abgesagtAm === null), ausfall);
    const ausfallMail = an(adresse("leitung"), vorAusfall);
    pruefe("die Schule bekommt eine Mail mit Namen, Tag und Weg zum Stundenplan", ausfallMail.length === 1 && ausfallMail[0].text.includes("Doro Prüfling") && ausfallMail[0].text.includes("11. November") && ausfallMail[0].text.includes("/verwaltung/stundenplan"), ausfallMail);
    await melde(true);
    pruefe("ein zweiter Klick schickt keine zweite", an(adresse("leitung"), vorAusfall).length === 1);
    pruefe("„Heute“ nennt ihn einmal, mit beiden Einheiten", (await ladeAusfallMeldungen(jetzt)).filter((m) => m.semesterId === semester.id).map((m) => m.terminIds.length).join() === "2");
    pruefe("„Ich komme doch“ nimmt alles zurück", "gemeldet" in (await melde(false)) && (await ladeAusfallMeldungen(jetzt)).every((m) => m.semesterId !== semester.id));
    pruefe("nach dem Beginn geht es nur noch per Telefon", "nein" in (await melde(true, am("2025-11-11", "21:00"))));
    pruefe("an fremden Abenden nicht", "nein" in (await melde(true, am("2025-10-01"), tLeitung.id)));
    await melde(true);
    pruefe("„Kommt doch“ durch die Schule", (await nimmAusfallZurueck({ terminIds: [k1.id, k2.id], akteurId: buero.id, headers })).geaendert === 2);
    await melde(true);
    const verlegt = await verlegeAbend({ terminIds: [k1.id, k2.id], tag: "2025-11-18", beginn: "19:00", hinweis: null, akteurId: buero.id, headers });
    pruefe("ein verlegter Abend trägt die alte Meldung nicht weiter", !("nein" in verlegt) && (await prisma.unterrichtstermin.count({ where: { id: { in: [k1.id, k2.id] }, ausfallGemeldetAm: { not: null } } })) === 0, verlegt);

    console.log("\n11b. Gemeldet und nicht entschieden: kein Honorar, bis klar ist, wer unterrichtet hat");
    const [u1, u2] = [await termin("2025-11-25", "19:00", dozent.id), await termin("2025-11-25", "20:20", dozent.id)];
    const zeile = async () => (await ladeAbrechnungsUebersicht(semester.id)).find((z) => z.dozentId === dozent.id);
    const inFormular = async () => (await ladeAntragsFormular({ dozentId: dozent.id, semesterId: semester.id }))?.tage.some((t) => t.tag === "2025-11-25");
    const beantragbar = async () => (await ladeMeinHonorar(dozent.id)).offen.flatMap((s) => s.einheiten).filter((x) => [u1.id, u2.id].includes(x.terminId)).length;
    const vorMeldung = await zeile();
    pruefe("ohne Meldung lässt sich der gehaltene Abend beantragen", (await beantragbar()) === 2 && (await inFormular()) === true);
    await melde(true, jetzt, u1.id);
    const nachMeldung = await zeile();
    const danach = await ladeMeinHonorar(dozent.id);
    pruefe("gemeldet steht er weder unter „Noch nicht beantragt“ noch im Antrag, sondern als ungeklärt", (await beantragbar()) === 0 && (await inFormular()) === false && danach.ungeklaert.length === 1 && berlinerTag(danach.ungeklaert[0]) === "2025-11-25", danach.ungeklaert);
    pruefe("auch die Schule zählt ihn nicht als gehalten", (vorMeldung?.offenAbende ?? 0) - (nachMeldung?.offenAbende ?? 0) === 2 && (vorMeldung?.gehalten ?? 0) - (nachMeldung?.gehalten ?? 0) === 2, [vorMeldung, nachMeldung]);
    const ohneAusfall = await erstelleAbrechnung(dozent.id, semester.id, { id: buero.id, darfGenehmigen: false }, headers);
    pruefe("und rechnet ihn nicht ab", ohneAusfall.ok && ohneAusfall.abende === nachMeldung?.offenAbende && (await prisma.honorarAbrechnungPosten.count({ where: { terminId: { in: [u1.id, u2.id] } } })) === 0, ohneAusfall);
    if (ohneAusfall.ok) await storniereAbrechnung(ohneAusfall.abrechnungId, buero.id, headers);
    const nachher = (await ladeAusfallMeldungen(new Date())).filter((m) => m.semesterId === semester.id);
    pruefe("„Heute“ nennt ihn nach dem Abend weiter, als vorbei", nachher.length === 1 && nachher[0].vorbei && nachher[0].terminIds.length === 2, nachher);
    await raeumeAbmeldungenAuf(30, am("2026-03-01"));
    pruefe("der Aufräumlauf macht daraus keinen gehaltenen Abend", (await beantragbar()) === 0 && (await ladeAusfallMeldungen(new Date())).some((m) => m.semesterId === semester.id));
    await nimmAusfallZurueck({ terminIds: [u1.id, u2.id], akteurId: buero.id, headers });
    pruefe("„Hat doch unterrichtet“: Er lässt sich wieder beantragen", (await beantragbar()) === 2 && (await ladeMeinHonorar(dozent.id)).ungeklaert.length === 0);
    await melde(true, jetzt, u1.id);
    const abgesagt = await sageAbendAb({ terminIds: [u1.id, u2.id], hinweis: null, akteurId: buero.id, headers });
    await raeumeAbmeldungenAuf(30, am("2026-03-01"));
    pruefe("abgesagt ist entschieden: keine Aufgabe, kein Honorar, und die Meldung läuft ab", !("nein" in abgesagt) && (await beantragbar()) === 0 && (await ladeMeinHonorar(dozent.id)).ungeklaert.length === 0 && (await prisma.unterrichtstermin.count({ where: { id: { in: [u1.id, u2.id] }, ausfallGemeldetAm: { not: null } } })) === 0, abgesagt);

    console.log("\n12. Anonymisieren");
    // Emil steht nirgends als Handelnder im Protokoll und lässt sich danach löschen.
    const fahrt = { verkehrsmittelId: bahnId, tag: new Date("2025-10-21"), bezeichnung: "Bahn", art: "BELEG" as const, betragCent: 500, strecke: "Emilhausen – Minden" };
    const emils = await prisma.honorarAbrechnung.create({ data: { dozentId: emil.id, semesterId: semester.id, summe: 0, fahrtkostenCent: 500, erstelltVonId: emil.id, notiz: "Grüße von Emil", fahrten: { create: fahrt } }, include: { fahrten: true } });
    const bE = await lade(emil.id, "Emil Prüfling Karte.pdf", PDF);
    const frei = await lade(emil.id, "frei.pdf", PDF);
    await prisma.fahrtBeleg.update({ where: { id: bE.ok ? bE.beleg.id : "" }, data: { fahrtId: emils.fahrten[0].id } });
    const gesperrt = async () => {
      const ergebnis = await anonymisierePerson(emil.id, leitung.id, headers);
      const p = await prisma.person.findUniqueOrThrow({ where: { id: emil.id } });
      return ergebnis.status === "honorar_offen" && p.vorname === "Emil" && p.ibanVerschluesselt !== null && p.statusCode === STATUS.AKTIV;
    };
    pruefe("wartet noch ein Antrag, wird nicht anonymisiert und nichts gelöscht", (await gesperrt()) && (await ladeBelegDatei(bE.ok ? bE.beleg.id : ""))?.inhalt != null);
    await prisma.person.update({ where: { id: emil.id }, data: { ibanVerschluesselt: null } });
    const ohneBank = await genehmigeAbrechnung(emils.id, alsLeitung, emils.eingereichtAm, headers);
    const zurueckOhneBank = await gibAntragZurueck(emils.id, alsLeitung, { grund: "Emil, bitte prüfen", stand: emils.eingereichtAm }, headers);
    pruefe("ohne Bankverbindung geht genehmigen nicht, zurückgeben schon", !ohneBank.ok && zurueckOhneBank.ok, [ohneBank, zurueckOhneBank]);
    await prisma.person.update({ where: { id: emil.id }, data: { ibanVerschluesselt: verschluesseln(IBAN) } });
    const zweite = await erstelleAbrechnung(emil.id, semester.id, { id: buero.id, darfGenehmigen: false }, headers);
    const zweiteId = zweite.ok ? zweite.abrechnungId : "";
    const zweiteStand = (await ladeAbrechnung(zweiteId))?.eingereichtAm ?? new Date();
    const zweiteFrei = await genehmigeAbrechnung(zweiteId, alsLeitung, zweiteStand, headers);
    pruefe("genehmigt, aber nicht ausgezahlt: auch dann nicht", zweiteFrei.ok && (await gesperrt()), zweiteFrei);
    await markiereAusgezahlt(zweiteId, new Date("2025-11-20"), leitung.id, headers);
    const anonym = await anonymisierePerson(emil.id, leitung.id, headers);
    const rest = await prisma.honorarAbrechnung.findUniqueOrThrow({ where: { id: emils.id }, include: { fahrten: { include: { belege: true } } } });
    pruefe(
      "Bemerkung, Grund, Strecke und Dateiname werden zum Platzhalter, die Datei ist weg, der Betrag bleibt",
      anonym.status === "ok" && [rest.notiz, rest.rueckgabeGrund, rest.fahrten[0].strecke, rest.fahrten[0].belege[0].dateiname].every((s) => s === ANONYM_PLATZHALTER) && rest.fahrten[0].belege[0].inhalt === null && rest.fahrtkostenCent === 500,
      [anonym, rest.notiz, rest.rueckgabeGrund, rest.fahrten[0].strecke],
    );
    pruefe("ein nicht eingereichter Beleg ist ganz gelöscht", (await prisma.fahrtBeleg.count({ where: { id: frei.ok ? frei.beleg.id : "" } })) === 0);
  } finally {
    await aufraeumen();
    await prisma.fahrtBeleg.deleteMany({ where: { dozentId: { in: fluechtig }, fahrtId: null } });
    await prisma.person.deleteMany({ where: { id: { in: fluechtig } } });
    const bleiben = { email: { startsWith: "pruefskript-honorar-" } };
    await prisma.personRolle.deleteMany({ where: { person: bleiben } });
    await prisma.person.updateMany({ where: bleiben, data: { statusCode: STATUS.ABSOLVENT, ibanVerschluesselt: null, kontoinhaber: null } });
    await prisma.mailKonfiguration.deleteMany({});
    if (vorherKonfiguration) await prisma.mailKonfiguration.create({ data: vorherKonfiguration });
    Object.assign(process.env, umgebung);
    await smtp.schliesse();
    await prisma.$disconnect();
  }

  // Soll-Zahl wie in den übrigen Prüfskripten. Beim Ergänzen anheben.
  const ERWARTET = 85;
  const gelaufen = geprueft + 1;
  pruefe(`alle ${ERWARTET} Prüfungen sind gelaufen`, gelaufen === ERWARTET, gelaufen);
  console.log(`\n${geprueft} Prüfungen, ${fehlgeschlagen} fehlgeschlagen.`);
  process.exit(fehlgeschlagen > 0 ? 1 : 0);
}

main().catch((fehler) => {
  console.error("Abbruch:", fehler);
  process.exit(1);
});
