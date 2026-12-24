/**
 * GBS Campus — Was in einem Honorar-Antrag steht: Einheiten, Fahrten, Belege
 *
 * Dieselbe Darstellung beim Dozenten („Mein Honorar“) und bei der Schule, damit
 * beide über dasselbe reden.
 */

import { euro } from "@/lib/honorar";
import { euroCent, fahrtRechnung, gesamtText, groesseText, type FahrtArt } from "@/lib/fahrtkosten";
import { tagKurz } from "@/lib/datum";
import { Icon } from "@/components/icons";
import { Gruppe } from "@/components/ui/liste";

type Posten = { datum: Date; fach: string | null; betrag: number };
type Fahrt = {
  id: string;
  tag: Date;
  bezeichnung: string;
  art: FahrtArt;
  strecke: string | null;
  kmZehntel: number | null;
  satzCent: number | null;
  betragCent: number;
  belege: { id: string; dateiname: string; groesse: number; geloescht: boolean }[];
};

const ZEILE = "flex min-h-11 items-start gap-3 px-4 py-2.5 text-sm sm:gap-4";

export function PostenListe({ posten, summe }: { posten: Posten[]; summe: number }) {
  return (
    <Gruppe>
      {posten.map((p, i) => (
        <div key={i} className={ZEILE}>
          <span className="w-20 shrink-0 tabular-nums text-ink-2 sm:w-24">{tagKurz(p.datum)}</span>
          <span className="min-w-0 flex-1">{p.fach ?? "Ohne Fach"}</span>
          <span className="shrink-0 tabular-nums">{euro(p.betrag)}</span>
        </div>
      ))}
      <div className={`${ZEILE} font-semibold`}>
        <span className="flex-1">Honorar</span>
        <span className="shrink-0 tabular-nums">{euro(summe)}</span>
      </div>
    </Gruppe>
  );
}

export function FahrtenListe({ fahrten, summeCent }: { fahrten: Fahrt[]; summeCent: number }) {
  return (
    <Gruppe>
      {fahrten.map((f) => (
        <div key={f.id} className={ZEILE}>
          <span className="w-20 shrink-0 tabular-nums text-ink-2 sm:w-24">{tagKurz(f.tag)}</span>
          <div className="min-w-0 flex-1">
            <p>{[f.bezeichnung, f.strecke].filter(Boolean).join(" · ")}</p>
            <p className="text-ink-2">{fahrtRechnung(f)}</p>
            {f.belege.length > 0 && (
              <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
                {f.belege.map((b) => (
                  <li key={b.id} className="min-w-0 max-w-full">
                    {b.geloescht ? (
                      <span className="text-ink-2">{b.dateiname} (nach Ablauf der Frist gelöscht)</span>
                    ) : (
                      <a
                        href={`/api/honorar/belege/${b.id}`}
                        target="_blank"
                        rel="noopener"
                        className="inline-flex min-h-8 max-w-full items-center gap-1.5 font-medium text-ink underline underline-offset-2 hover:no-underline"
                      >
                        <Icon name="formulare" className="h-4 w-4 shrink-0 text-ink-2" />
                        <span className="min-w-0 break-words [overflow-wrap:anywhere]">{b.dateiname}</span>
                        <span className="shrink-0 font-normal text-ink-2">({groesseText(b.groesse)})</span>
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <span className="shrink-0 tabular-nums">{euroCent(f.betragCent)}</span>
        </div>
      ))}
      <div className={`${ZEILE} font-semibold`}>
        <span className="flex-1">Fahrtkosten</span>
        <span className="shrink-0 tabular-nums">{euroCent(summeCent)}</span>
      </div>
    </Gruppe>
  );
}

/** Honorar und Fahrtkosten zusammen — die Zahl, die überwiesen wird. */
export function GesamtZeile({ summe, fahrtkostenCent }: { summe: number; fahrtkostenCent: number }) {
  return (
    <div className="flex items-baseline gap-4 rounded-xl bg-card px-4 py-3 ring-1 ring-hairline">
      <span className="flex-1 text-sm font-semibold">Zusammen</span>
      <span className="text-lg font-semibold tabular-nums">{gesamtText({ summe, fahrtkostenCent })}</span>
    </div>
  );
}
