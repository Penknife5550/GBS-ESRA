/**
 * GBS Campus — Listen
 *
 * Gruppen wie im CREDO HR-Portal („Klarer Weg“): eine kleine Beschriftung in
 * Versalien, darunter eine weiße Fläche mit Haarlinie und feinen Trennlinien
 * statt einzelner Karten, rechts ein Pfeil, wenn die Zeile weiterführt. So passen mehr
 * Einträge auf den Bildschirm, und das Auge findet die Kanten leichter.
 */

import Link from "next/link";
import type { ReactNode } from "react";
import { Icon, type IconName } from "@/components/icons";
import { LadeHinweis } from "./lade-hinweis";

/** Überschrift über einer Gruppe, optional mit einem Link rechts („Stundenplan“). */
export function Abschnitt({
  titel,
  aktion,
  className = "",
}: {
  titel: ReactNode;
  aktion?: ReactNode;
  className?: string;
}) {
  return (
    <div className={`mb-2 mt-7 flex items-baseline gap-3 first:mt-0 ${className}`}>
      <h2 className="text-2xs font-semibold uppercase tracking-label text-ink-2">{titel}</h2>
      {aktion && <div className="ml-auto text-sm font-medium text-ink underline-offset-2 [&_a]:underline [&_a:hover]:no-underline">{aktion}</div>}
    </div>
  );
}

/** Weiße Gruppe mit Trennlinien zwischen den Zeilen. */
export function Gruppe({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div className={`divide-y divide-hairline overflow-hidden rounded-xl bg-card ring-1 ring-hairline ${className}`}>
      {children}
    </div>
  );
}

export type SymbolTon = "neutral" | "blau" | "gelb" | "rot" | "gruen";

const SYMBOL_TON: Record<SymbolTon, string> = {
  neutral: "bg-neutral-soft text-ink-2",
  blau: "bg-info-soft text-info",
  gelb: "bg-wait-soft text-wait",
  rot: "bg-critical-soft text-critical",
  gruen: "bg-ok-soft text-ok",
};

/** Kleines Symbol links in einer Zeile, auf einer zarten Farbfläche. */
export function Symbol({ icon, ton = "neutral" }: { icon: IconName; ton?: SymbolTon }) {
  return (
    <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg ${SYMBOL_TON[ton]}`} aria-hidden="true">
      <Icon name={icon} className="h-[18px] w-[18px]" />
    </span>
  );
}

/**
 * Eine Zeile. Mit `href` wird sie zum Link und bekommt rechts einen Pfeil;
 * `rechts` nimmt Status, Zahl oder einen Knopf auf. Knöpfe gehören nicht in
 * eine verlinkte Zeile (verschachtelte Bedienelemente) — dann `href` weglassen.
 */
export function Zeile({
  href,
  symbol,
  titel,
  untertitel,
  rechts,
  children,
  className = "",
}: {
  href?: string;
  symbol?: ReactNode;
  titel?: ReactNode;
  untertitel?: ReactNode;
  rechts?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  const inhalt = (
    <>
      {symbol}
      <div className="min-w-0 flex-1">
        {titel && (
          <div className="truncate text-sm font-semibold text-ink">
            {titel}
            {href && <LadeHinweis className="ml-2" />}
          </div>
        )}
        {untertitel && <div className="truncate text-sm text-ink-2">{untertitel}</div>}
        {children}
      </div>
      {rechts && <div className="flex shrink-0 items-center gap-2">{rechts}</div>}
      {href && <Icon name="weiter" className="h-4 w-4 shrink-0 text-ink-3" />}
    </>
  );
  const klassen = `flex min-h-12 items-center gap-3 px-4 py-2.5 ${className}`;
  return href ? (
    <Link href={href} className={`${klassen} hover:bg-surface focus-visible:bg-surface focus-visible:-outline-offset-2`}>
      {inhalt}
    </Link>
  ) : (
    <div className={klassen}>{inhalt}</div>
  );
}

/** Beschriftung links, Wert rechts — für Stammdaten („Telefon · 030 …“). */
export function WertZeile({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-h-11 flex-col justify-center gap-0.5 px-4 py-2 sm:flex-row sm:items-center sm:justify-start sm:gap-4">
      <div className="shrink-0 text-sm text-ink-2 sm:w-40">{label}</div>
      <div className="min-w-0 text-sm text-ink">{children}</div>
    </div>
  );
}
