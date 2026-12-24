/**
 * GBS Campus — minimaler PDF-Erzeuger (rein in Node, ohne Abhaengigkeit)
 *
 * Warum von Hand statt mit einer Bibliothek: Das Image installiert die
 * Abhaengigkeiten mit `npm ci --ignore-scripts` (siehe Dockerfile). Aus genau
 * diesem Grund faellt im Projekt schon die Passwort-Hashfunktion auf Nodes
 * eingebautes scrypt statt auf bcrypt/argon2 (README). Eine PDF-Bibliothek
 * brächte transitive Pakete und eine Neugenerierung der Lockfile mit sich — auf
 * diesem Rechner eine dokumentierte Fehlerquelle (UEBERGABE.md). Für ein
 * schlichtes Textdokument (Ueberschriften, Absaetze, Feld/Wert-Zeilen) reicht
 * ein eigener Erzeuger, der nur Node-Bordmittel braucht.
 *
 * Bewusst klein gehalten: nur die 14 Standard-Fonts (Helvetica, hier als
 * Arial-Ersatz gemaess CREDO-Fallback), kein Einbetten, kein Bild, keine Farbe
 * ausser Grau fuer Kleingedrucktes. Umlaute kommen ueber WinAnsiEncoding
 * (deckungsgleich mit Latin-1 fuer die deutschen Sonderzeichen); was WinAnsi
 * darueber hinaus kennt (Š, Ž, Œ …), wird ueber eine Tabelle abgebildet, der
 * Rest transliteriert (ł -> l, ř -> r, ş -> s) — siehe `pdfText`.
 *
 * Fuer die Zeugnisse gibt es zusaetzlich zentrierten Text, eine Linie, eine
 * Tabelle, eine Unterschriftszeile und eine Fusszeile. Sie rechnen mit den
 * echten Zeichenbreiten der beiden Schriften (`ZEICHENBREITEN`); die uebrigen
 * Bausteine schaetzen weiter.
 */

export type PdfBlock =
  | { art: "titel"; text: string }
  | { art: "h2"; text: string }
  | { art: "absatz"; text: string }
  | { art: "kv"; label: string; wert: string }
  | { art: "klein"; text: string }
  | { art: "leer" }
  // Bausteine der Zeugnisse:
  | { art: "mitte"; text: string; groesse: number; fett?: boolean; grau?: boolean }
  | { art: "linie" }
  | { art: "abstand"; hoehe: number }
  /** Erste Spalte linksbuendig (`zusatz` klein darunter), alle weiteren zentriert. `breiten` sind Anteile der Textbreite. */
  | { art: "tabelle"; kopf: string[]; breiten: number[]; zeilen: { zellen: string[]; zusatz?: string }[] }
  /** Zwei Felder nebeneinander, unten auf der Seite: Text ueber einer Linie, Beschriftung darunter. */
  | { art: "unterschrift"; felder: [Unterschriftsfeld, Unterschriftsfeld] }
  /** Klein und zentriert im unteren Rand der Seite, auf der der Baustein steht. */
  | { art: "fuss"; text: string }
  // Erzwingt eine neue Seite — fuer den Zeugnis-Seriendruck, damit jede Person auf
  // einem eigenen Blatt beginnt.
  | { art: "seitenumbruch" };

export type Unterschriftsfeld = { text: string; beschriftung: string };

const SEITE_B = 595.28; // A4 hoch, PostScript-Punkte
const SEITE_H = 841.89;
const RAND = 60;
const TEXTBREITE = SEITE_B - 2 * RAND;
const OBEN = SEITE_H - RAND;
const UNTEN = RAND;

/** Oberkante der Unterschriftszeile, gemessen vom unteren Seitenrand. */
const UNTERSCHRIFT_OBEN = 140;

type Zelle = { text: string; x: number; size: number; bold: boolean; gray: boolean };
type Zeile = {
  text: string;
  size: number;
  bold: boolean;
  gray: boolean;
  umbruch?: boolean;
  /** Feste Hoehe statt Schriftgroesse mal Zeilenabstand. */
  hoehe?: number;
  /** So viel Platz muss auf der Seite noch sein, sonst beginnt hier eine neue (haelt Zusammengehoeriges beisammen). */
  braucht?: number;
  /** Text an eigenen Positionen statt am linken Rand. */
  zellen?: Zelle[];
  /** Linien [von, bis] am unteren Ende der Zeile. */
  linien?: [number, number][];
  /** Vorher auf diese Hoehe ueber dem Seitenrand hinunterruecken, falls noch darueber. */
  hinunterAuf?: number;
  /** Feste Hoehe ueber dem Seitenrand; die Zeile verschiebt den Textfluss nicht. */
  festY?: number;
};

