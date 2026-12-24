import { redirect } from "next/navigation";
import { hatRecht, ladeMitRecht } from "@/lib/berechtigung";
import { RECHT } from "@/lib/constants";
import { prisma } from "@/lib/db";
import { vorauswahl } from "@/lib/gruppen";
import { ladeAuswahl } from "@/lib/gruppen-io";
import { startText } from "@/lib/infomail";
import { ladeMailKonfiguration } from "@/lib/mail-konfiguration-io";
import { Hinweis } from "@/components/ui/hinweis";
import { Inhalt, Seitenkopf } from "@/components/ui/seitenkopf";
import { InfomailEditor } from "./infomail-editor";

export const metadata = { title: "E-Mail schreiben" };
export const dynamic = "force-dynamic";

/**
 * Eine Infomail schreiben. `?an=` wählt schon aus, von wo man kommt („semester“,
 * „interessenten“, eine Gruppe, „person:<id>“, „semester:<id>“, „auswahl“ für die
 * in der Personenliste Angekreuzten); `?wie=` übernimmt Betreff und Text einer
 * früheren Infomail.
 */
export default async function InfomailSchreibenSeite({ searchParams }: { searchParams: Promise<{ an?: string; wie?: string }> }) {
  const benutzer = await ladeMitRecht(RECHT.MAIL_VERTEILER_SENDEN);
  if (!benutzer) redirect("/anmelden");

  const { an, wie } = await searchParams;
  const [daten, { smtp }, vorlage] = await Promise.all([
    ladeAuswahl(),
    ladeMailKonfiguration(),
    wie ? prisma.infomail.findUnique({ where: { id: wie }, select: { betreff: true, text: true } }) : null,
  ]);
  const absender = `${benutzer.vorname} ${benutzer.nachname}`;

  return (
    <main>
      <Seitenkopf
        zurueck={{ href: "/verwaltung/emails", text: "E-Mails" }}
        titel="E-Mail schreiben"
        untertitel="An einen Kurs, an alle Schüler, an Interessenten oder an eine eigene Gruppe."
      />
      <Inhalt>
        {!smtp && (
          <Hinweis ton="critical" titel="Es ist noch kein E-Mail-Versand eingerichtet." className="mb-6">
            Schreiben können Sie schon, senden erst danach. Einrichten lässt er sich unter Einstellungen → E-Mail-Versand (Administration).
          </Hinweis>
        )}
        <InfomailEditor
          daten={daten}
          vorgewaehlt={vorauswahl(an, daten)}
          ausMerkliste={an === "auswahl"}
          start={{ betreff: vorlage?.betreff ?? "", text: vorlage?.text ?? startText(absender) }}
          ich={{ vorname: benutzer.vorname, nachname: benutzer.nachname, email: benutzer.email }}
          absender={smtp ? `${smtp.absenderName} <${smtp.absenderAdresse}>` : null}
          antwortStandard={smtp ? smtp.antwortAn ?? smtp.absenderAdresse : null}
          darfGruppen={hatRecht(benutzer, RECHT.PERSON_BEARBEITEN_ALLE)}
        />
      </Inhalt>
    </main>
  );
}
