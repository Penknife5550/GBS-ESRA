import Link from "next/link";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { ladeAngemeldeten, hatRecht } from "@/lib/berechtigung";
import { RECHT, STATUS, TAG_MS } from "@/lib/constants";
import { tagLang, uhrzeit } from "@/lib/datum";
import { zahl } from "@/lib/einstellungen";
import {
  abendStand,
  abendText,
  standDerTeilnahme,
  anzahl,
  aufteilen,
  einheitVorbei,
  einladungEmpfohlenBis,
  erfassungsText,
  gefaehrdungText,
  gefaehrdungTitel,
  kalendertag,
  namensListe,
  naechsterAbend,
  tagMonat,
  ueberleitungFaellig,
  eigenesZuerst,
  wartetSeit,
  zeitraumText,
  zuletztZeilen,
  type ZuletztEreignis,
} from "@/lib/heute";
import { ladeOffeneMitteilungen } from "@/lib/abend-aenderung-io";
import { ladeAusfallMeldungen } from "@/lib/dozent-abend-io";
import { ladeHonorarAufgaben } from "@/lib/honorar-abrechnung-io";
import { offeneErfassung } from "@/lib/stundenplan";
import { terminVergangen } from "@/lib/selbstbestaetigung";
import { ANMELDUNG_SICHTBAR, PERSON_ZAEHLT_AKTIV, TEILNAHME_ZAEHLT } from "@/lib/teilnahme-filter";
import { TERMIN_FINDET_STATT } from "@/lib/termin-filter";
import type { IconName } from "@/components/icons";
import { KalenderBlock } from "@/components/ui/anzeige";
import { LeererZustand } from "@/components/ui/hinweis";
import { knopf } from "@/components/ui/knopf";
import { Abschnitt, Gruppe, Symbol, Zeile, type SymbolTon } from "@/components/ui/liste";
import { JetztDranKasten, Prozessleiste } from "@/components/ui/prozessleiste";
import { Inhalt, Seitenkopf } from "@/components/ui/seitenkopf";
import { semesterWechsel, semesterWeg } from "@/lib/klarer-weg";
import { alsHeutigerTag, semesterHatBegonnen } from "@/lib/semester";
import { ladeSemesterLage } from "@/lib/semester-lage-io";
import { NICHT_ZUGESTELLT } from "@/lib/versandprotokoll";

export const metadata = { title: "Heute" };
export const dynamic = "force-dynamic";

type Aufgabe = {
  schluessel: string;
  icon: IconName;
  ton: SymbolTon;
  titel: string;
  text: string;
  /** Bei wem es liegt, wenn nicht bei einem selbst — etwa „Schulleitung“. */
  bei?: string;
  knopf: { text: string; href: string };
};

/** Aufgaben je Art, danach fasst eine Zeile den Rest zusammen. */
const HOECHSTENS_JE_ART = 2;

/**
 * „Heute“ beantwortet eine Frage: Was ist jetzt zu tun? Oben die wichtigste
 * Aufgabe als „Jetzt dran“ mit ihrem Knopf, darunter die übrigen, dann wo das
 * laufende Semester steht (Prozessleiste) und der nächste Unterricht; rechts die
 * Zahlen dazu.
 *
 * Alles kommt aus Daten, die es schon gibt, und jede Aufgabe, Zahl und Zeile
 * wird nur geladen und gezeigt, wenn das Konto das Recht dazu hat — wie früher
 * die Kacheln. „Zuletzt“ liest das Protokoll (AUDIT_LESEN); Namen löst es nur für
 * Vorgänge auf, die das Konto auch sonst sehen darf.
 */
