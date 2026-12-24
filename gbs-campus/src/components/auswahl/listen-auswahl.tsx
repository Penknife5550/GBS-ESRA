"use client";

/**
 * GBS Campus — Ankreuzen in der Personenliste
 *
 * Kästchen vor jeder Zeile und, sobald jemand angekreuzt ist, eine Leiste unten:
 * „3 ausgewählt · E-Mail schreiben · Zu Gruppe …“. So wird aus einer gefilterten
 * Liste mit zwei Klicks eine Gruppe oder eine Infomail.
 */

import { useState } from "react";
import { useRouter } from "next/navigation";
import { sendeAnfrage } from "@/lib/api-client";
import { hakenFuer, schalteUm } from "@/lib/gruppen";
import { Icon } from "@/components/icons";
import { Blatt } from "@/components/ui/blatt";
import { knopf } from "@/components/ui/knopf";
import { kurzmeldung } from "@/components/ui/kurzmeldung";
import { MeldungsBox, type Meldung } from "@/components/ui/meldung";
import { Haekchen } from "./haekchen";
import { leereMerkliste, setzeMerkliste, useMerkliste } from "./merkliste";
import { NeueGruppeFeld } from "./neue-gruppe-feld";

/** Was das Konto mit einer Auswahl tun darf, und welche Gruppen es gibt. */
export type ListenAuswahl = { darfSenden: boolean; darfZuordnen: boolean; gruppen: { id: string; name: string }[] };

export function PersonHaken({ id, name }: { id: string; name: string }) {
  const gemerkt = useMerkliste();
  return (
    <label className="grid w-12 shrink-0 cursor-pointer place-items-center hover:bg-surface">
      <Haekchen
        stand={gemerkt.has(id) ? "alle" : "keine"}
        aria-label={`${name} auswählen`}
        onWechsel={() => setzeMerkliste(schalteUm([id], gemerkt))}
      />
    </label>
  );
}

export function AlleHaken({ ids, beschriftung }: { ids: string[]; beschriftung?: string }) {
  const gemerkt = useMerkliste();
  return (
    <label className={beschriftung ? "flex min-h-11 cursor-pointer items-center gap-3.5 px-3.5 text-sm font-medium" : "grid w-12 shrink-0 cursor-pointer place-items-center"}>
      <Haekchen
        stand={hakenFuer(ids, gemerkt)}
        disabled={ids.length === 0}
        aria-label={beschriftung ? undefined : `Alle ${ids.length} dieser Liste auswählen`}
        onWechsel={() => setzeMerkliste(schalteUm(ids, gemerkt))}
      />
      {beschriftung}
    </label>
  );
}

export function AuswahlLeiste({ darfSenden, darfZuordnen, gruppen }: ListenAuswahl) {
  const router = useRouter();
  const gemerkt = useMerkliste();
  const [offen, setOffen] = useState(false);
  const [meldung, setMeldung] = useState<Meldung | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  const personen = gemerkt.size === 1 ? "1 Person" : `${gemerkt.size} Personen`;

  function fertig(text: string) {
    kurzmeldung.ok(text);
    setOffen(false);
    setMeldung(null);
    leereMerkliste();
    router.refresh();
  }

  async function zuordnen(gruppe: { id: string; name: string }) {
    setLaeuft(true);
    const antwort = await sendeAnfrage<{ dazu: number }>(`/api/gruppen/${gruppe.id}/mitglieder`, {
      methode: "POST",
      rumpf: { dazu: [...gemerkt] },
    });
    setLaeuft(false);
    if (!antwort.ok) return setMeldung({ art: "fehler", text: antwort.meldung });
    const { dazu } = antwort.daten;
    fertig(
      dazu === 0
        ? `Alle Ausgewählten waren schon in „${gruppe.name}“.`
        : `${dazu === 1 ? "1 Person" : `${dazu} Personen`} in „${gruppe.name}“ aufgenommen.`,
    );
  }

  return (
    <>
      <div role="status" className={gemerkt.size > 0 ? "sticky bottom-3 z-30 mt-4" : "sr-only"}>
        {gemerkt.size > 0 && (
          <div className="flex flex-wrap items-center gap-2 rounded-xl bg-card px-4 py-3 shadow-overlay ring-1 ring-ink-2">
            <span className="mr-auto text-sm font-semibold">{personen} ausgewählt</span>
            <button type="button" onClick={leereMerkliste} className={knopf("leise")}>
              Aufheben
            </button>
            {darfZuordnen && (
              <button type="button" onClick={() => setOffen(true)} className={knopf("sekundaer")}>
                <Icon name="personen" className="h-4 w-4" />
                Zu Gruppe …
              </button>
            )}
            {darfSenden && (
              <button type="button" onClick={() => router.push("/verwaltung/emails/neu?an=auswahl")} className={knopf("sekundaer")}>
                <Icon name="senden" className="h-4 w-4" />
                E-Mail schreiben
              </button>
            )}
          </div>
        )}
      </div>
      <Blatt
        offen={offen}
        onSchliessen={() => {
          setOffen(false);
          setMeldung(null);
        }}
        titel={`${personen} zu einer Gruppe hinzufügen`}
      >
        {gruppen.length > 0 && (
          <>
            <p className="text-sm font-semibold">Vorhandene Gruppe</p>
            <ul className="mb-5 mt-1.5 max-h-72 divide-y divide-hairline overflow-y-auto rounded-lg ring-1 ring-hairline">
              {gruppen.map((g) => (
                <li key={g.id}>
                  <button
                    type="button"
                    disabled={laeuft}
                    onClick={() => zuordnen(g)}
                    className="flex min-h-11 w-full items-center gap-2 px-3 text-left text-sm font-medium hover:bg-surface focus-visible:-outline-offset-2 disabled:opacity-60"
                  >
                    <Icon name="plus" className="h-4 w-4 text-ink-2" />
                    {g.name}
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
        {offen && <NeueGruppeFeld personIds={[...gemerkt]} onAngelegt={(g) => fertig(`Die Gruppe „${g.name}“ ist angelegt, mit ${personen}.`)} />}
        <MeldungsBox meldung={meldung} className="mt-4" />
      </Blatt>
    </>
  );
}
