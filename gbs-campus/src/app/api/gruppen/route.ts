/** POST: eigene Gruppe anlegen, gleich mit den Personen darin. */

import { NextRequest } from "next/server";
import { z } from "zod";
import { fehler, mitFehlerbehandlung } from "@/lib/api";
import { pruefeZugriff } from "@/lib/berechtigung";
import { RECHT } from "@/lib/constants";
import { PersonIds, gruppenAntwort } from "@/lib/gruppen-antwort";
import { legeGruppeAn } from "@/lib/gruppen-io";

const Eingabe = z.object({
  name: z.string().max(1_000),
  beschreibung: z.string().max(5_000).default(""),
  personIds: PersonIds.default([]),
});

export async function POST(request: NextRequest) {
  const benutzer = await pruefeZugriff(RECHT.PERSON_BEARBEITEN_ALLE);
  if (benutzer instanceof Response) return benutzer;
  const eingabe = Eingabe.safeParse(await request.json().catch(() => null));
  if (!eingabe.success) return fehler("Ungültige Anfrage.", 400);

  return mitFehlerbehandlung("GRUPPEN", "Die Gruppe konnte nicht angelegt werden.", async () =>
    gruppenAntwort(await legeGruppeAn(eingabe.data, benutzer, request.headers), 201),
  );
}
