/**
 * GBS Campus — Abende absagen, verlegen und nachholen (DB-frei)
 *
 * Bis Paket 1 (12/2026) ließ sich ein Abend nur löschen. Jetzt gibt es drei
 * Wege, und alle drei lassen den Abend sichtbar:
 *
 *   absagen     Der Abend fällt aus und zählt nirgends (`TERMIN_FINDET_STATT`).
 *   verlegen    Derselbe Abend an einem anderen Tag oder zu einer anderen Zeit,
 *               mit dem ursprünglichen Termin als Vermerk.
 *   nachholen   ist dasselbe wie verlegen, nur von einem abgesagten Abend aus.
 *
 * Hier stehen die Regeln und Texte: welche Änderung gesperrt ist, wohin die
 * Einheiten rücken, was Teilnehmer und Dozent lesen und womit die E-Mail
 * beginnt. Senden tut sie immer ein Mensch; solange das nicht geschehen ist,
 * erinnert das Portal daran (`offeneMitteilungen`). Geprüft in
 * `scripts/pruefe-abend-aenderung.ts`; gespeichert wird in `abend-aenderung-io.ts`.
 */

import { berlinerTag, tagLang, tagPlus, uhrzeit } from "@/lib/datum";
import { unterrichtsfrei } from "@/lib/ferien";
import { ABEND_IN_ABRECHNUNG, type AbrechnungStatus } from "@/lib/honorar-korrektur";
import { ABEND_BEGINN, ABEND_ENDE, dienstageImSemester } from "@/lib/stundenplan";

export const HINWEIS_MAX = 300;
export const LINK_MAX = 2000;
/** So weit nach dem Semesterende darf ein Nachholtermin liegen; das Semester wird bis dahin verlängert. */
export const NACHHOLFRIST_TAGE = 60;

// ---------------------------------------------------------------------------
// Links nach Teams
// ---------------------------------------------------------------------------

/**
 * Prüft einen eingefügten Link. Nur `https:` — ein `javascript:`-Link landete
 * sonst als Knopf bei allen Teilnehmern. Leer heißt: kein Link.
 */
export function pruefeLink(eingabe: string | null | undefined): { wert: string | null } | { fehler: string } {
  const text = eingabe?.trim() ?? "";
  if (!text) return { wert: null };
  if (text.length > LINK_MAX) return { fehler: `Der Link ist zu lang (höchstens ${LINK_MAX} Zeichen).` };
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return { fehler: "Das ist kein vollständiger Link. Er beginnt mit https:// — am besten in Teams kopieren und hier einfügen." };
  }
  if (url.protocol !== "https:" || !url.hostname.includes(".") || url.username || url.password) {
    return { fehler: "Der Link muss mit https:// beginnen." };
  }
  return { wert: url.href };
}

// ---------------------------------------------------------------------------
// Was gesperrt ist
// ---------------------------------------------------------------------------

/**
 * Eine abgerechnete Einheit lässt sich weder absagen noch verlegen: Datum und
 * Satz sind im Posten eingefroren (dieselbe Grenze wie Dozentenwechsel und
 * Löschen). Liefert null (erlaubt) oder die Meldung für die 409.
 */
export function abrechnungsSperre(status: AbrechnungStatus | null): string | null {
  if (status === null) return null;
  return status === "OFFEN" || status === "ZURUECKGEGEBEN"
    ? ABEND_IN_ABRECHNUNG
    : "Dieser Abend ist bereits in einer genehmigten Abrechnung enthalten und lässt sich nicht mehr ändern.";
}

export const SCHON_ERFASST =
  "Für diesen Abend ist schon Anwesenheit erfasst, er hat also stattgefunden. Einen weiteren Abend legen Sie mit „Einheit hinzufügen“ an.";

/**
 * Ist der Abend abgesagt, hat er nicht stattgefunden — auch wenn schon jemand
 * „Ich war da“ getippt hatte. Nachholen geht dann, löscht aber diese Einträge;
 * deshalb erst nach ausdrücklicher Bestätigung.
 */
