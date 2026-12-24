/**
 * GBS Campus — Hinweis und leerer Zustand
 *
 * Erklärungen stehen dort, wo etwas zu tun ist, und nennen das Datum oder die
 * Zahl — statt eines Absatzes über jeder Seite. `Hinweis` trägt wie im CREDO
 * HR-Portal einen Ton: rot nur, wenn etwas verloren geht oder steht, braun,
 * wenn jemand handeln muss, blau für Wissenswertes, grau für Beiläufiges.
 * Höchstens ein Knopf. `LeererZustand` füllt eine Liste ohne Einträge mit einem
 * Satz und einem Weg nach vorn (CLAUDE.md: nie leere Seiten).
 */

import type { ReactNode } from "react";
import { Icon, type IconName } from "@/components/icons";

export type HinweisTon = "neutral" | "info" | "wait" | "critical" | "ok";

const TON: Record<HinweisTon, { grund: string; symbol: string }> = {
  neutral: { grund: "bg-neutral-soft", symbol: "text-ink-2" },
  info: { grund: "bg-info-soft", symbol: "text-info" },
  wait: { grund: "bg-wait-soft", symbol: "text-wait" },
  critical: { grund: "bg-critical-soft", symbol: "text-critical" },
  ok: { grund: "bg-ok-soft", symbol: "text-ok" },
};

export function Hinweis({
  icon = "hinweis",
  ton = "neutral",
  titel,
  children,
  aktion,
  className = "",
}: {
  icon?: IconName;
  ton?: HinweisTon;
  titel?: ReactNode;
  children?: ReactNode;
  aktion?: ReactNode;
  className?: string;
}) {
  return (
    <div className={`flex flex-col gap-3 rounded-xl px-4 py-3 sm:flex-row sm:items-center ${TON[ton].grund} ${className}`}>
      <div className="flex min-w-0 flex-1 gap-3">
        <Icon name={icon} className={`mt-0.5 h-[18px] w-[18px] shrink-0 ${TON[ton].symbol}`} />
        <p className="min-w-0 text-sm text-ink">
          {titel && <span className="font-semibold">{titel} </span>}
          {children}
        </p>
      </div>
      {aktion && <div className="shrink-0">{aktion}</div>}
    </div>
  );
}

export function LeererZustand({
  icon = "offen",
  titel,
  children,
  aktion,
}: {
  icon?: IconName;
  titel: ReactNode;
  children?: ReactNode;
  aktion?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center rounded-xl bg-card px-6 py-10 text-center ring-1 ring-hairline">
      <span className="grid h-12 w-12 place-items-center rounded-full bg-neutral-soft text-ink-2" aria-hidden="true">
        <Icon name={icon} className="h-6 w-6" />
      </span>
      <p className="mt-3 text-base font-semibold text-ink">{titel}</p>
      {children && <p className="mt-1 max-w-md text-sm text-ink-2">{children}</p>}
      {aktion && <div className="mt-4">{aktion}</div>}
    </div>
  );
}
