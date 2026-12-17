/**
 * POST: eine Testmail über den Zugang, der gerade gilt — nur an die eigene
 * Adresse des angemeldeten Kontos. Der Rumpf wird nicht gelesen: Eine
 * Empfängeradresse von außen machte daraus ein offenes Relay.
 */

import { pruefeZugriff } from "@/lib/berechtigung";
import { RECHT } from "@/lib/constants";
import { erfolg, fehler, mitFehlerbehandlung, nieErreicht } from "@/lib/api";
import { sendeTestmail } from "@/lib/mail-einstellungen-io";
import { gedrosselt, verbindungsFehler } from "@/lib/mail-einstellungen-antwort";

export async function POST() {
  const benutzer = await pruefeZugriff(RECHT.SYSTEM_MAILVERSAND);
  if (benutzer instanceof Response) return benutzer;

  return mitFehlerbehandlung("MAILVERSAND", "Die Testmail konnte nicht verschickt werden.", async () => {
    const ergebnis = await sendeTestmail(benutzer);
    if (ergebnis.ok) return erfolg({ an: ergebnis.an, quelle: ergebnis.quelle });
    switch (ergebnis.art) {
      case "GEDROSSELT":
        return gedrosselt();
      case "NICHT_EINGERICHTET":
        return fehler("Es ist noch kein SMTP-Zugang eingerichtet.", 409);
      case "VERSAND":
        return verbindungsFehler("Die Testmail wurde nicht verschickt.", ergebnis.erklaerung, 502);
      default:
        return nieErreicht(ergebnis);
    }
  });
}
