/**
 * GBS Campus — Stundenplan & Anwesenheit: Datenbank-Operationen
 *
 * Der IO-Teil zu `stundenplan.ts` (dort die DB-freie Kernlogik): die
 * Dienstagabende eines Semesters anlegen und die Anwesenheit erfassen. Absagen,
 * verlegen und einzelne Einheiten: `abend-aenderung-io.ts`. Die
 * Quoten-Übersicht der Stundenplanseite rechnet DB-frei (`quoteJeTeilnahme`) aus
 * den Daten, die die Seite ohnehin lädt.
 */

import { Anwesenheitsstatus, Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { protokolliere } from "@/lib/audit";
import { TAG_MS } from "@/lib/constants";
import { berlinerTag, berlinerZeitpunkt } from "@/lib/datum";
import { zahl } from "@/lib/einstellungen";
import { alsHeutigerTag, alsTagText } from "@/lib/semester";
import {
  ABEND_BEGINN,
  ABEND_ENDE,
  ABENDE_JE_SEMESTER,
  freieDienstage,
  istDozentStatusErlaubt,
  quoteAusVergangenen,
  terminText,
  terminZaehlt,
  type QuoteModellA,
} from "@/lib/stundenplan";
import { darfSelbstSetzen, istSelbstStatusErlaubt, terminVergangen, type SelbstStatus } from "@/lib/selbstbestaetigung";
import { PERSON_ZAEHLT_AKTIV, TEILNAHME_ZAEHLT } from "@/lib/teilnahme-filter";
import { TERMIN_FINDET_STATT } from "@/lib/termin-filter";

export type GenerierErgebnis =
  | { fehler: "semester_fehlt" | "ausserhalb" | "zeit_ungueltig" }
  | { angelegt: number; uebersprungen: number };

/**
 * Legt Abende eines Semesters an — entweder an den angekreuzten Tagen (`tage`,
 * Blatt „Abende anlegen“) oder, ohne Auswahl, an den nächsten `anzahl` freien
 * Dienstagen ab Semesterbeginn (Ferien und Feiertage ausgelassen).
 *
 * Idempotent: Hat ein Tag schon einen Abend — auch einen abgesagten oder zu
 * anderer Uhrzeit —, wird er übersprungen; ein zweiter Aufruf legt nichts doppelt
 * an und rührt bestehende Anwesenheiten nicht an. Die Semesterzeile ist dabei
 * gesperrt, damit zwei gleichzeitige Klicks nacheinander laufen.
 */
export async function legeAbendeAn({
  semesterId,
  tage,
  anzahl = ABENDE_JE_SEMESTER,
  von = ABEND_BEGINN,
  bis = ABEND_ENDE,
  akteurId,
  headers,
}: {
  semesterId: string;
  tage?: string[];
  anzahl?: number;
  von?: string;
  bis?: string | null;
  akteurId: string;
  headers: Headers;
}): Promise<GenerierErgebnis> {
  type Fehler = Extract<GenerierErgebnis, { fehler: string }>;
  const ergebnis = await prisma.$transaction(async (tx): Promise<Fehler | { code: string; angelegt: number; uebersprungen: number }> => {
    const semester = (
      await tx.$queryRaw<{ code: string; start: Date; ende: Date }[]>`
        SELECT "code", "start", "ende" FROM "semester" WHERE "id" = ${semesterId} FOR NO KEY UPDATE`
    )[0];
    if (!semester) return { fehler: "semester_fehlt" };

    const gewuenscht = tage ? [...new Set(tage)].sort() : freieDienstage(semester.start, anzahl);
    if (tage && gewuenscht.some((t) => t < alsTagText(semester.start) || t > alsTagText(semester.ende))) {
      return { fehler: "ausserhalb" };
    }
    const zeiten = gewuenscht.map((tag) => ({ tag, beginn: berlinerZeitpunkt(tag, von), ende: bis ? berlinerZeitpunkt(tag, bis) : null }));
    if (zeiten.some((z) => !z.beginn || (bis && (!z.ende || z.ende <= z.beginn)))) return { fehler: "zeit_ungueltig" };

    const vorhanden = await tx.unterrichtstermin.findMany({ where: { semesterId }, select: { beginn: true } });
    const belegt = new Set(vorhanden.map((t) => berlinerTag(t.beginn)));
    const neu = zeiten.filter((z) => !belegt.has(z.tag));
    if (neu.length > 0) {
      await tx.unterrichtstermin.createMany({
        data: neu.map((z, i) => ({ semesterId, beginn: z.beginn as Date, ende: z.ende, reihenfolge: vorhanden.length + i })),
      });
    }
    return { code: semester.code, angelegt: neu.length, uebersprungen: gewuenscht.length - neu.length };
  });
  if ("fehler" in ergebnis) return ergebnis;

  await protokolliere({
    aktion: "STUNDENPLAN_TERMINE_GENERIERT",
    objektTyp: "Semester",
    objektId: semesterId,
    akteurId,
    nachher: { code: ergebnis.code, angelegt: ergebnis.angelegt },
    headers,
  });

  return { angelegt: ergebnis.angelegt, uebersprungen: ergebnis.uebersprungen };
}

/**
 * Der erste Tag, der für jemanden zählt, der JETZT in dieses Semester kommt —
 * null, solange noch kein Abend stattgefunden hat (dann gibt es nichts
 * auszunehmen). Hat heute schon ein Abend begonnen, ist es morgen.
 *
 * Gilt für Aufnahme, Einzelübernahme und Wiederaufnahme. Die SAMMELübernahme
 * setzt nichts: Sie trägt Leute nach, die schon da waren, bevor das Semester
 * angelegt wurde. Ändern lässt sich der Tag in der Akte („Dabei ab …“).
 */
export async function dabeiAbBeiEintritt(tx: Prisma.TransactionClient, semesterId: string, jetzt: Date): Promise<Date | null> {
  const letzter = await tx.unterrichtstermin.findFirst({
    where: { semesterId, beginn: { lte: jetzt }, ...TERMIN_FINDET_STATT },
    orderBy: { beginn: "desc" },
    select: { beginn: true },
  });
  if (!letzter) return null;
  const heute = alsHeutigerTag(jetzt);
  return berlinerTag(letzter.beginn) === berlinerTag(jetzt) ? new Date(heute.getTime() + TAG_MS) : heute;
}

export type AnwesenheitEintrag = { teilnahmeId: string; status: Anwesenheitsstatus };
export type ErfassErgebnis = { fehler: "termin_fehlt" | "abgesagt" } | { gesetzt: number };

/**
 * Schreibt die Anwesenheit mehrerer Teilnehmer an EINEM Termin — der gemeinsame
 * Kern von `erfasseAnwesenheit` (Verwaltung) und `erfasseAlsDozent` (Dozent an der
 * Quelle). Nur zählende Teilnahmen desselben Semesters werden angenommen;
 * fremde und für das Semester abgemeldete (`TEILNAHME_ZAEHLT`) werden still
 * übersprungen — sie stehen in keiner Erfassungsliste. Das Gültig-Set steht
 * bewusst VOR der Transaktion (reine Whitelist); die eigentliche Lösch-Lücke
 * fängt der Fremdschlüssel in der
 * Transaktion ab. Alle Upserts laufen in EINER Transaktion (alles-oder-nichts):
 * wird der Termin oder eine Teilnahme in der Lücke gelöscht, meldet der
 * Fremdschlüssel P2003/P2025 — das kommt als `{ fehler: "termin_fehlt" }` zurück
 * (der Aufrufer antwortet 404) statt als 500; sonst `{ gesetzt }`.
 */
async function schreibeAnwesenheiten(
  terminId: string,
  semesterId: string,
  eintraege: AnwesenheitEintrag[],
  erfasstVonId: string,
): Promise<{ gesetzt: number } | { fehler: "termin_fehlt" }> {
  const gueltig = new Set(
    (await prisma.teilnahme.findMany({ where: { semesterId, ...TEILNAHME_ZAEHLT }, select: { id: true } })).map(
      (t) => t.id,
    ),
  );

  try {
    const gesetzt = await prisma.$transaction(
      async (tx) => {
        let n = 0;
        for (const eintrag of eintraege) {
          if (!gueltig.has(eintrag.teilnahmeId)) continue;
          await tx.anwesenheit.upsert({
            where: { terminId_teilnahmeId: { terminId, teilnahmeId: eintrag.teilnahmeId } },
            update: { status: eintrag.status, erfasstVonId },
            create: { terminId, teilnahmeId: eintrag.teilnahmeId, status: eintrag.status, erfasstVonId },
          });
          n++;
        }
        return n;
      },
      // Großzügiges Limit statt des 5-s-Defaults: auch eine ganze Kohorte in Serie
      // bleibt darunter; reißt es doch, rollt der ganze Batch sauber zurück.
      { timeout: 15_000 },
    );
    return { gesetzt };
  } catch (ausnahme) {
    if (
      ausnahme instanceof Prisma.PrismaClientKnownRequestError &&
      (ausnahme.code === "P2003" || ausnahme.code === "P2025")
    ) {
      return { fehler: "termin_fehlt" };
    }
    throw ausnahme;
  }
}

/**
 * Erfasst die Anwesenheit für einen Termin, mehrere Teilnehmer auf einmal
 * (Verwaltung, Recht SEMESTER_VERWALTEN). Idempotent und ohne Doppelzeilen; nur
 * Teilnahmen desselben Semesters werden angenommen.
 *
 * Options-Objekt wie `erfasseAlsDozent` — vorher standen dieselben Angaben dort
 * in anderer Reihenfolge.
 */
export async function erfasseAnwesenheit({
  terminId,
  eintraege,
  akteurId,
  headers,
}: {
  terminId: string;
  eintraege: AnwesenheitEintrag[];
  akteurId: string;
  headers: Headers;
}): Promise<ErfassErgebnis> {
  const termin = await prisma.unterrichtstermin.findUnique({
    where: { id: terminId },
    select: { id: true, semesterId: true, abgesagtAm: true },
  });
  if (!termin) return { fehler: "termin_fehlt" };
  if (termin.abgesagtAm) return { fehler: "abgesagt" };

  const ergebnis = await schreibeAnwesenheiten(terminId, termin.semesterId, eintraege, akteurId);
  if ("fehler" in ergebnis) return ergebnis;

  await protokolliere({
    aktion: "ANWESENHEIT_ERFASST",
    objektTyp: "Unterrichtstermin",
    objektId: terminId,
    akteurId,
    nachher: { gesetzt: ergebnis.gesetzt },
    headers,
  });

  return ergebnis;
}

// =============================================================================
// Selbstbestätigung — der Teilnehmer meldet sich selbst anwesend/nachgearbeitet
// =============================================================================

export type EigenerTermin = {
  id: string;
  text: string;
  /** Titel der Kurseinheit des Abends — nicht das Fach (anders als
   * `DozentTermin.fach`, das die Fachbezeichnung trägt). */
  kurstitel: string | null;
  status: Anwesenheitsstatus | null;
  /** Ob der Teilnehmer diesen Abend selbst (neu) bestätigen/ändern darf. Ist er
   * false, hat die Verwaltung den Abend erfasst — für den Teilnehmer read-only. */
  darfBestaetigen: boolean;
};

export type EigeneTerminGruppe = {
  semesterBezeichnung: string;
  teilnahmeId: string;
  /** Erster Tag, der zählt; null = von Anfang an (siehe `terminZaehlt`). */
  dabeiAb: Date | null;
  /** Die eigene Anwesenheitsquote über alle Abende, die für die Person zählen (Modell A). */
  quote: QuoteModellA;
  termine: EigenerTermin[];
};

/**
 * Die vergangenen Unterrichtsabende der eigenen Teilnahmen mit dem jeweils
 * erfassten Status — für die Selbstbestätigung in `/meine-daten`. Zukünftige
 * Abende bleiben außen vor (man bestätigt keine Anwesenheit im Voraus).
 * Gruppiert nach Semester (neuestes zuerst); Semester ohne vergangene Abende
 * fallen weg, ebenso Semester, für die die Teilnahme abgemeldet ist (dort gibt
 * es weder Abende zu bestätigen noch eine Quote). Wer erst im Lauf des Semesters
 * dazukam, sieht die Abende davor nicht.
 */
export async function ladeEigeneUnterrichtstermine(personId: string, jetzt: Date): Promise<EigeneTerminGruppe[]> {
  const teilnahmen = await prisma.teilnahme.findMany({
    where: { personId, ...TEILNAHME_ZAEHLT },
    select: { id: true, semesterId: true, dabeiAb: true, semester: { select: { bezeichnung: true, start: true } } },
    orderBy: { semester: { start: "desc" } },
  });
  if (teilnahmen.length === 0) return [];

  const semesterIds = teilnahmen.map((t) => t.semesterId);
  const teilnahmeIds = teilnahmen.map((t) => t.id);

  // Auch die künftigen Abende: Sie sind Teil des Nenners von Modell A. Abgesagte
  // sind es nicht — wer nicht kommen konnte, weil nichts war, hat nichts versäumt.
  const termine = await prisma.unterrichtstermin.findMany({
    where: { semesterId: { in: semesterIds }, ...TERMIN_FINDET_STATT },
    orderBy: { beginn: "asc" },
    select: { id: true, semesterId: true, beginn: true, kurseinheit: { select: { titel: true } } },
  });
  const vergangeneIds = termine.filter((t) => terminVergangen(t.beginn, jetzt)).map((t) => t.id);
  if (vergangeneIds.length === 0) return [];

  // Anwesenheiten nur der eigenen Teilnahmen zu den vergangenen Abenden. Da jeder
  // Abend zu genau einem Semester gehört und die Person je Semester höchstens eine
  // Teilnahme hat, ist die Zuordnung Termin → eigener Eintrag eindeutig. Die
  // Schwelle ist dieselbe Einstellung wie in der Verwaltungssicht.
  const [anwesenheiten, schwelle] = await Promise.all([
    prisma.anwesenheit.findMany({
      where: { terminId: { in: vergangeneIds }, teilnahmeId: { in: teilnahmeIds } },
      select: { terminId: true, status: true, erfasstVonId: true },
    }),
    zahl("ANWESENHEIT_MINDEST_PROZENT"),
  ]);
  const proTermin = new Map(anwesenheiten.map((a) => [a.terminId, a]));

  const gruppen: EigeneTerminGruppe[] = teilnahmen.map((t) => {
    const zaehlende = termine.filter(
      (termin) => termin.semesterId === t.semesterId && terminZaehlt(termin.beginn, t.dabeiAb, proTermin.get(termin.id)?.status),
    );
    const eigeneTermine = zaehlende
      .filter((termin) => terminVergangen(termin.beginn, jetzt))
      .map((termin) => {
        const eintrag = proTermin.get(termin.id) ?? null;
        return {
          id: termin.id,
          text: terminText(termin.beginn),
          kurstitel: termin.kurseinheit?.titel ?? null,
          status: eintrag?.status ?? null,
          darfBestaetigen: darfSelbstSetzen(eintrag, personId),
        };
      });

    return {
      semesterBezeichnung: t.semester.bezeichnung,
      teilnahmeId: t.id,
      dabeiAb: t.dabeiAb,
      // Die Klassifikation Status → teilgenommen/versäumt (unerfasst bleibt offen)
      // steckt DB-frei in quoteAusVergangenen.
      quote: quoteAusVergangenen(
        eigeneTermine.map((e) => e.status),
        zaehlende.length,
        schwelle,
      ),
      termine: eigeneTermine,
    };
  });

  // Semester ohne vergangene Abende zeigen wir nicht.
  return gruppen.filter((g) => g.termine.length > 0);
}

export type SelbstBestaetigErgebnis =
  | { fehler: "status_ungueltig" | "termin_fehlt" | "nicht_eingeschrieben" | "abgesagt" | "zukunft" | "fremd_erfasst" }
  | { ok: true; status: SelbstStatus };

/**
 * Selbstbestätigung eines einzelnen Abends durch den Teilnehmer. Prüft die drei
 * Regeln aus `selbstbestaetigung.ts` (erlaubter Status, Abend liegt in der
 * Vergangenheit, kein fremder Eintrag) und setzt die Anwesenheit per Upsert —
 * mit `erfasstVonId = personId`, damit später erkennbar bleibt, dass der Eintrag
 * vom Teilnehmer stammt.
 */
export async function bestaetigeEigeneAnwesenheit(
  personId: string,
  terminId: string,
  status: string,
  headers: Headers,
): Promise<SelbstBestaetigErgebnis> {
  if (!istSelbstStatusErlaubt(status)) return { fehler: "status_ungueltig" };

  const termin = await prisma.unterrichtstermin.findUnique({
    where: { id: terminId },
    select: { id: true, semesterId: true, beginn: true, abgesagtAm: true },
  });
  if (!termin) return { fehler: "termin_fehlt" };
  if (termin.abgesagtAm) return { fehler: "abgesagt" };
  if (!terminVergangen(termin.beginn, new Date())) return { fehler: "zukunft" };

  const teilnahme = await prisma.teilnahme.findUnique({
    where: { personId_semesterId: { personId, semesterId: termin.semesterId } },
    select: { id: true, abgemeldetAm: true, dabeiAb: true },
  });
  // Eine abgemeldete Teilnahme zählt nicht — wie „nicht eingeschrieben".
  if (!teilnahme || teilnahme.abgemeldetAm) return { fehler: "nicht_eingeschrieben" };

  const vorhanden = await prisma.anwesenheit.findUnique({
    where: { terminId_teilnahmeId: { terminId, teilnahmeId: teilnahme.id } },
    select: { erfasstVonId: true, status: true },
  });
  // Abende vor dem eigenen Einstieg bietet die Seite nicht an — die Route auch nicht.
  if (!terminZaehlt(termin.beginn, teilnahme.dabeiAb, vorhanden?.status)) return { fehler: "nicht_eingeschrieben" };
  if (!darfSelbstSetzen(vorhanden, personId)) return { fehler: "fremd_erfasst" };

  // Bedingter Write statt eines Upserts: Der Update-Zweig darf NUR die eigene
  // Zeile treffen (`erfasstVonId = personId`). Sonst gäbe es zwischen der Prüfung
  // oben und dem Schreiben ein Zeitfenster, in dem die Verwaltung parallel einen
  // Eintrag setzt — ein bedingungsloses Upsert würde ihn überschreiben und dem
  // Teilnehmer zuschreiben und so die Schreibsperre (Regel 3) unterlaufen.
  // Trifft der Update nichts, wird eingefügt; entstand in der Lücke doch ein
  // fremder Eintrag, läuft der Insert in die Unique-Verletzung (P2002) und wird
  // als fremd_erfasst gemeldet — der fremde Eintrag bleibt unangetastet.
  const aktualisiert = await prisma.anwesenheit.updateMany({
    where: { terminId, teilnahmeId: teilnahme.id, erfasstVonId: personId },
    data: { status },
  });
  if (aktualisiert.count === 0) {
    try {
      await prisma.anwesenheit.create({
        data: { terminId, teilnahmeId: teilnahme.id, status, erfasstVonId: personId },
      });
    } catch (ausnahme) {
      if (!(ausnahme instanceof Prisma.PrismaClientKnownRequestError)) throw ausnahme;

      // Termin oder Teilnahme wurde in der Lücke gelöscht (Fremdschlüssel greift
      // ins Leere) — dann gibt es diesen Abend nicht mehr, sauberes 404 statt 500.
      if (ausnahme.code === "P2003" || ausnahme.code === "P2025") return { fehler: "termin_fehlt" };

      // Unique-Verletzung: in der Lücke ist doch eine Zeile entstanden. Stammt sie
      // von der Verwaltung, bleibt sie gesperrt (fremd_erfasst). Ein paralleler
      // Doppelklick des Teilnehmers selbst (zwei Tabs) darf dagegen durchgehen —
      // sonst meldete er fälschlich „die Schule hat erfasst", obwohl es sein
      // eigener Eintrag ist; sein Status wird dann noch gesetzt.
      if (ausnahme.code === "P2002") {
        const jetztVorhanden = await prisma.anwesenheit.findUnique({
          where: { terminId_teilnahmeId: { terminId, teilnahmeId: teilnahme.id } },
          select: { erfasstVonId: true },
        });
        if (!darfSelbstSetzen(jetztVorhanden, personId)) return { fehler: "fremd_erfasst" };
        await prisma.anwesenheit.updateMany({
          where: { terminId, teilnahmeId: teilnahme.id, erfasstVonId: personId },
          data: { status },
        });
      } else {
        throw ausnahme;
      }
    }
  }

  await protokolliere({
    aktion: "ANWESENHEIT_SELBST_BESTAETIGT",
    objektTyp: "Unterrichtstermin",
    objektId: terminId,
    akteurId: personId,
    nachher: { status },
    headers,
  });

  return { ok: true, status };
}

// =============================================================================
// Dozenten-Self-Service — der Dozent sieht seine eigenen Abende und erfasst dort
// die Anwesenheit an der Quelle
// =============================================================================

export type DozentTermin = {
  id: string;
  beginn: Date;
  text: string;
  fach: string | null;
  istVergangen: boolean;
};

export type DozentSemesterGruppe = {
  semesterId: string;
  semesterBezeichnung: string;
  /** Aktive Teilnehmer des Semesters — die Zeilen der Erfassungs-Matrix. */
  teilnehmer: { teilnahmeId: string; name: string; dabeiAb: Date | null }[];
  termine: DozentTermin[];
  /** terminId → teilnahmeId → Status, nur für die vergangenen Abende befüllt. */
  anwesenheit: Record<string, Record<string, string>>;
};

/**
 * Die Unterrichtsabende, an denen die Person als Dozent eingetragen ist
 * (`Unterrichtstermin.dozentId`), gruppiert nach Semester (neuestes zuerst) —
 * vergangene UND kommende Abende, damit der Dozent seinen Stundenplan sieht. Für
 * die vergangenen Abende zusätzlich die Teilnehmer-Matrix mit dem aktuell
 * erfassten Status, damit er die Anwesenheit an der Quelle erfassen kann.
 * Streng auf `dozentId` gescoped — keine fremden Abende.
 */
export async function ladeEigeneDozentTermine(dozentId: string, jetzt: Date): Promise<DozentSemesterGruppe[]> {
  const termine = await prisma.unterrichtstermin.findMany({
    where: { dozentId, ...TERMIN_FINDET_STATT },
    orderBy: [{ semester: { start: "desc" } }, { beginn: "asc" }],
    select: {
      id: true,
      beginn: true,
      semesterId: true,
      semester: { select: { bezeichnung: true } },
      kurseinheit: { select: { fach: { select: { bezeichnung: true } } } },
    },
  });
  if (termine.length === 0) return [];

  // Reihenfolge = wie in `termine` (neuestes Semester zuerst); Set hält die Ordnung.
  const semesterIds = [...new Set(termine.map((t) => t.semesterId))];
  const vergangeneIds = termine.filter((t) => terminVergangen(t.beginn, jetzt)).map((t) => t.id);

  // Aktive, nicht abgemeldete Teilnehmer der betroffenen Semester + die bereits
  // erfasste Anwesenheit zu den vergangenen Abenden dieses Dozenten — nebenläufig.
  // Die Anwesenheit nur für GENAU diese Teilnehmer (zählend, Person aktiv): Die
  // Oberfläche liest nur deren Zeilen, und Einträge ausgeschiedener oder
  // abgemeldeter Personen wuchsen sonst über die Semester in jeden RSC-Payload
  // (und nach jedem Speichern per router.refresh erneut).
  const [teilnehmerRoh, anwesenheitRoh] = await Promise.all([
    prisma.teilnahme.findMany({
      where: { semesterId: { in: semesterIds }, ...TEILNAHME_ZAEHLT, person: PERSON_ZAEHLT_AKTIV },
      orderBy: [{ person: { nachname: "asc" } }, { person: { vorname: "asc" } }],
      select: { id: true, semesterId: true, dabeiAb: true, person: { select: { vorname: true, nachname: true } } },
    }),
    vergangeneIds.length > 0
      ? prisma.anwesenheit.findMany({
          where: {
            terminId: { in: vergangeneIds },
            teilnahme: { ...TEILNAHME_ZAEHLT, person: PERSON_ZAEHLT_AKTIV },
          },
          select: { terminId: true, teilnahmeId: true, status: true },
        })
      : Promise.resolve([]),
  ]);

  // Anwesenheit je Semester ablegen (terminId → teilnahmeId → Status).
  const semesterVonTermin = new Map(termine.map((t) => [t.id, t.semesterId]));
  const anwesenheitProSemester = new Map<string, Record<string, Record<string, string>>>();
  for (const a of anwesenheitRoh) {
    const sid = semesterVonTermin.get(a.terminId);
    if (!sid) continue;
    const proSemester = anwesenheitProSemester.get(sid) ?? {};
    (proSemester[a.terminId] ??= {})[a.teilnahmeId] = a.status;
    anwesenheitProSemester.set(sid, proSemester);
  }

  return semesterIds.map((sid) => {
    const semesterTermine = termine.filter((t) => t.semesterId === sid);
    return {
      semesterId: sid,
      semesterBezeichnung: semesterTermine[0].semester.bezeichnung,
      teilnehmer: teilnehmerRoh
        .filter((t) => t.semesterId === sid)
        .map((t) => ({ teilnahmeId: t.id, name: `${t.person.nachname}, ${t.person.vorname}`, dabeiAb: t.dabeiAb })),
      termine: semesterTermine.map((t) => ({
        id: t.id,
        beginn: t.beginn,
        text: terminText(t.beginn),
        fach: t.kurseinheit?.fach.bezeichnung ?? null,
        istVergangen: terminVergangen(t.beginn, jetzt),
      })),
      anwesenheit: anwesenheitProSemester.get(sid) ?? {},
    };
  });
}

export type DozentErfassErgebnis =
  | { fehler: "termin_fehlt" | "fremd" | "abgesagt" | "zukunft" | "status_ungueltig" }
  | { gesetzt: number };

/**
 * Der Dozent erfasst die Anwesenheit für EINEN seiner eigenen Abende, mehrere
 * Teilnehmer auf einmal. Anders als die Verwaltungs-Erfassung ist sie dreifach
 * begrenzt:
 *  - **Scope**: der Abend muss dem Dozenten gehören (`termin.dozentId === dozentId`)
 *    — sonst `fremd` (die Route antwortet 403). Das ist der eigentliche Schutz;
 *    das Recht öffnet nur die Tür.
 *  - **Vergangenheit**: nur bereits stattgefundene Abende (`zukunft` sonst) — wie
 *    bei der Selbstbestätigung; die Route darf nicht laxer sein als die UI.
 *  - **Zustände**: nur ANWESEND/GEFEHLT/NACHGEARBEITET (kein „entschuldigt").
 *
 * Das Schreiben (Upsert je Teilnahme, `erfasstVonId = dozentId`) läuft über
 * `schreibeAnwesenheiten` — er überschreibt wie die Verwaltung (Autorität für
 * seinen Abend), die Provenienz bleibt erhalten.
 */
export async function erfasseAlsDozent({
  dozentId,
  terminId,
  eintraege,
  headers,
}: {
  dozentId: string;
  terminId: string;
  eintraege: AnwesenheitEintrag[];
  headers: Headers;
}): Promise<DozentErfassErgebnis> {
  const termin = await prisma.unterrichtstermin.findUnique({
    where: { id: terminId },
    select: { id: true, semesterId: true, dozentId: true, beginn: true, abgesagtAm: true },
  });
  if (!termin) return { fehler: "termin_fehlt" };
  if (termin.dozentId !== dozentId) return { fehler: "fremd" };
  if (termin.abgesagtAm) return { fehler: "abgesagt" };
  if (!terminVergangen(termin.beginn, new Date())) return { fehler: "zukunft" };
  if (!eintraege.every((e) => istDozentStatusErlaubt(e.status))) return { fehler: "status_ungueltig" };

  const ergebnis = await schreibeAnwesenheiten(terminId, termin.semesterId, eintraege, dozentId);
  if ("fehler" in ergebnis) return ergebnis;

  await protokolliere({
    aktion: "ANWESENHEIT_ERFASST",
    objektTyp: "Unterrichtstermin",
    objektId: terminId,
    akteurId: dozentId,
    nachher: { gesetzt: ergebnis.gesetzt, quelle: "DOZENT" },
    headers,
  });

  return ergebnis;
}
