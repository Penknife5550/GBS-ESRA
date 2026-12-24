"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { sendeAnfrage } from "@/lib/api-client";
import type { BelegVersand } from "@/lib/honorar-korrektur";
import { RUECKGABE_GRUND_MAX } from "@/lib/fahrtkosten";
import { Blatt } from "@/components/ui/blatt";
import { knopf } from "@/components/ui/knopf";
import { kurzmeldung } from "@/components/ui/kurzmeldung";
import { MeldungsBox, type Meldung } from "@/components/ui/meldung";

/**
 * Genehmigen oder zurückgeben — die eine Entscheidung zu einem Antrag, im Kasten
 * „Jetzt dran“. Genehmigen mit Rückfrage, weil danach der Zahlungsbeleg samt
 * Anlagen das Haus verlässt; Zurückgeben mit Grund, weil der Dozent sonst nicht
 * weiß, was zu ändern ist. `stand` nennt die Fassung, die auf der Seite steht:
 * Reicht der Dozent dazwischen neu ein, lehnt der Server ab. Ohne Bankverbindung
 * lässt sich nicht genehmigen, zurückgeben aber schon — sonst hinge der Antrag
 * fest, wenn der Dozent sie nie einträgt.
 */
export function Entscheiden({
  abrechnungId,
  stand,
  gesamt,
  dozentName,
  selbstEingereicht,
  fibuEingerichtet,
  genehmigbar,
}: {
  abrechnungId: string;
  stand: string;
  gesamt: string;
  dozentName: string;
  selbstEingereicht: boolean;
  fibuEingerichtet: boolean;
  genehmigbar: boolean;
}) {
  const router = useRouter();
  const [laeuft, setLaeuft] = useState<"genehmigen" | "zurueckgeben" | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [offen, setOffen] = useState(false);
  const [grund, setGrund] = useState("");
  const [blattMeldung, setBlattMeldung] = useState<Meldung | null>(null);
  const pfad = `/api/honorar/abrechnungen/${abrechnungId}`;

  async function genehmigen() {
    const danach = fibuEingerichtet
      ? "Der Zahlungsbeleg geht mit allen Anlagen an die Finanzbuchhaltung."
      : "Der Zahlungsbeleg bleibt liegen, bis die Adresse der Finanzbuchhaltung eingetragen ist.";
    if (!confirm(`${gesamt} für ${dozentName} genehmigen? ${danach}`)) return;
    setLaeuft("genehmigen");
    setFehler(null);
    // Der Server verschickt drei E-Mails; ein hakender Mailserver kostet je 20 Sekunden.
    const antwort = await sendeAnfrage<{ belegNr: string; fibu: BelegVersand; dms: BelegVersand }>(`${pfad}/genehmigen`, {
      methode: "POST",
      rumpf: { stand },
      zeitgrenzeMs: 120_000,
    });
    if (!antwort.ok) {
      setLaeuft(null);
      setFehler(antwort.meldung);
      return;
    }
    // Dieser Knopf hängt mit dem Statuswechsel aus; den Ausgang des Versands
    // zeigt deshalb die Seite (?freigabe=…).
    router.replace(`/verwaltung/honorar/abrechnungen/${abrechnungId}?freigabe=${antwort.daten.fibu}`);
  }

  async function zurueckgeben() {
    setLaeuft("zurueckgeben");
    setBlattMeldung(null);
    const antwort = await sendeAnfrage<{ mail: "GESENDET" | "AUSGESCHALTET" | "NICHT_GESENDET" }>(`${pfad}/zurueckgeben`, {
      methode: "POST",
      rumpf: { stand, grund },
      zeitgrenzeMs: 60_000,
    });
    setLaeuft(null);
    if (!antwort.ok) return setBlattMeldung({ art: "fehler", text: antwort.meldung });
    setOffen(false);
    if (antwort.daten.mail === "GESENDET") kurzmeldung.ok("Zurückgegeben. Die E-Mail mit Ihrem Grund ist unterwegs.");
    else kurzmeldung.warnung("Zurückgegeben. Eine E-Mail ging nicht raus, bitte selbst Bescheid geben.");
    router.refresh();
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" onClick={() => setOffen(true)} disabled={laeuft !== null} className={knopf("sekundaer")}>
        Zurückgeben …
      </button>
      {genehmigbar && (
        <button type="button" onClick={genehmigen} disabled={laeuft !== null} className={knopf("primaer")}>
          {laeuft === "genehmigen" ? "Wird genehmigt …" : "Genehmigen"}
        </button>
      )}
      {fehler && (
        <p role="alert" className="basis-full rounded-lg bg-critical-soft px-3 py-2 text-sm text-ink lg:max-w-sm">
          {fehler}
        </p>
      )}

      <Blatt
        offen={offen}
        onSchliessen={() => setOffen(false)}
        titel="Antrag zurückgeben"
        fuss={
          <>
            <button type="button" onClick={() => setOffen(false)} className={knopf("sekundaer")}>
              Abbrechen
            </button>
            <button type="button" onClick={zurueckgeben} disabled={laeuft !== null || !grund.trim()} className={knopf("primaer")}>
              {laeuft === "zurueckgeben" ? "Wird zurückgegeben …" : "Zurückgeben"}
            </button>
          </>
        }
      >
        <label htmlFor="grund" className="block text-sm font-semibold">
          Was soll geändert werden?
        </label>
        <p className="mt-0.5 text-sm text-ink-2">
          {selbstEingereicht
            ? `${dozentName} bekommt den Text per E-Mail und kann den Antrag ändern und neu einreichen.`
            : "Der Text geht per E-Mail an die Person, die die Abrechnung angelegt hat."}
        </p>
        <textarea
          id="grund"
          rows={4}
          maxLength={RUECKGABE_GRUND_MAX}
          value={grund}
          onChange={(e) => setGrund(e.target.value)}
          placeholder="z. B. Für den 6. Oktober fehlt der Beleg der Rückfahrt."
          className="mt-2 w-full rounded-lg border border-ink-2 bg-card px-3.5 py-2.5 text-base sm:text-sm"
        />
        <MeldungsBox meldung={blattMeldung} className="mt-3" />
      </Blatt>
    </div>
  );
}
