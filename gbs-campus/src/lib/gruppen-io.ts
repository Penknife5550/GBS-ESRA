/**
 * GBS Campus — Gruppen lesen und pflegen (Datenbank)
 *
 * Regeln und Auswahl stehen DB-frei in `gruppen.ts`. Gepflegt werden nur die
 * eigenen Gruppen; „Dieses Semester“ und die anderen berechneten entstehen beim
 * Lesen. Ansehen darf, wer Personen lesen darf (PERSON_LESEN_ALLE), ändern, wer
 * Personen bearbeiten darf (PERSON_BEARBEITEN_ALLE) — die Zuordnung ist eine
 * Angabe an der Person wie Telefon oder Teilnahmeform.
 */

import { Prisma } from "@prisma/client";
import { protokolliere } from "@/lib/audit";
import { ROLLE } from "@/lib/constants";
import { prisma } from "@/lib/db";
import {
  berechneAutoGruppen,
  pruefeGruppe,
  type AuswahlDaten,
  type AuswahlPerson,
  type AuswahlSemester,
  type GruppenFehler,
} from "@/lib/gruppen";
import { TEILNAHME_ZAEHLT } from "@/lib/teilnahme-filter";

const DOZENTEN_ROLLEN: string[] = [ROLLE.DOZENT, ROLLE.GASTDOZENT];
const MITARBEITER_ROLLEN: string[] = [ROLLE.SCHULLEITER, ROLLE.VERWALTUNG, ROLLE.ADMIN];

async function ladeSemester(jetzt: Date): Promise<(AuswahlSemester & { vorbei: boolean })[]> {
  const [semester, kurse] = await Promise.all([
    prisma.semester.findMany({
      orderBy: { start: "desc" },
      select: { id: true, bezeichnung: true, start: true, ende: true, istAktuell: true, lehrjahr: true, halbjahr: true },
    }),
    prisma.kurseinheit.findMany({
      where: { aktiv: true },
      orderBy: [{ sortierung: "asc" }, { titel: "asc" }],
      select: { id: true, titel: true, jahrgangsjahr: true, halbjahr: true },
    }),
  ]);
  const laufendes = semester.find((s) => s.istAktuell);
  const danach = semester.filter((s) => s.start > (laufendes?.start ?? jetzt));
  const naechstes = danach.at(-1);
  return semester.map((s) => ({
    id: s.id,
    bezeichnung: s.bezeichnung,
    laeuft: s.istAktuell,
    naechstes: s.id === naechstes?.id,
    vorbei: !s.istAktuell && s.ende < jetzt,
    kurse: kurse
      .filter((k) => k.jahrgangsjahr === s.lehrjahr && k.halbjahr === s.halbjahr)
      .map((k) => ({ id: k.id, titel: k.titel })),
  }));
}

/**
 * Alle Personen, die man auswählen kann, mit Semestern und Gruppen. Einmal
 * geladen filtert der Browser beim Tippen ohne Wartezeit. Endzustände
 * (ausgeschlossen, verstorben, anonymisiert) fehlen: An sie geht nichts mehr.
 */
export async function ladeAuswahl(jetzt = new Date()): Promise<AuswahlDaten> {
  const [semester, personen, eigene] = await Promise.all([
    ladeSemester(jetzt),
    prisma.person.findMany({
      where: { status: { istTerminal: false } },
      orderBy: [{ nachname: "asc" }, { vorname: "asc" }],
      select: {
        id: true,
        vorname: true,
        nachname: true,
        email: true,
        ort: true,
        infomailAbbestelltAm: true,
        status: { select: { code: true, bezeichnung: true, istAktiv: true } },
        rollen: { select: { rolleCode: true } },
        teilnahmen: { where: TEILNAHME_ZAEHLT, select: { semesterId: true, teilnahmeform: true } },
        anmeldungen: {
          where: { eingereichtAm: { not: null } },
          orderBy: { eingereichtAm: "desc" },
          take: 1,
          select: { status: true },
        },
      },
    }),
    prisma.gruppe.findMany({
      orderBy: { name: "asc" },
      select: { id: true, name: true, beschreibung: true, mitglieder: { select: { personId: true } } },
    }),
  ]);

  const vorbei = new Set(semester.filter((s) => s.vorbei).map((s) => s.id));
  const auswahl: AuswahlPerson[] = personen.map((p) => ({
    id: p.id,
    vorname: p.vorname,
    nachname: p.nachname,
    email: p.email,
    ort: p.ort,
    status: { code: p.status.code, bezeichnung: p.status.bezeichnung },
    aktiv: p.status.istAktiv,
    teilnahmen: p.teilnahmen
      .filter((t) => p.status.istAktiv || vorbei.has(t.semesterId))
      .map((t) => ({ semesterId: t.semesterId, form: t.teilnahmeform })),
    dozent: p.rollen.some((r) => DOZENTEN_ROLLEN.includes(r.rolleCode)),
    mitarbeiter: p.rollen.some((r) => MITARBEITER_ROLLEN.includes(r.rolleCode)),
    abgelehnt: p.anmeldungen[0]?.status === "ABGELEHNT",
    abbestellt: p.infomailAbbestelltAm !== null,
  }));

  const waehlbar = new Set(auswahl.map((p) => p.id));
  return {
    personen: auswahl,
    semester: semester.map(({ vorbei: _, ...s }) => s),
    gruppen: [
      ...berechneAutoGruppen(auswahl, semester),
      ...eigene.map((g) => ({
        schluessel: g.id,
        name: g.name,
        beschreibung: g.beschreibung ?? "",
        eigene: true,
        personIds: g.mitglieder.map((m) => m.personId).filter((id) => waehlbar.has(id)),
      })),
    ],
  };
}

