/**
 * GBS Campus — Infomails verschicken und nachverfolgen (Datenbank und Mailserver)
 *
 * Ablauf: „Senden“ legt die Infomail und je Empfänger eine wartende Zeile in
 * `email_versand` an und ist damit fertig. Verschickt wird danach im Hintergrund,
 * eine Mail nach der anderen (`VERSAND_ABSTAND_MS`). Wer währenddessen das
 * Fenster schließt, verliert nichts; startet der Server neu, macht der Worker
 * weiter.
 *
 * Damit niemand eine Mail doppelt bekommt, belegt jeder Versand seine Zeile
 * vorher mit einem bedingten Update (`versuchAm`). Bricht der Prozess genau
 * zwischen Belegen und Ergebnis ab, weiß niemand, ob die Mail raus ist — dann
 * steht dort „unklar“, statt sie auf Verdacht noch einmal zu schicken.
 */

import { createHmac, timingSafeEqual } from "crypto";
import type { MitgeteilterStand } from "@/lib/abend-aenderung";
import { erreichtAlleTeilnehmer, schliesseMitteilung } from "@/lib/abend-aenderung-io";
import { stempelGeheimnis } from "@/lib/anmelde-schutz";
import { protokolliere } from "@/lib/audit";
import { prisma } from "@/lib/db";
import { beschreibeAuswahl, bekommtInfomails, gehoertDazu } from "@/lib/gruppen";
import { ladeAuswahl } from "@/lib/gruppen-io";
import {
  ABBESTELL_PLATZHALTER,
  ABGEBROCHEN_NACH_MS,
  INFOMAIL_EMPFAENGER_MAX,
  VERSAND_ABSTAND_MS,
  personenText,
  pruefeInfomail,
  type InfomailFehler,
} from "@/lib/infomail";
import { drosselUeberschritten } from "@/lib/magic-link";
import { TESTMAIL_UNKLAR, type MailFehlerErklaerung } from "@/lib/mail-konfiguration";
import { ladeMailKonfiguration } from "@/lib/mail-konfiguration-io";
import { TEST_PRAEFIX, normalisiereText } from "@/lib/mail-vorlagen";
import { sendeMail, sendeMailUeber } from "@/lib/mailer";
import { PROTOKOLL_INFOMAIL, PROTOKOLL_INFOMAILTEST } from "@/lib/versandprotokoll";

type Akteur = { id: string; vorname: string; nachname: string; email: string };

// ---------------------------------------------------------------------------
// Abbestellen
// ---------------------------------------------------------------------------

/**
 * Der Link zum Abbestellen braucht keine Tabelle: Die Unterschrift über die
 * Personen-Id reicht als Nachweis, gilt unbegrenzt und kann nichts anderes als
 * Infomails ab- und wieder anbestellen.
 */
function unterschrift(personId: string): string {
  return createHmac("sha256", stempelGeheimnis()).update(`infomail-abbestellen:${personId}`).digest("base64url");
}

export function abbestellToken(personId: string): string {
  return `${personId}.${unterschrift(personId)}`;
}

/** Wem der Token gehört, oder null. */
export function personAusToken(token: string): string | null {
  const punkt = token.indexOf(".");
  if (punkt < 1) return null;
  const personId = token.slice(0, punkt);
  const soll = Buffer.from(unterschrift(personId));
  const ist = Buffer.from(token.slice(punkt + 1));
  return soll.length === ist.length && timingSafeEqual(soll, ist) ? personId : null;
}

/** Im Fragment (#), wie alle Links aus Mails: So landet der Token in keinem Zugriffslog. */
export function abbestellLink(personId: string): string {
  return `${process.env.APP_URL ?? "http://localhost:3000"}/infomails/abbestellen#token=${abbestellToken(personId)}`;
}

/**
 * Vermerkt „keine Infomails mehr“ oder nimmt es zurück. `akteurId` ist gesetzt,
 * wenn die Verwaltung es in der Akte einträgt, sonst kam es über den Link.
 */
