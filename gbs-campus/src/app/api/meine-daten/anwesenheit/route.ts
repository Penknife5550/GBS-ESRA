import { NextRequest } from "next/server";
import { z } from "zod";
import { pruefeZugriff } from "@/lib/berechtigung";
import { erfolg, fehler } from "@/lib/api";
import { RECHT } from "@/lib/constants";
import { SELBST_STATUS } from "@/lib/selbstbestaetigung";
import { bestaetigeEigeneAnwesenheit } from "@/lib/stundenplan-io";

// Nur die zwei positiven Zustände (Quelle: SELBST_STATUS): „entschuldigt"
// entscheidet die Schule, „gefehlt" bestätigt niemand über sich selbst. Ein
// anderer Wert wird schon hier mit 400 abgewiesen und erreicht die Fachlogik
// gar nicht.
const schema = z.object({
  terminId: z.string().uuid(),
  status: z.enum(SELBST_STATUS),
});

/**
 * Selbstbestätigung der eigenen Anwesenheit an einem vergangenen
 * Unterrichtsabend. Der Teilnehmer setzt ausschließlich seinen eigenen Eintrag;
 * die drei Regeln (erlaubter Status, Abend liegt zurück, kein von der Verwaltung
 * erfasster Eintrag) prüft `bestaetigeEigeneAnwesenheit`.
 */
export async function POST(request: NextRequest) {
  const benutzer = await pruefeZugriff(RECHT.PERSON_BEARBEITEN_EIGENE);
  if (benutzer instanceof Response) return benutzer;

  const geprueft = schema.safeParse(await request.json().catch(() => null));
  if (!geprueft.success) return fehler("Ungültige Anfrage.", 400);

  const ergebnis = await bestaetigeEigeneAnwesenheit(
    benutzer.id,
    geprueft.data.terminId,
    geprueft.data.status,
    request.headers,
  );

  if ("fehler" in ergebnis) {
    switch (ergebnis.fehler) {
      case "status_ungueltig":
        return fehler("Für Sie sind nur anwesend und nachgearbeitet möglich.", 400);
      case "termin_fehlt":
        return fehler("Diesen Unterrichtsabend gibt es nicht.", 404);
      case "nicht_eingeschrieben":
        return fehler("Dieser Abend gehört nicht zu einem Ihrer Semester.", 404);
      case "abgesagt":
        return fehler("Dieser Abend ist abgesagt.", 409);
      case "zukunft":
        return fehler("Dieser Abend hat noch nicht stattgefunden.", 409);
      case "fremd_erfasst":
        return fehler("Für diesen Abend hat die Schule die Anwesenheit bereits erfasst.", 409);
    }
  }

  return erfolg(ergebnis);
}
