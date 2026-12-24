import type { ReactNode } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { hatRecht, ladeMitRecht } from "@/lib/berechtigung";
import { RECHT } from "@/lib/constants";
import { zahl } from "@/lib/einstellungen";
import { alsTagText, deutscherTag, rueckmeldeFrist, rueckmeldeStand, semesterHatBegonnen } from "@/lib/semester";
import { PERSON_ZAEHLT_AKTIV, TEILNAHME_ZAEHLT } from "@/lib/teilnahme-filter";
import { TERMIN_FINDET_STATT } from "@/lib/termin-filter";
import { gruppiereAbende, kurzTitel } from "@/lib/abendplan";
import { einladungsZeitleiste, kalenderTagMonat, kurzZeitraum, ordneSemester } from "@/lib/semesterplan";
import { Hinweis, LeererZustand } from "@/components/ui/hinweis";
import { knopf } from "@/components/ui/knopf";
import { Abschnitt, Gruppe } from "@/components/ui/liste";
import { JetztDranKasten, Prozessleiste } from "@/components/ui/prozessleiste";
import { Inhalt, Seitenkopf } from "@/components/ui/seitenkopf";
import { semesterWechsel, semesterWeg } from "@/lib/klarer-weg";
import { ladeSemesterLage } from "@/lib/semester-lage-io";
import { StatusPunkt, type StatusTon } from "@/components/ui/status-punkt";
import { AlsLaufendKnopf, NeuesSemester, SemesterAktionen } from "./semester-aktionen";
import { SemesterUmschalter } from "./semester-umschalter";
import { Zeitleiste } from "./zeitleiste";

export const metadata = { title: "Semester" };
export const dynamic = "force-dynamic";

const WOCHENTAG = ["sonntags", "montags", "dienstags", "mittwochs", "donnerstags", "freitags", "samstags"];

type SemesterZeile = {
  id: string;
  bezeichnung: string;
  start: Date;
  ende: Date;
  istAktuell: boolean;
  lehrjahr: number | null;
  halbjahr: number | null;
};

/**
 * Semester: links die Semester — das laufende und das nächste markiert —, rechts
 * das gewählte (`?id=`) mit seinem Ablauf (Prozessleiste), Rahmen und Fächern.
 * Darunter der Weg ins nächste Semester als Zeitleiste mit den echten Daten.
 * „Neues Semester“ und „Bearbeiten“ öffnen das Formular im Blatt.
 *
 * Genau ein Semester läuft. Es bestimmt, wen die Teilnehmerliste zeigt und
 * welchem Semester eine eingehende Anmeldung zugeordnet wird — außer ein anderes
 * Semester hat gerade ein offenes Anmeldefenster, dann gilt dieses.
 */
