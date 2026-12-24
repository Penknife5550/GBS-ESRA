/**
 * GBS Campus — das gesamte Versandprotokoll zum Lesen (DB-frei)
 *
 * Filter und Beschriftungen für „E-Mails → Alle“ und den Abschnitt in der Akte.
 * Die Abfragen stehen in `emails-liste-io.ts`.
 */

import { VORGAENGE, mailDefinition } from "@/lib/mail-vorlagen";
import { PROTOKOLL_INFOMAIL, TESTMAIL_CODES } from "@/lib/versandprotokoll";

export const VERSAND_JE_SEITE = 50;

/** Nach dem Vorgang: die Infomails, dann die Vorgänge der automatischen Mails. */
export const VERSAND_ARTEN: readonly { code: string; text: string }[] = [
  { code: "infomail", text: "Infomails" },
  ...VORGAENGE.map((v) => ({ code: v.code.toLowerCase(), text: v.name })),
];

export const VERSAND_STAENDE = [
  { code: "", text: "Alle" },
  { code: "verschickt", text: "Verschickt" },
  { code: "wartet", text: "Wartet" },
  { code: "fehler", text: "Nicht zugestellt" },
] as const;

export type VersandFilter = {
  suche: string;
  stand: (typeof VERSAND_STAENDE)[number]["code"];
  /** Code aus VERSAND_ARTEN oder leer. */
  art: string;
  /** Nur Mails an diese Person. */
  person: string | null;
  seite: number;
};

export function leseVersandFilter(roh: Record<string, string | undefined>): VersandFilter {
  const seite = Number(roh.seite);
  return {
    suche: roh.suche?.trim().slice(0, 100) ?? "",
    stand: VERSAND_STAENDE.find((s) => s.code === roh.stand)?.code ?? "",
    art: VERSAND_ARTEN.find((a) => a.code === roh.art)?.code ?? "",
    person: roh.person && /^[0-9a-f-]{36}$/i.test(roh.person) ? roh.person : null,
    seite: Number.isInteger(seite) && seite > 1 ? Math.min(seite, 10_000) : 1,
  };
}

/** Adresse der Liste „Alle E-Mails“ mit diesem Filter. Ein geänderter Filter beginnt wieder auf Seite 1. */
export function versandAdresse(filter: Partial<VersandFilter>): string {
  const p = new URLSearchParams({ ansicht: "alle" });
  if (filter.person) p.set("person", filter.person);
  if (filter.suche) p.set("suche", filter.suche);
  if (filter.art) p.set("art", filter.art);
  if (filter.stand) p.set("stand", filter.stand);
  if (filter.seite && filter.seite > 1) p.set("seite", String(filter.seite));
  return `/verwaltung/emails?${p}`;
}

/** Worum es bei der Mail ging: „Infomail“, „Zusage“, „Testmail“. Belege an das DMS tragen keinen Code. */
export function versandWas(vorlageCode: string | null): string {
  if (vorlageCode === PROTOKOLL_INFOMAIL) return "Infomail";
  if (vorlageCode === null) return "Beleg an das DMS";
  if (TESTMAIL_CODES.includes(vorlageCode)) return "Testmail";
  return mailDefinition(vorlageCode)?.bezeichnung ?? vorlageCode;
}

/** „Gesendet“ heißt: vom Mailserver angenommen — mehr weiß das Portal nicht. */
export function versandStand(status: string): { ton: "gruen" | "grau" | "rot"; text: string } {
  if (status === "GESENDET") return { ton: "gruen", text: "Verschickt" };
  if (status === "WARTEND") return { ton: "grau", text: "Wartet" };
  if (status === "AUSGELASSEN") return { ton: "grau", text: "Nicht gesendet" };
  return { ton: "rot", text: "Nicht zugestellt" };
}
