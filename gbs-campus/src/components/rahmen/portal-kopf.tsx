"use client";

/**
 * GBS Campus — der Kopf über allen angemeldeten Seiten
 *
 * Aufbau wie im CREDO HR-Portal: weißer Kopf mit Logo und Name, daneben die
 * Hauptnavigation, rechts Suche und Profil, darunter die CREDO-Linie. Selten
 * Gebrauchtes steht hinter „Verwaltung“. Passt die Navigation nicht mehr
 * nebeneinander, öffnet ein Menü-Knopf dieselben Punkte als Liste.
 *
 * Markiert den Bereich, in dem man gerade ist (längster passender Pfad, siehe
 * `aktiverPunkt`), mit `aria-current="page"`. Eine Zahl erscheint nur, wo etwas
 * wartet (offene Anmeldungen), für Vorlesesoftware mit „offen“ ausgeschrieben.
 */

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useState, type ReactNode } from "react";
import { Icon } from "@/components/icons";
import { Blatt } from "@/components/ui/blatt";
import { Menue } from "@/components/ui/menue";
import { aktiverPunkt, type NavPunkt } from "@/lib/navigation";
import { CredoLinie } from "./credo-linie";
import { ProfilMenue, useAbmelden } from "./profil-menue";
import { Suchfeld } from "./suchfeld";

export type KopfPunkt = NavPunkt & { zahl?: number };

const PUNKT = "inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg px-2 text-[13px] transition-colors xl:px-2.5 xl:text-sm";
const RUHE = "font-medium text-ink-2 hover:bg-neutral-soft hover:text-ink";
const AKTIV = "bg-action-soft font-semibold text-ink";

function Zahl({ zahl }: { zahl?: number }) {
  if (!zahl) return null;
  return (
    <span className="grid h-5 min-w-5 place-items-center rounded-full bg-action px-1.5 text-2xs font-bold tabular-nums text-action-foreground">
      {zahl}
      <span className="sr-only"> offen</span>
    </span>
  );
}

