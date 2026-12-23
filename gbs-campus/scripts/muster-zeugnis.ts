/**
 * Erzeugt Muster der Zeugnisse als PDF — mit erfundenen Daten, ohne Datenbank:
 * Semesterzeugnis, Abschlusszeugnis über das ganze Kursraster und
 * Teilnahmebescheinigung, je eine Seite. Dient dem Abnehmen des Layouts; im
 * Betrieb druckt `zeugnis-io.ts` dieselben Bausteine aus dem echten Snapshot.
 *
 * Aufruf:  tsx scripts/muster-zeugnis.ts [ausgabepfad.pdf]
 */

import { writeFileSync } from "fs";
import { FAECHER, KURSEINHEITEN } from "../prisma/kursraster-definition";
import { erzeugePdf } from "../src/lib/pdf";
import { baueSeriendruckBloecke } from "../src/lib/zeugnis-beleg";
import { baueZeugnisSnapshot, type SnapshotEingabe, type ZeugnisLeistungEingabe } from "../src/lib/zeugnis";

const fachName = new Map(FAECHER.map((f) => [f.code, f.bezeichnung]));
const NOTEN: [number, string][] = [[87, "1,7"], [74, "2,3"], [92, "1,3"], [68, "2,7"]];

/** Alle Kurse des Rasters, wahlweise nur die eines Halbjahrs. */
function kurse(nur?: { jahr: number; halbjahr: number }): ZeugnisLeistungEingabe[] {
  return KURSEINHEITEN.filter((k) => !nur || (k.jahrgangsjahr === nur.jahr && k.halbjahr === nur.halbjahr)).map((k, i) => ({
    fach: fachName.get(k.fachCode) ?? k.fachCode,
    titel: k.titel,
    ergebnis: "BESTANDEN",
    punkte: NOTEN[i % NOTEN.length][0],
    note: NOTEN[i % NOTEN.length][1],
  }));
}

function muster(e: Pick<SnapshotEingabe, "belegNr" | "typ" | "abschnitt" | "leistungen">) {
  return baueZeugnisSnapshot({
    version: 1,
    ersetztBelegNr: null,
    personName: "Mustermann, Maximiliane",
    geburtsdatum: "04.05.1990",
    ausgestelltAm: "02.02.2027",
    ausgestelltVon: "Beispiel, Petra",
    ort: "Minden",
    ...e,
  });
}

const ersteKurse = kurse({ jahr: 1, halbjahr: 1 });
const pfad = process.argv[2] ?? "Muster-Zeugnisse.pdf";
writeFileSync(
  pfad,
  erzeugePdf(
    baueSeriendruckBloecke([
      muster({ belegNr: "ZEU-2027-02-02-1A2B3C4D", typ: "SEMESTER", abschnitt: "Herbstsemester 2026", leistungen: ersteKurse }),
      muster({ belegNr: "ZEU-2027-02-02-5E6F7A8B", typ: "ABSCHLUSS", abschnitt: "Gesamte Ausbildung", leistungen: kurse() }),
      muster({
        belegNr: "BESCH-2027-02-02-9C0D1E2F",
        typ: "BESCHEINIGUNG",
        abschnitt: "Herbstsemester 2026",
        leistungen: ersteKurse.map((k) => ({ ...k, ergebnis: "TEILGENOMMEN", punkte: null, note: null })),
      }),
    ]),
  ),
);
console.log("Muster-Zeugnisse geschrieben:", pfad);
