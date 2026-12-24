/**
 * GBS Campus — Prozessleiste und „Jetzt dran“
 *
 * Das Herzstück des „Klaren Wegs“ aus dem CREDO HR-Portal: oben die Schritte
 * eines Vorgangs als Punkte auf einer Linie — erledigt grün mit Haken, der
 * laufende dunkel umrandet, kommende hell, entfallene gestrichelt —, darunter
 * der eine Satz, was als Nächstes geschieht, bei wem es liegt, und der eine
 * Knopf dazu. Am Handy steht statt der Beschriftungen die Kurzform „Schritt 2
 * von 4 · Entscheidung“.
 *
 * Die Regeln stehen DB-frei in `src/lib/klarer-weg.ts`; hier wird nur
 * gezeichnet, ohne "use client". Der Zustand steht für Vorlesesoftware als Wort
 * dabei, nie nur als Farbe (WCAG 1.4.1).
 */

import Link from "next/link";
import type { ReactNode } from "react";
import { Icon } from "@/components/icons";
import { schrittKurzform, type JetztDran, type ProzessSchritt, type ProzessStand, type SchrittStatus } from "@/lib/klarer-weg";
import { knopf } from "./knopf";
import { StatusPunkt } from "./status-punkt";

const PUNKT: Record<SchrittStatus, string> = {
  erledigt: "border-ok bg-ok text-card",
  aktiv: "border-ink bg-card text-ink ring-4 ring-action-soft",
  kommend: "border-ink-3 bg-card text-ink-2",
  uebersprungen: "border-dashed border-ink-2 bg-card text-ink-2",
};

const WORT: Record<SchrittStatus, string> = {
  erledigt: "erledigt",
  aktiv: "aktuell",
  kommend: "kommt noch",
  uebersprungen: "entfällt",
};

/** Ist die Strecke vor Schritt `i` zurückgelegt? */
function zurueckgelegt(schritte: readonly ProzessSchritt[], i: number): boolean {
  return schritte[i - 1].status === "erledigt" && (schritte[i].status === "erledigt" || schritte[i].status === "aktiv");
}

function Schritt({ schritte, index }: { schritte: readonly ProzessSchritt[]; index: number }) {
  const s = schritte[index];
  const linie = (fertig: boolean) => `absolute top-[19px] border-t-2 ${fertig ? "border-ok" : "border-ink-3/50"}`;
  return (
    <li aria-current={s.status === "aktiv" ? "step" : undefined} className="relative min-w-0 flex-1">
      {index > 0 && <span aria-hidden="true" className={`${linie(zurueckgelegt(schritte, index))} left-0 right-[calc(50%+18px)]`} />}
      {index < schritte.length - 1 && (
        <span aria-hidden="true" className={`${linie(zurueckgelegt(schritte, index + 1))} left-[calc(50%+18px)] right-0`} />
      )}
      <div className="relative flex flex-col items-center px-1 pb-1 pt-1.5 text-center">
        <span
          aria-hidden="true"
          className={`grid h-7 w-7 shrink-0 place-items-center rounded-full border-2 text-xs font-bold tabular-nums ${PUNKT[s.status]}`}
        >
          {s.status === "erledigt" ? <Icon name="haken" className="h-4 w-4 stroke-[3]" /> : index + 1}
        </span>
        <span
          className={`mt-1.5 max-w-full text-sm wrap-break-word max-sm:sr-only ${
            s.status === "aktiv" ? "font-semibold text-ink" : s.status === "erledigt" ? "font-medium text-ink" : "font-medium text-ink-2"
          } ${s.status === "uebersprungen" ? "line-through" : ""}`}
        >
          {s.titel}
        </span>
        <span className="sr-only"> ({WORT[s.status]})</span>
        {s.zusatz && <span className="mt-0.5 max-w-full text-xs text-ink-2 wrap-break-word max-sm:sr-only"> {s.zusatz}</span>}
      </div>
    </li>
  );
}

const DRINGLICHKEIT = {
  critical: { ton: "rot", text: "Dringend" },
  wait: { ton: "gelb", text: "Offen" },
} as const;

