/**
 * Gegenprobe für die Pflege der Mailtexte und den Versand nach Vorlage — mit
 * Datenbank. Aufruf: npx tsx scripts/pruefe-mail-vorlagen-db.ts
 *
 * **Dieses Skript schreibt in die Datenbank**, deshalb nur gegen eine örtliche
 * (siehe `pruefeDatenbank`). Es sichert `mail_anpassungen` und
 * `mail_konfiguration` und stellt beide am Ende wieder her. Mails gehen nur an
 * einen Schein-Mailserver auf 127.0.0.1.
 *
 * Die Testpersonen tragen Adressen unter `.invalid`. Eine steht als Akteur im
 * Audit, das sich nicht löschen lässt; sie bleibt ohne Rollen stehen und wird
 * beim nächsten Lauf wiederverwendet.
 */

import { prisma } from "../src/lib/db";
import { MAIL_VORLAGE, ROLLE, STATUS } from "../src/lib/constants";
import { anonymisierePerson } from "../src/lib/anonymisierung-io";
import { vergissMailKonfiguration } from "../src/lib/mail-konfiguration-io";
import { mailDefinition, type AnpassungsEingabe, type MailDefinition } from "../src/lib/mail-vorlagen";
import { ladeVorlage, versendeVorlage } from "../src/lib/mail-vorlagen-io";
import {
  VORLAGEN_TESTMAILS_JE_STUNDE,
  ladeAlleVorlagen,
  ladeVorlageMitStand,
  sendeVorlagenTest,
  setzeVorlageZurueck,
  speichereVorlage,
} from "../src/lib/mail-vorlagen-pflege";
import { NICHT_ZUGESTELLT, PROTOKOLL_TESTMAIL, PROTOKOLL_VORLAGENTEST } from "../src/lib/versandprotokoll";
import { sendeAnRollen } from "../src/lib/verteiler";
import { starteSmtpAttrappe } from "./smtp-attrappe";

/** Schutzabfrage vor dem ersten Schreibzugriff — wie in pruefe-einstellungen.ts. */
function pruefeDatenbank(): void {
  const url = process.env.DATABASE_URL ?? "";
  if (!/localhost|host\.docker\.internal|127\.0\.0\.1/.test(url)) {
    console.error("DATABASE_URL fehlt oder zeigt nicht auf eine örtliche Datenbank. Dieses Skript schreibt — Abbruch.");
    process.exit(1);
  }
}

let geprueft = 0;
let fehlgeschlagen = 0;
function pruefe(bezeichnung: string, bedingung: boolean, zusatz?: unknown) {
  geprueft++;
  if (bedingung) console.log(`  ok    ${bezeichnung}`);
  else {
    fehlgeschlagen++;
    console.log(`  FEHLT ${bezeichnung}`);
    if (zusatz !== undefined) console.log("        ", JSON.stringify(zusatz));
  }
}

const AKTEUR_MAIL = "pruefskript-vorlagen-leitung@example.invalid";
const PERSON_MAIL = "pruefskript-vorlagen-person@example.invalid";
const KOPIE_MAIL = "pruefskript-vorlagen-kopie@example.invalid";
const ABGELEHNT_MAIL = "pruefskript-vorlagen-weg@example.invalid";

const eingabe = (def: MailDefinition, anders: Partial<AnpassungsEingabe> = {}): AnpassungsEingabe => ({
  betreff: def.betreff,
  text: def.text,
  aktiv: true,
  rollen: def.empfaenger.art === "ROLLEN" ? [...def.empfaenger.standard] : [],
  kopienAn: [],
  antwortAn: "",
  ...anders,
});

/** Kopf und entschlüsselter Text einer Mail, wie die Attrappe sie auf der Leitung gesehen hat. */
function lesbar(daten: string): string {
  // SMTP verdoppelt einen Punkt am Zeilenanfang (RFC 5321, 4.5.2).
  const [kopf, ...rest] = daten.replace(/\r\n\.\./g, "\r\n.").split("\r\n\r\n");
  const rumpf = rest.join("\n\n");
  const klar = /base64/i.test(kopf)
    ? Buffer.from(rumpf, "base64").toString("utf8")
    : Buffer.from(
        rumpf.replace(/=\r?\n/g, "").replace(/=([0-9A-F]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16))),
        "latin1",
      ).toString("utf8");
  return `${kopf}\n\n${klar}`;
}

