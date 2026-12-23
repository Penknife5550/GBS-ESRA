"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { sendeAnfrage } from "@/lib/api-client";
import { SELBST_STATUS, type SelbstStatus } from "@/lib/selbstbestaetigung";
import { knopf } from "@/components/ui/knopf";
import { MeldungsBox, type Meldung } from "@/components/ui/meldung";
import { JetztDranKasten } from "@/components/ui/prozessleiste";
import type { JetztDran } from "@/lib/klarer-weg";

export type Frage = { terminId: string };

// Die beiden Antworten sind genau die Selbstbestätigungen (SELBST_STATUS):
// „entschuldigt“ entscheidet die Schule, „gefehlt“ meldet niemand über sich selbst.
const ANTWORT: Record<SelbstStatus, { text: string; art: "primaer" | "sekundaer" }> = {
  ANWESEND: { text: "Ja, ich war da", art: "primaer" },
  NACHGEARBEITET: { text: "Nachgearbeitet", art: "sekundaer" },
};

/**
 * „Jetzt dran“ auf der Übersicht. Steht ein gehaltener Abend ohne Eintrag offen,
 * ist die Frage der Schritt und wird mit einem Tippen im Kasten beantwortet —
 * dieselbe Route und dieselben Regeln wie die Liste unter „Abende“
 * (`/api/meine-daten/anwesenheit`). Nach der Antwort steht sofort da, was danach
 * kommt (`danach`); bei einem Fehler kehrt die Frage zurück.
 */
export function FrageKarte({ frage, dran, danach }: { frage: Frage | null; dran: JetztDran; danach: JetztDran }) {
  const router = useRouter();
  const [laeuft, setLaeuft] = useState(false);
  // Optimistisch ausgeblendet, bis die Seite den neuen Stand geladen hat.
  const [beantwortet, setBeantwortet] = useState<string | null>(null);
  const [meldung, setMeldung] = useState<Meldung | null>(null);

  async function antworten(terminId: string, status: SelbstStatus) {
    if (laeuft) return;
    setLaeuft(true);
    setMeldung(null);
    setBeantwortet(terminId);
    const antwort = await sendeAnfrage<{ status: string }>("/api/meine-daten/anwesenheit", {
      methode: "POST",
      rumpf: { terminId, status },
    });
    setLaeuft(false);
    if (!antwort.ok) {
      setBeantwortet(null); // Rücknahme
      setMeldung({ art: "fehler", text: antwort.meldung });
      // Hat die Schule inzwischen erfasst, zeigt der frische Stand es.
      if (antwort.status === 409) router.refresh();
      return;
    }
    setMeldung({ art: "ok", text: "Danke, Ihre Bestätigung ist gespeichert." });
    router.refresh();
  }

  const offen = frage && frage.terminId !== beantwortet;
  return (
    <>
      <MeldungsBox meldung={meldung} />
      {offen ? (
        <JetztDranKasten
          dran={dran}
          aktion={SELBST_STATUS.map((status) => (
            <button
              key={status}
              type="button"
              disabled={laeuft}
              onClick={() => antworten(frage.terminId, status)}
              className={`${knopf(ANTWORT[status].art)} max-sm:flex-1`}
            >
              {ANTWORT[status].text}
            </button>
          ))}
        />
      ) : (
        <JetztDranKasten dran={danach} />
      )}
    </>
  );
}