export function eintraegeFrage(anzahl: number): string {
  return anzahl === 1
    ? "An diesem Abend hängt noch 1 Eintrag zur Anwesenheit. Beim Nachholen wird er gelöscht."
    : `An diesem Abend hängen noch ${anzahl} Einträge zur Anwesenheit. Beim Nachholen werden sie gelöscht.`;
}

type Zeitraum = { beginn: Date; ende: Date | null };

/** Ohne eingetragenes Ende rechnen wir mit einer Unterrichtsstunde. */
export const OHNE_ENDE_MINUTEN = 45;

/**
 * Vorgabe für eine weitere Einheit am selben Abend („19:00“): Sie schließt an die
 * letzte an und dauert mindestens eine Unterrichtsstunde. An einem leeren Abend
 * gilt die übliche Zeit.
 */
export function zeitNach(einheiten: readonly { ende: string | null }[]): { von: string; bis: string } {
  const von = einheiten.flatMap((e) => e.ende ?? []).sort().at(-1) ?? ABEND_BEGINN;
  const minuten = Number(von.slice(0, 2)) * 60 + Number(von.slice(3)) + OHNE_ENDE_MINUTEN;
  const fruehestens = minuten < 24 * 60 ? `${String(Math.floor(minuten / 60)).padStart(2, "0")}:${String(minuten % 60).padStart(2, "0")}` : "23:59";
  return { von, bis: fruehestens > ABEND_ENDE ? fruehestens : ABEND_ENDE };
}

function endeVon(z: Zeitraum): number {
  return z.ende?.getTime() ?? z.beginn.getTime() + OHNE_ENDE_MINUTEN * 60_000;
}

/** Laufen zwei Einheiten gleichzeitig? Schließt eine direkt an die andere an, ist das in Ordnung. */
export function ueberschneidet(a: Zeitraum, b: Zeitraum): boolean {
  return a.beginn.getTime() < endeVon(b) && b.beginn.getTime() < endeVon(a);
}

/** Meldung zu einer Überschneidung — mit dem Weg, wie beide Einheiten doch an einen Abend passen. */
export function belegtText(andere: Zeitraum & { fach: string | null }): string {
  const fach = andere.fach ? `, ${andere.fach}` : "";
  return `Zu dieser Zeit liegt schon eine andere Einheit: ${tagLang(andere.beginn)}, ${zeitWorte(andere)}${fach}. Endet sie früher, tragen Sie dort zuerst das neue Ende ein.`;
}

/**
 * Passt der neue Tag zum Semester? Vor dem Beginn nicht. Nach dem Ende schon —
 * nachgeholt wird meist nach dem letzten Abend —, dann verlängert sich das
 * Semester bis dahin (`verlaengert`), höchstens um `NACHHOLFRIST_TAGE`.
 */
export function pruefeTag(tag: string, semester: { start: string; ende: string }): { fehler: string } | { verlaengert: boolean } {
  if (tag < semester.start) {
    return { fehler: `Der Tag liegt vor dem Semesterbeginn (${tagDeutsch(semester.start)}).` };
  }
  if (tag > tagPlus(semester.ende, NACHHOLFRIST_TAGE)) {
    return { fehler: `Der Tag liegt mehr als ${NACHHOLFRIST_TAGE} Tage nach dem Semesterende (${tagDeutsch(semester.ende)}).` };
  }
  return { verlaengert: tag > semester.ende };
}

/** „2026-12-08“ → „08.12.2026“. */
export function tagDeutsch(tag: string): string {
  const [jahr, monat, t] = tag.split("-");
  return `${t}.${monat}.${jahr}`;
}

// ---------------------------------------------------------------------------
// Verlegen
// ---------------------------------------------------------------------------

type Verschiebbar = { id: string; beginn: Date; ende: Date | null; verlegtVon: Date | null; zuletztVon: Date | null };

