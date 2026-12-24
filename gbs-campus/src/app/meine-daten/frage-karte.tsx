"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { sendeAnfrage } from "@/lib/api-client";
import type { SelbstStatus } from "@/lib/selbstbestaetigung";
import { knopf } from "@/components/ui/knopf";
import { MeldungsBox, type Meldung } from "@/components/ui/meldung";
import { JetztDranKasten } from "@/components/ui/prozessleiste";
import type { JetztDran } from "@/lib/klarer-weg";
import { TeamsLink } from "./links";

export type Frage = { terminId: string; abgemeldet: boolean; aufzeichnungLink: string | null };

// Die beiden Antworten sind genau die Selbstbestätigungen (SELBST_STATUS):
// „entschuldigt“ entscheidet die Schule, „gefehlt“ meldet niemand über sich selbst.
type Antworten = { status: SelbstStatus; text: string; art: "primaer" | "sekundaer" }[];
const ANTWORTEN: Antworten = [
  { status: "ANWESEND", text: "Ja, ich war da", art: "primaer" },
  { status: "NACHGEARBEITET", text: "Nachgearbeitet", art: "sekundaer" },
];
// Wer sich abgemeldet hatte, wird nach dem Nacharbeiten gefragt.
const ANTWORTEN_ABGEMELDET: Antworten = [
  { status: "NACHGEARBEITET", text: "Ja, nachgearbeitet", art: "primaer" },
  { status: "ANWESEND", text: "Ich war doch da", art: "sekundaer" },
];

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
          aktion={
            <>
              {(frage.abgemeldet ? ANTWORTEN_ABGEMELDET : ANTWORTEN).map((a) => (
                <button
                  key={a.status}
                  type="button"
                  disabled={laeuft}
                  onClick={() => antworten(frage.terminId, a.status)}
                  className={`${knopf(a.art)} max-sm:flex-1`}
                >
                  {a.text}
                </button>
              ))}
              {frage.abgemeldet && frage.aufzeichnungLink && <TeamsLink href={frage.aufzeichnungLink}>Aufzeichnung ansehen</TeamsLink>}
            </>
          }
        />
      ) : (
        <JetztDranKasten dran={danach} />
      )}
    </>
  );
}
