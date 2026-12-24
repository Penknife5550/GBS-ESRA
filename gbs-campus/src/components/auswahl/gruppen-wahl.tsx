"use client";

/**
 * GBS Campus — Gruppen zum Antippen
 *
 * Der kürzeste Weg zu einer Auswahl: Ein Klick auf „Dieses Semester“ wählt alle,
 * ein zweiter nimmt sie wieder heraus. Mehrere Gruppen zusammen gehen auch, wer in
 * beiden ist, zählt einmal. Ist nur ein Teil gewählt, zeigt das Kästchen einen
 * Strich — so bleibt sichtbar, dass jemand einzeln abgewählt wurde.
 */

import { hakenFuer, schalteUm, type AuswahlGruppe } from "@/lib/gruppen";
import { Haekchen } from "./haekchen";

export function GruppenWahl({
  gruppen,
  gewaehlt,
  onAendern,
}: {
  /** Nur wählbare Personen in `personIds`; leere Gruppen erscheinen nicht. */
  gruppen: AuswahlGruppe[];
  gewaehlt: ReadonlySet<string>;
  onAendern: (gewaehlt: Set<string>) => void;
}) {
  const mitPersonen = gruppen.filter((g) => g.personIds.length > 0);
  const reihen = [
    { titel: "Von selbst", gruppen: mitPersonen.filter((g) => !g.eigene) },
    { titel: "Eigene Gruppen", gruppen: mitPersonen.filter((g) => g.eigene) },
  ].filter((r) => r.gruppen.length > 0);

  return (
    <div className="space-y-3">
      {reihen.map((reihe) => (
        <fieldset key={reihe.titel}>
          <legend className={reihen.length > 1 ? "mb-1.5 text-sm text-ink-2" : "sr-only"}>{reihe.titel}</legend>
          <div className="flex flex-wrap gap-2">
            {reihe.gruppen.map((g) => {
              const stand = hakenFuer(g.personIds, gewaehlt);
              const drin = g.personIds.filter((id) => gewaehlt.has(id)).length;
              return (
                <label
                  key={g.schluessel}
                  title={g.beschreibung || undefined}
                  className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-lg px-3 text-sm font-medium ring-1 ring-inset lg:min-h-10 ${
                    stand === "keine" ? "bg-card ring-ink-3/60 hover:bg-surface hover:ring-ink-2" : "bg-action-soft ring-ink"
                  }`}
                >
                  <Haekchen stand={stand} onWechsel={() => onAendern(schalteUm(g.personIds, gewaehlt))} />
                  {g.name}
                  <span className="tabular-nums text-ink-2">
                    {stand === "teil" ? `${drin} von ${g.personIds.length}` : g.personIds.length}
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>
      ))}
    </div>
  );
}
