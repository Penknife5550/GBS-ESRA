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

/**
 * Was fürs Honorar zählt: Der Abend findet statt, und sein Dozent hat sich nicht
 * selbst abgemeldet („Ich falle aus“). Solange die Schule darüber nicht
 * entschieden hat, weiß das Portal nicht, wer unterrichtet hat — dann wird der
 * Abend weder beantragt noch abgerechnet. Entschieden ist mit der Absage, mit
 * einem anderen Dozenten oder mit „Hat doch unterrichtet“.
 */
export const TERMIN_FUERS_HONORAR = { ...TERMIN_FINDET_STATT, ausfallGemeldetAm: null } as const;

/** Dieselbe Regel für schon geladene Abende. */
export function findetStatt(termin: { abgesagtAm: Date | null }): boolean {
  return termin.abgesagtAm === null;
}