export default async function SemesterSeite({ searchParams }: { searchParams: Promise<{ id?: string }> }) {
  const benutzer = await ladeMitRecht(RECHT.SEMESTER_VERWALTEN);
  if (!benutzer) redirect("/anmelden");

  const sp = await searchParams;
  const jetzt = new Date();
  const semester = await prisma.semester.findMany({ orderBy: { start: "asc" } });
  const { laufend, naechstes, aktuelle, fruehere } = ordneSemester(semester, jetzt);
  const gewaehlt = semester.find((s) => s.id === sp.id) ?? laufend ?? aktuelle[0] ?? fruehere[0] ?? null;

  const kopf = (
    <Seitenkopf titel="Semester" aktionen={<NeuesSemester />}>
      <SemesterUmschalter aktiv="semester" />
    </Seitenkopf>
  );

  if (!gewaehlt) {
    return (
      <main>
        {kopf}
        <Inhalt breite="lesen">
          <LeererZustand icon="ebenen" titel="Noch ist kein Semester angelegt">
            „Neues Semester“ oben rechts legt das erste an.
          </LeererZustand>
        </Inhalt>
      </main>
    );
  }

  // Ein Blick auf das gewählte Semester: Teilnehmer (für das Semester Abgemeldete
  // zählen nicht), Abende und Fächer.
  const [lage, teilnahmen, termine, kurseinheiten] = await Promise.all([
    ladeSemesterLage(gewaehlt.id, jetzt),
    prisma.teilnahme.groupBy({
      by: ["teilnahmeform"],
      where: { semesterId: gewaehlt.id, ...TEILNAHME_ZAEHLT },
      _count: { _all: true },
    }),
    prisma.unterrichtstermin.findMany({
      where: { semesterId: gewaehlt.id, ...TERMIN_FINDET_STATT },
      select: { beginn: true, kurseinheitId: true },
    }),
    prisma.kurseinheit.findMany({
      where: {
        aktiv: true,
        ...(gewaehlt.lehrjahr !== null && gewaehlt.halbjahr !== null
          ? { jahrgangsjahr: gewaehlt.lehrjahr, halbjahr: gewaehlt.halbjahr }
          : { termine: { some: { semesterId: gewaehlt.id } } }),
      },
      orderBy: { sortierung: "asc" },
      select: { id: true, titel: true, stunden: true, fach: { select: { bezeichnung: true } } },
    }),
  ]);

  const anzahl = (form: string) => teilnahmen.find((t) => t.teilnahmeform === form)?._count._all ?? 0;
  const teilnehmerGesamt = teilnahmen.reduce((summe, t) => summe + t._count._all, 0);
  const schueler = anzahl("SCHUELER");
  const hoerer = anzahl("HOERER");

  const abende = gruppiereAbende(termine, jetzt);
  const gehalten = abende.filter((a) => a.einheiten.some((e) => e.beginn.getTime() <= jetzt.getTime())).length;
  const wochentage = new Set(abende.map((a) => new Date(`${a.tag}T12:00:00Z`).getUTCDay()));
  const wochentag = wochentage.size === 1 ? WOCHENTAG[[...wochentage][0]] : null;

  const zustand = (s: SemesterZeile): { ton: StatusTon; text: string } | null => {
    if (s.istAktuell) return { ton: "gruen", text: "läuft" };
    if (s.id === naechstes?.id) return { ton: "blau", text: "als Nächstes" };
    return null;
  };
  const kopfZustand: { ton: StatusTon; text: string } = gewaehlt.istAktuell
    ? { ton: "gruen", text: abende.length > 0 ? `läuft · Abend ${gehalten} von ${abende.length}` : "läuft" }
    : gewaehlt.id === naechstes?.id && !semesterHatBegonnen(gewaehlt.start, jetzt)
      ? { ton: "blau", text: `als Nächstes · beginnt am ${kalenderTagMonat(gewaehlt.start)}` }
      : semesterHatBegonnen(gewaehlt.start, jetzt)
        ? { ton: "grau", text: fruehere.some((s) => s.id === gewaehlt.id) ? "vorbei" : "begonnen" }
        : { ton: "grau", text: "geplant" };

  const anmeldung =
    gewaehlt.anmeldungVon || gewaehlt.anmeldungBis
      ? `${gewaehlt.anmeldungVon ? `ab ${deutscherTag(gewaehlt.anmeldungVon)}` : "jederzeit"} bis ${
          gewaehlt.anmeldungBis ? deutscherTag(gewaehlt.anmeldungBis) : "offen"
        }`
      : null;

  const weg = lage ? semesterWeg(lage, { noten: hatRecht(benutzer, RECHT.NOTEN_VERWALTEN) }) : null;

  return (
    <main>
      {kopf}
      <Inhalt>
      <div className="flex flex-col gap-8 lg:grid lg:grid-cols-[280px_minmax(0,1fr)] lg:items-start">
        <nav aria-label="Semester" className="order-2 lg:order-none">
          <Abschnitt titel="Alle Semester" />
          <SemesterListe semester={aktuelle} gewaehltId={gewaehlt.id} zustand={zustand} />
          {fruehere.length > 0 && (
            <>
              <Abschnitt titel="Frühere" />
              <SemesterListe semester={fruehere} gewaehltId={gewaehlt.id} zustand={zustand} />
            </>
          )}
        </nav>

        <section aria-labelledby="semester-titel" className="order-1 min-w-0 lg:order-none">
          <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
            <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-4 gap-y-1">
              <h2 id="semester-titel" className="text-xl font-bold tracking-titel text-ink">
                {gewaehlt.bezeichnung}
              </h2>
              <StatusPunkt ton={kopfZustand.ton}>{kopfZustand.text}</StatusPunkt>
            </div>
            <SemesterAktionen
              semester={{
                id: gewaehlt.id,
                bezeichnung: gewaehlt.bezeichnung,
                istAktuell: gewaehlt.istAktuell,
                felder: {
                  code: gewaehlt.code,
                  bezeichnung: gewaehlt.bezeichnung,
                  start: alsTagText(gewaehlt.start),
                  ende: alsTagText(gewaehlt.ende),
                  anmeldungVon: alsTagText(gewaehlt.anmeldungVon),
                  anmeldungBis: alsTagText(gewaehlt.anmeldungBis),
                  lehrjahr: gewaehlt.lehrjahr !== null ? String(gewaehlt.lehrjahr) : "",
                  halbjahr: gewaehlt.halbjahr !== null ? String(gewaehlt.halbjahr) : "",
                },
              }}
              bisherLaufend={laufend?.bezeichnung ?? null}
            />
          </div>

          {weg && (
            <Prozessleiste
              className="mt-4"
              label={`Ablauf ${gewaehlt.bezeichnung}`}
              stand={weg}
              aktion={
                lage?.loestAb != null ? (
                  <AlsLaufendKnopf
                    semester={{ id: gewaehlt.id, bezeichnung: gewaehlt.bezeichnung }}
                    bisherLaufend={laufend?.bezeichnung ?? null}
                  />
                ) : undefined
              }
            />
          )}

          {!laufend && (
            <Hinweis ton="wait" className="mt-4" titel="Zurzeit läuft kein Semester.">
              Solange das so ist, bleibt die Teilnehmerliste leer und neue Anmeldungen bekommen keinen Semesterbezug. Ein
              Semester setzen Sie über „…“ neben „Bearbeiten“ als laufend.
            </Hinweis>
          )}

          <div className="mt-7 grid gap-x-6 lg:grid-cols-2">
            <div>
              <Abschnitt titel="Rahmen" className="lg:mt-0" />
              <Gruppe>
                <Angabe label="Zeitraum">
                  {`${kurzZeitraum(gewaehlt.start, gewaehlt.ende)}${wochentag ? `, ${wochentag}` : ""}`}
                </Angabe>
                <Angabe label="Kursraster">
                  {gewaehlt.lehrjahr !== null && gewaehlt.halbjahr !== null
                    ? `Lehrjahr ${gewaehlt.lehrjahr} · ${gewaehlt.halbjahr === 1 ? "Herbst" : "Frühling"}`
                    : "nicht zugeordnet"}
                </Angabe>
                <Angabe label="Teilnehmer">
                  {teilnehmerGesamt === 0
                    ? "Noch niemand zugeordnet"
                    : `${teilnehmerGesamt} · ${[schueler > 0 ? `${schueler} Schüler` : null, hoerer > 0 ? `${hoerer} Hörer` : null]
                        .filter(Boolean)
                        .join(", ")}`}
                </Angabe>
                {anmeldung && <Angabe label="Anmeldung">{anmeldung}</Angabe>}
                <Angabe label="Kürzel">{gewaehlt.code}</Angabe>
              </Gruppe>
            </div>
            <div className="mt-7 lg:mt-0">
              <Abschnitt titel="Fächer" className="lg:mt-0" />
              {kurseinheiten.length === 0 ? (
                <p className="rounded-xl bg-card ring-1 ring-hairline px-4 py-6 text-center text-sm text-ink-2">
                  {gewaehlt.lehrjahr === null ? "Keinem Platz im Kursraster zugeordnet." : "Für diesen Platz im Kursraster sind keine Fächer hinterlegt."}
                </p>
              ) : (
                <Gruppe>
                  {kurseinheiten.map((k) => (
                    <div key={k.id} className="flex min-h-12 items-center gap-3 px-4 py-2.5">
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium text-ink">{k.fach.bezeichnung}</p>
                        {kurzTitel(k.fach.bezeichnung, k.titel) && (
                          <p className="text-sm text-ink-2">{kurzTitel(k.fach.bezeichnung, k.titel)}</p>
                        )}
                      </div>
                      {k.stunden !== null && (
                        <span className="shrink-0 text-sm tabular-nums text-ink-2">{`${k.stunden} Std.`}</span>
                      )}
                    </div>
                  ))}
                </Gruppe>
              )}
            </div>
          </div>

          {gewaehlt.istAktuell && (
            <InsNaechsteSemester laufend={gewaehlt} naechstes={naechstes} jetzt={jetzt} leise={Boolean(weg?.jetztDran?.ziel)} />
          )}
        </section>
      </div>
      </Inhalt>
    </main>
  );
}

