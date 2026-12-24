/**
 * GBS Campus — Mailversand: Regeln ohne Datenbank
 *
 * 11_SPEC-Mailversand-Einstellungen.md (freigegeben am 17.12.2026). Der
 * SMTP-Zugang kommt aus zwei Quellen:
 *
 *  - aus den Einstellungen (Tabelle `mail_konfiguration`, vom Administrator
 *    gepflegt) — sie gilt, sobald es sie gibt (E-25);
 *  - sonst wie bisher aus der `.env` (SMTP_HOST, MAIL_ABSENDER_ADRESSE, ...).
 *
 * Hier steht nur, was sich ohne Datenbank und ohne Netz entscheiden lässt: die
 * Prüfung der Eingabe, der Vorrang der Quellen, die Optionen für nodemailer
 * und die Erklärung von Fehlercodes. Lesen, Zwischenspeichern, Entschlüsseln,
 * Prüfen der Verbindung und Speichern stehen in `mail-konfiguration-io.ts`.
 *
 * Bewusst ohne zod und ohne Node-Module: Die Oberfläche soll Konstanten und
 * Prüfregeln aus derselben Quelle nehmen können, ohne dass sie ins
 * Browser-Bundle etwas mitzieht (wie bei `leistung-schema.ts`).
 *
 * Das Passwort steht in `SmtpZugang` im Klartext, weil nodemailer es so
 * braucht. Ein `SmtpZugang` geht deshalb nie in ein Log, eine API-Antwort oder
 * das Audit.
 */

import type SMTPPool from "nodemailer/lib/smtp-pool";
import type SMTPTransport from "nodemailer/lib/smtp-transport";

// -----------------------------------------------------------------------------
// Grundwerte
// -----------------------------------------------------------------------------

/**
 * Nur die üblichen SMTP-Ports. Ohne diese Grenze ließe sich über „Verbindung
 * prüfen“ jeder interne Dienst abtasten (etwa `db:5432`). Die Datenbank hält
 * dieselbe Liste als CHECK (Migration 20261217100000_mail_konfiguration).
 */
export const ERLAUBTE_PORTS = [25, 465, 587, 2525] as const;

export const MAIL_VERSCHLUESSELUNGEN = ["STARTTLS", "TLS"] as const;
export type MailVerschluesselungWert = (typeof MAIL_VERSCHLUESSELUNGEN)[number];

/** Woher der gültige Wert kommt. */
export type MailQuelle = "OBERFLAECHE" | "ENV";

/** Gleiches Muster wie in Benutzerverwaltung und Zugangshilfe. */
const EMAIL_MUSTER = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const EMAIL_MAX_LAENGE = 120;

/** Host-Name oder IPv4-Adresse, ohne Schema, Port oder Pfad. */
const HOST_MUSTER = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;
const HOST_MAX_LAENGE = 253;

const BENUTZER_MAX_LAENGE = 254;
const PASSWORT_MAX_LAENGE = 512;
const ABSENDERNAME_MAX_LAENGE = 100;

/** Zeilenumbrüche und andere Steuerzeichen — etwa ein mitkopierter Umbruch am Ende eines Passworts. */
const STEUERZEICHEN = /[\u0000-\u001f\u007f]/;

// -----------------------------------------------------------------------------
// Eingabe aus der Oberfläche
// -----------------------------------------------------------------------------

/** Die geprüften Werte des Formulars. `passwort: null` heißt „unverändert lassen“. */
export type MailEingabe = {
  host: string;
  port: number;
  verschluesselung: MailVerschluesselungWert;
  benutzer: string | null;
  passwort: string | null;
  absenderName: string;
  absenderAdresse: string;
  antwortAn: string | null;
  dmsEmail: string | null;
  fibuEmail: string | null;
};

export type MailEingabeFeld = keyof MailEingabe;

export type MailEingabeErgebnis =
  | { ok: true; werte: MailEingabe }
  | { ok: false; fehler: Partial<Record<MailEingabeFeld | "allgemein", string>> };

const FELDER: readonly MailEingabeFeld[] = [
  "host",
  "port",
  "verschluesselung",
  "benutzer",
  "passwort",
  "absenderName",
  "absenderAdresse",
  "antwortAn",
  "dmsEmail",
  "fibuEmail",
];

function istErlaubterPort(port: number): boolean {
  return (ERLAUBTE_PORTS as readonly number[]).includes(port);
}

function istVerschluesselung(wert: unknown): wert is MailVerschluesselungWert {
  return typeof wert === "string" && (MAIL_VERSCHLUESSELUNGEN as readonly string[]).includes(wert);
}

/** Prüft eine Adresse. Liefert das Problem oder null. */
function adressProblem(wert: string): string | null {
  if (wert.length > EMAIL_MAX_LAENGE) return `ist zu lang (höchstens ${EMAIL_MAX_LAENGE} Zeichen).`;
  if (!EMAIL_MUSTER.test(wert)) return "ist keine gültige E-Mail-Adresse.";
  return null;
}

