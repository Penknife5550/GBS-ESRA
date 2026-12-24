/**
 * GBS Campus — „Klarer Weg“: wo steht ein Vorgang, und wer macht was als Nächstes?
 *
 * Übernommen aus dem CREDO HR-Portal: Jeder Vorgang (Anmeldung, Ausbildung,
 * Semester, Zeugnisse, Honorar, Formular, Mailversand) hat eine Reihe von
 * Schritten und höchstens EINEN Satz „Jetzt dran“ — mit dem, bei dem er liegt,
 * und dem Weg dorthin. Je Vorgang ein Adapter, ohne Datenbank und ohne Uhr
 * (`jetzt` kommt vom Aufrufer), damit `scripts/pruefe-klarer-weg.ts` die Regeln
 * prüft. Gezeichnet wird in `src/components/ui/prozessleiste.tsx`.
 *
 * Zwei Regeln für alle Adapter:
 *   - Liegt der nächste Schritt beim Betrachter, heißt es „Sie“ und es gibt ein
 *     Ziel. Liegt er bei jemand anderem, steht dort dessen Rolle und kein Knopf.
 *   - Ist gerade nichts zu tun, sagt der Kasten das — und wann es weitergeht.
 *     Leer bleibt er nie.
 */

import { datum, tagLang } from "@/lib/datum";
import { genehmigungsSperre } from "@/lib/fahrtkosten";
import { abendText, anzahl, kalendertag, kalendertageZwischen, namensListe, tagMonat, wartetSeit, type AbendStand } from "@/lib/heute";
import { verschicktText } from "@/lib/infomail";
import { semesterHatBegonnen } from "@/lib/semester";

export type SchrittStatus = "erledigt" | "aktiv" | "kommend" | "uebersprungen";

export type ProzessSchritt = {
  schluessel: string;
  /** Kurz, ein bis zwei Wörter: „Entscheidung“. */
  titel: string;
  status: SchrittStatus;
  /** Eine Zeile darunter: wer, wann oder wie weit („Schulleitung“, „12.09.2026“, „7 von 10“). */
  zusatz?: string;
};

export type JetztDran = {
  /** Was als Nächstes geschieht, ein Satz ohne Punkt am Ende. */
  satz: string;
  /** Bei wem es liegt: „Sie“, „Schulleitung“, „Teilnehmer“ … */
  bei: string;
  /** Zusammenhang in einem Satz: was dann passiert oder warum es wichtig ist. */
  unterzeile?: string;
  /** Frist oder Wartezeit: „wartet seit 3 Tagen“. */
  frist?: string;
  dringlichkeit?: "critical" | "wait";
  /** Wohin der eine Knopf führt. Fehlt, wenn der Betrachter hier nichts tun kann. */
  ziel?: { text: string; href: string };
};

export type ProzessStand = {
  schritte: ProzessSchritt[];
  /** null nur, wenn der Vorgang zu Ende ist (dann `ende`). */
  jetztDran: JetztDran | null;
  ende?: { art: "abgeschlossen" | "abgebrochen"; wort: string; satz?: string };
};

/** Wer hier handelt: „Sie“, wenn der Betrachter darf, sonst die zuständige Rolle. */
export function zustaendig(darf: boolean, rolle: string): string {
  return darf ? "Sie" : rolle;
}

/** „Schritt 2 von 4 · Entscheidung“ — die Kurzform am Handy. Am Ende das Wort des Endes. */
export function schrittKurzform(stand: ProzessStand): string {
  const i = stand.schritte.findIndex((s) => s.status === "aktiv");
  if (i >= 0) return `Schritt ${i + 1} von ${stand.schritte.length} · ${stand.schritte[i].titel}`;
  return stand.ende?.wort ?? "";
}

/**
 * Baut die Reihe aus „der wievielte Schritt läuft“: davor erledigt, danach
 * kommend. `aktiv` hinter dem letzten Schritt heißt: alles erledigt.
 */
function reihe(schritte: Omit<ProzessSchritt, "status">[], aktiv: number): ProzessSchritt[] {
  return schritte.map((s, i) => ({ ...s, status: i < aktiv ? "erledigt" : i === aktiv ? "aktiv" : "kommend" }));
}

// ---------------------------------------------------------------------------
// Anmeldung: Eingang → Entscheidung → Zusage → Semesterbeginn
// ---------------------------------------------------------------------------

export function anmeldungsWeg(e: {
  status: "EINGEREICHT" | "ANGENOMMEN" | "ABGELEHNT";
  eingereichtAm: Date | null;
  entschiedenAm: Date | null;
  /** Hat die Anmeldung noch eine Akte? Ohne sie lässt sich nicht entscheiden. */
  mitAkte: boolean;
  /** Personenstatus der Akte, etwa „ANGENOMMEN“ oder „AKTIV“. */
  personStatus: string | null;
  /**
   * Vor der Entscheidung das Semester der Anmeldung, danach das, in dem die Person
   * wirklich steht (ihre zählende Teilnahme) — die Aufnahme trägt sie ersatzweise
   * ins laufende ein, und das steht nicht an der Anmeldung.
   */
  semester: { bezeichnung: string; start: Date } | null;
  darfEntscheiden: boolean;
  /** SEMESTER_VERWALTEN — zuordnen darf auch die Verwaltung. */
  darfZuordnen: boolean;
  /** Geht mit der Aufnahme eine Mail raus? (Einstellungen → E-Mails) */
  zusageMail: boolean;
  /** Was mit der Absage-Mail geschah; `null`, wenn keine rausging. Zählt nur nach einer Ablehnung. */
  absageMail: "GESENDET" | "FEHLER" | null;
  jetzt: Date;
}): ProzessStand {
  const schritte = [
    { schluessel: "eingang", titel: "Eingang", zusatz: e.eingereichtAm ? datum(e.eingereichtAm) : undefined },
    { schluessel: "entscheidung", titel: "Entscheidung", zusatz: e.entschiedenAm ? datum(e.entschiedenAm) : "Schulleitung" },
    { schluessel: "zusage", titel: "Zusage", zusatz: e.zusageMail ? "per E-Mail" : "persönlich" },
    { schluessel: "beginn", titel: "Beginn", zusatz: e.semester ? kalendertag(e.semester.start, true) : undefined },
  ];

  if (e.status === "EINGEREICHT") {
    // Kalendertage wie in „wartet seit 7 Tagen“ — sonst stünde da „7 Tage“ und noch kein „Offen“.
    const tage = e.eingereichtAm ? kalendertageZwischen(e.eingereichtAm, e.jetzt) : 0;
    const wartet = e.eingereichtAm ? wartetSeit(e.eingereichtAm, e.jetzt) : null;
    return {
      schritte: reihe(schritte, 1),
      jetztDran: e.mitAkte
        ? {
            satz: "Anmeldung lesen und über die Aufnahme entscheiden",
            bei: zustaendig(e.darfEntscheiden, "Schulleitung"),
            unterzeile: e.zusageMail
              ? "Mit der Aufnahme geht die Zusage sofort per E-Mail raus."
              : "Die Zusage per E-Mail ist ausgeschaltet — nach der Aufnahme bitte persönlich Bescheid geben.",
            frist: wartet ? wartet[0].toUpperCase() + wartet.slice(1) : undefined,
            dringlichkeit: tage >= 7 ? "wait" : undefined,
          }
        : {
            satz: "Zu dieser Anmeldung gibt es keine Akte mehr — sie lässt sich nicht entscheiden",
            bei: "Niemand",
          },
    };
  }

  if (e.status === "ABGELEHNT") {
    const reihen = reihe(schritte, 2);
    return {
      schritte: reihen.map((s, i) => (i >= 2 ? { ...s, status: "uebersprungen", zusatz: undefined } : s)),
      jetztDran: null,
      ende: {
        art: "abgebrochen",
        wort: "Abgelehnt",
        satz:
          e.absageMail === "GESENDET"
            ? "Die Absage ist per E-Mail rausgegangen."
            : e.absageMail === "FEHLER"
              ? "Die Absage per E-Mail konnte nicht zugestellt werden — bitte persönlich Bescheid geben."
              : "Es ging keine Absage per E-Mail raus — falls noch nicht geschehen, bitte persönlich Bescheid geben.",
      },
    };
  }

  if (e.personStatus === "ANGENOMMEN") {
    return {
      schritte: reihe(schritte, 3),
      jetztDran: e.semester
        ? {
            satz: semesterHatBegonnen(e.semester.start, e.jetzt)
              ? "Nichts zu tun — der Unterricht läuft bereits"
              : `Nichts zu tun — der Unterricht beginnt am ${kalendertag(e.semester.start, true)}`,
            bei: "Niemand",
            unterzeile: semesterHatBegonnen(e.semester.start, e.jetzt)
              ? `Im ${e.semester.bezeichnung} eingetragen. Der Status wechselt innerhalb einer Stunde von selbst auf „Aktiv“.`
              : `Im ${e.semester.bezeichnung} eingetragen. Der Status wechselt dann von selbst auf „Aktiv“.`,
          }
        : {
            satz: "Einem Semester zuordnen",
            bei: zustaendig(e.darfZuordnen, "Schulleitung"),
            unterzeile: "Ohne Semester steht die Person auf keiner Teilnehmerliste.",
            dringlichkeit: "wait",
            ziel: e.darfZuordnen ? { text: "Zur Teilnehmerliste", href: "/verwaltung/teilnehmer" } : undefined,
          },
    };
  }
  return {
    schritte: reihe(schritte, 4),
    jetztDran: null,
    ende: { art: "abgeschlossen", wort: "Aufgenommen", satz: "Alles Weitere steht in der Akte." },
  };
}

// ---------------------------------------------------------------------------
// Ausbildung einer Person: Anmeldung → Aufnahme → Ausbildung → Abschluss
// ---------------------------------------------------------------------------

