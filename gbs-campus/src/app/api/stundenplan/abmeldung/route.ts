import { NextRequest } from "next/server";
import { z } from "zod";
import { pruefeZugriff } from "@/lib/berechtigung";
import { setzeAbmeldungDurchSchule } from "@/lib/abend-aenderung-io";
import { erfolg, fehler, mitFehlerbehandlung } from "@/lib/api";
import { RECHT } from "@/lib/constants";

// Wie beim Teilnehmer selbst: kein Feld für einen Grund, und `strict` weist jedes weitere ab.
const schema = z.object({ teilnahmeId: z.string().uuid(), terminId: z.string().uuid(), kommt: z.boolean() }).strict();

/** Die Schule meldet jemanden für einen kommenden Abend ab, der angerufen hat — oder nimmt es zurück. */
export async function POST(request: NextRequest) {
  const benutzer = await pruefeZugriff(RECHT.SEMESTER_VERWALTEN);
  if (benutzer instanceof Response) return benutzer;

  const geprueft = schema.safeParse(await request.json().catch(() => null));
  if (!geprueft.success) return fehler("Ungültige Anfrage.", 400);
  const { teilnahmeId, terminId, kommt } = geprueft.data;

  return mitFehlerbehandlung("ABMELDUNG", "Das konnte nicht gespeichert werden.", async () => {
    const ergebnis = await setzeAbmeldungDurchSchule(teilnahmeId, terminId, kommt, new Date());
    if ("nein" in ergebnis) return fehler(ergebnis.nein.meldung, ergebnis.nein.status);
    return erfolg(ergebnis);
  });
}
