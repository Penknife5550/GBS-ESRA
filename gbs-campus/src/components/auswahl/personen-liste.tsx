"use client";

/**
 * GBS Campus — Personen suchen, filtern und ankreuzen
 *
 * Eine Liste für alle Stellen, an denen man Personen auswählt: Empfänger einer
 * Infomail, eine neue Gruppe, weitere Mitglieder. Alle Personen sind schon da,
 * deshalb wirkt jeder Buchstabe sofort. Was angekreuzt ist, bleibt es auch, wenn
 * der Filter die Person gerade ausblendet — sonst ließe sich nie „die Hörer und
 * dazu Frau Probe“ zusammenstellen.
 */

import { useId, useMemo, useState } from "react";
import { FILTER_LEER, filterePersonen, hakenFuer, kurzInfo, schalteUm, type AuswahlDaten, type AuswahlFilter, type AuswahlPerson } from "@/lib/gruppen";
import { Icon } from "@/components/icons";
import { Haekchen } from "./haekchen";

/** Mehr Zeilen zeichnet der Browser nicht auf einmal; „alle“ meint trotzdem alle Treffer. */
const HOECHSTENS_GEZEICHNET = 200;

const WAHLFELD = "min-h-11 w-full rounded-lg border border-ink-2 bg-card px-2.5 text-base sm:text-sm lg:min-h-10";

