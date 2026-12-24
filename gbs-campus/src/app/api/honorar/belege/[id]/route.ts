import { NextRequest } from "next/server";
import { hatRecht, ladeAngemeldeten } from "@/lib/berechtigung";
import { RECHT } from "@/lib/constants";
import { ladeBelegDatei } from "@/lib/fahrt-beleg-io";
import { downloadFehler } from "@/lib/api";

/**
 * Zeigt einen Beleg zu den Fahrtkosten: dem Dozenten selbst, und sobald er an
 * einem Antrag hängt, allen mit dem Recht, Honorar zu sehen.
 *
 * Die Datei kommt von außen. Ihr Typ steht aus der Prüfung am Inhalt fest
 * (`belegTyp`: nur PDF, JPG, PNG), und `nosniff` verbietet dem Browser zu raten —
 * als Seite mit Skripten lässt sie sich so nicht öffnen.
 */
export async function GET(request: NextRequest, kontext: { params: Promise<{ id: string }> }) {
  const benutzer = await ladeAngemeldeten();
  if (!benutzer) return downloadFehler(request, "Bitte melden Sie sich an.", 401);
  const { id } = await kontext.params;

  try {
    const beleg = await ladeBelegDatei(id);
    const darf =
      beleg !== null && (beleg.dozentId === benutzer.id || (beleg.fahrtId !== null && hatRecht(benutzer, RECHT.HONORAR_LESEN)));
    // Fremd und unbekannt klingen gleich.
    if (!darf) return downloadFehler(request, "Diesen Beleg gibt es nicht.", 404);
    if (!beleg.inhalt) {
      return downloadFehler(request, "Diese Datei ist nach Ablauf der Frist gelöscht. Die Buchhaltung hat sie mit dem Zahlungsbeleg bekommen.", 410);
    }
    const name = encodeURIComponent(beleg.dateiname);
    return new Response(beleg.inhalt, {
      headers: {
        "Content-Type": beleg.typ,
        "Content-Disposition": `inline; filename*=UTF-8''${name}`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
      },
    });
  } catch (f) {
    console.error("[FAHRTBELEG] Anzeige fehlgeschlagen", f);
    return downloadFehler(request, "Der Beleg konnte nicht geladen werden. Bitte versuchen Sie es später noch einmal.", 500);
  }
}
