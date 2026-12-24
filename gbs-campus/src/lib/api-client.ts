/**
 * GBS Campus — Anfragen aus dem Browser
 *
 * Warum es diesen Helfer gibt: Vor dem Review stand in jeder Client-Komponente
 * `const inhalt = await antwort.json()` ohne `try/catch`, und `setLaeuft(false)`
 * kam erst danach. Bei einem Netzwerkabbruch, einem 502 während eines Deploys
 * oder jedem 500 (Next liefert dann kein JSON) warf diese Zeile — der Knopf
 * blieb dauerhaft auf „Wird gesendet …", und es erschien **keine**
 * Fehlermeldung. Wer zehn Minuten am Anmeldeformular gesessen hatte, kam nicht
 * weiter und verlor beim Neuladen alles.
 *
 * Hier gibt es deshalb nur einen Rückgabeweg: ein Ergebnis, das entweder Daten
 * oder eine deutsche Meldung trägt. Geworfen wird nichts.
 */

const ZEITGRENZE_MS = 30_000;

/**
 * Text der 401-Antwort aller geschützten API-Routen (`nichtAngemeldet()` in
 * api.ts). Er steht hier und nicht in api.ts, weil api.ts `next/server`
 * importiert und nicht ins Browser-Bundle gehört.
 *
 * Bewusst KEINE automatische Umleitung zur Anmeldung: Sie würfe alles weg, was
 * gerade eingetippt wurde. Man meldet sich in einem zweiten Tab neu an (das
 * Cookie gilt dann auch hier) und drückt denselben Knopf noch einmal.
 */
export const SITZUNG_ABGELAUFEN =
  "Ihre Sitzung ist abgelaufen. Bitte melden Sie sich in einem neuen Tab an und versuchen Sie es dann hier noch einmal — " +
  "Ihre Eingaben bleiben so lange stehen.";

export type AnfrageErgebnis<T> =
  | { ok: true; daten: T }
  | { ok: false; status: number; meldung: string; details?: FehlerDetail[] };

export type FehlerDetail = { feld?: string; meldung: string };

type Optionen = {
  methode?: "GET" | "POST" | "PUT" | "DELETE";
  /** Wird als JSON gesendet; ein `FormData` (Datei-Upload) unverändert. */
  rumpf?: unknown;
  /**
   * Wie lange auf die Antwort gewartet wird; Standard 30 s. Länger nur, wo der
   * Server selbst auf einen Dritten wartet — etwa beim Mailversand auf einen
   * Mailserver, der nicht antwortet (Zeitgrenzen in `mail-konfiguration.ts`).
   */
  zeitgrenzeMs?: number;
};

export async function sendeAnfrage<T>(pfad: string, optionen: Optionen = {}): Promise<AnfrageErgebnis<T>> {
  const { methode = "GET", rumpf, zeitgrenzeMs = ZEITGRENZE_MS } = optionen;

  const istFormular = rumpf instanceof FormData;
  let antwort: Response;
  try {
    antwort = await fetch(pfad, {
      method: methode,
      // Bei FormData setzt der Browser den Typ selbst, samt Trennzeile.
      headers: rumpf && !istFormular ? { "Content-Type": "application/json" } : undefined,
      body: istFormular ? rumpf : rumpf ? JSON.stringify(rumpf) : undefined,
      signal: AbortSignal.timeout(zeitgrenzeMs),
    });
  } catch (fehler) {
    const abgelaufen = fehler instanceof DOMException && fehler.name === "TimeoutError";
    return {
      ok: false,
      status: 0,
      meldung: abgelaufen
        ? "Der Server hat zu lange nicht geantwortet. Bitte versuchen Sie es noch einmal."
        : "Die Verbindung zum Server ist abgerissen. Bitte prüfen Sie Ihre Internetverbindung und versuchen Sie es noch einmal.",
    };
  }

  // Auch das Auslesen kann scheitern: Bei einem 502 vom Reverse Proxy oder einer
  // Next.js-Fehlerseite kommt HTML zurück, kein JSON.
  let inhalt: unknown;
  try {
    inhalt = await antwort.json();
  } catch {
    return {
      ok: false,
      status: antwort.status,
      meldung:
        antwort.status >= 500
          ? "Auf dem Server ist ein Fehler aufgetreten. Bitte versuchen Sie es später noch einmal."
          : antwort.status === 401
            ? SITZUNG_ABGELAUFEN
            : "Der Server hat unerwartet geantwortet. Bitte laden Sie die Seite neu.",
    };
  }

  const objekt = (inhalt ?? {}) as { data?: T; error?: string; details?: FehlerDetail[] };

  if (!antwort.ok) {
    // 401 mit eigenem Text (falsches Passwort, abgelaufener Anmeldelink) zeigt
    // diesen Text; nur ein 401 ohne Text gilt als abgelaufene Sitzung.
    return {
      ok: false,
      status: antwort.status,
      meldung: objekt.error ?? (antwort.status === 401 ? SITZUNG_ABGELAUFEN : "Das hat nicht geklappt."),
      details: objekt.details,
    };
  }

  return { ok: true, daten: objekt.data as T };
}
