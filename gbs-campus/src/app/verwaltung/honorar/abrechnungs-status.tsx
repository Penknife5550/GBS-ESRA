/**
 * Stand einer Honorar-Abrechnung als Punkt mit Wort. Farbe wie beim Badge
 * (`ABRECHNUNG_TON` in `components/ui/badges.tsx`).
 */

import type { ReactNode } from "react";
import type { HonorarAbrechnungStatus } from "@prisma/client";
import { abrechnungStatusText } from "@/lib/honorar";
import { ABRECHNUNG_TON } from "@/components/ui/badges";
import { StatusPunkt } from "@/components/ui/status-punkt";

export function AbrechnungStatusPunkt({
  status,
  children,
}: {
  status: HonorarAbrechnungStatus;
  /** Eigener Text statt des Standardworts, z. B. mit Betrag. */
  children?: ReactNode;
}) {
  return <StatusPunkt ton={ABRECHNUNG_TON[status]}>{children ?? abrechnungStatusText(status)}</StatusPunkt>;
}
