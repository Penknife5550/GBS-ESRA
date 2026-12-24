/**
 * GBS Campus — Was der Dozent an seinen Abenden selbst einträgt: Thema und „Ich falle aus“
 *
 * Das Thema gehört dem, der unterrichtet; die Teilnehmer sehen es sofort.
 *
 * „Ich falle aus“ ist eine Meldung, keine Absage: Der Abend bleibt für alle
 * stehen, bis die Schule entscheidet — absagen, verlegen oder jemand anderen
 * eintragen. Nach einem Grund wird nicht gefragt, damit keine Gesundheitsdaten
 * entstehen. Die Meldung gilt für den ganzen Tag und endet, wenn der Abend auf
 * einen anderen Tag rückt, ein anderer unterrichtet oder jemand sie zurücknimmt.
 * Mit dem Abend endet sie nicht: Solange niemand sagt, wer unterrichtet hat,
 * gibt es für ihn kein Honorar (`TERMIN_FUERS_HONORAR`), und die Aufgabe bleibt.
 */

import { protokolliere } from "@/lib/audit";
import { type AusfallMeldung, gruppiereAusfaelle } from "@/lib/abend-aenderung";
import type { Nein } from "@/lib/abend-aenderung-io";
import { MAIL_VORLAGE, TAG_MS } from "@/lib/constants";
import { berlinerTag, tagLang, uhrzeit } from "@/lib/datum";
import { prisma } from "@/lib/db";
import { portalLink } from "@/lib/portal-link";
import { TERMIN_FINDET_STATT } from "@/lib/termin-filter";
import { sendeAnRollen } from "@/lib/verteiler";

const FREMD: { nein: Nein } = { nein: { status: 404, meldung: "Dieser Abend gehört nicht zu Ihrem Unterricht." } };

/** Setzt oder leert das Thema eines eigenen Abends, kommend oder vergangen. */
export async function setzeThemaAlsDozent(e: {
  dozentId: string;
  terminId: string;
  thema: string | null;
  headers: Headers;
}): Promise<{ nein: Nein } | { gespeichert: true }> {
  const termin = await prisma.unterrichtstermin.findUnique({
    where: { id: e.terminId },
    select: { dozentId: true, thema: true, abgesagtAm: true },
  });
  // Fremd und unbekannt klingen gleich — ein Dozent soll fremde Ids nicht abfragen können.
  if (!termin || termin.dozentId !== e.dozentId) return FREMD;
  if (termin.abgesagtAm) return { nein: { status: 409, meldung: "Dieser Abend ist abgesagt." } };
  if (termin.thema === e.thema) return { gespeichert: true };

  const { count } = await prisma.unterrichtstermin.updateMany({ where: { id: e.terminId, dozentId: e.dozentId }, data: { thema: e.thema } });
  if (count === 0) return FREMD;
  await protokolliere({
    aktion: "STUNDENPLAN_THEMA_GEAENDERT",
    objektTyp: "Unterrichtstermin",
    objektId: e.terminId,
    akteurId: e.dozentId,
    vorher: { thema: termin.thema },
    nachher: { thema: e.thema },
    headers: e.headers,
  });
  return { gespeichert: true };
}

/** Die noch nicht begonnenen, stattfindenden Einheiten eines Dozenten am Tag des genannten Abends. */
async function einheitenDesTages(dozentId: string, beginn: Date, jetzt: Date) {
  const tag = berlinerTag(beginn);
  const rundum = await prisma.unterrichtstermin.findMany({
    where: {
      dozentId,
      beginn: { gt: new Date(Math.max(jetzt.getTime(), beginn.getTime() - TAG_MS)), lt: new Date(beginn.getTime() + TAG_MS) },
      ...TERMIN_FINDET_STATT,
    },
    orderBy: { beginn: "asc" },
    select: {
      id: true,
      semesterId: true,
      beginn: true,
      ausfallGemeldetAm: true,
      kurseinheit: { select: { fach: { select: { bezeichnung: true } } } },
    },
  });
  return rundum.filter((t) => berlinerTag(t.beginn) === tag);
}

export type AusfallErgebnis =
  | { nein: Nein }
  /** `erreicht`: Ging wenigstens eine E-Mail an die Schule raus? Sonst soll der Dozent anrufen. */
  | { gemeldet: boolean; erreicht: boolean };