/** Leere Zeichenketten und fehlende Werte gelten als „nicht angegeben“. */
function alsOptionalerText(wert: unknown): string | null | undefined {
  if (wert === undefined || wert === null) return null;
  if (typeof wert !== "string") return undefined; // falscher Typ
  const getrimmt = wert.trim();
  return getrimmt === "" ? null : getrimmt;
}

/**
 * Prüft die Eingabe aus dem Formular (bzw. dem Rumpf der API).
 *
 * Unbekannte Felder werden abgewiesen statt still verworfen — eine Anfrage, die
 * mehr schickt, als es gibt, ist ein Programmierfehler oder ein Versuch.
 *
 * Das Passwort wird nicht getrimmt (Leerzeichen können dazugehören), aber
 * Steuerzeichen werden abgewiesen: Ein beim Einfügen mitkopierter Zeilenumbruch
 * ergäbe sonst ein Passwort, das der Server ablehnt, ohne dass man den Grund
 * sieht. Ein leeres Passwort heißt „unverändert“ — ob dann eins gespeichert ist,
 * prüft das Speichern.
 */
export function pruefeMailEingabe(roh: unknown): MailEingabeErgebnis {
  if (roh === null || typeof roh !== "object" || Array.isArray(roh)) {
    return { ok: false, fehler: { allgemein: "Die Anfrage enthält keine Werte." } };
  }
  const daten = roh as Record<string, unknown>;
  const fehler: Partial<Record<MailEingabeFeld | "allgemein", string>> = {};

  const unbekannt = Object.keys(daten).filter((k) => !(FELDER as readonly string[]).includes(k));
  if (unbekannt.length > 0) fehler.allgemein = `Unbekannte Felder: ${unbekannt.join(", ")}.`;

  // Server
  let host = "";
  if (typeof daten.host !== "string" || daten.host.trim() === "") {
    fehler.host = "Bitte den Server angeben.";
  } else {
    host = daten.host.trim().toLowerCase();
    if (host.length > HOST_MAX_LAENGE || !HOST_MUSTER.test(host)) {
      fehler.host = "Bitte nur den Namen des Servers angeben, etwa smtp.example.org — ohne https://, Port oder Pfad.";
    }
  }

  // Port
  const port = daten.port;
  if (typeof port !== "number" || !Number.isInteger(port) || !istErlaubterPort(port)) {
    fehler.port = `Erlaubt sind die Ports ${ERLAUBTE_PORTS.join(", ")}.`;
  }

  // Verschlüsselung — eine Option „unverschlüsselt“ gibt es nicht.
  if (!istVerschluesselung(daten.verschluesselung)) {
    fehler.verschluesselung = "Bitte STARTTLS oder SSL/TLS wählen.";
  }

  // Benutzer
  const benutzer = alsOptionalerText(daten.benutzer);
  if (benutzer === undefined) fehler.benutzer = "Ungültiger Wert.";
  else if (benutzer && (benutzer.length > BENUTZER_MAX_LAENGE || STEUERZEICHEN.test(benutzer))) {
    fehler.benutzer = `Der Benutzer ist zu lang oder enthält Steuerzeichen (höchstens ${BENUTZER_MAX_LAENGE} Zeichen).`;
  }

  // Passwort
  let passwort: string | null = null;
  if (daten.passwort !== undefined && daten.passwort !== null) {
    if (typeof daten.passwort !== "string") fehler.passwort = "Ungültiger Wert.";
    else if (daten.passwort.length > PASSWORT_MAX_LAENGE) {
      fehler.passwort = `Das Passwort ist zu lang (höchstens ${PASSWORT_MAX_LAENGE} Zeichen).`;
    } else if (STEUERZEICHEN.test(daten.passwort)) {
      fehler.passwort = "Das Passwort enthält einen Zeilenumbruch oder ein anderes Steuerzeichen — beim Einfügen mitkopiert?";
    } else if (daten.passwort !== "") passwort = daten.passwort;
  }

  // Absender
  let absenderName = "";
  if (typeof daten.absenderName !== "string" || daten.absenderName.trim() === "") {
    fehler.absenderName = "Bitte den Namen angeben, der als Absender erscheint.";
  } else {
    absenderName = daten.absenderName.trim();
    if (absenderName.length > ABSENDERNAME_MAX_LAENGE || STEUERZEICHEN.test(absenderName)) {
      fehler.absenderName = `Der Name ist zu lang oder enthält Steuerzeichen (höchstens ${ABSENDERNAME_MAX_LAENGE} Zeichen).`;
    }
  }

  let absenderAdresse = "";
  if (typeof daten.absenderAdresse !== "string" || daten.absenderAdresse.trim() === "") {
    fehler.absenderAdresse = "Bitte die Absenderadresse angeben.";
  } else {
    absenderAdresse = daten.absenderAdresse.trim();
    const problem = adressProblem(absenderAdresse);
    if (problem) fehler.absenderAdresse = `Die Absenderadresse ${problem}`;
  }

  const antwortAn = alsOptionalerText(daten.antwortAn);
  if (antwortAn === undefined) fehler.antwortAn = "Ungültiger Wert.";
  else if (antwortAn) {
    const problem = adressProblem(antwortAn);
    if (problem) fehler.antwortAn = `Die Antwortadresse ${problem}`;
  }

  const dmsEmail = alsOptionalerText(daten.dmsEmail);
  if (dmsEmail === undefined) fehler.dmsEmail = "Ungültiger Wert.";
  else if (dmsEmail) {
    const problem = adressProblem(dmsEmail);
    if (problem) fehler.dmsEmail = `Das DMS-Postfach ${problem}`;
  }

  const fibuEmail = alsOptionalerText(daten.fibuEmail);
  if (fibuEmail === undefined) fehler.fibuEmail = "Ungültiger Wert.";
  else if (fibuEmail) {
    const problem = adressProblem(fibuEmail);
    if (problem) fehler.fibuEmail = `Das Postfach der Finanzbuchhaltung ${problem}`;
  }

  if (Object.keys(fehler).length > 0) return { ok: false, fehler };
  return {
    ok: true,
    werte: {
      host,
      port: port as number,
      verschluesselung: daten.verschluesselung as MailVerschluesselungWert,
      benutzer: benutzer ?? null,
      passwort,
      absenderName,
      absenderAdresse,
      antwortAn: antwortAn ?? null,
      dmsEmail: dmsEmail ?? null,
      fibuEmail: fibuEmail ?? null,
    },
  };
}

