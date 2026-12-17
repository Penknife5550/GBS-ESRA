/**
 * GBS Campus — Mailversand: Verbindung prüfen
 *
 * Eigenes Modul ohne Datenbank, damit die Prüfskripte es ohne Datenbank gegen
 * einen Schein-Mailserver laufen lassen können. Genutzt von
 * `speichereMailKonfiguration` (mail-konfiguration-io.ts) und ab P2 von der
 * Route „Verbindung prüfen“.
 */

import { lookup, resolve4, resolve6 } from "dns/promises";
import nodemailer from "nodemailer";
import {
  erklaereMailFehler,
  istGesperrteZieladresse,
  istGesperrterZielname,
  pruefOptionen,
  VERSAND_ZEITGRENZEN,
  ZIEL_GESPERRT_CODE,
  ZIEL_GESPERRT_MELDUNG,
  type MailFehlerErklaerung,
  type SmtpZugang,
} from "@/lib/mail-konfiguration";

export type VerbindungsErgebnis = { ok: true } | ({ ok: false } & MailFehlerErklaerung);

/** Alle Adressen eines Namens. Scheitert die Auflösung, eben keine. */
export type Aufloeser = (host: string) => Promise<string[]>;

/**
 * Beide Wege, die nodemailer nimmt: zuerst DNS (`resolve4`/`resolve6`), und nur
 * wenn das nichts liefert `dns.lookup` mit `/etc/hosts`. Geprüft wird deshalb
 * die Vereinigung — sonst fände ein Name, der nur in `/etc/hosts` steht oder nur
 * im DNS, an der Sperre vorbei.
 */
const standardAufloeser: Aufloeser = async (host) => {
  const [v4, v6, nachgeschlagen] = await Promise.all([
    mitFrist(resolve4(host)),
    mitFrist(resolve6(host)),
    mitFrist(lookup(host, { all: true }).then((liste) => liste.map((a) => a.address))),
  ]);
  return [...v4, ...v6, ...nachgeschlagen];
};

/**
 * Höchstens so lange je Abfrage. Antwortet der DNS-Server gar nicht, wartete
 * sonst jede Abfrage nach `resolv.conf` womöglich über zehn Sekunden — zusätzlich
 * zu nodemailer, das danach selbst auflöst, und innerhalb der Zeit, die der
 * Browser beim Speichern wartet.
 */
const AUFLOESEN_FRIST_MS = 3_000;

function mitFrist(abfrage: Promise<string[]>): Promise<string[]> {
  let zeitgeber: ReturnType<typeof setTimeout> | undefined;
  const frist = new Promise<string[]>((fertig) => {
    zeitgeber = setTimeout(() => fertig([]), AUFLOESEN_FRIST_MS);
  });
  return Promise.race([abfrage.catch(() => [] as string[]), frist]).finally(() => clearTimeout(zeitgeber));
}

/**
 * Das gesperrte Ziel, auf das `host` zeigt (`istGesperrteZieladresse`), sonst
 * null. Der Name selbst wird vor jeder Auflösung geprüft (localhost, IP-Adresse).
 * Löst sich der Name gar nicht auf, entscheidet danach nodemailer (EDNS).
 *
 * Grenze: Geprüft wird beim Prüfen und Speichern. Wer das DNS des eingetragenen
 * Namens selbst steuert, kann ihn danach umbiegen; der spätere Versand löst den
 * Namen neu auf, und eine Antwort nach der Frist (`AUFLOESEN_FRIST_MS`) zählt
 * nicht. Das schützt vor dem bequemen Abtasten des eigenen Servers, nicht vor
 * einem Admin, der zusätzlich das DNS kontrolliert.
 */
export async function gesperrtesZiel(host: string, aufloeser: Aufloeser = standardAufloeser): Promise<string | null> {
  if (istGesperrterZielname(host)) return host;
  const adressen = await aufloeser(host).catch(() => [] as string[]);
  return adressen.find(istGesperrteZieladresse) ?? null;
}

/**
 * Baut eine Verbindung auf, verschlüsselt sie und meldet sich an
 * (nodemailer `verify()`) — ohne eine Mail zu verschicken. Ein eigener
 * Transport ohne Pool, der danach geschlossen wird.
 *
 * Vorher die Zielsperre: Zeigt der Name auf den Server des Portals selbst,
 * entsteht gar keine Verbindung. `interneZieleErlauben` gibt es nur für die
 * Prüfskripte, deren Schein-Mailserver auf 127.0.0.1 lauscht; der Code der
 * Anwendung setzt es nie (geprüft in pruefe-mailversand.ts).
 *
 * Der Port wird hier nicht geprüft: Aufrufer reichen nur Zugänge herein, die
 * `pruefeMailEingabe` bestanden haben (`speichereMailKonfiguration`, ab P2 die
 * Route „Verbindung prüfen“).
 */
export async function pruefeVerbindung(
  zugang: SmtpZugang,
  zeitgrenzen: typeof VERSAND_ZEITGRENZEN = VERSAND_ZEITGRENZEN,
  optionen: { interneZieleErlauben?: boolean } = {},
): Promise<VerbindungsErgebnis> {
  if (!optionen.interneZieleErlauben) {
    const ziel = await gesperrtesZiel(zugang.host);
    if (ziel) {
      return {
        ok: false,
        code: ZIEL_GESPERRT_CODE,
        meldung: ZIEL_GESPERRT_MELDUNG,
        antwort: ziel === zugang.host ? zugang.host : `${zugang.host} → ${ziel}`,
      };
    }
  }

  const transport = nodemailer.createTransport(pruefOptionen(zugang, zeitgrenzen));
  try {
    await transport.verify();
    return { ok: true };
  } catch (fehler) {
    return { ok: false, ...erklaereMailFehler(fehler, [zugang.passwort]) };
  } finally {
    transport.close();
  }
}
