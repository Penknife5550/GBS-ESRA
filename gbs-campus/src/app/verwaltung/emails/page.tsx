import Link from "next/link";
import { redirect } from "next/navigation";
import { hatRecht, ladeAngemeldeten } from "@/lib/berechtigung";
import { RECHT } from "@/lib/constants";
import { datumZeit } from "@/lib/datum";
import { prisma } from "@/lib/db";
import {
  VERSAND_ARTEN,
  VERSAND_JE_SEITE,
  VERSAND_STAENDE,
  leseVersandFilter,
  versandAdresse,
  type VersandFilter,
} from "@/lib/emails-liste";
import { INFOMAILS_HOECHSTENS, darfEmailsLesen, ladeInfomails, ladeVersand, type InfomailZeile } from "@/lib/emails-liste-io";
import { verschicktText } from "@/lib/infomail";
import { Icon } from "@/components/icons";
import { VersandZeilen } from "@/components/personen/versand-zeilen";
import { LeererZustand } from "@/components/ui/hinweis";
import { knopf } from "@/components/ui/knopf";
import { Gruppe, Symbol, Zeile } from "@/components/ui/liste";
import { Menue } from "@/components/ui/menue";
import { Segment } from "@/components/ui/segment";
import { Inhalt, Seitenkopf } from "@/components/ui/seitenkopf";
import { StatusPunkt } from "@/components/ui/status-punkt";

export const metadata = { title: "E-Mails" };
export const dynamic = "force-dynamic";

/**
 * E-Mails: links die Infomails, die jemand geschrieben hat, rechts wirklich alles,
 * was das Portal verschickt hat — zum Nachsehen, ob und wann etwas rausging.
 */