export type GruppeDerPerson = { id: string; name: string; dabei: boolean };

/** Alle eigenen Gruppen und ob diese Person darin ist — für die Akte. */
export async function ladeGruppenDerPerson(personId: string): Promise<GruppeDerPerson[]> {
  const gruppen = await prisma.gruppe.findMany({
    orderBy: { name: "asc" },
    select: { id: true, name: true, mitglieder: { where: { personId }, select: { personId: true } } },
  });
  return gruppen.map((g) => ({ id: g.id, name: g.name, dabei: g.mitglieder.length > 0 }));
}

// ---------------------------------------------------------------------------
// Anlegen, ändern, löschen
// ---------------------------------------------------------------------------

type Akteur = { id: string };

export type GruppenErgebnis =
  | { ok: true; id: string }
  | { ok: false; art: "UNBEKANNT" }
  | { ok: false; art: "EINGABE"; fehler: GruppenFehler };

/** Gleicher Name in anderer Schreibweise? „chor“ und „Chor“ wären in jeder Auswahl zwei Einträge. */
async function nameVergeben(name: string, ausser?: string): Promise<boolean> {
  const gleich = await prisma.gruppe.findFirst({
    where: { name: { equals: name, mode: "insensitive" }, ...(ausser ? { id: { not: ausser } } : {}) },
    select: { id: true },
  });
  return gleich !== null;
}

const vergeben = (name: string): GruppenErgebnis => ({
  ok: false,
  art: "EINGABE",
  fehler: { name: `Eine Gruppe „${name}“ gibt es schon.` },
});

const istDoppelt = (fehler: unknown) =>
  fehler instanceof Prisma.PrismaClientKnownRequestError && fehler.code === "P2002";

/** Nur Personen, die es gibt und an die noch etwas gehen kann. */
async function nurWaehlbare(personIds: readonly string[], tx: Prisma.TransactionClient): Promise<string[]> {
  if (personIds.length === 0) return [];
  const personen = await tx.person.findMany({
    where: { id: { in: [...new Set(personIds)] }, status: { istTerminal: false } },
    select: { id: true },
  });
  return personen.map((p) => p.id);
}

export async function legeGruppeAn(
  eingabe: { name: string; beschreibung: string; personIds: readonly string[] },
  akteur: Akteur,
  headers?: Headers,
): Promise<GruppenErgebnis> {
  const { werte, fehler } = pruefeGruppe(eingabe);
  if (Object.keys(fehler).length > 0) return { ok: false, art: "EINGABE", fehler };
  if (await nameVergeben(werte.name)) return vergeben(werte.name);

  let ergebnis: { id: string; personIds: string[] };
  try {
    ergebnis = await prisma.$transaction(async (tx) => {
      const personIds = await nurWaehlbare(eingabe.personIds, tx);
      const gruppe = await tx.gruppe.create({
        data: {
          ...werte,
          erstelltVonId: akteur.id,
          mitglieder: { create: personIds.map((personId) => ({ personId, hinzugefuegtVonId: akteur.id })) },
        },
        select: { id: true },
      });
      return { id: gruppe.id, personIds };
    });
  } catch (f) {
    if (istDoppelt(f)) return vergeben(werte.name);
    throw f;
  }
  await protokolliere({
    aktion: "GRUPPE_ANGELEGT",
    objektTyp: "Gruppe",
    objektId: ergebnis.id,
    akteurId: akteur.id,
    nachher: { name: werte.name, personIds: ergebnis.personIds },
    headers,
  });
  return { ok: true, id: ergebnis.id };
}

