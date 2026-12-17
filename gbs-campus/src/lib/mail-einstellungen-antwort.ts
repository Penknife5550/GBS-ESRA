/**
 * GBS Campus — Mailversand: Ergebnisse der Abläufe als HTTP-Antwort
 *
 * Gemeinsam für die Routen unter /api/einstellungen/mailversand, damit
 * Eingabefehler, Drossel und Verbindungsfehler überall gleich aussehen.
 */

import { fehler, type FehlerDetail } from "@/lib/api";
import type { MailFehlerErklaerung } from "@/lib/mail-konfiguration";
import type { EingabeFehler } from "@/lib/mail-konfiguration-io";

export function eingabeFehler(ergebnis: EingabeFehler) {
  const details: FehlerDetail[] = Object.entries(ergebnis.fehler).map(([feld, meldung]) =>
    feld === "allgemein" ? { meldung: meldung ?? "" } : { feld, meldung: meldung ?? "" },
  );
  return fehler("Bitte die markierten Angaben prüfen.", 400, details);
}

export function gedrosselt() {
  return fehler("Zu viele Versuche. Bitte in einer Stunde erneut versuchen.", 429);
}

/** Die Antwort des Servers (Passwort entfernt) als Detail — für Fachleute, klein dahinter. */
export function verbindungsFehler(einleitung: string, erklaerung: MailFehlerErklaerung, status: number) {
  return fehler(
    `${einleitung} ${erklaerung.meldung}`,
    status,
    erklaerung.antwort ? [{ meldung: `Antwort des Servers: ${erklaerung.antwort}` }] : undefined,
  );
}
