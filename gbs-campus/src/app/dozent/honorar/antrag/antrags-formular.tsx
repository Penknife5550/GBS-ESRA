"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { sendeAnfrage } from "@/lib/api-client";
import { tagLang } from "@/lib/datum";
import {
  BELEGE_JE_FAHRT_MAX,
  BEMERKUNG_MAX,
  euroCent,
  FAHRTEN_JE_TAG_MAX,
  gesamtText,
  kmBetragCent,
  kmSatzAm,
  kmSatzText,
  leseBetrag,
  leseKm,
  pruefeAntrag,
  STRECKE_MAX,
  type AntragsTag,
  type TagEingabe,
  type VerkehrsmittelZeile,
} from "@/lib/fahrtkosten";
import { euro } from "@/lib/honorar";
import type { AntragsFormular as FormularDaten } from "@/lib/honorar-antrag-io";
import { Icon } from "@/components/icons";
import { Hinweis } from "@/components/ui/hinweis";
import { knopf } from "@/components/ui/knopf";
import { kurzmeldung } from "@/components/ui/kurzmeldung";
import { Abschnitt } from "@/components/ui/liste";
import { MeldungsBox, type Meldung } from "@/components/ui/meldung";
import { KARTE } from "@/app/meine-daten/handy-seite";
import { BelegeFeld, type BelegEintrag } from "./belege-feld";

/** Eine Fahrt, wie sie im Formular steht: Zahlen noch als Text. */
type Fahrt = {
  schluessel: number;
  verkehrsmittelId: string;
  strecke: string;
  km: string;
  betrag: string;
  belege: BelegEintrag[];
  /** Aus „Für alle Abende“ und seitdem nicht angefasst: Eine neue Vorgabe ersetzt sie. */
  ausVorgabe: boolean;
};
type Tag = { dabei: boolean; fahrten: Fahrt[] };
type FahrtFehler = { mittel?: string; km?: string; betrag?: string; beleg?: string };

/** Fahrt aus einem zurückgegebenen Antrag, während die Schule alle Verkehrsmittel abgeschaltet hat. */
const NICHTS_ZUR_WAHL = "Dafür steht gerade kein Verkehrsmittel zur Wahl. Bitte entfernen Sie die Fahrt.";

const FELD = "mt-1 h-11 w-full rounded-lg border bg-card px-3 text-base sm:text-sm lg:h-10";
const feld = (fehler?: string) => `${FELD} ${fehler ? "border-critical" : "border-ink-2"}`;

const zahl = (wert: number, stellen: number) =>
  new Intl.NumberFormat("de-DE", { useGrouping: false, minimumFractionDigits: stellen === 2 ? 2 : 0, maximumFractionDigits: stellen }).format(wert);
/** „Dienstag, 6. Oktober“ aus „2026-10-06“. */
const tagText = (tag: string) => tagLang(new Date(`${tag}T12:00:00Z`));
const kmEingabe = (kmZehntel: number | null | undefined) => (kmZehntel ? zahl(kmZehntel / 10, 1) : "");

/**
 * Der Antrag: Abende ankreuzen, je Abend die Fahrt, Belege anhängen, absenden.
 * Oben lässt sich dieselbe Fahrt auf einmal für alle Abende eintragen, denn die
 * meisten fahren jeden Dienstag gleich. Unten steht laufend die Summe, gerechnet
 * mit denselben Funktionen wie auf dem Server.
 */
