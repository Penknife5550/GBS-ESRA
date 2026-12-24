/**
 * GBS Campus — Daten für „Meine Daten“ (Übersicht und Abende des Teilnehmers)
 *
 * Ergänzt `ladeEigeneUnterrichtstermine` (lib/stundenplan-io.ts) um das, was die
 * Seiten seit dem Oberflächenplan 09/2026 zusätzlich zeigen: auch die kommenden
 * Abende, Uhrzeit bis Ende, Fach und Thema. Status, „darf selbst bestätigen“ und
 * die Quote (Modell A) kommen unverändert aus dem geprüften Lader.
 */

import { berlinerTag } from "@/lib/datum";
import { prisma } from "@/lib/db";
import { einheitVorbei } from "@/lib/heute";
import { ladeEigeneUnterrichtstermine } from "@/lib/stundenplan-io";
import { terminVergangen } from "@/lib/selbstbestaetigung";
import { TEILNAHME_ZAEHLT } from "@/lib/teilnahme-filter";
import { terminZaehlt, type QuoteModellA } from "@/lib/stundenplan";

export type MeinAbend = {
  id: string;
  beginn: Date;
  ende: Date | null;
  fach: string | null;
  thema: string | null;
  istVergangen: boolean;
  /** Eigener Status an einem gehaltenen Abend; null = noch kein Eintrag. */
  status: string | null;
  /** Darf die Person diesen Abend selbst bestätigen oder ändern? Nein, sobald die Schule erfasst hat. */
  darfBestaetigen: boolean;
  /** Zu Ende — bis dahin führt der Teams-Link noch in die laufende Besprechung. */
  istZuEnde: boolean;
  /** Abgesagt: Der Abend zählt nicht und lässt sich nicht bestätigen. */
  abgesagtAm: Date | null;
  verlegtVon: Date | null;
  zuletztVon: Date | null;
  /** Der Satz der Schule zu Absage oder Verlegung. */
  aenderungHinweis: string | null;
  /** Der eigene Link des Abends, sonst der des Semesters. */
  onlineLink: string | null;
  aufzeichnungLink: string | null;
  /** Hat sich für diesen Abend abgemeldet. */
  abgemeldet: boolean;
};

export type MeinSemester = {
  teilnahmeId: string;
  bezeichnung: string;
  istAktuell: boolean;
  teilnahmeform: string;
  /** Die eigene Quote über alle zählenden Abende; null, solange noch keiner gehalten ist. */
  quote: QuoteModellA | null;
  /** Die Abende des Semesters, gehaltene und kommende, nach Beginn — ohne die vor dem eigenen Einstieg. */
  abende: MeinAbend[];
};

/** Die zählenden Teilnahmen der Person (neuestes Semester zuerst) mit allen Abenden. */
export async function ladeMeineSemester(personId: string, jetzt: Date): Promise<MeinSemester[]> {
  const teilnahmen = await prisma.teilnahme.findMany({
    where: { personId, ...TEILNAHME_ZAEHLT },
    orderBy: { semester: { start: "desc" } },
    select: {
      id: true,
      semesterId: true,
      teilnahmeform: true,
      dabeiAb: true,
      semester: { select: { bezeichnung: true, istAktuell: true, onlineLink: true } },
      abmeldungen: { select: { terminId: true } },
    },
  });
  if (teilnahmen.length === 0) return [];

  const [gruppen, termine] = await Promise.all([
    ladeEigeneUnterrichtstermine(personId, jetzt),
    // Auch abgesagte Abende: Hier soll stehen, dass sie ausfallen. Gezählt werden
    // sie nicht — Status und Quote kommen aus dem Lader oben.
    prisma.unterrichtstermin.findMany({
      where: { semesterId: { in: teilnahmen.map((t) => t.semesterId) } },
      orderBy: { beginn: "asc" },
      select: {
        id: true,
        semesterId: true,
        beginn: true,
        ende: true,
        thema: true,
        abgesagtAm: true,
        verlegtVon: true,
        zuletztVon: true,
        aenderungHinweis: true,
        onlineLink: true,
        aufzeichnungLink: true,
        kurseinheit: { select: { fach: { select: { bezeichnung: true } } } },
      },
    }),
  ]);
  const eigene = new Map(gruppen.flatMap((g) => g.termine.map((t) => [t.id, t] as const)));
  const quoteVon = new Map(gruppen.map((g) => [g.teilnahmeId, g.quote]));

  return teilnahmen.map((t) => ({
    teilnahmeId: t.id,
    bezeichnung: t.semester.bezeichnung,
    istAktuell: t.semester.istAktuell,
    teilnahmeform: t.teilnahmeform,
    quote: quoteVon.get(t.id) ?? null,
    abende: termine
      .filter((termin) => termin.semesterId === t.semesterId && terminZaehlt(termin.beginn, t.dabeiAb, eigene.get(termin.id)?.status))
      .map((termin) => {
        const eintrag = eigene.get(termin.id);
        const istVergangen = terminVergangen(termin.beginn, jetzt);
        return {
          id: termin.id,
          beginn: termin.beginn,
          ende: termin.ende,
          fach: termin.kurseinheit?.fach.bezeichnung ?? null,
          thema: termin.thema?.trim() || null,
          istVergangen,
          status: eintrag?.status ?? null,
          // Fehlt der Abend im geprüften Lader (etwa gerade erst angelegt), wird
          // er nicht zur Bestätigung angeboten.
          darfBestaetigen: istVergangen && (eintrag?.darfBestaetigen ?? false),
          istZuEnde: einheitVorbei(termin.beginn, termin.ende, jetzt),
          abgesagtAm: termin.abgesagtAm,
          verlegtVon: termin.verlegtVon,
          zuletztVon: termin.zuletztVon,
          aenderungHinweis: termin.aenderungHinweis,
          onlineLink: termin.onlineLink ?? t.semester.onlineLink,
          aufzeichnungLink: termin.aufzeichnungLink,
          abgemeldet: t.abmeldungen.some((a) => a.terminId === termin.id),
        };
      }),
  }));
}

/** Alle Einheiten des nächsten Unterrichtstags; ein laufender Abend bleibt es bis zu seinem Ende. */
export function naechsterTag(semester: MeinSemester[]): MeinAbend[] {
  const kommende = semester
    .flatMap((s) => s.abende)
    .filter((a) => !a.istZuEnde && !a.abgesagtAm)
    .sort((a, b) => a.beginn.getTime() - b.beginn.getTime());
  if (kommende.length === 0) return [];
  const tag = berlinerTag(kommende[0].beginn);
  return kommende.filter((a) => berlinerTag(a.beginn) === tag);
}

/** Das Semester, um das es gerade geht: das laufende, sonst das mit dem nächsten Abend, sonst das neueste. */
export function aktuellesSemester(semester: MeinSemester[]): MeinSemester | null {
  return (
    semester.find((s) => s.istAktuell) ??
    semester.find((s) => s.abende.some((a) => !a.istVergangen && !a.abgesagtAm)) ??
    semester[0] ??
    null
  );
}
