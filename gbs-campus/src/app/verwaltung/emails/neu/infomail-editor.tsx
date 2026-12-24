"use client";

/**
 * GBS Campus — Infomail schreiben
 *
 * Alles auf einer Seite, in der Reihenfolge, in der man denkt: an wen, was, los.
 * Oben läuft „Jetzt dran“ mit. Gruppen stehen immer offen (ein Klick genügt in
 * den meisten Fällen), die Personenliste klappt bei Bedarf auf.
 */

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import type { MitgeteilterStand } from "@/lib/abend-aenderung";
import { sendeAnfrage, type FehlerDetail } from "@/lib/api-client";
import {
  bekommtInfomails,
  beschreibeAuswahl,
  gehoertDazu,
  hakenFuer,
  type AuswahlDaten,
} from "@/lib/gruppen";
import {
  ABBESTELL_PLATZHALTER,
  INFOMAIL_EMPFAENGER_MAX,
  INFOMAIL_PLATZHALTER,
  INFOMAIL_TEXT_MAX,
  dauerText,
  fusszeile,
  istStartText,
  pruefeInfomail,
} from "@/lib/infomail";
import { neueKennung } from "@/lib/kennung";
import { infomailSchreiben } from "@/lib/klarer-weg";
import { BETREFF_MAX, normalisiereText, zerlegeVorlage } from "@/lib/mail-vorlagen";
import { GruppenWahl } from "@/components/auswahl/gruppen-wahl";
import { leereMerkliste, merkliste } from "@/components/auswahl/merkliste";
import { NeueGruppeFeld } from "@/components/auswahl/neue-gruppe-feld";
import { PersonenListe } from "@/components/auswahl/personen-liste";
import { Icon } from "@/components/icons";
import { Blatt } from "@/components/ui/blatt";
import { knopf } from "@/components/ui/knopf";
import { kurzmeldung } from "@/components/ui/kurzmeldung";
import { Abschnitt } from "@/components/ui/liste";
import { MeldungsBox, type Meldung } from "@/components/ui/meldung";
import { Prozessleiste } from "@/components/ui/prozessleiste";

/** Der Mailserver antwortet manchmal langsam (Zeitgrenzen in `mail-konfiguration.ts`). */
const ZEITGRENZE_TESTMAIL_MS = 90_000;

const EINGABE =
  "mt-1.5 min-h-11 w-full rounded-lg border border-ink-2 bg-card px-3 py-2.5 text-base sm:text-sm aria-[invalid=true]:border-critical lg:min-h-10 lg:py-2";
const KARTE = "rounded-xl bg-card px-4 py-5 ring-1 ring-hairline sm:px-5";

const personenText = (n: number) => (n === 1 ? "1 Person" : `${n} Personen`);

type Person = { vorname: string; nachname: string; email: string };
type Felder = { betreff: string; text: string; antwortAn: string };

