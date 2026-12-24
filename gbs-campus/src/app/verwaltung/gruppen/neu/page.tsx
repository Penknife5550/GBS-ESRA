import { redirect } from "next/navigation";
import { ladeMitRecht } from "@/lib/berechtigung";
import { RECHT } from "@/lib/constants";
import { ladeAuswahl } from "@/lib/gruppen-io";
import { Inhalt, Seitenkopf } from "@/components/ui/seitenkopf";
import { NeueGruppe } from "./neue-gruppe";

export const metadata = { title: "Neue Gruppe" };
export const dynamic = "force-dynamic";

export default async function NeueGruppeSeite() {
  const benutzer = await ladeMitRecht(RECHT.PERSON_BEARBEITEN_ALLE);
  if (!benutzer) redirect("/anmelden");
  return (
    <main>
      <Seitenkopf
        zurueck={{ href: "/verwaltung/gruppen", text: "Gruppen" }}
        titel="Neue Gruppe"
        untertitel="Name vergeben, Personen ankreuzen, fertig. Beides lässt sich später ändern."
      />
      <Inhalt breite="mittel">
        <NeueGruppe daten={await ladeAuswahl()} />
      </Inhalt>
    </main>
  );
}
