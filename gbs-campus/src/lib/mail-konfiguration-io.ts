/**
 * GBS Campus — Mailversand: Laden, Prüfen und Speichern
 *
 * 11_SPEC-Mailversand-Einstellungen.md, Abschnitt 5.2. Die Regeln selbst (Prüfung
 * der Eingabe, Vorrang, nodemailer-Optionen, Fehlertexte) stehen ohne Datenbank
 * in `mail-konfiguration.ts`.
 *
 * Grundsätze:
 *
 *  1. **Nichts legt den Versand lahm, was nicht muss.** `ladeMailKonfiguration`
 *     wirft nie.
 *     - Ist die gespeicherte Zeile ungültig oder das Passwort nicht zu
 *       entschlüsseln (etwa nach einem neuen ENCRYPTION_KEY), geht eine Warnung
 *       ins Log und die `.env` gilt. Das ist ein dauerhafter Zustand.
 *     - Scheitert dagegen nur das Lesen (Verbindungsabbruch, Neustart der
 *       Datenbank), gilt der zuletzt gelesene Stand weiter, und der Prozess
 *       versucht es nach `ZWISCHENSPEICHER_FEHLER_MS` erneut. Erst wenn er noch nie
 *       gelesen hat, gilt die `.env` (Nachtrag P6, E-32).
 *  2. **Änderungen ohne Neustart.** Jeder Prozess (App und Worker) hält die
 *     Konfiguration höchstens `ZWISCHENSPEICHER_MS` lang; danach liest er sie neu.
 *     Der Prozess, der speichert, vergisst sie sofort.
 *  3. **Gespeichert wird nur, was geprüft ist.** `speichereMailKonfiguration`
 *     prüft die Verbindung vorher; scheitert das, bleibt die bisherige
 *     Konfiguration aktiv. Lässt sich die bisherige nicht lesen, wird ebenfalls
 *     nichts gespeichert (E-33): Ohne sie ginge die Warnung nach E-27 über den
 *     falschen Zugang.
 *
 * Audit, Warnung an Administratoren und Schulleitung (E-27), Drossel und die
 * Abläufe der API stehen in `mail-einstellungen-io.ts`.
 */

import type { MailKonfiguration } from "@prisma/client";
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
  type GespeichertePostfaecher,
  type GespeicherteMailWerte,
  type MailEingabeFeld,
  type MailFehlerErklaerung,
  type SmtpZugang,
} from "@/lib/mail-konfiguration";

/** Wie lange ein Prozess die Konfiguration hält, bevor er sie neu liest. */
export const ZWISCHENSPEICHER_MS = 30_000;

/**
 * Wie lange ein Prozess nach einem Lesefehler wartet, bevor er es erneut
 * versucht (Nachtrag P6, E-32). Kurz, damit nach einem Aussetzer kaum eine Mail
 * verloren geht; lang genug, dass ein Ausfall die Datenbank nicht mit Anfragen
 * überzieht.
 */
export const ZWISCHENSPEICHER_FEHLER_MS = 5_000;

const ZEILE_ID = 1;

/** Liest die gespeicherte Zeile. Einen eigenen Leser geben nur die Prüfskripte mit. */
export type ZeilenLeser = () => Promise<MailKonfiguration | null>;

const leseZeile: ZeilenLeser = () => prisma.mailKonfiguration.findUnique({ where: { id: ZEILE_ID } });

// -----------------------------------------------------------------------------
// Laden
// -----------------------------------------------------------------------------

let zwischenspeicher: { geladenAm: number; haltbarMs: number; stand: AufgeloesteMailKonfiguration } | null = null;
/**
 * Das Ergebnis des letzten Ladens ohne Lesefehler. Scheitert das Lesen, gilt es
 * weiter (E-32): Ändern lässt es sich nur über dieselbe Datenbank.
 */
let letzterGelesenerStand: AufgeloesteMailKonfiguration | null = null;
/** Ein laufendes Laden teilen sich alle, die gleichzeitig fragen. */
let laufendesLaden: Promise<AufgeloesteMailKonfiguration> | null = null;
/** Zählt `vergissMailKonfiguration` — ein Laden von davor darf das Ergebnis nicht mehr ablegen. */
let generation = 0;
/** Die zuletzt gemeldete Störung — dieselbe nicht alle 30 Sekunden erneut ins Log. */
let gemeldeteStoerung: string | null = null;

/**
 * Die gültige Mail-Konfiguration dieses Prozesses (E-25: Einstellungen vor
 * `.env`). Wirft nie: Scheitert das Lesen, gilt der zuletzt gelesene Stand, im
 * schlimmsten Fall die `.env`.
 *
 * `jetzt` und `lese` nur für die Prüfskripte (Ablauf des Zwischenspeichers ohne
 * Warten, Lesefehler nachstellen).
 */
