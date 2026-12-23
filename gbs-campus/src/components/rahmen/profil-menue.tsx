"use client";

/**
 * GBS Campus — Profil rechts im Kopf
 *
 * Name, Rolle und dahinter die eigenen Seiten und „Abmelden“ — statt eines
 * Abmelde-Knopfs oben auf jeder Seite. Abgemeldet wird erst, wenn der Server es
 * bestätigt hat; scheitert es, steht die Meldung unter dem Kopf. Sonst sähe die
 * Seite abgemeldet aus, während das Konto auf dem Gerät noch offen ist.
 */

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Icon } from "@/components/icons";
import { Menue } from "@/components/ui/menue";
import { sendeAnfrage } from "@/lib/api-client";
import type { NavPunkt } from "@/lib/navigation";

export function useAbmelden() {
  const router = useRouter();
  const [fehler, setFehler] = useState<string | null>(null);

  async function abmelden() {
    setFehler(null);
    const antwort = await sendeAnfrage("/api/auth/abmelden", { methode: "POST" });
    if (!antwort.ok) {
      setFehler("Abmelden hat nicht geklappt — Sie sind auf diesem Gerät noch angemeldet. Bitte noch einmal versuchen.");
      return;
    }
    router.push("/anmelden");
    router.refresh();
  }

  return { abmelden, fehler };
}

export function ProfilMenue({
  name,
  initialen,
  rolle,
  persoenlich,
  mitNamen,
  abmelden,
}: {
  name: string;
  initialen: string;
  rolle: string;
  persoenlich: NavPunkt[];
  /** Name und Rolle neben dem Zeichen, wo im Kopf Platz ist. */
  mitNamen: boolean;
  abmelden: () => void;
}) {
  return (
    <Menue
      label="Profil"
      kopf={
        <>
          <span className="block truncate text-sm font-semibold text-ink">{name}</span>
          <span className="block truncate text-xs text-ink-2">{rolle}</span>
        </>
      }
      ausloeserKlasse="flex h-11 items-center gap-2.5 rounded-lg px-1.5 text-left hover:bg-neutral-soft lg:h-10"
      ausloeser={
        <>
          <span className={mitNamen ? "sr-only sm:not-sr-only sm:block sm:text-right" : "sr-only"}>
            <span className="block text-sm font-medium leading-tight text-ink">{name}</span>
            <span className="block text-xs text-ink-2">{rolle}</span>
          </span>
          <span
            aria-hidden="true"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-action text-2xs font-bold text-action-foreground"
          >
            {initialen}
          </span>
          <Icon name="aufklappen" className="h-3.5 w-3.5 shrink-0 text-ink-2" />
        </>
      }
      punkte={[
        ...persoenlich.map((p) => ({ text: p.titel, icon: p.icon, href: p.pfad })),
        { text: "Abmelden", icon: "abmelden" as const, aktion: abmelden, trenner: persoenlich.length > 0 },
      ]}
    />
  );
}
