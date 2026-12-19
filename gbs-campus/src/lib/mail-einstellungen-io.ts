/**
 * GBS Campus — Mailversand: die Abläufe hinter /api/einstellungen/mailversand
 *
 * 11_SPEC-Mailversand-Einstellungen.md, Abschnitte 5.3 und 5.6 (Phase P2). Die
 * Routen prüfen nur das Recht und übersetzen das Ergebnis in HTTP; was
 * passiert, steht hier — so lässt es sich mit Datenbank prüfen, ohne eine
 * Sitzung nachzubauen.
 *
 * Schutz gegen das Umleiten der Mails (5.6):
 *
 *  - Gespeichert wird nur nach erfolgreicher Prüfung (`speichereMailKonfiguration`).
 *  - Jede Änderung steht sofort im Audit (`MAIL_KONFIGURATION_GEAENDERT`), noch
 *    bevor die Warnung hinausgeht, die bis zu einer Minute dauern kann.
 *  - Die Warnung geht über den BISHERIGEN Zugang an alle Administratoren und die
 *    Schulleitung (E-27). Ihr Text steht im Code, nicht in `email_vorlagen`.
 *  - Jede Verbindungsprüfung steht im Audit (`MAIL_KONFIGURATION_GEPRUEFT`),
 *    auch die gescheiterte beim Speichern.
 *  - Die Testmail geht nur an die eigene Adresse.
 *  - Prüfen und Speichern sind gedrosselt, die Testmail auch.
 *
 * Kein Passwort verlässt dieses Modul: Antworten und Audit bekommen nur
 * `MailStand` bzw. `MailZugangOhneGeheimnis`.
 */

import { prisma } from "@/lib/db";
import { protokolliere } from "@/lib/audit";
import { ROLLE } from "@/lib/constants";
import { datumZeit } from "@/lib/datum";
import { drosselUeberschritten } from "@/lib/magic-link";
import { sendeMailUeber } from "@/lib/mailer";
import { pruefeVerbindung, type VerbindungsErgebnis } from "@/lib/mail-verbindung";
import { sendeAnRollen } from "@/lib/verteiler";
import {
  beschreibeMailAenderung,
  mailStandOhneGeheimnis,
  warnungNachAenderung,
  zugangOhneGeheimnis,
  type AufgeloesteMailKonfiguration,
  type MailFehlerErklaerung,
  type MailStand,
  type MailVerschluesselungWert,
  type SmtpZugang,
  type WarnWeg,
} from "@/lib/mail-konfiguration";
import {
  ladeMailKonfiguration,
  speichereMailKonfiguration,
  zugangAusEingabe,
  type EingabeFehler,
  type ZeilenLeser,
} from "@/lib/mail-konfiguration-io";

/** Wer handelt — die Felder, die die Abläufe brauchen (aus `AngemeldeteBenutzer`). */
export type MailAkteur = { id: string; vorname: string; nachname: string; email: string };

/** Prüfen und Speichern zusammen, je Person und Stunde. Großzügig: Wer einen Zugang einrichtet, probiert. */
export const PRUEFUNGEN_JE_STUNDE = 30;
export const TESTMAILS_JE_STUNDE = 10;

/**
 * Code im Versandprotokoll (`email_versand.vorlageCode`). Bewusst keine Vorlage
 * in `email_vorlagen` — siehe `warnungNachAenderung`.
 */
export const PROTOKOLL_WARNUNG = "MAIL_KONFIGURATION_GEAENDERT";
export const PROTOKOLL_TESTMAIL = "MAIL_TESTMAIL";

const OBJEKT = { objektTyp: "MailKonfiguration", objektId: "1" } as const;
const SIEBEN_TAGE_MS = 7 * 24 * 60 * 60 * 1000;

type Pruefer = (zugang: SmtpZugang) => Promise<VerbindungsErgebnis>;

function name(akteur: Pick<MailAkteur, "vorname" | "nachname">): string {
  return `${akteur.vorname} ${akteur.nachname}`.trim();
}

/**
 * Zählt einen Versuch. Schlüssel je Person, nicht je Anschluss: Hinter dem
 * Recht steht immer ein angemeldetes Konto.
 */
function pruefungGedrosselt(akteurId: string): Promise<boolean> {
  return drosselUeberschritten(`MAIL_PRUEFUNG:${akteurId}`, PRUEFUNGEN_JE_STUNDE, 60);
}

