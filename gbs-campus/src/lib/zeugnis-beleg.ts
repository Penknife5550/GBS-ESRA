/**
 * GBS Campus — Zeugnis/Bescheinigung: PDF-Bausteine (reine Inhaltslogik)
 *
 * DB-frei: baut aus einem eingefrorenen Snapshot die PDF-Blöcke über den
 * abhängigkeitsfreien `pdf.ts`: Briefkopf, Name in der Mitte, Leistungen als
 * Tabelle, Unterschrift unten (Wunsch der Schulleitung, Testrückmeldung vom
 * 23.12.2026, T4). Schrift Helvetica, nur Grautöne. Logo und Hausschrift
 * brauchen eine Bilddatei bzw. eine einzubettende Schrift — beides kann
 * `pdf.ts` nicht.
 *
 * Gestaltet wird beim Drucken, nicht beim Ausstellen: Ein Nachdruck älterer
 * Zeugnisse kommt im heutigen Layout, mit unverändertem Inhalt.
 *
 * Für den Seriendruck werden mehrere Snapshots mit einem Seitenumbruch
 * aneinandergehängt, damit jede Person auf einem eigenen Blatt beginnt.
 *
 * Ein nicht mehr gültiges Dokument (ERSETZT oder STORNIERT) bekommt im Nachdruck
 * der Schulleitung einen Kopfvermerk; für den Storno gibt es zusätzlich einen
 * kurzen Vermerk an das DMS (Beleg-Nr., Datum, „ungültig" — ohne Namen und ohne
 * den Grund).
 */

import type { PdfBlock } from "@/lib/pdf";
import type { ZeugnisSnapshot } from "@/lib/zeugnis";
import { EINRICHTUNG } from "@/lib/constants";

/** Einleitungssatz je Typ — neutral und faktisch. */
function einleitung(snapshot: ZeugnisSnapshot): string {
  switch (snapshot.typ) {
    case "ABSCHLUSS":
      return `Die ${EINRICHTUNG.name} bescheinigt die Teilnahme an der Ausbildung mit den folgenden Gesamtleistungen.`;
    case "BESCHEINIGUNG":
      return `Die ${EINRICHTUNG.name} bescheinigt die Teilnahme an den folgenden Fächern als Hörer (ohne Prüfung).`;
    default:
      return `Die ${EINRICHTUNG.name} bescheinigt die Teilnahme und die erbrachten Leistungen im folgenden Ausbildungsabschnitt.`;
  }
}

/**
 * „Mustermann, Max" → „Max Mustermann". Der Snapshot trägt den Namen in der
 * Sortierform (danach ordnet der Seriendruck); auf dem Blatt steht er so, wie
 * man ihn schreibt. Alles andere bleibt, wie es ist — auch der Platzhalter
 * eines anonymisierten Zeugnisses.
 */
export function nameAufDokument(name: string): string {
  const teile = name.split(", ");
  return teile.length === 2 ? `${teile[1]} ${teile[0]}` : name;
}

/**
 * Die Fächer als Tabelle: Fach, Ergebnis und — nur wenn jemand welche hat —
 * Punkte und Note. Eine leere Spalte sähe auf einer Bescheinigung wie eine
 * vergessene Note aus. Der Kurs steht klein unter dem Fach; nennt er das Fach
 * schon selbst („Kirchengeschichte: Antike und Mittelalter"), steht er allein.
 */
function leistungsTabelle(snapshot: ZeugnisSnapshot): PdfBlock {
  const mitPunkten = snapshot.leistungen.some((l) => l.punkte !== null);
  const mitNote = snapshot.leistungen.some((l) => l.note);
  const spalten = 1 + Number(mitPunkten) + Number(mitNote);
  const anteil = spalten === 3 ? 0.15 : 0.2;
  return {
    art: "tabelle",
    kopf: [
      snapshot.typ === "BESCHEINIGUNG" ? "Besuchte Fächer" : "Fach",
      "Ergebnis",
      ...(mitPunkten ? ["Punkte"] : []),
      ...(mitNote ? ["Note"] : []),
    ],
    breiten: [1 - spalten * anteil, ...Array<number>(spalten).fill(anteil)],
    zeilen: snapshot.leistungen.map((l) => ({
      zellen: [
        l.titel.includes(l.fach) ? l.titel : l.fach,
        l.ergebnisText,
        ...(mitPunkten ? [l.punkte === null ? "–" : String(l.punkte)] : []),
        ...(mitNote ? [l.note || "–"] : []),
      ],
      zusatz: l.titel.includes(l.fach) ? undefined : l.titel || undefined,
    })),
  };
}

