/**
 * GBS Campus — Aufräumlauf
 *
 * Das Schema behauptete einen solchen Lauf, es gab ihn aber nicht: `rate_limit`,
 * `magic_links` und abgelaufene Anmeldeentwürfe wuchsen unbegrenzt. Bei den
 * Entwürfen ist das nicht nur eine Platzfrage — sie enthalten personenbezogene
 * Angaben, und Art. 5 Abs. 1 lit. e DSGVO verlangt, sie nicht länger als nötig
 * aufzubewahren.
 *
 * Läuft seit Release 0.2 im `worker`-Container (stündlich, siehe
 * `scripts/worker.ts`). Der opportunistische Aufruf an der Anmeldeanforderung
 * (`raeumeGelegentlichAuf`) bleibt als Rückfall bestehen, falls der Worker
 * einmal steht — höchstens stündlich und nicht blockierend.
 *
 * Der Lauf hinterlässt einen Audit-Eintrag `AUFRAEUMEN_GELAUFEN` (objektId =
 * Herkunft WORKER bzw. APP), den die Betriebsansicht als „zuletzt aufgeräumt"
 * liest — sobald etwas gelöscht wurde, sonst höchstens alle zwölf Stunden je
 * Herkunft (Regel und Begründung: `aufraeumen-regel.ts`). Vorher war der einzige
 * Fehlerkanal ein `console.error` — bei Bus-Faktor 1 heißt das: Der einzige
 * Löschmechanismus für personenbezogene Entwürfe hätte monatelang tot sein
 * können, ohne dass es jemandem auffällt.
 */

import { raeumeAbmeldungenAuf } from "@/lib/abend-aenderung-io";
import { prisma } from "@/lib/db";
import { AnmeldungStatus } from "@prisma/client";
import { STUNDE_MS, TAG_MS } from "@/lib/constants";
import { zahl } from "@/lib/einstellungen";
import { protokolliere } from "@/lib/audit";
import { raeumeFahrtBelegeAuf } from "@/lib/fahrt-beleg-io";
import { heartbeatFaellig, type AufraeumHerkunft } from "@/lib/aufraeumen-regel";

export type AufraeumErgebnis = {
  drosselzeilen: number;
  magicLinks: number;
  entwuerfe: number;
  emailAenderungen: number;
  datenauskuenfte: number;
  bestaetigungsLinks: number;
  abendAbmeldungen: number;
  fahrtBelege: number;
};

/**
 * Ein Aufräumlauf. `herkunft` sagt, wer ihn angestoßen hat (Worker oder App) —
 * das Lebenszeichen im Audit-Log wird je Herkunft geführt, damit die
 * Betriebsansicht den Worker getrennt beurteilen kann.
 */
