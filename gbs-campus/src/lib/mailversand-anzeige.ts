/**
 * GBS Campus — Mailversand: was die Oberfläche anzeigt (P3)
 *
 * 11_SPEC-Mailversand-Einstellungen.md, Abschnitt 5.4. Hier steht ohne
 * Datenbank, ohne React und ohne Node-Module, was Karte und Seite aus den
 * Antworten der API machen: Status, Startwerte des Formulars, den Zustand des
 * Passwortfelds, den Rumpf für die API und die Meldungen danach. So lässt es
 * sich in `scripts/pruefe-mailversand.ts` prüfen, ohne einen Browser zu starten.
 *
 * Die Regeln selbst (erlaubte Ports, wann das gespeicherte Passwort gilt)
 * kommen aus `mail-konfiguration.ts` — die Oberfläche spiegelt sie nur, damit
 * niemand erst nach dem Absenden erfährt, was fehlt. Entscheiden tut der Server.
 */

import { datumZeit } from "@/lib/datum";
import { EINRICHTUNG } from "@/lib/constants";
import {
  ERLAUBTE_PORTS,
  QUELLE_TEXT,
  VERSCHLUESSELUNG_TEXT,
  gespeichertesPasswortGilt,
  type MailQuelle,
  type MailStand,
  type MailVerschluesselungWert,
  type MailZugangOhneGeheimnis,
  type WarnWeg,
} from "@/lib/mail-konfiguration";

// -----------------------------------------------------------------------------
// Was die API liefert (GET /api/einstellungen/mailversand)
// -----------------------------------------------------------------------------

/** Auf dem Server ein Date, nach JSON eine Zeichenkette. */
type Zeitpunkt = Date | string;

/**
 * Die Übersicht, wie Seite und Formular sie brauchen. `MailversandUebersicht`
 * aus `mail-einstellungen-io.ts` passt hinein, ebenso ihre JSON-Form.
 */
export type MailversandAnsicht = {
  aktiv: MailStand;
  stoerung: string | null;
  gespeichert: {
    host: string;
    port: number;
    verschluesselung: MailVerschluesselungWert;
    benutzer: string | null;
    passwortGesetzt: boolean;
    absenderName: string;
    absenderAdresse: string;
    antwortAn: string | null;
    dmsEmail: string | null;
    fibuEmail: string | null;
    zuletztGeprueftAm: Zeitpunkt | null;
    aktualisiertAm: Zeitpunkt;
    aktualisiertVon: string | null;
  } | null;
  versand: { letzterErfolgAm: Zeitpunkt | null; fehlerLetzte7Tage: number };
};

export function zeitText(wert: Zeitpunkt | null | undefined): string {
  return wert ? datumZeit(new Date(wert)) : "—";
}

// -----------------------------------------------------------------------------
// Status (Karte auf „Einstellungen“ und Kopf der eigenen Seite)
// -----------------------------------------------------------------------------

export type MailStatusArt = "AKTIV" | "ENV" | "NICHT_EINGERICHTET" | "STOERUNG";

export type MailStatus = {
  art: MailStatusArt;
  /** Text des Badges. Die Aussage trägt das Wort, nicht allein die Farbe. */
  text: string;
  /** Ton der Statuspille, wie in `components/ui/badges.tsx`. */
  ton: "gruen" | "gelb" | "rot";
  /** Beschriftung des Knopfs zur eigenen Seite. */
  knopf: "Einrichten" | "Bearbeiten" | "Beheben";
  /** Ein Satz, was das für den Versand heißt. Leer, wenn alles läuft. */
  erklaerung: string | null;
};

const TON = { gruen: "gruen", gelb: "gelb", rot: "rot" } as const;

/**
 * Rot ist der Status nur, wenn gar nichts hinausgeht oder eine gespeicherte
 * Konfiguration nicht gilt. Einzelne Fehlversände färben ihn nicht: Sie liegen
 * meist an einer falschen Empfängeradresse, nicht am Zugang. Sie stehen als
 * Zahl daneben, mit Verweis auf „Betrieb“.
 */
