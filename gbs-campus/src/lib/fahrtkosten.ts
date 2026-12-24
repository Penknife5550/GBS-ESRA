/**
 * GBS Campus — Fahrtkosten der Dozenten: DB-freie Kernlogik
 *
 * Verkehrsmittel und Sätze pflegt die Schule selbst. Zwei Arten: KILOMETER
 * rechnet km mal Satz am Fahrttag, BELEG erstattet, was auf der Fahrkarte steht.
 * Hier steht, was ohne Datenbank entscheidbar ist — der geltende Satz, die
 * Rechnung in Cent, das Lesen der Eingaben, die Prüfung eines Belegs am Inhalt
 * und die Prüfung eines ganzen Antrags. Formular und Server nutzen dieselben
 * Funktionen, damit im Formular dieselbe Summe steht, die der Server einfriert.
 *
 * Eine Fahrt hängt am TAG, nicht am Termin: Zwei Einheiten am selben Abend sind
 * eine Fahrt. Gerechnet wird in ganzen Cent und in Zehntelkilometern.
 */

import { euro } from "@/lib/honorar";

export type FahrtArt = "KILOMETER" | "BELEG";

/** Ein Satz je Kilometer. `gueltigAb` ist ein Kalendertag („2026-09-01“). */
export type KmSatz = { centJeKm: number; gueltigAb: string; eingetragenAm: string };

export type VerkehrsmittelZeile = {
  id: string;
  bezeichnung: string;
  art: FahrtArt;
  aktiv: boolean;
  saetze: KmSatz[];
};

/** Grenzen der Eingaben — im Code, nicht nur im Formular. */
export const KM_MAX_ZEHNTEL = 20_000; // 2.000 km am Tag
export const BETRAG_MAX_CENT = 200_000; // 2.000 € je Fahrt
export const KM_SATZ_MAX_CENT = 500;
export const FAHRTEN_JE_TAG_MAX = 6;
export const BELEGE_JE_FAHRT_MAX = 6;
export const STRECKE_MAX = 120;
export const BEMERKUNG_MAX = 500;
export const RUECKGABE_GRUND_MAX = 1000;
export const VERKEHRSMITTEL_NAME_MAX = 40;

// -----------------------------------------------------------------------------
// Rechnen und schreiben
// -----------------------------------------------------------------------------

/**
 * Der Satz je Kilometer, der an diesem Tag gilt: das späteste „gültig ab“, das
 * nicht nach dem Tag liegt; bei gleichem Tag die zuletzt eingetragene Zeile
 * (eine Korrektur ist eine neue Zeile, wie beim Honorarsatz). null, wenn an dem
 * Tag noch kein Satz galt — dann gibt es keinen stillen Ersatzwert.
 */
export function kmSatzAm(tag: string, saetze: readonly KmSatz[]): number | null {
  let treffer: KmSatz | null = null;
  for (const s of saetze) {
    if (s.gueltigAb > tag) continue;
    if (
      treffer === null ||
      s.gueltigAb > treffer.gueltigAb ||
      (s.gueltigAb === treffer.gueltigAb && s.eingetragenAm >= treffer.eingetragenAm)
    ) {
      treffer = s;
    }
  }
  return treffer ? treffer.centJeKm : null;
}

/**
 * Die nächste Änderung nach `heute`: ihr Tag und der Satz, der dann gilt. Der Satz
 * kommt aus `kmSatzAm`, damit eine Korrektur zum selben Tag auch in der Anzeige
 * gewinnt und nicht nur in der Rechnung.
 */
export function naechsterKmSatz(heute: string, saetze: readonly KmSatz[]): { ab: string; centJeKm: number } | null {
  const ab = saetze.map((s) => s.gueltigAb).filter((tag) => tag > heute).sort()[0];
  const centJeKm = ab === undefined ? null : kmSatzAm(ab, saetze);
  return ab === undefined || centJeKm === null ? null : { ab, centJeKm };
}

/** Kilometer mal Satz, auf ganze Cent kaufmännisch gerundet (wie der CHECK in der Datenbank). */
export function kmBetragCent(kmZehntel: number, satzCent: number): number {
  return Math.round((kmZehntel * satzCent) / 10);
}

