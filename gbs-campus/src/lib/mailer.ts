/**
 * GBS Campus — E-Mail-Versand
 *
 * Jeder Versand wird protokolliert (Tabelle email_versand), auch der
 * fehlgeschlagene. Für alle ohne Passwort ist der Magic-Link der einzige
 * Kontoschlüssel: Wenn eine Adresse nicht erreichbar ist, muss das in der Akte
 * stehen und nicht nur im Serverlog verschwinden.
 *
 * Der SMTP-Zugang kommt aus den Einstellungen, sonst aus der `.env` (E-25,
 * `mail-konfiguration-io.ts`). Ohne beides wird die Nachricht nicht verschickt,
 * sondern in die Konsole geschrieben. Das ist der Entwicklungsmodus — in
 * Produktion fehlt dann die Konfiguration, und das soll auffallen.
 */

import nodemailer from "nodemailer";
import { prisma } from "@/lib/db";
import {
  erklaereMailFehler,
  poolOptionen,
  pruefOptionen,
  stapelOptionen,
  type MailFehlerErklaerung,
  type SmtpZugang,
} from "@/lib/mail-konfiguration";
import { ladeMailKonfiguration } from "@/lib/mail-konfiguration-io";

/** Ein Dateianhang. `inhalt` sind die Rohbytes (z. B. eine erzeugte PDF). */
export type MailAnhang = {
  dateiname: string;
  inhalt: Buffer;
  typ?: string; // MIME-Typ, z. B. "application/pdf"
};

export type MailAuftrag = {
  an: string;
  betreff: string;
  text: string;
  personId?: string | null;
  vorlageCode?: string | null;
  /** Wohin Antworten gehen, statt an die Antwortadresse des Mailversands. */
  antwortAn?: string | null;
  /**
   * Zeile in `email_versand`, die es schon gibt (WARTEND). Dann entsteht keine
   * neue: Eine Infomail legt die Zeilen aller Empfaenger vor dem ersten Versand
   * an, damit sofort zu sehen ist, wer sie bekommt (`infomail-io.ts`).
   */
  protokollId?: string;
  /**
   * Optionale Dateianhaenge. Bewusst sparsam einzusetzen: personenbezogene oder
   * sensible Daten (IBAN, Art. 9) gehoeren im Regelfall NICHT als Anhang in den
   * unverschluesselten Mailkanal — die DSGVO-Auskunft verschickt aus genau diesem
   * Grund nur einen Abruf-Link, und der Honorarsatz-Beleg (0.2) enthaelt keine
   * Personendaten (nur Saetze, Faecher, Tage).
   *
   * AUSNAHME: Der Honorar-ABRECHNUNGS-Beleg (0.3) traegt bewusst Dozentenname,
   * Kontoinhaber und IBAN im Klartext an das DMS — eine informierte Entscheidung
   * des Betriebs, weil die Finanzbuchhaltung ohne IBAN nicht ueberweisen kann.
   * Abgesichert ueber ein festes DMS-Postfach, das Zusatzrecht BANKVERBINDUNG_LESEN
   * auf der Freigabe und einen Audit-Eintrag (siehe honorar-abrechnung-io.ts).
   */
  anhaenge?: MailAnhang[];
};

/**
 * Log-Zeilen tragen keine Empfaengeradresse: Das Container-Log erreicht keine
 * Anonymisierung (Art. 17), die Zeilen in `email_versand` dagegen schon. Geloggt
 * werden deshalb Protokoll-ID (`email_versand.id`) und Vorlage — darueber findet
 * der Betrieb die Mail in der Betriebsansicht bzw. der Datenbank. Fehlertexte
 * von Mailservern nennen die abgewiesene Adresse gern im Wortlaut
 * („550 5.1.1 <max@…>: Recipient address rejected"); sie werden maskiert.
 * Ausnahme bleibt die Entwicklungsausgabe ohne SMTP (siehe `sendeMail`).
 */