export function ausbildungsWeg(e: {
  statusCode: string;
  statusName: string;
  istTerminal: boolean;
  offeneAnmeldungId: string | null;
  /**
   * Das laufende Semester und ob die Person darin mitzählt; `abgemeldet`, wenn sie
   * dort eine abgemeldete Teilnahme hat (abgesagt oder keine Rückmeldung).
   */
  laufend: { bezeichnung: string; start: Date; dabei: boolean; abgemeldet: boolean; lehrjahr: number | null } | null;
  /** Die nächste zählende Teilnahme in einem Semester, das noch nicht begonnen hat. */
  spaeter: { bezeichnung: string; start: Date } | null;
  /** „Darf nur noch einmal fehlen …“, wenn die Anwesenheit knapp ist. */
  gefaehrdung: string | null;
  /** Fächer ohne Note, sobald der letzte Abend vorbei ist; sonst 0. */
  notenOffen: number;
  darf: { anmeldung: boolean; status: boolean; semester: boolean; noten: boolean };
  jetzt: Date;
}): ProzessStand {
  const lehrjahr = e.laufend?.dabei && e.laufend.lehrjahr ? `Lehrjahr ${e.laufend.lehrjahr}` : undefined;
  const schritte = [
    { schluessel: "anmeldung", titel: "Anmeldung" },
    { schluessel: "aufnahme", titel: "Aufnahme" },
    { schluessel: "ausbildung", titel: "Ausbildung", zusatz: lehrjahr },
    { schluessel: "abschluss", titel: "Abschluss" },
  ];

  if (e.statusCode === "ABSOLVENT") {
    return { schritte: reihe(schritte, 4), jetztDran: null, ende: { art: "abgeschlossen", wort: "Ausbildung abgeschlossen" } };
  }
  if (e.istTerminal) {
    return {
      schritte: reihe(schritte, 2).map((s, i) => (i >= 2 ? { ...s, status: "uebersprungen" } : s)),
      jetztDran: null,
      ende: { art: "abgebrochen", wort: e.statusName },
    };
  }
  if (e.offeneAnmeldungId) {
    return {
      schritte: reihe(schritte, 1),
      jetztDran: {
        satz: "Über die Anmeldung entscheiden",
        bei: zustaendig(e.darf.status, "Schulleitung"),
        unterzeile: "Bis dahin steht die Person in keinem Semester.",
        ziel: e.darf.anmeldung ? { text: "Anmeldung öffnen", href: `/verwaltung/anmeldungen/${e.offeneAnmeldungId}` } : undefined,
      },
    };
  }
  if (e.statusCode === "INTERESSENT") {
    return {
      schritte: reihe(schritte, 0),
      // Interessent wird man nur durch eine Anmeldung. Ist keine offen, wurde sie
      // abgelehnt — das sagt nur, wer Anmeldungen lesen darf.
      jetztDran: e.darf.anmeldung
        ? {
            satz: "Keine offene Anmeldung — hier ist nichts zu tun",
            bei: "Niemand",
            unterzeile: "Die letzte Anmeldung wurde nicht angenommen.",
          }
        : { satz: "Über die Anmeldung entscheidet die Schulleitung", bei: "Schulleitung" },
    };
  }
  if (e.statusCode === "BEURLAUBT") {
    return {
      schritte: reihe(schritte, 2),
      jetztDran: {
        satz: "Beurlaubt — bei der Rückkehr den Status wieder auf „Aktiv“ setzen",
        bei: zustaendig(e.darf.status, "Schulleitung"),
        unterzeile: "Im Menü „…“ oben rechts unter „Status ändern …“.",
      },
    };
  }
  if (!e.laufend?.dabei && e.spaeter) {
    return {
      schritte: reihe(schritte, 2),
      jetztDran: {
        satz: `Nichts zu tun — der Unterricht beginnt am ${kalendertag(e.spaeter.start, true)}`,
        bei: "Niemand",
        unterzeile: `Im ${e.spaeter.bezeichnung} eingetragen.`,
      },
    };
  }
  if (e.laufend?.abgemeldet) {
    return {
      schritte: reihe(schritte, 2),
      jetztDran: {
        satz: `Für das ${e.laufend.bezeichnung} abgemeldet`,
        bei: "Niemand",
        unterzeile: "Macht die Person doch mit, wird sie auf der Seite „Semesterüberleitung“ wieder aufgenommen.",
      },
    };
  }
  if (e.laufend && !e.laufend.dabei) {
    return {
      schritte: reihe(schritte, 2),
      jetztDran: {
        satz: `Nicht im ${e.laufend.bezeichnung} eingeschrieben`,
        bei: zustaendig(e.darf.semester, "Schulleitung"),
        unterzeile: "Wer mitmacht, wird auf der Teilnehmerliste ins laufende Semester übernommen.",
        dringlichkeit: "wait",
        ziel: e.darf.semester ? { text: "Zur Teilnehmerliste", href: "/verwaltung/teilnehmer" } : undefined,
      },
    };
  }
  if (e.laufend && !semesterHatBegonnen(e.laufend.start, e.jetzt)) {
    return {
      schritte: reihe(schritte, 2),
      jetztDran: {
        satz: `Nichts zu tun — der Unterricht beginnt am ${kalendertag(e.laufend.start, true)}`,
        bei: "Niemand",
        unterzeile: `Im ${e.laufend.bezeichnung} eingetragen.`,
      },
    };
  }
  if (e.gefaehrdung) {
    return {
      schritte: reihe(schritte, 2),
      jetztDran: {
        satz: "Die Anwesenheit ansprechen",
        bei: zustaendig(e.darf.status, "Schulleitung"),
        unterzeile: `${e.gefaehrdung}.`,
        dringlichkeit: "critical",
      },
    };
  }
  if (e.notenOffen > 0) {
    return {
      schritte: reihe(schritte, 2),
      jetztDran: {
        satz: `${anzahl(e.notenOffen, "Note fehlt", "Noten fehlen")} noch für das Zeugnis`,
        bei: zustaendig(e.darf.noten, "Dozent"),
        dringlichkeit: "wait",
      },
    };
  }
  return {
    schritte: reihe(schritte, 2),
    jetztDran: {
      satz: e.laufend ? `Nimmt am ${e.laufend.bezeichnung} teil` : "Wartet auf den Beginn des nächsten Semesters",
      bei: "Teilnehmer",
      unterzeile: "Für Sie ist hier gerade nichts zu tun.",
    },
  };
}

// ---------------------------------------------------------------------------
// Semester: Stundenplan → Teilnehmer → Unterricht → Noten → Zeugnisse
// ---------------------------------------------------------------------------

export type SemesterLage = {
  id: string;
  bezeichnung: string;
  start: Date;
  istAktuell: boolean;
  begonnen: boolean;
  vorbei: boolean;
  abende: AbendStand;
  /** Kommende Einheiten ohne Dozent. */
  ohneDozent: number;
  teilnehmer: number;
  /** Einladung aus dem Vorsemester: eingeladen und noch ohne Antwort. */
  eingeladen: number;
  ohneAntwort: number;
  /** Vergangene Einheiten ohne vollständige Anwesenheit. */
  anwesenheitOffen: number;
  schueler: number;
  /** Schüler, denen noch mindestens eine Note fehlt. */
  schuelerOhneNoten: number;
  /** Personen, die noch kein Zeugnis bzw. keine Bescheinigung haben. */
  zeugnisseOffen: number;
  /** Nur am laufenden Semester: das nächste, das noch nicht vorbei ist. */
  folge: SemesterNachfolger | null;
  /**
   * Dieses Semester hat begonnen, gilt aber noch nicht als laufendes: Name des
   * bisherigen, `""`, wenn zurzeit keines läuft, sonst `null`.
   */
  loestAb: string | null;
};

export type SemesterNachfolger = { id: string; bezeichnung: string; start: Date; begonnen: boolean };

/**
 * Das laufende Semester wechselt nicht von selbst — jemand muss es umstellen.
 * Bis dahin zeigt die Teilnehmerliste die Leute des alten Semesters.
 */
export function semesterWechsel(e: { bisher: string; neu: SemesterNachfolger }): JetztDran {
  return {
    satz: `${e.neu.bezeichnung} als laufendes Semester setzen`,
    bei: "Sie",
    unterzeile:
      `Es hat am ${kalendertag(e.neu.start, true)} begonnen. Teilnehmerliste und „Heute“ zeigen aber noch das ${e.bisher}. ` +
      "Was dort noch offen ist, bleibt über die Semesterwahl erreichbar.",
    dringlichkeit: "critical",
    ziel: { text: "Semester umstellen", href: `/verwaltung/semester?id=${e.neu.id}` },
  };
}