/**
 * WinAnsiEncoding weicht nur in 0x80–0x9F von Latin-1 ab: Dort liegen einige
 * Buchstaben und Zeichen, deren Unicode-Codepoint ueber 0xFF liegt. Ohne diese
 * Tabelle wurde aus „Šimić" ein „?imi?" — auf einem eingefrorenen Zeugnis.
 * Nicht enthalten: € (bleibt bewusst „EUR") sowie Anfuehrungszeichen, Striche
 * und … (ersetzt `pdfText` vorher durch ASCII).
 */
const WINANSI_80_9F: Record<string, number> = {
  "ƒ": 0x83,
  "†": 0x86,
  "‡": 0x87,
  "ˆ": 0x88,
  "‰": 0x89,
  "Š": 0x8a,
  "‹": 0x8b,
  "Œ": 0x8c,
  "Ž": 0x8e,
  "˜": 0x98,
  "™": 0x99,
  "š": 0x9a,
  "›": 0x9b,
  "œ": 0x9c,
  "ž": 0x9e,
  "Ÿ": 0x9f,
};

/**
 * Zeichen, die sich nicht in Grundbuchstabe + Akzent zerlegen lassen (NFKD
 * greift nicht), aber in Namen vorkommen — polnisch ł, kroatisch/serbisch đ,
 * tuerkisch ı —, dazu seltene Striche/Apostrophe und unsichtbare Zeichen aus
 * kopiertem Text (die sonst als „?" mitten im Namen stuenden).
 */
const TRANSLITERATION: Record<string, string> = {
  "Ł": "L",
  "ł": "l",
  "Đ": "D",
  "đ": "d",
  "ı": "i",
  "Ħ": "H",
  "ħ": "h",
  "Ŧ": "T",
  "ŧ": "t",
  "Ŋ": "N",
  "ŋ": "n",
  "ĸ": "k",
  "ẞ": "SS",
  "ʻ": "'",
  "ʼ": "'",
  "‛": "'",
  "′": "'",
  "″": '"',
  "‐": "-",
  "‑": "-",
  "‒": "-",
  "―": "-",
  "−": "-",
  "​": "",
  "‌": "",
  "‍": "",
  "⁠": "",
  "﻿": "",
};

/** Die WinAnsi-Bytes eines einzelnen Zeichens (Codepoint). */
function zeichenBytes(ch: string, zerlegen: boolean): number[] {
  const code = ch.codePointAt(0)!;
  if (code === 0x28 || code === 0x29 || code === 0x5c) return [0x5c, code]; // ( ) \  escapen
  // Steuerzeichen -> Leerzeichen, auch DEL und C1 (0x80–0x9F): Als Byte stuende
  // dort in WinAnsi ein sichtbares Zeichen (Š, Œ …), das nie im Text war.
  if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) return [0x20];
  if (code <= 0xff) return [code];
  const winAnsi = WINANSI_80_9F[ch];
  if (winAnsi !== undefined) return [winAnsi];
  if (/\p{M}/u.test(ch)) return []; // alleinstehendes Akzentzeichen faellt weg
  const ersatz = TRANSLITERATION[ch];
  if (ersatz !== undefined) return [...ersatz].flatMap((c) => zeichenBytes(c, false));
  if (zerlegen) {
    // ř -> r + ˇ, ş -> s + ¸, İ -> I + ˙: der Akzent faellt oben weg.
    const teile = ch.normalize("NFKD");
    if (teile !== ch) return [...teile].flatMap((c) => zeichenBytes(c, false));
  }
  return [0x3f]; // ? als Rueckfall
}

/**
 * Wandelt Text in WinAnsi-Bytes: Latin-1 direkt, die WinAnsi-Zeichen aus
 * 0x80–0x9F ueber die Tabelle, alles andere transliteriert (ł -> l, ř -> r,
 * ş -> s), und escaped die PDF-Sonderzeichen ( ) \. Zeichen, die sich nicht
 * abbilden lassen (z. B. Emoji aus einer Freitextantwort), werden zu „?" — der
 * Erzeuger darf an keiner Nutzereingabe scheitern. Vorab NFC: Ein zerlegt
 * gespeichertes „é" (e + Akzent, etwa von macOS) wird wieder ein Latin-1-Zeichen.
 */
