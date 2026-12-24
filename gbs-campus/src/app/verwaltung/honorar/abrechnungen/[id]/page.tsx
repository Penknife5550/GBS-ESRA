import Link from "next/link";
import { redirect, notFound } from "next/navigation";
import { hatRecht, ladeAngemeldeten } from "@/lib/berechtigung";
import { RECHT } from "@/lib/constants";
import { datum, datumZeit, heuteBerlin } from "@/lib/datum";
import { genehmigungsSperre, gesamtText } from "@/lib/fahrtkosten";
import { dmsAdresse, fibuAdresse } from "@/lib/mail-konfiguration-io";
import { ladeAbrechnung, type AbrechnungDetail } from "@/lib/honorar-abrechnung-io";
import {
  BELEG_ZIEL,
  belegVersandText,
  istBelegVersand,
  nichtEingerichtetText,
  pruefeAbrechnungNachversand,
  stornoRueckfrage,
  type BelegZiel,
} from "@/lib/honorar-korrektur";
import { Prozessleiste } from "@/components/ui/prozessleiste";
import { Inhalt, Seitenkopf } from "@/components/ui/seitenkopf";
import { honorarWeg } from "@/lib/klarer-weg";
import { Abschnitt } from "@/components/ui/liste";
import { StatusPunkt } from "@/components/ui/status-punkt";
import { Hinweis } from "@/components/ui/hinweis";
import { knopf } from "@/components/ui/knopf";
import { MeldungsBox } from "@/components/ui/meldung";
import { FahrtenListe, GesamtZeile, PostenListe } from "@/components/honorar-posten";
import { AbrechnungStatusPunkt } from "../../abrechnungs-status";
import { BelegNachsendenKnopf } from "../../beleg-nachsenden-knopf";
import { Entscheiden } from "./entscheiden";
import { AuszahlenForm } from "./auszahlen-form";
import { StornierenKnopf } from "./stornieren-knopf";

export const metadata = { title: "Honorar-Abrechnung" };
export const dynamic = "force-dynamic";

/** Zeile der Verlaufsliste: Beschriftung oben, Wert darunter (wie die Kontaktangaben der Akte). */
const EINTRAG = "px-4 py-2.5";
const BESCHRIFTUNG = "text-sm text-ink-2";
const WERT = "text-sm text-ink";

/**
 * Ein Honorar-Antrag aus Sicht der Schule: was beantragt ist, mit allen Belegen,
 * und darüber die eine Entscheidung, die ansteht. Die IBAN steht hier nicht; sie
 * geht nur mit dem Zahlungsbeleg an die Finanzbuchhaltung.
 */
