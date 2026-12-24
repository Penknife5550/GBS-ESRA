"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { sendeAnfrage } from "@/lib/api-client";
import { ANWESENHEIT, ANWESENHEIT_OPTIONEN, anwesenheitName, zaehltAlsTeilgenommen, type QuoteModellA } from "@/lib/stundenplan";
import { istSelbstStatusErlaubt } from "@/lib/selbstbestaetigung";
import { QuoteAmpel } from "@/components/ui/quote-ampel";
import { Abschnitt, Gruppe } from "@/components/ui/liste";
import { MeldungsBox, type Meldung } from "@/components/ui/meldung";
import { JetztDranKasten } from "@/components/ui/prozessleiste";
import { StatusPunkt, type StatusTon } from "@/components/ui/status-punkt";
import { abendeJetzt } from "@/lib/klarer-weg";
import { AbmeldeKnopf } from "./abmelde-knopf";
import { TeamsLink } from "./links";

export type AbendEinheit = {
  id: string;
  /** „19:00“ */
  zeit: string;
  fach: string | null;
  /** Kurzes Thema, z. B. „Genesis 12–50“. */
  thema: string | null;
  istVergangen: boolean;
  status: string | null;
  /** Ist er false, hat die Schule den Abend erfasst — für den Teilnehmer nur zum Nachlesen. */
  darfBestaetigen: boolean;
  faelltAus: boolean;
  /** „verlegt vom …“ und der Hinweis der Schule, "" wenn sich nichts geändert hat. */
  aenderung: string;
  aufzeichnungLink: string | null;
  abgemeldet: boolean;
};
export type AbendTag = {
  schluessel: string;
  /** „Dienstag, 22. September“ */
  titel: string;
  einheiten: AbendEinheit[];
  /** Abmelden für den Abend; null, wenn er begonnen hat oder ausfällt. */
  abmelden: { terminId: string; abgemeldet: boolean } | null;
  /** Nur beim nächsten Abend. */
  onlineLink: string | null;
};
export type AnwesenheitGruppe = {
  semesterBezeichnung: string;
  teilnahmeId: string;
  /** Die eigene Quote (Modell A); null, solange im Semester noch kein Abend gehalten ist. */
  quote: QuoteModellA | null;
  tage: AbendTag[];
};

// Bewusst Knöpfe statt eines <select>: Ein Klick ist eine eindeutige, gewollte
// Aktion. Ein Auswahlfeld dagegen speichert bei Tastaturbedienung schon beim
// Durchtippen jeden übersprungenen Wert (WCAG 3.2.2) — hier soll nur gespeichert
// werden, was der Teilnehmer wirklich anklickt.
// Nur, was ein Teilnehmer selbst bestätigen darf (SELBST_STATUS).
const OPTIONEN = ANWESENHEIT_OPTIONEN.filter((o) => istSelbstStatusErlaubt(o.wert));

/** Farbe des Punkts: teilgenommen grün, entschuldigt gelb, gefehlt rot, offen grau. */
function anwesenheitPunkt(status: string | null): StatusTon {
  if (!status) return "grau";
  if (zaehltAlsTeilgenommen(status)) return "gruen";
  return status === ANWESENHEIT.ENTSCHULDIGT ? "gelb" : "rot";
}

