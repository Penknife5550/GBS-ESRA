/**
 * GBS Campus — Segment (Umschalter)
 *
 * Ersetzt Auswahlliste plus „Anzeigen“: Jeder Eintrag ist ein Link, der Filter
 * wirkt also sofort, lässt sich als Lesezeichen merken und funktioniert ohne
 * JavaScript. Der aktive Eintrag trägt `aria-current`, damit Vorlesesoftware
 * ihn ansagt. Am Handy scrollt eine lange Reihe seitlich, statt umzubrechen.
 */

import Link from "next/link";

export type SegmentEintrag = {
  text: string;
  href: string;
  aktiv: boolean;
  /** Kleine Zahl hinter dem Text, z. B. die Anzahl der Personen. */
  zahl?: number;
};

export function Segment({ eintraege, label }: { eintraege: SegmentEintrag[]; label: string }) {
  return (
    <nav aria-label={label} className="max-w-full overflow-x-auto">
      <ul className="inline-flex gap-0.5 rounded-lg bg-neutral-soft p-0.5">
        {eintraege.map((eintrag) => (
          <li key={eintrag.href}>
            <Link
              href={eintrag.href}
              aria-current={eintrag.aktiv ? "page" : undefined}
              className={`inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-md px-3 text-sm focus-visible:-outline-offset-2 lg:h-8 ${
                eintrag.aktiv
                  ? "bg-card font-semibold text-ink"
                  : "font-medium text-ink-2 hover:text-ink"
              }`}
            >
              {eintrag.text}
              {eintrag.zahl !== undefined && <span className="tabular-nums">{eintrag.zahl}</span>}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