/**
 * Rückt die Einheiten eines Abends gemeinsam: Die erste beginnt zur neuen Zeit,
 * die übrigen behalten ihren Abstand und ihre Dauer. `verlegtVon` hält den
 * allerersten Termin fest und verschwindet, wenn der Abend dorthin zurückkehrt;
 * `zuletztVon` ist der Termin, der bis eben galt.
 */
export function verschiebe(einheiten: readonly Verschiebbar[], neuerBeginn: Date): Verschiebbar[] {
  if (einheiten.length === 0) return [];
  const erster = Math.min(...einheiten.map((e) => e.beginn.getTime()));
  const versatz = neuerBeginn.getTime() - erster;
  return einheiten.map((e) => {
    const beginn = new Date(e.beginn.getTime() + versatz);
    const urspruenglich = e.verlegtVon ?? e.beginn;
    return {
      id: e.id,
      beginn,
      ende: e.ende ? new Date(e.ende.getTime() + versatz) : null,
      verlegtVon: urspruenglich.getTime() === beginn.getTime() ? null : urspruenglich,
      zuletztVon: versatz === 0 ? e.zuletztVon : e.beginn,
    };
  });
}

/**
 * Der erste freie Dienstag ab morgen — Vorschlag für Verlegen und Nachholen. null =
 * keiner in Sicht. `belegt` sind alle Tage mit Einheiten, auch abgesagten: Sonst
 * wäre der erste Vorschlag zum Nachholen genau der Tag, der gerade ausfällt.
 */
export function vorschlagNachholtag(semester: { start: string; ende: string }, belegt: readonly string[], heute: string): string | null {
  const spaetestens = tagPlus(semester.ende, NACHHOLFRIST_TAGE);
  const ab = tagPlus(heute, 1) > semester.start ? tagPlus(heute, 1) : semester.start;
  if (ab > spaetestens) return null;
  const tage = dienstageImSemester(new Date(`${ab}T00:00:00.000Z`), new Date(`${spaetestens}T00:00:00.000Z`));
  return tage.find((t) => !t.frei && !belegt.includes(t.tag))?.tag ?? null;
}

/** Hinweis unter dem Datumsfeld: Ferien, Feiertag, schon Unterricht, Verlängerung — oder null. */
export function tagHinweis(
  tag: string,
  semester: { start: string; ende: string; naechstes?: { bezeichnung: string; start: string } | null },
  belegt: readonly string[],
): string | null {
  if (!tag) return null;
  const pruefung = pruefeTag(tag, semester);
  if ("fehler" in pruefung) return pruefung.fehler;
  const frei = unterrichtsfrei(tag);
  return (
    [
      belegt.includes(tag) ? "An diesem Tag ist schon Unterricht." : null,
      frei ? `Eigentlich unterrichtsfrei: ${frei}.` : null,
      pruefung.verlaengert ? `Das ist nach dem Semesterende. Das Semester wird bis zum ${tagDeutsch(tag)} verlängert.` : null,
      semester.naechstes && tag >= semester.naechstes.start
        ? `Achtung: Das ${semester.naechstes.bezeichnung} beginnt schon am ${tagDeutsch(semester.naechstes.start)}.`
        : null,
    ]
      .filter(Boolean)
      .join(" ") || null
  );
}

// ---------------------------------------------------------------------------
// Was Teilnehmer und Dozent lesen
// ---------------------------------------------------------------------------

/** „verlegt vom Dienstag, 6. Oktober“ bzw. „neue Uhrzeit, vorher 19:00“. */
export function verlegtText(verlegtVon: Date, beginn: Date): string {
  return berlinerTag(verlegtVon) === berlinerTag(beginn)
    ? `neue Uhrzeit, vorher ${uhrzeit(verlegtVon)}`
    : `verlegt vom ${tagLang(verlegtVon)}`;
}

export type Aenderung = {
  schluessel: string;
  art: "ausfall" | "verlegt";
  /** „Dienstag, 6. Oktober: Der Unterricht fällt aus“ */
  satz: string;
  hinweis: string | null;
};

