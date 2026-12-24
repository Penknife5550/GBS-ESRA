import { redirect } from "next/navigation";
import { hatRecht, ladeMitRecht } from "@/lib/berechtigung";
import { ladeAenderungsMail } from "@/lib/abend-aenderung-io";
import { RECHT } from "@/lib/constants";
import { prisma } from "@/lib/db";
import { vorauswahl } from "@/lib/gruppen";
import { ladeAuswahl } from "@/lib/gruppen-io";
import { startText } from "@/lib/infomail";
import { ladeMailKonfiguration } from "@/lib/mail-konfiguration-io";
import { MitteilungErledigt } from "@/components/mitteilung-erledigt";
import { Hinweis } from "@/components/ui/hinweis";
import { Inhalt, Seitenkopf } from "@/components/ui/seitenkopf";
import { InfomailEditor } from "./infomail-editor";

export const metadata = { title: "E-Mail schreiben" };
export const dynamic = "force-dynamic";

/**
 * Eine Infomail schreiben. `?an=` wählt schon aus, von wo man kommt („semester“,
 * „interessenten“, eine Gruppe, „person:<id>“, „semester:<id>“, „auswahl“ für die
 * in der Personenliste Angekreuzten); `?wie=` übernimmt Betreff und Text einer
 * früheren Infomail. `?abend=` bringt den Entwurf zu einem abgesagten oder
 * verlegten Abend mit und nimmt dessen Dozenten dazu.
 */
export default async function InfomailSchreibenSeite({ searchParams }: { searchParams: Promise<{ an?: string; wie?: string; abend?: string }> }) {
  const benutzer = await ladeMitRecht(RECHT.MAIL_VERTEILER_SENDEN);
  if (!benutzer) redirect("/anmelden");

  const { an, wie, abend } = await searchParams;
  const absender = `${benutzer.vorname} ${benutzer.nachname}`;
  const [daten, { smtp }, vorlage, zumAbend] = await Promise.all([
    ladeAuswahl(),
    ladeMailKonfiguration(),
    wie ? prisma.infomail.findUnique({ where: { id: wie }, select: { betreff: true, text: true } }) : null,
    abend ? ladeAenderungsMail(abend, absender, new Date()) : null,
  ]);
  const entwurf = vorlage ?? zumAbend;
  // Auch wer an dem Abend unterrichtet hätte, muss es wissen.
  const vorgewaehlt = [...new Set([...vorauswahl(an, daten), ...(zumAbend?.dozentIds ?? [])])];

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
        {zumAbend && (
          <Hinweis
            ton="info"
            titel="Der Entwurf steht."
            className="mb-6"
            aktion={zumAbend.offen ? <MitteilungErledigt stand={zumAbend.stand} danach="/verwaltung/stundenplan" /> : undefined}
          >
            Bitte lesen, ergänzen und dann senden. Ausgewählt sind alle Teilnehmer des Semesters{zumAbend.dozentIds.length === 0 ? "" : zumAbend.dozentIds.length === 1 ? " und der Dozent dieses Abends" : " und die Dozenten dieses Abends"}.
          </Hinweis>
        )}
        <InfomailEditor
          daten={daten}
          vorgewaehlt={vorgewaehlt}
          ausMerkliste={an === "auswahl"}
          mitteilung={vorlage ? undefined : zumAbend?.stand}
          start={{ betreff: entwurf?.betreff ?? "", text: entwurf?.text ?? startText(absender) }}
          ich={{ vorname: benutzer.vorname, nachname: benutzer.nachname, email: benutzer.email }}
          absender={smtp ? `${smtp.absenderName} <${smtp.absenderAdresse}>` : null}
          antwortStandard={smtp ? smtp.antwortAn ?? smtp.absenderAdresse : null}
          darfGruppen={hatRecht(benutzer, RECHT.PERSON_BEARBEITEN_ALLE)}
        />
      </Inhalt>
    </main>
  );
}