/** Feldfehler, wenn das gespeicherte Passwort nicht für die neuen Werte gilt. */
export const PASSWORT_NEU_EINGEBEN = "Server oder Benutzer wurden geändert. Bitte das Passwort dazu neu eingeben.";

/**
 * Darf ein leeres Passwortfeld das gespeicherte Passwort weiterverwenden?
 * Nur, wenn Server und Benutzer gleich bleiben.
 *
 * Sonst ginge das gespeicherte Passwort an einen Server, den gerade jemand
 * eingetragen hat: Wer ein Admin-Konto übernommen hat, trüge seinen eigenen
 * Server ein, ließe das Passwortfeld leer und drückte „Verbindung prüfen“ —
 * der Server bekäme das Passwort bei der Anmeldung, ohne dass es je im
 * Browser stand und ohne dass eine Warnung hinausgeht. Das hebelte „nur
 * schreibbar, nie lesbar“ aus (SPEC 5.6). Port und Verschlüsselung dürfen
 * sich ändern: Es bleibt derselbe Server.
 */
export function gespeichertesPasswortGilt(
  bisher: { host: string; benutzer: string | null } | null,
  neu: { host: string; benutzer: string | null },
): boolean {
  return bisher !== null && bisher.host === neu.host && (bisher.benutzer ?? null) === (neu.benutzer ?? null);
}

// -----------------------------------------------------------------------------
// Vorrang der Quellen (E-25)
// -----------------------------------------------------------------------------

/** Alles, was nodemailer für den Versand braucht — gleich aus welcher Quelle. */
export type SmtpZugang = {
  quelle: MailQuelle;
  host: string;
  port: number;
  /** Von Anfang an TLS (465). */
  secure: boolean;
  /** STARTTLS erzwingen: ohne Verschlüsselung keine Anmeldung, kein Versand. */
  requireTLS: boolean;
  benutzer: string | null;
  passwort: string | null;
  absenderName: string;
  absenderAdresse: string;
  antwortAn: string | null;
};

/** Die gespeicherte Zeile, geprüft und mit entschlüsseltem Passwort. */
export type GespeicherteMailWerte = Omit<MailEingabe, "dmsEmail" | "fibuEmail">;

/** Die beiden Postfächer, an die Belege gehen — unabhängig vom SMTP-Zugang. */
export type GespeichertePostfaecher = Pick<MailEingabe, "dmsEmail" | "fibuEmail">;

/** Die Variablen der `.env`, die den Mailversand betreffen. */
export type MailUmgebung = {
  SMTP_HOST?: string;
  SMTP_PORT?: string;
  SMTP_SECURE?: string;
  SMTP_USER?: string;
  SMTP_PASSWORD?: string;
  MAIL_ABSENDER_NAME?: string;
  MAIL_ABSENDER_ADRESSE?: string;
  MAIL_ANTWORT_AN?: string;
  DMS_EMAIL?: string;
  FIBU_EMAIL?: string;
};

const UMGEBUNG_SCHLUESSEL = [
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
] as const satisfies readonly (keyof MailUmgebung)[];

/** Liest genau die Mail-Variablen aus einer Umgebung wie `process.env`. */
export function mailUmgebung(env: Record<string, string | undefined>): MailUmgebung {
  const werte: MailUmgebung = {};
  for (const schluessel of UMGEBUNG_SCHLUESSEL) werte[schluessel] = env[schluessel];
  return werte;
}

