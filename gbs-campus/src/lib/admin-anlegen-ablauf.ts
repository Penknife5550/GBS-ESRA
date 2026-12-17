/**
 * GBS Campus — erster Admin ohne Mail: der Ablauf der Fragen
 * (11_SPEC-Mailversand-Einstellungen.md, Abschnitt 5.5).
 *
 * Getrennt vom Terminal: `scripts/admin-anlegen.ts` reicht eine echte Konsole
 * herein, `scripts/pruefe-mailversand-db.ts` eine mit vorbereiteten Antworten.
 * So läuft in der Prüfung derselbe Ablauf wie auf dem Server.
 *
 * Das Passwort kommt nur über die verdeckte Frage herein, nie über Argumente
 * oder Umgebungsvariablen: Die stünden in der Shell-Historie oder in `ps`.
 */

import { zahl } from "@/lib/einstellungen";
import { hashePasswort, pruefePasswort } from "@/lib/passwort";
import {
  abschlussText,
  istJa,
  planeAdmin,
  pruefeAdminEmail,
  pruefeAdminName,
  RUECKFRAGE,
  VERSUCHE_JE_FRAGE,
  type Pruefung,
} from "@/lib/admin-anlegen";
import {
  grunddatenVorhanden,
  ladeBestehendePerson,
  legeAdminAn,
  machePersonZumAdmin,
  vorhandeneAdmins,
} from "@/lib/admin-anlegen-io";

export type Konsole = {
  schreibe(text: string): void;
  /** Eine sichtbare Frage. `null`, wenn die Eingabe zu Ende ist (Strg+D, Ende der Pipe). */
  frage(text: string): Promise<string | null>;
  /** Eine Frage, deren Antwort nicht auf dem Bildschirm erscheint. */
  frageVerdeckt(text: string): Promise<string | null>;
};

/** Rückgabewert für den Prozess: 0 = angelegt bzw. geändert, 1 = nichts geändert. */
export type Ausgang = 0 | 1;

class EingabeZuEnde extends Error {}

async function frageGeprueft<T>(k: Konsole, text: string, pruefe: (roh: string) => Pruefung<T>): Promise<T | null> {
  for (let versuch = 1; versuch <= VERSUCHE_JE_FRAGE; versuch++) {
    const roh = await k.frage(text);
    if (roh === null) throw new EingabeZuEnde();
    const ergebnis = pruefe(roh);
    if (ergebnis.ok) return ergebnis.wert;
    k.schreibe(ergebnis.meldung);
  }
  return null;
}

async function fragePasswort(k: Konsole, email: string): Promise<string | null> {
  const mindestLaenge = await zahl("AUTH_PASSWORT_MIN_LAENGE");
  for (let versuch = 1; versuch <= VERSUCHE_JE_FRAGE; versuch++) {
    const passwort = await k.frageVerdeckt(`Passwort (mindestens ${mindestLaenge} Zeichen, wird nicht angezeigt): `);
    if (passwort === null) throw new EingabeZuEnde();
    const maengel = pruefePasswort(passwort, mindestLaenge, email);
    if (maengel.length > 0) {
      k.schreibe(maengel[0].meldung);
      continue;
    }
    const wiederholt = await k.frageVerdeckt("Passwort wiederholen: ");
    if (wiederholt === null) throw new EingabeZuEnde();
    if (wiederholt !== passwort) {
      k.schreibe("Die beiden Eingaben stimmen nicht überein.");
      continue;
    }
    return passwort;
  }
  return null;
}

const ZU_OFT = "Zu viele ungültige Eingaben. Nichts geändert.";

export async function adminAnlegenAblauf(k: Konsole, appUrl: string | undefined): Promise<Ausgang> {
  try {
    return await ablauf(k, appUrl);
  } catch (fehler) {
    if (fehler instanceof EingabeZuEnde) {
      k.schreibe("Eingabe beendet. Nichts geändert.");
      return 1;
    }
    throw fehler;
  }
}

async function ablauf(k: Konsole, appUrl: string | undefined): Promise<Ausgang> {
  k.schreibe("Admin-Konto mit Passwort anlegen (GBS Campus). Abbrechen mit Strg+C.");

  if (!(await grunddatenVorhanden())) {
    k.schreibe(
      "Die Grunddaten fehlen (Rolle ADMIN, Status AKTIV). Sie entstehen beim Start des App-Containers. " +
        "Bitte warten, bis der Container gestartet ist, und dann erneut aufrufen.",
    );
    return 1;
  }

  const admins = await vorhandeneAdmins();
  if (admins.length === 0) {
    k.schreibe("Bisher gibt es kein Admin-Konto.");
  } else {
    k.schreibe("Vorhandene Admin-Konten:");
    for (const a of admins) k.schreibe(`  ${a.email} (${a.status}${a.kommtHinein ? "" : ", kommt nicht mehr hinein"})`);
  }

  const email = await frageGeprueft(k, "E-Mail-Adresse: ", pruefeAdminEmail);
  if (email === null) {
    k.schreibe(ZU_OFT);
    return 1;
  }

  const bestand = await ladeBestehendePerson(email);
  const plan = planeAdmin(bestand);
  if (plan.art === "ABGELEHNT") {
    k.schreibe(plan.meldung);
    k.schreibe("Nichts geändert.");
    return 1;
  }

  let vorname = "";
  let nachname = "";
  if (plan.art === "BESTEHEND") {
    for (const zeile of plan.erklaerung) k.schreibe(zeile);
    const antwort = await k.frage(RUECKFRAGE);
    if (antwort === null) throw new EingabeZuEnde();
    if (!istJa(antwort)) {
      k.schreibe("Abgebrochen. Nichts geändert.");
      return 1;
    }
  } else {
    const v = await frageGeprueft(k, "Vorname: ", (roh) => pruefeAdminName(roh, "vorname"));
    if (v === null) {
      k.schreibe(ZU_OFT);
      return 1;
    }
    const n = await frageGeprueft(k, "Nachname: ", (roh) => pruefeAdminName(roh, "nachname"));
    if (n === null) {
      k.schreibe(ZU_OFT);
      return 1;
    }
    vorname = v;
    nachname = n;
  }

  const passwort = await fragePasswort(k, email);
  if (passwort === null) {
    k.schreibe(ZU_OFT);
    return 1;
  }
  const hash = await hashePasswort(passwort);

  // planeAdmin liefert NEU genau dann, wenn es niemanden unter der Adresse gibt.
  const ergebnis =
    bestand === null
      ? await legeAdminAn({ email, vorname, nachname }, hash)
      : await machePersonZumAdmin(email, { statusCode: bestand.statusCode, hatPasswort: bestand.hatPasswort }, hash);
  if (!ergebnis.ok) {
    k.schreibe(ergebnis.meldung);
    return 1;
  }
  k.schreibe(abschlussText({ email, neu: ergebnis.neu, appUrl }));
  return 0;
}
