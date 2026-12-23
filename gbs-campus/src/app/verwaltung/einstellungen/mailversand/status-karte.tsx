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
import { knopf } from "@/components/ui/knopf";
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
      className="rounded-xl bg-card px-4 py-4 ring-1 ring-hairline sm:px-5"
    >
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-base font-semibold">{variante === "einstieg" ? "E-Mail-Versand" : "Stand"}</h2>
        <Badge ton={status.ton}>{status.text}</Badge>
        {variante === "einstieg" && (
          <Link
            href={MAILVERSAND_PFAD}
            className={`${knopf(status.art === "AKTIV" ? "sekundaer" : "primaer")} ml-auto`}
          >
            {status.knopf}
          </Link>
        )}
      </div>

      {hinweis && <p className="mt-3 max-w-prose text-sm">{hinweis}</p>}

      <dl className="mt-3 grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[max-content_1fr]">
        {variante === "seite" && smtp && (
          <>
            <dt className="text-ink-2">Herkunft</dt>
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
            <dt className="text-ink-2">Mailserver</dt>
            <dd className="mb-1 break-words sm:mb-0">{serverZeile(smtp)}</dd>
            {variante === "einstieg" && (
              <>
                <dt className="text-ink-2">Absender</dt>
                <dd className="mb-1 break-words sm:mb-0">{absenderZeile(smtp)}</dd>
              </>
            )}
          </>
        )}
        <dt className="text-ink-2">Letzte Mail</dt>
        <dd className="mb-1 sm:mb-0">{zeitText(ansicht.versand.letzterErfolgAm)}</dd>
        <dt className="text-ink-2">Fehlversände</dt>
        <dd>
          {fehlversandText(ansicht.versand.fehlerLetzte7Tage)}
          {ansicht.versand.fehlerLetzte7Tage > 0 && (
            <>
              {" · "}
              <Link href="/verwaltung/betrieb" className="font-medium text-ink underline underline-offset-2 hover:no-underline">
                Betrieb
              </Link>
            </>
          )}
        </dd>
      </dl>
    </div>
  );
}
