"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { sendeAnfrage } from "@/lib/api-client";
import { knopf } from "@/components/ui/knopf";
import { kurzmeldung } from "@/components/ui/kurzmeldung";

/**
 * „Möchte keine Infomails“ in der Akte — für alle, die anrufen, statt auf den Link
 * zu klicken. Wer gerade zur Schule gehört, bekommt sie trotzdem (`gehoertDazu`);
 * die Seite zeigt den Schalter dort nur, wenn schon etwas eingetragen ist.
 */
export function InfomailsSchalter({
  personId,
  abbestelltAm,
  gehoertDazu,
  darfAendern,
}: {
  personId: string;
  /** Fertig formatiert, oder null. */
  abbestelltAm: string | null;
  gehoertDazu: boolean;
  darfAendern: boolean;
}) {
  const router = useRouter();
  const [laeuft, setLaeuft] = useState(false);

  async function setze() {
    setLaeuft(true);
    const antwort = await sendeAnfrage(`/api/personen/${personId}/infomails`, {
      methode: "PUT",
      rumpf: { abbestellt: abbestelltAm === null },
    });
    setLaeuft(false);
    if (!antwort.ok) return kurzmeldung.warnung(antwort.meldung);
    kurzmeldung.ok(abbestelltAm === null ? "Eingetragen: keine Infomails mehr." : "Eingetragen: bekommt wieder Infomails.");
    router.refresh();
  }

  return (
    <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-ink-2">
      <p className="min-w-0 flex-1 basis-40">
        {abbestelltAm === null
          ? "Bekommt Infomails."
          : gehoertDazu
            ? `Infomails abbestellt am ${abbestelltAm}. Gehört wieder zur Schule und bekommt sie deshalb.`
            : `Infomails abbestellt am ${abbestelltAm}.`}
      </p>
      {darfAendern && (
        <button type="button" onClick={setze} disabled={laeuft} className={knopf("leise", "klein")}>
          {abbestelltAm === null ? "Abbestellen" : "Wieder bestellen"}
        </button>
      )}
    </div>
  );
}
