"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { sendeAnfrage } from "@/lib/api-client";
import { knopf } from "@/components/ui/knopf";

/**
 * Sendet einen Beleg, der bei DMS oder Finanzbuchhaltung nicht angekommen ist, mit
 * derselben Beleg-Nr erneut (M12) — für Abrechnungen (Zahlungsbeleg) und
 * Honorarsätze. Steht neben dem offenen Versand. Mit Rückfrage, weil der Beleg das Haus verlässt (beim
 * Zahlungsbeleg samt IBAN). Nach Erfolg lädt die Seite neu und zeigt „gesendet“.
 * Selten gebraucht, deshalb als kleiner heller Knopf (Oberflächenplan 09/2026);
 * `haupt`, wenn genau das der nächste Schritt ist.
 */
export function BelegNachsendenKnopf({ pfad, rumpf, rueckfrage, haupt }: { pfad: string; rumpf?: Record<string, string>; rueckfrage: string; haupt?: boolean }) {
  const router = useRouter();
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);

  async function nachsenden() {
    if (!confirm(rueckfrage)) return;
    setLaeuft(true);
    setFehler(null);

    const antwort = await sendeAnfrage(pfad, { methode: "POST", rumpf, zeitgrenzeMs: 60_000 });
    setLaeuft(false);

    if (!antwort.ok) {
      setFehler(antwort.meldung);
      return;
    }
    router.refresh();
  }

  return (
    <span className={`flex flex-col items-start gap-1 ${haupt ? "" : "mt-2"}`}>
      <button type="button" onClick={nachsenden} disabled={laeuft} className={haupt ? knopf("primaer") : knopf("sekundaer", "klein")}>
        {laeuft ? "Sende …" : "Beleg erneut senden"}
      </button>
      {fehler && (
        <span role="alert" className="text-xs text-critical">
          {fehler}
        </span>
      )}
    </span>
  );
}