export type AufgeloesteMailKonfiguration = {
  /** null: kein SMTP-Zugang — in der Entwicklung gehen Mails in die Konsole. */
  smtp: SmtpZugang | null;
  dms: { adresse: string; quelle: MailQuelle } | null;
  /** Postfach der Finanzbuchhaltung für genehmigte Honorar-Abrechnungen (E-48). */
  fibu: { adresse: string; quelle: MailQuelle } | null;
  /**
   * Gesetzt, wenn es eine gespeicherte Konfiguration gibt, sie aber nicht gilt
   * (nicht lesbar, ungültig, Passwort nicht zu entschlüsseln). Dann greift der
   * Rückfall, und die Oberfläche soll das sagen.
   */
  stoerung: string | null;
};

/** Zugang aus den Einstellungen. Die Verschlüsselung ist nie abschaltbar. */
export function zugangAusEinstellungen(w: GespeicherteMailWerte): SmtpZugang {
  return {
    quelle: "OBERFLAECHE",
    host: w.host,
    port: w.port,
    secure: w.verschluesselung === "TLS",
    requireTLS: w.verschluesselung === "STARTTLS",
    benutzer: w.benutzer,
    passwort: w.benutzer ? w.passwort : null,
    absenderName: w.absenderName,
    absenderAdresse: w.absenderAdresse,
    antwortAn: w.antwortAn,
  };
}

/**
 * Zugang aus der `.env` — genau das bisherige Verhalten des Mailers, damit kein
 * heute laufender Server bricht: konfiguriert, sobald SMTP_HOST und
 * MAIL_ABSENDER_ADRESSE gesetzt sind; `SMTP_SECURE=true` für Port 465, sonst
 * STARTTLS nur, wenn der Server es anbietet (kein requireTLS).
 */
export function zugangAusUmgebung(env: MailUmgebung, standardAbsenderName: string): SmtpZugang | null {
  if (!env.SMTP_HOST || !env.MAIL_ABSENDER_ADRESSE) return null;
  return {
    quelle: "ENV",
    host: env.SMTP_HOST,
    port: Number(env.SMTP_PORT ?? 587),
    secure: env.SMTP_SECURE === "true",
    requireTLS: false,
    benutzer: env.SMTP_USER ? env.SMTP_USER : null,
    passwort: env.SMTP_USER ? (env.SMTP_PASSWORD ?? null) : null,
    absenderName: env.MAIL_ABSENDER_NAME ?? standardAbsenderName,
    absenderAdresse: env.MAIL_ABSENDER_ADRESSE,
    antwortAn: env.MAIL_ANTWORT_AN || null,
  };
}

/**
 * Entscheidet, was gilt (E-25: Einstellungen vor `.env`).
 *
 * Der SMTP-Zugang kommt als Ganzes aus EINER Quelle — Server aus den
 * Einstellungen und Passwort aus der `.env` ergäben einen Zugang, den niemand
 * so eingetragen hat. Die Postfächer von DMS (E-29) und Finanzbuchhaltung
 * (E-48) fallen dagegen einzeln zurück: Wer den SMTP-Zugang in die Einstellungen
 * holt und das DMS-Feld leer lässt, verliert damit nicht still die Zustellung an
 * das DMS.
 */
export function loeseMailKonfigurationAuf(eingang: {
  gespeichert: GespeicherteMailWerte | null;
  gespeicherteDmsAdresse: string | null;
  gespeicherteFibuAdresse: string | null;
  env: MailUmgebung;
  standardAbsenderName: string;
  stoerung: string | null;
}): AufgeloesteMailKonfiguration {
  const smtp = eingang.gespeichert
    ? zugangAusEinstellungen(eingang.gespeichert)
    : zugangAusUmgebung(eingang.env, eingang.standardAbsenderName);

  return {
    smtp,
    dms: postfach(eingang.gespeicherteDmsAdresse, eingang.env.DMS_EMAIL),
    fibu: postfach(eingang.gespeicherteFibuAdresse, eingang.env.FIBU_EMAIL),
    stoerung: eingang.stoerung,
  };
}

function postfach(gespeichert: string | null, ausUmgebung: string | undefined): { adresse: string; quelle: MailQuelle } | null {
  if (gespeichert) return { adresse: gespeichert, quelle: "OBERFLAECHE" };
  const umgebung = ausUmgebung?.trim();
  return umgebung ? { adresse: umgebung, quelle: "ENV" } : null;
}

/**
 * Prüft eine aus der Datenbank gelesene Zeile mit denselben Regeln wie die
 * Eingabe. Eine Zeile, die per SQL am Formular vorbei geändert wurde, soll nicht
 * gelten — dann greift der Rückfall (Grundsatz der Einstellungen: Eine kaputte
 * Einstellung legt nichts lahm). Das Passwort prüft das Entschlüsseln.
 */
