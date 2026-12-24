import { NextRequest } from "next/server";
import { z } from "zod";
import { pruefeZugriff } from "@/lib/berechtigung";
import { erfolg, fehler, mitFehlerbehandlung } from "@/lib/api";
import { RECHT } from "@/lib/constants";
import { KM_SATZ_MAX_CENT } from "@/lib/fahrtkosten";
import { statusFuer } from "@/lib/honorar-korrektur";
import { trageKmSatzEin } from "@/lib/verkehrsmittel-io";

const schema = z.object({ centJeKm: z.number().int().min(0).max(KM_SATZ_MAX_CENT), gueltigAb: z.string().max(10) });

/** Trägt einen neuen Kilometersatz ein. Alte Sätze bleiben stehen; es gilt der am Fahrttag. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const benutzer = await pruefeZugriff(RECHT.HONORAR_SATZ_GENEHMIGEN);
  if (benutzer instanceof Response) return benutzer;

  const geprueft = schema.safeParse(await request.json().catch(() => null));
  if (!geprueft.success) return fehler("Ungültige Anfrage.", 400);

  return mitFehlerbehandlung("VERKEHRSMITTEL", "Der Satz konnte nicht gespeichert werden.", async () => {
    const { id } = await params;
    const ergebnis = await trageKmSatzEin(id, geprueft.data, { id: benutzer.id, headers: request.headers });
    return ergebnis.ok ? erfolg({ id }, 201) : fehler(ergebnis.meldung, statusFuer(ergebnis.code));
  });
}
