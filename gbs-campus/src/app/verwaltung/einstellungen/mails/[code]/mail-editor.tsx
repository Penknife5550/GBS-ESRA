"use client";

/**
 * GBS Campus — Eine automatische Mail bearbeiten
 *
 * Links Text, Empfänger und An/Aus, rechts die Vorschau mit Beispieldaten. Die
 * Regeln (`pruefeMailText`) laufen schon beim Tippen, damit niemand erst nach
 * dem Speichern erfährt, dass der Anmeldelink fehlt; verlassen darf man sich nur
 * auf die Prüfung am Server.
 *
 * Die Testmail schickt, was gerade im Editor steht — auch ungespeichert, und nur
 * an die eigene Adresse.
 */

import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { sendeAnfrage, type FehlerDetail } from "@/lib/api-client";
import {
  BETREFF_MAX,
  ROLLEN_NAME,
  TEXT_MAX,
  WAEHLBARE_ROLLEN,
  adressenAusText,
  beispielWerte,
  mailDefinition,
  normalisiereText,
  pruefeMailText,
  zerlegeVorlage,
  type AnpassungsFehler,
  type MailCode,
} from "@/lib/mail-vorlagen";
import { Icon } from "@/components/icons";
import { knopf } from "@/components/ui/knopf";
import { kurzmeldung } from "@/components/ui/kurzmeldung";
import { Abschnitt } from "@/components/ui/liste";
import { MeldungsBox, type Meldung } from "@/components/ui/meldung";

type Werte = {
  betreff: string;
  text: string;
  aktiv: boolean;
  rollen: string[];
  kopienAn: string;
  antwortAn: string;
};

type Aktion = "speichern" | "testmail" | "zuruecksetzen";

/** Der Mailserver antwortet manchmal langsam (Zeitgrenzen in `mail-konfiguration.ts`). */
const ZEITGRENZE_TESTMAIL_MS = 90_000;

const EINGABE =
  "mt-1.5 min-h-11 w-full rounded-lg border border-ink-2 bg-card px-3 py-2.5 text-base sm:text-sm aria-[invalid=true]:border-critical lg:min-h-10 lg:py-2";
const KARTE = "rounded-xl bg-card px-4 py-5 ring-1 ring-hairline sm:px-5";

