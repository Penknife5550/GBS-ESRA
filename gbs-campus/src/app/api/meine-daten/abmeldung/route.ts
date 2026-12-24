import { NextRequest } from "next/server";
import { z } from "zod";
import { pruefeZugriff } from "@/lib/berechtigung";
import { setzeAbmeldung } from "@/lib/abend-aenderung-io";
import { erfolg, fehler, mitFehlerbehandlung } from "@/lib/api";
import { RECHT } from "@/lib/constants";

// Bewusst ohne Feld für einen Grund: „krank“ wäre eine Gesundheitsangabe, und die
// Schule braucht sie nicht. `strict` weist jedes weitere Feld ab.
const schema = z.object({ terminId: z.string().uuid(), kommt: z.boolean() }).strict();

/** „Ich kann nicht kommen“ für einen kommenden Abend — oder doch. Gilt nur für die eigene Person. */
export async function POST(request: NextRequest) {
  const benutzer = await pruefeZugriff(RECHT.PERSON_BEARBEITEN_EIGENE);
  if (benutzer instanceof Response) return benutzer;

  const geprueft = schema.safeParse(await request.json().catch(() => null));
  if (!geprueft.success) return fehler("Ungültige Anfrage.", 400);

  return mitFehlerbehandlung("ABMELDUNG", "Das konnte nicht gespeichert werden.", async () => {
    const ergebnis = await setzeAbmeldung(benutzer.id, geprueft.data.terminId, geprueft.data.kommt, new Date());
    if ("nein" in ergebnis) return fehler(ergebnis.nein.meldung, ergebnis.nein.status);
    return erfolg(ergebnis);
  });
}
