/** GBS Campus — gemeinsame Eingaben und Antworten der Routen für Infomails */

import { z } from "zod";
import { fehler } from "@/lib/api";
import { eingabeFehler } from "@/lib/mail-vorlagen-antwort";
import { pruefeEmailAdresse } from "@/lib/pruefwerte";

/** Großzügiger als die Regeln in `infomail.ts`: Die sagen verständlich, was zu lang ist. */
export const InfomailText = z.object({
  betreff: z.string().max(2_000),
  text: z.string().max(100_000),
  antwortAn: z.string().max(500).default(""),
});

/** Leer heißt: die Antwortadresse des Mailversands gilt. */
export function leseAntwortAn(eingabe: string): { ok: true; adresse: string | null } | { ok: false; antwort: Response } {
  if (!eingabe.trim()) return { ok: true, adresse: null };
  const geprueft = pruefeEmailAdresse(eingabe);
  if (geprueft.ok) return { ok: true, adresse: geprueft.email };
  return { ok: false, antwort: eingabeFehler({ antwortAn: geprueft.meldung }) };
}

export const nichtEingerichtet = () =>
  fehler("Es ist noch kein E-Mail-Versand eingerichtet. Das macht die Administration in den Einstellungen.", 409);
