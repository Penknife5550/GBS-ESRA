import { NextRequest } from "next/server";
import { pruefeZugriff } from "@/lib/berechtigung";
import { RECHT } from "@/lib/constants";
import { BELEG_MAX_BYTES, groesseText } from "@/lib/fahrtkosten";
import { speichereBeleg } from "@/lib/fahrt-beleg-io";
import { statusFuer } from "@/lib/honorar-korrektur";
import { erfolg, fehler, mitFehlerbehandlung } from "@/lib/api";

const ZU_GROSS = `Die Datei ist größer als ${groesseText(BELEG_MAX_BYTES)}. Bitte eine kleinere hochladen.`;
/** Für die Umrahmung im Formular (Trennzeilen, Dateiname). */
const RAHMEN_BYTES = 16 * 1024;

/**
 * Nimmt einen Beleg zu den Fahrtkosten an (PDF, JPG oder PNG). Er gehört dem
 * Dozenten und hängt erst mit dem Absenden des Antrags an einer Fahrt; bleibt er
 * übrig, löscht ihn der Aufräumlauf nach einem Tag.
 */
export async function POST(request: NextRequest) {
  const benutzer = await pruefeZugriff(RECHT.HONORAR_BEANTRAGEN_EIGENE);
  if (benutzer instanceof Response) return benutzer;

  // Vor dem Lesen: Über 10 MB kürzt die Middleware den Rumpf, das gäbe sonst eine unverständliche Meldung.
  const laenge = Number(request.headers.get("content-length") ?? 0);
  if (laenge > BELEG_MAX_BYTES + RAHMEN_BYTES) return fehler(ZU_GROSS, 413);

  const formular = await request.formData().catch(() => null);
  const datei = formular?.get("datei");
  if (!(datei instanceof File)) return fehler("Bitte eine Datei auswählen.", 400);
  if (datei.size > BELEG_MAX_BYTES) return fehler(ZU_GROSS, 413);

  return mitFehlerbehandlung("FAHRTBELEG", "Der Beleg konnte nicht gespeichert werden.", async () => {
    const ergebnis = await speichereBeleg({
      dozentId: benutzer.id,
      dateiname: datei.name,
      inhalt: new Uint8Array(await datei.arrayBuffer()),
    });
    if (!ergebnis.ok) return fehler(ergebnis.meldung, statusFuer(ergebnis.code));
    return erfolg(ergebnis.beleg, 201);
  });
}