const ADRESSE_IM_TEXT = /[^\s<>"'(),;:[\]]+@[^\s<>"'(),;:[\]]+/g;

/** Ersetzt jede E-Mail-Adresse in einem Text durch „[Adresse]". */
function ohneAdressen(text: string): string {
  return text.replace(ADRESSE_IM_TEXT, "[Adresse]");
}

/**
 * Fehler fuers Log: Code und Meldung, Adressen maskiert — nie das rohe
 * Fehlerobjekt (nodemailer haengt u. a. `rejected: [adresse]` und die
 * Server-Antwort mit Adresse an).
 */
export function fehlerFuersLog(fehler: unknown): string {
  if (!(fehler instanceof Error)) return "Unbekannter Fehler";
  const code = (fehler as { code?: unknown }).code;
  return ohneAdressen(`${typeof code === "string" ? `${code}: ` : ""}${fehler.message}`);
}

/** Wie die Mail im Log heisst: Protokoll-ID und Vorlage, keine Adresse. */
function mailImLog(auftrag: MailAuftrag, protokollId: string | null): string {
  return `(Protokoll ${protokollId ?? "–"}, Vorlage ${auftrag.vorlageCode ?? "–"})`;
}

/**
 * Ein Transport fuer alle Mails statt einer pro Versand.
 *
 * Vorher entstand je Mail ein neuer Transport, also je Mail ein vollstaendiger
 * TCP-, TLS- und AUTH-Handshake. Und ohne Zeitgrenzen wartete nodemailer bis zu
 * zwei Minuten — bei /api/auth/anmelden also genau der Login (Zeitgrenzen jetzt
 * in `poolOptionen`).
 *
 * Seit der Zugang in den Einstellungen geaendert werden kann, gilt der Pool nur
 * fuer genau einen Zugang (`kennung`). Aendert er sich, entsteht ein neuer Pool.
 * Der alte wird erst spaeter geschlossen: nodemailer verwirft beim Schliessen
 * die Mails, die im Pool noch auf eine freie Verbindung warten.
 */
let transport: { kennung: string; transporter: nodemailer.Transporter } | null = null;

const ALTEN_POOL_SCHLIESSEN_NACH_MS = 5 * 60_000;

function holeTransport(zugang: SmtpZugang): nodemailer.Transporter {
  const optionen = poolOptionen(zugang);
  // Enthaelt das Passwort — wird nur verglichen, nie ausgegeben.
  const kennung = JSON.stringify(optionen);
  if (transport && transport.kennung === kennung) return transport.transporter;

  const alt = transport?.transporter;
  transport = { kennung, transporter: nodemailer.createTransport(optionen) };
  if (alt) {
    setTimeout(() => alt.close(), ALTEN_POOL_SCHLIESSEN_NACH_MS).unref();
    console.info(`[MAIL] Neuer SMTP-Zugang uebernommen (Quelle: ${zugang.quelle === "OBERFLAECHE" ? "Einstellungen" : ".env"}).`);
  }
  return transport.transporter;
}

/**
 * Schreibt die WARTEND-Zeile. Liefert null, wenn die Datenbank nicht mitspielt.
 *
 * Ein Fehler beim Protokollieren darf den Aufrufer nicht zerreissen: Der
 * Versand haengt an Anmeldung, Aufnahme und Selbstpflege, und ein 500 dort
 * wuerde eine bereits gespeicherte fachliche Aenderung als gescheitert
 * darstellen.
 */
async function legeProtokollAn(auftrag: MailAuftrag): Promise<string | null> {
  try {
    const zeile = await prisma.emailVersand.create({
      data: {
        personId: auftrag.personId ?? null,
        empfaenger: auftrag.an,
        betreff: auftrag.betreff,
        vorlageCode: auftrag.vorlageCode ?? null,
        status: "WARTEND",
      },
    });
    return zeile.id;
  } catch (fehler) {
    console.error("[MAIL] Versandprotokoll konnte nicht angelegt werden", mailImLog(auftrag, null), fehlerFuersLog(fehler));
    return null;
  }
}

/**
 * Setzt den Ausgang der Zustellung. Scheitert auch das, bleibt die Zeile auf
 * WARTEND stehen — und genau dafuer gibt es in der Betriebsansicht den
 * Abschnitt „seit mehr als 5 Minuten wartend". Ein stehengebliebenes WARTEND
 * ist unangenehm, aber sichtbar; ein geworfener Fehler an dieser Stelle waere
 * ein 500 fuer eine Sache, die laengst passiert ist.
 */
async function schliesseProtokollAb(
  id: string,
  daten: { status: "GESENDET" | "FEHLER"; fehler?: string | null; gesendetAm?: Date },
): Promise<void> {
  try {
    await prisma.emailVersand.update({ where: { id }, data: daten });
  } catch (fehler) {
    console.error("[MAIL] Versandprotokoll konnte nicht abgeschlossen werden, Zeile bleibt WARTEND:", id, fehlerFuersLog(fehler));
  }
}

/**
 * `fehler` nur bei `sendeMailUeber`: die Erklaerung fuer den Bedienenden
 * (Testmail), Passwort darin entfernt.
 */
export type VersandErgebnis = { gesendet: boolean; fehler?: MailFehlerErklaerung };

export async function sendeMail(auftrag: MailAuftrag): Promise<{ gesendet: boolean }> {
  const { gesendet } = await versende(auftrag, null);
  return { gesendet };
}

/**
 * Verschickt ueber genau diesen Zugang statt ueber den gerade gueltigen —
 * ueber eine eigene Verbindung, nicht ueber den Pool. Protokolliert wird wie
 * bei `sendeMail`.
 *
 * Gebraucht fuer die Warnung nach einer Aenderung des Zugangs, die ueber den
 * BISHERIGEN Zugang gehen muss (11_SPEC-Mailversand-Einstellungen, E-27: wer
 * umleitet, soll die Warnung nicht mit umleiten), und fuer die Testmail, die
 * die Fehlerursache zuruecksagen soll. Ueber den Pool ginge beides nicht: Er
 * gehoert dem gueltigen Zugang, und ein Wechsel hin und zurueck schloesse ihn.
 */
export async function sendeMailUeber(zugang: SmtpZugang, auftrag: MailAuftrag): Promise<VersandErgebnis> {
  return versende(auftrag, zugang);
}

/**
 * Fehler, die nur die eine Mail betreffen (Empfaenger oder Inhalt abgelehnt).
 * Jeder andere Fehler liegt am Server oder an der Verbindung — dann wuerde jede
 * weitere Mail genauso scheitern, nur jedes Mal erst nach der Zeitgrenze.
 */
const FEHLER_DER_EINZELNEN_MAIL = new Set(["EENVELOPE", "EMESSAGE"]);

/**
 * Mehrere Mails ueber genau diesen Zugang, nacheinander ueber hoechstens EINE
 * Verbindung zur Zeit (`stapelOptionen`) statt ueber je eine eigene,
 * gleichzeitige. Gebraucht fuer die
 * Warnung nach E-27 an mehrere Empfaenger: Begrenzt der Anbieter die
 * gleichzeitigen Sitzungen, scheiterten sonst einzelne Warnungen.
 *
 * Scheitert eine Mail am Server selbst (keine Verbindung, Anmeldung, TLS),
 * werden die uebrigen nicht mehr versucht, aber als FEHLER protokolliert. So
 * wartet niemand N-mal auf dieselbe Zeitgrenze, und der Aufrufer sieht sofort
 * "0 gesendet" und kann auf einen anderen Zugang ausweichen.
 *
 * Wirft nicht; jede Mail bekommt ein Ergebnis, in der Reihenfolge der Auftraege.
 */
export async function sendeMailsUeber(zugang: SmtpZugang, auftraege: MailAuftrag[]): Promise<VersandErgebnis[]> {
  const ergebnisse: VersandErgebnis[] = [];
  let verbindung: nodemailer.Transporter | null = null;
  let serverFehler: MailFehlerErklaerung | null = null;
  try {
    verbindung = nodemailer.createTransport(stapelOptionen(zugang));
    for (const auftrag of auftraege) {
      if (serverFehler) {
        ergebnisse.push(await nichtVersucht(auftrag, serverFehler));
        continue;
      }
      const ergebnis = await versende(auftrag, zugang, verbindung);
      ergebnisse.push(ergebnis);
      if (!ergebnis.gesendet && ergebnis.fehler && !FEHLER_DER_EINZELNEN_MAIL.has(ergebnis.fehler.code ?? "")) {
        serverFehler = ergebnis.fehler;
      }
    }
  } catch (fehler) {
    // Nur denkbar, wenn schon der Transport nicht entsteht: Die uebrigen gelten
    // als nicht verschickt, damit die Zahlen beim Aufrufer stimmen.
    console.error("[MAIL] Versand ueber einen festen Zugang fehlgeschlagen:", fehlerFuersLog(fehler));
    while (ergebnisse.length < auftraege.length) ergebnisse.push({ gesendet: false });
  } finally {
    verbindung?.close();
  }
  return ergebnisse;
}

/** Protokolliert eine Mail, die nach einem Serverfehler gar nicht erst versucht wurde. */
async function nichtVersucht(auftrag: MailAuftrag, ursache: MailFehlerErklaerung): Promise<VersandErgebnis> {
  const protokollId = await legeProtokollAn(auftrag);
  if (protokollId) {
    await schliesseProtokollAb(protokollId, {
      status: "FEHLER",
      fehler: `Nicht versucht: Der Mailserver ist schon bei einer Mail davor gescheitert (${ursache.code ?? "Fehler"}).`,
    });
  }
  console.error(`[MAIL] Nicht versucht ${mailImLog(auftrag, protokollId)}: Mailserver schon davor gescheitert (${ursache.code ?? "Fehler"}).`);
  return { gesendet: false, fehler: ursache };
}

/**
 * `geteilt`: eine Verbindung, die der Aufrufer fuer mehrere Mails offen haelt und
 * selbst schliesst (`sendeMailsUeber`). Ohne sie bekommt ein fester Zugang eine
 * eigene Verbindung nur fuer diese Mail, sonst gilt der Pool.
 */
async function versende(
  auftrag: MailAuftrag,
  festerZugang: SmtpZugang | null,
  geteilt: nodemailer.Transporter | null = null,
): Promise<VersandErgebnis> {
  const protokollId = auftrag.protokollId ?? (await legeProtokollAn(auftrag));

  // Ohne Protokollzeile wird nicht verschickt. Eine Mail, von der es keine Spur
  // gibt, waere im Ein-Personen-Betrieb unauffindbar — und eine Datenbank, die
  // keine einzelne Zeile mehr annimmt, ist ohnehin nicht arbeitsfaehig.
  if (!protokollId) return { gesendet: false };

  const smtp = festerZugang ?? (await ladeMailKonfiguration()).smtp;
  if (!smtp) {
    // Der Text wird NICHT geloggt. Er enthaelt bei Anmeldelinks einen
    // vollwertigen Kontoschluessel — wer Log-Zugriff haette (Docker-Logs,
    // Log-Versand, ein Screenshot im Support), koennte sich damit anmelden.
    // In der Entwicklung braucht man den Link trotzdem, deshalb dort und nur
    // dort die Ausgabe.
    if (process.env.NODE_ENV === "production") {
      console.error(`[MAIL] Nicht verschickt ${mailImLog(auftrag, protokollId)}: SMTP ist nicht konfiguriert.`);
    } else {
      console.warn(
        `\n[MAIL — Entwicklungsmodus, nicht verschickt]\nAn:      ${auftrag.an}\nBetreff: ${auftrag.betreff}\n\n${auftrag.text}\n`,
      );
    }
    await schliesseProtokollAb(protokollId, {
      status: "FEHLER",
      fehler: "SMTP ist nicht konfiguriert (Einstellungen → E-Mail-Versand, sonst SMTP_HOST / MAIL_ABSENDER_ADRESSE in der .env).",
    });
    return { gesendet: false };
  }

  const einzeln = festerZugang && !geteilt ? nodemailer.createTransport(pruefOptionen(festerZugang)) : null;
  try {
    await (geteilt ?? einzeln ?? holeTransport(smtp)).sendMail({
      from: { name: smtp.absenderName, address: smtp.absenderAdresse },
      replyTo: auftrag.antwortAn ?? smtp.antwortAn ?? undefined,
      to: auftrag.an,
      subject: auftrag.betreff,
      text: auftrag.text,
      attachments: auftrag.anhaenge?.map((a) => ({
        filename: a.dateiname,
        content: a.inhalt,
        contentType: a.typ,
      })),
    });

    await schliesseProtokollAb(protokollId, { status: "GESENDET", gesendetAm: new Date(), fehler: null });
    // Der Rueckgabewert folgt dem, was der Mailserver getan hat, nicht dem, was
    // die Protokollzeile sagt: Die Mail IST raus, auch wenn das Festhalten
    // gerade fehlgeschlagen ist.
    return { gesendet: true };
  } catch (fehler) {
    // Beim festen Zugang steht die bereinigte Antwort im Protokoll: Dieser Weg
    // ist neu, und das Passwort soll auch dort nicht hingeraten koennen.
    const erklaerung = festerZugang ? erklaereMailFehler(fehler, [festerZugang.passwort]) : undefined;
    const bereinigt = erklaerung
      ? [erklaerung.code, erklaerung.antwort ?? erklaerung.meldung].filter(Boolean).join(": ")
      : null;
    await schliesseProtokollAb(protokollId, {
      status: "FEHLER",
      fehler: bereinigt ?? (fehler instanceof Error ? fehler.message : "Unbekannter Fehler"),
    });
    console.error(
      "[MAIL] Versand fehlgeschlagen",
      mailImLog(auftrag, protokollId),
      bereinigt !== null ? ohneAdressen(bereinigt) : fehlerFuersLog(fehler),
    );
    return { gesendet: false, fehler: erklaerung };
  } finally {
    einzeln?.close();
  }
}
