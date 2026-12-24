/**
 * GBS Campus — Daten für „Mein Unterricht“ (Dozent)
 *
 * Ergänzt `ladeEigeneDozentTermine` (lib/stundenplan-io.ts) um das, was die
 * Übersicht seit dem Oberflächenplan 09/2026 zeigt: Uhrzeit bis Ende, Thema des
 * Abends und welche Einträge die Teilnehmer selbst gesetzt haben („hat sich
 * selbst eingetragen“). Die Grenzen — nur eigene Abende, nur zählende
 * Teilnahmen aktiver Personen — kommen unverändert aus dem geprüften Lader; hier
 * wird nur auf dessen Ids nachgelesen. Eigene abgesagte Abende liefert der Lader
 * nicht (sie zählen nirgends); sie kommen hier dazu, damit „fällt aus“ dasteht.
 */

import { kommendeAenderungen, type Aenderung } from "@/lib/abend-aenderung";
import { prisma } from "@/lib/db";
import { einheitVorbei } from "@/lib/heute";
import { ladeEigeneDozentTermine } from "@/lib/stundenplan-io";
import { nochNichtDabei, offeneErfassung } from "@/lib/stundenplan";
import { berlinerTag, tagKurz, uhrzeit } from "@/lib/datum";
import { kurzThema, tagMitName } from "@/app/meine-daten/abend-text";
import type { ErfassAbend, ErfassGruppe } from "./stundenplan-dozent";

/** Ein Abend für die Karten oben (Server), mit echtem Zeitpunkt für den Kalenderblock. */
export type KartenAbend = ErfassAbend & {
  beginn: Date;
  tagMitName: string;
  teilnehmer: number;
  selbst: number;
  /** Zu Ende — bis dahin bleibt ein laufender Abend „der nächste“. */
  istZuEnde: boolean;
  /** Der eigene Teams-Link des Abends, sonst der des Semesters. */
  onlineLink: string | null;
  /** Hinweis der Schule zu diesem Abend, etwa ein anderer Raum. */
  hinweis: string | null;
  /** Wer sich abgemeldet hat, mit Namen. */
  abgemeldete: string[];
};

export type DozentUebersicht = {
  /** Semester der Kopfzeile: das laufende, sonst das des nächsten Abends. */
  semester: string | null;
  gruppen: ErfassGruppe[];
  /** Der jüngste gehaltene Abend, dessen Anwesenheit noch nicht vollständig ist. */
  offen: KartenAbend | null;
  /** Weitere offene Abende — unter der Karte, jeder mit eigenem Sprung ins Blatt. */
  weitereOffen: { id: string; tag: string; tagMitName: string }[];
  /** Die eigenen Einheiten am nächsten Unterrichtstag. */
  naechste: KartenAbend[];
  /** Was in den nächsten zwei Wochen ausfällt oder verlegt ist. */
  aenderungen: Aenderung[];
};