export async function setzeAbbestellt(
  personId: string,
  abbestellt: boolean,
  akteurId: string | null,
  headers?: Headers,
): Promise<"OK" | "UNBEKANNT"> {
  const person = await prisma.person.findFirst({
    where: { id: personId, status: { istTerminal: false } },
    select: { infomailAbbestelltAm: true },
  });
  if (!person) return "UNBEKANNT";
  if ((person.infomailAbbestelltAm !== null) === abbestellt) return "OK";
  await prisma.person.update({ where: { id: personId }, data: { infomailAbbestelltAm: abbestellt ? new Date() : null } });
  await protokolliere({
    aktion: abbestellt ? "INFOMAIL_ABBESTELLT" : "INFOMAIL_WIEDER_BESTELLT",
    objektTyp: "Person",
    objektId: personId,
    akteurId,
    // Ohne Akteur gälte der Eintrag als vom System — es war aber die Person über ihren Link.
    quelle: "WEB",
    headers,
  });
  return "OK";
}

// ---------------------------------------------------------------------------
// Anlegen
// ---------------------------------------------------------------------------

export type InfomailEingabe = {
  /** Vom Browser vergeben: Dieselbe Id ein zweites Mal verschickt nichts noch einmal. */
  id: string;
  betreff: string;
  text: string;
  antwortAn: string | null;
  personIds: readonly string[];
  /**
   * Gesetzt, wenn die E-Mail aus dem Entwurf zu einem abgesagten oder verlegten
   * Abend entstand: Geht sie an alle Teilnehmer, ist die Änderung mitgeteilt.
   */
  mitteilung?: readonly MitgeteilterStand[];
};

export type AnlageErgebnis =
  | { ok: true; id: string; anzahl: number; ausgelassen: number; mitgeteilt?: boolean }
  | { ok: false; art: "EINGABE"; fehler: InfomailFehler }
  | { ok: false; art: "KEINE_EMPFAENGER" | "NICHT_EINGERICHTET" | "KENNUNG_VERGEBEN" }
  | { ok: false; art: "ZU_VIELE"; anzahl: number };

export async function legeInfomailAn(eingabe: InfomailEingabe, akteur: Akteur, headers?: Headers): Promise<AnlageErgebnis> {
  const betreff = normalisiereText(eingabe.betreff);
  const text = normalisiereText(eingabe.text);
  const fehler = pruefeInfomail(betreff, text);
  if (Object.keys(fehler).length > 0) return { ok: false, art: "EINGABE", fehler };

  // Ohne Mailversand entstünden lauter Fehlschläge, die danach auf „Heute“ stehen.
  if (!(await ladeMailKonfiguration()).smtp) return { ok: false, art: "NICHT_EINGERICHTET" };

  const daten = await ladeAuswahl();
  const gewuenscht = new Set(eingabe.personIds);
  const empfaenger = daten.personen.filter((p) => gewuenscht.has(p.id) && bekommtInfomails(p));
  if (empfaenger.length === 0) return { ok: false, art: "KEINE_EMPFAENGER" };
  if (empfaenger.length > INFOMAIL_EMPFAENGER_MAX) return { ok: false, art: "ZU_VIELE", anzahl: empfaenger.length };

  const empfaengerText = beschreibeAuswahl(new Set(empfaenger.map((p) => p.id)), daten.gruppen);
  let mitgeteilt: boolean | undefined;
  const neu = await prisma.$transaction(async (tx) => {
    const { count } = await tx.infomail.createMany({
      data: [{ id: eingabe.id, betreff, text, antwortAn: eingabe.antwortAn, empfaengerText, erstelltVonId: akteur.id }],
      skipDuplicates: true,
    });
    if (count === 0) return false;
    await tx.emailVersand.createMany({
      data: empfaenger.map((p) => ({
        personId: p.id,
        empfaenger: p.email,
        betreff,
        vorlageCode: PROTOKOLL_INFOMAIL,
        infomailId: eingabe.id,
        text: personenText(text, p, gehoertDazu(p) ? null : ABBESTELL_PLATZHALTER),
      })),
    });
    if (eingabe.mitteilung?.length) {
      // Wer nur dem Dozenten Bescheid gibt, hat es den Teilnehmern noch nicht gesagt.
      mitgeteilt = await erreichtAlleTeilnehmer(tx, eingabe.mitteilung[0].id, gewuenscht);
      if (mitgeteilt) await schliesseMitteilung(tx, eingabe.mitteilung);
    }
    return true;
  });

  if (!neu) {
    // Zweiter Klick oder wiederholte Anfrage: Es bleibt bei dem, was beim ersten Mal
    // rausging. Steht inzwischen etwas anderes im Formular (Zurück-Knopf, Text
    // geändert), muss das auffallen — sonst ginge der neue Text still verloren.
    const vorhanden = await prisma.infomail.findUnique({
      where: { id: eingabe.id },
      select: { erstelltVonId: true, betreff: true, text: true, antwortAn: true, empfaenger: { select: { personId: true } } },
    });
    const dasselbe =
      vorhanden?.erstelltVonId === akteur.id &&
      vorhanden.betreff === betreff &&
      vorhanden.text === text &&
      vorhanden.antwortAn === eingabe.antwortAn &&
      vorhanden.empfaenger.length === empfaenger.length &&
      vorhanden.empfaenger.every((e) => e.personId !== null && gewuenscht.has(e.personId));
    if (!dasselbe) return { ok: false, art: "KENNUNG_VERGEBEN" };
    return { ok: true, id: eingabe.id, anzahl: empfaenger.length, ausgelassen: gewuenscht.size - empfaenger.length };
  }

  await protokolliere({
    aktion: "INFOMAIL_VERSENDET",
    objektTyp: "Infomail",
    objektId: eingabe.id,
    akteurId: akteur.id,
    // Betreff und Text schlägt die Protokollseite nach: Das Audit ist unlöschbar,
    // und ein Name im Text wäre nach einer Anonymisierung hier noch zu lesen.
    nachher: { empfaenger: empfaengerText, anzahl: empfaenger.length },
    headers,
  });
  return { ok: true, id: eingabe.id, anzahl: empfaenger.length, ausgelassen: gewuenscht.size - empfaenger.length, mitgeteilt };
}