export function semesterWeg(s: SemesterLage, darf: { noten: boolean }): ProzessStand {
  const unterrichtFertig = s.abende.gesamt > 0 && s.abende.gehalten >= s.abende.gesamt;
  const q = `?semester=${s.id}`;
  const schritte = [
    {
      schluessel: "stundenplan",
      titel: "Stundenplan",
      zusatz: s.abende.gesamt > 0 ? anzahl(s.abende.gesamt, "Abend", "Abende") : undefined,
    },
    { schluessel: "teilnehmer", titel: "Teilnehmer", zusatz: s.teilnehmer > 0 ? `${s.teilnehmer} dabei` : undefined },
    {
      schluessel: "unterricht",
      titel: "Unterricht",
      zusatz: s.abende.gehalten > 0 ? `${s.abende.gehalten} von ${s.abende.gesamt}` : `ab ${kalendertag(s.start, false)}`,
    },
    {
      schluessel: "noten",
      titel: "Noten",
      // Vor dem ersten Abend fehlt keine Note, weil es noch keine Fächer gibt — das ist kein Fortschritt.
      zusatz: s.abende.gehalten > 0 && s.schueler > 0 && s.schuelerOhneNoten < s.schueler ? `${s.schueler - s.schuelerOhneNoten} von ${s.schueler}` : undefined,
    },
    { schluessel: "zeugnisse", titel: "Zeugnisse" },
  ];
  const stand = (aktiv: number, jetztDran: JetztDran): ProzessStand => ({ schritte: reihe(schritte, aktiv), jetztDran });

  if (s.abende.gesamt === 0 && s.vorbei) {
    return {
      schritte: reihe(schritte, 0).map((x) => ({ ...x, status: "uebersprungen", zusatz: undefined })),
      jetztDran: null,
      ende: { art: "abgeschlossen", wort: "Vorbei", satz: "Für dieses Semester ist kein Stundenplan erfasst." },
    };
  }
  if (s.loestAb !== null) {
    return stand(s.abende.gesamt === 0 ? 0 : s.teilnehmer === 0 ? 1 : 2, {
      satz: "Als laufendes Semester setzen",
      bei: "Sie",
      unterzeile:
        `Es hat am ${kalendertag(s.start, true)} begonnen, ` +
        (s.loestAb ? `als laufend gilt aber noch das ${s.loestAb}.` : "als laufend gilt aber noch keines.") +
        " Danach richten sich Teilnehmerliste, „Heute“ und die Zuordnung neuer Anmeldungen.",
      dringlichkeit: "critical",
      ziel: { text: "Semester umstellen", href: `/verwaltung/semester?id=${s.id}` },
    });
  }
  if (s.abende.gesamt === 0) {
    return stand(0, {
      satz: "Den Stundenplan anlegen",
      bei: "Sie",
      unterzeile: "Ohne Abende sehen Dozenten und Teilnehmer noch keine Termine.",
      dringlichkeit: s.begonnen && !s.vorbei ? "critical" : undefined,
      ziel: { text: "Stundenplan öffnen", href: `/verwaltung/stundenplan${q}` },
    });
  }
  if (s.ohneDozent > 0) {
    return stand(s.begonnen ? 2 : 0, {
      satz: `${anzahl(s.ohneDozent, "Einheit hat", "Einheiten haben")} noch keinen Dozenten`,
      bei: "Sie",
      unterzeile: "Erst mit einem Dozenten steht der Abend bei ihm unter „Mein Unterricht“.",
      dringlichkeit: "wait",
      ziel: { text: "Dozenten eintragen", href: `/verwaltung/stundenplan${q}` },
    });
  }
  if (!s.begonnen) {
    if (s.eingeladen > 0 && s.ohneAntwort > 0) {
      return stand(1, {
        satz: `${s.ohneAntwort} von ${s.eingeladen} haben noch nicht geantwortet`,
        bei: "Teilnehmer",
        unterzeile: `Sie werden von selbst erinnert. Beginn ist am ${kalendertag(s.start, true)}.`,
        ziel: { text: "Rückmeldungen ansehen", href: "/verwaltung/semesterueberleitung" },
      });
    }
    if (s.teilnehmer === 0) {
      return stand(1, {
        satz: "Den Jahrgang ins Semester einladen",
        bei: "Sie",
        unterzeile: "Jeder bekommt eine Mail mit „Ich bin dabei“ oder „Ich bin raus“.",
        ziel: { text: "Einladung vorbereiten", href: "/verwaltung/semesterueberleitung" },
      });
    }
    return stand(2, {
      satz: `Alles vorbereitet — der Unterricht beginnt am ${kalendertag(s.start, true)}`,
      bei: "Niemand",
      unterzeile: "Bis dahin ist hier nichts zu tun.",
    });
  }
  if (s.anwesenheitOffen > 0) {
    return stand(2, {
      satz: `Anwesenheit fehlt noch für ${anzahl(s.anwesenheitOffen, "Einheit", "Einheiten")}`,
      bei: "Dozent",
      unterzeile: "Dozenten erfassen sie unter „Unterricht“; im Stundenplan können Sie es auch selbst nachtragen.",
      dringlichkeit: "wait",
      ziel: { text: "Stundenplan öffnen", href: `/verwaltung/stundenplan${q}` },
    });
  }
  if (!unterrichtFertig) {
    return stand(2, {
      satz: `Der Unterricht läuft — ${abendText(s.abende)}`,
      bei: "Dozent",
      unterzeile: s.abende.letzterAbend
        ? `Noten und Zeugnisse sind nach dem letzten Abend am ${tagMonat(s.abende.letzterAbend)} dran.`
        : undefined,
    });
  }
  if (s.schuelerOhneNoten > 0) {
    return stand(3, {
      satz: `Noten fehlen noch bei ${s.schuelerOhneNoten} von ${s.schueler} Schülern`,
      bei: zustaendig(darf.noten, "Schulleitung"),
      unterzeile: "Fächer ohne Note stehen sonst nicht im Zeugnis.",
      dringlichkeit: "wait",
      ziel: darf.noten ? { text: "Noten eintragen", href: `/verwaltung/noten${q}` } : undefined,
    });
  }
  if (s.zeugnisseOffen > 0) {
    return stand(4, {
      satz: `${anzahl(s.zeugnisseOffen, "Zeugnis", "Zeugnisse")} ausstellen`,
      bei: zustaendig(darf.noten, "Schulleitung"),
      unterzeile: "Der Unterricht ist vorbei, die Noten sind vollständig.",
      ziel: darf.noten ? { text: "Zu den Zeugnissen", href: `/verwaltung/zeugnisse${q}` } : undefined,
    });
  }
  return {
    schritte: reihe(schritte, 5),
    jetztDran: null,
    ende: { art: "abgeschlossen", wort: "Semester abgeschlossen", satz: s.istAktuell ? danach(s.folge) : undefined },
  };
}

/** Was nach dem laufenden Semester kommt — damit der Weg nicht mit einem Haken endet. */
function danach(folge: SemesterNachfolger | null): string {
  if (!folge) return "Ein nächstes Semester ist noch nicht angelegt.";
  if (folge.begonnen) return `${folge.bezeichnung} hat begonnen und muss noch als laufendes Semester gesetzt werden.`;
  return `Weiter geht es mit dem ${folge.bezeichnung} am ${kalendertag(folge.start, true)}. An dem Tag stellen Sie es unter „Semester“ als laufendes ein.`;
}

// ---------------------------------------------------------------------------
// Zeugnisse eines Semesters: Unterricht → Noten → Ausstellen → Archiv
// ---------------------------------------------------------------------------

export function zeugnisWeg(e: {
  semesterId: string;
  letzterAbend: Date | null;
  letzterAbendVorbei: boolean;
  schueler: number;
  vollstaendig: number;
  /** Dokumente, die jetzt ausgestellt werden könnten bzw. schon gültig vorliegen. */
  auszustellen: number;
  ausgestellt: number;
  /** Ausgestellt, aber noch nicht im DMS. */
  dmsOffen: number;
  dmsEingerichtet: boolean;
  /** Der Sammellauf ist gesperrt (Abschluss vor dem 6. Semester …). */
  sperre: string | null;
  /** Warum es nichts auszustellen gibt, etwa weil niemand einen Abend besucht hat. */
  nichtsMehr: string | null;
}): ProzessStand {
  const schritte = [
    {
      schluessel: "unterricht",
      titel: "Unterricht",
      zusatz: e.letzterAbend ? `${e.letzterAbendVorbei ? "beendet" : "bis"} ${tagMonat(e.letzterAbend)}` : undefined,
    },
    { schluessel: "noten", titel: "Noten", zusatz: e.schueler > 0 ? `${e.vollstaendig} von ${e.schueler} vollständig` : undefined },
    { schluessel: "ausstellen", titel: "Ausstellen", zusatz: e.ausgestellt > 0 ? `${e.ausgestellt} ausgestellt` : undefined },
    { schluessel: "archiv", titel: "Archiv", zusatz: "DMS" },
  ];
  const notenFehlen = e.vollstaendig < e.schueler;
  const stand = (aktiv: number, jetztDran: JetztDran): ProzessStand => ({ schritte: reihe(schritte, aktiv), jetztDran });
  const noten = { text: "Noten eintragen", href: `/verwaltung/noten?semester=${e.semesterId}` };

  if (e.sperre) return stand(e.letzterAbendVorbei ? 2 : 0, { satz: e.sperre.replace(/\.$/, ""), bei: "Niemand" });
  if (e.auszustellen > 0 && !e.letzterAbendVorbei && e.letzterAbend) {
    return stand(0, {
      satz: `Zeugnisse sind ab dem letzten Abend am ${tagMonat(e.letzterAbend)} dran`,
      bei: "Dozent",
      unterzeile: notenFehlen
        ? `Bis dahin fehlen noch Noten: ${e.vollstaendig} von ${e.schueler} Schülern sind vollständig bewertet.`
        : "Die Noten sind schon vollständig.",
      ziel: notenFehlen ? noten : undefined,
    });
  }
  if (e.auszustellen > 0 && notenFehlen) {
    return stand(1, {
      satz: `Noten eintragen — ${e.vollstaendig} von ${e.schueler} Schülern sind vollständig bewertet`,
      bei: "Sie",
      unterzeile: "Fächer ohne Note stehen sonst nicht im Zeugnis.",
      dringlichkeit: "wait",
      ziel: noten,
    });
  }
  if (e.auszustellen > 0) {
    return stand(2, {
      satz: `${anzahl(e.auszustellen, "Dokument", "Dokumente")} ausstellen — die Noten sind vollständig`,
      bei: "Sie",
      unterzeile: "„Alle ausstellen …“ zeigt vorher, was entsteht. Hörer bekommen eine Teilnahmebescheinigung.",
    });
  }
  if (e.dmsOffen > 0 && !e.dmsEingerichtet) {
    return stand(3, {
      satz: `Alles ausgestellt — ${anzahl(e.dmsOffen, "Dokument wartet", "Dokumente warten")} auf die DMS-Adresse`,
      bei: "Administrator",
      unterzeile: "Für die Schüler sind sie schon sichtbar. Ist die Adresse unter „Einstellungen“ eingetragen, lassen sie sich hier nachsenden.",
    });
  }
  if (e.dmsOffen > 0) {
    return stand(3, {
      satz: `${anzahl(e.dmsOffen, "Dokument liegt", "Dokumente liegen")} noch nicht im DMS`,
      bei: "Sie",
      unterzeile: "Direkt darunter lassen sie sich erneut senden.",
      dringlichkeit: "wait",
    });
  }
  if (e.ausgestellt > 0) {
    return { schritte: reihe(schritte, 4), jetztDran: null, ende: { art: "abgeschlossen", wort: "Alle Dokumente ausgestellt" } };
  }
  return stand(e.letzterAbendVorbei ? 2 : 0, { satz: (e.nichtsMehr ?? "Noch nichts auszustellen").replace(/\.$/, ""), bei: "Niemand" });
}