export function pdfText(s: string): Buffer {
  const ersetzt = s
    .normalize("NFC")
    .replace(/€/g, "EUR")
    .replace(/[‘’‚]/g, "'")
    .replace(/[“”„]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/…/g, "...")
    .replace(/[•·]/g, "-");

  const bytes: number[] = [];
  for (const ch of ersetzt) bytes.push(...zeichenBytes(ch, true));
  return Buffer.from(bytes);
}

/**
 * Zeichenbreiten in Tausendsteln der Schriftgroesse, WinAnsi 0x20 bis 0xFF —
 * aus den Adobe-Metriken (AFM) von Helvetica und Helvetica-Bold.
 */
// prettier-ignore
const ZEICHENBREITEN = {
  normal: [
    278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
    556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
    1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
    667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
    333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
    556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584, 350,
    556, 350, 222, 556, 333, 1000, 556, 556, 333, 1000, 667, 333, 1000, 350, 611, 350,
    350, 222, 222, 333, 333, 350, 556, 1000, 333, 1000, 500, 333, 944, 350, 500, 667,
    278, 333, 556, 556, 556, 556, 260, 556, 333, 737, 370, 556, 584, 333, 737, 333,
    400, 584, 333, 333, 333, 556, 537, 278, 333, 333, 365, 556, 834, 834, 834, 611,
    667, 667, 667, 667, 667, 667, 1000, 722, 667, 667, 667, 667, 278, 278, 278, 278,
    722, 722, 778, 778, 778, 778, 778, 584, 778, 722, 722, 722, 722, 667, 667, 611,
    556, 556, 556, 556, 556, 556, 889, 500, 556, 556, 556, 556, 278, 278, 278, 278,
    556, 556, 556, 556, 556, 556, 556, 584, 611, 556, 556, 556, 556, 500, 556, 500,
  ],
  fett: [
    278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278,
    556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611,
    975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778,
    667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556,
    333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611,
    611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584, 350,
    556, 350, 278, 556, 500, 1000, 556, 556, 333, 1000, 667, 333, 1000, 350, 611, 350,
    350, 278, 278, 500, 500, 350, 556, 1000, 333, 1000, 556, 333, 944, 350, 500, 667,
    278, 333, 556, 556, 556, 556, 280, 556, 333, 737, 370, 556, 584, 333, 737, 333,
    400, 584, 333, 333, 333, 611, 556, 278, 333, 333, 365, 556, 834, 834, 834, 611,
    722, 722, 722, 722, 722, 722, 1000, 722, 667, 667, 667, 667, 278, 278, 278, 278,
    722, 722, 778, 778, 778, 778, 778, 584, 778, 722, 722, 722, 722, 667, 667, 611,
    556, 556, 556, 556, 556, 556, 889, 556, 556, 556, 556, 556, 278, 278, 278, 278,
    611, 611, 611, 611, 611, 611, 611, 584, 611, 611, 611, 611, 611, 556, 611, 556,
  ],
};

/** Breite eines Textes in Punkten, so wie `pdfText` ihn druckt. */
export function textBreite(text: string, size: number, bold: boolean): number {
  const breiten = bold ? ZEICHENBREITEN.fett : ZEICHENBREITEN.normal;
  const bytes = pdfText(text);
  let summe = 0;
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] === 0x5c) i++; // Escape-Zeichen vor ( ) \ — gedruckt wird nur das folgende
    summe += breiten[bytes[i] - 0x20] ?? 0;
  }
  return (summe * size) / 1000;
}

/** Wie viele Zeichen vom Anfang in `breite` passen — das Mass fuer `umbrich` mit echten Breiten. */
function passendeZeichen(size: number, bold: boolean, breite: number): (text: string) => number {
  return (text) => {
    let summe = 0;
    let anzahl = 0;
    for (const ch of text) {
      summe += textBreite(ch, size, bold);
      if (summe > breite) break;
      anzahl += ch.length;
    }
    return Math.max(1, anzahl);
  };
}

