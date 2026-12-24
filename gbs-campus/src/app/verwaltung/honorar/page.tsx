import Link from "next/link";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { ladeMitRecht, hatRecht } from "@/lib/berechtigung";
import { RECHT } from "@/lib/constants";
import { euro } from "@/lib/honorar";
import { ladeHonorarUebersicht } from "@/lib/honorar-io";
import { JetztDranKasten } from "@/components/ui/prozessleiste";
import { Inhalt, Seitenkopf } from "@/components/ui/seitenkopf";
import { ladeAbrechnungsUebersicht } from "@/lib/honorar-abrechnung-io";
import { honorarJetzt, honorarStand } from "@/lib/klarer-weg";
import { knopf } from "@/components/ui/knopf";
import { Hinweis, LeererZustand } from "@/components/ui/hinweis";
import { LadeHinweis } from "@/components/ui/lade-hinweis";
import { SemesterWahl } from "./semester-wahl";

export const metadata = { title: "Dozentenhonorar" };
export const dynamic = "force-dynamic";

/**
 * Read-only Honorar-Übersicht je Semester: gehaltene Unterrichtsabende je Dozent,
 * jeder Abend zu dem Satz, der zu seinem Datum galt (Satz-Historie). Sätze
 * genehmigen läuft über „Sätze“, Verkehrsmittel und Kilometersätze über
 * „Fahrtkosten“; Genehmigen (Zahlungsbeleg an die Finanzbuchhaltung) und das
 * Festhalten der Auszahlung über „Abrechnungen“.
 */
export default async function HonorarSeite({
  searchParams,
}: {
  searchParams: Promise<{ semester?: string }>;
}) {
  const benutzer = await ladeMitRecht(RECHT.HONORAR_LESEN);
  if (!benutzer) redirect("/anmelden");

  const sp = await searchParams;
  const semesters = await prisma.semester.findMany({ orderBy: { start: "desc" } });

  // Unterseiten als helle Knöpfe: Diese Seite liest nur, eine Hauptaktion hat sie nicht.
  const aktionen = (
    <>
      {hatRecht(benutzer, RECHT.HONORAR_SATZ_GENEHMIGEN) && (
        <Link href="/verwaltung/honorar/saetze" className={knopf("sekundaer")}>
          <span>
            Sätze
            <LadeHinweis className="ml-1.5" />
          </span>
        </Link>
      )}
      {hatRecht(benutzer, RECHT.HONORAR_SATZ_GENEHMIGEN) && (
        <Link href="/verwaltung/einstellungen/fahrtkosten" className={knopf("sekundaer")}>
          <span>
            Fahrtkosten
            <LadeHinweis className="ml-1.5" />
          </span>
        </Link>
      )}
      {hatRecht(benutzer, RECHT.HONORAR_ABRECHNEN) && (
        <Link href="/verwaltung/honorar/abrechnungen" className={knopf("sekundaer")}>
          <span>
            Abrechnungen
            <LadeHinweis className="ml-1.5" />
          </span>
        </Link>
      )}
    </>
  );

  if (semesters.length === 0) {
    return (
      <main>
        <Seitenkopf titel="Honorar" aktionen={aktionen} />
        <Inhalt breite="lesen">
          <LeererZustand icon="semester" titel="Noch ist kein Semester angelegt." />
        </Inhalt>
      </main>
    );
  }

  const laufend = semesters.find((s) => s.istAktuell);
  const gewaehltId = sp.semester ?? laufend?.id ?? semesters[0].id;
  const semester = semesters.find((s) => s.id === gewaehltId) ?? semesters[0];

  const [uebersicht, abrechnungen] = await Promise.all([
    ladeHonorarUebersicht(semester.id),
    ladeAbrechnungsUebersicht(semester.id),
  ]);
  const betrachter = {
    id: benutzer.id,
    darfAbrechnen: hatRecht(benutzer, RECHT.HONORAR_ABRECHNEN),
    darfGenehmigen: hatRecht(benutzer, RECHT.HONORAR_GENEHMIGEN),
  };

  return (
    <main>
      <Seitenkopf titel="Honorar" aktionen={aktionen}>
        <SemesterWahl semesters={semesters} gewaehltId={semester.id} pfad="/verwaltung/honorar" />
      </Seitenkopf>
      <Inhalt breite="lesen">
        <JetztDranKasten
          className="mb-7 rounded-xl bg-card ring-1 ring-hairline"
          dran={honorarJetzt(honorarStand(semester.id, abrechnungen, betrachter))}
        />
        {uebersicht.zeilen.length === 0 ? (
          <LeererZustand icon="honorar" titel="Noch kein gehaltener Abend">
            In diesem Semester ist noch kein Abend einem Dozenten zugeordnet.
          </LeererZustand>
        ) : (
          <div className="overflow-x-auto rounded-xl bg-card ring-1 ring-hairline">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-hairline bg-surface text-left text-2xs uppercase tracking-label text-ink-2">
                  <th scope="col" className="px-4 py-2 font-semibold">Dozent</th>
                  <th scope="col" className="px-3 py-2 text-right font-semibold">Abende</th>
                  <th scope="col" className="px-4 py-2 text-right font-semibold">Honorar</th>
                </tr>
              </thead>
              <tbody>
                {uebersicht.zeilen.map((z) => (
                  <tr key={z.dozentId} className="border-b border-hairline">
                    <td className="px-4 py-2.5 font-semibold">{z.name}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-ink-2">{z.abende}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{euro(z.betrag)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td className="px-4 py-2.5 font-semibold">Summe</td>
                  <td className="px-3 py-2.5" />
                  <td className="px-4 py-2.5 text-right font-semibold tabular-nums">{euro(uebersicht.summe)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}

        <Hinweis className="mt-6">
          Jeder Abend zählt mit dem Satz, der an seinem Tag galt, derzeit {euro(uebersicht.aktuellerSatz)} je Abend, ohne
          Fahrtkosten. Beantragen können die Dozenten selbst; genehmigt und als ausgezahlt markiert wird unter
          „Abrechnungen“.
        </Hinweis>
      </Inhalt>
    </main>
  );
}
