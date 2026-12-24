"use client";

/** Was sich an einer eigenen Gruppe ändern lässt: Personen dazu und weg, Name, löschen. */

import { useState } from "react";
import { useRouter } from "next/navigation";
import { sendeAnfrage } from "@/lib/api-client";
import type { AuswahlDaten, AuswahlGruppe, GruppenFehler } from "@/lib/gruppen";
import { GruppenWahl } from "@/components/auswahl/gruppen-wahl";
import { PersonenListe } from "@/components/auswahl/personen-liste";
import { Icon } from "@/components/icons";
import { Blatt } from "@/components/ui/blatt";
import { knopf } from "@/components/ui/knopf";
import { kurzmeldung } from "@/components/ui/kurzmeldung";
import { Menue } from "@/components/ui/menue";
import { MeldungsBox, type Meldung } from "@/components/ui/meldung";
import { GruppenFelder, feldFehler, type GruppenWerte } from "../gruppen-felder";

const personen = (n: number) => (n === 1 ? "1 Person" : `${n} Personen`);

export function PersonenHinzufuegen({ gruppe, daten, haupt = false }: { gruppe: AuswahlGruppe; daten: AuswahlDaten; haupt?: boolean }) {
  const router = useRouter();
  const [offen, setOffen] = useState(false);
  const [gewaehlt, setGewaehlt] = useState<Set<string>>(new Set());
  const [meldung, setMeldung] = useState<Meldung | null>(null);
  const [laeuft, setLaeuft] = useState(false);

  const drin = new Set(gruppe.personIds);
  const andere = daten.gruppen
    .filter((g) => g.schluessel !== gruppe.schluessel)
    .map((g) => ({ ...g, personIds: g.personIds.filter((id) => !drin.has(id)) }));

  function schliessen() {
    setOffen(false);
    setGewaehlt(new Set());
    setMeldung(null);
  }

  async function hinzufuegen() {
    setLaeuft(true);
    const antwort = await sendeAnfrage<{ dazu: number }>(`/api/gruppen/${gruppe.schluessel}/mitglieder`, {
      methode: "POST",
      rumpf: { dazu: [...gewaehlt] },
    });
    setLaeuft(false);
    if (!antwort.ok) return setMeldung({ art: "fehler", text: antwort.meldung });
    kurzmeldung.ok(`${personen(antwort.daten.dazu)} in „${gruppe.name}“ aufgenommen.`);
    schliessen();
    router.refresh();
  }

  return (
    <>
      <button type="button" onClick={() => setOffen(true)} className={knopf(haupt ? "primaer" : "sekundaer")}>
        <Icon name="plus" className="h-4 w-4" />
        Personen hinzufügen
      </button>
      <Blatt
        offen={offen}
        onSchliessen={schliessen}
        titel={`Personen zu „${gruppe.name}“ hinzufügen`}
        breit
        fuss={
          <>
            <button type="button" onClick={schliessen} className={knopf("leise")}>
              Abbrechen
            </button>
            <button type="button" onClick={hinzufuegen} disabled={laeuft || gewaehlt.size === 0} className={knopf("primaer")}>
              {laeuft ? "Wird gespeichert …" : gewaehlt.size === 0 ? "Hinzufügen" : `${personen(gewaehlt.size)} hinzufügen`}
            </button>
          </>
        }
      >
        {/* Erst beim Öffnen zeichnen: Die Liste enthält alle Personen. */}
        {offen && (
          <>
            <GruppenWahl gruppen={andere} gewaehlt={gewaehlt} onAendern={setGewaehlt} />
            <div className="mt-4">
              <PersonenListe
                daten={daten}
                gewaehlt={gewaehlt}
                onAendern={setGewaehlt}
                gesperrt={(p) => (drin.has(p.id) ? "schon dabei" : null)}
              />
            </div>
          </>
        )}
        <MeldungsBox meldung={meldung} className="mt-4" />
      </Blatt>
    </>
  );
}