/** Noten eines Semesters: welches Fach noch fehlt, danach die Zeugnisse. */
export function notenJetzt(e: {
  faecher: readonly { name: string; schueler: number; bewertet: number }[];
  /** Zur Zeugnisseite; fehlt für Dozenten, die keine Zeugnisse ausstellen. */
  zeugnisse: string | null;
}): JetztDran {
  const mitSchuelern = e.faecher.filter((f) => f.schueler > 0);
  const offen = mitSchuelern.filter((f) => f.bewertet < f.schueler);
  if (mitSchuelern.length === 0) {
    return { satz: "Noch keine Schüler zu benoten", bei: "Niemand", unterzeile: "Hörer werden nicht benotet." };
  }
  if (offen.length > 0) {
    const namen = [...new Set(offen.map((f) => f.name))];
    return {
      satz: offen.length === mitSchuelern.length ? "Noten eintragen" : `Noten fehlen noch in ${anzahl(offen.length, "Fach", "Fächern")}`,
      bei: "Sie",
      unterzeile: `Offen: ${namensListe(namen)}. Ein Klick auf das Fach öffnet die Liste.`,
    };
  }
  return {
    satz: "Alle Noten sind eingetragen",
    bei: e.zeugnisse ? "Sie" : "Schulleitung",
    unterzeile: "Als Nächstes kommen die Zeugnisse.",
    ziel: e.zeugnisse ? { text: "Zu den Zeugnissen", href: e.zeugnisse } : undefined,
  };
}

// ---------------------------------------------------------------------------
// Honorar: Eingereicht → Genehmigung → An FiBu → Auszahlung
// ---------------------------------------------------------------------------

type HonorarStatus = "OFFEN" | "ZURUECKGEGEBEN" | "FREIGEGEBEN" | "AUSGEZAHLT";

type HonorarDaten = {
  status: HonorarStatus;
  eingereichtAm: Date;
  freigegebenAm: Date | null;
  ausgezahltAm: Date | null;
};

function honorarSchritte(e: HonorarDaten & { anFibu: boolean; genehmiger: string }) {
  return [
    { schluessel: "eingereicht", titel: "Eingereicht", zusatz: datum(e.eingereichtAm) },
    { schluessel: "genehmigung", titel: "Genehmigung", zusatz: e.freigegebenAm ? datum(e.freigegebenAm) : e.genehmiger },
    { schluessel: "fibu", titel: "An die Buchhaltung", zusatz: e.anFibu ? "gesendet" : undefined },
    { schluessel: "auszahlung", titel: "Auszahlung", zusatz: e.ausgezahltAm ? datum(e.ausgezahltAm) : "Buchhaltung" },
  ];
}

/** Eine Abrechnung aus Sicht der Schule. */
export function honorarWeg(
  e: HonorarDaten & {
    /** Der Zahlungsbeleg samt Anlagen ist bei der Finanzbuchhaltung. */
    anFibu: boolean;
    fibuEingerichtet: boolean;
    hatBankverbindung: boolean;
    /** Darf der Betrachter diese Abrechnung genehmigen (`genehmigungsSperre`)? */
    darfGenehmigen: boolean;
    /** Wer sie sonst genehmigt: „Schulleitung“, bei deren eigenem Honorar „Verwaltung“. */
    genehmiger: string;
    /** Darf der Betrachter den Beleg noch einmal senden? */
    darfNachsenden: boolean;
    /** Hat der Dozent selbst eingereicht, sonst die Verwaltung. */
    selbstEingereicht: boolean;
    darfAbrechnen: boolean;
    /** Akte des Dozenten, wenn der Betrachter sie öffnen darf. */
    akteHref: string | null;
  },
): ProzessStand {
  const schritte = honorarSchritte(e);
  if (e.status === "ZURUECKGEGEBEN") {
    return {
      schritte: reihe(schritte, 0),
      jetztDran: e.selbstEingereicht
        ? {
            satz: "Der Dozent berichtigt den Antrag und reicht ihn neu ein",
            bei: "Dozent",
            unterzeile: "Der Grund steht in seiner E-Mail und unter „Mein Honorar“.",
          }
        : {
            satz: "Abrechnung stornieren und neu anlegen",
            bei: zustaendig(e.darfAbrechnen, "Verwaltung"),
            unterzeile: "Nach dem Storno sind die Abende wieder offen und lassen sich neu abrechnen.",
          },
    };
  }
  if (e.status === "OFFEN") {
    return {
      schritte: reihe(schritte, 1),
      jetztDran: !e.hatBankverbindung
        ? {
            satz: "Der Dozent muss zuerst seine Bankverbindung eintragen",
            bei: "Dozent",
            unterzeile: `Gesperrt: keine Bankverbindung hinterlegt. Eintragen kann sie nur der Dozent selbst unter „Meine Daten“.${
              e.darfGenehmigen ? " Zurückgeben können Sie trotzdem." : ""
            }`,
            dringlichkeit: "wait",
            ziel: e.akteHref ? { text: "Akte öffnen", href: e.akteHref } : undefined,
          }
        : {
            satz: "Prüfen und genehmigen",
            bei: zustaendig(e.darfGenehmigen, e.genehmiger),
            unterzeile: e.fibuEingerichtet
              ? "Mit der Genehmigung geht der Zahlungsbeleg samt Anlagen an die Finanzbuchhaltung. Danach ändert sich der Betrag nicht mehr."
              : "Die Adresse der Finanzbuchhaltung fehlt noch. Der Zahlungsbeleg bleibt nach der Genehmigung liegen, bis der Administrator sie eingetragen hat.",
          },
    };
  }
  if (e.status === "FREIGEGEBEN" && !e.anFibu && !e.fibuEingerichtet) {
    return {
      schritte: reihe(schritte, 2),
      jetztDran: {
        satz: "Der Zahlungsbeleg wartet auf die Adresse der Finanzbuchhaltung",
        bei: "Administrator",
        unterzeile: "Ist sie unter „Einstellungen“ beim E-Mail-Versand eingetragen, lässt sich der Beleg hier nachsenden.",
        dringlichkeit: "wait",
      },
    };
  }
  if (e.status === "FREIGEGEBEN") {
    return e.anFibu
      ? {
          schritte: reihe(schritte, 3),
          jetztDran: {
            satz: "Überweisen und danach als ausgezahlt markieren",
            bei: "Buchhaltung",
            unterzeile: "Der Zahlungsbeleg ist mit allen Anlagen an die Finanzbuchhaltung gegangen.",
          },
        }
      : {
          schritte: reihe(schritte, 2),
          jetztDran: {
            satz: "Den Zahlungsbeleg nachsenden: Er kam bei der Finanzbuchhaltung nicht an",
            bei: zustaendig(e.darfNachsenden, e.genehmiger),
            unterzeile: "Ohne ihn wird nicht überwiesen.",
            dringlichkeit: "critical",
          },
        };
  }
  return { schritte: reihe(schritte, 4), jetztDran: null, ende: { art: "abgeschlossen", wort: "Ausgezahlt" } };
}

/** Derselbe Antrag aus Sicht des Dozenten, unter „Mein Honorar“. */
export function meinHonorarWeg(
  e: HonorarDaten & { anFibu: boolean; selbst: boolean; hatBankverbindung: boolean; genehmiger: string },
): ProzessStand {
  const schritte = honorarSchritte(e);
  if (e.status === "ZURUECKGEGEBEN") {
    return {
      schritte: reihe(schritte, 0),
      jetztDran: e.selbst
        ? { satz: "Bitte den Antrag berichtigen und neu einreichen", bei: "Sie", dringlichkeit: "wait" }
        : { satz: "Die Verwaltung berichtigt die Abrechnung", bei: "Verwaltung" },
    };
  }
  if (e.status === "OFFEN") {
    return {
      schritte: reihe(schritte, 1),
      jetztDran: e.hatBankverbindung
        ? { satz: "Der Antrag wartet auf die Genehmigung", bei: e.genehmiger, unterzeile: "Sie bekommen eine E-Mail, sobald entschieden ist." }
        : {
            satz: "Bitte Ihre Bankverbindung eintragen",
            bei: "Sie",
            unterzeile: "Ohne sie kann niemand überweisen.",
            dringlichkeit: "wait",
            ziel: { text: "Zu „Meine Daten“", href: "/meine-daten/ich" },
          },
    };
  }
  if (e.status === "FREIGEGEBEN") {
    return {
      schritte: reihe(schritte, e.anFibu ? 3 : 2),
      jetztDran: {
        satz: "Genehmigt, die Überweisung steht an",
        bei: e.anFibu ? "Buchhaltung" : "Verwaltung",
        unterzeile: e.anFibu ? "Der Zahlungsbeleg liegt der Buchhaltung vor." : "Der Zahlungsbeleg geht noch an die Buchhaltung.",
      },
    };
  }
  return { schritte: reihe(schritte, 4), jetztDran: null, ende: { art: "abgeschlossen", wort: "Ausgezahlt" } };
}

