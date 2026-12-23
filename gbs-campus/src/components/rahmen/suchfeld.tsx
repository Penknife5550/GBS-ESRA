/**
 * GBS Campus — Personensuche im Kopf
 *
 * Findet Personen von jeder Seite aus: ein schlichtes GET-Formular auf die
 * Personenliste, über alle Personen (`ansicht=alle`), damit auch Interessenten
 * und Ehemalige gefunden werden.
 */

import { knopf } from "@/components/ui/knopf";

export function Suchfeld({ id = "kopf-suche" }: { id?: string }) {
  return (
    <form action="/verwaltung/personen" method="get" role="search">
      <input type="hidden" name="ansicht" value="alle" />
      <label htmlFor={id} className="block text-sm font-semibold text-ink">
        Name, E-Mail oder Ort
      </label>
      <div className="mt-1.5 flex gap-2">
        <input
          id={id}
          name="suche"
          type="search"
          autoComplete="off"
          autoFocus
          className="h-11 w-full min-w-0 rounded-lg border border-ink-2 bg-card px-3 text-base text-ink lg:h-10 lg:text-sm"
        />
        <button type="submit" className={knopf("primaer")}>
          Suchen
        </button>
      </div>
    </form>
  );
}
