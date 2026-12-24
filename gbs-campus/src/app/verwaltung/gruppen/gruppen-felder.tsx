"use client";

/** Name und Beschreibung einer Gruppe — beim Anlegen und beim Umbenennen dieselben Felder. */

import { useId } from "react";
import { GRUPPENBESCHREIBUNG_MAX, GRUPPENNAME_MAX, type GruppenFehler } from "@/lib/gruppen";
import type { FehlerDetail } from "@/lib/api-client";

export type GruppenWerte = { name: string; beschreibung: string };

const EINGABE =
  "mt-1.5 min-h-11 w-full rounded-lg border border-ink-2 bg-card px-3 text-base sm:text-sm aria-[invalid=true]:border-critical lg:min-h-10";

/** Die Meldungen des Servers je Feld. */
export function feldFehler(details: FehlerDetail[] | undefined): GruppenFehler {
  return Object.fromEntries((details ?? []).flatMap((d) => (d.feld ? [[d.feld, d.meldung]] : [])));
}

export function GruppenFelder({
  werte,
  onAendern,
  fehler,
}: {
  werte: GruppenWerte;
  onAendern: (werte: GruppenWerte) => void;
  fehler: GruppenFehler;
}) {
  const id = useId();
  return (
    <div className="space-y-5">
      <div>
        <label htmlFor={`${id}-name`} className="block text-sm font-semibold">
          Name
        </label>
        <input
          id={`${id}-name`}
          type="text"
          value={werte.name}
          maxLength={GRUPPENNAME_MAX}
          autoComplete="off"
          placeholder="etwa Chor oder Abschlussfeier 2027"
          onChange={(e) => onAendern({ ...werte, name: e.target.value })}
          aria-invalid={fehler.name ? true : undefined}
          aria-describedby={`${id}-name-hinweis`}
          className={EINGABE}
        />
        <p id={`${id}-name-hinweis`} className={`mt-1 text-sm ${fehler.name ? "text-critical" : "text-ink-2"}`}>
          {fehler.name ??
            "Bitte keine Gruppen nach Gemeinde, Glauben oder Gesundheit: Diese Angaben sind besonders geschützt."}
        </p>
      </div>
      <div>
        <label htmlFor={`${id}-beschreibung`} className="block text-sm font-semibold">
          Wofür? <span className="font-normal text-ink-2">(optional)</span>
        </label>
        <input
          id={`${id}-beschreibung`}
          type="text"
          value={werte.beschreibung}
          maxLength={GRUPPENBESCHREIBUNG_MAX}
          autoComplete="off"
          onChange={(e) => onAendern({ ...werte, beschreibung: e.target.value })}
          aria-invalid={fehler.beschreibung ? true : undefined}
          aria-describedby={fehler.beschreibung ? `${id}-beschreibung-hinweis` : undefined}
          className={EINGABE}
        />
        {fehler.beschreibung && (
          <p id={`${id}-beschreibung-hinweis`} className="mt-1 text-sm text-critical">
            {fehler.beschreibung}
          </p>
        )}
      </div>
    </div>
  );
}
