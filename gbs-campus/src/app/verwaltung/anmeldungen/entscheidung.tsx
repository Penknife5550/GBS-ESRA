"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { sendeAnfrage } from "@/lib/api-client";
import { Icon } from "@/components/icons";
import { Blatt } from "@/components/ui/blatt";
import { knopf } from "@/components/ui/knopf";
import { kurzmeldung } from "@/components/ui/kurzmeldung";

/**
 * „Aufnehmen“ und „Ablehnen …“ im Kasten „Jetzt dran“ der Anmeldung: Aufnehmen fragt
 * nach (die Bestätigung geht sofort per Mail raus), der Grund einer Ablehnung steht
 * im Blatt.
 *
 * Danach lädt die Seite von selbst neu und zeigt den nächsten Schritt. Das Ergebnis
 * steht als Kurzmeldung am Rahmen — mit einem Hinweis (Mail nicht zugestellt,
 * Ermäßigung vermerkt, kein Semester) so lange, bis es jemand schließt.
 */
export function Entscheidung({ anmeldungId, name }: { anmeldungId: string; name: string }) {
  const router = useRouter();
  const [ablehnen, setAblehnen] = useState(false);
  const [grund, setGrund] = useState("");
  const [laeuft, setLaeuft] = useState<"ANNEHMEN" | "ABLEHNEN" | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);

  async function entscheiden(entscheidung: "ANNEHMEN" | "ABLEHNEN") {
    if (entscheidung === "ANNEHMEN" && !confirm(`${name} aufnehmen? Die Aufnahmebestätigung geht sofort per E-Mail raus.`)) {
      return;
    }
    setLaeuft(entscheidung);
    setFehler(null);

    const antwort = await sendeAnfrage<{
      entschieden: boolean;
      mailGesendet: boolean | null;
      semesterZugeordnet: boolean | null;
      ermaessigungGesetzt: boolean | null;
    }>(
      `/api/anmeldungen/${anmeldungId}/entscheiden`,
      { methode: "POST", rumpf: entscheidung === "ANNEHMEN" ? { entscheidung } : { entscheidung, grund } },
    );

    if (!antwort.ok) {
      setLaeuft(null);
      setFehler(antwort.meldung);
      return;
    }

    const angenommen = entscheidung === "ANNEHMEN";
    const hinweise: string[] = [];

    // Der Schulleiter erfaehrt, wenn die Bestaetigung nicht rausging — sonst
    // haelt er jemanden fuer informiert, bei dem nie etwas ankam.
    if (antwort.daten.mailGesendet === false) {
      hinweise.push(
        `${name} wurde aufgenommen. Die Bestätigungsmail konnte aber nicht zugestellt werden — ` +
          "bitte persönlich Bescheid geben. Einzelheiten unter Verwaltung → Betrieb.",
      );
    }

    // Eine gesetzte Ehepartner-Ermäßigung ist eine finanzielle Änderung (halber
    // Beitrag) — der Bediener soll sie schwarz auf weiß sehen und einen falsch
    // angehakten Ehepartner-Haken bemerken können, statt dass sie unsichtbar
    // gesetzt wird.
    if (antwort.daten.ermaessigungGesetzt === true) {
      hinweise.push(
        `${name} wurde aufgenommen. Weil die Anmeldung eine gemeinsame Anmeldung mit dem Ehepartner ` +
          "angibt, wurde die Ehepartner-Ermäßigung (50 % Semesterbeitrag) am Konto vermerkt.",
      );
    }

    // Ohne Semester oder ohne Teilnahmeform entsteht keine Teilnahme — die
    // Person stünde dann auf keiner Liste. Das darf nicht stillschweigend
    // passieren.
    if (antwort.daten.semesterZugeordnet === false) {
      hinweise.push(
        `${name} konnte keinem Semester zugeordnet werden. ` +
          "Entweder ist kein Semester als laufend gesetzt oder es fehlt die Teilnahmeform. " +
          "Unter Personen → Dieses Semester lässt sich das nachholen.",
      );
    }

    if (hinweise.length > 0) kurzmeldung.warnung(hinweise.join(" "));
    else kurzmeldung.ok(angenommen ? `${name} ist aufgenommen.` : `Die Ablehnung für ${name} ist festgehalten.`);

    // Mit dem Neuladen verschwinden die Knöpfe (die Seite zeigt sie nur bei
    // EINGEREICHT) — samt dem, auf dem der Fokus liegt. Er ginge verloren, deshalb
    // vorher auf die Überschrift der Anmeldung. `laeuft` bleibt stehen: Bis dahin
    // sind beide Knöpfe gesperrt, eine zweite Mail kann niemand auslösen.
    setAblehnen(false);
    const ueberschrift = document.querySelector<HTMLElement>("main h1");
    if (ueberschrift) {
      ueberschrift.tabIndex = -1;
      // Erst nach dem Schließen des Blatts: Es gibt den Fokus an seinen Knopf zurück.
      setTimeout(() => ueberschrift.focus(), 0);
    }
    router.refresh();
  }

  return (
    <div className="w-full sm:w-auto">
      <div className="grid grid-cols-2 gap-2 sm:flex">
        <button
          type="button"
          onClick={() => {
            setFehler(null);
            setAblehnen(true);
          }}
          disabled={laeuft !== null}
          className={knopf("sekundaer")}
        >
          Ablehnen …
        </button>
        <button type="button" onClick={() => entscheiden("ANNEHMEN")} disabled={laeuft !== null} className={knopf("primaer")}>
          <Icon name="haken" className="h-4 w-4" />
          {laeuft === "ANNEHMEN" ? "Wird aufgenommen …" : "Aufnehmen"}
        </button>
      </div>
      {fehler && !ablehnen && (
        <p role="alert" className="mt-2 rounded-lg bg-critical-soft px-3 py-2 text-sm lg:max-w-md">
          {fehler}
        </p>
      )}

      <Blatt
        offen={ablehnen}
        onSchliessen={() => setAblehnen(false)}
        titel={`Anmeldung von ${name} ablehnen`}
        fuss={
          <>
            <button type="button" onClick={() => setAblehnen(false)} className={knopf("sekundaer")}>
              Abbrechen
            </button>
            <button
              type="button"
              onClick={() => entscheiden("ABLEHNEN")}
              disabled={laeuft !== null || grund.trim().length === 0}
              className={knopf("primaer")}
            >
              {laeuft === "ABLEHNEN" ? "Wird festgehalten …" : "Ablehnung festhalten"}
            </button>
          </>
        }
      >
        <label htmlFor={`grund-${anmeldungId}`} className="mb-1.5 block text-sm font-medium">
          Grund der Ablehnung
        </label>
        <textarea
          id={`grund-${anmeldungId}`}
          rows={4}
          value={grund}
          onChange={(e) => setGrund(e.target.value)}
          className="w-full rounded-lg border border-ink-2 bg-card px-4 py-2.5 text-sm"
        />
        <p className="mt-2 text-xs text-ink-2">Nur intern — es geht keine automatische Mail raus.</p>
        {fehler && ablehnen && (
          <p role="alert" className="mt-3 rounded-lg bg-critical-soft px-3 py-2 text-sm">
            {fehler}
          </p>
        )}
      </Blatt>
    </div>
  );
}
