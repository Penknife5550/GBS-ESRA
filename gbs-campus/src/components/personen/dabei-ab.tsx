"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { sendeAnfrage } from "@/lib/api-client";
import { Blatt } from "@/components/ui/blatt";
import { knopf } from "@/components/ui/knopf";
import { kurzmeldung } from "@/components/ui/kurzmeldung";
import { MeldungsBox, type Meldung } from "@/components/ui/meldung";

/**
 * „Dabei ab 10.11.2026“ im Semester der Akte: Wer später dazukam, dem zählen die
 * Abende davor nicht. Der Knopf steht über der Anwesenheit, weil dort die Frage
 * entsteht („Warum fehlt sie an sieben Abenden?“).
 */
export function DabeiAb({
  teilnahmeId,
  dabeiAb,
  von,
  bis,
}: {
  teilnahmeId: string;
  /** Als „JJJJ-MM-TT“; leer = von Anfang an. */
  dabeiAb: string;
  von: string;
  bis: string;
}) {
  const router = useRouter();
  const [offen, setOffen] = useState(false);
  const [tag, setTag] = useState(dabeiAb);
  const [meldung, setMeldung] = useState<Meldung | null>(null);
  const [laeuft, setLaeuft] = useState(false);

  async function sichere(wert: string) {
    setLaeuft(true);
    setMeldung(null);
    const antwort = await sendeAnfrage<{ dabeiAb: string }>(`/api/teilnahmen/${teilnahmeId}/dabei-ab`, {
      methode: "PUT",
      rumpf: { dabeiAb: wert },
    });
    setLaeuft(false);
    if (!antwort.ok) return setMeldung({ art: "fehler", text: antwort.meldung });
    setOffen(false);
    kurzmeldung.ok(antwort.daten.dabeiAb ? "Gespeichert. Die Abende davor zählen nicht." : "Gespeichert. Alle Abende zählen.");
    router.refresh();
  }

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setTag(dabeiAb);
          setMeldung(null);
          setOffen(true);
        }}
        className="font-medium underline underline-offset-2 hover:no-underline"
      >
        {dabeiAb ? "Beginn ändern" : "Später dazugekommen?"}
      </button>

      <Blatt offen={offen} onSchliessen={() => setOffen(false)} titel="Ab wann dabei?">
        <form
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            sichere(tag);
          }}
        >
          <label htmlFor={`dabei-ab-${teilnahmeId}`} className="block text-sm font-semibold">
            Erster Tag im Semester
          </label>
          <input
            id={`dabei-ab-${teilnahmeId}`}
            type="date"
            value={tag}
            min={von}
            max={bis}
            onChange={(e) => {
              setTag(e.target.value);
              setMeldung(null);
            }}
            aria-describedby={`dabei-ab-${teilnahmeId}-hinweis`}
            className="mt-1.5 min-h-11 w-full rounded-lg border border-ink-2 bg-card px-3 py-2.5 text-base sm:w-56 sm:text-sm"
          />
          <p id={`dabei-ab-${teilnahmeId}-hinweis`} className="mt-2 text-sm text-ink-2">
            Abende davor zählen nicht, weder als versäumt noch als offen. War die Person an einem davon schon da, zählt dieser
            Abend mit.
          </p>
          <MeldungsBox meldung={meldung} className="mt-3" />
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            {dabeiAb && (
              <button type="button" onClick={() => sichere("")} disabled={laeuft} className={knopf("sekundaer")}>
                Von Anfang an dabei
              </button>
            )}
            <button type="submit" disabled={laeuft || tag === "" || tag === dabeiAb} className={knopf("primaer")}>
              {laeuft ? "Speichert …" : "Speichern"}
            </button>
          </div>
        </form>
      </Blatt>
    </>
  );
}
