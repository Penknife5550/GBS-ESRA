import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { pruefeZugriff } from "@/lib/berechtigung";
import { erfolg, fehler, mitFehlerbehandlung } from "@/lib/api";
import { legeEinheitAn } from "@/lib/abend-aenderung-io";
import { RECHT } from "@/lib/constants";
import { istDozent } from "@/lib/honorar-io";

const schema = z.object({
  semesterId: z.string().uuid(),
  tag: z.string(),
  von: z.string(),
  bis: z.string().nullish(),
  kurseinheitId: z.string().uuid().nullish(),
  dozentId: z.string().uuid().nullish(),
  thema: z.string().trim().max(200).nullish(),
});

/** Legt eine einzelne Einheit an — einen zusätzlichen Abend oder eine zweite Einheit am selben Abend. */
export async function POST(request: NextRequest) {
  const benutzer = await pruefeZugriff(RECHT.SEMESTER_VERWALTEN);
  if (benutzer instanceof Response) return benutzer;

  const geprueft = schema.safeParse(await request.json().catch(() => null));
  if (!geprueft.success) return fehler("Ungültige Anfrage.", 400);
  const { semesterId, tag, von, bis, kurseinheitId, dozentId, thema } = geprueft.data;

  return mitFehlerbehandlung("STUNDENPLAN", "Die Einheit konnte nicht angelegt werden.", async () => {
    // Dieselben Prüfungen wie beim Zuordnen (`termine/[id]`).
    if (kurseinheitId && !(await prisma.kurseinheit.findUnique({ where: { id: kurseinheitId }, select: { id: true } }))) {
      return fehler("Diese Kurseinheit gibt es nicht.", 400);
    }
    if (dozentId && !(await istDozent(dozentId))) return fehler("Diese Person ist kein Dozent.", 400);

    const ergebnis = await legeEinheitAn({
      semesterId,
      tag,
      von,
      bis: bis || null,
      kurseinheitId: kurseinheitId ?? null,
      dozentId: dozentId ?? null,
      thema: thema || null,
      akteurId: benutzer.id,
      headers: request.headers,
    });
    if ("nein" in ergebnis) return fehler(ergebnis.nein.meldung, ergebnis.nein.status);
    return erfolg(ergebnis, 201);
  });
}
