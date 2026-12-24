/**
 * POST: nicht zugestellte Mails einer Infomail noch einmal senden. Hängt der
 * Versand (etwa nach einem Neustart), läuft er damit ebenfalls weiter. Wer die
 * Mail schon bekommen hat, bekommt sie nicht noch einmal.
 */

import { NextRequest, after } from "next/server";
import { erfolg, mitFehlerbehandlung } from "@/lib/api";
import { pruefeZugriff } from "@/lib/berechtigung";
import { RECHT } from "@/lib/constants";
import { prisma } from "@/lib/db";
import { nichtEingerichtet } from "@/lib/infomail-antwort";
import { stelleErneutEin, versendeWartendeInfomails } from "@/lib/infomail-io";
import { smtpKonfiguriert } from "@/lib/mail-konfiguration-io";

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const benutzer = await pruefeZugriff(RECHT.MAIL_VERTEILER_SENDEN);
  if (benutzer instanceof Response) return benutzer;

  return mitFehlerbehandlung("INFOMAIL", "Der erneute Versand hat nicht geklappt.", async () => {
    if (!(await smtpKonfiguriert())) return nichtEingerichtet();
    const { id } = await params;
    await stelleErneutEin(id, benutzer, request.headers);
    after(versendeWartendeInfomails);
    // Auch die, die ohnehin noch warteten: Der Knopf setzt einen stehen gebliebenen Versand fort.
    return erfolg({ wartend: await prisma.emailVersand.count({ where: { infomailId: id, status: "WARTEND" } }) });
  });
}