/** Der eine Satz „Jetzt dran“ mit seinem Knopf — auch ohne Schritte darüber, etwa auf „Heute“. */
export function JetztDranKasten({
  dran,
  aktion,
  leise = false,
  className = "rounded-xl bg-card ring-1 ring-hairline",
  children,
}: {
  dran: JetztDran;
  /** Heller statt dunkler Knopf — wenn die Seite ihre Hauptaktion schon woanders hat. */
  leise?: boolean;
  /** Eigene Knöpfe (etwa mit Rückfrage) statt des Links aus `dran.ziel`. */
  aktion?: ReactNode;
  className?: string;
  /** Mehr zum Schritt, etwa ein Eingabefeld direkt im Kasten. */
  children?: ReactNode;
}) {
  const knoepfe =
    aktion ??
    (dran.ziel ? (
      <Link href={dran.ziel.href} className={knopf(leise ? "sekundaer" : "primaer")}>
        {dran.ziel.text}
      </Link>
    ) : null);
  return (
    <section aria-label="Nächster Schritt" className={`px-4 py-4 sm:px-5 ${className}`}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-6">
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-2xs font-semibold uppercase tracking-label text-ink-2">
            <span>
              {dran.bei === "Niemand" ? "Nächster Schritt" : "Jetzt dran"}
              {dran.bei !== "Niemand" && <span className="text-ink"> · {dran.bei}</span>}
            </span>
            {dran.dringlichkeit && (
              <span className="font-semibold normal-case tracking-normal">
                <StatusPunkt ton={DRINGLICHKEIT[dran.dringlichkeit].ton}>{DRINGLICHKEIT[dran.dringlichkeit].text}</StatusPunkt>
              </span>
            )}
          </p>
          <p className="mt-1 text-base font-semibold text-ink wrap-break-word">{dran.satz}</p>
          {dran.unterzeile && <p className="mt-0.5 text-sm text-ink-2 wrap-break-word">{dran.unterzeile}</p>}
          {dran.frist && <p className="mt-0.5 text-sm font-medium text-ink">{dran.frist}</p>}
        </div>
        {knoepfe && <div className="flex min-w-0 flex-wrap items-center gap-2 sm:max-w-md sm:shrink-0 sm:justify-end">{knoepfe}</div>}
      </div>
      {children && <div className="mt-4">{children}</div>}
    </section>
  );
}

export function Prozessleiste({
  stand,
  label = "Ablauf",
  aktion,
  leise,
  className = "",
}: {
  stand: ProzessStand;
  /** Name der Leiste für Vorlesesoftware. */
  label?: string;
  aktion?: ReactNode;
  leise?: boolean;
  className?: string;
}) {
  const kurz = schrittKurzform(stand);
  return (
    <div className={`rounded-xl bg-card ring-1 ring-hairline ${className}`}>
      <div className="px-2 pb-3 pt-3 sm:px-4 sm:pt-4">
        <ol aria-label={label} className="flex">
          {stand.schritte.map((s, i) => (
            <Schritt key={s.schluessel} schritte={stand.schritte} index={i} />
          ))}
        </ol>
        {kurz && (
          <p aria-hidden="true" className="mt-2 text-center text-sm font-semibold text-ink sm:hidden">
            {kurz}
          </p>
        )}
      </div>
      {stand.jetztDran ? (
        <JetztDranKasten dran={stand.jetztDran} aktion={aktion} leise={leise} className="border-t border-hairline" />
      ) : (
        stand.ende && (
          <div className="flex flex-col gap-3 border-t border-hairline px-4 py-4 sm:flex-row sm:items-center sm:gap-6 sm:px-5">
            <div className="flex min-w-0 flex-1 items-start gap-2.5">
              <Icon
                name={stand.ende.art === "abgeschlossen" ? "bestaetigt" : "schliessen"}
                className={`mt-0.5 h-5 w-5 shrink-0 ${stand.ende.art === "abgeschlossen" ? "text-ok" : "text-ink-2"}`}
              />
              <div className="min-w-0">
                <p className="text-base font-semibold text-ink">{stand.ende.wort}</p>
                {stand.ende.satz && <p className="mt-0.5 text-sm text-ink-2">{stand.ende.satz}</p>}
              </div>
            </div>
            {aktion && <div className="flex shrink-0 flex-wrap items-center gap-2">{aktion}</div>}
          </div>
        )
      )}
    </div>
  );
}
