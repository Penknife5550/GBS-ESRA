/** POST: Betreff und Text einer Mail auf den Standard zurücksetzen. Empfänger und An/Aus bleiben. */

import { NextRequest } from "next/server";
import { z } from "zod";
import { pruefeZugriff } from "@/lib/berechtigung";
import { RECHT } from "@/lib/constants";
import { fehler, mitFehlerbehandlung } from "@/lib/api";
import { speicherAntwort } from "@/lib/mail-vorlagen-antwort";
import { setzeVorlageZurueck } from "@/lib/mail-vorlagen-pflege";

const Eingabe = z.object({ stand: z.string().datetime().nullable() });

export async function POST(request: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const benutzer = await pruefeZugriff(RECHT.MAIL_VORLAGEN_BEARBEITEN);
  if (benutzer instanceof Response) return benutzer;

  const geprueft = Eingabe.safeParse(await request.json().catch(() => null));
  if (!geprueft.success) return fehler("Ungültige Anfrage.", 400);

  return mitFehlerbehandlung("MAILVORLAGEN", "Der Standardtext konnte nicht wiederhergestellt werden.", async () =>
    speicherAntwort(await setzeVorlageZurueck((await params).code, geprueft.data.stand, benutzer, request.headers)),
  );
}