export function mailStatus(a: Pick<MailversandAnsicht, "aktiv" | "stoerung">): MailStatus {
  if (a.stoerung) {
    return {
      art: "STOERUNG",
      text: "Störung",
      ton: TON.rot,
      knopf: "Beheben",
      erklaerung: `${a.stoerung} ${
        a.aktiv.smtp ? "Bis dahin gilt der SMTP-Zugang aus der .env." : "Bis dahin gehen keine Mails hinaus."
      }`,
    };
  }
  if (!a.aktiv.smtp) {
    return {
      art: "NICHT_EINGERICHTET",
      text: "Nicht eingerichtet",
      ton: TON.rot,
      knopf: "Einrichten",
      erklaerung: "Es gehen keine Mails hinaus, auch keine Anmeldelinks.",
    };
  }
  if (a.aktiv.smtp.quelle === "ENV") {
    return {
      art: "ENV",
      text: "Aus der Server-Konfiguration",
      ton: TON.gelb,
      knopf: "Einrichten",
      erklaerung:
        "Mails gehen hinaus, aber über die Werte in der .env auf dem Server. Richten Sie den Zugang hier ein, " +
        "dann lässt er sich ohne Serverzugang ändern.",
    };
  }
  return { art: "AKTIV", text: "Aktiv", ton: TON.gruen, knopf: "Bearbeiten", erklaerung: null };
}

/** „smtp.example.org · Port 587 · STARTTLS“ */
export function serverZeile(z: Pick<MailZugangOhneGeheimnis, "host" | "port" | "verschluesselung">): string {
  return `${z.host} · Port ${z.port} · ${VERSCHLUESSELUNG_TEXT[z.verschluesselung]}`;
}

export function absenderZeile(z: Pick<MailZugangOhneGeheimnis, "absenderName" | "absenderAdresse">): string {
  return `${z.absenderName} <${z.absenderAdresse}>`;
}

export function quelleText(quelle: MailQuelle): string {
  return QUELLE_TEXT[quelle];
}

export function fehlversandText(anzahl: number): string {
  return `${anzahl} in den letzten 7 Tagen`;
}

/**
 * Nur beim Rückfall auf die `.env` mit STARTTLS „wenn angeboten“: Der heutige
 * Weg erzwingt keine Verschlüsselung, der über die Seite schon. Das ist ein
 * Grund umzuziehen, und das soll man sehen.
 */
export function envHinweis(smtp: MailZugangOhneGeheimnis | null): string | null {
  if (!smtp || smtp.quelle !== "ENV") return null;
  // Ohne „hier“: Der Text steht auch auf der Karte unter „Einstellungen“, wo man nicht speichert.
  const erzwungen =
    smtp.verschluesselung === "STARTTLS_WENN_ANGEBOTEN"
      ? " Dort wird STARTTLS nicht erzwungen. Ist der Zugang unter E-Mail-Versand gespeichert, gilt er, mit erzwungener Verschlüsselung."
      : " Ist der Zugang unter E-Mail-Versand gespeichert, gilt er.";
  return `Mails gehen derzeit über ${smtp.host}, Port ${smtp.port}, aus der .env.${erzwungen} Die .env bleibt als Rückfall.`;
}

// -----------------------------------------------------------------------------
// Formular
// -----------------------------------------------------------------------------

/** Auswahl statt freiem Feld: Nur diese Ports nimmt der Server an. */
export const PORT_OPTIONEN: readonly { port: number; text: string }[] = [
  { port: 587, text: "587 (üblich mit STARTTLS)" },
  { port: 465, text: "465 (üblich mit SSL/TLS)" },
  { port: 25, text: "25" },
  { port: 2525, text: "2525" },
];

/** Beim Wechsel des Ports schlägt die Seite die passende Verschlüsselung vor. Änderbar bleibt sie. */
export function verschluesselungFuerPort(port: number): MailVerschluesselungWert {
  return port === 465 ? "TLS" : "STARTTLS";
}

