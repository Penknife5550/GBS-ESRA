/**
 * GBS Campus — Honorar-Abrechnung: Zahlungsbeleg für FiBu und DMS (reine Inhaltslogik)
 *
 * Nach der Genehmigung geht ein Zahlungsbeleg an die Finanzbuchhaltung (damit sie
 * überweist) und an das DMS (Archivkopie). Er ist bewusst vollständig — Dozent,
 * Zahlungsempfänger inkl. IBAN, jeder Abend, jede Fahrt mit ihrer Rechnung, die
 * Anlagen und die Gesamtsumme —, damit ohne Rückfrage überwiesen werden und ein
 * Dritter alles nachvollziehen kann.
 *
 * DB-frei: baut nur die PDF-Blöcke und die Mails aus übergebenen Daten. Die IBAN
 * wird vom IO-Teil (`honorar-abrechnung-io.ts`) aus der Person entschlüsselt und
 * hier als Klartext hereingereicht. Kein QR (abhängigkeitsfreier PDF-Erzeuger) —
 * die Referenz ist die Beleg-Nummer.
 */

import type { PdfBlock } from "@/lib/pdf";
import type { BelegZiel, DmsMail } from "@/lib/honorar-korrektur";
import { euro } from "@/lib/honorar";
import { euroCent, fahrtRechnung, gesamtText, type FahrtArt } from "@/lib/fahrtkosten";
import { datum, datumZeit } from "@/lib/datum";
import { EINRICHTUNG } from "@/lib/constants";

export type AbrechnungPosten = { datum: Date; fach: string | null; betrag: number };

export type AbrechnungFahrt = {
  tag: Date;
  bezeichnung: string;
  art: FahrtArt;
  strecke: string | null;
  kmZehntel: number | null;
  satzCent: number | null;
  betragCent: number;
  /** Dateinamen der Anlagen, die zu dieser Fahrt gehören. */
  anlagen: string[];
};

export type AbrechnungBelegDaten = {
  belegNr: string;
  erzeugtAm: Date;
  dozent: string;
  semester: string;
  statusText: string;
  kontoinhaber: string | null;
  /** IBAN im Klartext — bewusst vollständig auf dem Zahlungsbeleg. */
  iban: string;
  /** Wer die Abrechnung eingereicht oder angelegt hat. */
  eingereichtVon: string | null;
  eingereichtAm: Date;
  freigegebenVon: string | null;
  freigegebenAm: Date | null;
  ausgezahltAm: Date | null;
  posten: AbrechnungPosten[];
  /** Honorar in ganzen Euro. */
  summe: number;
  fahrten: AbrechnungFahrt[];
  fahrtkostenCent: number;
  notiz: string | null;
  /**
   * Nachversand eines nicht angekommenen Belegs (M12): Das PDF trägt dann einen
   * sichtbaren Kopie-Vermerk. Übernimmt der Empfänger nur den Anhang, stünde die
   * Warnung aus der Mail sonst nirgends — und ging der erste Versand doch durch,
   * lägen dort zwei gleich aussehende Zahlungsbelege.
   */
  nachversand?: BelegZiel;
  /** Abruf aus dem Portal: Dort ist die IBAN gekürzt, und das steht auch dabei. */
  portalKopie?: boolean;
};

/** IBAN in Vierergruppen für die Lesbarkeit: „DE12 3456 7890 …". */
function ibanGruppiert(iban: string): string {
  return iban.replace(/\s+/g, "").replace(/(.{4})/g, "$1 ").trim();
}

/** „DE02 **** 2051“ — genug, um das Konto wiederzuerkennen, zu wenig zum Abschreiben. */
export function ibanGekuerzt(iban: string): string {
  const ohne = iban.replace(/\s+/g, "");
  return `${ohne.slice(0, 4)} **** ${ohne.slice(-4)}`;
}

/** „4 Abende“, „1 Fahrt“. */
function anzahl(n: number, einzahl: string, mehrzahl: string): string {
  return `${n} ${n === 1 ? einzahl : mehrzahl}`;
}

export function honorarText(a: { summe: number; posten: readonly unknown[] }): string {
  return `${euro(a.summe)} (${anzahl(a.posten.length, "Abend", "Abende")})`;
}

export function fahrtkostenText(a: { fahrtkostenCent: number; fahrten: readonly unknown[] }): string {
  return a.fahrten.length === 0 ? "keine" : `${euroCent(a.fahrtkostenCent)} (${anzahl(a.fahrten.length, "Fahrt", "Fahrten")})`;
}