export async function ladeMailKonfiguration(
  jetzt: number = Date.now(),
  lese: ZeilenLeser = leseZeile,
): Promise<AufgeloesteMailKonfiguration> {
  if (zwischenspeicher && jetzt - zwischenspeicher.geladenAm < zwischenspeicher.haltbarMs) return zwischenspeicher.stand;
  if (!laufendesLaden) {
    const meineGeneration = generation;
    const beginn = Date.now();
    laufendesLaden = ladeFrisch(lese)
      .then(({ stand, gelesen }) => {
        if (meineGeneration === generation) {
          // Einen Lesefehler nur kurz halten, danach soll der nächste Versuch
          // kommen — gezählt ab dem Ende des gescheiterten Lesens. Scheitert es
          // erst an der Zeitgrenze der Datenbankverbindung (5 bis 10 Sekunden),
          // wäre der Eintrag sonst beim Ablegen schon abgelaufen, und jeder
          // Aufrufer wartete die Zeitgrenze erneut ab.
          zwischenspeicher = gelesen
            ? { geladenAm: jetzt, haltbarMs: ZWISCHENSPEICHER_MS, stand }
            : { geladenAm: jetzt + (Date.now() - beginn), haltbarMs: ZWISCHENSPEICHER_FEHLER_MS, stand };
          if (gelesen) letzterGelesenerStand = stand;
        }
        return stand;
      })
      .finally(() => {
        if (meineGeneration === generation) laufendesLaden = null;
      });
  }
  return laufendesLaden;
}

/**
 * Vergisst die gehaltene Konfiguration samt dem zuletzt gelesenen Stand — der
 * nächste Aufruf liest neu. Außer den Prüfskripten ruft das nur das Speichern
 * auf, und das setzt den zuletzt gelesenen Stand gleich wieder.
 */