export type MailFormular = {
  host: string;
  port: number;
  verschluesselung: MailVerschluesselungWert;
  benutzer: string;
  passwort: string;
  absenderName: string;
  absenderAdresse: string;
  antwortAn: string;
  dmsEmail: string;
  fibuEmail: string;
};

export type FormularStart = {
  werte: MailFormular;
  /**
   * Server und Benutzer der gespeicherten Zeile, wenn ihr Passwort brauchbar
   * ist. Nur für diese Kombination darf das Passwortfeld leer bleiben.
   */
  gespeichertesPasswortFuer: { host: string; benutzer: string | null } | null;
  /** Hinweis zu den Startwerten, etwa wenn ein Port aus der .env hier nicht erlaubt ist. */
  hinweis: string | null;
};

function istErlaubterPort(port: number): boolean {
  return (ERLAUBTE_PORTS as readonly number[]).includes(port);
}

/**
 * Startwerte: die gespeicherte Zeile, sonst die Werte aus der `.env` als
 * Vorschlag (ohne Passwort, das nie an den Browser geht), sonst leer.
 *
 * Die Felder für DMS und Finanzbuchhaltung bleiben beim Vorschlag aus der `.env`
 * leer: Leer heißt „DMS_EMAIL bzw. FIBU_EMAIL aus der .env gilt weiter“, und so
 * bleibt es auch nach dem Speichern.
 *
 * Bei einer Störung gilt das gespeicherte Passwort als nicht brauchbar: Es
 * lässt sich nicht entschlüsseln, oder die Zeile ist ungültig und muss ohnehin
 * neu geprüft werden.
 */
export function formularStart(a: MailversandAnsicht): FormularStart {
  const g = a.gespeichert;
  if (g) {
    return {
      werte: {
        host: g.host,
        port: istErlaubterPort(g.port) ? g.port : 587,
        verschluesselung: g.verschluesselung === "TLS" ? "TLS" : "STARTTLS",
        benutzer: g.benutzer ?? "",
        passwort: "",
        absenderName: g.absenderName,
        absenderAdresse: g.absenderAdresse,
        antwortAn: g.antwortAn ?? "",
        dmsEmail: g.dmsEmail ?? "",
        fibuEmail: g.fibuEmail ?? "",
      },
      gespeichertesPasswortFuer:
        g.passwortGesetzt && g.benutzer && a.stoerung === null ? { host: g.host, benutzer: g.benutzer } : null,
      hinweis: null,
    };
  }

  const env = a.aktiv.smtp;
  if (env) {
    const portErlaubt = istErlaubterPort(env.port);
    return {
      werte: {
        host: env.host,
        port: portErlaubt ? env.port : 587,
        verschluesselung: env.verschluesselung === "TLS" ? "TLS" : "STARTTLS",
        benutzer: env.benutzer ?? "",
        passwort: "",
        absenderName: env.absenderName,
        absenderAdresse: env.absenderAdresse,
        antwortAn: env.antwortAn ?? "",
        dmsEmail: "",
        fibuEmail: "",
      },
      gespeichertesPasswortFuer: null,
      hinweis: portErlaubt
        ? null
        : `Port ${env.port} aus der .env ist hier nicht erlaubt. Vorgeschlagen ist 587; bitte prüfen.`,
    };
  }

  return {
    werte: {
      host: "",
      port: 587,
      verschluesselung: "STARTTLS",
      benutzer: "",
      passwort: "",
      absenderName: EINRICHTUNG.name,
      absenderAdresse: "",
      antwortAn: "",
      dmsEmail: "",
      fibuEmail: "",
    },
    gespeichertesPasswortFuer: null,
    hinweis: null,
  };
}

/** Wie der Server normalisiert: getrimmt, Host klein. */
function vergleichswerte(f: Pick<MailFormular, "host" | "benutzer">): { host: string; benutzer: string | null } {
  return { host: f.host.trim().toLowerCase(), benutzer: f.benutzer.trim() || null };
}

