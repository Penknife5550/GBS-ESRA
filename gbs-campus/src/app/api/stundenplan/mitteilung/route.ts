import { NextRequest } from "next/server";
import { z } from "zod";
import { MitgeteilterStandSchema } from "@/lib/abend-antwort";
import { mitteilungNichtNoetig } from "@/lib/abend-aenderung-io";
import { pruefeZugriff } from "@/lib/berechtigung";
import { erfolg, fehler, mitFehlerbehandlung } from "@/lib/api";
import { RECHT } from "@/lib/constants";

const schema = z.object({ stand: MitgeteilterStandSchema });

/**
 * „Keine E-Mail nötig“ zu einer Absage oder Verlegung: Die Erinnerung verschwindet.
 * Wer Infomails senden darf, entscheidet auch, dass keine rausgeht.
 */
export async function POST(request: NextRequest) {
  const benutzer = await pruefeZugriff(RECHT.MAIL_VERTEILER_SENDEN);
  if (benutzer instanceof Response) return benutzer;

  const geprueft = schema.safeParse(await request.json().catch(() => null));
  if (!geprueft.success) return fehler("Ungültige Anfrage.", 400);

  return mitFehlerbehandlung("MITTEILUNG", "Das konnte nicht gespeichert werden.", async () =>
    erfolg(await mitteilungNichtNoetig({ stand: geprueft.data.stand, akteurId: benutzer.id, headers: request.headers })),
  );
}
