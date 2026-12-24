/**
 * GBS Campus — Honorar: Korrektur- und Nachholwege (reine Regeln und Texte)
 *
 * Drei Wege, die es vor Code-Review 4 nicht gab:
 *
 *  - Dozentenwechsel an einem abgerechneten Abend (M11): gesperrt, solange der
 *    Abend in einer Abrechnung steht. Sonst bliebe der eingefrorene Posten in der
 *    Abrechnung des bisherigen Dozenten, beim neuen zaehlte der Abend als
 *    gehalten, liesse sich aber nie abrechnen (Posten.terminId ist @unique).
 *    Korrekturweg: eine nicht genehmigte Abrechnung stornieren (oder den Antrag
 *    zurueckgeben), umhaengen, neu abrechnen.
 *  - Nachversand eines Belegs (M12): Genehmigung und Satz-Genehmigung setzen
 *    zuerst die fachliche Tatsache und versenden den Beleg best-effort. Scheitert
 *    der Versand, bleibt `fibuGesendetAm` bzw. `dmsGesendetAm` leer — der Beleg
 *    muss sich dann mit derselben Beleg-Nr nachsenden lassen, ohne SQL.
 *  - Ehrliche Rueckmeldung zum Versand: nicht mehr pauschal „E-Mail noch nicht
 *    eingerichtet“, sondern der tatsaechliche Ausgang und der Weg zum Nachholen.
 *
 * Bewusst ohne Datenbank und ohne Importe: Route, IO-Teil, Client-Komponenten
 * und `scripts/pruefe-honorar-abrechnung.ts` nutzen dieselbe Quelle.
 */

/** Status einer Abrechnung — deckungsgleich mit dem Prisma-Enum, hier ohne Prisma-Import. */
export type AbrechnungStatus = "OFFEN" | "ZURUECKGEGEBEN" | "FREIGEGEBEN" | "AUSGEZAHLT";

/**
 * Fachliches Nein eines Honorar-Schreibwegs; die Route bildet es auf den
 * HTTP-Status ab. Gilt fuer die Korrekturwege und ebenso fuer Abrechnen,
 * Freigeben und Auszahlen.
 */
export type KorrekturFehler = "eingabe" | "recht" | "fehlt" | "konflikt" | "server";

/** HTTP-Status je fachlichem Nein (Hausregel: 400 Eingabe, 403 nicht zuständig, 404 fehlt, 409 Konflikt, 500 Betrieb). */
export function statusFuer(code: KorrekturFehler): number {
  switch (code) {
    case "eingabe":
      return 400;
    case "recht":
      return 403;
    case "fehlt":
      return 404;
    case "konflikt":
      return 409;
    case "server":
      return 500;
  }
}

// -----------------------------------------------------------------------------
// Dozentenwechsel an einem abgerechneten Abend (M11)
// -----------------------------------------------------------------------------

/**
 * Solange die Abrechnung nicht genehmigt ist, gibt es einen Weg: Eigene der
 * Verwaltung lassen sich stornieren, einen Antrag des Dozenten gibt die
 * Schulleitung zurück — danach lässt er sich ebenfalls stornieren.
 */
export const ABEND_IN_ABRECHNUNG =
  "Dieser Abend ist bereits abgerechnet — erst die Abrechnung stornieren oder den Antrag des Dozenten zurückgeben.";

/**
 * Ob die Dozentenzuordnung eines Termins geaendert werden darf. Liefert null
 * (erlaubt) oder die Meldung fuer die 409.
 *
 * Gesperrt wird nur eine ECHTE Aenderung: Die Stundenplan-Seite schickt Fach und
 * Dozent immer gemeinsam — eine reine Fach-Korrektur an einem abgerechneten
 * Abend (derselbe Dozent) bleibt erlaubt. Auch das Entfernen des Dozenten (neu =
 * null) ist eine Aenderung.
 *
 * @param bisher der aktuell gespeicherte Dozent des Termins
 * @param neu    der gewuenschte Dozent (undefined = Feld nicht geschickt)
 * @param abrechnungStatus Status der Abrechnung, in der der Abend steht (null = nicht abgerechnet)
 */
export function dozentWechselSperre(
  bisher: string | null,
  neu: string | null | undefined,
  abrechnungStatus: AbrechnungStatus | null,
): string | null {
  if (neu === undefined || neu === bisher) return null;
  if (abrechnungStatus === null) return null;
  if (abrechnungStatus === "OFFEN" || abrechnungStatus === "ZURUECKGEGEBEN") return ABEND_IN_ABRECHNUNG;
  // Genehmigt/ausgezahlt: Die Auszahlung ist angewiesen (Zahlungsbeleg mit IBAN
  // erzeugt), einen Storno gibt es dafuer bewusst nicht — also auch keinen
  // Hinweis auf einen.
  return "Dieser Abend ist bereits in einer genehmigten Abrechnung enthalten — die Dozentenzuordnung lässt sich nicht mehr ändern.";
}

/**
 * Die Rückfrage vor dem Storno. Bei einem Antrag, den der Dozent selbst gestellt
 * hat, gehen auch seine Fahrten und hochgeladenen Belege verloren, und er erfährt
 * es nicht von allein — das muss dastehen, bevor jemand zustimmt.
 */
