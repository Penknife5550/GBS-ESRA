"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { sendeAnfrage } from "@/lib/api-client";
import { knopf } from "@/components/ui/knopf";
import { MeldungsBox, type Meldung } from "@/components/ui/meldung";

/**
 * Passwort setzen, ändern oder entfernen.
 *
 * Das bisherige Passwort wird nicht abgefragt — genau der Vergessensfall führt
 * hierher. Wer angemeldet ist, hat seinen Zugang bereits nachgewiesen. Die
 * Absicherung ist der Hinweis, der bei jeder Änderung an die hinterlegte
 * Adresse geht.
 */
export function PasswortAbschnitt({
  hatPasswort,
  mindestLaenge,
  gesetztAm,
}: {
  hatPasswort: boolean;
  mindestLaenge: number;
  gesetztAm: string | null;
}) {
  const router = useRouter();
  const [passwort, setPasswort] = useState("");
  const [wiederholung, setWiederholung] = useState("");
  const [laeuft, setLaeuft] = useState(false);
  const [meldung, setMeldung] = useState<Meldung | null>(null);

  const stimmtUeberein = passwort.length > 0 && passwort === wiederholung;

  async function speichern(ereignis: React.FormEvent) {
    ereignis.preventDefault();
    setLaeuft(true);
    setMeldung(null);

    const antwort = await sendeAnfrage<{ gesetzt: boolean; neu: boolean; mailGesendet: boolean | null }>(
      "/api/meine-daten/passwort",
      { methode: "PUT", rumpf: { passwort } },
    );
    setLaeuft(false);

    if (!antwort.ok) {
      setMeldung({ art: "fehler", text: antwort.meldung });
      document.getElementById("neues-passwort")?.focus();
      return;
    }

    setPasswort("");
    setWiederholung("");

    const erledigt = antwort.daten.neu
      ? "Passwort gesetzt. Sie können sich ab sofort auch ohne Anmeldelink anmelden."
      : "Passwort geändert.";

    // Der Hinweis an die hinterlegte Adresse ist die einzige Warnung, falls
    // jemand Fremdes das Passwort setzt. Bleibt er aus, muss das hier stehen.
    setMeldung(
      antwort.daten.mailGesendet === false
        ? {
            art: "warnung",
            text: `${erledigt} Der Sicherheitshinweis an Ihre E-Mail-Adresse konnte aber nicht zugestellt werden — die Änderung gilt trotzdem.`,
          }
        : { art: "ok", text: `${erledigt} Ein Hinweis ist an Ihre E-Mail-Adresse unterwegs.` },
    );
    router.refresh();
  }

  async function entfernen() {
    if (!confirm("Passwort wirklich entfernen? Danach kommen Sie nur noch über den Anmeldelink hinein.")) {
      return;
    }

    setLaeuft(true);
    setMeldung(null);

    const antwort = await sendeAnfrage<{ entfernt: boolean; mailGesendet: boolean | null }>(
      "/api/meine-daten/passwort",
      { methode: "DELETE" },
    );
    setLaeuft(false);

    if (!antwort.ok) {
      setMeldung({ art: "fehler", text: antwort.meldung });
      return;
    }

    setMeldung(
      antwort.daten.mailGesendet === false
        ? {
            art: "warnung",
            text: "Passwort entfernt. Der Sicherheitshinweis an Ihre E-Mail-Adresse konnte aber nicht zugestellt werden. Der Anmeldelink bleibt Ihr Weg ins Portal.",
          }
        : { art: "ok", text: "Passwort entfernt. Der Anmeldelink bleibt Ihr Weg ins Portal." },
    );
    router.refresh();
  }

  return (
    <form onSubmit={speichern} className="flex flex-col">
      <p className="max-w-prose text-sm text-ink-2">
        {hatPasswort
          ? `Sie haben ein Passwort gesetzt${gesetztAm ? ` (zuletzt am ${gesetztAm})` : ""}. Damit kommen Sie auch dann hinein, wenn Sie gerade nicht an Ihr E-Mail-Postfach kommen.`
          : "Ein Passwort ist freiwillig. Es lohnt sich trotzdem: Ohne Passwort führt der einzige Weg ins Portal über Ihr E-Mail-Postfach — wer den Zugriff darauf verliert, kommt ohne Hilfe der Schulleitung nicht mehr hinein."}
      </p>

      <div className="mt-4 grid gap-4">
        <div>
          <label htmlFor="neues-passwort" className="block text-sm font-semibold text-ink">
            {hatPasswort ? "Neues Passwort" : "Passwort"}
          </label>
          <input
            id="neues-passwort"
            name="neues-passwort"
            type="password"
            autoComplete="new-password"
            value={passwort}
            onChange={(e) => {
              setPasswort(e.target.value);
              setMeldung(null);
            }}
            aria-describedby="passwort-hinweis"
            className="mt-1.5 min-h-11 w-full rounded-lg border border-ink-2 bg-card px-3.5 py-2.5 text-base sm:text-sm"
          />
          <p id="passwort-hinweis" className="mt-1 text-xs text-ink-2">
            Mindestens {mindestLaenge} Zeichen. Ein ganzer Satz ist leichter zu merken und sicherer als
            ein kurzes Kunstwort.
          </p>
        </div>

        <div>
          <label htmlFor="passwort-wiederholung" className="block text-sm font-semibold text-ink">
            Wiederholung
          </label>
          <input
            id="passwort-wiederholung"
            name="passwort-wiederholung"
            type="password"
            autoComplete="new-password"
            value={wiederholung}
            onChange={(e) => {
              setWiederholung(e.target.value);
              setMeldung(null);
            }}
            aria-describedby="wiederholung-hinweis"
            className="mt-1.5 min-h-11 w-full rounded-lg border border-ink-2 bg-card px-3.5 py-2.5 text-base sm:text-sm"
          />
          <p id="wiederholung-hinweis" className="mt-1 text-xs text-ink-2">
            {wiederholung.length > 0 && !stimmtUeberein
              ? "Die beiden Eingaben sind noch nicht gleich."
              : "Zur Sicherheit gegen Vertipper."}
          </p>
        </div>
      </div>

      <div className="mt-5 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
        {hatPasswort && (
          <button
            type="button"
            onClick={entfernen}
            disabled={laeuft}
            className={`${knopf("gefahrLeise")} w-full sm:w-auto`}
          >
            Passwort entfernen
          </button>
        )}
        <button
          type="submit"
          disabled={laeuft || !stimmtUeberein}
          className={`${knopf("primaer")} w-full sm:w-auto`}
        >
          {laeuft ? "Speichert …" : hatPasswort ? "Passwort ändern" : "Passwort setzen"}
        </button>
      </div>

      {/* Ein grauer Knopf ohne Begründung sieht aus wie ein Fehler im Portal. */}
      {!stimmtUeberein && (
        <p className="mt-2 text-xs text-ink-2 sm:text-right">
          Der Knopf wird aktiv, sobald in beiden Feldern dasselbe Passwort steht — mindestens{" "}
          {mindestLaenge} Zeichen.
        </p>
      )}

      <MeldungsBox meldung={meldung} className="mt-4" />
    </form>
  );
}