export default async function AbrechnungDetailSeite({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ freigabe?: string }>;
}) {
  const benutzer = await ladeAngemeldeten();
  const recht = {
    genehmigen: hatRecht(benutzer, RECHT.HONORAR_GENEHMIGEN),
    abrechnen: hatRecht(benutzer, RECHT.HONORAR_ABRECHNEN),
  };
  if (!benutzer || !(recht.genehmigen || recht.abrechnen)) redirect("/anmelden");

  const { id } = await params;
  const sp = await searchParams;
  const [a, fibu, dms] = await Promise.all([ladeAbrechnung(id), fibuAdresse(), dmsAdresse()]);
  if (!a) notFound();

  const sperre = genehmigungsSperre({
    akteurId: benutzer.id,
    darfGenehmigen: recht.genehmigen,
    darfAbrechnen: recht.abrechnen,
    dozentId: a.dozentId,
    erstelltVonId: a.erstelltVonId,
    dozentGenehmigtSonst: a.dozentGenehmigtSonst,
  });
  const darfNachsenden = recht.genehmigen || (recht.abrechnen && hatRecht(benutzer, RECHT.BANKVERBINDUNG_LESEN));

  // Ausgang des Versands an die FiBu (?freigabe=…, gesetzt beim Genehmigen, dessen
  // Knopf mit dem Statuswechsel aushängt). Nur, solange er zum Stand passt: Nach
  // einem Nachversand ist „nicht zugestellt“ überholt.
  const freigabe = istBelegVersand(sp.freigabe) ? sp.freigabe : null;
  const freigabeText =
    freigabe &&
    a.status === "FREIGEGEBEN" &&
    a.belegNr &&
    (freigabe === "GESENDET") === (a.fibuGesendetAm !== null) &&
    !(freigabe === "KEINE_ADRESSE" && fibu !== null)
      ? belegVersandText(a.belegNr, freigabe, "FIBU")
      : null;

  // Die eine Hauptaktion je Stand steht im Kasten „Jetzt dran“ der Prozessleiste.
  // Überwiesen wird auf Grundlage des Belegs: Fehlt er der Buchhaltung, geht erst der
  // Nachversand. „Als ausgezahlt markieren“ bleibt dann im Verlauf erreichbar.
  const belegFehlt = a.status === "FREIGEGEBEN" && a.fibuGesendetAm === null;
  const nachsenden = (ziel: BelegZiel, haupt = false) => (
    <BelegNachsendenKnopf
      pfad={`/api/honorar/abrechnungen/${a.id}/beleg-senden`}
      rumpf={{ ziel }}
      rueckfrage={`Zahlungsbeleg ${a.belegNr} ${BELEG_ZIEL[ziel].an} senden? Er enthält die IBAN und trägt dieselbe Beleg-Nr.`}
      haupt={haupt}
    />
  );
  const akteHref = hatRecht(benutzer, RECHT.PERSON_LESEN_ALLE) ? `/verwaltung/personen/${a.dozentId}` : null;
  const hauptaktion =
    a.status === "OFFEN" && sperre === null ? (
      <>
        <Entscheiden
          abrechnungId={a.id}
          stand={a.eingereichtAm.toISOString()}
          gesamt={gesamtText(a)}
          dozentName={a.dozentName.split(", ").reverse().join(" ")}
          selbstEingereicht={a.selbstEingereicht}
          fibuEingerichtet={fibu !== null}
          genehmigbar={a.hatBankverbindung}
        />
        {!a.hatBankverbindung && akteHref && (
          <Link href={akteHref} className={knopf("primaer")}>
            Akte öffnen
          </Link>
        )}
      </>
    ) : belegFehlt ? (
      fibu !== null && darfNachsenden ? nachsenden("FIBU", true) : undefined
    ) : a.status === "FREIGEGEBEN" && recht.abrechnen ? (
      <AuszahlenForm abrechnungId={a.id} heute={heuteBerlin()} />
    ) : undefined;
  const stornierbar = recht.abrechnen && (a.status === "ZURUECKGEGEBEN" || (a.status === "OFFEN" && !a.selbstEingereicht));

  return (
    <main>
      <Seitenkopf
        zurueck={{ href: `/verwaltung/honorar/abrechnungen?semester=${a.semesterId}`, text: "Abrechnungen" }}
        titel={a.dozentName}
        status={<AbrechnungStatusPunkt status={a.status} />}
        untertitel={
          <>
            {a.semester} · <span className="font-semibold tabular-nums text-ink">{gesamtText(a)}</span>
          </>
        }
      />
      <Inhalt>
        <Prozessleiste
          label="Weg der Abrechnung"
          stand={honorarWeg({
            status: a.status,
            eingereichtAm: a.eingereichtAm,
            freigegebenAm: a.freigegebenAm,
            ausgezahltAm: a.ausgezahltAm,
            anFibu: a.fibuGesendetAm !== null,
            fibuEingerichtet: fibu !== null,
            hatBankverbindung: a.hatBankverbindung,
            darfGenehmigen: sperre === null,
            genehmiger: a.dozentGenehmigtSonst ? "Verwaltung" : "Schulleitung",
            darfNachsenden,
            selbstEingereicht: a.selbstEingereicht,
            darfAbrechnen: recht.abrechnen,
            akteHref,
          })}
          aktion={hauptaktion}
        />

        {/* Steht in jedem Stand im DOM: Die Live-Region ist so schon da, wenn der
            Text nach dem Statuswechsel kommt (sonst sagen Screenreader ihn oft nicht an). */}
        <MeldungsBox
          meldung={
            freigabeText ? { art: freigabe === "GESENDET" ? "ok" : "warnung", text: `Genehmigt. ${freigabeText}` } : null
          }
          className="mt-4"
        />

        {a.status === "ZURUECKGEGEBEN" && a.rueckgabeGrund && (
          <Hinweis ton="wait" className="mt-5">
            <strong className="font-semibold">Zurückgegeben:</strong> <span className="whitespace-pre-line">{a.rueckgabeGrund}</span>
          </Hinweis>
        )}
        {a.status === "OFFEN" && sperre !== null && benutzer.id === a.dozentId && <Hinweis className="mt-5">{sperre}</Hinweis>}

        <div className="mt-7 grid gap-x-8 gap-y-7 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <div className="min-w-0">
            {/* Vor den Posten: Sie erklärt meist, warum etwas anders ist als sonst. */}
            {a.notiz && (
              <section className="mb-7">
                <Abschnitt titel={a.selbstEingereicht ? "Bemerkung des Dozenten" : "Bemerkung"} />
                <p className="whitespace-pre-line rounded-xl bg-card px-4 py-3 text-sm ring-1 ring-hairline">{a.notiz}</p>
              </section>
            )}
            {a.posten.length > 0 && (
              <section>
                <Abschnitt titel={a.posten.length === 1 ? "1 Einheit" : `${a.posten.length} Einheiten`} />
                <PostenListe posten={a.posten} summe={a.summe} />
              </section>
            )}
            {a.fahrten.length > 0 && (
              <section className={a.posten.length > 0 ? "mt-7" : ""}>
                <Abschnitt titel="Fahrten" />
                <FahrtenListe fahrten={a.fahrten} summeCent={a.fahrtkostenCent} />
              </section>
            )}
            {a.posten.length > 0 && a.fahrten.length > 0 && (
              <div className="mt-4">
                <GesamtZeile summe={a.summe} fahrtkostenCent={a.fahrtkostenCent} />
              </div>
            )}
          </div>

          <section>
            <Abschnitt titel="Verlauf" />
            <dl className="divide-y divide-hairline overflow-hidden rounded-xl bg-card ring-1 ring-hairline">
              <div className={EINTRAG}>
                <dt className={BESCHRIFTUNG}>Eingereicht</dt>
                <dd className={WERT}>
                  {a.erstelltVon ?? "—"} · {datumZeit(a.eingereichtAm)}
                </dd>
              </div>
              {a.zurueckgegebenAm && (
                <div className={EINTRAG}>
                  <dt className={BESCHRIFTUNG}>Zurückgegeben</dt>
                  <dd className={WERT}>
                    {a.zurueckgegebenVon ?? "—"} · {datumZeit(a.zurueckgegebenAm)}
                  </dd>
                </div>
              )}
              <div className={EINTRAG}>
                <dt className={BESCHRIFTUNG}>Genehmigt</dt>
                <dd className={WERT}>{a.freigegebenAm ? `${a.freigegebenVon ?? "—"} · ${datumZeit(a.freigegebenAm)}` : "—"}</dd>
              </div>
              {a.belegNr && (
                <>
                  {/* Fehlt der Beleg vor der Auszahlung, steht das Nachsenden schon oben im Kasten. */}
                  <VersandZeile titel="Finanzbuchhaltung" a={a} ziel="FIBU" eingerichtet={fibu !== null} knopf={darfNachsenden ? (belegFehlt ? "oben" : nachsenden("FIBU")) : null} />
                  <VersandZeile titel="DMS (Archiv)" a={a} ziel="DMS" eingerichtet={dms !== null} knopf={darfNachsenden ? nachsenden("DMS") : null} />
                </>
              )}
              <div className={EINTRAG}>
                <dt className={BESCHRIFTUNG}>Ausgezahlt am</dt>
                <dd className={WERT}>
                  {a.ausgezahltAm ? datum(a.ausgezahltAm) : "—"}
                  {belegFehlt && recht.abrechnen && (
                    <span className="mt-2 block">
                      <AuszahlenForm abrechnungId={a.id} heute={heuteBerlin()} klein />
                    </span>
                  )}
                </dd>
              </div>
              {a.belegNr && (
                <div className={EINTRAG}>
                  <dt className={BESCHRIFTUNG}>Zahlungsbeleg</dt>
                  <dd className={WERT}>
                    <span className="block break-all">{a.belegNr}</span>
                    <a href={`/api/honorar/abrechnungen/${a.id}/beleg`} target="_blank" rel="noopener" className={`mt-2 ${knopf("sekundaer", "klein")}`}>
                      PDF ansehen
                    </a>
                  </dd>
                </div>
              )}
            </dl>
          </section>
        </div>

        {/* Selten und folgenreich: ruhig am Ende statt neben der Hauptaktion. */}
        {stornierbar && (
          <div className="mt-8">
            <StornierenKnopf
              abrechnungId={a.id}
              semesterId={a.semesterId}
              rueckfrage={stornoRueckfrage({
                gesamt: gesamtText(a),
                abende: a.posten.length,
                fahrten: a.fahrten.length,
                belege: a.fahrten.reduce((n, f) => n + f.belege.length, 0),
                selbstEingereicht: a.selbstEingereicht,
              })}
            />
          </div>
        )}
      </Inhalt>
    </main>
  );
}