export function MailEditor({
  code,
  stand,
  start,
  absender,
  eigeneAdresse,
  portalAdresse,
  zuletztGeaendert,
}: {
  code: MailCode;
  /** Zeitstempel der gespeicherten Anpassung; geht beim Speichern zurück, damit niemand fremde Änderungen überschreibt. */
  stand: string | null;
  start: Werte;
  /** „Name <Adresse>“ oder null, solange kein Mailversand eingerichtet ist. */
  absender: string | null;
  eigeneAdresse: string;
  portalAdresse: string;
  zuletztGeaendert: string | null;
}) {
  const router = useRouter();
  const def = mailDefinition(code)!;
  const [werte, setWerte] = useState(start);
  const [serverFehler, setServerFehler] = useState<AnpassungsFehler>({});
  const [meldung, setMeldung] = useState<Meldung | null>(null);
  const [laeuft, setLaeuft] = useState<Aktion | null>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);

  const geaendert = JSON.stringify(werte) !== JSON.stringify(start);
  const wieStandard = normalisiereText(werte.betreff) === def.betreff && normalisiereText(werte.text) === def.text;
  const fehler: AnpassungsFehler = {
    ...serverFehler,
    ...pruefeMailText(def, normalisiereText(werte.betreff), normalisiereText(werte.text)),
  };

  useEffect(() => {
    if (!geaendert) return;
    const warnen = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warnen);
    return () => window.removeEventListener("beforeunload", warnen);
  }, [geaendert]);

  function setze<K extends keyof Werte>(feld: K, wert: Werte[K]) {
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
    // Nach dem Neuzeichnen: weiterschreiben, wo der Platzhalter endet.
    requestAnimationFrame(() => {
      feld?.focus();
      feld?.setSelectionRange(von + marke.length, von + marke.length);
    });
  }

  function zeigeFehler(antwort: { meldung: string; details?: FehlerDetail[] }) {
    const felder: AnpassungsFehler = {};
    const ohneFeld: string[] = [];
    for (const d of antwort.details ?? []) {
      if (d.feld) felder[d.feld as keyof AnpassungsFehler] = d.meldung;
      else ohneFeld.push(d.meldung);
    }
    setServerFehler(felder);
    setMeldung({ art: "fehler", text: [antwort.meldung, ...ohneFeld].join(" ") });
    const erstes = Object.keys(felder)[0];
    if (erstes) document.getElementById(`mail-${erstes}`)?.focus();
  }

  async function speichern(e: FormEvent) {
    e.preventDefault();
    setLaeuft("speichern");
    setMeldung(null);
    const antwort = await sendeAnfrage(`/api/einstellungen/mails/${code}`, {
      methode: "PUT",
      rumpf: { ...werte, kopienAn: adressenAusText(werte.kopienAn), stand },
    });
    setLaeuft(null);
    if (!antwort.ok) return zeigeFehler(antwort);
    kurzmeldung.ok(werte.aktiv ? `„${def.bezeichnung}“ ist gespeichert und gilt ab der nächsten Mail.` : `„${def.bezeichnung}“ ist ausgeschaltet.`);
    router.refresh();
  }

  async function testmail() {
    setLaeuft("testmail");
    setMeldung(null);
    const antwort = await sendeAnfrage<{ an: string }>(`/api/einstellungen/mails/${code}/testmail`, {
      methode: "POST",
      rumpf: { betreff: werte.betreff, text: werte.text },
      zeitgrenzeMs: ZEITGRENZE_TESTMAIL_MS,
    });
    setLaeuft(null);
    if (!antwort.ok) return zeigeFehler(antwort);
    setMeldung({
      art: "ok",
      text:
        `Die Testmail ist unterwegs an ${antwort.daten.an}. Sie enthält Beispieldaten.` +
        (geaendert ? " Ihre Änderungen sind noch nicht gespeichert." : ""),
    });
  }

  async function zuruecksetzen() {
    if (!stand) {
      // Nichts gespeichert — nur das Getippte verwerfen.
      setWerte((w) => ({ ...w, betreff: def.betreff, text: def.text }));
      setServerFehler({});
      setMeldung(null);
      return;
    }
    if (!confirm("Betreff und Text auf den Standard zurücksetzen? Ihre Fassung steht danach nur noch im Protokoll. Die Empfänger bleiben.")) return;
    setLaeuft("zuruecksetzen");
    setMeldung(null);
    const antwort = await sendeAnfrage(`/api/einstellungen/mails/${code}/zuruecksetzen`, { methode: "POST", rumpf: { stand } });
    setLaeuft(null);
    if (!antwort.ok) return zeigeFehler(antwort);
    kurzmeldung.ok(`„${def.bezeichnung}“ hat wieder den Standardtext.`);
    router.refresh();
  }

  const anSchule = def.empfaenger.art === "ROLLEN";

  return (
    <form onSubmit={speichern} noValidate aria-busy={laeuft !== null} className="grid items-start gap-x-8 gap-y-7 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
      <div className="min-w-0">
        <Abschnitt titel="Text" />
        <div className={KARTE}>
          <Feld id="betreff" label="Betreff" fehler={fehler.betreff}>
            <input
              id="mail-betreff"
              type="text"
              value={werte.betreff}
              maxLength={BETREFF_MAX}
              onChange={(e) => setze("betreff", e.target.value)}
              aria-invalid={fehler.betreff ? true : undefined}
              aria-describedby={fehler.betreff ? "mail-betreff-hinweis" : undefined}
              className={EINGABE}
            />
          </Feld>
          <div className="mt-5">
            <Feld id="text" label="Text" fehler={fehler.text}>
              <textarea
                ref={textRef}
                id="mail-text"
                value={werte.text}
                maxLength={TEXT_MAX}
                rows={16}
                onChange={(e) => setze("text", e.target.value)}
                aria-invalid={fehler.text ? true : undefined}
                aria-describedby={fehler.text ? "mail-text-hinweis" : undefined}
                className={`${EINGABE} leading-relaxed`}
              />
            </Feld>
          </div>

          <fieldset className="mt-4">
            <legend className="text-sm font-semibold">Platzhalter</legend>
            <p className="mt-0.5 text-sm text-ink-2">
              Das Portal setzt hier die echten Angaben ein. Ein Klick fügt den Platzhalter an der Schreibmarke ein.
            </p>
            <ul className="mt-2 divide-y divide-hairline">
              {def.platzhalter.map((p) => (
                <li key={p.name} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                  <button
                    type="button"
                    onClick={() => fuegeEin(p.name)}
                    aria-label={`Platzhalter ${p.name} einfügen`}
                    className={`${knopf("sekundaer", "klein")} font-mono text-xs`}
                  >
                    <Icon name="plus" className="h-3.5 w-3.5" />
                    {`{{${p.name}}}`}
                  </button>
                  <span className="min-w-0 text-sm text-ink-2">
                    {p.beschreibung}
                    {p.pflicht && <span className="font-medium text-ink"> · muss im Text bleiben</span>}
                  </span>
                </li>
              ))}
            </ul>
          </fieldset>
          {!wieStandard && (
            <details className="group mt-3 border-t border-hairline pt-3">
              <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1.5 text-sm font-medium underline underline-offset-2 lg:min-h-0 [&::-webkit-details-marker]:hidden">
                Standardtext ansehen
                <Icon name="aufklappen" className="h-4 w-4 transition-transform group-open:rotate-180" />
              </summary>
              <div className="mt-2 rounded-lg bg-surface px-4 py-3 text-sm">
                <p className="font-semibold">{def.betreff}</p>
                <p className="mt-2 whitespace-pre-wrap wrap-break-word">{def.text}</p>
              </div>
            </details>
          )}
        </div>

        <Abschnitt titel="Empfänger" />
        <div className={KARTE}>
          {def.empfaenger.art === "PERSON" ? (
            <p className="text-sm">
              Geht an <span className="font-semibold">{def.empfaenger.wer}</span>.
              {!def.kopieMoeglich && ` Eine Kopie ist nicht möglich, ${def.kopieGrund ?? "weil die Mail persönlich ist"}.`}
            </p>
          ) : (
            <fieldset aria-describedby={fehler.rollen ? "mail-rollen-hinweis" : undefined}>
              <legend className="text-sm font-semibold">Geht an alle mit der Rolle</legend>
              <div className="mt-2 flex flex-wrap gap-x-6 gap-y-1">
                {WAEHLBARE_ROLLEN.map((rolle, i) => (
                  <label key={rolle} className="flex min-h-11 items-center gap-2.5 text-sm lg:min-h-8">
                    <input
                      id={i === 0 ? "mail-rollen" : undefined}
                      type="checkbox"
                      checked={werte.rollen.includes(rolle)}
                      onChange={(e) =>
                        setze("rollen", WAEHLBARE_ROLLEN.filter((r) => (r === rolle ? e.target.checked : werte.rollen.includes(r))))
                      }
                      className="h-5 w-5 accent-action"
                    />
                    {ROLLEN_NAME[rolle] ?? rolle}
                  </label>
                ))}
              </div>
              {fehler.rollen && (
                <p id="mail-rollen-hinweis" className="mt-1 text-sm text-critical">
                  {fehler.rollen}
                </p>
              )}
            </fieldset>
          )}

          {def.kopieMoeglich && (
            <div className="mt-5">
              <Feld
                id="kopienAn"
                label={anSchule ? "Weitere Adressen" : "Kopie an"}
                zusatz="(optional)"
                fehler={fehler.kopienAn}
                hinweis={
                  (anSchule ? "Zusätzlich zu den Rollen, auch ohne Konto im Portal. " : "Die Schule bekommt jede dieser Mails mit. ") +
                  "Mehrere mit Komma trennen. Die Mail enthält Namen — bitte nur Adressen der Schule."
                }
              >
                <input
                  id="mail-kopienAn"
                  type="text"
                  inputMode="email"
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  value={werte.kopienAn}
                  onChange={(e) => setze("kopienAn", e.target.value)}
                  aria-invalid={fehler.kopienAn ? true : undefined}
                  aria-describedby="mail-kopienAn-hinweis"
                  className={EINGABE}
                />
              </Feld>
            </div>
          )}

          {def.antwortMoeglich && (
            <div className="mt-5">
              <Feld
                id="antwortAn"
                label="Antworten gehen an"
                zusatz="(optional)"
                fehler={fehler.antwortAn}
                hinweis="Leer gelassen gilt die Antwortadresse aus dem E-Mail-Versand."
              >
                <input
                  id="mail-antwortAn"
                  type="email"
                  autoComplete="off"
                  value={werte.antwortAn}
                  onChange={(e) => setze("antwortAn", e.target.value)}
                  aria-invalid={fehler.antwortAn ? true : undefined}
                  aria-describedby="mail-antwortAn-hinweis"
                  className={EINGABE}
                />
              </Feld>
            </div>
          )}
        </div>

        <Abschnitt titel="Versand" />
        <div className={KARTE}>
          {def.immerAn ? (
            <p className="flex gap-3 text-sm">
              <Icon name="bestaetigt" className="mt-0.5 h-[18px] w-[18px] shrink-0 text-ok" />
              <span>
                <span className="font-semibold">Lässt sich nicht ausschalten.</span> {def.immerAn}
              </span>
            </p>
          ) : (
            <>
              <label className="flex min-h-11 items-center gap-3 text-sm font-semibold lg:min-h-0">
                <input
                  id="mail-aktiv"
                  type="checkbox"
                  checked={werte.aktiv}
                  onChange={(e) => setze("aktiv", e.target.checked)}
                  className="h-5 w-5 accent-action"
                />
                Diese Mail verschicken
              </label>
              {!werte.aktiv && <p className="mt-2 rounded-lg bg-wait-soft px-3 py-2 text-sm">{def.wennAus}</p>}
            </>
          )}
        </div>

        <MeldungsBox meldung={meldung} className="mt-5" />
        <div className="mt-5 flex flex-wrap items-center gap-2">
          <button type="submit" disabled={laeuft !== null || !geaendert} className={knopf("primaer")}>
            {laeuft === "speichern" ? "Wird gespeichert …" : "Speichern"}
          </button>
          <button type="button" onClick={testmail} disabled={laeuft !== null} className={knopf("sekundaer")}>
            <Icon name="senden" className="h-4 w-4" />
            {laeuft === "testmail" ? "Wird verschickt …" : "Testmail an mich"}
          </button>
          {!wieStandard && (
            <button type="button" onClick={zuruecksetzen} disabled={laeuft !== null} className={knopf("leise")}>
              {laeuft === "zuruecksetzen" ? "Wird zurückgesetzt …" : "Auf Standardtext zurücksetzen"}
            </button>
          )}
        </div>
        <p className="mt-3 text-sm text-ink-2">
          Die Testmail geht an {eigeneAdresse}, mit dem Text, der gerade oben steht.
          {zuletztGeaendert && ` ${zuletztGeaendert}`}
        </p>
      </div>

      <Vorschau code={code} betreff={werte.betreff} text={werte.text} absender={absender} portalAdresse={portalAdresse} />
    </form>
  );
}