/**
 * Beschriftung links, Wert daneben — wie `WertZeile`, aber mit der schmaleren
 * Beschriftung des Entwurfs (100 px statt 144 px): In der halb breiten Karte
 * „Rahmen“ bricht sonst schon „20 · 15 Schüler, 5 Hörer“ um.
 */
function Angabe({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-11 flex-col justify-center gap-0.5 px-4 py-2.5 sm:flex-row sm:items-center sm:justify-start sm:gap-4">
      <span className="shrink-0 text-sm text-ink-2 sm:w-24">{label}</span>
      <span className="min-w-0 text-sm text-ink">{children}</span>
    </div>
  );
}

function SemesterListe({
  semester,
  gewaehltId,
  zustand,
}: {
  semester: SemesterZeile[];
  gewaehltId: string;
  zustand: (s: SemesterZeile) => { ton: StatusTon; text: string } | null;
}) {
  return (
    <ul className="divide-y divide-hairline overflow-hidden rounded-xl bg-card ring-1 ring-hairline">
      {semester.map((s) => {
        const z = zustand(s);
        const aktiv = s.id === gewaehltId;
        return (
          <li key={s.id}>
            <Link
              href={`/verwaltung/semester?id=${s.id}`}
              aria-current={aktiv ? "page" : undefined}
              className={`block px-4 py-2.5 focus-visible:-outline-offset-2 ${aktiv ? "bg-action-soft" : "hover:bg-surface"}`}
            >
              <span className={`block text-sm text-ink ${z ? "font-semibold" : "font-medium"}`}>{s.bezeichnung}</span>
              <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink-2">
                {z && <StatusPunkt ton={z.ton}>{z.text}</StatusPunkt>}
                {`${kurzZeitraum(s.start, s.ende)}${!z && s.lehrjahr !== null ? ` · Lehrjahr ${s.lehrjahr}` : ""}`}
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Der Weg ins nächste Semester: die Einladung als Zeitleiste mit den echten
 * Daten. Vor dem Start die Zahl der Empfänger, danach der Stand der
 * Rückmeldungen; gestartet wird auf der Seite der Semesterüberleitung (dort die
 * Rückfrage mit der Zahl).
 */
async function InsNaechsteSemester({
  laufend,
  naechstes,
  jetzt,
  leise,
}: {
  laufend: { id: string; bezeichnung: string };
  naechstes: { id: string; bezeichnung: string; start: Date } | null;
  jetzt: Date;
  /** Die Prozessleiste oben hat schon den dunklen Knopf der Seite. */
  leise: boolean;
}) {
  if (!naechstes) {
    return (
      <>
        <Abschnitt titel="Ins nächste Semester" />
        <Hinweis icon="kalender-plus">Es gibt noch kein nächstes Semester. „Neues Semester“ oben rechts legt es an.</Hinweis>
      </>
    );
  }
  if (semesterHatBegonnen(naechstes.start, jetzt)) {
    return (
      <>
        <Abschnitt titel="Ins nächste Semester" />
        <JetztDranKasten leise={leise} dran={semesterWechsel({ bisher: laufend.bezeichnung, neu: { ...naechstes, begonnen: true } })} />
      </>
    );
  }

  const [o1, o2, o3, jahrgang, imZiel] = await Promise.all([
    zahl("SEMESTER_ERINNERUNG_1_TAGE"),
    zahl("SEMESTER_ERINNERUNG_2_TAGE"),
    zahl("SEMESTER_ERINNERUNG_3_TAGE"),
    // Eingeladen wird der Jahrgang des laufenden Semesters (aktiv, nicht
    // abgemeldet) — ohne die, die im Ziel schon eine Teilnahme haben.
    prisma.teilnahme.findMany({
      where: { semesterId: laufend.id, ...TEILNAHME_ZAEHLT, person: PERSON_ZAEHLT_AKTIV },
      select: { personId: true },
    }),
    prisma.teilnahme.findMany({
      where: { semesterId: naechstes.id },
      select: { personId: true, eingeladenAm: true, bestaetigtAm: true, abgemeldetAm: true },
    }),
  ]);
  const imZielIds = new Set(imZiel.map((t) => t.personId));
  const einzuladen = jahrgang.filter((t) => !imZielIds.has(t.personId)).length;
  const eingeladene = imZiel.filter((t) => t.eingeladenAm !== null);
  const eingeladenAm = eingeladene.reduce<Date | null>(
    (frueheste, t) => (t.eingeladenAm && (!frueheste || t.eingeladenAm < frueheste) ? t.eingeladenAm : frueheste),
    null,
  );
  const stand = { dabei: 0, offen: 0, abgemeldet: 0 };
  for (const t of eingeladene) {
    const s = rueckmeldeStand(t);
    if (s === "bestaetigt") stand.dabei++;
    else if (s === "offen") stand.offen++;
    else if (s === "abgemeldet") stand.abgemeldet++;
  }

  const punkte = einladungsZeitleiste({ start: naechstes.start, offsetsTage: [o1, o2, o3], eingeladenAm, jetzt });
  // Hervorgehoben wird der Knopf erst, wenn die Einladung wirklich dran ist.
  const einladungDran = !leise && !eingeladenAm && einzuladen > 0 && punkte[0].wann === "jetzt";

  return (
    <>
      <Abschnitt titel="Ins nächste Semester" />
      <div className="rounded-xl bg-card px-4 py-4 ring-1 ring-hairline sm:px-5">
        <p className="font-semibold text-ink">{`Einladung ins ${naechstes.bezeichnung}`}</p>
        <p className="text-sm text-ink-2">
          {eingeladenAm
            ? `${eingeladene.length} eingeladen: ${stand.dabei} dabei · ${stand.offen} ohne Antwort · ${stand.abgemeldet} abgemeldet.` +
              (einzuladen > 0 ? ` ${einzuladen} ${einzuladen === 1 ? "ist" : "sind"} noch nicht eingeladen.` : "")
            : einzuladen > 0
              ? `Alle ${einzuladen} bekommen eine Mail mit „Ich bin dabei“ oder „Ich bin raus“.`
              : "Alle aus dem laufenden Semester haben dort schon eine Teilnahme."}
        </p>
        <div className="my-5">
          <Zeitleiste punkte={punkte} />
        </div>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-4">
          <Link href="/verwaltung/semesterueberleitung" className={`shrink-0 ${knopf(einladungDran ? "primaer" : "sekundaer")}`}>
            {eingeladenAm ? "Rückmeldungen ansehen" : "Einladung vorbereiten …"}
          </Link>
          <p className="text-sm text-ink-2">
            {eingeladenAm
              ? `Wer bis ${deutscherTag(rueckmeldeFrist(naechstes.start))} nicht antwortet, ist ab Semesterbeginn abgemeldet und lässt sich einzeln wieder aufnehmen.`
              : "Vor dem Versand kommt eine Rückfrage mit der Zahl der Empfänger. Wer nicht antwortet, ist ab Semesterbeginn abgemeldet und lässt sich einzeln wieder aufnehmen."}
          </p>
        </div>
      </div>
    </>
  );
}
