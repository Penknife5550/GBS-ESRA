/**
 * POST: die Werte aus dem Formular prüfen, ohne sie zu speichern.
 * Ein leeres Passwort heißt „das gespeicherte“.
 *
 * Eine gescheiterte Verbindung ist hier kein Fehler der Anfrage, sondern ihr
 * Ergebnis: 200 mit `verbunden: false` und der Erklärung.
 */

import { NextRequest } from "next/server";
import { pruefeZugriff } from "@/lib/berechtigung";
import { RECHT } from "@/lib/constants";
import { erfolg, mitFehlerbehandlung, nieErreicht } from "@/lib/api";
import { pruefeMailversand } from "@/lib/mail-einstellungen-io";
import { eingabeFehler, gedrosselt } from "@/lib/mail-einstellungen-antwort";

export async function POST(request: NextRequest) {
  const benutzer = await pruefeZugriff(RECHT.SYSTEM_MAILVERSAND);
  if (benutzer instanceof Response) return benutzer;

  return mitFehlerbehandlung("MAILVERSAND", "Die Verbindung konnte nicht geprüft werden.", async () => {
    const roh = await request.json().catch(() => null);
    const ergebnis = await pruefeMailversand(roh, benutzer, request.headers);
    if (ergebnis.ok) {
      return erfolg(
        ergebnis.verbunden ? { verbunden: true } : { verbunden: false, ...ergebnis.erklaerung },
      );
    }
    switch (ergebnis.art) {
      case "EINGABE":
        return eingabeFehler(ergebnis);
      case "GEDROSSELT":
        return gedrosselt();
      default:
        return nieErreicht(ergebnis);
    }
  });
}