/** Ob der Beleg angekommen ist, und der Weg, ihn nachzusenden — nur, wenn das auch gehen kann. */
function VersandZeile({
  titel,
  a,
  ziel,
  eingerichtet,
  knopf: aktion,
}: {
  titel: string;
  a: AbrechnungDetail;
  ziel: BelegZiel;
  eingerichtet: boolean;
  /** Der Nachsende-Knopf; „oben“: er steht im Kasten; null: kein Recht dazu. */
  knopf: React.ReactNode | "oben" | null;
}) {
  const am = ziel === "FIBU" ? a.fibuGesendetAm : a.dmsGesendetAm;
  return (
    <div className={EINTRAG}>
      <dt className={BESCHRIFTUNG}>{titel}</dt>
      <dd className={WERT}>
        {/* Das DMS ist nur die Ablage: Fehlt es dort, hält das keine Überweisung auf. */}
        <StatusPunkt ton={am ? "gruen" : ziel === "FIBU" ? "gelb" : "grau"}>{am ? `gesendet ${datumZeit(am)}` : "noch nicht gesendet"}</StatusPunkt>
        {pruefeAbrechnungNachversand(a, ziel) === null &&
          (!eingerichtet ? (
            <span className="mt-1 block text-xs text-ink-2">{nichtEingerichtetText(ziel)}</span>
          ) : aktion === "oben" ? null : (
            aktion ?? <span className="mt-1 block text-xs text-ink-2">Nachsenden erfordert das Recht „Bankverbindung sehen“.</span>
          ))}
      </dd>
    </div>
  );
}
