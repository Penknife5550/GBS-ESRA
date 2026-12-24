/**
 * GBS Campus — verschickte Mails als Zeilen
 *
 * Für „Alle E-Mails“ und die Akte: Betreff, wann, an wen, worum es ging und ob
 * die Mail rausging. Bei Infomails steht der Text aufklappbar dabei, so wie ihn
 * genau diese Person bekommen hat.
 */

import Link from "next/link";
import { datumZeit } from "@/lib/datum";
import { versandStand, versandWas } from "@/lib/emails-liste";
import type { VersandZeile } from "@/lib/emails-liste-io";
import { Gruppe } from "@/components/ui/liste";
import { StatusPunkt } from "@/components/ui/status-punkt";

export function VersandZeilen({ zeilen, mitEmpfaenger }: { zeilen: VersandZeile[]; mitEmpfaenger: boolean }) {
  return (
    <Gruppe>
      <ul className="divide-y divide-hairline">
        {zeilen.map((z) => {
          const stand = versandStand(z.status);
          return (
            <li key={z.id} className="px-4 py-3">
              <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
                <p className="min-w-0 flex-1 basis-52 text-sm font-semibold wrap-break-word">
                  {z.infomailId ? (
                    <Link href={`/verwaltung/emails/${z.infomailId}`} className="underline-offset-4 hover:underline">
                      {z.betreff}
                    </Link>
                  ) : (
                    z.betreff
                  )}
                </p>
                <StatusPunkt ton={stand.ton}>{stand.text}</StatusPunkt>
              </div>
              {mitEmpfaenger && (
                <p className="text-sm wrap-break-word">
                  An{" "}
                  {z.person ? (
                    <>
                      <Link href={`/verwaltung/personen/${z.person.id}`} className="font-medium underline underline-offset-2 hover:no-underline">
                        {z.person.vorname} {z.person.nachname}
                      </Link>{" "}
                      <span className="text-ink-2">({z.empfaenger})</span>
                    </>
                  ) : (
                    z.empfaenger
                  )}
                </p>
              )}
              <p className="text-sm text-ink-2">
                {datumZeit(z.gesendetAm ?? z.erstelltAm)} · {versandWas(z.vorlageCode)}
              </p>
              {z.fehler && <p className={`mt-1 text-sm wrap-break-word ${stand.ton === "rot" ? "text-critical" : "text-ink-2"}`}>{z.fehler}</p>}
              {z.text && (
                <details className="mt-1.5">
                  <summary className="w-fit cursor-pointer text-sm font-medium underline underline-offset-2 hover:no-underline">Text lesen</summary>
                  <p className="mt-2 whitespace-pre-wrap rounded-lg bg-surface px-3 py-3 text-sm leading-relaxed wrap-break-word">{z.text}</p>
                </details>
              )}
            </li>
          );
        })}
      </ul>
    </Gruppe>
  );
}
