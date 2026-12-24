/** POST: Personen in eine eigene Gruppe aufnehmen (`dazu`) oder herausnehmen (`weg`). */

import { NextRequest } from "next/server";
import { z } from "zod";
import { erfolg, fehler, mitFehlerbehandlung } from "@/lib/api";
import { pruefeZugriff } from "@/lib/berechtigung";
import { RECHT } from "@/lib/constants";
import { PersonIds, unbekannteGruppe } from "@/lib/gruppen-antwort";
import { ordneZu } from "@/lib/gruppen-io";

const Eingabe = z.object({ dazu: PersonIds.default([]), weg: PersonIds.default([]) });

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const benutzer = await pruefeZugriff(RECHT.PERSON_BEARBEITEN_ALLE);
  if (benutzer instanceof Response) return benutzer;
  const eingabe = Eingabe.safeParse(await request.json().catch(() => null));
  if (!eingabe.success) return fehler("Ungültige Anfrage.", 400);

  return mitFehlerbehandlung("GRUPPEN", "Die Zuordnung konnte nicht gespeichert werden.", async () => {
    const ergebnis = await ordneZu((await params).id, eingabe.data, benutzer, request.headers);
    return ergebnis ? erfolg(ergebnis) : unbekannteGruppe();
  });
}
