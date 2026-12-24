/**
 * GBS Campus — kleine Texthelfer für Abende (Teilnehmer- und Dozentenseiten)
 *
 * DB-frei. Die Datumsbausteine kommen aus `lib/datum.ts` (immer Europe/Berlin).
 */

import { tagKurz, tagLang } from "@/lib/datum";

/** „Dienstag, 22.09.“ — Wochentag ausgeschrieben, Datum kurz. */
export function tagMitName(d: Date): string {
  const wochentag = tagLang(d).split(",")[0];
  const datum = tagKurz(d).split(" ").pop() ?? "";
  return `${wochentag}, ${datum}`;
}

/** „Dienstag“ — für „Waren Sie am Dienstag da?“. */
export function wochentag(d: Date): string {
  return tagLang(d).split(",")[0];
}

/** „22.09.“ */
export function tagDatum(d: Date): string {
  return tagKurz(d).split(" ").pop() ?? "";
}
