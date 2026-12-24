/** Gemeinsame Formen der Seite „Unterricht“ — so, wie der Server sie aufbereitet. */

import type { EinheitStand } from "@/lib/abendplan";

/** Eine Unterrichtseinheit (ein Termin). */
export type Einheit = {
  id: string;
  /** „Di., 15.09.2026, 19:00“ — für Rückfragen und Meldungen. */
  text: string;
  /** „Di., 15.09.“ — für den Titel des Blatts. */
  kurz: string;
  /** „19:00–20:30“. */
  zeit: string;
  /** „19:00“. */
  beginn: string;
  /** „20:30“ oder null, wenn kein Ende eingetragen ist. */
  ende: string | null;
  fach: string | null;
  thema: string | null;
  kurseinheitId: string | null;
  dozentId: string | null;
  dozentName: string | null;
  anwesenheitAnzahl: number;
  /** Gesetzt, wenn die Einheit schon in einer Honorar-Abrechnung steht. */
  abrechnung: { id: string; status: string } | null;
  stand: EinheitStand;
  /** Noch nicht gehalten. */
  kommend: boolean;
  /** Fällt aus. */
  abgesagt: boolean;
  /** Der Dozent hat „Ich falle aus“ gemeldet, und die Schule hat noch nicht entschieden. */
  ausfallGemeldet: boolean;
  /** „verlegt vom Dienstag, 6. Oktober“ oder null. */
  verlegt: string | null;
  /** Der Satz für alle zu Absage oder Verlegung. */
  hinweis: string | null;
  onlineLink: string | null;
  aufzeichnungLink: string | null;
  /** Teilnahmen, die an diesem Abend noch nicht dazugehörten — sie stehen nicht in der Erfassung. */
  nichtDabei: string[];
  /** Teilnahmen, die für diesen Abend abgemeldet sind. */
  abgemeldet: string[];
};

export type AbendAnzeige = {
  /** Berliner Kalendertag „JJJJ-MM-TT“. */
  tag: string;
  /** „Di, 15. September“. */
  titel: string;
  /** null, wenn der Abend ausfällt. */
  nummer: number | null;
  markierung: "heute" | "naechster" | null;
  /** „Zwei Wochen ohne Unterricht“ vor diesem Abend, sonst null. */
  pause: string | null;
  einheiten: Einheit[];
  /** Zu welcher Einheit es etwas zu sagen gibt und ob die E-Mail dazu noch fehlt; null = nichts abgesagt oder verlegt. */
  mail: { terminId: string; fehlt: boolean } | null;
};

/** Was die Blätter zum Ändern über das Semester wissen müssen (Kalendertage „JJJJ-MM-TT“). */
export type SemesterRahmen = {
  id: string;
  start: string;
  ende: string;
  /** Das folgende Semester — ein nachgeholter Abend kann in seinen Beginn fallen. */
  naechstes: { bezeichnung: string; start: string } | null;
  onlineLink: string | null;
  /** Tage, an denen schon Unterricht stattfindet. */
  belegt: string[];
  /** Vorschlag für Verlegen, Nachholen und einen zusätzlichen Abend; "" = keiner in Sicht. */
  vorschlagTag: string;
  /** Alle Dienstage des Semesters für „Abende anlegen“. */
  dienstage: { tag: string; text: string; frei: string | null; stand: "angelegt" | "fällt aus" | null; vorgeschlagen: boolean }[];
  /** Reicht das Semester über die hinterlegten Ferien hinaus? */
  ferienUnbekannt: boolean;
};

export type Teilnehmer = { teilnahmeId: string; name: string };
export type Kurseinheit = { id: string; label: string };
export type Dozent = { id: string; name: string };

export const feldKlasse =
  "h-11 w-full rounded-lg border border-ink-2 bg-card px-3.5 text-base sm:text-sm disabled:bg-neutral-soft disabled:text-ink-2 lg:h-10";
