import { NextRequest } from "next/server";
import { z } from "zod";
import { hatRecht, ladeAngemeldeten } from "@/lib/berechtigung";
import { RECHT } from "@/lib/constants";
import { sendeAbrechnungsBelegNach } from "@/lib/honorar-abrechnung-io";
import { BELEG_ZIELE, statusFuer } from "@/lib/honorar-korrektur";
import { erfolg, fehler, keineBerechtigung, mitFehlerbehandlung, nichtAngemeldet } from "@/lib/api";

const schema = z.object({ ziel: z.enum(BELEG_ZIELE) });

/**
 * Sendet den Zahlungsbeleg einer genehmigten oder ausgezahlten Abrechnung erneut
 * an die Finanzbuchhaltung oder das DMS, wenn er dort nicht angekommen ist (M12) —
 * mit derselben Beleg-Nr, aus den eingefrorenen Posten. Wer genehmigen darf, darf
 * auch nachsenden; sonst braucht es HONORAR_ABRECHNEN und das IBAN-Recht, weil der
 * Beleg die Bankverbindung enthält.
 */
export async function POST(request: NextRequest, kontext: { params: Promise<{ id: string }> }) {
  const benutzer = await ladeAngemeldeten();
  if (!benutzer) return nichtAngemeldet();
  const darf =
    hatRecht(benutzer, RECHT.HONORAR_GENEHMIGEN) ||
    (hatRecht(benutzer, RECHT.HONORAR_ABRECHNEN) && hatRecht(benutzer, RECHT.BANKVERBINDUNG_LESEN));
  if (!darf) return keineBerechtigung();

  const geprueft = schema.safeParse(await request.json().catch(() => null));
  if (!geprueft.success) return fehler("Ungültige Anfrage.", 400);
  const { id } = await kontext.params;

  return mitFehlerbehandlung("HONORAR-ABRECHNUNG", "Der Beleg konnte nicht gesendet werden.", async () => {
    const ergebnis = await sendeAbrechnungsBelegNach(id, geprueft.data.ziel, benutzer.id, request.headers);
    if (!ergebnis.ok) return fehler(ergebnis.meldung, statusFuer(ergebnis.code));
    return erfolg({ belegNr: ergebnis.belegNr });
  });
}