export function MitgliedEntfernen({ gruppe, person }: { gruppe: AuswahlGruppe; person: { id: string; name: string } }) {
  const router = useRouter();
  const [laeuft, setLaeuft] = useState(false);

  async function entfernen() {
    setLaeuft(true);
    const antwort = await sendeAnfrage(`/api/gruppen/${gruppe.schluessel}/mitglieder`, { methode: "POST", rumpf: { weg: [person.id] } });
    setLaeuft(false);
    if (!antwort.ok) return kurzmeldung.warnung(antwort.meldung);
    // Ohne Rückfrage: Die Person bleibt, und wieder hinzufügen dauert einen Klick.
    kurzmeldung.ok(`${person.name} ist nicht mehr in „${gruppe.name}“.`);
    router.refresh();
  }

  return (
    <button
      type="button"
      onClick={entfernen}
      disabled={laeuft}
      aria-label={`${person.name} aus der Gruppe nehmen`}
      title="Aus der Gruppe nehmen"
      className="grid h-11 w-11 place-items-center rounded-lg text-ink-2 hover:bg-neutral-soft hover:text-ink disabled:opacity-50 lg:h-9 lg:w-9"
    >
      <Icon name="person-entfernen" className="h-[18px] w-[18px]" />
    </button>
  );
}

export function GruppenMenue({ gruppe }: { gruppe: AuswahlGruppe }) {
  const router = useRouter();
  const start: GruppenWerte = { name: gruppe.name, beschreibung: gruppe.beschreibung };
  const [offen, setOffen] = useState(false);
  const [werte, setWerte] = useState(start);
  const [fehler, setFehler] = useState<GruppenFehler>({});
  const [laeuft, setLaeuft] = useState(false);

  async function speichern() {
    setLaeuft(true);
    const antwort = await sendeAnfrage(`/api/gruppen/${gruppe.schluessel}`, { methode: "PUT", rumpf: werte });
    setLaeuft(false);
    if (!antwort.ok) {
      const felder = feldFehler(antwort.details);
      return setFehler(Object.keys(felder).length > 0 ? felder : { name: antwort.meldung });
    }
    setOffen(false);
    kurzmeldung.ok("Gespeichert.");
    router.refresh();
  }

  async function loeschen() {
    if (!confirm(`Die Gruppe „${gruppe.name}“ löschen?\n\nDie Personen und ihre Akten bleiben, nur die Zuordnung fällt weg.`)) return;
    const antwort = await sendeAnfrage(`/api/gruppen/${gruppe.schluessel}`, { methode: "DELETE" });
    if (!antwort.ok) return kurzmeldung.warnung(antwort.meldung);
    kurzmeldung.ok(`Die Gruppe „${gruppe.name}“ ist gelöscht.`);
    router.push("/verwaltung/gruppen");
    router.refresh();
  }

  return (
    <>
      <Menue
        punkte={[
          {
            text: "Umbenennen …",
            icon: "bearbeiten",
            aktion: () => {
              setWerte(start);
              setFehler({});
              setOffen(true);
            },
          },
          { text: "Gruppe löschen …", aktion: loeschen, gefahr: true, trenner: true },
        ]}
      />
      <Blatt
        offen={offen}
        onSchliessen={() => setOffen(false)}
        titel="Gruppe umbenennen"
        fuss={
          <>
            <button type="button" onClick={() => setOffen(false)} className={knopf("leise")}>
              Abbrechen
            </button>
            <button type="button" onClick={speichern} disabled={laeuft || !werte.name.trim()} className={knopf("primaer")}>
              {laeuft ? "Wird gespeichert …" : "Speichern"}
            </button>
          </>
        }
      >
        <GruppenFelder
          werte={werte}
          fehler={fehler}
          onAendern={(neu) => {
            setWerte(neu);
            setFehler({});
          }}
        />
      </Blatt>
    </>
  );
}
