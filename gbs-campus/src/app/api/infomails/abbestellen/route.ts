/**
 * POST: Infomails über den Link in der Mail ab- oder wieder anbestellen.
 *
 * Ohne Anmeldung: Die Unterschrift im Link ist der Nachweis (`abbestellToken`).
 * Bewusst POST von einer Seite mit Knopf statt sofort beim Öffnen — sonst
 * bestellte schon der Link-Scanner des Postfachs ab.
 */

import { NextRequest } from "next/server";
import { z } from "zod";
import { erfolg, fehler, mitFehlerbehandlung } from "@/lib/api";
import { personAusToken, setzeAbbestellt } from "@/lib/infomail-io";

const Eingabe = z.object({ token: z.string().max(200), abbestellt: z.boolean() });

const UNGUELTIG =
  "Dieser Link ist ungültig. Bitte öffnen Sie ihn vollständig aus der E-Mail, oder antworten Sie einfach auf die E-Mail — dann tragen wir es für Sie ein.";

export async function POST(request: NextRequest) {
  const eingabe = Eingabe.safeParse(await request.json().catch(() => null));
  if (!eingabe.success) return fehler(UNGUELTIG, 400);
  const personId = personAusToken(eingabe.data.token);
  if (!personId) return fehler(UNGUELTIG, 401);

  return mitFehlerbehandlung("INFOMAIL", "Das konnte nicht gespeichert werden.", async () => {
    const ergebnis = await setzeAbbestellt(personId, eingabe.data.abbestellt, null, request.headers);
    return ergebnis === "OK" ? erfolg({ abbestellt: eingabe.data.abbestellt }) : fehler(UNGUELTIG, 401);
  });
}