/** Hinweise zu den Einheiten eines Abends, die noch nicht oben in `aenderungen` stehen. */
export function uebrigeHinweise(hinweise: readonly (string | null)[], aenderungen: readonly Aenderung[]): string[] {
  return [...new Set(hinweise)].filter((h): h is string => h !== null && !aenderungen.some((a) => a.hinweis === h));
}

type Aenderbar = {
  id: string;
  beginn: Date;
  fach: string | null;
  abgesagtAm: Date | null;
  verlegtVon: Date | null;
  zuletztVon: Date | null;
  aenderungHinweis: string | null;
};

const AUSBLICK_TAGE = 14;

/**
 * Was sich in den nächsten zwei Wochen ändert. Ein verlegter Abend steht bis zu
 * seinem alten Tag da: Wer am 6. Oktober kommen wollte, muss am 6. Oktober lesen,
 * dass der Abend erst im Dezember ist. Alte Tage kann es zwei geben, den
 * allerersten und den zuletzt gültigen; gemeldet wird der frühere, der noch
 * bevorsteht. Wird der Abend vorgezogen, zählt der frühere neue Tag. Ist nur ein
 * Teil des Abends betroffen, steht das Fach dabei — dafür gehören in `abende` alle
 * Einheiten, nicht nur die geänderten.
 */
export function kommendeAenderungen(abende: readonly Aenderbar[], jetzt: Date): Aenderung[] {
  const heute = berlinerTag(jetzt);
  const bis = tagPlus(heute, AUSBLICK_TAGE);

  const lage = [...abende]
    .sort((a, b) => a.beginn.getTime() - b.beginn.getTime())
    .map((a) => {
      const tag = berlinerTag(a.beginn);
      const alt = a.abgesagtAm
        ? null
        : ([a.verlegtVon, a.zuletztVon]
            .filter((d): d is Date => d !== null && d.getTime() !== a.beginn.getTime() && berlinerTag(d) >= heute)
            .sort((x, y) => x.getTime() - y.getTime())[0] ?? null);
      const alterTag = alt ? berlinerTag(alt) : tag;
      // Gleicher Schlüssel = dieselbe Meldung; "" = findet statt wie geplant.
      const art = a.abgesagtAm
        ? `ausfall-${tag}`
        : !alt
          ? ""
          : alterTag === tag
            ? `zeit-${tag}-${a.beginn.getTime() - alt.getTime()}`
            : `verlegt-${alterTag}-${tag}`;
      return { ...a, tag, alt, alterTag, art };
    });

  const ergebnis = new Map<string, Aenderung & { am: number }>();
  for (const a of lage) {
    if (a.art === "" || (a.alterTag > bis && a.tag > bis) || a.alterTag < heute) continue;
    const gleicherTag = a.alterTag === a.tag;
    if (a.alt && gleicherTag && a.beginn <= jetzt) continue;
    // Betrifft es alles, was an dem alten Tag lag? Sonst muss das Fach dabeistehen.
    const teilweise = lage.some((x) => x.art !== a.art && (x.tag === a.alterTag || x.alterTag === a.alterTag));
    const schluessel = teilweise ? a.id : a.art;
    if (ergebnis.has(schluessel)) continue;
    const was = teilweise ? (a.fach ?? "Eine Einheit") : "Der Unterricht";
    ergebnis.set(schluessel, {
      schluessel,
      art: a.alt ? "verlegt" : "ausfall",
      satz: !a.alt
        ? `${tagLang(a.beginn)}: ${was}${teilweise ? ` um ${uhrzeit(a.beginn)} Uhr` : ""} fällt aus`
        : gleicherTag
          ? `${tagLang(a.beginn)}: ${teilweise ? `${was} beginnt` : "Beginn"} um ${uhrzeit(a.beginn)} Uhr statt um ${uhrzeit(a.alt)} Uhr`
          : `${tagLang(a.alt)}: ${was} ist verlegt auf ${tagLang(a.beginn)}, ${uhrzeit(a.beginn)} Uhr`,
      hinweis: a.aenderungHinweis,
      am: Math.min(a.alt?.getTime() ?? Infinity, a.beginn.getTime()),
    });
  }
  return [...ergebnis.values()]
    .sort((a, b) => a.am - b.am)
    .map(({ schluessel, art, satz, hinweis }) => ({ schluessel, art, satz, hinweis }));
}

