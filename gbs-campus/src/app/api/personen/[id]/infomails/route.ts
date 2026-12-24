/** PUT: in der Akte vermerken, dass jemand keine Infomails mehr möchte (Anruf, Gespräch) — oder doch wieder. */

import { NextRequest } from "next/server";
import { z } from "zod";
import { erfolg, fehler, mitFehlerbehandlung } from "@/lib/api";
import { pruefeZugriff } from "@/lib/berechtigung";
import { RECHT } from "@/lib/constants";
import { setzeAbbestellt } from "@/lib/infomail-io";

const Eingabe = z.object({ abbestellt: z.boolean() });

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const benutzer = await pruefeZugriff(RECHT.PERSON_BEARBEITEN_ALLE);
  if (benutzer instanceof Response) return benutzer;
  const eingabe = Eingabe.safeParse(await request.json().catch(() => null));
  if (!eingabe.success) return fehler("Ungültige Anfrage.", 400);

  return mitFehlerbehandlung("INFOMAIL", "Das konnte nicht gespeichert werden.", async () => {
    const ergebnis = await setzeAbbestellt((await params).id, eingabe.data.abbestellt, benutzer.id, request.headers);
    return ergebnis === "OK" ? erfolg(eingabe.data) : fehler("Diese Person gibt es nicht mehr.", 404);
  });
}
