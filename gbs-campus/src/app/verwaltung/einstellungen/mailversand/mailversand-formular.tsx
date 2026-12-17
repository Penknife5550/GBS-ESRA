"use client";

/**
 * GBS Campus — Mailversand: Formular der eigenen Seite (P3)
 *
 * 11_SPEC-Mailversand-Einstellungen.md, Abschnitt 5.4. Drei Aktionen:
 *
 *  - „Verbindung prüfen“: die Werte im Formular, ohne zu speichern;
 *  - „Testmail an mich“: über den Zugang, der gerade gilt, an die eigene Adresse;
 *  - „Prüfen und speichern“: Der Server prüft zuerst und speichert nur, was die
 *    Prüfung besteht; danach geht der Sicherheitshinweis hinaus (E-27).
 *
 * Das Passwort kommt nie vom Server. Das Feld zeigt „gespeichert“, solange
 * Server und Benutzer gleich bleiben; ändert sich eins davon, muss es neu
 * eingegeben werden — dieselbe Regel wie auf dem Server
 * (`gespeichertesPasswortGilt`).
 */

import { useState, type FormEvent, type ReactNode } from "react";
import { sendeAnfrage } from "@/lib/api-client";
import { MeldungsBox } from "@/components/ui/meldung";
import {
  FELD_NAMEN,
  PORT_OPTIONEN,
  formularStart,
  meldungAusFehler,
  meldungNachPruefen,
  meldungNachSpeichern,
  meldungNachTestmail,
  passwortPflichtGrund,
  passwortZustand,
  rumpfAusFormular,
  verschluesselungFuerPort,
  type MailFormular,
  type MailMeldung,
  type MailversandAnsicht,
} from "@/lib/mailversand-anzeige";
import type { MailVerschluesselungWert, WarnWeg } from "@/lib/mail-konfiguration";
import { MailStatusKarte } from "./status-karte";

const API = "/api/einstellungen/mailversand";

/**
 * Länger als die üblichen 30 s: Ein Mailserver, der nicht antwortet, hält die
 * Prüfung bis zu den Zeitgrenzen in `mail-konfiguration.ts` auf; beim Speichern
 * kommen der Sicherheitshinweis über den bisherigen Zugang und ggf. sein
 * Rückfall dazu.
 */
const ZEITGRENZE_PRUEFEN_MS = 90_000;
const ZEITGRENZE_SPEICHERN_MS = 180_000;

type Aktion = "pruefen" | "speichern" | "testmail";
type Feldfehler = Partial<Record<keyof MailFormular, string>>;

const FELD_REIHENFOLGE: (keyof MailFormular)[] = [
  "host",
  "port",
  "verschluesselung",
  "benutzer",
  "passwort",
  "absenderName",
  "absenderAdresse",
  "antwortAn",
  "dmsEmail",
];

const EINGABE =
  "mt-1.5 min-h-11 w-full rounded-lg border border-input bg-background px-4 py-2.5 text-sm aria-[invalid=true]:border-credo-rot/60";
const ABSCHNITT = "mb-4 mt-10 text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground";

