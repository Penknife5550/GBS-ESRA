import Link from "next/link";
import { redirect } from "next/navigation";
import { hatRecht, ladeMitRecht } from "@/lib/berechtigung";
import { RECHT } from "@/lib/constants";
import { datum } from "@/lib/datum";
import { ladeMailKonfiguration } from "@/lib/mail-konfiguration-io";
import { VORGAENGE, empfaengerText, type VorgangCode } from "@/lib/mail-vorlagen";
import { ladeAlleVorlagen, ladeVersandZahlen, type VersandZahlen, type VorlageMitStand } from "@/lib/mail-vorlagen-pflege";
import { Icon } from "@/components/icons";
import { Badge } from "@/components/ui/badges";
import { Hinweis, LeererZustand } from "@/components/ui/hinweis";
import { knopf } from "@/components/ui/knopf";
import { Abschnitt, Gruppe, Symbol, Zeile } from "@/components/ui/liste";
import { Segment } from "@/components/ui/segment";
import { Inhalt, Seitenkopf } from "@/components/ui/seitenkopf";

export const metadata = { title: "E-Mails" };
export const dynamic = "force-dynamic";

const PFAD = "/verwaltung/einstellungen/mails";

const ZEIGEN = [
  { code: "", text: "Alle" },
  { code: "angepasst", text: "Angepasst" },
  { code: "aus", text: "Ausgeschaltet" },
] as const;
type Zeigen = (typeof ZEIGEN)[number]["code"];

type Filter = { vorgang: VorgangCode | null; zeigen: Zeigen; suche: string };

function leseFilter(roh: { vorgang?: string; zeigen?: string; suche?: string }): Filter {
  return {
    vorgang: VORGAENGE.find((v) => v.code === roh.vorgang)?.code ?? null,
    zeigen: ZEIGEN.find((z) => z.code === roh.zeigen)?.code ?? "",
    suche: roh.suche?.trim().slice(0, 100) ?? "",
  };
}

function adresse(filter: Filter): string {
  const p = new URLSearchParams();
  if (filter.vorgang) p.set("vorgang", filter.vorgang);
  if (filter.zeigen) p.set("zeigen", filter.zeigen);
  if (filter.suche) p.set("suche", filter.suche);
  return p.size > 0 ? `${PFAD}?${p}` : PFAD;
}

const istAngepasst = (v: VorlageMitStand) => v.vorlage.textAngepasst || v.vorlage.empfaengerAngepasst || v.vorlage.anpassungUngueltig;

function passt(v: VorlageMitStand, filter: Filter): boolean {
  if (filter.vorgang && v.def.vorgang !== filter.vorgang) return false;
  if (filter.zeigen === "angepasst" && !istAngepasst(v)) return false;
  if (filter.zeigen === "aus" && v.vorlage.aktiv) return false;
  if (!filter.suche) return true;
  // Auch im Text suchen: „In welcher Mail stand das noch?“
  const heuhaufen = [v.def.bezeichnung, v.def.anlass, v.vorlage.betreff, v.vorlage.text].join("\n").toLowerCase();
  return heuhaufen.includes(filter.suche.toLowerCase());
}

/**
 * Einstellungen → E-Mails: alle automatischen Mails, nach Vorgang geordnet und
 * gefiltert — wie die Mailvorlagen im CREDO HR-Portal. Jede Zeile sagt, wann die
 * Mail rausgeht, an wen und wann zuletzt; geändert und getestet wird auf der
 * Seite dahinter.
 */
