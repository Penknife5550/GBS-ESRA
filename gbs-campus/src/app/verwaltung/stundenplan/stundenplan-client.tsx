"use client";

import { Fragment, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { sendeAnfrage } from "@/lib/api-client";
import { ANWESENHEIT_OPTIONEN } from "@/lib/stundenplan";
import type { AusfallMeldung, OffeneMitteilung } from "@/lib/abend-aenderung";
import { tagLang } from "@/lib/datum";
import { unterrichtJetzt } from "@/lib/klarer-weg";
import { Icon } from "@/components/icons";
import { Blatt } from "@/components/ui/blatt";
import { LeererZustand } from "@/components/ui/hinweis";
import { knopf } from "@/components/ui/knopf";
import { MeldungsBox, type Meldung } from "@/components/ui/meldung";
import { JetztDranKasten } from "@/components/ui/prozessleiste";
import { Inhalt, Seitenkopf } from "@/components/ui/seitenkopf";
import { Menue, type MenuePunkt } from "@/components/ui/menue";
import { StatusPunkt } from "@/components/ui/status-punkt";
import { MitteilungErledigt } from "@/components/mitteilung-erledigt";
import { AbmeldenBlatt, AenderungsBlatt, AnlegenBlatt, EinheitNeuBlatt, Feld, nochNichtGenehmigt, OnlineLinkBlatt, type Vorhaben } from "./abend-blaetter";
import {
  feldKlasse,
  type AbendAnzeige,
  type Dozent,
  type Einheit,
  type Kurseinheit,
  type SemesterRahmen,
  type Teilnehmer,
} from "./typen";

// Die Verwaltung setzt alle vier Zustände; Werte und Klartexte aus stundenplan.ts.
const STATUS_OPTIONEN = [{ wert: "", label: "— nicht erfasst —" }, ...ANWESENHEIT_OPTIONEN];

/**
 * Hinweis an einer abgerechneten Einheit — dieselbe Grenze wie die Termin-Route
 * (`dozentWechselSperre`, 409): Der Dozent lässt sich nicht mehr wechseln und die
 * Einheit nicht löschen; Fach und Thema bleiben frei (honorar-neutral).
 */
function abrechnungsHinweis(status: string): string {
  return nochNichtGenehmigt(status)
    ? "Honorar ist beantragt, aber noch nicht genehmigt: Den Dozenten wechseln oder die Einheit löschen geht erst, wenn der Antrag zurückgezogen oder storniert ist."
    : "In einer genehmigten Abrechnung: Der Dozent lässt sich nicht mehr wechseln, die Einheit nicht löschen.";
}

/**
 * Der Stundenplan: oben „Jetzt dran“, darunter die Liste nach Abenden. Gelesen wird
 * er jede Woche, geändert selten: Die Liste zeigt den Stand, Bearbeiten und die
 * Anwesenheit öffnen sich im Blatt. Eine offene Erfassung trägt ihren Knopf
 * „Erfassen“ direkt in der Zeile.
 *
 * Alle Meldungen der Seite stehen oben in einer Box; Fehler beim Speichern
 * bleiben im Blatt, damit die Eingabe stehen bleibt.
 */
export function StundenplanClient({
  rahmen,
  semesterWahl,
  abende,
  teilnehmer,
  kurseinheiten,
  dozenten,
  anwesenheit,
  darfHonorar,
  mailHref,
  mitteilungen,
  ausfaelle,
  children,
}: {
  rahmen: SemesterRahmen;
  /** Die Semesterwahl im Seitenkopf (Links, serverseitig gezeichnet). */
  semesterWahl: ReactNode;
  abende: AbendAnzeige[];
  teilnehmer: Teilnehmer[];
  kurseinheiten: Kurseinheit[];
  dozenten: Dozent[];
  /** terminId → teilnahmeId → Status. */
  anwesenheit: Record<string, Record<string, string>>;
  /** Ob der Link zur Abrechnung angeboten wird (Recht HONORAR_ABRECHNEN oder HONORAR_GENEHMIGEN). */
  darfHonorar: boolean;
  /** „E-Mail an alle“ dieses Semesters — null ohne Recht oder ohne Teilnehmer. */
  mailHref: string | null;
  /** Absagen und Verlegungen, zu denen die E-Mail an die Teilnehmer noch fehlt. */
  mitteilungen: OffeneMitteilung[];
  /** „Ich falle aus“-Meldungen, über die noch niemand entschieden hat; die kommenden Abende zuerst. */
  ausfaelle: AusfallMeldung[];
  /** Unter der Liste, etwa die Anwesenheit je Teilnehmer. */
  children?: ReactNode;
}) {
  const router = useRouter();
  const [meldung, setMeldung] = useState<Meldung | null>(null);
  const [legtAn, setLegtAn] = useState(false);
  const [vorhaben, setVorhaben] = useState<Vorhaben | null>(null);
  const [neuAm, setNeuAm] = useState<AbendAnzeige | null>(null);
  const [abmeldenAm, setAbmeldenAm] = useState<string | null>(null);
  const [linkOffen, setLinkOffen] = useState(false);
  const [bearbeiten, setBearbeiten] = useState<string | null>(null);
  const [erfassen, setErfassen] = useState<Einheit | null>(null);
  const [entwuerfe, setEntwuerfe] = useState<Record<string, string>>({});
  const [speichert, setSpeichert] = useState(false);
  const [erfassMeldung, setErfassMeldung] = useState<Meldung | null>(null);
  const feldPraefix = useId();

  const einheiten = abende.flatMap((a) => a.einheiten);

  // Die Zeilen der offenen Erfassung: ohne die, die erst später dazukamen.
  const dabei = teilnehmer.filter((p) => !erfassen?.nichtDabei.includes(p.teilnahmeId));

  function oeffneErfassen(e: Einheit) {
    setBearbeiten(null);
    setErfassMeldung(null);
    setEntwuerfe({ ...(anwesenheit[e.id] ?? {}) });
    setErfassen(e);
  }

  // „Erfassen“ auf der Seite „Heute“ führt zu `#termin-<id>`: Dann öffnet sich
  // gleich die Erfassung dieser Einheit — einmal beim Laden, nicht nach jedem
  // Neuladen der Daten wieder.
  const sprungErledigt = useRef(false);
  useEffect(() => {
    if (sprungErledigt.current) return;
    sprungErledigt.current = true;
    const id = window.location.hash.startsWith("#termin-") ? window.location.hash.slice("#termin-".length) : null;
    const ziel = id ? abende.flatMap((a) => a.einheiten).find((e) => e.id === id) : undefined;
    if (!ziel || ziel.abgesagt) return;
    setEntwuerfe({ ...(anwesenheit[ziel.id] ?? {}) });
    setErfassen(ziel);
  }, [abende, anwesenheit]);

  function erledigt(text: string) {
    setMeldung({ art: "ok", text });
    setBearbeiten(null);
    setVorhaben(null);
    setNeuAm(null);
    setLegtAn(false);
    setLinkOffen(false);
    window.scrollTo({ top: 0 });
    router.refresh();
  }

  function plane(art: Vorhaben["art"], abend: AbendAnzeige, nur?: readonly string[]) {
    setBearbeiten(null);
    setMeldung(null);
    setVorhaben({ art, abend, nur });
  }

  /** „Kommt doch“ oder „Hat doch unterrichtet“: Die Meldung gilt nicht mehr. */
  async function kommtDoch(a: AusfallMeldung) {
    setMeldung(null);
    const antwort = await sendeAnfrage("/api/stundenplan/ausfall", { methode: "DELETE", rumpf: { terminIds: a.terminIds } });
    if (!antwort.ok) return setMeldung({ art: "fehler", text: antwort.meldung });
    erledigt(
      a.vorbei
        ? `Festgehalten: ${a.dozentName} hat am ${tagLang(a.beginn)} unterrichtet.`
        : `${a.dozentName} unterrichtet am ${tagLang(a.beginn)} wie geplant.`,
    );
  }

  /** Was sich zu einer Ausfallmeldung entscheiden lässt. */
  function ausfallKnoepfe(a: AusfallMeldung) {
    const abend = abende.find((x) => x.tag === a.tag);
    return (
      <>
        <button type="button" onClick={() => kommtDoch(a)} className={knopf("sekundaer")}>
          {a.vorbei ? "Hat doch unterrichtet" : "Kommt doch"}
        </button>
        <button type="button" onClick={() => setBearbeiten(a.terminIds[0])} className={knopf("sekundaer")}>
          Vertretung eintragen
        </button>
        {abend && (
          <>
            {!a.vorbei && (
              <button type="button" onClick={() => plane("verlegen", abend, a.terminIds)} className={knopf("sekundaer")}>
                Verlegen …
              </button>
            )}
            <button type="button" onClick={() => plane("absagen", abend, a.terminIds)} className={knopf("primaer")}>
              {a.vorbei ? "Ist ausgefallen …" : "Absagen …"}
            </button>
          </>
        )}
      </>
    );
  }

  async function nimmZurueck(abend: AbendAnzeige) {
    setBearbeiten(null);
    setMeldung(null);
    const antwort = await sendeAnfrage("/api/stundenplan/abend", {
      methode: "POST",
      rumpf: { art: "zuruecknehmen", terminIds: abend.einheiten.filter((e) => e.abgesagt).map((e) => e.id) },
    });
    if (!antwort.ok) return setMeldung({ art: "fehler", text: antwort.meldung });
    erledigt(`Der Abend am ${abend.titel} findet wieder statt.${mailHref ? "" : " Wurde die Absage schon verschickt, sagen Sie bitte noch einmal Bescheid."}`);
  }

  /** Was sich an einem Abend tun lässt; Seltenes liegt hinter „…“. */
  function punkte(abend: AbendAnzeige): MenuePunkt[] {
    const offen = abend.einheiten.some((e) => !e.abgesagt);
    const ausgefallen = abend.einheiten.some((e) => e.abgesagt);
    return [
      ...(ausgefallen
        ? [
            { text: "Nachholen …", icon: "kalender-plus" as const, aktion: () => plane("nachholen", abend) },
            { text: "Findet doch statt", icon: "zurueck" as const, aktion: () => nimmZurueck(abend) },
          ]
        : []),
      ...(offen
        ? [
            { text: "Verlegen …", icon: "wechseln" as const, aktion: () => plane("verlegen", abend), trenner: ausgefallen },
            { text: "Absagen …", icon: "schliessen" as const, aktion: () => plane("absagen", abend) },
          ]
        : []),
      ...(abend.einheiten.some((e) => e.kommend && !e.abgesagt)
        ? [{ text: "Jemanden abmelden …", icon: "person-entfernen" as const, aktion: () => setAbmeldenAm(abend.tag), trenner: true }]
        : []),
      { text: "Einheit hinzufügen …", icon: "plus", aktion: () => setNeuAm(abend), trenner: true },
      ...(mailHref && abend.mail
        ? [{ text: abend.mail.fehlt ? "E-Mail dazu schreiben" : "E-Mail dazu noch einmal", icon: "senden" as const, href: `${mailHref}&abend=${abend.mail.terminId}` }]
        : []),
    ];
  }

  async function anwesenheitSpeichern() {
    if (!erfassen) return;
    const eintraege = Object.entries(entwuerfe)
      .filter(([, status]) => status)
      .map(([teilnahmeId, status]) => ({ teilnahmeId, status }));
    if (eintraege.length === 0) {
      setErfassen(null);
      return;
    }
    setSpeichert(true);
    setErfassMeldung(null);
    const antwort = await sendeAnfrage<{ gesetzt: number }>("/api/stundenplan/anwesenheit", {
      methode: "POST",
      rumpf: { terminId: erfassen.id, eintraege },
    });
    setSpeichert(false);
    if (!antwort.ok) return setErfassMeldung({ art: "fehler", text: antwort.meldung });
    setMeldung({ art: "ok", text: `Anwesenheit gespeichert (${antwort.daten.gesetzt}).` });
    setErfassen(null);
    router.refresh();
  }

  const offene = einheiten.filter((e) => e.stand.offen);
  const ohneZuordnung = einheiten.filter((e) => e.kommend && !e.abgesagt && (!e.dozentId || !e.kurseinheitId));
  const dran = unterrichtJetzt({
    semesterId: rahmen.id,
    einheiten: einheiten.length,
    ausfaelle: ausfaelle.map((a) => ({ wer: `${a.dozentName} am ${tagLang(a.beginn)}`, vorbei: a.vorbei })),
    mitteilungen: mitteilungen.map((m) => m.satz),
    offen: offene.map((e) => [e.kurz, e.fach].filter(Boolean).join(" ")),
    ohneZuordnung: ohneZuordnung.length,
    naechsterAbend: abende.find((a) => a.markierung)?.titel ?? null,
  });
  const anlegen = (art: "primaer" | "sekundaer") => (
    <button type="button" onClick={() => setLegtAn(true)} className={knopf(art)}>
      <Icon name="kalender-plus" className="h-4 w-4" />
      Abende anlegen
    </button>
  );

  // Wer sich abgemeldet hat, war vermutlich nicht da: Der Sammelknopf lässt ihn aus,
  // und die Schule entscheidet über „entschuldigt“ oder „gefehlt“.
  const uebrige = dabei.filter((p) => !entwuerfe[p.teilnahmeId] && !erfassen?.abgemeldet.includes(p.teilnahmeId));

  /** Setzt nur, wer noch keinen Eintrag hat; gespeichert wird erst mit „Anwesenheit speichern“. */
  function uebrigeAnwesend() {
    setEntwuerfe((vorher) => ({ ...vorher, ...Object.fromEntries(uebrige.map((p) => [p.teilnahmeId, "ANWESEND"])) }));
  }

  const erfasstImEntwurf = dabei.filter((p) => entwuerfe[p.teilnahmeId]).length;

  return (
    <>
      <Seitenkopf
        titel="Unterricht"
        aktionen={
          <>
            {semesterWahl}
            {mailHref && (
              <Link href={mailHref} className={knopf("sekundaer")}>
                <Icon name="senden" className="h-4 w-4" />
                E-Mail an alle
              </Link>
            )}
            {abende.length > 0 && anlegen("sekundaer")}
          </>
        }
      />

      <Inhalt>
        <MeldungsBox meldung={meldung} className="mb-4" />

        <JetztDranKasten
          className="mb-5 rounded-xl bg-card ring-1 ring-hairline"
          dran={dran}
          aktion={
            abende.length === 0 ? (
              anlegen("primaer")
            ) : ausfaelle.length > 0 ? (
              ausfallKnoepfe(ausfaelle[0])
            ) : mitteilungen.length > 0 ? (
              <>
                <MitteilungErledigt stand={mitteilungen[0].stand} />
                <Link href={`${mailHref}&abend=${mitteilungen[0].terminId}`} className={knopf("primaer")}>
                  E-Mail schreiben
                </Link>
              </>
            ) : offene.length > 0 ? (
              <button type="button" onClick={() => oeffneErfassen(offene[0])} className={knopf("primaer")}>
                Anwesenheit erfassen
              </button>
            ) : ohneZuordnung.length > 0 ? (
              <button type="button" onClick={() => setBearbeiten(ohneZuordnung[0].id)} className={knopf("primaer")}>
                Jetzt zuordnen
              </button>
            ) : undefined
          }
        />

        {abende.length > 0 && (
          <div className="mb-5 flex items-center gap-3 rounded-xl bg-card px-4 py-2.5 ring-1 ring-hairline sm:px-5">
            <Icon name="video" className="h-[18px] w-[18px] shrink-0 text-ink-2" />
            <p className="min-w-0 flex-1 text-sm">
              <span className="font-semibold text-ink">Teams-Link für alle Abende</span>
              <span className="block truncate text-ink-2">{rahmen.onlineLink ?? "Noch keiner eingetragen"}</span>
            </p>
            <button type="button" onClick={() => setLinkOffen(true)} className={knopf("sekundaer", "klein")}>
              {rahmen.onlineLink ? "Ändern" : "Eintragen"}
            </button>
          </div>
        )}

        {abende.length === 0 ? (
          <LeererZustand icon="kalender" titel="Noch keine Abende angelegt">
            Danach stehen hier alle Abende mit Fach, Dozent und Anwesenheit.
          </LeererZustand>
        ) : (
          <div className="rounded-xl bg-card px-4 ring-1 ring-hairline sm:px-5 [&>section:first-child]:rounded-t-xl [&>section:last-child]:rounded-b-xl [&>section:last-child]:border-b-0">
            {abende.map((abend) => (
              <Fragment key={abend.tag}>
                {abend.pause && (
                  <p className="border-b border-hairline py-2.5 text-sm text-ink-2 lg:pl-[158px]">
                    {abend.pause}
                  </p>
                )}
                <section
                  aria-labelledby={`abend-${abend.tag}`}
                  className={`grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-2 gap-y-1 border-b border-hairline py-3 lg:grid-cols-[150px_minmax(0,1fr)_auto] ${
                    abend.markierung
                      ? "-mx-4 bg-action-soft px-4 sm:-mx-5 sm:px-5"
                      : ""
                  }`}
                >
                  <div className="flex min-h-11 flex-wrap items-center gap-x-3 lg:block lg:min-h-0 lg:pt-2.5">
                    <h2
                      id={`abend-${abend.tag}`}
                      className={`text-sm font-semibold ${abend.nummer === null ? "text-ink-2 line-through" : "text-ink"}`}
                    >
                      {abend.titel}
                    </h2>
                    {abend.markierung ? (
                      <StatusPunkt ton="blau" className="font-medium">
                        {abend.markierung === "heute" ? "Heute" : "Nächster Abend"}
                      </StatusPunkt>
                    ) : (
                      <p className="text-sm text-ink-2">{abend.nummer === null ? "Fällt aus" : `Abend ${abend.nummer}`}</p>
                    )}
                    {abend.mail?.fehlt && <StatusPunkt ton="gelb">E-Mail fehlt noch</StatusPunkt>}
                  </div>
                  <div className="lg:col-start-3 lg:row-start-1 lg:pt-1">
                    <Menue label={`${abend.titel}: absagen, verlegen und mehr`} punkte={punkte(abend)} />
                  </div>
                  <ul className="col-span-2 divide-y divide-dashed divide-hairline lg:col-span-1 lg:col-start-2 lg:row-start-1">
                    {abend.einheiten.map((e) => (
                      <EinheitZeile
                        key={e.id}
                        e={e}
                        onOeffnen={() => setBearbeiten(e.id)}
                        onErfassen={() => oeffneErfassen(e)}
                      />
                    ))}
                  </ul>
                </section>
              </Fragment>
            ))}
          </div>
        )}

        {children}
      </Inhalt>

      {/* Ein Blatt je Einheit: Es steht (geschlossen) mit im Dokument, damit
          auch der Weg zur Abrechnung einer abgerechneten Einheit auf der Seite
          liegt. */}
      {einheiten.map((e) => (
        <EinheitBlatt
          key={e.id}
          e={e}
          offen={bearbeiten === e.id}
          onSchliessen={() => setBearbeiten((jetzt) => (jetzt === e.id ? null : jetzt))}
          onErfassen={() => oeffneErfassen(e)}
          onAendern={(art) => {
            const abend = abende.find((a) => a.einheiten.includes(e));
            if (abend) plane(art, abend);
          }}
          onAbmelden={() => {
            setBearbeiten(null);
            setAbmeldenAm(abende.find((a) => a.einheiten.includes(e))?.tag ?? null);
          }}
          onErledigt={erledigt}
          abgemeldete={teilnehmer.filter((p) => e.abgemeldet.includes(p.teilnahmeId)).map((p) => p.name)}
          semesterLink={rahmen.onlineLink}
          kurseinheiten={kurseinheiten}
          dozenten={dozenten}
          darfHonorar={darfHonorar}
        />
      ))}

      <AenderungsBlatt vorhaben={vorhaben} onSchliessen={() => setVorhaben(null)} onErledigt={erledigt} rahmen={rahmen} mailHref={mailHref} />
      <AnlegenBlatt offen={legtAn} onSchliessen={() => setLegtAn(false)} onErledigt={erledigt} rahmen={rahmen} />
      <EinheitNeuBlatt
        abend={neuAm}
        onSchliessen={() => setNeuAm(null)}
        onErledigt={erledigt}
        rahmen={rahmen}
        kurseinheiten={kurseinheiten}
        dozenten={dozenten}
      />
      {/* Aus der frischen Liste, damit nach „Abmelden“ der neue Stand dasteht. */}
      <AbmeldenBlatt abend={abende.find((a) => a.tag === abmeldenAm) ?? null} onSchliessen={() => setAbmeldenAm(null)} teilnehmer={teilnehmer} />
      <OnlineLinkBlatt offen={linkOffen} onSchliessen={() => setLinkOffen(false)} onErledigt={erledigt} rahmen={rahmen} />

      <Blatt
        offen={erfassen !== null}
        onSchliessen={() => setErfassen(null)}
        titel={erfassen ? `${erfassen.kurz} · ${erfassen.fach ?? "Einheit"}` : "Anwesenheit"}
        fuss={
          erfassen && dabei.length > 0 ? (
            <>
              <button type="button" onClick={() => setErfassen(null)} className={knopf("sekundaer")}>
                Abbrechen
              </button>
              <button type="button" onClick={anwesenheitSpeichern} disabled={speichert} className={knopf("primaer")}>
                {speichert ? "Wird gespeichert …" : "Anwesenheit speichern"}
              </button>
            </>
          ) : undefined
        }
      >
        {erfassen &&
          (dabei.length === 0 ? (
            <p className="text-sm text-ink-2">
              {teilnehmer.length === 0
                ? "Keine aktiven Teilnehmer in diesem Semester."
                : "An diesem Abend gehörte noch niemand dazu, der jetzt im Semester ist."}
            </p>
          ) : (
            <>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                <p className="text-sm text-ink-2">
                  {[erfassen.zeit, erfassen.thema, `${dabei.length} Teilnehmer · ${erfasstImEntwurf} erfasst`]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                {/* Der Normalfall in einem Griff: die meisten waren da, danach nur die Fehlenden ändern. */}
                {uebrige.length > 0 && (
                  <button type="button" onClick={uebrigeAnwesend} disabled={speichert} className={knopf("sekundaer", "klein")}>
                    {uebrige.length === dabei.length ? "Alle auf „anwesend“" : "Übrige auf „anwesend“"}
                  </button>
                )}
              </div>
              <ul className="divide-y divide-hairline overflow-hidden rounded-xl ring-1 ring-hairline">
                {dabei.map((p) => {
                  const feldId = `${feldPraefix}-${p.teilnahmeId}`;
                  return (
                    <li key={p.teilnahmeId} className="flex items-center gap-3 px-4 py-2">
                      <label htmlFor={feldId} className="min-w-0 flex-1 text-sm">
                        <span className="block truncate">{p.name}</span>
                        {erfassen.abgemeldet.includes(p.teilnahmeId) && <span className="block text-ink-2">ist abgemeldet</span>}
                      </label>
                      <select
                        id={feldId}
                        value={entwuerfe[p.teilnahmeId] ?? ""}
                        onChange={(ereignis) =>
                          setEntwuerfe((vorher) => ({ ...vorher, [p.teilnahmeId]: ereignis.target.value }))
                        }
                        className="h-11 w-40 shrink-0 rounded-lg border border-ink-2 bg-card px-3 text-sm lg:h-9"
                      >
                        {STATUS_OPTIONEN.map((o) => (
                          <option key={o.wert} value={o.wert}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    </li>
                  );
                })}
              </ul>
              {dabei.length < teilnehmer.length && (
                <p className="mt-3 text-sm text-ink-2">
                  {`Nicht in der Liste, weil erst später dazugekommen: ${teilnehmer
                    .filter((p) => !dabei.includes(p))
                    .map((p) => p.name)
                    .join("; ")}. Ändern lässt sich das in der Akte.`}
                </p>
              )}
              <MeldungsBox meldung={erfassMeldung} className="mt-3" />
            </>
          ))}
      </Blatt>
    </>
  );
}

/**
 * Eine Zeile: Uhrzeit, Fach · Thema, Dozent, Stand. Die ganze Zeile öffnet das
 * Blatt (der Knopf am Fach dehnt sich über die Zeile); „Erfassen“ liegt darüber
 * und bleibt ein eigener Knopf — keine verschachtelten Bedienelemente.
 */
function EinheitZeile({ e, onOeffnen, onErfassen }: { e: Einheit; onOeffnen: () => void; onErfassen: () => void }) {
  const titel = `${e.fach ?? "Ohne Fach"}${e.thema ? ` · ${e.thema}` : ""}`;
  return (
    <li
      id={`termin-${e.id}`}
      className="relative grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 py-2.5 lg:min-h-12 lg:grid-cols-[96px_minmax(0,1fr)_150px_160px_74px] lg:py-2"
    >
      <span className="col-start-1 row-start-1 text-sm tabular-nums text-ink-2 lg:text-sm">{e.zeit}</span>
      <div className="col-span-3 col-start-1 row-start-2 min-w-0 lg:col-span-1 lg:col-start-2 lg:row-start-1">
        <button
          type="button"
          onClick={onOeffnen}
          aria-haspopup="dialog"
          aria-label={`${titel}, ${e.text}`}
          className="text-left text-sm leading-snug outline-none after:absolute after:inset-0 focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-action"
        >
          {e.fach ? (
            <span className="font-semibold text-ink">{e.fach}</span>
          ) : (
            <span className="text-ink-2">Ohne Fach</span>
          )}
          {e.thema && <span className="text-ink-2">{` · ${e.thema}`}</span>}
        </button>
        {(e.verlegt || e.hinweis) && <p className="text-sm text-ink-2">{[e.verlegt, e.hinweis].filter(Boolean).join(" · ")}</p>}
      </div>
      {/* Am Handy eine Zeile: links der Dozent, rechts der Stand. Am Rechner zwei Spalten. */}
      <div className="col-span-3 col-start-1 row-start-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 lg:contents">
        <div className="text-sm text-ink-2 lg:col-start-3 lg:row-start-1">
          {e.dozentName ?? "ohne Dozent"}
          {e.ausfallGemeldet && (
            <span className="mt-0.5 block">
              <StatusPunkt ton="rot">{e.kommend ? "kann nicht" : "Ausfall ungeklärt"}</StatusPunkt>
            </span>
          )}
          {e.abrechnung && <span className="block text-xs">abgerechnet</span>}
        </div>
        <div className="lg:col-start-4 lg:row-start-1 lg:justify-self-start">
          <StatusPunkt ton={e.stand.ton} className="whitespace-nowrap">
            {e.stand.text}
          </StatusPunkt>
        </div>
      </div>
      <div className="col-start-3 row-start-1 flex justify-end lg:col-start-5">
        {e.stand.offen ? (
          <button
            type="button"
            onClick={onErfassen}
            aria-label={`Anwesenheit ${e.text} erfassen`}
            className={`relative z-10 ${knopf("sekundaer", "klein")}`}
          >
            Erfassen
          </button>
        ) : (
          <Icon name="weiter" className="h-4 w-4 text-ink-2" />
        )}
      </div>
    </li>
  );
}

/** Bearbeiten einer Einheit: Fach, Dozent, Thema, Links — und der Weg zur Anwesenheit, zum Absagen und zum Löschen. */
function EinheitBlatt({
  e,
  offen,
  onSchliessen,
  onErfassen,
  onAendern,
  onAbmelden,
  onErledigt,
  abgemeldete,
  semesterLink,
  kurseinheiten,
  dozenten,
  darfHonorar,
}: {
  e: Einheit;
  offen: boolean;
  onSchliessen: () => void;
  onErfassen: () => void;
  onAendern: (art: Vorhaben["art"]) => void;
  onAbmelden: () => void;
  onErledigt: (text: string) => void;
  /** Namen derer, die für diesen Abend abgemeldet sind. */
  abgemeldete: string[];
  semesterLink: string | null;
  kurseinheiten: Kurseinheit[];
  dozenten: Dozent[];
  darfHonorar: boolean;
}) {
  const [fach, setFach] = useState(e.kurseinheitId ?? "");
  const [dozent, setDozent] = useState(e.dozentId ?? "");
  const [thema, setThema] = useState(e.thema ?? "");
  const [bis, setBis] = useState(e.ende ?? "");
  const [online, setOnline] = useState(e.onlineLink ?? "");
  const [aufzeichnung, setAufzeichnung] = useState(e.aufzeichnungLink ?? "");
  const [laeuft, setLaeuft] = useState(false);
  const [meldung, setMeldung] = useState<Meldung | null>(null);
  const id = useId();

  // Beim Öffnen gilt der gespeicherte Stand — ein abgebrochener Entwurf bleibt nicht stehen.
  useEffect(() => {
    if (!offen) return;
    setFach(e.kurseinheitId ?? "");
    setDozent(e.dozentId ?? "");
    setThema(e.thema ?? "");
    setBis(e.ende ?? "");
    setOnline(e.onlineLink ?? "");
    setAufzeichnung(e.aufzeichnungLink ?? "");
    setMeldung(null);
  }, [offen, e.kurseinheitId, e.dozentId, e.thema, e.ende, e.onlineLink, e.aufzeichnungLink]);

  const linksGeaendert = online.trim() !== (e.onlineLink ?? "") || aufzeichnung.trim() !== (e.aufzeichnungLink ?? "");
  const endeGeaendert = bis !== "" && bis !== e.ende;
  const geaendert =
    fach !== (e.kurseinheitId ?? "") || dozent !== (e.dozentId ?? "") || thema.trim() !== (e.thema ?? "") || endeGeaendert || linksGeaendert;

  async function speichern(ereignis: FormEvent) {
    ereignis.preventDefault();
    if (!geaendert) return onSchliessen();
    setLaeuft(true);
    setMeldung(null);
    const antwort = await sendeAnfrage(`/api/stundenplan/termine/${e.id}`, {
      methode: "PUT",
      rumpf: {
        kurseinheitId: fach || null,
        dozentId: dozent || null,
        // Nur, wenn es hier geändert wurde: Auch der Dozent trägt das Thema ein.
        ...(thema.trim() !== (e.thema ?? "") ? { thema: thema.trim() || null } : {}),
        ...(endeGeaendert ? { bis } : {}),
        ...(linksGeaendert ? { onlineLink: online.trim() || null, aufzeichnungLink: aufzeichnung.trim() || null } : {}),
      },
    });
    setLaeuft(false);
    if (!antwort.ok) return setMeldung({ art: "fehler", text: antwort.meldung });
    onErledigt(`Die Einheit am ${e.text} ist gespeichert.`);
  }

  async function loeschen() {
    // Die Rückfrage nennt die Einheit und was mit ihr verloren geht.
    const anwesenheiten =
      e.anwesenheitAnzahl === 0
        ? "Für diese Einheit ist noch keine Anwesenheit erfasst."
        : `Dabei ${e.anwesenheitAnzahl === 1 ? "wird 1 erfasste Anwesenheit" : `werden ${e.anwesenheitAnzahl} erfasste Anwesenheiten`} mit gelöscht.`;
    const statt = e.abgesagt ? "" : " Fällt sie nur aus, sagen Sie sie besser ab: Dann sehen alle, was los ist.";
    if (!window.confirm(`Die Einheit am ${e.text} löschen?\n\n${anwesenheiten}${statt} Das lässt sich nicht rückgängig machen.`)) {
      return;
    }
    setLaeuft(true);
    setMeldung(null);
    const antwort = await sendeAnfrage(`/api/stundenplan/termine/${e.id}`, { methode: "DELETE" });
    setLaeuft(false);
    if (!antwort.ok) return setMeldung({ art: "fehler", text: antwort.meldung });
    onErledigt(`Die Einheit am ${e.text} ist gelöscht.`);
  }

  return (
    <Blatt
      offen={offen}
      onSchliessen={onSchliessen}
      titel={`${e.kurz} · ${e.zeit}`}
      fuss={
        <>
          {/* Schließen geht über das X, Escape oder daneben — so passen Löschen und
              Speichern am Handy in eine Reihe. */}
          {!e.abrechnung && (
            <button type="button" onClick={loeschen} disabled={laeuft} className={`mr-auto ${knopf("gefahrLeise")}`}>
              Einheit löschen
            </button>
          )}
          <button type="submit" form={`${id}-form`} disabled={laeuft} className={knopf("primaer")}>
            {laeuft ? "Moment …" : "Speichern"}
          </button>
        </>
      }
    >
      <form id={`${id}-form`} onSubmit={speichern} className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-3 rounded-xl bg-neutral-soft px-4 py-3">
          <div className="min-w-48 flex-1">
            <p className="text-sm text-ink-2">{e.abgesagt ? "Unterricht" : "Anwesenheit"}</p>
            <StatusPunkt ton={e.stand.ton} className="whitespace-nowrap">
              {e.stand.text}
            </StatusPunkt>
            {abgemeldete.length > 0 && !e.abgesagt && <p className="mt-1.5 text-sm text-ink">{`Abgemeldet: ${abgemeldete.join("; ")}`}</p>}
          </div>
          {e.abgesagt ? (
            <button type="button" onClick={() => onAendern("nachholen")} className={knopf("sekundaer", "klein")}>
              Nachholen
            </button>
          ) : e.kommend ? (
            <span className="flex flex-wrap gap-2">
              <button type="button" onClick={onAbmelden} className={knopf("sekundaer", "klein")}>
                Jemanden abmelden
              </button>
              <button type="button" onClick={() => onAendern("verlegen")} className={knopf("sekundaer", "klein")}>
                Verlegen
              </button>
              <button type="button" onClick={() => onAendern("absagen")} className={knopf("sekundaer", "klein")}>
                Absagen
              </button>
            </span>
          ) : (
            <button type="button" onClick={onErfassen} className={knopf("sekundaer", "klein")}>
              Anwesenheit erfassen
            </button>
          )}
        </div>

        <div>
          <label htmlFor={`${id}-fach`} className="block text-sm font-semibold text-ink">
            Fach
          </label>
          <select id={`${id}-fach`} value={fach} onChange={(ereignis) => setFach(ereignis.target.value)} className={`mt-1.5 ${feldKlasse}`}>
            <option value="">— kein Fach —</option>
            {kurseinheiten.map((k) => (
              <option key={k.id} value={k.id}>
                {k.label}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor={`${id}-dozent`} className="block text-sm font-semibold text-ink">
            Dozent
          </label>
          <select
            id={`${id}-dozent`}
            value={dozent}
            onChange={(ereignis) => setDozent(ereignis.target.value)}
            disabled={e.abrechnung !== null}
            aria-describedby={e.abrechnung ? `${id}-abrechnung` : undefined}
            className={`mt-1.5 ${feldKlasse}`}
          >
            <option value="">— kein Dozent —</option>
            {dozenten.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
          {e.abrechnung && (
            <p id={`${id}-abrechnung`} className="mt-1.5 text-xs text-ink-2">
              {abrechnungsHinweis(e.abrechnung.status)}
              {darfHonorar && (
                <>
                  {" "}
                  <Link
                    href={`/verwaltung/honorar/abrechnungen/${e.abrechnung.id}`}
                    className="font-medium text-ink underline underline-offset-2 hover:no-underline"
                  >
                    Zur Abrechnung
                  </Link>
                </>
              )}
            </p>
          )}
        </div>

        <div>
          <label htmlFor={`${id}-thema`} className="block text-sm font-semibold text-ink">
            Thema
          </label>
          <input
            id={`${id}-thema`}
            type="text"
            value={thema}
            maxLength={200}
            onChange={(ereignis) => setThema(ereignis.target.value)}
            className={`mt-1.5 ${feldKlasse}`}
          />
        </div>

        <Feld id={`${id}-bis`} label="Ende" hilfe={`Beginn ist um ${e.beginn} Uhr. Ihn ändern Sie mit „Verlegen“.`}>
          <input
            id={`${id}-bis`}
            type="time"
            value={bis}
            onChange={(ereignis) => setBis(ereignis.target.value)}
            aria-describedby={`${id}-bis-hilfe`}
            className={feldKlasse}
          />
        </Feld>

        <Feld
          id={`${id}-online`}
          label="Eigener Teams-Link (freiwillig)"
          hilfe={semesterLink ? "Leer lassen, dann gilt der Link für alle Abende." : "Nur nötig, wenn dieser Abend eine eigene Besprechung hat."}
        >
          <input
            id={`${id}-online`}
            type="url"
            value={online}
            placeholder="https://teams.microsoft.com/…"
            onChange={(ereignis) => setOnline(ereignis.target.value)}
            aria-describedby={`${id}-online-hilfe`}
            className={feldKlasse}
          />
        </Feld>

        {(!e.kommend || e.aufzeichnungLink) && (
          <Feld id={`${id}-aufzeichnung`} label="Link zur Aufzeichnung" hilfe="Aus Teams kopieren. Teilnehmer sehen dann „Aufzeichnung ansehen“ an diesem Abend.">
            <input
              id={`${id}-aufzeichnung`}
              type="url"
              value={aufzeichnung}
              placeholder="https://…"
              onChange={(ereignis) => setAufzeichnung(ereignis.target.value)}
              aria-describedby={`${id}-aufzeichnung-hilfe`}
              className={feldKlasse}
            />
          </Feld>
        )}

        <MeldungsBox meldung={meldung} />
      </form>
    </Blatt>
  );
}
