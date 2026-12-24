import { NextRequest } from "next/server";
import { z } from "zod";
import { pruefeZugriff } from "@/lib/berechtigung";
import { erfolg, fehler, mitFehlerbehandlung, nieErreicht } from "@/lib/api";
import { RECHT } from "@/lib/constants";
import { legeAbendeAn } from "@/lib/stundenplan-io";

const schema = z.object({
  semesterId: z.string().uuid(),
  /** Die angekreuzten Tage. Fehlen sie, gilt `anzahl`. */
  tage: z.array(z.string()).min(1).max(60).optional(),
  anzahl: z.number().int().min(1).max(30).optional(),
  von: z.string().optional(),
  bis: z.string().nullish(),
});

/**
 * Legt Abende an: an den gewählten Tagen oder, ohne Auswahl, an den nächsten
 * freien Dienstagen ab Semesterbeginn (Standard 10; Ferien und Feiertage
 * ausgelassen). Idempotent — ein zweiter Aufruf legt nichts doppelt an.
 */
export async function POST(request: NextRequest) {
  const benutzer = await pruefeZugriff(RECHT.SEMESTER_VERWALTEN);
  if (benutzer instanceof Response) return benutzer;

  const geprueft = schema.safeParse(await request.json().catch(() => null));
  if (!geprueft.success) return fehler("Ungültige Anfrage.", 400);
  const { semesterId, tage, anzahl, von, bis } = geprueft.data;

  return mitFehlerbehandlung("STUNDENPLAN", "Die Abende konnten nicht angelegt werden.", async () => {
    const ergebnis = await legeAbendeAn({
      semesterId,
      tage,
      anzahl,
      von: von || undefined,
      bis: bis === undefined ? undefined : bis || null,
      akteurId: benutzer.id,
      headers: request.headers,
    });
    if ("fehler" in ergebnis) {
      switch (ergebnis.fehler) {
        case "semester_fehlt":
          return fehler("Dieses Semester gibt es nicht.", 404);
        case "ausserhalb":
          return fehler("Ein gewählter Tag liegt nicht im Semester. Bitte laden Sie die Seite neu.", 400);
        case "zeit_ungueltig":
          return fehler("Bitte prüfen Sie die Uhrzeiten: Das Ende muss nach dem Beginn liegen.", 400);
        default:
          return nieErreicht(ergebnis.fehler);
      }
    }
    return erfolg(ergebnis);
  });
}
