/**
 * GBS Campus — Gruppen und Personenauswahl (DB-frei)
 *
 * Zwei Arten von Gruppen:
 *   - Gruppen, die sich von selbst ergeben (`AUTO_GRUPPEN`): „Dieses Semester“,
 *     „Interessenten“, „Dozenten“ … Sie folgen Status, Teilnahme und Rolle und
 *     stehen nirgends gespeichert — so pflegt sie niemand, und sie veralten nicht.
 *   - Eigene Gruppen („Chor“, „Abschlussfeier“), denen man Personen zuordnet.
 *
 * Dazu die Regeln der Auswahlliste (suchen, filtern, ankreuzen), die beim Bilden
 * einer Gruppe und bei den Empfängern einer Infomail dieselben sind. Ohne
 * Datenbank, damit `scripts/pruefe-gruppen.ts` sie prüft; der Browser rechnet
 * damit beim Tippen, der Server beim Senden.
 *
 * Bewusst nicht dabei: ein Filter nach Gemeinde. Die Zugehörigkeit ist eine
 * Angabe nach Art. 9 DSGVO; Verteiler danach zu bilden, bräuchte eine eigene
 * Einwilligung.
 */

import { STATUS } from "@/lib/constants";

export type AuswahlPerson = {
  id: string;
  vorname: string;
  nachname: string;
  email: string;
  ort: string | null;
  status: { code: string; bezeichnung: string };
  /** `istAktiv` des Status: Angenommen oder Aktiv. */
  aktiv: boolean;
  /**
   * In welchen Semestern die Person auf der Teilnehmerliste steht — dieselbe Regel
   * wie dort: Wer sich abgemeldet oder die Ausbildung abgebrochen hat, zählt im
   * laufenden und im nächsten Semester nicht. Frühere Semester bleiben stehen.
   */
  teilnahmen: { semesterId: string; form: "SCHUELER" | "HOERER" }[];
  dozent: boolean;
  /** Schulleitung, Verwaltung oder Administration. */
  mitarbeiter: boolean;
  /** Interessent, dessen letzte Anmeldung abgelehnt wurde. */
  abgelehnt: boolean;
  /** Will keine Infomails mehr (`infomailAbbestelltAm`). Ob das wirkt, sagt `bekommtInfomails`. */
  abbestellt: boolean;
};

export type AuswahlSemester = {
  id: string;
  bezeichnung: string;
  laeuft: boolean;
  /** Das nächste nach dem laufenden. */
  naechstes: boolean;
  kurse: { id: string; titel: string }[];
};

export type AuswahlGruppe = {
  /** „semester“, „dozenten“ … oder die Id einer eigenen Gruppe. */
  schluessel: string;
  name: string;
  beschreibung: string;
  eigene: boolean;
  personIds: string[];
};

export type AuswahlDaten = { personen: AuswahlPerson[]; semester: AuswahlSemester[]; gruppen: AuswahlGruppe[] };

// ---------------------------------------------------------------------------
// Gruppen, die sich von selbst ergeben
// ---------------------------------------------------------------------------

type AutoGruppe = {
  schluessel: string;
  name: string;
  beschreibung: string;
  gehoertDazu: (p: AuswahlPerson, s: { laufendes: string | null; naechstes: string | null }) => boolean;
};

const nimmtTeil = (p: AuswahlPerson, semesterId: string | null, form?: "SCHUELER" | "HOERER") =>
  semesterId !== null && p.teilnahmen.some((t) => t.semesterId === semesterId && (!form || t.form === form));

export const AUTO_GRUPPEN: readonly AutoGruppe[] = [
  {
    schluessel: "semester",
    name: "Dieses Semester",
    beschreibung: "Alle Schüler und Hörer im laufenden Semester",
    gehoertDazu: (p, s) => nimmtTeil(p, s.laufendes),
  },
  {
    schluessel: "schueler",
    name: "Schüler",
    beschreibung: "Im laufenden Semester, mit Prüfung und Zeugnis",
    gehoertDazu: (p, s) => nimmtTeil(p, s.laufendes, "SCHUELER"),
  },
  {
    schluessel: "hoerer",
    name: "Hörer",
    beschreibung: "Im laufenden Semester, ohne Prüfung",
    gehoertDazu: (p, s) => nimmtTeil(p, s.laufendes, "HOERER"),
  },
  {
    schluessel: "naechstes",
    name: "Nächstes Semester",
    beschreibung: "Wer für das nächste Semester schon eingetragen ist",
    gehoertDazu: (p, s) => nimmtTeil(p, s.naechstes),
  },
  {
    schluessel: "interessenten",
    name: "Interessenten",
    beschreibung: "Angemeldet, noch nicht aufgenommen. Abgelehnte sind nicht dabei.",
    gehoertDazu: (p) => p.status.code === STATUS.INTERESSENT && !p.abgelehnt,
  },
  {
    schluessel: "dozenten",
    name: "Dozenten",
    beschreibung: "Alle mit der Rolle Dozent oder Gastdozent",
    gehoertDazu: (p) => p.dozent,
  },
  {
    schluessel: "absolventen",
    name: "Absolventen",
    beschreibung: "Wer die Ausbildung abgeschlossen hat",
    gehoertDazu: (p) => p.status.code === STATUS.ABSOLVENT,
  },
];