export function AntragsFormular({
  semesterId,
  tage,
  verkehrsmittel,
  letzteFahrt,
  antrag,
  genehmiger,
}: Pick<FormularDaten, "tage" | "verkehrsmittel" | "letzteFahrt" | "antrag"> & { semesterId: string; genehmiger: string }) {
  const router = useRouter();
  const naechster = useRef(0);
  const neueFahrt = (werte: Partial<Fahrt> = {}): Fahrt => ({
    schluessel: naechster.current++,
    verkehrsmittelId: verkehrsmittel[0]?.id ?? "",
    strecke: "",
    km: "",
    betrag: "",
    belege: [],
    ausVorgabe: false,
    ...werte,
  });

  const [stand, setStand] = useState<Record<string, Tag>>(() =>
    Object.fromEntries(
      tage.map((t) => {
        const alt = antrag?.tage.find((a) => a.tag === t.tag);
        return [
          t.tag,
          {
            dabei: antrag ? alt !== undefined : true,
            fahrten: (alt?.fahrten ?? []).map((f) =>
              neueFahrt({
                // Inzwischen abgeschaltet: neu wählen lassen, statt still ein anderes zu nehmen.
                verkehrsmittelId: verkehrsmittel.some((v) => v.id === f.verkehrsmittelId) ? f.verkehrsmittelId : "",
                strecke: f.strecke ?? "",
                km: kmEingabe(f.kmZehntel),
                betrag: f.betragCent ? zahl(f.betragCent / 100, 2) : "",
                belege: f.belege.filter((b) => !b.geloescht),
              }),
            ),
          },
        ];
      }),
    ),
  );
  // Vorbelegt mit der Fahrt aus dem letzten Antrag; gilt auch für „Fahrt eintragen“ am einzelnen Abend.
  const [vorgabe, setVorgabe] = useState(() => ({
    verkehrsmittelId: verkehrsmittel.find((v) => v.id === letzteFahrt?.verkehrsmittelId)?.id ?? verkehrsmittel[0]?.id ?? "",
    km: kmEingabe(letzteFahrt?.kmZehntel),
    strecke: letzteFahrt?.strecke ?? "",
  }));
  const [vorgabeFehler, setVorgabeFehler] = useState<string | null>(null);
  const [bemerkung, setBemerkung] = useState(antrag?.bemerkung ?? "");
  const [hochladend, setHochladend] = useState(0);
  const [laeuft, setLaeuft] = useState(false);
  /** Fehler an den Feldern erst nach dem ersten Absenden zeigen. */
  const [gezeigt, setGezeigt] = useState(false);
  const [meldung, setMeldung] = useState<Meldung | null>(null);

  const mittel = (id: string) => verkehrsmittel.find((v) => v.id === id);
  const aendereTag = (tag: string, neu: (alt: Tag) => Tag) => {
    setStand((alles) => ({ ...alles, [tag]: neu(alles[tag]) }));
    // „Bitte den Beleg hochladen“ gilt nicht mehr, sobald etwas geändert ist.
    setMeldung(null);
  };
  const aendereFahrt = (tag: string, schluessel: number, werte: (alt: Fahrt) => Partial<Fahrt>) =>
    aendereTag(tag, (t) => ({
      ...t,
      fahrten: t.fahrten.map((f) => (f.schluessel === schluessel ? { ...f, ausVorgabe: false, ...werte(f) } : f)),
    }));

  // ---- Rechnen ----

  function betragCent(tag: string, f: Fahrt): number | null {
    const v = mittel(f.verkehrsmittelId);
    if (!v) return null;
    if (v.art === "BELEG") {
      const betrag = leseBetrag(f.betrag);
      return "wert" in betrag ? betrag.wert : null;
    }
    const km = leseKm(f.km);
    const satz = kmSatzAm(tag, v.saetze);
    return "wert" in km && satz !== null ? kmBetragCent(km.wert, satz) : null;
  }

  function fehlerVon(tag: string, f: Fahrt): FahrtFehler {
    const v = mittel(f.verkehrsmittelId);
    if (!v) return { mittel: verkehrsmittel.length > 0 ? "Bitte wählen." : NICHTS_ZUR_WAHL };
    if (v.art === "BELEG") {
      const betrag = leseBetrag(f.betrag);
      return {
        betrag: "fehler" in betrag ? betrag.fehler : undefined,
        beleg: f.belege.length === 0 ? "Bitte den Beleg hochladen." : undefined,
      };
    }
    const km = leseKm(f.km);
    return {
      km: "fehler" in km ? km.fehler : undefined,
      mittel: kmSatzAm(tag, v.saetze) === null ? "An diesem Tag galt dafür noch kein Kilometersatz." : undefined,
    };
  }
  const hatFehler = (f: FahrtFehler) => Boolean(f.mittel || f.km || f.betrag || f.beleg);

  /** An diesem Tag steht etwas im Antrag: angekreuzt oder, wo das Honorar schon läuft, eine Fahrt. */
  const zaehlt = (t: AntragsTag) => (t.einheiten.length > 0 ? stand[t.tag].dabei : stand[t.tag].fahrten.length > 0);
  const gewaehlt = tage.filter(zaehlt);
  const einheiten = gewaehlt.flatMap((t) => t.einheiten);
  const summe = einheiten.reduce((n, e) => n + e.betrag, 0);
  const alleFahrten = gewaehlt.flatMap((t) => stand[t.tag].fahrten.map((f) => ({ tag: t.tag, f })));
  const fahrtkostenCent = alleFahrten.reduce((n, { tag, f }) => n + (betragCent(tag, f) ?? 0), 0);
  const unvollstaendig = alleFahrten.filter(({ tag, f }) => hatFehler(fehlerVon(tag, f)));

  // ---- Für alle Abende ----

  const vorgabeMittel = mittel(vorgabe.verkehrsmittelId);
  const moeglich = tage.filter((t) => !t.fahrtSchonBeantragt && (t.einheiten.length === 0 || stand[t.tag].dabei));

  function fuerAlle() {
    if (vorgabeMittel?.art === "KILOMETER") {
      const km = leseKm(vorgabe.km);
      if ("fehler" in km) return setVorgabeFehler(km.fehler);
    }
    setVorgabeFehler(null);
    // Selbst eingetragene Fahrten bleiben, wie sie sind.
    const ziele = moeglich.filter((t) => stand[t.tag].fahrten.every((f) => f.ausVorgabe && f.belege.length === 0 && !f.betrag));
    setStand((alles) => {
      const neu = { ...alles };
      for (const t of ziele) neu[t.tag] = { ...neu[t.tag], fahrten: [neueFahrt({ ...vorgabe, ausVorgabe: true })] };
      return neu;
    });
    kurzmeldung.ok(
      ziele.length === 0
        ? "Überall steht schon eine eigene Fahrt."
        : ziele.length === 1
          ? "Bei einem Abend eingetragen."
          : `Bei ${ziele.length} Abenden eingetragen.`,
    );
  }

  // ---- Absenden ----

  function zeige(tag: string) {
    document.getElementById(`tag-${tag}`)?.scrollIntoView({ block: "center" });
  }

  async function einreichen() {
    setMeldung(null);
    if (unvollstaendig.length > 0) {
      setGezeigt(true);
      const wo = unvollstaendig[0].tag;
      const { mittel: m, km, betrag, beleg } = fehlerVon(wo, unvollstaendig[0].f);
      setMeldung({ art: "fehler", text: `${tagText(wo)}: ${m ?? km ?? betrag ?? beleg}` });
      return zeige(wo);
    }
    const eingabe: TagEingabe[] = gewaehlt.map((t) => ({
      tag: t.tag,
      honorar: t.einheiten.length > 0,
      fahrten: stand[t.tag].fahrten.map((f) => {
        const km = leseKm(f.km);
        const betrag = leseBetrag(f.betrag);
        const nachKm = mittel(f.verkehrsmittelId)?.art === "KILOMETER";
        return {
          verkehrsmittelId: f.verkehrsmittelId,
          strecke: f.strecke.trim() || null,
          kmZehntel: nachKm && "wert" in km ? km.wert : null,
          betragCent: !nachKm && "wert" in betrag ? betrag.wert : null,
          belegIds: nachKm ? [] : f.belege.map((b) => b.id),
        };
      }),
    }));
    // Dieselbe Prüfung wie auf dem Server, damit nichts erst nach dem Absenden auffällt.
    const geprueft = pruefeAntrag(eingabe, { tage, verkehrsmittel, belege: alleFahrten.flatMap(({ f }) => f.belege) });
    if (!geprueft.ok) {
      setMeldung({ art: "fehler", text: geprueft.meldung });
      if (geprueft.tag) zeige(geprueft.tag);
      return;
    }

    setLaeuft(true);
    const antwort = await sendeAnfrage<{ antragId: string }>("/api/dozent/honorar/antrag", {
      methode: "POST",
      rumpf: {
        semesterId,
        antragId: antrag?.id ?? null,
        stand: antrag?.stand ?? null,
        tage: eingabe,
        bemerkung: bemerkung.trim() || null,
        erwartet: { summe: geprueft.summe, fahrtkostenCent: geprueft.fahrtkostenCent },
      },
      zeitgrenzeMs: 60_000,
    });
    if (!antwort.ok) {
      setLaeuft(false);
      setMeldung({ art: "fehler", text: antwort.meldung });
      const tag = antwort.details?.[0]?.feld;
      if (tag) zeige(tag);
      return;
    }
    kurzmeldung.ok("Antrag eingereicht.");
    router.push("/dozent/honorar");
    router.refresh();
  }

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (!laeuft && hochladend === 0) void einreichen();
      }}
    >
      {verkehrsmittel.length === 0 ? (
        <Hinweis className="mb-6">
          {alleFahrten.length > 0
            ? "Fahrtkosten lassen sich gerade nicht beantragen: Die Schule bietet zurzeit kein Verkehrsmittel an. Entfernen Sie bitte die Fahrten, das Honorar können Sie dann einreichen."
            : "Fahrtkosten lassen sich gerade nicht beantragen: Die Schule bietet zurzeit kein Verkehrsmittel an."}
        </Hinweis>
      ) : (
        moeglich.length > 1 && (
          <section className="mb-7">
            <Abschnitt titel="Jeden Abend gleich gefahren?" />
            <div className={KARTE}>
              <p className="text-sm text-ink-2">Einmal ausfüllen und bei allen Abenden eintragen. Danach lässt sich jeder Abend einzeln ändern.</p>
              <div className={`mt-3 grid gap-3 ${vorgabeMittel?.art === "KILOMETER" ? "sm:grid-cols-[minmax(0,1fr)_8.5rem_minmax(0,1.2fr)]" : "sm:grid-cols-2"}`}>
                <MittelWahl
                  id="vorgabe-mittel"
                  verkehrsmittel={verkehrsmittel}
                  wert={vorgabe.verkehrsmittelId}
                  onWahl={(verkehrsmittelId) => setVorgabe({ ...vorgabe, verkehrsmittelId })}
                />
                {vorgabeMittel?.art === "KILOMETER" && (
                  <KmFeld id="vorgabe-km" wert={vorgabe.km} fehler={vorgabeFehler ?? undefined} onEingabe={(km) => setVorgabe({ ...vorgabe, km })} />
                )}
                <StreckeFeld id="vorgabe-strecke" wert={vorgabe.strecke} onEingabe={(strecke) => setVorgabe({ ...vorgabe, strecke })} />
              </div>
              {vorgabeFehler && <p className="mt-1.5 text-sm font-medium text-critical">{vorgabeFehler}</p>}
              <button type="button" onClick={fuerAlle} className={`mt-4 ${knopf("sekundaer")}`}>
                Bei allen Abenden eintragen
              </button>
            </div>
          </section>
        )
      )}

      <Abschnitt titel="Ihre Abende" />
      <ul className="grid gap-3">
        {tage.map((t) => {
          const { dabei, fahrten } = stand[t.tag];
          const nurFahrt = t.einheiten.length === 0;
          const datumText = tagText(t.tag);
          return (
            <li key={t.tag} id={`tag-${t.tag}`} className={`${KARTE} scroll-mt-4`}>
              <div className="flex items-start gap-3">
                {!nurFahrt && (
                  <input
                    id={`dabei-${t.tag}`}
                    type="checkbox"
                    checked={dabei}
                    onChange={(e) => {
                      // Vor dem Zustandswechsel lesen: React führt die Funktion später aus.
                      const an = e.target.checked;
                      aendereTag(t.tag, (alt) => ({ ...alt, dabei: an }));
                    }}
                    className="mt-0.5 h-5 w-5 shrink-0 accent-action"
                  />
                )}
                <label htmlFor={nurFahrt ? undefined : `dabei-${t.tag}`} className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-ink">{datumText}</span>
                  <span className="block text-sm text-ink-2">
                    {nurFahrt ? "Honorar schon beantragt" : t.einheiten.map((e) => e.fach ?? "Ohne Fach").join(", ")}
                  </span>
                </label>
                {!nurFahrt && (
                  <span className={`shrink-0 text-sm tabular-nums ${dabei ? "text-ink" : "text-ink-2 line-through"}`}>
                    {euro(t.einheiten.reduce((n, e) => n + e.betrag, 0))}
                  </span>
                )}
              </div>

              {(nurFahrt || dabei) &&
                (t.fahrtSchonBeantragt ? (
                  <p className="mt-3 border-t border-hairline pt-3 text-sm text-ink-2">Fahrtkosten für diesen Tag sind schon beantragt.</p>
                ) : (
                  // Auch ohne Auswahl: Eine Fahrt, die im Antrag steht, muss sich entfernen lassen.
                  (verkehrsmittel.length > 0 || fahrten.length > 0) && (
                    <div className="mt-3 grid gap-4 border-t border-hairline pt-3">
                      {fahrten.map((f, i) => {
                        const v = mittel(f.verkehrsmittelId);
                        const probleme = gezeigt ? fehlerVon(t.tag, f) : {};
                        const cent = betragCent(t.tag, f);
                        const satz = v?.art === "KILOMETER" ? kmSatzAm(t.tag, v.saetze) : null;
                        const id = `fahrt-${f.schluessel}`;
                        return (
                          <fieldset key={f.schluessel} className={i > 0 ? "border-t border-dashed border-ink-3/60 pt-4" : ""}>
                            <legend className="sr-only">{`Fahrt ${i + 1} am ${datumText}`}</legend>
                            {verkehrsmittel.length === 0 ? (
                              <p className="text-sm text-ink">
                                {f.strecke && <span className="font-semibold">{`${f.strecke}: `}</span>}
                                {NICHTS_ZUR_WAHL}
                              </p>
                            ) : (
                              <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_8.5rem_minmax(0,1.2fr)]">
                                <MittelWahl
                                  id={`${id}-mittel`}
                                  verkehrsmittel={verkehrsmittel}
                                  wert={f.verkehrsmittelId}
                                  fehler={probleme.mittel}
                                  onWahl={(verkehrsmittelId) => aendereFahrt(t.tag, f.schluessel, () => ({ verkehrsmittelId }))}
                                />
                                {v?.art === "BELEG" ? (
                                  <div>
                                    <label htmlFor={`${id}-betrag`} className="text-sm text-ink-2">
                                      Betrag in €
                                    </label>
                                    <input
                                      id={`${id}-betrag`}
                                      inputMode="decimal"
                                      autoComplete="off"
                                      placeholder="12,50"
                                      value={f.betrag}
                                      aria-invalid={probleme.betrag ? true : undefined}
                                      onChange={(e) => {
                                        const betrag = e.target.value;
                                        aendereFahrt(t.tag, f.schluessel, () => ({ betrag }));
                                      }}
                                      className={`${feld(probleme.betrag)} tabular-nums`}
                                    />
                                  </div>
                                ) : (
                                  <KmFeld
                                    id={`${id}-km`}
                                    wert={f.km}
                                    fehler={probleme.km}
                                    onEingabe={(km) => aendereFahrt(t.tag, f.schluessel, () => ({ km }))}
                                  />
                                )}
                                <StreckeFeld
                                  id={`${id}-strecke`}
                                  wert={f.strecke}
                                  onEingabe={(strecke) => aendereFahrt(t.tag, f.schluessel, () => ({ strecke }))}
                                />
                              </div>
                            )}
                            {verkehrsmittel.length > 0 && (probleme.mittel ?? probleme.km ?? probleme.betrag) && (
                              <p className="mt-1.5 text-sm font-medium text-critical">{probleme.mittel ?? probleme.km ?? probleme.betrag}</p>
                            )}
                            {v?.art === "BELEG" && (
                              <div className="mt-3">
                                <BelegeFeld
                                  belege={f.belege}
                                  platz={BELEGE_JE_FAHRT_MAX - f.belege.length}
                                  beschriftung={`${v.bezeichnung} am ${datumText}`}
                                  fehlt={Boolean(probleme.beleg)}
                                  onHinzu={(b) => aendereFahrt(t.tag, f.schluessel, (alt) => ({ belege: [...alt.belege, b] }))}
                                  onWeg={(weg) => aendereFahrt(t.tag, f.schluessel, (alt) => ({ belege: alt.belege.filter((b) => b.id !== weg) }))}
                                  onLaeuft={(an) => setHochladend((n) => n + (an ? 1 : -1))}
                                />
                              </div>
                            )}
                            <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                              <p className="text-sm text-ink-2" aria-live="polite">
                                {cent !== null && (
                                  <>
                                    {satz !== null && `${kmSatzText(satz)} · `}
                                    <span className="font-semibold tabular-nums text-ink">{euroCent(cent)}</span>
                                  </>
                                )}
                              </p>
                              <button
                                type="button"
                                onClick={() => aendereTag(t.tag, (alt) => ({ ...alt, fahrten: alt.fahrten.filter((x) => x.schluessel !== f.schluessel) }))}
                                className={knopf("leise", "klein")}
                              >
                                Fahrt entfernen
                                <span className="sr-only">{` (${datumText})`}</span>
                              </button>
                            </div>
                          </fieldset>
                        );
                      })}
                      {verkehrsmittel.length > 0 && fahrten.length < FAHRTEN_JE_TAG_MAX && (
                        <button
                          type="button"
                          onClick={() =>
                            aendereTag(t.tag, (alt) => ({
                              ...alt,
                              fahrten: [...alt.fahrten, neueFahrt(alt.fahrten.length === 0 ? vorgabe : {})],
                            }))
                          }
                          className={`justify-self-start ${knopf(fahrten.length === 0 ? "sekundaer" : "leise", "klein")}`}
                        >
                          <Icon name="plus" className="h-4 w-4" />
                          {fahrten.length === 0 ? "Fahrt eintragen" : "Weitere Fahrt"}
                          <span className="sr-only">{` (${datumText})`}</span>
                        </button>
                      )}
                    </div>
                  )
                ))}
            </li>
          );
        })}
      </ul>

      <section className="mt-7">
        <Abschnitt titel="Bemerkung" />
        <label htmlFor="bemerkung" className="sr-only">
          Bemerkung für die Schulleitung (freiwillig)
        </label>
        <textarea
          id="bemerkung"
          rows={2}
          maxLength={BEMERKUNG_MAX}
          value={bemerkung}
          onChange={(e) => setBemerkung(e.target.value)}
          placeholder="Freiwillig, z. B. warum ein Abend weiter war als sonst"
          className="w-full rounded-lg border border-ink-2 bg-card px-3.5 py-2.5 text-base sm:text-sm"
        />
      </section>

      <section className={`mt-7 ${KARTE}`} aria-label="Zusammen">
        <dl className="grid gap-1.5 text-sm">
          <div className="flex justify-between gap-4">
            <dt className="text-ink-2">{`Honorar für ${einheiten.length === 1 ? "1 Einheit" : `${einheiten.length} Einheiten`}`}</dt>
            <dd className="tabular-nums">{euro(summe)}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-ink-2">{`Fahrtkosten für ${alleFahrten.length === 1 ? "1 Fahrt" : `${alleFahrten.length} Fahrten`}`}</dt>
            <dd className="tabular-nums">{euroCent(fahrtkostenCent)}</dd>
          </div>
          <div className="mt-1 flex items-baseline justify-between gap-4 border-t border-hairline pt-2.5 font-semibold">
            <dt>Zusammen</dt>
            <dd className="text-xl tabular-nums">{gesamtText({ summe, fahrtkostenCent })}</dd>
          </div>
        </dl>
        <MeldungsBox meldung={meldung} className="mt-4" />
        <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center">
          <button type="submit" disabled={laeuft || hochladend > 0 || gewaehlt.length === 0} className={`${knopf("primaer")} max-sm:w-full`}>
            {laeuft ? "Wird eingereicht …" : hochladend > 0 ? "Beleg wird hochgeladen …" : antrag ? "Geändert einreichen" : "Antrag einreichen"}
          </button>
          <p className="text-sm text-ink-2">Danach prüft die {genehmiger}. Genehmigt geht alles automatisch an die Finanzbuchhaltung.</p>
        </div>
      </section>
    </form>
  );
}

