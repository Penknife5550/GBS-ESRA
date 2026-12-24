/**
 * Gegenprobe für den Mailversand aus den Einstellungen
 * (11_SPEC-Mailversand-Einstellungen.md, Phasen P1 bis P4).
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

import { readdirSync, readFileSync } from "fs";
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
  beschreibeMailAenderung,
  mailStandOhneGeheimnis,
  warnungNachAenderung,
  zugangOhneGeheimnis,
  gespeichertesPasswortGilt,
  VERSAND_ZEITGRENZEN,
  istGesperrteZieladresse,
  istGesperrterZielname,
  ZIEL_GESPERRT_CODE,
  type GespeicherteMailWerte,
  type MailStand,
  type MailUmgebung,
  type SmtpZugang,
} from "../src/lib/mail-konfiguration";
import { mailDefinition } from "../src/lib/mail-vorlagen";
import { gesperrtesZiel, pruefeVerbindung } from "../src/lib/mail-verbindung";
import {
  FELD_NAMEN,
  PORT_OPTIONEN,
  envHinweis,
  formularStart,
  mailStatus,
  meldungAusFehler,
  meldungNachPruefen,
  meldungNachSpeichern,
  passwortZustand,
  rumpfAusFormular,
  verschluesselungFuerPort,
  type MailversandAnsicht,
} from "../src/lib/mailversand-anzeige";
import { starteSmtpAttrappe } from "./smtp-attrappe";
import {
  anmeldeAdresse,
  istJa,
  planeAdmin,
  pruefeAdminEmail,
  pruefeAdminName,
  RUECKFRAGE,
  type BestehendePerson,
} from "../src/lib/admin-anlegen";
import { SYSTEM_GRUENDE, SYSTEM_GRUND } from "../src/lib/status";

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
    fibuEmail: "fibu@example.org",
  };
  const zeileOk = pruefeGespeicherteZeile(zeile);
  pruefe("eine gültige gespeicherte Zeile wird übernommen, samt den Postfächern von DMS und Finanzbuchhaltung", zeileOk.ok && zeileOk.postfaecher.dmsEmail === "dms@example.org" && zeileOk.postfaecher.fibuEmail === "fibu@example.org");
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
    FIBU_EMAIL: " fibu-env@example.org ",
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
  const basis = { standardAbsenderName: "Gemeindebibelschule Minden", stoerung: null, gespeicherteFibuAdresse: null as string | null };

  const beide = loeseMailKonfigurationAuf({ ...basis, gespeichert, gespeicherteDmsAdresse: "dms-ui@example.org", gespeicherteFibuAdresse: "fibu-ui@example.org", env });
  pruefe(
    "Einstellungen vor .env: Zugang und beide Postfächer aus der Oberfläche",
    beide.smtp?.quelle === "OBERFLAECHE" &&
      beide.smtp.host === "smtp.ui.example" &&
      beide.smtp.absenderAdresse === "ui@example.org" &&
      beide.dms?.adresse === "dms-ui@example.org" &&
      beide.dms.quelle === "OBERFLAECHE" &&
      beide.fibu?.adresse === "fibu-ui@example.org" &&
      beide.fibu.quelle === "OBERFLAECHE",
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
    "ohne gespeicherte Konfiguration gilt die .env, DMS_EMAIL und FIBU_EMAIL getrimmt",
    nurEnv.fibu?.adresse === "fibu-env@example.org" && nurEnv.fibu.quelle === "ENV" && nurEnv.smtp?.quelle === "ENV" && nurEnv.smtp.host === "smtp.env.example" && nurEnv.dms?.adresse === "dms-env@example.org" && nurEnv.dms.quelle === "ENV",
    nurEnv,
  );
  const dmsEinzeln = loeseMailKonfigurationAuf({ ...basis, gespeichert, gespeicherteDmsAdresse: null, env });
  pruefe(
    "leere Postfach-Felder in der Oberfläche: DMS_EMAIL und FIBU_EMAIL der .env gelten weiter (kein stiller Verlust)",
    dmsEinzeln.fibu?.quelle === "ENV" && dmsEinzeln.smtp?.quelle === "OBERFLAECHE" && dmsEinzeln.dms?.quelle === "ENV",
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
  // Der Schein-Server lauscht auf 127.0.0.1, den die Zielsperre der Anwendung
  // ablehnt (Abschnitt 5b). Hier deshalb die Ausnahme, die nur Prüfskripte setzen.
  const INTERN = { interneZieleErlauben: true };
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
    const gelungen = await pruefeVerbindung(zugang({}), VERSAND_ZEITGRENZEN, INTERN);
    pruefe("richtige Anmeldung: Prüfung gelingt", gelungen.ok, gelungen);
    pruefe(
      "„Verbindung prüfen“ verschickt keine Mail (kein MAIL FROM, kein DATA)",
      attrappe.befehle.some((b) => b.startsWith("AUTH PLAIN")) &&
        !attrappe.befehle.some((b) => /^(MAIL|RCPT|DATA)\b/i.test(b)) &&
        attrappe.mails.length === 0,
      attrappe.befehle,
    );

    const falsch = await pruefeVerbindung(zugang({ passwort: "Falsch-456" }), VERSAND_ZEITGRENZEN, INTERN);
    pruefe(
      "falsches Passwort: EAUTH mit Erklärung, das Passwort steht nicht in der Antwort",
      !falsch.ok &&
        falsch.code === "EAUTH" &&
        falsch.meldung.startsWith("Benutzer oder Passwort abgelehnt") &&
        !JSON.stringify(falsch).includes("Falsch-456"),
      falsch,
    );

    attrappe.befehle.length = 0;
    const erzwungen = await pruefeVerbindung({ ...zugang({}), quelle: "OBERFLAECHE", requireTLS: true }, VERSAND_ZEITGRENZEN, INTERN);
    pruefe(
      "STARTTLS erzwungen, Server kann kein TLS: Abbruch mit ETLS — VOR der Anmeldung",
      !erzwungen.ok && erzwungen.code === "ETLS" && !attrappe.befehle.some((b) => b.startsWith("AUTH")),
      { erzwungen, befehle: attrappe.befehle },
    );
  } finally {
    await attrappe.schliesse();
  }

  const zu = await pruefeVerbindung(zugang({ port: attrappe.port }), VERSAND_ZEITGRENZEN, INTERN);
  pruefe(
    "niemand lauscht auf dem Port: Fehler mit Erklärung statt Absturz",
    !zu.ok && zu.code === "ESOCKET" && zu.meldung.includes("Port"),
    zu,
  );

  const stumm = await starteSmtpAttrappe({ ohneGruss: true });
  try {
    const kurz = { connectionTimeout: 500, greetingTimeout: 300, socketTimeout: 500 };
    const vorher = Date.now();
    const keinGruss = await pruefeVerbindung(zugang({ port: stumm.port }), kurz, INTERN);
    pruefe(
      "Server grüßt nicht: ETIMEDOUT nach der Zeitgrenze, nicht nach Minuten",
      !keinGruss.ok && keinGruss.code === "ETIMEDOUT" && Date.now() - vorher < 5_000,
      keinGruss,
    );
  } finally {
    await stumm.schliesse();
  }

  // ---------------------------------------------------------------------------
  console.log("\n5b. Zielsperre: keine Verbindung zum Server des Portals selbst");
  // ---------------------------------------------------------------------------
  const gesperrt = [
    "127.0.0.1", "127.1.2.3", "0.0.0.0", "169.254.169.254", "::1", "::", "0:0:0:0:0:0:0:1",
    "fe80::1", "febf::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:169.254.169.254", "[::1]", "fe80::1%eth0",
  ];
  const erlaubt = [
    "10.0.0.5", "172.17.0.1", "192.168.1.10", "203.0.113.5", "2001:db8::1", "fec0::1", "::ffff:192.168.1.10",
    "128.0.0.1", "169.255.0.1", "smtp.example.org", "1::", "",
  ];
  const falschGesperrt = erlaubt.filter((a) => istGesperrteZieladresse(a));
  const falschErlaubt = gesperrt.filter((a) => !istGesperrteZieladresse(a));
  pruefe("Loopback, 0.0.0.0, Link-Local und Metadaten-Adresse sind gesperrt, auch in IPv6-Schreibweise", falschErlaubt.length === 0, falschErlaubt);
  pruefe("private Netze und öffentliche Adressen bleiben erlaubt (Relay im Schulnetz, Docker-Host)", falschGesperrt.length === 0, falschGesperrt);
  pruefe(
    "localhost und Namen darunter sind ohne Auflösung gesperrt, gewöhnliche Namen nicht",
    istGesperrterZielname("localhost") &&
      istGesperrterZielname("LocalHost.") &&
      istGesperrterZielname("mail.localhost") &&
      istGesperrterZielname("127.0.0.1") &&
      !istGesperrterZielname("smtp.example.org") &&
      !istGesperrterZielname("host.docker.internal") &&
      !istGesperrterZielname("localhost-relay.example.org"),
  );
  pruefe(
    "nach der Auflösung: zeigt eine der Adressen auf das Portal selbst, ist der Name gesperrt",
    (await gesperrtesZiel("rebind.example.org", async () => ["203.0.113.5", "127.0.0.1"])) === "127.0.0.1" &&
      (await gesperrtesZiel("relay.schule.example", async () => ["192.168.1.10"])) === null &&
      (await gesperrtesZiel("kaputt.example", async () => {
        throw new Error("SERVFAIL");
      })) === null,
  );

  const wache = await starteSmtpAttrappe({ benutzer: "versand", passwort: "Richtig-123" });
  try {
    const perName = await pruefeVerbindung(zugang({ host: "localhost", port: wache.port }));
    const perAdresse = await pruefeVerbindung(zugang({ host: "127.0.0.1", port: wache.port }));
    pruefe(
      "„Verbindung prüfen“ an localhost oder 127.0.0.1: EZIEL mit Erklärung, und es entsteht keine Verbindung",
      !perName.ok &&
        perName.code === ZIEL_GESPERRT_CODE &&
        perName.meldung.startsWith("Dieser Server ist nicht erlaubt") &&
        !perAdresse.ok &&
        perAdresse.code === ZIEL_GESPERRT_CODE &&
        wache.verbindungenGesamt === 0,
      { perName, perAdresse, verbindungen: wache.verbindungenGesamt },
    );
  } finally {
    await wache.schliesse();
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

  const sende = mailer.slice(mailer.indexOf("async function versende("));
  pruefe(
    "der Mailer erst protokolliert, dann die Konfiguration lädt, dann verschickt",
    /const \{ gesendet \} = await versende\(auftrag, null\);/.test(mailer) &&
      sende.indexOf("legeProtokollAn(auftrag)") >= 0 &&
      sende.indexOf("legeProtokollAn(auftrag)") < sende.indexOf("festerZugang ?? (await ladeMailKonfiguration()).smtp") &&
      sende.indexOf("festerZugang ?? (await ladeMailKonfiguration()).smtp") < sende.indexOf("(geteilt ?? einzeln ?? holeTransport(smtp)).sendMail("),
  );
  pruefe(
    "Absender und Antwortadresse kommen aus dem geltenden Zugang (die Antwortadresse einer Vorlage geht vor)",
    /from: \{ name: smtp\.absenderName, address: smtp\.absenderAdresse \}/.test(mailer) && /replyTo: auftrag\.antwortAn \?\? smtp\.antwortAn \?\? undefined/.test(mailer),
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
  const ausEingabe = io.slice(io.indexOf("export async function zugangAusEingabe"), io.indexOf("export async function speichereMailKonfiguration"));
  pruefe(
    "Speichern: erst die Eingabe prüfen, dann die Verbindung, erst danach schreiben und vergessen",
    /^export async function zugangAusEingabe\([^]*?\{\s*const eingabe = pruefeMailEingabe\(roh\);\s*if \(!eingabe\.ok\) return/.test(ausEingabe) &&
      /const vorbereitet = await zugangAusEingabe\(roh\);\s*if \(!vorbereitet\.ok\) return vorbereitet;/.test(speichern) &&
      speichern.indexOf("await zugangAusEingabe(roh)") < speichern.indexOf("(optionen.pruefe ?? pruefeVerbindung)(zugang)") &&
      speichern.indexOf("(optionen.pruefe ?? pruefeVerbindung)(zugang)") < speichern.indexOf("prisma.mailKonfiguration.upsert(") &&
      speichern.indexOf("prisma.mailKonfiguration.upsert(") < speichern.indexOf("vergissMailKonfiguration();"),
  );
  const liestBisher = "const bisher = await leseStand(optionen.lese ?? leseZeile);";
  pruefe(
    "Speichern liest den bisherigen Stand frisch, nach der Prüfung und vor dem Schreiben (Weg der Warnung, E-27)",
    speichern.indexOf(liestBisher) > speichern.indexOf("(optionen.pruefe ?? pruefeVerbindung)(zugang)") &&
      speichern.indexOf(liestBisher) < speichern.indexOf("prisma.mailKonfiguration.upsert("),
  );
  const abbruchStelle = speichern.search(/if \(!bisher\.ok\) \{\s*throw new Error\(/);
  pruefe(
    "Speichern bricht ab, wenn sich der bisherige Stand nicht lesen lässt — vor dem Schreiben (Nachtrag P6, E-33)",
    abbruchStelle > speichern.indexOf(liestBisher) && abbruchStelle < speichern.indexOf("prisma.mailKonfiguration.upsert("),
  );
  // Den Leser tauschen nur die Prüfskripte; die Anwendung reicht ihn höchstens
  // durch. Das io-Modul selbst deklariert den Parameter und zählt nicht mit.
  const leserIn = readdirSync("src", { recursive: true, encoding: "utf8" })
    .filter((datei) => /\.(ts|tsx)$/.test(datei))
    .map((datei) => ({ datei: datei.replace(/\\/g, "/"), text: lies(`src/${datei}`) }))
    .filter(({ datei }) => datei !== "lib/mail-konfiguration-io.ts")
    .filter(({ text }) => /\blese: |(?<!function )ladeMailKonfiguration\([^)]/.test(text))
    .map(({ datei, text }) => ({ datei, stellen: [...text.matchAll(/\blese: [^,;)}]+|(?<!function )ladeMailKonfiguration\([^)][^)]*\)/g)].map((m) => m[0].trim()) }));
  pruefe(
    "keinen eigenen Leser in der Anwendung: nur das Durchreichen von optionen.lese",
    leserIn.length === 1 &&
      leserIn[0].datei === "lib/mail-einstellungen-io.ts" &&
      leserIn[0].stellen.every((stelle) => stelle === "lese: optionen.lese"),
    leserIn,
  );
  pruefe(
    "gespeichert wird nur Geheimtext",
    /passwortVerschluesselt: passwort \? verschluesseln\(passwort\) : null/.test(speichern),
  );
  pruefe(
    "das io-Modul loggt keine Fehlermeldungen (nur Codes) und nie ein Passwort",
    !/console\.\w+\([^;]*(passwort|fehler\.message)/i.test(io),
  );

  // ---------------------------------------------------------------------------
  console.log("\n7. Ohne Passwort: Anzeige, Audit und Warnung (P2)");
  // ---------------------------------------------------------------------------
  const GEHEIM = "Sehr-Geheim-42";
  const oberflaeche = (w: Partial<GespeicherteMailWerte>): SmtpZugang =>
    zugangAusEinstellungen({
      host: "smtp.neu.example",
      port: 587,
      verschluesselung: "STARTTLS",
      benutzer: "versand@example.org",
      passwort: GEHEIM,
      absenderName: "Schule",
      absenderAdresse: "versand@example.org",
      antwortAn: null,
      ...w,
    });
  const ausEnvAlt = zugangAusUmgebung({ SMTP_HOST: "smtp.alt.example", MAIL_ABSENDER_ADRESSE: "alt@example.org", SMTP_PASSWORD: GEHEIM, SMTP_USER: "alt" }, "Schule");
  const ohne = zugangOhneGeheimnis(oberflaeche({}));
  pruefe(
    "zugangOhneGeheimnis: genau die neun Felder, kein Passwort, auch nicht im JSON",
    JSON.stringify(Object.keys(ohne).sort()) ===
      JSON.stringify(["absenderAdresse", "absenderName", "antwortAn", "benutzer", "host", "passwortGesetzt", "port", "quelle", "verschluesselung"]) &&
      !JSON.stringify(ohne).includes(GEHEIM),
    Object.keys(ohne),
  );
  pruefe(
    "Verschlüsselung für die Anzeige: STARTTLS, SSL/TLS, beim .env-Rückfall „STARTTLS, wenn angeboten“",
    ohne.verschluesselung === "STARTTLS" &&
      zugangOhneGeheimnis(oberflaeche({ port: 465, verschluesselung: "TLS" })).verschluesselung === "TLS" &&
      ausEnvAlt !== null &&
      zugangOhneGeheimnis(ausEnvAlt).verschluesselung === "STARTTLS_WENN_ANGEBOTEN",
  );
  pruefe(
    "passwortGesetzt sagt nur ja oder nein",
    ohne.passwortGesetzt === true && zugangOhneGeheimnis(oberflaeche({ benutzer: null, passwort: null })).passwortGesetzt === false,
  );
  const standAlt: MailStand = mailStandOhneGeheimnis({ smtp: ausEnvAlt, dms: { adresse: "dms@example.org", quelle: "ENV" }, fibu: null });
  const standNeu: MailStand = mailStandOhneGeheimnis({ smtp: oberflaeche({}), dms: { adresse: "dms@example.org", quelle: "ENV" }, fibu: null });
  pruefe(
    "mailStandOhneGeheimnis: kein Passwort im JSON",
    !JSON.stringify(standAlt).includes(GEHEIM) && !JSON.stringify(standNeu).includes(GEHEIM),
  );
  pruefe("keine Änderung: keine Zeile (dann geht keine Warnung hinaus)", beschreibeMailAenderung(standNeu, standNeu, false).length === 0);
  pruefe(
    "nur das Passwort geändert: genau „Passwort: geändert“",
    JSON.stringify(beschreibeMailAenderung(standNeu, standNeu, true)) === JSON.stringify(["Passwort: geändert"]),
  );
  const umzug = beschreibeMailAenderung(standAlt, standNeu, false);
  pruefe(
    "Umzug von der .env in die Einstellungen: Herkunft, Server und Benutzer als „bisher → neu“",
    umzug.includes("Herkunft: Server-Konfiguration (.env) → Einstellungen") &&
      umzug.includes("Mailserver: smtp.alt.example:587 (STARTTLS, wenn angeboten) → smtp.neu.example:587 (STARTTLS)") &&
      umzug.includes("Benutzer: alt → versand@example.org") &&
      umzug.includes("Absender: Schule <alt@example.org> → Schule <versand@example.org>") &&
      !umzug.some((z) => z.startsWith("DMS-Postfach")),
    umzug,
  );
  const erstmals = beschreibeMailAenderung({ smtp: null, dms: null, fibu: null }, standNeu, true);
  pruefe(
    "erste Einrichtung: von „nicht eingerichtet“ bzw. „keiner“",
    erstmals.includes("Herkunft: nicht eingerichtet → Einstellungen") &&
      erstmals.includes("Mailserver: keiner → smtp.neu.example:587 (STARTTLS)") &&
      erstmals.includes("DMS-Postfach: – → dms@example.org"),
    erstmals,
  );
  pruefe(
    "nur das DMS-Postfach: genau diese Zeile",
    JSON.stringify(
      beschreibeMailAenderung(standNeu, { ...standNeu, dms: { adresse: "dms-neu@example.org", quelle: "OBERFLAECHE" } }, false),
    ) === JSON.stringify(["DMS-Postfach: dms@example.org → dms-neu@example.org"]),
  );
  const fibuNeu = beschreibeMailAenderung(standNeu, { ...standNeu, fibu: { adresse: "fibu@example.org", quelle: "OBERFLAECHE" } }, false);
  pruefe(
    "eine neue Adresse der Finanzbuchhaltung steht in der Warnmail — dorthin gehen IBANs",
    fibuNeu.length === 1 && /Finanzbuchhaltung/.test(fibuNeu[0]) && fibuNeu[0].includes("– → fibu@example.org"),
    fibuNeu,
  );
  pruefe(
    "Antwortadresse und Benutzer „ohne Anmeldung“ werden sichtbar",
    JSON.stringify(
      beschreibeMailAenderung(
        standNeu,
        mailStandOhneGeheimnis({ smtp: oberflaeche({ benutzer: null, passwort: null, antwortAn: "x@example.org" }), dms: standNeu.dms, fibu: null }),
        true,
      ),
    ) === JSON.stringify(["Benutzer: versand@example.org → (ohne Anmeldung)", "Passwort: geändert", "Antworten gehen an: – → x@example.org"]),
  );
  const warnung = warnungNachAenderung({
    aenderungen: umzug,
    akteur: "Anna Admin",
    zeitpunkt: "17.12.2026, 10:00",
    link: "https://portal.example/verwaltung/einstellungen",
    weg: "BISHERIG",
  });
  pruefe(
    "Warnung: fester Betreff ohne Person, Text mit Akteur, Zeitpunkt, jeder Änderung, Link und Audit-Aktion",
    warnung.betreff === "Sicherheitshinweis: Der E-Mail-Versand wurde geändert" &&
      warnung.text.includes("Anna Admin hat am 17.12.2026, 10:00 Uhr") &&
      umzug.every((z) => warnung.text.includes(`- ${z}\n`)) &&
      warnung.text.includes("(https://portal.example/verwaltung/einstellungen)") &&
      warnung.text.includes("MAIL_KONFIGURATION_GEAENDERT"),
    warnung.text,
  );
  const wegTexte = (["BISHERIG", "NEU_RUECKFALL", "NEU_ERSTMALS"] as const).map(
    (weg) => warnungNachAenderung({ aenderungen: umzug, akteur: "A", zeitpunkt: "z", link: "l", weg }).text,
  );
  pruefe(
    "Warnung sagt, über welchen Zugang sie kommt (bisheriger, Rückfall, erste Einrichtung)",
    new Set(wegTexte).size === 3 &&
      wegTexte[0].includes("noch über den bisherigen Zugang") &&
      wegTexte[1].includes("ließ sich diese Nachricht nicht zustellen") &&
      wegTexte[2].includes("Bisher war kein Zugang eingerichtet"),
  );

  // ---------------------------------------------------------------------------
  console.log("\n8. Recht, Routen, Audit und Warnung im Quelltext (P2)");
  // ---------------------------------------------------------------------------
  const konstanten = lies("src/lib/constants.ts");
  const seed = lies("prisma/seed.ts");
  const rechteBlock = seed.slice(seed.indexOf("const RECHTE = ["), seed.indexOf("\n];", seed.indexOf("const RECHTE = [")));
  const rollenBlock = seed.slice(seed.indexOf("const ROLLEN = ["), seed.indexOf("\n];", seed.indexOf("const ROLLEN = [")));
  const rollenMitRecht = [...rollenBlock.matchAll(/code: "([A-Z]+)",[^]*?rechte: \[([^\]]*)\]/g)]
    .filter((m) => m[2].includes("RECHT.SYSTEM_MAILVERSAND"))
    .map((m) => m[1]);
  pruefe(
    "Recht SYSTEM_MAILVERSAND (E-28): in RECHT, im Seed unter SYSTEM, nur bei ADMIN",
    /SYSTEM_MAILVERSAND: "SYSTEM_MAILVERSAND",/.test(konstanten) &&
      /\{ code: RECHT\.SYSTEM_MAILVERSAND, bezeichnung: "[^"]+", bereich: "SYSTEM" \}/.test(rechteBlock) &&
      JSON.stringify(rollenMitRecht) === JSON.stringify(["ADMIN"]),
    rollenMitRecht,
  );
  const routenPfade = [
    "src/app/api/einstellungen/mailversand/route.ts",
    "src/app/api/einstellungen/mailversand/pruefen/route.ts",
    "src/app/api/einstellungen/mailversand/testmail/route.ts",
  ];
  const routen = routenPfade.map(lies);
  const handler = routen.map((r) => (r.match(/^export async function (GET|PUT|POST)\(/gm) ?? []).length);
  const geschuetzt = routen.map((r) => [...r.matchAll(/^export async function (?:GET|PUT|POST)\([^)]*\) \{\n  const benutzer = await pruefeZugriff\(RECHT\.SYSTEM_MAILVERSAND\);\n  if \(benutzer instanceof Response\) return benutzer;/gm)].length);
  pruefe(
    "vier Handler (GET, PUT, POST pruefen, POST testmail), jeder prüft zuerst SYSTEM_MAILVERSAND",
    JSON.stringify(handler) === JSON.stringify([2, 1, 1]) && JSON.stringify(geschuetzt) === JSON.stringify(handler),
    { handler, geschuetzt },
  );
  pruefe("keine Mailversand-Route nutzt SYSTEM_EINSTELLUNGEN", routen.every((r) => !r.includes("SYSTEM_EINSTELLUNGEN")));
  const testmailRoute = routen[2];
  const ablaeufe = lies("src/lib/mail-einstellungen-io.ts");
  const testmail = ablaeufe.slice(ablaeufe.indexOf("export async function sendeTestmail"));
  pruefe(
    "Testmail: die Route liest keinen Rumpf, der Empfänger ist die eigene Adresse — kein offenes Relay",
    /^export async function POST\(\) \{/m.test(testmailRoute) &&
      !/request|\.json\(/.test(testmailRoute) &&
      (testmail.match(/\ban: /g) ?? []).length === 2 &&
      /an: akteur\.email,/.test(testmail) &&
      /return \{ ok: true, an: akteur\.email,/.test(testmail),
  );
  pruefe(
    "GET antwortet ohne Zwischenspeicher im Browser (no-store)",
    /antwort\.headers\.set\("Cache-Control", "no-store"\);/.test(routen[0]),
  );
  pruefe(
    "das Audit entfernt auch den Geheimtext des SMTP-Passworts",
    /const GEHEIM = new Set\(\[[^\]]*"passwortVerschluesselt"[^\]]*\]\)/.test(lies("src/lib/audit.ts")),
  );
  const aendere = ablaeufe.slice(ablaeufe.indexOf("export async function aendereMailversand"), ablaeufe.indexOf("async function warneNachAenderung"));
  pruefe(
    "PUT: Drossel zuerst, dann Speichern, Audit GEAENDERT vor der Warnung, GEWARNT danach",
    aendere.indexOf("pruefungGedrosselt(akteur.id)") >= 0 &&
      aendere.indexOf("pruefungGedrosselt(akteur.id)") < aendere.indexOf("speichereMailKonfiguration(") &&
      aendere.indexOf("speichereMailKonfiguration(") < aendere.indexOf('aktion: "MAIL_KONFIGURATION_GEAENDERT"') &&
      aendere.indexOf('aktion: "MAIL_KONFIGURATION_GEAENDERT"') < aendere.indexOf("await warneNachAenderung(") &&
      aendere.indexOf("await warneNachAenderung(") < aendere.indexOf('aktion: "MAIL_KONFIGURATION_GEWARNT"'),
  );
  pruefe(
    "Audit-Nutzlasten: nur Stände ohne Passwort, das Passwort nur als „geändert“/„unverändert“",
    /vorher,\n/.test(aendere) &&
      /const vorher = mailStandOhneGeheimnis\(ergebnis\.vorher\);/.test(aendere) &&
      /nachher: \{ \.\.\.nachher, passwortAenderung: passwortGeaendert \? "geändert" : "unverändert" \}/.test(aendere) &&
      (ablaeufe.match(/smtp: zugangOhneGeheimnis\(/g) ?? []).length === 2 &&
      !/(vorher|nachher): ergebnis\.(vorher|nachher)\b/.test(ablaeufe) &&
      !/\bpasswort: /.test(ablaeufe),
  );
  const warne = ablaeufe.slice(ablaeufe.indexOf("async function warneNachAenderung"), ablaeufe.indexOf("function ergebnisFuersAudit"));
  pruefe(
    "Warnung (E-27): an ADMIN und SCHULLEITER, fester Text, über einen ausdrücklichen Zugang",
    /rollen: \[ROLLE\.ADMIN, ROLLE\.SCHULLEITER\],/.test(warne) && /await sendeFestenTextAnRollen\(\{/.test(warne) && /\n\s+ueber,\n/.test(warne),
  );
  pruefe(
    "Warnung zuerst über den bisherigen Zugang, Rückfall auf den neuen nur, wenn darüber keine einzige ankam",
    /const ueberBisherigen = await sende\("BISHERIG", vorher\.smtp\);/.test(warne) &&
      /if \(ueberBisherigen\.empfaenger === 0 \|\| ueberBisherigen\.gesendet > 0 \|\| !neu\) return ueberBisherigen;\s*return sende\("NEU_RUECKFALL", neu\);/.test(warne) &&
      /if \(!vorher\.smtp\) return neu \? sende\("NEU_ERSTMALS", neu\)/.test(warne),
  );
  pruefe(
    "der Warntext liegt nicht im Mailkatalog (sonst ließe er sich vor dem Umleiten entschärfen)",
    mailDefinition("MAIL_KONFIGURATION_GEAENDERT") === null &&
      !/MAIL_KONFIGURATION_GEAENDERT/.test(konstanten) &&
      /export const PROTOKOLL_WARNUNG = "MAIL_KONFIGURATION_GEAENDERT";/.test(ablaeufe),
  );
  const verteiler = lies("src/lib/verteiler.ts");
  pruefe(
    "Verteiler: der feste Text liest keine Vorlage, ueber verschickt über genau diesen Zugang",
    /return verteile\(\{ \.\.\.auftrag, zusaetzlich: \[\], vorlageCode: auftrag\.protokollCode \}\);/.test(verteiler) &&
      (verteiler.match(/await ladeVorlage\(/g) ?? []).length === 1 &&
      /const ergebnisse = auftrag\.ueber\s*\? await sendeMailsUeber\(auftrag\.ueber, mails\)/.test(verteiler),
  );
  pruefe(
    "Verteiler: über einen festen Zugang nie je Empfänger eine eigene, gleichzeitige Verbindung",
    !/sendeMailUeber\(/.test(verteiler) &&
      /:\s*await Promise\.all\(\s*mails\.map\(\(mail\) =>\s*sendeMail\(mail\)/.test(verteiler),
  );
  pruefe(
    "Mailer: fester Zugang über eine eigene Verbindung (kein Pool), die danach geschlossen wird",
    /const einzeln = festerZugang && !geteilt \? nodemailer\.createTransport\(pruefOptionen\(festerZugang\)\) : null;/.test(mailer) &&
      /\} finally \{\s*einzeln\?\.close\(\);\s*\}/.test(mailer) &&
      /erklaereMailFehler\(fehler, \[festerZugang\.passwort\]\)/.test(mailer),
  );
  const anwendung = readdirSync("src", { recursive: true, encoding: "utf8" })
    .filter((datei) => /\.(ts|tsx)$/.test(datei))
    .filter((datei) => lies(`src/${datei}`).includes("interneZieleErlauben"));
  const pruefen = verbindung.slice(verbindung.indexOf("export async function pruefeVerbindung"));
  pruefe(
    "Zielsperre: nur mail-verbindung.ts kennt die Ausnahme, und sie steht vor dem Aufbau der Verbindung",
    anwendung.length === 1 &&
      anwendung[0].replace(/\\/g, "/") === "lib/mail-verbindung.ts" &&
      pruefen.indexOf("await gesperrtesZiel(zugang.host)") >= 0 &&
      pruefen.indexOf("await gesperrtesZiel(zugang.host)") < pruefen.indexOf("nodemailer.createTransport("),
    anwendung,
  );
  pruefe(
    "Zielsperre: prüft beide Wege von nodemailer (DNS und /etc/hosts), jede Abfrage mit Frist",
    /mitFrist\(resolve4\(host\)\)/.test(verbindung) &&
      /mitFrist\(resolve6\(host\)\)/.test(verbindung) &&
      /mitFrist\(lookup\(host, \{ all: true \}\)/.test(verbindung) &&
      /const AUFLOESEN_FRIST_MS = 3_000;/.test(verbindung),
  );
  const stapel = mailer.slice(mailer.indexOf("export async function sendeMailsUeber"), mailer.indexOf("async function nichtVersucht"));
  pruefe(
    "Mailer: mehrere Mails über einen festen Zugang — eine Verbindung, nacheinander, danach geschlossen",
    /return \{ \.\.\.gemeinsameOptionen\(z\), pool: true, maxConnections: 1, \.\.\.VERSAND_ZEITGRENZEN \};/.test(regeln) &&
      /verbindung = nodemailer\.createTransport\(stapelOptionen\(zugang\)\);/.test(stapel) &&
      /for \(const auftrag of auftraege\) \{[\s\S]*await versende\(auftrag, zugang, verbindung\)/.test(stapel) &&
      /\} finally \{\s*verbindung\?\.close\(\);\s*\}/.test(stapel) &&
      !/Promise\.all/.test(stapel),
  );
  pruefe(
    "Mailer: nach einem Serverfehler keine weiteren Versuche, nur nach abgelehntem Empfänger oder Inhalt",
    /const FEHLER_DER_EINZELNEN_MAIL = new Set\(\["EENVELOPE", "EMESSAGE"\]\);/.test(mailer) &&
      /if \(serverFehler\) \{\s*ergebnisse\.push\(await nichtVersucht\(auftrag, serverFehler\)\);/.test(stapel) &&
      /!FEHLER_DER_EINZELNEN_MAIL\.has\(ergebnis\.fehler\.code \?\? ""\)/.test(stapel),
  );
  pruefe(
    "Drossel: Prüfen und Speichern je Person 30/Stunde, Testmail 10/Stunde, jeweils vor allem anderen",
    /export const PRUEFUNGEN_JE_STUNDE = 30;/.test(ablaeufe) &&
      /export const TESTMAILS_JE_STUNDE = 10;/.test(ablaeufe) &&
      /drosselUeberschritten\(`MAIL_PRUEFUNG:\$\{akteurId\}`, PRUEFUNGEN_JE_STUNDE, 60\)/.test(ablaeufe) &&
      /\{\s*if \(await drosselUeberschritten\(`MAIL_TESTMAIL:\$\{akteur\.id\}`, TESTMAILS_JE_STUNDE, 60\)\)/.test(testmail) &&
      /\{\s*if \(await pruefungGedrosselt\(akteur\.id\)\) return \{ ok: false, art: "GEDROSSELT" \};/.test(
        ablaeufe.slice(ablaeufe.indexOf("export async function pruefeMailversand")),
      ),
  );
  const uebersicht = ablaeufe.slice(ablaeufe.indexOf("export async function mailversandUebersicht"), ablaeufe.indexOf("export type WarnErgebnis"));
  pruefe(
    "GET: die gespeicherte Zeile Feld für Feld, das Passwort nur als passwortGesetzt",
    /passwortGesetzt: zeile\.passwortVerschluesselt !== null,/.test(uebersicht) &&
      !/\.\.\.zeile\b/.test(uebersicht) &&
      (uebersicht.match(/passwortVerschluesselt/g) ?? []).length === 2,
  );
  pruefe("die Abläufe loggen nichts selbst (kein Weg für ein Passwort ins Log)", !/console\./.test(ablaeufe));

  // ---------------------------------------------------------------------------
  console.log("\n9. Oberfläche (P3): Anzeige, Formular, Passwortregel");
  // ---------------------------------------------------------------------------
  pruefe(
    "gespeichertes Passwort gilt nur für denselben Server und Benutzer (Port darf wechseln)",
    gespeichertesPasswortGilt({ host: "smtp.a.de", benutzer: "u@a.de" }, { host: "smtp.a.de", benutzer: "u@a.de" }) &&
      !gespeichertesPasswortGilt({ host: "smtp.a.de", benutzer: "u@a.de" }, { host: "smtp.b.de", benutzer: "u@a.de" }) &&
      !gespeichertesPasswortGilt({ host: "smtp.a.de", benutzer: "u@a.de" }, { host: "smtp.a.de", benutzer: "x@a.de" }) &&
      !gespeichertesPasswortGilt({ host: "smtp.a.de", benutzer: "u@a.de" }, { host: "smtp.a.de", benutzer: null }) &&
      !gespeichertesPasswortGilt(null, { host: "smtp.a.de", benutzer: "u@a.de" }),
  );
  const ioP3 = lies("src/lib/mail-konfiguration-io.ts");
  const zugangAusEingabeQuelle = ioP3.slice(ioP3.indexOf("export async function zugangAusEingabe"), ioP3.indexOf("export async function speichereMailKonfiguration"));
  pruefe(
    "Server prüft die Regel, bevor er das gespeicherte Passwort entschlüsselt",
    /if \(bisher\?\.passwortVerschluesselt && !gespeichertesPasswortGilt\(bisher, werte\)\) \{\s*return \{ ok: false, art: "EINGABE", fehler: \{ passwort: PASSWORT_NEU_EINGEBEN \} \};/.test(zugangAusEingabeQuelle) &&
      zugangAusEingabeQuelle.indexOf("gespeichertesPasswortGilt(bisher, werte)") < zugangAusEingabeQuelle.indexOf("entschluesseln("),
  );
  const fehlerTexte = [
    ...["EAUTH", "EDNS", "ETIMEDOUT", "ESOCKET", "ETLS", "ECONNECTION", "EPROTOCOL", "EGANZANDERS"].map(
      (code) => erklaereMailFehler(Object.assign(new Error("x"), { code })).meldung,
    ),
    erklaereMailFehler(Object.assign(new Error("Hostname/IP does not match certificate's altnames"), { code: "ESOCKET" })).meldung,
  ];
  pruefe(
    "kein Fehlertext nennt einen bestimmten Anbieter (die Konten liegen nicht bei Microsoft)",
    fehlerTexte.every((t) => !/microsoft|office365|google|gmail|m365/i.test(t)),
    fehlerTexte,
  );

  const zugangEnv = {
    quelle: "ENV" as const,
    host: "smtp.env.example",
    port: 587,
    verschluesselung: "STARTTLS_WENN_ANGEBOTEN" as const,
    benutzer: "env@example.org",
    passwortGesetzt: true,
    absenderName: "Aus der Env",
    absenderAdresse: "env@example.org",
    antwortAn: null,
  };
  const gespeicherteZeile = {
    host: "smtp.ui.example",
    port: 465,
    verschluesselung: "TLS" as const,
    benutzer: "ui@example.org",
    passwortGesetzt: true,
    absenderName: "Aus der Oberfläche",
    absenderAdresse: "ui@example.org",
    antwortAn: "antwort@example.org",
    dmsEmail: "dms@example.org",
    fibuEmail: "fibu@example.org",
    zuletztGeprueftAm: "2026-12-17T09:42:00.000Z",
    aktualisiertAm: "2026-12-17T09:42:00.000Z",
    aktualisiertVon: "Anna Admin",
  };
  const versand = { letzterErfolgAm: null, fehlerLetzte7Tage: 3 };
  const ansichtUi: MailversandAnsicht = {
    aktiv: { smtp: { ...zugangEnv, quelle: "OBERFLAECHE", host: "smtp.ui.example", port: 465, verschluesselung: "TLS" }, dms: null, fibu: null },
    stoerung: null,
    gespeichert: gespeicherteZeile,
    versand,
  };
  const ansichtEnv: MailversandAnsicht = {
    aktiv: { smtp: zugangEnv, dms: { adresse: "dms-env@example.org", quelle: "ENV" }, fibu: null },
    stoerung: null,
    gespeichert: null,
    versand,
  };
  const ansichtLeer: MailversandAnsicht = { aktiv: { smtp: null, dms: null, fibu: null }, stoerung: null, gespeichert: null, versand };
  const ansichtStoerung: MailversandAnsicht = { ...ansichtUi, aktiv: ansichtEnv.aktiv, stoerung: "Das gespeicherte SMTP-Passwort lässt sich nicht entschlüsseln." };

  const stati = [ansichtUi, ansichtEnv, ansichtLeer, ansichtStoerung].map((a) => mailStatus(a));
  pruefe(
    "Status: Aktiv (grün), Aus der Server-Konfiguration (gelb), Nicht eingerichtet und Störung (rot)",
    JSON.stringify(stati.map((st) => [st.art, st.text, st.knopf])) ===
      JSON.stringify([
        ["AKTIV", "Aktiv", "Bearbeiten"],
        ["ENV", "Aus der Server-Konfiguration", "Einrichten"],
        ["NICHT_EINGERICHTET", "Nicht eingerichtet", "Einrichten"],
        ["STOERUNG", "Störung", "Beheben"],
      ]) &&
      stati[0].ton.includes("gruen") &&
      stati[1].ton.includes("gelb") &&
      stati[2].ton.includes("rot") &&
      stati[3].ton.includes("rot"),
    stati,
  );
  pruefe(
    "Störung sagt, was bis dahin gilt; Fehlversände allein färben den Status nicht",
    (stati[3].erklaerung ?? "").includes("Bis dahin gilt der SMTP-Zugang aus der .env.") &&
      (mailStatus({ ...ansichtStoerung, aktiv: { smtp: null, dms: null, fibu: null } }).erklaerung ?? "").includes("keine Mails") &&
      stati[0].art === "AKTIV" &&
      versand.fehlerLetzte7Tage > 0,
  );
  pruefe(
    "Hinweis beim Rückfall auf die .env: sagt ehrlich, dass dort STARTTLS nicht erzwungen wird",
    (envHinweis(zugangEnv) ?? "").includes("STARTTLS nicht erzwungen") &&
      !(envHinweis({ ...zugangEnv, verschluesselung: "TLS" }) ?? "").includes("nicht erzwungen") &&
      envHinweis(ansichtUi.aktiv.smtp) === null,
  );

  const startUi = formularStart(ansichtUi);
  const startEnv = formularStart(ansichtEnv);
  const startLeer = formularStart(ansichtLeer);
  pruefe(
    "Startwerte aus der gespeicherten Zeile; das Passwortfeld bleibt leer, gilt aber für Server und Benutzer der Zeile",
    startUi.werte.host === "smtp.ui.example" &&
      startUi.werte.verschluesselung === "TLS" &&
      startUi.werte.dmsEmail === "dms@example.org" &&
      startUi.werte.passwort === "" &&
      JSON.stringify(startUi.gespeichertesPasswortFuer) === JSON.stringify({ host: "smtp.ui.example", benutzer: "ui@example.org" }),
    startUi,
  );
  pruefe(
    "bei einer Störung gilt das gespeicherte Passwort nicht (muss neu eingegeben werden)",
    formularStart(ansichtStoerung).gespeichertesPasswortFuer === null,
  );
  pruefe(
    "Vorschlag aus der .env: STARTTLS statt „wenn angeboten“, ohne Passwort, DMS-Feld leer (die .env gilt dort weiter)",
    startEnv.werte.host === "smtp.env.example" &&
      startEnv.werte.verschluesselung === "STARTTLS" &&
      startEnv.werte.passwort === "" &&
      startEnv.werte.dmsEmail === "" &&
      startEnv.gespeichertesPasswortFuer === null &&
      startEnv.hinweis === null,
    startEnv,
  );
  const startPort = formularStart({ ...ansichtEnv, aktiv: { ...ansichtEnv.aktiv, smtp: { ...zugangEnv, port: 1025 } } });
  pruefe(
    "Port aus der .env, den die Seite nicht erlaubt: 587 vorgeschlagen, mit Hinweis",
    startPort.werte.port === 587 && (startPort.hinweis ?? "").includes("1025"),
    startPort,
  );
  pruefe(
    "ohne alles: Port 587, STARTTLS, Absendername der Einrichtung",
    startLeer.werte.port === 587 && startLeer.werte.verschluesselung === "STARTTLS" && startLeer.werte.absenderName.length > 0,
  );

  pruefe(
    "Passwortfeld: ohne Benutzer keins; gleicher Server „gespeichert“; Groß-/Kleinschreibung und Leerzeichen zählen nicht",
    passwortZustand({ ...startUi.werte, benutzer: "  " }, startUi, false) === "OHNE_ANMELDUNG" &&
      passwortZustand(startUi.werte, startUi, false) === "GESPEICHERT" &&
      passwortZustand(startUi.werte, startUi, true) === "AENDERN" &&
      passwortZustand({ ...startUi.werte, host: " SMTP.UI.example " }, startUi, false) === "GESPEICHERT",
  );
  pruefe(
    "Passwortfeld: anderer Server oder Benutzer, oder nichts gespeichert → Pflicht",
    passwortZustand({ ...startUi.werte, host: "smtp.fremd.example" }, startUi, false) === "PFLICHT" &&
      passwortZustand({ ...startUi.werte, benutzer: "fremd@example.org" }, startUi, true) === "PFLICHT" &&
      passwortZustand(startEnv.werte, startEnv, false) === "PFLICHT",
  );
  const mitAltlast = { ...startUi.werte, passwort: "liegengeblieben" };
  pruefe(
    "Rumpf: das Passwort geht nur mit, wenn das Feld offen ist",
    rumpfAusFormular(mitAltlast, "GESPEICHERT").passwort === "" &&
      rumpfAusFormular(mitAltlast, "OHNE_ANMELDUNG").passwort === "" &&
      rumpfAusFormular(mitAltlast, "AENDERN").passwort === "liegengeblieben" &&
      rumpfAusFormular(mitAltlast, "PFLICHT").passwort === "liegengeblieben",
  );
  const rumpf = rumpfAusFormular({ ...startUi.werte, passwort: "geheim" }, "AENDERN");
  const vomServer = pruefeMailEingabe(rumpf);
  pruefe(
    "der Rumpf der Seite besteht die Prüfung des Servers (keine unbekannten Felder, gleiche Namen)",
    vomServer.ok && JSON.stringify(Object.keys(vomServer.werte).sort()) === JSON.stringify(Object.keys(FELD_NAMEN).sort()),
    vomServer,
  );
  pruefe(
    "Ports der Auswahl = erlaubte Ports; 465 schlägt SSL/TLS vor, die übrigen STARTTLS",
    JSON.stringify(PORT_OPTIONEN.map((o) => o.port).sort()) === JSON.stringify([...ERLAUBTE_PORTS].sort()) &&
      ERLAUBTE_PORTS.every((p) => verschluesselungFuerPort(p) === (p === 465 ? "TLS" : "STARTTLS")),
  );

  const aenderungen = ["Mailserver: a:587 (STARTTLS) → b:587 (STARTTLS)", "Passwort: geändert"];
  const alle = meldungNachSpeichern({ aenderungen, warnung: { weg: "BISHERIG", empfaenger: 3, gesendet: 3 } });
  const niemand = meldungNachSpeichern({ aenderungen, warnung: { weg: "NEU_RUECKFALL", empfaenger: 3, gesendet: 0 } });
  const teils = meldungNachSpeichern({ aenderungen, warnung: { weg: "BISHERIG", empfaenger: 3, gesendet: 2 } });
  const keinEmpfaenger = meldungNachSpeichern({ aenderungen, warnung: { weg: "BISHERIG", empfaenger: 0, gesendet: 0 } });
  const nichtsGeaendert = meldungNachSpeichern({ aenderungen: [], warnung: null });
  pruefe(
    "nach dem Speichern: Ergebnis des Sicherheitshinweises sichtbar, „niemand erreicht“ als Warnung",
    alle.art === "ok" &&
      alle.text.includes("an 3 Personen") &&
      alle.text.includes("über den bisherigen Zugang") &&
      JSON.stringify(alle.punkte) === JSON.stringify(aenderungen) &&
      niemand.art === "warnung" &&
      niemand.text.includes("niemanden erreicht") &&
      teils.art === "warnung" &&
      teils.text.includes("2 von 3") &&
      keinEmpfaenger.art === "warnung" &&
      nichtsGeaendert.art === "ok" &&
      nichtsGeaendert.text.includes("nichts geändert"),
    { alle, niemand, teils, keinEmpfaenger, nichtsGeaendert },
  );
  const geklappt = meldungNachPruefen({ verbunden: true }, true);
  const ohneAnmeldung = meldungNachPruefen({ verbunden: true }, false);
  const abgelehnt = meldungNachPruefen({ verbunden: false, code: "EAUTH", meldung: "Benutzer oder Passwort abgelehnt.", antwort: "535 5.7.8" }, true);
  pruefe(
    "nach dem Prüfen: Erfolg sagt „nichts gespeichert“; Fehler mit Code und Antwort des Servers klein dahinter",
    geklappt.art === "ok" &&
      geklappt.text.includes("und die Anmeldung") &&
      !ohneAnmeldung.text.includes("Anmeldung") &&
      geklappt.text.includes("nichts gespeichert") &&
      abgelehnt.art === "fehler" &&
      JSON.stringify(abgelehnt.technisch) === JSON.stringify(["Code: EAUTH", "Antwort des Servers: 535 5.7.8"]),
  );
  const zerlegt = meldungAusFehler({
    meldung: "Bitte die markierten Angaben prüfen.",
    details: [{ feld: "host", meldung: "Bitte den Server angeben." }, { meldung: "Antwort des Servers: 554" }, { meldung: "Unbekannte Felder: x." }],
  });
  pruefe(
    "Fehlerantwort: Feldfehler ans Feld, Antwort des Servers klein, Übriges in die Meldung",
    zerlegt.feldfehler.host === "Bitte den Server angeben." &&
      JSON.stringify(zerlegt.meldung.technisch) === JSON.stringify(["Antwort des Servers: 554"]) &&
      JSON.stringify(zerlegt.meldung.punkte) === JSON.stringify(["Unbekannte Felder: x."]),
    zerlegt,
  );

  const seite = lies("src/app/verwaltung/einstellungen/mailversand/page.tsx");
  const einstellungen = lies("src/app/verwaltung/einstellungen/page.tsx");
  const formular = lies("src/app/verwaltung/einstellungen/mailversand/mailversand-formular.tsx");
  const karte = lies("src/app/verwaltung/einstellungen/mailversand/status-karte.tsx");
  const anzeige = lies("src/lib/mailversand-anzeige.ts");
  pruefe(
    "Seite nur mit SYSTEM_MAILVERSAND; Karte auf „Einstellungen“ nur für Inhaber dieses Rechts",
    /const benutzer = await ladeMitRecht\(RECHT\.SYSTEM_MAILVERSAND\);\n\s*if \(!benutzer\) redirect\(/.test(seite) &&
      /hatRecht\(benutzer, RECHT\.SYSTEM_MAILVERSAND\) \? mailversandUebersicht\(\) : null/.test(einstellungen) &&
      /\{mailversand && \(?\s*(?:<[a-z]+[^>]*>\s*)*<MailStatusKarte/.test(einstellungen),
  );
  const browserImporte = [formular, karte, anzeige].flatMap((q) => [...q.matchAll(/^import (?!type )[^;]*? from "([^"]+)";/gm)].map((m) => m[1]));
  pruefe(
    "was im Browser läuft, zieht weder Datenbank noch nodemailer noch ein -io-Modul nach",
    browserImporte.length > 0 && browserImporte.every((pfad) => !/-io$|\/db$|nodemailer|prisma|encryption/.test(pfad)),
    browserImporte,
  );
  pruefe(
    "Passwortfeld: type=password, autoComplete=new-password (sonst trägt der Browser das Portal-Passwort ein)",
    /type="password"[^]*?autoComplete="new-password"/.test(
      formular.slice(formular.indexOf('id="mail-passwort"'), formular.indexOf("/>", formular.indexOf('id="mail-passwort"'))),
    ) &&
      (formular.match(/type="password"/g) ?? []).length === 1,
  );
  const zahl = (name: string) => Number((formular.match(new RegExp(`const ${name} = ([0-9_]+);`))?.[1] ?? "0").replaceAll("_", ""));
  const eineVerbindung = VERSAND_ZEITGRENZEN.connectionTimeout + VERSAND_ZEITGRENZEN.greetingTimeout + VERSAND_ZEITGRENZEN.socketTimeout;
  pruefe(
    "der Browser wartet länger als der Server auf den Mailserver (Prüfen: eine Verbindung, Speichern: drei)",
    zahl("ZEITGRENZE_PRUEFEN_MS") > eineVerbindung &&
      zahl("ZEITGRENZE_SPEICHERN_MS") > 3 * eineVerbindung &&
      /methode: "PUT", rumpf: rumpfAusFormular\(werte, zustand\), zeitgrenzeMs: ZEITGRENZE_SPEICHERN_MS/.test(formular) &&
      /`\$\{API\}\/pruefen`, \{ methode: "POST", rumpf: rumpfAusFormular\(werte, zustand\), zeitgrenzeMs: ZEITGRENZE_PRUEFEN_MS/.test(formular),
    { pruefen: zahl("ZEITGRENZE_PRUEFEN_MS"), speichern: zahl("ZEITGRENZE_SPEICHERN_MS"), eineVerbindung },
  );
  pruefe(
    "Hinweise zeigen auf die neue Seite: Startmeldung, Versandprotokoll, Betrieb (kein „Server neu starten“ mehr)",
    (lies("src/instrumentation.ts").match(/Einstellungen → E-Mail-Versand/g) ?? []).length === 3 &&
      /Einstellungen → E-Mail-Versand, sonst SMTP_HOST/.test(lies("src/lib/mailer.ts")) &&
      /unter Einstellungen → E-Mail-Versand \(Administrator\), ohne Neustart/.test(lies("src/app/verwaltung/betrieb/page.tsx")),
  );

  console.log("\n10. Erster Admin per Skript (P4)");
  const email = pruefeAdminEmail("  Erika@Example.ORG ");
  pruefe(
    "Adresse: getrimmt und klein; ungültige und leere Adresse abgelehnt",
    email.ok && email.wert === "erika@example.org" && !pruefeAdminEmail("keine adresse").ok && !pruefeAdminEmail("").ok,
    email,
  );
  const vorname = pruefeAdminName("  Erika ", "vorname");
  const leer = pruefeAdminName("   ", "nachname");
  pruefe(
    "Namen: getrimmt; leer oder über 80 Zeichen abgelehnt, mit der Meldung zum richtigen Feld",
    vorname.ok &&
      vorname.wert === "Erika" &&
      !leer.ok &&
      leer.meldung.includes("Nachnamen") &&
      !pruefeAdminName("x".repeat(81), "vorname").ok,
    { vorname, leer },
  );
  const person = (z: Partial<BestehendePerson>): BestehendePerson => ({
    vorname: "Dora",
    nachname: "Dozentin",
    statusCode: "AKTIV",
    statusBezeichnung: "Aktiv",
    istTerminal: false,
    rollen: ["DOZENT"],
    hatPasswort: false,
    ...z,
  });
  const anonym = planeAdmin(person({ statusCode: "ANONYMISIERT", statusBezeichnung: "Anonymisiert", istTerminal: true }));
  const ende = planeAdmin(person({ statusCode: "VERSTORBEN", statusBezeichnung: "Verstorben", istTerminal: true }));
  pruefe(
    "niemand unter der Adresse: neu anlegen; anonymisiert oder Endzustand: abgelehnt, mit Grund",
    planeAdmin(null).art === "NEU" &&
      anonym.art === "ABGELEHNT" &&
      anonym.meldung.includes("anonymisierte Person") &&
      ende.art === "ABGELEHNT" &&
      ende.meldung.includes("„Verstorben“"),
    { anonym, ende },
  );
  const dozentin = planeAdmin(person({}));
  const admin = planeAdmin(person({ rollen: ["ADMIN", "DOZENT"], hatPasswort: true }));
  const erklaert = (plan: typeof dozentin) => (plan.art === "BESTEHEND" ? plan.erklaerung.join("\n") : "");
  pruefe(
    "vorhandene Person: Rückfrage nennt Name, Status, Rollen und was geschieht (Rolle dazu oder schon Admin, Passwort neu oder ersetzt, Sitzungen enden)",
    dozentin.art === "BESTEHEND" &&
      dozentin.rolleHinzu &&
      !dozentin.passwortErsetzen &&
      erklaert(dozentin).includes("Dora Dozentin") &&
      erklaert(dozentin).includes("Rollen: DOZENT") &&
      erklaert(dozentin).includes("bekommt die Rolle ADMIN") &&
      erklaert(dozentin).includes("Sitzungen enden") &&
      admin.art === "BESTEHEND" &&
      !admin.rolleHinzu &&
      admin.passwortErsetzen &&
      erklaert(admin).includes("schon Administrator") &&
      erklaert(admin).includes("bisheriges Passwort wird ersetzt"),
    { dozentin, admin },
  );
  pruefe(
    "die Frage selbst ist einzeilig (readline zeichnet beim Korrigieren nur eine Zeile neu), die Erklärung steht davor",
    !RUECKFRAGE.includes("\n") && dozentin.art === "BESTEHEND" && dozentin.erklaerung.every((z) => !z.includes("\n")),
  );
  pruefe(
    "nur ein ausdrückliches Ja zählt",
    ["j", "J", "ja", " yes "].every(istJa) && !["", "n", "nein", "jein", "jj"].some(istJa),
  );
  pruefe(
    "Anmeldeadresse: APP_URL ohne Schrägstrich am Ende plus /anmelden/passwort, ohne APP_URL nur der Pfad",
    anmeldeAdresse("https://portal.example.org//") === "https://portal.example.org/anmelden/passwort" &&
      anmeldeAdresse(undefined) === "/anmelden/passwort" &&
      anmeldeAdresse("  ") === "/anmelden/passwort",
  );
  pruefe(
    "der Statusverlauf nennt den Weg mit einem Systemgrund (bleibt nach einer Anonymisierung lesbar)",
    SYSTEM_GRUENDE.includes(SYSTEM_GRUND.ADMIN_SKRIPT),
  );

  const ablaufQuelle = lies("src/lib/admin-anlegen-ablauf.ts");
  const cliQuelle = lies("scripts/admin-anlegen.ts");
  const ioQuelle = lies("src/lib/admin-anlegen-io.ts");
  pruefe(
    "Passwort nur über die verdeckte Frage: zweimal frageVerdeckt, nie aus Argumenten oder Umgebung (nur APP_URL wird gelesen)",
    (ablaufQuelle.match(/k\.frageVerdeckt\(/g) ?? []).length === 2 &&
      !/process\.(argv|env)/.test(ablaufQuelle) &&
      !/process\.argv/.test(cliQuelle) &&
      (cliQuelle.match(/process\.env\.\w+/g) ?? []).every((v) => v === "process.env.APP_URL"),
  );
  const prompt = cliQuelle.indexOf("rl.prompt();");
  pruefe(
    "Terminal: Echo aus, sobald die Eingabe ein Terminal ist; stumm erst NACH dem Schreiben der Frage; Strg+C bricht ab; Hinweis ohne Terminal",
    /const terminal = Boolean\(process\.stdin\.isTTY\);/.test(cliQuelle) &&
      /if \(!stumm\) process\.stdout\.write\(stueck\);/.test(cliQuelle) &&
      prompt > 0 &&
      cliQuelle.indexOf("stumm = verdeckt;", prompt) > prompt &&
      cliQuelle.lastIndexOf("stumm = verdeckt;", prompt) === -1 &&
      /rl\.on\("SIGINT"/.test(cliQuelle) &&
      /if \(!process\.stdin\.isTTY\)/.test(cliQuelle),
  );
  const auditAufrufe = [...ioQuelle.matchAll(/await audit\(tx, \{[\s\S]*?\}\);/g)].map((m) => m[0]);
  pruefe(
    "Audit in derselben Transaktion (nicht über protokolliere), Quelle SYSTEM ohne Akteur; kein Hash und kein Passwort im Audit",
    /tx\.auditLog\.create\(/.test(ioQuelle) &&
      !/import[^;]*\bprotokolliere\b|await protokolliere\(/.test(ioQuelle) &&
      /akteurId: null,\s+quelle: "SYSTEM",/.test(ioQuelle) &&
      auditAufrufe.length === 4 &&
      auditAufrufe.every((a) => !/passwortHash|\bhash\b|\bpasswort\s*:/i.test(a)),
    auditAufrufe.length,
  );

  const df = lies("Dockerfile");
  const dfBuilder = df.slice(df.indexOf("AS builder"), df.indexOf("AS runner"));
  const dfRunner = df.slice(df.indexOf("AS runner"));
  pruefe(
    "Dockerfile: bündelt scripts/admin-anlegen.ts (Prisma extern) und legt es als /app/admin-anlegen.js ab, wie im Skript beschrieben",
    /RUN npx --yes esbuild@[\d.]+ scripts\/admin-anlegen\.ts \\\n(?:\s+--[^\n]*\\\n)*\s+--outfile=prisma\/compiled\/admin-anlegen\.js \\\n\s+&& test -f prisma\/compiled\/admin-anlegen\.js/.test(dfBuilder) &&
      /esbuild@[\d.]+ scripts\/admin-anlegen\.ts \\\n\s+--bundle --platform=node --target=node24 --format=cjs \\\n\s+--tsconfig=tsconfig\.json \\\n\s+--external:@prisma\/client \\/.test(dfBuilder) &&
      dfRunner.includes("COPY --from=builder --chown=nextjs:nodejs /app/prisma/compiled/admin-anlegen.js ./admin-anlegen.js") &&
      /WORKDIR \/app/.test(dfRunner) &&
      cliQuelle.includes("sudo docker exec -it gbs-app node admin-anlegen.js"),
  );
  pruefe(
    "DMS-Hinweise zum Zeugnis-Nachversand zeigen auf die neue Seite statt nur auf DMS_EMAIL",
    lies("src/app/api/zeugnisse/dms-nachsenden/route.ts").includes("(Einstellungen → E-Mail-Versand, Administrator)") &&
      lies("src/app/verwaltung/zeugnisse/dms-nachversand.tsx").includes("(Einstellungen → E-Mail-Versand, Administrator)"),
  );

  // DEPLOY.md liegt im Hauptordner des Repos und damit nicht im Build-Kontext
  // des Images (wie die Compose-Datei in pruefe-betrieb.ts, Abschnitt 3b). Nur
  // im Image-Build und nur, wenn die Datei fehlt, wird übersprungen und für die
  // Soll-Zahl gutgeschrieben; CI und jeder lokale Lauf prüfen sie.
  const deploy = lies("../DEPLOY.md");
  const PRUEFUNGEN_DEPLOY = 2;
  if (process.env.GBS_IMAGE_BUILD === "1" && deploy.length === 0) {
    console.log("  --    übersprungen: Image-Build (Build-Kontext gbs-campus/), DEPLOY.md liegt im Hauptordner");
    geprueft += PRUEFUNGEN_DEPLOY;
  } else {
    const abschnitt6 = deploy.slice(deploy.indexOf("## 6."), deploy.indexOf("## 7."));
    pruefe(
      "DEPLOY.md, Abschnitt 6: das Skript mit -it, Anmeldung unter /anmelden/passwort, dann E-Mail-Versand; kein SQL mehr",
      abschnitt6.includes("sudo docker exec -it gbs-app node admin-anlegen.js") &&
        abschnitt6.includes("/anmelden/passwort") &&
        abschnitt6.includes("Einstellungen → E-Mail-Versand") &&
        !deploy.includes("INSERT INTO personen"),
    );
    const abschnitt3 = deploy.slice(deploy.indexOf("## 3."), deploy.indexOf("## 4."));
    pruefe(
      "DEPLOY.md, Abschnitt 3: SMTP in die Oberfläche, die .env nur als Rückfall; Ausnahme Traefik (leitet nicht an unhealthy weiter)",
      abschnitt3.includes("gehören nicht mehr in die `.env`") &&
        abschnitt3.includes("Rückfall") &&
        /Traefik[\s\S]{0,120}`unhealthy`/.test(abschnitt3),
    );
  }

  // Soll-Zahl: Ein Abschnitt, der still nicht läuft (etwa weil ein früher Abbruch
  // ihn überspringt), fällt so auf. Beim Ergänzen anheben.
  const ERWARTET = 169;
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
