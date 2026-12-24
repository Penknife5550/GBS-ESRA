/**
 * POST: den Stand aus dem Editor mit Beispieldaten an die eigene Adresse
 * schicken — auch ungespeichert. Der Rumpf trägt nur Betreff und Text: Mit einer
 * frei wählbaren Empfängeradresse wäre das ein offenes Relay.
 */

import { NextRequest } from "next/server";
import { z } from "zod";
import { pruefeZugriff } from "@/lib/berechtigung";
import { RECHT } from "@/lib/constants";
import { erfolg, fehler, mitFehlerbehandlung, nieErreicht } from "@/lib/api";
import { gedrosselt, verbindungsFehler } from "@/lib/mail-einstellungen-antwort";
import { eingabeFehler, unbekannteMail } from "@/lib/mail-vorlagen-antwort";
import { sendeVorlagenTest } from "@/lib/mail-vorlagen-pflege";

const Eingabe = z.object({ betreff: z.string().max(2_000), text: z.string().max(50_000) });

export async function POST(request: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const benutzer = await pruefeZugriff(RECHT.MAIL_VORLAGEN_BEARBEITEN);
  if (benutzer instanceof Response) return benutzer;

  const geprueft = Eingabe.safeParse(await request.json().catch(() => null));
  if (!geprueft.success) return fehler("Ungültige Anfrage.", 400);

  return mitFehlerbehandlung("MAILVORLAGEN", "Die Testmail konnte nicht verschickt werden.", async () => {
    const ergebnis = await sendeVorlagenTest((await params).code, geprueft.data, benutzer);
    if (ergebnis.ok) return erfolg({ an: ergebnis.an });
    switch (ergebnis.art) {
      case "UNBEKANNT":
        return unbekannteMail();
      case "EINGABE":
        return eingabeFehler(ergebnis.fehler);
      case "GEDROSSELT":
        return gedrosselt();
      case "NICHT_EINGERICHTET":
        return fehler("Es ist noch kein E-Mail-Versand eingerichtet. Das macht die Administration in den Einstellungen.", 409);
      case "VERSAND":
        return verbindungsFehler("Die Testmail wurde nicht verschickt.", ergebnis.erklaerung, 502);
      default:
        return nieErreicht(ergebnis);
    }
  });
}