/**
 * Bricht Text um. `passt` sagt, wie viele Zeichen eines Textes in die Zeile
 * passen: bei den schlichten Bausteinen eine geschaetzte feste Zahl (Faktor
 * 0.52/0.55 der Schriftgroesse, konservativ ueberschaetzt, damit keine Zeile
 * ueber den rechten Rand laeuft), bei den Zeugnissen nach echten Breiten. Zu
 * lange Woerter (etwa eine ununterbrochene IBAN oder ein Link) werden hart
 * getrennt.
 */
function umbrich(text: string, passt: (text: string) => number): string[] {
  const zeilen: string[] = [];
  for (const roh of text.split("\n")) {
    const woerter = roh.split(/\s+/).filter(Boolean);
    if (woerter.length === 0) {
      zeilen.push("");
      continue;
    }
    let aktuell = "";
    for (const wort of woerter) {
      let w = wort;
      for (let n = passt(w); w.length > n; n = passt(w)) {
        if (aktuell) {
          zeilen.push(aktuell);
          aktuell = "";
        }
        zeilen.push(w.slice(0, n));
        w = w.slice(n);
      }
      const zusammen = `${aktuell} ${w}`;
      if (!aktuell) aktuell = w;
      else if (zusammen.length <= passt(zusammen)) aktuell = zusammen;
      else {
        zeilen.push(aktuell);
        aktuell = w;
      }
    }
    if (aktuell) zeilen.push(aktuell);
  }
  return zeilen;
}

/** Fuegt die physischen Textzeilen eines Blocks in die Sammlung ein. */
function fuegeEin(zeilen: Zeile[], text: string, size: number, bold: boolean, gray: boolean): void {
  const factor = bold ? 0.55 : 0.52;
  const maxZ = Math.max(8, Math.floor(TEXTBREITE / (size * factor)));
  for (const z of umbrich(text, () => maxZ)) zeilen.push({ text: z, size, bold, gray });
}

const LEERZEILE = { text: "", size: 0, bold: false, gray: false };
const ZEILENABSTAND = 1.42;

/** Eine Zelle, deren Text um `mitteX` zentriert steht. */
function zentriert(text: string, mitteX: number, size: number, bold: boolean, gray: boolean): Zelle {
  return { text, x: mitteX - textBreite(text, size, bold) / 2, size, bold, gray };
}

/** Zentrierte Zeilen ueber die ganze Textbreite, bei Bedarf umbrochen. */
function mitteZeilen(text: string, size: number, bold: boolean, gray: boolean): Zeile[] {
  return umbrich(text, passendeZeichen(size, bold, TEXTBREITE)).map((t) => ({
    ...LEERZEILE,
    hoehe: size * ZEILENABSTAND,
    zellen: [zentriert(t, SEITE_B / 2, size, bold, gray)],
  }));
}

function tabellenZeilen(b: Extract<PdfBlock, { art: "tabelle" }>): Zeile[] {
  const GROESSE = 10.5;
  const KLEIN = 9;
  // Lange Tabellen enger: Das Abschlusszeugnis (13 Kurse) soll samt Unterschrift
  // auf ein Blatt passen.
  const LUFT = b.zeilen.length > 10 ? 3 : 5;
  const kanten = b.breiten.reduce<number[]>((k, anteil) => [...k, k[k.length - 1] + anteil * TEXTBREITE], [RAND]);
  const ganzeBreite: [number, number][] = [[RAND, SEITE_B - RAND]];

  const reihe = (zellen: string[], zusatz: string | undefined, size: number, bold: boolean, gray: boolean): Zeile[] => {
    const breite = b.breiten[0] * TEXTBREITE - LUFT;
    const erste: Zelle[][] = umbrich(zellen[0], passendeZeichen(size, bold, breite)).map((text, i) => [
      { text, x: RAND, size, bold, gray },
      ...(i === 0
        ? zellen.slice(1).map((t, s) => zentriert(t, (kanten[s + 1] + kanten[s + 2]) / 2, size, bold, gray))
        : []),
    ]);
    const weitere: Zelle[][] = zusatz
      ? umbrich(zusatz, passendeZeichen(KLEIN, false, breite)).map((text) => [{ text, x: RAND, size: KLEIN, bold: false, gray: true }])
      : [];
    const zeilen: Zeile[] = [...erste, ...weitere].map((z) => ({ ...LEERZEILE, hoehe: z[0].size * ZEILENABSTAND, zellen: z }));
    const block = [{ ...LEERZEILE, hoehe: LUFT }, ...zeilen, { ...LEERZEILE, hoehe: LUFT + 1.5, linien: ganzeBreite }];
    // Eine Reihe wird nicht ueber den Seitenumbruch zerrissen.
    return [{ ...block[0], braucht: block.reduce((h, z) => h + (z.hoehe ?? 0), 0) }, ...block.slice(1)];
  };

  const kopf = reihe(b.kopf, undefined, KLEIN, true, true);
  const reihen = b.zeilen.map((z) => reihe(z.zellen, z.zusatz, GROESSE, false, false));
  // Der Kopf steht nie allein unten auf der Seite.
  return [{ ...kopf[0], braucht: hoehe(kopf) + hoehe(reihen[0] ?? []) }, ...kopf.slice(1), ...reihen.flat()];
}

