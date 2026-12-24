import Link from "next/link";
import { redirect } from "next/navigation";
import { ladeAngemeldeten, hatRecht } from "@/lib/berechtigung";
import { RECHT } from "@/lib/constants";
import { datum, tagKurz, tagLang } from "@/lib/datum";
import { gesamtText } from "@/lib/fahrtkosten";
import { euro } from "@/lib/honorar";
import { ladeMeinHonorar, type MeinAntrag, type OffenesHonorar } from "@/lib/honorar-antrag-io";
import { meinHonorarJetzt, meinHonorarWeg } from "@/lib/klarer-weg";
import { FahrtenListe, GesamtZeile, PostenListe } from "@/components/honorar-posten";
import { AbrechnungStatusBadge } from "@/components/ui/badges";
import { Hinweis, LeererZustand } from "@/components/ui/hinweis";
import { knopf } from "@/components/ui/knopf";
import { Abschnitt, Gruppe } from "@/components/ui/liste";
import { JetztDranKasten, Prozessleiste } from "@/components/ui/prozessleiste";
import { HandySeite, KARTE } from "@/app/meine-daten/handy-seite";
import { ZurueckziehenKnopf } from "./zurueckziehen-knopf";

export const metadata = { title: "Mein Honorar" };
export const dynamic = "force-dynamic";

/**
 * „Mein Honorar“: was der Dozent noch beantragen kann, wo seine Anträge stehen und
 * was ausgezahlt ist. Beantragt wird auf `/dozent/honorar/antrag`.
 */
