/**
 * GBS Campus — Seitenkopf
 *
 * Auf jeder Seite derselbe Kopf wie im CREDO HR-Portal („Klarer Weg“): auf
 * Unterseiten der Pfad darüber („Personen › Akte“), der Titel in 28 px, daneben
 * der Zustand als Statuspille, darunter eine Zeile Zusammenhang, rechts genau
 * EINE Hauptaktion und dahinter „…“ für alles Seltene. Umschalter und Filter
 * stehen darunter in einer eigenen Zeile.
 */

import Link from "next/link";
import type { ReactNode } from "react";
import { Icon } from "@/components/icons";
import { LadeHinweis } from "./lade-hinweis";

/** Gemeinsame Breite und Ränder von Kopf, Seitenkopf und Inhalt. */
export const SEITENBREITE = "mx-auto w-full max-w-7xl px-4 sm:px-6";

export function Seitenkopf({
  titel,
  untertitel,
  zurueck,
  pfad,
  status,
  aktionen,
  children,
}: {
  titel: ReactNode;
  untertitel?: ReactNode;
  /** Die Ebene darüber; steht als Pfad über dem Titel. */
  zurueck?: { href: string; text: string };
  /** Letzter Eintrag des Pfads, wenn er anders heißen soll als der Titel. */
  pfad?: ReactNode;
  /** Zustand neben dem Titel, z. B. eine `Badge`. */
  status?: ReactNode;
  aktionen?: ReactNode;
  /** Umschalter oder Filter unter dem Titel, z. B. ein `Segment`. */
  children?: ReactNode;
}) {
  return (
    <header className={`${SEITENBREITE} pt-5 lg:pt-7`}>
      {zurueck && (
        <nav aria-label="Pfad" className="mb-1.5">
          <ol className="flex flex-wrap items-center gap-x-1.5 text-sm text-ink-2">
            <li>
              <Link
                href={zurueck.href}
                className="inline-flex min-h-8 items-center rounded-md font-medium text-ink-2 underline-offset-2 hover:text-ink hover:underline"
              >
                {zurueck.text}
                <LadeHinweis className="ml-1.5" />
              </Link>
            </li>
            <li aria-hidden="true">
              <Icon name="weiter" className="h-3.5 w-3.5 text-ink-3" />
            </li>
            <li aria-current="page" className="min-w-0 truncate">
              {pfad ?? titel}
            </li>
          </ol>
        </nav>
      )}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <h1 className="min-w-0 hyphens-auto [hyphenate-limit-chars:14] text-titel font-bold tracking-titel text-ink wrap-break-word">{titel}</h1>
            {status}
          </div>
          {untertitel && <div className="mt-1 text-sm text-ink-2">{untertitel}</div>}
        </div>
        {aktionen && <div className="flex shrink-0 flex-wrap items-center gap-2 sm:justify-end">{aktionen}</div>}
      </div>
      {children && <div className="mt-4 min-w-0">{children}</div>}
    </header>
  );
}

/**
 * Der Inhaltsbereich unter dem Seitenkopf mit den gemeinsamen Rändern. `breite`
 * begrenzt Lesetexte („lesen“, etwa eine Anmeldung) oder lässt Listen und
 * Tabellen die ganze Breite nutzen („voll“) — immer linksbündig zum Titel.
 */
export function Inhalt({
  children,
  breite = "voll",
  innen = "",
  className = "",
}: {
  children: ReactNode;
  breite?: "voll" | "mittel" | "lesen";
  /** Klassen für den begrenzten Bereich, etwa der Abstand zwischen Karten. */
  innen?: string;
  className?: string;
}) {
  const max = breite === "lesen" ? "max-w-3xl" : breite === "mittel" ? "max-w-5xl" : "";
  return (
    <div className={`${SEITENBREITE} py-5 lg:py-6 ${className}`}>{max || innen ? <div className={`${max} ${innen}`}>{children}</div> : children}</div>
  );
}
