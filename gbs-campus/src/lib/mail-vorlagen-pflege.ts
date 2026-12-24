/**
 * GBS Campus — Mailtexte pflegen (Einstellungen → E-Mails)
 *
 * Laden, speichern, zurücksetzen und testen. Was erlaubt ist, entscheidet
 * `pruefeAnpassung` im Katalog (`mail-vorlagen.ts`); die Routen unter
 * /api/einstellungen/mails prüfen nur das Recht und übersetzen das Ergebnis.
 */

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { protokolliere } from "@/lib/audit";
import { drosselUeberschritten } from "@/lib/magic-link";
import { TESTMAIL_UNKLAR, type MailFehlerErklaerung } from "@/lib/mail-konfiguration";
import { ladeMailKonfiguration } from "@/lib/mail-konfiguration-io";
import { sendeMailUeber } from "@/lib/mailer";
import { ANPASSUNG_FELDER } from "@/lib/mail-vorlagen-io";
import {
  MAIL_KATALOG,
  istStandard,
  mailDefinition,
  normalisiereText,
  pruefeAnpassung,
  pruefeMailText,
  testmailInhalt,
  wirksameVorlage,
  type AnpassungsEingabe,
  type AnpassungsFehler,
  type MailAnpassung,
  type MailCode,
  type MailDefinition,
  type TextFehler,
  type WirksameVorlage,
} from "@/lib/mail-vorlagen";
import { PROTOKOLL_VORLAGENTEST } from "@/lib/versandprotokoll";

export type VorlageMitStand = {
  def: MailDefinition;
  vorlage: WirksameVorlage;
  /** Wann die Anpassung gespeichert wurde, `null` ohne. */
  aktualisiertAm: Date | null;
};

const MIT_STAND = { ...ANPASSUNG_FELDER, code: true, aktualisiertAm: true, aktualisiertVonId: true } as const;

/** Alle Mails des Katalogs mit dem, was gerade gilt. */
export async function ladeAlleVorlagen(): Promise<VorlageMitStand[]> {
  const zeilen = new Map((await prisma.mailAnpassung.findMany({ select: MIT_STAND })).map((z) => [z.code, z]));
  return MAIL_KATALOG.map((def) => {
    const zeile = zeilen.get(def.code) ?? null;
    return { def, vorlage: wirksameVorlage(def, zeile), aktualisiertAm: zeile?.aktualisiertAm ?? null };
  });
}

/** Eine Mail samt dem Namen dessen, der sie zuletzt geändert hat (leer, wenn es das Konto nicht mehr gibt). */
export async function ladeVorlageMitStand(code: string): Promise<
  | (VorlageMitStand & {
      aktualisiertVon: string | null;
      /** Was gespeichert ist — auch dann, wenn es gegen die Regeln verstößt und deshalb der Standard gilt. */
      entwurf: { betreff: string; text: string };
    })
  | null
> {
  const def = mailDefinition(code);
  if (!def) return null;
  const zeile = await prisma.mailAnpassung.findUnique({ where: { code }, select: MIT_STAND });
  const von = zeile?.aktualisiertVonId
    ? await prisma.person.findUnique({ where: { id: zeile.aktualisiertVonId }, select: { vorname: true, nachname: true } })
    : null;
  return {
    def,
    vorlage: wirksameVorlage(def, zeile),
    aktualisiertAm: zeile?.aktualisiertAm ?? null,
    entwurf: { betreff: zeile?.betreff ?? def.betreff, text: zeile?.text ?? def.text },
    aktualisiertVon: von ? `${von.vorname} ${von.nachname}` : null,
  };
}

const ZAHLEN_TAGE = 30;

export type VersandZahlen = { gesendet: number; fehler: number; zuletzt: Date | null };

/** Je Mail: wie oft sie in den letzten 30 Tagen rausging, wie oft es scheiterte, wann zuletzt. */
export async function ladeVersandZahlen(jetzt = new Date()): Promise<Map<string, VersandZahlen>> {
  const seit = new Date(jetzt.getTime() - ZAHLEN_TAGE * 24 * 60 * 60 * 1000);
  const [zahlen, zuletzt] = await Promise.all([
    prisma.emailVersand.groupBy({
      by: ["vorlageCode", "status"],
      where: { vorlageCode: { in: MAIL_KATALOG.map((m) => m.code) }, erstelltAm: { gte: seit } },
      _count: { _all: true },
    }),
    prisma.emailVersand.groupBy({
      by: ["vorlageCode"],
      where: { vorlageCode: { in: MAIL_KATALOG.map((m) => m.code) }, status: "GESENDET" },
      _max: { gesendetAm: true },
    }),
  ]);

  const ergebnis = new Map<string, VersandZahlen>();
  const eintrag = (code: string) => {
    const da = ergebnis.get(code) ?? { gesendet: 0, fehler: 0, zuletzt: null };
    ergebnis.set(code, da);
    return da;
  };
  for (const z of zahlen) {
    if (!z.vorlageCode) continue;
    if (z.status === "GESENDET") eintrag(z.vorlageCode).gesendet += z._count._all;
    if (z.status === "FEHLER" || z.status === "BOUNCE") eintrag(z.vorlageCode).fehler += z._count._all;
  }
  for (const z of zuletzt) if (z.vorlageCode) eintrag(z.vorlageCode).zuletzt = z._max.gesendetAm;
  return ergebnis;
}