export default async function MeinHonorarSeite() {
  const benutzer = await ladeAngemeldeten();
  if (!benutzer || !hatRecht(benutzer, RECHT.HONORAR_BEANTRAGEN_EIGENE)) redirect("/anmelden");

  const { hatBankverbindung, offen, ungeklaert, antraege } = await ladeMeinHonorar(benutzer.id);
  const mitOffenen = offen.filter((s) => s.einheiten.length > 0);
  const summe = (s: OffenesHonorar) => s.einheiten.reduce((n, e) => n + e.betrag, 0);
  const mit = (...status: MeinAntrag["status"][]) => antraege.filter((a) => status.includes(a.status));
  const zusammen = (liste: MeinAntrag[]) =>
    gesamtText({ summe: liste.reduce((n, a) => n + a.summe, 0), fahrtkostenCent: liste.reduce((n, a) => n + a.fahrtkostenCent, 0) });
  // Schulleitung, die selbst unterrichtet: Ihren Antrag genehmigt ersatzweise die Verwaltung.
  const genehmiger = hatRecht(benutzer, RECHT.HONORAR_GENEHMIGEN) ? "Verwaltung" : "Schulleitung";

  const dran = meinHonorarJetzt({
    hatBankverbindung,
    zurueckgegeben: mit("ZURUECKGEGEBEN").filter((a) => a.selbst),
    offen: mitOffenen.map((s) => ({ semesterId: s.semesterId, semester: s.semester, einheiten: s.einheiten.length, betrag: euro(summe(s)) })),
    wartend: mit("OFFEN").length,
    genehmiger,
    genehmigt: mit("FREIGEGEBEN").length,
    hatAntraege: antraege.length > 0,
  });

  const laufende = mit("OFFEN", "ZURUECKGEGEBEN", "FREIGEGEBEN");
  const ausgezahlte = mit("AUSGEZAHLT");
  const nachreichbar = offen.filter((s) => s.einheiten.length === 0 && s.fahrtNachreichbar > 0);

  return (
    <HandySeite titel="Mein Honorar" breite="mittel">
      <JetztDranKasten dran={dran} />

      {(mitOffenen.length > 0 || antraege.length > 0) && (
        <dl className="mt-4 grid grid-cols-2 gap-px overflow-hidden rounded-xl bg-hairline ring-1 ring-hairline sm:grid-cols-4">
          <Zahl titel="Noch nicht beantragt" wert={euro(mitOffenen.reduce((n, s) => n + summe(s), 0))} />
          <Zahl titel="Wartet auf Genehmigung" wert={zusammen(mit("OFFEN"))} />
          <Zahl titel="Wird überwiesen" wert={zusammen(mit("FREIGEGEBEN"))} />
          <Zahl titel="Ausgezahlt" wert={zusammen(ausgezahlte)} />
        </dl>
      )}

      {ungeklaert.length > 0 && (
        <Hinweis ton="wait" className="mt-5">
          {`Für ${new Intl.ListFormat("de").format(ungeklaert.map((t) => tagLang(t)))} hatten Sie Ihren Ausfall gemeldet. Honorar gibt es dafür erst, wenn die Schule geklärt hat, wer unterrichtet hat. Waren Sie doch da, sagen Sie dort bitte Bescheid.`}
        </Hinweis>
      )}

      {mitOffenen.length === 0 && antraege.length === 0 && (
        <div className="mt-5">
          <LeererZustand icon="honorar" titel="Noch kein gehaltener Abend">
            Sobald Sie einen Abend gehalten haben, können Sie hier Honorar und Fahrtkosten beantragen.
          </LeererZustand>
        </div>
      )}

      {mitOffenen.map((s) => (
        <section key={s.semesterId} className="mt-7">
          <Abschnitt
            titel={mitOffenen.length > 1 ? `Noch nicht beantragt · ${s.semester}` : "Noch nicht beantragt"}
            aktion={hatBankverbindung ? <Link href={`/dozent/honorar/antrag?semester=${s.semesterId}`}>Beantragen</Link> : undefined}
          />
          <Gruppe>
            {s.einheiten.map((e) => (
              <div key={e.terminId} className="flex min-h-11 items-center gap-3 px-4 py-2.5 text-sm sm:gap-4">
                <span className="w-20 shrink-0 tabular-nums text-ink-2 sm:w-24">{tagKurz(e.beginn)}</span>
                <span className="min-w-0 flex-1">{e.fach ?? "Ohne Fach"}</span>
                <span className="shrink-0 tabular-nums">{euro(e.betrag)}</span>
              </div>
            ))}
          </Gruppe>
        </section>
      ))}

      {hatBankverbindung &&
        nachreichbar.map((s) => (
          <Hinweis
            key={s.semesterId}
            className="mt-5"
            aktion={
              <Link href={`/dozent/honorar/antrag?semester=${s.semesterId}`} className={knopf("sekundaer", "klein")}>
                Nachreichen
              </Link>
            }
          >
            {`${s.semester}: Für ${s.fahrtNachreichbar === 1 ? "einen Abend sind" : `${s.fahrtNachreichbar} Abende sind`} noch keine Fahrtkosten beantragt.`}
          </Hinweis>
        ))}

      {laufende.length > 0 && (
        <section className="mt-7">
          <Abschnitt titel="Laufende Anträge" />
          <div className="grid gap-5">
            {laufende.map((a) => (
              <LaufenderAntrag key={a.id} a={a} hatBankverbindung={hatBankverbindung} genehmiger={genehmiger} />
            ))}
          </div>
        </section>
      )}

      {ausgezahlte.length > 0 && (
        <section className="mt-7">
          <Abschnitt titel="Ausgezahlt" />
          <Gruppe>
            {ausgezahlte.map((a) => (
              <details key={a.id} className="group">
                <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 px-4 py-2.5 hover:bg-surface [&::-webkit-details-marker]:hidden">
                  <span className="min-w-0 flex-1 text-sm">
                    <span className="font-semibold">{a.semester}</span>
                    <span className="block text-ink-2">{a.ausgezahltAm ? `überwiesen am ${datum(a.ausgezahltAm)}` : ""}</span>
                  </span>
                  <span className="shrink-0 text-sm font-semibold tabular-nums">{gesamtText(a)}</span>
                  <span className="shrink-0 text-sm text-ink underline underline-offset-2">
                    <span className="group-open:hidden">Ansehen</span>
                    <span className="hidden group-open:inline">Zuklappen</span>
                  </span>
                </summary>
                <div className="bg-surface px-4 py-4">
                  <Inhalte a={a} />
                  <div className="mt-4">
                    <BelegLink id={a.id} />
                  </div>
                </div>
              </details>
            ))}
          </Gruppe>
        </section>
      )}
    </HandySeite>
  );
}

