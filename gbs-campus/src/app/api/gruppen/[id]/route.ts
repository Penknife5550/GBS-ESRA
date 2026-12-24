/** PUT: Name und Beschreibung einer eigenen Gruppe ändern. DELETE: Gruppe löschen, die Personen bleiben. */

import { NextRequest } from "next/server";
import { z } from "zod";
import { erfolg, fehler, mitFehlerbehandlung } from "@/lib/api";
import { pruefeZugriff } from "@/lib/berechtigung";
import { RECHT } from "@/lib/constants";
import { gruppenAntwort, unbekannteGruppe } from "@/lib/gruppen-antwort";
import { aendereGruppe, loescheGruppe } from "@/lib/gruppen-io";

type Kontext = { params: Promise<{ id: string }> };

const Eingabe = z.object({ name: z.string().max(1_000), beschreibung: z.string().max(5_000).default("") });

export async function PUT(request: NextRequest, { params }: Kontext) {
  const benutzer = await pruefeZugriff(RECHT.PERSON_BEARBEITEN_ALLE);
  if (benutzer instanceof Response) return benutzer;
  const eingabe = Eingabe.safeParse(await request.json().catch(() => null));
  if (!eingabe.success) return fehler("Ungültige Anfrage.", 400);

  return mitFehlerbehandlung("GRUPPEN", "Die Gruppe konnte nicht geändert werden.", async () =>
    gruppenAntwort(await aendereGruppe((await params).id, eingabe.data, benutzer, request.headers)),
  );
}

export async function DELETE(request: NextRequest, { params }: Kontext) {
  const benutzer = await pruefeZugriff(RECHT.PERSON_BEARBEITEN_ALLE);
  if (benutzer instanceof Response) return benutzer;

  return mitFehlerbehandlung("GRUPPEN", "Die Gruppe konnte nicht gelöscht werden.", async () => {
    const { id } = await params;
    return (await loescheGruppe(id, benutzer, request.headers)) ? erfolg({ id }) : unbekannteGruppe();
  });
}
