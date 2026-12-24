/**
 * PUT: einen Kurs umbenennen (Einstellungen → Kurse). Nur der Name — Fach,
 * Lehrjahr, Halbjahr und Stunden sind das feste Raster der Schule. Ausgestellte
 * Zeugnisse behalten den alten Namen: Ihr Inhalt ist eingefroren.
 */

import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { protokolliere } from "@/lib/audit";
import { pruefeZugriff } from "@/lib/berechtigung";
import { RECHT } from "@/lib/constants";
import { erfolg, fehler, mitFehlerbehandlung } from "@/lib/api";
import { pruefeKurstitel } from "@/lib/faecher";

const Eingabe = z.object({ titel: z.string().max(1_000) });

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const benutzer = await pruefeZugriff(RECHT.KURSE_BEARBEITEN);
  if (benutzer instanceof Response) return benutzer;

  const eingabe = Eingabe.safeParse(await request.json().catch(() => null));
  if (!eingabe.success) return fehler("Ungültige Anfrage.", 400);
  const geprueft = pruefeKurstitel(eingabe.data.titel);
  if (!geprueft.ok) return fehler(geprueft.meldung, 400);

  return mitFehlerbehandlung("KURSE", "Der Kurs konnte nicht umbenannt werden.", async () => {
    const { id } = await params;
    const vorher = await prisma.kurseinheit.findUnique({ where: { id }, select: { titel: true } });
    if (!vorher) return fehler("Diesen Kurs gibt es nicht.", 404);
    if (vorher.titel !== geprueft.titel) {
      await prisma.kurseinheit.update({ where: { id }, data: { titel: geprueft.titel } });
      await protokolliere({
        aktion: "KURS_UMBENANNT",
        objektTyp: "Kurseinheit",
        objektId: id,
        akteurId: benutzer.id,
        vorher: { titel: vorher.titel },
        nachher: { titel: geprueft.titel },
        headers: request.headers,
      });
    }
    return erfolg({ titel: geprueft.titel });
  });
}
