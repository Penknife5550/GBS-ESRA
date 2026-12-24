"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { MitgeteilterStand } from "@/lib/abend-aenderung";
import { sendeAnfrage } from "@/lib/api-client";
import { knopf } from "@/components/ui/knopf";
import { kurzmeldung } from "@/components/ui/kurzmeldung";

/**
 * „Keine E-Mail nötig“ neben der Erinnerung an eine Absage oder Verlegung: Es
 * wissen schon alle, etwa weil es am Abend davor gesagt wurde.
 */
export function MitteilungErledigt({ stand, danach }: { stand: MitgeteilterStand[]; /** Wohin danach; ohne Angabe bleibt man auf der Seite. */ danach?: string }) {
  const router = useRouter();
  const [laeuft, setLaeuft] = useState(false);

  async function erledige() {
    setLaeuft(true);
    const antwort = await sendeAnfrage<{ geschlossen: number }>("/api/stundenplan/mitteilung", { methode: "POST", rumpf: { stand } });
    setLaeuft(false);
    if (!antwort.ok) return kurzmeldung.warnung(antwort.meldung);
    if (antwort.daten.geschlossen === 0) kurzmeldung.warnung("Der Abend wurde inzwischen noch einmal geändert. Bitte sehen Sie nach.");
    else kurzmeldung.ok("Gut, es geht keine E-Mail raus.");
    if (danach) router.push(danach);
    router.refresh();
  }

  return (
    <button type="button" onClick={erledige} disabled={laeuft} className={knopf("sekundaer")}>
      Keine E-Mail nötig
    </button>
  );
}
