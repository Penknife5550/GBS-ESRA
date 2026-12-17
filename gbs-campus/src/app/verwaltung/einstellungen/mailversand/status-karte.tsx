/**
 * GBS Campus — Mailversand: Statuskarte (P3)
 *
 * Dieselbe Karte an zwei Stellen: als Einstieg oben auf „Einstellungen“ und
 * als „Stand“ oben auf der eigenen Seite. Rein darstellend, kein "use client":
 * Die Seite rendert sie auf dem Server, das Formular nach dem Speichern im
 * Browser neu. Was sie sagt, entscheidet `mailversand-anzeige.ts`.
 */

import Link from "next/link";
import { Badge } from "@/components/ui/badges";
import {
  absenderZeile,
  envHinweis,
  fehlversandText,
  mailStatus,
  quelleText,
  serverZeile,
  zeitText,
  type MailversandAnsicht,
} from "@/lib/mailversand-anzeige";

export const MAILVERSAND_PFAD = "/verwaltung/einstellungen/mailversand";

export function MailStatusKarte({ ansicht, variante }: { ansicht: MailversandAnsicht; variante: "einstieg" | "seite" }) {
  const status = mailStatus(ansicht);
  const smtp = ansicht.aktiv.smtp;
  const g = ansicht.gespeichert;
  const hinweis = status.art === "ENV" ? envHinweis(smtp) : status.erklaerung;

  return (
    <div
      className={`rounded-lg border bg-card p-5 ${
        status.art === "STOERUNG" ? "border-credo-rot/40" : status.art === "ENV" ? "border-credo-gelb/60" : "border-border"
      }`}
    >
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-base font-semibold">{variante === "einstieg" ? "E-Mail-Versand" : "Stand"}</h2>
        <Badge ton={status.ton}>{status.text}</Badge>
        {variante === "einstieg" && (
          <Link
            href={MAILVERSAND_PFAD}
            className={`ml-auto inline-flex min-h-11 items-center rounded-lg px-4 py-2 text-sm font-medium ${
              status.art === "AKTIV" ? "border border-border" : "bg-primary text-primary-foreground"
            }`}
          >
            {status.knopf}
          </Link>
        )}
      </div>

      {hinweis && <p className="mt-3 max-w-prose text-sm">{hinweis}</p>}

      <dl className="mt-3 grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[max-content_1fr]">
        {variante === "seite" && smtp && (
          <>
            <dt className="text-muted-foreground">Herkunft</dt>
            <dd className="mb-1 sm:mb-0">
              {quelleText(smtp.quelle)}
              {smtp.quelle === "OBERFLAECHE" && g
                ? ` · zuletzt geändert${g.aktualisiertVon ? ` von ${g.aktualisiertVon}` : ""}, ${zeitText(g.aktualisiertAm)}`
                : ""}
            </dd>
          </>
        )}
        {smtp && (
          <>
            <dt className="text-muted-foreground">Mailserver</dt>
            <dd className="mb-1 break-words sm:mb-0">{serverZeile(smtp)}</dd>
            {variante === "einstieg" && (
              <>
                <dt className="text-muted-foreground">Absender</dt>
                <dd className="mb-1 break-words sm:mb-0">{absenderZeile(smtp)}</dd>
              </>
            )}
          </>
        )}
        <dt className="text-muted-foreground">Letzte Mail</dt>
        <dd className="mb-1 sm:mb-0">{zeitText(ansicht.versand.letzterErfolgAm)}</dd>
        <dt className="text-muted-foreground">Fehlversände</dt>
        <dd>
          {fehlversandText(ansicht.versand.fehlerLetzte7Tage)}
          {ansicht.versand.fehlerLetzte7Tage > 0 && (
            <>
              {" · "}
              <Link href="/verwaltung/betrieb" className="underline underline-offset-4">
                Betrieb
              </Link>
            </>
          )}
        </dd>
      </dl>
    </div>
  );
}
