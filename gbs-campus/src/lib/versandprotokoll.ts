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

/** Das `OR` ist nötig: `notIn` allein ließe in SQL alle Zeilen ohne Code weg. */
export const NICHT_ZUGESTELLT: Prisma.EmailVersandWhereInput = {
  status: { in: ["FEHLER", "BOUNCE"] },
  OR: [{ vorlageCode: null }, { vorlageCode: { notIn: [PROTOKOLL_TESTMAIL, PROTOKOLL_VORLAGENTEST] } }],
};
