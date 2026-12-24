import { NextRequest } from "next/server";
import { z } from "zod";
import { hatRecht, ladeAngemeldeten } from "@/lib/berechtigung";
import { RECHT } from "@/lib/constants";
import { genehmigeAbrechnung } from "@/lib/honorar-abrechnung-io";
import { statusFuer } from "@/lib/honorar-korrektur";
import { erfolg, fehler, mitFehlerbehandlung, nichtAngemeldet } from "@/lib/api";

const schema = z.object({ stand: z.string().datetime() });

/**
 * Genehmigt einen Honorar-Antrag. Dabei geht der Zahlungsbeleg samt Anlagen an
 * die Finanzbuchhaltung und eine Archivkopie an das DMS; die IBAN steht nur dort.
 *
 * Wer darf, entscheidet `genehmigungsSperre`: die Schulleitung, nie für das eigene
 * Honorar; für deren eigenes ersatzweise die Verwaltung.
 * Fachliches Nein: 403 (nicht zuständig), 404 (gibt es nicht), 409 (geändert, nicht
 * mehr offen oder ohne Bankverbindung), 500 (IBAN nicht entschlüsselbar).
 */
export async function POST(request: NextRequest, kontext: { params: Promise<{ id: string }> }) {
  const benutzer = await ladeAngemeldeten();
  if (!benutzer) return nichtAngemeldet();

  const geprueft = schema.safeParse(await request.json().catch(() => null));
  if (!geprueft.success) return fehler("Ungültige Anfrage.", 400);
  const { id } = await kontext.params;

  return mitFehlerbehandlung("HONORAR-ABRECHNUNG", "Die Abrechnung konnte nicht genehmigt werden.", async () => {
    const ergebnis = await genehmigeAbrechnung(
      id,
      {
        id: benutzer.id,
        darfGenehmigen: hatRecht(benutzer, RECHT.HONORAR_GENEHMIGEN),
        darfAbrechnen: hatRecht(benutzer, RECHT.HONORAR_ABRECHNEN),
      },
      new Date(geprueft.data.stand),
      request.headers,
    );
    if (!ergebnis.ok) return fehler(ergebnis.meldung, statusFuer(ergebnis.code));
    return erfolg({ belegNr: ergebnis.belegNr, fibu: ergebnis.fibu, dms: ergebnis.dms });
  });
}