export type VorlagenAkteur = { id: string; email: string };

export type SpeicherErgebnis =
  | { ok: true; stand: string | null }
  | { ok: false; art: "UNBEKANNT" }
  | { ok: false; art: "EINGABE"; fehler: AnpassungsFehler }
  /** Jemand anderes hat dieselbe Mail inzwischen geändert. */
  | { ok: false; art: "VERALTET" };

/** Schreibt eine Anpassung, sofern der Stand noch der ist, den der Bedienende gesehen hat. */
async function schreibe(
  code: MailCode,
  stand: string | null,
  neu: MailAnpassung,
  akteurId: string,
): Promise<{ stand: string | null } | "VERALTET"> {
  const wo = { code, aktualisiertAm: stand ? new Date(stand) : undefined };
  if (stand && istStandard(neu)) {
    const weg = await prisma.mailAnpassung.deleteMany({ where: wo });
    return weg.count === 1 ? { stand: null } : "VERALTET";
  }
  if (stand) {
    const geaendert = await prisma.mailAnpassung.updateManyAndReturn({
      where: wo,
      data: { ...neu, aktualisiertVonId: akteurId },
      select: { aktualisiertAm: true },
    });
    return geaendert.length === 1 ? { stand: geaendert[0].aktualisiertAm.toISOString() } : "VERALTET";
  }
  if (istStandard(neu)) {
    // Nichts gespeichert und nichts zu speichern — außer jemand war schneller.
    return (await prisma.mailAnpassung.count({ where: { code } })) === 0 ? { stand: null } : "VERALTET";
  }
  try {
    const angelegt = await prisma.mailAnpassung.create({
      data: { code, ...neu, aktualisiertVonId: akteurId },
      select: { aktualisiertAm: true },
    });
    return { stand: angelegt.aktualisiertAm.toISOString() };
  } catch (fehler) {
    if (fehler instanceof Prisma.PrismaClientKnownRequestError && fehler.code === "P2002") return "VERALTET";
    throw fehler;
  }
}

/** Was vorher und nachher galt — nur die Felder, die sich wirklich unterscheiden. */
function unterschied(vorher: WirksameVorlage, nachher: WirksameVorlage) {
  const felder = ["betreff", "text", "aktiv", "rollen", "kopienAn", "antwortAn"] as const;
  const anders = felder.filter((f) => JSON.stringify(vorher[f]) !== JSON.stringify(nachher[f]));
  return {
    anders,
    vorher: Object.fromEntries(anders.map((f) => [f, vorher[f]])),
    nachher: Object.fromEntries(anders.map((f) => [f, nachher[f]])),
  };
}

/**
 * Speichert, was im Editor steht. Der alte Wortlaut geht ins Protokoll: Wer
 * einen Text überschreibt, muss ihn wiederfinden können — und eine Mail, die in
 * fremdem Auftrag umgeleitet wurde, muss sich zurückverfolgen lassen.
 */
export async function speichereVorlage(
  code: string,
  eingabe: AnpassungsEingabe,
  stand: string | null,
  akteur: VorlagenAkteur,
  headers?: Headers,
): Promise<SpeicherErgebnis> {
  const bisher = await ladeVorlageMitStand(code);
  if (!bisher) return { ok: false, art: "UNBEKANNT" };
  const geprueft = pruefeAnpassung(bisher.def, eingabe);
  if (!geprueft.ok) return { ok: false, art: "EINGABE", fehler: geprueft.fehler };

  const geschrieben = await schreibe(bisher.def.code, stand, geprueft.anpassung, akteur.id);
  if (geschrieben === "VERALTET") return { ok: false, art: "VERALTET" };

  const { anders, vorher, nachher } = unterschied(bisher.vorlage, wirksameVorlage(bisher.def, geprueft.anpassung));
  if (anders.length > 0) {
    await protokolliere({
      aktion: "MAIL_VORLAGE_GEAENDERT",
      objektTyp: "MailVorlage",
      objektId: code,
      akteurId: akteur.id,
      vorher,
      nachher,
      headers,
    });
  }
  return { ok: true, stand: geschrieben.stand };
}