/** „Mein Honorar“ als Ganzes: der erste Handgriff des Dozenten. */
export function meinHonorarJetzt(e: {
  hatBankverbindung: boolean;
  /** Zurückgegebene eigene Anträge, der jüngste zuerst. */
  zurueckgegeben: readonly { id: string; semester: string }[];
  /** Semester mit gehaltenen, noch nicht beantragten Einheiten, das jüngste zuerst. */
  offen: readonly { semesterId: string; semester: string; einheiten: number; betrag: string }[];
  /** Eigene Anträge, die auf die Genehmigung warten, und bei wem. */
  wartend: number;
  genehmiger: string;
  genehmigt: number;
  /** Gab es schon einen Antrag oder eine Abrechnung? */
  hatAntraege: boolean;
}): JetztDran {
  if (e.zurueckgegeben.length > 0) {
    return {
      satz: `Antrag vom ${e.zurueckgegeben[0].semester} berichtigen und neu einreichen`,
      bei: "Sie",
      unterzeile: "Die Schulleitung hat ihn zurückgegeben. Der Grund steht unten beim Antrag.",
      dringlichkeit: "wait",
      ziel: { text: "Antrag ändern", href: `/dozent/honorar/antrag?antrag=${e.zurueckgegeben[0].id}` },
    };
  }
  // Auch eine von der Verwaltung angelegte Abrechnung lässt sich ohne sie nicht genehmigen.
  if (!e.hatBankverbindung && (e.offen.length > 0 || e.wartend > 0)) {
    return {
      satz: "Tragen Sie zuerst Ihre Bankverbindung ein",
      bei: "Sie",
      unterzeile: e.offen.length > 0 ? "Danach können Sie Honorar und Fahrtkosten beantragen." : "Ohne sie kann niemand überweisen.",
      dringlichkeit: "wait",
      ziel: { text: "Zu „Meine Daten“", href: "/meine-daten/ich" },
    };
  }
  if (e.offen.length > 0) {
    const [o] = e.offen;
    return {
      satz: `Honorar für ${anzahl(o.einheiten, "Einheit", "Einheiten")} beantragen`,
      bei: "Sie",
      unterzeile: `${o.semester} · ${o.betrag} Honorar, Fahrtkosten kommen im Antrag dazu.`,
      ziel: { text: "Jetzt beantragen", href: `/dozent/honorar/antrag?semester=${o.semesterId}` },
    };
  }
  if (e.wartend > 0) {
    return {
      satz: e.wartend === 1 ? "Ihr Antrag wartet auf die Genehmigung" : `${e.wartend} Anträge warten auf die Genehmigung`,
      bei: e.genehmiger,
      unterzeile: "Sie bekommen eine E-Mail, sobald entschieden ist.",
    };
  }
  if (e.genehmigt > 0) {
    return { satz: "Genehmigt, die Überweisung steht an", bei: "Buchhaltung" };
  }
  return {
    satz: e.hatAntraege ? "Alles beantragt und ausgezahlt" : "Noch nichts zu beantragen",
    bei: "Niemand",
    unterzeile: "Nach Ihrem nächsten Abend geht es hier weiter.",
  };
}

type HonorarZaehler = { anzahl: number; ersteId: string | null };

/** Zählt die Abrechnungsliste eines Semesters so zusammen, wie `honorarJetzt` sie braucht. */
export function honorarStand(
  semesterId: string,
  zeilen: readonly {
    dozentId: string;
    offenAbende: number;
    /** Ist der Dozent selbst Schulleitung? Dann genehmigt ersatzweise die Verwaltung. */
    genehmigtSonst: boolean;
    abrechnungen: readonly { id: string; status: string; erstelltVonId: string | null }[];
  }[],
  betrachter: { id: string; darfAbrechnen: boolean; darfGenehmigen: boolean },
) {
  const alle = zeilen.flatMap((z) => z.abrechnungen.map((a) => ({ ...a, dozentId: z.dozentId, genehmigtSonst: z.genehmigtSonst })));
  const zaehle = (liste: typeof alle): HonorarZaehler => ({ anzahl: liste.length, ersteId: liste[0]?.id ?? null });
  const mit = (status: string) => alle.filter((a) => a.status === status);
  const darfIch = (a: (typeof alle)[number]) =>
    genehmigungsSperre({
      akteurId: betrachter.id,
      darfGenehmigen: betrachter.darfGenehmigen,
      darfAbrechnen: betrachter.darfAbrechnen,
      dozentId: a.dozentId,
      erstelltVonId: a.erstelltVonId,
      dozentGenehmigtSonst: a.genehmigtSonst,
    }) === null;
  return {
    semesterId,
    offeneDozenten: zeilen.filter((z) => z.offenAbende > 0).length,
    offeneAbende: zeilen.reduce((summe, z) => summe + z.offenAbende, 0),
    zurGenehmigung: zaehle(mit("OFFEN").filter(darfIch)),
    beiAnderen: zaehle(mit("OFFEN").filter((a) => !darfIch(a))),
    zurAuszahlung: zaehle(mit("FREIGEGEBEN")),
    zurueckgegeben: mit("ZURUECKGEGEBEN").length,
    abgerechnet: alle.length,
    darfAbrechnen: betrachter.darfAbrechnen,
  };
}

/** Honorar eines Semesters als Ganzes: der erste Handgriff, der ansteht. */
export function honorarJetzt(e: {
  semesterId: string;
  /** Dozenten mit gehaltenen, noch nicht abgerechneten Einheiten. */
  offeneDozenten: number;
  offeneAbende: number;
  /** Was der Betrachter selbst genehmigen darf. */
  zurGenehmigung: HonorarZaehler;
  /** Offene Anträge, die jemand anders genehmigt. */
  beiAnderen: HonorarZaehler;
  zurAuszahlung: HonorarZaehler;
  zurueckgegeben: number;
  abgerechnet: number;
  darfAbrechnen: boolean;
  /** Auf der Abrechnungsliste selbst führt kein Knopf noch einmal dorthin. */
  aufDerListe?: boolean;
}): JetztDran {
  const liste = `/verwaltung/honorar/abrechnungen?semester=${e.semesterId}`;
  const einzeln = (x: HonorarZaehler) => (x.anzahl === 1 && x.ersteId ? `/verwaltung/honorar/abrechnungen/${x.ersteId}` : liste);
  const ziel = (darf: boolean, text: string, href: string) => (darf && !(e.aufDerListe && href === liste) ? { text, href } : undefined);
  if (e.zurGenehmigung.anzahl > 0) {
    return {
      satz: `${anzahl(e.zurGenehmigung.anzahl, "Abrechnung", "Abrechnungen")} genehmigen`,
      bei: "Sie",
      unterzeile: "Mit der Genehmigung geht der Zahlungsbeleg samt Anlagen an die Finanzbuchhaltung.",
      ziel: ziel(true, "Öffnen", einzeln(e.zurGenehmigung)),
    };
  }
  if (e.zurAuszahlung.anzahl > 0) {
    return {
      satz: `${anzahl(e.zurAuszahlung.anzahl, "genehmigte Abrechnung", "genehmigte Abrechnungen")} überweisen und als ausgezahlt markieren`,
      bei: "Buchhaltung",
      ziel: ziel(e.darfAbrechnen, "Öffnen", einzeln(e.zurAuszahlung)),
    };
  }
  if (e.beiAnderen.anzahl > 0) {
    return {
      satz: `${anzahl(e.beiAnderen.anzahl, "Abrechnung wartet", "Abrechnungen warten")} auf die Genehmigung`,
      bei: "Schulleitung",
      ziel: ziel(e.darfAbrechnen, "Ansehen", einzeln(e.beiAnderen)),
    };
  }
  if (e.zurueckgegeben > 0) {
    return {
      satz: `${anzahl(e.zurueckgegeben, "zurückgegebener Antrag wird", "zurückgegebene Anträge werden")} berichtigt`,
      bei: "Dozent",
    };
  }
  if (e.offeneAbende > 0) {
    return {
      satz: `${anzahl(e.offeneAbende, "gehaltene Einheit ist", "gehaltene Einheiten sind")} noch nicht beantragt`,
      bei: "Dozent",
      unterzeile: `Betrifft ${anzahl(e.offeneDozenten, "Dozent", "Dozenten")}. Beantragen können sie selbst unter „Mein Honorar“, oder Sie rechnen für sie ab.`,
      ziel: ziel(e.darfAbrechnen, "Zu den Abrechnungen", liste),
    };
  }
  return {
    satz: e.abgerechnet > 0 ? "Alles abgerechnet und ausgezahlt" : "Noch nichts abzurechnen",
    bei: "Niemand",
    unterzeile: e.abgerechnet > 0 ? undefined : "Sobald ein Abend gehalten ist, erscheint er hier.",
  };
}

// ---------------------------------------------------------------------------
// Formularfassung: Entwurf → Prüfen → Veröffentlicht
// ---------------------------------------------------------------------------

export function formularWeg(e: {
  status: "ENTWURF" | "VEROEFFENTLICHT" | "ARCHIVIERT";
  version: number;
  felder: number;
  veroeffentlichtAm: Date | null;
}): ProzessStand {
  const schritte = [
    { schluessel: "entwurf", titel: "Entwurf", zusatz: anzahl(e.felder, "Feld", "Felder") },
    { schluessel: "veroeffentlicht", titel: "Veröffentlicht", zusatz: e.veroeffentlichtAm ? datum(e.veroeffentlichtAm) : undefined },
    { schluessel: "archiviert", titel: "Archiviert", zusatz: "bei der nächsten Fassung" },
  ];
  if (e.status === "ENTWURF") {
    return {
      schritte: reihe(schritte, 0),
      jetztDran: {
        satz: "Fragen anpassen, speichern und dann veröffentlichen",
        bei: "Sie",
        unterzeile: "Die Knöpfe stehen unten. Solange die Fassung ein Entwurf ist, sehen Interessenten weiter die bisherige.",
      },
    };
  }
  if (e.status === "VEROEFFENTLICHT") {
    return {
      schritte: reihe(schritte, 1),
      jetztDran: {
        satz: "Diese Fassung ist online — hier ist nichts zu tun",
        bei: "Niemand",
        unterzeile: "Für Änderungen öffnen Sie unter „Formulare“ mit „Formular bearbeiten“ einen neuen Entwurf.",
      },
    };
  }
  return {
    schritte: reihe(schritte, 3).map((s) => (s.schluessel === "archiviert" ? { ...s, zusatz: undefined } : s)),
    jetztDran: null,
    ende: { art: "abgeschlossen", wort: "Archiviert", satz: "Diese Fassung bleibt zum Nachlesen für alte Anmeldungen." },
  };
}

