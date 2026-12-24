"use client";

import { useId, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { sendeAnfrage } from "@/lib/api-client";
import { kmSatzText, leseKmSatz, VERKEHRSMITTEL_NAME_MAX, type FahrtArt, type VerkehrsmittelZeile } from "@/lib/fahrtkosten";
import { Icon } from "@/components/icons";
import { Badge } from "@/components/ui/badges";
import { Blatt } from "@/components/ui/blatt";
import { knopf } from "@/components/ui/knopf";
import { kurzmeldung } from "@/components/ui/kurzmeldung";
import { MeldungsBox, type Meldung } from "@/components/ui/meldung";

const FELD = "mt-1.5 h-11 w-full rounded-lg border border-ink-2 bg-card px-3 text-base sm:text-sm lg:h-10";
const PFAD = "/api/einstellungen/verkehrsmittel";
const deutsch = (tag: string) => tag.split("-").reverse().join(".");

const ARTEN: { wert: FahrtArt; titel: string; text: string }[] = [
  { wert: "KILOMETER", titel: "Nach Kilometern", text: "Der Dozent trägt die km ein, der Satz rechnet. Kein Beleg nötig." },
  { wert: "BELEG", titel: "Nach Beleg", text: "Der Dozent trägt den Betrag ein und lädt die Fahrkarte hoch." },
];

/** Knopf „Verkehrsmittel hinzufügen“ mit seinem Blatt. */
export function VerkehrsmittelNeu({ ab: abVorgabe }: { ab: string }) {
  const router = useRouter();
  const id = useId();
  const [offen, setOffen] = useState(false);
  const [name, setName] = useState("");
  const [art, setArt] = useState<FahrtArt>("KILOMETER");
  const [satz, setSatz] = useState("");
  // Vorgabe ist der Beginn des laufenden Semesters: Ab heute ließen sich die
  // Fahrten der letzten Wochen damit nicht beantragen.
  const [ab, setAb] = useState(abVorgabe);
  const [laeuft, setLaeuft] = useState(false);
  const [meldung, setMeldung] = useState<Meldung | null>(null);

  async function anlegen(e: FormEvent) {
    e.preventDefault();
    let centJeKm: number | null = null;
    if (art === "KILOMETER") {
      const gelesen = leseKmSatz(satz);
      if ("fehler" in gelesen) return setMeldung({ art: "fehler", text: gelesen.fehler });
      centJeKm = gelesen.wert;
    }
    setLaeuft(true);
    setMeldung(null);
    const antwort = await sendeAnfrage(PFAD, { methode: "POST", rumpf: { bezeichnung: name, art, centJeKm, gueltigAb: ab } });
    setLaeuft(false);
    if (!antwort.ok) return setMeldung({ art: "fehler", text: antwort.meldung });
    setOffen(false);
    kurzmeldung.ok(`„${name.trim()}“ steht jetzt zur Wahl.`);
    setName("");
    setSatz("");
    router.refresh();
  }

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setMeldung(null);
          setOffen(true);
        }}
        className={knopf("primaer")}
      >
        <Icon name="plus" className="h-4 w-4" />
        Verkehrsmittel
      </button>
      <Blatt offen={offen} onSchliessen={() => setOffen(false)} titel="Verkehrsmittel hinzufügen">
        <form onSubmit={anlegen} className="grid gap-4">
          <div>
            <label htmlFor={`${id}-name`} className="block text-sm font-semibold">
              Name
            </label>
            <input
              id={`${id}-name`}
              value={name}
              maxLength={VERKEHRSMITTEL_NAME_MAX}
              placeholder="z. B. Fahrrad oder Taxi"
              autoComplete="off"
              onChange={(e) => setName(e.target.value)}
              className={FELD}
            />
          </div>
          <fieldset>
            <legend className="text-sm font-semibold">Wie wird erstattet?</legend>
            <div className="mt-1.5 divide-y divide-hairline overflow-hidden rounded-xl ring-1 ring-hairline">
              {ARTEN.map((a) => (
                <label key={a.wert} className="flex cursor-pointer items-start gap-3 px-4 py-3">
                  <input type="radio" name={`${id}-art`} checked={art === a.wert} onChange={() => setArt(a.wert)} className="mt-0.5 h-5 w-5 shrink-0 accent-action" />
                  <span>
                    <span className="block text-sm font-medium text-ink">{a.titel}</span>
                    <span className="block text-sm text-ink-2">{a.text}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          {art === "KILOMETER" && (
            <div>
              <SatzFelder id={id} satz={satz} ab={ab} onSatz={setSatz} onAb={setAb} />
              <p className="mt-1.5 text-sm text-ink-2">Fahrten vor diesem Tag lassen sich damit nicht beantragen.</p>
            </div>
          )}
          <MeldungsBox meldung={meldung} />
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" onClick={() => setOffen(false)} className={knopf("sekundaer")}>
              Abbrechen
            </button>
            <button type="submit" disabled={laeuft || !name.trim()} className={knopf("primaer")}>
              {laeuft ? "Speichert …" : "Hinzufügen"}
            </button>
          </div>
        </form>
      </Blatt>
    </>
  );
}

function SatzFelder({ id, satz, ab, onSatz, onAb }: { id: string; satz: string; ab: string; onSatz: (wert: string) => void; onAb: (wert: string) => void }) {
  return (
    <div className="grid grid-cols-2 gap-3">
      <div>
        <label htmlFor={`${id}-satz`} className="block text-sm font-semibold">
          € je Kilometer
        </label>
        <input
          id={`${id}-satz`}
          inputMode="decimal"
          autoComplete="off"
          placeholder="0,30"
          value={satz}
          onChange={(e) => onSatz(e.target.value)}
          className={`${FELD} tabular-nums`}
        />
      </div>
      <div>
        <label htmlFor={`${id}-ab`} className="block text-sm font-semibold">
          Gilt ab
        </label>
        <input id={`${id}-ab`} type="date" required value={ab} onChange={(e) => onAb(e.target.value)} className={FELD} />
      </div>
    </div>
  );
}

/** Ein Verkehrsmittel als Zeile; das Blatt ändert Satz, Namen und ob es zur Wahl steht. */
export function VerkehrsmittelZeileKnopf({ v, heute }: { v: VerkehrsmittelZeile & { aktuell: number | null }; heute: string }) {
  const router = useRouter();
  const id = useId();
  const [offen, setOffen] = useState(false);
  const [name, setName] = useState(v.bezeichnung);
  const [satz, setSatz] = useState("");
  const [ab, setAb] = useState(heute);
  const [laeuft, setLaeuft] = useState(false);
  const [meldung, setMeldung] = useState<Meldung | null>(null);

  const kuenftig = v.saetze.filter((s) => s.gueltigAb > heute).at(-1);
  const unterzeile =
    v.art === "BELEG"
      ? "Erstattung nach Beleg"
      : [
          v.aktuell === null ? "Heute gilt noch kein Satz" : "Kilometergeld",
          kuenftig ? `ab ${deutsch(kuenftig.gueltigAb)}: ${kmSatzText(kuenftig.centJeKm)}` : null,
        ]
          .filter(Boolean)
          .join(" · ");

  async function sende(pfad: string, methode: "PUT" | "POST", rumpf: unknown, erfolg: string) {
    setLaeuft(true);
    setMeldung(null);
    const antwort = await sendeAnfrage(pfad, { methode, rumpf });
    setLaeuft(false);
    if (!antwort.ok) return setMeldung({ art: "fehler", text: antwort.meldung });
    setOffen(false);
    kurzmeldung.ok(erfolg);
    router.refresh();
  }

  function speichereSatz(e: FormEvent) {
    e.preventDefault();
    const gelesen = leseKmSatz(satz);
    if ("fehler" in gelesen) return setMeldung({ art: "fehler", text: gelesen.fehler });
    void sende(`${PFAD}/${v.id}/satz`, "POST", { centJeKm: gelesen.wert, gueltigAb: ab }, `${v.bezeichnung}: ${kmSatzText(gelesen.wert)} ab ${deutsch(ab)}.`);
  }

  return (
    <div>
      <button
        type="button"
        onClick={() => {
          setName(v.bezeichnung);
          setSatz("");
          setAb(heute);
          setMeldung(null);
          setOffen(true);
        }}
        className="flex min-h-12 w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-surface focus-visible:bg-surface focus-visible:-outline-offset-2"
      >
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-ink">{v.bezeichnung}</span>
          <span className="block text-sm text-ink-2">{unterzeile}</span>
        </span>
        {!v.aktiv ? (
          <Badge>abgeschaltet</Badge>
        ) : (
          v.aktuell !== null && <span className="shrink-0 text-sm font-semibold tabular-nums">{kmSatzText(v.aktuell)}</span>
        )}
        <Icon name="weiter" className="h-4 w-4 shrink-0 text-ink-3" />
      </button>

      <Blatt offen={offen} onSchliessen={() => setOffen(false)} titel={v.bezeichnung}>
        {v.art === "KILOMETER" && (
          <form onSubmit={speichereSatz} className="grid gap-3">
            <SatzFelder id={`${id}-neu`} satz={satz} ab={ab} onSatz={setSatz} onAb={setAb} />
            <button type="submit" disabled={laeuft || !satz.trim() || !ab} className={`justify-self-end ${knopf("primaer")}`}>
              Neuen Satz speichern
            </button>
            {v.saetze.length > 0 && (
              <div className="rounded-xl bg-surface px-4 py-3">
                <p className="text-sm font-semibold">Bisherige Sätze</p>
                <ul className="mt-1 grid gap-0.5 text-sm text-ink-2">
                  {v.saetze.map((s, i) => (
                    <li key={s.eingetragenAm + i} className="flex justify-between gap-4">
                      {/* Am selben Tag zählt nur die jüngste Eintragung; die davor war eine Korrektur wert. */}
                      <span>{`ab ${deutsch(s.gueltigAb)}${v.saetze[i - 1]?.gueltigAb === s.gueltigAb ? " (ersetzt)" : ""}`}</span>
                      <span className="tabular-nums">{kmSatzText(s.centJeKm)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </form>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void sende(`${PFAD}/${v.id}`, "PUT", { bezeichnung: name }, `Heißt jetzt „${name.trim()}“.`);
          }}
          className={v.art === "KILOMETER" ? "mt-5 border-t border-hairline pt-4" : ""}
        >
          <label htmlFor={`${id}-name`} className="block text-sm font-semibold">
            Name
          </label>
          <div className="flex items-end gap-2">
            <input
              id={`${id}-name`}
              value={name}
              maxLength={VERKEHRSMITTEL_NAME_MAX}
              autoComplete="off"
              onChange={(e) => setName(e.target.value)}
              className={`${FELD} min-w-0 flex-1`}
            />
            <button type="submit" disabled={laeuft || !name.trim() || name.trim() === v.bezeichnung} className={knopf("sekundaer")}>
              Umbenennen
            </button>
          </div>
        </form>
        <MeldungsBox meldung={meldung} className="mt-4" />
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-hairline pt-4">
          <p className="min-w-0 flex-1 basis-56 text-sm text-ink-2">
            {v.aktiv ? "Abgeschaltet steht es in neuen Anträgen nicht mehr zur Wahl. Bestehende Anträge bleiben, wie sie sind." : "Steht zurzeit nicht zur Wahl."}
          </p>
          <button
            type="button"
            disabled={laeuft}
            onClick={() =>
              sende(`${PFAD}/${v.id}`, "PUT", { aktiv: !v.aktiv }, v.aktiv ? `„${v.bezeichnung}“ ist abgeschaltet.` : `„${v.bezeichnung}“ steht wieder zur Wahl.`)
            }
            className={knopf(v.aktiv ? "gefahrLeise" : "sekundaer")}
          >
            {v.aktiv ? "Abschalten" : "Wieder anbieten"}
          </button>
        </div>
      </Blatt>
    </div>
  );
}