const ZWEI_STELLEN = new Intl.NumberFormat("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Cent in deutscher Schreibweise: „1.234,50 €“. */
export function euroCent(cent: number): string {
  return `${ZWEI_STELLEN.format(cent / 100)} €`;
}

/** Honorar (ganze Euro) und Fahrtkosten (Cent) zusammen, in Cent. */
export function gesamtCent(a: { summe: number; fahrtkostenCent: number }): number {
  return a.summe * 100 + a.fahrtkostenCent;
}

/** Gesamtbetrag, ohne Nachkommastellen, wenn keine Fahrtkosten dabei sind. */
export function gesamtText(a: { summe: number; fahrtkostenCent: number }): string {
  return a.fahrtkostenCent === 0 ? euro(a.summe) : euroCent(gesamtCent(a));
}

/** Zehntelkilometer als Text: „24 km“, „12,5 km“. */
export function kmText(kmZehntel: number): string {
  return `${new Intl.NumberFormat("de-DE", { maximumFractionDigits: 1 }).format(kmZehntel / 10)} km`;
}

/** „0,30 € je km“. */
export function kmSatzText(cent: number): string {
  return `${euroCent(cent)} je km`;
}

/** Wie eine Fahrt zustande kommt: „24 km × 0,30 €“ bzw. „laut Beleg“. */
export function fahrtRechnung(f: { art: FahrtArt; kmZehntel: number | null; satzCent: number | null }): string {
  return f.art === "KILOMETER" && f.kmZehntel !== null && f.satzCent !== null
    ? `${kmText(f.kmZehntel)} × ${euroCent(f.satzCent)}`
    : "laut Beleg";
}

/** Kilometerangabe lesen: „24“, „12,5“ oder „12.5“. */
export function leseKm(eingabe: string): { wert: number } | { fehler: string } {
  const text = eingabe.trim().replace(/\s*km$/i, "");
  if (text === "") return { fehler: "Bitte die gefahrenen Kilometer eintragen." };
  if (!/^\d{1,4}([.,]\d)?$/.test(text)) return { fehler: "Bitte die Kilometer als Zahl eintragen, zum Beispiel 24 oder 12,5." };
  const wert = Math.round(Number(text.replace(",", ".")) * 10);
  if (wert <= 0) return { fehler: "Die Kilometer müssen größer als 0 sein." };
  if (wert > KM_MAX_ZEHNTEL) return { fehler: `Höchstens ${kmText(KM_MAX_ZEHNTEL)} je Fahrt.` };
  return { wert };
}

/** Geldbetrag lesen: „12“, „12,5“, „12,50“ oder „12.50“. Ein Tausenderpunkt wird abgewiesen statt geraten. */
export function leseBetrag(eingabe: string): { wert: number } | { fehler: string } {
  const text = eingabe.trim().replace(/\s*(€|eur|euro)$/i, "");
  if (text === "") return { fehler: "Bitte den Betrag vom Beleg eintragen." };
  if (!/^\d{1,5}([.,]\d{1,2})?$/.test(text)) return { fehler: "Bitte den Betrag so eintragen: 12,50" };
  const wert = Math.round(Number(text.replace(",", ".")) * 100);
  if (wert <= 0) return { fehler: "Der Betrag muss größer als 0 sein." };
  if (wert > BETRAG_MAX_CENT) return { fehler: `Höchstens ${euroCent(BETRAG_MAX_CENT)} je Fahrt.` };
  return { wert };
}

/** Kilometersatz lesen (Euro je km): „0,30“. 0 ist erlaubt, ein Satz über 5 € ist ein Tippfehler. */
export function leseKmSatz(eingabe: string): { wert: number } | { fehler: string } {
  const text = eingabe.trim().replace(/\s*€.*$/, "");
  if (!/^\d{1,2}([.,]\d{1,2})?$/.test(text)) return { fehler: "Bitte den Satz in Euro je Kilometer eintragen, zum Beispiel 0,30." };
  const wert = Math.round(Number(text.replace(",", ".")) * 100);
  if (wert > KM_SATZ_MAX_CENT) return { fehler: `Höchstens ${euroCent(KM_SATZ_MAX_CENT)} je Kilometer.` };
  return { wert };
}

// -----------------------------------------------------------------------------
// Belegdateien
// -----------------------------------------------------------------------------

export type BelegTyp = "application/pdf" | "image/jpeg" | "image/png";

export const BELEG_MAX_BYTES = 5 * 1024 * 1024;
/** Alles zusammen geht als Anhang einer Mail raus; Mailserver nehmen meist 20 bis 25 MB samt Kodierung. */
export const BELEGE_GESAMT_MAX_BYTES = 12 * 1024 * 1024;
/** So viele Dateien ohne Antrag darf ein Dozent gleichzeitig liegen haben. */
export const BELEGE_OFFEN_MAX = 40;

const ENDUNG: Record<BelegTyp, string> = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png" };

/**
 * Was eine Datei wirklich ist — an ihren ersten Bytes erkannt, nicht an Name
 * oder gemeldetem Typ. null heißt: nicht erlaubt.
 */
export function belegTyp(inhalt: Uint8Array): BelegTyp | null {
  const beginntMit = (...bytes: number[]) => bytes.every((b, i) => inhalt[i] === b);
  if (beginntMit(0x25, 0x50, 0x44, 0x46, 0x2d)) return "application/pdf"; // %PDF-
  if (beginntMit(0xff, 0xd8, 0xff)) return "image/jpeg";
  if (beginntMit(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  return null;
}

/**
 * Dateiname für Anzeige und Download: ohne Pfad und Steuerzeichen, gekürzt, mit
 * der Endung des echten Inhalts (eine umbenannte Datei heißt danach richtig).
 */
export function belegDateiname(roh: string, typ: BelegTyp): string {
  const stamm = roh
    .replace(/^.*[\\/]/, "")
    .replace(/\.[^.]*$/, "")
    // Nur Buchstaben, Ziffern und wenige harmlose Zeichen: Der Name steht später in einem Header.
    .replace(/[^\p{L}\p{N} ._-]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60)
    .trim();
  return `${stamm || "Beleg"}.${ENDUNG[typ]}`;
}

/** Name der Anlage in der Mail an die FiBu: „HONA-2026-12-24-1A2B3C4D-Anlage-1.jpg“. */
export function anlageName(belegNr: string, nummer: number, typ: string): string {
  return `${belegNr}-Anlage-${nummer}.${ENDUNG[typ as BelegTyp] ?? "bin"}`;
}

/** „240 KB“, „1,4 MB“. */
export function groesseText(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${new Intl.NumberFormat("de-DE", { maximumFractionDigits: 1 }).format(bytes / 1024 / 1024)} MB`;
}

// -----------------------------------------------------------------------------
// Der Antrag
// -----------------------------------------------------------------------------

/** Ein Unterrichtstag des Dozenten, wie ihn das Antragsformular anbietet. */
export type AntragsTag = {
  /** Kalendertag in Berlin, „2026-10-06“. */
  tag: string;
  /** Die noch nicht abgerechneten Einheiten dieses Tages mit ihrem Satz. */
  einheiten: { terminId: string; beginn: string; fach: string | null; betrag: number }[];
  /** Für diesen Tag stehen schon Fahrtkosten in einem anderen Antrag. */
  fahrtSchonBeantragt: boolean;
};

export type FahrtEingabe = {
  verkehrsmittelId: string;
  strecke?: string | null;
  kmZehntel?: number | null;
  betragCent?: number | null;
  belegIds?: string[];
};

export type TagEingabe = { tag: string; honorar: boolean; fahrten: FahrtEingabe[] };

export type GepruefteFahrt = {
  tag: string;
  verkehrsmittelId: string;
  bezeichnung: string;
  art: FahrtArt;
  strecke: string | null;
  kmZehntel: number | null;
  satzCent: number | null;
  betragCent: number;
  belegIds: string[];
};

export type AntragErgebnis =
  | {
      ok: true;
      terminIds: string[];
      fahrten: GepruefteFahrt[];
      abende: number;
      summe: number;
      fahrtkostenCent: number;
    }
  /** `konflikt`: Der Stand im Formular passt nicht mehr zur Datenbank. */
  | { ok: false; art: "eingabe" | "konflikt"; meldung: string; tag?: string };

const VERALTET = "Ihre Abende haben sich seit dem Öffnen geändert. Bitte die Seite neu laden und noch einmal prüfen.";

/** „06.10.2026“ aus „2026-10-06“. */
function tagText(tag: string): string {
  return tag.split("-").reverse().join(".");
}

/**
 * Prüft einen Antrag gegen das, was dem Dozenten zusteht, und rechnet ihn aus.
 * Beträge aus der Anfrage gelten nur bei Belegen; Honorar und Kilometergeld
 * kommen immer aus den hinterlegten Sätzen.
 *
 * `belege`: die hochgeladenen Dateien dieses Dozenten, die er verwenden darf.
 */
export function pruefeAntrag(
  eingabe: readonly TagEingabe[],
  kontext: {
    tage: readonly AntragsTag[];
    verkehrsmittel: readonly VerkehrsmittelZeile[];
    belege: readonly { id: string; groesse: number }[];
  },
): AntragErgebnis {
  const nein = (meldung: string, tag?: string, art: "eingabe" | "konflikt" = "eingabe"): AntragErgebnis => ({ ok: false, art, meldung, tag });
  const terminIds: string[] = [];
  const fahrten: GepruefteFahrt[] = [];
  const gesehen = new Set<string>();
  const benutzteBelege = new Set<string>();
  let summe = 0;
  let fahrtkostenCent = 0;
  let belegBytes = 0;

  // Nach Tag geordnet, gleich wie das Formular sie schickt: So stehen die Fahrten auf dem Beleg.
  for (const e of [...eingabe].sort((a, b) => a.tag.localeCompare(b.tag))) {
    if (!e.honorar && e.fahrten.length === 0) continue;
    const tag = kontext.tage.find((t) => t.tag === e.tag);
    if (!tag || gesehen.has(e.tag)) return nein(VERALTET, e.tag, "konflikt");
    gesehen.add(e.tag);
    const wann = tagText(e.tag);

    if (e.honorar) {
      if (tag.einheiten.length === 0) return nein(VERALTET, e.tag, "konflikt");
      for (const einheit of tag.einheiten) {
        terminIds.push(einheit.terminId);
        summe += einheit.betrag;
      }
    }

    if (e.fahrten.length > 0 && tag.fahrtSchonBeantragt) {
      return nein(`Für den ${wann} sind schon Fahrtkosten beantragt.`, e.tag, "konflikt");
    }
    if (e.fahrten.length > FAHRTEN_JE_TAG_MAX) return nein(`Höchstens ${FAHRTEN_JE_TAG_MAX} Fahrten je Tag (${wann}).`, e.tag);

    for (const f of e.fahrten) {
      const mittel = kontext.verkehrsmittel.find((v) => v.id === f.verkehrsmittelId && v.aktiv);
      if (!mittel) return nein(`Bitte für den ${wann} ein Verkehrsmittel wählen.`, e.tag);
      const strecke = f.strecke?.trim().replace(/\s+/g, " ") || null;
      if (strecke && strecke.length > STRECKE_MAX) return nein(`Die Strecke am ${wann} ist zu lang (höchstens ${STRECKE_MAX} Zeichen).`, e.tag);

      const belegIds = [...new Set(f.belegIds ?? [])];
      if (belegIds.length > BELEGE_JE_FAHRT_MAX) return nein(`Höchstens ${BELEGE_JE_FAHRT_MAX} Belege je Fahrt (${wann}).`, e.tag);
      for (const id of belegIds) {
        const beleg = kontext.belege.find((b) => b.id === id);
        if (!beleg) return nein(`Ein Beleg vom ${wann} ist nicht mehr da. Bitte noch einmal hochladen.`, e.tag);
        if (benutzteBelege.has(id)) return nein(`Ein Beleg ist zweimal angehängt (${wann}).`, e.tag);
        benutzteBelege.add(id);
        belegBytes += beleg.groesse;
      }

      let kmZehntel: number | null = null;
      let satzCent: number | null = null;
      let betragCent: number;
      if (mittel.art === "KILOMETER") {
        kmZehntel = f.kmZehntel ?? 0;
        if (!Number.isInteger(kmZehntel) || kmZehntel <= 0) return nein(`Bitte für den ${wann} die Kilometer eintragen.`, e.tag);
        if (kmZehntel > KM_MAX_ZEHNTEL) return nein(`Höchstens ${kmText(KM_MAX_ZEHNTEL)} je Fahrt (${wann}).`, e.tag);
        satzCent = kmSatzAm(e.tag, mittel.saetze);
        if (satzCent === null) return nein(`Für „${mittel.bezeichnung}“ galt am ${wann} noch kein Kilometersatz. Bitte an die Verwaltung wenden.`, e.tag);
        betragCent = kmBetragCent(kmZehntel, satzCent);
      } else {
        betragCent = f.betragCent ?? 0;
        if (!Number.isInteger(betragCent) || betragCent <= 0) return nein(`Bitte für den ${wann} den Betrag vom Beleg eintragen.`, e.tag);
        if (betragCent > BETRAG_MAX_CENT) return nein(`Höchstens ${euroCent(BETRAG_MAX_CENT)} je Fahrt (${wann}).`, e.tag);
        if (belegIds.length === 0) return nein(`Bitte für den ${wann} den Beleg hochladen („${mittel.bezeichnung}“ wird nach Beleg erstattet).`, e.tag);
      }

      fahrtkostenCent += betragCent;
      fahrten.push({ tag: e.tag, verkehrsmittelId: mittel.id, bezeichnung: mittel.bezeichnung, art: mittel.art, strecke, kmZehntel, satzCent, betragCent, belegIds });
    }
  }

  if (terminIds.length === 0 && fahrten.length === 0) return nein("Bitte mindestens einen Abend auswählen.");
  if (belegBytes > BELEGE_GESAMT_MAX_BYTES) {
    return nein(
      `Alle Belege zusammen sind größer als ${groesseText(BELEGE_GESAMT_MAX_BYTES)}. Bitte kleinere Dateien hochladen oder den Antrag auf zwei Male verteilen.`,
    );
  }
  return { ok: true, terminIds, fahrten, abende: terminIds.length, summe, fahrtkostenCent };
}

// -----------------------------------------------------------------------------
// Wer genehmigt?
// -----------------------------------------------------------------------------

/**
 * Darf diese Person die Abrechnung genehmigen oder zurückgeben?
 *
 * Genehmigen ist Sache der Schulleitung (Recht HONORAR_GENEHMIGEN). Niemand
 * genehmigt sein eigenes Honorar. Unterrichtet die Schulleitung selbst, stünde
 * ihr Antrag sonst für immer: Dann darf ersatzweise die Verwaltung (Recht
 * HONORAR_ABRECHNEN) — aber nicht, wenn sie die Abrechnung selbst angelegt hat.
 *
 * Liefert null (darf) oder den Grund.
 */
export function genehmigungsSperre(e: {
  akteurId: string;
  darfGenehmigen: boolean;
  darfAbrechnen: boolean;
  dozentId: string;
  erstelltVonId: string | null;
  /** Hat der Dozent selbst das Recht zu genehmigen, ist er also Schulleitung? */
  dozentGenehmigtSonst: boolean;
}): string | null {
  if (e.akteurId === e.dozentId) return "Das eigene Honorar genehmigt jemand anders.";
  if (e.darfGenehmigen) return null;
  if (e.dozentGenehmigtSonst && e.darfAbrechnen) {
    return e.erstelltVonId === e.akteurId ? "Sie haben diese Abrechnung selbst angelegt. Genehmigen muss sie jemand anders." : null;
  }
  return "Genehmigen kann nur die Schulleitung.";
}
