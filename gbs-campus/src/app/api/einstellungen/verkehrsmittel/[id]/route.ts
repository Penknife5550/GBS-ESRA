import { NextRequest } from "next/server";
import { z } from "zod";
import { pruefeZugriff } from "@/lib/berechtigung";
import { erfolg, fehler, mitFehlerbehandlung } from "@/lib/api";
import { RECHT } from "@/lib/constants";
import { VERKEHRSMITTEL_NAME_MAX } from "@/lib/fahrtkosten";
import { statusFuer } from "@/lib/honorar-korrektur";
import { aendereVerkehrsmittel } from "@/lib/verkehrsmittel-io";

const schema = z
  .object({
    bezeichnung: z
      .string()
      .trim()
      .min(1, "Bitte einen Namen eintragen.")
      .max(VERKEHRSMITTEL_NAME_MAX, `Der Name ist zu lang (höchstens ${VERKEHRSMITTEL_NAME_MAX} Zeichen).`)
      .optional(),
    aktiv: z.boolean().optional(),
  })
  .refine((d) => d.bezeichnung !== undefined || d.aktiv !== undefined);

/** Umbenennen, ab- oder wieder anschalten. Eingereichte Anträge behalten Name und Satz. */
export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const benutzer = await pruefeZugriff(RECHT.HONORAR_SATZ_GENEHMIGEN);
  if (benutzer instanceof Response) return benutzer;

  const geprueft = schema.safeParse(await request.json().catch(() => null));
  if (!geprueft.success) {
    const name = geprueft.error.issues.find((i) => i.path[0] === "bezeichnung");
    return fehler(name?.message ?? "Ungültige Anfrage.", 400);
  }

  return mitFehlerbehandlung("VERKEHRSMITTEL", "Das Verkehrsmittel konnte nicht geändert werden.", async () => {
    const { id } = await params;
    const ergebnis = await aendereVerkehrsmittel(id, geprueft.data, { id: benutzer.id, headers: request.headers });
    return ergebnis.ok ? erfolg({ id }) : fehler(ergebnis.meldung, statusFuer(ergebnis.code));
  });
}
