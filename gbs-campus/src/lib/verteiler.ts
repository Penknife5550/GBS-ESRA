/**
 * GBS Campus — Mails an eine Rollengruppe
 *
 * „Alle mit Rolle X anschreiben" stand dreimal im Code (neue Anmeldung,
 * geänderte Stammdaten, Meldung über das Hilfeformular), jedes Mal leicht
 * anders: einmal mit rohem Rollenstring statt Konstante, einmal ohne Vorlage,
 * einmal ohne `vorlageCode` im Versandprotokoll. Hier ist es einmal.
 *
 * **Der wichtigste Teil ist der leere Fall.** Gibt es niemanden mit der
 * gesuchten Rolle — beim ersten Aufsetzen etwa, oder wenn der Schulleiter-Zugang
 * auf einen Endzustand gesetzt wurde —, lief die Schleife bisher null Mal, es
 * entstand kein einziger Eintrag in `email_versand`, und der Absender bekam
 * trotzdem „ist bei der Schulleitung eingegangen" zu lesen. Bei einer Meldung
 * „ich komme nicht mehr ins Portal" ist das der Unterschied zwischen einem
 * Menschen, dem geholfen wird, und einem, der auf immer draußen bleibt. Deshalb
 * hinterlässt der leere Fall jetzt eine FEHLER-Zeile, die die Betriebsansicht
 * liest — nach dem Leitsatz „Was der Betrieb nicht sehen kann, ist kaputt".
 */

import { prisma } from "@/lib/db";
import { fehlerFuersLog, sendeMail, sendeMailsUeber } from "@/lib/mailer";
import { fuelleVorlage, type MailCode } from "@/lib/mail-vorlagen";
import { ladeVorlage } from "@/lib/mail-vorlagen-io";
import type { RolleCode } from "@/lib/constants";
import type { SmtpZugang } from "@/lib/mail-konfiguration";

/** Eine Mail aus dem Katalog: Text, Empfänger und An/Aus stehen in der Vorlage (Einstellungen → E-Mails). */
type NachVorlage = {
  vorlageCode: MailCode;
  werte: Record<string, string>;
  /** Zu den eingestellten Rollen dazu, wenn in diesem einen Fall jemand anders dran ist. */
  weitereRollen?: RolleCode[];
  /** Diese Person nicht anschreiben, weil sie den Vorgang selbst ausgelöst hat. */
  ohnePersonId?: string;
};

/**
 * Betreff und Text fest aus dem Code, an feste Rollen. Für Sicherheitshinweise,
 * die sich nicht über die Vorlagenpflege entschärfen lassen sollen (E-27).
 */
type FesterText = {
  rollen: RolleCode[];
  /** Nur für das Versandprotokoll. */
  protokollCode: string;
  betreff: string;
  text: string;
  /** Über genau diesen Zugang statt über den gültigen, nacheinander (`sendeMailsUeber`). */
  ueber: SmtpZugang;
};

export type VerteilerErgebnis = {
  empfaenger: number;
  gesendet: number;
  /** Die Schule hat diese Mail ausgeschaltet — es ging absichtlich nichts raus. */
  ausgeschaltet: boolean;
};

const NIEMAND: VerteilerErgebnis = { empfaenger: 0, gesendet: 0, ausgeschaltet: false };

/**
 * Schickt eine Mail aus dem Katalog an die Schule: an alle Personen mit einer
 * der eingestellten Rollen, deren Status automatische Mails zulässt, und an die
 * zusätzlich eingetragenen Adressen.
 *
 * Wirft nie: Ein fehlgeschlagener Versand darf die bereits gespeicherte
 * fachliche Änderung nicht zurücknehmen. Der Aufrufer bekommt aber Zahlen
 * zurück und kann sie dem Bedienenden melden — genau das fehlte bisher.
 */
export async function sendeAnRollen(auftrag: NachVorlage): Promise<VerteilerErgebnis> {
  const vorlage = await ladeVorlage(auftrag.vorlageCode);
  if (!vorlage.aktiv) return { ...NIEMAND, ausgeschaltet: true };
  return verteile({
    rollen: [...new Set([...vorlage.rollen, ...(auftrag.weitereRollen ?? [])])],
    ohnePersonId: auftrag.ohnePersonId,
    zusaetzlich: vorlage.kopienAn,
    vorlageCode: auftrag.vorlageCode,
    betreff: fuelleVorlage(vorlage.betreff, auftrag.werte),
    text: fuelleVorlage(vorlage.text, auftrag.werte),
    ueber: null,
  });
}