function alleAnlagen(daten: AbrechnungBelegDaten): string[] {
  return daten.fahrten.flatMap((f) => f.anlagen);
}

const NACHVERSAND = (belegNr: string, ziel: BelegZiel) =>
  `Dieser Zahlungsbeleg ist nach der Genehmigung nicht ${ziel === "DMS" ? "im DMS" : "bei der Finanzbuchhaltung"} angekommen ` +
  `und wird mit unveränderter Beleg-Nr. nachgereicht. Liegt der Beleg ${belegNr} dort bereits vor, ist dies eine Kopie — ` +
  "bitte nicht erneut anweisen. Die Bankverbindung ist der beim Nachversand hinterlegte Stand.";

/** Baut aus den Abrechnungsdaten die PDF-Bausteine. Rein, ohne Datenbank. */
export function baueAbrechnungBelegBloecke(daten: AbrechnungBelegDaten): PdfBlock[] {
  const b: PdfBlock[] = [];

  b.push({ art: "titel", text: "Honorar-Abrechnung — Zahlungsbeleg" });
  b.push({
    art: "klein",
    text: `Beleg-Nr. ${daten.belegNr} · erzeugt am ${datumZeit(daten.erzeugtAm)} · ${EINRICHTUNG.name} · ${EINRICHTUNG.traeger}`,
  });
  if (daten.portalKopie) {
    b.push({
      art: "klein",
      text: "Kopie aus dem Portal, die IBAN ist gekürzt. Vollständig steht sie nur auf dem Beleg der Finanzbuchhaltung.",
    });
  }
  if (daten.nachversand) {
    b.push({ art: "h2", text: `NACHVERSAND – Kopie des Belegs ${daten.belegNr}, nicht erneut anweisen` });
    b.push({ art: "absatz", text: NACHVERSAND(daten.belegNr, daten.nachversand) });
  }

  b.push({ art: "h2", text: "Zu zahlen" });
  b.push({ art: "kv", label: "Gesamtbetrag", wert: gesamtText(daten) });
  b.push({ art: "kv", label: "Kontoinhaber", wert: daten.kontoinhaber ?? daten.dozent });
  b.push({ art: "kv", label: "IBAN", wert: daten.portalKopie ? daten.iban : ibanGruppiert(daten.iban) });
  b.push({ art: "kv", label: "Beleg-Nr.", wert: daten.belegNr });

  b.push({ art: "h2", text: "Abrechnung" });
  b.push({ art: "kv", label: "Dozent", wert: daten.dozent });
  b.push({ art: "kv", label: "Semester", wert: daten.semester });
  b.push({ art: "kv", label: "Status", wert: daten.statusText });
  b.push({
    art: "kv",
    label: "Eingereicht",
    wert: [daten.eingereichtVon ? `von ${daten.eingereichtVon}` : null, `am ${datumZeit(daten.eingereichtAm)}`].filter(Boolean).join(" "),
  });
  if (daten.freigegebenAm) {
    b.push({
      art: "kv",
      label: "Genehmigt",
      wert: [daten.freigegebenVon ? `von ${daten.freigegebenVon}` : null, `am ${datumZeit(daten.freigegebenAm)}`].filter(Boolean).join(" "),
    });
  }
  if (daten.ausgezahltAm) b.push({ art: "kv", label: "Ausgezahlt am", wert: datum(daten.ausgezahltAm) });
  if (daten.notiz) b.push({ art: "kv", label: "Bemerkung", wert: daten.notiz });

  if (daten.posten.length > 0) {
    b.push({ art: "h2", text: "Honorar" });
    b.push({
      art: "tabelle",
      kopf: ["Unterrichtsabend", "Betrag"],
      breiten: [0.78, 0.22],
      zeilen: [
        ...daten.posten.map((p) => ({ zellen: [`${datum(p.datum)}${p.fach ? " · " + p.fach : ""}`, euro(p.betrag)] })),
        { zellen: [`Honorar für ${anzahl(daten.posten.length, "Abend", "Abende")}`, euro(daten.summe)] },
      ],
    });
  }

  if (daten.fahrten.length > 0) {
    b.push({ art: "h2", text: "Fahrtkosten" });
    b.push({
      art: "tabelle",
      kopf: ["Fahrt", "Berechnung", "Betrag"],
      breiten: [0.5, 0.28, 0.22],
      zeilen: [
        ...daten.fahrten.map((f) => ({
          zellen: [`${datum(f.tag)} · ${f.bezeichnung}`, fahrtRechnung(f), euroCent(f.betragCent)],
          zusatz: [f.strecke, f.anlagen.length > 0 ? f.anlagen.map(kurzerAnlagenname).join(", ") : null].filter(Boolean).join(" · ") || undefined,
        })),
        { zellen: [`Fahrtkosten für ${anzahl(daten.fahrten.length, "Fahrt", "Fahrten")}`, "", euroCent(daten.fahrtkostenCent)] },
      ],
    });
    const anlagen = alleAnlagen(daten);
    if (anlagen.length > 0) {
      b.push({ art: "leer" });
      b.push({ art: "klein", text: `Anlagen zu diesem Beleg: ${anlagen.join(", ")}` });
    }
  }

  b.push({ art: "leer" });
  b.push({
    art: "klein",
    text:
      "Honorar und Kilometersätze sind auf dem Stand des Einreichens festgeschrieben und ändern sich durch spätere " +
      "Anpassungen nicht mehr. Maschinell erzeugt; Rückfragen an die Schulverwaltung unter Angabe der Beleg-Nummer.",
  });

  return b;
}

