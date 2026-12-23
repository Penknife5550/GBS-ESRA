/**
 * GBS Campus — Bausteine der Personenakte (/verwaltung/personen/[id])
 *
 * Angaben als ruhige Zeilen (Beschriftung über dem Wert), Noten und Verlauf als Listen.
 * Rein darstellend, Server-Komponenten.
 */

import type { ReactNode } from "react";
import { Gruppe } from "@/components/ui/liste";
import { StatusPunkt } from "@/components/ui/status-punkt";
import type { LeistungWert } from "@/lib/leistung";
import { ergebnisText, ergebnisTon } from "./akte-anzeige";

/** Eine Angabe: kleine Beschriftung über dem Wert („Telefon“ / „030 …“). */
export function Angabe({ label, children, leise = false }: { label: ReactNode; children: ReactNode; leise?: boolean }) {
  return (
    <div className="min-h-12 px-4 py-2.5">
      <div className="text-[13px] text-ink-2">{label}</div>
      <div className={`break-words text-sm font-medium ${leise ? "text-ink-2" : "text-ink"}`}>{children}</div>
    </div>
  );
}

/** Eine Gruppe mit nur einem Satz — für Stände ohne Liste („Nicht eingeschrieben.“). */
export function GruppenText({ children }: { children: ReactNode }) {
  return (
    <Gruppe>
      <p className="px-4 py-3.5 text-sm text-ink-2">{children}</p>
    </Gruppe>
  );
}

export type NotenZeile = { schluessel: string; fach: string; titel: string; wert: LeistungWert | null };

/** Noten je Fach, lesend: „noch nicht bewertet“ oder das Ergebnis mit Punkten und Note. */
export function NotenZeilen({ zeilen }: { zeilen: NotenZeile[] }) {
  return (
    <Gruppe>
      <ul className="divide-y divide-hairline">
        {zeilen.map((z) => (
          <li
            key={z.schluessel}
            className="flex min-h-12 flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-2.5"
          >
            <div className="min-w-0">
              <p className="text-sm font-medium text-ink">{z.fach}</p>
              <p className="text-[13px] text-ink-2">{z.titel}</p>
            </div>
            {z.wert ? (
              <StatusPunkt ton={ergebnisTon(z.wert.ergebnis)}>{ergebnisText(z.wert)}</StatusPunkt>
            ) : (
              <span className="text-sm text-ink-2">noch nicht bewertet</span>
            )}
          </li>
        ))}
      </ul>
    </Gruppe>
  );
}

export type VerlaufEintrag = {
  id: string;
  /** Status vorher; fehlt er, ist es der erste Eintrag („Angelegt als …“). */
  von: string | null;
  nach: string;
  datum: string;
  akteur: string | null;
  grund: string | null;
};

/** Die Statuswechsel, jüngster zuerst. */
export function VerlaufListe({ eintraege }: { eintraege: VerlaufEintrag[] }) {
  return (
    <Gruppe>
      <ul className="divide-y divide-hairline">
        {eintraege.map((e) => (
          <li key={e.id} className="min-h-12 px-4 py-2.5">
            <p className="text-sm font-medium text-ink">
              {e.von ? (
                <>
                  {e.von}
                  <span aria-hidden="true"> → </span>
                  <span className="sr-only"> zu </span>
                  {e.nach}
                </>
              ) : (
                `Angelegt als ${e.nach}`
              )}
            </p>
            <p className="text-[13px] text-ink-2">{[e.datum, e.akteur].filter(Boolean).join(" · ")}</p>
            {e.grund && <p className="mt-0.5 break-words text-[13px] text-ink-2">{e.grund}</p>}
          </li>
        ))}
      </ul>
    </Gruppe>
  );
}
