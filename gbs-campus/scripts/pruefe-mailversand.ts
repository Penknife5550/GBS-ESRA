/**
 * Gegenprobe für den Mailversand aus den Einstellungen
 * (11_SPEC-Mailversand-Einstellungen.md, Phase P1).
 *
 * Ohne Datenbank. Läuft über `npm run pruefen` mit. Die Verbindungsprüfung läuft
 * gegen einen Schein-Mailserver auf 127.0.0.1 (scripts/smtp-attrappe.ts) — kein
 * Netz nach außen.
 *
 * Was mit der Datenbank zusammenhängt (Speichern, Verschlüsselung,
 * Zwischenspeicher, Rückfall bei falschem Schlüssel, Wechsel des Pools im
 * Mailer), prüft scripts/pruefe-mailversand-db.ts.
 *
 * ACHTUNG beim Erweitern: Eine Prüfung beweist erst dann etwas, wenn sie ROT
 * wird, sobald man die geprüfte Regel entfernt.
 */

import { readFileSync } from "fs";
import {
  ERLAUBTE_PORTS,
  erklaereMailFehler,
  loeseMailKonfigurationAuf,
  mailUmgebung,
  poolOptionen,
  pruefeGespeicherteZeile,
  pruefeMailEingabe,
  pruefOptionen,
  zugangAusEinstellungen,
  zugangAusUmgebung,
  type GespeicherteMailWerte,
  type MailUmgebung,
  type SmtpZugang,
} from "../src/lib/mail-konfiguration";
import { pruefeVerbindung } from "../src/lib/mail-verbindung";
import { starteSmtpAttrappe } from "./smtp-attrappe";

let geprueft = 0;
let fehlgeschlagen = 0;

function pruefe(bezeichnung: string, bedingung: boolean, zusatz?: unknown) {
  geprueft++;
  if (bedingung) {
    console.log(`  ok    ${bezeichnung}`);
  } else {
    fehlgeschlagen++;
    console.log(`  FEHLT ${bezeichnung}`);
    if (zusatz !== undefined) console.log("        ", JSON.stringify(zusatz));
  }
}

function lies(pfad: string): string {
  try {
    return readFileSync(pfad, "utf8");
  } catch {
    return "";
  }
}

const GUELTIG = {
  host: "  SMTP.Example.ORG ",
  port: 587,
  verschluesselung: "STARTTLS",
  benutzer: " versand@example.org ",
  passwort: " mit Leerzeichen ",
  absenderName: " Gemeindebibelschule Minden ",
  absenderAdresse: "versand@example.org",
  antwortAn: "",
  dmsEmail: "  ",
};

