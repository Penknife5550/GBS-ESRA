/**
 * Die Liste der Anmeldungen — auf /verwaltung/anmeldungen und rechts neben der
 * geöffneten Anmeldung
 * (/verwaltung/anmeldungen/[id]). Je Zeile Name, Eingang, Teilnahme und Wohnort.
 *
 * Bewusst ohne Antworten: Die Liste lädt die Spalte `antworten` gar nicht
 * (Art. 9, und jede Anmeldung hat davon mehrere Kilobyte). Gelesen wird in der
 * Einzelansicht — dort mit Art.-9-Schutz und protokolliert. Deshalb steht hier
 * auch keine erste Zeile der Motivation: Sie ist eine Art.-9-Angabe, und ein
 * Blick in die Liste wäre ein Abruf, der nirgends protokolliert ist.
 */

import Link from "next/link";
import type { ReactNode } from "react";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { STATUS } from "@/lib/constants";
import { eingangKurz, tagMonat } from "@/lib/heute";
import { teilnahmeformName } from "@/lib/semester";
import { Icon } from "@/components/icons";
import { Segment } from "@/components/ui/segment";

export type AnmeldungsAnsicht = "offen" | "entschieden";

/** Liest `?ansicht=` — ohne Angabe die offenen. */
export function anmeldungsAnsicht(wert: string | undefined): AnmeldungsAnsicht {
  return wert === "entschieden" ? "entschieden" : "offen";
}

/**
 * Entwürfe sind unfertige Eingaben fremder Menschen, und Anmeldungen
 * anonymisierter Personen sind geschlossen (Code-Review 4, M7) — beide gehören
 * nicht in die Arbeitsliste.
 */
export const ANMELDUNG_SICHTBAR: Prisma.AnmeldungWhereInput = {
  OR: [{ personId: null }, { person: { statusCode: { not: STATUS.ANONYMISIERT } } }],
};

export async function ladeAnmeldungsListe(ansicht: AnmeldungsAnsicht) {
  const [anzahlOffen, anmeldungen] = await Promise.all([
    prisma.anmeldung.count({ where: { status: "EINGEREICHT", ...ANMELDUNG_SICHTBAR } }),
    prisma.anmeldung.findMany({
      where: { ...ANMELDUNG_SICHTBAR, status: ansicht === "offen" ? "EINGEREICHT" : { in: ["ANGENOMMEN", "ABGELEHNT"] } },
      select: {
        id: true,
        status: true,
        eingereichtAm: true,
        entschiedenAm: true,
        teilnahmeform: true,
        person: { select: { vorname: true, nachname: true, ort: true, teilnahmeform: true } },
      },
      orderBy: ansicht === "offen" ? [{ eingereichtAm: "desc" }] : [{ entschiedenAm: "desc" }, { eingereichtAm: "desc" }],
      take: 200,
    }),
  ]);
  return { anzahlOffen, anmeldungen };
}

export type ListenAnmeldung = Awaited<ReturnType<typeof ladeAnmeldungsListe>>["anmeldungen"][number];

export type ListenZeile = {
  id: string;
  href: string;
  name: string;
  zeit: string;
  unterzeile: string;
  /** Nur bei entschiedenen: der Stand (Badge) und wann. */
  stand: ReactNode | null;
  entschieden: string | null;
};

/** Eine Zeile der Liste; `stand` ist der Badge der Seite (nur für entschiedene gezeigt). */
export function alsListenZeile(anmeldung: ListenAnmeldung, ansicht: AnmeldungsAnsicht, jetzt: Date, stand: ReactNode): ListenZeile {
  const offen = anmeldung.status === "EINGEREICHT";
  return {
    id: anmeldung.id,
    href: `/verwaltung/anmeldungen/${anmeldung.id}${ansicht === "entschieden" ? "?ansicht=entschieden" : ""}`,
    name: anmeldung.person ? `${anmeldung.person.vorname} ${anmeldung.person.nachname}` : "Ohne Akte",
    zeit: anmeldung.eingereichtAm ? eingangKurz(anmeldung.eingereichtAm, jetzt) : "",
    unterzeile: [teilnahmeformName(anmeldung.teilnahmeform ?? anmeldung.person?.teilnahmeform), anmeldung.person?.ort]
      .filter(Boolean)
      .join(" · "),
    stand: offen ? null : stand,
    entschieden: !offen && anmeldung.entschiedenAm ? `am ${tagMonat(anmeldung.entschiedenAm)}` : null,
  };
}

/** Umschalter „Offen / Entschieden“ — steht im Seitenkopf der Liste. */
export function AnmeldungsFilter({ ansicht, anzahlOffen }: { ansicht: AnmeldungsAnsicht; anzahlOffen: number }) {
  return (
    <Segment
      label="Anmeldungen filtern"
      eintraege={[
        { text: "Offen", href: "/verwaltung/anmeldungen", aktiv: ansicht === "offen", zahl: anzahlOffen },
        { text: "Entschieden", href: "/verwaltung/anmeldungen?ansicht=entschieden", aktiv: ansicht === "entschieden" },
      ]}
    />
  );
}

/** Die Zeilen als Gruppe; neben einer geöffneten Anmeldung ist diese markiert. */
export function AnmeldungsListe({ zeilen, gewaehlt }: { zeilen: ListenZeile[]; gewaehlt?: string }) {
  return (
    <ul className="divide-y divide-hairline overflow-hidden rounded-xl bg-card ring-1 ring-hairline">
      {zeilen.map((zeile) => {
        const aktiv = zeile.id === gewaehlt;
        return (
          <li key={zeile.id}>
            {/* prefetch aus: Die Einzelansicht protokolliert jeden Abruf — ein
                Vorladen beim Blättern wäre ein Abruf, den niemand gemacht hat. */}
            <Link
              href={zeile.href}
              prefetch={false}
              aria-current={aktiv ? "page" : undefined}
              className={`flex min-h-14 items-center gap-3 px-4 py-2.5 focus-visible:-outline-offset-2 ${aktiv ? "bg-action-soft" : "hover:bg-surface"}`}
            >
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline gap-2">
                  <span className="min-w-0 flex-1 truncate text-sm font-semibold text-ink">{zeile.name}</span>
                  <span className="shrink-0 text-xs tabular-nums text-ink-2">{zeile.zeit}</span>
                </span>
                {zeile.unterzeile && <span className="block truncate text-sm text-ink-2">{zeile.unterzeile}</span>}
                {zeile.stand && (
                  <span className="mt-1 flex items-center gap-2 text-xs text-ink-2">
                    {zeile.stand}
                    {zeile.entschieden}
                  </span>
                )}
              </span>
              {!gewaehlt && <Icon name="weiter" className="h-4 w-4 shrink-0 text-ink-3" />}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