export async function ladeDozentUebersicht(dozentId: string, jetzt: Date): Promise<DozentUebersicht> {
  const [roh, eigene] = await Promise.all([
    ladeEigeneDozentTermine(dozentId, jetzt),
    // Alle eigenen Abende, auch die abgesagten — die nennt der Lader nicht.
    prisma.unterrichtstermin.findMany({
      where: { dozentId },
      orderBy: { beginn: "asc" },
      select: {
        id: true,
        beginn: true,
        ende: true,
        thema: true,
        abgesagtAm: true,
        verlegtVon: true,
        zuletztVon: true,
        aenderungHinweis: true,
        onlineLink: true,
        aufzeichnungLink: true,
        ausfallGemeldetAm: true,
        abmeldungen: { select: { teilnahmeId: true } },
        semesterId: true,
        semester: { select: { bezeichnung: true, istAktuell: true, onlineLink: true } },
        kurseinheit: { select: { fach: { select: { bezeichnung: true } } } },
      },
    }),
  ]);
  const details = eigene.map((t) => ({ ...t, fach: t.kurseinheit?.fach.bezeichnung ?? null }));
  const abgesagte = details.filter((t) => t.abgesagtAm);
  if (roh.length === 0 && abgesagte.length === 0) {
    return { semester: null, gruppen: [], offen: null, weitereOffen: [], naechste: [], aenderungen: [] };
  }

  const vergangeneIds = roh.flatMap((g) => g.termine.filter((t) => t.istVergangen).map((t) => t.id));
  const teilnahmeIds = roh.flatMap((g) => g.teilnehmer.map((t) => t.teilnahmeId));

  // Nur für genau die Teilnahmen, die der Lader als Zeilen liefert: wer den
  // Eintrag gesetzt hat (Provenienz), damit Selbsteinträge vermerkt sind.
  const eintraege =
    vergangeneIds.length > 0 && teilnahmeIds.length > 0
      ? await prisma.anwesenheit.findMany({
          where: { terminId: { in: vergangeneIds }, teilnahmeId: { in: teilnahmeIds } },
          select: { terminId: true, teilnahmeId: true, erfasstVonId: true, teilnahme: { select: { personId: true } } },
        })
      : [];
  const detailVon = new Map(details.map((d) => [d.id, d]));
  const selbstVon = new Map<string, string[]>();
  for (const e of eintraege) {
    if (!e.erfasstVonId || e.erfasstVonId !== e.teilnahme.personId) continue;
    selbstVon.set(e.terminId, [...(selbstVon.get(e.terminId) ?? []), e.teilnahmeId]);
  }

  const kartenAbende: KartenAbend[] = [];
  const gruppen: (ErfassGruppe & { istAktuell: boolean })[] = roh.map((g) => {
    const abende = g.termine.flatMap((t) => {
      const d = detailVon.get(t.id);
      if (!d) return [];
      // Zähler und Nenner aus derselben Menge (aktive, zählende Teilnahmen) —
      // wie bisher in der Liste des Dozenten.
      // Wer erst später dazukam, gehört nicht dazu.
      const nichtDabei = nochNichtDabei(t, g.teilnehmer, g.anwesenheit);
      const dabei = g.teilnehmer.filter((tn) => !nichtDabei.includes(tn.teilnahmeId));
      const abgemeldet = dabei.filter((tn) => d.abmeldungen.some((a) => a.teilnahmeId === tn.teilnahmeId));
      const erfasst = dabei.filter((tn) => g.anwesenheit[t.id]?.[tn.teilnahmeId]).length;
      const abend: KartenAbend = {
        id: t.id,
        tag: tagKurz(d.beginn),
        zeit: uhrzeit(d.beginn),
        bis: d.ende ? uhrzeit(d.ende) : null,
        fach: t.fach,
        kurzThema: kurzThema(d.thema),
        istVergangen: t.istVergangen,
        erfasst,
        gesamt: dabei.length,
        nichtDabei,
        faelltAus: false,
        ausfallGemeldet: d.ausfallGemeldetAm !== null,
        abgemeldet: abgemeldet.map((tn) => tn.teilnahmeId),
        aufzeichnungLink: d.aufzeichnungLink,
        beginn: d.beginn,
        tagMitName: tagMitName(d.beginn),
        thema: d.thema?.trim() || null,
        teilnehmer: dabei.length,
        selbst: (selbstVon.get(t.id) ?? []).length,
        istZuEnde: einheitVorbei(d.beginn, d.ende, jetzt),
        onlineLink: d.onlineLink ?? d.semester.onlineLink,
        hinweis: d.aenderungHinweis,
        // „Probe, Petra“ → „Petra Probe“: Hier stehen die Namen in einem Satz.
        abgemeldete: abgemeldet.map((tn) => tn.name.split(", ").reverse().join(" ")),
      };
      kartenAbende.push(abend);
      return [abend];
    });
    return {
      titel: g.semesterBezeichnung,
      teilnehmer: g.teilnehmer.map(({ teilnahmeId, name }) => ({ teilnahmeId, name })),
      anwesenheit: g.anwesenheit,
      selbst: Object.fromEntries(g.termine.map((t) => [t.id, selbstVon.get(t.id) ?? []])),
      abende: mitAbgesagten(abende, abgesagte.filter((t) => t.semesterId === g.semesterId)),
      istAktuell: g.termine.some((t) => detailVon.get(t.id)?.semester.istAktuell),
    };
  });
  // Semester, in denen alle eigenen Abende ausfallen: Der Lader kennt sie nicht.
  for (const t of abgesagte) {
    if (roh.some((g) => g.semesterId === t.semesterId) || gruppen.some((g) => g.titel === t.semester.bezeichnung)) continue;
    gruppen.push({
      titel: t.semester.bezeichnung,
      teilnehmer: [],
      anwesenheit: {},
      selbst: {},
      abende: mitAbgesagten([], abgesagte.filter((x) => x.semesterId === t.semesterId)),
      istAktuell: t.semester.istAktuell,
    });
  }

  const nachZeit = (a: KartenAbend, b: KartenAbend) => a.beginn.getTime() - b.beginn.getTime();
  const kommende = kartenAbende.filter((a) => !a.istZuEnde).sort(nachZeit);
  const naechsterTag = kommende.length > 0 ? berlinerTag(kommende[0].beginn) : null;
  const naechste = kommende.filter((a) => berlinerTag(a.beginn) === naechsterTag);

  // Offen ist, was die geprüfte Regel `offeneErfassung` sagt; gezeigt wird der
  // jüngste dieser Abende, die übrigen nur als Hinweis.
  const offeneIds = new Set(offeneErfassung(roh).map((o) => o.terminId));
  const offene = kartenAbende.filter((a) => offeneIds.has(a.id)).sort((a, b) => nachZeit(b, a));

  // Das laufende Semester zuerst, dann das des nächsten Abends, dann die übrigen.
  const kopf =
    gruppen.find((g) => g.istAktuell) ??
    gruppen.find((g) => naechste.length > 0 && g.abende.some((a) => a.id === naechste[0].id)) ??
    gruppen[0];
  const sortiert = [kopf, ...gruppen.filter((g) => g !== kopf)].map((g) => ({
    titel: g.titel,
    teilnehmer: g.teilnehmer,
    anwesenheit: g.anwesenheit,
    selbst: g.selbst,
    abende: g.abende,
  }));

  return {
    semester: kopf.titel,
    gruppen: sortiert,
    offen: offene[0] ?? null,
    weitereOffen: offene.slice(1).map((a) => ({ id: a.id, tag: a.tag, tagMitName: a.tagMitName })),
    naechste,
    aenderungen: kommendeAenderungen(details, jetzt),
  };
}