export function pruefeGespeicherteZeile(zeile: {
  host: string;
  port: number;
  verschluesselung: string;
  benutzer: string | null;
  absenderName: string;
  absenderAdresse: string;
  antwortAn: string | null;
  dmsEmail: string | null;
  fibuEmail: string | null;
}):
  | { ok: true; werte: Omit<GespeicherteMailWerte, "passwort">; postfaecher: GespeichertePostfaecher }
  | { ok: false; problem: string } {
  const ergebnis = pruefeMailEingabe({
    host: zeile.host,
    port: zeile.port,
    verschluesselung: zeile.verschluesselung,
    benutzer: zeile.benutzer,
    absenderName: zeile.absenderName,
    absenderAdresse: zeile.absenderAdresse,
    antwortAn: zeile.antwortAn,
    dmsEmail: zeile.dmsEmail,
    fibuEmail: zeile.fibuEmail,
  });
  if (!ergebnis.ok) return { ok: false, problem: Object.keys(ergebnis.fehler).join(", ") };
  const w = ergebnis.werte;
  return {
    ok: true,
    werte: {
      host: w.host,
      port: w.port,
      verschluesselung: w.verschluesselung,
      benutzer: w.benutzer,
      absenderName: w.absenderName,
      absenderAdresse: w.absenderAdresse,
      antwortAn: w.antwortAn,
    },
    postfaecher: { dmsEmail: w.dmsEmail, fibuEmail: w.fibuEmail },
  };
}

// -----------------------------------------------------------------------------
// Optionen für nodemailer
// -----------------------------------------------------------------------------

/**
 * Zeitgrenzen. Ohne sie wartete nodemailer bis zu zwei Minuten — bei
 * /api/auth/anmelden also genau der Login.
 */
export const VERSAND_ZEITGRENZEN = { connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000 };

function gemeinsameOptionen(z: SmtpZugang) {
  return {
    host: z.host,
    port: z.port,
    secure: z.secure,
    ...(z.requireTLS ? { requireTLS: true } : {}),
    auth: z.benutzer ? { user: z.benutzer, pass: z.passwort ?? undefined } : undefined,
  };
}

/** Der Verbindungspool für den Versand: ein Handshake für viele Mails statt einer je Mail. */
export function poolOptionen(z: SmtpZugang): SMTPPool.Options {
  return { ...gemeinsameOptionen(z), pool: true, maxConnections: 3, ...VERSAND_ZEITGRENZEN };
}

/**
 * Mehrere Mails über einen festen Zugang (die Warnung nach E-27 an alle Admins
 * und die Schulleitung): höchstens eine Verbindung zur Zeit, die Mails
 * nacheinander, ohne Fehler mit einer einzigen Anmeldung. Viele Anbieter
 * begrenzen die gleichzeitigen SMTP-Sitzungen je Konto; je Empfänger eine
 * eigene, gleichzeitige Anmeldung ließ dort einzelne Warnungen scheitern. Nach
 * einem Sendefehler baut nodemailer die Verbindung neu auf. Der Aufrufer
 * schließt den Pool danach (`sendeMailsUeber`).
 */
export function stapelOptionen(z: SmtpZugang): SMTPPool.Options {
  return { ...gemeinsameOptionen(z), pool: true, maxConnections: 1, ...VERSAND_ZEITGRENZEN };
}

/**
 * Eine einzelne Verbindung — kein Pool, der offen bliebe. Für „Verbindung prüfen“
 * und für den Versand über einen festen Zugang (`sendeMailUeber` im Mailer).
 */
export function pruefOptionen(z: SmtpZugang, zeitgrenzen = VERSAND_ZEITGRENZEN): SMTPTransport.Options {
  return { ...gemeinsameOptionen(z), ...zeitgrenzen };
}

// -----------------------------------------------------------------------------
// Ziele, die „Verbindung prüfen“ und „Speichern“ nicht ansprechen
// -----------------------------------------------------------------------------

/** Eigener Code für ein gesperrtes Ziel (kein nodemailer-Code). */
export const ZIEL_GESPERRT_CODE = "EZIEL";

/**
 * Adressen, die auf den Server des Portals selbst zeigen: Loopback (127.0.0.0/8,
 * ::1), „diese Maschine“ (0.0.0.0/8, ::) und Link-Local (169.254.0.0/16,
 * fe80::/10, darunter die Metadaten-Adresse vieler Cloud-Server), auch als
 * IPv4 in IPv6 (::ffff:127.0.0.1). Dort läuft kein Mailserver der Schule. Über
 * „Verbindung prüfen“ ließen sich so nur Dienste im eigenen Container abtasten,
 * deren Antwort die Seite anzeigt.
 *
 * Private Netze (10/8, 172.16/12, 192.168/16) bleiben erlaubt: Ein Relay im
 * Schulnetz oder ein Mailserver auf dem Docker-Host (`host.docker.internal`)
 * ist ein üblicher, berechtigter Aufbau.
 *
 * Ohne Node-Module, weil diese Datei auch im Browser läuft.
 */
export function istGesperrteZieladresse(adresse: string): boolean {
  const a = adresse.trim().toLowerCase().replace(/^\[|\]$/g, "").split("%")[0];
  const v4 = ipv4Teile(a);
  if (v4) return gesperrtesIpv4(v4);
  const v6 = ipv6Teile(a);
  if (!v6) return false;
  const vorneNull = (n: number) => v6.slice(0, n).every((t) => t === 0);
  if (vorneNull(8)) return true; // ::
  if (vorneNull(7) && v6[7] === 1) return true; // ::1
  if ((v6[0] & 0xffc0) === 0xfe80) return true; // fe80::/10
  if (vorneNull(5) && v6[5] === 0xffff) {
    return gesperrtesIpv4([v6[6] >> 8, v6[6] & 0xff, v6[7] >> 8, v6[7] & 0xff]); // ::ffff:a.b.c.d
  }
  return false;
}