// -----------------------------------------------------------------------------
// GET: Übersicht
// -----------------------------------------------------------------------------

export type MailversandUebersicht = {
  /** Was gerade gilt (Einstellungen oder `.env`), ohne Passwort. */
  aktiv: MailStand;
  /** Gesetzt, wenn eine gespeicherte Konfiguration nicht gilt und der Rückfall greift. */
  stoerung: string | null;
  /** Die Zeile aus den Einstellungen, für das Formular — ohne Passwort. */
  gespeichert: {
    host: string;
    port: number;
    verschluesselung: MailVerschluesselungWert;
    benutzer: string | null;
    passwortGesetzt: boolean;
    absenderName: string;
    absenderAdresse: string;
    antwortAn: string | null;
    dmsEmail: string | null;
    zuletztGeprueftAm: Date | null;
    aktualisiertAm: Date;
    aktualisiertVon: string | null;
  } | null;
  versand: { letzterErfolgAm: Date | null; fehlerLetzte7Tage: number };
};

export async function mailversandUebersicht(jetzt = new Date()): Promise<MailversandUebersicht> {
  const [stand, zeile, letzterErfolg, fehlerLetzte7Tage] = await Promise.all([
    ladeMailKonfiguration(),
    prisma.mailKonfiguration.findUnique({ where: { id: 1 } }),
    prisma.emailVersand.findFirst({
      where: { status: "GESENDET", gesendetAm: { not: null } },
      orderBy: { gesendetAm: "desc" },
      select: { gesendetAm: true },
    }),
    prisma.emailVersand.count({
      where: { status: "FEHLER", erstelltAm: { gte: new Date(jetzt.getTime() - SIEBEN_TAGE_MS) } },
    }),
  ]);

  let aktualisiertVon: string | null = null;
  if (zeile?.aktualisiertVonId) {
    const person = await prisma.person.findUnique({
      where: { id: zeile.aktualisiertVonId },
      select: { vorname: true, nachname: true },
    });
    aktualisiertVon = person ? name(person) : null;
  }

  return {
    aktiv: mailStandOhneGeheimnis(stand),
    stoerung: stand.stoerung,
    // Feld für Feld: Die Zeile trägt `passwortVerschluesselt`, das nicht hinaus darf.
    gespeichert: zeile
      ? {
          host: zeile.host,
          port: zeile.port,
          verschluesselung: zeile.verschluesselung,
          benutzer: zeile.benutzer,
          passwortGesetzt: zeile.passwortVerschluesselt !== null,
          absenderName: zeile.absenderName,
          absenderAdresse: zeile.absenderAdresse,
          antwortAn: zeile.antwortAn,
          dmsEmail: zeile.dmsEmail,
          zuletztGeprueftAm: zeile.zuletztGeprueftAm,
          aktualisiertAm: zeile.aktualisiertAm,
          aktualisiertVon,
        }
      : null,
    versand: { letzterErfolgAm: letzterErfolg?.gesendetAm ?? null, fehlerLetzte7Tage },
  };
}

// -----------------------------------------------------------------------------
// PUT: Speichern, Audit, Warnung
// -----------------------------------------------------------------------------

export type WarnErgebnis = { weg: WarnWeg; empfaenger: number; gesendet: number };

export type AenderungsErgebnis =
  | { ok: true; aenderungen: string[]; warnung: WarnErgebnis | null }
  | EingabeFehler
  | { ok: false; art: "VERBINDUNG"; erklaerung: MailFehlerErklaerung }
  | { ok: false; art: "GEDROSSELT" };

/**
 * Speichert, schreibt das Audit und warnt Administratoren und Schulleitung
 * (E-27). `pruefe` und `lese` nur für die Prüfskripte.
 *
 * Lässt sich der bisherige Stand nicht lesen, wirft es, bevor etwas gespeichert
 * ist (E-33): kein Audit „geändert“, keine Warnung.
 */