/**
 * Stellt alle nicht zugestellten Mails dieser Infomail wieder in die Warteschlange.
 * Dieselbe Zeile, derselbe Text — nur die Adresse kommt beim Senden frisch aus der
 * Akte, denn eine falsche Adresse ist der häufigste Grund. Wer keine Infomails mehr
 * bekommt, wird dabei ausgelassen (`sendeZeile`) und gilt danach nicht mehr als offen.
 */
export async function stelleErneutEin(infomailId: string, akteur: { id: string }, headers?: Headers): Promise<number> {
  const { count } = await prisma.emailVersand.updateMany({
    where: { infomailId, status: { in: ["FEHLER", "BOUNCE"] } },
    data: { status: "WARTEND", fehler: null, versuchAm: null },
  });
  if (count > 0) {
    await protokolliere({
      aktion: "INFOMAIL_ERNEUT_VERSENDET",
      objektTyp: "Infomail",
      objektId: infomailId,
      akteurId: akteur.id,
      nachher: { anzahl: count },
      headers,
    });
  }
  return count;
}

// ---------------------------------------------------------------------------
// Versand im Hintergrund
// ---------------------------------------------------------------------------

/** Nach so vielen Fehlschlägen hintereinander liegt es am Mailserver, nicht an den Adressen. */
const FEHLSCHLAEGE_BIS_ABBRUCH = 3;

const UNKLAR =
  "Unklar: Der Versand wurde unterbrochen, während diese Mail rausging. Sie kann angekommen sein — bitte nachfragen, bevor Sie sie erneut senden.";
const NICHT_VERSUCHT = "Nicht versucht: Der Mailserver hat mehrere Mails hintereinander nicht angenommen.";

/**
 * Höchstens ein Versand je Prozess: Zwei gleichzeitig verschickte Infomails
 * verdoppelten sonst das Tempo und rissen die Grenze des Mailanbieters. Auf
 * `globalThis`, weil der Build das Modul je Einstieg bündeln kann (wie in
 * `ueberleitung.ts`). `nochmal` schließt die Lücke, in der ein Lauf gerade nichts
 * mehr findet, während neue Zeilen dazukommen.
 */