/** „Ich falle aus“ oder „Ich komme doch“, durch den Dozenten selbst. */
export async function meldeAusfallAlsDozent(e: {
  dozentId: string;
  dozentName: string;
  terminId: string;
  faelltAus: boolean;
  jetzt: Date;
  headers: Headers;
}): Promise<AusfallErgebnis> {
  const termin = await prisma.unterrichtstermin.findUnique({
    where: { id: e.terminId },
    select: { dozentId: true, beginn: true, abgesagtAm: true },
  });
  if (!termin || termin.dozentId !== e.dozentId) return FREMD;
  if (termin.abgesagtAm) return { nein: { status: 409, meldung: "Dieser Abend ist schon abgesagt." } };

  const einheiten = await einheitenDesTages(e.dozentId, termin.beginn, e.jetzt);
  if (einheiten.length === 0) {
    return { nein: { status: 409, meldung: "Der Abend hat schon begonnen. Bitte rufen Sie in der Schule an." } };
  }

  const { count } = await prisma.unterrichtstermin.updateMany({
    where: {
      id: { in: einheiten.map((t) => t.id) },
      dozentId: e.dozentId,
      ausfallGemeldetAm: e.faelltAus ? null : { not: null },
      ...TERMIN_FINDET_STATT,
    },
    data: { ausfallGemeldetAm: e.faelltAus ? e.jetzt : null },
  });
  // Doppelklick oder zweites Fenster: Die Schule weiß es schon.
  if (count === 0) return { gemeldet: e.faelltAus, erreicht: true };

  await protokolliere({
    aktion: e.faelltAus ? "AUSFALL_GEMELDET" : "AUSFALL_ZURUECKGENOMMEN",
    objektTyp: "Unterrichtstermin",
    objektId: einheiten[0].id,
    akteurId: e.dozentId,
    nachher: { abend: berlinerTag(termin.beginn), einheiten: count },
    headers: e.headers,
  });
  if (!e.faelltAus) return { gemeldet: false, erreicht: true };

  const versand = await sendeAnRollen({
    vorlageCode: MAIL_VORLAGE.DOZENT_FAELLT_AUS,
    ohnePersonId: e.dozentId,
    werte: {
      dozent: e.dozentName,
      abend: tagLang(termin.beginn),
      einheiten: einheiten.map((t) => [uhrzeit(t.beginn), t.kurseinheit?.fach.bezeichnung].filter(Boolean).join(" ")).join(", "),
      link: portalLink(`/verwaltung/stundenplan?semester=${einheiten[0].semesterId}`),
    },
  });
  return { gemeldet: true, erreicht: versand.gesendet > 0 || versand.ausgeschaltet };
}

/** Die Schule nimmt die Meldung zurück: „Kommt doch“, nach dem Abend „Hat doch unterrichtet“. */
export async function nimmAusfallZurueck(e: { terminIds: string[]; akteurId: string; headers: Headers }): Promise<{ geaendert: number }> {
  const { count } = await prisma.unterrichtstermin.updateMany({
    where: { id: { in: e.terminIds }, ausfallGemeldetAm: { not: null } },
    data: { ausfallGemeldetAm: null },
  });
  if (count > 0) {
    await protokolliere({
      aktion: "AUSFALL_ZURUECKGENOMMEN",
      objektTyp: "Unterrichtstermin",
      objektId: e.terminIds[0],
      akteurId: e.akteurId,
      nachher: { einheiten: count, durchSchule: true },
      headers: e.headers,
    });
  }
  return { geaendert: count };
}

/** Gemeldete Ausfälle, über die noch niemand entschieden hat — auch die schon vergangener Abende. */
export async function ladeAusfallMeldungen(jetzt: Date): Promise<AusfallMeldung[]> {
  const termine = await prisma.unterrichtstermin.findMany({
    where: { ausfallGemeldetAm: { not: null }, ...TERMIN_FINDET_STATT },
    orderBy: { beginn: "asc" },
    select: {
      id: true,
      semesterId: true,
      beginn: true,
      dozentId: true,
      dozent: { select: { vorname: true, nachname: true } },
      kurseinheit: { select: { fach: { select: { bezeichnung: true } } } },
    },
  });
  return gruppiereAusfaelle(
    termine.map((t) => ({
      id: t.id,
      semesterId: t.semesterId,
      beginn: t.beginn,
      dozentId: t.dozentId,
      dozentName: t.dozent ? `${t.dozent.vorname} ${t.dozent.nachname}` : "Der Dozent",
      fach: t.kurseinheit?.fach.bezeichnung ?? null,
    })),
    jetzt,
  );
}
