/**
 * GBS Campus — erster Admin ohne Mail: Regeln ohne Datenbank
 * (11_SPEC-Mailversand-Einstellungen.md, Abschnitt 5.5, E-26 = A).
 *
 * Auf einem frischen Server kommt niemand hinein: Ein neues Konto meldet sich
 * per Anmeldelink an, und den verschickt erst ein eingerichteter Mailversand.
 * Das Skript `scripts/admin-anlegen.ts` (im Image: `node admin-anlegen.js`)
 * legt deshalb ein Admin-Konto mit Passwort an. Wer es aufruft, hat Root auf
 * dem Server und ist damit ohnehin vertrauenswürdig.
 *
 * Hier steht nur, WAS mit einer Eingabe geschieht, ohne Datenbank und ohne
 * Terminal. So prüft `scripts/pruefe-mailversand.ts` die Entscheidungen, und
 * der Datenbankteil (`admin-anlegen-io.ts`) bleibt schmal.
 */

import { pruefeNeuePerson } from "@/lib/benutzerverwaltung";
import { ROLLE, STATUS } from "@/lib/constants";

/** Der Weg, über den sich das neue Konto anmeldet: Passwort statt Anmeldelink. */
export const ANMELDEPFAD_PASSWORT = "/anmelden/passwort";

/** Steht in Audit und Statusverlauf, damit man den Weg später erkennt. */
export const ANLASS_ADMIN_SKRIPT = "ADMIN_SKRIPT";

/** So viele Versuche je Frage, dann bricht das Skript ab, statt endlos zu fragen. */
export const VERSUCHE_JE_FRAGE = 3;

export type AdminEingabe = { email: string; vorname: string; nachname: string };

export type Pruefung<T> = { ok: true; wert: T } | { ok: false; meldung: string };

/** Adresse prüfen und vereinheitlichen (getrimmt, klein), mit denselben Regeln wie die Benutzerverwaltung. */
export function pruefeAdminEmail(roh: string): Pruefung<string> {
  const ergebnis = pruefeNeuePerson({ vorname: "x", nachname: "x", email: roh });
  if (ergebnis.ok) return { ok: true, wert: ergebnis.werte.email };
  const meldung = ergebnis.meldungen.find((m) => m.feld === "email")?.meldung ?? "Bitte eine gültige E-Mail-Adresse angeben.";
  return { ok: false, meldung };
}

/** Vor- oder Nachname prüfen, mit denselben Regeln wie die Benutzerverwaltung. */
export function pruefeAdminName(roh: string, feld: "vorname" | "nachname"): Pruefung<string> {
  const ergebnis = pruefeNeuePerson({
    vorname: feld === "vorname" ? roh : "x",
    nachname: feld === "nachname" ? roh : "x",
    email: "platzhalter@example.org",
  });
  if (ergebnis.ok) return { ok: true, wert: feld === "vorname" ? ergebnis.werte.vorname : ergebnis.werte.nachname };
  const meldung = ergebnis.meldungen.find((m) => m.feld === feld)?.meldung ?? "Bitte einen Namen angeben.";
  return { ok: false, meldung };
}

/** Was über eine schon vorhandene Person bekannt sein muss, um zu entscheiden. */
export type BestehendePerson = {
  vorname: string;
  nachname: string;
  statusCode: string;
  statusBezeichnung: string;
  istTerminal: boolean;
  rollen: string[];
  hatPasswort: boolean;
};

export type AdminPlan =
  | { art: "NEU" }
  | {
      art: "BESTEHEND";
      /** Bekommt die Person ADMIN erst jetzt? */
      rolleHinzu: boolean;
      /** Ersetzt das neue Passwort ein vorhandenes? */
      passwortErsetzen: boolean;
      /** Was geschehen wird, Zeile für Zeile; danach kommt die Frage. */
      erklaerung: string[];
    }
  | { art: "ABGELEHNT"; meldung: string };