export default async function EmailsSeite({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const benutzer = await ladeAngemeldeten();
  if (!benutzer || !darfEmailsLesen(benutzer)) redirect("/anmelden");
  const darfSenden = hatRecht(benutzer, RECHT.MAIL_VERTEILER_SENDEN);

  const roh = await searchParams;
  const alle = roh.ansicht === "alle";
  const filter = leseVersandFilter(roh);
  const [infomails, versendet] = await Promise.all([prisma.infomail.count(), prisma.emailVersand.count()]);

  return (
    <main>
      <Seitenkopf
        titel="E-Mails"
        untertitel="Infomails schreiben und nachsehen, was wann an wen ging."
        aktionen={
          <>
            <form action="/verwaltung/emails" method="get" role="search" className="relative w-full sm:w-64">
              {alle && <input type="hidden" name="ansicht" value="alle" />}
              {alle && filter.art && <input type="hidden" name="art" value={filter.art} />}
              {alle && filter.stand && <input type="hidden" name="stand" value={filter.stand} />}
              {alle && filter.person && <input type="hidden" name="person" value={filter.person} />}
              <label htmlFor="emails-suche" className="sr-only">
                {alle ? "Nach Name, Adresse, Betreff oder Text suchen" : "In Betreff und Text der Infomails suchen"}
              </label>
              <Icon name="suche" className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-2" />
              <input
                key={`${alle}:${filter.suche}`}
                id="emails-suche"
                name="suche"
                type="search"
                defaultValue={filter.suche}
                placeholder={alle ? "Name, Adresse, Betreff" : "Betreff oder Text"}
                autoComplete="off"
                className="h-11 w-full rounded-lg border border-ink-2 bg-card pl-8 pr-3 text-base text-ink placeholder:text-ink-2 sm:text-sm lg:h-10"
              />
            </form>
            {darfSenden && (
              <Link href="/verwaltung/emails/neu" className={knopf("primaer")}>
                <Icon name="senden" className="h-4 w-4" />
                E-Mail schreiben
              </Link>
            )}
          </>
        }
      >
        <Segment
          label="Welche E-Mails"
          eintraege={[
            { text: "Infomails", href: "/verwaltung/emails", aktiv: !alle, zahl: infomails },
            { text: "Alle E-Mails", href: "/verwaltung/emails?ansicht=alle", aktiv: alle, zahl: versendet },
          ]}
        />
      </Seitenkopf>
      <Inhalt breite="mittel">{alle ? <Versand filter={filter} /> : <Infomails suche={filter.suche} darfSenden={darfSenden} />}</Inhalt>
    </main>
  );
}

async function Infomails({ suche, darfSenden }: { suche: string; darfSenden: boolean }) {
  const mails = await ladeInfomails(suche);
  if (mails.length === 0) {
    return (
      <LeererZustand
        icon="senden"
        titel={suche ? `Keine Infomail zu „${suche}“` : "Noch keine Infomail geschrieben"}
        aktion={
          suche ? (
            <Link href="/verwaltung/emails" className={knopf("sekundaer")}>
              Suche aufheben
            </Link>
          ) : undefined
        }
      >
        {!suche && darfSenden ? "Mit „E-Mail schreiben“ erreichen Sie einen Kurs, alle Schüler, Interessenten oder eine eigene Gruppe." : null}
      </LeererZustand>
    );
  }
  return (
    <>
      {suche && <Treffer text={`${mails.length} Treffer für „${suche}“`} aufheben="/verwaltung/emails" />}
      <Gruppe>
        {mails.map((m) => (
          <Zeile
            key={m.id}
            href={`/verwaltung/emails/${m.id}`}
            symbol={<Symbol icon="senden" ton={m.zahlen.fehler > 0 ? "rot" : "blau"} />}
            titel={m.betreff}
            untertitel={`An ${m.empfaengerText}`}
            rechts={<span className="hidden sm:block">{infomailStand(m)}</span>}
          >
            <p className="truncate text-sm text-ink-2">
              {datumZeit(m.erstelltAm)}
              {m.erstelltVon && ` · ${m.erstelltVon.vorname} ${m.erstelltVon.nachname}`}
            </p>
            <p className="mt-1.5 sm:hidden">{infomailStand(m)}</p>
          </Zeile>
        ))}
      </Gruppe>
      {mails.length === INFOMAILS_HOECHSTENS && (
        <p className="mt-3 text-sm text-ink-2">Die neuesten {INFOMAILS_HOECHSTENS}. Ältere finden Sie über die Suche.</p>
      )}
    </>
  );
}

function infomailStand({ zahlen }: InfomailZeile) {
  if (zahlen.wartend > 0) return <StatusPunkt ton="blau">{`${zahlen.gesamt - zahlen.wartend} von ${zahlen.gesamt}`}</StatusPunkt>;
  if (zahlen.fehler > 0) return <StatusPunkt ton="rot">{`${zahlen.fehler} nicht zugestellt`}</StatusPunkt>;
  return <StatusPunkt ton={zahlen.gesendet > 0 ? "gruen" : "grau"}>{verschicktText(zahlen)}</StatusPunkt>;
}

async function Versand({ filter }: { filter: VersandFilter }) {
  const [{ zeilen, anzahl }, person] = await Promise.all([
    ladeVersand(filter),
    filter.person ? prisma.person.findUnique({ where: { id: filter.person }, select: { vorname: true, nachname: true } }) : null,
  ]);
  const mit = (aenderung: Partial<VersandFilter>) => versandAdresse({ ...filter, seite: 1, ...aenderung });
  const gefiltert = Boolean(filter.suche || filter.art || filter.stand || filter.person);
  const seiten = Math.max(1, Math.ceil(anzahl / VERSAND_JE_SEITE));
  const art = VERSAND_ARTEN.find((a) => a.code === filter.art);

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Segment
          label="Nach Zustellung filtern"
          eintraege={VERSAND_STAENDE.map((s) => ({ text: s.text, href: mit({ stand: s.code }), aktiv: filter.stand === s.code }))}
        />
        <Menue
          label="Vorgang wählen"
          ausrichtung="links"
          ausloeserKlasse="inline-flex min-h-11 items-center gap-1 rounded-lg px-3 text-sm font-medium hover:bg-neutral-soft lg:min-h-9"
          ausloeser={
            <>
              Vorgang: {art?.text ?? "alle"}
              <Icon name="aufklappen" className="h-4 w-4" />
            </>
          }
          punkte={[
            { text: "Alle Vorgänge", href: mit({ art: "" }), icon: filter.art ? undefined : "haken" },
            ...VERSAND_ARTEN.map((a) => ({
              text: a.text,
              href: mit({ art: a.code }),
              icon: a.code === filter.art ? ("haken" as const) : undefined,
            })),
          ]}
        />
      </div>

      {gefiltert && (
        <Treffer
          text={[
            anzahl === 1 ? "1 E-Mail" : `${anzahl} E-Mails`,
            person && `an ${person.vorname} ${person.nachname}`,
            filter.suche && `zu „${filter.suche}“`,
          ]
            .filter(Boolean)
            .join(" ")}
          aufheben="/verwaltung/emails?ansicht=alle"
        />
      )}

      {zeilen.length === 0 ? (
        <LeererZustand icon="suche" titel={gefiltert ? "Keine E-Mail passt zu dieser Auswahl" : "Es ist noch keine E-Mail rausgegangen"} />
      ) : (
        <VersandZeilen zeilen={zeilen} mitEmpfaenger />
      )}

      {seiten > 1 && (
        <nav aria-label="Blättern" className="mt-4 flex items-center justify-between gap-3 text-sm">
          {filter.seite > 1 ? (
            <Link href={mit({ seite: filter.seite - 1 })} className={knopf("sekundaer")}>
              Neuere
            </Link>
          ) : (
            <span />
          )}
          <span className="text-ink-2">
            Seite {filter.seite} von {seiten}
          </span>
          {filter.seite < seiten ? (
            <Link href={mit({ seite: filter.seite + 1 })} className={knopf("sekundaer")}>
              Ältere
            </Link>
          ) : (
            <span />
          )}
        </nav>
      )}

      <p className="mt-4 text-sm text-ink-2">
        „Verschickt“ heißt: Der Mailserver hat die E-Mail angenommen. Den Text gibt es bei Infomails. Bei den automatischen E-Mails wird
        er nicht gespeichert, denn darin stehen Anmeldelinks.
      </p>
    </>
  );
}

function Treffer({ text, aufheben }: { text: string; aufheben: string }) {
  return (
    <p className="mb-2 flex flex-wrap items-center gap-x-3 text-sm text-ink-2">
      {text}
      <Link href={aufheben} className="font-medium text-ink underline underline-offset-2 hover:no-underline">
        Filter aufheben
      </Link>
    </p>
  );
}