/** `localhost` und alles darunter — gesperrt, bevor überhaupt aufgelöst wird. */
export function istGesperrterZielname(host: string): boolean {
  const h = host.trim().toLowerCase().replace(/\.$/, "");
  return h === "localhost" || h.endsWith(".localhost") || istGesperrteZieladresse(h);
}

export const ZIEL_GESPERRT_MELDUNG =
  "Dieser Server ist nicht erlaubt: Der Name zeigt auf den Server des Portals selbst (etwa localhost). " +
  "Bitte den Mailserver des Anbieters eintragen.";

function gesperrtesIpv4([a, b]: number[]): boolean {
  return a === 127 || a === 0 || (a === 169 && b === 254);
}

function ipv4Teile(a: string): number[] | null {
  const teile = a.split(".");
  if (teile.length !== 4 || !teile.every((t) => /^\d{1,3}$/.test(t))) return null;
  const zahlen = teile.map(Number);
  return zahlen.every((z) => z <= 255) ? zahlen : null;
}

/** Die acht 16-Bit-Gruppen einer IPv6-Adresse, `::` und ein IPv4-Ende aufgelöst. */
function ipv6Teile(a: string): number[] | null {
  if (!a.includes(":")) return null;
  let text = a;
  const letzterDoppelpunkt = text.lastIndexOf(":");
  const ende = text.slice(letzterDoppelpunkt + 1);
  if (ende.includes(".")) {
    const v4 = ipv4Teile(ende);
    if (!v4) return null;
    text = `${text.slice(0, letzterDoppelpunkt + 1)}${((v4[0] << 8) | v4[1]).toString(16)}:${((v4[2] << 8) | v4[3]).toString(16)}`;
  }
  const haelften = text.split("::");
  if (haelften.length > 2) return null;
  const links = haelften[0] ? haelften[0].split(":") : [];
  const rechts = haelften.length === 2 && haelften[1] ? haelften[1].split(":") : [];
  const fehlend = 8 - links.length - rechts.length;
  if (haelften.length === 1 ? fehlend !== 0 : fehlend < 1) return null;
  const gruppen = [...links, ...Array<string>(haelften.length === 2 ? fehlend : 0).fill("0"), ...rechts];
  if (!gruppen.every((g) => /^[0-9a-f]{1,4}$/.test(g))) return null;
  return gruppen.map((g) => parseInt(g, 16));
}

// -----------------------------------------------------------------------------
// Fehlercodes in Klartext
// -----------------------------------------------------------------------------

const ERKLAERUNG: Record<string, string> = {
  EAUTH:
    "Benutzer oder Passwort abgelehnt. Manche Anbieter verlangen für SMTP ein eigenes Passwort oder eine " +
    "Freischaltung im Postfach.",
  EDNS: "Den Server-Namen gibt es nicht. Ist er richtig geschrieben?",
  ETIMEDOUT:
    "Der Server antwortet nicht. Meist passen Port und Verschlüsselung nicht zusammen (587 mit STARTTLS, " +
    "465 mit SSL/TLS), oder eine Firewall sperrt den Port.",
  ESOCKET:
    "Die Verbindung kam nicht zustande. Meist passen Port und Verschlüsselung nicht zusammen (587 mit " +
    "STARTTLS, 465 mit SSL/TLS), oder der Server nimmt auf diesem Port keine Verbindungen an.",
  ETLS: "Die Verschlüsselung ist gescheitert: Der Server bietet auf diesem Port kein STARTTLS an.",
  ECONNECTION: "Der Server hat die Verbindung abgebrochen.",
  EPROTOCOL: "Der Server antwortet nicht wie ein Mailserver. Stimmen Server und Port?",
};

const ZERTIFIKAT = /certificate|self[- ]signed|CERT_|altnames/i;
const ZERTIFIKAT_ERKLAERUNG =
  "Das Zertifikat des Servers ist ungültig oder passt nicht zum angegebenen Namen. Bitte den Namen verwenden, " +
  "auf den das Zertifikat ausgestellt ist (etwa smtp.ihr-anbieter.de statt einer IP-Adresse).";

const ANTWORT_MAX_LAENGE = 300;

export type MailFehlerErklaerung = {
  /** nodemailer-Code wie EAUTH, oder null. */
  code: string | null;
  /** Erklärung auf Deutsch. */
  meldung: string;
  /** Die Antwort des Servers bzw. die Fehlermeldung, gekürzt — für Fachleute, klein dahinter. */
  antwort: string | null;
};

/** Wenn eine Testmail scheitert, ohne dass der Mailer einen Grund nennt. */
export const TESTMAIL_UNKLAR: MailFehlerErklaerung = {
  code: null,
  meldung: "Die Testmail konnte nicht verschickt werden. Details stehen im Versandprotokoll.",
  antwort: null,
};

