import { redirect } from "next/navigation";
import { ladeAngemeldeten, hatRecht } from "@/lib/berechtigung";
import { RECHT } from "@/lib/constants";
import { ladeEigeneDozentKurseinheiten } from "@/lib/leistung-io";
import { NotenMatrix } from "@/components/noten/noten-matrix";
import { LeererZustand } from "@/components/ui/hinweis";
import { Abschnitt } from "@/components/ui/liste";
import { JetztDranKasten } from "@/components/ui/prozessleiste";
import { notenJetzt } from "@/lib/klarer-weg";
import { HandySeite } from "@/app/meine-daten/handy-seite";

export const metadata = { title: "Noten" };
export const dynamic = "force-dynamic";

/**
 * Die Noten der eigenen Fächer (Recht `NOTEN_ERFASSEN_EIGENE`) — früher der
 * Abschnitt „Meine Noten“ unten auf /dozent, jetzt eine eigene Seite hinter „Noten“ in der Leiste. Erfasst wird mit der
 * gemeinsamen Notenmatrix über `/api/dozent/note` (fach-scoped).
 */
export default async function DozentNotenSeite() {
  const benutzer = await ladeAngemeldeten();
  if (!benutzer || !hatRecht(benutzer, RECHT.EIGENE_TERMINE_LESEN)) redirect("/anmelden");

  const darfNoten = hatRecht(benutzer, RECHT.NOTEN_ERFASSEN_EIGENE);
  const gruppen = darfNoten ? await ladeEigeneDozentKurseinheiten(benutzer.id) : [];

  return (
    <HandySeite ueber={gruppen.length === 1 ? gruppen[0].semesterBezeichnung : undefined} titel="Noten" breite="mittel">
      {!darfNoten ? (
        <LeererZustand icon="abschluss" titel="Keine Notenerfassung">
          Ihr Konto darf keine Noten erfassen. Wenden Sie sich bei Fragen an die Schulleitung.
        </LeererZustand>
      ) : gruppen.length === 0 ? (
        <LeererZustand icon="abschluss" titel="Noch keine Fächer">
          Ihnen ist noch kein Fach mit Unterrichtsabenden zugeordnet. Die Zuordnung nimmt die Verwaltung im Stundenplan
          vor.
        </LeererZustand>
      ) : (
        <>
          <JetztDranKasten
            className="mb-5 rounded-xl bg-card ring-1 ring-hairline"
            dran={notenJetzt({
              faecher: gruppen.flatMap((g) =>
                g.kurseinheiten.map((k) => ({
                  name: k.fach,
                  schueler: k.teilnehmer.length,
                  bewertet: k.teilnehmer.filter((t) => k.leistungen[t.teilnahmeId]?.ergebnis).length,
                })),
              ),
              zeugnisse: null,
            })}
          />
          {gruppen.map((g, i) => (
            <section key={g.semesterId} className={i > 0 ? "mt-7" : ""}>
              {gruppen.length > 1 && <Abschnitt titel={g.semesterBezeichnung} />}
              <NotenMatrix semesterId={g.semesterId} kurseinheiten={g.kurseinheiten} endpunkt="/api/dozent/note" />
            </section>
          ))}
          <p className="mt-3 px-1 text-sm text-ink-2">
            Hörer werden nicht benotet und stehen deshalb nicht in der Liste.
          </p>
        </>
      )}
    </HandySeite>
  );
}
