"use client";

/**
 * GBS Campus — Kurzmeldung nach einer Aktion
 *
 *   kurzmeldung.ok("Ruth Neuling ist aufgenommen.");
 *   kurzmeldung.warnung("… die Bestätigungsmail konnte nicht zugestellt werden.");
 *
 * Wie der Toast im CREDO HR-Portal („Klarer Weg“), hier ohne eigenes Paket.
 *
 * Wofür: Viele Aktionen lassen ihren eigenen Knopf verschwinden — wer aufgenommen
 * ist, lässt sich nicht noch einmal aufnehmen. Eine Meldung neben dem Knopf wäre
 * mit dem Neuladen sofort wieder weg. Diese hier hängt am Rahmen und übersteht
 * `router.refresh()`; die Seite darunter zeigt derweil schon den nächsten Schritt.
 *
 * Regeln:
 *   - Erfolg verschwindet nach acht Sekunden; die Zeit hält an, solange der Zeiger
 *     oder der Fokus darauf liegt. Eine WARNUNG bleibt, bis sie jemand schließt.
 *   - Ein Fehler, zu dem etwas zu korrigieren ist, gehört nicht hierher, sondern
 *     an die Stelle der Eingabe (`MeldungsBox`).
 *   - Beim Verlassen des Portals wird abgeräumt: Darin stehen Namen, und am selben
 *     Rechner meldet sich vielleicht jemand anderes an.
 */

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Icon } from "@/components/icons";

type Art = "ok" | "warnung";
type Eintrag = { id: number; art: Art; text: string };

const DAUER_MS = 8000;
const HOECHSTZAHL = 3;
const LEER: readonly Eintrag[] = [];

let eintraege: readonly Eintrag[] = LEER;
let naechsteId = 1;
const horcher = new Set<() => void>();

function setzen(neu: readonly Eintrag[]) {
  eintraege = neu;
  horcher.forEach((h) => h());
}

function melden(art: Art, text: string) {
  const ohneDoppelte = eintraege.filter((e) => e.text !== text);
  setzen([...ohneDoppelte, { id: naechsteId++, art, text }].slice(-HOECHSTZAHL));
}

function schliessen(id: number) {
  setzen(eintraege.filter((e) => e.id !== id));
}

export const kurzmeldung = {
  ok: (text: string) => melden("ok", text),
  warnung: (text: string) => melden("warnung", text),
};

function abonnieren(h: () => void) {
  horcher.add(h);
  return () => {
    horcher.delete(h);
  };
}

/** Zeichnet die Meldungen — genau einmal je Seite, im App-Rahmen. */
export function KurzmeldungsAnzeige() {
  const liste = useSyncExternalStore(
    abonnieren,
    () => eintraege,
    () => LEER,
  );

  // Einen Takt später und nur, wenn dann keine Anzeige mehr hängt: Im Strict Mode
  // hängt React jede Komponente zur Probe einmal aus und gleich wieder ein.
  useEffect(
    () => () => {
      setTimeout(() => {
        if (horcher.size === 0) eintraege = LEER;
      }, 0);
    },
    [],
  );

  return (
    // Die Region steht immer im Dokument — nur so sagt Vorlesesoftware neuen Text an.
    <div
      role="status"
      className="pointer-events-none fixed inset-x-4 bottom-[calc(env(safe-area-inset-bottom)+5rem)] z-50 flex flex-col items-end gap-2 sm:bottom-4 print:hidden"
    >
      {liste.map((e) => (
        <Zeile key={e.id} eintrag={e} />
      ))}
    </div>
  );
}

function Zeile({ eintrag }: { eintrag: Eintrag }) {
  const [haelt, setHaelt] = useState(false);
  const rest = useRef(DAUER_MS);

  useEffect(() => {
    if (eintrag.art === "warnung" || haelt) return;
    const beginn = Date.now();
    const uhr = setTimeout(() => schliessen(eintrag.id), rest.current);
    return () => {
      clearTimeout(uhr);
      rest.current = Math.max(2000, rest.current - (Date.now() - beginn));
    };
  }, [eintrag, haelt]);

  return (
    <div
      onMouseEnter={() => setHaelt(true)}
      onMouseLeave={() => setHaelt(false)}
      onFocus={() => setHaelt(true)}
      onBlur={() => setHaelt(false)}
      className="pointer-events-auto flex w-full max-w-md items-start gap-2.5 rounded-xl bg-card py-2 pl-4 pr-2 text-sm font-medium text-ink shadow-overlay ring-1 ring-hairline"
    >
      <Icon
        name={eintrag.art === "ok" ? "bestaetigt" : "hinweis"}
        className={`mt-2 h-5 w-5 shrink-0 ${eintrag.art === "ok" ? "text-ok" : "text-wait"}`}
      />
      <p className="min-w-0 flex-1 py-2 wrap-break-word">
        {eintrag.art === "warnung" && <span className="sr-only">Achtung: </span>}
        {eintrag.text}
      </p>
      <button
        type="button"
        onClick={() => schliessen(eintrag.id)}
        aria-label="Meldung schließen"
        className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-ink-2 hover:bg-neutral-soft hover:text-ink"
      >
        <Icon name="schliessen" className="h-4 w-4" />
      </button>
    </div>
  );
}
