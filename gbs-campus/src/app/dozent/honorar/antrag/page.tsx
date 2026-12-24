import Link from "next/link";
import { redirect } from "next/navigation";
import { ladeAngemeldeten, hatRecht } from "@/lib/berechtigung";
import { RECHT } from "@/lib/constants";
import { ladeAntragsFormular } from "@/lib/honorar-antrag-io";
import { Hinweis, LeererZustand } from "@/components/ui/hinweis";
import { knopf } from "@/components/ui/knopf";
import { Inhalt, Seitenkopf } from "@/components/ui/seitenkopf";
import { AntragsFormular } from "./antrags-formular";

export const metadata = { title: "Honorar beantragen" };
export const dynamic = "force-dynamic";

const ZURUECK = { href: "/dozent/honorar", text: "Mein Honorar" };

/** Neuer Antrag (`?semester=`) oder ein bestehender zum Ändern (`?antrag=`). */
export default async function AntragSeite({ searchParams }: { searchParams: Promise<{ semester?: string; antrag?: string }> }) {
  const benutzer = await ladeAngemeldeten();
  if (!benutzer || !hatRecht(benutzer, RECHT.HONORAR_BEANTRAGEN_EIGENE)) redirect("/anmelden");

  const sp = await searchParams;
  const formular = await ladeAntragsFormular({ dozentId: benutzer.id, semesterId: sp.semester, antragId: sp.antrag });
  // Inzwischen genehmigt oder zurückgezogen (alter Link aus einer E-Mail): Der Stand steht auf der Übersicht.
  if (!formular) redirect("/dozent/honorar");
  const { antrag, semester, tage, hatBankverbindung } = formular;
  const nurFahrten = tage.length > 0 && tage.every((t) => t.einheiten.length === 0);
  // Den Antrag der Schulleitung genehmigt ersatzweise die Verwaltung.
  const genehmiger = hatRecht(benutzer, RECHT.HONORAR_GENEHMIGEN) ? "Verwaltung" : "Schulleitung";

  return (
    <main className="min-w-0">
      <Seitenkopf zurueck={ZURUECK} titel={antrag ? "Antrag ändern" : nurFahrten ? "Fahrtkosten nachreichen" : "Honorar beantragen"} untertitel={semester.bezeichnung} />
      <Inhalt breite="mittel" className="pt-4 lg:pt-5">
        {antrag?.status === "ZURUECKGEGEBEN" && antrag.rueckgabeGrund && (
          <Hinweis ton="wait" className="mb-5">
            <strong className="font-semibold">Das soll geändert werden:</strong> <span className="whitespace-pre-line">{antrag.rueckgabeGrund}</span>
          </Hinweis>
        )}
        {!hatBankverbindung ? (
          <LeererZustand
            icon="honorar"
            titel="Zuerst die Bankverbindung"
            aktion={
              <Link href="/meine-daten/ich" className={knopf("primaer")}>
                Zu „Meine Daten“
              </Link>
            }
          >
            Ohne sie kann niemand überweisen. Tragen Sie sie einmal ein, danach können Sie beantragen.
          </LeererZustand>
        ) : tage.length === 0 ? (
          <LeererZustand
            icon="bestaetigt"
            titel="Hier ist alles beantragt"
            aktion={
              <Link href={ZURUECK.href} className={knopf("sekundaer")}>
                Zu „Mein Honorar“
              </Link>
            }
          >
            Für dieses Semester ist kein gehaltener Abend mehr offen.
          </LeererZustand>
        ) : (
          <AntragsFormular
            // Neu eingereicht heißt neue Fassung: Das Formular beginnt von vorn.
            key={antrag?.stand ?? semester.id}
            semesterId={semester.id}
            tage={tage}
            verkehrsmittel={formular.verkehrsmittel}
            letzteFahrt={formular.letzteFahrt}
            antrag={antrag}
            genehmiger={genehmiger}
          />
        )}
      </Inhalt>
    </main>
  );
}
