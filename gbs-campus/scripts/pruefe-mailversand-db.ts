/**
 * Gegenprobe für den Mailversand aus den Einstellungen — mit Datenbank
 * (11_SPEC-Mailversand-Einstellungen.md, Phasen P1 bis P4 und Nachtrag P6).
 * Aufruf: npx tsx scripts/pruefe-mailversand-db.ts  (braucht die Datenbank)
 *
 * **Dieses Skript schreibt in die Datenbank.** Es legt die Zeile in
 * `mail_konfiguration` an, verbiegt sie absichtlich und löscht sie am Ende; dazu
 * Testzeilen in `email_versand`. Deshalb läuft es nur gegen eine örtliche
 * Datenbank (siehe `pruefeDatenbank`), und die Wiederherstellung steht in einem
 * `finally`. Mails gehen nur an einen Schein-Mailserver auf 127.0.0.1.
 *
 * Abschnitt 7 (P2) legt drei Testpersonen mit Adressen unter `.invalid` an.
 * Zwei werden am Ende gelöscht. Die dritte handelt als Administrator und steht
 * damit im Audit, das sich nicht löschen lässt (append-only); sie bleibt ohne
 * Rollen und ohne Automatik-Mails stehen und wird beim nächsten Lauf
 * wiederverwendet. An eine `.invalid`-Adresse kann kein Anmeldelink gehen.
 *
 * Abschnitt 12 (P4) fährt den Ablauf des Admin-Skripts mit vorbereiteten
 * Antworten und legt dafür Personen unter `pruefskript-admin-…@example.invalid`
 * an. Sie werden am Ende gelöscht; ihr Audit nennt sie nur als Objekt, nicht als
 * Akteur. Weil sie die Rolle ADMIN bekommen, läuft der Abschnitt zuletzt: Die
 * Warnungen in Abschnitt 7 sollen nur die Testpersonen oben erreichen.
 */

import { createCipheriv, randomBytes } from "crypto";
import { prisma } from "../src/lib/db";
import { entschluesseln } from "../src/lib/encryption";
import { PASSWORT_NEU_EINGEBEN, type SmtpZugang } from "../src/lib/mail-konfiguration";
import {
  dmsAdresse,
  fibuAdresse,
  ladeMailKonfiguration,
  smtpKonfiguriert,
  speichereMailKonfiguration,
  vergissMailKonfiguration,
  ZWISCHENSPEICHER_FEHLER_MS,
  ZWISCHENSPEICHER_MS,
  type ZeilenLeser,
} from "../src/lib/mail-konfiguration-io";
import { sendeMail, sendeMailsUeber } from "../src/lib/mailer";
import {
  aendereMailversand,
  mailversandUebersicht,
  pruefeMailversand,
  sendeTestmail,
  PROTOKOLL_WARNUNG,
  PRUEFUNGEN_JE_STUNDE,
  TESTMAILS_JE_STUNDE,
  type MailAkteur,
} from "../src/lib/mail-einstellungen-io";
import { PROTOKOLL_TESTMAIL } from "../src/lib/versandprotokoll";
import { starteSmtpAttrappe } from "./smtp-attrappe";
import { passwortStimmt } from "../src/lib/passwort";
import { SYSTEM_GRUND } from "../src/lib/status";
import { adminAnlegenAblauf, type Konsole } from "../src/lib/admin-anlegen-ablauf";
import { legeAdminAn, machePersonZumAdmin, vorhandeneAdmins } from "../src/lib/admin-anlegen-io";

/** Schutzabfrage vor dem ersten Schreibzugriff — wie in pruefe-einstellungen.ts. */
function pruefeDatenbank(): void {
  const url = process.env.DATABASE_URL ?? "";
  if (!url) {
    console.error("DATABASE_URL ist nicht gesetzt. Abbruch, bevor irgendetwas geschrieben wird.");
    process.exit(1);
  }
  if (!url.includes("localhost") && !url.includes("host.docker.internal") && !url.includes("127.0.0.1")) {
    console.error(
      "DATABASE_URL zeigt nicht auf eine örtliche Datenbank (localhost, 127.0.0.1 oder " +
        "host.docker.internal). Dieses Skript verändert und löscht Datensätze — Abbruch.",
    );
    process.exit(1);
  }
}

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

const MAIL_VARIABLEN = [
  "SMTP_HOST",
  "SMTP_PORT",
  "SMTP_SECURE",
  "SMTP_USER",
  "SMTP_PASSWORD",
  "MAIL_ABSENDER_NAME",
  "MAIL_ABSENDER_ADRESSE",
  "MAIL_ANTWORT_AN",
  "DMS_EMAIL",
  "FIBU_EMAIL",
] as const;

const BETREFF = "[pruefe-mailversand-db]";
const AKTEUR = "pruefskript-mailversand";
const PASSWORT = "Pr\u00fcf-Passwort 1!";

const EINGABE = {
  host: "smtp.example.org",
  port: 587,
  verschluesselung: "STARTTLS",
  benutzer: "versand@example.org",
  passwort: PASSWORT,
  absenderName: "Gemeindebibelschule Minden",
  absenderAdresse: "versand@example.org",
  antwortAn: "sekretariat@example.org",
  dmsEmail: "dms@example.org",
  fibuEmail: "fibu@example.org",
};

/** Verschlüsselt wie src/lib/encryption.ts, aber mit einem fremden Schlüssel. */
function mitFremdemSchluessel(klartext: string): string {
  const iv = randomBytes(16);
  const cipher = createCipheriv("aes-256-gcm", randomBytes(32), iv);
  const daten = Buffer.concat([cipher.update(klartext, "utf8"), cipher.final()]);
  return [iv.toString("base64"), cipher.getAuthTag().toString("base64"), daten.toString("base64")].join(":");
}

/** Nachtrag P6: ein Lesefehler, wie ihn Prisma bei einer weggebrochenen Datenbank meldet. Zählt mit. */
let fehlVersuche = 0;
const wirft: ZeilenLeser = async () => {
  fehlVersuche++;
  throw Object.assign(new Error("Datenbank nicht erreichbar"), { code: "P1001" });
};

/** Wie `wirft`, aber erst nach `ms` — wie ein Lesen, das an der Zeitgrenze der Verbindung scheitert. */
const wirftNach =
  (ms: number): ZeilenLeser =>
  async () => {
    await new Promise((fertig) => setTimeout(fertig, ms));
    throw Object.assign(new Error("Zeitgrenze des Verbindungspools"), { code: "P2024" });
  };

/** Abstand für Zeitpunkte, die sicher nach einem Ablauf liegen sollen (das Lesen selbst dauert ein paar ms). */
const RAND_MS = 1_000;

/** Liest wie die Anwendung und zählt mit — so zeigt sich, ob überhaupt gelesen wurde. */
let leseVersuche = 0;
const zaehlt: ZeilenLeser = () => {
  leseVersuche++;
  return prisma.mailKonfiguration.findUnique({ where: { id: 1 } });
};

/** Fängt console.warn/console.info ab, solange `fn` läuft. */
async function mitLog<T>(art: "warn" | "info" | "error", fn: () => Promise<T>): Promise<{ ergebnis: T; zeilen: string[] }> {
  const original = console[art];
  const zeilen: string[] = [];
  console[art] = (...teile: unknown[]) => {
    zeilen.push(teile.map(String).join(" "));
  };
  try {
    return { ergebnis: await fn(), zeilen };
  } finally {
    console[art] = original;
  }
}

const TESTPERSONEN = {
  admin: "pruefskript-mailversand-admin@example.invalid",
  schulleitung: "pruefskript-mailversand-schulleitung@example.invalid",
  ruhend: "pruefskript-mailversand-ruhend@example.invalid",
} as const;

/** P4: Personen für den Ablauf des Admin-Skripts; alle werden am Ende gelöscht. */
const ADMIN_SKRIPT_PERSONEN = {
  neu: "pruefskript-admin-neu@example.invalid",
  versuche: "pruefskript-admin-versuche@example.invalid",
  bestand: "pruefskript-admin-bestand@example.invalid",
  anonym: "pruefskript-admin-anonym@example.invalid",
  ende: "pruefskript-admin-ende@example.invalid",
} as const;

/** Eine Konsole mit vorbereiteten Antworten; `null` heißt „Eingabe zu Ende“. */
function konsoleMit(antworten: (string | null)[]) {
  const ausgabe: string[] = [];
  const fragen: { text: string; verdeckt: boolean }[] = [];
  let i = 0;
  const antworte = async (text: string, verdeckt: boolean) => {
    fragen.push({ text, verdeckt });
    ausgabe.push(text);
    return i < antworten.length ? antworten[i++] : null;
  };
  const konsole: Konsole = {
    schreibe: (text) => ausgabe.push(text),
    frage: (text) => antworte(text, false),
    frageVerdeckt: (text) => antworte(text, true),
  };
  return { konsole, ausgabe, fragen, unbenutzt: () => antworten.length - i };
}

async function testperson(email: string, rolle: "ADMIN" | "SCHULLEITER", status: "AKTIV" | "ABSOLVENT") {
  const person = await prisma.person.upsert({
    where: { email },
    update: { statusCode: status },
    create: { vorname: "Prüf", nachname: "Mailversand", email, statusCode: status },
  });
  await prisma.personRolle.deleteMany({ where: { personId: person.id } });
  await prisma.personRolle.create({ data: { personId: person.id, rolleCode: rolle } });
  return person;
}

/**
 * Text einer empfangenen Mail: SMTP-Punktverdopplung zurückgenommen (die
 * Attrappe tut das nicht), Quoted-Printable aufgelöst (Umlaute, weiche Umbrüche).
 */