/**
 * Was mit dieser Adresse geschieht.
 *
 * - Gibt es niemanden: neu anlegen.
 * - Ist die Person anonymisiert oder in einem Endzustand: ablehnen. Aus einem
 *   Endzustand führt kein Weg heraus (`status.ts`), und die Passwort-Anmeldung
 *   lässt solche Konten nicht hinein. Den Status still zurückzusetzen hieße,
 *   am Statusverlauf vorbei zu arbeiten.
 * - Sonst: Rolle ADMIN und Passwort nur nach Rückfrage (SPEC 5.5).
 */
export function planeAdmin(bestand: BestehendePerson | null): AdminPlan {
  if (bestand === null) return { art: "NEU" };

  if (bestand.statusCode === STATUS.ANONYMISIERT) {
    return {
      art: "ABGELEHNT",
      meldung:
        "Unter dieser Adresse steht eine anonymisierte Person. Ihr Konto lässt sich nicht wieder nutzen. Bitte eine andere Adresse wählen.",
    };
  }
  if (bestand.istTerminal) {
    return {
      art: "ABGELEHNT",
      meldung:
        `Die Person unter dieser Adresse hat den Status „${bestand.statusBezeichnung}“. Aus diesem Status ` +
        "kommt niemand mehr ins Portal, und das Skript ändert keinen Status. Bitte eine andere Adresse wählen.",
    };
  }

  const rolleHinzu = !bestand.rollen.includes(ROLLE.ADMIN);
  const passwortErsetzen = bestand.hatPasswort;
  const name = `${bestand.vorname} ${bestand.nachname}`;
  const teile = [
    `Diese Adresse gehört schon ${name} (Status „${bestand.statusBezeichnung}“` +
      (bestand.rollen.length > 0 ? `, Rollen: ${[...bestand.rollen].sort().join(", ")}` : ", ohne Rolle") +
      ").",
    rolleHinzu ? "Die Person bekommt die Rolle ADMIN." : "Die Person ist schon Administrator.",
    passwortErsetzen
      ? "Ihr bisheriges Passwort wird ersetzt, und alle ihre Sitzungen enden."
      : "Sie bekommt ein Passwort, und alle ihre Sitzungen enden.",
  ];
  return { art: "BESTEHEND", rolleHinzu, passwortErsetzen, erklaerung: teile };
}

/**
 * Die Frage selbst bleibt einzeilig: readline zeichnet die Eingabezeile beim
 * Korrigieren neu und rechnet dabei mit einer Zeile Aufforderung.
 */
export const RUECKFRAGE = "Fortfahren? [j/N] ";

/** Nur ein ausdrückliches Ja zählt; alles andere, auch eine leere Eingabe, ist Nein. */
export function istJa(antwort: string): boolean {
  return ["j", "ja", "y", "yes"].includes(antwort.trim().toLowerCase());
}

/** Wohin sich das Konto danach anmeldet. Ohne APP_URL nur der Pfad. */
export function anmeldeAdresse(appUrl: string | undefined): string {
  const basis = (appUrl ?? "").trim().replace(/\/+$/, "");
  return basis ? `${basis}${ANMELDEPFAD_PASSWORT}` : ANMELDEPFAD_PASSWORT;
}

/** Die Abschlussmeldung: was geschehen ist und was als Nächstes zu tun ist. */
export function abschlussText(e: { email: string; neu: boolean; appUrl: string | undefined }): string {
  return [
    e.neu ? `Fertig: ${e.email} ist als Administrator angelegt.` : `Fertig: ${e.email} ist Administrator und hat ein neues Passwort.`,
    `Anmelden unter ${anmeldeAdresse(e.appUrl)} mit dieser Adresse und dem eben gesetzten Passwort.`,
    "Danach unter Einstellungen → E-Mail-Versand den Mailversand einrichten, falls er noch fehlt.",
  ].join("\n");
}
