/**
 * GBS Campus — in der Personenliste angekreuzte Personen
 *
 * Liegt im Speicher des Browsers und nicht in einer Komponente: Die Auswahl soll
 * stehen bleiben, wenn man zwischen „Dieses Semester“ und „Interessenten“
 * wechselt, sucht oder kurz eine Akte ansieht. Nach dem Neuladen ist sie weg.
 */

import { useSyncExternalStore } from "react";

const LEER: ReadonlySet<string> = new Set();
let gemerkt: ReadonlySet<string> = LEER;
const hoerer = new Set<() => void>();

export function setzeMerkliste(neu: ReadonlySet<string>): void {
  gemerkt = neu;
  hoerer.forEach((melde) => melde());
}

export const leereMerkliste = () => setzeMerkliste(LEER);

/** Der Stand jetzt, ohne mitzuhören — für die Vorauswahl der Infomail. */
export const merkliste = () => gemerkt;

export function useMerkliste(): ReadonlySet<string> {
  return useSyncExternalStore(
    (melde) => {
      hoerer.add(melde);
      return () => hoerer.delete(melde);
    },
    () => gemerkt,
    () => LEER,
  );
}