// ---------------------------------------------------------------------------
// Was die Teilnehmer noch nicht wissen
// ---------------------------------------------------------------------------

type Bekannt = { bekanntBeginn: Date | null; bekanntAbgesagt: boolean };

/**
 * Hält bei jeder Änderung fest, welchen Stand die Teilnehmer noch im Kopf haben:
 * den letzten mitgeteilten. Kehrt der Abend dorthin zurück, bevor jemand etwas
 * verschickt hat (vertippt, zurückgenommen), gibt es nichts mehr zu sagen.
 */
export function merkeBekannt(
  vorher: Bekannt & { beginn: Date; abgesagtAm: Date | null },
  nachher: { beginn: Date; abgesagt: boolean },
): Bekannt {
  const beginn = vorher.bekanntBeginn ?? vorher.beginn;
  const abgesagt = vorher.bekanntBeginn ? vorher.bekanntAbgesagt : vorher.abgesagtAm !== null;
  const nichtsNeues = nachher.abgesagt ? abgesagt : !abgesagt && beginn.getTime() === nachher.beginn.getTime();
  return nichtsNeues ? { bekanntBeginn: null, bekanntAbgesagt: false } : { bekanntBeginn: beginn, bekanntAbgesagt: abgesagt };
}

/** Eine Einheit mit allem, was Mail und Erinnerung über sie wissen müssen. */
export type MailEinheit = Bekannt & {
  id: string;
  beginn: Date;
  ende: Date | null;
  fach: string | null;
  abgesagtAm: Date | null;
  verlegtVon: Date | null;
  zuletztVon: Date | null;
  aenderungHinweis: string | null;
};

/**
 * Was zu einer Einheit zu sagen ist und mit welchem Termin die Teilnehmer rechnen:
 *
 *   ausfall     fällt aus
 *   verlegt     anderer Tag
 *   zeit        selber Tag, andere Uhrzeit
 *   nachgeholt  die Absage war schon mitgeteilt, jetzt gibt es einen neuen Tag
 *   doch        die Absage war schon mitgeteilt, der Abend findet doch statt
 */
type Mitteilung = { art: "ausfall" | "verlegt" | "zeit" | "nachgeholt" | "doch"; alt: Date };

function mitteilungZu(t: MailEinheit): Mitteilung | null {
  const offen = t.bekanntBeginn !== null;
  if (t.abgesagtAm) return { art: "ausfall", alt: t.bekanntBeginn ?? t.beginn };
  const alt = t.bekanntBeginn ?? t.zuletztVon ?? t.verlegtVon ?? t.beginn;
  const gleicherTag = berlinerTag(alt) === berlinerTag(t.beginn);
  if (offen && t.bekanntAbgesagt) return { art: gleicherTag ? "doch" : "nachgeholt", alt };
  if (alt.getTime() === t.beginn.getTime()) return null;
  return { art: gleicherTag ? "zeit" : "verlegt", alt };
}

type MitteilungsGruppe = {
  art: Mitteilung["art"];
  alt: Date;
  /** Die Einheiten, um die es geht, nach Beginn; mindestens eine. */
  betroffen: MailEinheit[];
  /** Was an dem alten Tag trotzdem stattfindet. */
  bleiben: MailEinheit[];
  /** Nur ein Teil des Abends? Dann darf dort nicht „der Unterricht“ stehen. */
  teilweise: boolean;
};

