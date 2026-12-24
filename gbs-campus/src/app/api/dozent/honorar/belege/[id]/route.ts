import { NextRequest } from "next/server";
import { pruefeZugriff } from "@/lib/berechtigung";
import { RECHT } from "@/lib/constants";
import { loescheFreienBeleg } from "@/lib/fahrt-beleg-io";
import { erfolg, mitFehlerbehandlung } from "@/lib/api";

/**
 * Entfernt einen Beleg, der noch an keinem Antrag hängt. Hängt er schon an einem,
 * ist das kein Fehler: Er fällt weg, sobald der geänderte Antrag ohne ihn kommt.
 */
export async function DELETE(_request: NextRequest, kontext: { params: Promise<{ id: string }> }) {
  const benutzer = await pruefeZugriff(RECHT.HONORAR_BEANTRAGEN_EIGENE);
  if (benutzer instanceof Response) return benutzer;
  const { id } = await kontext.params;
  return mitFehlerbehandlung("FAHRTBELEG", "Der Beleg konnte nicht entfernt werden.", async () =>
    erfolg({ entfernt: await loescheFreienBeleg({ dozentId: benutzer.id, belegId: id }) }),
  );
}
