/**
 * GBS Campus — lesbare Namen zu Personen-Ids
 *
 * Für Genehmiger, Freigeber und Aussteller auf Belegen, Zeugnissen und in
 * Übersichten. Lag vorher im Honorarmodul und wurde von dort auch ins
 * Zeugnismodul importiert. Dazu die Auflösung für das Protokoll: um welche
 * Person ein Audit-Eintrag geht.
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";

/**
 * Ordnet Akteur-/Personen-Ids lesbare Namen („Nachname, Vorname") zu. Unter der
 * DMS-Sperre mit deren Transaktion (`client` = tx) aufrufen — sonst belegt jeder
 * Versand eine zweite Pool-Verbindung, waehrend die erste auf SMTP wartet.
 */
export async function ladeAkteurNamen(
  ids: string[],
  client: Prisma.TransactionClient = prisma,
): Promise<Map<string, string>> {
  const eindeutige = [...new Set(ids.filter(Boolean))];
  if (eindeutige.length === 0) return new Map();
  const personen = await client.person.findMany({
    where: { id: { in: eindeutige } },
    select: { id: true, vorname: true, nachname: true },
  });
  return new Map(personen.map((p) => [p.id, `${p.nachname}, ${p.vorname}`]));
}

/** Eine Person hinter einem Protokolleintrag, wie die Protokollseite sie zeigt. */
export type BetroffenePerson = { id: string; name: string };

/** Schlüssel in der Zuordnung von `ladeBetroffenePersonen`. */
export function objektSchluessel(objektTyp: string, objektId: string | null): string {
  return `${objektTyp}:${objektId ?? ""}`;
}

/**
 * Welche Person steckt hinter „Person 3f2a…", „Anmeldung 91c0…", „Zeugnis …"?
 *
 * Der Name steht mit Absicht nicht im Audit-Log: Es lässt sich nicht ändern,
 * eine Anonymisierung käme dort also nie an. Deshalb wird er erst beim Anzeigen
 * nachgeschlagen — nach der Anonymisierung steht da der Platzhalter, nach einer
 * Löschung nur noch die Kennung.
 *
 * Objekte ohne eine einzelne Person dahinter (Semester, Termin, Honorarsatz,
 * System) fehlen in der Zuordnung.
 */
export async function ladeBetroffenePersonen(
  eintraege: { objektTyp: string; objektId: string | null }[],
): Promise<Map<string, BetroffenePerson>> {
  const ids = (typ: string) => [
    ...new Set(eintraege.filter((e) => e.objektTyp === typ && e.objektId).map((e) => e.objektId as string)),
  ];
  const wahl = { id: true, vorname: true, nachname: true } as const;
  const where = (typ: string) => ({ id: { in: ids(typ) } });

  const [personen, anmeldungen, teilnahmen, zeugnisse, abrechnungen] = await Promise.all([
    prisma.person.findMany({ where: where("Person"), select: wahl }),
    prisma.anmeldung.findMany({ where: where("Anmeldung"), select: { id: true, person: { select: wahl } } }),
    prisma.teilnahme.findMany({ where: where("Teilnahme"), select: { id: true, person: { select: wahl } } }),
    prisma.zeugnis.findMany({ where: where("Zeugnis"), select: { id: true, person: { select: wahl } } }),
    prisma.honorarAbrechnung.findMany({ where: where("HonorarAbrechnung"), select: { id: true, dozent: { select: wahl } } }),
  ]);

  const zuordnung = new Map<string, BetroffenePerson>();
  const merke = (typ: string, id: string, p: { id: string; vorname: string; nachname: string } | null) => {
    if (p) zuordnung.set(objektSchluessel(typ, id), { id: p.id, name: `${p.vorname} ${p.nachname}` });
  };
  personen.forEach((p) => merke("Person", p.id, p));
  anmeldungen.forEach((a) => merke("Anmeldung", a.id, a.person));
  teilnahmen.forEach((t) => merke("Teilnahme", t.id, t.person));
  zeugnisse.forEach((z) => merke("Zeugnis", z.id, z.person));
  abrechnungen.forEach((a) => merke("HonorarAbrechnung", a.id, a.dozent));
  return zuordnung;
}