/** Alles, was in dieselbe E-Mail gehört wie `terminId`. null, wenn es zu der Einheit nichts zu sagen gibt. */
function gruppeZu(alle: readonly MailEinheit[], terminId: string): MitteilungsGruppe | null {
  const einheit = alle.find((t) => t.id === terminId);
  const m = einheit && mitteilungZu(einheit);
  if (!einheit || !m) return null;
  const alterTag = berlinerTag(m.alt);
  const wiederDa = m.art === "nachgeholt" || m.art === "doch";
  const gruppe: MitteilungsGruppe = { ...m, betroffen: [], bleiben: [], teilweise: false };

  for (const t of [...alle].sort((a, b) => a.beginn.getTime() - b.beginn.getTime())) {
    const n = mitteilungZu(t);
    const tag = berlinerTag(t.beginn);
    if (n?.art === m.art && berlinerTag(n.alt) === alterTag && tag === berlinerTag(einheit.beginn)) {
      gruppe.betroffen.push(t);
      continue;
    }
    const istDort = !t.abgesagtAm && tag === alterTag;
    if (istDort) gruppe.bleiben.push(t);
    // Womit rechnen die Teilnehmer noch? Bei „fällt aus“ und „verlegt“ mit allem, was
    // dort lag; bei „findet doch statt“ mit allem, was dort schon abgesagt war.
    if (wiederDa) {
      if (n && berlinerTag(n.alt) === alterTag && (n.art === "ausfall" || n.art === "nachgeholt" || n.art === "doch")) gruppe.teilweise = true;
    } else {
      const kannten = t.bekanntBeginn ?? (einheit.bekanntBeginn ? t.beginn : (n?.alt ?? t.beginn));
      const kanntenAbgesagt = t.bekanntBeginn ? t.bekanntAbgesagt : t.abgesagtAm !== null;
      if (istDort || (!kanntenAbgesagt && berlinerTag(kannten) === alterTag)) gruppe.teilweise = true;
    }
  }
  return gruppe;
}

function betreffZu({ art, alt, teilweise }: MitteilungsGruppe): string {
  const tag = tagLang(alt);
  switch (art) {
    case "ausfall":
      return teilweise ? `${tag}: ein Teil des Unterrichts fällt aus` : `Unterricht am ${tag} fällt aus`;
    case "verlegt":
      return teilweise ? `${tag}: ein Teil des Unterrichts ist verlegt` : `Unterricht am ${tag} ist verlegt`;
    case "zeit":
      return teilweise ? `${tag}: neue Uhrzeit für einen Teil des Unterrichts` : `Unterricht am ${tag}: neue Uhrzeit`;
    case "nachgeholt":
      return teilweise ? `${tag}: ein Teil des Unterrichts wird nachgeholt` : `Unterricht vom ${tag} wird nachgeholt`;
    case "doch":
      return teilweise ? `${tag}: ein Teil des Unterrichts findet doch statt` : `Unterricht am ${tag} findet doch statt`;
  }
}

/** Was eine E-Mail mitteilt — kommt beim Senden zurück und schließt die Erinnerung nur, wenn es noch stimmt. */
export type MitgeteilterStand = { id: string; beginn: string; abgesagt: boolean };

export type OffeneMitteilung = {
  /** Eine der Einheiten — für `?abend=`. */
  terminId: string;
  /** Der Betreff der vorbereiteten E-Mail: „Unterricht am Dienstag, 6. Oktober fällt aus“. */
  satz: string;
  stand: MitgeteilterStand[];
};

/**
 * Absagen und Verlegungen, zu denen noch keine E-Mail rausging, die eiligste
 * zuerst. Ist der alte wie der neue Termin vorbei, nützt eine E-Mail niemandem
 * mehr. `alle` sind die Einheiten EINES Semesters.
 */