/**
 * - `OHNE_ANMELDUNG`: kein Benutzer, also kein Passwort (Relay ohne Anmeldung).
 * - `GESPEICHERT`: Das gespeicherte Passwort gilt für diese Werte; das Feld
 *   zeigt „gespeichert“ und einen Knopf „Ändern“.
 * - `AENDERN`: wie `GESPEICHERT`, aber man will ein neues eingeben. Leer gelassen
 *   bleibt das gespeicherte.
 * - `PFLICHT`: Es gibt keins, oder Server oder Benutzer wurden geändert.
 */
export type PasswortZustand = "OHNE_ANMELDUNG" | "GESPEICHERT" | "AENDERN" | "PFLICHT";

export function passwortZustand(
  werte: Pick<MailFormular, "host" | "benutzer">,
  start: Pick<FormularStart, "gespeichertesPasswortFuer">,
  aendernGewaehlt: boolean,
): PasswortZustand {
  const neu = vergleichswerte(werte);
  if (!neu.benutzer) return "OHNE_ANMELDUNG";
  if (!gespeichertesPasswortGilt(start.gespeichertesPasswortFuer, neu)) return "PFLICHT";
  return aendernGewaehlt ? "AENDERN" : "GESPEICHERT";
}

/** Erklärt `PFLICHT`, wenn es an einer Änderung liegt. */
export function passwortPflichtGrund(start: Pick<FormularStart, "gespeichertesPasswortFuer">): string | null {
  return start.gespeichertesPasswortFuer
    ? "Server oder Benutzer wurden geändert. Das gespeicherte Passwort gilt nur für die bisherigen Werte."
    : null;
}

/**
 * Der Rumpf für PUT und „Verbindung prüfen“. Das Passwort geht nur mit, wenn
 * das Feld offen ist; sonst leer, und der Server nimmt das gespeichert —
 * sofern Server und Benutzer gleich geblieben sind.
 */
export function rumpfAusFormular(f: MailFormular, zustand: PasswortZustand): Record<string, unknown> {
  return {
    host: f.host,
    port: f.port,
    verschluesselung: f.verschluesselung,
    benutzer: f.benutzer,
    passwort: zustand === "AENDERN" || zustand === "PFLICHT" ? f.passwort : "",
    absenderName: f.absenderName,
    absenderAdresse: f.absenderAdresse,
    antwortAn: f.antwortAn,
    dmsEmail: f.dmsEmail,
    fibuEmail: f.fibuEmail,
  };
}

// -----------------------------------------------------------------------------
// Meldungen nach Prüfen, Speichern und Testmail
// -----------------------------------------------------------------------------

export type MeldungsArt = "ok" | "warnung" | "fehler";

export type MailMeldung = {
  art: MeldungsArt;
  text: string;
  /** Aufzählung unter dem Text, etwa die Änderungen „bisher → neu“. */
  punkte: string[];
  /** Klein dahinter: Code und Antwort des Servers. */
  technisch: string[];
};

export function meldungNachPruefen(
  antwort: { verbunden: true } | { verbunden: false; code: string | null; meldung: string; antwort: string | null },
  mitAnmeldung: boolean,
): MailMeldung {
  if (antwort.verbunden) {
    return {
      art: "ok",
      text:
        `Verbindung erfolgreich: Der Server hat die Verschlüsselung${mitAnmeldung ? " und die Anmeldung" : ""} ` +
        "angenommen. Es wurde keine Mail verschickt und nichts gespeichert.",
      punkte: [],
      technisch: [],
    };
  }
  return {
    art: "fehler",
    text: antwort.meldung,
    punkte: [],
    technisch: [
      ...(antwort.code ? [`Code: ${antwort.code}`] : []),
      ...(antwort.antwort ? [`Antwort des Servers: ${antwort.antwort}`] : []),
    ],
  };
}

const WEG_KURZ: Record<WarnWeg, string> = {
  BISHERIG: "über den bisherigen Zugang",
  NEU_RUECKFALL: "über den neuen Zugang, weil der bisherige nichts zustellen konnte",
  NEU_ERSTMALS: "über den neuen Zugang, weil es vorher keinen gab",
};