async function main() {
  pruefeDatenbank();
  const beginn = new Date();
  const vorherAnpassungen = await prisma.mailAnpassung.findMany();
  const vorherKonfiguration = await prisma.mailKonfiguration.findUnique({ where: { id: 1 } });
  const umgebung = { ...process.env };
  const smtp = await starteSmtpAttrappe({ abgelehnt: [ABGELEHNT_MAIL] });
  let akteurId: string | null = null;
  let personId: string | null = null;

  try {
    await prisma.mailAnpassung.deleteMany({});
    await prisma.mailKonfiguration.deleteMany({});
    Object.assign(process.env, {
      SMTP_HOST: "127.0.0.1",
      SMTP_PORT: String(smtp.port),
      SMTP_SECURE: "false",
      SMTP_USER: "",
      SMTP_PASSWORD: "",
      MAIL_ABSENDER_ADRESSE: "versand@example.org",
      MAIL_ANTWORT_AN: "sekretariat@example.org",
    });
    vergissMailKonfiguration();

    const person = (email: string, nachname: string) =>
      prisma.person.upsert({
        where: { email },
        update: { statusCode: STATUS.AKTIV },
        create: { email, vorname: "Prüf", nachname, statusCode: STATUS.AKTIV },
      });
    const leitung = await person(AKTEUR_MAIL, "Leitung");
    akteurId = leitung.id;
    await prisma.rateLimit.deleteMany({ where: { schluessel: `MAIL_VORLAGENTEST:${leitung.id}` } });
    const akteur = { id: leitung.id, email: leitung.email };
    const empfaenger = await person(PERSON_MAIL, "Person");
    personId = empfaenger.id;

    const ZUSAGE = MAIL_VORLAGE.ANMELDUNG_ANGENOMMEN;
    const zusage = mailDefinition(ZUSAGE)!;
    const audits = (aktion: string) =>
      prisma.auditLog.findMany({ where: { akteurId: leitung.id, aktion, erstelltAm: { gte: beginn } }, orderBy: { erstelltAm: "asc" } });

    console.log("\n1. Speichern, Konflikt, Zurücksetzen");
    const gleich = await speichereVorlage(ZUSAGE, eingabe(zusage), null, akteur);
    pruefe(
      "unverändert speichern legt keine Zeile an und schreibt kein Audit",
      gleich.ok && gleich.stand === null && (await prisma.mailAnpassung.count()) === 0 && (await audits("MAIL_VORLAGE_GEAENDERT")).length === 0,
      gleich,
    );
    const eins = await speichereVorlage(ZUSAGE, eingabe(zusage, { text: "Willkommen, {{vorname}}! {{link}}" }), null, akteur);
    pruefe("eine Änderung wird gespeichert und gilt sofort", eins.ok && (await ladeVorlage(ZUSAGE)).text === "Willkommen, {{vorname}}! {{link}}", eins);
    const stand1 = eins.ok ? eins.stand : null;
    const log = await audits("MAIL_VORLAGE_GEAENDERT");
    pruefe(
      "das Protokoll behält den alten Wortlaut und nennt nur, was sich geändert hat",
      log.length === 1 && JSON.stringify(log[0].vorher) === JSON.stringify({ text: zusage.text }) && Object.keys(log[0].nachher as object).join() === "text",
      log.map((l) => ({ v: l.vorher, n: l.nachher })),
    );
    const zweitesFenster = await speichereVorlage(ZUSAGE, eingabe(zusage, { text: "Aus dem alten Fenster" }), null, akteur);
    pruefe("wer die Seite vor der Änderung geöffnet hatte, überschreibt sie nicht", !zweitesFenster.ok && zweitesFenster.art === "VERALTET", zweitesFenster);
    const kaputt = await speichereVorlage(MAIL_VORLAGE.MAGIC_LINK, eingabe(mailDefinition(MAIL_VORLAGE.MAGIC_LINK)!, { text: "ohne Link" }), null, akteur);
    pruefe("ein Anmeldelink ohne Link wird nicht gespeichert", !kaputt.ok && kaputt.art === "EINGABE" && (await prisma.mailAnpassung.count()) === 1);
    pruefe("eine unbekannte Mail gibt es nicht", !(await speichereVorlage("GIBT_ES_NICHT", eingabe(zusage), null, akteur)).ok);
    const parallel = await Promise.all(
      ["A {{link}}", "B {{link}}", "C {{link}}"].map((text) => speichereVorlage(ZUSAGE, eingabe(zusage, { text }), stand1, akteur)),
    );
    pruefe("von drei gleichzeitigen Änderungen gewinnt genau eine", parallel.filter((p) => p.ok).length === 1, parallel);

    const stand2 = (await ladeVorlageMitStand(ZUSAGE))!;
    const mitKopie = await speichereVorlage(
      ZUSAGE,
      eingabe(zusage, { text: "Willkommen, {{vorname}}! {{link}}", kopienAn: [KOPIE_MAIL], antwortAn: "leitung@example.org" }),
      stand2.aktualisiertAm!.toISOString(),
      akteur,
    );
    pruefe("Kopie und Antwortadresse werden gespeichert", mitKopie.ok);
    pruefe("die Seite nennt, wer zuletzt geändert hat", (await ladeVorlageMitStand(ZUSAGE))?.aktualisiertVon === "Prüf Leitung");

    console.log("\n2. Versand an eine Person");
    const versand = await versendeVorlage({ code: ZUSAGE, an: PERSON_MAIL, personId: empfaenger.id, werte: { vorname: "Miriam", link: "https://x.example" } });
    const original = smtp.mails.find((m) => m.an.includes(PERSON_MAIL));
    const kopie = smtp.mails.find((m) => m.an.includes(KOPIE_MAIL));
    pruefe("verschickt wird der angepasste Text", versand.gesendet && lesbar(original?.daten ?? "").includes("Willkommen, Miriam! https://x.example"), original);
    pruefe("Antworten gehen an die Adresse der Vorlage, nicht an die allgemeine", /^Reply-To: leitung@example\.org/im.test(original?.daten ?? ""));
    pruefe(
      "die Kopie ist eine eigene Mail und sagt, an wen das Original ging",
      kopie !== undefined && kopie.an.length === 1 && lesbar(kopie.daten).includes(`ging an ${PERSON_MAIL}`),
      kopie?.an,
    );
    pruefe("die Person sieht die Adresse der Kopie nicht", !lesbar(original?.daten ?? "").includes(KOPIE_MAIL));
    const zeilen = await prisma.emailVersand.findMany({ where: { vorlageCode: ZUSAGE, erstelltAm: { gte: beginn } }, select: { empfaenger: true, personId: true } });
    pruefe(
      "im Versandprotokoll hängt nur das Original an der Person",
      zeilen.length === 2 && zeilen.filter((z) => z.personId === empfaenger.id).map((z) => z.empfaenger).join() === PERSON_MAIL,
      zeilen,
    );
    const vorher = smtp.mails.length;
    const abgewiesen = await versendeVorlage({ code: ZUSAGE, an: ABGELEHNT_MAIL, personId: null, werte: { vorname: "Miriam", link: "x" } });
    pruefe("lehnt der Mailserver die Person ab, gilt die Mail als nicht gesendet, und es geht keine Kopie raus", !abgewiesen.gesendet && !abgewiesen.ausgeschaltet && smtp.mails.length === vorher);

    const stand3 = (await ladeVorlageMitStand(ZUSAGE))!.aktualisiertAm!.toISOString();
    const zurueck = await setzeVorlageZurueck(ZUSAGE, stand3, akteur);
    const nachher = await ladeVorlage(ZUSAGE);
    pruefe(
      "Zurücksetzen stellt nur den Text wieder her; Kopie und Antwortadresse bleiben",
      zurueck.ok && nachher.text === zusage.text && nachher.kopienAn.join() === KOPIE_MAIL && nachher.antwortAn === "leitung@example.org",
      nachher,
    );
    const zlog = await audits("MAIL_VORLAGE_ZURUECKGESETZT");
    pruefe("der verworfene Text steht im Protokoll", zlog.length === 1 && (zlog[0].vorher as { text?: string }).text === "Willkommen, {{vorname}}! {{link}}");

    const stand4 = (await ladeVorlageMitStand(ZUSAGE))!.aktualisiertAm!.toISOString();
    const aus = await speichereVorlage(ZUSAGE, eingabe(zusage, { aktiv: false }), stand4, akteur);
    const stumm = await versendeVorlage({ code: ZUSAGE, an: PERSON_MAIL, personId: empfaenger.id, werte: {} });
    pruefe("ausgeschaltet: keine Mail, und der Aufrufer erfährt den Grund", aus.ok && !stumm.gesendet && stumm.ausgeschaltet && smtp.mails.length === vorher);
    const an = await speichereVorlage(ZUSAGE, eingabe(zusage), aus.ok ? aus.stand : null, akteur);
    pruefe("alles wieder wie im Standard: die Zeile verschwindet", an.ok && an.stand === null && (await prisma.mailAnpassung.count()) === 0);

    await prisma.mailAnpassung.create({ data: { code: MAIL_VORLAGE.MAGIC_LINK, text: "an der Prüfung vorbei", aktiv: false } });
    const link = await versendeVorlage({ code: MAIL_VORLAGE.MAGIC_LINK, an: PERSON_MAIL, personId: empfaenger.id, werte: { vorname: "Miriam", link: "https://geheim.example", gueltigkeit: "eine Stunde" } });
    pruefe(
      "eine unbrauchbare Anpassung sperrt niemanden aus: Der Anmeldelink geht im Standardtext raus",
      link.gesendet && lesbar(smtp.mails.at(-1)!.daten).includes("https://geheim.example"),
    );
    const liste = await ladeAlleVorlagen();
    pruefe("die Liste meldet sie als ungültig", liste.find((v) => v.def.code === MAIL_VORLAGE.MAGIC_LINK)?.vorlage.anpassungUngueltig === true);

    console.log("\n3. Versand an die Schule");
    const NEU = MAIL_VORLAGE.ANMELDUNG_VERWALTUNG;
    const neu = mailDefinition(NEU)!;
    await prisma.personRolle.create({ data: { personId: leitung.id, rolleCode: ROLLE.SCHULLEITER } });
    await speichereVorlage(NEU, eingabe(neu, { rollen: [ROLLE.SCHULLEITER], kopienAn: [KOPIE_MAIL, AKTEUR_MAIL] }), null, akteur);
    const vorSchule = smtp.mails.length;
    const erwartet = await prisma.person.count({ where: { status: { automatikMails: true }, rollen: { some: { rolleCode: ROLLE.SCHULLEITER } } } });
    const schule = await sendeAnRollen({ vorlageCode: NEU, werte: { name: "M", email: "m@example.org", teilnahmeform: "Schüler", link: "x" } });
    const anSchule = smtp.mails.slice(vorSchule).flatMap((m) => m.an);
    pruefe(
      "geht an die gewählte Gruppe und die weitere Adresse; wer beides ist, bekommt eine Mail",
      schule.gesendet === erwartet + 1 && anSchule.filter((a) => a === AKTEUR_MAIL).length === 1 && anSchule.includes(KOPIE_MAIL),
      { schule, anSchule },
    );
    const ausfaelle = () => prisma.emailVersand.count({ where: { empfaenger: "(kein Empfänger)", erstelltAm: { gte: beginn } } });
    const standNeu = (await ladeVorlageMitStand(NEU))!.aktualisiertAm!.toISOString();
    await speichereVorlage(NEU, eingabe(neu, { aktiv: false }), standNeu, akteur);
    const vorAus = await ausfaelle();
    const stummSchule = await sendeAnRollen({ vorlageCode: NEU, werte: {} });
    pruefe("ausgeschaltet ist kein Ausfall: keine Fehlerzeile in der Betriebsansicht", stummSchule.ausgeschaltet && (await ausfaelle()) === vorAus);

    console.log("\n4. Testmail");
    const vorTest = smtp.mails.length;
    const test = await sendeVorlagenTest(MAIL_VORLAGE.ANMELDUNG_ABGELEHNT, { betreff: "Neuer Betreff", text: "Noch nicht gespeichert, {{vorname}}" }, akteur);
    const testmail = smtp.mails.at(-1);
    pruefe(
      "die Testmail trägt den ungespeicherten Text mit Beispieldaten und geht nur an die eigene Adresse",
      test.ok && smtp.mails.length === vorTest + 1 && testmail?.an.join() === AKTEUR_MAIL && lesbar(testmail?.daten ?? "").includes("Noch nicht gespeichert, Miriam"),
      test,
    );
    pruefe("im Betreff steht [TEST]", /^Subject: \[TEST\] Neuer Betreff/m.test(testmail?.daten ?? ""), testmail?.daten.slice(0, 400));
    pruefe(
      "sie zählt nicht als Absage im Versandprotokoll",
      (await prisma.emailVersand.count({ where: { vorlageCode: MAIL_VORLAGE.ANMELDUNG_ABGELEHNT, erstelltAm: { gte: beginn } } })) === 0,
    );
    const fehlschlaege = () => prisma.emailVersand.count({ where: NICHT_ZUGESTELLT });
    const fehlschlaegeVorher = await fehlschlaege();
    await prisma.emailVersand.createMany({
      data: [PROTOKOLL_VORLAGENTEST, PROTOKOLL_TESTMAIL, ZUSAGE, null].map((vorlageCode) => ({ empfaenger: ABGELEHNT_MAIL, betreff: "x", vorlageCode, status: "FEHLER" as const })),
    });
    pruefe("eine misslungene Testmail zählt nicht als „nicht zugestellt“, eine Mail ohne Code schon", (await fehlschlaege()) === fehlschlaegeVorher + 2);
    await prisma.rateLimit.createMany({
      data: Array.from({ length: VORLAGEN_TESTMAILS_JE_STUNDE }, () => ({ schluessel: `MAIL_VORLAGENTEST:${leitung.id}` })),
    });
    const zuViele = await sendeVorlagenTest(MAIL_VORLAGE.ANMELDUNG_ABGELEHNT, { betreff: "B", text: "T" }, akteur);
    pruefe("zu viele Testmails werden abgewiesen", !zuViele.ok && zuViele.art === "GEDROSSELT", zuViele);

    console.log("\n5. Anonymisierung");
    await prisma.mailAnpassung.create({ data: { code: MAIL_VORLAGE.ANMELDUNG_ABGELEHNT, kopienAn: [PERSON_MAIL, KOPIE_MAIL], antwortAn: PERSON_MAIL } });
    const anonym = await anonymisierePerson(empfaenger.id, leitung.id, new Headers());
    const danach = await prisma.mailAnpassung.findUniqueOrThrow({ where: { code: MAIL_VORLAGE.ANMELDUNG_ABGELEHNT } });
    pruefe(
      "wer anonymisiert ist, bekommt keine Kopien mehr; andere Adressen bleiben",
      anonym.status === "ok" && danach.kopienAn.join() === KOPIE_MAIL && danach.antwortAn === null,
      { anonym, danach },
    );
  } finally {
    await smtp.schliesse();
    await prisma.mailAnpassung.deleteMany({});
    if (vorherAnpassungen.length > 0) await prisma.mailAnpassung.createMany({ data: vorherAnpassungen });
    if (vorherKonfiguration) await prisma.mailKonfiguration.create({ data: vorherKonfiguration });
    await prisma.emailVersand.deleteMany({
      where: {
        erstelltAm: { gte: beginn },
        OR: [{ empfaenger: { endsWith: "@example.invalid" } }, { vorlageCode: PROTOKOLL_VORLAGENTEST }, { vorlageCode: MAIL_VORLAGE.ANMELDUNG_VERWALTUNG }],
      },
    });
    // Steht im Audit nur als Objekt, nicht als Akteur — lässt sich also löschen.
    if (personId) await prisma.person.deleteMany({ where: { id: personId } });
    if (akteurId) {
      await prisma.rateLimit.deleteMany({ where: { schluessel: `MAIL_VORLAGENTEST:${akteurId}` } });
      await prisma.personRolle.deleteMany({ where: { personId: akteurId } });
      // Steht als Akteur im Audit und bleibt: ohne Rollen, ohne Automatik-Mails.
      await prisma.person.update({ where: { id: akteurId }, data: { statusCode: STATUS.ABSOLVENT } });
    }
    for (const name of Object.keys(process.env)) if (!(name in umgebung)) delete process.env[name];
    Object.assign(process.env, umgebung);
    vergissMailKonfiguration();
    await prisma.$disconnect();
  }

  // Soll-Zahl wie in den übrigen Prüfskripten. Beim Ergänzen anheben.
  const ERWARTET = 30;
  const gelaufen = geprueft + 1;
  pruefe(`alle ${ERWARTET} Prüfungen sind gelaufen`, gelaufen === ERWARTET, gelaufen);
  console.log(`\n${geprueft} Prüfungen, ${fehlgeschlagen} fehlgeschlagen.`);
  process.exit(fehlgeschlagen > 0 ? 1 : 0);
}

main().catch((fehler) => {
  console.error("Abbruch:", fehler);
  process.exit(1);
});
