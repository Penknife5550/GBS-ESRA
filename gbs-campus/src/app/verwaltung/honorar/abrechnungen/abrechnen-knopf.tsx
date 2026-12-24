"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { sendeAnfrage } from "@/lib/api-client";
import { knopf } from "@/components/ui/knopf";

type Antwort = { abrechnungId: string; abende: number; summe: number };

/**
 * Erstellt eine Abrechnung für einen Dozenten im Semester (friert die offenen
 * Abende ein) und springt danach in die Detailansicht. Bewusst mit Rückfrage,
 * weil die Abrechnung die Beträge festschreibt — die Rückfrage nennt Dozent,
 * Abende und Betrag, das aria-label den Dozenten (in der Liste steht der Knopf in
 * jeder Zeile). Abende und Summe gehen mit: Hat sich der Stand seit dem Laden
 * geändert, legt der Server nichts an (409) — festgeschrieben wird nur, was die
 * Rückfrage genannt hat. Hell statt dunkel, weil er in jeder Zeile mit offenen
 * Abenden steht (Oberflächenplan 09/2026: höchstens ein dunkler Knopf je Seite).
 */
export function AbrechnenKnopf({
  dozentId,
  semesterId,
  dozentName,
  abende,
  summe,
  betrag,
}: {
  dozentId: string;
  semesterId: string;
  dozentName: string;
  abende: number;
  /** Summe in Euro (ganzzahlig), wie sie `betrag` formatiert nennt. */
  summe: number;
  betrag: string;
}) {
  const router = useRouter();
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);

  async function abrechnen() {
    if (
      !confirm(
        `Abrechnung für ${dozentName} erstellen (${abende === 1 ? "1 Abend" : `${abende} Abende`}, ${betrag})? ` +
          `Alle offenen Abende dieses Dozenten im Semester werden zusammengefasst und die Beträge festgeschrieben. ` +
          `Fahrtkosten kann nur der Dozent selbst beantragen. Genehmigen muss die Schulleitung.`,
      )
    ) {
      return;
    }
    setLaeuft(true);
    setFehler(null);

    const antwort = await sendeAnfrage<Antwort>("/api/honorar/abrechnungen", {
      methode: "POST",
      rumpf: { dozentId, semesterId, erwarteteAbende: abende, erwarteteSumme: summe },
    });

    if (!antwort.ok) {
      setLaeuft(false);
      setFehler(antwort.meldung);
      return;
    }
    router.push(`/verwaltung/honorar/abrechnungen/${antwort.daten.abrechnungId}`);
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        onClick={abrechnen}
        disabled={laeuft}
        aria-label={`Abrechnen: ${dozentName}`}
        className={knopf("sekundaer")}
      >
        {laeuft ? "Rechne ab …" : "Abrechnen …"}
      </button>
      {fehler && (
        <span role="alert" className="max-w-[16rem] text-right text-xs text-critical">
          {fehler}
        </span>
      )}
    </div>
  );
}
