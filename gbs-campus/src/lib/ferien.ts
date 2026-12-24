/**
 * GBS Campus — unterrichtsfreie Dienstage (Schulferien und Feiertage in NRW)
 *
 * Beim Anlegen der Abende werden Dienstage in den Ferien nicht vorgeschlagen.
 * Es ist nur ein Vorschlag: Die Schule kann jeden Tag an- und abwählen, denn die
 * GBS ist nicht an die Schulferien gebunden. Bewegliche Ferientage legt jede
 * Schule selbst fest — sie stehen hier nicht.
 *
 * Quelle: Ferienordnung für Nordrhein-Westfalen für die Schuljahre bis 2029/30
 * (Schulministerium NRW). Danach fehlt eine Festlegung; `FERIEN_BIS` sagt der
 * Oberfläche, bis wann die Liste reicht. Neue Jahre werden hier ergänzt.
 */

export type Ferien = { name: string; von: string; bis: string };

/** Erster und letzter Ferientag, beide eingeschlossen. */
export const FERIEN_NRW: readonly Ferien[] = [
  { name: "Sommerferien", von: "2026-07-20", bis: "2026-09-01" },
  { name: "Herbstferien", von: "2026-10-17", bis: "2026-10-31" },
  { name: "Weihnachtsferien", von: "2026-12-23", bis: "2027-01-06" },
  { name: "Osterferien", von: "2027-03-22", bis: "2027-04-03" },
  { name: "Pfingstferien", von: "2027-05-18", bis: "2027-05-18" },
  { name: "Sommerferien", von: "2027-07-19", bis: "2027-08-31" },
  { name: "Herbstferien", von: "2027-10-23", bis: "2027-11-06" },
  { name: "Weihnachtsferien", von: "2027-12-24", bis: "2028-01-08" },
  { name: "Osterferien", von: "2028-04-10", bis: "2028-04-22" },
  { name: "Sommerferien", von: "2028-07-10", bis: "2028-08-22" },
  { name: "Herbstferien", von: "2028-10-23", bis: "2028-11-04" },
  { name: "Weihnachtsferien", von: "2028-12-21", bis: "2029-01-05" },
  { name: "Osterferien", von: "2029-03-26", bis: "2029-04-07" },
  { name: "Pfingstferien", von: "2029-05-22", bis: "2029-05-22" },
  { name: "Sommerferien", von: "2029-07-02", bis: "2029-08-14" },
  { name: "Herbstferien", von: "2029-10-15", bis: "2029-10-27" },
  { name: "Weihnachtsferien", von: "2029-12-20", bis: "2030-01-04" },
  { name: "Osterferien", von: "2030-04-15", bis: "2030-04-27" },
  { name: "Sommerferien", von: "2030-06-24", bis: "2030-08-06" },
];

/** Bis zu diesem Tag kennt die Liste die Ferien. */
export const FERIEN_BIS = FERIEN_NRW[FERIEN_NRW.length - 1].bis;

/**
 * Die Feiertage in NRW, die auf einen Dienstag fallen können. Karfreitag,
 * Ostermontag, Himmelfahrt, Pfingstmontag und Fronleichnam liegen immer auf
 * einem anderen Wochentag. Heiligabend und Silvester sind keine Feiertage, aber
 * Unterricht gibt es an diesen Abenden nicht.
 */
const FESTE_TAGE: Record<string, string> = {
  "01-01": "Neujahr",
  "05-01": "Tag der Arbeit",
  "10-03": "Tag der Deutschen Einheit",
  "11-01": "Allerheiligen",
  "12-24": "Heiligabend",
  "12-25": "1. Weihnachtstag",
  "12-26": "2. Weihnachtstag",
  "12-31": "Silvester",
};

/** Warum an diesem Kalendertag („JJJJ-MM-TT“) eher kein Unterricht ist; null = nichts bekannt. */
export function unterrichtsfrei(tag: string): string | null {
  return FERIEN_NRW.find((f) => f.von <= tag && tag <= f.bis)?.name ?? FESTE_TAGE[tag.slice(5)] ?? null;
}
