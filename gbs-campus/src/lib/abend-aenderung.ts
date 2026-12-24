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
 * beginnt. Senden tut sie immer ein Mensch. Geprüft in
 * `scripts/pruefe-abend-aenderung.ts`; gespeichert wird in `abend-aenderung-io.ts`.
 */

import { berlinerTag, tagLang, tagPlus, uhrzeit } from "@/lib/datum";
import { unterrichtsfrei } from "@/lib/ferien";
import type { AbrechnungStatus } from "@/lib/honorar-korrektur";
import { dienstageImSemester } from "@/lib/stundenplan";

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
  return status === "OFFEN"
    ? "Dieser Abend ist bereits abgerechnet — erst die Abrechnung stornieren."
    : "Dieser Abend ist bereits in einer freigegebenen Abrechnung enthalten und lässt sich nicht mehr ändern.";
}

export const SCHON_ERFASST =
  "Für diesen Abend ist schon Anwesenheit erfasst, er hat also stattgefunden. Einen weiteren Abend legen Sie mit „Einheit hinzufügen“ an.";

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

type Verschiebbar = { id: string; beginn: Date; ende: Date | null; verlegtVon: Date | null };

/**
 * Rückt die Einheiten eines Abends gemeinsam: Die erste beginnt zur neuen Zeit,
 * die übrigen behalten ihren Abstand und ihre Dauer. `verlegtVon` hält den
 * allerersten Termin fest und verschwindet, wenn der Abend dorthin zurückkehrt.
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
    };
  });
}

/** Der erste freie Dienstag ab morgen — Vorschlag für Verlegen und Nachholen. null = keiner in Sicht. */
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
  aenderungHinweis: string | null;
};

const AUSBLICK_TAGE = 14;

/**
 * Was sich in den nächsten zwei Wochen ändert. Ein verlegter Abend steht bis zu
 * seinem ursprünglichen Tag da: Wer am 6. Oktober kommen wollte, muss am
 * 6. Oktober lesen, dass der Abend erst im Dezember ist. Wird er vorgezogen,
 * zählt der frühere neue Tag. Ist nur ein Teil des Abends betroffen, steht das
 * Fach dabei — dafür gehören in `abende` alle Einheiten, nicht nur die geänderten.
 */
export function kommendeAenderungen(abende: readonly Aenderbar[], jetzt: Date): Aenderung[] {
  const heute = berlinerTag(jetzt);
  const bis = tagPlus(heute, AUSBLICK_TAGE);

  const ergebnis = new Map<string, Aenderung & { am: number }>();
  const sortiert = [...abende].sort((a, b) => a.beginn.getTime() - b.beginn.getTime());
  const findetAnderesStatt = (tag: string) => sortiert.some((x) => !x.abgesagtAm && berlinerTag(x.beginn) === tag);
  for (const a of sortiert) {
    const tag = berlinerTag(a.beginn);
    if (a.abgesagtAm) {
      if (tag < heute || tag > bis) continue;
      const nurTeilweise = findetAnderesStatt(tag);
      const schluessel = nurTeilweise ? a.id : `ausfall-${tag}`;
      if (ergebnis.has(schluessel)) continue;
      ergebnis.set(schluessel, {
        schluessel,
        art: "ausfall",
        satz: nurTeilweise
          ? `${tagLang(a.beginn)}: ${a.fach ?? "Eine Einheit"} um ${uhrzeit(a.beginn)} Uhr fällt aus`
          : `${tagLang(a.beginn)}: Der Unterricht fällt aus`,
        hinweis: a.aenderungHinweis,
        am: a.beginn.getTime(),
      });
    } else if (a.verlegtVon) {
      const alterTag = berlinerTag(a.verlegtVon);
      const gleicherTag = alterTag === tag;
      if (alterTag < heute || (alterTag > bis && tag > bis) || (gleicherTag && a.beginn <= jetzt)) continue;
      const nurTeilweise = !gleicherTag && findetAnderesStatt(alterTag);
      const schluessel = nurTeilweise ? a.id : `verlegt-${alterTag}-${tag}`;
      if (ergebnis.has(schluessel)) continue;
      ergebnis.set(schluessel, {
        schluessel,
        art: "verlegt",
        satz: gleicherTag
          ? `${tagLang(a.beginn)}: Beginn um ${uhrzeit(a.beginn)} Uhr statt um ${uhrzeit(a.verlegtVon)} Uhr`
          : `${tagLang(a.verlegtVon)}: ${nurTeilweise ? (a.fach ?? "Eine Einheit") : "Der Unterricht"} ist verlegt auf ${tagLang(a.beginn)}, ${uhrzeit(a.beginn)} Uhr`,
        hinweis: a.aenderungHinweis,
        am: Math.min(a.verlegtVon.getTime(), a.beginn.getTime()),
      });
    }
  }
  return [...ergebnis.values()]
    .sort((a, b) => a.am - b.am)
    .map(({ schluessel, art, satz, hinweis }) => ({ schluessel, art, satz, hinweis }));
}

