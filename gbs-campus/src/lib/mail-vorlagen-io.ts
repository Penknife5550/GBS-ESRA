/**
 * GBS Campus — Mails aus dem Katalog verschicken
 *
 * `versendeVorlage` ist der eine Weg für Mails an eine Person; Mails an die
 * Schule gehen über `sendeAnRollen` (`verteiler.ts`), das dieselbe `ladeVorlage`
 * benutzt. Vorher las jeder Aufrufer die Vorlage selbst und brachte einen
 * eigenen Ersatztext mit. Gepflegt werden die Texte in `mail-vorlagen-pflege.ts`.
 */

import { prisma } from "@/lib/db";
import { fehlerFuersLog, sendeMail, type MailAnhang } from "@/lib/mailer";
import {
  fuelleVorlage,
  kopieText,
  mailDefinition,
  wirksameVorlage,
  type MailCode,
  type MailDefinition,
  type WirksameVorlage,
} from "@/lib/mail-vorlagen";

/** Die Spalten einer Anpassung ohne Zeitstempel und Bearbeiter. */
export const ANPASSUNG_FELDER = {
  betreff: true,
  text: true,
  aktiv: true,
  rollen: true,
  kopienAn: true,
  antwortAn: true,
} as const;

function definition(code: MailCode): MailDefinition {
  const def = mailDefinition(code);
  // `scripts/pruefe-mail-vorlagen.ts` hält Codes und Katalog deckungsgleich.
  if (!def) throw new Error(`Die Mail ${code} fehlt im Mailkatalog.`);
  return def;
}

/**
 * Was für diese Mail gerade gilt. Lässt sich die Anpassung nicht lesen, gilt
 * der Standard: Ein Anmeldelink im alten Wortlaut ist besser als keiner.
 */
export async function ladeVorlage(code: MailCode): Promise<WirksameVorlage> {
  const def = definition(code);
  try {
    return wirksameVorlage(def, await prisma.mailAnpassung.findUnique({ where: { code }, select: ANPASSUNG_FELDER }));
  } catch (fehler) {
    console.error(`[MAILVORLAGEN] Anpassung nicht lesbar, es gilt der Standard (Vorlage ${code}):`, fehlerFuersLog(fehler));
    return wirksameVorlage(def, null);
  }
}

// -----------------------------------------------------------------------------
// Versand an eine Person
// -----------------------------------------------------------------------------

export type VorlagenMail = {
  code: MailCode;
  an: string;
  personId: string | null;
  werte: Record<string, string>;
  /**
   * Wird an den gefüllten Text angehängt, nicht in die Vorlage geschrieben: Ein
   * neuer Platzhalter fehlte in allen bereits angepassten Texten.
   */
  anhang?: string;
  /** Hinweis, der über dem Text stehen muss (Nachversand eines Zahlungsbelegs). */
  vorspann?: string;
  betreffZusatz?: string;
  /** Dateien. Kopien an die Schule gehen ohne sie raus. */
  dateien?: MailAnhang[];
  /** Für viele Mails hintereinander: die schon geladene Vorlage. */
  vorlage?: WirksameVorlage;
};

export type VorlagenVersand = {
  gesendet: boolean;
  /** Die Schule hat diese Mail ausgeschaltet — es ging absichtlich nichts raus. */
  ausgeschaltet: boolean;
};

/**
 * Verschickt eine Mail aus dem Katalog an genau eine Person.
 *
 * **Wirft nie.** Beim Aufruf steht die fachliche Änderung meist schon in der
 * Datenbank; ein hakender Mailserver darf daraus keinen 500 machen. Der
 * Aufrufer bekommt `gesendet: false` und kann es dem Bedienenden sagen —
 * sichtbar bleibt der Fehlversand außerdem als FEHLER-Zeile in `email_versand`.
 */
export async function versendeVorlage(auftrag: VorlagenMail): Promise<VorlagenVersand> {
  try {
    const vorlage = auftrag.vorlage ?? (await ladeVorlage(auftrag.code));
    if (!vorlage.aktiv) return { gesendet: false, ausgeschaltet: true };

    const betreff = fuelleVorlage(vorlage.betreff, auftrag.werte) + (auftrag.betreffZusatz ?? "");
    const text = (auftrag.vorspann ?? "") + fuelleVorlage(vorlage.text, auftrag.werte) + (auftrag.anhang ?? "");
    const { gesendet } = await sendeMail({
      an: auftrag.an,
      personId: auftrag.personId,
      vorlageCode: auftrag.code,
      betreff,
      text,
      antwortAn: vorlage.antwortAn,
      anhaenge: auftrag.dateien,
    });
    if (gesendet) await sendeKopien(auftrag, vorlage.kopienAn, betreff, text);
    return { gesendet, ausgeschaltet: false };
  } catch (ausnahme) {
    // Ohne Empfängeradresse und ohne rohes Fehlerobjekt — das Container-Log
    // erreicht keine Anonymisierung (siehe `fehlerFuersLog` in mailer.ts).
    console.error("[MAILVORLAGEN] Versand fehlgeschlagen:", auftrag.code, `Person ${auftrag.personId ?? "–"}`, fehlerFuersLog(ausnahme));
    return { gesendet: false, ausgeschaltet: false };
  }
}

/**
 * Kopien an die Schule, als eigene Mails statt als BCC: Lehnt der Mailserver
 * nur die Adresse der Person ab, gälte eine Mail mit BCC trotzdem als
 * zugestellt. Erst nach dem Original, denn die Kopie sagt „ging an …“.
 *
 * Im Versandprotokoll ohne Personenbezug: An der Person hinge sonst eine
 * zugestellte Mail, die sie nie bekommen hat.
 */
async function sendeKopien(auftrag: VorlagenMail, kopienAn: string[], betreff: string, text: string): Promise<void> {
  await Promise.all(
    kopienAn.map((an) =>
      sendeMail({ an, personId: null, vorlageCode: auftrag.code, betreff: `Kopie: ${betreff}`, text: kopieText(auftrag.an, text) }),
    ),
  );
}
