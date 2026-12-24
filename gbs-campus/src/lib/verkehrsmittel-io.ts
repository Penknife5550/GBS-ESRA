/**
 * GBS Campus — Verkehrsmittel und Kilometersätze: Datenbank-Operationen
 *
 * Die Schule pflegt selbst, womit ihre Dozenten fahren und was sie dafür
 * bekommen (Einstellungen → Fahrtkosten). Ein Satz wird nie überschrieben: Eine
 * Änderung ist eine neue Zeile mit „gültig ab“. Schon eingereichte Anträge haben
 * ihren Satz eingefroren und ändern sich dadurch nicht.
 */

import { Prisma, type FahrtArt } from "@prisma/client";
import { prisma } from "@/lib/db";
import { protokolliere } from "@/lib/audit";
import { alsTagesdatum } from "@/lib/datum";
import type { KorrekturFehler } from "@/lib/honorar-korrektur";
import type { VerkehrsmittelZeile } from "@/lib/fahrtkosten";

/** Alle Verkehrsmittel mit ihren Sätzen, in der Reihenfolge der Auswahl. */
export async function ladeVerkehrsmittel(client: Prisma.TransactionClient = prisma): Promise<VerkehrsmittelZeile[]> {
  const zeilen = await client.verkehrsmittel.findMany({
    orderBy: [{ sortierung: "asc" }, { bezeichnung: "asc" }],
    include: { saetze: { orderBy: [{ gueltigAb: "desc" }, { eingetragenAm: "desc" }] } },
  });
  return zeilen.map((v) => ({
    id: v.id,
    bezeichnung: v.bezeichnung,
    art: v.art,
    aktiv: v.aktiv,
    saetze: v.saetze.map((s) => ({
      centJeKm: s.centJeKm,
      gueltigAb: s.gueltigAb.toISOString().slice(0, 10),
      eingetragenAm: s.eingetragenAm.toISOString(),
    })),
  }));
}

export type PflegeErgebnis = { ok: true; id: string } | { ok: false; code: KorrekturFehler; meldung: string };

const NAME_VERGEBEN = { ok: false, code: "konflikt", meldung: "Ein Verkehrsmittel mit diesem Namen gibt es schon." } as const;

function istDoppelt(fehler: unknown): boolean {
  return fehler instanceof Prisma.PrismaClientKnownRequestError && fehler.code === "P2002";
}

/** Denselben Namen gibt es nur einmal, auch in anderer Schreibweise („auto“); der Index der Datenbank fängt nur den gleichen. */
async function nameVergeben(bezeichnung: string, ausserId?: string): Promise<boolean> {
  return (await prisma.verkehrsmittel.count({ where: { bezeichnung: { equals: bezeichnung, mode: "insensitive" }, id: { not: ausserId } } })) > 0;
}

type Akteur = { id: string; headers?: Headers };

/** Legt ein Verkehrsmittel an; bei KILOMETER gleich mit dem ersten Satz. */
export async function legeVerkehrsmittelAn(
  e: { bezeichnung: string; art: FahrtArt; centJeKm: number | null; gueltigAb: string },
  akteur: Akteur,
): Promise<PflegeErgebnis> {
  if (e.art === "KILOMETER" && e.centJeKm === null) return { ok: false, code: "eingabe", meldung: "Bitte den Satz je Kilometer eintragen." };
  const gueltigAb = alsTagesdatum(e.gueltigAb);
  if (!gueltigAb) return { ok: false, code: "eingabe", meldung: "Bitte ein gültiges Datum angeben." };
  if (await nameVergeben(e.bezeichnung)) return NAME_VERGEBEN;
  try {
    const letztes = await prisma.verkehrsmittel.aggregate({ _max: { sortierung: true } });
    const angelegt = await prisma.verkehrsmittel.create({
      data: {
        bezeichnung: e.bezeichnung,
        art: e.art,
        sortierung: (letztes._max.sortierung ?? 0) + 10,
        saetze:
          e.art === "KILOMETER" && e.centJeKm !== null
            ? { create: { centJeKm: e.centJeKm, gueltigAb, eingetragenVonId: akteur.id } }
            : undefined,
      },
      select: { id: true },
    });
    await protokolliere({
      aktion: "VERKEHRSMITTEL_ANGELEGT",
      objektTyp: "Verkehrsmittel",
      objektId: angelegt.id,
      akteurId: akteur.id,
      nachher: { bezeichnung: e.bezeichnung, art: e.art, centJeKm: e.centJeKm, gueltigAb: e.gueltigAb },
      headers: akteur.headers,
    });
    return { ok: true, id: angelegt.id };
  } catch (fehler) {
    if (istDoppelt(fehler)) return NAME_VERGEBEN;
    throw fehler;
  }
}

/** Umbenennen oder an- und abschalten. Eingereichte Anträge behalten Name und Satz. */
export async function aendereVerkehrsmittel(
  id: string,
  e: { bezeichnung?: string; aktiv?: boolean },
  akteur: Akteur,
): Promise<PflegeErgebnis> {
  const vorher = await prisma.verkehrsmittel.findUnique({ where: { id }, select: { bezeichnung: true, aktiv: true } });
  if (!vorher) return { ok: false, code: "fehlt", meldung: "Dieses Verkehrsmittel gibt es nicht." };
  if (e.bezeichnung !== undefined && (await nameVergeben(e.bezeichnung, id))) return NAME_VERGEBEN;
  try {
    const nachher = await prisma.verkehrsmittel.update({ where: { id }, data: e, select: { bezeichnung: true, aktiv: true } });
    if (nachher.bezeichnung !== vorher.bezeichnung || nachher.aktiv !== vorher.aktiv) {
      await protokolliere({
        aktion: "VERKEHRSMITTEL_GEAENDERT",
        objektTyp: "Verkehrsmittel",
        objektId: id,
        akteurId: akteur.id,
        vorher,
        nachher,
        headers: akteur.headers,
      });
    }
    return { ok: true, id };
  } catch (fehler) {
    if (istDoppelt(fehler)) return NAME_VERGEBEN;
    throw fehler;
  }
}

/** Trägt einen neuen Kilometersatz ein. Eine Korrektur ist dieselbe Eintragung noch einmal. */
export async function trageKmSatzEin(
  id: string,
  e: { centJeKm: number; gueltigAb: string },
  akteur: Akteur,
): Promise<PflegeErgebnis> {
  const gueltigAb = alsTagesdatum(e.gueltigAb);
  if (!gueltigAb) return { ok: false, code: "eingabe", meldung: "Bitte ein gültiges Datum angeben." };
  const mittel = await prisma.verkehrsmittel.findUnique({ where: { id }, select: { art: true, bezeichnung: true } });
  if (!mittel) return { ok: false, code: "fehlt", meldung: "Dieses Verkehrsmittel gibt es nicht." };
  if (mittel.art !== "KILOMETER") {
    return { ok: false, code: "eingabe", meldung: `„${mittel.bezeichnung}“ wird nach Beleg erstattet und hat keinen Kilometersatz.` };
  }
  await prisma.verkehrsmittelSatz.create({
    data: { verkehrsmittelId: id, centJeKm: e.centJeKm, gueltigAb, eingetragenVonId: akteur.id },
  });
  await protokolliere({
    aktion: "KILOMETERSATZ_EINGETRAGEN",
    objektTyp: "Verkehrsmittel",
    objektId: id,
    akteurId: akteur.id,
    nachher: { bezeichnung: mittel.bezeichnung, centJeKm: e.centJeKm, gueltigAb: e.gueltigAb },
    headers: akteur.headers,
  });
  return { ok: true, id };
}
