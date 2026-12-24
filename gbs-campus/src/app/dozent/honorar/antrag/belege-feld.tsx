"use client";

import { useId, useState } from "react";
import { sendeAnfrage } from "@/lib/api-client";
import { BELEG_MAX_BYTES, groesseText } from "@/lib/fahrtkosten";
import { Icon } from "@/components/icons";
import { knopf } from "@/components/ui/knopf";

export type BelegEintrag = { id: string; dateiname: string; groesse: number };

/** Längste Seite eines hochgeladenen Fotos: Eine Fahrkarte bleibt gut lesbar, die Mail an die Buchhaltung klein. */
const BILD_MAX_PX = 2000;

/**
 * Verkleinert ein Foto im Browser; Handyfotos haben sonst leicht 5 MB. Kann der
 * Browser das Format nicht lesen, geht die Datei unverändert hoch, und der Server
 * entscheidet.
 */
async function verkleinert(datei: File): Promise<File> {
  if (!datei.type.startsWith("image/")) return datei;
  try {
    const bild = await createImageBitmap(datei, { imageOrientation: "from-image" });
    const faktor = Math.min(1, BILD_MAX_PX / Math.max(bild.width, bild.height));
    const flaeche = document.createElement("canvas");
    flaeche.width = Math.round(bild.width * faktor);
    flaeche.height = Math.round(bild.height * faktor);
    const stift = flaeche.getContext("2d");
    if (!stift) return datei;
    // JPEG kennt keine Transparenz; ohne Weiß würde sie schwarz.
    stift.fillStyle = "#fff";
    stift.fillRect(0, 0, flaeche.width, flaeche.height);
    stift.drawImage(bild, 0, 0, flaeche.width, flaeche.height);
    bild.close();
    const klein = await new Promise<Blob | null>((fertig) => flaeche.toBlob(fertig, "image/jpeg", 0.82));
    return klein && klein.size < datei.size ? new File([klein], datei.name, { type: "image/jpeg" }) : datei;
  } catch {
    return datei;
  }
}

/** Belege zu einer Fahrt: auswählen lädt sofort hoch, darunter stehen sie mit „Ansehen“ und „Entfernen“. */
export function BelegeFeld({
  belege,
  platz,
  beschriftung,
  fehlt,
  onHinzu,
  onWeg,
  onLaeuft,
}: {
  belege: BelegEintrag[];
  /** So viele Dateien passen noch an diese Fahrt. */
  platz: number;
  /** Wozu, für Vorlesesoftware: „Zug am Di., 06.10.“. */
  beschriftung: string;
  /** Der Antrag wurde ohne Beleg abgeschickt: Das Feld wird rot. */
  fehlt: boolean;
  onHinzu: (beleg: BelegEintrag) => void;
  onWeg: (id: string) => void;
  /** Meldet, ob gerade hochgeladen wird — so lange lässt sich nicht absenden. */
  onLaeuft: (laeuft: boolean) => void;
}) {
  const id = useId();
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);

  async function hochladen(dateien: File[]) {
    setFehler(null);
    setLaeuft(true);
    onLaeuft(true);
    if (dateien.length > platz) setFehler(`Höchstens ${belege.length + platz} Belege je Fahrt; die übrigen wurden nicht hochgeladen.`);
    for (const roh of dateien.slice(0, platz)) {
      const datei = await verkleinert(roh);
      if (datei.size > BELEG_MAX_BYTES) {
        setFehler(`„${roh.name}“ ist größer als ${groesseText(BELEG_MAX_BYTES)}. Bitte eine kleinere Datei nehmen.`);
        continue;
      }
      const rumpf = new FormData();
      rumpf.append("datei", datei);
      // Am Handy mit schlechtem Netz dauert ein Foto.
      const antwort = await sendeAnfrage<BelegEintrag>("/api/dozent/honorar/belege", { methode: "POST", rumpf, zeitgrenzeMs: 120_000 });
      if (antwort.ok) onHinzu(antwort.daten);
      else setFehler(`„${roh.name}“: ${antwort.meldung}`);
    }
    setLaeuft(false);
    onLaeuft(false);
  }

  return (
    <div>
      {belege.length > 0 && (
        <ul className="mb-2 grid gap-1">
          {belege.map((b) => (
            <li key={b.id} className="flex items-center gap-2 rounded-lg bg-surface px-3 py-1.5 text-sm">
              <Icon name="formulare" className="h-4 w-4 shrink-0 text-ink-2" />
              <a
                href={`/api/honorar/belege/${b.id}`}
                target="_blank"
                rel="noopener"
                className="min-w-0 flex-1 truncate font-medium underline underline-offset-2 hover:no-underline"
              >
                {b.dateiname}
              </a>
              <span className="shrink-0 text-ink-2">{groesseText(b.groesse)}</span>
              <button
                type="button"
                onClick={() => {
                  onWeg(b.id);
                  // Räumt sofort auf; hängt der Beleg noch am alten Antrag, fällt er mit dem Absenden weg.
                  void sendeAnfrage(`/api/dozent/honorar/belege/${b.id}`, { methode: "DELETE" });
                }}
                aria-label={`${b.dateiname} entfernen`}
                className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-ink-2 hover:bg-neutral-soft hover:text-ink"
              >
                <Icon name="schliessen" className="h-4 w-4" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <input
        id={id}
        type="file"
        accept="image/jpeg,image/png,application/pdf"
        multiple
        disabled={laeuft || platz <= 0}
        onChange={(e) => {
          const dateien = [...(e.target.files ?? [])];
          // Leeren, damit dieselbe Datei nach einem Fehler noch einmal gewählt werden kann.
          e.target.value = "";
          if (dateien.length > 0) void hochladen(dateien);
        }}
        className="peer sr-only"
      />
      <label
        htmlFor={id}
        className={`${knopf("sekundaer")} cursor-pointer peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-action peer-disabled:opacity-60 ${
          fehlt ? "ring-critical" : ""
        }`}
      >
        <Icon name="plus" className="h-4 w-4" />
        {laeuft ? "Wird hochgeladen …" : belege.length > 0 ? "Weiterer Beleg" : "Beleg hochladen"}
        <span className="sr-only">{`: ${beschriftung}`}</span>
      </label>
      {belege.length === 0 && !laeuft && (
        <span className={`ml-3 text-sm ${fehlt ? "font-medium text-critical" : "text-ink-2"}`}>Foto oder PDF, nötig für die Erstattung</span>
      )}
      <p role="alert" className={fehler ? "mt-2 text-sm font-medium text-critical" : "sr-only"}>
        {fehler}
      </p>
    </div>
  );
}