/** Die berechneten Gruppen; leere fehlen nur dort, wo es gar kein nächstes Semester gibt. */
export function berechneAutoGruppen(personen: readonly AuswahlPerson[], semester: readonly AuswahlSemester[]): AuswahlGruppe[] {
  const s = {
    laufendes: semester.find((x) => x.laeuft)?.id ?? null,
    naechstes: semester.find((x) => x.naechstes)?.id ?? null,
  };
  return AUTO_GRUPPEN.filter((g) => g.schluessel !== "naechstes" || s.naechstes !== null).map((g) => ({
    schluessel: g.schluessel,
    name: g.name,
    beschreibung: g.beschreibung,
    eigene: false,
    personIds: personen.filter((p) => g.gehoertDazu(p, s)).map((p) => p.id),
  }));
}

// ---------------------------------------------------------------------------
// Infomails: wer bekommt sie, wer kann sie abbestellen?
// ---------------------------------------------------------------------------

/**
 * Gehört die Person gerade zur Schule? Dann sind Infomails Teil des Unterrichts
 * („Der Abend am Dienstag fällt aus“) und lassen sich nicht abbestellen. Alle
 * anderen — Interessenten, Absolventen, Abgebrochene — bekommen in jeder
 * Infomail einen Link zum Abbestellen (Widerspruch nach Art. 21 DSGVO).
 */
export function gehoertDazu(p: Pick<AuswahlPerson, "aktiv" | "status" | "dozent" | "mitarbeiter">): boolean {
  return p.aktiv || p.dozent || p.mitarbeiter || p.status.code === STATUS.BEURLAUBT;
}

export function bekommtInfomails(p: AuswahlPerson): boolean {
  return !p.abbestellt || gehoertDazu(p);
}

// ---------------------------------------------------------------------------
// Suchen und filtern
// ---------------------------------------------------------------------------

export type AuswahlFilter = {
  suche: string;
  /** Semester-Id; ein Kurs führt auf sein Semester, denn alle Teilnehmer besuchen alle Kurse des Semesters. */
  semesterId: string;
  form: "" | "SCHUELER" | "HOERER";
  status: string;
};

export const FILTER_LEER: AuswahlFilter = { suche: "", semesterId: "", form: "", status: "" };

/** „Müller“, „Muller“ und „MÜLLER“ sind dasselbe — wer sucht, tippt selten genau. */
export function suchform(text: string): string {
  return text
    .toLowerCase()
    .replace(/ß/g, "ss")
    .normalize("NFD")
    .replace(/\p{M}/gu, "");
}

export function filterePersonen(personen: readonly AuswahlPerson[], filter: AuswahlFilter): AuswahlPerson[] {
  const worte = suchform(filter.suche).split(/[\s,]+/).filter(Boolean);
  return personen.filter((p) => {
    if (filter.status && p.status.code !== filter.status) return false;
    if (filter.semesterId || filter.form) {
      const passt = p.teilnahmen.some(
        (t) => (!filter.semesterId || t.semesterId === filter.semesterId) && (!filter.form || t.form === filter.form),
      );
      if (!passt) return false;
    }
    if (worte.length === 0) return true;
    const heuhaufen = suchform([p.vorname, p.nachname, p.email, p.ort ?? ""].join(" "));
    return worte.every((wort) => heuhaufen.includes(wort));
  });
}

/** Was hinter dem Namen steht, damit man die richtige Person erwischt: „Schüler“, „Dozent · Verwaltung“, „abgelehnt“. */
export function kurzInfo(p: AuswahlPerson, laufendesSemester: string | null): string {
  const form = p.teilnahmen.find((t) => t.semesterId === laufendesSemester)?.form;
  const teile = [
    form === "SCHUELER" ? "Schüler" : form === "HOERER" ? "Hörer" : null,
    p.dozent ? "Dozent" : null,
    p.mitarbeiter ? "Verwaltung" : null,
  ].filter(Boolean);
  if (teile.length > 0) return teile.join(" · ");
  return p.abgelehnt && p.status.code === STATUS.INTERESSENT ? "Anmeldung abgelehnt" : p.status.bezeichnung;
}

// ---------------------------------------------------------------------------
// Ankreuzen
// ---------------------------------------------------------------------------

export type Haken = "keine" | "teil" | "alle";

