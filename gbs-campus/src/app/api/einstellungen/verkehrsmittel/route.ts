import { NextRequest } from "next/server";
import { z } from "zod";
import { pruefeZugriff } from "@/lib/berechtigung";
import { erfolg, fehler, mitFehlerbehandlung } from "@/lib/api";
import { RECHT } from "@/lib/constants";
import { KM_SATZ_MAX_CENT, VERKEHRSMITTEL_NAME_MAX } from "@/lib/fahrtkosten";
import { statusFuer } from "@/lib/honorar-korrektur";
import { legeVerkehrsmittelAn } from "@/lib/verkehrsmittel-io";

const schema = z.object({
  bezeichnung: z
    .string()
    .trim()
    .min(1, "Bitte einen Namen eintragen.")
    .max(VERKEHRSMITTEL_NAME_MAX, `Der Name ist zu lang (höchstens ${VERKEHRSMITTEL_NAME_MAX} Zeichen).`),
  art: z.enum(["KILOMETER", "BELEG"]),
  centJeKm: z.number().int().min(0).max(KM_SATZ_MAX_CENT).nullable(),
  gueltigAb: z.string().max(10),
});

/** Legt ein Verkehrsmittel an, bei Kilometergeld gleich mit dem ersten Satz. */
export async function POST(request: NextRequest) {
  const benutzer = await pruefeZugriff(RECHT.HONORAR_SATZ_GENEHMIGEN);
  if (benutzer instanceof Response) return benutzer;

  const geprueft = schema.safeParse(await request.json().catch(() => null));
  if (!geprueft.success) {
    const name = geprueft.error.issues.find((i) => i.path[0] === "bezeichnung");
    return fehler(name?.message ?? "Ungültige Anfrage.", 400);
  }

  return mitFehlerbehandlung("VERKEHRSMITTEL", "Das Verkehrsmittel konnte nicht angelegt werden.", async () => {
    const ergebnis = await legeVerkehrsmittelAn(geprueft.data, { id: benutzer.id, headers: request.headers });
    return ergebnis.ok ? erfolg({ id: ergebnis.id }, 201) : fehler(ergebnis.meldung, statusFuer(ergebnis.code));
  });
}
