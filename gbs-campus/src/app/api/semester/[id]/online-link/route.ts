import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { pruefeZugriff } from "@/lib/berechtigung";
import { pruefeLink } from "@/lib/abend-aenderung";
import { protokolliere } from "@/lib/audit";
import { erfolg, fehler, mitFehlerbehandlung } from "@/lib/api";
import { RECHT } from "@/lib/constants";

const schema = z.object({ link: z.string().nullable() });

/** Der Teams-Link für alle Abende eines Semesters; ein eigener Link am Abend geht vor. */
export async function PUT(request: NextRequest, kontext: { params: Promise<{ id: string }> }) {
  const benutzer = await pruefeZugriff(RECHT.SEMESTER_VERWALTEN);
  if (benutzer instanceof Response) return benutzer;

  const geprueft = schema.safeParse(await request.json().catch(() => null));
  if (!geprueft.success) return fehler("Ungültige Anfrage.", 400);
  const link = pruefeLink(geprueft.data.link);
  if ("fehler" in link) return fehler(link.fehler, 400);
  const { id } = await kontext.params;

  return mitFehlerbehandlung("SEMESTER", "Der Link konnte nicht gespeichert werden.", async () => {
    const { count } = await prisma.semester.updateMany({ where: { id }, data: { onlineLink: link.wert } });
    if (count === 0) return fehler("Dieses Semester gibt es nicht.", 404);
    await protokolliere({
      aktion: "SEMESTER_ONLINE_LINK_GEAENDERT",
      objektTyp: "Semester",
      objektId: id,
      akteurId: benutzer.id,
      // Nicht der Link selbst: Er ist ein Zugang und das Protokoll unveränderbar.
      nachher: { onlineLink: link.wert !== null },
      headers: request.headers,
    });
    return erfolg({ link: link.wert });
  });
}
