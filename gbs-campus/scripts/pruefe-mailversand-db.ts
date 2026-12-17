/**
 * Gegenprobe für den Mailversand aus den Einstellungen — mit Datenbank
 * (11_SPEC-Mailversand-Einstellungen.md, Phase P1).
 * Aufruf: npx tsx scripts/pruefe-mailversand-db.ts  (braucht die Datenbank)
 *
 * **Dieses Skript schreibt in die Datenbank.** Es legt die Zeile in
 * `mail_konfiguration` an, verbiegt sie absichtlich und löscht sie am Ende; dazu
 * Testzeilen in `email_versand`. Deshalb läuft es nur gegen eine örtliche
 * Datenbank (siehe `pruefeDatenbank`), und die Wiederherstellung steht in einem
 * `finally`. Mails gehen nur an einen Schein-Mailserver auf 127.0.0.1.
 */

import { createCipheriv, randomBytes } from "crypto";
import { prisma } from "../src/lib/db";
import { entschluesseln } from "../src/lib/encryption";
import type { SmtpZugang } from "../src/lib/mail-konfiguration";
import {
  dmsAdresse,
  ladeMailKonfiguration,
  smtpKonfiguriert,
  speichereMailKonfiguration,
  vergissMailKonfiguration,
  ZWISCHENSPEICHER_MS,
} from "../src/lib/mail-konfiguration-io";
import { sendeMail } from "../src/lib/mailer";
import { starteSmtpAttrappe } from "./smtp-attrappe";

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
};

/** Verschlüsselt wie src/lib/encryption.ts, aber mit einem fremden Schlüssel. */
function mitFremdemSchluessel(klartext: string): string {
  const iv = randomBytes(16);
  const cipher = createCipheriv("aes-256-gcm", randomBytes(32), iv);
  const daten = Buffer.concat([cipher.update(klartext, "utf8"), cipher.final()]);
  return [iv.toString("base64"), cipher.getAuthTag().toString("base64"), daten.toString("base64")].join(":");
}

/** Fängt console.warn/console.info ab, solange `fn` läuft. */
async function mitLog<T>(art: "warn" | "info", fn: () => Promise<T>): Promise<{ ergebnis: T; zeilen: string[] }> {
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
    const unveraendert = await speichereMailKonfiguration({ ...EINGABE, passwort: "", host: "smtp2.example.org" }, AKTEUR, {
      pruefe: async (zugang) => {
        geprueftMit = zugang;
        return { ok: true };
      },
    });
    const zeile2 = await prisma.mailKonfiguration.findUnique({ where: { id: 1 } });
    pruefe(
      "leeres Passwort: geprüft und gespeichert mit dem bisherigen",
      unveraendert.ok &&
        (geprueftMit as SmtpZugang | null)?.passwort === PASSWORT &&
        zeile2?.host === "smtp2.example.org" &&
        entschluesseln(zeile2.passwortVerschluesselt ?? "") === PASSWORT,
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
  } finally {
    for (const attrappe of attrappen) await attrappe.schliesse();
    await prisma.mailKonfiguration.deleteMany({});
    if (vorher) await prisma.mailKonfiguration.create({ data: vorher });
    await prisma.emailVersand.deleteMany({ where: { betreff: { startsWith: BETREFF } } });
    for (const name of MAIL_VARIABLEN) {
      if (umgebungVorher[name] === undefined) delete process.env[name];
      else process.env[name] = umgebungVorher[name];
    }
    vergissMailKonfiguration();
    await prisma.$disconnect();
  }

  // Soll-Zahl wie in den übrigen Prüfskripten. Beim Ergänzen anheben.
  const ERWARTET = 30;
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