export function PersonenListe({
  daten,
  gewaehlt,
  onAendern,
  gesperrt = () => null,
}: {
  daten: Pick<AuswahlDaten, "personen" | "semester">;
  gewaehlt: ReadonlySet<string>;
  onAendern: (gewaehlt: Set<string>) => void;
  /** Warum sich eine Person hier nicht wählen lässt („schon dabei“), sonst null. */
  gesperrt?: (person: AuswahlPerson) => string | null;
}) {
  const id = useId();
  const [filter, setFilter] = useState<AuswahlFilter>(FILTER_LEER);
  // Der gewählte Eintrag im Auswahlfeld: ein Semester oder „Semester:Kurs“.
  const [kurs, setKurs] = useState("");
  const [nurGewaehlte, setNurGewaehlte] = useState(false);

  const setze = (aenderung: Partial<AuswahlFilter>) => setFilter((f) => ({ ...f, ...aenderung }));

  const laufendes = daten.semester.find((s) => s.laeuft)?.id ?? null;
  const treffer = useMemo(() => filterePersonen(daten.personen, filter), [daten.personen, filter]);
  const sichtbar = nurGewaehlte ? treffer.filter((p) => gewaehlt.has(p.id)) : treffer;
  const waehlbar = sichtbar.filter((p) => !gesperrt(p)).map((p) => p.id);
  const gefiltert = nurGewaehlte || JSON.stringify(filter) !== JSON.stringify(FILTER_LEER);

  const status = useMemo(() => {
    const vorhanden = new Map(daten.personen.map((p) => [p.status.code, p.status.bezeichnung]));
    return [...vorhanden].sort((a, b) => a[1].localeCompare(b[1], "de"));
  }, [daten.personen]);
  // Ein Semester ohne Kurse und ohne Teilnehmer filterte nur auf „niemand“.
  const semester = useMemo(() => {
    const besucht = new Set(daten.personen.flatMap((p) => p.teilnahmen.map((t) => t.semesterId)));
    return daten.semester.filter((s) => besucht.has(s.id));
  }, [daten]);

  function zuruecksetzen() {
    setFilter(FILTER_LEER);
    setKurs("");
    setNurGewaehlte(false);
  }

  return (
    <div>
      <div className="relative">
        <label htmlFor={`${id}-suche`} className="sr-only">
          Nach Name, E-Mail oder Ort suchen
        </label>
        <Icon name="suche" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-2" />
        <input
          id={`${id}-suche`}
          type="search"
          value={filter.suche}
          onChange={(e) => setze({ suche: e.target.value })}
          // Die Liste steht in Formularen: Eingabetaste sucht nur, sie sendet nichts ab.
          onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
          placeholder="Name, E-Mail oder Ort"
          autoComplete="off"
          className="h-11 w-full rounded-lg border border-ink-2 bg-card pl-9 pr-3 text-base placeholder:text-ink-2 sm:text-sm lg:h-10"
        />
      </div>
      <div className="mt-2 grid gap-2 sm:grid-cols-3">
        <select
          aria-label="Kurs oder Semester"
          value={kurs}
          onChange={(e) => {
            setKurs(e.target.value);
            setze({ semesterId: e.target.value.split(":")[0] });
          }}
          className={WAHLFELD}
        >
          <option value="">Alle Kurse und Semester</option>
          {semester.map((s) => (
            <optgroup key={s.id} label={s.laeuft ? `${s.bezeichnung} (läuft)` : s.bezeichnung}>
              <option value={s.id}>{s.bezeichnung}: alle</option>
              {s.kurse.map((k) => (
                <option key={k.id} value={`${s.id}:${k.id}`}>
                  {k.titel}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <select
          aria-label="Teilnahme"
          value={filter.form}
          onChange={(e) => setze({ form: e.target.value as AuswahlFilter["form"] })}
          className={WAHLFELD}
        >
          <option value="">Schüler und Hörer</option>
          <option value="SCHUELER">Nur Schüler</option>
          <option value="HOERER">Nur Hörer</option>
        </select>
        <select aria-label="Status" value={filter.status} onChange={(e) => setze({ status: e.target.value })} className={WAHLFELD}>
          <option value="">Jeder Status</option>
          {status.map(([code, bezeichnung]) => (
            <option key={code} value={code}>
              {bezeichnung}
            </option>
          ))}
        </select>
      </div>

      <div className="mt-3 overflow-hidden rounded-lg ring-1 ring-hairline">
        <div className="flex min-h-11 flex-wrap items-center gap-x-4 gap-y-1 border-b border-hairline bg-surface px-3 py-1.5 text-sm">
          <label className="flex min-h-8 cursor-pointer items-center gap-3 font-semibold">
            <Haekchen
              stand={hakenFuer(waehlbar, gewaehlt)}
              disabled={waehlbar.length === 0}
              onWechsel={() => onAendern(schalteUm(waehlbar, gewaehlt))}
            />
            {gefiltert ? `Alle ${waehlbar.length} Treffer` : `Alle ${waehlbar.length}`}
          </label>
          <span className="ml-auto flex flex-wrap items-center gap-x-4">
            {gefiltert && (
              <button type="button" onClick={zuruecksetzen} className="min-h-8 font-medium underline underline-offset-2 hover:no-underline">
                Filter aufheben
              </button>
            )}
            <label className="flex min-h-8 cursor-pointer items-center gap-2 text-ink-2">
              <input
                type="checkbox"
                checked={nurGewaehlte}
                onChange={(e) => setNurGewaehlte(e.target.checked)}
                className="h-4 w-4 accent-action"
              />
              Nur Ausgewählte ({gewaehlt.size})
            </label>
          </span>
        </div>
        <ul aria-label="Personen" className="max-h-96 divide-y divide-hairline overflow-y-auto overscroll-contain bg-card">
          {sichtbar.slice(0, HOECHSTENS_GEZEICHNET).map((p) => {
            const grund = gesperrt(p);
            return (
              <li key={p.id}>
                <label
                  className={`flex min-h-12 items-center gap-3 px-3 py-1.5 text-sm ${grund ? "text-ink-2" : "cursor-pointer hover:bg-surface"}`}
                >
                  <Haekchen
                    stand={gewaehlt.has(p.id) ? "alle" : "keine"}
                    disabled={grund !== null}
                    onWechsel={() => onAendern(schalteUm([p.id], gewaehlt))}
                  />
                  <span className="min-w-0 flex-1 sm:flex sm:items-baseline sm:gap-3">
                    <span className="block truncate font-semibold sm:w-1/2">
                      {p.nachname}, {p.vorname}
                    </span>
                    <span className="block truncate text-ink-2 sm:w-1/2">{p.email}</span>
                  </span>
                  <span className="max-w-32 shrink-0 text-right text-xs text-ink-2 sm:w-36 sm:max-w-none">{grund ?? kurzInfo(p, laufendes)}</span>
                </label>
              </li>
            );
          })}
          {sichtbar.length === 0 && (
            <li className="px-3 py-6 text-center text-sm text-ink-2">
              {nurGewaehlte && gewaehlt.size === 0 ? "Noch niemand ausgewählt." : "Zu dieser Suche gibt es niemanden."}
            </li>
          )}
          {sichtbar.length > HOECHSTENS_GEZEICHNET && (
            <li className="px-3 py-3 text-sm text-ink-2">
              und {sichtbar.length - HOECHSTENS_GEZEICHNET} weitere. Suchen Sie nach dem Namen, um jemanden einzeln anzukreuzen.
            </li>
          )}
        </ul>
      </div>
    </div>
  );
}
