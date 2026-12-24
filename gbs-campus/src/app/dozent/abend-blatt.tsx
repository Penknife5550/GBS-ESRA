"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { sendeAnfrage } from "@/lib/api-client";
import { Blatt } from "@/components/ui/blatt";
import { knopf } from "@/components/ui/knopf";
import { MeldungsBox, type Meldung } from "@/components/ui/meldung";
import { BLATT_GRUND } from "@/app/meine-daten/handy-seite";
import type { ErfassAbend } from "./stundenplan-dozent";

const THEMA_MAX = 200;

/** Das Thema des Abends — im Blatt eines kommenden und eines gehaltenen Abends dasselbe Feld. */
export function ThemaFeld({ terminId, wert, onEingabe }: { terminId: string; wert: string; onEingabe: (wert: string) => void }) {
  return (
    <div className="rounded-xl bg-card px-4 py-3 ring-1 ring-hairline">
      <label htmlFor={`thema-${terminId}`} className="block text-base font-medium text-ink">
        Thema des Abends
      </label>
      <input
        id={`thema-${terminId}`}
        value={wert}
        maxLength={THEMA_MAX}
        placeholder="z. B. Die Paulusbriefe, Teil 2"
        autoComplete="off"
        onChange={(e) => onEingabe(e.target.value)}
        aria-describedby={`thema-${terminId}-hilfe`}
        className="mt-1.5 h-11 w-full rounded-lg border border-ink-2 bg-card px-3.5 text-base sm:text-sm lg:h-10"
      />
      <p id={`thema-${terminId}-hilfe`} className="mt-1.5 text-sm text-ink-2">
        Die Teilnehmer sehen es sofort in ihrem Stundenplan.
      </p>
    </div>
  );
}

/**
 * Das Blatt eines kommenden Abends: Thema eintragen und melden, dass man
 * ausfällt. Nach einem Grund wird nicht gefragt, und es steht dabei, dass die
 * Schule entscheidet: Bis dahin bleibt der Abend für die Teilnehmer stehen.
 */
export function AbendBlatt({
  offen,
  abend,
  thema,
  laeuft,
  meldung,
  onThema,
  onSichern,
  onGemeldet,
  onSchliessen,
}: {
  offen: boolean;
  abend: ErfassAbend;
  thema: string;
  laeuft: boolean;
  meldung: Meldung | null;
  onThema: (wert: string) => void;
  onSichern: () => void;
  /** Die Meldung an die Schule ist raus oder zurückgenommen; das Blatt geht zu. */
  onGemeldet: (meldung: Meldung) => void;
  onSchliessen: () => void;
}) {
  const router = useRouter();
  const [meldet, setMeldet] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const unterzeile = [abend.kurzThema, abend.bis ? `${abend.zeit} bis ${abend.bis}` : abend.zeit].filter(Boolean).join(" · ");

  async function melde(faelltAus: boolean) {
    if (faelltAus && !confirm(`Der Schule melden, dass Sie am ${abend.tag} ausfallen?`)) return;
    setMeldet(true);
    setFehler(null);
    const antwort = await sendeAnfrage<{ gemeldet: boolean; erreicht: boolean }>(`/api/dozent/termine/${abend.id}/ausfall`, {
      methode: "PUT",
      rumpf: { faelltAus },
      zeitgrenzeMs: 60_000,
    });
    setMeldet(false);
    if (!antwort.ok) return setFehler(antwort.meldung);
    onGemeldet(
      !faelltAus
        ? { art: "ok", text: `Zurückgenommen: Sie unterrichten am ${abend.tag} wie geplant.` }
        : antwort.daten.erreicht
          ? { art: "ok", text: `Die Schule weiß Bescheid, dass Sie am ${abend.tag} ausfallen. Sie entscheidet, wie es weitergeht.` }
          : {
              art: "warnung",
              text: `Ihr Ausfall am ${abend.tag} ist eingetragen, aber die E-Mail an die Schule ging nicht raus. Bitte rufen Sie dort zusätzlich an.`,
            },
    );
    router.refresh();
  }

  return (
    <Blatt
      offen={offen}
      onSchliessen={onSchliessen}
      titel={`${abend.tag} · ${abend.fach ?? "Unterricht"}`}
      fuss={
        <button type="button" onClick={onSichern} disabled={laeuft} className={`${knopf("primaer")} w-full sm:w-auto`}>
          {laeuft ? "Wird gespeichert …" : "Thema sichern"}
        </button>
      }
    >
      <div className={BLATT_GRUND}>
        <p className="mb-4 text-center text-sm text-ink-2">{unterzeile}</p>
        <ThemaFeld terminId={abend.id} wert={thema} onEingabe={onThema} />
        <MeldungsBox meldung={meldung} className="mt-3" />

        <div className="mt-5 rounded-xl bg-card px-4 py-3 ring-1 ring-hairline">
          <p className="text-base font-medium text-ink">
            {abend.ausfallGemeldet ? "Sie haben gemeldet, dass Sie ausfallen" : "Sie können an diesem Tag nicht?"}
          </p>
          <p className="mt-1 text-sm text-ink-2">
            {abend.ausfallGemeldet
              ? "Die Schule entscheidet, ob der Abend ausfällt, verlegt wird oder jemand anders unterrichtet."
              : "Ein Klick genügt, ein Grund ist nicht nötig. Die Schule bekommt sofort Bescheid und entscheidet, wie es weitergeht. Die Teilnehmer erfahren bis dahin nichts."}
          </p>
          <button
            type="button"
            onClick={() => melde(!abend.ausfallGemeldet)}
            disabled={meldet}
            className={`mt-3 ${knopf(abend.ausfallGemeldet ? "sekundaer" : "gefahrLeise")} max-sm:w-full`}
          >
            {meldet ? "Wird gemeldet …" : abend.ausfallGemeldet ? "Ich komme doch" : "Ich falle aus"}
          </button>
          {fehler && (
            <p role="alert" className="mt-3 rounded-lg bg-critical-soft px-3 py-2 text-sm text-ink">
              {fehler}
            </p>
          )}
        </div>
      </div>
    </Blatt>
  );
}