export function offeneMitteilungen(alle: readonly MailEinheit[], jetzt: Date): OffeneMitteilung[] {
  const erledigt = new Set<string>();
  const offen: (OffeneMitteilung & { am: number })[] = [];
  for (const t of alle) {
    if (!t.bekanntBeginn || erledigt.has(t.id) || (t.bekanntBeginn <= jetzt && t.beginn <= jetzt)) continue;
    const gruppe = gruppeZu(alle, t.id);
    if (!gruppe) continue;
    for (const b of gruppe.betroffen) erledigt.add(b.id);
    offen.push({
      terminId: t.id,
      satz: betreffZu(gruppe),
      stand: standVon(gruppe.betroffen),
      am: Math.min(...[t.bekanntBeginn, t.beginn].filter((d) => d > jetzt).map((d) => d.getTime())),
    });
  }
  return offen.sort((a, b) => a.am - b.am).map(({ terminId, satz, stand }) => ({ terminId, satz, stand }));
}

function standVon(einheiten: readonly MailEinheit[]): MitgeteilterStand[] {
  return einheiten.map((t) => ({ id: t.id, beginn: t.beginn.toISOString(), abgesagt: t.abgesagtAm !== null }));
}

// ---------------------------------------------------------------------------
// Die vorbereitete E-Mail
// ---------------------------------------------------------------------------

function zeitWorte(e: Zeitraum): string {
  return e.ende ? `${uhrzeit(e.beginn)} bis ${uhrzeit(e.ende)} Uhr` : `${uhrzeit(e.beginn)} Uhr`;
}

const mitZeit = (einheiten: readonly MailEinheit[]) => einheiten.map((x) => `${x.fach ?? "Unterricht"} (${zeitWorte(x)})`).join(", ");

/**
 * Betreff und Text zu einer Absage oder Verlegung — ein Entwurf für den Editor,
 * den jemand liest, ändert und selbst abschickt. Ausgegangen wird von dem Termin,
 * den die Teilnehmer kennen; bleibt an dem alten Tag etwas stehen, steht das
 * dabei. `alle` sind die Einheiten des Semesters. null, wenn es zu `terminId`
 * nichts zu sagen gibt.
 */
export function aenderungsMail(e: {
  alle: readonly MailEinheit[];
  terminId: string;
  absender: string;
  jetzt: Date;
}): { betreff: string; text: string; betroffen: string[]; stand: MitgeteilterStand[] } | null {
  const gruppe = gruppeZu(e.alle, e.terminId);
  if (!gruppe) return null;
  const { art, alt, betroffen, bleiben, teilweise } = gruppe;
  const erste = betroffen[0];
  const tag = tagLang(alt);
  const neu = betroffen.map((x) => `${tagLang(x.beginn)}, ${zeitWorte(x)}${x.fach ? `: ${x.fach}` : ""}`);
  const bisher = (x: MailEinheit) => uhrzeit(mitteilungZu(x)?.alt ?? alt);
  const zeilen: string[] = [];

  switch (art) {
    case "ausfall":
      zeilen.push(teilweise ? `am ${tag} fällt aus: ${mitZeit(betroffen)}.` : `der Unterricht am ${tag} fällt aus.`);
      // Verlegt, noch nicht mitgeteilt und dann abgesagt: Im Portal steht der Ersatztermin.
      if (berlinerTag(erste.beginn) !== berlinerTag(alt)) {
        zeilen.push("", `Auch der Ersatztermin am ${tagLang(erste.beginn)} findet nicht statt.`);
      }
      break;
    case "verlegt":
      zeilen.push(
        teilweise ? `ein Teil des Unterrichts vom ${tag} findet an einem anderen Tag statt:` : `der Unterricht vom ${tag} findet an einem anderen Tag statt:`,
        "",
        ...neu,
      );
      break;
    case "zeit":
      zeilen.push(
        teilweise
          ? `am ${tag} ändert sich die Uhrzeit für einen Teil des Unterrichts:`
          : `der Unterricht am ${tag} beginnt um ${uhrzeit(erste.beginn)} Uhr statt um ${bisher(erste)} Uhr.`,
        "",
        ...neu.map((z, i) => (teilweise ? `${z} (bisher um ${bisher(betroffen[i])} Uhr)` : z)),
      );
      break;
    case "nachgeholt":
      zeilen.push(teilweise ? `ein Teil des ausgefallenen Unterrichts vom ${tag} wird nachgeholt:` : `der ausgefallene Unterricht vom ${tag} wird nachgeholt:`, "", ...neu);
      break;
    case "doch":
      zeilen.push(teilweise ? `ein Teil des Unterrichts am ${tag} findet doch statt:` : `der Unterricht am ${tag} findet doch statt:`, "", ...neu);
      break;
  }
  if (bleiben.length > 0 && art !== "nachgeholt" && art !== "doch") {
    zeilen.push("", `${art === "verlegt" ? `Am ${tag} findet wie geplant statt` : "Wie geplant findet statt"}: ${mitZeit(bleiben)}.`);
  }

  if (erste.aenderungHinweis) zeilen.push("", erste.aenderungHinweis);
  if (art === "ausfall") {
    const naechster = e.alle
      .filter((t) => !t.abgesagtAm && t.beginn > e.jetzt && berlinerTag(t.beginn) > berlinerTag(alt))
      .sort((a, b) => a.beginn.getTime() - b.beginn.getTime())[0];
    if (bleiben.length === 0 && naechster) {
      zeilen.push("", `Der nächste Abend ist am ${tagLang(naechster.beginn)} um ${uhrzeit(naechster.beginn)} Uhr.`);
    }
  } else {
    zeilen.push(
      "",
      "Können Sie dann nicht kommen? Melden Sie sich bitte im Portal unter „Abende“ für diesen Abend ab. " +
        (art === "verlegt" || art === "nachgeholt" ? "Eine Abmeldung vom alten Termin gilt nicht mehr." : "Wer schon abgemeldet ist, bleibt es."),
    );
  }
  return {
    betreff: betreffZu(gruppe),
    text: `Hallo {{vorname}},\n\n${zeilen.join("\n")}\n\nViele Grüße\n${e.absender}`,
    betroffen: betroffen.map((t) => t.id),
    stand: standVon(betroffen),
  };
}

