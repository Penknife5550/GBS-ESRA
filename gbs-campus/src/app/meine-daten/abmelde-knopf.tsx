"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { sendeAnfrage } from "@/lib/api-client";
import { knopf } from "@/components/ui/knopf";
import { MeldungsBox, type Meldung } from "@/components/ui/meldung";
import { StatusPunkt } from "@/components/ui/status-punkt";

/**
 * „Ich kann nicht kommen“ für einen ganzen Abend, mit einem Tippen und jederzeit
 * zurücknehmbar, bis er beginnt. Es wird bewusst nicht nach einem Grund gefragt:
 * „krank“ wäre eine Gesundheitsangabe, und für die Planung des Abends genügt, wer
 * fehlt. Ob jemand entschuldigt ist, entscheidet weiterhin die Schule.
 */
export function AbmeldeKnopf({
  terminId,
  abgemeldet,
  tag,
  klein = false,
}: {
  /** Irgendeine noch nicht begonnene Einheit des Abends. */
  terminId: string;
  abgemeldet: boolean;
  /** „Dienstag, 6. Oktober“ — für Vorlesesoftware, wenn mehrere Knöpfe auf der Seite stehen. */
  tag: string;
  /** In der Liste: kleiner und ohne Erklärung. */
  klein?: boolean;
}) {
  const router = useRouter();
  const [laeuft, setLaeuft] = useState(false);
  const [meldung, setMeldung] = useState<Meldung | null>(null);

  async function setze(kommt: boolean) {
    setLaeuft(true);
    setMeldung(null);
    const antwort = await sendeAnfrage<{ abgemeldet: boolean }>("/api/meine-daten/abmeldung", {
      methode: "POST",
      rumpf: { terminId, kommt },
    });
    setLaeuft(false);
    if (!antwort.ok) setMeldung({ art: "fehler", text: antwort.meldung });
    // Auch nach einem Fehler: Hat der Abend begonnen oder fällt er aus, zeigt es der frische Stand.
    router.refresh();
  }

  return (
    <div className={klein ? "" : "flex flex-col gap-2"}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {abgemeldet && <StatusPunkt ton="gelb">Sie sind abgemeldet</StatusPunkt>}
        <button
          type="button"
          onClick={() => setze(abgemeldet)}
          disabled={laeuft}
          aria-label={`${abgemeldet ? "Ich komme doch" : "Ich kann nicht kommen"}: ${tag}`}
          className={knopf("sekundaer", klein ? "klein" : "normal")}
        >
          {laeuft ? "Moment …" : abgemeldet ? "Ich komme doch" : "Ich kann nicht kommen"}
        </button>
      </div>
      {!klein && (
        <p className="text-sm text-ink-2">
          {abgemeldet ? "Schule und Dozent wissen Bescheid." : "Einen Grund brauchen wir nicht. Schule und Dozent sehen, dass Sie fehlen."}
        </p>
      )}
      <MeldungsBox meldung={meldung} className={klein ? "mt-2" : ""} />
    </div>
  );
}