/** Die Liste eines Semesters: eigene Abende und dazwischen, nach Zeit, die abgesagten. */
function mitAbgesagten(abende: KartenAbend[], abgesagte: { id: string; beginn: Date; fach: string | null; thema: string | null }[]): ErfassAbend[] {
  return [
    ...abende.map((a) => ({ beginn: a.beginn, zeile: alsListenAbend(a) })),
    ...abgesagte.map((t) => ({
      beginn: t.beginn,
      zeile: {
        id: t.id,
        tag: tagKurz(t.beginn),
        zeit: uhrzeit(t.beginn),
        bis: null,
        fach: t.fach,
        kurzThema: kurzThema(t.thema),
        thema: t.thema,
        istVergangen: false,
        erfasst: 0,
        gesamt: 0,
        nichtDabei: [],
        faelltAus: true,
        ausfallGemeldet: false,
        abgemeldet: [],
        aufzeichnungLink: null,
      },
    })),
  ]
    .sort((a, b) => a.beginn.getTime() - b.beginn.getTime())
    .map((x) => x.zeile);
}

/** Nur, was die Liste im Browser braucht (kein Date, keine Zähler der Karten). */
function alsListenAbend(a: KartenAbend): ErfassAbend {
  return {
    id: a.id,
    tag: a.tag,
    zeit: a.zeit,
    bis: a.bis,
    fach: a.fach,
    kurzThema: a.kurzThema,
    thema: a.thema,
    istVergangen: a.istVergangen,
    erfasst: a.erfasst,
    gesamt: a.gesamt,
    nichtDabei: a.nichtDabei,
    faelltAus: a.faelltAus,
    ausfallGemeldet: a.ausfallGemeldet,
    abgemeldet: a.abgemeldet,
    aufzeichnungLink: a.aufzeichnungLink,
  };
}
