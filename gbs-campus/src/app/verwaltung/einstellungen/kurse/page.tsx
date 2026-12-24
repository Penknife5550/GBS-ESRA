import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { ladeMitRecht } from "@/lib/berechtigung";
import { RECHT } from "@/lib/constants";
import { gleichnamigeKurse, halbjahrName, lehrjahrName, sortiereKurse } from "@/lib/faecher";
import { Hinweis } from "@/components/ui/hinweis";
import { Abschnitt, Gruppe } from "@/components/ui/liste";
import { Inhalt, Seitenkopf } from "@/components/ui/seitenkopf";
import { KursZeile } from "./kurs-zeile";

export const metadata = { title: "Kurse" };
export const dynamic = "force-dynamic";

/**
 * Einstellungen → Kurse: die Namen der Kurse im festen Raster. Drei Lehrjahre
 * Dogmatik heißen ab Werk alle „Dogmatik“ — im Stundenplan und im Zeugnis sind
 * sie erst zu unterscheiden, wenn die Schulleitung ihnen Namen gibt.
 */
export default async function KurseSeite() {
  const benutzer = await ladeMitRecht(RECHT.KURSE_BEARBEITEN);
  if (!benutzer) redirect("/anmelden");

  const kurse = sortiereKurse(
    await prisma.kurseinheit.findMany({
      where: { aktiv: true },
      select: {
        id: true,
        titel: true,
        jahrgangsjahr: true,
        halbjahr: true,
        sortierung: true,
        fach: { select: { bezeichnung: true } },
      },
    }),
  );
  const doppelt = gleichnamigeKurse(kurse);
  const lehrjahre = [...new Set(kurse.map((k) => k.jahrgangsjahr))];

  return (
    <main>
      <Seitenkopf
        zurueck={{ href: "/verwaltung/einstellungen", text: "Einstellungen" }}
        titel="Kurse"
        untertitel="So heißen die Kurse im Stundenplan, bei den Noten und im Zeugnis. Ein Klick auf die Zeile ändert den Namen."
      />
      <Inhalt breite="lesen">
        {doppelt.size > 0 && (
          <Hinweis ton="wait" titel="Mehrere Kurse heißen gleich." className="mb-6">
            Im Zeugnis lassen sie sich dann nicht auseinanderhalten. Ein Zusatz genügt, etwa „Dogmatik: Lehre von Gott“.
          </Hinweis>
        )}
        {lehrjahre.map((jahr) => (
          <section key={jahr} aria-label={lehrjahrName(jahr)} className="mt-7 first:mt-0">
            <Abschnitt titel={lehrjahrName(jahr)} />
            <Gruppe>
              {kurse
                .filter((k) => k.jahrgangsjahr === jahr)
                .map((k) => (
                  <KursZeile
                    key={k.id}
                    id={k.id}
                    titel={k.titel}
                    fach={k.fach.bezeichnung}
                    halbjahr={halbjahrName(k.halbjahr)}
                    doppelt={doppelt.has(k.titel)}
                  />
                ))}
            </Gruppe>
          </section>
        ))}
      </Inhalt>
    </main>
  );
}
