/**
 * GBS Campus — Mailtexte pflegen: Ergebnisse als HTTP-Antwort
 *
 * Gemeinsam für die Routen unter /api/einstellungen/mails.
 */

import { erfolg, fehler, nieErreicht, type FehlerDetail } from "@/lib/api";
import type { SpeicherErgebnis } from "@/lib/mail-vorlagen-pflege";

export function unbekannteMail() {
  return fehler("Diese Mail gibt es nicht.", 404);
}

/** Je Feld eine Meldung — der Editor zeigt sie unter dem Feld. */
export function eingabeFehler(ergebnis: Partial<Record<string, string>>) {
  const details: FehlerDetail[] = Object.entries(ergebnis).map(([feld, meldung]) => ({ feld, meldung: meldung ?? "" }));
  return fehler("Bitte die markierten Angaben prüfen.", 400, details);
}

export function speicherAntwort(ergebnis: SpeicherErgebnis) {
  if (ergebnis.ok) return erfolg({ gespeichert: true, stand: ergebnis.stand });
  switch (ergebnis.art) {
    case "UNBEKANNT":
      return unbekannteMail();
    case "EINGABE":
      return eingabeFehler(ergebnis.fehler);
    case "VERALTET":
      return fehler(
        "Diese Mail wurde inzwischen von jemand anderem geändert. Ihr Text steht noch hier: Bitte kopieren Sie ihn heraus " +
          "und laden Sie die Seite dann neu.",
        409,
      );
    default:
      return nieErreicht(ergebnis);
  }
}
