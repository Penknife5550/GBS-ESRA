/**
 * POST: eine Infomail an ausgewählte Personen verschicken.
 *
 * Antwortet, sobald alle Empfänger festgehalten sind; der Versand läuft danach
 * weiter (`after`). Die Kennung kommt aus dem Browser: Wer zweimal klickt oder
 * nach einem Netzabbruch noch einmal sendet, verschickt nichts doppelt.
 */

import { NextRequest, after } from "next/server";
import { z } from "zod";
import { erfolg, fehler, mitFehlerbehandlung, nieErreicht } from "@/lib/api";
import { pruefeZugriff } from "@/lib/berechtigung";
import { RECHT } from "@/lib/constants";
import { MitgeteilterStandSchema } from "@/lib/abend-antwort";
import { PersonIds } from "@/lib/gruppen-antwort";
import { INFOMAIL_EMPFAENGER_MAX } from "@/lib/infomail";
import { InfomailText, leseAntwortAn, nichtEingerichtet } from "@/lib/infomail-antwort";
import { legeInfomailAn, versendeWartendeInfomails } from "@/lib/infomail-io";
import { eingabeFehler } from "@/lib/mail-vorlagen-antwort";

const Eingabe = InfomailText.extend({
  id: z.string().uuid(),
  personIds: PersonIds,
  mitteilung: MitgeteilterStandSchema.optional(),
});

export async function POST(request: NextRequest) {
  const benutzer = await pruefeZugriff(RECHT.MAIL_VERTEILER_SENDEN);
  if (benutzer instanceof Response) return benutzer;
  const eingabe = Eingabe.safeParse(await request.json().catch(() => null));
  if (!eingabe.success) return fehler("Ungültige Anfrage.", 400);
  const antwortAn = leseAntwortAn(eingabe.data.antwortAn);
  if (!antwortAn.ok) return antwortAn.antwort;

  return mitFehlerbehandlung("INFOMAIL", "Die Infomail konnte nicht verschickt werden.", async () => {
    const ergebnis = await legeInfomailAn({ ...eingabe.data, antwortAn: antwortAn.adresse }, benutzer, request.headers);
    if (ergebnis.ok) {
      after(versendeWartendeInfomails);
      return erfolg({ id: ergebnis.id, anzahl: ergebnis.anzahl, ausgelassen: ergebnis.ausgelassen, mitgeteilt: ergebnis.mitgeteilt }, 201);
    }
    switch (ergebnis.art) {
      case "EINGABE":
        return eingabeFehler(ergebnis.fehler);
      case "NICHT_EINGERICHTET":
        return nichtEingerichtet();
      case "KEINE_EMPFAENGER":
        return fehler("Bitte wählen Sie mindestens eine Person aus, die Infomails bekommt.", 400);
      case "ZU_VIELE":
        return fehler(
          `Das sind ${ergebnis.anzahl} Empfänger. Eine Infomail geht an höchstens ${INFOMAIL_EMPFAENGER_MAX} — bitte teilen Sie die Auswahl auf.`,
          400,
        );
      case "KENNUNG_VERGEBEN":
        return fehler(
          "Von dieser Seite ist schon eine E-Mail rausgegangen, mit dem Stand von vorhin. Sie steht unter „E-Mails“. Für eine weitere laden Sie die Seite bitte neu.",
          409,
        );
      default:
        return nieErreicht(ergebnis);
    }
  });
}