/** Der Stand eines Kästchens, das für mehrere Personen steht (Gruppe oder „alle angezeigten“). */
export function hakenFuer(ids: readonly string[], gewaehlt: ReadonlySet<string>): Haken {
  const drin = ids.filter((id) => gewaehlt.has(id)).length;
  return drin === 0 ? "keine" : drin === ids.length ? "alle" : "teil";
}

/** Klick auf ein solches Kästchen: Fehlt jemand, kommen alle dazu; sind alle drin, gehen alle raus. */
export function schalteUm(ids: readonly string[], gewaehlt: ReadonlySet<string>): Set<string> {
  const neu = new Set(gewaehlt);
  const alleDrin = hakenFuer(ids, gewaehlt) === "alle";
  for (const id of ids) {
    if (alleDrin) neu.delete(id);
    else neu.add(id);
  }
  return neu;
}

/** Womit die Auswahl beginnt: der Teil hinter `?an=` in der Adresse. */
export function vorauswahl(an: string | undefined, daten: AuswahlDaten): string[] {
  if (!an) return [];
  const [art, id] = an.includes(":") ? [an.slice(0, an.indexOf(":")), an.slice(an.indexOf(":") + 1)] : ["gruppe", an];
  if (art === "person") return daten.personen.some((p) => p.id === id) ? [id] : [];
  if (art === "semester") {
    return daten.personen.filter((p) => nimmtTeil(p, id)).map((p) => p.id);
  }
  return daten.gruppen.find((g) => g.schluessel === id)?.personIds ?? [];
}

const HOECHSTENS_NAMEN = 3;

/**
 * Die Auswahl als Satzteil: „Dieses Semester, Dozenten und 2 weitere“. Genannt
 * werden nur Gruppen, die ganz dabei sind — sonst läse sich „Dieses Semester“ in
 * der Liste, obwohl jemand fehlt. Namen einzelner Personen stehen nie darin.
 */
export function beschreibeAuswahl(gewaehlt: ReadonlySet<string>, gruppen: readonly AuswahlGruppe[]): string {
  const personen = (n: number) => (n === 1 ? "1 Person" : `${n} Personen`);
  const offen = new Set(gewaehlt);
  const namen: string[] = [];
  const ganzDabei = gruppen
    .filter((g) => g.personIds.length > 0 && hakenFuer(g.personIds, gewaehlt) === "alle")
    .sort((a, b) => b.personIds.length - a.personIds.length || Number(a.eigene) - Number(b.eigene));
  for (const g of ganzDabei) {
    // Eine Gruppe, die nichts mehr beiträgt („Schüler“ neben „Dieses Semester“), nennt niemand.
    if (namen.length === HOECHSTENS_NAMEN || !g.personIds.some((id) => offen.has(id))) continue;
    namen.push(g.name);
    g.personIds.forEach((id) => offen.delete(id));
  }
  if (namen.length === 0) return personen(gewaehlt.size);
  return offen.size === 0 ? namen.join(", ") : `${namen.join(", ")} und ${offen.size === 1 ? "1 weitere Person" : `${offen.size} weitere`}`;
}

// ---------------------------------------------------------------------------
// Eigene Gruppen
// ---------------------------------------------------------------------------

export const GRUPPENNAME_MAX = 60;
export const GRUPPENBESCHREIBUNG_MAX = 200;
/** Mehr Personen auf einmal kommen hier nicht vor; die Grenze hält eine kaputte Anfrage klein. */
export const PERSONEN_MAX = 1000;

export type GruppenFehler = { name?: string; beschreibung?: string };

export function pruefeGruppe(eingabe: { name: string; beschreibung: string }): {
  werte: { name: string; beschreibung: string | null };
  fehler: GruppenFehler;
} {
  const name = eingabe.name.replace(/\s+/g, " ").trim();
  const beschreibung = eingabe.beschreibung.replace(/\s+/g, " ").trim();
  const fehler: GruppenFehler = {};
  if (!name) fehler.name = "Bitte einen Namen eingeben, etwa „Chor“ oder „Abschlussfeier 2027“.";
  else if (name.length > GRUPPENNAME_MAX) fehler.name = `Bitte auf ${GRUPPENNAME_MAX} Zeichen kürzen (jetzt ${name.length}).`;
  else if (AUTO_GRUPPEN.some((g) => suchform(g.name) === suchform(name))) {
    fehler.name = `„${name}“ gibt es schon: Diese Gruppe ergibt sich von selbst.`;
  }
  if (beschreibung.length > GRUPPENBESCHREIBUNG_MAX) {
    fehler.beschreibung = `Bitte auf ${GRUPPENBESCHREIBUNG_MAX} Zeichen kürzen (jetzt ${beschreibung.length}).`;
  }
  return { werte: { name, beschreibung: beschreibung || null }, fehler };
}