// ---------------------------------------------------------------------------
// Die vorbereitete E-Mail
// ---------------------------------------------------------------------------

export type MailEinheit = {
  beginn: Date;
  ende: Date | null;
  fach: string | null;
  verlegtVon: Date | null;
  abgesagt: boolean;
  hinweis: string | null;
};

function zeitWorte(e: { beginn: Date; ende: Date | null }): string {
  return e.ende ? `${uhrzeit(e.beginn)} bis ${uhrzeit(e.ende)} Uhr` : `${uhrzeit(e.beginn)} Uhr`;
}

/**
 * Betreff und Text zu einer Absage oder Verlegung — ein Entwurf für den Editor,
 * den jemand liest, ändert und selbst abschickt. `betroffen` sind die Einheiten
 * eines Abends, die sich geändert haben, `bleiben` die desselben Tages, die
 * stattfinden. null, wenn an dem Abend nichts abgesagt oder verlegt ist.
 */
export function aenderungsMail(e: {
  betroffen: readonly MailEinheit[];
  bleiben: readonly MailEinheit[];
  naechsterAbend: Date | null;
  absender: string;
}): { betreff: string; text: string } | null {
  const erste = e.betroffen[0];
  if (!erste || (!erste.abgesagt && !erste.verlegtVon)) return null;
  const zeilen: string[] = [];
  let betreff: string;

  if (erste.abgesagt) {
    const tag = tagLang(erste.beginn);
    if (e.bleiben.length > 0) {
      betreff = `${tag}: ein Teil des Unterrichts fällt aus`;
      zeilen.push(
        `am ${tag} fällt aus: ${e.betroffen.map((x) => `${x.fach ?? "Unterricht"} (${zeitWorte(x)})`).join(", ")}.`,
        "",
        `Wie geplant findet statt: ${e.bleiben.map((x) => `${x.fach ?? "Unterricht"} (${zeitWorte(x)})`).join(", ")}.`,
      );
    } else {
      betreff = `Unterricht am ${tag} fällt aus`;
      zeilen.push(`der Unterricht am ${tag} fällt aus.`);
    }
  } else {
    const alt = erste.verlegtVon as Date;
    const gleicherTag = berlinerTag(alt) === berlinerTag(erste.beginn);
    betreff = gleicherTag ? `Unterricht am ${tagLang(erste.beginn)}: neue Uhrzeit` : `Unterricht am ${tagLang(alt)} ist verlegt`;
    zeilen.push(
      gleicherTag
        ? `der Unterricht am ${tagLang(erste.beginn)} beginnt um ${uhrzeit(erste.beginn)} Uhr statt um ${uhrzeit(alt)} Uhr.`
        : `der Unterricht vom ${tagLang(alt)} findet an einem anderen Tag statt:`,
      "",
      ...e.betroffen.map((x) => `${tagLang(x.beginn)}, ${zeitWorte(x)}${x.fach ? `: ${x.fach}` : ""}`),
    );
  }

  if (erste.hinweis) zeilen.push("", erste.hinweis);
  if (erste.abgesagt && e.bleiben.length === 0 && e.naechsterAbend) {
    zeilen.push("", `Der nächste Abend ist am ${tagLang(e.naechsterAbend)} um ${uhrzeit(e.naechsterAbend)} Uhr.`);
  }
  if (!erste.abgesagt) {
    zeilen.push("", "Können Sie dann nicht kommen? Melden Sie sich bitte im Portal unter „Abende“ für diesen Abend ab.");
  }
  return { betreff, text: `Hallo {{vorname}},\n\n${zeilen.join("\n")}\n\nViele Grüße\n${e.absender}` };
}