/** Ein Formular mit allen Fassungen: gibt es einen Entwurf, ist er dran. */
export function formularJetzt(fassungen: readonly { version: number; status: string }[]): JetztDran {
  const entwurf = fassungen.find((f) => f.status === "ENTWURF");
  const online = fassungen.find((f) => f.status === "VEROEFFENTLICHT");
  if (entwurf) {
    return {
      satz: `Fassung ${entwurf.version} fertigstellen und veröffentlichen`,
      bei: "Sie",
      unterzeile: online
        ? `Bis dahin bleibt Fassung ${online.version} online.`
        : "Bis dahin ist die Online-Anmeldung geschlossen.",
      dringlichkeit: online ? undefined : "critical",
    };
  }
  if (online) {
    return {
      satz: `Fassung ${online.version} ist online — hier ist nichts zu tun`,
      bei: "Niemand",
      unterzeile: "„Formular bearbeiten“ legt einen neuen Entwurf an. Die Fassung bleibt online, bis Sie ihn veröffentlichen.",
    };
  }
  return {
    satz: "Einen Entwurf anlegen und veröffentlichen",
    bei: "Sie",
    unterzeile: "Zurzeit ist keine Fassung online — niemand kann sich anmelden.",
    dringlichkeit: "critical",
  };
}

// ---------------------------------------------------------------------------
// Mailversand: Zugang → Geprüft → Erste Mail
// ---------------------------------------------------------------------------

export function mailversandWeg(e: {
  art: "AKTIV" | "ENV" | "NICHT_EINGERICHTET" | "STOERUNG";
  gespeichertAm: Date | null;
  letzterErfolgAm: Date | null;
}): ProzessStand {
  // Beim Speichern prüft der Server die Verbindung — „Geprüft“ kommt mit dem Zugang.
  const ersteMail = e.gespeichertAm && e.letzterErfolgAm && e.letzterErfolgAm >= e.gespeichertAm ? e.letzterErfolgAm : null;
  const schritte = [
    { schluessel: "zugang", titel: "Zugang", zusatz: e.art === "AKTIV" && e.gespeichertAm ? datum(e.gespeichertAm) : undefined },
    { schluessel: "geprueft", titel: "Geprüft", zusatz: "beim Speichern" },
    { schluessel: "mail", titel: "Erste Mail", zusatz: ersteMail ? datum(ersteMail) : undefined },
  ];
  if (e.art !== "AKTIV") {
    return {
      schritte: reihe(schritte, 0),
      jetztDran: {
        satz:
          e.art === "STOERUNG"
            ? "Den Zugang neu eintragen — der gespeicherte gilt nicht"
            : e.art === "ENV"
              ? "Den Zugang hier eintragen"
              : "Den Zugang zum Mailserver eintragen",
        bei: "Sie",
        unterzeile:
          e.art === "ENV"
            ? "Mails gehen schon hinaus, aber über die Werte auf dem Server. Hier eingetragen lassen sie sich ohne Serverzugang ändern."
            : "Bis dahin gehen keine Mails hinaus, auch keine Anmeldelinks.",
        dringlichkeit: e.art === "ENV" ? undefined : "critical",
      },
    };
  }
  if (!ersteMail) {
    return {
      schritte: reihe(schritte, 2),
      jetztDran: {
        satz: "Eine Testmail an sich selbst senden",
        bei: "Sie",
        unterzeile: "Seit der letzten Änderung ist noch keine Mail hinausgegangen. So sehen Sie sofort, ob sie ankommt.",
        dringlichkeit: "wait",
      },
    };
  }
  return {
    schritte: reihe(schritte, 3),
    jetztDran: null,
    ende: { art: "abgeschlossen", wort: "Eingerichtet", satz: "Mails gehen hinaus. Hier ist nichts zu tun." },
  };
}

// ---------------------------------------------------------------------------
// Betrieb: die dringendste Störung zuerst
// ---------------------------------------------------------------------------

export type BetriebsLage = {
  ohneEmpfaenger: boolean;
  workerAusgefallen: boolean;
  nichtZugestellt: number;
  wartend: number;
  dmsFehlt: boolean;
  dmsOffen: number;
  fibuFehlt: boolean;
  /** Genehmigte Abrechnungen, deren Zahlungsbeleg die Finanzbuchhaltung nicht hat. */
  fibuOffen: number;
  /** Darf der Betrachter Abrechnungen öffnen? Der Administrator meist nicht. */
  darfHonorar: boolean;
  anmeldegrenze: boolean;
};

export function betriebJetzt(l: BetriebsLage): JetztDran {
  const punkte: JetztDran[] = [];
  if (l.workerAusgefallen) {
    punkte.push({
      satz: "Den Hintergrunddienst auf dem Server prüfen — er meldet sich nicht",
      bei: "Sie",
      unterzeile: "Ohne ihn gehen keine Erinnerungen raus, und alte Entwürfe werden nicht gelöscht.",
      dringlichkeit: "critical",
    });
  }
  if (l.ohneEmpfaenger) {
    punkte.push({
      satz: "Jemandem die Rolle Schulleiter oder Verwaltung geben",
      bei: "Sie",
      unterzeile: "Zurzeit bekommt niemand die Meldungen des Portals.",
      dringlichkeit: "critical",
      ziel: { text: "Zu den Personen", href: "/verwaltung/personen" },
    });
  }
  if (l.fibuFehlt) {
    punkte.push({
      satz: "Die Adresse der Finanzbuchhaltung eintragen",
      bei: "Sie",
      unterzeile:
        l.fibuOffen > 0
          ? `${anzahl(l.fibuOffen, "genehmigtes Honorar wartet", "genehmigte Honorare warten")} darauf, dass jemand überweist.`
          : "Ohne sie erfährt niemand, dass ein Honorar zu überweisen ist.",
      dringlichkeit: l.fibuOffen > 0 ? "critical" : "wait",
      ziel: { text: "Zum E-Mail-Versand", href: "/verwaltung/einstellungen/mailversand" },
    });
  } else if (l.fibuOffen > 0) {
    punkte.push({
      satz: `${anzahl(l.fibuOffen, "Zahlungsbeleg", "Zahlungsbelege")} an die Finanzbuchhaltung nachsenden`,
      bei: l.darfHonorar ? "Sie" : "Schulleitung",
      unterzeile: l.darfHonorar
        ? "Ohne ihn wird nicht überwiesen. Nachsenden geht in der einzelnen Abrechnung."
        : "Ohne ihn wird nicht überwiesen. Die Schulleitung sieht das auf „Heute“ und kann ihn nachsenden. Woran es lag, steht unten.",
      dringlichkeit: "critical",
      ziel: l.darfHonorar ? { text: "Zu den Abrechnungen", href: "/verwaltung/honorar/abrechnungen" } : undefined,
    });
  }
  if (l.dmsFehlt) {
    punkte.push({
      satz: "Die DMS-Adresse eintragen",
      bei: "Sie",
      unterzeile: "Ohne sie bleiben Honorar-Belege und Zeugniskopien liegen.",
      dringlichkeit: "wait",
      ziel: { text: "Zum E-Mail-Versand", href: "/verwaltung/einstellungen/mailversand" },
    });
  }
  if (l.nichtZugestellt + l.wartend > 0) {
    punkte.push({
      satz: `${anzahl(l.nichtZugestellt + l.wartend, "E-Mail ist", "E-Mails sind")} nicht angekommen — Betroffene ansprechen`,
      bei: "Sie",
      unterzeile: "Wer betroffen ist und warum, steht unten.",
      dringlichkeit: "wait",
    });
  }
  if (l.dmsOffen > 0 && !l.dmsFehlt) {
    punkte.push({
      satz: `${anzahl(l.dmsOffen, "Beleg", "Belege")} an das DMS nachsenden`,
      bei: "Sie",
      unterzeile: "Wo das geht, steht unten bei „DMS“.",
      dringlichkeit: "wait",
    });
  }
  if (l.anmeldegrenze) {
    punkte.push({
      satz: "Neue Anmeldungen prüfen — die Gesamtgrenze hat gegriffen",
      bei: "Sie",
      dringlichkeit: "wait",
      ziel: { text: "Anmeldungen öffnen", href: "/verwaltung/anmeldungen" },
    });
  }
  const [erster, ...rest] = punkte;
  if (!erster) return { satz: "Alles läuft — hier ist nichts zu tun", bei: "Niemand" };
  return rest.length > 0
    ? { ...erster, frist: `Danach ${rest.length === 1 ? "wartet noch 1 Punkt" : `warten noch ${rest.length} Punkte`}: ${rest.map((p) => p.satz.split(" — ")[0]).join(" · ")}` }
    : erster;
}

// ---------------------------------------------------------------------------
// Teilnehmer: der eigene nächste Schritt
// ---------------------------------------------------------------------------

export function teilnehmerJetzt(e: {
  statusCode: string;
  /** Der jüngste Abend ohne Eintrag: „Waren Sie am Dienstag da?“ — beantwortet wird er im Kasten. */
  frage: { satz: string; zeile: string; weitere: number } | null;
  /** Angaben, die noch fehlen, etwa „Telefon“ oder „Bankverbindung“. */
  fehlend: readonly string[];
  naechsterAbend: { beginn: Date; zeile: string } | null;
}): JetztDran {
  if (e.frage) {
    return {
      satz: e.frage.satz,
      bei: "Sie",
      unterzeile: e.frage.zeile,
      frist: e.frage.weitere > 0 ? `Danach noch ${anzahl(e.frage.weitere, "weitere Einheit", "weitere Einheiten")} ohne Eintrag` : undefined,
    };
  }
  if (e.fehlend.length > 0) {
    return {
      satz: `Es ${e.fehlend.length === 1 ? "fehlt" : "fehlen"} noch: ${namensListe(e.fehlend)}`,
      bei: "Sie",
      unterzeile: "Bitte tragen Sie das unter „Meine Daten“ nach.",
      ziel: { text: "Jetzt ergänzen", href: "/meine-daten/ich" },
    };
  }
  if (e.naechsterAbend) {
    return {
      satz: `Nächster Abend: ${tagLang(e.naechsterAbend.beginn)}`,
      bei: "Niemand",
      unterzeile: e.naechsterAbend.zeile,
    };
  }
  return {
    satz: e.statusCode === "ANGENOMMEN" ? "Sie sind aufgenommen — Ihre Abende erscheinen hier" : "Zurzeit ist nichts zu tun",
    bei: "Niemand",
    unterzeile: "Sobald es weitergeht, steht es hier.",
  };
}

