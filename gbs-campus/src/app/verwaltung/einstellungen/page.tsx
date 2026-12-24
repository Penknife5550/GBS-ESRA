import { Fragment } from "react";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { hatRecht, ladeAngemeldeten } from "@/lib/berechtigung";
import { RECHT } from "@/lib/constants";
import { gleichnamigeKurse } from "@/lib/faecher";
import { mailversandUebersicht } from "@/lib/mail-einstellungen-io";
import { ladeVerkehrsmittel } from "@/lib/verkehrsmittel-io";
import { ladeAlleVorlagen } from "@/lib/mail-vorlagen-pflege";
import { EINSTELLUNGEN_RECHTE } from "@/lib/navigation";
import { Badge } from "@/components/ui/badges";
import { Inhalt, Seitenkopf } from "@/components/ui/seitenkopf";
import { Abschnitt, Gruppe, Symbol, Zeile } from "@/components/ui/liste";
import { EinstellungsFeld } from "./einstellungs-feld";
import { MailStatusKarte } from "./mailversand/status-karte";

export const metadata = { title: "Einstellungen" };
export const dynamic = "force-dynamic";

const BEREICH_NAME: Record<string, string> = {
  AUTH: "Anmeldung am Portal",
  ANMELDUNG: "Anmeldeformular",
  BEITRAG: "Beitrag",
  BETRIEB: "Betrieb",
  SEMESTER: "Semester",
  FINANZEN: "Finanzen",
};

/**
 * Einstellungen wie in den Systemeinstellungen (Oberflächenplan 09/2026): je
 * Bereich eine Gruppe. Jeder sieht nur, was er ändern darf: Mailtexte, Kurse und
 * Fahrtkosten die Schulleitung, Werte und Mailversand die Administration.
 *
 * Die Werte zeigen in jeder Zeile, was gilt; geändert wird im Blatt. Sie gelten
 * sofort, jede Änderung steht im Protokoll, und die Grenzen prüft der Server.
 */
export default async function EinstellungenSeite() {
  const benutzer = await ladeAngemeldeten();
  if (!benutzer || !EINSTELLUNGEN_RECHTE.some((r) => hatRecht(benutzer, r))) redirect("/anmelden");

  const darfWerte = hatRecht(benutzer, RECHT.SYSTEM_EINSTELLUNGEN);
  const [einstellungen, mailversand, vorlagen, kurse, verkehrsmittel] = await Promise.all([
    darfWerte ? prisma.einstellung.findMany({ orderBy: [{ bereich: "asc" }, { sortierung: "asc" }] }) : [],
    // Den Mailversand sieht nur, wer ihn einrichten darf (E-28).
    hatRecht(benutzer, RECHT.SYSTEM_MAILVERSAND) ? mailversandUebersicht() : null,
    hatRecht(benutzer, RECHT.MAIL_VORLAGEN_BEARBEITEN) ? ladeAlleVorlagen() : null,
    hatRecht(benutzer, RECHT.KURSE_BEARBEITEN)
      ? prisma.kurseinheit.findMany({ where: { aktiv: true }, select: { id: true, titel: true } })
      : null,
    hatRecht(benutzer, RECHT.HONORAR_SATZ_GENEHMIGEN) ? ladeVerkehrsmittel() : null,
  ]);

  const bereiche = [...new Set(einstellungen.map((e) => e.bereich))];
  const angepasst = vorlagen?.filter((v) => v.vorlage.textAngepasst || v.vorlage.empfaengerAngepasst).length ?? 0;
  const aus = vorlagen?.filter((v) => !v.vorlage.aktiv).length ?? 0;
  const gleichnamig = kurse ? gleichnamigeKurse(kurse).size : 0;

  return (
    <main>
      <Seitenkopf titel="Einstellungen" untertitel="Änderungen gelten sofort und stehen im Protokoll." />
      <Inhalt breite="lesen">
        {(vorlagen || mailversand) && <Abschnitt titel="E-Mails" />}
        {vorlagen && (
          <Gruppe>
            <Zeile
              href="/verwaltung/einstellungen/mails"
              symbol={<Symbol icon="senden" ton="blau" />}
              titel="Texte und Empfänger"
              untertitel={
                `${vorlagen.length} automatische Mails` +
                (angepasst > 0 ? ` · ${angepasst} angepasst` : "") +
                (aus > 0 ? ` · ${aus} ausgeschaltet` : "")
              }
            />
          </Gruppe>
        )}
        {mailversand && (
          <div className={vorlagen ? "mt-3" : ""}>
            <MailStatusKarte ansicht={mailversand} variante="einstieg" />
          </div>
        )}
        {kurse && (
          <>
            <Abschnitt titel="Unterricht" />
            <Gruppe>
              <Zeile
                href="/verwaltung/einstellungen/kurse"
                symbol={<Symbol icon="faecher" ton="blau" />}
                titel="Kurse"
                untertitel="Wie sie im Stundenplan und im Zeugnis heißen"
                rechts={gleichnamig > 0 ? <Badge ton="gelb">{gleichnamig === 1 ? "1 Name doppelt" : `${gleichnamig} Namen doppelt`}</Badge> : undefined}
              />
            </Gruppe>
          </>
        )}
        {verkehrsmittel && (
          <>
            <Abschnitt titel="Honorar" />
            <Gruppe>
              <Zeile
                href="/verwaltung/einstellungen/fahrtkosten"
                symbol={<Symbol icon="honorar" ton="blau" />}
                titel="Fahrtkosten"
                untertitel={
                  verkehrsmittel
                    .filter((v) => v.aktiv)
                    .map((v) => v.bezeichnung)
                    .join(", ") || "Noch kein Verkehrsmittel zur Wahl"
                }
              />
              <Zeile
                href="/verwaltung/honorar/saetze"
                symbol={<Symbol icon="honorar" ton="blau" />}
                titel="Honorarsätze"
                untertitel="Was ein Abend kostet, je Zeitraum"
              />
            </Gruppe>
          </>
        )}
        {bereiche.map((bereich) => (
          <Fragment key={bereich}>
            <Abschnitt titel={BEREICH_NAME[bereich] ?? bereich} />
            <Gruppe>
              {einstellungen
                .filter((e) => e.bereich === bereich)
                .map((e) => (
                  <EinstellungsFeld
                    key={e.schluessel}
                    einstellung={{
                      schluessel: e.schluessel,
                      bezeichnung: e.bezeichnung,
                      beschreibung: e.beschreibung,
                      wert: e.wert,
                      minimum: e.minimum,
                      maximum: e.maximum,
                      einheit: e.einheit,
                    }}
                  />
                ))}
            </Gruppe>
          </Fragment>
        ))}
      </Inhalt>
    </main>
  );
}
