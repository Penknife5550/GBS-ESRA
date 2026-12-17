/**
 * GBS Campus — erster Admin ohne Mail: der Teil mit Datenbank
 * (11_SPEC-Mailversand-Einstellungen.md, Abschnitt 5.5).
 *
 * Aufgerufen nur von `scripts/admin-anlegen.ts`. Die Entscheidungen stehen in
 * `admin-anlegen.ts`; hier wird geschrieben, und zwar in EINER Transaktion mit
 * dem Audit. Anders als `protokolliere()` schreibt dieses Modul das Audit
 * selbst in die Transaktion: Ein Admin-Konto, das am Audit vorbei entsteht,
 * soll es nicht geben. Scheitert der Eintrag, entsteht auch das Konto nicht.
 *
 * Akteur ist niemand (`akteurId` leer, `quelle` SYSTEM): Wer das Skript
 * aufruft, hat kein Konto im Portal, sondern Root auf dem Server.
 */

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { ROLLE, STATUS } from "@/lib/constants";
import { SYSTEM_GRUND } from "@/lib/status";
import { erfasseErstenStatus } from "@/lib/status-io";
import { ANLASS_ADMIN_SKRIPT, type AdminEingabe, type BestehendePerson } from "@/lib/admin-anlegen";

type Tx = Prisma.TransactionClient;

export type AdminErgebnis = { ok: true; personId: string; neu: boolean } | { ok: false; meldung: string };

/** Gibt es Rolle ADMIN und Status AKTIV? Beides legt der Seed beim Start des Containers an. */
export async function grunddatenVorhanden(): Promise<boolean> {
  const [rolle, status] = await Promise.all([
    prisma.rolle.findUnique({ where: { code: ROLLE.ADMIN }, select: { code: true } }),
    prisma.teilnehmerStatus.findUnique({ where: { code: STATUS.AKTIV }, select: { code: true } }),
  ]);
  return rolle !== null && status !== null;
}

/** Die vorhandenen Admin-Konten, damit niemand versehentlich ein zweites anlegt. */
export async function vorhandeneAdmins(): Promise<{ email: string; status: string; kommtHinein: boolean }[]> {
  const zeilen = await prisma.personRolle.findMany({
    where: { rolleCode: ROLLE.ADMIN },
    select: { person: { select: { email: true, status: { select: { bezeichnung: true, istTerminal: true } } } } },
    orderBy: { person: { email: "asc" } },
  });
  return zeilen.map((z) => ({
    email: z.person.email,
    status: z.person.status.bezeichnung,
    kommtHinein: !z.person.status.istTerminal,
  }));
}

export async function ladeBestehendePerson(email: string): Promise<BestehendePerson | null> {
  const p = await prisma.person.findUnique({
    where: { email },
    select: {
      vorname: true,
      nachname: true,
      statusCode: true,
      passwortHash: true,
      status: { select: { bezeichnung: true, istTerminal: true } },
      rollen: { select: { rolleCode: true } },
    },
  });
  if (!p) return null;
  return {
    vorname: p.vorname,
    nachname: p.nachname,
    statusCode: p.statusCode,
    statusBezeichnung: p.status.bezeichnung,
    istTerminal: p.status.istTerminal,
    rollen: p.rollen.map((r) => r.rolleCode),
    hatPasswort: p.passwortHash !== null,
  };
}

function audit(
  tx: Tx,
  e: { aktion: string; objektId: string; vorher?: Prisma.InputJsonValue; nachher?: Prisma.InputJsonValue },
) {
  return tx.auditLog.create({
    data: {
      aktion: e.aktion,
      objektTyp: "Person",
      objektId: e.objektId,
      akteurId: null,
      quelle: "SYSTEM",
      vorher: e.vorher,
      nachher: e.nachher,
    },
  });
}

const BELEGT = "Inzwischen gibt es eine Person mit dieser Adresse. Bitte das Skript neu starten.";