/**
 * Macht aus einem nodemailer-Fehler eine Erklärung auf Deutsch.
 *
 * `geheimnisse` (das Passwort) werden aus der Antwort entfernt — im Klartext
 * und Base64-kodiert, wie AUTH LOGIN es überträgt. nodemailer schreibt das
 * Passwort nach heutigem Stand nicht in Fehlermeldungen; das hier stellt
 * sicher, dass es auch ein künftiger Server, der den Befehl zurückspiegelt,
 * nicht bis in die Oberfläche schafft.
 */
export function erklaereMailFehler(fehler: unknown, geheimnisse: (string | null | undefined)[] = []): MailFehlerErklaerung {
  const code =
    fehler && typeof fehler === "object" && typeof (fehler as { code?: unknown }).code === "string"
      ? ((fehler as { code: string }).code)
      : null;
  let antwort = fehler instanceof Error ? fehler.message : typeof fehler === "string" ? fehler : null;

  if (antwort) {
    for (const geheim of geheimnisse) {
      if (!geheim || geheim.length < 4) continue;
      for (const form of [geheim, base64(geheim)]) antwort = antwort.split(form).join("[entfernt]");
    }
    antwort = antwort.replace(/\s+/g, " ").trim();
    if (antwort.length > ANTWORT_MAX_LAENGE) antwort = `${antwort.slice(0, ANTWORT_MAX_LAENGE - 1)}…`;
  }

  const meldung =
    antwort && ZERTIFIKAT.test(antwort)
      ? ZERTIFIKAT_ERKLAERUNG
      : (code && ERKLAERUNG[code]) || "Die Verbindung zum Mailserver ist gescheitert.";
  return { code, meldung, antwort: antwort || null };
}

/** Base64 ohne Buffer (läuft auch im Browser). */
function base64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binaer = "";
  for (const b of bytes) binaer += String.fromCharCode(b);
  return btoa(binaer);
}

// -----------------------------------------------------------------------------
// Ohne Passwort: Anzeige, Audit und Warnung nach einer Änderung (P2)
// -----------------------------------------------------------------------------

/**
 * Wie der Zugang verschlüsselt. `STARTTLS_WENN_ANGEBOTEN` gibt es nur beim
 * Rückfall auf die `.env`: Dort erzwingt der Versand STARTTLS nicht (E-25,
 * bisheriges Verhalten).
 */
export type MailVerschluesselungAnzeige = MailVerschluesselungWert | "STARTTLS_WENN_ANGEBOTEN";

/** Ein Zugang ohne Passwort — für API-Antworten, Audit und die Warnung nach einer Änderung. */
export type MailZugangOhneGeheimnis = {
  quelle: MailQuelle;
  host: string;
  port: number;
  verschluesselung: MailVerschluesselungAnzeige;
  benutzer: string | null;
  passwortGesetzt: boolean;
  absenderName: string;
  absenderAdresse: string;
  antwortAn: string | null;
};

/**
 * Feld für Feld übernommen, nicht per Spread: Kommt in `SmtpZugang` ein Feld
 * hinzu, gerät es so nicht von selbst in eine Antwort oder ins Audit.
 */
export function zugangOhneGeheimnis(z: SmtpZugang): MailZugangOhneGeheimnis {
  return {
    quelle: z.quelle,
    host: z.host,
    port: z.port,
    verschluesselung: z.secure ? "TLS" : z.requireTLS ? "STARTTLS" : "STARTTLS_WENN_ANGEBOTEN",
    benutzer: z.benutzer,
    passwortGesetzt: Boolean(z.passwort),
    absenderName: z.absenderName,
    absenderAdresse: z.absenderAdresse,
    antwortAn: z.antwortAn,
  };
}

/** Die gültige Konfiguration ohne Passwort. */
export type MailStand = {
  smtp: MailZugangOhneGeheimnis | null;
  dms: { adresse: string; quelle: MailQuelle } | null;
  /** Postfach der Finanzbuchhaltung für genehmigte Honorar-Abrechnungen (E-48). */
  fibu: { adresse: string; quelle: MailQuelle } | null;
};

export function mailStandOhneGeheimnis(k: Pick<AufgeloesteMailKonfiguration, "smtp" | "dms" | "fibu">): MailStand {
  return {
    smtp: k.smtp ? zugangOhneGeheimnis(k.smtp) : null,
    dms: k.dms ? { adresse: k.dms.adresse, quelle: k.dms.quelle } : null,
    fibu: k.fibu ? { adresse: k.fibu.adresse, quelle: k.fibu.quelle } : null,
  };
}

export const QUELLE_TEXT: Record<MailQuelle, string> = {
  OBERFLAECHE: "Einstellungen",
  ENV: "Server-Konfiguration (.env)",
};

export const VERSCHLUESSELUNG_TEXT: Record<MailVerschluesselungAnzeige, string> = {
  TLS: "SSL/TLS",
  STARTTLS: "STARTTLS",
  STARTTLS_WENN_ANGEBOTEN: "STARTTLS, wenn angeboten",
};

