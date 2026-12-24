/**
 * Erzeugt ein Muster des Honorar-Abrechnungs-Zahlungsbelegs als PDF (erfundene
 * Daten, ohne Datenbank). Nur zum Abnehmen des Layouts.
 *
 * Aufruf:  tsx scripts/muster-honorar-abrechnung.ts [ausgabepfad.pdf]
 */

import { writeFileSync } from "fs";
import { baueAbrechnungBelegBloecke, type AbrechnungBelegDaten } from "../src/lib/honorar-abrechnung-beleg";
import { erzeugePdf } from "../src/lib/pdf";

const daten: AbrechnungBelegDaten = {
  belegNr: "HONA-2026-07-30-3F7A9C21",
  erzeugtAm: new Date("2026-07-30T10:15:00"),
  dozent: "Dozento, Dora",
  semester: "Herbstsemester 2026",
  statusText: "Genehmigt",
  kontoinhaber: "Dora Dozento",
  iban: "DE02120300000000202051", // Beispiel-IBAN (Bundesbank-Testkonto)
  eingereichtVon: "Dozento, Dora",
  eingereichtAm: new Date("2026-07-29T18:40:00"),
  freigegebenVon: "Schulleita, Sven",
  freigegebenAm: new Date("2026-07-30T10:15:00"),
  ausgezahltAm: null,
  posten: [
    { datum: new Date("2026-08-25T19:00:00"), fach: "Bibelkunde Altes Testament", betrag: 60 },
    { datum: new Date("2026-09-01T19:00:00"), fach: "Bibelkunde Altes Testament", betrag: 70 },
    { datum: new Date("2026-09-08T19:00:00"), fach: "Kirchengeschichte", betrag: 70 },
    { datum: new Date("2026-09-15T19:00:00"), fach: "Kirchengeschichte", betrag: 70 },
    { datum: new Date("2026-09-22T19:00:00"), fach: "Dogmatik", betrag: 70 },
  ],
  summe: 340,
  fahrten: [
    { tag: new Date("2026-08-25T12:00:00"), bezeichnung: "Auto", art: "KILOMETER", strecke: "Musterstadt – Minden und zurück", kmZehntel: 964, satzCent: 30, betragCent: 2892, anlagen: [] },
    { tag: new Date("2026-09-01T12:00:00"), bezeichnung: "Zug", art: "BELEG", strecke: null, kmZehntel: null, satzCent: null, betragCent: 1480, anlagen: ["HONA-2026-07-30-3F7A9C21-Anlage-1.pdf"] },
  ],
  fahrtkostenCent: 4372,
  notiz: "Am 1. September war die Straße gesperrt, deshalb mit dem Zug.",
};

const pfad = process.argv[2] ?? "Muster-Honorar-Abrechnung.pdf";
writeFileSync(pfad, erzeugePdf(baueAbrechnungBelegBloecke(daten)));
console.log("Muster-Zahlungsbeleg geschrieben:", pfad);
