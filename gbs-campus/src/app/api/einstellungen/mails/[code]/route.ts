/** PUT: Text, Empfänger und An/Aus einer automatischen Mail speichern (Einstellungen → E-Mails). */

import { NextRequest } from "next/server";
import { z } from "zod";
import { pruefeZugriff } from "@/lib/berechtigung";
import { RECHT } from "@/lib/constants";
import { fehler, mitFehlerbehandlung } from "@/lib/api";
import { speicherAntwort } from "@/lib/mail-vorlagen-antwort";
import { speichereVorlage } from "@/lib/mail-vorlagen-pflege";

// Nur die Form; was erlaubt ist, entscheidet `pruefeAnpassung`. Die Grenzen
// hier liegen darüber, damit die genauere Meldung von dort kommt.
const Eingabe = z.object({
  betreff: z.string().max(2_000),
  text: z.string().max(50_000),
  aktiv: z.boolean(),
  rollen: z.array(z.string().max(50)).max(10),
  kopienAn: z.array(z.string().max(320)).max(50),
  antwortAn: z.string().max(320),
  /** Zeitstempel der Fassung, die der Bedienende vor sich hatte; `null` ohne Anpassung. */
  stand: z.string().datetime().nullable(),
});

export async function PUT(request: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const benutzer = await pruefeZugriff(RECHT.MAIL_VORLAGEN_BEARBEITEN);
  if (benutzer instanceof Response) return benutzer;

  const geprueft = Eingabe.safeParse(await request.json().catch(() => null));
  if (!geprueft.success) return fehler("Ungültige Anfrage.", 400);

  const { stand, ...eingabe } = geprueft.data;
  return mitFehlerbehandlung("MAILVORLAGEN", "Die Mail konnte nicht gespeichert werden.", async () =>
    speicherAntwort(await speichereVorlage((await params).code, eingabe, stand, benutzer, request.headers)),
  );
}
