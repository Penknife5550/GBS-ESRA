/**
 * GBS Campus — Rahmen der öffentlichen Seiten
 *
 * Startseite, Anmeldeformular, Anmelden, Hilfe, Links aus E-Mails und die
 * Fehlerseiten liegen außerhalb des App-Rahmens. Sie teilen sich den Aufbau der
 * öffentlichen Seiten des CREDO HR-Portals: weißer Kopf mit Logo und
 * CREDO-Linie, darunter eine Karte mit genau einer Aufgabe. Wo danach etwas
 * folgt, zeigt `Wegweiser`, wie es weitergeht.
 *
 * Liegt bei /anmelden, weil es keinen gemeinsamen Ordner der öffentlichen
 * Seiten gibt; das Anmeldeformular nimmt von hier die Feldklassen.
 */

import Link from "next/link";
import type { ReactNode } from "react";
import { Icon, type IconName } from "@/components/icons";
import { CredoLinie } from "@/components/rahmen/credo-linie";
import { Marke } from "@/components/rahmen/marke";
import { EINRICHTUNG } from "@/lib/constants";

/** Beschriftung über einem Feld. */
export const FELD_TITEL = "mb-1.5 block text-sm font-semibold text-ink";

/**
 * Eingabefeld ohne Höhe und Rahmenfarbe (die setzt der Aufrufer: `h-12
 * border-ink-2`, bei Fehler `border-critical`). 16 px Schrift: Das iPhone
 * zoomt beim Tippen sonst in die Seite hinein.
 */
export const FELD =
  "block w-full rounded-lg border bg-card px-3.5 text-base text-ink placeholder:text-ink-2 disabled:opacity-60";

/** Textlink mit großer Tippfläche, etwa „Mit Passwort anmelden“ oder „Hilfe“. */
export const TEXTLINK =
  "inline-flex min-h-11 items-center text-sm font-medium text-ink underline underline-offset-2 hover:no-underline";

/** Kopf der öffentlichen Seiten: Logo, Name und rechts höchstens ein Knopf. */
export function OeffentlicherKopf({ rechts, hart = false }: { rechts?: ReactNode; hart?: boolean }) {
  const marke = <Marke unterzeile={EINRICHTUNG.name} schmalOhne={Boolean(rechts)} />;
  return (
    <header className="bg-card">
      <div className="mx-auto flex h-16 w-full max-w-3xl items-center justify-between gap-3 px-4 sm:px-6">
        {/* `hart`: ein echter Seitenwechsel, damit im Formular die Warnung vor ungesicherten Eingaben greift. */}
        {hart ? (
          <a href="/" aria-label="GBS Campus, zur Startseite" className="min-w-0 rounded-md">
            {marke}
          </a>
        ) : (
          <Link href="/" aria-label="GBS Campus, zur Startseite" className="min-w-0 rounded-md">
            {marke}
          </Link>
        )}
        {rechts}
      </div>
      <CredoLinie />
    </header>
  );
}

export type WegweiserSchritt = { titel: string; text?: ReactNode; erledigt?: boolean };

/** „So geht es weiter“: nummerierte Schritte, erledigte mit Haken, der erste offene betont. */
export function Wegweiser({ titel, schritte, className = "" }: { titel: string; schritte: WegweiserSchritt[]; className?: string }) {
  const aktuell = schritte.findIndex((s) => !s.erledigt);
  return (
    <section className={className} aria-label={titel}>
      <h2 className="text-2xs font-semibold uppercase tracking-label text-ink-2">{titel}</h2>
      <ol className="mt-3">
        {schritte.map((s, i) => (
          <li key={s.titel} className="relative flex gap-3 pb-5 last:pb-0">
            {i < schritte.length - 1 && (
              <span
                aria-hidden="true"
                className={`absolute bottom-0 left-[13px] top-7 border-l-2 ${s.erledigt ? "border-ok" : "border-ink-3/50"}`}
              />
            )}
            <span
              aria-hidden="true"
              className={`relative grid h-7 w-7 shrink-0 place-items-center rounded-full border-2 text-xs font-bold tabular-nums ${
                s.erledigt
                  ? "border-ok bg-ok text-card"
                  : i === aktuell
                    ? "border-ink bg-card text-ink ring-4 ring-action-soft"
                    : "border-ink-3 bg-card text-ink-2"
              }`}
            >
              {s.erledigt ? <Icon name="haken" className="h-4 w-4 stroke-[3]" /> : i + 1}
            </span>
            <span className="min-w-0 pt-0.5">
              <span className={`block text-sm text-ink ${i === aktuell ? "font-semibold" : "font-medium"}`}>
                {s.titel}
                {s.erledigt && <span className="sr-only"> (erledigt)</span>}
              </span>
              {s.text && <span className="mt-0.5 block text-sm text-ink-2">{s.text}</span>}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** Kreis mit Symbol über einem Endzustand („eingegangen“, „nicht gefunden“). */
export function ZustandsSymbol({ icon, ton = "neutral" }: { icon: IconName; ton?: "ok" | "neutral" | "critical" }) {
  const farbe = { ok: "bg-ok-soft text-ok", neutral: "bg-neutral-soft text-ink-2", critical: "bg-critical-soft text-critical" }[ton];
  return (
    <span aria-hidden="true" className={`grid h-12 w-12 place-items-center rounded-full ${farbe}`}>
      <Icon name={icon} className="h-6 w-6" />
    </span>
  );
}

export function OeffentlicheSeite({
  zurueck,
  titel,
  satz,
  symbol,
  children,
  fuss,
}: {
  zurueck?: { href: string; text: string };
  titel: ReactNode;
  /** Ein Satz unter dem Titel — keine Absätze. */
  satz?: ReactNode;
  /** Symbol über dem Titel, für Endzustände. */
  symbol?: ReactNode;
  children?: ReactNode;
  /** Kleiner Text unter der Karte. */
  fuss?: ReactNode;
}) {
  return (
    <>
      <OeffentlicherKopf />
      <main className="mx-auto w-full max-w-lg px-4 pb-12 pt-4 sm:pt-8">
        {zurueck ? (
          <Link
            href={zurueck.href}
            className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-ink-2 underline-offset-2 hover:text-ink hover:underline"
          >
            <Icon name="zurueck" className="h-4 w-4" />
            {zurueck.text}
          </Link>
        ) : (
          <div className="h-2 sm:h-4" aria-hidden="true" />
        )}
        <div className="mt-1 rounded-xl bg-card px-5 py-6 ring-1 ring-hairline sm:px-8 sm:py-8">
          {symbol && <div className="mb-4">{symbol}</div>}
          <h1 className="hyphens-auto [hyphenate-limit-chars:14] text-2xl font-bold tracking-titel text-ink wrap-break-word sm:text-titel">{titel}</h1>
          {satz && <p className="mt-2 text-base text-ink-2">{satz}</p>}
          {children}
        </div>
        {fuss && <div className="mt-5 px-2 text-center text-sm text-ink-2">{fuss}</div>}
      </main>
    </>
  );
}