export function stornoRueckfrage(a: { gesamt: string; abende: number; fahrten: number; belege: number; selbstEingereicht: boolean }): string {
  const zahl = (n: number, eins: string, viele: string) => (n === 1 ? `1 ${eins}` : `${n} ${viele}`);
  const umfang = [a.abende > 0 ? zahl(a.abende, "Abend", "Abende") : null, a.gesamt].filter(Boolean).join(", ");
  if (!a.selbstEingereicht) {
    return (
      `Abrechnung stornieren (${umfang})? Sie wird gelöscht, ihre Abende sind danach wieder offen und lassen sich neu ` +
      "abrechnen — z. B. nach einer Korrektur der Dozentenzuordnung im Stundenplan. Der Vorgang steht im Protokoll."
    );
  }
  const verloren = [
    a.fahrten > 0 ? zahl(a.fahrten, "eingetragene Fahrt", "eingetragene Fahrten") : null,
    a.belege > 0 ? zahl(a.belege, "hochgeladener Beleg", "hochgeladene Belege") : null,
  ].filter(Boolean);
  return (
    `Den Antrag des Dozenten stornieren (${umfang})? Er wird gelöscht` +
    (verloren.length > 0 ? `, samt Fahrtkosten: ${verloren.join(" und ")}. Der Dozent müsste alles neu eintragen.` : ".") +
    " Eine Nachricht bekommt er nicht, bitte sagen Sie ihm Bescheid." +
    "\n\nHonorar und Fahrtkosten sind danach wieder offen. Der Vorgang steht im Protokoll."
  );
}

// -----------------------------------------------------------------------------
// Belegversand und Nachversand (M12)
// -----------------------------------------------------------------------------

/**
 * Wohin ein Beleg geht. Der Zahlungsbeleg einer Abrechnung geht an beide: an die
 * Finanzbuchhaltung, damit sie überweist, und an das DMS als Archivkopie.
 * Honorarsatz-Belege und Zeugniskopien gehen nur an das DMS.
 */
export const BELEG_ZIELE = ["FIBU", "DMS"] as const;
export type BelegZiel = (typeof BELEG_ZIELE)[number];

/** „an das DMS“, „an die Finanzbuchhaltung“ — und wie die Adresse dazu heißt. */
export const BELEG_ZIEL: Record<BelegZiel, { an: string; adresse: string }> = {
  DMS: { an: "an das DMS", adresse: "DMS-Adresse" },
  FIBU: { an: "an die Finanzbuchhaltung", adresse: "Adresse der Finanzbuchhaltung" },
};

/**
 * Ausgang eines Belegversands.
 *  - GESENDET: Der Mailserver hat den Beleg angenommen, der Zeitpunkt ist festgehalten.
 *  - KEINE_ADRESSE: Es ist kein Postfach eingerichtet (Einstellungen → E-Mail-Versand, sonst DMS_EMAIL bzw. FIBU_EMAIL) — nichts versucht.
 *  - FEHLGESCHLAGEN: versucht, aber nicht zugestellt (SMTP-Fehler, PDF-Fehler …);
 *    ein SMTP-Fehler steht mit Ursache in der Betriebsansicht (`email_versand`).
 *    Die sieht nur der Administrator (Recht SYSTEM_EINSTELLUNGEN) — die Texte
 *    unten verweisen deshalb auf ihn, nicht direkt auf die Seite.
 *  - LAEUFT: Derselbe Beleg wird in diesem Moment schon gesendet (Sperre belegt).
 */
export type BelegVersand = "GESENDET" | "KEINE_ADRESSE" | "FEHLGESCHLAGEN" | "LAEUFT";
export type DmsVersand = BelegVersand;

/**
 * Ob ein Wert ein Versand-Ausgang ist — fuer den Query-Parameter `?freigabe=…`,
 * mit dem der Genehmigen-Knopf den Ausgang an die Detailseite weitergibt.
 */
export function istBelegVersand(wert: unknown): wert is BelegVersand {
  return wert === "GESENDET" || wert === "KEINE_ADRESSE" || wert === "FEHLGESCHLAGEN" || wert === "LAEUFT";
}

/**
 * Hinweis statt „Beleg erneut senden“, wenn kein Postfach eingerichtet ist: Der
 * Nachversand lieferte dann sicher eine 500 — Knopf und Aufforderung zum
 * Nachsenden liefen ins Leere.
 */
export function nichtEingerichtetText(ziel: BelegZiel): string {
  return (
    `Es ist keine ${BELEG_ZIEL[ziel].adresse} eingerichtet (Einstellungen → E-Mail-Versand, Administrator) — ` +
    "nachsenden lässt sich der Beleg erst, wenn der Administrator sie eingerichtet hat."
  );
}

/** Ausgang eines Versandversuchs; zusaetzlich: war inzwischen schon gesendet. */
export type BelegAusgang = BelegVersand | "SCHON_GESENDET";