// ---------------------------------------------------------------------------
// „Ich falle aus“ — Meldungen der Dozenten
// ---------------------------------------------------------------------------

/** Ein Dozent fällt an einem Tag aus; mehrere Einheiten desselben Abends sind eine Meldung. */
export type AusfallMeldung = {
  semesterId: string;
  /** Berliner Kalendertag „JJJJ-MM-TT“. */
  tag: string;
  beginn: Date;
  dozentName: string;
  terminIds: string[];
  /** „19:00 Dogmatik, 20:45 Ethik“. */
  einheiten: string;
  /** Der Abend hat begonnen oder ist vorbei, und niemand hat entschieden: Wer hat unterrichtet? */
  vorbei: boolean;
};

/** Die Meldungen, über die noch zu entscheiden ist: erst die kommenden (der nächste zuerst), dann die schon vergangenen. */
export function gruppiereAusfaelle(
  termine: readonly { id: string; semesterId: string; beginn: Date; dozentId: string | null; dozentName: string; fach: string | null }[],
  jetzt: Date,
): AusfallMeldung[] {
  const gruppen = new Map<string, typeof termine[number][]>();
  for (const t of [...termine].sort((a, b) => a.beginn.getTime() - b.beginn.getTime())) {
    const schluessel = `${berlinerTag(t.beginn)} ${t.dozentId}`;
    gruppen.set(schluessel, [...(gruppen.get(schluessel) ?? []), t]);
  }
  const meldungen = [...gruppen.values()].map((g) => ({
    semesterId: g[0].semesterId,
    tag: berlinerTag(g[0].beginn),
    beginn: g[0].beginn,
    dozentName: g[0].dozentName,
    terminIds: g.map((t) => t.id),
    einheiten: g.map((t) => [uhrzeit(t.beginn), t.fach].filter(Boolean).join(" ")).join(", "),
    vorbei: g[0].beginn.getTime() <= jetzt.getTime(),
  }));
  return [...meldungen.filter((m) => !m.vorbei), ...meldungen.filter((m) => m.vorbei)];
}