/** Wie `sendeAnRollen`, aber mit festem Text und über einen bestimmten Zugang. Wirft nie. */
export async function sendeFestenTextAnRollen(auftrag: FesterText): Promise<VerteilerErgebnis> {
  return verteile({ ...auftrag, zusaetzlich: [], vorlageCode: auftrag.protokollCode });
}

async function verteile(auftrag: {
  rollen: RolleCode[];
  ohnePersonId?: string;
  zusaetzlich: string[];
  vorlageCode: string;
  betreff: string;
  text: string;
  ueber: SmtpZugang | null;
}): Promise<VerteilerErgebnis> {
  const { betreff, text } = auftrag;
  try {
    const personen = await prisma.person.findMany({
      where: {
        rollen: { some: { rolleCode: { in: auftrag.rollen } } },
        status: { automatikMails: true },
        id: auftrag.ohnePersonId ? { not: auftrag.ohnePersonId } : undefined,
      },
      select: { id: true, email: true },
    });
    // Wer schon über seine Rolle angeschrieben wird, bekommt keine zweite Mail.
    const bekannt = new Set(personen.map((p) => p.email.toLowerCase()));
    const empfaenger: { id: string | null; email: string }[] = [
      ...personen,
      ...auftrag.zusaetzlich.filter((a) => !bekannt.has(a)).map((email) => ({ id: null, email })),
    ];

    if (empfaenger.length === 0) {
      await meldeAusfall(
        betreff,
        `Keine Person mit einer der Rollen ${auftrag.rollen.join(", ")} und eingeschalteten ` +
          "Automatik-Mails. Die Nachricht ging an niemanden.",
      );
      return NIEMAND;
    }

    const mails = empfaenger.map((ziel) => ({
      an: ziel.email,
      personId: ziel.id,
      vorlageCode: auftrag.vorlageCode,
      betreff,
      text,
    }));

    // Über einen festen Zugang (Warnung nach E-27): nacheinander über höchstens
    // eine Verbindung zur Zeit. Je Empfänger eine eigene, gleichzeitige Anmeldung scheiterte
    // bei Anbietern, die gleichzeitige Sitzungen begrenzen — und dann fehlte
    // ausgerechnet ein Teil der Sicherheitshinweise. Scheitert der Server
    // selbst, bricht `sendeMailsUeber` nach der ersten Mail ab; der Aufrufer
    // sieht „0 gesendet“ und weicht auf den anderen Zugang aus.
    //
    // Sonst parallel: Der Pool hält drei Verbindungen offen, und der Absender
    // wartete bisher bei hakendem SMTP je Empfänger bis zu 20 Sekunden vor
    // einem Spinner.
    const ergebnisse = auftrag.ueber
      ? await sendeMailsUeber(auftrag.ueber, mails).catch((fehler) => {
          console.error(`[VERTEILER] Versand fehlgeschlagen (Vorlage ${auftrag.vorlageCode}):`, fehlerFuersLog(fehler));
          return mails.map(() => ({ gesendet: false }));
        })
      : await Promise.all(
          mails.map((mail) =>
            sendeMail(mail).catch((fehler) => {
              // Person-ID statt Adresse: Das Container-Log erreicht keine
              // Anonymisierung (siehe mailer.ts, ohneAdressen).
              console.error(
                `[VERTEILER] Versand fehlgeschlagen (Person ${mail.personId ?? "–"}, Vorlage ${auftrag.vorlageCode}):`,
                fehlerFuersLog(fehler),
              );
              return { gesendet: false };
            }),
          ),
        );

    const gesendet = ergebnisse.filter((e) => e.gesendet).length;
    if (gesendet === 0) {
      await meldeAusfall(betreff, `Zustellung an alle ${empfaenger.length} Empfänger fehlgeschlagen.`);
    }

    return { empfaenger: empfaenger.length, gesendet, ausgeschaltet: false };
  } catch (fehler) {
    console.error("[VERTEILER] Verteiler fehlgeschlagen:", auftrag.vorlageCode, fehler);
    return NIEMAND;
  }
}

/**
 * Hinterlässt eine sichtbare Spur, wenn eine Nachricht niemanden erreicht hat.
 * Die Betriebsansicht liest `email_versand` — ohne diese Zeile wäre der Ausfall
 * unsichtbar.
 */
async function meldeAusfall(betreff: string, grund: string): Promise<void> {
  try {
    await prisma.emailVersand.create({
      data: { empfaenger: "(kein Empfänger)", betreff, status: "FEHLER", fehler: grund },
    });
  } catch (fehler) {
    console.error("[VERTEILER] Ausfall konnte nicht protokolliert werden:", grund, fehler);
  }
}