function klartext(daten: string): string {
  const ohneUmbruch = daten.replace(/\r\n\.\./g, "\r\n.").replace(/=\r?\n/g, "");
  return Buffer.from(
    ohneUmbruch.replace(/=([0-9A-F]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))),
    "latin1",
  ).toString("utf8");
}

function setzeUmgebung(werte: Partial<Record<(typeof MAIL_VARIABLEN)[number], string>>): void {
  for (const name of MAIL_VARIABLEN) delete process.env[name];
  Object.assign(process.env, werte);
  vergissMailKonfiguration();
}

async function main() {
  pruefeDatenbank();
  if (process.env.NODE_ENV === "production") {
    console.error("NODE_ENV=production — dieses Skript ist für die Entwicklung. Abbruch.");
    process.exit(1);
  }
  if (!process.env.ENCRYPTION_KEY) process.env.ENCRYPTION_KEY = randomBytes(32).toString("hex");

  const vorher = await prisma.mailKonfiguration.findUnique({ where: { id: 1 } });
  const umgebungVorher = Object.fromEntries(MAIL_VARIABLEN.map((n) => [n, process.env[n]]));
  const attrappen: { schliesse: () => Promise<void> }[] = [];
  const beginn = new Date();
  let adminId: string | null = null;

  try {
    await prisma.mailKonfiguration.deleteMany({});

    // -------------------------------------------------------------------------
    console.log("\n1. Ohne Einstellungen: die .env gilt wie bisher");
    // -------------------------------------------------------------------------
    setzeUmgebung({});
    pruefe(
      "weder Zeile noch .env: kein SMTP, kein DMS-Postfach",
      !(await smtpKonfiguriert()) && (await dmsAdresse()) === null,
    );
    setzeUmgebung({ SMTP_HOST: "smtp.env.example", MAIL_ABSENDER_ADRESSE: "env@example.org", DMS_EMAIL: "dms-env@example.org" });
    const ausEnv = await ladeMailKonfiguration();
    pruefe(
      "nur .env: Zugang und DMS-Postfach aus der .env",
      ausEnv.smtp?.quelle === "ENV" && ausEnv.dms?.quelle === "ENV" && ausEnv.stoerung === null,
      ausEnv.smtp?.quelle,
    );

    // -------------------------------------------------------------------------
    console.log("\n2. Speichern: nur geprüft, nur verschlüsselt");
    // -------------------------------------------------------------------------
    const ungueltig = await speichereMailKonfiguration({ ...EINGABE, port: 5432 }, AKTEUR, {
      pruefe: async () => ({ ok: true }),
    });
    pruefe(
      "ungültige Eingabe: nichts gespeichert, Fehler am Feld",
      !ungueltig.ok && ungueltig.art === "EINGABE" && "port" in ungueltig.fehler && (await prisma.mailKonfiguration.count()) === 0,
    );

    const gescheitert = await speichereMailKonfiguration(EINGABE, AKTEUR, {
      pruefe: async () => ({ ok: false, code: "EAUTH", meldung: "Benutzer oder Passwort abgelehnt.", antwort: "535" }),
    });
    pruefe(
      "Verbindung scheitert: nichts gespeichert, die .env gilt weiter",
      !gescheitert.ok &&
        gescheitert.art === "VERBINDUNG" &&
        gescheitert.erklaerung.code === "EAUTH" &&
        (await prisma.mailKonfiguration.count()) === 0 &&
        (await ladeMailKonfiguration()).smtp?.quelle === "ENV",
    );

    let geprueftMit: SmtpZugang | null = null;
    const gespeichert = await speichereMailKonfiguration(EINGABE, AKTEUR, {
      pruefe: async (zugang) => {
        geprueftMit = zugang;
        return { ok: true };
      },
    });
    const zeile = await prisma.mailKonfiguration.findUnique({ where: { id: 1 } });
    pruefe("gültige Eingabe, Verbindung gelingt: gespeichert", gespeichert.ok && zeile !== null, gespeichert);
    pruefe(
      "geprüft wurde mit erzwungenem STARTTLS und dem eingegebenen Passwort",
      geprueftMit !== null &&
        (geprueftMit as SmtpZugang).requireTLS === true &&
        (geprueftMit as SmtpZugang).secure === false &&
        (geprueftMit as SmtpZugang).passwort === PASSWORT,
    );
    pruefe(
      "in der Datenbank steht nur Geheimtext, der sich zum Passwort entschlüsseln lässt",
      zeile !== null &&
        zeile.passwortVerschluesselt !== null &&
        !zeile.passwortVerschluesselt.includes(PASSWORT) &&
        entschluesseln(zeile.passwortVerschluesselt) === PASSWORT,
    );
    const roh = await prisma.$queryRawUnsafe<{ zeile: string }[]>(`SELECT row_to_json(m)::text AS zeile FROM mail_konfiguration m`);
    pruefe("auch die rohe Zeile enthält das Passwort nicht", roh.length === 1 && !roh[0].zeile.includes(PASSWORT));
    pruefe(
      "Prüfstand und Akteur festgehalten",
      zeile?.letztePruefungOk === true && zeile.zuletztGeprueftAm !== null && zeile.aktualisiertVonId === AKTEUR,
    );
    const sofort = await ladeMailKonfiguration();
    pruefe(
      "dieser Prozess nutzt die neue Konfiguration sofort (ohne 30 s Wartezeit)",
      sofort.smtp?.quelle === "OBERFLAECHE" &&
        sofort.smtp.host === "smtp.example.org" &&
        sofort.smtp.requireTLS &&
        sofort.smtp.antwortAn === "sekretariat@example.org" &&
        sofort.dms?.adresse === "dms@example.org" &&
        sofort.dms.quelle === "OBERFLAECHE",
    );

    geprueftMit = null;
    const unveraendert = await speichereMailKonfiguration(
      { ...EINGABE, passwort: "", port: 465, verschluesselung: "TLS" },
      AKTEUR,
      {
        pruefe: async (zugang) => {
          geprueftMit = zugang;
          return { ok: true };
        },
      },
    );
    const zeile2 = await prisma.mailKonfiguration.findUnique({ where: { id: 1 } });
    pruefe(
      "leeres Passwort, gleicher Server und Benutzer (anderer Port): geprüft und gespeichert mit dem bisherigen",
      unveraendert.ok &&
        (geprueftMit as SmtpZugang | null)?.passwort === PASSWORT &&
        zeile2?.port === 465 &&
        entschluesseln(zeile2.passwortVerschluesselt ?? "") === PASSWORT,
    );

    // Das gespeicherte Passwort darf nie an einen neu eingetragenen Server gehen —
    // auch nicht über die Prüfung vor dem Speichern.
    for (const [was, aenderung] of [
      ["anderer Server", { host: "smtp-fremd.example.org" }],
      ["anderer Benutzer", { benutzer: "fremd@example.org" }],
    ] as const) {
      geprueftMit = null;
      const vorher = await prisma.mailKonfiguration.findUnique({ where: { id: 1 } });
      const fremd = await speichereMailKonfiguration({ ...EINGABE, ...aenderung, passwort: "" }, AKTEUR, {
        pruefe: async (zugang) => {
          geprueftMit = zugang;
          return { ok: true };
        },
      });
      const danach = await prisma.mailKonfiguration.findUnique({ where: { id: 1 } });
      pruefe(
        `leeres Passwort, ${was}: „neu eingeben“, keine Verbindung, nichts gespeichert`,
        !fremd.ok &&
          fremd.art === "EINGABE" &&
          fremd.fehler.passwort === PASSWORT_NEU_EINGEBEN &&
          geprueftMit === null &&
          danach?.aktualisiertAm.getTime() === vorher?.aktualisiertAm.getTime(),
        fremd,
      );
    }
    const neuMitPasswort = await speichereMailKonfiguration({ ...EINGABE, host: "smtp2.example.org" }, AKTEUR, {
      pruefe: async () => ({ ok: true }),
    });
    pruefe(
      "anderer Server mit eingegebenem Passwort: gespeichert",
      neuMitPasswort.ok && (await prisma.mailKonfiguration.findUnique({ where: { id: 1 } }))?.host === "smtp2.example.org",
    );

    const ohneBenutzer = await speichereMailKonfiguration({ ...EINGABE, benutzer: "", passwort: "" }, AKTEUR, {
      pruefe: async (zugang) => (zugang.passwort === null && zugang.benutzer === null ? { ok: true } : { ok: false, code: null, meldung: "x", antwort: null }),
    });
    pruefe(
      "ohne Benutzer wird kein Passwort gespeichert (Relay ohne Anmeldung)",
      ohneBenutzer.ok && (await prisma.mailKonfiguration.findUnique({ where: { id: 1 } }))?.passwortVerschluesselt === null,
    );
    const ohnePasswort = await speichereMailKonfiguration({ ...EINGABE, passwort: "" }, AKTEUR, { pruefe: async () => ({ ok: true }) });
    pruefe(
      "Benutzer ohne gespeichertes Passwort: „Bitte das Passwort eingeben“",
      !ohnePasswort.ok && ohnePasswort.art === "EINGABE" && typeof ohnePasswort.fehler.passwort === "string",
    );

    await speichereMailKonfiguration({ ...EINGABE, dmsEmail: "" }, AKTEUR, { pruefe: async () => ({ ok: true }) });
    pruefe(
      "leeres DMS-Feld: DMS_EMAIL aus der .env gilt weiter",
      (await dmsAdresse()) === "dms-env@example.org" && (await prisma.mailKonfiguration.findUnique({ where: { id: 1 } }))?.dmsEmail === null,
    );
    await speichereMailKonfiguration(EINGABE, AKTEUR, { pruefe: async () => ({ ok: true }) });
    pruefe("die Adresse der Finanzbuchhaltung gilt sofort nach dem Speichern", (await fibuAdresse()) === "fibu@example.org");
    process.env.FIBU_EMAIL = "fibu-env@example.org";
    await speichereMailKonfiguration({ ...EINGABE, fibuEmail: "" }, AKTEUR, { pruefe: async () => ({ ok: true }) });
    pruefe("leeres Feld: FIBU_EMAIL aus der .env gilt weiter", (await fibuAdresse()) === "fibu-env@example.org");
    delete process.env.FIBU_EMAIL;
    vergissMailKonfiguration();
    pruefe("steht nirgends eine Adresse, gibt es keine, auch nicht die des DMS", (await fibuAdresse()) === null, await fibuAdresse());
    const krumm = await speichereMailKonfiguration({ ...EINGABE, fibuEmail: "fibu" }, AKTEUR, { pruefe: async () => ({ ok: true }) });
    pruefe("eine unvollständige Adresse wird abgelehnt", !krumm.ok && krumm.art === "EINGABE" && typeof krumm.fehler.fibuEmail === "string", krumm);
    await speichereMailKonfiguration(EINGABE, AKTEUR, { pruefe: async () => ({ ok: true }) });

    // -------------------------------------------------------------------------
    console.log("\n3. Andere Prozesse übernehmen eine Änderung nach höchstens 30 s");
    // -------------------------------------------------------------------------
    const t0 = Date.now();
    const geladen = await ladeMailKonfiguration(t0);
    // Wie eine Änderung aus einem anderen Prozess: direkt in der Datenbank.
    await prisma.mailKonfiguration.update({ where: { id: 1 }, data: { host: "smtp-neu.example.org" } });
    const kurzDanach = await ladeMailKonfiguration(t0 + 1_000);
    const spaeter = await ladeMailKonfiguration(t0 + ZWISCHENSPEICHER_MS + 1);
    pruefe(
      "innerhalb der 30 s gilt der gehaltene Stand, danach der neue",
      geladen.smtp?.host === "smtp.example.org" &&
        kurzDanach.smtp?.host === "smtp.example.org" &&
        spaeter.smtp?.host === "smtp-neu.example.org",
      [geladen.smtp?.host, kurzDanach.smtp?.host, spaeter.smtp?.host],
    );
    pruefe("der Zwischenspeicher hält höchstens 30 Sekunden", ZWISCHENSPEICHER_MS === 30_000);

    // -------------------------------------------------------------------------
    console.log("\n3b. Ein Lesefehler legt den Versand nicht lahm (Nachtrag P6, E-32 und E-33)");
    // -------------------------------------------------------------------------
    // Wie auf dem Server (A-0): SMTP steht nur in den Einstellungen, nicht in der .env.
    setzeUmgebung({});
    const t1 = Date.now();
    const gelesen = await ladeMailKonfiguration(t1);
    const tFehler = t1 + ZWISCHENSPEICHER_MS + 1;
    const { ergebnis: beiFehler, zeilen: fehlerLog } = await mitLog("warn", () => ladeMailKonfiguration(tFehler, wirft));
    pruefe(
      "Lesefehler nach erfolgreichem Laden: der zuletzt gelesene Stand gilt weiter, SMTP bleibt eingerichtet",
      gelesen.smtp?.host === "smtp-neu.example.org" &&
        beiFehler.smtp?.quelle === "OBERFLAECHE" &&
        beiFehler.smtp.host === "smtp-neu.example.org" &&
        (await smtpKonfiguriert()),
      [gelesen.smtp?.host, beiFehler.smtp?.quelle, beiFehler.smtp?.host],
    );
    pruefe(
      "der Lesefehler steht einmal im Log, mit Code und dem Stand, der gilt — ohne Passwort",
      fehlerLog.length === 1 &&
        fehlerLog[0].includes("lässt sich nicht lesen (P1001)") &&
        fehlerLog[0].includes("Es gilt der zuletzt gelesene Stand.") &&
        !fehlerLog[0].includes(PASSWORT),
      fehlerLog,
    );

    // Während des Ausfalls ändert ein anderer Prozess die Zeile.
    await prisma.mailKonfiguration.update({ where: { id: 1 }, data: { host: "smtp-wieder.example.org" } });
    leseVersuche = 0;
    const imFenster = await ladeMailKonfiguration(tFehler + ZWISCHENSPEICHER_FEHLER_MS - 1, zaehlt);
    pruefe(
      "innerhalb von 5 Sekunden nach dem Lesefehler wird nicht erneut gelesen",
      leseVersuche === 0 && imFenster.smtp?.host === "smtp-neu.example.org" && ZWISCHENSPEICHER_FEHLER_MS === 5_000,
      { leseVersuche, host: imFenster.smtp?.host },
    );
    fehlVersuche = 0;
    const { ergebnis: zweiterFehler, zeilen: zweitesLog } = await mitLog("warn", () =>
      ladeMailKonfiguration(tFehler + ZWISCHENSPEICHER_FEHLER_MS + RAND_MS, wirft),
    );
    pruefe(
      "dauert der Ausfall an: erneut versucht, weiter der zuletzt gelesene Stand, keine zweite Warnung im Log",
      fehlVersuche === 1 && zweiterFehler.smtp?.host === "smtp-neu.example.org" && zweitesLog.length === 0,
      { fehlVersuche, zweitesLog },
    );
    const wieder = await ladeMailKonfiguration(tFehler + 2 * (ZWISCHENSPEICHER_FEHLER_MS + RAND_MS), zaehlt);
    pruefe(
      "nach 5 Sekunden wird neu gelesen (nicht erst nach 30) — die Änderung kommt an",
      leseVersuche === 1 && wieder.smtp?.quelle === "OBERFLAECHE" && wieder.smtp.host === "smtp-wieder.example.org",
      { leseVersuche, host: wieder.smtp?.host },
    );

    // Langsam scheiternd: Die 5 Sekunden zählen ab dem Ende des Lesens, nicht ab seinem Beginn.
    const tLangsam = Date.now() + 100 * ZWISCHENSPEICHER_MS;
    await mitLog("warn", () => ladeMailKonfiguration(tLangsam, wirftNach(150)));
    leseVersuche = 0;
    const nachLangsam = await ladeMailKonfiguration(tLangsam + ZWISCHENSPEICHER_FEHLER_MS + 20, zaehlt);
    pruefe(
      "scheitert das Lesen erst nach einer Weile, zählen die 5 Sekunden ab seinem Ende",
      leseVersuche === 0 && nachLangsam.smtp?.host === "smtp-wieder.example.org",
      { leseVersuche, host: nachLangsam.smtp?.host },
    );

    // Noch nie gelesen, wie direkt nach dem Start: dann gilt die .env wie bisher.
    setzeUmgebung({ SMTP_HOST: "smtp.env.example", MAIL_ABSENDER_ADRESSE: "env@example.org", DMS_EMAIL: "dms-env@example.org" });
    const t2 = Date.now();
    const ohneStand = (await mitLog("warn", () => ladeMailKonfiguration(t2, wirft))).ergebnis;
    pruefe(
      "noch nie gelesen (Start): die .env gilt wie bisher, die Störung ist sichtbar",
      ohneStand.smtp?.quelle === "ENV" && (ohneStand.stoerung ?? "").includes("nicht lesen"),
      ohneStand.stoerung,
    );
    leseVersuche = 0;
    const ohneStandImFenster = await ladeMailKonfiguration(t2 + ZWISCHENSPEICHER_FEHLER_MS - 1, zaehlt);
    const ohneStandDanach = await ladeMailKonfiguration(t2 + ZWISCHENSPEICHER_FEHLER_MS + RAND_MS, zaehlt);
    pruefe(
      "auch diesen Rückfall hält der Prozess nur 5 Sekunden",
      ohneStandImFenster.smtp?.quelle === "ENV" && leseVersuche === 1 && ohneStandDanach.smtp?.host === "smtp-wieder.example.org",
      { leseVersuche, vorher: ohneStandImFenster.smtp?.quelle, danach: ohneStandDanach.smtp?.host },
    );

    await speichereMailKonfiguration({ ...EINGABE, host: "smtp3.example.org" }, AKTEUR, { pruefe: async () => ({ ok: true }) });
    const nachSpeichern = (await mitLog("warn", () => ladeMailKonfiguration(Date.now() + 10 * ZWISCHENSPEICHER_MS, wirft))).ergebnis;
    pruefe(
      "Lesefehler direkt nach dem Speichern: es gilt der neue Zugang, nicht der alte und nicht die .env",
      nachSpeichern.smtp?.quelle === "OBERFLAECHE" && nachSpeichern.smtp.host === "smtp3.example.org",
      [nachSpeichern.smtp?.quelle, nachSpeichern.smtp?.host],
    );

    const zeileVorAbbruch = await prisma.mailKonfiguration.findUnique({ where: { id: 1 } });
    let abbruch: unknown = null;
    await speichereMailKonfiguration({ ...EINGABE, host: "smtp-nie.example.org" }, AKTEUR, {
      pruefe: async () => ({ ok: true }),
      lese: wirft,
    }).catch((fehler: unknown) => {
      abbruch = fehler;
    });
    const zeileNachAbbruch = await prisma.mailKonfiguration.findUnique({ where: { id: 1 } });
    pruefe(
      "Speichern bei unlesbarem bisherigem Stand: Abbruch mit Ursache, nichts gespeichert (E-33)",
      abbruch instanceof Error &&
        abbruch.message.includes("nichts gespeichert") &&
        (abbruch.cause as { code?: string } | undefined)?.code === "P1001" &&
        zeileNachAbbruch?.host === "smtp3.example.org" &&
        zeileNachAbbruch.aktualisiertAm.getTime() === zeileVorAbbruch?.aktualisiertAm.getTime(),
      { abbruch: String(abbruch), host: zeileNachAbbruch?.host },
    );

    // -------------------------------------------------------------------------
    console.log("\n4. Eine kaputte Konfiguration legt nichts lahm");
    // -------------------------------------------------------------------------
    await prisma.mailKonfiguration.update({ where: { id: 1 }, data: { passwortVerschluesselt: mitFremdemSchluessel(PASSWORT) } });
    vergissMailKonfiguration();
    const { ergebnis: kaputt, zeilen: warnungen } = await mitLog("warn", () => ladeMailKonfiguration());
    pruefe(
      "falscher Schlüssel: Rückfall auf die .env, DMS-Postfach bleibt, Störung sichtbar",
      kaputt.smtp?.quelle === "ENV" &&
        kaputt.dms?.adresse === "dms@example.org" &&
        (kaputt.stoerung ?? "").includes("entschlüsseln"),
      kaputt.stoerung,
    );
    pruefe(
      "die Störung steht einmal im Log — ohne Passwort",
      warnungen.length === 1 && warnungen[0].startsWith("[MAIL]") && !warnungen[0].includes(PASSWORT),
      warnungen,
    );
    vergissMailKonfiguration();
    const { zeilen: nochmal } = await mitLog("warn", () => ladeMailKonfiguration());
    pruefe("dieselbe Störung wird nicht alle 30 s erneut geloggt", nochmal.length === 0, nochmal);
    const nichtLesbar = await speichereMailKonfiguration({ ...EINGABE, passwort: "" }, AKTEUR, { pruefe: async () => ({ ok: true }) });
    pruefe(
      "Speichern mit „unverändert“ bei nicht lesbarem Passwort: neu eingeben",
      !nichtLesbar.ok && nichtLesbar.art === "EINGABE" && typeof nichtLesbar.fehler.passwort === "string",
    );

    await speichereMailKonfiguration(EINGABE, AKTEUR, { pruefe: async () => ({ ok: true }) });
    await prisma.mailKonfiguration.update({ where: { id: 1 }, data: { host: "https://am-formular-vorbei.example" } });
    vergissMailKonfiguration();
    const verbogen = (await mitLog("warn", () => ladeMailKonfiguration())).ergebnis;
    pruefe(
      "per SQL verbogene Zeile: gilt nicht, Rückfall auf die .env",
      verbogen.smtp?.quelle === "ENV" && (verbogen.stoerung ?? "").includes("ungültig"),
      verbogen.stoerung,
    );

    setzeUmgebung({});
    const ohneAlles = (await mitLog("warn", () => ladeMailKonfiguration())).ergebnis;
    pruefe("verbogene Zeile und keine .env: kein Zugang (statt eines Absturzes)", ohneAlles.smtp === null);

    // -------------------------------------------------------------------------
    console.log("\n5. Die Datenbank selbst schützt Zeile und Ports");
    // -------------------------------------------------------------------------
    let zweiteZeile = "";
    try {
      await prisma.$executeRawUnsafe(
        `INSERT INTO mail_konfiguration (id, host, port, verschluesselung, "absenderName", "absenderAdresse", "aktualisiertAm")
         VALUES (2, 'smtp.example.org', 587, 'STARTTLS', 'X', 'x@example.org', now())`,
      );
    } catch (fehler) {
      zweiteZeile = String(fehler);
    }
    pruefe("eine zweite Zeile ist unmöglich (CHECK id = 1)", zweiteZeile.includes("mail_konfiguration_genau_eine_zeile"), zweiteZeile.slice(0, 200));
    let fremderPort = "";
    try {
      await prisma.$executeRawUnsafe(`UPDATE mail_konfiguration SET port = 5432 WHERE id = 1`);
    } catch (fehler) {
      fremderPort = String(fehler);
    }
    pruefe("ein anderer Port als 25/465/587/2525 ist unmöglich", fremderPort.includes("mail_konfiguration_port_erlaubt"), fremderPort.slice(0, 200));

    // -------------------------------------------------------------------------
    console.log("\n6. Der Mailer folgt der Konfiguration");
    // -------------------------------------------------------------------------
    await prisma.mailKonfiguration.deleteMany({});
    setzeUmgebung({});
    const ohneSmtp = await sendeMail({ an: "empfaenger@example.org", betreff: `${BETREFF} ohne SMTP`, text: "x" }).catch(() => null);
    const protokollOhne = await prisma.emailVersand.findFirst({ where: { betreff: `${BETREFF} ohne SMTP` } });
    pruefe(
      "ohne SMTP: nicht verschickt, als FEHLER protokolliert",
      ohneSmtp?.gesendet === false && protokollOhne?.status === "FEHLER",
    );

    const a = await starteSmtpAttrappe();
    const b = await starteSmtpAttrappe();
    attrappen.push(a, b);

    setzeUmgebung({ SMTP_HOST: "127.0.0.1", SMTP_PORT: String(a.port), MAIL_ABSENDER_ADRESSE: "env-a@example.org" });
    const ueberA = await sendeMail({ an: "empfaenger@example.org", betreff: `${BETREFF} über A`, text: "x" });
    pruefe(
      ".env-Zugang: verschickt über Server A, Absender aus der .env",
      ueberA.gesendet && a.mails.length === 1 && a.mails[0].von === "env-a@example.org" && a.mails[0].an[0] === "empfaenger@example.org",
      a.mails,
    );

    setzeUmgebung({ SMTP_HOST: "127.0.0.1", SMTP_PORT: String(b.port), MAIL_ABSENDER_ADRESSE: "env-b@example.org" });
    const { ergebnis: ueberB, zeilen: infos } = await mitLog("info", () =>
      sendeMail({ an: "empfaenger@example.org", betreff: `${BETREFF} über B`, text: "x" }),
    );
    pruefe(
      "geänderter Zugang: neuer Pool, verschickt über Server B — ohne Neustart",
      ueberB.gesendet && b.mails.length === 1 && a.mails.length === 1 && b.mails[0].von === "env-b@example.org",
    );
    pruefe(
      "der Wechsel steht im Log, ohne Zugangsdaten",
      infos.some((z) => z.startsWith("[MAIL] Neuer SMTP-Zugang")) && !infos.some((z) => z.includes(String(b.port))),
      infos,
    );

    // Zugang aus der Oberfläche auf Server C, der kein TLS kann: Das erzwungene
    // STARTTLS muss den Versand verhindern, bevor Passwort oder Mail rausgehen.
    // C lauscht auf 2525, einem der erlaubten Ports — ist der belegt, wird die
    // Prüfung rot statt übersprungen.
    const c = await starteSmtpAttrappe({ benutzer: "versand@example.org", passwort: PASSWORT, port: 2525 }).catch((fehler) => {
      pruefe("Schein-Mailserver auf 127.0.0.1:2525 (Port belegt?)", false, String(fehler));
      return null;
    });
    if (!c) throw new Error("Port 2525 belegt — Abschnitt 6 nicht vollständig.");
    attrappen.push(c);
    await speichereMailKonfiguration({ ...EINGABE, host: "127.0.0.1", port: 2525 }, AKTEUR, { pruefe: async () => ({ ok: true }) });
    const ueberC = await mitLog("warn", () =>
      mitLog("info", () => sendeMail({ an: "empfaenger@example.org", betreff: `${BETREFF} über C`, text: "x" })),
    ).catch(() => null);
    const protokollC = await prisma.emailVersand.findFirst({ where: { betreff: `${BETREFF} über C` } });
    pruefe(
      "Zugang aus der Oberfläche, Server ohne TLS: nichts verschickt, kein Passwort, Fehler protokolliert",
      ueberC?.ergebnis.ergebnis.gesendet === false &&
        c.mails.length === 0 &&
        !c.befehle.some((z) => /^(AUTH|MAIL)\b/i.test(z)) &&
        protokollC?.status === "FEHLER",
      { befehle: c.befehle, status: protokollC?.status },
    );

    // -------------------------------------------------------------------------
    console.log("\n6b. Mehrere Mails über einen festen Zugang (Warnung nach E-27)");
    // -------------------------------------------------------------------------
    // Eine Verbindung, nacheinander; ein abgelehnter Empfänger hält die übrigen
    // nicht auf. Der Server erzwingt kein TLS, also ein .env-artiger Zugang.
    const stapelZugang = (port: number): SmtpZugang => ({
      quelle: "ENV",
      host: "127.0.0.1",
      port,
      secure: false,
      requireTLS: false,
      benutzer: null,
      passwort: null,
      absenderName: "GBS",
      absenderAdresse: "versand@example.org",
      antwortAn: null,
    });
    const stapelMail = (an: string, nr: number) => ({ an, betreff: `${BETREFF} Stapel ${nr}`, text: "x" });
    const d = await starteSmtpAttrappe({ abgelehnt: ["abgelehnt@example.org"] });
    attrappen.push(d);
    const stapel = await mitLog("error", () =>
      sendeMailsUeber(stapelZugang(d.port), [
        stapelMail("eins@example.org", 1),
        stapelMail("abgelehnt@example.org", 2),
        stapelMail("drei@example.org", 3),
      ]),
    );
    const stapelZeilen = await prisma.emailVersand.findMany({
      where: { betreff: { startsWith: `${BETREFF} Stapel` } },
      orderBy: { betreff: "asc" },
    });
    // Nach einem Sendefehler schließt nodemailer die Verbindung und baut für die
    // nächste Mail eine neue auf (smtp-pool/pool-resource.js) — also zwei
    // Verbindungen, aber nacheinander. Ohne Fehler bleibt es bei einer (Abschnitt 7).
    pruefe(
      "drei Mails über einen festen Zugang: nacheinander, nie zwei Verbindungen gleichzeitig",
      d.verbindungenGesamt === 2 && d.hoechstensGleichzeitig === 1,
      { verbindungen: d.verbindungenGesamt, gleichzeitig: d.hoechstensGleichzeitig },
    );
    pruefe(
      "ein abgelehnter Empfänger hält die übrigen nicht auf (gesendet, FEHLER, gesendet)",
      stapel.ergebnis.map((e) => e.gesendet).join() === "true,false,true" &&
        d.mails.map((m) => m.an.join()).join() === "eins@example.org,drei@example.org" &&
        stapelZeilen.map((z) => z.status).join() === "GESENDET,FEHLER,GESENDET" &&
        (stapelZeilen[1]?.fehler ?? "").startsWith("EENVELOPE"),
      { ergebnis: stapel.ergebnis, zeilen: stapelZeilen.map((z) => [z.status, z.fehler]) },
    );

    // Server nicht erreichbar: Nach der ersten Mail keine weiteren Versuche, aber
    // jede steht im Protokoll — und es dauert nicht dreimal die Zeitgrenze.
    const weg = await starteSmtpAttrappe();
    const wegPort = weg.port;
    await weg.schliesse();
    const vorStapel = Date.now();
    const keinServer = await mitLog("error", () =>
      sendeMailsUeber(stapelZugang(wegPort), [
        stapelMail("eins@example.org", 4),
        stapelMail("zwei@example.org", 5),
        stapelMail("drei@example.org", 6),
      ]),
    );
    const keinServerZeilen = await prisma.emailVersand.findMany({
      where: { betreff: { in: [4, 5, 6].map((n) => `${BETREFF} Stapel ${n}`) } },
      orderBy: { betreff: "asc" },
    });
    pruefe(
      "Server nicht erreichbar: die übrigen Mails werden nicht versucht, aber als FEHLER protokolliert",
      keinServer.ergebnis.every((e) => !e.gesendet) &&
        keinServerZeilen.length === 3 &&
        keinServerZeilen.every((z) => z.status === "FEHLER") &&
        (keinServerZeilen[0]?.fehler ?? "").startsWith("ESOCKET") &&
        keinServerZeilen.slice(1).every((z) => (z.fehler ?? "").startsWith("Nicht versucht") && (z.fehler ?? "").includes("ESOCKET")) &&
        Date.now() - vorStapel < 5_000,
      { zeilen: keinServerZeilen.map((z) => [z.status, z.fehler]), ms: Date.now() - vorStapel },
    );
    pruefe(
      "die nicht versuchten Mails stehen im Log, ohne Adresse",
      keinServer.zeilen.filter((z) => z.startsWith("[MAIL] Nicht versucht")).length === 2 &&
        !keinServer.zeilen.some((z) => z.includes("@example.org")),
      keinServer.zeilen,
    );

    // -------------------------------------------------------------------------
    console.log("\n7. API-Abläufe (P2): Warnung über den bisherigen Zugang, Audit ohne Passwort");
    // -------------------------------------------------------------------------
    const admin = await testperson(TESTPERSONEN.admin, "ADMIN", "AKTIV");
    adminId = admin.id;
    const schulleitung = await testperson(TESTPERSONEN.schulleitung, "SCHULLEITER", "AKTIV");
    await testperson(TESTPERSONEN.ruhend, "ADMIN", "ABSOLVENT");
    const akteur: MailAkteur = { id: admin.id, vorname: admin.vorname, nachname: admin.nachname, email: admin.email };
    const drosselSchluessel = [`MAIL_PRUEFUNG:${admin.id}`, `MAIL_TESTMAIL:${admin.id}`];
    await prisma.rateLimit.deleteMany({ where: { schluessel: { in: drosselSchluessel } } });
    const geht = async () => ({ ok: true }) as const;
    const auditSeitBeginn = () =>
      prisma.auditLog.findMany({ where: { objektTyp: "MailKonfiguration", erstelltAm: { gte: beginn } }, orderBy: { erstelltAm: "asc" } });

    // Bisher: .env mit Server A. Neu: Einstellungen mit Server C (erzwingt STARTTLS, C kann keins).
    await prisma.mailKonfiguration.deleteMany({});
    setzeUmgebung({ SMTP_HOST: "127.0.0.1", SMTP_PORT: String(a.port), MAIL_ABSENDER_ADRESSE: "env-a@example.org" });
    a.mails.splice(0);
    c.mails.splice(0);
    c.befehle.splice(0);
    const NEU_C = { ...EINGABE, host: "127.0.0.1", port: 2525 };
    const aVerbindungenVorher = a.verbindungenGesamt;
    const erste = await mitLog("warn", () => mitLog("info", () => aendereMailversand(NEU_C, akteur, undefined, { pruefe: geht })));
    const geaendert = erste.ergebnis.ergebnis;
    const anA = a.mails.flatMap((m) => m.an);
    pruefe(
      "Änderung gespeichert; Warnung über den bisherigen Zugang (Server A) an Admin und Schulleitung",
      geaendert.ok &&
        geaendert.warnung?.weg === "BISHERIG" &&
        geaendert.warnung.gesendet >= 2 &&
        anA.includes(TESTPERSONEN.admin) &&
        anA.includes(TESTPERSONEN.schulleitung),
      { geaendert, anA },
    );
    pruefe("nicht an Personen ohne Automatik-Mails", !anA.includes(TESTPERSONEN.ruhend), anA);
    pruefe(
      "alle Warnungen über den bisherigen Zugang gingen über eine einzige neue Verbindung",
      a.verbindungenGesamt - aVerbindungenVorher === 1 && a.mails.length >= 2,
      { neueVerbindungen: a.verbindungenGesamt - aVerbindungenVorher, mails: a.mails.length },
    );
    pruefe(
      "über den neuen Zugang (Server C) ging nichts hinaus",
      c.mails.length === 0 && !c.befehle.some((z) => /^MAIL\b/i.test(z)),
      c.befehle,
    );
    const warnMail = a.mails.find((m) => m.an.includes(TESTPERSONEN.schulleitung));
    const warnText = warnMail ? klartext(warnMail.daten) : "";
    pruefe(
      "die Warnung nennt Akteur und Änderung, das Passwort nicht",
      warnText.includes("Prüf Mailversand hat am") &&
        warnText.includes(`Mailserver: 127.0.0.1:${a.port} (STARTTLS, wenn angeboten) → 127.0.0.1:2525 (STARTTLS)`) &&
        warnText.includes("noch über den bisherigen Zugang") &&
        !warnText.includes(PASSWORT) &&
        !(warnMail?.daten ?? "").includes(Buffer.from(PASSWORT).toString("base64")),
      warnText.slice(0, 600),
    );
    const protokollWarnung = await prisma.emailVersand.findMany({ where: { vorlageCode: PROTOKOLL_WARNUNG, erstelltAm: { gte: beginn } } });
    pruefe(
      "jede Warnung steht im Versandprotokoll (GESENDET)",
      geaendert.ok &&
        geaendert.warnung !== null &&
        protokollWarnung.length === geaendert.warnung.empfaenger &&
        protokollWarnung.every((z) => z.status === "GESENDET"),
      protokollWarnung.map((z) => z.status),
    );

    const zeileC = await prisma.mailKonfiguration.findUnique({ where: { id: 1 } });
    let audit = await auditSeitBeginn();
    const auditText = JSON.stringify(audit);
    const geaendertEintrag = audit.find((e) => e.aktion === "MAIL_KONFIGURATION_GEAENDERT");
    const gewarntEintrag = audit.find((e) => e.aktion === "MAIL_KONFIGURATION_GEWARNT");
    const vorherAudit = geaendertEintrag?.vorher as { smtp?: { quelle?: string; port?: number } } | null;
    const nachherAudit = geaendertEintrag?.nachher as { smtp?: { quelle?: string; port?: number; passwortGesetzt?: boolean }; passwortAenderung?: string } | null;
    pruefe(
      "Audit GEAENDERT: bisher .env/Server A, jetzt Einstellungen/2525, Passwort nur „geändert“, Akteur gesetzt",
      geaendertEintrag?.akteurId === admin.id &&
        vorherAudit?.smtp?.quelle === "ENV" &&
        vorherAudit.smtp.port === a.port &&
        nachherAudit?.smtp?.quelle === "OBERFLAECHE" &&
        nachherAudit.smtp.port === 2525 &&
        nachherAudit.smtp.passwortGesetzt === true &&
        nachherAudit.passwortAenderung === "geändert",
      geaendertEintrag,
    );
    pruefe(
      "Audit GEWARNT: Weg und Zahlen der Warnung",
      (gewarntEintrag?.nachher as { weg?: string; gesendet?: number } | null)?.weg === "BISHERIG" &&
        ((gewarntEintrag?.nachher as { gesendet?: number }).gesendet ?? 0) >= 2,
      gewarntEintrag?.nachher,
    );
    pruefe(
      "im Audit stehen weder Passwort noch Geheimtext",
      auditText.length > 0 && !auditText.includes(PASSWORT) && !!zeileC?.passwortVerschluesselt && !auditText.includes(zeileC.passwortVerschluesselt),
    );

    a.mails.splice(0);
    const gleich = await aendereMailversand({ ...NEU_C, passwort: "" }, akteur, undefined, { pruefe: geht });
    audit = await auditSeitBeginn();
    const letzteAenderung = audit.filter((e) => e.aktion === "MAIL_KONFIGURATION_GEAENDERT").at(-1);
    pruefe(
      "dieselben Werte noch einmal: Audit „unverändert“, aber keine Warnung",
      gleich.ok &&
        gleich.warnung === null &&
        gleich.aenderungen.length === 0 &&
        a.mails.length === 0 &&
        (letzteAenderung?.nachher as { passwortAenderung?: string } | null)?.passwortAenderung === "unverändert" &&
        audit.filter((e) => e.aktion === "MAIL_KONFIGURATION_GEAENDERT").length === 2,
    );

    // Bisher C (kein TLS → keine Warnung kommt an), neu ebenfalls nicht erreichbar:
    // Der Rückfall auf den neuen Zugang wird versucht und festgehalten.
    const rueckfall = await mitLog("warn", () =>
      mitLog("info", () => aendereMailversand({ ...NEU_C, absenderName: "Rückfall-Test" }, akteur, undefined, { pruefe: geht })),
    );
    const rueckfallErgebnis = rueckfall.ergebnis.ergebnis;
    pruefe(
      "kommt über den bisherigen Zugang keine Warnung an: Rückfall auf den neuen, festgehalten",
      rueckfallErgebnis.ok &&
        rueckfallErgebnis.warnung?.weg === "NEU_RUECKFALL" &&
        (await auditSeitBeginn()).some(
          (e) => e.aktion === "MAIL_KONFIGURATION_GEWARNT" && (e.nachher as { weg?: string } | null)?.weg === "NEU_RUECKFALL",
        ) &&
        !c.befehle.some((z) => /^(AUTH|MAIL)\b/i.test(z)),
      rueckfallErgebnis,
    );

    // Nachtrag P6 (E-33): Lässt sich der bisherige Stand nicht lesen, wird weder
    // gespeichert noch protokolliert noch gewarnt — die Route antwortet dann über
    // mitFehlerbehandlung mit dem allgemeinen Fehler.
    const auditVorAbbruch = (await auditSeitBeginn()).length;
    const warnungenVorAbbruch = await prisma.emailVersand.count({ where: { vorlageCode: PROTOKOLL_WARNUNG, erstelltAm: { gte: beginn } } });
    const zeileVorApiAbbruch = await prisma.mailKonfiguration.findUnique({ where: { id: 1 } });
    let apiAbbruch: unknown = null;
    await aendereMailversand({ ...NEU_C, absenderName: "Nie gespeichert" }, akteur, undefined, { pruefe: geht, lese: wirft }).catch(
      (fehler: unknown) => {
        apiAbbruch = fehler;
      },
    );
    const zeileNachApiAbbruch = await prisma.mailKonfiguration.findUnique({ where: { id: 1 } });
    pruefe(
      "Ändern bei unlesbarem bisherigem Stand: Abbruch ohne Audit, ohne Warnung, ohne Speichern",
      apiAbbruch instanceof Error &&
        apiAbbruch.message.includes("nichts gespeichert") &&
        (apiAbbruch.cause as { code?: string } | undefined)?.code === "P1001" &&
        (await auditSeitBeginn()).length === auditVorAbbruch &&
        (await prisma.emailVersand.count({ where: { vorlageCode: PROTOKOLL_WARNUNG, erstelltAm: { gte: beginn } } })) === warnungenVorAbbruch &&
        zeileNachApiAbbruch?.absenderName === zeileVorApiAbbruch?.absenderName &&
        zeileNachApiAbbruch?.aktualisiertAm.getTime() === zeileVorApiAbbruch?.aktualisiertAm.getTime(),
      String(apiAbbruch),
    );

    console.log("\n8. Prüfen ohne Speichern, gescheitertes Speichern");
    const zeileVorPruefen = await prisma.mailKonfiguration.findUnique({ where: { id: 1 } });
    const auditVorPruefen = (await auditSeitBeginn()).length;
    const falsch = await pruefeMailversand({ ...EINGABE, port: 5432 }, akteur, undefined, { pruefe: geht });
    pruefe(
      "ungültige Eingabe: Fehler am Feld, kein Audit",
      !falsch.ok && falsch.art === "EINGABE" && "port" in falsch.fehler && (await auditSeitBeginn()).length === auditVorPruefen,
    );
    let fremdGeprueft = false;
    const auditVorFremd = (await auditSeitBeginn()).length;
    const fremd = await pruefeMailversand({ ...EINGABE, host: "smtp.anders.example", passwort: "" }, akteur, undefined, {
      pruefe: async () => {
        fremdGeprueft = true;
        return { ok: true };
      },
    });
    pruefe(
      "Prüfen mit leerem Passwort an einen anderen Server: „neu eingeben“, keine Verbindung, kein Audit",
      !fremd.ok &&
        fremd.art === "EINGABE" &&
        fremd.fehler.passwort === PASSWORT_NEU_EINGEBEN &&
        !fremdGeprueft &&
        (await auditSeitBeginn()).length === auditVorFremd,
      fremd,
    );
    const gleicherServer = { host: zeileVorPruefen?.host ?? "", port: zeileVorPruefen?.port ?? 0 };
    let mitPasswort: string | null = null;
    const abgelehnt = await pruefeMailversand({ ...EINGABE, ...gleicherServer, passwort: "" }, akteur, undefined, {
      pruefe: async (zugang) => {
        mitPasswort = zugang.passwort;
        return { ok: false, code: "EAUTH", meldung: "Benutzer oder Passwort abgelehnt.", antwort: "535 5.7.8" };
      },
    });
    const zeileNachPruefen = await prisma.mailKonfiguration.findUnique({ where: { id: 1 } });
    const pruefAudit = (await auditSeitBeginn()).filter((e) => e.aktion === "MAIL_KONFIGURATION_GEPRUEFT").at(-1);
    pruefe(
      "Prüfen: leeres Passwort heißt beim selben Server „das gespeicherte“, Ergebnis mit Erklärung, nichts gespeichert",
      abgelehnt.ok &&
        !abgelehnt.verbunden &&
        abgelehnt.erklaerung.code === "EAUTH" &&
        mitPasswort === PASSWORT &&
        zeileNachPruefen?.host === zeileVorPruefen?.host &&
        zeileNachPruefen?.aktualisiertAm.getTime() === zeileVorPruefen?.aktualisiertAm.getTime(),
    );
    pruefe(
      "Prüfen steht im Audit (GEPRUEFT, Anlass, Ergebnis-Code), ohne Passwort",
      (pruefAudit?.nachher as { anlass?: string; ergebnis?: string; smtp?: { host?: string } } | null)?.anlass === "PRUEFEN" &&
        (pruefAudit?.nachher as { ergebnis?: string }).ergebnis === "EAUTH" &&
        (pruefAudit?.nachher as { smtp?: { host?: string } }).smtp?.host === gleicherServer.host &&
        !JSON.stringify(pruefAudit).includes(PASSWORT),
      pruefAudit?.nachher,
    );
    const nichtGespeichert = await aendereMailversand({ ...EINGABE, host: "smtp.fremd.example" }, akteur, undefined, {
      pruefe: async () => ({ ok: false, code: "ETIMEDOUT", meldung: "x", antwort: null }),
    });
    const speicherAudit = (await auditSeitBeginn()).filter((e) => e.aktion === "MAIL_KONFIGURATION_GEPRUEFT").at(-1);
    pruefe(
      "gescheitertes Speichern: nichts geändert, keine Warnung, aber als Prüfung im Audit",
      !nichtGespeichert.ok &&
        nichtGespeichert.art === "VERBINDUNG" &&
        (await prisma.mailKonfiguration.findUnique({ where: { id: 1 } }))?.host === zeileVorPruefen?.host &&
        (speicherAudit?.nachher as { anlass?: string; ergebnis?: string } | null)?.anlass === "SPEICHERN" &&
        (speicherAudit?.nachher as { ergebnis?: string }).ergebnis === "ETIMEDOUT",
    );

    console.log("\n9. Testmail nur an die eigene Adresse");
    c.befehle.splice(0);
    const testUeberC = (await mitLog("warn", () => sendeTestmail(akteur))).ergebnis;
    pruefe(
      "Zugang ohne TLS: Testmail scheitert mit Erklärung (ETLS), ohne Passwort, nichts verschickt",
      !testUeberC.ok &&
        testUeberC.art === "VERSAND" &&
        testUeberC.erklaerung.code === "ETLS" &&
        !JSON.stringify(testUeberC).includes(PASSWORT) &&
        c.mails.length === 0 &&
        !c.befehle.some((z) => /^(AUTH|MAIL)\b/i.test(z)),
      testUeberC,
    );
    await prisma.mailKonfiguration.deleteMany({});
    vergissMailKonfiguration();
    a.mails.splice(0);
    const ueberA2 = await sendeTestmail(akteur);
    const testProtokoll = await prisma.emailVersand.findFirst({
      where: { vorlageCode: PROTOKOLL_TESTMAIL, status: "GESENDET", erstelltAm: { gte: beginn } },
    });
    pruefe(
      "über die .env (Server A): genau eine Mail, nur an die eigene Adresse, protokolliert",
      ueberA2.ok &&
        ueberA2.an === TESTPERSONEN.admin &&
        a.mails.length === 1 &&
        JSON.stringify(a.mails[0].an) === JSON.stringify([TESTPERSONEN.admin]) &&
        testProtokoll?.personId === admin.id,
      { ueberA2, an: a.mails.map((m) => m.an) },
    );
    setzeUmgebung({});
    const ohneZugang = await sendeTestmail(akteur);
    pruefe("ohne Zugang: „nicht eingerichtet“", !ohneZugang.ok && ohneZugang.art === "NICHT_EINGERICHTET");

    console.log("\n10. Drossel");
    await prisma.rateLimit.deleteMany({ where: { schluessel: { in: drosselSchluessel } } });
    await prisma.rateLimit.createMany({ data: Array.from({ length: TESTMAILS_JE_STUNDE }, () => ({ schluessel: drosselSchluessel[1] })) });
    setzeUmgebung({ SMTP_HOST: "127.0.0.1", SMTP_PORT: String(a.port), MAIL_ABSENDER_ADRESSE: "env-a@example.org" });
    a.mails.splice(0);
    const zuVieleTestmails = await sendeTestmail(akteur);
    pruefe(
      `nach ${TESTMAILS_JE_STUNDE} Testmails in der Stunde: gedrosselt, nichts verschickt`,
      !zuVieleTestmails.ok && zuVieleTestmails.art === "GEDROSSELT" && a.mails.length === 0,
    );
    await prisma.rateLimit.createMany({ data: Array.from({ length: PRUEFUNGEN_JE_STUNDE }, () => ({ schluessel: drosselSchluessel[0] })) });
    let geprueftTrotzDrossel = false;
    const zuVielePruefungen = await pruefeMailversand(EINGABE, akteur, undefined, {
      pruefe: async () => {
        geprueftTrotzDrossel = true;
        return { ok: true };
      },
    });
    const zuVieleAenderungen = await aendereMailversand(EINGABE, akteur, undefined, {
      pruefe: async () => {
        geprueftTrotzDrossel = true;
        return { ok: true };
      },
    });
    pruefe(
      `nach ${PRUEFUNGEN_JE_STUNDE} Prüfungen in der Stunde: Prüfen und Speichern gedrosselt, keine Verbindung, nichts gespeichert`,
      !zuVielePruefungen.ok &&
        zuVielePruefungen.art === "GEDROSSELT" &&
        !zuVieleAenderungen.ok &&
        zuVieleAenderungen.art === "GEDROSSELT" &&
        !geprueftTrotzDrossel &&
        (await prisma.mailKonfiguration.count()) === 0,
    );
    await prisma.rateLimit.deleteMany({ where: { schluessel: { in: drosselSchluessel } } });

    console.log("\n11. Übersicht (GET) ohne Passwort");
    await aendereMailversand(EINGABE, akteur, undefined, { pruefe: geht });
    const zeileUebersicht = await prisma.mailKonfiguration.findUnique({ where: { id: 1 } });
    const uebersicht = await mailversandUebersicht();
    const uebersichtText = JSON.stringify(uebersicht);
    pruefe(
      "Übersicht: gespeicherte Werte, wer zuletzt geändert hat, passwortGesetzt — weder Passwort noch Geheimtext",
      uebersicht.gespeichert?.passwortGesetzt === true &&
        uebersicht.gespeichert.host === "smtp.example.org" &&
        uebersicht.gespeichert.aktualisiertVon === "Prüf Mailversand" &&
        uebersicht.aktiv.smtp?.quelle === "OBERFLAECHE" &&
        !uebersichtText.includes(PASSWORT) &&
        !!zeileUebersicht?.passwortVerschluesselt &&
        !uebersichtText.includes(zeileUebersicht.passwortVerschluesselt) &&
        !("passwortVerschluesselt" in (uebersicht.gespeichert as object)),
      uebersicht.gespeichert,
    );
    pruefe(
      "Übersicht: letzter erfolgreicher Versand und Fehlversände der letzten 7 Tage",
      uebersicht.versand.letzterErfolgAm instanceof Date && uebersicht.versand.fehlerLetzte7Tage >= 1,
      uebersicht.versand,
    );

    console.log("\n12. P4: erster Admin per Skript (Ablauf mit vorbereiteten Antworten)");
    const AP = ADMIN_SKRIPT_PERSONEN;
    await prisma.person.deleteMany({ where: { email: { in: Object.values(AP) } } });
    const PW_NEU = "Ein Satz als Admin-Passwort 1";
    const auditZu = async (personId: string) =>
      prisma.auditLog.findMany({ where: { objektId: personId, erstelltAm: { gte: beginn } }, orderBy: { erstelltAm: "asc" } });

    const lauf1 = konsoleMit([AP.neu, "Erika", "Mustermann", PW_NEU, PW_NEU]);
    const ausgang1 = await adminAnlegenAblauf(lauf1.konsole, "https://portal.example.org/");
    const neu1 = await prisma.person.findUnique({
      where: { email: AP.neu },
      include: { rollen: true, statusWechsel: true },
    });
    pruefe(
      "neues Konto: AKTIV, nur Rolle ADMIN, Passwort stimmt, Statusverlauf mit Systemgrund, Anmeldeadresse genannt",
      ausgang1 === 0 &&
        neu1?.statusCode === "AKTIV" &&
        neu1.rollen.map((r) => r.rolleCode).join() === "ADMIN" &&
        (await passwortStimmt(PW_NEU, neu1.passwortHash)) &&
        neu1.passwortGeaendertAm instanceof Date &&
        neu1.statusWechsel.length === 1 &&
        neu1.statusWechsel[0].vonCode === null &&
        neu1.statusWechsel[0].grund === SYSTEM_GRUND.ADMIN_SKRIPT &&
        lauf1.ausgabe.some((z) => z.includes("https://portal.example.org/anmelden/passwort")),
      { ausgang1, neu1: neu1 && { status: neu1.statusCode, rollen: neu1.rollen.map((r) => r.rolleCode) }, ausgabe: lauf1.ausgabe },
    );
    pruefe(
      "neues Konto: Passwort nur verdeckt gefragt (zweimal), Adresse und Namen sichtbar; das Passwort steht nirgends in der Ausgabe",
      lauf1.fragen.filter((f) => f.verdeckt).length === 2 &&
        lauf1.fragen.filter((f) => !f.verdeckt).length === 3 &&
        !lauf1.ausgabe.join("\n").includes(PW_NEU),
      lauf1.fragen,
    );
    const audit1 = neu1 ? await auditZu(neu1.id) : [];
    pruefe(
      "neues Konto: Audit PERSON_ANGELEGT und PASSWORT_GESETZT, Quelle SYSTEM, ohne Akteur, ohne Passwort und Hash",
      audit1.map((a) => a.aktion).join() === "PERSON_ANGELEGT,PASSWORT_GESETZT" &&
        audit1.every((a) => a.quelle === "SYSTEM" && a.akteurId === null) &&
        !JSON.stringify(audit1).includes(PW_NEU) &&
        !!neu1?.passwortHash &&
        !JSON.stringify(audit1).includes(neu1.passwortHash),
      audit1.map((a) => [a.aktion, a.quelle, a.akteurId]),
    );
    pruefe(
      "vorhandene Admin-Konten: das neue steht in der Liste",
      (await vorhandeneAdmins()).some((a) => a.email === AP.neu && a.kommtHinein),
    );

    const lauf2 = konsoleMit([
      "keine adresse",
      AP.versuche,
      "",
      "Max",
      "Muster",
      "kurz",
      PW_NEU,
      "anders als vorher eingegeben",
      PW_NEU,
      PW_NEU,
    ]);
    const ausgang2 = await adminAnlegenAblauf(lauf2.konsole, undefined);
    pruefe(
      "ungültige Adresse, leerer Vorname, zu kurzes und abweichend wiederholtes Passwort: jeweils neu gefragt, dann angelegt",
      ausgang2 === 0 &&
        lauf2.unbenutzt() === 0 &&
        (await prisma.person.count({ where: { email: AP.versuche } })) === 1 &&
        lauf2.ausgabe.some((z) => z.includes("gültige E-Mail-Adresse")) &&
        lauf2.ausgabe.some((z) => z.includes("mindestens")) &&
        lauf2.ausgabe.some((z) => z.includes("stimmen nicht überein")) &&
        lauf2.ausgabe.some((z) => z.includes("\nAnmelden unter /anmelden/passwort mit dieser Adresse")),
      lauf2.ausgabe,
    );
    await prisma.person.deleteMany({ where: { email: AP.versuche } });
    const lauf3 = konsoleMit([AP.versuche, "Max", "Muster", "kurz", "kürzer", "zu kurz"]);
    const ausgang3 = await adminAnlegenAblauf(lauf3.konsole, undefined);
    const lauf3b = konsoleMit([AP.versuche, "Max"]);
    const ausgang3b = await adminAnlegenAblauf(lauf3b.konsole, undefined);
    pruefe(
      "dreimal ein ungültiges Passwort oder Ende der Eingabe: Abbruch mit 1, kein Konto",
      ausgang3 === 1 &&
        ausgang3b === 1 &&
        lauf3b.ausgabe.some((z) => z.includes("Eingabe beendet")) &&
        (await prisma.person.count({ where: { email: AP.versuche } })) === 0,
      { ausgang3, ausgang3b },
    );

    const bestand = await prisma.person.create({
      data: { vorname: "Dora", nachname: "Dozentin", email: AP.bestand, statusCode: "AKTIV" },
    });
    await prisma.personRolle.create({ data: { personId: bestand.id, rolleCode: "DOZENT" } });
    const lauf4 = konsoleMit([AP.bestand, "n"]);
    const ausgang4 = await adminAnlegenAblauf(lauf4.konsole, undefined);
    const nachNein = await prisma.person.findUnique({ where: { id: bestand.id }, include: { rollen: true } });
    pruefe(
      "vorhandene Person, Antwort „n“: Rückfrage nennt Name und Rollen, kein Passwort gefragt, nichts geändert",
      ausgang4 === 1 &&
        lauf4.ausgabe.some((z) => z.includes("Dora Dozentin") && z.includes("DOZENT")) &&
        lauf4.ausgabe.some((z) => z.includes("bekommt die Rolle ADMIN")) &&
        lauf4.fragen.every((f) => !f.verdeckt) &&
        nachNein?.passwortHash === null &&
        nachNein.rollen.map((r) => r.rolleCode).join() === "DOZENT" &&
        (await auditZu(bestand.id)).length === 0,
      lauf4.ausgabe,
    );
    const lauf5 = konsoleMit([AP.bestand, "j", PW_NEU, PW_NEU]);
    const ausgang5 = await adminAnlegenAblauf(lauf5.konsole, undefined);
    const nachJa = await prisma.person.findUnique({ where: { id: bestand.id }, include: { rollen: true } });
    const audit5 = await auditZu(bestand.id);
    pruefe(
      "vorhandene Person, Antwort „j“: ADMIN dazu, DOZENT bleibt, Passwort gesetzt; Audit ROLLEN_GEAENDERT und PASSWORT_GESETZT",
      ausgang5 === 0 &&
        nachJa?.rollen.map((r) => r.rolleCode).sort().join() === "ADMIN,DOZENT" &&
        (await passwortStimmt(PW_NEU, nachJa.passwortHash)) &&
        nachJa.passwortGeaendertAm instanceof Date &&
        nachJa.statusCode === "AKTIV" &&
        audit5.map((a) => a.aktion).join() === "ROLLEN_GEAENDERT,PASSWORT_GESETZT" &&
        JSON.stringify(audit5[0]?.vorher) === JSON.stringify({ rollen: ["DOZENT"] }),
      audit5.map((a) => [a.aktion, a.vorher, a.nachher]),
    );
    const PW_ZWEI = "Ein anderer Satz als Passwort 2";
    const lauf6 = konsoleMit([AP.bestand, "ja", PW_ZWEI, PW_ZWEI]);
    const ausgang6 = await adminAnlegenAblauf(lauf6.konsole, undefined);
    const nachErsetzen = await prisma.person.findUnique({ where: { id: bestand.id } });
    const audit6 = await auditZu(bestand.id);
    pruefe(
      "schon Admin mit Passwort: Rückfrage sagt „ersetzt“, altes Passwort gilt nicht mehr, Audit PASSWORT_GEAENDERT ohne neue Rollenzeile",
      ausgang6 === 0 &&
        lauf6.ausgabe.some((z) => z.includes("schon Administrator")) &&
        lauf6.ausgabe.some((z) => z.includes("bisheriges Passwort wird ersetzt")) &&
        (await passwortStimmt(PW_ZWEI, nachErsetzen?.passwortHash ?? null)) &&
        !(await passwortStimmt(PW_NEU, nachErsetzen?.passwortHash ?? null)) &&
        audit6.map((a) => a.aktion).join() === "ROLLEN_GEAENDERT,PASSWORT_GESETZT,PASSWORT_GEAENDERT",
      audit6.map((a) => a.aktion),
    );

    const hashVorher = nachErsetzen?.passwortHash ?? null;
    const wettlauf = await machePersonZumAdmin(AP.bestand, { statusCode: "AKTIV", hatPasswort: false }, "scrypt$x");
    const doppelt = await legeAdminAn({ email: AP.bestand, vorname: "X", nachname: "Y" }, "scrypt$x");
    pruefe(
      "Wettlauf: geänderte Person seit der Rückfrage oder inzwischen belegte Adresse: nichts geschrieben, kein Audit",
      !wettlauf.ok &&
        !doppelt.ok &&
        (await prisma.person.findUnique({ where: { id: bestand.id } }))?.passwortHash === hashVorher &&
        (await auditZu(bestand.id)).length === audit6.length,
      { wettlauf, doppelt },
    );

    await prisma.person.create({
      data: { vorname: "Anonym", nachname: "Anonym", email: AP.anonym, statusCode: "ANONYMISIERT" },
    });
    await prisma.person.create({
      data: { vorname: "Ende", nachname: "Person", email: AP.ende, statusCode: "VERSTORBEN" },
    });
    const lauf7 = konsoleMit([AP.anonym, "j", PW_NEU, PW_NEU]);
    const ausgang7 = await adminAnlegenAblauf(lauf7.konsole, undefined);
    const lauf8 = konsoleMit([AP.ende, "j", PW_NEU, PW_NEU]);
    const ausgang8 = await adminAnlegenAblauf(lauf8.konsole, undefined);
    pruefe(
      "anonymisierte Person oder Endzustand: abgelehnt, ohne Rückfrage und ohne Passwort; keine Rolle, kein Passwort",
      ausgang7 === 1 &&
        ausgang8 === 1 &&
        lauf7.unbenutzt() === 3 &&
        lauf8.unbenutzt() === 3 &&
        lauf7.ausgabe.some((z) => z.includes("anonymisierte Person")) &&
        lauf8.ausgabe.some((z) => z.includes("Aus diesem Status")) &&
        (await prisma.personRolle.count({ where: { person: { email: { in: [AP.anonym, AP.ende] } } } })) === 0 &&
        (await prisma.person.count({ where: { email: { in: [AP.anonym, AP.ende] }, passwortHash: { not: null } } })) === 0,
      { a: lauf7.ausgabe, e: lauf8.ausgabe },
    );

    // Die Sperre im Schreiben selbst, nicht nur in der Entscheidung davor: auch
    // ein direkter Aufruf mit dem (unveränderten) Endzustand schreibt nichts.
    const direkt = await machePersonZumAdmin(AP.ende, { statusCode: "VERSTORBEN", hatPasswort: false }, "scrypt$x");
    pruefe(
      "Endzustand auch beim direkten Schreiben gesperrt: kein Passwort, keine Rolle, kein Audit",
      !direkt.ok &&
        (await prisma.person.count({ where: { email: AP.ende, passwortHash: { not: null } } })) === 0 &&
        (await prisma.personRolle.count({ where: { person: { email: AP.ende } } })) === 0 &&
        (await prisma.auditLog.count({
          where: { objektTyp: "Person", objektId: (await prisma.person.findUniqueOrThrow({ where: { email: AP.ende } })).id },
        })) === 0,
      direkt,
    );
  } finally {
    for (const attrappe of attrappen) await attrappe.schliesse();
    await prisma.mailKonfiguration.deleteMany({});
    if (vorher) await prisma.mailKonfiguration.create({ data: vorher });
    await prisma.emailVersand.deleteMany({ where: { betreff: { startsWith: BETREFF } } });
    // P2: Warnungen, Testmails und die Ausfallzeilen des Verteilers aus diesem Lauf.
    await prisma.emailVersand.deleteMany({
      where: {
        erstelltAm: { gte: beginn },
        OR: [
          { vorlageCode: { in: [PROTOKOLL_WARNUNG, PROTOKOLL_TESTMAIL] } },
          { empfaenger: "(kein Empfänger)", betreff: { startsWith: "Sicherheitshinweis: Der E-Mail-Versand" } },
        ],
      },
    });
    if (adminId) {
      await prisma.rateLimit.deleteMany({ where: { schluessel: { in: [`MAIL_PRUEFUNG:${adminId}`, `MAIL_TESTMAIL:${adminId}`] } } });
    }
    await prisma.personRolle.deleteMany({ where: { person: { email: { in: Object.values(TESTPERSONEN) } } } });
    await prisma.person.deleteMany({ where: { email: { in: [TESTPERSONEN.schulleitung, TESTPERSONEN.ruhend] } } });
    // Der Akteur steht im Audit und bleibt: ohne Rollen, ohne Automatik-Mails.
    await prisma.person.updateMany({ where: { email: TESTPERSONEN.admin }, data: { statusCode: "ABSOLVENT" } });
    // P4: Diese Personen stehen im Audit nur als Objekt; Rollen und Statusverlauf gehen per Cascade mit.
    await prisma.person.deleteMany({ where: { email: { in: Object.values(ADMIN_SKRIPT_PERSONEN) } } });
    for (const name of MAIL_VARIABLEN) {
      if (umgebungVorher[name] === undefined) delete process.env[name];
      else process.env[name] = umgebungVorher[name];
    }
    vergissMailKonfiguration();
    await prisma.$disconnect();
  }

  // Soll-Zahl wie in den übrigen Prüfskripten. Beim Ergänzen anheben.
  const ERWARTET = 87;
  // vorgegriffen, damit sich die Prüfung selbst mitzählt.
  const gelaufen = geprueft + 1;
  pruefe(`alle ${ERWARTET} Prüfungen sind gelaufen`, gelaufen === ERWARTET, gelaufen);

  console.log(`\n${geprueft} Prüfungen, ${fehlgeschlagen} fehlgeschlagen.`);
  process.exit(fehlgeschlagen > 0 ? 1 : 0);
}

main().catch((fehler) => {
  console.error("Abbruch:", fehler);
  process.exit(1);
});
