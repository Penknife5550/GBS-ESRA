/**
 * GBS Campus — Mailversand: Laden, Prüfen und Speichern
 *
 * 11_SPEC-Mailversand-Einstellungen.md, Abschnitt 5.2. Die Regeln selbst (Prüfung
 * der Eingabe, Vorrang, nodemailer-Optionen, Fehlertexte) stehen ohne Datenbank
 * in `mail-konfiguration.ts`.
 *
 * Grundsätze:
 *
 *  1. **Nichts legt den Versand lahm, was nicht muss.** Lässt sich die
 *     gespeicherte Zeile nicht lesen, ist sie ungültig oder das Passwort nicht zu
 *     entschlüsseln (etwa nach einem neuen ENCRYPTION_KEY), geht eine Warnung ins
 *     Log und die `.env` gilt wie bisher. `ladeMailKonfiguration` wirft nie.
 *  2. **Änderungen ohne Neustart.** Jeder Prozess (App und Worker) hält die
 *     Konfiguration höchstens `ZWISCHENSPEICHER_MS` lang; danach liest er sie neu.
 *     Der Prozess, der speichert, vergisst sie sofort.
 *  3. **Gespeichert wird nur, was geprüft ist.** `speichereMailKonfiguration`
 *     prüft die Verbindung vorher; scheitert das, bleibt die bisherige
 *     Konfiguration aktiv.
 *
 * Audit, Warnung an Administratoren und Schulleitung (E-27), Drossel und die
 * Abläufe der API stehen in `mail-einstellungen-io.ts`.
 */

import { prisma } from "@/lib/db";
import { EINRICHTUNG } from "@/lib/constants";
import { entschluesseln, verschluesseln } from "@/lib/encryption";
import { pruefeVerbindung, type VerbindungsErgebnis } from "@/lib/mail-verbindung";
import {
  gespeichertesPasswortGilt,
  loeseMailKonfigurationAuf,
  mailUmgebung,
  pruefeGespeicherteZeile,
  pruefeMailEingabe,
  zugangAusEinstellungen,
  PASSWORT_NEU_EINGEBEN,
  type AufgeloesteMailKonfiguration,
  type GespeicherteMailWerte,
  type MailEingabeFeld,
  type MailFehlerErklaerung,
  type SmtpZugang,
} from "@/lib/mail-konfiguration";

/** Wie lange ein Prozess die Konfiguration hält, bevor er sie neu liest. */
export const ZWISCHENSPEICHER_MS = 30_000;

const ZEILE_ID = 1;

// -----------------------------------------------------------------------------
// Laden
// -----------------------------------------------------------------------------

let zwischenspeicher: { geladenAm: number; stand: AufgeloesteMailKonfiguration } | null = null;
/** Ein laufendes Laden teilen sich alle, die gleichzeitig fragen. */
let laufendesLaden: Promise<AufgeloesteMailKonfiguration> | null = null;
/** Zählt `vergissMailKonfiguration` — ein Laden von davor darf das Ergebnis nicht mehr ablegen. */
let generation = 0;
/** Die zuletzt gemeldete Störung — dieselbe nicht alle 30 Sekunden erneut ins Log. */
let gemeldeteStoerung: string | null = null;

/**
 * Die gültige Mail-Konfiguration dieses Prozesses (E-25: Einstellungen vor
 * `.env`). Wirft nie: Im schlimmsten Fall gilt die `.env`.
 *
 * `jetzt` nur für die Prüfskripte (Ablauf des Zwischenspeichers ohne Warten).
 */
export async function ladeMailKonfiguration(jetzt: number = Date.now()): Promise<AufgeloesteMailKonfiguration> {
  if (zwischenspeicher && jetzt - zwischenspeicher.geladenAm < ZWISCHENSPEICHER_MS) return zwischenspeicher.stand;
  if (!laufendesLaden) {
    const meineGeneration = generation;
    laufendesLaden = ladeFrisch()
      .then((stand) => {
        if (meineGeneration === generation) zwischenspeicher = { geladenAm: jetzt, stand };
        return stand;
      })
      .finally(() => {
        if (meineGeneration === generation) laufendesLaden = null;
      });
  }
  return laufendesLaden;
}

/** Vergisst die gehaltene Konfiguration — der nächste Aufruf liest neu. */
export function vergissMailKonfiguration(): void {
  generation++;
  zwischenspeicher = null;
  laufendesLaden = null;
}