function serverText(z: MailZugangOhneGeheimnis | null): string {
  return z ? `${z.host}:${z.port} (${VERSCHLUESSELUNG_TEXT[z.verschluesselung]})` : "keiner";
}

/**
 * Die Zeilen „bisher → neu“ für die Warnung nach einer Änderung (E-27). Leer,
 * wenn sich nichts geändert hat, was die Empfänger angeht (dann geht keine
 * Warnung hinaus). Das Passwort erscheint nur als „geändert“.
 */
export function beschreibeMailAenderung(vorher: MailStand, nachher: MailStand, passwortGeaendert: boolean): string[] {
  const v = vorher.smtp;
  const n = nachher.smtp;
  const zeilen: string[] = [];
  const vergleiche = (feld: string, alt: string, neu: string) => {
    if (alt !== neu) zeilen.push(`${feld}: ${alt} → ${neu}`);
  };
  const benutzer = (z: MailZugangOhneGeheimnis | null) => (z ? (z.benutzer ?? "(ohne Anmeldung)") : "–");
  const absender = (z: MailZugangOhneGeheimnis | null) => (z ? `${z.absenderName} <${z.absenderAdresse}>` : "–");

  vergleiche("Herkunft", v ? QUELLE_TEXT[v.quelle] : "nicht eingerichtet", n ? QUELLE_TEXT[n.quelle] : "nicht eingerichtet");
  vergleiche("Mailserver", serverText(v), serverText(n));
  vergleiche("Benutzer", benutzer(v), benutzer(n));
  if (passwortGeaendert) zeilen.push("Passwort: geändert");
  vergleiche("Absender", absender(v), absender(n));
  vergleiche("Antworten gehen an", v?.antwortAn ?? "–", n?.antwortAn ?? "–");
  vergleiche("DMS-Postfach", vorher.dms?.adresse ?? "–", nachher.dms?.adresse ?? "–");
  vergleiche("Postfach der Finanzbuchhaltung", vorher.fibu?.adresse ?? "–", nachher.fibu?.adresse ?? "–");
  return zeilen;
}

/**
 * Über welchen Zugang die Warnung geht:
 *  - `BISHERIG`: über den bisherigen — der Regelfall (E-27);
 *  - `NEU_RUECKFALL`: über den neuen, weil über den bisherigen keine einzige Mail
 *    ankam (etwa weil der alte Anbieter abgeschaltet ist);
 *  - `NEU_ERSTMALS`: über den neuen, weil es vorher keinen Zugang gab.
 */
export type WarnWeg = "BISHERIG" | "NEU_RUECKFALL" | "NEU_ERSTMALS";

const WEG_TEXT: Record<WarnWeg, string> = {
  BISHERIG:
    "Diese Nachricht kommt noch über den bisherigen Zugang. So erreicht sie Sie auch dann, wenn jemand die " +
    "Mails auf einen eigenen Server umgeleitet hat.",
  NEU_RUECKFALL:
    "Über den bisherigen Zugang ließ sich diese Nachricht nicht zustellen. Sie kommt deshalb über den neuen.",
  NEU_ERSTMALS: "Bisher war kein Zugang eingerichtet. Diese Nachricht kommt deshalb über den neuen.",
};

/**
 * Die Warnung nach einer Änderung (E-27). Der Text steht bewusst im Code und
 * nicht in `email_vorlagen`: Wer ein Admin-Konto übernommen hat, könnte sonst
 * vor dem Umleiten die Vorlage entschärfen (Recht MAIL_VORLAGEN_BEARBEITEN
 * gehört ebenfalls zur Rolle ADMIN). Der Betreff nennt keine Person (M6b).
 */
export function warnungNachAenderung(e: {
  aenderungen: string[];
  akteur: string;
  zeitpunkt: string;
  link: string;
  weg: WarnWeg;
}): { betreff: string; text: string } {
  return {
    betreff: "Sicherheitshinweis: Der E-Mail-Versand wurde geändert",
    text:
      "Guten Tag,\n\n" +
      `${e.akteur} hat am ${e.zeitpunkt} Uhr den E-Mail-Versand des Portals geändert:\n\n` +
      e.aenderungen.map((z) => `- ${z}`).join("\n") +
      "\n\n" +
      "Über diesen Zugang gehen alle Mails des Portals, auch die Anmeldelinks. Wer ihn umstellt, kann diese " +
      "Mails mitlesen.\n\n" +
      "Ist die Änderung abgesprochen, ist nichts weiter zu tun. Sonst prüfen Sie bitte sofort die Einstellungen " +
      `(${e.link}), fragen Sie bei ${e.akteur} nach und sehen Sie im Protokoll unter der Aktion ` +
      "MAIL_KONFIGURATION_GEAENDERT nach.\n\n" +
      `${WEG_TEXT[e.weg]} Sie geht an alle Administratoren und die Schulleitung. Das Passwort steht nicht ` +
      "darin.\n",
  };
}
