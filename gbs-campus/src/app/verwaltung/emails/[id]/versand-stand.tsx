"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { sendeAnfrage } from "@/lib/api-client";
import { knopf } from "@/components/ui/knopf";
import { kurzmeldung } from "@/components/ui/kurzmeldung";

/** Lädt die Zahlen nach, solange der Versand läuft — und nur, wenn die Seite zu sehen ist. */
export function HaeltAktuell() {
  const router = useRouter();
  useEffect(() => {
    const takt = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, 4_000);
    return () => clearInterval(takt);
  }, [router]);
  return null;
}

export function ErneutSenden({ infomailId, text, unklar }: { infomailId: string; text: string; unklar: boolean }) {
  const router = useRouter();
  const [laeuft, setLaeuft] = useState(false);

  async function senden() {
    if (
      unklar &&
      !confirm("Bei mindestens einer E-Mail ist unklar, ob sie schon angekommen ist.\n\nTrotzdem erneut senden? Sie käme dann vielleicht doppelt an.")
    ) {
      return;
    }
    setLaeuft(true);
    const antwort = await sendeAnfrage<{ wartend: number }>(`/api/infomails/${infomailId}/erneut`, { methode: "POST" });
    setLaeuft(false);
    if (!antwort.ok) return kurzmeldung.warnung(antwort.meldung);
    if (antwort.daten.wartend === 0) kurzmeldung.warnung("Es gab nichts zu senden: Die Personen gehören nicht mehr zu den Empfängern.");
    else kurzmeldung.ok("Der Versand läuft weiter.");
    router.refresh();
  }

  return (
    <button type="button" onClick={senden} disabled={laeuft} className={knopf("primaer")}>
      {laeuft ? "Wird übergeben …" : text}
    </button>
  );
}