export function MailversandFormular({
  ansicht: ansichtAnfang,
  eigeneAdresse,
}: {
  ansicht: MailversandAnsicht;
  eigeneAdresse: string;
}) {
  const [ansicht, setAnsicht] = useState(ansichtAnfang);
  const [start, setStart] = useState(() => formularStart(ansichtAnfang));
  const [werte, setWerte] = useState<MailFormular>(start.werte);
  const [aendern, setAendern] = useState(false);
  const [feldfehler, setFeldfehler] = useState<Feldfehler>({});
  const [meldung, setMeldung] = useState<MailMeldung | null>(null);
  const [laeuft, setLaeuft] = useState<Aktion | null>(null);

  const zustand = passwortZustand(werte, start, aendern);
  const pflichtGrund = zustand === "PFLICHT" ? passwortPflichtGrund(start) : null;

  function setze<K extends keyof MailFormular>(feld: K, wert: MailFormular[K]) {
    setWerte((w) => ({ ...w, [feld]: wert }));
    setFeldfehler((f) => ({ ...f, [feld]: undefined }));
  }

  function zeigeFehler(antwort: { meldung: string; details?: { feld?: string; meldung: string }[] }) {
    const { meldung: m, feldfehler: f } = meldungAusFehler(antwort);
    setMeldung(m);
    setFeldfehler(f);
    const erstes = FELD_REIHENFOLGE.find((feld) => f[feld]);
    if (erstes) document.getElementById(`mail-${erstes}`)?.focus();
  }

  async function ladeStand(): Promise<MailversandAnsicht | null> {
    const antwort = await sendeAnfrage<MailversandAnsicht>(API);
    if (!antwort.ok) return null;
    setAnsicht(antwort.daten);
    return antwort.daten;
  }

  async function pruefen() {
    setLaeuft("pruefen");
    setMeldung(null);
    setFeldfehler({});
    const antwort = await sendeAnfrage<
      { verbunden: true } | { verbunden: false; code: string | null; meldung: string; antwort: string | null }
    >(`${API}/pruefen`, { methode: "POST", rumpf: rumpfAusFormular(werte, zustand), zeitgrenzeMs: ZEITGRENZE_PRUEFEN_MS });
    setLaeuft(null);
    if (antwort.ok) setMeldung(meldungNachPruefen(antwort.daten, zustand !== "OHNE_ANMELDUNG"));
    else zeigeFehler(antwort);
  }

  async function speichern(e: FormEvent) {
    e.preventDefault();
    setLaeuft("speichern");
    setMeldung(null);
    setFeldfehler({});
    const antwort = await sendeAnfrage<{
      gespeichert: true;
      aenderungen: string[];
      warnung: { weg: WarnWeg; empfaenger: number; gesendet: number } | null;
    }>(API, { methode: "PUT", rumpf: rumpfAusFormular(werte, zustand), zeitgrenzeMs: ZEITGRENZE_SPEICHERN_MS });

    if (antwort.ok) {
      const neu = await ladeStand();
      if (neu) {
        const neuerStart = formularStart(neu);
        setStart(neuerStart);
        setWerte(neuerStart.werte);
      } else {
        setWerte((w) => ({ ...w, passwort: "" }));
      }
      setAendern(false);
      setLaeuft(null);
      setMeldung(meldungNachSpeichern(antwort.daten));
      return;
    }

    if (antwort.status === 0) {
      // Abgerissen oder zu lange: Ob der Server gespeichert hat, weiß hier niemand.
      // Der Stand oben sagt es, sobald er neu geladen ist.
      await ladeStand();
      setLaeuft(null);
      setMeldung({
        art: "warnung",
        text: `${antwort.meldung} Ob gespeichert wurde, zeigt der Stand oben; er wurde neu geladen.`,
        punkte: [],
        technisch: [],
      });
      return;
    }
    setLaeuft(null);
    zeigeFehler(antwort);
  }

  async function testmail() {
    setLaeuft("testmail");
    setMeldung(null);
    const antwort = await sendeAnfrage<{ an: string; quelle: "OBERFLAECHE" | "ENV" }>(`${API}/testmail`, {
      methode: "POST",
      zeitgrenzeMs: ZEITGRENZE_PRUEFEN_MS,
    });
    setLaeuft(null);
    if (antwort.ok) setMeldung(meldungNachTestmail(antwort.daten));
    else zeigeFehler(antwort);
  }

  const gesperrt = laeuft !== null;
  const dmsGiltGerade = ansicht.aktiv.dms;

  return (
    <>
      <div className="mt-8">
        <MailStatusKarte ansicht={ansicht} variante="seite" />
      </div>

      <form onSubmit={speichern} noValidate aria-busy={gesperrt}>
        {start.hinweis && (
          <p className="mt-6 rounded-lg bg-credo-gelb/15 px-3 py-2 text-sm">{start.hinweis}</p>
        )}

        <h2 className={ABSCHNITT}>Verbindung</h2>
        <Feld feld="host" fehler={feldfehler.host} hinweis="Nur der Name, etwa smtp.ihr-anbieter.de — ohne https://, Port oder Pfad.">
          <input
            id="mail-host"
            type="text"
            value={werte.host}
            onChange={(e) => setze("host", e.target.value)}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            aria-invalid={feldfehler.host ? true : undefined}
            aria-describedby="mail-host-hinweis"
            className={EINGABE}
          />
        </Feld>

        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <Feld feld="port" fehler={feldfehler.port}>
            <select
              id="mail-port"
              value={werte.port}
              onChange={(e) => {
                const port = Number(e.target.value);
                setWerte((w) => ({ ...w, port, verschluesselung: verschluesselungFuerPort(port) }));
                setFeldfehler((f) => ({ ...f, port: undefined, verschluesselung: undefined }));
              }}
              aria-invalid={feldfehler.port ? true : undefined}
              aria-describedby={feldfehler.port ? "mail-port-hinweis" : undefined}
              className={EINGABE}
            >
              {PORT_OPTIONEN.map((o) => (
                <option key={o.port} value={o.port}>
                  {o.text}
                </option>
              ))}
            </select>
          </Feld>

          <fieldset aria-describedby={feldfehler.verschluesselung ? "mail-verschluesselung-hinweis" : undefined}>
            <legend className="block text-sm font-medium">{FELD_NAMEN.verschluesselung}</legend>
            <div className="mt-1.5 flex flex-wrap gap-2">
              {(
                [
                  ["STARTTLS", "STARTTLS"],
                  ["TLS", "SSL/TLS"],
                ] as [MailVerschluesselungWert, string][]
              ).map(([wert, text]) => (
                <label
                  key={wert}
                  className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-4 py-2 text-sm ${
                    werte.verschluesselung === wert ? "border-primary ring-1 ring-primary" : "border-input"
                  }`}
                >
                  <input
                    type="radio"
                    name="mail-verschluesselung"
                    id={wert === "STARTTLS" ? "mail-verschluesselung" : undefined}
                    value={wert}
                    checked={werte.verschluesselung === wert}
                    onChange={() => setze("verschluesselung", wert)}
                    className="accent-primary"
                  />
                  {text}
                </label>
              ))}
            </div>
            {feldfehler.verschluesselung && (
              <p id="mail-verschluesselung-hinweis" className="mt-1 text-xs text-credo-rot">
                {feldfehler.verschluesselung}
              </p>
            )}
          </fieldset>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          Unverschlüsselt geht es nicht: Ohne Verschlüsselung gingen Passwort und Mails offen über die Leitung.
        </p>

        <div className="mt-4">
          <Feld
            feld="benutzer"
            zusatz="(leer: Server ohne Anmeldung)"
            fehler={feldfehler.benutzer}
            hinweis={zustand === "OHNE_ANMELDUNG" ? "Ohne Benutzer meldet sich das Portal nicht am Server an. Das erlauben nur wenige Server." : undefined}
          >
            <input
              id="mail-benutzer"
              type="text"
              value={werte.benutzer}
              onChange={(e) => setze("benutzer", e.target.value)}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              aria-invalid={feldfehler.benutzer ? true : undefined}
              aria-describedby={feldfehler.benutzer || zustand === "OHNE_ANMELDUNG" ? "mail-benutzer-hinweis" : undefined}
              className={EINGABE}
            />
          </Feld>
        </div>

        {zustand !== "OHNE_ANMELDUNG" && (
          <div className="mt-4">
            {zustand === "GESPEICHERT" ? (
              <div>
                <span className="block text-sm font-medium" id="mail-passwort-label">
                  {FELD_NAMEN.passwort}
                </span>
                <div
                  className="mt-1.5 flex min-h-11 items-center gap-3 rounded-lg border border-dashed border-input py-1.5 pl-4 pr-1.5 text-sm"
                  aria-labelledby="mail-passwort-label"
                >
                  <span aria-hidden="true" className="tracking-widest text-muted-foreground">
                    ●●●●●●●●
                  </span>
                  <span className="text-muted-foreground">gespeichert</span>
                  <button
                    type="button"
                    onClick={() => setAendern(true)}
                    className="ml-auto min-h-9 rounded-lg border border-border px-3 py-1 text-sm font-medium"
                  >
                    Ändern
                  </button>
                </div>
              </div>
            ) : (
              <Feld
                feld="passwort"
                fehler={feldfehler.passwort}
                hinweis={zustand === "AENDERN" ? "Leer gelassen bleibt das gespeicherte Passwort." : (pflichtGrund ?? undefined)}
              >
                <div className="flex gap-2">
                  <input
                    id="mail-passwort"
                    type="password"
                    // Nur nach „Ändern“: Dann hat man gerade danach gefragt. Beim Laden
                    // der Seite (Pflichtfeld) bliebe der Fokus sonst hier hängen.
                    autoFocus={zustand === "AENDERN"}
                    value={werte.passwort}
                    onChange={(e) => setze("passwort", e.target.value)}
                    // Sonst trägt der Browser das gespeicherte Portal-Passwort ein.
                    autoComplete="new-password"
                    aria-invalid={feldfehler.passwort ? true : undefined}
                    aria-describedby={
                      feldfehler.passwort || zustand === "AENDERN" || pflichtGrund ? "mail-passwort-hinweis" : undefined
                    }
                    className={EINGABE}
                  />
                  {zustand === "AENDERN" && (
                    <button
                      type="button"
                      onClick={() => {
                        setAendern(false);
                        setze("passwort", "");
                      }}
                      className="mt-1.5 min-h-11 shrink-0 rounded-lg border border-border px-3 py-2 text-sm font-medium"
                    >
                      Nicht ändern
                    </button>
                  )}
                </div>
              </Feld>
            )}
          </div>
        )}

        <h2 className={ABSCHNITT}>Absender</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <Feld feld="absenderName" fehler={feldfehler.absenderName}>
            <input
              id="mail-absenderName"
              type="text"
              value={werte.absenderName}
              onChange={(e) => setze("absenderName", e.target.value)}
              autoComplete="off"
              aria-invalid={feldfehler.absenderName ? true : undefined}
              aria-describedby={feldfehler.absenderName ? "mail-absenderName-hinweis" : undefined}
              className={EINGABE}
            />
          </Feld>
          <Feld feld="absenderAdresse" fehler={feldfehler.absenderAdresse}>
            <input
              id="mail-absenderAdresse"
              type="email"
              value={werte.absenderAdresse}
              onChange={(e) => setze("absenderAdresse", e.target.value)}
              autoComplete="off"
              aria-invalid={feldfehler.absenderAdresse ? true : undefined}
              aria-describedby={feldfehler.absenderAdresse ? "mail-absenderAdresse-hinweis" : undefined}
              className={EINGABE}
            />
          </Feld>
        </div>
        <div className="mt-4">
          <Feld feld="antwortAn" zusatz="(optional)" fehler={feldfehler.antwortAn}>
            <input
              id="mail-antwortAn"
              type="email"
              value={werte.antwortAn}
              onChange={(e) => setze("antwortAn", e.target.value)}
              autoComplete="off"
              aria-invalid={feldfehler.antwortAn ? true : undefined}
              aria-describedby={feldfehler.antwortAn ? "mail-antwortAn-hinweis" : undefined}
              className={EINGABE}
            />
          </Feld>
        </div>

        <h2 className={ABSCHNITT}>Dokumentenmanagement</h2>
        <Feld
          feld="dmsEmail"
          zusatz="(optional)"
          fehler={feldfehler.dmsEmail}
          hinweis={`Hierhin gehen Honorar-Belege und Zeugnis-Archivkopien. Gilt gerade: ${
            dmsGiltGerade
              ? `${dmsGiltGerade.adresse} (${dmsGiltGerade.quelle === "ENV" ? "aus der Server-Konfiguration" : "aus den Einstellungen"})`
              : "keins"
          }.`}
        >
          <input
            id="mail-dmsEmail"
            type="email"
            value={werte.dmsEmail}
            onChange={(e) => setze("dmsEmail", e.target.value)}
            placeholder={
              dmsGiltGerade?.quelle === "ENV"
                ? "leer: es gilt DMS_EMAIL aus der Server-Konfiguration"
                : dmsGiltGerade
                  ? undefined
                  : "leer: kein DMS-Postfach"
            }
            autoComplete="off"
            aria-invalid={feldfehler.dmsEmail ? true : undefined}
            aria-describedby="mail-dmsEmail-hinweis"
            className={EINGABE}
          />
        </Feld>

        <p className="mt-6 rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground">
          Damit Mails nicht im Spam landen, müssen SPF, DKIM und DMARC der Absender-Domain zu diesem Mailserver passen.
          Das richtet der IT-Dienstleister ein.
        </p>

        <div className="mt-8 border-t border-border pt-5">
          <MeldungsBox meldung={meldung ? { art: meldung.art, text: meldung.text } : null} className="mb-4">
            {meldung && <MeldungsZusatz meldung={meldung} />}
          </MeldungsBox>

          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
            <button
              type="submit"
              disabled={gesperrt}
              className="min-h-11 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-60 sm:order-last sm:ml-auto"
            >
              {laeuft === "speichern" ? "Prüft und speichert …" : "Prüfen und speichern"}
            </button>
            <button
              type="button"
              onClick={pruefen}
              disabled={gesperrt}
              className="min-h-11 rounded-lg border border-border px-4 py-2 text-sm font-medium disabled:opacity-60"
            >
              {laeuft === "pruefen" ? "Prüft …" : "Verbindung prüfen"}
            </button>
            <button
              type="button"
              onClick={testmail}
              disabled={gesperrt || !ansicht.aktiv.smtp}
              aria-describedby="mail-testmail-hinweis"
              className="min-h-11 rounded-lg border border-border px-4 py-2 text-sm font-medium disabled:opacity-60"
            >
              {laeuft === "testmail" ? "Sendet …" : "Testmail an mich"}
            </button>
          </div>
          <p id="mail-testmail-hinweis" className="mt-3 text-xs text-muted-foreground">
            {ansicht.aktiv.smtp
              ? `Die Testmail geht an ${eigeneAdresse}, über den Zugang, der gerade gilt — nicht über ungespeicherte Änderungen.`
              : "Eine Testmail geht erst, wenn ein Zugang gilt."}
          </p>
          <p className="mt-1 text-xs text-muted-foreground" aria-live="polite">
            {gesperrt ? "Der Mailserver wird gefragt. Das kann bis zu einer Minute dauern." : ""}
          </p>
        </div>
      </form>
    </>
  );
}

/** Beschriftung, Kind (Eingabe), darunter Fehler oder Hinweis — wie in den übrigen Formularen. */
function Feld({
  feld,
  zusatz,
  fehler,
  hinweis,
  children,
}: {
  feld: keyof MailFormular;
  zusatz?: string;
  fehler?: string;
  hinweis?: string;
  children: ReactNode;
}) {
  const text = fehler ?? hinweis;
  return (
    <div>
      <label htmlFor={`mail-${feld}`} className="block text-sm font-medium">
        {FELD_NAMEN[feld]}
        {zusatz && <span className="font-normal text-muted-foreground"> {zusatz}</span>}
      </label>
      {children}
      {text && (
        <p id={`mail-${feld}-hinweis`} className={`mt-1 text-xs ${fehler ? "text-credo-rot" : "text-muted-foreground"}`}>
          {text}
        </p>
      )}
    </div>
  );
}

function MeldungsZusatz({ meldung }: { meldung: MailMeldung }) {
  return (
    <>
      {meldung.punkte.length > 0 && (
        <ul className="mt-1.5 list-disc pl-5">
          {meldung.punkte.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
      {meldung.technisch.map((t) => (
        <span key={t} className="mt-1 block break-words font-mono text-xs text-muted-foreground">
          {t}
        </span>
      ))}
    </>
  );
}
