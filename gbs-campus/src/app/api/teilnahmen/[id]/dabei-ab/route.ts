/**
 * PUT: ab wann jemand in diesem Semester dabei ist. Leer heißt „von Anfang an“.
 * Abende davor zählen nicht (Regel: `terminZaehlt` in stundenplan.ts). Beim
 * Dazukommen setzt das System den Tag selbst (`dabeiAbBeiEintritt`); hier ändert
 * ihn die Schule, wenn jemand schon früher da war oder erst später anfängt.
 */

import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { protokolliere } from "@/lib/audit";
import { pruefeZugriff } from "@/lib/berechtigung";
import { RECHT } from "@/lib/constants";
import { erfolg, fehler, mitFehlerbehandlung } from "@/lib/api";
import { alsTagesdatum } from "@/lib/datum";
import { alsTagText, semesterZeitraum } from "@/lib/semester";

const Eingabe = z.object({ dabeiAb: z.string().max(10) });

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const benutzer = await pruefeZugriff(RECHT.SEMESTER_VERWALTEN);
  if (benutzer instanceof Response) return benutzer;

  const eingabe = Eingabe.safeParse(await request.json().catch(() => null));
  if (!eingabe.success) return fehler("Ungültige Anfrage.", 400);
  const leer = eingabe.data.dabeiAb.trim() === "";
  const tag = alsTagesdatum(eingabe.data.dabeiAb);
  if (!leer && !tag) return fehler("Bitte ein gültiges Datum eingeben.", 400);

  return mitFehlerbehandlung("DABEI AB", "Der Tag konnte nicht gespeichert werden.", async () => {
    const { id } = await params;
    const teilnahme = await prisma.teilnahme.findUnique({
      where: { id },
      select: { dabeiAb: true, abgemeldetAm: true, semester: { select: { start: true, ende: true } } },
    });
    if (!teilnahme) return fehler("Diese Teilnahme gibt es nicht.", 404);
    if (teilnahme.abgemeldetAm) return fehler("Diese Person ist für das Semester abgemeldet.", 409);
    const { start, ende } = teilnahme.semester;
    if (tag && (tag < start || tag > ende)) {
      return fehler(`Der Tag muss im Semester liegen (${semesterZeitraum(start, ende)}).`, 400);
    }

    // Der erste Semestertag heißt dasselbe wie „von Anfang an“ — eine Schreibweise genügt.
    const neu = tag && tag.getTime() > start.getTime() ? tag : null;
    if (alsTagText(neu) !== alsTagText(teilnahme.dabeiAb)) {
      await prisma.teilnahme.update({ where: { id }, data: { dabeiAb: neu } });
      await protokolliere({
        aktion: "TEILNAHME_DABEI_AB_GEAENDERT",
        objektTyp: "Teilnahme",
        objektId: id,
        akteurId: benutzer.id,
        vorher: { dabeiAb: alsTagText(teilnahme.dabeiAb) || null },
        nachher: { dabeiAb: alsTagText(neu) || null },
        headers: request.headers,
      });
    }
    return erfolg({ dabeiAb: alsTagText(neu) });
  });
}