function grossAnfang(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Alle Abende des Teilnehmers mit Stand und Selbstbestätigung (Seite „Abende“).
 * Über jedem Semester die Quote (Modell A) als Ampel, darunter je Dienstag die
 * Einheiten: gehaltene mit Status, offene mit „Anwesend · Nachgearbeitet“,
 * kommende als „geplant“ mit „Ich kann nicht kommen“, abgesagte als „fällt aus“.
 */
export function AnwesenheitAbschnitt({
  gruppen,
  darfBearbeiten,
}: {
  gruppen: AnwesenheitGruppe[];
  /** Nur mit PERSON_BEARBEITEN_EIGENE erscheinen die Selbstbestätigungs-Knöpfe;
   * die Quote sieht auch ein reines Lese-Konto (PERSON_LESEN_EIGENE). */
  darfBearbeiten: boolean;
}) {
  const router = useRouter();
  // Lokaler Stand je Abend, damit die Auswahl nach dem Speichern stehen bleibt,
  // ohne auf ein Neuladen zu warten.
  const [status, setStatus] = useState<Record<string, string | null>>(() =>
    Object.fromEntries(gruppen.flatMap((g) => g.tage.flatMap((t) => t.einheiten.map((e) => [e.id, e.status])))),
  );
  const [laeuft, setLaeuft] = useState<string | null>(null);
  const [meldung, setMeldung] = useState<Meldung | null>(null);

  // Gehalten, noch kein Eintrag, und die Schule hat nichts erfasst.
  const offene = gruppen
    .flatMap((g) => g.tage.flatMap((t) => t.einheiten))
    .filter((e) => e.istVergangen && e.darfBestaetigen && !status[e.id]);

  async function bestaetigen(terminId: string, neu: string) {
    if (status[terminId] === neu || laeuft) return; // schon so gesetzt oder gerade am Speichern
    const vorher = status[terminId] ?? null;
    setLaeuft(terminId);
    setMeldung(null);
    setStatus((s) => ({ ...s, [terminId]: neu })); // optimistisch
    const antwort = await sendeAnfrage<{ status: string }>("/api/meine-daten/anwesenheit", {
      methode: "POST",
      rumpf: { terminId, status: neu },
    });
    setLaeuft(null);
    if (!antwort.ok) {
      setStatus((s) => ({ ...s, [terminId]: vorher })); // Rücknahme
      setMeldung({ art: "fehler", text: antwort.meldung });
      return;
    }
    setMeldung({ art: "ok", text: "Danke, Ihre Bestätigung ist gespeichert." });
    router.refresh();
  }

  return (
    <div>
      <MeldungsBox meldung={meldung} className="mb-4" />
      {darfBearbeiten && (
        <JetztDranKasten
          className="mb-5 rounded-xl bg-card ring-1 ring-hairline"
          dran={abendeJetzt({ offen: offene.length, ziel: offene.length > 0 ? `#einheit-${offene[0].id}` : null })}
        />
      )}

      {gruppen.map((gruppe, i) => (
        <section key={gruppe.teilnahmeId} className={i > 0 ? "mt-10" : ""}>
          {gruppen.length > 1 && <h2 className="mb-3 text-lg font-semibold text-ink">{gruppe.semesterBezeichnung}</h2>}

          {gruppe.quote && <QuoteAmpel quote={gruppe.quote} sicht="schueler" />}

          {gruppe.tage.length === 0 && (
            <p className="mt-4 text-sm text-ink-2">Für dieses Semester stehen noch keine Abende fest.</p>
          )}

          {gruppe.tage.map((tag) => (
            <div key={tag.schluessel} className="mt-6">
              <Abschnitt titel={tag.titel} />
              <Gruppe>
                {tag.einheiten.map((einheit) => {
                  const aktuell = status[einheit.id] ?? null;
                  const zeigeKnoepfe = darfBearbeiten && einheit.darfBestaetigen;
                  const herkunft =
                    einheit.faelltAus || !einheit.istVergangen
                      ? null
                      : aktuell
                        ? einheit.darfBestaetigen
                          ? "selbst bestätigt"
                          : "von der Schule erfasst"
                        : einheit.abgemeldet
                          ? "Sie hatten sich abgemeldet"
                          : null;
                  const unterzeile = [einheit.thema, einheit.aenderung, herkunft].filter(Boolean).join(" · ");
                  return (
                    <div key={einheit.id} id={`einheit-${einheit.id}`} className="flex min-h-12 scroll-mt-24 flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5">
                      <div className="min-w-0 flex-1 basis-44">
                        <p className="text-base font-medium text-ink lg:text-sm">
                          {[einheit.zeit, einheit.fach ?? "Unterricht"].join(" · ")}
                        </p>
                        {unterzeile && <p className="text-sm text-ink-2">{unterzeile}</p>}
                      </div>
                      {einheit.aufzeichnungLink && (
                        <TeamsLink href={einheit.aufzeichnungLink} klein>
                          Aufzeichnung ansehen
                        </TeamsLink>
                      )}
                      {einheit.faelltAus ? (
                        <StatusPunkt ton="rot">fällt aus</StatusPunkt>
                      ) : !einheit.istVergangen ? (
                        <span className="shrink-0 text-sm text-ink-2">geplant</span>
                      ) : zeigeKnoepfe ? (
                        <div
                          role="group"
                          aria-label={`Meine Anwesenheit am ${tag.titel}, ${einheit.zeit}`}
                          className="flex w-full rounded-lg bg-neutral-soft p-0.5 sm:w-auto"
                        >
                          {OPTIONEN.map((o) => {
                            const aktiv = aktuell === o.wert;
                            return (
                              <button
                                key={o.wert}
                                type="button"
                                onClick={() => bestaetigen(einheit.id, o.wert)}
                                disabled={laeuft === einheit.id}
                                aria-pressed={aktiv}
                                className={`h-10 flex-1 rounded-lg px-3 text-sm font-medium disabled:opacity-60 sm:flex-none ${
                                  aktiv
                                    ? "bg-card text-ink ring-1 ring-hairline"
                                    : "text-ink-2 hover:text-ink"
                                }`}
                              >
                                {grossAnfang(o.label)}
                              </button>
                            );
                          })}
                        </div>
                      ) : (
                        <StatusPunkt ton={anwesenheitPunkt(aktuell)}>
                          {aktuell ? anwesenheitName(aktuell) : "noch offen"}
                        </StatusPunkt>
                      )}
                    </div>
                  );
                })}
                {(tag.onlineLink || (tag.abmelden && darfBearbeiten)) && (
                  <div className="flex flex-wrap items-start gap-2 px-4 py-2.5">
                    {tag.onlineLink && (
                      <TeamsLink href={tag.onlineLink} klein>
                        Online teilnehmen
                      </TeamsLink>
                    )}
                    {tag.abmelden && darfBearbeiten && <AbmeldeKnopf {...tag.abmelden} tag={tag.titel} klein />}
                  </div>
                )}
              </Gruppe>
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}
