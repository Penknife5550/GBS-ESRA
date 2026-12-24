import { redirect } from "next/navigation";
import { ladeMitRecht } from "@/lib/berechtigung";
import { RECHT } from "@/lib/constants";
import { heuteBerlin } from "@/lib/datum";
import { prisma } from "@/lib/db";
import { kmSatzAm } from "@/lib/fahrtkosten";
import { ladeVerkehrsmittel } from "@/lib/verkehrsmittel-io";
import { Hinweis } from "@/components/ui/hinweis";
import { Abschnitt, Gruppe } from "@/components/ui/liste";
import { Inhalt, Seitenkopf } from "@/components/ui/seitenkopf";
import { VerkehrsmittelNeu, VerkehrsmittelZeileKnopf } from "./verkehrsmittel";

export const metadata = { title: "Fahrtkosten" };
export const dynamic = "force-dynamic";

/**
 * Einstellungen → Fahrtkosten: womit Dozenten fahren können und was sie dafür
 * bekommen. Zwei Arten: Kilometergeld mit einem Satz oder Erstattung nach Beleg.
 */
export default async function FahrtkostenSeite() {
  const benutzer = await ladeMitRecht(RECHT.HONORAR_SATZ_GENEHMIGEN);
  if (!benutzer) redirect("/anmelden");

  const heute = heuteBerlin();
  const semester = await prisma.semester.findFirst({ where: { istAktuell: true }, select: { start: true } });
  const semesterStart = semester?.start.toISOString().slice(0, 10) ?? heute;
  const alle = (await ladeVerkehrsmittel()).map((v) => ({ ...v, aktuell: kmSatzAm(heute, v.saetze) }));
  const aktiv = alle.filter((v) => v.aktiv);
  const aus = alle.filter((v) => !v.aktiv);
  const ohneSatz = aktiv.filter((v) => v.art === "KILOMETER" && v.aktuell === null);

  return (
    <main>
      <Seitenkopf
        zurueck={{ href: "/verwaltung/einstellungen", text: "Einstellungen" }}
        titel="Fahrtkosten"
        untertitel="Diese Verkehrsmittel stehen den Dozenten zur Wahl, wenn sie Honorar beantragen."
        aktionen={<VerkehrsmittelNeu ab={semesterStart < heute ? semesterStart : heute} />}
      />
      <Inhalt breite="lesen">
        {ohneSatz.length > 0 && (
          <Hinweis ton="wait" titel="Hier gilt heute noch kein Satz:" className="mb-6">
            {ohneSatz.map((v) => v.bezeichnung).join(", ")}. Fahrten bis dahin lassen sich damit nicht beantragen.
          </Hinweis>
        )}
        <Abschnitt titel="Zur Wahl" />
        <Gruppe>
          {aktiv.length === 0 ? (
            <p className="px-4 py-4 text-sm text-ink-2">
              Zurzeit steht nichts zur Wahl. Dozenten können dann nur Honorar beantragen, keine Fahrtkosten.
            </p>
          ) : (
            aktiv.map((v) => <VerkehrsmittelZeileKnopf key={v.id} v={v} heute={heute} />)
          )}
        </Gruppe>
        {aus.length > 0 && (
          <>
            <Abschnitt titel="Abgeschaltet" />
            <Gruppe>
              {aus.map((v) => (
                <VerkehrsmittelZeileKnopf key={v.id} v={v} heute={heute} />
              ))}
            </Gruppe>
          </>
        )}
        <p className="mt-4 px-1 text-sm text-ink-2">
          Es gilt der Satz am Tag der Fahrt. Schon eingereichte Anträge ändern sich durch einen neuen Satz nicht.
        </p>
      </Inhalt>
    </main>
  );
}
