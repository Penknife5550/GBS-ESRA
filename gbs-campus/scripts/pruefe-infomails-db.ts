/**
 * Gegenprobe für Gruppen und Infomails — mit Datenbank und Schein-Mailserver.
 * Aufruf: npx tsx scripts/pruefe-infomails-db.ts
 *
 * **Dieses Skript schreibt in die Datenbank**, deshalb nur gegen eine örtliche
 * (siehe `pruefeDatenbank`). Mails gehen nur an einen Schein-Mailserver auf
 * 127.0.0.1. Es verschickt gedrosselt wie im Betrieb und braucht deshalb rund
 * eine halbe Minute.
 *
 * Die Testpersonen tragen Adressen unter `.invalid`. Der Akteur steht im Audit,
 * das sich nicht löschen lässt; er bleibt stehen und wird wiederverwendet.
 */

import { randomUUID } from "crypto";
import { anonymisierePerson } from "../src/lib/anonymisierung-io";
import { STATUS } from "../src/lib/constants";
import { prisma } from "../src/lib/db";
import { ladeInfomail, ladeMailsAn, ladeVersand } from "../src/lib/emails-liste-io";
import { leseVersandFilter } from "../src/lib/emails-liste";
import { aendereGruppe, ladeAuswahl, ladeGruppenDerPerson, legeGruppeAn, loescheGruppe, ordneZu, setzeGruppenDerPerson } from "../src/lib/gruppen-io";
import {
  abbestellLink,
  abbestellToken,
  legeInfomailAn,
  personAusToken,
  sendeInfomailTest,
  setzeAbbestellt,
  setzeInfomailVersandFort,
  stelleErneutEin,
  versendeWartendeInfomails,
} from "../src/lib/infomail-io";
import { ABBESTELL_PLATZHALTER } from "../src/lib/infomail";
import { vergissMailKonfiguration } from "../src/lib/mail-konfiguration-io";
import { haengtFest } from "../src/lib/versandprotokoll";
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

const adresse = (name: string) => `pruefskript-infomail-${name}@example.invalid`;
const TESTGRUPPEN = ["Prüfskript Chor", "Prüfskript Chor 2", "Prüfskript Leer"];

/** Entschlüsselter Text einer Mail, wie die Attrappe sie auf der Leitung gesehen hat. */
function lesbar(daten: string): string {
  const [kopf, ...rest] = daten.split("\r\n\r\n");
  const rumpf = rest.join("\n\n");
  if (/base64/i.test(kopf)) return Buffer.from(rumpf, "base64").toString("utf8");
  return Buffer.from(
    rumpf.replace(/=\r?\n/g, "").replace(/=([0-9A-F]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16))),
    "latin1",
  ).toString("utf8");
}