export function meldungNachSpeichern(daten: {
  aenderungen: string[];
  warnung: { weg: WarnWeg; empfaenger: number; gesendet: number } | null;
}): MailMeldung {
  const { aenderungen, warnung } = daten;
  if (aenderungen.length === 0 || !warnung) {
    return {
      art: "ok",
      text: "Gespeichert. Es hat sich nichts geändert, deshalb ging kein Sicherheitshinweis hinaus.",
      punkte: [],
      technisch: [],
    };
  }

  const kopf = "Gespeichert. Ab sofort gilt der neue Zugang.";
  if (warnung.empfaenger === 0) {
    return {
      art: "warnung",
      text:
        `${kopf} Einen Sicherheitshinweis konnte niemand bekommen: Es gibt keine aktive Person mit der Rolle ` +
        "Administrator oder Schulleitung, die Mails vom Portal erhält.",
      punkte: aenderungen,
      technisch: [],
    };
  }
  if (warnung.gesendet === 0) {
    return {
      art: "warnung",
      text:
        `${kopf} Der Sicherheitshinweis hat niemanden erreicht, weder über den bisherigen noch über den neuen ` +
        "Zugang. Bitte sagen Sie Administratoren und Schulleitung selbst Bescheid.",
      punkte: aenderungen,
      technisch: [],
    };
  }
  const anzahl =
    warnung.gesendet === warnung.empfaenger
      ? `${warnung.gesendet} ${warnung.gesendet === 1 ? "Person" : "Personen"}`
      : `${warnung.gesendet} von ${warnung.empfaenger} Personen`;
  const teilweise = warnung.gesendet < warnung.empfaenger;
  return {
    art: teilweise ? "warnung" : "ok",
    text:
      `${kopf} Sicherheitshinweis an ${anzahl} (Administratoren, Schulleitung) verschickt, ${WEG_KURZ[warnung.weg]}.` +
      (teilweise ? " Die übrigen Fehlversände stehen unter Betrieb im Versandprotokoll." : ""),
    punkte: aenderungen,
    technisch: [],
  };
}

export function meldungNachTestmail(daten: { an: string; quelle: MailQuelle }): MailMeldung {
  return {
    art: "ok",
    text:
      `Testmail an ${daten.an} verschickt, über den Zugang aus ${
        daten.quelle === "OBERFLAECHE" ? "den Einstellungen" : "der Server-Konfiguration (.env)"
      }. Bitte im Postfach nachsehen, auch im Spam-Ordner.`,
    punkte: [],
    technisch: [],
  };
}

/** Beschriftung je Feld — auch für die Prüfskripte: Jedes Feld der API hat eines. */
export const FELD_NAMEN: Record<keyof MailFormular, string> = {
  host: "Server",
  port: "Port",
  verschluesselung: "Verschlüsselung",
  benutzer: "Benutzer",
  passwort: "Passwort",
  absenderName: "Name",
  absenderAdresse: "Adresse",
  antwortAn: "Antworten gehen an",
  dmsEmail: "DMS-Postfach",
  fibuEmail: "Finanzbuchhaltung",
};

/**
 * Eine Fehlerantwort der API: Eingabefehler gehören an ihr Feld, alles andere
 * (die Antwort des Servers bei einem Verbindungsfehler) klein unter die Meldung.
 */
export function meldungAusFehler(fehler: {
  meldung: string;
  details?: { feld?: string; meldung: string }[];
}): { meldung: MailMeldung; feldfehler: Partial<Record<keyof MailFormular, string>> } {
  const feldfehler: Partial<Record<keyof MailFormular, string>> = {};
  const technisch: string[] = [];
  const punkte: string[] = [];
  for (const d of fehler.details ?? []) {
    if (d.feld && d.feld in FELD_NAMEN) feldfehler[d.feld as keyof MailFormular] = d.meldung;
    else if (d.feld) punkte.push(d.meldung);
    else if (d.meldung.startsWith("Antwort des Servers:")) technisch.push(d.meldung);
    else punkte.push(d.meldung);
  }
  return { meldung: { art: "fehler", text: fehler.meldung, punkte, technisch }, feldfehler };
}
