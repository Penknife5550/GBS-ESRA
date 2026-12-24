/**
 * GBS Campus — Versandprotokoll und Infomails lesen
 *
 * Eine Stelle für alle Orte, an denen nachzulesen ist, was wann an wen ging:
 * „E-Mails“, die Einzelansicht einer Infomail, die Akte und das Protokoll.
 */

import type { EmailStatus, Prisma } from "@prisma/client";
import { hatRecht, type AngemeldeteBenutzer } from "@/lib/berechtigung";
import { MAIL_VORLAGE, RECHT } from "@/lib/constants";
import { prisma } from "@/lib/db";
import { zaehleStand, type InfomailZahlen } from "@/lib/infomail";
import { MAIL_KATALOG } from "@/lib/mail-vorlagen";
import { VERSAND_JE_SEITE, type VersandFilter } from "@/lib/emails-liste";
import { NICHT_ZUGESTELLT, PROTOKOLL_INFOMAIL, TESTMAIL_CODES } from "@/lib/versandprotokoll";

/**
 * Adressen und Namen gehören zu PERSON_LESEN_ALLE; dazu muss jemand entweder
 * selbst schreiben oder das Protokoll lesen dürfen.
 */
export function darfEmailsLesen(benutzer: AngemeldeteBenutzer): boolean {
  return (
    hatRecht(benutzer, RECHT.PERSON_LESEN_ALLE) &&
    (hatRecht(benutzer, RECHT.MAIL_VERTEILER_SENDEN) || hatRecht(benutzer, RECHT.AUDIT_LESEN))
  );
}

const VERSAND_WAHL = {
  id: true,
  empfaenger: true,
  betreff: true,
  vorlageCode: true,
  status: true,
  fehler: true,
  text: true,
  infomailId: true,
  erstelltAm: true,
  gesendetAm: true,
  person: { select: { id: true, vorname: true, nachname: true } },
} satisfies Prisma.EmailVersandSelect;

export type VersandZeile = Prisma.EmailVersandGetPayload<{ select: typeof VERSAND_WAHL }>;

const enthaelt = (suche: string) => ({ contains: suche, mode: "insensitive" as const });

const STAND_WHERE: Record<VersandFilter["stand"], Prisma.EmailVersandWhereInput> = {
  "": {},
  verschickt: { status: "GESENDET" },
  wartet: { status: "WARTEND" },
  // Wie auf „Heute“ und unter Betrieb: ohne misslungene Testmails.
  fehler: NICHT_ZUGESTELLT,
};

function artWhere(art: string): Prisma.EmailVersandWhereInput {
  if (!art) return {};
  if (art === "infomail") return { vorlageCode: PROTOKOLL_INFOMAIL };
  return { vorlageCode: { in: MAIL_KATALOG.filter((m) => m.vorgang.toLowerCase() === art).map((m) => m.code) } };
}

/** Jedes Wort muss irgendwo vorkommen: „anna probe“ findet Anna Probe, „anna absage“ ihre Absage. */
function sucheWhere(suche: string): Prisma.EmailVersandWhereInput[] {
  return suche
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 6)
    .map((wort) => ({
      OR: [
        { betreff: enthaelt(wort) },
        { empfaenger: enthaelt(wort) },
        { text: enthaelt(wort) },
        { person: { OR: [{ vorname: enthaelt(wort) }, { nachname: enthaelt(wort) }] } },
      ],
    }));
}

export async function ladeVersand(filter: VersandFilter): Promise<{ zeilen: VersandZeile[]; anzahl: number }> {
  const where: Prisma.EmailVersandWhereInput = {
    AND: [
      filter.person ? { personId: filter.person } : {},
      STAND_WHERE[filter.stand],
      artWhere(filter.art),
      ...sucheWhere(filter.suche),
    ],
  };
  const [zeilen, anzahl] = await Promise.all([
    prisma.emailVersand.findMany({
      where,
      orderBy: [{ erstelltAm: "desc" }, { id: "desc" }],
      skip: (filter.seite - 1) * VERSAND_JE_SEITE,
      take: VERSAND_JE_SEITE,
      select: VERSAND_WAHL,
    }),
    prisma.emailVersand.count({ where }),
  ]);
  return { zeilen, anzahl };
}

/** Die jüngsten Mails an eine Person. Anmeldelinks und Testmails verdeckten sonst, was ihr geschrieben wurde. */
export async function ladeMailsAn(personId: string, hoechstens: number): Promise<VersandZeile[]> {
  return prisma.emailVersand.findMany({
    where: { personId, OR: [{ vorlageCode: null }, { vorlageCode: { notIn: [MAIL_VORLAGE.MAGIC_LINK, ...TESTMAIL_CODES] } }] },
    orderBy: [{ erstelltAm: "desc" }, { id: "desc" }],
    take: hoechstens,
    select: VERSAND_WAHL,
  });
}