export async function raeumeAuf(herkunft: AufraeumHerkunft): Promise<AufraeumErgebnis> {
  const jetzt = Date.now();

  // Die Fristen sind Regler und keine Codekonstanten: Wie lange
  // personenbezogene Spuren stehen bleiben, ist eine Frage der
  // Datenschutzerklärung und nicht des nächsten Deploys. `zahl()` fällt bei
  // jedem Problem auf den Standard zurück. Dazu der letzte
  // Eintrag derselben Herkunft (Index objektTyp/objektId) für die Frage, ob
  // dieser Lauf ein Lebenszeichen schreiben muss.
  const [drosselTage, tokenTage, abmeldungTage, belegTage, letzterLauf] = await Promise.all([
    zahl("AUFRAEUMEN_DROSSEL_TAGE"),
    zahl("AUFRAEUMEN_TOKEN_TAGE"),
    zahl("AUFRAEUMEN_ABMELDUNG_TAGE"),
    zahl("AUFRAEUMEN_BELEG_TAGE"),
    prisma.auditLog.findFirst({
      where: { aktion: "AUFRAEUMEN_GELAUFEN", objektTyp: "System", objektId: herkunft },
      orderBy: { erstelltAm: "desc" },
      select: { erstelltAm: true },
    }),
  ]);

  const drosselGrenze = new Date(jetzt - drosselTage * TAG_MS);
  // Dieselbe Frist für Anmeldelinks und Adressänderungen — beides sind
  // eingelöste oder abgelaufene Einmal-Token, die nur noch der
  // Nachvollziehbarkeit dienen.
  const tokenGrenze = new Date(jetzt - tokenTage * TAG_MS);

  const [drossel, links, entwuerfe, emailAenderungen, datenauskuenfte, bestaetigungsLinks, abendAbmeldungen, fahrtBelege] = await Promise.all([
    prisma.rateLimit.deleteMany({ where: { zeitpunkt: { lt: drosselGrenze } } }),
    prisma.magicLink.deleteMany({ where: { laeuftAb: { lt: tokenGrenze } } }),
    // Abgelaufene Entwürfe sind nicht mehr aufrufbar — sie liegen sonst für
    // immer da, samt der darin gespeicherten Angaben.
    prisma.anmeldung.deleteMany({
      where: { status: AnmeldungStatus.ENTWURF, fortsetzenLaeuftAb: { lt: new Date(jetzt) } },
    }),
    // Eine nicht bestätigte Adressänderung enthält eine E-Mail-Adresse und
    // gehört nicht dauerhaft in die Datenbank.
    prisma.emailAenderung.deleteMany({ where: { laeuftAb: { lt: tokenGrenze } } }),
    // Abgelaufene Auskunfts-Token: dieselbe Frist wie die übrigen Einmal-Token.
    // Sie verweisen auf eine Person und dienen nach Ablauf nur noch der
    // Nachvollziehbarkeit — der Nachweis, DASS eine Auskunft erteilt wurde,
    // steht ohnehin unabhängig im append-only Audit-Log.
    prisma.datenauskunft.deleteMany({ where: { laeuftAb: { lt: tokenGrenze } } }),
    // Abgelaufene „bin dabei"-Bestätigungslinks der Semesterüberleitung: NUR den
    // Token entwerten, die Teilnahme selbst bleibt. `bestaetigtAm` ist der
    // Re-Enrollment-Nachweis und fließt in die DSGVO-Auskunft — der wird nie
    // gelöscht. Der Token gilt bis Semesterstart, danach ist er wertlos.
    // Ebenso unberührt bleiben `eingeladenAm`, `abgemeldetAm` und
    // `abmeldeGrund`: Aus ihnen bildet die Überleitungsseite den Stand
    // (bestätigt / offen / abgemeldet), und an `abgemeldetAm` hängt, ob die
    // Teilnahme in den Listen zählt. Hier werden deshalb ausdrücklich nur die
    // beiden Token-Spalten geschrieben.
    prisma.teilnahme.updateMany({
      where: { bestaetigungLaeuftAb: { lt: tokenGrenze } },
      data: { bestaetigungTokenHash: null, bestaetigungLaeuftAb: null },
    }),
    // „Ich kann nicht kommen“: Ist der Abend erfasst, zählt nur noch der Eintrag.
    raeumeAbmeldungenAuf(abmeldungTage, new Date(jetzt)),
    // Hochgeladen, aber nie eingereicht; und Dateien lange ausgezahlter Anträge.
    raeumeFahrtBelegeAuf(belegTage, new Date(jetzt)),
  ]);

  const ergebnis: AufraeumErgebnis = {
    drosselzeilen: drossel.count,
    magicLinks: links.count,
    entwuerfe: entwuerfe.count,
    emailAenderungen: emailAenderungen.count,
    datenauskuenfte: datenauskuenfte.count,
    bestaetigungsLinks: bestaetigungsLinks.count,
    abendAbmeldungen,
    fahrtBelege,
  };

  // Auch ein Lauf, der nichts gefunden hat, wird festgehalten — aber nur als
  // Lebenszeichen alle zwölf Stunden je Herkunft (`heartbeatFaellig`). Genau das
  // ist die Aussage, die der Betrieb braucht: nicht „es wurde gelöscht", sondern
  // „der Lauf lebt noch". Ein Lauf MIT Löschungen steht immer im Protokoll.
  // `protokolliere` wirft nie.
  const summe = Object.values(ergebnis).reduce((a, b) => a + b, 0);
  if (heartbeatFaellig({ summe, letzterLauf: letzterLauf?.erstelltAm ?? null, jetzt: new Date(jetzt) })) {
    await protokolliere({
      aktion: "AUFRAEUMEN_GELAUFEN",
      objektTyp: "System",
      objektId: herkunft,
      quelle: "SYSTEM",
      nachher: { ...ergebnis, drosselTage, tokenTage, abmeldungTage, belegTage, herkunft },
    });
  }

  return ergebnis;
}

/** Zeitpunkt des letzten ERFOLGREICH begonnenen Laufs. */
let zuletzt = 0;

/**
 * Räumt höchstens einmal pro Stunde auf und niemals blockierend.
 * Ein Fehler hier darf die auslösende Anfrage nicht beeinträchtigen.
 */
export function raeumeGelegentlichAuf(): void {
  const jetzt = Date.now();
  if (jetzt - zuletzt < STUNDE_MS) return;

  // Sofort gesetzt, damit zwei gleichzeitige Anfragen nicht zwei Läufe starten
  // — bei einem Fehler aber zurückgenommen. Sonst hätte ein einziger
  // fehlgeschlagener Lauf die nächste Stunde blockiert, und beim seltenen
  // Auslöser (eine Anmeldeanforderung) wären das schnell Tage.
  const vorheriger = zuletzt;
  zuletzt = jetzt;

  void raeumeAuf("APP")
    .then((e) => {
      if (Object.values(e).some((n) => n > 0)) {
        console.log("[AUFRAEUMEN]", e);
      }
    })
    .catch((fehler) => {
      zuletzt = vorheriger;
      console.error("[AUFRAEUMEN] fehlgeschlagen:", fehler);
    });
}
