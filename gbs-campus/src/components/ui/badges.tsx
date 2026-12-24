/**
 * GBS Campus — Badges (Status, Teilnahmeform, Leistungsergebnis, Anmeldung,
 * Honorar-Abrechnung, Formularfassung, Anwesenheit)
 *
 * Rein darstellend, kein "use client" — damit sowohl Server- als auch
 * Client-Komponenten sie einsetzen können. Deshalb stammen die Klartexte aus
 * DB-freien Modulen (nie aus einem *-io.ts). Gezeichnet wird überall dieselbe
 * Statuspille (`status-punkt.tsx`): Punkt plus Wort in einer der Zustandsfarben.
 * Die Aussage trägt immer das Wort, nicht allein die Farbe (WCAG 1.4.1).
 */

import type { ReactNode } from "react";
import type { HonorarAbrechnungStatus } from "@prisma/client";
import { teilnahmeformName } from "@/lib/semester";
import { ergebnisName, giltAlsBestanden } from "@/lib/leistung";
import { abrechnungStatusText } from "@/lib/honorar";
import { anmeldestatusName } from "@/lib/anmeldestatus";
import { ANWESENHEIT, anwesenheitName } from "@/lib/stundenplan";
import { StatusPunkt, type StatusTon } from "./status-punkt";

export function Badge({ ton = "grau", children }: { ton?: StatusTon; children: ReactNode }) {
  return <StatusPunkt ton={ton}>{children}</StatusPunkt>;
}

/** Statuscode → Ton. Unbekannte Codes fallen neutral (grau) zurück. */
const STATUS_TON: Record<string, StatusTon> = {
  INTERESSENT: "blau",
  ANGENOMMEN: "blau",
  AKTIV: "gruen",
  BEURLAUBT: "gelb",
  ABSOLVENT: "gruen",
  ABGEBROCHEN: "grau",
  AUSGESCHLOSSEN: "rot",
  VERSTORBEN: "grau",
  ANONYMISIERT: "grau",
};

export function StatusBadge({ code, label }: { code: string; label: string }) {
  return <Badge ton={STATUS_TON[code]}>{label}</Badge>;
}

export function TeilnahmeformBadge({ form }: { form: string | null | undefined }) {
  const name = teilnahmeformName(form);
  if (!name) return null;
  // Eine Eigenschaft, kein Zustand — deshalb immer neutral.
  return <Badge>{name}</Badge>;
}

/** Ton eines Leistungsergebnisses. Was als bestanden zählt, entscheidet allein
 * `giltAlsBestanden` — keine eigene Liste der „grünen" Ergebnisse hier. */
function ergebnisTon(ergebnis: string): StatusTon | undefined {
  if (giltAlsBestanden(ergebnis)) return "gruen";
  if (ergebnis === "NICHT_BESTANDEN") return "rot";
  if (ergebnis === "TEILGENOMMEN") return "blau";
  return undefined;
}

export function ErgebnisBadge({ ergebnis }: { ergebnis: string }) {
  return <Badge ton={ergebnisTon(ergebnis)}>{ergebnisName(ergebnis)}</Badge>;
}

/** Bearbeitungsstand einer Anmeldung (Verwaltung: Liste und Einzelansicht). */
const ANMELDUNG_TON: Record<string, StatusTon> = {
  EINGEREICHT: "gelb",
  ANGENOMMEN: "gruen",
};

export function AnmeldungStatusBadge({ status }: { status: string }) {
  return <Badge ton={ANMELDUNG_TON[status]}>{anmeldestatusName(status)}</Badge>;
}

/** Ton je Abrechnungsstatus — exportiert für den verlinkten Chip der Übersicht. */
export const ABRECHNUNG_TON: Record<HonorarAbrechnungStatus, StatusTon> = {
  OFFEN: "gelb",
  ZURUECKGEGEBEN: "rot",
  FREIGEGEBEN: "blau",
  AUSGEZAHLT: "gruen",
};

export function AbrechnungStatusBadge({ status }: { status: HonorarAbrechnungStatus }) {
  return <Badge ton={ABRECHNUNG_TON[status]}>{abrechnungStatusText(status)}</Badge>;
}

/** Stand einer Formularfassung. ARCHIVIERT bleibt neutral. */
const FORMULAR_STATUS: Record<string, { name: string; ton?: StatusTon }> = {
  ENTWURF: { name: "Entwurf", ton: "gelb" },
  VEROEFFENTLICHT: { name: "Veröffentlicht", ton: "gruen" },
  ARCHIVIERT: { name: "Archiviert" },
};

export function FormularStatusBadge({ status }: { status: string }) {
  const eintrag = FORMULAR_STATUS[status];
  return <Badge ton={eintrag?.ton}>{eintrag?.name ?? status}</Badge>;
}

/** Anwesenheit an einem Abend. Ein Abend ohne Eintrag heißt „noch offen" (neutral). */
const ANWESENHEIT_TON: Record<string, StatusTon> = {
  [ANWESENHEIT.ANWESEND]: "gruen",
  [ANWESENHEIT.NACHGEARBEITET]: "gruen",
  [ANWESENHEIT.ENTSCHULDIGT]: "gelb",
  [ANWESENHEIT.GEFEHLT]: "rot",
};

export function AnwesenheitBadge({ status, vorsatz }: { status: string | null; vorsatz?: string }) {
  return (
    <Badge ton={status ? ANWESENHEIT_TON[status] : undefined}>
      {vorsatz}
      {status ? anwesenheitName(status) : "noch offen"}
    </Badge>
  );
}