/**
 * Vermerk für ein ERSETZTES Zeugnis: welche Ausfertigung an seine Stelle trat und
 * wann (bereits formatiert). Beide Angaben können fehlen, wenn der Nachfolger
 * nicht mehr auffindbar ist — der Vermerk „ungültig“ bleibt trotzdem.
 */
export type UngueltigVermerk = { durchBelegNr: string | null; am: string | null };

/** Der Kopfvermerk eines ersetzten Zeugnisses, z. B. „UNGÜLTIG – ersetzt durch Beleg ZEU-… am 01.08.2026“. */
export function ungueltigVermerkText(v: UngueltigVermerk): string {
  if (!v.durchBelegNr) return "UNGÜLTIG – dieses Dokument wurde durch eine neue Ausfertigung ersetzt.";
  return `UNGÜLTIG – ersetzt durch Beleg ${v.durchBelegNr}${v.am ? ` am ${v.am}` : ""}.`;
}

/** Vermerk für ein STORNIERTES Zeugnis: der Tag des Stornos (bereits formatiert). */
export type StornoVermerk = { storniertAm: string };

/** Der Kopfvermerk eines stornierten Zeugnisses, z. B. „STORNIERT am 28.09.2026 — ungültig“. */
export function stornoVermerkText(v: StornoVermerk): string {
  return `STORNIERT am ${v.storniertAm} — ungültig`;
}

/**
 * Baut die PDF-Bausteine EINES Zeugnisses aus seinem Snapshot. Rein, ohne
 * Datenbank. Mit `ungueltig` (für ein ERSETZTES oder STORNIERTES Zeugnis,
 * Nachdruck durch die Schulleitung) steht vor allem anderen ein Kopfvermerk —
 * der Snapshot selbst bleibt unverändert, sonst sähe der Nachdruck wie ein
 * gültiges Zeugnis aus.
 */
export function baueZeugnisBloecke(
  snapshot: ZeugnisSnapshot,
  ungueltig: UngueltigVermerk | StornoVermerk | null = null,
): PdfBlock[] {
  const b: PdfBlock[] = [];

  if (ungueltig && "storniertAm" in ungueltig) {
    b.push({ art: "h2", text: stornoVermerkText(ungueltig) });
    b.push({
      art: "absatz",
      // Ohne den Grund: Er ist Freitext der Schulleitung und gehört nicht auf
      // ein Blatt, das das Haus verlassen kann.
      text: "Dieses Dokument wurde ohne Ersatz zurückgezogen und ist nicht mehr gültig. Es bleibt nur als Nachweis gespeichert.",
    });
  } else if (ungueltig) {
    b.push({ art: "h2", text: ungueltigVermerkText(ungueltig) });
    b.push({
      art: "absatz",
      // Neutral gefasst: Das Dokument kann auch eine Teilnahmebescheinigung sein,
      // und der genannte Nachfolger kann selbst schon wieder ersetzt sein.
      text: "Dieses Dokument ist nicht mehr gültig. Maßgeblich ist allein die jeweils gültige Ausfertigung.",
    });
  }

  if (ungueltig) b.push({ art: "abstand", hoehe: 20 });
  b.push({ art: "mitte", text: EINRICHTUNG.name, groesse: 13, fett: true });
  b.push({ art: "mitte", text: EINRICHTUNG.traeger, groesse: 9.5, grau: true });
  b.push({ art: "linie" });

  b.push({ art: "abstand", hoehe: 34 });
  b.push({ art: "mitte", text: snapshot.titel, groesse: 26, fett: true });
  b.push({ art: "abstand", hoehe: 22 });
  b.push({ art: "mitte", text: nameAufDokument(snapshot.person.name), groesse: 17, fett: true });
  if (snapshot.person.geburtsdatum) {
    b.push({ art: "mitte", text: `geboren am ${snapshot.person.geburtsdatum}`, groesse: 10.5 });
  }
  b.push({ art: "abstand", hoehe: 18 });
  b.push({ art: "mitte", text: einleitung(snapshot), groesse: 10.5 });

  b.push({ art: "abstand", hoehe: 18 });
  b.push({ art: "mitte", text: snapshot.abschnitt, groesse: 12, fett: true });
  b.push({ art: "abstand", hoehe: 6 });
  if (snapshot.leistungen.length === 0) {
    b.push({ art: "mitte", text: "Für diesen Abschnitt sind keine Fächer erfasst.", groesse: 10.5 });
  } else {
    b.push(leistungsTabelle(snapshot));
  }

  // Ersetzt-Vermerk: diese Ausfertigung ersetzt einen früheren Beleg — der alte,
  // bereits gedruckte, ist damit entwertet.
  if (snapshot.ersetztBelegNr) {
    b.push({ art: "abstand", hoehe: 10 });
    b.push({
      art: "klein",
      text: `Diese Ausfertigung ersetzt den Beleg ${snapshot.ersetztBelegNr}. Frühere Ausdrucke sind damit ungültig.`,
    });
  }

  b.push({
    art: "unterschrift",
    felder: [
      { text: `${snapshot.ort}, den ${snapshot.ausgestelltAm}`, beschriftung: "Ort, Datum" },
      { text: "", beschriftung: "Schulleitung" },
    ],
  });
  b.push({
    art: "fuss",
    text:
      `Beleg-Nr. ${snapshot.belegNr}` +
      (snapshot.version > 1 ? ` · Ausfertigung ${snapshot.version}` : "") +
      (snapshot.ausgestelltVon ? ` · ausgestellt durch ${nameAufDokument(snapshot.ausgestelltVon)}` : "") +
      ". Maschinell erzeugt aus dem festgeschriebenen Ausstellungsstand. Rückfragen an die Schulverwaltung unter Angabe der Beleg-Nummer.",
  });

  return b;
}

