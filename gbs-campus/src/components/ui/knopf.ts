/**
 * GBS Campus — Knopfklassen
 *
 * Dieselben vier Arten wie im CREDO HR-Portal („Klarer Weg“): **ein** dunkler
 * Knopf je Seite für die Hauptaktion, alles andere weiß mit Haarlinie oder als
 * Textknopf; Rot nur für Folgenreiches. Am Handy sind Knöpfe 44 px hoch
 * (Tippfläche nach WCAG 2.5.5), am Rechner 40 px. Als
 * Klassenfunktion statt Komponente, damit `<button>`, `<Link>` und `<a>`
 * gleich aussehen, ohne dass jede Form eine eigene Hülle braucht.
 */

export type KnopfArt = "primaer" | "sekundaer" | "leise" | "gefahr" | "gefahrLeise";
export type KnopfGroesse = "klein" | "normal" | "gross";

const BASIS =
  "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg font-semibold transition-colors " +
  "disabled:cursor-not-allowed disabled:opacity-60 aria-disabled:pointer-events-none aria-disabled:opacity-60";

const ARTEN: Record<KnopfArt, string> = {
  primaer: "bg-action text-action-foreground hover:bg-ink",
  sekundaer: "bg-card text-ink ring-1 ring-inset ring-ink-3/60 hover:bg-surface hover:ring-ink-2",
  leise: "text-ink hover:bg-neutral-soft",
  gefahr: "bg-critical text-critical-foreground hover:bg-critical-hover",
  // Folgenreich, aber nicht das, wofür man hier ist — etwa „löschen“ neben „Speichern“.
  gefahrLeise: "bg-card text-critical ring-1 ring-inset ring-critical/40 hover:bg-critical-soft",
};

const GROESSEN: Record<KnopfGroesse, string> = {
  klein: "h-9 px-3 text-sm lg:h-8",
  normal: "h-11 px-4 text-sm lg:h-10",
  gross: "h-12 w-full px-5 text-base",
};

/** Klassen für einen Knopf: `knopf("primaer")`, `knopf("leise", "klein")` … */
export function knopf(art: KnopfArt = "sekundaer", groesse: KnopfGroesse = "normal"): string {
  return `${BASIS} ${ARTEN[art]} ${GROESSEN[groesse]}`;
}
