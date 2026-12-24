"use client";

/** „Neue Gruppe“: Name eintippen, fertig — die ausgewählten Personen sind gleich darin. */

import { useId, useState } from "react";
import { sendeAnfrage } from "@/lib/api-client";
import { GRUPPENNAME_MAX } from "@/lib/gruppen";
import { knopf } from "@/components/ui/knopf";

export function NeueGruppeFeld({
  personIds,
  onAngelegt,
  label = "Neue Gruppe",
}: {
  personIds: readonly string[];
  onAngelegt: (gruppe: { id: string; name: string }) => void;
  label?: string;
}) {
  const id = useId();
  const [name, setName] = useState("");
  const [fehler, setFehler] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);

  async function anlegen() {
    if (laeuft) return;
    setLaeuft(true);
    const antwort = await sendeAnfrage<{ id: string }>("/api/gruppen", { methode: "POST", rumpf: { name, personIds } });
    setLaeuft(false);
    if (!antwort.ok) return setFehler(antwort.details?.[0]?.meldung ?? antwort.meldung);
    const angelegt = { id: antwort.daten.id, name: name.trim() };
    setName("");
    onAngelegt(angelegt);
  }

  return (
    <div>
      <label htmlFor={id} className="block text-sm font-semibold">
        {label}
      </label>
      <div className="mt-1.5 flex gap-2">
        <input
          id={id}
          type="text"
          value={name}
          maxLength={GRUPPENNAME_MAX}
          placeholder="etwa Chor"
          autoComplete="off"
          onChange={(e) => {
            setName(e.target.value);
            setFehler(null);
          }}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            // Steht auch in Formularen — Eingabetaste legt nur die Gruppe an.
            e.preventDefault();
            void anlegen();
          }}
          aria-invalid={fehler ? true : undefined}
          aria-describedby={fehler ? `${id}-fehler` : undefined}
          className="min-h-11 min-w-0 flex-1 rounded-lg border border-ink-2 bg-card px-3 text-base sm:text-sm aria-[invalid=true]:border-critical lg:min-h-10"
        />
        <button type="button" onClick={anlegen} disabled={laeuft || !name.trim()} className={knopf("sekundaer")}>
          {laeuft ? "Wird angelegt …" : "Anlegen"}
        </button>
      </div>
      {fehler && (
        <p id={`${id}-fehler`} role="alert" className="mt-1 text-sm text-critical">
          {fehler}
        </p>
      )}
    </div>
  );
}
