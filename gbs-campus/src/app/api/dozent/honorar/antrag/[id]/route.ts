import { NextRequest } from "next/server";
import { pruefeZugriff } from "@/lib/berechtigung";
import { RECHT } from "@/lib/constants";
import { zieheAntragZurueck } from "@/lib/honorar-antrag-io";
import { statusFuer } from "@/lib/honorar-korrektur";
import { erfolg, fehler, mitFehlerbehandlung } from "@/lib/api";

/** Zieht den eigenen, noch nicht genehmigten Antrag zurück; die Abende sind wieder offen. */
export async function DELETE(request: NextRequest, kontext: { params: Promise<{ id: string }> }) {
  const benutzer = await pruefeZugriff(RECHT.HONORAR_BEANTRAGEN_EIGENE);
  if (benutzer instanceof Response) return benutzer;
  const { id } = await kontext.params;
  return mitFehlerbehandlung("HONORAR-ANTRAG", "Der Antrag konnte nicht zurückgezogen werden.", async () => {
    const ergebnis = await zieheAntragZurueck({ dozentId: benutzer.id, antragId: id }, request.headers);
    if (!ergebnis.ok) return fehler(ergebnis.meldung, statusFuer(ergebnis.code));
    return erfolg({ zurueckgezogen: true });
  });
}
