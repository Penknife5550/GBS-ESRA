"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { sendeAnfrage } from "@/lib/api-client";
import type { AuswahlDaten, GruppenFehler } from "@/lib/gruppen";
import { GruppenWahl } from "@/components/auswahl/gruppen-wahl";
import { PersonenListe } from "@/components/auswahl/personen-liste";
import { knopf } from "@/components/ui/knopf";
import { kurzmeldung } from "@/components/ui/kurzmeldung";
import { Abschnitt } from "@/components/ui/liste";
import { MeldungsBox, type Meldung } from "@/components/ui/meldung";
import { GruppenFelder, feldFehler, type GruppenWerte } from "../gruppen-felder";

const KARTE = "rounded-xl bg-card px-4 py-5 ring-1 ring-hairline sm:px-5";

export function NeueGruppe({ daten }: { daten: AuswahlDaten }) {
  const router = useRouter();
  const [werte, setWerte] = useState<GruppenWerte>({ name: "", beschreibung: "" });
  const [gewaehlt, setGewaehlt] = useState<Set<string>>(new Set());
  const [fehler, setFehler] = useState<GruppenFehler>({});
  const [meldung, setMeldung] = useState<Meldung | null>(null);
  const [laeuft, setLaeuft] = useState(false);

  async function anlegen(e: FormEvent) {
    e.preventDefault();
    setLaeuft(true);
    setMeldung(null);
    const antwort = await sendeAnfrage<{ id: string }>("/api/gruppen", {
      methode: "POST",
      rumpf: { ...werte, personIds: [...gewaehlt] },
    });
    setLaeuft(false);
    if (!antwort.ok) {
      setFehler(feldFehler(antwort.details));
      return setMeldung({ art: "fehler", text: antwort.meldung });
    }
    kurzmeldung.ok(`Die Gruppe „${werte.name.trim()}“ ist angelegt.`);
    router.push(`/verwaltung/gruppen/${antwort.daten.id}`);
  }

  return (
    <form onSubmit={anlegen} noValidate aria-busy={laeuft}>
      <div className={KARTE}>
        <GruppenFelder
          werte={werte}
          fehler={fehler}
          onAendern={(neu) => {
            setWerte(neu);
            setFehler({});
          }}
        />
      </div>

      <Abschnitt titel="Wer gehört dazu?" />
      <div className={KARTE}>
        <GruppenWahl gruppen={daten.gruppen} gewaehlt={gewaehlt} onAendern={setGewaehlt} />
        <div className="mt-5">
          <PersonenListe daten={daten} gewaehlt={gewaehlt} onAendern={setGewaehlt} />
        </div>
      </div>

      <MeldungsBox meldung={meldung} className="mt-5" />
      <button type="submit" disabled={laeuft || !werte.name.trim()} className={`${knopf("primaer")} mt-5`}>
        {laeuft ? "Wird angelegt …" : gewaehlt.size === 0 ? "Gruppe anlegen" : `Gruppe mit ${gewaehlt.size === 1 ? "1 Person" : `${gewaehlt.size} Personen`} anlegen`}
      </button>
    </form>
  );
}
