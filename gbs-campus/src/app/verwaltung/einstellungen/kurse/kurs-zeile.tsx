"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { sendeAnfrage } from "@/lib/api-client";
import { KURSTITEL_MAX } from "@/lib/faecher";
import { Icon } from "@/components/icons";
import { Badge } from "@/components/ui/badges";
import { Blatt } from "@/components/ui/blatt";
import { knopf } from "@/components/ui/knopf";
import { kurzmeldung } from "@/components/ui/kurzmeldung";
import { MeldungsBox, type Meldung } from "@/components/ui/meldung";

/** Ein Kurs als Zeile; ein Klick öffnet das Blatt zum Umbenennen. */
export function KursZeile({
  id,
  titel,
  fach,
  halbjahr,
  doppelt,
}: {
  id: string;
  titel: string;
  fach: string;
  halbjahr: string;
  /** Ein anderer Kurs heißt genauso. */
  doppelt: boolean;
}) {
  const router = useRouter();
  const [offen, setOffen] = useState(false);
  const [neu, setNeu] = useState(titel);
  const [meldung, setMeldung] = useState<Meldung | null>(null);
  const [laeuft, setLaeuft] = useState(false);

  async function speichern(e: FormEvent) {
    e.preventDefault();
    setLaeuft(true);
    setMeldung(null);
    const antwort = await sendeAnfrage<{ titel: string }>(`/api/kurse/${id}`, { methode: "PUT", rumpf: { titel: neu } });
    setLaeuft(false);
    if (!antwort.ok) return setMeldung({ art: "fehler", text: antwort.meldung });
    setOffen(false);
    kurzmeldung.ok(`Der Kurs heißt jetzt „${antwort.daten.titel}“.`);
    router.refresh();
  }

  return (
    <div>
      <button
        type="button"
        onClick={() => {
          setNeu(titel);
          setMeldung(null);
          setOffen(true);
        }}
        className="flex min-h-12 w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-surface focus-visible:bg-surface focus-visible:-outline-offset-2"
      >
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-ink">{titel}</span>
          <span className="block text-sm text-ink-2">{[halbjahr, titel === fach ? null : fach].filter(Boolean).join(" · ")}</span>
        </span>
        {doppelt && <Badge ton="gelb">Name doppelt</Badge>}
        <Icon name="weiter" className="h-4 w-4 shrink-0 text-ink-3" />
      </button>

      <Blatt offen={offen} onSchliessen={() => setOffen(false)} titel="Kurs umbenennen">
        <form onSubmit={speichern}>
          <label htmlFor={`kurs-${id}`} className="block text-sm font-semibold">
            Name des Kurses
          </label>
          <input
            id={`kurs-${id}`}
            type="text"
            value={neu}
            maxLength={KURSTITEL_MAX}
            autoComplete="off"
            onChange={(e) => {
              setNeu(e.target.value);
              setMeldung(null);
            }}
            aria-describedby={`kurs-${id}-hinweis`}
            className="mt-1.5 min-h-11 w-full rounded-lg border border-ink-2 bg-card px-3 py-2.5 text-base sm:text-sm"
          />
          <p id={`kurs-${id}-hinweis`} className="mt-2 text-sm text-ink-2">
            {`Fach ${fach}, ${halbjahr}. Ausgestellte Zeugnisse behalten den bisherigen Namen.`}
          </p>
          <MeldungsBox meldung={meldung} className="mt-3" />
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <button type="button" onClick={() => setOffen(false)} className={knopf("sekundaer")}>
              Abbrechen
            </button>
            <button type="submit" disabled={laeuft || neu.trim() === titel} className={knopf("primaer")}>
              {laeuft ? "Speichert …" : "Speichern"}
            </button>
          </div>
        </form>
      </Blatt>
    </div>
  );
}
