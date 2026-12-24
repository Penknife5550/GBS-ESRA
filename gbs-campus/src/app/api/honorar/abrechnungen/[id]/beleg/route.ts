import { NextRequest } from "next/server";
import { hatRecht, ladeAngemeldeten } from "@/lib/berechtigung";
import { RECHT } from "@/lib/constants";
import { prisma } from "@/lib/db";
import { erzeugePortalBeleg } from "@/lib/honorar-abrechnung-io";
import { downloadFehler } from "@/lib/api";

/**
 * Der Beleg einer genehmigten Abrechnung als PDF, für den Dozenten selbst und für
 * alle, die Honorar sehen dürfen. Die IBAN ist darauf gekürzt.
 */
export async function GET(request: NextRequest, kontext: { params: Promise<{ id: string }> }) {
  const benutzer = await ladeAngemeldeten();
  if (!benutzer) return downloadFehler(request, "Bitte melden Sie sich an.", 401);
  const { id } = await kontext.params;

  try {
    const abrechnung = await prisma.honorarAbrechnung.findUnique({ where: { id }, select: { dozentId: true } });
    // Fremd und unbekannt klingen gleich.
    if (!abrechnung || (abrechnung.dozentId !== benutzer.id && !hatRecht(benutzer, RECHT.HONORAR_LESEN))) {
      return downloadFehler(request, "Diesen Beleg gibt es nicht.", 404);
    }
    const beleg = await erzeugePortalBeleg(id);
    if (!beleg) return downloadFehler(request, "Einen Beleg gibt es erst nach der Genehmigung.", 409);
    return new Response(new Uint8Array(beleg.pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${beleg.dateiname}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (f) {
    console.error("[HONORAR-ABRECHNUNG] Beleg für die Anzeige fehlgeschlagen", f);
    return downloadFehler(request, "Der Beleg konnte nicht erstellt werden. Bitte versuchen Sie es später noch einmal.", 500);
  }
}
