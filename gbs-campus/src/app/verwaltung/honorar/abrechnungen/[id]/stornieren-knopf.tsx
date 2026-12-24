"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { sendeAnfrage } from "@/lib/api-client";
import { kurzmeldung } from "@/components/ui/kurzmeldung";

/**
 * Storniert eine OFFENE Abrechnung der Schule oder einen zurückgegebenen Antrag (M11): Die Abrechnung wird gelöscht, ihre
 * Abende sind wieder offen und lassen sich — etwa nach einer Korrektur der
 * Dozentenzuordnung im Stundenplan — neu abrechnen. Mit Rückfrage (Hausregel vor
 * destruktiven Aktionen); danach zurück zur Übersicht des Semesters, weil es die
 * Detailseite nicht mehr gibt. Selten und folgenreich, deshalb ruhig am Ende der
 * Seite statt neben der Hauptaktion (Oberflächenplan 09/2026).
 */
export function StornierenKnopf({
  abrechnungId,
  semesterId,
  abende,
  betrag,
}: {
  abrechnungId: string;
  semesterId: string;
  abende: number;
  betrag: string;
}) {
  const router = useRouter();
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);

  async function stornieren() {
    if (
      !confirm(
        `Abrechnung stornieren (${abende === 1 ? "1 Abend" : `${abende} Abende`}, ${betrag})? Die Abrechnung wird ` +
          `gelöscht, ihre Abende sind danach wieder offen und lassen sich neu abrechnen — z. B. nach einer ` +
          `Korrektur der Dozentenzuordnung im Stundenplan. Der Vorgang steht im Protokoll.`,
      )
    ) {
      return;
    }
    setLaeuft(true);
    setFehler(null);

    const antwort = await sendeAnfrage(`/api/honorar/abrechnungen/${abrechnungId}`, { methode: "DELETE" });

    if (!antwort.ok) {
      setLaeuft(false);
      setFehler(antwort.meldung);
      return;
    }
    kurzmeldung.ok("Die Abrechnung ist storniert. Ihre Abende sind wieder offen.");
    router.push(`/verwaltung/honorar/abrechnungen?semester=${semesterId}`);
  }

  return (
    <div>
      <button
        type="button"
        onClick={stornieren}
        disabled={laeuft}
        className="-ml-3 inline-flex h-11 items-center rounded-lg px-3 text-sm font-medium text-critical hover:bg-critical-soft disabled:cursor-not-allowed disabled:opacity-60 lg:h-9"
      >
        {laeuft ? "Storniere …" : "Abrechnung stornieren …"}
      </button>
      {fehler && (
        <p role="alert" className="mt-3 rounded-lg bg-critical-soft px-3 py-2 text-sm text-ink">
          {fehler}
        </p>
      )}
    </div>
  );
}