function Zahl({ titel, wert }: { titel: string; wert: string }) {
  return (
    <div className="bg-card px-4 py-3">
      <dt className="text-sm text-ink-2">{titel}</dt>
      <dd className="mt-0.5 text-lg font-semibold tabular-nums text-ink">{wert}</dd>
    </div>
  );
}

function Inhalte({ a }: { a: MeinAntrag }) {
  return (
    <div className="grid gap-4">
      {a.posten.length > 0 && <PostenListe posten={a.posten} summe={a.summe} />}
      {a.fahrten.length > 0 && <FahrtenListe fahrten={a.fahrten} summeCent={a.fahrtkostenCent} />}
      {a.posten.length > 0 && a.fahrten.length > 0 && <GesamtZeile summe={a.summe} fahrtkostenCent={a.fahrtkostenCent} />}
      {a.bemerkung && (
        <p className="text-sm">
          <span className="text-ink-2">{a.selbst ? "Ihre Bemerkung: " : "Bemerkung: "}</span>
          <span className="whitespace-pre-line">{a.bemerkung}</span>
        </p>
      )}
    </div>
  );
}

function BelegLink({ id }: { id: string }) {
  return (
    <a href={`/api/honorar/abrechnungen/${id}/beleg`} target="_blank" rel="noopener" className={knopf("sekundaer", "klein")}>
      Beleg als PDF
    </a>
  );
}

function LaufenderAntrag({ a, hatBankverbindung, genehmiger }: { a: MeinAntrag; hatBankverbindung: boolean; genehmiger: string }) {
  const aenderbar = a.selbst && (a.status === "OFFEN" || a.status === "ZURUECKGEGEBEN");
  const zurueck = a.status === "ZURUECKGEGEBEN";
  return (
    <article className={KARTE} aria-labelledby={`antrag-${a.id}`}>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
        <div className="min-w-0">
          <h3 id={`antrag-${a.id}`} className="text-base font-semibold text-ink">
            {a.semester}
          </h3>
          <p className="text-sm text-ink-2">
            {`${a.selbst ? "Eingereicht" : "Von der Verwaltung angelegt"} am ${datum(a.eingereichtAm)}`}
            {a.posten.length > 0 && ` · ${a.posten.length === 1 ? "1 Einheit" : `${a.posten.length} Einheiten`}`}
            {a.fahrten.length > 0 && ` · ${a.fahrten.length === 1 ? "1 Fahrt" : `${a.fahrten.length} Fahrten`}`}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <AbrechnungStatusBadge status={a.status} />
          <span className="text-lg font-semibold tabular-nums">{gesamtText(a)}</span>
        </div>
      </div>

      {zurueck && a.rueckgabeGrund && (
        <Hinweis ton="wait" className="mt-4">
          <strong className="font-semibold">Das soll geändert werden:</strong> <span className="whitespace-pre-line">{a.rueckgabeGrund}</span>
        </Hinweis>
      )}

      <Prozessleiste
        className="mt-4"
        label={`Stand des Antrags vom ${datum(a.eingereichtAm)}`}
        stand={meinHonorarWeg({ ...a, anFibu: a.fibuGesendetAm !== null, hatBankverbindung, genehmiger })}
        aktion={
          aenderbar && zurueck ? (
            <Link href={`/dozent/honorar/antrag?antrag=${a.id}`} className={knopf("primaer")}>
              Ändern und neu einreichen
            </Link>
          ) : undefined
        }
      />

      <details className="mt-3">
        <summary className="inline-flex min-h-11 cursor-pointer items-center text-sm font-medium text-ink underline underline-offset-2 hover:no-underline lg:min-h-8">
          Was ist beantragt?
        </summary>
        <div className="mt-2">
          <Inhalte a={a} />
        </div>
      </details>

      <div className="mt-2 flex flex-wrap items-center gap-2">
        {a.belegNr && <BelegLink id={a.id} />}
        {aenderbar && !zurueck && (
          <Link href={`/dozent/honorar/antrag?antrag=${a.id}`} className={knopf("sekundaer", "klein")}>
            Ändern
          </Link>
        )}
        {aenderbar && <ZurueckziehenKnopf antragId={a.id} betrag={gesamtText(a)} />}
      </div>
    </article>
  );
}
