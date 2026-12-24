/**
 * Die Personenliste (Oberflächenplan 09/2026): eine Zeile je Person mit
 * Initialen, Teilnahme, Wohnort, Anwesenheit als Status-Punkt und Status —
 * feine Linien, feste Zeilenhöhe, Farbe nur als Punkt. Die ganze Zeile führt in
 * die Akte.
 *
 * Bewusst eine Liste aus Links in einem Raster statt einer <table>: So ist die
 * ganze Zeile anklickbar, ohne verschachtelte oder unsichtbare Links, und am
 * Handy wird daraus eine zweizeilige Liste ohne seitliches Scrollen (die frühere
 * Tabelle schnitt dort die Spalte „Ort“ ab). Die Spaltenköpfe sind nur fürs
 * Auge; jede Zeile liest sich für Vorlesesoftware als Satz.
 *
 * Mit `auswahl` steht vor jeder Zeile ein Kästchen, neben dem Link und nicht
 * darin: Ankreuzen öffnet keine Akte. Die Leiste darunter macht aus der Auswahl
 * eine Infomail oder eine Gruppe.
 */

import Link from "next/link";
import { initialen } from "@/lib/navigation";
import { personStatusTon, type AnwesenheitsTon } from "@/lib/heute";
import { AlleHaken, AuswahlLeiste, PersonHaken, type ListenAuswahl } from "@/components/auswahl/listen-auswahl";
import { Icon } from "@/components/icons";
import { LadeHinweis } from "@/components/ui/lade-hinweis";
import { StatusPunkt } from "@/components/ui/status-punkt";

export type PersonenZeile = {
  id: string;
  vorname: string;
  nachname: string;
  /** „Schüler“ / „Hörer“ oder leer. */
  teilnahme: string;
  ort: string | null;
  anwesenheit: { text: string; ton: AnwesenheitsTon } | null;
  status: { code: string; bezeichnung: string };
  /** Endzustand (ausgeschlossen, verstorben, anonymisiert): keine Mails, keine Gruppen, also kein Kästchen. */
  istTerminal: boolean;
  /** Nur mit NOTEN_VERWALTEN und nur, wenn es Bewertungen gibt. */
  noten: { bestanden: number; gesamt: number } | null;
};

const SPALTEN = "md:grid-cols-[minmax(0,2.4fr)_minmax(0,1fr)_minmax(0,1.4fr)_minmax(0,1.4fr)_minmax(0,1.2fr)_1rem]";
const SPALTEN_MIT_NOTEN =
  "md:grid-cols-[minmax(0,2.2fr)_minmax(0,0.9fr)_minmax(0,1.3fr)_minmax(0,1.3fr)_minmax(0,0.9fr)_minmax(0,1.1fr)_1rem]";

export function PersonenTabelle({
  zeilen,
  mitNoten,
  beschriftung,
  auswahl,
}: {
  zeilen: PersonenZeile[];
  /** Spalte „Noten (bestanden)“ — nur für die Schulleitung, und nur wenn es Noten gibt. */
  mitNoten: boolean;
  beschriftung: string;
  /** Null: kein Recht, etwas mit einer Auswahl zu tun — dann ohne Kästchen. */
  auswahl: ListenAuswahl | null;
}) {
  const spalten = mitNoten ? SPALTEN_MIT_NOTEN : SPALTEN;
  const kopf = "text-2xs font-semibold uppercase tracking-label text-ink-2";
  const waehlbar = zeilen.filter((z) => !z.istTerminal).map((z) => z.id);

  return (
    <>
      <div className="overflow-hidden rounded-xl bg-card ring-1 ring-hairline">
        {auswahl && (
          <div className="border-b border-hairline bg-surface md:hidden">
            <AlleHaken ids={waehlbar} beschriftung={`Alle ${waehlbar.length} auswählen`} />
          </div>
        )}
        <div className="hidden border-b border-hairline bg-surface md:flex">
          {auswahl && <AlleHaken ids={waehlbar} />}
          <div aria-hidden="true" className={`min-w-0 flex-1 grid gap-x-4 py-2.5 pr-4 ${auswahl ? "pl-1" : "pl-4"} ${spalten}`}>
            <span className={`${kopf} pl-11`}>Name</span>
            <span className={kopf}>Teilnahme</span>
            <span className={kopf}>Wohnort</span>
            <span className={kopf}>Anwesenheit</span>
            {mitNoten && <span className={kopf}>Noten (bestanden)</span>}
            <span className={kopf}>Status</span>
            <span />
          </div>
        </div>
        <ul aria-label={beschriftung} className="divide-y divide-hairline">
          {zeilen.map((z) => {
            const nebenbei = [z.teilnahme, z.ort, z.status.code === "AKTIV" ? null : z.status.bezeichnung].filter(Boolean).join(" · ");
            const ton = personStatusTon(z.status.code);
            return (
              <li key={z.id} className="flex">
                {auswahl && (z.istTerminal ? <span className="w-12 shrink-0" /> : <PersonHaken id={z.id} name={`${z.vorname} ${z.nachname}`} />)}
                <Link
                  href={`/verwaltung/personen/${z.id}`}
                  className={`grid min-h-14 min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-3 py-2 pr-4 ${auswahl ? "pl-1" : "pl-4"} hover:bg-surface focus-visible:bg-surface focus-visible:-outline-offset-2 md:min-h-12 md:gap-x-4 md:py-1.5 ${spalten}`}
                >
                  <span className="flex min-w-0 items-center gap-3">
                    <span
                      aria-hidden="true"
                      className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-neutral-soft text-xs font-semibold text-ink-2"
                    >
                      {initialen(z.vorname, z.nachname)}
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold text-ink">
                        {z.nachname}, {z.vorname}
                        <LadeHinweis className="ml-2" />
                      </span>
                      {nebenbei && <span className="block truncate text-sm text-ink-2 md:hidden">{nebenbei}</span>}
                    </span>
                  </span>
                  <span className="hidden truncate text-sm text-ink md:block">{z.teilnahme || "—"}</span>
                  <span className="hidden truncate text-sm text-ink-2 md:block">{z.ort || "—"}</span>
                  <span className="min-w-0">
                    {z.anwesenheit ? (
                      <StatusPunkt ton={z.anwesenheit.ton}>
                        <span className="sr-only">Anwesenheit: </span>
                        {z.anwesenheit.text}
                      </StatusPunkt>
                    ) : (
                      <span className="hidden text-sm text-ink-2 md:inline">—</span>
                    )}
                  </span>
                  {mitNoten && (
                    <span className="hidden text-sm tabular-nums text-ink md:block">
                      {z.noten ? (
                        <>
                          {z.noten.bestanden}/{z.noten.gesamt}
                          <span className="sr-only"> Noten bestanden</span>
                        </>
                      ) : (
                        <span className="text-ink-2">—</span>
                      )}
                    </span>
                  )}
                  <span className="hidden min-w-0 md:block">
                    {ton === null ? (
                      <span className="text-sm text-ink-2">{z.status.bezeichnung}</span>
                    ) : (
                      <StatusPunkt ton={ton}>{z.status.bezeichnung}</StatusPunkt>
                    )}
                  </span>
                  <Icon name="weiter" className="h-4 w-4 shrink-0 text-ink-2" />
                </Link>
              </li>
            );
          })}
        </ul>
      </div>
      {auswahl && <AuswahlLeiste {...auswahl} />}
    </>
  );
}