export default async function HeuteSeite() {
  const benutzer = await ladeAngemeldeten();
  if (!benutzer) redirect("/anmelden");

  // Rollen-Weiche wie bisher: reiner Dozent in seinen Bereich, reiner Teilnehmer
  // in die eigene Akte.
  if (hatRecht(benutzer, RECHT.EIGENE_TERMINE_LESEN) && !hatRecht(benutzer, RECHT.PERSON_LESEN_ALLE)) {
    redirect("/dozent");
  }
  if (!hatRecht(benutzer, RECHT.PERSON_LESEN_ALLE) && hatRecht(benutzer, RECHT.PERSON_LESEN_EIGENE)) {
    redirect("/meine-daten");
  }

  const jetzt = new Date();
  const kopf = <Seitenkopf titel="Heute" untertitel={tagLang(jetzt)} />;

  if (!hatRecht(benutzer, RECHT.PERSON_LESEN_ALLE)) {
    return (
      <main>
        {kopf}
        <Inhalt breite="lesen">
          <LeererZustand icon="hinweis" titel="Noch kein Bereich freigeschaltet">
            Für Ihr Konto ist noch kein Verwaltungsbereich freigeschaltet.
          </LeererZustand>
        </Inhalt>
      </main>
    );
  }

  const darf = {
    anmeldungen: hatRecht(benutzer, RECHT.ANMELDUNG_LESEN),
    entscheiden: hatRecht(benutzer, RECHT.ANMELDUNG_ENTSCHEIDEN),
    status: hatRecht(benutzer, RECHT.PERSON_STATUS_WECHSELN),
    semester: hatRecht(benutzer, RECHT.SEMESTER_VERWALTEN),
    noten: hatRecht(benutzer, RECHT.NOTEN_VERWALTEN),
    system: hatRecht(benutzer, RECHT.SYSTEM_EINSTELLUNGEN),
    audit: hatRecht(benutzer, RECHT.AUDIT_LESEN),
    eigeneErfassung: hatRecht(benutzer, RECHT.ANWESENHEIT_ERFASSEN_EIGENE),
    infomails: hatRecht(benutzer, RECHT.MAIL_VERTEILER_SENDEN),
    honorarGenehmigen: hatRecht(benutzer, RECHT.HONORAR_GENEHMIGEN),
    honorarAbrechnen: hatRecht(benutzer, RECHT.HONORAR_ABRECHNEN),
  };

  const aktuelles = await prisma.semester.findFirst({
    where: { istAktuell: true },
    select: { id: true, bezeichnung: true, start: true, ende: true },
  });

  // Die Teilnahmen sind dieselbe Menge wie die Teilnehmerliste (aktiv, für das
  // Semester nicht abgemeldet); Einheiten und Anwesenheit liefern Quote und
  // offene Erfassung aus EINER Abfrage je Tabelle.
  const [teilnahmen, termine, anwesenheiten, schwelle, offeneAnmeldungen, emailFehler, folge, ersteErinnerung, kommende, mitteilungen, ausfaelle, honorar] =
    await Promise.all([
      aktuelles
        ? prisma.teilnahme.findMany({
            where: { semesterId: aktuelles.id, ...TEILNAHME_ZAEHLT, person: PERSON_ZAEHLT_AKTIV },
            select: { id: true, teilnahmeform: true, dabeiAb: true, person: { select: { id: true, vorname: true, nachname: true } } },
            orderBy: [{ person: { nachname: "asc" } }, { person: { vorname: "asc" } }],
          })
        : Promise.resolve([]),
      aktuelles
        ? prisma.unterrichtstermin.findMany({
            where: { semesterId: aktuelles.id, ...TERMIN_FINDET_STATT },
            orderBy: { beginn: "asc" },
            select: {
              id: true,
              beginn: true,
              ende: true,
              thema: true,
              dozentId: true,
              kurseinheit: { select: { titel: true, fach: { select: { bezeichnung: true } } } },
            },
          })
        : Promise.resolve([]),
      aktuelles
        ? prisma.anwesenheit.findMany({
            where: { termin: { semesterId: aktuelles.id, beginn: { lte: jetzt } } },
            select: { terminId: true, teilnahmeId: true, status: true, erfasstVonId: true },
          })
        : Promise.resolve([]),
      zahl("ANWESENHEIT_MINDEST_PROZENT"),
      darf.anmeldungen
        ? prisma.anmeldung.findMany({
            where: { status: "EINGEREICHT", ...ANMELDUNG_SICHTBAR },
            select: { id: true, eingereichtAm: true, person: { select: { vorname: true, nachname: true } } },
            orderBy: { eingereichtAm: "desc" },
          })
        : Promise.resolve([]),
      darf.system
        ? prisma.emailVersand.count({ where: NICHT_ZUGESTELLT })
        : Promise.resolve(0),
      darf.semester && aktuelles
        ? prisma.semester.findFirst({
            where: { start: { gt: aktuelles.start }, ende: { gte: alsHeutigerTag(jetzt) } },
            orderBy: { start: "asc" },
            select: {
              id: true,
              bezeichnung: true,
              start: true,
              teilnahmen: { where: { eingeladenAm: { not: null } }, select: { bestaetigtAm: true } },
            },
          })
        : Promise.resolve(null),
      darf.semester ? zahl("SEMESTER_ERINNERUNG_1_TAGE") : Promise.resolve(14),
      darf.semester
        ? prisma.unterrichtstermin.findMany({
            where: { beginn: { gte: new Date(jetzt.getTime() - TAG_MS) }, ...TERMIN_FINDET_STATT },
            orderBy: { beginn: "asc" },
            take: 12,
            select: {
              id: true,
              semesterId: true,
              beginn: true,
              ende: true,
              thema: true,
              abmeldungen: {
                where: { teilnahme: { ...TEILNAHME_ZAEHLT, person: PERSON_ZAEHLT_AKTIV } },
                select: { teilnahmeId: true, teilnahme: { select: { person: { select: { vorname: true, nachname: true } } } } },
              },
              dozent: { select: { vorname: true, nachname: true } },
              kurseinheit: { select: { titel: true, fach: { select: { bezeichnung: true } } } },
            },
          })
        : Promise.resolve([]),
      darf.infomails ? ladeOffeneMitteilungen(jetzt) : Promise.resolve([]),
      darf.semester ? ladeAusfallMeldungen(jetzt) : Promise.resolve([]),
      darf.honorarGenehmigen || darf.honorarAbrechnen
        ? ladeHonorarAufgaben({ id: benutzer.id, darfGenehmigen: darf.honorarGenehmigen, darfAbrechnen: darf.honorarAbrechnen })
        : Promise.resolve(null),
    ]);

  // --- Anwesenheit: Quote je Teilnahme (Modell A) und offene Erfassung ------
  const personVon = new Map(teilnahmen.map((t) => [t.id, t.person.id]));
  const eintraegeVon = new Map<string, Map<string, string>>();
  const matrix: Record<string, Record<string, string>> = {};
  // Selbst eingetragen: die Person der Teilnahme hat den Eintrag gesetzt (Selbstbestätigung).
  const selbstJeTermin = new Map<string, number>();
  for (const a of anwesenheiten) {
    const person = personVon.get(a.teilnahmeId);
    if (!person) continue; // nur zählende Teilnahmen
    eintraegeVon.set(a.teilnahmeId, (eintraegeVon.get(a.teilnahmeId) ?? new Map()).set(a.terminId, a.status));
    (matrix[a.terminId] ??= {})[a.teilnahmeId] = a.status;
    if (a.erfasstVonId === person) selbstJeTermin.set(a.terminId, (selbstJeTermin.get(a.terminId) ?? 0) + 1);
  }
  const gefaehrdete = teilnahmen.flatMap((t) => {
    const stand = standDerTeilnahme({
      termine,
      eintraege: eintraegeVon.get(t.id) ?? new Map(),
      dabeiAb: t.dabeiAb,
      jetzt,
      schwelleProzent: schwelle,
    });
    return stand?.gefaehrdet ? [{ teilnahme: t, stand }] : [];
  });

  const offen = darf.semester && aktuelles
    ? offeneErfassung([
        {
          semesterBezeichnung: aktuelles.bezeichnung,
          teilnehmer: teilnahmen.map((t) => ({ teilnahmeId: t.id, dabeiAb: t.dabeiAb })),
          termine: termine
            .filter((t) => einheitVorbei(t.beginn, t.ende, jetzt))
            .map((t) => ({ id: t.id, beginn: t.beginn, text: "", fach: null, istVergangen: true })),
          anwesenheit: matrix,
        },
      ])
    : [];
  const terminVon = new Map(termine.map((t) => [t.id, t]));

  // --- Zu erledigen ---------------------------------------------------------
  const aufgaben: Aufgabe[] = [];

  // Ganz vorn: Solange das alte Semester als laufendes gilt, zeigt auch diese Seite dessen Leute und Abende.
  const folgeBegonnen = folge !== null && semesterHatBegonnen(folge.start, jetzt);
  if (aktuelles && folge && folgeBegonnen) {
    const wechsel = semesterWechsel({ bisher: aktuelles.bezeichnung, neu: { ...folge, begonnen: true } });
    aufgaben.push({
      schluessel: "semesterwechsel",
      icon: "semester",
      ton: "rot",
      titel: wechsel.satz,
      text: wechsel.unterzeile ?? "",
      knopf: wechsel.ziel ?? { text: "Semester", href: "/verwaltung/semester" },
    });
  }

  // Ein Dozent kann nicht: Bis die Schule entscheidet, rechnen alle mit dem Abend — und danach weiß niemand, wer ihn gehalten hat.
  const ausfall = aufteilen(ausfaelle, HOECHSTENS_JE_ART);
  for (const a of ausfall.einzeln) {
    aufgaben.push({
      schluessel: `ausfall-${a.terminIds[0]}`,
      icon: "person-entfernen",
      ton: a.vorbei ? "gelb" : "rot",
      titel: a.vorbei ? `Wer hat am ${tagLang(a.beginn)} unterrichtet?` : `${a.dozentName} fällt am ${tagLang(a.beginn)} aus`,
      text: a.vorbei
        ? `${a.dozentName} hatte den Ausfall gemeldet · ${a.einheiten} · bis zur Klärung gibt es dafür kein Honorar`
        : `${a.einheiten} · absagen, verlegen oder eine Vertretung eintragen`,
      knopf: { text: a.vorbei ? "Klären" : "Entscheiden", href: `/verwaltung/stundenplan?semester=${a.semesterId}` },
    });
  }
  if (ausfall.rest.length > 0) {
    aufgaben.push({
      schluessel: "ausfall-rest",
      icon: "person-entfernen",
      ton: ausfall.rest.some((a) => !a.vorbei) ? "rot" : "gelb",
      titel: anzahl(ausfall.rest.length, "weiterer Ausfall gemeldet", "weitere Ausfälle gemeldet"),
      text: ausfall.rest.map((a) => `${a.dozentName}, ${tagMonat(a.beginn)}`).join(" · "),
      knopf: { text: "Stundenplan", href: `/verwaltung/stundenplan?semester=${ausfall.rest[0].semesterId}` },
    });
  }

  // Abgesagt oder verlegt, aber noch niemandem geschrieben: Sonst steht am Abend jemand vor der Tür.
  const nichtGesagt = aufteilen(mitteilungen, HOECHSTENS_JE_ART);
  for (const m of nichtGesagt.einzeln) {
    aufgaben.push({
      schluessel: `mitteilung-${m.terminId}`,
      icon: "senden",
      ton: "gelb",
      titel: `E-Mail fehlt noch: ${m.satz}`,
      text: "Im Portal steht es schon, die E-Mail an alle Teilnehmer ist vorbereitet.",
      knopf: { text: "E-Mail schreiben", href: `/verwaltung/emails/neu?an=semester:${m.semesterId}&abend=${m.terminId}` },
    });
  }
  if (nichtGesagt.rest.length > 0) {
    aufgaben.push({
      schluessel: "mitteilung-rest",
      icon: "senden",
      ton: "gelb",
      titel: `E-Mail fehlt noch zu ${anzahl(nichtGesagt.rest.length, "weiterem geänderten Abend", "weiteren geänderten Abenden")}`,
      text: "Zu sehen im Stundenplan des jeweiligen Semesters.",
      knopf: { text: "Stundenplan", href: `/verwaltung/stundenplan?semester=${nichtGesagt.rest[0].semesterId}` },
    });
  }

  if (offeneAnmeldungen.length > 0) {
    const namen = offeneAnmeldungen.map((a) => (a.person ? `${a.person.vorname} ${a.person.nachname}` : "Ohne Akte"));
    const aelteste = offeneAnmeldungen[offeneAnmeldungen.length - 1].eingereichtAm;
    const warten = aelteste ? wartetSeit(aelteste, jetzt) : null;
    aufgaben.push({
      schluessel: "anmeldungen",
      icon: "eingang",
      ton: "blau",
      titel: anzahl(offeneAnmeldungen.length, "neue Anmeldung", "neue Anmeldungen"),
      text: [namensListe(namen), warten && (offeneAnmeldungen.length === 1 ? warten : `die älteste ${warten}`)]
        .filter(Boolean)
        .join(" · "),
      bei: darf.entscheiden ? undefined : "Schulleitung",
      knopf: { text: "Ansehen", href: "/verwaltung/anmeldungen" },
    });
  }

  if (honorar) {
    const genehmigen = aufteilen(honorar.zurGenehmigung, HOECHSTENS_JE_ART);
    for (const a of genehmigen.einzeln) {
      aufgaben.push({
        schluessel: `honorar-${a.id}`,
        icon: "honorar",
        ton: "gelb",
        titel: `Honorar von ${a.dozentName} genehmigen`,
        text: `${a.gesamt} · ${a.semester}`,
        knopf: { text: "Prüfen", href: `/verwaltung/honorar/abrechnungen/${a.id}` },
      });
    }
    if (genehmigen.rest.length > 0) {
      aufgaben.push({
        schluessel: "honorar-rest",
        icon: "honorar",
        ton: "gelb",
        titel: anzahl(genehmigen.rest.length, "weiterer Honorar-Antrag wartet", "weitere Honorar-Anträge warten"),
        text: namensListe(genehmigen.rest.map((a) => a.dozentName)),
        knopf: { text: "Ansehen", href: "/verwaltung/honorar/abrechnungen" },
      });
    }
    if (honorar.belegFehlt.length > 0) {
      aufgaben.push({
        schluessel: "honorar-beleg",
        icon: "honorar",
        ton: "rot",
        titel: `${anzahl(honorar.belegFehlt.length, "Zahlungsbeleg", "Zahlungsbelege")} noch nicht bei der Finanzbuchhaltung`,
        text: honorar.fibuEingerichtet
          ? `${namensListe(honorar.belegFehlt.map((a) => a.dozentName))} · bitte nachsenden`
          : "Es ist keine Adresse der Finanzbuchhaltung eingerichtet (Einstellungen → E-Mail-Versand).",
        bei: honorar.fibuEingerichtet || darf.system ? undefined : "Administrator",
        knopf:
          !honorar.fibuEingerichtet && darf.system
            ? { text: "Einrichten", href: "/verwaltung/einstellungen/mailversand" }
            : { text: "Ansehen", href: `/verwaltung/honorar/abrechnungen/${honorar.belegFehlt[0].id}` },
      });
    }
  }

  const erfassung = aufteilen(offen, HOECHSTENS_JE_ART);
  for (const einheit of erfassung.einzeln) {
    const termin = terminVon.get(einheit.terminId);
    if (!termin) continue;
    // Eigene Einheiten erfasst der Dozent dort, wo er es immer tut; alle anderen im Stundenplan.
    const eigene = darf.eigeneErfassung && termin.dozentId === benutzer.id;
    aufgaben.push({
      schluessel: `erfassung-${einheit.terminId}`,
      icon: "erledigen",
      ton: "gelb",
      titel: `Anwesenheit vom ${tagMonat(termin.beginn)} fehlt noch`,
      text: [
        termin.kurseinheit?.fach.bezeichnung,
        termin.thema ?? termin.kurseinheit?.titel,
        erfassungsText(einheit.erfasst, einheit.gesamt, selbstJeTermin.get(einheit.terminId) ?? 0),
      ]
        .filter(Boolean)
        .join(" · "),
      knopf: { text: "Erfassen", href: eigene ? `/dozent#termin-${termin.id}` : `/verwaltung/stundenplan#termin-${termin.id}` },
    });
  }
  if (erfassung.rest.length > 0) {
    const tage = erfassung.rest.flatMap((e) => {
      const termin = terminVon.get(e.terminId);
      return termin ? [tagMonat(termin.beginn)] : [];
    });
    aufgaben.push({
      schluessel: "erfassung-rest",
      icon: "erledigen",
      ton: "gelb",
      titel: `Anwesenheit fehlt noch für ${anzahl(erfassung.rest.length, "weitere Einheit", "weitere Einheiten")}`,
      text: [...new Set(tage)].join(", "),
      knopf: { text: "Stundenplan", href: "/verwaltung/stundenplan" },
    });
  }

  const quote = aufteilen(gefaehrdete, HOECHSTENS_JE_ART);
  for (const { teilnahme, stand } of quote.einzeln) {
    aufgaben.push({
      schluessel: `quote-${teilnahme.id}`,
      icon: "hinweis",
      ton: "rot",
      titel: gefaehrdungTitel(`${teilnahme.person.vorname} ${teilnahme.person.nachname}`, stand),
      text: gefaehrdungText(stand),
      bei: darf.status ? undefined : "Schulleitung",
      knopf: { text: "Akte öffnen", href: `/verwaltung/personen/${teilnahme.person.id}` },
    });
  }
  if (quote.rest.length > 0) {
    const rest = quote.rest;
    aufgaben.push({
      schluessel: "quote-rest",
      icon: "hinweis",
      ton: "rot",
      titel: `${anzahl(rest.length, "weitere Person", "weitere Personen")} mit knapper Anwesenheit`,
      text: namensListe(rest.map((g) => `${g.teilnahme.person.vorname} ${g.teilnahme.person.nachname}`)),
      bei: darf.status ? undefined : "Schulleitung",
      knopf: { text: "Liste", href: "/verwaltung/personen" },
    });
  }

  const gestartet = (folge?.teilnahmen.length ?? 0) > 0;
  if (folge && ueberleitungFaellig({ start: folge.start, gestartet, jetzt, ersteErinnerungTage: ersteErinnerung })) {
    aufgaben.push({
      schluessel: "ueberleitung",
      icon: "ueberleitung",
      ton: "blau",
      titel: `Einladung ins ${folge.bezeichnung} starten`,
      text: `Beginnt am ${kalendertag(folge.start, true)} · am besten bis zum ${kalendertag(einladungEmpfohlenBis(folge.start, ersteErinnerung), false)} einladen`,
      knopf: { text: "Überleitung", href: "/verwaltung/semesterueberleitung" },
    });
  }

  if (emailFehler > 0) {
    aufgaben.push({
      schluessel: "email",
      icon: "hinweis",
      ton: "rot",
      titel: anzahl(emailFehler, "E-Mail nicht zugestellt", "E-Mails nicht zugestellt"),
      text: "Ohne Mail kommt, wer kein Passwort hat, nicht ins Portal.",
      knopf: { text: "Ansehen", href: "/verwaltung/betrieb" },
    });
  }

  if (!aktuelles && darf.semester) {
    aufgaben.push({
      schluessel: "semester",
      icon: "semester",
      ton: "neutral",
      titel: "Kein Semester läuft",
      text: "Legen Sie fest, welches Semester gerade läuft.",
      knopf: { text: "Semester", href: "/verwaltung/semester" },
    });
  }

  // --- Nächster Unterricht --------------------------------------------------
  const abend = naechsterAbend(kommende, jetzt);
  const abendSemester = abend[0]?.semesterId;
  const abendTeilnehmer = !abendSemester
    ? 0
    : abendSemester === aktuelles?.id
      ? teilnahmen.length
      : await prisma.teilnahme.count({ where: { semesterId: abendSemester, ...TEILNAHME_ZAEHLT, person: PERSON_ZAEHLT_AKTIV } });

  // Wer sich für diesen Abend abgemeldet hat; je Person einmal, auch bei zwei Einheiten.
  const abgemeldete = [
    ...new Map(
      abend.flatMap((t) => t.abmeldungen.map((a) => [a.teilnahmeId, `${a.teilnahme.person.vorname} ${a.teilnahme.person.nachname}`] as const)),
    ).values(),
  ];

  // --- Stand des Semesters --------------------------------------------------
  const abende = abendStand(termine, jetzt);
  const schueler = teilnahmen.filter((t) => t.teilnahmeform === "SCHUELER").length;
  const hoerer = teilnahmen.length - schueler;
  const letzterAbendVorbei = abende.letzterAbend !== null && terminVergangen(abende.letzterAbend, jetzt);

  const [zuletzt, lage] = await Promise.all([
    darf.audit ? ladeZuletzt(darf, jetzt) : Promise.resolve([]),
    darf.semester && aktuelles ? ladeSemesterLage(aktuelles.id, jetzt) : Promise.resolve(null),
  ]);

  // Der nächste Schritt des Semesters ist eine Aufgabe wie jede andere, wenn er
  // bei einem selbst liegt. Er steht dann oben und nicht noch einmal am Ablauf.
  const weg = lage ? semesterWeg(lage, { noten: darf.noten }) : null;
  const semesterSchritt = weg?.jetztDran?.bei === "Sie" && weg.jetztDran.ziel ? weg.jetztDran : null;
  if (semesterSchritt?.ziel && lage) {
    const dringend = semesterSchritt.dringlichkeit === "critical";
    const aufgabe: Aufgabe = {
      schluessel: "semester-schritt",
      icon: "semester",
      ton: dringend ? "rot" : "blau",
      titel: semesterSchritt.satz,
      text: [lage.bezeichnung, semesterSchritt.unterzeile].filter(Boolean).join(" · "),
      knopf: semesterSchritt.ziel,
    };
    if (dringend) aufgaben.splice(folgeBegonnen ? 1 : 0, 0, aufgabe);
    else aufgaben.push(aufgabe);
  }

  // Die erste Aufgabe ist „Jetzt dran“, alle weiteren stehen darunter — so ist
  // auf einen Blick klar, womit es losgeht.
  const [erste, ...weitere] = eigenesZuerst(aufgaben);

  return (
    <main>
      {kopf}
      <Inhalt>
      <div className="grid gap-x-8 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 lg:col-start-1 lg:row-start-1">
          {!erste ? (
            <LeererZustand icon="bestaetigt" titel="Nichts zu erledigen">
              Alles auf dem aktuellen Stand.
            </LeererZustand>
          ) : (
            <JetztDranKasten
              // Liegt es bei jemand anderem, ist der Weg dorthin nur ein Angebot.
              leise={erste.bei !== undefined}
              dran={{
                satz: erste.titel,
                bei: erste.bei ?? "Sie",
                unterzeile: erste.text,
                dringlichkeit: erste.ton === "rot" ? "critical" : undefined,
                ziel: erste.knopf,
              }}
            />
          )}
          {weitere.length > 0 && (
            <>
            <Abschnitt titel="Danach zu erledigen" className="mt-7" />
            <Gruppe>
              {weitere.map((aufgabe) => (
                // Knopf neben der Aufgabe, am Handy darunter — sonst bliebe dem Text kaum Platz.
                <div key={aufgabe.schluessel} className="flex min-h-[66px] items-start gap-3 px-4 py-3 sm:items-center">
                  <Symbol icon={aufgabe.icon} ton={aufgabe.ton} />
                  <div className="flex min-w-0 flex-1 flex-col gap-2.5 sm:flex-row sm:items-center sm:gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-ink">{aufgabe.titel}</p>
                      <p className="text-sm text-ink-2">
                        {aufgabe.bei && <span className="font-medium text-ink">Liegt bei der {aufgabe.bei} · </span>}
                        {aufgabe.text}
                      </p>
                    </div>
                    <Link href={aufgabe.knopf.href} className={`${knopf("sekundaer")} w-fit shrink-0`}>
                      {aufgabe.knopf.text}
                    </Link>
                  </div>
                </div>
              ))}
            </Gruppe>
            </>
          )}

          {lage && weg && (
            <>
              <Abschnitt titel={lage.bezeichnung} aktion={<Link href="/verwaltung/semester">Semester</Link>} />
              <Prozessleiste leise label={`Ablauf ${lage.bezeichnung}`} stand={semesterSchritt ? { ...weg, jetztDran: null } : weg} />
            </>
          )}

          {abend.length > 0 && (
            <>
              <Abschnitt titel="Nächster Unterricht" aktion={<Link href="/verwaltung/stundenplan">Stundenplan</Link>} />
              <Gruppe>
                <div className="flex items-start gap-4 px-4 py-4 sm:gap-5">
                  <KalenderBlock datum={abend[0].beginn} className="pt-0.5" />
                  <div className="min-w-0 flex-1">
                    <p className="sr-only">{tagLang(abend[0].beginn)}</p>
                    <ul className="space-y-3">
                      {abend.map((t) => (
                        <li key={t.id} className="grid grid-cols-[3.25rem_minmax(0,1fr)] gap-x-2.5">
                          <span className="text-sm font-semibold tabular-nums text-ink">{uhrzeit(t.beginn)}</span>
                          <span className="min-w-0">
                            <span className="block text-sm font-semibold text-ink">
                              {[t.kurseinheit?.fach.bezeichnung, t.thema ?? t.kurseinheit?.titel].filter(Boolean).join(" · ") ||
                                "Unterricht"}
                            </span>
                            <span className="block text-sm text-ink-2">
                              {[t.dozent ? `${t.dozent.vorname} ${t.dozent.nachname}` : null, t.ende ? `bis ${uhrzeit(t.ende)}` : null]
                                .filter(Boolean)
                                .join(" · ")}
                            </span>
                          </span>
                        </li>
                      ))}
                    </ul>
                    {abgemeldete.length > 0 && (
                      <p className="mt-3 text-sm text-ink">{`${abgemeldete.length} abgemeldet: ${namensListe(abgemeldete, 6)}`}</p>
                    )}
                    <p className="mt-3 text-sm text-ink-2 sm:hidden">
                      {anzahl(abendTeilnehmer, "Teilnehmer", "Teilnehmer")}
                    </p>
                  </div>
                  <span className="hidden shrink-0 text-sm text-ink-2 sm:block">
                    {anzahl(abendTeilnehmer, "Teilnehmer", "Teilnehmer")}
                  </span>
                </div>
              </Gruppe>
            </>
          )}
        </div>

        <aside className="mt-7 min-w-0 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:mt-0">
          {aktuelles && (
            <>
              <Abschnitt titel="Stand" />
              <Gruppe>
                {darf.semester && (
                  <Zeile titel={abendText(abende)} untertitel={zeitraumText(aktuelles.start, aktuelles.ende, abende.wochentag)} />
                )}
                <Zeile
                  href="/verwaltung/personen"
                  titel={anzahl(teilnahmen.length, "Teilnehmer", "Teilnehmer")}
                  untertitel={
                    teilnahmen.length === 0
                      ? "noch niemand zugeordnet"
                      : [schueler > 0 ? `${schueler} Schüler` : null, hoerer > 0 ? `${hoerer} Hörer` : null].filter(Boolean).join(" · ")
                  }
                />
                {termine.some((t) => terminVergangen(t.beginn, jetzt)) &&
                  (gefaehrdete.length > 0 ? (
                    <Zeile
                      href="/verwaltung/personen"
                      titel={`${anzahl(gefaehrdete.length, "Person", "Personen")} gefährdet`}
                      untertitel={`Anwesenheit, Ziel ${schwelle} %`}
                    />
                  ) : (
                    <Zeile titel="Niemand gefährdet" untertitel={`Anwesenheit, Ziel ${schwelle} %`} />
                  ))}
                {darf.noten && abende.letzterAbend && (
                  <Zeile
                    href={letzterAbendVorbei ? "/verwaltung/zeugnisse" : undefined}
                    titel="Noten und Zeugnisse"
                    untertitel={`${letzterAbendVorbei ? "seit" : "ab"} dem letzten Abend am ${tagMonat(abende.letzterAbend)}`}
                  />
                )}
              </Gruppe>
            </>
          )}

          {darf.semester && aktuelles && (
            <>
              <Abschnitt titel="Als Nächstes" />
              <Gruppe>
                {folge ? (
                  <Zeile href={folgeBegonnen ? `/verwaltung/semester?id=${folge.id}` : "/verwaltung/semesterueberleitung"}>
                    <p className="text-sm font-semibold text-ink">{folge.bezeichnung}</p>
                    <p className="text-sm text-ink-2">
                      {folgeBegonnen ? "Hat begonnen am" : "Beginnt am"} {kalendertag(folge.start, true)}.{" "}
                      {folgeBegonnen
                        ? "Noch nicht als laufendes Semester gesetzt."
                        : gestartet
                        ? `Eingeladen sind ${folge.teilnahmen.length}, zugesagt haben ${folge.teilnahmen.filter((t) => t.bestaetigtAm).length}.`
                        : `Die Einladung ins neue Semester am besten bis zum ${kalendertag(einladungEmpfohlenBis(folge.start, ersteErinnerung), false)} starten.`}
                    </p>
                  </Zeile>
                ) : (
                  <Zeile href="/verwaltung/semester" titel="Noch kein Folgesemester" untertitel="Semester anlegen" />
                )}
              </Gruppe>
            </>
          )}
        </aside>

        {zuletzt.length > 0 && (
          <section className="mt-7 min-w-0 lg:col-start-1 lg:row-start-2">
            <Abschnitt titel="Zuletzt" aktion={<Link href="/verwaltung/protokoll">Protokoll</Link>} />
            <Gruppe>
              {zuletzt.map((z, i) => (
                <div key={`${z.am.getTime()}-${i}`} className="flex min-h-10 items-baseline gap-4 px-4 py-2.5 text-sm">
                  <span className="w-12 shrink-0 tabular-nums text-ink-2">{tagMonat(z.am)}</span>
                  <span className="min-w-0 text-ink">{z.text}</span>
                </div>
              ))}
            </Gruppe>
          </section>
        )}
      </div>
      </Inhalt>
    </main>
  );
}

