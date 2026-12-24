"use client";

/** Gruppen in der Akte: worin die Person ist, und „Zuordnen“ mit einer Häkchenliste. */

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { sendeAnfrage } from "@/lib/api-client";
import { NeueGruppeFeld } from "@/components/auswahl/neue-gruppe-feld";
import { Blatt } from "@/components/ui/blatt";
import { knopf } from "@/components/ui/knopf";
import { kurzmeldung } from "@/components/ui/kurzmeldung";
import { Abschnitt, Gruppe } from "@/components/ui/liste";
import { MeldungsBox, type Meldung } from "@/components/ui/meldung";

type GruppeStand = { id: string; name: string; dabei: boolean };

export function PersonGruppen({
  person,
  gruppen,
  darfZuordnen,
}: {
  person: { id: string; name: string };
  gruppen: GruppeStand[];
  darfZuordnen: boolean;
}) {
  const router = useRouter();
  const drin = gruppen.filter((g) => g.dabei);
  const [offen, setOffen] = useState(false);
  const [gewaehlt, setGewaehlt] = useState<Set<string>>(new Set());
  const [meldung, setMeldung] = useState<Meldung | null>(null);
  const [laeuft, setLaeuft] = useState(false);

  function oeffnen() {
    setGewaehlt(new Set(drin.map((g) => g.id)));
    setMeldung(null);
    setOffen(true);
  }

  function schalte(id: string) {
    const neu = new Set(gewaehlt);
    if (!neu.delete(id)) neu.add(id);
    setGewaehlt(neu);
  }

  async function speichern() {
    setLaeuft(true);
    const antwort = await sendeAnfrage(`/api/personen/${person.id}/gruppen`, {
      methode: "PUT",
      rumpf: { gruppenIds: [...gewaehlt] },
    });
    setLaeuft(false);
    if (!antwort.ok) return setMeldung({ art: "fehler", text: antwort.meldung });
    setOffen(false);
    kurzmeldung.ok("Gruppen gespeichert.");
    router.refresh();
  }

  return (
    <>
      <Abschnitt
        titel="Gruppen"
        aktion={
          darfZuordnen ? (
            <button type="button" onClick={oeffnen} className="underline hover:no-underline">
              Zuordnen
            </button>
          ) : undefined
        }
      />
      <Gruppe>
        {drin.length === 0 ? (
          <p className="px-4 py-3.5 text-sm text-ink-2">In keiner eigenen Gruppe.</p>
        ) : (
          <ul className="flex flex-wrap gap-2 px-4 py-3">
            {drin.map((g) => (
              <li key={g.id}>
                <Link
                  href={`/verwaltung/gruppen/${g.id}`}
                  className="inline-flex min-h-8 items-center rounded-full bg-neutral-soft px-3 text-sm font-medium underline-offset-4 hover:underline"
                >
                  {g.name}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Gruppe>

      <Blatt
        offen={offen}
        onSchliessen={() => setOffen(false)}
        titel={`Gruppen von ${person.name}`}
        fuss={
          gruppen.length > 0 ? (
            <>
              <button type="button" onClick={() => setOffen(false)} className={knopf("leise")}>
                Abbrechen
              </button>
              <button type="button" onClick={speichern} disabled={laeuft} className={knopf("primaer")}>
                {laeuft ? "Wird gespeichert …" : "Speichern"}
              </button>
            </>
          ) : undefined
        }
      >
        {gruppen.length > 0 && (
          <ul className="mb-5 max-h-80 divide-y divide-hairline overflow-y-auto rounded-lg ring-1 ring-hairline">
            {gruppen.map((g) => (
              <li key={g.id}>
                <label className="flex min-h-11 cursor-pointer items-center gap-3 px-3 text-sm font-medium hover:bg-surface">
                  <input type="checkbox" checked={gewaehlt.has(g.id)} onChange={() => schalte(g.id)} className="h-5 w-5 accent-action" />
                  {g.name}
                </label>
              </li>
            ))}
          </ul>
        )}
        {offen && (
          <NeueGruppeFeld
            label={gruppen.length > 0 ? "Oder neue Gruppe" : "Es gibt noch keine Gruppe. Wie soll die erste heißen?"}
            personIds={[person.id]}
            onAngelegt={(g) => {
              setGewaehlt((alt) => new Set(alt).add(g.id));
              kurzmeldung.ok(`Die Gruppe „${g.name}“ ist angelegt, ${person.name} ist darin.`);
              router.refresh();
            }}
          />
        )}
        <MeldungsBox meldung={meldung} className="mt-4" />
      </Blatt>
    </>
  );
}
