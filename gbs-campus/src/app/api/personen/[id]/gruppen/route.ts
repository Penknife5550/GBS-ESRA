/** PUT: die eigenen Gruppen einer Person setzen (Häkchenliste in der Akte). */

import { NextRequest } from "next/server";
import { z } from "zod";
import { erfolg, fehler, mitFehlerbehandlung } from "@/lib/api";
import { pruefeZugriff } from "@/lib/berechtigung";
import { RECHT } from "@/lib/constants";
import { setzeGruppenDerPerson } from "@/lib/gruppen-io";

const Eingabe = z.object({ gruppenIds: z.array(z.string().uuid()).max(500) });

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const benutzer = await pruefeZugriff(RECHT.PERSON_BEARBEITEN_ALLE);
  if (benutzer instanceof Response) return benutzer;
  const eingabe = Eingabe.safeParse(await request.json().catch(() => null));
  if (!eingabe.success) return fehler("Ungültige Anfrage.", 400);

  return mitFehlerbehandlung("GRUPPEN", "Die Gruppen konnten nicht gespeichert werden.", async () => {
    const { id } = await params;
    const gesetzt = await setzeGruppenDerPerson(id, eingabe.data.gruppenIds, benutzer, request.headers);
    return gesetzt ? erfolg({ id }) : fehler("Diese Person lässt sich keiner Gruppe zuordnen.", 409);
  });
}
