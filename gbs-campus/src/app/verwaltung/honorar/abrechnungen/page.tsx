import Link from "next/link";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { hatRecht, ladeAngemeldeten } from "@/lib/berechtigung";
import { RECHT } from "@/lib/constants";
import { euro } from "@/lib/honorar";
import { gesamtText } from "@/lib/fahrtkosten";
import { ladeAbrechnungsUebersicht, abrechnungStatusText } from "@/lib/honorar-abrechnung-io";
import { JetztDranKasten } from "@/components/ui/prozessleiste";
import { Inhalt, Seitenkopf } from "@/components/ui/seitenkopf";
import { honorarJetzt, honorarStand } from "@/lib/klarer-weg";
import { LeererZustand } from "@/components/ui/hinweis";
import { LadeHinweis } from "@/components/ui/lade-hinweis";
import { AbrechnungStatusPunkt } from "../abrechnungs-status";
import { SemesterWahl } from "../semester-wahl";
import { AbrechnenKnopf } from "./abrechnen-knopf";

export const metadata = { title: "Honorar-Abrechnungen" };
export const dynamic = "force-dynamic";

export default async function AbrechnungenSeite({ searchParams }: { searchParams: Promise<{ semester?: string }> }) {
  const benutzer = await ladeAngemeldeten();
  const darfAbrechnen = hatRecht(benutzer, RECHT.HONORAR_ABRECHNEN);
  const darfGenehmigen = hatRecht(benutzer, RECHT.HONORAR_GENEHMIGEN);
  if (!benutzer || !(darfAbrechnen || darfGenehmigen)) redirect("/anmelden");

  const sp = await searchParams;
  const semesters = await prisma.semester.findMany({ orderBy: { start: "desc" } });
  const zurueck = { href: "/verwaltung/honorar", text: "Honorar" };

  if (semesters.length === 0) {
    return (
      <main>
        <Seitenkopf zurueck={zurueck} titel="Abrechnungen" />
        <Inhalt breite="lesen">
          <LeererZustand icon="semester" titel="Noch ist kein Semester angelegt." />
        </Inhalt>
      </main>
    );
  }

  const laufend = semesters.find((s) => s.istAktuell);
  const gewaehltId = sp.semester ?? laufend?.id ?? semesters[0].id;
  const semester = semesters.find((s) => s.id === gewaehltId) ?? semesters[0];

  const zeilen = await ladeAbrechnungsUebersicht(semester.id);

  return (
    <main>
      <Seitenkopf zurueck={zurueck} titel="Abrechnungen">
        <SemesterWahl semesters={semesters} gewaehltId={semester.id} pfad="/verwaltung/honorar/abrechnungen" />
      </Seitenkopf>
      <Inhalt breite="mittel">
        <JetztDranKasten
          className="mb-7 rounded-xl bg-card ring-1 ring-hairline"
          dran={honorarJetzt({ ...honorarStand(semester.id, zeilen, { id: benutzer.id, darfAbrechnen, darfGenehmigen }), aufDerListe: true })}
        />
        {zeilen.length === 0 ? (
          <LeererZustand icon="honorar" titel="Noch kein gehaltener Abend">
            In diesem Semester hat noch kein Dozent einen Abend gehalten.
          </LeererZustand>
        ) : (
          // Am Rechner eine Tabelle, am Handy wird jede Zeile ein Block mit Beschriftungen — so bleibt
          // „Abrechnen …“ im Bild, statt seitlich aus der Tabelle zu scrollen.
          <div className="overflow-hidden rounded-xl bg-card ring-1 ring-hairline">
          <table className="block w-full text-sm lg:table">
            <thead className="hidden lg:table-header-group">
              <tr className="border-b border-hairline bg-surface text-left text-2xs uppercase tracking-label text-ink-2">
                <th scope="col" className="px-4 py-2 font-semibold">Dozent</th>
                <th scope="col" className="px-3 py-2 text-right font-semibold">Gehalten</th>
                <th scope="col" className="px-3 py-2 font-semibold">Offen</th>
                <th scope="col" className="px-3 py-2 font-semibold">Abrechnungen</th>
                <th scope="col" className="px-4 py-2 font-semibold">
                  <span className="sr-only">Aktion</span>
                </th>
              </tr>
            </thead>
            <tbody className="block lg:table-row-group">
              {zeilen.map((z) => (
                <tr
                  key={z.dozentId}
                  className="flex flex-wrap items-center gap-x-1.5 gap-y-1.5 border-b border-hairline px-4 py-3 last:border-b-0 lg:table-row lg:px-0 lg:py-0"
                >
                  <td className="w-full font-semibold lg:w-auto lg:px-4 lg:py-3">{z.name}</td>
                  <td className="text-ink-2 lg:px-3 lg:py-3 lg:text-right lg:tabular-nums">
                    {z.gehalten}
                    <span className="lg:hidden"> gehalten</span>
                  </td>
                  <td className="lg:px-3 lg:py-3">
                    <span className="text-ink-2 lg:hidden">· offen: </span>
                    {z.offenAbende > 0 ? (
                      <span className="whitespace-nowrap">
                        {z.offenAbende === 1 ? "1 Abend" : `${z.offenAbende} Abende`} ·{" "}
                        <span className="font-medium tabular-nums">{euro(z.offenBetrag)}</span>
                      </span>
                    ) : (
                      <span className="text-ink-2">—</span>
                    )}
                  </td>
                  <td className={`w-full lg:w-auto lg:px-3 lg:py-3 ${z.abrechnungen.length === 0 ? "hidden lg:table-cell" : ""}`}>
                    {z.abrechnungen.length === 0 ? (
                      <span className="text-ink-2">—</span>
                    ) : (
                      <ul className="flex flex-col gap-1.5">
                        {z.abrechnungen.map((a) => (
                          <li key={a.id}>
                            <Link
                              href={`/verwaltung/honorar/abrechnungen/${a.id}`}
                              className="rounded-md hover:underline hover:underline-offset-4"
                            >
                              <AbrechnungStatusPunkt status={a.status}>
                                {abrechnungStatusText(a.status)} · {gesamtText(a)}
                              </AbrechnungStatusPunkt>
                              <LadeHinweis className="ml-2" />
                            </Link>
                          </li>
                        ))}
                      </ul>
                    )}
                  </td>
                  <td className={`w-full lg:w-auto lg:px-4 lg:py-2 lg:text-right ${z.offenAbende > 0 ? "" : "hidden lg:table-cell"}`}>
                    {darfAbrechnen && z.offenAbende > 0 && (
                      <AbrechnenKnopf
                        dozentId={z.dozentId}
                        semesterId={semester.id}
                        dozentName={z.name}
                        abende={z.offenAbende}
                        summe={z.offenBetrag}
                        betrag={euro(z.offenBetrag)}
                      />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        )}
      </Inhalt>
    </main>
  );
}
