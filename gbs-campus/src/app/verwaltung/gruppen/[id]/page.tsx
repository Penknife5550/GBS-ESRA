import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { hatRecht, ladeMitRecht } from "@/lib/berechtigung";
import { RECHT } from "@/lib/constants";
import { bekommtInfomails, kurzInfo } from "@/lib/gruppen";
import { ladeAuswahl } from "@/lib/gruppen-io";
import { initialen } from "@/lib/navigation";
import { Icon } from "@/components/icons";
import { Hinweis, LeererZustand } from "@/components/ui/hinweis";
import { knopf } from "@/components/ui/knopf";
import { Gruppe, Zeile } from "@/components/ui/liste";
import { Inhalt, Seitenkopf } from "@/components/ui/seitenkopf";
import { StatusPunkt } from "@/components/ui/status-punkt";
import { GruppenMenue, MitgliedEntfernen, PersonenHinzufuegen } from "./gruppe-pflegen";

export const metadata = { title: "Gruppe" };
export const dynamic = "force-dynamic";

/**
 * Eine Gruppe: wer darin ist, und die Mail an alle. Für die eigenen auch
 * hinzufügen, entfernen, umbenennen und löschen; „Dieses Semester“ und die
 * anderen berechneten lassen sich nur ansehen — sie ändern sich mit der Akte.
 */
export default async function GruppeSeite({ params }: { params: Promise<{ id: string }> }) {
  const benutzer = await ladeMitRecht(RECHT.PERSON_LESEN_ALLE);
  if (!benutzer) redirect("/anmelden");
  const daten = await ladeAuswahl();
  const { id } = await params;
  const gruppe = daten.gruppen.find((g) => g.schluessel === id);
  if (!gruppe) notFound();

  const darfPflegen = gruppe.eigene && hatRecht(benutzer, RECHT.PERSON_BEARBEITEN_ALLE);
  const darfSenden = hatRecht(benutzer, RECHT.MAIL_VERTEILER_SENDEN);
  const laufendes = daten.semester.find((s) => s.laeuft)?.id ?? null;
  const drin = new Set(gruppe.personIds);
  const mitglieder = daten.personen.filter((p) => drin.has(p.id));
  const anzahl = mitglieder.length === 1 ? "1 Person" : `${mitglieder.length} Personen`;

  return (
    <main>
      <Seitenkopf
        zurueck={{ href: "/verwaltung/gruppen", text: "Gruppen" }}
        titel={gruppe.name}
        untertitel={[anzahl, gruppe.beschreibung].filter(Boolean).join(" · ")}
        aktionen={
          <>
            {darfSenden && mitglieder.length > 0 && (
              <Link href={`/verwaltung/emails/neu?an=${gruppe.schluessel}`} className={knopf("primaer")}>
                <Icon name="senden" className="h-4 w-4" />
                E-Mail an die Gruppe
              </Link>
            )}
            {darfPflegen && mitglieder.length > 0 && <PersonenHinzufuegen gruppe={gruppe} daten={daten} />}
            {darfPflegen && <GruppenMenue gruppe={gruppe} />}
          </>
        }
      />
      <Inhalt breite="mittel">
        {!gruppe.eigene && (
          <Hinweis className="mb-5">
            Diese Gruppe ergibt sich von selbst. Wer dazukommt oder geht, steht hier ohne Ihr Zutun.
          </Hinweis>
        )}
        {mitglieder.length === 0 ? (
          <LeererZustand
            icon="personen"
            titel="Noch niemand in dieser Gruppe"
            aktion={darfPflegen ? <PersonenHinzufuegen gruppe={gruppe} daten={daten} haupt /> : undefined}
          >
            {darfPflegen ? "Suchen Sie die Personen heraus und kreuzen Sie sie an, auch mehrere auf einmal." : null}
          </LeererZustand>
        ) : (
          <Gruppe>
            {mitglieder.map((p) => (
              <Zeile
                key={p.id}
                symbol={
                  <span aria-hidden="true" className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-neutral-soft text-xs font-semibold text-ink-2">
                    {initialen(p.vorname, p.nachname)}
                  </span>
                }
                titel={
                  <Link href={`/verwaltung/personen/${p.id}`} className="underline-offset-4 hover:underline">
                    {p.nachname}, {p.vorname}
                  </Link>
                }
                untertitel={`${kurzInfo(p, laufendes)} · ${p.email}`}
                rechts={
                  <>
                    {!bekommtInfomails(p) && <StatusPunkt ton="grau">keine Infomails</StatusPunkt>}
                    {darfPflegen && <MitgliedEntfernen gruppe={gruppe} person={{ id: p.id, name: `${p.vorname} ${p.nachname}` }} />}
                  </>
                }
              />
            ))}
          </Gruppe>
        )}
      </Inhalt>
    </main>
  );
}
