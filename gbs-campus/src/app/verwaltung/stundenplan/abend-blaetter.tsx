"use client";

/**
 * GBS Campus — die Blätter zum Ändern eines Abends
 *
 * Absagen, Verlegen und Nachholen liegen im Menü „…“ des Abends (und im Blatt der
 * Einheit). Der dunkle Knopf führt immer weiter zur vorbereiteten E-Mail: Wer
 * einen Abend absagt, muss es allen sagen — das ist der nächste Schritt, nicht
 * eine zweite Aufgabe. Verschickt wird sie erst dort, von Hand.
 */

import { useEffect, useId, useState, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { HINWEIS_MAX, tagDeutsch, tagHinweis } from "@/lib/abend-aenderung";
import { sendeAnfrage } from "@/lib/api-client";
import { ABEND_BEGINN, ABEND_ENDE } from "@/lib/stundenplan";
import { Blatt } from "@/components/ui/blatt";
import { knopf } from "@/components/ui/knopf";
import { MeldungsBox, type Meldung } from "@/components/ui/meldung";
import { feldKlasse, type AbendAnzeige, type Dozent, type Einheit, type Kurseinheit, type SemesterRahmen } from "./typen";

export type Vorhaben = { art: "absagen" | "verlegen" | "nachholen"; abend: AbendAnzeige };

/** Die Einheiten, um die es bei einem Vorhaben gehen kann. */
function betroffene(v: Vorhaben): Einheit[] {
  return v.abend.einheiten.filter((e) => e.abgesagt === (v.art === "nachholen"));
}

const WORTE = {
  absagen: { titel: "absagen", knopf: "Absagen", was: "Was fällt aus?" },
  verlegen: { titel: "verlegen", knopf: "Verlegen", was: "Was wird verlegt?" },
  nachholen: { titel: "nachholen", knopf: "Nachholen", was: "Was wird nachgeholt?" },
} as const;

/** Absagen, Verlegen und Nachholen — ein Blatt, weil es dieselbe Frage ist: Was passiert mit diesem Abend? */
export function AenderungsBlatt({
  vorhaben,
  onSchliessen,
  onErledigt,
  rahmen,
  mailHref,
}: {
  vorhaben: Vorhaben | null;
  onSchliessen: () => void;
  onErledigt: (text: string) => void;
  rahmen: SemesterRahmen;
  /** Zur E-Mail an alle dieses Semesters; null ohne Recht oder ohne Teilnehmer. */
  mailHref: string | null;
}) {
  const router = useRouter();
  const [gewaehlt, setGewaehlt] = useState<string[]>([]);
  const [hinweis, setHinweis] = useState("");
  const [tag, setTag] = useState("");
  const [beginn, setBeginn] = useState(ABEND_BEGINN);
  const [laeuft, setLaeuft] = useState(false);
  const [meldung, setMeldung] = useState<Meldung | null>(null);
  const id = useId();

  useEffect(() => {
    if (!vorhaben) return;
    const einheiten = betroffene(vorhaben);
    setGewaehlt(einheiten.map((e) => e.id));
    setHinweis("");
    setTag(rahmen.vorschlagTag);
    setBeginn(einheiten[0]?.beginn ?? ABEND_BEGINN);
    setMeldung(null);
  }, [vorhaben, rahmen.vorschlagTag]);

  if (!vorhaben) return <Blatt offen={false} onSchliessen={onSchliessen} titel="Abend ändern">{null}</Blatt>;

  const { art, abend } = vorhaben;
  const worte = WORTE[art];
  const einheiten = betroffene(vorhaben);
  const abgerechnet = einheiten.find((e) => gewaehlt.includes(e.id) && e.abrechnung);
  const erfasst = art !== "absagen" && einheiten.some((e) => gewaehlt.includes(e.id) && e.anwesenheitAnzahl > 0);
  const gesperrt = abgerechnet
    ? abgerechnet.abrechnung?.status === "OFFEN"
      ? "Dieser Abend ist schon abgerechnet. Stornieren Sie erst die Abrechnung."
      : "Dieser Abend steht in einer freigegebenen Abrechnung und lässt sich nicht mehr ändern."
    : erfasst
      ? "Für diesen Abend ist schon Anwesenheit erfasst, er hat also stattgefunden."
      : null;
  const amTag = art === "absagen" ? null : tagHinweis(tag, rahmen, rahmen.belegt.filter((b) => b !== abend.tag));

  async function speichern(mitMail: boolean) {
    if (gewaehlt.length === 0) return setMeldung({ art: "fehler", text: "Bitte wählen Sie mindestens eine Einheit aus." });
    setLaeuft(true);
    setMeldung(null);
    const antwort = await sendeAnfrage<{ semesterEndeNeu: string | null }>("/api/stundenplan/abend", {
      methode: "POST",
      rumpf: {
        art: art === "absagen" ? "absagen" : "verlegen",
        terminIds: gewaehlt,
        hinweis: hinweis.trim() || null,
        ...(art === "absagen" ? {} : { tag, beginn }),
      },
    });
    setLaeuft(false);
    if (!antwort.ok) return setMeldung({ art: "fehler", text: antwort.meldung });
    if (mitMail && mailHref) {
      onSchliessen();
      router.push(`${mailHref}&abend=${gewaehlt[0]}`);
      return;
    }
    onErledigt(
      (art === "absagen"
        ? `Der Abend am ${abend.titel} ist abgesagt.`
        : tag === abend.tag
          ? `Die neue Uhrzeit für ${abend.titel} ist gespeichert.`
          : `Der Abend vom ${abend.titel} findet jetzt am ${tagDeutsch(tag)} statt.`) +
        (antwort.daten.semesterEndeNeu ? ` Das Semester geht jetzt bis zum ${tagDeutsch(antwort.daten.semesterEndeNeu)}.` : ""),
    );
  }

  return (
    <Blatt
      offen
      onSchliessen={onSchliessen}
      titel={`${abend.titel} ${worte.titel}`}
      fuss={
        <>
          <button type="button" onClick={() => speichern(false)} disabled={laeuft || gesperrt !== null} className={knopf(mailHref ? "sekundaer" : "primaer")}>
            {mailHref ? `Nur ${worte.titel}` : worte.knopf}
          </button>
          {mailHref && (
            <button type="button" onClick={() => speichern(true)} disabled={laeuft || gesperrt !== null} className={knopf("primaer")}>
              {laeuft ? "Moment …" : `${worte.knopf} und E-Mail schreiben`}
            </button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {art === "absagen" && (
          <p className="text-sm text-ink-2">
            Der Abend bleibt mit „fällt aus“ in der Liste, zählt aber nicht mehr für Anwesenheit, Zeugnis und Honorar. Nachholen geht jederzeit.
          </p>
        )}
        {gesperrt && <p className="rounded-xl bg-wait-soft px-4 py-3 text-sm text-ink">{gesperrt}</p>}

        {einheiten.length > 1 && (
          <fieldset>
            <legend className="text-sm font-semibold text-ink">{worte.was}</legend>
            <ul className="mt-1.5 divide-y divide-hairline overflow-hidden rounded-xl ring-1 ring-hairline">
              {einheiten.map((e) => (
                <li key={e.id}>
                  <label className="flex min-h-11 cursor-pointer items-center gap-3 px-4 py-2 text-sm">
                    <input
                      type="checkbox"
                      checked={gewaehlt.includes(e.id)}
                      onChange={() => setGewaehlt((g) => einheiten.map((x) => x.id).filter((x) => (x === e.id ? !g.includes(x) : g.includes(x))))}
                      className="h-5 w-5 shrink-0 accent-action"
                    />
                    <span className="min-w-0">
                      {e.zeit} · {e.fach ?? "Ohne Fach"}
                      {e.dozentName && <span className="text-ink-2"> · {e.dozentName}</span>}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </fieldset>
        )}

        {art !== "absagen" && (
          <div>
            <div className="grid grid-cols-[minmax(0,1fr)_8rem] gap-3">
              <Feld id={`${id}-tag`} label="Neuer Tag">
                <input
                  id={`${id}-tag`}
                  type="date"
                  value={tag}
                  onChange={(e) => setTag(e.target.value)}
                  aria-describedby={amTag ? `${id}-tag-hinweis` : undefined}
                  className={feldKlasse}
                />
              </Feld>
              <Feld id={`${id}-beginn`} label="Beginn">
                <input id={`${id}-beginn`} type="time" value={beginn} onChange={(e) => setBeginn(e.target.value)} className={feldKlasse} />
              </Feld>
            </div>
            {amTag && (
              <p id={`${id}-tag-hinweis`} className="mt-1.5 text-sm text-ink-2">
                {amTag}
              </p>
            )}
          </div>
        )}

        <Feld
          id={`${id}-hinweis`}
          label="Hinweis für alle (freiwillig)"
          hilfe="Steht am Abend im Portal und in der E-Mail. Bitte nichts über Krankheiten schreiben."
        >
          <textarea
            id={`${id}-hinweis`}
            value={hinweis}
            maxLength={HINWEIS_MAX}
            rows={3}
            onChange={(e) => setHinweis(e.target.value)}
            aria-describedby={`${id}-hinweis-hilfe`}
            className="w-full rounded-lg border border-ink-2 bg-card px-3.5 py-2.5 text-base sm:text-sm"
          />
        </Feld>

        <MeldungsBox meldung={meldung} />
      </div>
    </Blatt>
  );
}

export function Feld({ id, label, hilfe, children }: { id: string; label: string; hilfe?: string; children: ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-semibold text-ink">
        {label}
      </label>
      {children}
      {hilfe && (
        <p id={`${id}-hilfe`} className="mt-1.5 text-sm text-ink-2">
          {hilfe}
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Abende anlegen
// ---------------------------------------------------------------------------

/** Alle Dienstage des Semesters zum Ankreuzen; zehn freie sind schon angekreuzt. */
export function AnlegenBlatt({
  offen,
  onSchliessen,
  onErledigt,
  rahmen,
}: {
  offen: boolean;
  onSchliessen: () => void;
  onErledigt: (text: string) => void;
  rahmen: SemesterRahmen;
}) {
  const [tage, setTage] = useState<string[]>([]);
  const [von, setVon] = useState(ABEND_BEGINN);
  const [bis, setBis] = useState(ABEND_ENDE);
  const [laeuft, setLaeuft] = useState(false);
  const [meldung, setMeldung] = useState<Meldung | null>(null);
  const id = useId();

  useEffect(() => {
    if (!offen) return;
    setTage(rahmen.dienstage.filter((d) => d.vorgeschlagen).map((d) => d.tag));
    setMeldung(null);
  }, [offen, rahmen.dienstage]);

  async function speichern(ereignis: FormEvent) {
    ereignis.preventDefault();
    setLaeuft(true);
    setMeldung(null);
    const antwort = await sendeAnfrage<{ angelegt: number }>("/api/stundenplan/termine/generieren", {
      methode: "POST",
      rumpf: { semesterId: rahmen.id, tage, von, bis: bis || null },
    });
    setLaeuft(false);
    if (!antwort.ok) return setMeldung({ art: "fehler", text: antwort.meldung });
    const n = antwort.daten.angelegt;
    onErledigt(n === 0 ? "Die Abende sind bereits angelegt." : n === 1 ? "Ein Unterrichtsabend angelegt." : `${n} Unterrichtsabende angelegt.`);
  }

  return (
    <Blatt
      offen={offen}
      onSchliessen={onSchliessen}
      titel="Abende anlegen"
      fuss={
        <button type="submit" form={`${id}-form`} disabled={laeuft || tage.length === 0} className={knopf("primaer")}>
          {laeuft ? "Moment …" : tage.length === 0 ? "Abende anlegen" : tage.length === 1 ? "1 Abend anlegen" : `${tage.length} Abende anlegen`}
        </button>
      }
    >
      <form id={`${id}-form`} onSubmit={speichern} className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-3">
          <Feld id={`${id}-von`} label="Von">
            <input id={`${id}-von`} type="time" required value={von} onChange={(e) => setVon(e.target.value)} className={feldKlasse} />
          </Feld>
          <Feld id={`${id}-bis`} label="Bis">
            <input id={`${id}-bis`} type="time" value={bis} onChange={(e) => setBis(e.target.value)} className={feldKlasse} />
          </Feld>
        </div>
        <fieldset>
          <legend className="text-sm font-semibold text-ink">Dienstage im Semester</legend>
          <p className="mb-1.5 mt-0.5 text-sm text-ink-2">
            Ferien und Feiertage in NRW sind nicht angekreuzt. Bewegliche Ferientage kennt das Portal nicht.
            {rahmen.ferienUnbekannt && " Für einen Teil dieses Semesters sind noch keine Ferien hinterlegt, bitte prüfen Sie die Tage."}
          </p>
          {rahmen.dienstage.length === 0 ? (
            <p className="text-sm text-ink-2">Im Zeitraum des Semesters liegt kein Dienstag.</p>
          ) : (
            <ul className="divide-y divide-hairline overflow-hidden rounded-xl ring-1 ring-hairline">
              {rahmen.dienstage.map((d) => (
                <li key={d.tag}>
                  <label className={`flex min-h-11 items-center gap-3 px-4 py-2 text-sm lg:min-h-9 lg:py-1.5 ${d.stand ? "text-ink-2" : "cursor-pointer"}`}>
                    <input
                      type="checkbox"
                      checked={d.stand !== null || tage.includes(d.tag)}
                      disabled={d.stand !== null}
                      onChange={() => setTage((t) => (t.includes(d.tag) ? t.filter((x) => x !== d.tag) : [...t, d.tag]))}
                      className="h-5 w-5 shrink-0 accent-action"
                    />
                    <span className="min-w-0 flex-1">{d.text}</span>
                    <span className="text-sm text-ink-2">{d.stand === "angelegt" ? "schon angelegt" : (d.stand ?? d.frei)}</span>
                  </label>
                </li>
              ))}
            </ul>
          )}
        </fieldset>
        <MeldungsBox meldung={meldung} />
      </form>
    </Blatt>
  );
}

// ---------------------------------------------------------------------------
// Einheit hinzufügen
// ---------------------------------------------------------------------------

/** Eine einzelne Einheit: ein zusätzlicher Abend oder eine zweite Einheit am selben Abend. */
export function EinheitNeuBlatt({
  tag: vorgabe,
  onSchliessen,
  onErledigt,
  rahmen,
  kurseinheiten,
  dozenten,
}: {
  /** Der vorbelegte Tag; null = geschlossen. */
  tag: string | null;
  onSchliessen: () => void;
  onErledigt: (text: string) => void;
  rahmen: SemesterRahmen;
  kurseinheiten: Kurseinheit[];
  dozenten: Dozent[];
}) {
  const leer = { tag: "", von: ABEND_BEGINN, bis: ABEND_ENDE, kurseinheitId: "", dozentId: "", thema: "" };
  const [werte, setWerte] = useState(leer);
  const [laeuft, setLaeuft] = useState(false);
  const [meldung, setMeldung] = useState<Meldung | null>(null);
  const id = useId();
  const setze = (feld: keyof typeof leer) => (e: { target: { value: string } }) => setWerte((w) => ({ ...w, [feld]: e.target.value }));

  useEffect(() => {
    if (vorgabe === null) return;
    setWerte({ tag: vorgabe, von: ABEND_BEGINN, bis: ABEND_ENDE, kurseinheitId: "", dozentId: "", thema: "" });
    setMeldung(null);
  }, [vorgabe]);

  const amTag = tagHinweis(werte.tag, rahmen, rahmen.belegt);

  async function speichern(ereignis: FormEvent) {
    ereignis.preventDefault();
    setLaeuft(true);
    setMeldung(null);
    const antwort = await sendeAnfrage<{ semesterEndeNeu: string | null }>("/api/stundenplan/termine", {
      methode: "POST",
      rumpf: {
        semesterId: rahmen.id,
        tag: werte.tag,
        von: werte.von,
        bis: werte.bis || null,
        kurseinheitId: werte.kurseinheitId || null,
        dozentId: werte.dozentId || null,
        thema: werte.thema.trim() || null,
      },
    });
    setLaeuft(false);
    if (!antwort.ok) return setMeldung({ art: "fehler", text: antwort.meldung });
    onErledigt(
      `Die Einheit am ${tagDeutsch(werte.tag)} ist angelegt.` +
        (antwort.daten.semesterEndeNeu ? ` Das Semester geht jetzt bis zum ${tagDeutsch(antwort.daten.semesterEndeNeu)}.` : ""),
    );
  }

  return (
    <Blatt
      offen={vorgabe !== null}
      onSchliessen={onSchliessen}
      titel="Einheit hinzufügen"
      fuss={
        <button type="submit" form={`${id}-form`} disabled={laeuft} className={knopf("primaer")}>
          {laeuft ? "Moment …" : "Einheit anlegen"}
        </button>
      }
    >
      <form id={`${id}-form`} onSubmit={speichern} className="flex flex-col gap-4">
        <div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-[minmax(0,1fr)_7.5rem_7.5rem]">
            <div className="col-span-2 sm:col-span-1">
              <Feld id={`${id}-tag`} label="Tag">
                <input id={`${id}-tag`} type="date" required value={werte.tag} onChange={setze("tag")} className={feldKlasse} />
              </Feld>
            </div>
            <Feld id={`${id}-von`} label="Von">
              <input id={`${id}-von`} type="time" required value={werte.von} onChange={setze("von")} className={feldKlasse} />
            </Feld>
            <Feld id={`${id}-bis`} label="Bis">
              <input id={`${id}-bis`} type="time" value={werte.bis} onChange={setze("bis")} className={feldKlasse} />
            </Feld>
          </div>
          {amTag && <p className="mt-1.5 text-sm text-ink-2">{amTag}</p>}
        </div>
        <Feld id={`${id}-fach`} label="Fach">
          <select id={`${id}-fach`} value={werte.kurseinheitId} onChange={setze("kurseinheitId")} className={feldKlasse}>
            <option value="">— kein Fach —</option>
            {kurseinheiten.map((k) => (
              <option key={k.id} value={k.id}>
                {k.label}
              </option>
            ))}
          </select>
        </Feld>
        <Feld id={`${id}-dozent`} label="Dozent">
          <select id={`${id}-dozent`} value={werte.dozentId} onChange={setze("dozentId")} className={feldKlasse}>
            <option value="">— kein Dozent —</option>
            {dozenten.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </Feld>
        <Feld id={`${id}-thema`} label="Thema">
          <input id={`${id}-thema`} type="text" maxLength={200} value={werte.thema} onChange={setze("thema")} className={feldKlasse} />
        </Feld>
        <MeldungsBox meldung={meldung} />
      </form>
    </Blatt>
  );
}

// ---------------------------------------------------------------------------
// Teams-Link des Semesters
// ---------------------------------------------------------------------------

/** Ein Link für alle Abende — in Teams ist es meist eine wiederkehrende Besprechung. */
export function OnlineLinkBlatt({
  offen,
  onSchliessen,
  onErledigt,
  rahmen,
}: {
  offen: boolean;
  onSchliessen: () => void;
  onErledigt: (text: string) => void;
  rahmen: SemesterRahmen;
}) {
  const [link, setLink] = useState("");
  const [laeuft, setLaeuft] = useState(false);
  const [meldung, setMeldung] = useState<Meldung | null>(null);
  const id = useId();

  useEffect(() => {
    if (!offen) return;
    setLink(rahmen.onlineLink ?? "");
    setMeldung(null);
  }, [offen, rahmen.onlineLink]);

  async function speichern(ereignis: FormEvent) {
    ereignis.preventDefault();
    setLaeuft(true);
    setMeldung(null);
    const antwort = await sendeAnfrage<{ link: string | null }>(`/api/semester/${rahmen.id}/online-link`, {
      methode: "PUT",
      rumpf: { link: link.trim() || null },
    });
    setLaeuft(false);
    if (!antwort.ok) return setMeldung({ art: "fehler", text: antwort.meldung });
    onErledigt(antwort.daten.link ? "Der Teams-Link ist gespeichert." : "Der Teams-Link ist entfernt.");
  }

  return (
    <Blatt
      offen={offen}
      onSchliessen={onSchliessen}
      titel="Teams-Link für alle Abende"
      fuss={
        <button type="submit" form={`${id}-form`} disabled={laeuft} className={knopf("primaer")}>
          {laeuft ? "Moment …" : "Speichern"}
        </button>
      }
    >
      <form id={`${id}-form`} onSubmit={speichern} className="flex flex-col gap-4">
        <Feld
          id={`${id}-link`}
          label="Link"
          hilfe="In Teams die Besprechung öffnen und „Link kopieren“ wählen. Teilnehmer und Dozenten des Semesters sehen ihn am Abend. Hat ein Abend einen eigenen Link, gilt der."
        >
          <input
            id={`${id}-link`}
            type="url"
            value={link}
            placeholder="https://teams.microsoft.com/…"
            onChange={(e) => setLink(e.target.value)}
            aria-describedby={`${id}-link-hilfe`}
            className={feldKlasse}
          />
        </Feld>
        <MeldungsBox meldung={meldung} />
      </form>
    </Blatt>
  );
}
