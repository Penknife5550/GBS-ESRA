/**
 * GBS Campus — was im Versandprotokoll als „nicht zugestellt“ zählt
 *
 * Testmails gehören nicht dazu: Wer eine auslöst, sieht den Fehlschlag sofort
 * selbst, und niemand wartet auf sie. Ohne diese Ausnahme stünde nach einer
 * misslungenen Testmail dauerhaft „1 E-Mail nicht zugestellt“ auf der Startseite.
 *
 * DB-frei: nur die Codes und der Filter; die Abfragen stehen bei den Seiten.
 */

import type { Prisma } from "@prisma/client";

/** Codes der Testmails in `email_versand.vorlageCode` — keine Mails aus dem Katalog. */
export const PROTOKOLL_TESTMAIL = "MAIL_TESTMAIL";
export const PROTOKOLL_VORLAGENTEST = "MAIL_VORLAGE_TEST";

export const PROTOKOLL_INFOMAILTEST = "INFOMAIL_TEST";
export const TESTMAIL_CODES: readonly string[] = [PROTOKOLL_TESTMAIL, PROTOKOLL_VORLAGENTEST, PROTOKOLL_INFOMAILTEST];

/** `vorlageCode` jeder Infomail-Zeile. */
export const PROTOKOLL_INFOMAIL = "INFOMAIL";

/** Das `OR` ist nötig: `notIn` allein ließe in SQL alle Zeilen ohne Code weg. */
export const NICHT_ZUGESTELLT: Prisma.EmailVersandWhereInput = {
  status: { in: ["FEHLER", "BOUNCE"] },
  OR: [{ vorlageCode: null }, { vorlageCode: { notIn: [...TESTMAIL_CODES] } }],
};

/**
 * So lange darf eine Mail unterwegs sein, bevor sie als hängengeblieben gilt.
 * `sendeMail` legt zuerst eine Zeile mit WARTEND an und setzt danach das Ergebnis;
 * dazwischen liegen Sekunden. Fünf Minuten sind großzügig genug für einen gerade
 * laufenden Versand, und ein abgestürzter Prozess fällt noch am selben Tag auf.
 */
const WARTET_ZU_LANGE_MS = 5 * 60_000;
/** Infomails gehen gedrosselt raus und warten deshalb planmäßig, 500 davon rund 20 Minuten. */
const INFOMAIL_WARTET_ZU_LANGE_MS = 60 * 60_000;

/** Mails, die weder raus noch gescheitert sind, obwohl sie es längst sein müssten. */
export function haengtFest(jetzt: Date): Prisma.EmailVersandWhereInput {
  const vor = (ms: number) => ({ lt: new Date(jetzt.getTime() - ms) });
  return {
    status: "WARTEND",
    OR: [
      { infomailId: null, erstelltAm: vor(WARTET_ZU_LANGE_MS) },
      { infomailId: { not: null }, erstelltAm: vor(INFOMAIL_WARTET_ZU_LANGE_MS) },
    ],
  };
}