/** „HONA-…-Anlage-2.jpg“ → „Anlage 2“, für die Zeile unter der Fahrt. */
function kurzerAnlagenname(name: string): string {
  const nummer = /-Anlage-(\d+)\./.exec(name)?.[1];
  return nummer ? `Anlage ${nummer}` : name;
}

/**
 * Betreff, Text und Anhangname der DMS-Mail zum Zahlungsbeleg — gemeinsam für
 * die Genehmigung und den Nachversand (M12), damit beide Wege dieselbe Regel tragen.
 *
 * Kein Dozentenname im Betreff: `email_versand.betreff` bleibt in unserer
 * Datenbank stehen und würde von der Anonymisierung (Art. 17) nicht erfasst.
 * Der Name steht im PDF und im Text; Beleg-Nr + Semester genügen zur Zuordnung.
 */
export function baueAbrechnungDmsMail(daten: AbrechnungBelegDaten): DmsMail {
  return {
    betreff: `Honorar-Abrechnung ${daten.belegNr} — ${daten.semester}${daten.nachversand ? NACHVERSAND_BETREFF : ""}`,
    text:
      nachversandVorspann(daten) +
      `Archivkopie eines genehmigten Zahlungsbelegs der ${EINRICHTUNG.name}.\n\n` +
      `Dozent: ${daten.dozent}\nSemester: ${daten.semester}\nGesamt: ${gesamtText(daten)}\nBeleg-Nr.: ${daten.belegNr}\n\n` +
      "Der vollständige Beleg mit Zahlungsempfänger (inkl. IBAN) und allen Positionen liegt im angehängten PDF" +
      (alleAnlagen(daten).length > 0 ? ", die Belege zu den Fahrten daneben." : "."),
    dateiname: `${daten.belegNr}.pdf`,
  };
}

export const NACHVERSAND_BETREFF = " (Nachversand)";

/** Steht beim Nachversand über dem Text der Mail — an FiBu wie an DMS. */
export function nachversandVorspann(daten: AbrechnungBelegDaten): string {
  return daten.nachversand ? `NACHVERSAND: ${NACHVERSAND(daten.belegNr, daten.nachversand)}\n\n` : "";
}

/** Die Werte für die Platzhalter der Mail an die Finanzbuchhaltung (`HONORAR_FIBU`). */
export function fibuWerte(daten: AbrechnungBelegDaten): Record<string, string> {
  const zeilen = (liste: string[]) => (liste.length > 0 ? liste.join("\n") : "keine");
  return {
    belegNr: daten.belegNr,
    dozent: daten.dozent,
    semester: daten.semester,
    honorar: honorarText(daten),
    fahrtkosten: fahrtkostenText(daten),
    gesamt: gesamtText(daten),
    genehmigung: `${daten.freigegebenVon ?? "Schulleitung"}, ${datumZeit(daten.freigegebenAm)} Uhr`,
    abende: zeilen(daten.posten.map((p) => [datum(p.datum), p.fach, euro(p.betrag)].filter(Boolean).join(" · "))),
    fahrten: zeilen(
      daten.fahrten.map((f) => [datum(f.tag), f.bezeichnung, f.strecke, fahrtRechnung(f), euroCent(f.betragCent)].filter(Boolean).join(" · ")),
    ),
    bemerkung: daten.notiz ?? "–",
    anlagen: zeilen([`${daten.belegNr}.pdf`, ...alleAnlagen(daten)]),
  };
}
