"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { sendeAnfrage } from "@/lib/api-client";
import { Icon } from "@/components/icons";
import { Blatt } from "@/components/ui/blatt";
import { knopf } from "@/components/ui/knopf";
import { kurzmeldung } from "@/components/ui/kurzmeldung";

/**
 * „Aufnehmen“ und „Ablehnen …“ im Kasten „Jetzt dran“ der Anmeldung: Aufnehmen fragt
 * nach (die Zusage geht sofort per Mail raus). Das Blatt „Ablehnen“ trennt, was
 * intern bleibt (der Grund), von dem, was die Person bekommt (die Absage-Mail aus
 * den Einstellungen, hier im Wortlaut zu lesen und im Einzelfall abwählbar).
 *
 * Danach lädt die Seite von selbst neu und zeigt den nächsten Schritt. Das Ergebnis
 * steht als Kurzmeldung am Rahmen — mit einem Hinweis (Mail nicht zugestellt,
 * Ermäßigung vermerkt, kein Semester) so lange, bis es jemand schließt.
 */
export function Entscheidung({
  anmeldungId,
  name,
  zusageMail,
  absage,
  darfMailsBearbeiten,
}: {
  anmeldungId: string;
  name: string;
  /** Geht mit der Aufnahme eine Mail raus? */
  zusageMail: boolean;
  /** Die Absage, wie sie rausginge; `null`, wenn keine vorgesehen ist. */
  absage: { betreff: string; text: string } | null;
  darfMailsBearbeiten: boolean;
}) {
  const router = useRouter();
  const [ablehnen, setAblehnen] = useState(false);
  const [grund, setGrund] = useState("");
  const [absageSenden, setAbsageSenden] = useState(absage !== null);
  const [laeuft, setLaeuft] = useState<"ANNEHMEN" | "ABLEHNEN" | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);

  async function entscheiden(entscheidung: "ANNEHMEN" | "ABLEHNEN") {
    const frage = zusageMail
      ? `${name} aufnehmen? Die Zusage geht sofort per E-Mail raus.`
      : `${name} aufnehmen? Die Zusage per E-Mail ist ausgeschaltet — bitte geben Sie persönlich Bescheid.`;
    if (entscheidung === "ANNEHMEN" && !confirm(frage)) return;
    setLaeuft(entscheidung);
    setFehler(null);

    const antwort = await sendeAnfrage<{
      entschieden: boolean;
      mailGesendet: boolean | null;
      semesterZugeordnet: boolean | null;
      ermaessigungGesetzt: boolean | null;
    }>(
      `/api/anmeldungen/${anmeldungId}/entscheiden`,
      { methode: "POST", rumpf: entscheidung === "ANNEHMEN" ? { entscheidung } : { entscheidung, grund, absageSenden } },
    );

    if (!antwort.ok) {
      setLaeuft(null);
      setFehler(antwort.meldung);
      return;
    }

    const angenommen = entscheidung === "ANNEHMEN";
    const hinweise: string[] = [];

    // Der Schulleiter erfaehrt, wenn die Mail nicht rausging — sonst haelt er
    // jemanden fuer informiert, bei dem nie etwas ankam.
    if (antwort.daten.mailGesendet === false) {
      hinweise.push(
        `${angenommen ? `${name} wurde aufgenommen` : `Die Ablehnung für ${name} ist festgehalten`}. ` +
          `Die ${angenommen ? "Zusage" : "Absage"} konnte aber nicht per E-Mail zugestellt werden — ` +
          "bitte persönlich Bescheid geben.",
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
    else {
      const mitMail = antwort.daten.mailGesendet === true;
      kurzmeldung.ok(
        angenommen
          ? `${name} ist aufgenommen.${mitMail ? " Die Zusage ist per E-Mail unterwegs." : ""}`
          : `Die Ablehnung für ${name} ist festgehalten.${mitMail ? " Die Absage ist per E-Mail unterwegs." : ""}`,
      );
    }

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
              {laeuft === "ABLEHNEN" ? "Wird abgelehnt …" : absageSenden ? "Ablehnen und Absage schicken" : "Ablehnen ohne E-Mail"}
            </button>
          </>
        }
      >
        <label htmlFor={`grund-${anmeldungId}`} className="mb-1.5 block text-sm font-medium">
          Grund der Ablehnung (nur intern)
        </label>
        <textarea
          id={`grund-${anmeldungId}`}
          rows={4}
          value={grund}
          onChange={(e) => setGrund(e.target.value)}
          className="w-full rounded-lg border border-ink-2 bg-card px-4 py-2.5 text-sm"
        />
        <p className="mt-2 text-sm text-ink-2">Steht nur hier bei der Anmeldung. In der E-Mail kommt er nicht vor.</p>

        {absage ? (
          <div className="mt-5 border-t border-hairline pt-4">
            <label className="flex min-h-11 items-center gap-3 text-sm font-medium lg:min-h-0">
              <input
                type="checkbox"
                checked={absageSenden}
                onChange={(e) => setAbsageSenden(e.target.checked)}
                className="h-5 w-5 shrink-0 accent-action"
              />
              Absage per E-Mail schicken
            </label>
            {absageSenden ? (
              <details className="group mt-2">
                <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1.5 text-sm font-medium underline underline-offset-2 lg:min-h-0 [&::-webkit-details-marker]:hidden">
                  Text der Absage ansehen
                  <Icon name="aufklappen" className="h-4 w-4 transition-transform group-open:rotate-180" />
                </summary>
                <div className="mt-2 rounded-lg bg-surface px-4 py-3 text-sm">
                  <p className="font-semibold">{absage.betreff}</p>
                  <p className="mt-2 whitespace-pre-wrap wrap-break-word">{absage.text}</p>
                </div>
                {darfMailsBearbeiten && (
                  <p className="mt-2 text-sm text-ink-2">
                    Der Text gilt für alle Absagen.{" "}
                    <Link href="/verwaltung/einstellungen/mails/ANMELDUNG_ABGELEHNT" className="font-medium underline underline-offset-2">
                      In den Einstellungen ändern
                    </Link>
                  </p>
                )}
              </details>
            ) : (
              <p className="mt-2 text-sm text-ink-2">Bitte geben Sie der Person selbst Bescheid.</p>
            )}
          </div>
        ) : (
          <p className="mt-5 border-t border-hairline pt-4 text-sm text-ink-2">
            Es geht keine Absage per E-Mail raus — sie ist in den Einstellungen ausgeschaltet, oder diese Person bekommt
            keine automatischen Mails. Bitte geben Sie selbst Bescheid.
          </p>
        )}
        {fehler && ablehnen && (
          <p role="alert" className="mt-3 rounded-lg bg-critical-soft px-3 py-2 text-sm">
            {fehler}
          </p>
        )}
      </Blatt>
    </div>
  );
}
