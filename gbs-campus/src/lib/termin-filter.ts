/**
 * GBS Campus — Filter „Abend findet statt“
 *
 * Ein abgesagter Abend (`Unterrichtstermin.abgesagtAm`) wird nicht gelöscht:
 * Teilnehmer und Dozent sollen „fällt aus“ lesen, und die Absage lässt sich
 * zurücknehmen. Gezählt wird er aber nirgends — weder für die Quote noch als
 * offene Erfassung, weder fürs Honorar noch für Noten, Zeugnis oder „Abend 3 von
 * 10“. Schon erfasste Anwesenheit bleibt gespeichert und ruht nur.
 *
 * Ein reines Objekt ohne Prisma-Import, wie `TEILNAHME_ZAEHLT`. Wer Abende eines
 * Semesters abfragt, um etwas zu zählen oder anzubieten, mischt es ein;
 * `scripts/pruefe-abend-aenderung.ts` geht alle Abfragen im Quelltext durch und
 * verlangt für jede Ausnahme einen Grund.
 */

export const TERMIN_FINDET_STATT = { abgesagtAm: null } as const;

/** Dieselbe Regel für schon geladene Abende. */
export function findetStatt(termin: { abgesagtAm: Date | null }): boolean {
  return termin.abgesagtAm === null;
}
