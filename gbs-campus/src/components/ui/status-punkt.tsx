/**
 * GBS Campus — Statuspille
 *
 * Zustand als Punkt plus Wort auf einer zarten Fläche, wie im CREDO HR-Portal
 * („Klarer Weg“). Die Farben sind funktional, keine CI-Farben, und die Aussage
 * trägt immer das Wort (WCAG 1.4.1). Eine Form für alles: Die früheren farbigen
 * Etiketten in `badges.tsx` sind auf dieselbe Pille umgestellt.
 */

import type { ReactNode } from "react";

export type StatusTon = "gruen" | "gelb" | "rot" | "blau" | "grau";

const TON: Record<StatusTon, { grund: string; punkt: string }> = {
  gruen: { grund: "bg-ok-soft text-ok", punkt: "bg-ok" },
  gelb: { grund: "bg-wait-soft text-wait", punkt: "bg-wait" },
  rot: { grund: "bg-critical-soft text-critical", punkt: "bg-critical" },
  blau: { grund: "bg-info-soft text-info", punkt: "bg-info" },
  grau: { grund: "bg-neutral-soft text-ink-2", punkt: "bg-ink-2" },
};

export function StatusPunkt({
  ton = "grau",
  children,
  className = "",
}: {
  ton?: StatusTon;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex w-fit max-w-full items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${TON[ton].grund} ${className}`}
    >
      <span aria-hidden="true" className={`h-1.5 w-1.5 shrink-0 rounded-full ${TON[ton].punkt}`} />
      <span className="min-w-0">{children}</span>
    </span>
  );
}
