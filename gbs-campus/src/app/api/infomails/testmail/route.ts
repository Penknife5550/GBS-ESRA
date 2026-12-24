/** POST: den Stand aus dem Editor an die eigene Adresse schicken. Eine andere Adresse nimmt die Route nicht an. */

import { NextRequest } from "next/server";
import { erfolg, fehler, mitFehlerbehandlung, nieErreicht } from "@/lib/api";
import { pruefeZugriff } from "@/lib/berechtigung";
import { RECHT } from "@/lib/constants";
import { InfomailText, leseAntwortAn, nichtEingerichtet } from "@/lib/infomail-antwort";
import { sendeInfomailTest } from "@/lib/infomail-io";
import { gedrosselt, verbindungsFehler } from "@/lib/mail-einstellungen-antwort";
import { eingabeFehler } from "@/lib/mail-vorlagen-antwort";

export async function POST(request: NextRequest) {
  const benutzer = await pruefeZugriff(RECHT.MAIL_VERTEILER_SENDEN);
  if (benutzer instanceof Response) return benutzer;
  const eingabe = InfomailText.safeParse(await request.json().catch(() => null));
  if (!eingabe.success) return fehler("Ungültige Anfrage.", 400);
  const antwortAn = leseAntwortAn(eingabe.data.antwortAn);
  if (!antwortAn.ok) return antwortAn.antwort;

  return mitFehlerbehandlung("INFOMAIL", "Die Testmail konnte nicht verschickt werden.", async () => {
    const ergebnis = await sendeInfomailTest({ ...eingabe.data, antwortAn: antwortAn.adresse }, benutzer);
    if (ergebnis.ok) return erfolg({ an: ergebnis.an });
    switch (ergebnis.art) {
      case "EINGABE":
        return eingabeFehler(ergebnis.fehler);
      case "GEDROSSELT":
        return gedrosselt();
      case "NICHT_EINGERICHTET":
        return nichtEingerichtet();
      case "VERSAND":
        return verbindungsFehler("Die Testmail wurde nicht verschickt.", ergebnis.erklaerung, 502);
      default:
        return nieErreicht(ergebnis);
    }
  });
}
