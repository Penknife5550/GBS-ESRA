"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { sendeAnfrage } from "@/lib/api-client";
import { JetztDranKasten } from "@/components/ui/prozessleiste";
import { knopf } from "@/components/ui/knopf";
import { kurzmeldung } from "@/components/ui/kurzmeldung";
import { MeldungsBox, type Meldung } from "@/components/ui/meldung";

type Ergebnis = { uebernommen: number; ohneTeilnahmeform: number; zuletztAbgemeldet: number };

/**
 * Übernimmt aufgenommene Personen, die dem laufenden Semester noch nicht
 * zugeordnet sind. Das Ergebnis wird ausdrücklich gemeldet — auch die
 * Ausgelassenen, damit niemand glaubt, die Liste sei jetzt vollständig.
 * Zuletzt Abgemeldete („bin raus" oder keine Rückmeldung im Vorsemester) lässt
 * der Server bewusst aus; sie stehen darunter zum einzelnen Übernehmen.
 */
export function UebernehmenKnopf({ semesterId, anzahl }: { semesterId: string; anzahl: number }) {
  const router = useRouter();
  const [laeuft, setLaeuft] = useState(false);
  const [meldung, setMeldung] = useState<Meldung | null>(null);

  async function uebernehmen() {
    setLaeuft(true);
    setMeldung(null);

    const antwort = await sendeAnfrage<Ergebnis>(`/api/semester/${semesterId}/teilnehmer`, { methode: "POST" });
    setLaeuft(false);

    if (!antwort.ok) {
      setMeldung({ art: "fehler", text: antwort.meldung });
      return;
    }

    const { uebernommen, ohneTeilnahmeform, zuletztAbgemeldet } = antwort.daten;
    // Als Kurzmeldung: Ist niemand mehr offen, verschwindet dieser Kasten mit dem
    // Neuladen — und mit ihm stünde auch da, wer ausgelassen wurde.
    const melde = ohneTeilnahmeform > 0 || zuletztAbgemeldet > 0 ? kurzmeldung.warnung : kurzmeldung.ok;
    melde(
      // „0 Personen wurden übernommen" liest sich wie ein Fehlschlag, ist aber
      // der Normalfall beim zweiten Klick — oder wenn jemand zeitgleich
      // dasselbe getan hat.
      (uebernommen === 0
        ? ohneTeilnahmeform === 0 && zuletztAbgemeldet === 0
          ? "Es war niemand (mehr) zu übernehmen — die Liste ist vollständig."
          : "Es war niemand (mehr) zu übernehmen."
        : `${uebernommen} ${uebernommen === 1 ? "Person wurde" : "Personen wurden"} übernommen.`) +
      (ohneTeilnahmeform > 0
        ? ` ${ohneTeilnahmeform} ${ohneTeilnahmeform === 1 ? "Person hat" : "Personen haben"} keine Teilnahmeform hinterlegt und ${
            ohneTeilnahmeform === 1 ? "wurde" : "wurden"
          } ausgelassen — bitte in der Akte nachtragen.`
        : "") +
      (zuletztAbgemeldet > 0
        ? ` ${zuletztAbgemeldet} zuletzt ${zuletztAbgemeldet === 1 ? "abgemeldete Person wurde" : "abgemeldete Personen wurden"} bewusst ausgelassen — Sie können sie unten einzeln übernehmen.`
        : ""),
    );
    router.refresh();
  }

  return (
    <div className="mb-5">
      <JetztDranKasten
        dran={{
          satz: `${anzahl} ${anzahl === 1 ? "aufgenommene Person fehlt" : "aufgenommene Personen fehlen"} noch in diesem Semester`,
          bei: "Sie",
          unterzeile: `${anzahl === 1 ? "Sie steht" : "Sie stehen"} erst nach dem Übernehmen in der Liste, im Unterricht und in den Noten.`,
          dringlichkeit: "wait",
        }}
        aktion={
          <button type="button" onClick={uebernehmen} disabled={laeuft} className={knopf("primaer")}>
            {laeuft ? "Wird übernommen …" : "Ins Semester übernehmen"}
          </button>
        }
      />
      <MeldungsBox meldung={meldung} className="mt-2" />
    </div>
  );
}