/** Setzt Betreff und Text auf den Standard zurück. Empfänger und An/Aus bleiben, wie sie sind. */
export async function setzeVorlageZurueck(
  code: string,
  stand: string | null,
  akteur: VorlagenAkteur,
  headers?: Headers,
): Promise<SpeicherErgebnis> {
  const def = mailDefinition(code);
  if (!def) return { ok: false, art: "UNBEKANNT" };
  const zeile = await prisma.mailAnpassung.findUnique({ where: { code }, select: ANPASSUNG_FELDER });
  if (!zeile) return stand === null ? { ok: true, stand: null } : { ok: false, art: "VERALTET" };

  const geschrieben = await schreibe(def.code, stand, { ...zeile, betreff: null, text: null }, akteur.id);
  if (geschrieben === "VERALTET") return { ok: false, art: "VERALTET" };
  if (zeile.betreff !== null || zeile.text !== null) {
    await protokolliere({
      aktion: "MAIL_VORLAGE_ZURUECKGESETZT",
      objektTyp: "MailVorlage",
      objektId: code,
      akteurId: akteur.id,
      vorher: { betreff: zeile.betreff ?? def.betreff, text: zeile.text ?? def.text },
      nachher: { betreff: def.betreff, text: def.text },
      headers,
    });
  }
  return { ok: true, stand: geschrieben.stand };
}

export const VORLAGEN_TESTMAILS_JE_STUNDE = 20;

export type VorlagenTestErgebnis =
  | { ok: true; an: string }
  | { ok: false; art: "UNBEKANNT" | "GEDROSSELT" | "NICHT_EINGERICHTET" }
  | { ok: false; art: "EINGABE"; fehler: TextFehler }
  | { ok: false; art: "VERSAND"; erklaerung: MailFehlerErklaerung };

/**
 * Schickt den Stand aus dem Editor — auch den ungespeicherten — mit Beispieldaten
 * an die eigene Adresse. Eine andere Empfängeradresse nimmt die Route nicht an:
 * Frei wählbarer Text an frei wählbare Adressen wäre ein offenes Relay mit dem
 * Absender der Schule.
 */
export async function sendeVorlagenTest(
  code: string,
  eingabe: { betreff: string; text: string },
  akteur: VorlagenAkteur,
): Promise<VorlagenTestErgebnis> {
  const def = mailDefinition(code);
  if (!def) return { ok: false, art: "UNBEKANNT" };
  const betreff = normalisiereText(eingabe.betreff);
  const text = normalisiereText(eingabe.text);
  const fehler = pruefeMailText(def, betreff, text);
  if (Object.keys(fehler).length > 0) return { ok: false, art: "EINGABE", fehler };

  if (await drosselUeberschritten(`MAIL_VORLAGENTEST:${akteur.id}`, VORLAGEN_TESTMAILS_JE_STUNDE, 60)) {
    return { ok: false, art: "GEDROSSELT" };
  }
  const { smtp } = await ladeMailKonfiguration();
  if (!smtp) return { ok: false, art: "NICHT_EINGERICHTET" };

  const inhalt = testmailInhalt(def, betreff, text, process.env.APP_URL ?? "http://localhost:3000");
  const ergebnis = await sendeMailUeber(smtp, {
    an: akteur.email,
    personId: akteur.id,
    // Nicht der Code der Vorlage: Ein Test soll in deren Zahlen nicht mitzählen.
    vorlageCode: PROTOKOLL_VORLAGENTEST,
    ...inhalt,
  });
  if (ergebnis.gesendet) return { ok: true, an: akteur.email };
  return { ok: false, art: "VERSAND", erklaerung: ergebnis.fehler ?? TESTMAIL_UNKLAR };
}

export type LetzteSendung = {
  id: string;
  erstelltAm: Date;
  gesendet: boolean;
  empfaenger: string;
  person: { id: string; name: string } | null;
};

const SENDUNGEN = 5;

/** Die letzten Sendungen dieser Mail — für den Blick „ist sie angekommen?“. */
export async function ladeLetzteSendungen(code: MailCode): Promise<LetzteSendung[]> {
  const zeilen = await prisma.emailVersand.findMany({
    where: { vorlageCode: code },
    orderBy: { erstelltAm: "desc" },
    take: SENDUNGEN,
    select: {
      id: true,
      erstelltAm: true,
      status: true,
      empfaenger: true,
      person: { select: { id: true, vorname: true, nachname: true } },
    },
  });
  return zeilen.map((z) => ({
    id: z.id,
    erstelltAm: z.erstelltAm,
    gesendet: z.status === "GESENDET",
    empfaenger: z.empfaenger,
    person: z.person ? { id: z.person.id, name: `${z.person.vorname} ${z.person.nachname}` } : null,
  }));
}
