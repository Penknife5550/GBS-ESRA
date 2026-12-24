/**
 * GBS Campus — Infomails (DB-frei)
 *
 * Eine Infomail schreibt ein Mensch selbst und schickt sie an mehrere Personen:
 * an einen Kurs, an alle Schüler, an Interessenten oder an eine eigene Gruppe.
 * Jede Person bekommt eine eigene Mail — niemand sieht die Adressen der anderen,
 * und jede Zustellung steht einzeln im Versandprotokoll.
 *
 * Hier stehen Text, Regeln und Zahlen; Versand und Datenbank in `infomail-io.ts`.
 * Die Platzhalter arbeiten wie bei den automatischen Mails (`mail-vorlagen.ts`).
 */

import { EINRICHTUNG } from "@/lib/constants";
import { BETREFF_MAX, fuelleVorlage, normalisiereText, zerlegeVorlage } from "@/lib/mail-vorlagen";

export const INFOMAIL_TEXT_MAX = 10_000;
/** Empfänger je Infomail. Bei 25 Mails je Minute sind das 20 Minuten Versand. */
export const INFOMAIL_EMPFAENGER_MAX = 500;

export const INFOMAIL_PLATZHALTER = [
  { name: "vorname", beschreibung: "Vorname" },
  { name: "nachname", beschreibung: "Nachname" },
] as const;

export type InfomailFehler = { betreff?: string; text?: string };

/** Erwartet normalisierten Text. Leeres Ergebnis heißt: in Ordnung. */
export function pruefeInfomail(betreff: string, text: string): InfomailFehler {
  const fehler: InfomailFehler = {};
  if (!betreff.trim()) fehler.betreff = "Bitte einen Betreff eingeben.";
  // Ein Zeilenumbruch im Betreff könnte weitere Kopfzeilen in die Mail schmuggeln.
  else if (/[\r\n]/.test(betreff)) fehler.betreff = "Der Betreff darf nur eine Zeile haben.";
  else if (betreff.length > BETREFF_MAX) fehler.betreff = `Bitte auf ${BETREFF_MAX} Zeichen kürzen (jetzt ${betreff.length}).`;
  // Der Betreff steht im Versandprotokoll und auf dem Sperrbildschirm.
  else if (/\{\{|\}\}/.test(betreff)) fehler.betreff = "Platzhalter gehen nur im Text, nicht im Betreff.";

  if (!text.trim()) fehler.text = "Bitte einen Text eingeben.";
  else if (text.length > INFOMAIL_TEXT_MAX) fehler.text = `Bitte auf ${INFOMAIL_TEXT_MAX} Zeichen kürzen (jetzt ${text.length}).`;
  else {
    const bekannt: readonly string[] = INFOMAIL_PLATZHALTER.map((p) => p.name);
    const unbekannt = zerlegeVorlage(text).flatMap((t) => (t.art === "platzhalter" && !bekannt.includes(t.name) ? [`{{${t.name}}}`] : []));
    if (unbekannt.length > 0) {
      fehler.text = `${[...new Set(unbekannt)].join(", ")} gibt es hier nicht und stünde wörtlich in der Mail. Möglich sind {{vorname}} und {{nachname}}.`;
    } else if (/\{\{|\}\}/.test(text.replace(/\{\{\w+\}\}/g, ""))) {
      fehler.text = "Hier steht ein angefangener Platzhalter. Er sieht so aus: {{vorname}}.";
    }
  }
  return fehler;
}

const ANREDE = "Hallo {{vorname}},";

/** Womit das Textfeld beginnt: Anrede und Gruß stehen schon da, dazwischen schreibt man. */
export function startText(absender: string): string {
  return `${ANREDE}\n\n\n\nViele Grüße\n${absender}`;
}

/** Hat jemand zwischen Anrede und Gruß etwas geschrieben? */
export function istStartText(text: string, absender: string): boolean {
  const eng = (t: string) => normalisiereText(t).replace(/\n+/g, "\n");
  return eng(text) === eng(startText(absender)) || normalisiereText(text) === "";
}

/** Steht im gespeicherten Text statt des persönlichen Links: Wer das Protokoll liest, soll niemanden abmelden können. */
export const ABBESTELL_PLATZHALTER = "[persönlicher Link]";

/**
 * Unter jeder Infomail, wer sie schickt. Wer gerade nicht zur Schule gehört,
 * findet dort auch den Weg, keine weiteren zu bekommen.
 */
export function fusszeile(abbestellLink: string | null): string {
  const zeilen = ["-- ", `${EINRICHTUNG.name} · ${EINRICHTUNG.traeger}`];
  if (abbestellLink) zeilen.push(`Sie möchten keine Infomails mehr bekommen? Hier abbestellen: ${abbestellLink}`);
  return zeilen.join("\n");
}

export function personenText(
  text: string,
  person: { vorname: string; nachname: string },
  abbestellLink: string | null,
): string {
  return `${fuelleVorlage(text, { vorname: person.vorname, nachname: person.nachname })}\n\n${fusszeile(abbestellLink)}\n`;
}

// ---------------------------------------------------------------------------
// Stand einer Infomail
// ---------------------------------------------------------------------------

/** `ausgelassen`: bewusst nicht gesendet, weil die Person inzwischen abbestellt hat oder kein Empfänger mehr ist. */
export type InfomailZahlen = { gesamt: number; gesendet: number; wartend: number; fehler: number; ausgelassen: number };

export function zaehleStand(zeilen: readonly { status: string; anzahl: number }[]): InfomailZahlen {
  const summe = (...status: string[]) => zeilen.filter((z) => status.includes(z.status)).reduce((s, z) => s + z.anzahl, 0);
  return {
    gesamt: zeilen.reduce((s, z) => s + z.anzahl, 0),
    gesendet: summe("GESENDET"),
    wartend: summe("WARTEND"),
    fehler: summe("FEHLER", "BOUNCE"),
    ausgelassen: summe("AUSGELASSEN"),
  };
}

/** Der Stand einer fertigen Infomail in Worten. */
export function verschicktText({ gesamt, ausgelassen }: Pick<InfomailZahlen, "gesamt" | "ausgelassen">): string {
  if (ausgelassen === gesamt) return "Nicht gesendet";
  if (ausgelassen > 0) return `An ${gesamt - ausgelassen} von ${gesamt} verschickt`;
  return gesamt === 1 ? "Verschickt" : `An alle ${gesamt} verschickt`;
}

// ---------------------------------------------------------------------------
// Tempo
// ---------------------------------------------------------------------------

/**
 * Abstand zwischen zwei Infomails. Microsoft 365 nimmt je Postfach höchstens 30
 * Mails in der Minute an; mit 25 bleibt Platz für Anmeldelinks, die währenddessen
 * jemand anfordert — ohne sie käme niemand ins Portal.
 */
export const VERSAND_ABSTAND_MS = 2_400;

/** Ab wann eine belegte, nicht abgeschlossene Zeile als abgebrochen gilt (Zeitgrenzen des Mailservers mit Reserve). */
export const ABGEBROCHEN_NACH_MS = 10 * 60_000;

/** „etwa eine Minute“ — wie lange der Versand an so viele Personen dauert. */
export function dauerText(anzahl: number): string {
  const minuten = Math.round((anzahl * VERSAND_ABSTAND_MS) / 60_000);
  return minuten < 1 ? "wenige Sekunden" : minuten === 1 ? "etwa eine Minute" : `etwa ${minuten} Minuten`;
}