/** So kommt die Mail an — mit Beispieldaten, die eingesetzten Werte hervorgehoben. */
function Vorschau({
  code,
  betreff,
  text,
  absender,
  portalAdresse,
}: {
  code: MailCode;
  betreff: string;
  text: string;
  absender: string | null;
  portalAdresse: string;
}) {
  const werte = useMemo(() => beispielWerte(mailDefinition(code)!, portalAdresse), [code, portalAdresse]);

  const eingesetzt = (vorlage: string): ReactNode =>
    zerlegeVorlage(normalisiereText(vorlage)).map((teil, i) => {
      if (teil.art === "text") return <span key={i}>{teil.text}</span>;
      const wert = werte[teil.name];
      return wert === undefined ? (
        <mark key={i} className="rounded bg-critical-soft px-0.5 text-critical">{`{{${teil.name}}}`}</mark>
      ) : (
        <mark key={i} className="rounded bg-info-soft px-0.5 text-ink">
          {wert}
        </mark>
      );
    });

  return (
    <aside aria-label="Vorschau" className="min-w-0 lg:sticky lg:top-20">
      <Abschnitt titel="Vorschau" />
      <div className="overflow-hidden rounded-xl bg-card ring-1 ring-hairline">
        <div className="border-b border-hairline bg-surface px-4 py-3">
          <p className="truncate text-xs text-ink-2">{absender ? `Von: ${absender}` : "Von: noch kein E-Mail-Versand eingerichtet"}</p>
          <p className="mt-1 text-sm font-semibold wrap-break-word">{eingesetzt(betreff)}</p>
        </div>
        <p className="whitespace-pre-wrap px-4 py-4 text-sm leading-relaxed wrap-break-word">{eingesetzt(text)}</p>
      </div>
      <p className="mt-2 text-sm text-ink-2">Die farbig hinterlegten Stellen sind Beispiele.</p>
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
      <label htmlFor={`mail-${id}`} className="block text-sm font-semibold">
        {label} {zusatz && <span className="font-normal text-ink-2">{zusatz}</span>}
      </label>
      {children}
      {(fehler || hinweis) && (
        <p id={`mail-${id}-hinweis`} className={`mt-1 text-sm ${fehler ? "text-critical" : "text-ink-2"}`}>
          {fehler ?? hinweis}
        </p>
      )}
    </div>
  );
}