/** Ist ein SMTP-Zugang eingerichtet (Einstellungen oder `.env`)? */
export async function smtpKonfiguriert(): Promise<boolean> {
  return (await ladeMailKonfiguration()).smtp !== null;
}

/**
 * Postfach des Dokumentenmanagements, an das Honorar-Belege und
 * Zeugnis-Archivkopien gehen (E-29: aus den Einstellungen, sonst DMS_EMAIL).
 * Wie bei SMTP kein Fail-fast beim Start: Fehlt die Adresse, wird der Beleg
 * trotzdem erzeugt und die Genehmigung protokolliert — nur die Zustellung
 * unterbleibt und bleibt als offener Versand sichtbar.
 */
export async function dmsAdresse(): Promise<string | null> {
  return (await ladeMailKonfiguration()).dms?.adresse ?? null;
}

/** Code eines Fehlers fürs Log — keine Meldung, die Werte enthalten könnte. */
function codeFuersLog(fehler: unknown): string {
  if (fehler && typeof fehler === "object" && typeof (fehler as { code?: unknown }).code === "string") {
    return (fehler as { code: string }).code;
  }
  return fehler instanceof Error ? fehler.name : "unbekannt";
}

async function ladeFrisch(): Promise<AufgeloesteMailKonfiguration> {
  let gespeichert: GespeicherteMailWerte | null = null;
  let gespeicherteDmsAdresse: string | null = null;
  let stoerung: string | null = null;

  try {
    const zeile = await prisma.mailKonfiguration.findUnique({ where: { id: ZEILE_ID } });
    if (zeile) {
      const geprueft = pruefeGespeicherteZeile(zeile);
      if (!geprueft.ok) {
        stoerung = `Die gespeicherte Mail-Konfiguration ist ungültig (${geprueft.problem}).`;
      } else {
        try {
          const passwort = zeile.passwortVerschluesselt ? entschluesseln(zeile.passwortVerschluesselt) : null;
          gespeichert = { ...geprueft.werte, passwort };
          gespeicherteDmsAdresse = geprueft.dmsEmail;
        } catch {
          stoerung =
            "Das gespeicherte SMTP-Passwort lässt sich nicht entschlüsseln (ENCRYPTION_KEY geändert?). " +
            "Bitte unter Einstellungen → E-Mail-Versand neu eingeben.";
          // Das DMS-Postfach hängt nicht am Passwort.
          gespeicherteDmsAdresse = geprueft.dmsEmail;
        }
      }
    }
  } catch (fehler) {
    stoerung = `Die gespeicherte Mail-Konfiguration lässt sich nicht lesen (${codeFuersLog(fehler)}).`;
  }

  const stand = loeseMailKonfigurationAuf({
    gespeichert,
    gespeicherteDmsAdresse,
    env: mailUmgebung(process.env),
    standardAbsenderName: EINRICHTUNG.name,
    stoerung,
  });

  if (stoerung && stoerung !== gemeldeteStoerung) {
    console.warn(
      `[MAIL] ${stoerung} Es gilt ${stand.smtp ? "der SMTP-Zugang aus der .env" : "kein SMTP-Zugang"}.`,
    );
  }
  gemeldeteStoerung = stoerung;
  return stand;
}

// -----------------------------------------------------------------------------
// Speichern
// -----------------------------------------------------------------------------

export type EingabeFehler = { ok: false; art: "EINGABE"; fehler: Partial<Record<MailEingabeFeld | "allgemein", string>> };

export type SpeicherErgebnis =
  | {
      ok: true;
      /** Was bis eben galt — über diesen Zugang geht die Warnung (E-27). Enthält das Passwort. */
      vorher: AufgeloesteMailKonfiguration;
      /** Was ab jetzt gilt. Enthält das Passwort. */
      nachher: AufgeloesteMailKonfiguration;
    }
  | EingabeFehler
  | { ok: false; art: "VERBINDUNG"; erklaerung: MailFehlerErklaerung; zugang: SmtpZugang };

/**
 * Macht aus den Formularwerten einen Zugang. Ein leeres Passwort heißt
 * „unverändert“: Dann gilt das gespeicherte — aber nur für denselben Server
 * und Benutzer (`gespeichertesPasswortGilt`). Ohne Benutzer gibt es kein
 * Passwort (Relay ohne Anmeldung).
 */
