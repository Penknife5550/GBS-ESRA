import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { hatRecht, ladeAngemeldeten } from "@/lib/berechtigung";
import { RECHT } from "@/lib/constants";
import { datumZeit } from "@/lib/datum";
import { versandStand } from "@/lib/emails-liste";
import { darfEmailsLesen, ladeInfomail } from "@/lib/emails-liste-io";
import { INFOMAIL_PLATZHALTER, dauerText } from "@/lib/infomail";
import { infomailWeg } from "@/lib/klarer-weg";
import { zerlegeVorlage } from "@/lib/mail-vorlagen";
import { Icon } from "@/components/icons";
import { knopf } from "@/components/ui/knopf";
import { Abschnitt, Gruppe, WertZeile, Zeile } from "@/components/ui/liste";
import { Prozessleiste } from "@/components/ui/prozessleiste";
import { Inhalt, Seitenkopf } from "@/components/ui/seitenkopf";
import { StatusPunkt } from "@/components/ui/status-punkt";
import { ErneutSenden, HaeltAktuell } from "./versand-stand";

export const metadata = { title: "Infomail" };
export const dynamic = "force-dynamic";

/** Eine Infomail: was darin stand, an wen sie ging und wer sie bekommen hat. */
export default async function InfomailSeite({ params }: { params: Promise<{ id: string }> }) {
  const benutzer = await ladeAngemeldeten();
  if (!benutzer || !darfEmailsLesen(benutzer)) redirect("/anmelden");
  const mail = await ladeInfomail((await params).id);
  if (!mail) notFound();

  const darfSenden = hatRecht(benutzer, RECHT.MAIL_VERTEILER_SENDEN);
  const { zahlen, stehtStill } = mail;
  const stand = infomailWeg({ ...zahlen, stehtStill, dauer: dauerText(mail.wartendInsgesamt), darfSenden });
  const offen = zahlen.fehler > 0 && zahlen.wartend === 0;

  return (
    <main>
      <Seitenkopf
        zurueck={{ href: "/verwaltung/emails", text: "E-Mails" }}
        titel={mail.betreff}
        untertitel={[datumZeit(mail.erstelltAm), mail.erstelltVon && `${mail.erstelltVon.vorname} ${mail.erstelltVon.nachname}`]
          .filter(Boolean)
          .join(" · ")}
        aktionen={
          darfSenden && (
            <Link href={`/verwaltung/emails/neu?wie=${mail.id}`} className={knopf("sekundaer")}>
              <Icon name="bearbeiten" className="h-4 w-4" />
              Text wiederverwenden
            </Link>
          )
        }
      />
      <Inhalt>
        {zahlen.wartend > 0 && !stehtStill && <HaeltAktuell />}
        <Prozessleiste
          label="Ablauf der Infomail"
          stand={stand}
          aktion={
            darfSenden && (offen || stehtStill) ? (
              <ErneutSenden
                infomailId={mail.id}
                text={stehtStill ? "Weiter senden" : zahlen.fehler === 1 ? "Erneut senden" : `Alle ${zahlen.fehler} erneut senden`}
                unklar={offen && mail.empfaenger.some((e) => e.fehler?.startsWith("Unklar"))}
              />
            ) : undefined
          }
          className="mb-6"
        />

        <div className="grid items-start gap-x-8 gap-y-7 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div className="min-w-0">
            <Abschnitt titel="Nachricht" />
            <Gruppe>
              <WertZeile label="An">{mail.empfaengerText}</WertZeile>
              {mail.antwortAn && <WertZeile label="Antworten an">{mail.antwortAn}</WertZeile>}
              <p className="whitespace-pre-wrap px-4 py-4 text-sm leading-relaxed wrap-break-word">
                {zerlegeVorlage(mail.text).map((teil, i) =>
                  teil.art === "text" ? (
                    <span key={i}>{teil.text}</span>
                  ) : (
                    <mark key={i} className="rounded bg-info-soft px-1 text-ink">
                      {INFOMAIL_PLATZHALTER.find((p) => p.name === teil.name)?.beschreibung ?? teil.name}
                    </mark>
                  ),
                )}
              </p>
            </Gruppe>
            <p className="mt-2 text-sm text-ink-2">
              Den Text mit dem eingesetzten Namen lesen Sie in der Akte der Person unter „E-Mails“.
            </p>
          </div>

          <div className="min-w-0">
            <Abschnitt titel={`Empfänger · ${zahlen.gesamt}`} />
            <Gruppe>
              {mail.empfaenger.map((e) => {
                const zustellung = versandStand(e.status);
                return (
                  <Zeile
                    key={e.id}
                    titel={
                      e.person ? (
                        <Link href={`/verwaltung/personen/${e.person.id}`} className="underline-offset-4 hover:underline">
                          {e.person.nachname}, {e.person.vorname}
                        </Link>
                      ) : (
                        e.empfaenger
                      )
                    }
                    untertitel={e.person ? e.empfaenger : undefined}
                    rechts={<StatusPunkt ton={zustellung.ton}>{zustellung.text}</StatusPunkt>}
                  >
                    {e.fehler && <p className={`mt-0.5 text-sm wrap-break-word ${zustellung.ton === "rot" ? "text-critical" : "text-ink-2"}`}>{e.fehler}</p>}
                  </Zeile>
                );
              })}
            </Gruppe>
            <p className="mt-2 text-sm text-ink-2">
              „Verschickt“ heißt: Der Mailserver hat die E-Mail angenommen. Kommt sie später zurück, landet die Meldung im Postfach der Schule.
            </p>
          </div>
        </div>
      </Inhalt>
    </main>
  );
}