const lauf = ((globalThis as { gbsInfomailVersand?: { aktiv: boolean; nochmal: boolean } }).gbsInfomailVersand ??= {
  aktiv: false,
  nochmal: false,
});

const warte = (ms: number) => new Promise<void>((fertig) => setTimeout(fertig, ms));

/** Verschickt alles, was wartet. Kehrt sofort zurück, wenn schon ein Lauf arbeitet — der nimmt es mit. */
export async function versendeWartendeInfomails(): Promise<number> {
  if (lauf.aktiv) {
    lauf.nochmal = true;
    return 0;
  }
  lauf.aktiv = true;
  let gesendet = 0;
  let fehlschlaege = 0;
  try {
    await beendeAbgebrochene();
    do {
      lauf.nochmal = false;
      for (let zeile = await belegeNaechste(); zeile; zeile = await belegeNaechste()) {
        const beginn = Date.now();
        if (await sendeZeile(zeile)) {
          gesendet += 1;
          fehlschlaege = 0;
        } else {
          fehlschlaege += 1;
        }
        if (fehlschlaege >= FEHLSCHLAEGE_BIS_ABBRUCH) {
          await prisma.emailVersand.updateMany({
            where: { infomailId: { not: null }, status: "WARTEND", versuchAm: null },
            data: { status: "FEHLER", fehler: NICHT_VERSUCHT },
          });
          console.error("[INFOMAIL] Versand angehalten: Der Mailserver nimmt nichts an.");
          break;
        }
        await warte(Math.max(0, VERSAND_ABSTAND_MS - (Date.now() - beginn)));
      }
    } while (lauf.nochmal);
  } catch (fehler) {
    // Die Zeilen bleiben WARTEND; der Worker nimmt sie beim nächsten Lauf mit.
    console.error("[INFOMAIL] Versand unterbrochen:", fehler instanceof Error ? fehler.message : fehler);
  } finally {
    lauf.aktiv = false;
  }
  return gesendet;
}

/** Belegt, aber nie abgeschlossen: Der Prozess ist mittendrin gestorben. */
async function beendeAbgebrochene(): Promise<void> {
  await prisma.emailVersand.updateMany({
    where: { infomailId: { not: null }, status: "WARTEND", versuchAm: { lt: new Date(Date.now() - ABGEBROCHEN_NACH_MS) } },
    data: { status: "FEHLER", fehler: UNKLAR },
  });
}

type Zeile = { id: string; personId: string | null; betreff: string; text: string | null; antwortAn: string | null };

async function belegeNaechste(): Promise<Zeile | null> {
  for (;;) {
    const zeile = await prisma.emailVersand.findFirst({
      where: { infomailId: { not: null }, status: "WARTEND", versuchAm: null },
      orderBy: [{ erstelltAm: "asc" }, { id: "asc" }],
      select: { id: true, personId: true, betreff: true, text: true, infomail: { select: { antwortAn: true } } },
    });
    if (!zeile) return null;
    const belegt = await prisma.emailVersand.updateMany({
      where: { id: zeile.id, status: "WARTEND", versuchAm: null },
      data: { versuchAm: new Date() },
    });
    if (belegt.count === 1) return { ...zeile, antwortAn: zeile.infomail?.antwortAn ?? null };
    // Ein anderer Prozess war schneller — die nächste nehmen.
  }
}

async function sendeZeile(zeile: Zeile): Promise<boolean> {
  // Zwischen „Senden“ und jetzt können Minuten liegen, bis „Erneut senden“ Tage:
  // Adresse, Status und Abbestellung neu lesen.
  const person = zeile.personId
    ? await prisma.person.findFirst({
        where: { id: zeile.personId, status: { istTerminal: false } },
        select: { id: true, email: true, infomailAbbestelltAm: true },
      })
    : null;
  // Abbestellen wirkt nur bei denen, die den Link dazu bekommen; die anderen gehören zur Schule.
  const abbestellt = Boolean(person?.infomailAbbestelltAm && zeile.text && hatAbbestellLink(zeile.text));
  if (!person || !zeile.text || abbestellt) {
    await prisma.emailVersand.updateMany({
      where: { id: zeile.id, status: "WARTEND" },
      data: { status: "AUSGELASSEN", fehler: abbestellt ? "Hat Infomails inzwischen abbestellt." : "Gehört nicht mehr zu den Empfängern." },
    });
    // Zählt nicht als Fehlschlag des Mailservers.
    return true;
  }
  // Bedingt: Wird die Person genau jetzt anonymisiert, darf ihre Adresse nicht wieder ins Protokoll.
  const { count } = await prisma.emailVersand.updateMany({
    where: { id: zeile.id, person: { email: person.email } },
    data: { empfaenger: person.email },
  });
  if (count === 0) return true;
  const { gesendet } = await sendeMail({
    an: person.email,
    personId: person.id,
    betreff: zeile.betreff,
    text: mitLink(zeile.text, person.id),
    vorlageCode: PROTOKOLL_INFOMAIL,
    antwortAn: zeile.antwortAn,
    protokollId: zeile.id,
  });
  return gesendet;
}