async function main() {
  pruefeDatenbank();
  const beginn = new Date();
  // Eine echte wartende Infomail ginge sonst an den Schein-Mailserver und gälte als verschickt.
  if ((await prisma.emailVersand.count({ where: { infomailId: { not: null }, status: "WARTEND" } })) > 0) {
    console.error("In dieser Datenbank warten noch Infomails — Abbruch.");
    process.exit(1);
  }
  const vorherKonfiguration = await prisma.mailKonfiguration.findUnique({ where: { id: 1 } });
  const umgebung = { ...process.env };
  const abgelehnt = [adresse("anna")];
  const smtp = await starteSmtpAttrappe({ abgelehnt });
  const infomailIds: string[] = [];

  const aufraeumen = async () => {
    await prisma.gruppe.deleteMany({ where: { name: { in: TESTGRUPPEN } } });
    await prisma.emailVersand.deleteMany({ where: { OR: [{ infomailId: { in: infomailIds } }, { empfaenger: { startsWith: "pruefskript-infomail-" } }] } });
    await prisma.infomail.deleteMany({ where: { id: { in: infomailIds } } });
  };

  try {
    await prisma.mailKonfiguration.deleteMany({});
    Object.assign(process.env, {
      SMTP_HOST: "127.0.0.1",
      SMTP_PORT: String(smtp.port),
      SMTP_SECURE: "false",
      SMTP_USER: "",
      SMTP_PASSWORD: "",
      MAIL_ABSENDER_ADRESSE: "versand@example.org",
      SESSION_SECRET: "pruefskript-geheimnis-mit-genug-zeichen",
      APP_URL: "https://campus.example.org",
    });
    vergissMailKonfiguration();
    await aufraeumen();

    const person = (name: string, vorname: string, nachname: string, statusCode: string) =>
      prisma.person.upsert({
        where: { email: adresse(name) },
        update: { statusCode, infomailAbbestelltAm: null, vorname, nachname },
        create: { email: adresse(name), vorname, nachname, statusCode },
      });
    const leitung = await person("leitung", "Prüf", "Leitung", STATUS.AKTIV);
    const bernd = await person("bernd", "Bernd", "Prüfling", STATUS.AKTIV);
    const anna = await person("anna", "Anna", "Prüfling", STATUS.INTERESSENT);
    const clara = await person("clara", "Clara", "Prüfling", STATUS.INTERESSENT);
    const akteur = { id: leitung.id, vorname: leitung.vorname, nachname: leitung.nachname, email: leitung.email };
    const audits = (aktion: string) =>
      prisma.auditLog.findMany({ where: { aktion, erstelltAm: { gte: beginn } }, orderBy: { erstelltAm: "desc" } });

    console.log("\n1. Gruppen");
    const chor = await legeGruppeAn({ name: ` ${TESTGRUPPEN[0]} `, beschreibung: "", personIds: [bernd.id, anna.id, bernd.id] }, akteur);
    const chorId = chor.ok ? chor.id : "";
    const mitglieder = () => prisma.gruppenMitglied.findMany({ where: { gruppeId: chorId }, select: { personId: true } }).then((m) => m.map((x) => x.personId).sort().join());
    pruefe("anlegen mit Personen, jede nur einmal", chor.ok && (await mitglieder()) === [bernd.id, anna.id].sort().join(), chor);
    const doppelt = await legeGruppeAn({ name: TESTGRUPPEN[0].toUpperCase(), beschreibung: "", personIds: [] }, akteur);
    pruefe("derselbe Name geht kein zweites Mal, auch anders geschrieben", !doppelt.ok, doppelt);
    const wechsel = await ordneZu(chorId, { dazu: [clara.id, bernd.id], weg: [anna.id] }, akteur);
    pruefe("dazu und weg in einem Schritt, gezählt wird nur, was sich ändert", JSON.stringify(wechsel).includes('"dazu":1') && (await mitglieder()) === [bernd.id, clara.id].sort().join(), wechsel);
    const auswahl = await ladeAuswahl();
    pruefe("die Gruppe steht in der Auswahl", auswahl.gruppen.find((g) => g.schluessel === chorId)?.personIds.length === 2);
    const leer = await legeGruppeAn({ name: TESTGRUPPEN[2], beschreibung: "", personIds: [] }, akteur);
    const leerId = leer.ok ? leer.id : "";
    await setzeGruppenDerPerson(anna.id, [chorId, leerId], akteur);
    const annas = (await ladeGruppenDerPerson(anna.id)).filter((g) => g.dabei).map((g) => g.id);
    pruefe("in der Akte lassen sich mehrere Gruppen auf einmal setzen", annas.sort().join() === [chorId, leerId].sort().join(), annas);
    const umbenannt = await aendereGruppe(chorId, { name: TESTGRUPPEN[1], beschreibung: "Donnerstags" }, akteur);
    pruefe("umbenennen, die Mitglieder bleiben", umbenannt.ok && (await mitglieder()).split(",").length === 3, umbenannt);
    pruefe("löschen nimmt nur die Zuordnung, nicht die Person", (await loescheGruppe(leerId, akteur)) && (await prisma.person.count({ where: { id: anna.id } })) === 1);
    const gruppenAudit = await audits("GRUPPE_MITGLIEDER_GEAENDERT");
    pruefe("das Protokoll nennt die Gruppe, aber keine Namen von Personen", gruppenAudit.length >= 2 && !JSON.stringify(gruppenAudit).includes("Prüfling"));

    console.log("\n2. Infomail anlegen");
    const text = "Hallo {{vorname}},\n\nder Abend fällt aus. Glückwunsch an Anna Prüfling!\n\nViele Grüße";
    const eingabe = { id: randomUUID(), betreff: "Abend fällt aus", text, antwortAn: null, personIds: [bernd.id, anna.id, clara.id] };
    infomailIds.push(eingabe.id);
    await setzeAbbestellt(clara.id, true, leitung.id);
    const eins = await legeInfomailAn(eingabe, akteur);
    pruefe("wer abbestellt hat, wird ausgelassen und gezählt", eins.ok && eins.anzahl === 2 && eins.ausgelassen === 1, eins);
    const zwei = await legeInfomailAn(eingabe, akteur);
    pruefe("der zweite Klick legt nichts noch einmal an", zwei.ok && zwei.anzahl === 2 && (await prisma.emailVersand.count({ where: { infomailId: eingabe.id } })) === 2, zwei);
    const anders = await legeInfomailAn({ ...eingabe, text: "Etwas ganz anderes" }, akteur);
    pruefe("dieselbe Seite mit anderem Text wird abgewiesen, statt still den alten zu senden", !anders.ok && anders.art === "KENNUNG_VERGEBEN", anders);
    const niemand = await legeInfomailAn({ ...eingabe, id: randomUUID(), personIds: [clara.id] }, akteur);
    pruefe("nur Abbesteller ausgewählt: keine Empfänger", !niemand.ok && niemand.art === "KEINE_EMPFAENGER", niemand);
    const versendet = (await audits("INFOMAIL_VERSENDET")).filter((a) => a.objektId === eingabe.id);
    pruefe("genau ein Protokolleintrag, ohne Betreff und Text", versendet.length === 1 && !JSON.stringify(versendet[0].nachher).includes("Abend"), versendet);
    pruefe("der Worker hält sich heraus, solange die Mails frisch sind", (await setzeInfomailVersandFort()) === 0 && smtp.mails.length === 0);

    console.log("\n3. Versenden");
    const [gesendet, parallel] = await Promise.all([versendeWartendeInfomails(), versendeWartendeInfomails()]);
    pruefe("zwei gleichzeitige Läufe verschicken nichts doppelt", gesendet === 1 && parallel === 0 && smtp.mails.length === 1, { gesendet, parallel, mails: smtp.mails.length });
    const anBernd = lesbar(smtp.mails[0].daten);
    pruefe("mit seinem Namen und ohne Abmeldelink für jemanden, der dazugehört", smtp.mails[0].an.join().includes("bernd") && anBernd.startsWith("Hallo Bernd,") && !anBernd.includes("abbestellen"), anBernd);
    pruefe("niemand sieht die Adressen der anderen", smtp.mails[0].an.length === 1 && !smtp.mails[0].daten.includes(adresse("anna")));
    let stand = await ladeInfomail(eingabe.id);
    pruefe(
      "die abgewiesene Adresse steht als „nicht zugestellt“ mit Grund oben in der Liste",
      stand?.zahlen.gesendet === 1 && stand.zahlen.fehler === 1 && stand.empfaenger[0].person?.id === anna.id && Boolean(stand.empfaenger[0].fehler),
      stand?.zahlen,
    );

    console.log("\n4. Erneut senden");
    abgelehnt.length = 0;
    await prisma.person.update({ where: { id: anna.id }, data: { email: adresse("anna-neu") } });
    const erneut = await stelleErneutEin(eingabe.id, akteur);
    await versendeWartendeInfomails();
    const anAnna = smtp.mails.length === 2 ? lesbar(smtp.mails[1].daten) : "";
    pruefe("nur die nicht zugestellte, an die inzwischen berichtigte Adresse", erneut === 1 && smtp.mails.length === 2 && smtp.mails[1].an.join().includes("anna-neu"), smtp.mails.map((m) => m.an));
    pruefe("Interessenten bekommen den persönlichen Link zum Abbestellen", anAnna.includes(abbestellLink(anna.id)), anAnna);
    stand = await ladeInfomail(eingabe.id);
    const zeileAnna = stand?.empfaenger.find((e) => e.person?.id === anna.id);
    pruefe(
      "gespeichert ist der Text ohne den Link, die Zeile gilt als verschickt",
      zeileAnna?.status === "GESENDET" && zeileAnna.fehler === null && Boolean(zeileAnna.text?.includes(ABBESTELL_PLATZHALTER)) && !zeileAnna.text?.includes("token="),
      zeileAnna,
    );

    console.log("\n5. Nachlesen");
    const akte = await ladeMailsAn(anna.id, 5);
    pruefe("in der Akte steht die Mail mit dem Text, den die Person bekam", akte.length === 1 && Boolean(akte[0].text?.startsWith("Hallo Anna,")), akte);
    const treffer = async (roh: Record<string, string>) => (await ladeVersand(leseVersandFilter(roh))).zeilen.filter((z) => z.infomailId === eingabe.id).length;
    pruefe(
      "die Gesamtliste findet sie über Namen, Text und Art",
      (await treffer({ suche: "anna prüfling" })) >= 1 && (await treffer({ suche: "bernd abend" })) === 1 && (await treffer({ art: "infomail", person: bernd.id })) === 1 && (await treffer({ art: "zugang" })) === 0,
    );

    console.log("\n6. Abbestellen");
    const token = abbestellToken(anna.id);
    const fremd = `${clara.id}.${token.split(".")[1]}`;
    pruefe("der Link gehört zu genau einer Person", personAusToken(token) === anna.id && personAusToken(fremd) === null && personAusToken("quatsch") === null);
    await setzeAbbestellt(anna.id, true, null);
    const abbestellt = (await audits("INFOMAIL_ABBESTELLT")).find((a) => a.objektId === anna.id);
    pruefe("abbestellt und protokolliert", (await prisma.person.findUniqueOrThrow({ where: { id: anna.id } })).infomailAbbestelltAm !== null && abbestellt?.akteurId === null && abbestellt.quelle === "WEB");

    // Die Mail an Anna scheiterte, danach hat sie abbestellt: „Erneut senden“ lässt sie aus.
    await prisma.emailVersand.updateMany({ where: { infomailId: eingabe.id, personId: anna.id }, data: { status: "FEHLER", versuchAm: null } });
    const vorErneut = smtp.mails.length;
    await stelleErneutEin(eingabe.id, akteur);
    await versendeWartendeInfomails();
    stand = await ladeInfomail(eingabe.id);
    pruefe(
      "wer nach dem Anlegen abbestellt, bekommt auch beim erneuten Senden nichts, und es bleibt nichts offen",
      smtp.mails.length === vorErneut && stand?.zahlen.ausgelassen === 1 && stand.zahlen.fehler === 0 && stand.zahlen.gesendet === 1,
      stand?.zahlen,
    );
    await prisma.emailVersand.updateMany({ where: { infomailId: eingabe.id, personId: bernd.id }, data: { status: "FEHLER", versuchAm: null } });
    await setzeAbbestellt(bernd.id, true, null);
    await stelleErneutEin(eingabe.id, akteur);
    await versendeWartendeInfomails();
    pruefe("wer zur Schule gehört, bekommt sie trotzdem", smtp.mails.length === vorErneut + 1 && smtp.mails.at(-1)?.an.join().includes("bernd") === true);
    await setzeAbbestellt(bernd.id, false, null);

    console.log("\n7. Unterbrochener Versand");
    const alt = new Date(Date.now() - 15 * 60_000);
    const zweite = { ...eingabe, id: randomUUID(), betreff: "Zweite", personIds: [bernd.id, leitung.id] };
    infomailIds.push(zweite.id);
    await legeInfomailAn(zweite, akteur);
    await prisma.emailVersand.updateMany({ where: { infomailId: zweite.id }, data: { erstelltAm: alt } });
    await prisma.emailVersand.updateMany({ where: { infomailId: { not: null }, versuchAm: { not: null } }, data: { versuchAm: alt } });
    await prisma.emailVersand.updateMany({ where: { infomailId: zweite.id, personId: bernd.id }, data: { versuchAm: alt } });
    await prisma.infomail.update({ where: { id: zweite.id }, data: { erstelltAm: alt } });
    pruefe("steht der Versand still, sagt die Ansicht das", (await ladeInfomail(zweite.id))?.stehtStill === true);
    pruefe(
      "für „Betrieb“ hängt eine Infomail erst nach einer Stunde",
      (await prisma.emailVersand.count({ where: { AND: [haengtFest(new Date()), { infomailId: zweite.id }] } })) === 0 &&
        (await prisma.emailVersand.count({ where: { AND: [haengtFest(new Date(Date.now() + 50 * 60_000)), { infomailId: zweite.id }] } })) === 2,
    );
    const vorher = smtp.mails.length;
    const fortgesetzt = await setzeInfomailVersandFort();
    const nach = await ladeInfomail(zweite.id);
    pruefe(
      "der Worker verschickt den Rest; was beim Abbruch gerade rausging, gilt als unklar statt doppelt",
      fortgesetzt === 1 && smtp.mails.length === vorher + 1 && Boolean(nach?.empfaenger.find((e) => e.person?.id === bernd.id)?.fehler?.startsWith("Unklar")),
      { fortgesetzt, zahlen: nach?.zahlen },
    );

    console.log("\n8. Mailserver fällt aus");
    const dritte = { ...eingabe, id: randomUUID(), betreff: "Dritte", personIds: [bernd.id, leitung.id] };
    infomailIds.push(dritte.id);
    process.env.SMTP_PORT = "1";
    vergissMailKonfiguration();
    await legeInfomailAn(dritte, akteur);
    await versendeWartendeInfomails();
    const ausfall = await ladeInfomail(dritte.id);
    pruefe("jede Mail endet mit einem Grund, keine bleibt hängen", ausfall?.zahlen.fehler === 2 && ausfall.empfaenger.every((e) => e.fehler), ausfall?.zahlen);
    process.env.SMTP_PORT = String(smtp.port);
    vergissMailKonfiguration();

    console.log("\n9. Testmail");
    await prisma.rateLimit.deleteMany({ where: { schluessel: `INFOMAIL_TEST:${leitung.id}` } });
    const test = await sendeInfomailTest({ betreff: "Probe", text: "Hallo {{vorname}}", antwortAn: null }, akteur);
    const letzte = smtp.mails.at(-1);
    pruefe("geht nur an die eigene Adresse, gekennzeichnet", test.ok && letzte?.an.join().includes("leitung") === true && /Subject: .*Test/i.test(letzte.daten), test);

    console.log("\n10. Anonymisieren");
    await ordneZu(chorId, { dazu: [anna.id] }, akteur);
    await prisma.infomail.update({ where: { id: eingabe.id }, data: { antwortAn: adresse("anna-neu") } });
    const weg = await anonymisierePerson(anna.id, leitung.id, new Headers());
    const mail = await prisma.infomail.findUniqueOrThrow({ where: { id: eingabe.id } });
    const zeilen = await prisma.emailVersand.findMany({ where: { infomailId: eingabe.id } });
    pruefe("Name und Adresse stehen in keinem Text mehr", weg.status === "ok" && !JSON.stringify([mail, zeilen]).match(/Anna|anna-neu/), [mail.text, ...zeilen.map((z) => z.text)]);
    pruefe(
      "der Text an andere bleibt sonst, wie er war",
      zeilen.find((z) => z.personId === bernd.id)?.text?.includes("Glückwunsch an [anonymisiert]!") === true && mail.antwortAn === null,
    );
    pruefe("aus den Gruppen genommen", (await prisma.gruppenMitglied.count({ where: { personId: anna.id } })) === 0);
  } finally {
    await smtp.schliesse();
    await aufraeumen();
    await prisma.rateLimit.deleteMany({ where: { schluessel: { startsWith: "INFOMAIL_TEST:" } } });
    await prisma.person.updateMany({ where: { email: { startsWith: "pruefskript-infomail-" } }, data: { statusCode: STATUS.ABSOLVENT } });
    await prisma.mailKonfiguration.deleteMany({});
    if (vorherKonfiguration) await prisma.mailKonfiguration.create({ data: vorherKonfiguration });
    for (const name of Object.keys(process.env)) if (!(name in umgebung)) delete process.env[name];
    Object.assign(process.env, umgebung);
    vergissMailKonfiguration();
    await prisma.$disconnect();
  }

  // Soll-Zahl wie in den übrigen Prüfskripten. Beim Ergänzen anheben.
  const ERWARTET = 36;
  const gelaufen = geprueft + 1;
  pruefe(`alle ${ERWARTET} Prüfungen sind gelaufen`, gelaufen === ERWARTET, gelaufen);
  console.log(`\n${geprueft} Prüfungen, ${fehlgeschlagen} fehlgeschlagen.`);
  process.exit(fehlgeschlagen > 0 ? 1 : 0);
}

main().catch((fehler) => {
  console.error("Abbruch:", fehler);
  process.exit(1);
});
