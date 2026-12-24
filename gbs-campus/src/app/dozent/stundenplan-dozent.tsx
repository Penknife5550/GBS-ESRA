"use client";

import { startTransition, useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { sendeAnfrage } from "@/lib/api-client";
import { ANWESENHEIT, ANWESENHEIT_OPTIONEN, anwesenheitName, istDozentStatusErlaubt } from "@/lib/stundenplan";
import { Icon } from "@/components/icons";
import { Blatt } from "@/components/ui/blatt";
import { knopf } from "@/components/ui/knopf";
import { Abschnitt, Gruppe } from "@/components/ui/liste";
import { MeldungsBox, type Meldung } from "@/components/ui/meldung";
import { Menue } from "@/components/ui/menue";
import { StatusPunkt } from "@/components/ui/status-punkt";
import { BLATT_GRUND } from "@/app/meine-daten/handy-seite";
import { AbendBlatt, ThemaFeld } from "./abend-blatt";

/** Ein Abend in der Liste „Alle Abende“ (fertig formatiert vom Server). */
export type ErfassAbend = {
  id: string;
  /** „Di., 22.09.“ */
  tag: string;
  zeit: string;
  bis: string | null;
  fach: string | null;
  kurzThema: string | null;
  /** Das ganze Thema, zum Bearbeiten. */
  thema: string | null;
  istVergangen: boolean;
  erfasst: number;
  gesamt: number;
  /** Teilnahmen, die an diesem Abend noch nicht dazugehörten — sie stehen nicht in der Erfassung. */
  nichtDabei: string[];
  /** Abgesagt — nur zum Lesen. */
  faelltAus: boolean;
  /** „Ich falle aus“ ist gemeldet, die Schule hat noch nicht entschieden. */
  ausfallGemeldet: boolean;
  /** Teilnahmen, die sich für diesen Abend abgemeldet haben. */
  abgemeldet: string[];
  /** Link zur Aufzeichnung in Teams. */
  aufzeichnungLink: string | null;
};

export type ErfassGruppe = {
  /** Semester, z. B. „Herbstsemester 2026“. */
  titel: string;
  /** Aktive, zählende Teilnehmer des Semesters — die Zeilen der Erfassung. */
  teilnehmer: { teilnahmeId: string; name: string }[];
  abende: ErfassAbend[];
  /** terminId → teilnahmeId → gespeicherter Status (nur gehaltene Abende). */
  anwesenheit: Record<string, Record<string, string>>;
  /** terminId → Teilnahmen, deren Eintrag die Person selbst gesetzt hat. */
  selbst: Record<string, string[]>;
};

// Was der Dozent setzen darf: anwesend, gefehlt, nachgearbeitet — „entschuldigt“
// entscheidet die Schule. Da/Fehlt stehen als Umschalter in der Zeile,
// „nachgearbeitet“ im Menü der Zeile. Ein gesetzter Status lässt sich ändern,
// aber nicht wieder leeren (es gibt keinen Weg zurück auf „nicht erfasst“).
const OPTIONEN = ANWESENHEIT_OPTIONEN.filter((o) => istDozentStatusErlaubt(o.wert));
const DA = ANWESENHEIT.ANWESEND;
const FEHLT = ANWESENHEIT.GEFEHLT;
const UMSCHALTER = OPTIONEN.filter((o) => o.wert === DA || o.wert === FEHLT);
const IM_MENUE = OPTIONEN.filter((o) => o.wert !== DA && o.wert !== FEHLT);
const KURZ: Record<string, string> = { [DA]: "Da", [FEHLT]: "Fehlt" };

/** Die Zeilen der Erfassung eines Abends: ohne die, die erst später dazukamen. */
function dabeiAm(gruppe: ErfassGruppe, abend: ErfassAbend) {
  return gruppe.teilnehmer.filter((t) => !abend.nichtDabei.includes(t.teilnahmeId));
}

/** Womit „Alle als anwesend markieren“ eine leere Zeile füllt: Wer sich abgemeldet hat, fehlt. */
function vorbelegung(abend: ErfassAbend, teilnahmeId: string): string {
  return abend.abgemeldet.includes(teilnahmeId) ? FEHLT : DA;
}

function grossAnfang(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function StundenplanDozent({
  gruppen,
  darfErfassen,
  darfPflegen,
  oben,
}: {
  gruppen: ErfassGruppe[];
  /** Nur mit ANWESENHEIT_ERFASSEN_EIGENE lässt sich ein Abend öffnen; die Liste
   * selbst sieht schon, wer EIGENE_TERMINE_LESEN hat. */
  darfErfassen: boolean;
  /** Mit EIGENE_TERMINE_PFLEGEN: Thema eintragen und „Ich falle aus“ melden. */
  darfPflegen: boolean;
  /** Die Karten „Offen“ und „Nächster Abend“ (vom Server gezeichnet). */
  oben?: ReactNode;
}) {
  const router = useRouter();
  // Der Abend im Blatt bleibt nach dem Schließen gesetzt: So bleibt das Blatt
  // stehen, und `dialog.close()` gibt den Fokus an den auslösenden Knopf zurück.
  const [blattId, setBlattId] = useState<string | null>(null);
  const [offen, setOffen] = useState(false);
  // Ungespeicherte Eingaben je Abend (terminId → teilnahmeId → Status). Die
  // Anzeige nimmt den gespeicherten Stand und legt sie darüber. Schließen
  // verwirft nichts (ein versehentliches Wischen kostet keine Eingaben); die
  // Liste zeigt dann „nicht gesichert“.
  const [overlay, setOverlay] = useState<Record<string, Record<string, string>>>({});
  // Geänderte Links zur Aufzeichnung (terminId → Eingabe), ebenso ungespeichert.
  const [links, setLinks] = useState<Record<string, string>>({});
  // Geänderte Themen (terminId → Eingabe), ebenso ungespeichert.
  const [themen, setThemen] = useState<Record<string, string>>({});
  // Abende, bei denen „Alle als anwesend markieren“ ausgeschaltet wurde.
  const [ohneVorbelegung, setOhneVorbelegung] = useState<Record<string, boolean>>({});
  const [laeuft, setLaeuft] = useState(false);
  const [blattMeldung, setBlattMeldung] = useState<Meldung | null>(null);
  const [meldung, setMeldung] = useState<Meldung | null>(null);

  // Sprung aus der Karte „Offen“ (Anker `#termin-<id>`): das Blatt des Abends
  // öffnen — beim Laden (Link von außen) und bei jedem späteren Klick
  // (hashchange). Ob sich der Abend öffnen lässt, steht am Element (`data-oeffnet`).
  // Danach kommt der Anker wieder aus der Adresse, sonst änderte ein zweiter Klick
  // auf denselben Link das Fragment nicht und nichts ginge auf.
  useEffect(() => {
    function oeffneAusAnker() {
      const treffer = /^#termin-([\w-]+)$/.exec(window.location.hash);
      if (!treffer) return;
      const abend = document.getElementById(`termin-${treffer[1]}`);
      if (!abend) return;
      if (abend.dataset.oeffnet === "ja") {
        setBlattMeldung(null);
        setBlattId(treffer[1]);
        setOffen(true);
      }
      abend.scrollIntoView({ block: "center" });
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    }
    oeffneAusAnker();
    window.addEventListener("hashchange", oeffneAusAnker);
    return () => window.removeEventListener("hashchange", oeffneAusAnker);
  }, []);

  // Mit JavaScript öffnet ein Klick auf „Jetzt erfassen“ das Blatt direkt, ohne
  // dass der Browser erst zum Abend in der Liste springt: Die Seite bleibt oben,
  // wo nach dem Sichern die Bestätigung steht. Ohne JavaScript bleibt der Sprung.
  useEffect(() => {
    function klick(ereignis: MouseEvent) {
      if (ereignis.defaultPrevented || ereignis.button !== 0 || ereignis.metaKey || ereignis.ctrlKey || ereignis.shiftKey) return;
      const anker = (ereignis.target as Element | null)?.closest('a[href^="#termin-"]');
      const terminId = anker?.getAttribute("href")?.slice("#termin-".length);
      if (!terminId || document.getElementById(`termin-${terminId}`)?.dataset.oeffnet !== "ja") return;
      ereignis.preventDefault();
      setBlattMeldung(null);
      setBlattId(terminId);
      setOffen(true);
    }
    document.addEventListener("click", klick);
    return () => document.removeEventListener("click", klick);
  }, []);

  const linkGeaendert = (abend: ErfassAbend) => (links[abend.id] ?? abend.aufzeichnungLink ?? "").trim() !== (abend.aufzeichnungLink ?? "");

  const themaGeaendert = (abend: ErfassAbend) => (themen[abend.id] ?? abend.thema ?? "").trim() !== (abend.thema ?? "");

  function ungesichert(gruppe: ErfassGruppe, abend: ErfassAbend): boolean {
    if (linkGeaendert(abend) || themaGeaendert(abend)) return true;
    const terminId = abend.id;
    const gespeichert = gruppe.anwesenheit[terminId] ?? {};
    return Object.entries(overlay[terminId] ?? {}).some(([teilnahmeId, wert]) => wert !== gespeichert[teilnahmeId]);
  }
  const hatUngesichertes = gruppen.some((g) => g.abende.some((a) => ungesichert(g, a)));

  // Ungesicherte Eingaben nicht still verwerfen: Neuladen und Schließen des Tabs
  // fragen nach (wie bei der Notenmatrix).
  useEffect(() => {
    if (!hatUngesichertes) return;
    function warnen(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = "";
    }
    window.addEventListener("beforeunload", warnen);
    return () => window.removeEventListener("beforeunload", warnen);
  }, [hatUngesichertes]);

  function oeffne(terminId: string) {
    setBlattMeldung(null);
    setBlattId(terminId);
    setOffen(true);
  }

  function setze(terminId: string, teilnahmeId: string, wert: string) {
    setBlattMeldung(null);
    setOverlay((o) => ({ ...o, [terminId]: { ...o[terminId], [teilnahmeId]: wert } }));
  }

  const aktiv = gruppen.flatMap((g) => g.abende.map((a) => ({ gruppe: g, abend: a }))).find((x) => x.abend.id === blattId);

  /** Sichert ein geändertes Thema. Liefert die Fehlermeldung oder null. */
  async function sichereThema(abend: ErfassAbend): Promise<string | null> {
    const antwort = await sendeAnfrage(`/api/dozent/termine/${abend.id}/thema`, {
      methode: "PUT",
      rumpf: { thema: themen[abend.id].trim() || null },
    });
    return antwort.ok ? null : antwort.meldung;
  }

  const ohne = <T,>(alle: Record<string, T>, id: string) => Object.fromEntries(Object.entries(alle).filter(([k]) => k !== id));

  /** Kommender Abend: Dort gibt es nur das Thema zu sichern. */
  async function speichereNurThema(abend: ErfassAbend) {
    if (!themaGeaendert(abend)) return setOffen(false);
    setLaeuft(true);
    setBlattMeldung(null);
    const fehler = await sichereThema(abend);
    setLaeuft(false);
    if (fehler) return setBlattMeldung({ art: "fehler", text: fehler });
    setMeldung({ art: "ok", text: `Thema vom ${abend.tag} gesichert. Die Teilnehmer sehen es jetzt.` });
    setOffen(false);
    startTransition(() => {
      setThemen((t) => ohne(t, abend.id));
      router.refresh();
    });
  }

  async function speichern(gruppe: ErfassGruppe, abend: ErfassAbend) {
    const gespeichert = gruppe.anwesenheit[abend.id] ?? {};
    const eingaben = overlay[abend.id] ?? {};
    const vorbelegen = !ohneVorbelegung[abend.id];
    // Gesendet wird nur, was sich ändert: berührte Zeilen und — solange der
    // Schalter an ist — alle ohne Eintrag als anwesend (Abgemeldete als gefehlt). Unveränderte Einträge
    // (etwa Selbsteinträge) bleiben samt ihrer Herkunft stehen.
    const eintraege = dabeiAm(gruppe, abend).flatMap((t) => {
      const neu = eingaben[t.teilnahmeId] ?? (!gespeichert[t.teilnahmeId] && vorbelegen ? vorbelegung(abend, t.teilnahmeId) : undefined);
      return neu && neu !== gespeichert[t.teilnahmeId] ? [{ teilnahmeId: t.teilnahmeId, status: neu }] : [];
    });
    const mitLink = linkGeaendert(abend);
    const mitThema = themaGeaendert(abend);
    if (eintraege.length === 0 && !mitLink && !mitThema) {
      setBlattMeldung({ art: "fehler", text: "Es gibt keine Änderung zum Speichern." });
      return;
    }
    setLaeuft(true);
    setBlattMeldung(null);
    // Zuerst der Link: Ist er falsch kopiert, bleibt das Blatt mit allem stehen.
    if (mitLink) {
      const link = await sendeAnfrage(`/api/dozent/termine/${abend.id}/aufzeichnung`, {
        methode: "PUT",
        rumpf: { link: links[abend.id].trim() || null },
      });
      if (!link.ok) {
        setLaeuft(false);
        setBlattMeldung({ art: "fehler", text: link.meldung });
        return;
      }
    }
    if (mitThema) {
      const fehler = await sichereThema(abend);
      if (fehler) {
        setLaeuft(false);
        setBlattMeldung({ art: "fehler", text: fehler });
        return;
      }
    }
    let n = 0;
    if (eintraege.length > 0) {
      const antwort = await sendeAnfrage<{ gesetzt: number }>("/api/dozent/anwesenheit", {
        methode: "POST",
        rumpf: { terminId: abend.id, eintraege },
      });
      if (!antwort.ok) {
        setLaeuft(false);
        setBlattMeldung({ art: "fehler", text: antwort.meldung });
        return;
      }
      n = antwort.daten.gesetzt;
    }
    setLaeuft(false);
    setMeldung({
      art: "ok",
      text: [
        n > 0 ? `Anwesenheit vom ${abend.tag} gespeichert (${n} ${n === 1 ? "Eintrag" : "Einträge"}).` : null,
        mitThema ? "Das Thema ist gesichert." : null,
        mitLink ? (links[abend.id].trim() ? "Die Teilnehmer sehen jetzt den Link zur Aufzeichnung." : "Der Link zur Aufzeichnung ist entfernt.") : null,
      ]
        .filter(Boolean)
        .join(" "),
    });
    setOffen(false);
    // Eingaben leeren und Server-Stand neu laden gemeinsam als Transition: Die
    // Liste hält den alten Stand, bis die frischen Zahlen da sind.
    startTransition(() => {
      setThemen((t) => ohne(t, abend.id));
      setLinks((l) => ohne(l, abend.id));
      setOverlay((o) => ohne(o, abend.id));
      setOhneVorbelegung((o) => ohne(o, abend.id));
      router.refresh();
    });
  }

  return (
    <div>
      <MeldungsBox meldung={meldung} className="mb-4" />
      {oben}

      {gruppen.map((gruppe) => (
        <section key={gruppe.titel} className="mt-7">
          <Abschnitt titel={gruppen.length === 1 ? "Alle Abende" : gruppe.titel} />
          <Gruppe>
            {gruppe.abende.map((abend) => {
              const kannErfassen = darfErfassen && abend.istVergangen && !abend.faelltAus;
              const kannOeffnen = kannErfassen || (darfPflegen && !abend.istVergangen && !abend.faelltAus);
              const inhalt = (
                <>
                  <span className="min-w-0 flex-1 truncate text-base text-ink lg:text-sm">
                    {abend.tag} · {abend.kurzThema ?? abend.fach ?? "Unterricht"}
                  </span>
                  {abend.faelltAus ? (
                    <StatusPunkt ton="rot">fällt aus</StatusPunkt>
                  ) : !abend.istVergangen && ungesichert(gruppe, abend) ? (
                    <StatusPunkt ton="gelb">nicht gesichert</StatusPunkt>
                  ) : !abend.istVergangen && abend.ausfallGemeldet ? (
                    <StatusPunkt ton="gelb">Ausfall gemeldet</StatusPunkt>
                  ) : !abend.istVergangen ? (
                    <span className="shrink-0 text-sm text-ink-2">
                      {abend.abgemeldet.length > 0 ? `geplant · ${abend.abgemeldet.length} abgemeldet` : "geplant"}
                    </span>
                  ) : ungesichert(gruppe, abend) ? (
                    <StatusPunkt ton="gelb">nicht gesichert</StatusPunkt>
                  ) : abend.gesamt === 0 ? (
                    <StatusPunkt ton="grau">keine Teilnehmer</StatusPunkt>
                  ) : (
                    <StatusPunkt ton={abend.erfasst === abend.gesamt ? "gruen" : "gelb"}>
                      {abend.erfasst} von {abend.gesamt}
                    </StatusPunkt>
                  )}
                </>
              );
              return kannOeffnen ? (
                <button
                  key={abend.id}
                  type="button"
                  id={`termin-${abend.id}`}
                  data-oeffnet="ja"
                  onClick={() => oeffne(abend.id)}
                  className="flex min-h-12 w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-surface focus-visible:bg-surface"
                >
                  <span className="sr-only">{kannErfassen ? "Anwesenheit erfassen: " : "Thema eintragen oder Ausfall melden: "}</span>
                  {inhalt}
                  <Icon name="weiter" className="h-4 w-4 shrink-0 text-ink-2" />
                </button>
              ) : (
                <div key={abend.id} id={`termin-${abend.id}`} className="flex min-h-12 items-center gap-3 px-4 py-2.5">
                  {inhalt}
                </div>
              );
            })}
          </Gruppe>
        </section>
      ))}

      {aktiv && !aktiv.abend.istVergangen && (
        <AbendBlatt
          key={aktiv.abend.id}
          offen={offen}
          abend={aktiv.abend}
          thema={themen[aktiv.abend.id] ?? aktiv.abend.thema ?? ""}
          laeuft={laeuft}
          meldung={blattMeldung}
          onThema={(wert) => {
            setBlattMeldung(null);
            setThemen((t) => ({ ...t, [aktiv.abend.id]: wert }));
          }}
          onSichern={() => speichereNurThema(aktiv.abend)}
          onGemeldet={(m) => {
            setMeldung(m);
            setOffen(false);
          }}
          onSchliessen={() => setOffen(false)}
        />
      )}
      {aktiv?.abend.istVergangen && (
        <ErfassBlatt
          offen={offen}
          gruppe={aktiv.gruppe}
          abend={aktiv.abend}
          eingaben={overlay[aktiv.abend.id] ?? {}}
          vorbelegen={!ohneVorbelegung[aktiv.abend.id]}
          laeuft={laeuft}
          meldung={blattMeldung}
          onSetzen={(teilnahmeId, wert) => setze(aktiv.abend.id, teilnahmeId, wert)}
          thema={darfPflegen ? (themen[aktiv.abend.id] ?? aktiv.abend.thema ?? "") : null}
          onThema={(wert) => {
            setBlattMeldung(null);
            setThemen((t) => ({ ...t, [aktiv.abend.id]: wert }));
          }}
          link={links[aktiv.abend.id] ?? aktiv.abend.aufzeichnungLink ?? ""}
          onLink={(wert) => {
            setBlattMeldung(null);
            setLinks((l) => ({ ...l, [aktiv.abend.id]: wert }));
          }}
          onVorbelegen={(an) => setOhneVorbelegung((o) => ({ ...o, [aktiv.abend.id]: !an }))}
          onSichern={() => speichern(aktiv.gruppe, aktiv.abend)}
          onSchliessen={() => setOffen(false)}
        />
      )}
    </div>
  );
}

function ErfassBlatt({
  offen,
  gruppe,
  abend,
  eingaben,
  vorbelegen,
  laeuft,
  meldung,
  onSetzen,
  onVorbelegen,
  thema,
  onThema,
  link,
  onLink,
  onSichern,
  onSchliessen,
}: {
  offen: boolean;
  gruppe: ErfassGruppe;
  abend: ErfassAbend;
  eingaben: Record<string, string>;
  vorbelegen: boolean;
  laeuft: boolean;
  meldung: Meldung | null;
  onSetzen: (teilnahmeId: string, wert: string) => void;
  onVorbelegen: (an: boolean) => void;
  /** null: Das Konto darf keine Themen eintragen. */
  thema: string | null;
  onThema: (wert: string) => void;
  link: string;
  onLink: (wert: string) => void;
  onSichern: () => void;
  onSchliessen: () => void;
}) {
  // Die Meldung steht unter der langen Liste — sie muss von selbst ins Bild kommen.
  const meldungRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (meldung) meldungRef.current?.scrollIntoView({ block: "nearest" });
  }, [meldung]);
  const gespeichert = gruppe.anwesenheit[abend.id] ?? {};
  const dabei = dabeiAm(gruppe, abend);
  const selbst = new Set(gruppe.selbst[abend.id] ?? []);
  const leere = dabei.filter((t) => !gespeichert[t.teilnahmeId]);
  const ohneEintrag = leere.length;
  const mitAbgemeldeten = leere.some((t) => abend.abgemeldet.includes(t.teilnahmeId));
  const wirksam = (teilnahmeId: string): string | null =>
    eingaben[teilnahmeId] ?? gespeichert[teilnahmeId] ?? (vorbelegen ? vorbelegung(abend, teilnahmeId) : null);

  const zaehle = (wert: string | null) => dabei.filter((t) => wirksam(t.teilnahmeId) === wert).length;
  const da = zaehle(DA);
  const fehlen = zaehle(FEHLT);
  const weitere = [
    ...IM_MENUE.map((o) => ({ n: zaehle(o.wert), text: o.label })),
    { n: zaehle(ANWESENHEIT.ENTSCHULDIGT), text: anwesenheitName(ANWESENHEIT.ENTSCHULDIGT) },
    { n: zaehle(null), text: "offen" },
  ].filter((w) => w.n > 0);
  const unterzeile = [abend.kurzThema, abend.bis ? `${abend.zeit} bis ${abend.bis}` : abend.zeit].filter(Boolean).join(" · ");

  return (
    <Blatt
      offen={offen}
      onSchliessen={onSchliessen}
      titel={`${abend.tag} · ${abend.fach ?? "Unterricht"}`}
      fuss={
        <button
          type="button"
          onClick={onSichern}
          disabled={laeuft || dabei.length === 0}
          className={`${knopf("primaer")} w-full sm:w-auto`}
        >
          {laeuft ? "Wird gespeichert …" : "Sichern"}
        </button>
      }
    >
      <div className={BLATT_GRUND}>
        <p className="mb-4 text-center text-sm text-ink-2">{unterzeile}</p>

        {dabei.length === 0 ? (
          <p className="text-sm text-ink-2">Für dieses Semester sind keine aktiven Teilnehmer eingetragen.</p>
        ) : (
          <>
            {ohneEintrag > 0 && (
              <Gruppe>
                <button
                  type="button"
                  role="switch"
                  aria-checked={vorbelegen}
                  onClick={() => onVorbelegen(!vorbelegen)}
                  className="flex w-full items-center gap-3 px-4 py-3 text-left"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block text-base font-medium text-ink">Alle als anwesend markieren</span>
                    <span className="block text-sm text-ink-2">
                      {mitAbgemeldeten ? "Wer abgemeldet ist, steht schon auf „Fehlt“" : "Danach nur noch die Fehlenden antippen"}
                    </span>
                  </span>
                  <span
                    aria-hidden="true"
                    className={`relative h-[31px] w-[51px] shrink-0 rounded-full transition-colors ${vorbelegen ? "bg-ok" : "bg-ink-3"}`}
                  >
                    <span
                      className={`absolute top-0.5 h-[27px] w-[27px] rounded-full bg-card shadow-[0_2px_4px_rgb(0_0_0/0.18)] transition-[left] ${
                        vorbelegen ? "left-[22px]" : "left-0.5"
                      }`}
                    />
                  </span>
                </button>
              </Gruppe>
            )}

            <p className="mb-2 mt-5 px-1 text-sm text-ink-2">
              {`${dabei.length} Teilnehmer · `}
              <span className="font-semibold text-ink">{`${da} da · ${fehlen} ${fehlen === 1 ? "fehlt" : "fehlen"}`}</span>
              {weitere.map((w) => ` · ${w.n} ${w.text}`).join("")}
            </p>

            <Gruppe>
              {dabei.map((t) => {
                const status = wirksam(t.teilnahmeId);
                const vermerk = [
                  abend.abgemeldet.includes(t.teilnahmeId) ? "ist abgemeldet" : null,
                  selbst.has(t.teilnahmeId) ? "hat sich selbst eingetragen" : null,
                  status && status !== DA && status !== FEHLT ? anwesenheitName(status) : null,
                  status === null ? "noch offen" : null,
                ]
                  .filter(Boolean)
                  .join(" · ");
                return (
                  <div key={t.teilnahmeId} className="flex min-h-14 items-center gap-2 py-1.5 pl-4 pr-1">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-base text-ink">{t.name}</p>
                      {vermerk && <p className="text-sm leading-snug text-ink-2">{vermerk}</p>}
                    </div>
                    <div role="group" aria-label={`Anwesenheit von ${t.name}`} className="flex shrink-0 rounded-lg bg-neutral-soft p-0.5">
                      {UMSCHALTER.map((o) => {
                        const an = status === o.wert;
                        return (
                          <button
                            key={o.wert}
                            type="button"
                            aria-pressed={an}
                            onClick={() => onSetzen(t.teilnahmeId, o.wert)}
                            className={`h-10 min-w-11 rounded-lg px-2.5 text-sm font-medium ${
                              an
                                ? `bg-card ring-1 ring-hairline ${o.wert === FEHLT ? "text-critical" : "text-ink"}`
                                : "text-ink-2 hover:text-ink"
                            }`}
                          >
                            {KURZ[o.wert] ?? grossAnfang(o.label)}
                          </button>
                        );
                      })}
                    </div>
                    <Menue
                      label={`Weitere Möglichkeiten für ${t.name}`}
                      ausloeserKlasse="grid h-11 w-9 shrink-0 place-items-center rounded-lg text-ink-2 hover:bg-neutral-soft"
                      punkte={IM_MENUE.map((o) => ({
                        text: grossAnfang(o.label),
                        icon: "bestaetigt" as const,
                        aktion: () => onSetzen(t.teilnahmeId, o.wert),
                        deaktiviert: status === o.wert,
                      }))}
                    />
                  </div>
                );
              })}
            </Gruppe>

            {thema !== null && (
              <div className="mt-5">
                <ThemaFeld terminId={abend.id} wert={thema} onEingabe={onThema} />
              </div>
            )}

            <div className="mt-5 rounded-xl bg-card px-4 py-3 ring-1 ring-hairline">
              <label htmlFor={`aufzeichnung-${abend.id}`} className="block text-base font-medium text-ink">
                Link zur Aufzeichnung (freiwillig)
              </label>
              <input
                id={`aufzeichnung-${abend.id}`}
                type="url"
                value={link}
                placeholder="https://…"
                onChange={(e) => onLink(e.target.value)}
                aria-describedby={`aufzeichnung-${abend.id}-hilfe`}
                className="mt-1.5 h-11 w-full rounded-lg border border-ink-2 bg-card px-3.5 text-base sm:text-sm lg:h-10"
              />
              <p id={`aufzeichnung-${abend.id}-hilfe`} className="mt-1.5 text-sm text-ink-2">
                Aus Teams kopieren. Wer gefehlt hat, kann den Abend damit nacharbeiten.
              </p>
            </div>

            <div ref={meldungRef}>
              <MeldungsBox meldung={meldung} className="mt-3" />
            </div>
          </>
        )}
      </div>
    </Blatt>
  );
}