function MittelWahl({
  id,
  verkehrsmittel,
  wert,
  fehler,
  onWahl,
}: {
  id: string;
  verkehrsmittel: VerkehrsmittelZeile[];
  wert: string;
  fehler?: string;
  onWahl: (id: string) => void;
}) {
  return (
    <div>
      <label htmlFor={id} className="text-sm text-ink-2">
        Verkehrsmittel
      </label>
      <select id={id} value={wert} onChange={(e) => onWahl(e.target.value)} aria-invalid={fehler ? true : undefined} className={feld(fehler)}>
        {wert === "" && <option value="">Bitte wählen</option>}
        {verkehrsmittel.map((v) => (
          <option key={v.id} value={v.id}>
            {v.bezeichnung}
          </option>
        ))}
      </select>
    </div>
  );
}

function KmFeld({ id, wert, fehler, onEingabe }: { id: string; wert: string; fehler?: string; onEingabe: (wert: string) => void }) {
  return (
    <div>
      <label htmlFor={id} className="text-sm text-ink-2">
        km hin und zurück
      </label>
      <input
        id={id}
        inputMode="decimal"
        autoComplete="off"
        placeholder="24"
        value={wert}
        aria-invalid={fehler ? true : undefined}
        onChange={(e) => onEingabe(e.target.value)}
        className={`${feld(fehler)} tabular-nums`}
      />
    </div>
  );
}

function StreckeFeld({ id, wert, onEingabe }: { id: string; wert: string; onEingabe: (wert: string) => void }) {
  return (
    <div>
      <label htmlFor={id} className="text-sm text-ink-2">
        Strecke (freiwillig)
      </label>
      <input
        id={id}
        autoComplete="off"
        maxLength={STRECKE_MAX}
        placeholder="z. B. Herford – Minden und zurück"
        value={wert}
        onChange={(e) => onEingabe(e.target.value)}
        className={feld()}
      />
    </div>
  );
}