export function PortalKopf({
  marke,
  startPfad,
  punkte,
  weitere = [],
  persoenlich = [],
  mitSuche = false,
  handyMenue = true,
  name,
  initialen,
  rolle,
}: {
  marke: ReactNode;
  startPfad: string;
  punkte: KopfPunkt[];
  /** Seltener gebraucht, hinter „Verwaltung“. */
  weitere?: NavPunkt[];
  /** Eigene Seiten im Profil-Menü, etwa „Mein Unterricht“. */
  persoenlich?: NavPunkt[];
  mitSuche?: boolean;
  /** Dozenten und Teilnehmer haben am Handy statt des Menüs die Leiste unten. */
  handyMenue?: boolean;
  name: string;
  initialen: string;
  rolle: string;
}) {
  const pfadname = usePathname() ?? "";
  const menueId = useId();
  const [menueOffen, setMenueOffen] = useState(false);
  const [sucheOffen, setSucheOffen] = useState(false);
  const { abmelden, fehler } = useAbmelden();
  const aktiv = aktiverPunkt([...punkte, ...weitere, ...persoenlich], pfadname);
  const weitereAktiv = weitere.some((p) => p.schluessel === aktiv);
  const offen = punkte.reduce((summe, p) => summe + (p.zahl ?? 0), 0);

  // Das Menü schließt beim Wechsel der Seite.
  useEffect(() => {
    setMenueOffen(false);
    setSucheOffen(false);
  }, [pfadname]);

  const listenPunkt = (punkt: KopfPunkt) => (
    <li key={punkt.schluessel}>
      <Link
        href={punkt.pfad}
        aria-current={punkt.schluessel === aktiv ? "page" : undefined}
        className={`flex h-11 items-center gap-3 rounded-lg px-3 text-base ${punkt.schluessel === aktiv ? AKTIV : "font-medium text-ink hover:bg-neutral-soft"}`}
      >
        <Icon name={punkt.icon} className="h-5 w-5 shrink-0 text-ink-2" />
        <span className="flex-1">{punkt.titel}</span>
        <Zahl zahl={punkt.zahl} />
      </Link>
    </li>
  );

  return (
    <>
      <a
        href="#inhalt"
        className="sr-only rounded-lg bg-card px-3 py-2 text-sm font-semibold text-ink focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-50"
      >
        Zum Inhalt springen
      </a>
      <header className="bg-card print:hidden">
        <div className="mx-auto flex h-16 max-w-7xl items-center gap-3 px-4 sm:px-6 xl:gap-5">
          <Link href={startPfad} aria-label="GBS Campus, zur Startseite" className="min-w-0 shrink rounded-lg">
            {marke}
          </Link>

          <nav aria-label="Hauptnavigation" className={`hidden items-center gap-0.5 ${handyMenue ? "min-[1180px]:flex" : "sm:flex"}`}>
            {punkte.map((punkt) => (
              <Link
                key={punkt.schluessel}
                href={punkt.pfad}
                aria-current={punkt.schluessel === aktiv ? "page" : undefined}
                className={`${PUNKT} ${punkt.schluessel === aktiv ? AKTIV : RUHE}`}
              >
                {punkt.titel}
                <Zahl zahl={punkt.zahl} />
              </Link>
            ))}
            {weitere.length > 0 && (
              <Menue
                label="Verwaltung"
                ausrichtung="links"
                ausloeserKlasse={`${PUNKT} ${weitereAktiv ? AKTIV : RUHE}`}
                ausloeser={
                  <>
                    Verwaltung
                    <Icon name="aufklappen" className="h-3.5 w-3.5" />
                  </>
                }
                punkte={weitere.map((p) => ({ text: p.titel, icon: p.icon, href: p.pfad, aktiv: p.schluessel === aktiv }))}
              />
            )}
          </nav>

          <div className="ml-auto flex shrink-0 items-center gap-1.5">
            {mitSuche && (
              <button
                type="button"
                onClick={() => setSucheOffen(true)}
                aria-label="Personen suchen"
                title="Personen suchen"
                className="grid h-11 w-11 place-items-center rounded-lg text-ink-2 hover:bg-neutral-soft hover:text-ink lg:h-10 lg:w-10"
              >
                <Icon name="suche" className="h-5 w-5" />
              </button>
            )}
            <div className={handyMenue ? "hidden min-[1180px]:block" : ""}>
              <ProfilMenue
                name={name}
                initialen={initialen}
                rolle={rolle}
                persoenlich={persoenlich}
                mitNamen={!handyMenue}
                abmelden={abmelden}
              />
            </div>
            {handyMenue && (
              <button
                type="button"
                onClick={() => setMenueOffen((vorher) => !vorher)}
                aria-expanded={menueOffen}
                aria-controls={menueId}
                aria-label={menueOffen ? "Menü schließen" : offen ? `Menü öffnen, ${offen} offen` : "Menü öffnen"}
                className="relative grid h-11 w-11 place-items-center rounded-lg text-ink hover:bg-neutral-soft min-[1180px]:hidden"
              >
                <Icon name={menueOffen ? "schliessen" : "menue"} className="h-6 w-6" />
                {offen > 0 && !menueOffen && (
                  <span className="absolute right-2 top-2 h-2.5 w-2.5 rounded-full border-2 border-card bg-action" aria-hidden="true" />
                )}
              </button>
            )}
          </div>
        </div>

        {handyMenue && (
          <nav
            id={menueId}
            aria-label="Hauptnavigation (Handy)"
            hidden={!menueOffen}
            className="border-t border-hairline px-3 pb-3 pt-2 min-[1180px]:hidden"
          >
            <ul className="space-y-0.5">{punkte.map(listenPunkt)}</ul>
            {weitere.length > 0 && (
              <>
                <p className="px-3 pb-1 pt-4 text-2xs font-semibold uppercase tracking-label text-ink-2">Verwaltung</p>
                <ul className="space-y-0.5">{weitere.map(listenPunkt)}</ul>
              </>
            )}
            <p className="px-3 pb-1 pt-4 text-2xs font-semibold uppercase tracking-label text-ink-2">
              {name} · {rolle}
            </p>
            <ul className="space-y-0.5">
              {persoenlich.map(listenPunkt)}
              <li>
                <button
                  type="button"
                  onClick={abmelden}
                  className="flex h-11 w-full items-center gap-3 rounded-lg px-3 text-left text-base font-medium text-ink hover:bg-neutral-soft"
                >
                  <Icon name="abmelden" className="h-5 w-5 shrink-0 text-ink-2" />
                  Abmelden
                </button>
              </li>
            </ul>
          </nav>
        )}
        {fehler && (
          <p role="alert" className="mx-auto max-w-7xl px-4 pb-3 text-sm font-medium text-critical sm:px-6">
            {fehler}
          </p>
        )}
        <CredoLinie />
      </header>
      {mitSuche && (
        <Blatt offen={sucheOffen} onSchliessen={() => setSucheOffen(false)} titel="Personen suchen">
          <Suchfeld />
        </Blatt>
      )}
    </>
  );
}