// ---------------------------------------------------------------------------
// Dozent: Anwesenheit nach dem Abend, Noten nach dem letzten Abend
// ---------------------------------------------------------------------------

export function dozentJetzt(e: {
  /** Der jüngste gehaltene Abend ohne vollständige Anwesenheit. */
  offen: { tag: string; zeile: string; stand: string; ziel: string } | null;
  /** Fächer, in denen noch Noten fehlen. */
  notenOffen: readonly string[];
  naechsterAbend: { beginn: Date; zeile: string } | null;
  /** Gab es schon einen eigenen Abend? Dann ist die Anwesenheit vollständig. */
  hatGehaltene: boolean;
  /** Eigene Honorar-Anträge, die die Schulleitung zurückgegeben hat. */
  honorarZurueck?: readonly { id: string; semester: string }[];
  /** Gehaltene, noch nicht beantragte Einheiten; erst dran, wenn sonst nichts mehr kommt. */
  honorarOffen?: number;
}): JetztDran {
  if (e.offen) {
    return {
      satz: `Anwesenheit vom ${e.offen.tag} erfassen`,
      bei: "Sie",
      unterzeile: [e.offen.zeile, e.offen.stand].filter(Boolean).join(" · "),
      dringlichkeit: "wait",
      ziel: { text: "Jetzt erfassen", href: e.offen.ziel },
    };
  }
  if (e.honorarZurueck && e.honorarZurueck.length > 0) {
    return {
      satz: "Honorar-Antrag berichtigen und neu einreichen",
      bei: "Sie",
      unterzeile: `${e.honorarZurueck[0].semester} · Die Schulleitung hat ihn zurückgegeben, der Grund steht dabei.`,
      dringlichkeit: "wait",
      ziel: { text: "Antrag ändern", href: `/dozent/honorar/antrag?antrag=${e.honorarZurueck[0].id}` },
    };
  }
  // Noten erst, wenn der Unterricht vorbei ist — vorher gibt es nichts zu bewerten.
  if (e.notenOffen.length > 0 && !e.naechsterAbend) {
    return {
      satz: `Noten eintragen: ${namensListe(e.notenOffen)}`,
      bei: "Sie",
      unterzeile: "Ihre Abende sind gehalten. Mit den Noten kann die Schulleitung die Zeugnisse ausstellen.",
      dringlichkeit: "wait",
      ziel: { text: "Zu den Noten", href: "/dozent/noten" },
    };
  }
  if (e.naechsterAbend) {
    return {
      satz: `Nächster Abend: ${tagLang(e.naechsterAbend.beginn)}`,
      bei: "Niemand",
      unterzeile: [e.naechsterAbend.zeile, e.hatGehaltene ? "Die Anwesenheit ist bis hierher vollständig" : null].filter(Boolean).join(" · "),
    };
  }
  if (e.honorarOffen) {
    return {
      satz: `Honorar für ${anzahl(e.honorarOffen, "Einheit", "Einheiten")} beantragen`,
      bei: "Sie",
      unterzeile: "Ihre Abende sind gehalten und erfasst.",
      ziel: { text: "Zu „Mein Honorar“", href: "/dozent/honorar" },
    };
  }
  return {
    satz: "Zurzeit ist nichts zu tun",
    bei: "Niemand",
    unterzeile: e.hatGehaltene
      ? "Alle Abende sind gehalten und erfasst."
      : "Sobald Ihnen Abende zugeordnet sind, stehen sie hier.",
  };
}

// ---------------------------------------------------------------------------
// „Meine Daten“ und „Abende“
// ---------------------------------------------------------------------------

/** Kontaktdaten und Bankverbindung, die noch fehlen — in der Reihenfolge der Seite. */
export function fehlendeAngaben(p: {
  telefon: string | null;
  strasse: string | null;
  ort: string | null;
  hatBankverbindung: boolean;
  /** Teilnehmer (Lastschrift) und Dozenten (Honorar); andere Konten brauchen keine. */
  brauchtBankverbindung: boolean;
}): ("Telefon" | "Adresse" | "Bankverbindung")[] {
  const fehlend: ("Telefon" | "Adresse" | "Bankverbindung")[] = [];
  if (!p.telefon?.trim()) fehlend.push("Telefon");
  if (!p.strasse?.trim() || !p.ort?.trim()) fehlend.push("Adresse");
  if (p.brauchtBankverbindung && !p.hatBankverbindung) fehlend.push("Bankverbindung");
  return fehlend;
}

export function eigeneDatenJetzt(e: {
  darfBearbeiten: boolean;
  fehlend: readonly string[];
  /** Beantragte neue Adresse, deren Bestätigungslink noch offen ist. */
  neueEmail: string | null;
}): JetztDran {
  if (!e.darfBearbeiten) {
    return {
      satz: "Hier ist nichts zu tun",
      bei: "Niemand",
      unterzeile: "Ihr Konto darf die eigenen Daten zurzeit nur ansehen.",
    };
  }
  if (e.neueEmail) {
    return {
      satz: "Bestätigen Sie Ihre neue E-Mail-Adresse",
      bei: "Sie",
      unterzeile: `Der Link liegt im Postfach von ${e.neueEmail}. Bis dahin gilt die bisherige Adresse.`,
      dringlichkeit: "wait",
    };
  }
  if (e.fehlend.length > 0) {
    return {
      satz: `Es ${e.fehlend.length === 1 ? "fehlt" : "fehlen"} noch: ${namensListe(e.fehlend)}`,
      bei: "Sie",
      unterzeile: "Ein Klick auf die Zeile öffnet das Formular dazu.",
      dringlichkeit: "wait",
    };
  }
  return {
    satz: "Ihre Angaben sind vollständig",
    bei: "Niemand",
    unterzeile: "Hat sich etwas geändert? Ein Klick auf die Zeile öffnet das Formular dazu.",
  };
}

export function abendeJetzt(e: { offen: number; ziel: string | null }): JetztDran {
  if (e.offen > 0) {
    return {
      satz: `${anzahl(e.offen, "Einheit", "Einheiten")} ohne Eintrag`,
      bei: "Sie",
      unterzeile: "Tippen Sie bei jeder an, ob Sie da waren oder nachgearbeitet haben.",
      dringlichkeit: "wait",
      ziel: e.ziel ? { text: "Zur ersten offenen", href: e.ziel } : undefined,
    };
  }
  return {
    satz: "Alles eingetragen",
    bei: "Niemand",
    unterzeile: "Nach dem nächsten Abend können Sie Ihre Anwesenheit hier bestätigen.",
  };
}

// ---------------------------------------------------------------------------
// Semesterüberleitung: Folgesemester → Einladung → Rückmeldung → Beginn
// ---------------------------------------------------------------------------

export function ueberleitungWeg(e: {
  semesterId: string;
  /** Bezeichnung des laufenden Semesters, aus dem eingeladen wird. */
  laufend: string;
  beginn: string;
  /** Letzter Tag für eine Antwort, „26.01.2027“. */
  frist: string;
  einzuladen: number;
  dabei: number;
  ohneAntwort: number;
  abgemeldet: number;
  nichtZugestellt: number;
  versandLaeuft: boolean;
}): ProzessStand {
  const eingeladen = e.dabei + e.ohneAntwort + e.abgemeldet;
  const schritte = [
    { schluessel: "semester", titel: "Folgesemester", zusatz: "angelegt" },
    {
      schluessel: "einladung",
      titel: "Einladung",
      zusatz: eingeladen > 0 ? `${eingeladen} eingeladen` : e.einzuladen > 0 ? `${e.einzuladen} einzuladen` : undefined,
    },
    { schluessel: "rueckmeldung", titel: "Rückmeldung", zusatz: eingeladen > 0 ? `${e.dabei} von ${eingeladen} dabei` : undefined },
    { schluessel: "beginn", titel: "Beginn", zusatz: e.beginn },
  ];

  if (e.versandLaeuft) {
    return {
      schritte: reihe(schritte, 1),
      jetztDran: {
        satz: "Die Einladungen werden gerade verschickt",
        bei: "Niemand",
        unterzeile: "Laden Sie die Seite in einer Minute neu — dann steht hier, ob alle angekommen sind.",
      },
    };
  }
  if (e.nichtZugestellt > 0) {
    return {
      schritte: reihe(schritte, 1),
      jetztDran: {
        satz: `${anzahl(e.nichtZugestellt, "Einladung ist", "Einladungen sind")} nicht angekommen`,
        bei: "Sie",
        unterzeile: "Prüfen Sie die E-Mail-Adresse in der Akte und senden Sie dann erneut.",
        dringlichkeit: "critical",
        ziel: { text: "Zu den Betroffenen", href: `#stand-${e.semesterId}` },
      },
    };
  }
  if (e.einzuladen > 0) {
    return {
      schritte: reihe(schritte, 1),
      jetztDran: {
        satz:
          eingeladen > 0
            ? `Laden Sie noch ${anzahl(e.einzuladen, "Teilnehmer", "Teilnehmer")} ein`
            : e.einzuladen === 1
              ? "Laden Sie den Teilnehmer ein"
              : `Laden Sie die ${e.einzuladen} Teilnehmer ein`,
        bei: "Sie",
        unterzeile: `Alle ${e.einzuladen} aus dem ${e.laufend} bekommen eine Mail mit „Ich bin dabei“ oder „Ich bin raus“. Vor dem Versand kommt eine Rückfrage.`,
      },
    };
  }
  if (e.ohneAntwort > 0) {
    return {
      schritte: reihe(schritte, 2),
      jetztDran: {
        satz: `${anzahl(e.ohneAntwort, "Antwort steht", "Antworten stehen")} noch aus`,
        bei: "Teilnehmer",
        unterzeile: "Erinnert wird von selbst. Eine Zusage am Telefon tragen Sie unten ein.",
        frist: `Antwort möglich bis einschließlich ${e.frist}`,
      },
    };
  }
  if (eingeladen > 0) {
    return {
      schritte: reihe(schritte, 3),
      jetztDran: {
        satz: "Alle haben geantwortet",
        bei: "Niemand",
        unterzeile: `${e.dabei} ${e.dabei === 1 ? "ist" : "sind"} dabei. Weiter geht es mit dem Semesterbeginn am ${e.beginn}.`,
      },
    };
  }
  return {
    schritte: reihe(schritte, 1),
    jetztDran: {
      satz: "Zurzeit ist niemand einzuladen",
      bei: "Niemand",
      unterzeile: `Aus dem ${e.laufend} hat jeder schon eine Teilnahme, oder es ist dort niemand aktiv.`,
    },
  };
}