export default async function MailsSeite({
  searchParams,
}: {
  searchParams: Promise<{ vorgang?: string; zeigen?: string; suche?: string }>;
}) {
  const benutzer = await ladeMitRecht(RECHT.MAIL_VORLAGEN_BEARBEITEN);
  if (!benutzer) redirect("/anmelden");

  const filter = leseFilter(await searchParams);
  const [vorlagen, zahlen, { smtp }] = await Promise.all([ladeAlleVorlagen(), ladeVersandZahlen(), ladeMailKonfiguration()]);

  // Die Zahlen an jedem Umschalter gelten bei den übrigen Filtern: So führt keiner auf eine leere Liste, ohne es zu sagen.
  const zahl = (anders: Partial<Filter>) => vorlagen.filter((v) => passt(v, { ...filter, ...anders })).length;
  const treffer = vorlagen.filter((v) => passt(v, filter));

  return (
    <main>
      <Seitenkopf
        zurueck={{ href: "/verwaltung/einstellungen", text: "Einstellungen" }}
        titel="E-Mails"
        untertitel="Was das Portal von selbst verschickt. Ein Klick auf die Zeile öffnet Text, Empfänger und Testmail."
        aktionen={
          <form action={PFAD} method="get" role="search" className="relative w-full lg:w-56">
            {filter.vorgang && <input type="hidden" name="vorgang" value={filter.vorgang} />}
            {filter.zeigen && <input type="hidden" name="zeigen" value={filter.zeigen} />}
            <label htmlFor="mail-suche" className="sr-only">
              In Namen und Texten der Mails suchen
            </label>
            <Icon name="suche" className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-2" />
            <input
              id="mail-suche"
              name="suche"
              type="search"
              defaultValue={filter.suche}
              placeholder="Mail suchen"
              autoComplete="off"
              className="h-11 w-full rounded-lg border border-ink-2 bg-card pl-8 pr-3 text-base text-ink placeholder:text-ink-2 sm:text-sm lg:h-10"
            />
          </form>
        }
      >
        <div className="flex flex-col items-start gap-2">
          <Segment
            label="Nach Vorgang filtern"
            eintraege={[
              { text: "Alle Vorgänge", href: adresse({ ...filter, vorgang: null }), aktiv: filter.vorgang === null, zahl: zahl({ vorgang: null }) },
              ...VORGAENGE.map((v) => ({
                text: v.name,
                href: adresse({ ...filter, vorgang: v.code }),
                aktiv: filter.vorgang === v.code,
                zahl: zahl({ vorgang: v.code }),
              })),
            ]}
          />
          <Segment
            label="Nach Stand filtern"
            eintraege={ZEIGEN.map((z) => ({
              text: z.text,
              href: adresse({ ...filter, zeigen: z.code }),
              aktiv: filter.zeigen === z.code,
              zahl: zahl({ zeigen: z.code }),
            }))}
          />
        </div>
      </Seitenkopf>
      <Inhalt breite="mittel">
        {!smtp && (
          <Hinweis
            ton="wait"
            titel="Es ist noch kein E-Mail-Versand eingerichtet."
            className="mb-6"
            aktion={
              hatRecht(benutzer, RECHT.SYSTEM_MAILVERSAND) ? (
                <Link href="/verwaltung/einstellungen/mailversand" className={knopf("sekundaer", "klein")}>
                  Einrichten
                </Link>
              ) : undefined
            }
          >
            Bis dahin geht keine dieser Mails raus. Die Texte können Sie trotzdem schon anpassen.
          </Hinweis>
        )}

        {treffer.length === 0 ? (
          <LeererZustand
            icon="suche"
            titel="Keine Mail passt zu dieser Auswahl"
            aktion={
              <Link href={PFAD} className={knopf("sekundaer")}>
                Alle Mails zeigen
              </Link>
            }
          />
        ) : (
          VORGAENGE.filter((v) => treffer.some((t) => t.def.vorgang === v.code)).map((v) => (
            <section key={v.code} aria-label={v.name} className="mt-7 first:mt-0">
              <Abschnitt titel={v.name} />
              <Gruppe>
                {treffer
                  .filter((t) => t.def.vorgang === v.code)
                  .map((t) => (
                    <MailZeile key={t.def.code} eintrag={t} zahlen={zahlen.get(t.def.code)} />
                  ))}
              </Gruppe>
            </section>
          ))
        )}
      </Inhalt>
    </main>
  );
}

function MailZeile({ eintrag, zahlen }: { eintrag: VorlageMitStand; zahlen: VersandZahlen | undefined }) {
  const { def, vorlage } = eintrag;
  const schule = def.empfaenger.art === "ROLLEN";
  const stand = standBadge(eintrag, zahlen?.fehler ?? 0);
  return (
    <Zeile
      href={`${PFAD}/${def.code}`}
      symbol={<Symbol icon={schule ? "eingang" : "senden"} ton={vorlage.aktiv ? "blau" : "neutral"} />}
      titel={<span className="whitespace-normal">{def.bezeichnung}</span>}
      // Am Handy steht das Etikett unter dem Text, sonst bliebe für ihn zu wenig Breite.
      rechts={stand && <span className="hidden sm:block">{stand}</span>}
    >
      <p className="text-sm text-ink-2">{def.anlass}</p>
      <p className="text-sm text-ink-2">
        {empfaengerText(def, vorlage)}
        {zahlen?.zuletzt ? ` · zuletzt am ${datum(zahlen.zuletzt)}` : " · noch nie verschickt"}
      </p>
      {stand && <p className="mt-1.5 sm:hidden">{stand}</p>}
    </Zeile>
  );
}

/** Höchstens ein Zustand je Zeile — der, um den sich jemand kümmern müsste, zuerst. */
function standBadge(eintrag: VorlageMitStand, fehler: number) {
  if (eintrag.vorlage.anpassungUngueltig) return <Badge ton="rot">Text prüfen</Badge>;
  if (!eintrag.vorlage.aktiv) return <Badge ton="gelb">Ausgeschaltet</Badge>;
  if (fehler > 0) return <Badge ton="rot">{`${fehler}× nicht zugestellt`}</Badge>;
  if (istAngepasst(eintrag)) return <Badge ton="blau">Angepasst</Badge>;
  return null;
}
