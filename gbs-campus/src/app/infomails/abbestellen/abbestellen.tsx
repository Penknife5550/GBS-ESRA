"use client";

import { useEffect, useState } from "react";
import { sendeAnfrage } from "@/lib/api-client";
import { Hinweis } from "@/components/ui/hinweis";
import { knopf } from "@/components/ui/knopf";

export function InfomailsAbbestellen() {
  const [token, setToken] = useState<string | null>(null);
  const [bereit, setBereit] = useState(false);
  const [abbestellt, setAbbestellt] = useState<boolean | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);

  useEffect(() => {
    setToken(new URLSearchParams(window.location.hash.replace(/^#/, "")).get("token"));
    setBereit(true);
  }, []);

  async function setze(wert: boolean) {
    setLaeuft(true);
    setFehler(null);
    const antwort = await sendeAnfrage<{ abbestellt: boolean }>("/api/infomails/abbestellen", {
      methode: "POST",
      rumpf: { token, abbestellt: wert },
    });
    setLaeuft(false);
    if (antwort.ok) setAbbestellt(antwort.daten.abbestellt);
    else setFehler(antwort.meldung);
  }

  // Erst zeichnen, wenn das Fragment gelesen ist — sonst blitzt „unvollständig“ auf.
  if (!bereit) return null;
  if (!token) {
    return (
      <p className="mt-8 rounded-xl bg-critical-soft px-4 py-3 text-sm text-ink">
        Der Link war unvollständig. Bitte öffnen Sie ihn noch einmal aus der E-Mail, oder antworten Sie einfach auf die E-Mail. Dann
        tragen wir es für Sie ein.
      </p>
    );
  }

  return (
    <div className="mt-6">
      {abbestellt !== null && (
        <p role="status" className="mb-5 rounded-xl bg-ok-soft px-4 py-3 text-base leading-relaxed text-ink">
          {abbestellt ? "Erledigt. Sie bekommen keine Infomails mehr." : "Schön! Sie bekommen wieder Infomails."}
        </p>
      )}
      {abbestellt !== true && (
        <Hinweis className="mb-5">
          E-Mails, die Sie persönlich betreffen, bekommen Sie weiter, etwa die Antwort auf Ihre Anmeldung oder einen Anmeldelink.
        </Hinweis>
      )}
      <button
        type="button"
        onClick={() => setze(abbestellt !== true)}
        disabled={laeuft}
        className={knopf(abbestellt === null ? "primaer" : "sekundaer", "gross")}
      >
        {laeuft ? "Wird gespeichert …" : abbestellt === true ? "Doch wieder bekommen" : "Keine Infomails mehr"}
      </button>
      {fehler && (
        <p role="alert" className="mt-5 rounded-xl bg-critical-soft px-4 py-3 text-sm text-ink">
          {fehler}
        </p>
      )}
    </div>
  );
}
