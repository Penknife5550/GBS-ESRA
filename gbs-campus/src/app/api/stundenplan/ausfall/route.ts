import { NextRequest } from "next/server";
import { z } from "zod";
import { pruefeZugriff } from "@/lib/berechtigung";
import { erfolg, fehler, mitFehlerbehandlung } from "@/lib/api";
import { RECHT } from "@/lib/constants";
import { nimmAusfallZurueck } from "@/lib/dozent-abend-io";

const schema = z.object({ terminIds: z.array(z.string().uuid()).min(1).max(20) });

/** „Kommt doch“: Die Schule nimmt die Ausfallmeldung eines Dozenten zurück. */
export async function DELETE(request: NextRequest) {
  const benutzer = await pruefeZugriff(RECHT.SEMESTER_VERWALTEN);
  if (benutzer instanceof Response) return benutzer;

  const geprueft = schema.safeParse(await request.json().catch(() => null));
  if (!geprueft.success) return fehler("Ungültige Anfrage.", 400);

  return mitFehlerbehandlung("AUSFALL", "Die Meldung konnte nicht zurückgenommen werden.", async () =>
    erfolg(await nimmAusfallZurueck({ terminIds: geprueft.data.terminIds, akteurId: benutzer.id, headers: request.headers })),
  );
}