/** Betreff, Text und Anhangname einer Beleg-Mail an das DMS (gebaut in den Beleg-Modulen). */
export type DmsMail = { betreff: string; text: string; dateiname: string };

/**
 * Rueckmeldung nach Genehmigung bzw. Satz-Genehmigung zum Belegversand. Nennt den
 * tatsaechlichen Ausgang und — wenn der Beleg nicht angekommen ist — den Weg zum
 * Nachholen. Frueher stand hier bei JEDEM Fehlschlag „E-Mail noch nicht
 * eingerichtet“, auch bei einem SMTP-Aussetzer.
 */
export function belegVersandText(belegNr: string, versand: BelegVersand, ziel: BelegZiel): string {
  const { an, adresse } = BELEG_ZIEL[ziel];
  switch (versand) {
    case "GESENDET":
      return `Beleg ${belegNr} ${an} gesendet.`;
    case "KEINE_ADRESSE":
      return (
        `Beleg ${belegNr} erzeugt, aber nicht ${an} gesendet: Es ist keine ${adresse} eingerichtet (Einstellungen → E-Mail-Versand, Administrator). ` +
        `Nach der Einrichtung lässt er sich über „Beleg erneut senden“ nachsenden.`
      );
    case "FEHLGESCHLAGEN":
      return (
        `Beleg ${belegNr} erzeugt, aber nicht ${an} zugestellt. Die Ursache sieht der Administrator im ` +
        `Versandprotokoll (Verwaltung → Betrieb); der Beleg lässt sich über „Beleg erneut senden“ nachsenden.`
      );
    case "LAEUFT":
      return `Beleg ${belegNr} wird gerade ${an} gesendet. Bitte die Seite gleich neu laden.`;
  }
}

/**
 * Ob der Zahlungsbeleg einer Abrechnung (erneut) gesendet werden darf. Liefert
 * null (erlaubt) oder die Meldung fuer die 409. Erlaubt nur, wenn die Abrechnung
 * genehmigt oder ausgezahlt ist, eine Beleg-Nr traegt (vergeben bei der
 * Genehmigung) und der Beleg an diesem Ziel noch nicht angekommen ist. Dieselbe
 * Funktion entscheidet, ob die Detailseite den Knopf zeigt.
 */
export function pruefeAbrechnungNachversand(
  a: { status: AbrechnungStatus; belegNr: string | null; dmsGesendetAm: Date | null; fibuGesendetAm: Date | null },
  ziel: BelegZiel,
): string | null {
  if (a.status === "OFFEN" || a.status === "ZURUECKGEGEBEN") {
    return "Diese Abrechnung ist noch nicht genehmigt und hat noch keinen Beleg.";
  }
  if (!a.belegNr) return "Diese Abrechnung hat keine Beleg-Nr.";
  if (ziel === "DMS" ? a.dmsGesendetAm : a.fibuGesendetAm) return `Der Beleg ist bereits ${BELEG_ZIEL[ziel].an} gesendet.`;
  return null;
}

/** Wie `pruefeAbrechnungNachversand`, fuer den Beleg einer Satz-Genehmigung. */
export function pruefeSatzNachversand(s: { dmsBelegNr: string | null; dmsGesendetAm: Date | null }): string | null {
  if (!s.dmsBelegNr) return "Dieser Satz hat keine Beleg-Nr.";
  if (s.dmsGesendetAm) return "Der Beleg ist bereits an das DMS gesendet.";
  return null;
}

export type NachversandErgebnis =
  | { ok: true; belegNr: string }
  | { ok: false; code: KorrekturFehler; meldung: string };

/**
 * Bildet den Ausgang eines Nachversands auf das Ergebnis der Route ab. Nicht
 * zugestellt ist ein Betriebsfehler (500), kein Eingabefehler; „laeuft gerade“
 * und „inzwischen gesendet“ sind Konflikte mit dem aktuellen Stand (409).
 */
export function nachversandErgebnis(belegNr: string, ausgang: BelegAusgang, ziel: BelegZiel): NachversandErgebnis {
  const { an, adresse } = BELEG_ZIEL[ziel];
  switch (ausgang) {
    case "GESENDET":
      return { ok: true, belegNr };
    case "KEINE_ADRESSE":
      return {
        ok: false,
        code: "server",
        meldung: `Es ist keine ${adresse} eingerichtet (Einstellungen → E-Mail-Versand, Administrator) — der Beleg kann nicht gesendet werden.`,
      };
    case "FEHLGESCHLAGEN":
      return {
        ok: false,
        code: "server",
        meldung:
          `Der Beleg ${belegNr} konnte nicht ${an} zugestellt werden. Die Ursache sieht der Administrator ` +
          `im Versandprotokoll (Verwaltung → Betrieb). Bitte später noch einmal versuchen.`,
      };
    case "LAEUFT":
      return {
        ok: false,
        code: "konflikt",
        meldung: `Der Beleg ${belegNr} wird gerade schon gesendet. Bitte die Seite gleich neu laden.`,
      };
    case "SCHON_GESENDET":
      return { ok: false, code: "konflikt", meldung: `Der Beleg ${belegNr} ist inzwischen bereits ${an} gesendet.` };
  }
}
