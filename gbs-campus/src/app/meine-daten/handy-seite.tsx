/**
 * GBS Campus — Seitenaufbau für Teilnehmer und Dozenten
 *
 * Derselbe Seitenkopf wie in der Verwaltung; darunter eine schmale Spalte mit
 * Karten, die am Handy untereinander stehen. Zuerst kommt immer der Kasten
 * „Jetzt dran“. Genutzt von /meine-daten/** und /dozent/**.
 */

import type { ReactNode } from "react";
import { Inhalt, Seitenkopf } from "@/components/ui/seitenkopf";

/** Weiße Karte mit Haarlinie, wie `Gruppe`, aber mit Innenabstand. */
export const KARTE = "rounded-xl bg-card p-4 ring-1 ring-hairline lg:p-5";

/**
 * Grauer Grund für den Inhalt eines `Blatt`: Kopf und Fuß des Blatts bleiben
 * weiß, dazwischen weiße Gruppen auf Grau. Die negativen Ränder heben den
 * Innenabstand des Blatts auf.
 */
export const BLATT_GRUND = "-mx-5 -my-4 bg-surface px-4 py-4";

export function HandySeite({
  ueber,
  titel,
  breite = "lesen",
  children,
}: {
  /** Kleine Zeile unter dem Titel, etwa „Herbstsemester 2026“. */
  ueber?: ReactNode;
  titel: ReactNode;
  breite?: "voll" | "mittel" | "lesen";
  children: ReactNode;
}) {
  return (
    <main className="min-w-0">
      <Seitenkopf titel={titel} untertitel={ueber} />
      <Inhalt breite={breite} className="pt-4 lg:pt-5">
        {children}
      </Inhalt>
    </main>
  );
}