/** Nur am Ende, also in der Fußzeile — nie im Text, den jemand geschrieben hat. */
const LINK_AM_ENDE = `${ABBESTELL_PLATZHALTER}\n`;
const hatAbbestellLink = (text: string) => text.endsWith(LINK_AM_ENDE);

function mitLink(text: string, personId: string): string {
  return hatAbbestellLink(text) ? `${text.slice(0, -LINK_AM_ENDE.length)}${abbestellLink(personId)}\n` : text;
}

/** So lange ohne Bewegung gilt ein Versand als liegengeblieben. */
const STILLSTAND_MS = 2 * 60_000;

/**
 * Für den Worker: setzt fort, was nach einem Neustart der App liegengeblieben
 * ist. Solange die App noch sendet, hält er sich heraus — sonst gingen doppelt so
 * viele Mails in der Minute raus, wie der Anbieter annimmt.
 */
export async function setzeInfomailVersandFort(jetzt = new Date()): Promise<number> {
  const seit = new Date(jetzt.getTime() - STILLSTAND_MS);
  const inBewegung = await prisma.emailVersand.count({
    where: { infomailId: { not: null }, OR: [{ versuchAm: { gte: seit } }, { status: "WARTEND", erstelltAm: { gte: seit } }] },
  });
  return inBewegung > 0 ? 0 : versendeWartendeInfomails();
}

// ---------------------------------------------------------------------------
// Testmail
// ---------------------------------------------------------------------------

export const INFOMAIL_TESTMAILS_JE_STUNDE = 20;

export type InfomailTestErgebnis =
  | { ok: true; an: string }
  | { ok: false; art: "EINGABE"; fehler: InfomailFehler }
  | { ok: false; art: "GEDROSSELT" | "NICHT_EINGERICHTET" }
  | { ok: false; art: "VERSAND"; erklaerung: MailFehlerErklaerung };

/** Schickt den Stand aus dem Editor an die eigene Adresse — so, wie ihn die Empfänger bekämen. */
export async function sendeInfomailTest(
  eingabe: { betreff: string; text: string; antwortAn: string | null },
  akteur: Akteur,
): Promise<InfomailTestErgebnis> {
  const betreff = normalisiereText(eingabe.betreff);
  const text = normalisiereText(eingabe.text);
  const fehler = pruefeInfomail(betreff, text);
  if (Object.keys(fehler).length > 0) return { ok: false, art: "EINGABE", fehler };
  if (await drosselUeberschritten(`INFOMAIL_TEST:${akteur.id}`, INFOMAIL_TESTMAILS_JE_STUNDE, 60)) {
    return { ok: false, art: "GEDROSSELT" };
  }
  const { smtp } = await ladeMailKonfiguration();
  if (!smtp) return { ok: false, art: "NICHT_EINGERICHTET" };
  const ergebnis = await sendeMailUeber(smtp, {
    an: akteur.email,
    personId: akteur.id,
    betreff: TEST_PRAEFIX + betreff,
    text: personenText(text, akteur, null),
    antwortAn: eingabe.antwortAn,
    vorlageCode: PROTOKOLL_INFOMAILTEST,
  });
  return ergebnis.gesendet ? { ok: true, an: akteur.email } : { ok: false, art: "VERSAND", erklaerung: ergebnis.fehler ?? TESTMAIL_UNKLAR };
}
