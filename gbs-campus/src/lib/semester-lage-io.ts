/**
 * GBS Campus — Lage eines Semesters für die Prozessleiste
 *
 * Sammelt aus vorhandenen Daten, was `semesterWeg` (klarer-weg.ts) braucht:
 * Abende, Dozenten, Teilnehmer, Rückmeldungen, fehlende Anwesenheit, fehlende
 * Noten und offene Zeugnisse. Rechnet nirgends eigene Regeln — es gelten
 * dieselben Filter und Helfer wie auf den jeweiligen Seiten.
 */

import { prisma } from "@/lib/db";
import { abendStand, einheitVorbei } from "@/lib/heute";
import type { SemesterLage } from "@/lib/klarer-weg";
import { alsHeutigerTag, rueckmeldeStand, semesterHatBegonnen } from "@/lib/semester";
import { ordneSemester } from "@/lib/semesterplan";
import { offeneErfassung } from "@/lib/stundenplan";
import { PERSON_ZAEHLT_AKTIV, TEILNAHME_ZAEHLT } from "@/lib/teilnahme-filter";
import { TERMIN_FINDET_STATT } from "@/lib/termin-filter";
import { zaehleOffeneFaecher } from "@/lib/zeugnis-sammellauf";
import { ladeSammelVorschau, ladeZeugnisUebersicht } from "@/lib/zeugnis-io";

export async function ladeSemesterLage(semesterId: string, jetzt: Date): Promise<SemesterLage | null> {
  const semester = await prisma.semester.findUnique({
    where: { id: semesterId },
    select: { id: true, bezeichnung: true, start: true, ende: true, istAktuell: true, lehrjahr: true, halbjahr: true },
  });
  if (!semester) return null;

  const [termine, teilnahmen, eingeladene, alleSemester] = await Promise.all([
    prisma.unterrichtstermin.findMany({
      where: { semesterId, ...TERMIN_FINDET_STATT },
      select: { id: true, beginn: true, ende: true, dozentId: true, kurseinheitId: true },
    }),
    prisma.teilnahme.findMany({
      where: { semesterId, ...TEILNAHME_ZAEHLT, person: PERSON_ZAEHLT_AKTIV },
      select: { id: true, teilnahmeform: true, dabeiAb: true, leistungen: { select: { kurseinheitId: true } } },
    }),
    prisma.teilnahme.findMany({
      where: { semesterId, eingeladenAm: { not: null } },
      select: { eingeladenAm: true, bestaetigtAm: true, abgemeldetAm: true },
    }),
    prisma.semester.findMany({ select: { id: true, bezeichnung: true, start: true, ende: true, istAktuell: true } }),
  ]);
  const { laufend, naechstes } = ordneSemester(alleSemester, jetzt);
  const begonnen = semesterHatBegonnen(semester.start, jetzt);

  const vorbei = termine.filter((t) => einheitVorbei(t.beginn, t.ende, jetzt));
  const eintraege =
    vorbei.length > 0 && teilnahmen.length > 0
      ? await prisma.anwesenheit.findMany({
          where: { terminId: { in: vorbei.map((t) => t.id) }, teilnahmeId: { in: teilnahmen.map((t) => t.id) } },
          select: { terminId: true, teilnahmeId: true, status: true },
        })
      : [];
  const anwesenheit: Record<string, Record<string, string>> = {};
  for (const e of eintraege) (anwesenheit[e.terminId] ??= {})[e.teilnahmeId] = e.status;
  const ohneErfassung = offeneErfassung([
    {
      semesterBezeichnung: semester.bezeichnung,
      teilnehmer: teilnahmen.map((t) => ({ teilnahmeId: t.id, dabeiAb: t.dabeiAb })),
      termine: vorbei.map((t) => ({ id: t.id, beginn: t.beginn, text: "", fach: null, istVergangen: true })),
      anwesenheit,
    },
  ]);

  const abende = abendStand(termine, jetzt);
  const faecher = [...new Set(termine.flatMap((t) => (t.kurseinheitId ? [t.kurseinheitId] : [])))];
  const schueler = teilnahmen.filter((t) => t.teilnahmeform === "SCHUELER");
  const unterrichtFertig = abende.gesamt > 0 && abende.gehalten >= abende.gesamt;

  // Zeugnisse sind erst nach dem letzten Abend Thema — vorher nicht laden.
  let zeugnisseOffen = 0;
  if (unterrichtFertig) {
    const vorschau = await ladeSammelVorschau(semester, "SEMESTER", await ladeZeugnisUebersicht(semesterId, "SEMESTER"));
    zeugnisseOffen = vorschau.zeugnisse + vorschau.bescheinigungen;
  }

  return {
    id: semester.id,
    bezeichnung: semester.bezeichnung,
    start: semester.start,
    istAktuell: semester.istAktuell,
    begonnen,
    vorbei: semester.ende.getTime() < alsHeutigerTag(jetzt).getTime(),
    abende,
    ohneDozent: termine.filter((t) => t.beginn > jetzt && t.dozentId === null).length,
    teilnehmer: teilnahmen.length,
    eingeladen: eingeladene.length,
    ohneAntwort: eingeladene.filter((t) => rueckmeldeStand(t) === "offen").length,
    anwesenheitOffen: ohneErfassung.length,
    schueler: schueler.length,
    schuelerOhneNoten: schueler.filter((t) => zaehleOffeneFaecher(faecher, t.leistungen.map((l) => l.kurseinheitId)) > 0).length,
    zeugnisseOffen,
    folge:
      semester.istAktuell && naechstes
        ? {
            id: naechstes.id,
            bezeichnung: naechstes.bezeichnung,
            start: naechstes.start,
            begonnen: semesterHatBegonnen(naechstes.start, jetzt),
          }
        : null,
    loestAb: naechstes?.id === semester.id && begonnen ? (laufend?.bezeichnung ?? "") : null,
  };
}
