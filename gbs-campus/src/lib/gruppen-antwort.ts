/** GBS Campus — gemeinsame Antworten der Routen für Gruppen */

import { z } from "zod";
import { erfolg, fehler } from "@/lib/api";
import { PERSONEN_MAX } from "@/lib/gruppen";
import type { GruppenErgebnis } from "@/lib/gruppen-io";
import { eingabeFehler } from "@/lib/mail-vorlagen-antwort";

export const PersonIds = z.array(z.string().uuid()).max(PERSONEN_MAX);

export const unbekannteGruppe = () => fehler("Diese Gruppe gibt es nicht mehr.", 404);

export function gruppenAntwort(ergebnis: GruppenErgebnis, status = 200): Response {
  if (ergebnis.ok) return erfolg({ id: ergebnis.id }, status);
  return ergebnis.art === "UNBEKANNT" ? unbekannteGruppe() : eingabeFehler(ergebnis.fehler);
}
