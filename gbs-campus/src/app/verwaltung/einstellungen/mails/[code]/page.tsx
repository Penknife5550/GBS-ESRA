import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { hatRecht, ladeMitRecht } from "@/lib/berechtigung";
import { RECHT } from "@/lib/constants";
import { datumZeit } from "@/lib/datum";
import { ladeMailKonfiguration } from "@/lib/mail-konfiguration-io";
import { mailDefinition } from "@/lib/mail-vorlagen";
import { ladeLetzteSendungen, ladeVorlageMitStand, type LetzteSendung } from "@/lib/mail-vorlagen-pflege";
import { Badge } from "@/components/ui/badges";
import { Hinweis } from "@/components/ui/hinweis";
import { Abschnitt, Gruppe, Zeile } from "@/components/ui/liste";
import { Inhalt, Seitenkopf } from "@/components/ui/seitenkopf";
import { MailEditor } from "./mail-editor";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ code: string }> }) {
  return { title: mailDefinition((await params).code)?.bezeichnung ?? "E-Mail" };
}

/**
 * Eine automatische Mail: Text, Empfänger, An/Aus, Vorschau und Testmail. Unten
 * steht, wann sie zuletzt rausging — Empfänger nur mit PERSON_LESEN_ALLE.
 */
export default async function MailSeite({ params }: { params: Promise<{ code: string }> }) {
  const benutzer = await ladeMitRecht(RECHT.MAIL_VORLAGEN_BEARBEITEN);
  if (!benutzer) redirect("/anmelden");

  const mail = await ladeVorlageMitStand((await params).code);
  if (!mail) notFound();
  const { def, vorlage } = mail;

  const darfPersonen = hatRecht(benutzer, RECHT.PERSON_LESEN_ALLE);
  const [{ smtp }, sendungen] = await Promise.all([
    ladeMailKonfiguration(),
    darfPersonen ? ladeLetzteSendungen(def.code) : Promise.resolve<LetzteSendung[]>([]),
  ]);

  return (
    <main>
      <Seitenkopf
        zurueck={{ href: `/verwaltung/einstellungen/mails?vorgang=${def.vorgang}`, text: "E-Mails" }}
        titel={def.bezeichnung}
        status={
          !vorlage.aktiv ? (
            <Badge ton="gelb">Ausgeschaltet</Badge>
          ) : vorlage.textAngepasst || vorlage.empfaengerAngepasst ? (
            <Badge ton="blau">Angepasst</Badge>
          ) : (
            <Badge>Standardtext</Badge>
          )
        }
        untertitel={def.anlass}
      />
      <Inhalt>
        {vorlage.anpassungUngueltig && (
          <Hinweis ton="critical" titel="Ihr gespeicherter Text passt nicht mehr zu dieser Mail." className="mb-6">
            Verschickt wird deshalb der Standardtext. Was fehlt, steht unten am Feld — bitte ergänzen und speichern.
          </Hinweis>
        )}
        <MailEditor
          // Nach dem Speichern oder Zurücksetzen kommt ein neuer Stand vom Server.
          key={mail.aktualisiertAm?.toISOString() ?? "standard"}
          code={def.code}
          stand={mail.aktualisiertAm?.toISOString() ?? null}
          start={{
            betreff: mail.entwurf.betreff,
            text: mail.entwurf.text,
            aktiv: vorlage.aktiv,
            rollen: vorlage.rollen,
            kopienAn: vorlage.kopienAn.join(", "),
            antwortAn: vorlage.antwortAn ?? "",
          }}
          absender={smtp ? `${smtp.absenderName} <${smtp.absenderAdresse}>` : null}
          eigeneAdresse={benutzer.email}
          portalAdresse={process.env.APP_URL ?? "http://localhost:3000"}
          zuletztGeaendert={
            mail.aktualisiertAm
              ? `Zuletzt geändert${mail.aktualisiertVon ? ` von ${mail.aktualisiertVon}` : ""} am ${datumZeit(mail.aktualisiertAm)}.`
              : null
          }
        />

        {darfPersonen && (
          <div className="mt-8 grid gap-x-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
            <div className="min-w-0">
              <Abschnitt titel="Zuletzt verschickt" />
              <Gruppe>
                {sendungen.length === 0 && <Zeile untertitel="Diese Mail ging noch nie raus." />}
                {sendungen.map((s) => (
                  <Zeile
                    key={s.id}
                    titel={
                      s.person ? (
                        <Link href={`/verwaltung/personen/${s.person.id}`} className="underline-offset-2 hover:underline">
                          {s.person.name}
                        </Link>
                      ) : (
                        s.empfaenger
                      )
                    }
                    untertitel={datumZeit(s.erstelltAm)}
                    rechts={s.gesendet ? <Badge ton="gruen">Verschickt</Badge> : <Badge ton="rot">Nicht zugestellt</Badge>}
                  />
                ))}
              </Gruppe>
            </div>
          </div>
        )}
      </Inhalt>
    </main>
  );
}