export async function zugangAusEingabe(
  roh: unknown,
): Promise<{ ok: true; zugang: SmtpZugang; werte: GespeicherteMailWerte; dmsEmail: string | null } | EingabeFehler> {
  const eingabe = pruefeMailEingabe(roh);
  if (!eingabe.ok) return { ok: false, art: "EINGABE", fehler: eingabe.fehler };
  const { dmsEmail, ...werte } = eingabe.werte;

  let passwort: string | null = null;
  if (werte.benutzer) {
    if (werte.passwort) {
      passwort = werte.passwort;
    } else {
      const bisher = await prisma.mailKonfiguration.findUnique({
        where: { id: ZEILE_ID },
        select: { host: true, benutzer: true, passwortVerschluesselt: true },
      });
      // Vor dem Entschlüsseln: Für einen anderen Server oder Benutzer wird das
      // gespeicherte Passwort gar nicht erst angefasst.
      if (bisher?.passwortVerschluesselt && !gespeichertesPasswortGilt(bisher, werte)) {
        return { ok: false, art: "EINGABE", fehler: { passwort: PASSWORT_NEU_EINGEBEN } };
      }
      try {
        passwort = bisher?.passwortVerschluesselt ? entschluesseln(bisher.passwortVerschluesselt) : null;
      } catch {
        passwort = null;
      }
      if (!passwort) {
        return { ok: false, art: "EINGABE", fehler: { passwort: "Bitte das Passwort eingeben." } };
      }
    }
  }

  const mitPasswort = { ...werte, passwort };
  return { ok: true, zugang: zugangAusEinstellungen(mitPasswort), werte: mitPasswort, dmsEmail };
}

/**
 * Speichert die Konfiguration aus den Einstellungen — nur, wenn die Verbindung
 * damit gelingt. Sonst bleibt die bisherige aktiv, und das Ergebnis sagt warum.
 *
 * Ein leeres Passwort heißt „unverändert“: Dann wird mit dem gespeicherten
 * geprüft. Ohne Benutzer wird kein Passwort gespeichert (Relay ohne Anmeldung).
 *
 * `pruefe` nur für die Prüfskripte (ein Mailserver mit gültigem Zertifikat steht
 * dort nicht bereit).
 */
export async function speichereMailKonfiguration(
  roh: unknown,
  akteurId: string,
  optionen: { pruefe?: (zugang: SmtpZugang) => Promise<VerbindungsErgebnis> } = {},
): Promise<SpeicherErgebnis> {
  const vorbereitet = await zugangAusEingabe(roh);
  if (!vorbereitet.ok) return vorbereitet;
  const { zugang, werte, dmsEmail } = vorbereitet;
  const { passwort } = werte;

  const ergebnis = await (optionen.pruefe ?? pruefeVerbindung)(zugang);
  if (!ergebnis.ok) {
    return {
      ok: false,
      art: "VERBINDUNG",
      erklaerung: { code: ergebnis.code, meldung: ergebnis.meldung, antwort: ergebnis.antwort },
      zugang,
    };
  }

  // Frisch gelesen statt aus dem Zwischenspeicher: Die Warnung soll über den
  // Zugang gehen, der in diesem Moment gilt.
  const vorher = await ladeFrisch();

  const daten = {
    host: werte.host,
    port: werte.port,
    verschluesselung: werte.verschluesselung,
    benutzer: werte.benutzer,
    passwortVerschluesselt: passwort ? verschluesseln(passwort) : null,
    absenderName: werte.absenderName,
    absenderAdresse: werte.absenderAdresse,
    antwortAn: werte.antwortAn,
    dmsEmail,
    zuletztGeprueftAm: new Date(),
    letztePruefungOk: true,
    letztePruefungMeldung: null,
    aktualisiertVonId: akteurId,
  };
  await prisma.mailKonfiguration.upsert({ where: { id: ZEILE_ID }, update: daten, create: { id: ZEILE_ID, ...daten } });

  // Dieser Prozess sendet ab sofort über den neuen Zugang, alle anderen nach
  // spätestens ZWISCHENSPEICHER_MS.
  vergissMailKonfiguration();

  // Dasselbe, was ein frisches Laden jetzt ergäbe — ohne zweiten Lesezugriff.
  const nachher = loeseMailKonfigurationAuf({
    gespeichert: werte,
    gespeicherteDmsAdresse: dmsEmail,
    env: mailUmgebung(process.env),
    standardAbsenderName: EINRICHTUNG.name,
    stoerung: null,
  });
  return { ok: true, vorher, nachher };
}
