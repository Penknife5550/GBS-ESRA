"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { sendeAnfrage } from "@/lib/api-client";
import { knopf } from "@/components/ui/knopf";
import { kurzmeldung } from "@/components/ui/kurzmeldung";

/** Zieht einen noch nicht genehmigten Antrag zurück. Mit Rückfrage, weil auch die Belege gelöscht werden. */
export function ZurueckziehenKnopf({ antragId, betrag }: { antragId: string; betrag: string }) {
  const router = useRouter();
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);

  async function zurueckziehen() {
    if (!confirm(`Antrag über ${betrag} zurückziehen? Er wird samt hochgeladener Belege gelöscht; beantragen können Sie die Abende danach wieder.`)) return;
    setLaeuft(true);
    setFehler(null);
    const antwort = await sendeAnfrage(`/api/dozent/honorar/antrag/${antragId}`, { methode: "DELETE" });
    setLaeuft(false);
    if (!antwort.ok) return setFehler(antwort.meldung);
    kurzmeldung.ok("Der Antrag ist zurückgezogen.");
    router.refresh();
  }

  return (
    <>
      <button type="button" onClick={zurueckziehen} disabled={laeuft} className={knopf("gefahrLeise", "klein")}>
        {laeuft ? "Wird zurückgezogen …" : "Zurückziehen"}
      </button>
      {fehler && (
        <p role="alert" className="basis-full rounded-lg bg-critical-soft px-3 py-2 text-sm text-ink">
          {fehler}
        </p>
      )}
    </>
  );
}