export async function aendereMailversand(
  roh: unknown,
  akteur: MailAkteur,
  headers?: Headers,
  optionen: { pruefe?: Pruefer; lese?: ZeilenLeser } = {},
): Promise<AenderungsErgebnis> {
  if (await pruefungGedrosselt(akteur.id)) return { ok: false, art: "GEDROSSELT" };

  const ergebnis = await speichereMailKonfiguration(roh, akteur.id, { pruefe: optionen.pruefe, lese: optionen.lese });
  if (!ergebnis.ok) {
    if (ergebnis.art === "EINGABE") return ergebnis;
    // Auch der gescheiterte Versuch steht im Audit: Wiederholte Fehlschläge mit
    // fremden Servern sind genau das, was man nachher sehen will.
    await protokolliere({
      aktion: "MAIL_KONFIGURATION_GEPRUEFT",
      ...OBJEKT,
      akteurId: akteur.id,
      nachher: { anlass: "SPEICHERN", smtp: zugangOhneGeheimnis(ergebnis.zugang), ergebnis: ergebnisFuersAudit(ergebnis.erklaerung) },
      headers,
    });
    return { ok: false, art: "VERBINDUNG", erklaerung: ergebnis.erklaerung };
  }

  const vorher = mailStandOhneGeheimnis(ergebnis.vorher);
  const nachher = mailStandOhneGeheimnis(ergebnis.nachher);
  const passwortGeaendert = (ergebnis.vorher.smtp?.passwort ?? null) !== (ergebnis.nachher.smtp?.passwort ?? null);
  const aenderungen = beschreibeMailAenderung(vorher, nachher, passwortGeaendert);

  // Sofort, nicht erst nach der Warnung: Die kann über einen hängenden alten
  // Server bis zu einer Minute dauern, und die Änderung gilt schon.
  await protokolliere({
    aktion: "MAIL_KONFIGURATION_GEAENDERT",
    ...OBJEKT,
    akteurId: akteur.id,
    vorher,
    // Nicht `passwort` als Schlüssel — den ersetzt das Audit durch „[entfernt]“.
    nachher: { ...nachher, passwortAenderung: passwortGeaendert ? "geändert" : "unverändert" },
    headers,
  });

  if (aenderungen.length === 0) return { ok: true, aenderungen, warnung: null };

  const warnung = await warneNachAenderung(ergebnis.vorher, ergebnis.nachher, aenderungen, akteur);
  await protokolliere({
    aktion: "MAIL_KONFIGURATION_GEWARNT",
    ...OBJEKT,
    akteurId: akteur.id,
    nachher: warnung,
    headers,
  });
  return { ok: true, aenderungen, warnung };
}

/**
 * Die Warnung nach E-27. Über den bisherigen Zugang; kommt darüber keine
 * einzige Mail an, über den neuen (`NEU_RUECKFALL`) — wer den Anbieter
 * wechselt, weil der alte abgeschaltet ist, soll trotzdem gewarnt werden. Ein
 * teilweiser Ausfall löst keinen Rückfall aus: Er liegt dann meist am
 * Postfach, nicht am Server.
 */
async function warneNachAenderung(
  vorher: AufgeloesteMailKonfiguration,
  nachher: AufgeloesteMailKonfiguration,
  aenderungen: string[],
  akteur: MailAkteur,
): Promise<WarnErgebnis> {
  const zeitpunkt = datumZeit(new Date());
  const link = `${process.env.APP_URL ?? ""}/verwaltung/einstellungen`;
  const sende = async (weg: WarnWeg, ueber: SmtpZugang) => {
    const { betreff, text } = warnungNachAenderung({ aenderungen, akteur: name(akteur), zeitpunkt, link, weg });
    const r = await sendeAnRollen({
      rollen: [ROLLE.ADMIN, ROLLE.SCHULLEITER],
      vorlageCode: PROTOKOLL_WARNUNG,
      werte: {},
      ersatzBetreff: betreff,
      ersatzText: text,
      textFest: true,
      ueber,
    });
    return { weg, empfaenger: r.empfaenger, gesendet: r.gesendet };
  };

  // Nach erfolgreichem Speichern gibt es immer einen neuen Zugang; der Typ weiß das nicht.
  const neu = nachher.smtp;
  if (!vorher.smtp) return neu ? sende("NEU_ERSTMALS", neu) : { weg: "NEU_ERSTMALS", empfaenger: 0, gesendet: 0 };

  const ueberBisherigen = await sende("BISHERIG", vorher.smtp);
  if (ueberBisherigen.empfaenger === 0 || ueberBisherigen.gesendet > 0 || !neu) return ueberBisherigen;
  return sende("NEU_RUECKFALL", neu);
}

