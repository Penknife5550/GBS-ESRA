import { NextRequest } from "next/server";
import { z } from "zod";
import { pruefeZugriff } from "@/lib/berechtigung";
import { erfolg, fehler, mitFehlerbehandlung } from "@/lib/api";
import { HINWEIS_MAX } from "@/lib/abend-aenderung";
import { nimmAbsageZurueck, sageAbendAb, verlegeAbend } from "@/lib/abend-aenderung-io";
import { RECHT } from "@/lib/constants";

const terminIds = z.array(z.string().uuid()).min(1).max(20);
const hinweis = z.string().trim().max(HINWEIS_MAX).nullish();

const schema = z.discriminatedUnion("art", [
  z.object({ art: z.literal("absagen"), terminIds, hinweis }),
  z.object({ art: z.literal("zuruecknehmen"), terminIds }),
  z.object({ art: z.literal("verlegen"), terminIds, hinweis, tag: z.string(), beginn: z.string(), eintraegeLoeschen: z.boolean().optional() }),
]);

/**
 * Ändert einen Abend: absagen, die Absage zurücknehmen oder verlegen (von einem
 * abgesagten Abend aus: nachholen). Es geht keine E-Mail raus — die Oberfläche
 * führt danach zum vorbereiteten Entwurf, den ein Mensch abschickt.
 */
export async function POST(request: NextRequest) {
  const benutzer = await pruefeZugriff(RECHT.SEMESTER_VERWALTEN);
  if (benutzer instanceof Response) return benutzer;

  const geprueft = schema.safeParse(await request.json().catch(() => null));
  if (!geprueft.success) return fehler("Ungültige Anfrage.", 400);
  const daten = geprueft.data;

  return mitFehlerbehandlung("ABEND", "Der Abend konnte nicht geändert werden.", async () => {
    const wer = { akteurId: benutzer.id, headers: request.headers };
    const ergebnis =
      daten.art === "absagen"
        ? await sageAbendAb({ terminIds: daten.terminIds, hinweis: daten.hinweis || null, ...wer })
        : daten.art === "zuruecknehmen"
          ? await nimmAbsageZurueck({ terminIds: daten.terminIds, ...wer })
          : await verlegeAbend({
              terminIds: daten.terminIds,
              tag: daten.tag,
              beginn: daten.beginn,
              hinweis: daten.hinweis || null,
              eintraegeLoeschen: daten.eintraegeLoeschen,
              ...wer,
            });
    if ("nein" in ergebnis) return fehler(ergebnis.nein.meldung, ergebnis.nein.status);
    return erfolg(ergebnis);
  });
}