export async function aendereGruppe(
  id: string,
  eingabe: { name: string; beschreibung: string },
  akteur: Akteur,
  headers?: Headers,
): Promise<GruppenErgebnis> {
  const vorher = await prisma.gruppe.findUnique({ where: { id }, select: { name: true, beschreibung: true } });
  if (!vorher) return { ok: false, art: "UNBEKANNT" };
  const { werte, fehler } = pruefeGruppe(eingabe);
  if (Object.keys(fehler).length > 0) return { ok: false, art: "EINGABE", fehler };
  if (await nameVergeben(werte.name, id)) return vergeben(werte.name);
  if (vorher.name === werte.name && vorher.beschreibung === werte.beschreibung) return { ok: true, id };

  try {
    const geschrieben = await prisma.gruppe.updateMany({ where: { id }, data: werte });
    if (geschrieben.count === 0) return { ok: false, art: "UNBEKANNT" };
  } catch (f) {
    if (istDoppelt(f)) return vergeben(werte.name);
    throw f;
  }
  await protokolliere({ aktion: "GRUPPE_GEAENDERT", objektTyp: "Gruppe", objektId: id, akteurId: akteur.id, vorher, nachher: werte, headers });
  return { ok: true, id };
}

/** Löscht die Gruppe und die Zuordnungen, nie eine Person. Wer darin war, steht danach im Protokoll. */
export async function loescheGruppe(id: string, akteur: Akteur, headers?: Headers): Promise<boolean> {
  const gruppe = await prisma.gruppe.findUnique({
    where: { id },
    select: { name: true, mitglieder: { select: { personId: true } } },
  });
  if (!gruppe) return false;
  const geloescht = await prisma.gruppe.deleteMany({ where: { id } });
  if (geloescht.count === 0) return false;
  await protokolliere({
    aktion: "GRUPPE_GELOESCHT",
    objektTyp: "Gruppe",
    objektId: id,
    akteurId: akteur.id,
    vorher: { name: gruppe.name, personIds: gruppe.mitglieder.map((m) => m.personId) },
    headers,
  });
  return true;
}

// ---------------------------------------------------------------------------
// Zuordnen
// ---------------------------------------------------------------------------

/**
 * Nimmt Personen in eine Gruppe auf oder aus ihr heraus. Wer schon (nicht mehr)
 * darin ist, wird übersprungen — zweimal klicken schadet nicht. Liefert, wie viele
 * sich wirklich geändert haben, oder null, wenn es die Gruppe nicht gibt.
 */
export async function ordneZu(
  gruppeId: string,
  aenderung: { dazu?: readonly string[]; weg?: readonly string[] },
  akteur: Akteur,
  headers?: Headers,
): Promise<{ dazu: number; weg: number } | null> {
  const ergebnis = await prisma.$transaction(async (tx) => {
    // Sperrt die Gruppe: Eine zeitgleiche Löschung ließe das Anlegen sonst am Fremdschlüssel scheitern.
    const [gruppe] = await tx.$queryRaw<{ name: string }[]>`
      SELECT "name" FROM "gruppen" WHERE "id" = ${gruppeId} FOR UPDATE`;
    if (!gruppe) return null;
    const schonDrin = new Set(
      (await tx.gruppenMitglied.findMany({ where: { gruppeId }, select: { personId: true } })).map((m) => m.personId),
    );
    const dazu = (await nurWaehlbare(aenderung.dazu ?? [], tx)).filter((id) => !schonDrin.has(id));
    const weg = [...new Set(aenderung.weg ?? [])].filter((id) => schonDrin.has(id));
    await tx.gruppenMitglied.createMany({
      data: dazu.map((personId) => ({ gruppeId, personId, hinzugefuegtVonId: akteur.id })),
    });
    await tx.gruppenMitglied.deleteMany({ where: { gruppeId, personId: { in: weg } } });
    return { name: gruppe.name, dazu, weg };
  });
  if (!ergebnis) return null;
  if (ergebnis.dazu.length + ergebnis.weg.length > 0) {
    await protokolliere({
      aktion: "GRUPPE_MITGLIEDER_GEAENDERT",
      objektTyp: "Gruppe",
      objektId: gruppeId,
      akteurId: akteur.id,
      nachher: { name: ergebnis.name, aufgenommen: ergebnis.dazu, entfernt: ergebnis.weg },
      headers,
    });
  }
  return { dazu: ergebnis.dazu.length, weg: ergebnis.weg.length };
}

/** Setzt die Gruppen einer Person auf genau diese — für die Häkchenliste in der Akte. */
export async function setzeGruppenDerPerson(
  personId: string,
  gruppenIds: readonly string[],
  akteur: Akteur,
  headers?: Headers,
): Promise<boolean> {
  const person = await prisma.person.findFirst({
    where: { id: personId, status: { istTerminal: false } },
    select: { id: true },
  });
  if (!person) return false;
  const soll = new Set(gruppenIds);
  for (const gruppe of await ladeGruppenDerPerson(personId)) {
    if (gruppe.dabei === soll.has(gruppe.id)) continue;
    await ordneZu(gruppe.id, gruppe.dabei ? { weg: [personId] } : { dazu: [personId] }, akteur, headers);
  }
  return true;
}