/** Neues Konto: AKTIV, Rolle ADMIN, Passwort gesetzt, Statusverlauf und Audit. */
export async function legeAdminAn(eingabe: AdminEingabe, passwortHash: string): Promise<AdminErgebnis> {
  try {
    const personId = await prisma.$transaction(async (tx) => {
      const person = await tx.person.create({
        data: {
          vorname: eingabe.vorname,
          nachname: eingabe.nachname,
          email: eingabe.email,
          statusCode: STATUS.AKTIV,
          passwortHash,
          passwortGeaendertAm: new Date(),
        },
        select: { id: true },
      });
      await tx.personRolle.create({ data: { personId: person.id, rolleCode: ROLLE.ADMIN, erteiltVonId: null } });
      await erfasseErstenStatus(tx, {
        personId: person.id,
        nachCode: STATUS.AKTIV,
        grund: SYSTEM_GRUND.ADMIN_SKRIPT,
        akteurId: null,
      });
      // Wie die Benutzerverwaltung: nur WELCHE Felder, nicht ihre Werte (das Audit ist unlöschbar).
      await audit(tx, {
        aktion: "PERSON_ANGELEGT",
        objektId: person.id,
        nachher: {
          status: STATUS.AKTIV,
          rollen: [ROLLE.ADMIN],
          angegebeneFelder: ["email", "nachname", "vorname"],
          anlass: ANLASS_ADMIN_SKRIPT,
        },
      });
      await audit(tx, { aktion: "PASSWORT_GESETZT", objektId: person.id, nachher: { anlass: ANLASS_ADMIN_SKRIPT } });
      return person.id;
    });
    return { ok: true, personId, neu: true };
  } catch (ausnahme) {
    if (ausnahme instanceof Prisma.PrismaClientKnownRequestError && ausnahme.code === "P2002") {
      return { ok: false, meldung: BELEGT };
    }
    throw ausnahme;
  }
}

/**
 * Vorhandene Person zum Admin machen und ihr Passwort setzen, nach der
 * Rückfrage. Geschrieben wird nur, wenn die Person noch so dasteht wie bei der
 * Rückfrage (gleicher Status, Passwort vorhanden oder nicht); sonst hätte der
 * Aufrufer etwas anderes bestätigt, als jetzt geschähe.
 */
export async function machePersonZumAdmin(
  email: string,
  bestaetigt: Pick<BestehendePerson, "statusCode" | "hatPasswort">,
  passwortHash: string,
): Promise<AdminErgebnis> {
  const geaendertMeldung =
    "Die Person hat sich während der Rückfrage geändert (Status oder Passwort). Bitte das Skript neu starten.";

  const ergebnis = await prisma.$transaction(async (tx): Promise<AdminErgebnis> => {
    // Die bedingte Anweisung sperrt die Zeile bis zum Ende der Transaktion.
    const gesperrt = await tx.person.updateMany({
      where: {
        email,
        statusCode: bestaetigt.statusCode,
        status: { istTerminal: false },
        passwortHash: bestaetigt.hatPasswort ? { not: null } : null,
      },
      data: { passwortHash, passwortGeaendertAm: new Date() },
    });
    if (gesperrt.count !== 1) return { ok: false, meldung: geaendertMeldung };

    const person = await tx.person.findUniqueOrThrow({
      where: { email },
      select: { id: true, rollen: { select: { rolleCode: true } } },
    });
    const vorher = person.rollen.map((r) => r.rolleCode).sort();
    if (!vorher.includes(ROLLE.ADMIN)) {
      await tx.personRolle.create({ data: { personId: person.id, rolleCode: ROLLE.ADMIN, erteiltVonId: null } });
      await audit(tx, {
        aktion: "ROLLEN_GEAENDERT",
        objektId: person.id,
        vorher: { rollen: vorher },
        nachher: { rollen: [...vorher, ROLLE.ADMIN].sort(), anlass: ANLASS_ADMIN_SKRIPT },
      });
    }
    await audit(tx, {
      aktion: bestaetigt.hatPasswort ? "PASSWORT_GEAENDERT" : "PASSWORT_GESETZT",
      objektId: person.id,
      nachher: { anlass: ANLASS_ADMIN_SKRIPT },
    });
    return { ok: true, personId: person.id, neu: false };
  });
  return ergebnis;
}