async function main() {
  // ---------------------------------------------------------------------------
  console.log("\n1. Eingabe aus der Oberfläche");
  // ---------------------------------------------------------------------------
  const ok = pruefeMailEingabe(GUELTIG);
  pruefe(
    "gültige Eingabe: Host getrimmt und klein, leere Felder werden null, Passwort bleibt unverändert",
    ok.ok &&
      ok.werte.host === "smtp.example.org" &&
      ok.werte.benutzer === "versand@example.org" &&
      ok.werte.passwort === " mit Leerzeichen " &&
      ok.werte.absenderName === "Gemeindebibelschule Minden" &&
      ok.werte.antwortAn === null &&
      ok.werte.dmsEmail === null,
    ok,
  );
  const ohnePasswort = pruefeMailEingabe({ ...GUELTIG, passwort: "" });
  pruefe("leeres Passwort heißt „unverändert“ (null)", ohnePasswort.ok && ohnePasswort.werte.passwort === null);
  const fehlendePasswort = pruefeMailEingabe({ ...GUELTIG, passwort: undefined });
  pruefe("fehlendes Passwort heißt ebenfalls „unverändert“", fehlendePasswort.ok && fehlendePasswort.werte.passwort === null);

  const fehlerIn = (eingabe: unknown, feld: string) => {
    const e = pruefeMailEingabe(eingabe);
    return !e.ok && typeof (e.fehler as Record<string, string>)[feld] === "string";
  };
  for (const port of ERLAUBTE_PORTS) {
    pruefe(`Port ${port} ist erlaubt`, pruefeMailEingabe({ ...GUELTIG, port }).ok);
  }
  pruefe("Port 5432 (Datenbank) wird abgewiesen", fehlerIn({ ...GUELTIG, port: 5432 }, "port"));
  pruefe("Port 80 wird abgewiesen", fehlerIn({ ...GUELTIG, port: 80 }, "port"));
  pruefe("Port als Text wird abgewiesen", fehlerIn({ ...GUELTIG, port: "587" }, "port"));
  pruefe("Port mit Nachkommastelle wird abgewiesen", fehlerIn({ ...GUELTIG, port: 587.5 }, "port"));

  pruefe("Host mit https:// wird abgewiesen", fehlerIn({ ...GUELTIG, host: "https://smtp.example.org" }, "host"));
  pruefe("Host mit Port wird abgewiesen", fehlerIn({ ...GUELTIG, host: "smtp.example.org:587" }, "host"));
  pruefe("Host mit Pfad wird abgewiesen", fehlerIn({ ...GUELTIG, host: "smtp.example.org/x" }, "host"));
  pruefe("Host mit Leerzeichen wird abgewiesen", fehlerIn({ ...GUELTIG, host: "smtp example.org" }, "host"));
  pruefe("leerer Host wird abgewiesen", fehlerIn({ ...GUELTIG, host: "  " }, "host"));
  pruefe("IPv4-Adresse als Host ist erlaubt", pruefeMailEingabe({ ...GUELTIG, host: "192.0.2.10" }).ok);

  pruefe("eine Verschlüsselung „keine“ gibt es nicht", fehlerIn({ ...GUELTIG, verschluesselung: "KEINE" }, "verschluesselung"));
  pruefe("ohne Verschlüsselung wird abgewiesen", fehlerIn({ ...GUELTIG, verschluesselung: undefined }, "verschluesselung"));
  pruefe("TLS ist erlaubt", pruefeMailEingabe({ ...GUELTIG, port: 465, verschluesselung: "TLS" }).ok);

  pruefe(
    "Passwort mit mitkopiertem Zeilenumbruch wird abgewiesen",
    fehlerIn({ ...GUELTIG, passwort: "geheim\n" }, "passwort"),
  );
  pruefe("Passwort über 512 Zeichen wird abgewiesen", fehlerIn({ ...GUELTIG, passwort: "x".repeat(513) }, "passwort"));
  pruefe("Absendername mit Zeilenumbruch wird abgewiesen", fehlerIn({ ...GUELTIG, absenderName: "GBS\r\nBcc: x@y.de" }, "absenderName"));
  pruefe("leerer Absendername wird abgewiesen", fehlerIn({ ...GUELTIG, absenderName: " " }, "absenderName"));
  pruefe("ungültige Absenderadresse wird abgewiesen", fehlerIn({ ...GUELTIG, absenderAdresse: "versand@" }, "absenderAdresse"));
  pruefe("Absenderadresse mit Zeilenumbruch wird abgewiesen", fehlerIn({ ...GUELTIG, absenderAdresse: "a@b.de\r\nx" }, "absenderAdresse"));
  pruefe("ungültige Antwortadresse wird abgewiesen", fehlerIn({ ...GUELTIG, antwortAn: "sekretariat" }, "antwortAn"));
  pruefe("ungültiges DMS-Postfach wird abgewiesen", fehlerIn({ ...GUELTIG, dmsEmail: "dms@lokal" }, "dmsEmail"));
  pruefe("Adresse über 120 Zeichen wird abgewiesen", fehlerIn({ ...GUELTIG, dmsEmail: `${"a".repeat(116)}@b.de` }, "dmsEmail"));
  pruefe("unbekanntes Feld wird abgewiesen statt still verworfen", fehlerIn({ ...GUELTIG, secure: false }, "allgemein"));
  pruefe("kein Objekt wird abgewiesen", fehlerIn("host=smtp", "allgemein") && fehlerIn(null, "allgemein") && fehlerIn([], "allgemein"));

  const migration = lies("prisma/migrations/20261217100000_mail_konfiguration/migration.sql");
  const checkPorts = migration.match(/CHECK \("port" IN \(([^)]*)\)\)/)?.[1]?.split(",").map((p) => Number(p.trim()));
  pruefe(
    "die Datenbank kennt dieselben Ports wie die Prüfung (CHECK in Migration 26)",
    JSON.stringify(checkPorts) === JSON.stringify([...ERLAUBTE_PORTS]),
    checkPorts,
  );
  pruefe("die Datenbank erlaubt genau eine Zeile (CHECK id = 1)", /CHECK \("id" = 1\)/.test(migration));

  const zeile = {
    host: "smtp.example.org",
    port: 587,
    verschluesselung: "STARTTLS",
    benutzer: "versand@example.org",
    absenderName: "GBS",
    absenderAdresse: "versand@example.org",
    antwortAn: null,
    dmsEmail: "dms@example.org",
  };
  const zeileOk = pruefeGespeicherteZeile(zeile);
  pruefe("eine gültige gespeicherte Zeile wird übernommen, samt DMS-Postfach", zeileOk.ok && zeileOk.dmsEmail === "dms@example.org");
  pruefe(
    "eine per SQL verbogene Zeile gilt nicht (Host mit Schema)",
    !pruefeGespeicherteZeile({ ...zeile, host: "https://smtp.example.org" }).ok,
  );

  // ---------------------------------------------------------------------------
  console.log("\n2. Vorrang der Quellen (E-25) und DMS-Postfach (E-29)");
  // ---------------------------------------------------------------------------
  const env: MailUmgebung = {
    SMTP_HOST: "smtp.env.example",
    SMTP_PORT: "465",
    SMTP_SECURE: "true",
    SMTP_USER: "env-benutzer",
    SMTP_PASSWORD: "env-passwort",
    MAIL_ABSENDER_NAME: "Aus der Env",
    MAIL_ABSENDER_ADRESSE: "env@example.org",
    MAIL_ANTWORT_AN: "antwort@example.org",
    DMS_EMAIL: " dms-env@example.org ",
  };
  const gespeichert: GespeicherteMailWerte = {
    host: "smtp.ui.example",
    port: 587,
    verschluesselung: "STARTTLS",
    benutzer: "ui-benutzer",
    passwort: "ui-passwort",
    absenderName: "Aus der Oberfläche",
    absenderAdresse: "ui@example.org",
    antwortAn: null,
  };
  const basis = { standardAbsenderName: "Gemeindebibelschule Minden", stoerung: null };

  const beide = loeseMailKonfigurationAuf({ ...basis, gespeichert, gespeicherteDmsAdresse: "dms-ui@example.org", env });
  pruefe(
    "Einstellungen vor .env: Zugang und DMS-Postfach aus der Oberfläche",
    beide.smtp?.quelle === "OBERFLAECHE" &&
      beide.smtp.host === "smtp.ui.example" &&
      beide.smtp.absenderAdresse === "ui@example.org" &&
      beide.dms?.adresse === "dms-ui@example.org" &&
      beide.dms.quelle === "OBERFLAECHE",
    beide,
  );
  pruefe(
    "kein Mischzugang: Antwortadresse der .env gilt nicht, wenn die Oberfläche keine hat",
    beide.smtp?.antwortAn === null,
  );
  const ohneUiPasswort = loeseMailKonfigurationAuf({
    ...basis,
    gespeichert: { ...gespeichert, passwort: null },
    gespeicherteDmsAdresse: null,
    env,
  });
  pruefe(
    "kein Mischzugang: das Passwort der .env springt nicht für ein fehlendes ein",
    ohneUiPasswort.smtp?.quelle === "OBERFLAECHE" && ohneUiPasswort.smtp.passwort === null,
  );

  const nurEnv = loeseMailKonfigurationAuf({ ...basis, gespeichert: null, gespeicherteDmsAdresse: null, env });
  pruefe(
    "ohne gespeicherte Konfiguration gilt die .env, DMS_EMAIL getrimmt",
    nurEnv.smtp?.quelle === "ENV" && nurEnv.smtp.host === "smtp.env.example" && nurEnv.dms?.adresse === "dms-env@example.org" && nurEnv.dms.quelle === "ENV",
    nurEnv,
  );
  const dmsEinzeln = loeseMailKonfigurationAuf({ ...basis, gespeichert, gespeicherteDmsAdresse: null, env });
  pruefe(
    "leeres DMS-Feld in der Oberfläche: DMS_EMAIL der .env gilt weiter (kein stiller Verlust)",
    dmsEinzeln.smtp?.quelle === "OBERFLAECHE" && dmsEinzeln.dms?.quelle === "ENV",
  );
  const passwortKaputt = loeseMailKonfigurationAuf({
    ...basis,
    gespeichert: null,
    gespeicherteDmsAdresse: "dms-ui@example.org",
    env,
    stoerung: "Passwort nicht zu entschlüsseln",
  });
  pruefe(
    "Passwort nicht zu entschlüsseln: SMTP aus der .env, DMS-Postfach aus der Oberfläche, Störung bleibt sichtbar",
    passwortKaputt.smtp?.quelle === "ENV" &&
      passwortKaputt.dms?.quelle === "OBERFLAECHE" &&
      passwortKaputt.stoerung === "Passwort nicht zu entschlüsseln",
  );
  const nichts = loeseMailKonfigurationAuf({ ...basis, gespeichert: null, gespeicherteDmsAdresse: null, env: {} });
  pruefe("weder Einstellungen noch .env: kein Zugang, kein DMS-Postfach", nichts.smtp === null && nichts.dms === null);
  pruefe(
    ".env wie bisher: ohne MAIL_ABSENDER_ADRESSE kein Zugang",
    zugangAusUmgebung({ ...env, MAIL_ABSENDER_ADRESSE: undefined }, "X") === null &&
      zugangAusUmgebung({ ...env, SMTP_HOST: "" }, "X") === null,
  );

  const envAlt = zugangAusUmgebung({ SMTP_HOST: "h", MAIL_ABSENDER_ADRESSE: "a@b.de", SMTP_PASSWORD: "p" }, "Standardname");
  pruefe(
    ".env wie bisher: Port 587, kein TLS von Anfang an, kein erzwungenes STARTTLS, ohne SMTP_USER keine Anmeldung",
    envAlt !== null &&
      envAlt.port === 587 &&
      !envAlt.secure &&
      !envAlt.requireTLS &&
      envAlt.benutzer === null &&
      envAlt.passwort === null &&
      envAlt.absenderName === "Standardname" &&
      envAlt.antwortAn === null,
    envAlt,
  );
  const envTls = zugangAusUmgebung(env, "X");
  pruefe(
    ".env wie bisher: SMTP_SECURE=true und SMTP_PORT übernommen",
    envTls?.secure === true && envTls.port === 465 && envTls.requireTLS === false && envTls.passwort === "env-passwort",
  );
  const gepflueckt = mailUmgebung({ SMTP_HOST: "h", DATABASE_URL: "postgres://geheim", SESSION_SECRET: "s" });
  pruefe(
    "aus process.env werden nur die Mail-Variablen gelesen",
    gepflueckt.SMTP_HOST === "h" && !("DATABASE_URL" in gepflueckt) && !("SESSION_SECRET" in gepflueckt),
  );

  // ---------------------------------------------------------------------------
  console.log("\n3. Optionen für nodemailer");
  // ---------------------------------------------------------------------------
  const starttls = zugangAusEinstellungen(gespeichert);
  const tls = zugangAusEinstellungen({ ...gespeichert, port: 465, verschluesselung: "TLS" });
  const pStart = poolOptionen(starttls);
  const pTls = poolOptionen(tls);
  pruefe(
    "STARTTLS aus der Oberfläche wird erzwungen (requireTLS) — das Passwort geht nie unverschlüsselt über die Leitung",
    pStart.secure === false && (pStart as { requireTLS?: boolean }).requireTLS === true,
    pStart,
  );
  pruefe("SSL/TLS: von Anfang an verschlüsselt", pTls.secure === true && !(pTls as { requireTLS?: boolean }).requireTLS);
  pruefe(
    ".env-Rückfall ohne requireTLS (bisheriges Verhalten, kein laufender Server bricht)",
    envAlt !== null && !("requireTLS" in poolOptionen(envAlt)),
  );
  pruefe(
    "Pool mit 3 Verbindungen und Zeitgrenzen 10/10/20 s",
    pStart.pool === true &&
      pStart.maxConnections === 3 &&
      pStart.connectionTimeout === 10_000 &&
      pStart.greetingTimeout === 10_000 &&
      pStart.socketTimeout === 20_000,
  );
  pruefe(
    "Anmeldung nur mit Benutzer",
    (pStart.auth as { user?: string } | undefined)?.user === "ui-benutzer" &&
      poolOptionen(zugangAusEinstellungen({ ...gespeichert, benutzer: null })).auth === undefined,
  );
  pruefe(
    "ohne Benutzer wird auch kein gespeichertes Passwort benutzt",
    zugangAusEinstellungen({ ...gespeichert, benutzer: null }).passwort === null,
  );
  pruefe("„Verbindung prüfen“ nutzt keinen Pool", !("pool" in pruefOptionen(starttls)));

  // ---------------------------------------------------------------------------
  console.log("\n4. Fehlercodes in Klartext");
  // ---------------------------------------------------------------------------
  const mitCode = (code: string, meldung = "x") => Object.assign(new Error(meldung), { code });
  const erklaerung = (code: string) => erklaereMailFehler(mitCode(code)).meldung;
  pruefe("EAUTH: Benutzer oder Passwort", erklaerung("EAUTH").startsWith("Benutzer oder Passwort abgelehnt"));
  pruefe("EDNS: Server-Name", erklaerung("EDNS").includes("Server-Namen gibt es nicht"));
  pruefe("ETIMEDOUT: Port und Verschlüsselung", erklaerung("ETIMEDOUT").includes("Port und Verschlüsselung"));
  pruefe("ESOCKET: Port und Verschlüsselung", erklaerung("ESOCKET").includes("Port und Verschlüsselung"));
  pruefe("ETLS: kein STARTTLS", erklaerung("ETLS").includes("STARTTLS"));
  pruefe("ECONNECTION: abgebrochen", erklaerung("ECONNECTION").includes("abgebrochen"));
  pruefe("unbekannter Code: allgemeine Meldung", erklaerung("EIRGENDWAS") === "Die Verbindung zum Mailserver ist gescheitert.");
  pruefe(
    "Zertifikatsfehler werden als solche erklärt",
    erklaereMailFehler(mitCode("ESOCKET", "self-signed certificate in certificate chain")).meldung.includes("Zertifikat"),
  );
  const mitGeheimnis = erklaereMailFehler(
    mitCode("EAUTH", `Invalid login: 535 AUTH ${Buffer.from("S3hr-Geh3im").toString("base64")} S3hr-Geh3im`),
    ["S3hr-Geh3im"],
  );
  pruefe(
    "das Passwort wird aus der Serverantwort entfernt — im Klartext und Base64-kodiert",
    mitGeheimnis.antwort !== null &&
      !mitGeheimnis.antwort.includes("S3hr-Geh3im") &&
      !mitGeheimnis.antwort.includes(Buffer.from("S3hr-Geh3im").toString("base64")) &&
      mitGeheimnis.antwort.includes("[entfernt]"),
    mitGeheimnis,
  );
  const lang = erklaereMailFehler(mitCode("EPROTOCOL", "y".repeat(2000)));
  pruefe("lange Serverantworten werden gekürzt", lang.antwort !== null && lang.antwort.length <= 300);
  pruefe(
    "Code und Antwort stehen getrennt von der Erklärung",
    erklaereMailFehler(mitCode("EAUTH", "535 5.7.8 nope")).code === "EAUTH" &&
      erklaereMailFehler(mitCode("EAUTH", "535 5.7.8 nope")).antwort === "535 5.7.8 nope",
  );
  pruefe("kein Error-Objekt: allgemeine Meldung ohne Code", erklaereMailFehler({}).code === null);

  // ---------------------------------------------------------------------------
  console.log("\n5. Verbindung prüfen gegen einen Schein-Mailserver (127.0.0.1)");
  // ---------------------------------------------------------------------------
  const attrappe = await starteSmtpAttrappe({ benutzer: "versand", passwort: "Richtig-123" });
  // Der Schein-Server kann kein TLS. Mit einem .env-Zugang (ohne requireTLS)
  // lassen sich Anmeldung und Fehlercodes trotzdem echt durchspielen.
  const zugang = (aenderung: Partial<SmtpZugang>): SmtpZugang => ({
    quelle: "ENV",
    host: "127.0.0.1",
    port: attrappe.port,
    secure: false,
    requireTLS: false,
    benutzer: "versand",
    passwort: "Richtig-123",
    absenderName: "GBS",
    absenderAdresse: "versand@example.org",
    antwortAn: null,
    ...aenderung,
  });
  try {
    const gelungen = await pruefeVerbindung(zugang({}));
    pruefe("richtige Anmeldung: Prüfung gelingt", gelungen.ok, gelungen);
    pruefe(
      "„Verbindung prüfen“ verschickt keine Mail (kein MAIL FROM, kein DATA)",
      attrappe.befehle.some((b) => b.startsWith("AUTH PLAIN")) &&
        !attrappe.befehle.some((b) => /^(MAIL|RCPT|DATA)\b/i.test(b)) &&
        attrappe.mails.length === 0,
      attrappe.befehle,
    );

    const falsch = await pruefeVerbindung(zugang({ passwort: "Falsch-456" }));
    pruefe(
      "falsches Passwort: EAUTH mit Erklärung, das Passwort steht nicht in der Antwort",
      !falsch.ok &&
        falsch.code === "EAUTH" &&
        falsch.meldung.startsWith("Benutzer oder Passwort abgelehnt") &&
        !JSON.stringify(falsch).includes("Falsch-456"),
      falsch,
    );

    attrappe.befehle.length = 0;
    const erzwungen = await pruefeVerbindung({ ...zugang({}), quelle: "OBERFLAECHE", requireTLS: true });
    pruefe(
      "STARTTLS erzwungen, Server kann kein TLS: Abbruch mit ETLS — VOR der Anmeldung",
      !erzwungen.ok && erzwungen.code === "ETLS" && !attrappe.befehle.some((b) => b.startsWith("AUTH")),
      { erzwungen, befehle: attrappe.befehle },
    );
  } finally {
    await attrappe.schliesse();
  }

  const zu = await pruefeVerbindung(zugang({ port: attrappe.port }));
  pruefe(
    "niemand lauscht auf dem Port: Fehler mit Erklärung statt Absturz",
    !zu.ok && zu.code === "ESOCKET" && zu.meldung.includes("Port"),
    zu,
  );

  const stumm = await starteSmtpAttrappe({ ohneGruss: true });
  try {
    const kurz = { connectionTimeout: 500, greetingTimeout: 300, socketTimeout: 500 };
    const vorher = Date.now();
    const keinGruss = await pruefeVerbindung(zugang({ port: stumm.port }), kurz);
    pruefe(
      "Server grüßt nicht: ETIMEDOUT nach der Zeitgrenze, nicht nach Minuten",
      !keinGruss.ok && keinGruss.code === "ETIMEDOUT" && Date.now() - vorher < 5_000,
      keinGruss,
    );
  } finally {
    await stumm.schliesse();
  }

  // ---------------------------------------------------------------------------
  console.log("\n6. Aufbau im Quelltext");
  // ---------------------------------------------------------------------------
  const regeln = lies("src/lib/mail-konfiguration.ts");
  const io = lies("src/lib/mail-konfiguration-io.ts");
  const verbindung = lies("src/lib/mail-verbindung.ts");
  const mailer = lies("src/lib/mailer.ts");
  const konfiguration = lies("src/lib/konfiguration.ts");
  const instrumentation = lies("src/instrumentation.ts");
  const health = lies("src/app/api/health/route.ts");

  pruefe(
    "die Regeln laden zur Laufzeit nichts (nur Typen) — die Oberfläche kann sie ohne Ballast nutzen",
    regeln.length > 0 && [...regeln.matchAll(/^import (?!type )/gm)].length === 0,
  );
  pruefe(
    "Verbindung prüfen kommt ohne Datenbank aus",
    verbindung.length > 0 && !/@\/lib\/db|prisma/.test(verbindung.replace(/\/\*[\s\S]*?\*\//g, "")),
  );

  // Nur noch ein Ort liest die Mail-Variablen: mailUmgebung(process.env) im io-Modul.
  const quelltexte = [
    "src/lib/mailer.ts",
    "src/lib/konfiguration.ts",
    "src/instrumentation.ts",
    "src/app/api/health/route.ts",
    "src/lib/zeugnis-io.ts",
    "src/lib/honorar-io.ts",
    "src/lib/honorar-abrechnung-io.ts",
    "src/lib/mail-konfiguration-io.ts",
    "src/lib/mail-verbindung.ts",
  ];
  const direkt = quelltexte.filter((p) => /process\.env\.(SMTP_|MAIL_ABSENDER|MAIL_ANTWORT|DMS_EMAIL)/.test(lies(p)));
  pruefe("niemand liest SMTP_*, MAIL_* oder DMS_EMAIL direkt aus process.env (sonst wirkte E-25 dort nicht)", direkt.length === 0, direkt);
  pruefe("das io-Modul liest die .env über mailUmgebung", /env: mailUmgebung\(process\.env\)/.test(io));

  pruefe(
    "konfiguration.ts bleibt ohne Datenbank (instrumentation.ts kompiliert sie auch für Edge)",
    konfiguration.length > 0 && !/from "@\/lib\/(db|mail-konfiguration-io)"/.test(konfiguration) && !/smtpKonfiguriert|dmsAdresse\(/.test(konfiguration.replace(/\/\*[\s\S]*?\*\//g, "")),
  );
  const weiche = instrumentation.indexOf('if (process.env.NEXT_RUNTIME === "nodejs") {');
  const dynamisch = instrumentation.indexOf('await import("@/lib/mail-konfiguration-io")');
  pruefe(
    "instrumentation.ts lädt das io-Modul erst im Node-Zweig, nach der Pflichtprüfung, und dynamisch",
    weiche >= 0 &&
      dynamisch > weiche &&
      dynamisch > instrumentation.indexOf("process.exit(1)") &&
      !/^import .*mail-konfiguration-io/m.test(instrumentation),
  );
  pruefe(
    "Startmeldung und Healthcheck warten auf die Konfiguration (await)",
    /if \(!\(await smtpKonfiguriert\(\)\)\)/.test(instrumentation) &&
      /if \(!\(await dmsAdresse\(\)\)\)/.test(instrumentation) &&
      /const smtp = await smtpKonfiguriert\(\);/.test(health),
  );
  pruefe(
    "„Konfiguration vollständig“ steht genau einmal in der Startprüfung (der Durchstich zählt die Zeile)",
    instrumentation.split("Konfiguration vollständig").length === 2,
  );

  const sende = mailer.slice(mailer.indexOf("export async function sendeMail"));
  pruefe(
    "der Mailer erst protokolliert, dann die Konfiguration lädt, dann verschickt",
    sende.indexOf("legeProtokollAn(auftrag)") >= 0 &&
      sende.indexOf("legeProtokollAn(auftrag)") < sende.indexOf("await ladeMailKonfiguration()") &&
      sende.indexOf("await ladeMailKonfiguration()") < sende.indexOf("holeTransport(smtp).sendMail("),
  );
  pruefe(
    "Absender und Antwortadresse kommen aus dem geltenden Zugang",
    /from: \{ name: smtp\.absenderName, address: smtp\.absenderAdresse \}/.test(mailer) && /replyTo: smtp\.antwortAn \?\? undefined/.test(mailer),
  );
  const hole = mailer.slice(mailer.indexOf("function holeTransport"), mailer.indexOf("async function legeProtokollAn"));
  pruefe(
    "der Pool gilt für genau einen Zugang; ein neuer Zugang bekommt einen neuen Pool",
    /const optionen = poolOptionen\(zugang\);/.test(hole) &&
      /if \(transport && transport\.kennung === kennung\) return transport\.transporter;/.test(hole) &&
      /nodemailer\.createTransport\(optionen\)/.test(hole),
  );
  pruefe(
    "der alte Pool wird verzögert geschlossen (nodemailer verwirft beim Schließen wartende Mails)",
    /setTimeout\(\(\) => alt\.close\(\), ALTEN_POOL_SCHLIESSEN_NACH_MS\)\.unref\(\);/.test(hole) &&
      /const ALTEN_POOL_SCHLIESSEN_NACH_MS = 5 \* 60_000;/.test(mailer),
  );
  pruefe(
    "die Kennung des Pools (enthält das Passwort) geht in kein Log",
    !/console\.\w+\([^;]*kennung/.test(mailer) && !/console\.\w+\([^;]*optionen/.test(mailer),
  );

  const speichern = io.slice(io.indexOf("export async function speichereMailKonfiguration"));
  pruefe(
    "Speichern: erst die Eingabe prüfen, dann die Verbindung, erst danach schreiben und vergessen",
    speichern.indexOf("pruefeMailEingabe(roh)") >= 0 &&
      speichern.indexOf("pruefeMailEingabe(roh)") < speichern.indexOf("(optionen.pruefe ?? pruefeVerbindung)(zugang)") &&
      speichern.indexOf("(optionen.pruefe ?? pruefeVerbindung)(zugang)") < speichern.indexOf("prisma.mailKonfiguration.upsert(") &&
      speichern.indexOf("prisma.mailKonfiguration.upsert(") < speichern.indexOf("vergissMailKonfiguration();"),
  );
  pruefe(
    "gespeichert wird nur Geheimtext",
    /passwortVerschluesselt: passwort \? verschluesseln\(passwort\) : null/.test(speichern),
  );
  pruefe(
    "das io-Modul loggt keine Fehlermeldungen (nur Codes) und nie ein Passwort",
    !/console\.\w+\([^;]*(passwort|fehler\.message)/i.test(io),
  );

  // Soll-Zahl: Ein Abschnitt, der still nicht läuft (etwa weil ein früher Abbruch
  // ihn überspringt), fällt so auf. Beim Ergänzen anheben.
  const ERWARTET = 88;
  // vorgegriffen, damit sich die Prüfung selbst mitzählt.
  const gelaufen = geprueft + 1;
  pruefe(`alle ${ERWARTET} Prüfungen sind gelaufen`, gelaufen === ERWARTET, gelaufen);

  console.log(`\n${geprueft} Prüfungen, ${fehlgeschlagen} fehlgeschlagen.`);
  if (fehlgeschlagen > 0) process.exit(1);
}

main().catch((fehler) => {
  console.error("Abbruch:", fehler);
  process.exit(1);
});