/**
 * Baut EIN PDF für den Seriendruck: die Bausteine aller Snapshots hintereinander,
 * je Person durch einen Seitenumbruch getrennt (jede beginnt auf einem eigenen
 * Blatt).
 */
export function baueSeriendruckBloecke(snapshots: ZeugnisSnapshot[]): PdfBlock[] {
  const bloecke: PdfBlock[] = [];
  snapshots.forEach((snapshot, i) => {
    if (i > 0) bloecke.push({ art: "seitenumbruch" });
    bloecke.push(...baueZeugnisBloecke(snapshot));
  });
  return bloecke;
}

/** Was der Storno-Vermerk an das DMS nennt (Datum bereits formatiert). */
export type StornoVermerkDaten = { belegNr: string; titel: string; abschnitt: string; storniertAm: string };

/**
 * Der kurze Storno-Vermerk an das DMS: Beleg-Nr., Dokument, Datum und
 * „ungültig". Kein Name — die Archivkopie mit Namen liegt dort schon, und der
 * Betreff bliebe im Versandprotokoll stehen — und kein Grund (Freitext der
 * Schulleitung).
 */
export function baueStornoVermerk(v: StornoVermerkDaten): {
  betreff: string;
  text: string;
  dateiname: string;
  bloecke: PdfBlock[];
} {
  const dokument = `${v.titel} · ${v.abschnitt}`;
  const hinweis =
    "Das Dokument mit dieser Beleg-Nummer wurde ohne Ersatz storniert und ist ungültig. " +
    "Die archivierte Kopie bleibt als Nachweis bestehen.";
  return {
    betreff: `Storno-Vermerk ${v.belegNr} — ungültig`,
    text:
      `Storno-Vermerk der ${EINRICHTUNG.name}.\n\n` +
      `Beleg-Nr.: ${v.belegNr}\nDokument: ${dokument}\nStorniert am: ${v.storniertAm}\nStatus: ungültig\n\n` +
      `${hinweis} Der Vermerk liegt als PDF bei.`,
    dateiname: `${v.belegNr}-STORNO.pdf`,
    bloecke: [
      { art: "titel", text: "Storno-Vermerk" },
      { art: "klein", text: `${EINRICHTUNG.name} · ${EINRICHTUNG.traeger}` },
      { art: "h2", text: stornoVermerkText({ storniertAm: v.storniertAm }) },
      { art: "kv", label: "Beleg-Nr.", wert: v.belegNr },
      { art: "kv", label: "Dokument", wert: dokument },
      { art: "kv", label: "Storniert am", wert: v.storniertAm },
      { art: "kv", label: "Status", wert: "ungültig" },
      { art: "leer" },
      { art: "absatz", text: hinweis },
    ],
  };
}