export function InfomailEditor({
  daten,
  vorgewaehlt,
  ausMerkliste,
  mitteilung,
  start,
  ich,
  absender,
  antwortStandard,
  darfGruppen,
}: {
  daten: AuswahlDaten;
  vorgewaehlt: string[];
  /** Die in der Personenliste Angekreuzten übernehmen. */
  ausMerkliste: boolean;
  /** Welche Absage oder Verlegung der Entwurf nennt; geht mit und schließt die Erinnerung daran. */
  mitteilung?: MitgeteilterStand[];
  start: { betreff: string; text: string };
  ich: Person;
  /** „Name <Adresse>“ oder null, solange kein Mailversand eingerichtet ist. */
  absender: string | null;
  /** Wohin Antworten gehen, wenn man nichts angibt. */
  antwortStandard: string | null;
  darfGruppen: boolean;
}) {
  const router = useRouter();
  const [kennung] = useState(neueKennung);
  const waehlbar = useMemo(() => new Set(daten.personen.filter(bekommtInfomails).map((p) => p.id)), [daten.personen]);
  const [gewaehlt, setGewaehlt] = useState<Set<string>>(
    () => new Set((ausMerkliste ? [...merkliste()] : vorgewaehlt).filter((id) => waehlbar.has(id))),
  );
  const [werte, setWerte] = useState<Felder>({ ...start, antwortAn: "" });
  const [listeOffen, setListeOffen] = useState(false);
  // Leere Felder erst bemängeln, wenn jemand senden wollte.
  const [versucht, setVersucht] = useState(false);
  const [serverFehler, setServerFehler] = useState<Partial<Felder>>({});
  const [meldung, setMeldung] = useState<Meldung | null>(null);
  const [laeuft, setLaeuft] = useState<"testmail" | "senden" | null>(null);
  const [blatt, setBlatt] = useState<"senden" | "gruppe" | null>(null);
  const [gesendet, setGesendet] = useState(false);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const anRef = useRef<HTMLDivElement>(null);

  const gruppen = useMemo(
    () => daten.gruppen.map((g) => ({ ...g, personIds: g.personIds.filter((id) => waehlbar.has(id)) })),
    [daten.gruppen, waehlbar],
  );
  const empfaenger = daten.personen.filter((p) => gewaehlt.has(p.id));
  const mitAbmeldelink = empfaenger.filter((p) => !gehoertDazu(p)).length;
  const abbesteller = daten.personen.length - waehlbar.size;

  const absenderName = `${ich.vorname} ${ich.nachname}`;
  const regeln = pruefeInfomail(normalisiereText(werte.betreff), normalisiereText(werte.text));
  const ohneInhalt = istStartText(werte.text, absenderName);
  const fehler: Partial<Felder> = {
    ...serverFehler,
    ...(regeln.betreff && (versucht || werte.betreff) ? { betreff: regeln.betreff } : {}),
    ...(regeln.text && (versucht || werte.text) ? { text: regeln.text } : {}),
    ...(versucht && ohneInhalt && !regeln.text ? { text: "Zwischen Anrede und Gruß steht noch nichts." } : {}),
  };
  const nachrichtFertig = !regeln.betreff && !regeln.text && !ohneInhalt;

  const geaendert = !gesendet && (werte.betreff !== start.betreff || werte.text !== start.text);
  useEffect(() => {
    if (!geaendert) return;
    const warnen = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warnen);
    return () => window.removeEventListener("beforeunload", warnen);
  }, [geaendert]);

  function setze(feld: keyof Felder, wert: string) {
    setWerte((w) => ({ ...w, [feld]: wert }));
    setServerFehler((f) => ({ ...f, [feld]: undefined }));
    setMeldung(null);
  }

  /** Setzt den Platzhalter an die Schreibmarke im Text. */
  function fuegeEin(name: string) {
    const feld = textRef.current;
    const von = feld?.selectionStart ?? werte.text.length;
    const bis = feld?.selectionEnd ?? von;
    const marke = `{{${name}}}`;
    setze("text", werte.text.slice(0, von) + marke + werte.text.slice(bis));
    requestAnimationFrame(() => {
      feld?.focus();
      feld?.setSelectionRange(von + marke.length, von + marke.length);
    });
  }

  function zeigeFehler(antwort: { meldung: string; details?: FehlerDetail[] }) {
    const felder: Partial<Felder> = {};
    const ohneFeld: string[] = [];
    for (const d of antwort.details ?? []) {
      if (d.feld) felder[d.feld as keyof Felder] = d.meldung;
      else ohneFeld.push(d.meldung);
    }
    setServerFehler(felder);
    setMeldung({ art: "fehler", text: [antwort.meldung, ...ohneFeld].join(" ") });
    const erstes = Object.keys(felder)[0];
    if (erstes) document.getElementById(`infomail-${erstes}`)?.focus();
  }

  /** Sagt, was noch fehlt, und führt dorthin — statt einen Knopf ohne Erklärung zu sperren. */
  function zurRueckfrage() {
    setVersucht(true);
    setMeldung(null);
    if (gewaehlt.size === 0) {
      setMeldung({ art: "fehler", text: "Bitte wählen Sie zuerst aus, wer die E-Mail bekommt." });
      anRef.current?.scrollIntoView({ block: "center" });
    } else if (gewaehlt.size > INFOMAIL_EMPFAENGER_MAX) {
      setMeldung({ art: "fehler", text: `Eine Infomail geht an höchstens ${INFOMAIL_EMPFAENGER_MAX} Personen. Bitte teilen Sie die Auswahl auf.` });
    } else if (regeln.betreff) document.getElementById("infomail-betreff")?.focus();
    else if (regeln.text || ohneInhalt) textRef.current?.focus();
    else setBlatt("senden");
  }

  async function testmail() {
    setVersucht(true);
    if (!nachrichtFertig) return document.getElementById(regeln.betreff ? "infomail-betreff" : "infomail-text")?.focus();
    setLaeuft("testmail");
    setMeldung(null);
    const antwort = await sendeAnfrage<{ an: string }>("/api/infomails/testmail", {
      methode: "POST",
      rumpf: werte,
      zeitgrenzeMs: ZEITGRENZE_TESTMAIL_MS,
    });
    setLaeuft(null);
    if (!antwort.ok) return zeigeFehler(antwort);
    setMeldung({ art: "ok", text: `Die Testmail ist unterwegs an ${antwort.daten.an}. Sonst hat sie niemand bekommen.` });
  }

  async function senden() {
    setLaeuft("senden");
    const antwort = await sendeAnfrage<{ id: string; anzahl: number; ausgelassen: number; mitgeteilt?: boolean }>("/api/infomails", {
      methode: "POST",
      rumpf: { ...werte, id: kennung, personIds: [...gewaehlt], mitteilung },
    });
    setLaeuft(null);
    setBlatt(null);
    if (!antwort.ok) return zeigeFehler(antwort);
    setGesendet(true);
    if (ausMerkliste) leereMerkliste();
    const { id, anzahl, ausgelassen, mitgeteilt } = antwort.daten;
    kurzmeldung.ok(
      `Die E-Mail geht jetzt an ${personenText(anzahl)}.` +
        (ausgelassen > 0 ? ` ${personenText(ausgelassen)} ausgelassen, weil sie keine Infomails mehr bekommen.` : "") +
        (mitgeteilt === false ? " Einige Teilnehmer waren nicht dabei, deshalb bleibt die Erinnerung stehen." : ""),
    );
    router.push(`/verwaltung/emails/${id}`);
  }

  const namen = empfaenger.slice(0, 3).map((p) => `${p.vorname} ${p.nachname}`).join(", ");
  const istGenauEineGruppe = gruppen.some((g) => g.personIds.length === gewaehlt.size && hakenFuer(g.personIds, gewaehlt) === "alle");

  return (
    <>
      <Prozessleiste label="Ablauf der Infomail" stand={infomailSchreiben({ empfaenger: gewaehlt.size, nachrichtFertig })} className="mb-6" />
      <div aria-busy={laeuft !== null} className="grid items-start gap-x-8 gap-y-7 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
        <div className="min-w-0">
          <Abschnitt titel="An" />
          <div ref={anRef} className={KARTE}>
            <GruppenWahl gruppen={gruppen} gewaehlt={gewaehlt} onAendern={setGewaehlt} />

            <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-hairline pt-4">
              <p role="status" className="min-w-0 flex-1 basis-60 text-sm">
                <span className="font-semibold">{gewaehlt.size === 0 ? "Noch niemand ausgewählt" : personenText(gewaehlt.size)}</span>
                {gewaehlt.size > 0 && (
                  <span className="text-ink-2">
                    {" · "}
                    {namen}
                    {gewaehlt.size > 3 && ` und ${gewaehlt.size - 3} weitere`}
                  </span>
                )}
              </p>
              {darfGruppen && gewaehlt.size > 1 && !istGenauEineGruppe && (
                <button type="button" onClick={() => setBlatt("gruppe")} className={knopf("leise", "klein")}>
                  Als Gruppe speichern
                </button>
              )}
              <button type="button" aria-expanded={listeOffen} onClick={() => setListeOffen((o) => !o)} className={knopf("sekundaer", "klein")}>
                <Icon name={listeOffen ? "haken" : "suche"} className="h-4 w-4" />
                {listeOffen ? "Fertig" : "Personen suchen"}
              </button>
            </div>
            {listeOffen && (
              <div className="mt-4">
                <PersonenListe
                  daten={daten}
                  gewaehlt={gewaehlt}
                  onAendern={setGewaehlt}
                  gesperrt={(p) => (waehlbar.has(p.id) ? null : "abbestellt")}
                />
              </div>
            )}
            {abbesteller > 0 && (
              <p className="mt-3 text-sm text-ink-2">
                {abbesteller === 1
                  ? "1 Person, die gerade nicht zur Schule gehört, hat Infomails abbestellt."
                  : `${abbesteller} Personen, die gerade nicht zur Schule gehören, haben Infomails abbestellt.`}
              </p>
            )}
          </div>

          <Abschnitt titel="Nachricht" />
          <div className={KARTE}>
            <Feld id="betreff" label="Betreff" fehler={fehler.betreff}>
              <input
                id="infomail-betreff"
                type="text"
                value={werte.betreff}
                maxLength={BETREFF_MAX}
                autoComplete="off"
                onChange={(e) => setze("betreff", e.target.value)}
                aria-invalid={fehler.betreff ? true : undefined}
                aria-describedby={fehler.betreff ? "infomail-betreff-hinweis" : undefined}
                className={EINGABE}
              />
            </Feld>
            <div className="mt-5">
              <Feld id="text" label="Text" fehler={fehler.text}>
                <textarea
                  ref={textRef}
                  id="infomail-text"
                  value={werte.text}
                  maxLength={INFOMAIL_TEXT_MAX}
                  rows={14}
                  onChange={(e) => setze("text", e.target.value)}
                  aria-invalid={fehler.text ? true : undefined}
                  aria-describedby={fehler.text ? "infomail-text-hinweis" : undefined}
                  className={`${EINGABE} leading-relaxed`}
                />
              </Feld>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-ink-2">
              Einfügen:
              {INFOMAIL_PLATZHALTER.map((p) => (
                <button
                  key={p.name}
                  type="button"
                  onClick={() => fuegeEin(p.name)}
                  aria-label={`Platzhalter ${p.name} einfügen`}
                  className={knopf("sekundaer", "klein")}
                >
                  <Icon name="plus" className="h-3.5 w-3.5" />
                  {p.beschreibung}
                </button>
              ))}
              <span>Das Portal setzt den Namen jeder Person ein.</span>
            </div>
            <div className="mt-5">
              <Feld
                id="antwortAn"
                label="Antworten gehen an"
                zusatz="(optional)"
                fehler={fehler.antwortAn}
                hinweis={antwortStandard ? `Leer gelassen gehen Antworten an ${antwortStandard}.` : undefined}
              >
                <input
                  id="infomail-antwortAn"
                  type="email"
                  value={werte.antwortAn}
                  autoComplete="off"
                  onChange={(e) => setze("antwortAn", e.target.value)}
                  aria-invalid={fehler.antwortAn ? true : undefined}
                  aria-describedby="infomail-antwortAn-hinweis"
                  className={EINGABE}
                />
              </Feld>
            </div>
          </div>

          <MeldungsBox meldung={meldung} className="mt-5" />
          <div className="mt-5 flex flex-wrap items-center gap-2">
            <button type="button" onClick={zurRueckfrage} disabled={laeuft !== null} className={knopf("primaer")}>
              <Icon name="senden" className="h-4 w-4" />
              {gewaehlt.size === 0 ? "Senden …" : `An ${personenText(gewaehlt.size)} senden …`}
            </button>
            <button type="button" onClick={testmail} disabled={laeuft !== null} className={knopf("sekundaer")}>
              {laeuft === "testmail" ? "Wird verschickt …" : "Testmail an mich"}
            </button>
          </div>
        </div>

        <Vorschau
          absender={absender}
          betreff={werte.betreff}
          text={werte.text}
          person={empfaenger[0] ?? ich}
          mitAbmeldelink={empfaenger[0] ? !gehoertDazu(empfaenger[0]) : false}
        />
      </div>

      <Blatt
        offen={blatt === "senden"}
        onSchliessen={() => setBlatt(null)}
        titel={`Jetzt an ${personenText(gewaehlt.size)} senden?`}
        fuss={
          <>
            <button type="button" onClick={() => setBlatt(null)} className={knopf("leise")}>
              Zurück
            </button>
            <button type="button" onClick={senden} disabled={laeuft !== null} className={knopf("primaer")}>
              {laeuft === "senden" ? "Wird übergeben …" : "Jetzt senden"}
            </button>
          </>
        }
      >
        <dl className="space-y-3 text-sm">
          <div>
            <dt className="text-ink-2">An</dt>
            <dd className="font-semibold">{beschreibeAuswahl(gewaehlt, gruppen)}</dd>
          </div>
          <div>
            <dt className="text-ink-2">Betreff</dt>
            <dd className="font-semibold wrap-break-word">{werte.betreff}</dd>
          </div>
        </dl>
        <p className="mt-4 text-sm text-ink-2">
          Jede Person bekommt eine eigene E-Mail und sieht die anderen nicht. Der Versand dauert {dauerText(gewaehlt.size)}; die Seite
          können Sie danach schließen. Zurückholen lässt sich eine verschickte E-Mail nicht.
        </p>
        {mitAbmeldelink > 0 && (
          <p className="mt-3 text-sm text-ink-2">
            {mitAbmeldelink === 1 ? "1 Person gehört" : `${mitAbmeldelink} Personen gehören`} gerade nicht zur Schule. Bei{" "}
            {mitAbmeldelink === 1 ? "ihr" : "ihnen"} steht am Ende ein Link zum Abbestellen.
          </p>
        )}
      </Blatt>

      <Blatt offen={blatt === "gruppe"} onSchliessen={() => setBlatt(null)} titel={`${personenText(gewaehlt.size)} als Gruppe speichern`}>
        {blatt === "gruppe" && (
          <NeueGruppeFeld
            label="Name der Gruppe"
            personIds={[...gewaehlt]}
            onAngelegt={(g) => {
              setBlatt(null);
              kurzmeldung.ok(`Die Gruppe „${g.name}“ ist angelegt. Beim nächsten Mal genügt ein Klick.`);
              router.refresh();
            }}
          />
        )}
      </Blatt>
    </>
  );
}