function ergebnisFuersAudit(erklaerung: MailFehlerErklaerung | null): string {
  return erklaerung ? (erklaerung.code ?? "FEHLER") : "OK";
}

// -----------------------------------------------------------------------------
// POST …/pruefen
// -----------------------------------------------------------------------------

export type PruefErgebnis =
  | { ok: true; verbunden: true }
  | { ok: true; verbunden: false; erklaerung: MailFehlerErklaerung }
  | EingabeFehler
  | { ok: false; art: "GEDROSSELT" };

/** Prüft die Formularwerte, ohne zu speichern. Ein leeres Passwort heißt „das gespeicherte“. */
export async function pruefeMailversand(
  roh: unknown,
  akteur: MailAkteur,
  headers?: Headers,
  optionen: { pruefe?: Pruefer } = {},
): Promise<PruefErgebnis> {
  if (await pruefungGedrosselt(akteur.id)) return { ok: false, art: "GEDROSSELT" };

  const vorbereitet = await zugangAusEingabe(roh);
  if (!vorbereitet.ok) return vorbereitet;

  const ergebnis = await (optionen.pruefe ?? pruefeVerbindung)(vorbereitet.zugang);
  const erklaerung = ergebnis.ok ? null : { code: ergebnis.code, meldung: ergebnis.meldung, antwort: ergebnis.antwort };
  await protokolliere({
    aktion: "MAIL_KONFIGURATION_GEPRUEFT",
    ...OBJEKT,
    akteurId: akteur.id,
    nachher: { anlass: "PRUEFEN", smtp: zugangOhneGeheimnis(vorbereitet.zugang), ergebnis: ergebnisFuersAudit(erklaerung) },
    headers,
  });
  return erklaerung ? { ok: true, verbunden: false, erklaerung } : { ok: true, verbunden: true };
}

// -----------------------------------------------------------------------------
// POST …/testmail
// -----------------------------------------------------------------------------

export type TestmailErgebnis =
  | { ok: true; an: string; quelle: SmtpZugang["quelle"] }
  | { ok: false; art: "GEDROSSELT" }
  | { ok: false; art: "NICHT_EINGERICHTET" }
  | { ok: false; art: "VERSAND"; erklaerung: MailFehlerErklaerung };

/**
 * Schickt eine Testmail über den Zugang, der gerade gilt — nur an die eigene
 * Adresse. Eine Empfängeradresse nimmt die Route gar nicht erst an: Sonst wäre
 * das ein offenes Relay mit dem Absender der Schule.
 */
export async function sendeTestmail(akteur: MailAkteur): Promise<TestmailErgebnis> {
  if (await drosselUeberschritten(`MAIL_TESTMAIL:${akteur.id}`, TESTMAILS_JE_STUNDE, 60)) {
    return { ok: false, art: "GEDROSSELT" };
  }

  const { smtp } = await ladeMailKonfiguration();
  if (!smtp) return { ok: false, art: "NICHT_EINGERICHTET" };

  const z = zugangOhneGeheimnis(smtp);
  const ergebnis = await sendeMailUeber(smtp, {
    an: akteur.email,
    personId: akteur.id,
    vorlageCode: PROTOKOLL_TESTMAIL,
    betreff: "Testmail aus dem Portal",
    text:
      "Guten Tag,\n\n" +
      "diese Testmail haben Sie unter Einstellungen → E-Mail-Versand angefordert. Ist sie angekommen, " +
      "funktioniert der Versand.\n\n" +
      `Mailserver: ${z.host}:${z.port}\n` +
      `Absender: ${z.absenderName} <${z.absenderAdresse}>\n` +
      `Herkunft: ${z.quelle === "OBERFLAECHE" ? "Einstellungen" : "Server-Konfiguration (.env)"}\n` +
      `Angefordert: ${datumZeit(new Date())} Uhr\n\n` +
      "Landet sie im Spam-Ordner, fehlen meist SPF- oder DKIM-Einträge für die Absenderadresse. Das richtet " +
      "der IT-Dienstleister ein.\n",
  });

  if (ergebnis.gesendet) return { ok: true, an: akteur.email, quelle: smtp.quelle };
  return {
    ok: false,
    art: "VERSAND",
    erklaerung: ergebnis.fehler ?? {
      code: null,
      meldung: "Die Testmail konnte nicht verschickt werden. Details stehen im Versandprotokoll.",
      antwort: null,
    },
  };
}
