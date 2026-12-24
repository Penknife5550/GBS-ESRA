"use client";

import { useRouter } from "next/navigation";
import { useEffect, useTransition } from "react";
import { knopf } from "@/components/ui/knopf";
import { EINRICHTUNG } from "@/lib/constants";
import { OeffentlicheSeite, ZustandsSymbol } from "./anmelden/oeffentlich";

/**
 * Auffangseite für Fehler in Server- und Client-Komponenten.
 *
 * Ohne sie zeigt Next.js seine englische Standardfehlerseite — bei einem
 * Datenbankausfall also ausgerechnet dem Bewerber, mitten im Anmeldeformular.
 * Die Hausregel verlangt deutsche Fehlermeldungen; hier zählt sie am meisten.
 *
 * „Erneut versuchen" lädt die Seite beim Server neu und setzt erst dann die
 * Fehlergrenze zurück. Ein reines reset() rendert nur die Client-Seite erneut —
 * ein Server-Fehler (etwa die Datenbank kurz weg) bliebe stehen, obwohl er
 * längst behoben ist. Der Fehlercode (digest) ist derselbe, den Next.js im
 * Server-Log neben den Fehler schreibt; so lässt sich eine Meldung zuordnen,
 * ohne dass die Seite Einzelheiten preisgibt.
 */
export default function Fehlerseite({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const router = useRouter();
  const [laeuft, starte] = useTransition();

  useEffect(() => {
    console.error(error);
  }, [error]);

  function erneutVersuchen() {
    starte(() => {
      router.refresh();
      reset();
    });
  }

  return (
    <OeffentlicheSeite
      symbol={<ZustandsSymbol icon="hinweis" ton="critical" />}
      titel="Da ist etwas schiefgelaufen"
      satz="Wir konnten die Seite gerade nicht laden. Meistens hilft es, es noch einmal zu versuchen."
    >
      <button
        type="button"
        disabled={laeuft}
        onClick={erneutVersuchen}
        className={`${knopf("primaer", "gross")} mt-6`}
      >
        {laeuft ? "Wird geladen …" : "Erneut versuchen"}
      </button>
      <p className="mt-5 text-sm text-ink-2">
        Wenn das Problem bleibt, wenden Sie sich bitte an die Schulleitung der {EINRICHTUNG.name}
        {error.digest ? " und nennen Sie den Fehlercode." : "."}
      </p>
      {error.digest && (
        <p className="mt-2 text-sm text-ink-2">
          Fehlercode: <span className="font-mono text-ink">{error.digest}</span>
        </p>
      )}
    </OeffentlicheSeite>
  );
}