const hoehe = (zeilen: Zeile[]) => zeilen.reduce((h, z) => h + (z.hoehe ?? z.size * ZEILENABSTAND), 0);

function unterschriftZeilen(felder: [Unterschriftsfeld, Unterschriftsfeld]): Zeile[] {
  const LUECKE = 40;
  const breite = (TEXTBREITE - LUECKE) / 2;
  const x = [RAND, RAND + breite + LUECKE];
  const zellen = (wert: (f: Unterschriftsfeld) => string, size: number, gray: boolean): Zelle[] =>
    felder.map((f, i) => ({ text: wert(f), x: x[i], size, bold: false, gray }));
  return [
    { ...LEERZEILE, hoehe: 40, braucht: 60, hinunterAuf: UNTERSCHRIFT_OBEN, zellen: zellen((f) => f.text, 10.5, false) },
    { ...LEERZEILE, hoehe: 5, linien: x.map((links): [number, number] => [links, links + breite]) },
    { ...LEERZEILE, hoehe: 13, zellen: zellen((f) => f.beschriftung, 9, true) },
  ];
}

/** Erzeugt aus den Bloecken die fertige PDF als Buffer. */
export function erzeugePdf(bloecke: PdfBlock[]): Buffer {
  // 1) Bloecke in physische Zeilen (mit Groesse/Schnitt) uebersetzen.
  const zeilen: Zeile[] = [];
  for (const [i, b] of bloecke.entries()) {
    const anfang = zeilen.length;
    switch (b.art) {
      case "titel":
        fuegeEin(zeilen, b.text, 20, true, false);
        zeilen.push({ text: "", size: 8, bold: false, gray: false });
        break;
      case "h2": {
        zeilen.push({ text: "", size: 8, bold: false, gray: false });
        fuegeEin(zeilen, b.text, 13, true, false);
        zeilen.push({ text: "", size: 3, bold: false, gray: false });
        // Auch die Ueberschrift einer Tabelle bleibt bei ihrer ersten Reihe.
        const danach = bloecke[i + 1];
        if (danach?.art === "tabelle") {
          zeilen[anfang] = { ...zeilen[anfang], braucht: hoehe(zeilen.slice(anfang)) + (tabellenZeilen(danach)[0].braucht ?? 0) };
        }
        break;
      }
      case "absatz":
        fuegeEin(zeilen, b.text, 10.5, false, false);
        break;
      case "kv":
        fuegeEin(zeilen, `${b.label}: ${b.wert}`, 10.5, false, false);
        break;
      case "klein":
        fuegeEin(zeilen, b.text, 9, false, true);
        break;
      case "leer":
        zeilen.push({ text: "", size: 6, bold: false, gray: false });
        break;
      case "mitte":
        zeilen.push(...mitteZeilen(b.text, b.groesse, b.fett ?? false, b.grau ?? false));
        break;
      case "linie":
        zeilen.push({ ...LEERZEILE, hoehe: 8, linien: [[RAND, SEITE_B - RAND]] });
        break;
      case "abstand":
        zeilen.push({ ...LEERZEILE, hoehe: b.hoehe });
        break;
      case "tabelle":
        zeilen.push(...tabellenZeilen(b));
        break;
      case "unterschrift":
        zeilen.push(...unterschriftZeilen(b.felder));
        break;
      case "fuss":
        zeilen.push(...mitteZeilen(b.text, 8, false, true).map((z, i) => ({ ...z, festY: 42 - i * 10 })));
        break;
      case "seitenumbruch":
        zeilen.push({ text: "", size: 0, bold: false, gray: false, umbruch: true });
        break;
    }
  }

  // 2) Zeilen auf Seiten verteilen und je Seite einen Inhaltsstrom bauen.
  const seiten: Buffer[] = [];
  let strom: Buffer[] = [];
  let y = OBEN;
  const flush = () => {
    seiten.push(strom.length ? Buffer.concat(strom) : Buffer.from(""));
    strom = [];
    y = OBEN;
  };
  const schreibe = (z: Zelle, hoehe: number) => {
    if (!z.text) return;
    const farbe = z.gray ? "0.4 0.4 0.4 rg\n" : "";
    const reset = z.gray ? "\n0 0 0 rg" : "";
    const x = Number.isInteger(z.x) ? z.x : z.x.toFixed(2);
    strom.push(Buffer.from(`${farbe}BT /${z.bold ? "F2" : "F1"} ${z.size} Tf ${x} ${hoehe.toFixed(2)} Td (`));
    strom.push(pdfText(z.text));
    strom.push(Buffer.from(`) Tj ET${reset}\n`));
  };
  for (const z of zeilen) {
    // Erzwungener Seitenumbruch: die aktuelle Seite abschliessen und neu beginnen.
    // Eine bereits leere Seite (nichts geschrieben) nicht ein zweites Mal umbrechen.
    if (z.umbruch) {
      if (strom.length > 0) flush();
      continue;
    }
    if (z.festY !== undefined) {
      for (const zelle of z.zellen ?? []) schreibe(zelle, z.festY);
      continue;
    }
    const lh = z.hoehe ?? z.size * ZEILENABSTAND;
    if (y - Math.max(lh, z.braucht ?? 0) < UNTEN) flush();
    if (z.hinunterAuf !== undefined) y = Math.min(y, z.hinunterAuf);
    y -= lh;
    if (z.text) schreibe({ text: z.text, x: RAND, size: z.size, bold: z.bold, gray: z.gray }, y);
    for (const zelle of z.zellen ?? []) schreibe(zelle, y);
    for (const [von, bis] of z.linien ?? []) {
      strom.push(Buffer.from(`0.6 w 0.7 0.7 0.7 RG ${von.toFixed(2)} ${y.toFixed(2)} m ${bis.toFixed(2)} ${y.toFixed(2)} l S\n`));
    }
  }
  flush();

  // 3) PDF-Objekte zusammensetzen.
  const N = seiten.length;
  const teile: Buffer[] = [];
  let offset = 0;
  const offsets: number[] = [];
  const push = (b: Buffer) => {
    teile.push(b);
    offset += b.length;
  };
  const obj = (nr: number, koerper: string | Buffer) => {
    offsets[nr] = offset;
    const k = typeof koerper === "string" ? Buffer.from(koerper) : koerper;
    push(Buffer.concat([Buffer.from(`${nr} 0 obj\n`), k, Buffer.from("\nendobj\n")]));
  };

  push(Buffer.from("%PDF-1.4\n"));
  push(Buffer.from([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])); // %âãÏÓ — markiert die Datei als binaer

  const seitenNr = (i: number) => 6 + i * 2;
  const kids = Array.from({ length: N }, (_, i) => `${seitenNr(i)} 0 R`).join(" ");

  obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
  obj(2, `<< /Type /Pages /Kids [ ${kids} ] /Count ${N} >>`);
  obj(3, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  obj(4, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");

  for (let i = 0; i < N; i++) {
    const inhalt = seiten[i];
    const inhaltNr = 5 + i * 2;
    obj(
      inhaltNr,
      Buffer.concat([
        Buffer.from(`<< /Length ${inhalt.length} >>\nstream\n`),
        inhalt,
        Buffer.from("\nendstream"),
      ]),
    );
    obj(
      seitenNr(i),
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${SEITE_B} ${SEITE_H}] ` +
        `/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${inhaltNr} 0 R >>`,
    );
  }

  // 4) Querverweistabelle und Trailer.
  const maxNr = 4 + 2 * N;
  const xrefOffset = offset;
  let xref = `xref\n0 ${maxNr + 1}\n0000000000 65535 f\r\n`;
  for (let nr = 1; nr <= maxNr; nr++) {
    xref += `${String(offsets[nr]).padStart(10, "0")} 00000 n\r\n`;
  }
  push(Buffer.from(xref));
  push(Buffer.from(`trailer\n<< /Size ${maxNr + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`));

  return Buffer.concat(teile);
}