// ---------------------------------------------------------------------------
// Unterricht (Stundenplan der Verwaltung)
// ---------------------------------------------------------------------------

export function unterrichtJetzt(e: {
  semesterId: string;
  einheiten: number;
  /** Gemeldete Ausfälle ohne Entscheidung, kommende zuerst: „Daniel Lehrreich am Dienstag, 12. Januar“. */
  ausfaelle: readonly { wer: string; vorbei: boolean }[];
  /** Absagen und Verlegungen ohne E-Mail an die Teilnehmer, die eiligste zuerst (`offeneMitteilungen`). */
  mitteilungen: readonly string[];
  /** Gehaltene Einheiten ohne vollständige Anwesenheit; die älteste zuerst. */
  offen: readonly string[];
  /** Kommende Einheiten, bei denen Fach oder Dozent fehlt. */
  ohneZuordnung: number;
  naechsterAbend: string | null;
}): JetztDran {
  if (e.einheiten === 0) {
    return {
      satz: "Legen Sie die Unterrichtsabende an",
      bei: "Sie",
      unterzeile: "Vorgeschlagen sind zehn Dienstage ohne Ferien und Feiertage. Fach und Dozent tragen Sie danach ein.",
    };
  }
  // Vor allem anderen: Solange niemand entscheidet, glauben die Teilnehmer, dass der Abend stattfindet.
  if (e.ausfaelle.length > 0) {
    const [a] = e.ausfaelle;
    return {
      satz: a.vorbei ? `Klären: Ausfall gemeldet hatte ${a.wer}` : `Entscheiden: ${a.wer} fällt aus`,
      bei: "Sie",
      unterzeile: [
        a.vorbei
          ? "Wer hat unterrichtet? Solange das offen ist, lässt sich für den Abend kein Honorar beantragen."
          : "Absagen, verlegen oder an der Einheit jemand anderen eintragen. Die Teilnehmer wissen noch nichts.",
        e.ausfaelle.length > 1 ? `Danach noch ${anzahl(e.ausfaelle.length - 1, "weitere Meldung", "weitere Meldungen")}.` : null,
      ]
        .filter(Boolean)
        .join(" "),
      dringlichkeit: a.vorbei ? "wait" : "critical",
    };
  }
  // Wer nichts davon weiß, steht am Abend vor verschlossener Tür.
  if (e.mitteilungen.length > 0) {
    return {
      satz: `E-Mail fehlt noch: ${e.mitteilungen[0]}`,
      bei: "Sie",
      unterzeile: [
        "Im Portal steht es schon.",
        e.mitteilungen.length > 1 ? `Danach noch ${anzahl(e.mitteilungen.length - 1, "weitere Änderung", "weitere Änderungen")}.` : null,
      ]
        .filter(Boolean)
        .join(" "),
      dringlichkeit: "wait",
    };
  }
  if (e.offen.length > 0) {
    return {
      satz: `Anwesenheit fehlt: ${e.offen[0]}`,
      bei: "Sie",
      unterzeile: [
        e.offen.length > 1 ? `Danach noch ${anzahl(e.offen.length - 1, "weitere Einheit", "weitere Einheiten")}.` : null,
        "Auch der Dozent kann sie unter „Mein Unterricht“ erfassen.",
      ]
        .filter(Boolean)
        .join(" "),
      dringlichkeit: "wait",
    };
  }
  if (e.ohneZuordnung > 0) {
    return {
      satz: `Bei ${anzahl(e.ohneZuordnung, "kommenden Einheit", "kommenden Einheiten")} fehlt Fach oder Dozent`,
      bei: "Sie",
      unterzeile: "Erst mit einem Dozenten steht der Abend auch bei ihm unter „Mein Unterricht“.",
    };
  }
  if (e.naechsterAbend) {
    return {
      satz: `Nächster Abend: ${e.naechsterAbend}`,
      bei: "Niemand",
      unterzeile: "Alle gehaltenen Abende sind erfasst, die kommenden sind vollständig geplant.",
    };
  }
  return {
    satz: "Alle Abende sind gehalten und erfasst",
    bei: "Sie",
    unterzeile: "Als Nächstes kommen die Noten.",
    ziel: { text: "Zu den Noten", href: `/verwaltung/noten?semester=${e.semesterId}` },
  };
}

// ---------------------------------------------------------------------------
// Honorarsätze
// ---------------------------------------------------------------------------

export function saetzeJetzt(e: {
  geltend: string | null;
  geplant: string | null;
  /** Belege, die noch nicht im DMS angekommen sind. */
  belegeOffen: number;
  dmsEingerichtet: boolean;
}): JetztDran {
  if (!e.geltend) {
    return {
      satz: "Genehmigen Sie einen Honorarsatz",
      bei: "Sie",
      unterzeile: e.geplant ? `Bis zum geplanten Satz (${e.geplant}) lässt sich kein Abend abrechnen.` : "Ohne Satz lässt sich kein Abend abrechnen.",
      dringlichkeit: "wait",
    };
  }
  if (e.belegeOffen > 0 && e.dmsEingerichtet) {
    return {
      satz: `${anzahl(e.belegeOffen, "Beleg ist", "Belege sind")} noch nicht im DMS`,
      bei: "Sie",
      unterzeile: "Senden Sie ihn unten beim jeweiligen Satz erneut.",
      dringlichkeit: "wait",
    };
  }
  return {
    satz: `Es gilt ${e.geltend}`,
    bei: "Niemand",
    unterzeile: e.geplant ? `Danach gilt ${e.geplant}.` : "Ein neuer Satz ist erst nötig, wenn sich das Honorar ändert.",
  };
}

// ---------------------------------------------------------------------------
// Infomail: Empfänger → Nachricht → Versand → Angekommen
// ---------------------------------------------------------------------------

const infomailSchritte = (empfaenger: string | undefined, versand?: string) => [
  { schluessel: "empfaenger", titel: "Empfänger", zusatz: empfaenger },
  { schluessel: "nachricht", titel: "Nachricht" },
  { schluessel: "versand", titel: "Versand", zusatz: versand },
  { schluessel: "angekommen", titel: "Angekommen" },
];

/** Beim Schreiben: Der Kasten läuft mit, während man auswählt und tippt. */
export function infomailSchreiben(e: { empfaenger: number; nachrichtFertig: boolean }): ProzessStand {
  const schritte = infomailSchritte(e.empfaenger > 0 ? anzahl(e.empfaenger, "Person", "Personen") : undefined);
  if (e.empfaenger === 0) {
    return {
      schritte: reihe(schritte, 0),
      jetztDran: {
        satz: "Wählen Sie aus, wer die E-Mail bekommt",
        bei: "Sie",
        unterzeile: "Ein Klick auf eine Gruppe wählt alle darin. Einzelne Personen suchen Sie darunter heraus.",
      },
    };
  }
  if (!e.nachrichtFertig) {
    return {
      schritte: reihe(schritte, 1),
      jetztDran: {
        satz: "Schreiben Sie Betreff und Text",
        bei: "Sie",
        unterzeile: "Anrede und Gruß stehen schon da. Jede Person bekommt eine eigene E-Mail mit ihrem Namen.",
      },
    };
  }
  return {
    schritte: reihe(schritte, 2),
    jetztDran: {
      satz: "Lesen Sie die Vorschau und senden Sie ab",
      bei: "Sie",
      unterzeile: "Mit „Testmail an mich“ sehen Sie vorher, wie die E-Mail ankommt.",
    },
  };
}

/** Nach dem Absenden: Wie weit ist der Versand, und ist noch etwas zu tun? */
export function infomailWeg(e: {
  gesamt: number;
  gesendet: number;
  wartend: number;
  fehler: number;
  ausgelassen: number;
  /** Es warten Mails, aber seit Minuten geht keine raus (etwa nach einem Neustart). */
  stehtStill: boolean;
  /** „etwa 2 Minuten“ — wie lange es noch dauert. */
  dauer: string;
  darfSenden: boolean;
}): ProzessStand {
  const erledigt = e.gesamt - e.wartend;
  const schritte = infomailSchritte(anzahl(e.gesamt, "Person", "Personen"), `${erledigt} von ${e.gesamt}`);
  if (e.wartend > 0) {
    return {
      schritte: reihe(schritte, 2),
      jetztDran: e.stehtStill
        ? {
            satz: "Der Versand ist stehen geblieben",
            bei: zustaendig(e.darfSenden, "Schulleitung oder Verwaltung"),
            unterzeile: `${anzahl(e.wartend, "E-Mail wartet", "E-Mails warten")} noch. Spätestens in einer Stunde geht es von selbst weiter.`,
            dringlichkeit: "wait",
          }
        : {
            satz: `Wird verschickt: ${erledigt} von ${e.gesamt}`,
            bei: "Niemand",
            unterzeile: `Das läuft von selbst und dauert noch ${e.dauer}. Sie können die Seite schließen.`,
          },
    };
  }
  if (e.fehler > 0) {
    return {
      schritte: reihe(schritte, 3),
      jetztDran: {
        satz: `${anzahl(e.fehler, "E-Mail ist", "E-Mails sind")} nicht angekommen`,
        bei: zustaendig(e.darfSenden, "Schulleitung oder Verwaltung"),
        unterzeile:
          "Meist stimmt die Adresse nicht: in der Akte berichtigen, dann erneut senden. Wer die E-Mail schon hat, bekommt sie nicht noch einmal.",
        dringlichkeit: "critical",
      },
    };
  }
  return {
    schritte: reihe(schritte, 4),
    jetztDran: null,
    ende: {
      art: "abgeschlossen",
      wort: verschicktText(e),
      satz: "Text und Empfänger bleiben hier und in jeder Akte nachlesbar.",
    },
  };
}
