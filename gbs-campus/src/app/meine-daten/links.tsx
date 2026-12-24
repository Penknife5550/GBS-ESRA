/**
 * Links nach Teams (Teilnehmer- und Dozentenseiten). Sie führen in eine andere
 * Anwendung: neuer Tab, und das Ziel erfährt nicht, von welcher Seite man kommt.
 */

import type { ReactNode } from "react";
import { Icon, type IconName } from "@/components/icons";
import { knopf } from "@/components/ui/knopf";

export function TeamsLink({
  href,
  children,
  icon = "video",
  klein = false,
}: {
  href: string;
  children: ReactNode;
  icon?: IconName;
  klein?: boolean;
}) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={knopf("sekundaer", klein ? "klein" : "normal")}>
      <Icon name={icon} className="h-4 w-4" />
      {children}
      <span className="sr-only"> (öffnet in einem neuen Tab)</span>
    </a>
  );
}
