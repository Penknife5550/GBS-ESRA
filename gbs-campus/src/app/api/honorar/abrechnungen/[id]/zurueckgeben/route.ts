import { NextRequest } from "next/server";
import { z } from "zod";
import { hatRecht, ladeAngemeldeten } from "@/lib/berechtigung";
import { RECHT } from "@/lib/constants";
import { RUECKGABE_GRUND_MAX } from "@/lib/fahrtkosten";
import { gibAntragZurueck } from "@/lib/honorar-abrechnung-io";
import { statusFuer } from "@/lib/honorar-korrektur";
import { erfolg, fehler, mitFehlerbehandlung, nichtAngemeldet } from "@/lib/api";

const schema = z.object({
  stand: z.string().datetime(),
  grund: z
    .string()
    .trim()
    .min(1, "Bitte schreiben Sie dazu, was geändert werden soll.")
    .max(RUECKGABE_GRUND_MAX, `Der Text ist zu lang (höchstens ${RUECKGABE_GRUND_MAX} Zeichen).`),
});

/** Gibt einen Antrag mit Grund zurück. Der Dozent bekommt ihn per E-Mail und reicht neu ein. */
export async function POST(request: NextRequest, kontext: { params: Promise<{ id: string }> }) {
  const benutzer = await ladeAngemeldeten();
  if (!benutzer) return nichtAngemeldet();

  const geprueft = schema.safeParse(await request.json().catch(() => null));
  if (!geprueft.success) return fehler(geprueft.error.issues[0]?.message ?? "Ungültige Anfrage.", 400);
  const { id } = await kontext.params;

  return mitFehlerbehandlung("HONORAR-ABRECHNUNG", "Der Antrag konnte nicht zurückgegeben werden.", async () => {
    const ergebnis = await gibAntragZurueck(
      id,
      {
        id: benutzer.id,
        darfGenehmigen: hatRecht(benutzer, RECHT.HONORAR_GENEHMIGEN),
        darfAbrechnen: hatRecht(benutzer, RECHT.HONORAR_ABRECHNEN),
      },
      { grund: geprueft.data.grund, stand: new Date(geprueft.data.stand) },
      request.headers,
    );
    if (!ergebnis.ok) return fehler(ergebnis.meldung, statusFuer(ergebnis.code));
    return erfolg({ mail: ergebnis.mail });
  });
}
