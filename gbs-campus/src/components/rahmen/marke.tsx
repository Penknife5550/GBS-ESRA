/**
 * GBS Campus — Logo und Name im Kopf
 *
 * CREDO-Logo links, daneben „GBS Campus“ und eine Zeile Zusammenhang (am
 * angemeldeten Kopf das laufende Semester). Das Logo ist dieselbe Datei wie im
 * HR-Portal (`public/credo_logo.svg`), als schlichtes `<img>`: Eine SVG braucht
 * keine Bildoptimierung.
 */
export function Marke({
  unterzeile,
  schmalOhne = false,
}: {
  unterzeile?: string | null;
  /** Am Handy ohne Unterzeile — wenn daneben ein Knopf steht und sie abgeschnitten wäre. */
  schmalOhne?: boolean;
}) {
  return (
    <span className="flex min-w-0 items-center gap-3">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/credo_logo.svg" alt="CREDO" width={126} height={28} className="h-6 w-auto shrink-0 sm:h-7" />
      <span className="min-w-0 border-l border-hairline pl-3 leading-tight">
        <span className="block truncate text-sm font-bold text-ink sm:text-base">GBS Campus</span>
        {unterzeile && <span className={`block truncate text-xs text-ink-2 ${schmalOhne ? "max-sm:hidden" : ""}`}>{unterzeile}</span>}
      </span>
    </span>
  );
}