/**
 * „Zuletzt“ aus dem Protokoll: wenige Vorgänge der letzten 30 Tage als Sätze.
 * Das Protokoll selbst nennt nur Kennungen; Namen löst diese Seite nur für
 * Vorgänge auf, die das Konto auch ohne Protokoll sehen darf (Entscheidungen
 * über Anmeldungen nur mit ANMELDUNG_LESEN, die Überleitung nur mit
 * SEMESTER_VERWALTEN). Anonymisierte Personen bleiben ungenannt und außen vor.
 */
async function ladeZuletzt(darf: { anmeldungen: boolean; semester: boolean }, jetzt: Date) {
  const aktionen = [
    ...(darf.anmeldungen ? ["ANMELDUNG_ANGENOMMEN", "ANMELDUNG_ABGELEHNT"] : []),
    "STATUS_GEWECHSELT",
    "ANWESENHEIT_SELBST_BESTAETIGT",
    "ANWESENHEIT_ERFASST",
    ...(darf.semester ? ["SEMESTER_UEBERLEITUNG_GESTARTET", "ABEND_ABGESAGT", "ABEND_ABSAGE_ZURUECKGENOMMEN", "ABEND_VERLEGT"] : []),
  ];
  const eintraege = await prisma.auditLog.findMany({
    where: { aktion: { in: aktionen }, erstelltAm: { gte: new Date(jetzt.getTime() - 30 * TAG_MS) } },
    orderBy: { erstelltAm: "desc" },
    take: 60,
    select: {
      aktion: true,
      objektId: true,
      akteurId: true,
      vorher: true,
      nachher: true,
      erstelltAm: true,
      akteur: { select: { vorname: true, nachname: true } },
    },
  });
  if (eintraege.length === 0) return [];

  const ids = (...arten: string[]) => [
    ...new Set(eintraege.filter((e) => arten.includes(e.aktion) && e.objektId).map((e) => e.objektId as string)),
  ];
  const [anmeldungen, personen, termine, semester, stati] = await Promise.all([
    prisma.anmeldung.findMany({
      where: { id: { in: ids("ANMELDUNG_ANGENOMMEN", "ANMELDUNG_ABGELEHNT") } },
      select: { id: true, person: { select: { vorname: true, nachname: true, statusCode: true } } },
    }),
    prisma.person.findMany({
      where: { id: { in: ids("STATUS_GEWECHSELT") } },
      select: { id: true, vorname: true, nachname: true, statusCode: true },
    }),
    prisma.unterrichtstermin.findMany({
      where: { id: { in: ids("ANWESENHEIT_SELBST_BESTAETIGT", "ANWESENHEIT_ERFASST") } },
      select: { id: true, beginn: true },
    }),
    prisma.semester.findMany({ where: { id: { in: ids("SEMESTER_UEBERLEITUNG_GESTARTET") } }, select: { id: true, bezeichnung: true } }),
    prisma.teilnehmerStatus.findMany({ select: { code: true, bezeichnung: true } }),
  ]);
  const anmeldungVon = new Map(anmeldungen.map((a) => [a.id, a.person]));
  const personVon = new Map(personen.map((p) => [p.id, p]));
  const terminVon = new Map(termine.map((t) => [t.id, t.beginn]));
  const semesterVon = new Map(semester.map((s) => [s.id, s.bezeichnung]));
  const statusName = new Map(stati.map((s) => [s.code, s.bezeichnung]));
  // Diese Wechsel sagt schon ein anderer Eintrag (Anmeldung, Aufnahme, Anonymisierung).
  const stillerWechsel = new Set<string>([STATUS.INTERESSENT, STATUS.ANGENOMMEN, STATUS.ANONYMISIERT]);

  const ereignisse: ZuletztEreignis[] = eintraege.flatMap((e): ZuletztEreignis[] => {
    const [vorher, nachher] = [e.vorher, e.nachher].map((w) => (w && typeof w === "object" && !Array.isArray(w) ? (w as Record<string, unknown>) : {}));
    const id = e.objektId ?? "";
    if (e.aktion === "ANMELDUNG_ANGENOMMEN" || e.aktion === "ANMELDUNG_ABGELEHNT") {
      const person = anmeldungVon.get(id);
      if (!person || person.statusCode === STATUS.ANONYMISIERT) return [];
      const name = `${person.vorname} ${person.nachname}`;
      return [{ art: e.aktion === "ANMELDUNG_ANGENOMMEN" ? "aufgenommen" : "abgelehnt", am: e.erstelltAm, name }];
    }
    if (e.aktion === "STATUS_GEWECHSELT") {
      const person = personVon.get(id);
      const neu = typeof nachher.status === "string" ? nachher.status : "";
      if (!person || person.statusCode === STATUS.ANONYMISIERT || !neu || stillerWechsel.has(neu)) return [];
      return [{ art: "status", am: e.erstelltAm, name: `${person.vorname} ${person.nachname}`, status: statusName.get(neu) ?? neu }];
    }
    if (e.aktion === "ANWESENHEIT_SELBST_BESTAETIGT" || e.aktion === "ANWESENHEIT_ERFASST") {
      const einheit = terminVon.get(id);
      if (!einheit) return [];
      if (e.aktion === "ANWESENHEIT_SELBST_BESTAETIGT") {
        return e.akteurId ? [{ art: "selbst", am: e.erstelltAm, person: e.akteurId, einheit }] : [];
      }
      return [{ art: "erfasst", am: e.erstelltAm, einheit, von: e.akteur ? `${e.akteur.vorname} ${e.akteur.nachname}` : null }];
    }
    if (e.aktion === "ABEND_ABGESAGT" || e.aktion === "ABEND_ABSAGE_ZURUECKGENOMMEN") {
      const art = e.aktion === "ABEND_ABGESAGT" ? "abgesagt" : "findet-statt";
      return typeof nachher.abend === "string" ? [{ art, am: e.erstelltAm, einheit: new Date(`${nachher.abend}T12:00:00Z`) }] : [];
    }
    if (e.aktion === "ABEND_VERLEGT") {
      return typeof vorher.beginn === "string" && typeof nachher.beginn === "string"
        ? [{ art: "verlegt", am: e.erstelltAm, einheit: new Date(vorher.beginn), auf: new Date(nachher.beginn) }]
        : [];
    }
    const bezeichnung = semesterVon.get(id);
    return bezeichnung ? [{ art: "ueberleitung", am: e.erstelltAm, semester: bezeichnung }] : [];
  });

  return zuletztZeilen(ereignisse);
}