export function vergissMailKonfiguration(): void {
  generation++;
  zwischenspeicher = null;
  laufendesLaden = null;
  letzterGelesenerStand = null;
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

/**
 * Postfach der Finanzbuchhaltung (E-48: aus den Einstellungen, sonst
 * FIBU_EMAIL). Dorthin gehen genehmigte Honorar-Abrechnungen mit IBAN und
 * Belegen; fehlt sie, bleibt der Versand sichtbar offen.
 */
export async function fibuAdresse(): Promise<string | null> {
  return (await ladeMailKonfiguration()).fibu?.adresse ?? null;
}

/** Code eines Fehlers fürs Log — keine Meldung, die Werte enthalten könnte. */
function codeFuersLog(fehler: unknown): string {
  if (fehler && typeof fehler === "object" && typeof (fehler as { code?: unknown }).code === "string") {
    return (fehler as { code: string }).code;
  }
  return fehler instanceof Error ? fehler.name : "unbekannt";
}

function loeseAuf(
  gespeichert: GespeicherteMailWerte | null,
  postfaecher: GespeichertePostfaecher | null,
  stoerung: string | null,
): AufgeloesteMailKonfiguration {
  return loeseMailKonfigurationAuf({
    gespeichert,
    gespeicherteDmsAdresse: postfaecher?.dmsEmail ?? null,
    gespeicherteFibuAdresse: postfaecher?.fibuEmail ?? null,
    env: mailUmgebung(process.env),
    standardAbsenderName: EINRICHTUNG.name,
    stoerung,
  });
}

/**
 * Liest die Zeile und löst die Konfiguration auf. Eine ungültige Zeile oder ein
 * nicht entschlüsselbares Passwort ist ein Ergebnis (mit Störung, die `.env`
 * gilt). Scheitert das Lesen selbst, gibt es kein Ergebnis — was dann gilt,
 * entscheidet der Aufrufer.
 */
async function leseStand(
  lese: ZeilenLeser,
): Promise<{ ok: true; stand: AufgeloesteMailKonfiguration } | { ok: false; fehler: unknown }> {
  let zeile: MailKonfiguration | null;
  try {
    zeile = await lese();
  } catch (fehler) {
    return { ok: false, fehler };
  }
  if (!zeile) return { ok: true, stand: loeseAuf(null, null, null) };

  try {
    const geprueft = pruefeGespeicherteZeile(zeile);
    if (!geprueft.ok) {
      return { ok: true, stand: loeseAuf(null, null, `Die gespeicherte Mail-Konfiguration ist ungültig (${geprueft.problem}).`) };
    }
    try {
      const passwort = zeile.passwortVerschluesselt ? entschluesseln(zeile.passwortVerschluesselt) : null;
      return { ok: true, stand: loeseAuf({ ...geprueft.werte, passwort }, geprueft.postfaecher, null) };
    } catch {
      // Die Postfächer hängen nicht am Passwort.
      return {
        ok: true,
        stand: loeseAuf(
          null,
          geprueft.postfaecher,
          "Das gespeicherte SMTP-Passwort lässt sich nicht entschlüsseln (ENCRYPTION_KEY geändert?). " +
            "Bitte unter Einstellungen → E-Mail-Versand neu eingeben.",
        ),
      };
    }
  } catch (fehler) {
    // Eine Zeile, an der schon die Prüfung scheitert, ist so ungültig wie eine,
    // die sie nicht besteht — dauerhaft, kein Lesefehler.
    return { ok: true, stand: loeseAuf(null, null, `Die gespeicherte Mail-Konfiguration ist ungültig (${codeFuersLog(fehler)}).`) };
  }
}

/** `gelesen` ist falsch, wenn das Lesen scheiterte: Dann wird das Ergebnis nur kurz gehalten. */
async function ladeFrisch(lese: ZeilenLeser): Promise<{ stand: AufgeloesteMailKonfiguration; gelesen: boolean }> {
  const gelesen = await leseStand(lese);
  let stand: AufgeloesteMailKonfiguration;
  let stoerung: string | null;
  let gilt: string;

  if (gelesen.ok) {
    stand = gelesen.stand;
    stoerung = stand.stoerung;
    gilt = stand.smtp ? "der SMTP-Zugang aus der .env" : "kein SMTP-Zugang";
  } else {
    stoerung = `Die gespeicherte Mail-Konfiguration lässt sich nicht lesen (${codeFuersLog(gelesen.fehler)}).`;
    if (letzterGelesenerStand) {
      // E-32: Ohne Datenbank kann sich die Konfiguration nicht geändert haben.
      stand = letzterGelesenerStand;
      gilt = "der zuletzt gelesene Stand";
    } else {
      // Noch nie gelesen (Start, Worker vor der Migration): wie bisher die .env.
      stand = loeseAuf(null, null, stoerung);
      gilt = stand.smtp ? "der SMTP-Zugang aus der .env" : "kein SMTP-Zugang";
    }
  }

  if (stoerung && stoerung !== gemeldeteStoerung) {
    console.warn(`[MAIL] ${stoerung} Es gilt ${gilt}.`);
  }
  gemeldeteStoerung = stoerung;
  return { stand, gelesen: gelesen.ok };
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
): Promise<{ ok: true; zugang: SmtpZugang; werte: GespeicherteMailWerte; postfaecher: GespeichertePostfaecher } | EingabeFehler> {
  const eingabe = pruefeMailEingabe(roh);
  if (!eingabe.ok) return { ok: false, art: "EINGABE", fehler: eingabe.fehler };
  const { dmsEmail, fibuEmail, ...werte } = eingabe.werte;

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
  return { ok: true, zugang: zugangAusEinstellungen(mitPasswort), werte: mitPasswort, postfaecher: { dmsEmail, fibuEmail } };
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
  optionen: { pruefe?: (zugang: SmtpZugang) => Promise<VerbindungsErgebnis>; lese?: ZeilenLeser } = {},
): Promise<SpeicherErgebnis> {
  const vorbereitet = await zugangAusEingabe(roh);
  if (!vorbereitet.ok) return vorbereitet;
  const { zugang, werte, postfaecher } = vorbereitet;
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
  // Zugang gehen, der in diesem Moment gilt. Lässt er sich nicht lesen, wird
  // nichts gespeichert (E-33): Sonst ginge die Warnung über den neuen Zugang,
  // und das Audit nennte einen falschen Vorher-Stand. Die API antwortet dann mit
  // dem allgemeinen Fehler (mitFehlerbehandlung).
  const bisher = await leseStand(optionen.lese ?? leseZeile);
  if (!bisher.ok) {
    throw new Error("Die bisherige Mail-Konfiguration lässt sich nicht lesen; es wurde nichts gespeichert.", {
      cause: bisher.fehler,
    });
  }
  const vorher = bisher.stand;

  const daten = {
    host: werte.host,
    port: werte.port,
    verschluesselung: werte.verschluesselung,
    benutzer: werte.benutzer,
    passwortVerschluesselt: passwort ? verschluesseln(passwort) : null,
    absenderName: werte.absenderName,
    absenderAdresse: werte.absenderAdresse,
    antwortAn: werte.antwortAn,
    ...postfaecher,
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
  const nachher = loeseAuf(werte, postfaecher, null);
  // Scheitert gleich danach ein Lesen, soll nicht der alte Zugang zurückkommen.
  letzterGelesenerStand = nachher;
  return { ok: true, vorher, nachher };
}