// ---------------------------------------------------------------------------
// Infomails
// ---------------------------------------------------------------------------

const INFOMAIL_WAHL = {
  id: true,
  betreff: true,
  text: true,
  antwortAn: true,
  empfaengerText: true,
  erstelltAm: true,
  erstelltVon: { select: { vorname: true, nachname: true } },
} satisfies Prisma.InfomailSelect;

export type InfomailZeile = Prisma.InfomailGetPayload<{ select: typeof INFOMAIL_WAHL }> & { zahlen: InfomailZahlen };

async function mitZahlen<T extends { id: string }>(mails: T[]): Promise<(T & { zahlen: InfomailZahlen })[]> {
  const summen = await prisma.emailVersand.groupBy({
    by: ["infomailId", "status"],
    where: { infomailId: { in: mails.map((m) => m.id) } },
    _count: { _all: true },
  });
  return mails.map((m) => ({
    ...m,
    zahlen: zaehleStand(
      summen.filter((s) => s.infomailId === m.id).map((s) => ({ status: s.status as string, anzahl: s._count._all })),
    ),
  }));
}

/** Mehr als das blättert niemand durch — wer weiter zurück muss, sucht. */
export const INFOMAILS_HOECHSTENS = 100;

export async function ladeInfomails(suche: string): Promise<InfomailZeile[]> {
  const mails = await prisma.infomail.findMany({
    where: {
      AND: suche
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 6)
        .map((wort) => ({ OR: [{ betreff: enthaelt(wort) }, { text: enthaelt(wort) }, { empfaengerText: enthaelt(wort) }] })),
    },
    orderBy: { erstelltAm: "desc" },
    take: INFOMAILS_HOECHSTENS,
    select: INFOMAIL_WAHL,
  });
  return mitZahlen(mails);
}

/** So lange ohne Bewegung heißt: Der Versand ist stehen geblieben (etwa nach einem Neustart). */
const STILLSTAND_MS = 2 * 60_000;

/** Dringendes zuerst: was nicht ankam, dann was noch wartet. */
const REIHENFOLGE: Record<EmailStatus, number> = { FEHLER: 0, BOUNCE: 0, WARTEND: 1, AUSGELASSEN: 2, GESENDET: 3 };

export type InfomailAnsicht = InfomailZeile & { empfaenger: VersandZeile[]; stehtStill: boolean; wartendInsgesamt: number };

export async function ladeInfomail(id: string, jetzt = new Date()): Promise<InfomailAnsicht | null> {
  const mail = await prisma.infomail.findUnique({
    where: { id },
    select: { ...INFOMAIL_WAHL, empfaenger: { select: VERSAND_WAHL } },
  });
  if (!mail) return null;
  const [ansicht] = await mitZahlen([mail]);

  // Vor dieser Infomail kann noch eine andere in der Schlange stehen — Bewegung
  // und Restzeit gelten deshalb für die ganze Schlange, nicht nur für sie.
  const seit = new Date(jetzt.getTime() - STILLSTAND_MS);
  const [bewegt, wartendInsgesamt] =
    ansicht.zahlen.wartend > 0
      ? await Promise.all([
          prisma.emailVersand.count({ where: { infomailId: { not: null }, versuchAm: { gte: seit } } }),
          prisma.emailVersand.count({ where: { infomailId: { not: null }, status: "WARTEND", erstelltAm: { lte: mail.erstelltAm } } }),
        ])
      : [0, 0];

  return {
    ...ansicht,
    wartendInsgesamt: Math.max(wartendInsgesamt, ansicht.zahlen.wartend),
    stehtStill: ansicht.zahlen.wartend > 0 && bewegt === 0 && mail.erstelltAm < seit,
    empfaenger: [...mail.empfaenger].sort(
      (a, b) =>
        REIHENFOLGE[a.status] - REIHENFOLGE[b.status] || anzeigeName(a).localeCompare(anzeigeName(b), "de"),
    ),
  };
}

const anzeigeName = (z: VersandZeile) => (z.person ? `${z.person.nachname} ${z.person.vorname}` : z.empfaenger);

/** Betreff und Text zu Protokolleinträgen über Infomails; das Audit selbst enthält beides nicht. */
export async function ladeInfomailTexte(ids: string[]): Promise<Map<string, { betreff: string; text: string }>> {
  if (ids.length === 0) return new Map();
  const mails = await prisma.infomail.findMany({ where: { id: { in: ids } }, select: { id: true, betreff: true, text: true } });
  return new Map(mails.map((m) => [m.id, { betreff: m.betreff, text: m.text }]));
}
