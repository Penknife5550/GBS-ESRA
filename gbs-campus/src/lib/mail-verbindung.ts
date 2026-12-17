/**
 * GBS Campus — Mailversand: Verbindung prüfen
 *
 * Eigenes Modul ohne Datenbank, damit die Prüfskripte es ohne Datenbank gegen
 * einen Schein-Mailserver laufen lassen können. Genutzt von
 * `speichereMailKonfiguration` (mail-konfiguration-io.ts) und ab P2 von der
 * Route „Verbindung prüfen“.
 */

import nodemailer from "nodemailer";
import {
  erklaereMailFehler,
  pruefOptionen,
  VERSAND_ZEITGRENZEN,
  type MailFehlerErklaerung,
  type SmtpZugang,
} from "@/lib/mail-konfiguration";

export type VerbindungsErgebnis = { ok: true } | ({ ok: false } & MailFehlerErklaerung);

/**
 * Baut eine Verbindung auf, verschlüsselt sie und meldet sich an
 * (nodemailer `verify()`) — ohne eine Mail zu verschicken. Ein eigener
 * Transport ohne Pool, der danach geschlossen wird.
 *
 * Der Port wird hier nicht geprüft: Aufrufer reichen nur Zugänge herein, die
 * `pruefeMailEingabe` bestanden haben (`speichereMailKonfiguration`, ab P2 die
 * Route „Verbindung prüfen“).
 */
export async function pruefeVerbindung(
  zugang: SmtpZugang,
  zeitgrenzen: typeof VERSAND_ZEITGRENZEN = VERSAND_ZEITGRENZEN,
): Promise<VerbindungsErgebnis> {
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