/** So kommt die Mail bei der ersten ausgewählten Person an, die eingesetzten Namen hervorgehoben. */
function Vorschau({
  absender,
  betreff,
  text,
  person,
  mitAbmeldelink,
}: {
  absender: string | null;
  betreff: string;
  text: string;
  person: Person;
  mitAbmeldelink: boolean;
}) {
  const werte: Record<string, string> = { vorname: person.vorname, nachname: person.nachname };
  return (
    <aside aria-label="Vorschau" className="min-w-0 lg:sticky lg:top-20">
      <Abschnitt titel="Vorschau" />
      <div className="overflow-hidden rounded-xl bg-card ring-1 ring-hairline">
        <div className="border-b border-hairline bg-surface px-4 py-3">
          <p className="truncate text-xs text-ink-2">{absender ? `Von: ${absender}` : "Von: noch kein E-Mail-Versand eingerichtet"}</p>
          <p className="truncate text-xs text-ink-2">An: {person.email}</p>
          <p className="mt-1 text-sm font-semibold wrap-break-word">{betreff || <span className="font-normal text-ink-2">Noch kein Betreff</span>}</p>
        </div>
        <p className="whitespace-pre-wrap px-4 py-4 text-sm leading-relaxed wrap-break-word">
          {zerlegeVorlage(normalisiereText(text)).map((teil, i) =>
            teil.art === "text" ? (
              <span key={i}>{teil.text}</span>
            ) : (
              <mark key={i} className={`rounded px-0.5 ${werte[teil.name] ? "bg-info-soft text-ink" : "bg-critical-soft text-critical"}`}>
                {werte[teil.name] ?? `{{${teil.name}}}`}
              </mark>
            ),
          )}
        </p>
        <p className="whitespace-pre-wrap px-4 pb-4 text-xs text-ink-2 wrap-break-word">
          {fusszeile(mitAbmeldelink ? ABBESTELL_PLATZHALTER : null)}
        </p>
      </div>
      <p className="mt-2 text-sm text-ink-2">
        So bekommt es {person.vorname} {person.nachname}. Die Zeilen unten hängt das Portal an.
      </p>
    </aside>
  );
}

function Feld({
  id,
  label,
  zusatz,
  fehler,
  hinweis,
  children,
}: {
  id: string;
  label: string;
  zusatz?: string;
  fehler?: string;
  hinweis?: string;
  children: ReactNode;
}) {
  return (
    <div>
      <label htmlFor={`infomail-${id}`} className="block text-sm font-semibold">
        {label} {zusatz && <span className="font-normal text-ink-2">{zusatz}</span>}
      </label>
      {children}
      {(fehler || hinweis) && (
        <p id={`infomail-${id}-hinweis`} className={`mt-1 text-sm ${fehler ? "text-critical" : "text-ink-2"}`}>
          {fehler ?? hinweis}
        </p>
      )}
    </div>
  );
}
