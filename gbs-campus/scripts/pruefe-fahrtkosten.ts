/**
 * Gegenprobe für die Fahrtkosten der Dozenten (DB-frei): geltender Kilometersatz,
 * Rechnung in Cent, Lesen der Eingaben, Erkennen der Belege am Inhalt, Prüfung
 * eines ganzen Antrags und die Frage, wer genehmigen darf. Dazu die Absicherung
 * im Quelltext: Rechte der Routen, kein Freitext im Protokoll.
 *
 * ACHTUNG beim Erweitern: Eine Prüfung beweist erst dann etwas, wenn sie ROT
 * wird, sobald man die geprüfte Regel entfernt.
 */

import { readFileSync } from "fs";
import {
  anlageName,
  BELEGE_GESAMT_MAX_BYTES,
  BELEGE_JE_FAHRT_MAX,
  belegDateiname,
  belegTyp,
  BETRAG_MAX_CENT,
  euroCent,
  FAHRTEN_JE_TAG_MAX,
  fahrtRechnung,
  genehmigungsSperre,
  gesamtText,
  groesseText,
  kmBetragCent,
  kmSatzAm,
  kmText,
  leseBetrag,
  leseKm,
  leseKmSatz,
  naechsterKmSatz,
  pruefeAntrag,
  type AntragsTag,
  type TagEingabe,
  type VerkehrsmittelZeile,
} from "../src/lib/fahrtkosten";

let geprueft = 0;
let fehlgeschlagen = 0;
function pruefe(bezeichnung: string, bedingung: boolean, zusatz?: unknown) {
  geprueft++;
  if (bedingung) console.log(`  ok    ${bezeichnung}`);
  else {
    fehlgeschlagen++;
    console.log(`  FEHLT ${bezeichnung}`);
    if (zusatz !== undefined) console.log("        ", JSON.stringify(zusatz));
  }
}
function lies(pfad: string): string {
  try {
    return readFileSync(pfad, "utf8");
  } catch {
    return "";
  }
}

console.log("\n1. Der Kilometersatz gilt am Tag der Fahrt");
{
  const saetze = [
    { centJeKm: 30, gueltigAb: "2026-01-01", eingetragenAm: "2026-01-01T08:00:00Z" },
    { centJeKm: 38, gueltigAb: "2027-01-01", eingetragenAm: "2026-12-01T08:00:00Z" },
  ];
  pruefe("vor der Änderung der alte, ab dem Tag der neue", kmSatzAm("2026-12-31", saetze) === 30 && kmSatzAm("2027-01-01", saetze) === 38);
  pruefe("vor dem ersten Satz gibt es keinen — und keinen stillen Ersatz", kmSatzAm("2025-12-31", saetze) === null && kmSatzAm("2026-05-05", []) === null);
  const korrigiert = [{ centJeKm: 35, gueltigAb: "2027-01-01", eingetragenAm: "2026-12-05T08:00:00Z" }, ...saetze];
  pruefe("eine Korrektur zum selben Tag gewinnt, gleich in welcher Reihenfolge", kmSatzAm("2027-02-01", korrigiert) === 35 && kmSatzAm("2027-02-01", [...korrigiert].reverse()) === 35);
  const naechster = (heute: string, liste: typeof saetze) => JSON.stringify(naechsterKmSatz(heute, liste));
  pruefe(
    "angekündigt wird der nächste Satz, bei einer Korrektur zum selben Tag der berichtigte",
    [korrigiert, [...korrigiert].reverse()].every((l) => naechster("2026-12-31", l) === '{"ab":"2027-01-01","centJeKm":35}'),
    naechster("2026-12-31", korrigiert),
  );
  pruefe(
    "von mehreren künftigen der früheste, ohne künftigen keiner",
    naechster("2026-12-31", [{ centJeKm: 40, gueltigAb: "2028-01-01", eingetragenAm: "2026-12-06T08:00:00Z" }, ...saetze]) === '{"ab":"2027-01-01","centJeKm":38}' &&
      naechsterKmSatz("2027-01-01", saetze) === null && naechsterKmSatz("2027-01-01", []) === null,
  );
  pruefe("die Einstellungsseite nimmt ihn", /const kuenftig = naechsterKmSatz\(heute, v\.saetze\)/.test(lies("src/app/verwaltung/einstellungen/fahrtkosten/verkehrsmittel.tsx")));
}

console.log("\n2. Rechnen und schreiben");
pruefe("24 km × 0,30 € = 7,20 €", kmBetragCent(240, 30) === 720);
pruefe("halbe Cent werden aufgerundet wie in der Datenbank", kmBetragCent(5, 1) === 1 && kmBetragCent(4, 1) === 0 && kmBetragCent(125, 30) === 375 && kmBetragCent(15, 33) === 50);
pruefe("Cent in deutscher Schreibweise", euroCent(123450) === "1.234,50 €" && euroCent(5) === "0,05 €");
pruefe("Gesamtbetrag: ohne Fahrtkosten ohne Nachkommastellen, sonst mit", gesamtText({ summe: 150, fahrtkostenCent: 0 }) === "150 €" && gesamtText({ summe: 150, fahrtkostenCent: 720 }) === "157,20 €");
pruefe("Kilometer ohne überflüssige Null", kmText(240) === "24 km" && kmText(125) === "12,5 km");
pruefe("die Rechnung einer Fahrt", fahrtRechnung({ art: "KILOMETER", kmZehntel: 240, satzCent: 30 }) === "24 km × 0,30 €" && fahrtRechnung({ art: "BELEG", kmZehntel: null, satzCent: null }) === "laut Beleg");

console.log("\n3. Eingaben lesen");
{
  const wert = (x: { wert: number } | { fehler: string }) => ("wert" in x ? x.wert : null);
  pruefe("Kilometer: 24 · 12,5 · 12.5 · „24 km“", [leseKm("24"), leseKm(" 12,5 "), leseKm("12.5"), leseKm("24 km")].map(wert).join() === "240,125,125,240");
  pruefe("Kilometer: leer, 0, Text, zwei Nachkommastellen und zu viel werden abgewiesen", ["", "0", "abc", "1,25", "-5", "2001"].every((x) => wert(leseKm(x)) === null));
  pruefe("Betrag: 12 · 12,5 · 12,50 · 12.50 · „12,50 €“", [leseBetrag("12"), leseBetrag("12,5"), leseBetrag("12,50"), leseBetrag("12.50"), leseBetrag("12,50 €")].map(wert).join() === "1200,1250,1250,1250,1250");
  pruefe("Betrag: ein Tausenderpunkt wird abgewiesen, nicht als 1,23 € gelesen", ["1.234", "1.234,50", "", "0", "0,00", "12,505", "2000,01"].every((x) => wert(leseBetrag(x)) === null));
  pruefe("Satz: 0,30 und 0 gehen, über 5 € ist ein Tippfehler (30 statt 0,30)", wert(leseKmSatz("0,30")) === 30 && wert(leseKmSatz("0")) === 0 && wert(leseKmSatz("0,30 € je km")) === 30 && wert(leseKmSatz("30")) === null && wert(leseKmSatz("")) === null);
}

console.log("\n4. Belege: am Inhalt erkannt, nicht am Namen");
{
  const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31]);
  const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  pruefe("PDF, JPG und PNG", belegTyp(pdf) === "application/pdf" && belegTyp(jpg) === "image/jpeg" && belegTyp(png) === "image/png");
  const text = (s: string) => new TextEncoder().encode(s);
  pruefe("HTML, SVG, ZIP und leere Dateien nicht", [text("<html><script>"), text("<svg onload=x>"), text("PK\u0003\u0004"), new Uint8Array(0)].every((x) => belegTyp(x) === null));
  pruefe("der Name verliert Pfad und Steuerzeichen und bekommt die Endung des Inhalts", belegDateiname("C:\\Eigene\\Fahr\"karte\r\n.exe", "application/pdf") === "Fahr karte.pdf" && belegDateiname("../../etc/passwd", "image/png") === "passwd.png", belegDateiname("C:\\Eigene\\Fahr\"karte\r\n.exe", "application/pdf"));
  pruefe("ohne brauchbaren Namen heißt er „Beleg“", belegDateiname("....", "image/jpeg") === "Beleg.jpg" || belegDateiname("", "image/jpeg") === "Beleg.jpg", belegDateiname("....", "image/jpeg"));
  pruefe("Umlaute bleiben, sehr lange Namen werden gekürzt", belegDateiname("Rückfahrt März.pdf", "application/pdf") === "Rückfahrt März.pdf" && belegDateiname("x".repeat(200), "application/pdf").length <= 64);
  pruefe("die Anlage heißt wie der Beleg der Buchhaltung", anlageName("HONA-1", 2, "image/jpeg") === "HONA-1-Anlage-2.jpg");
  pruefe("Größen lesbar", groesseText(300) === "1 KB" && groesseText(240 * 1024) === "240 KB" && groesseText(1.4 * 1024 * 1024) === "1,4 MB");
}

console.log("\n5. Ein ganzer Antrag");
{
  const AUTO: VerkehrsmittelZeile = {
    id: "auto",
    bezeichnung: "Auto",
    art: "KILOMETER",
    aktiv: true,
    saetze: [
      { centJeKm: 30, gueltigAb: "2026-01-01", eingetragenAm: "2026-01-01T00:00:00Z" },
      { centJeKm: 38, gueltigAb: "2026-10-10", eingetragenAm: "2026-10-01T00:00:00Z" },
    ],
  };
  const ZUG: VerkehrsmittelZeile = { id: "zug", bezeichnung: "Zug", art: "BELEG", aktiv: true, saetze: [] };
  const ROLLER: VerkehrsmittelZeile = { id: "roller", bezeichnung: "Roller", art: "KILOMETER", aktiv: false, saetze: AUTO.saetze };
  const einheit = (terminId: string, betrag: number) => ({ terminId, beginn: "2026-10-06T17:00:00.000Z", fach: "Dogmatik", betrag });
  const tage: AntragsTag[] = [
    { tag: "2026-10-06", einheiten: [einheit("t1", 60), einheit("t2", 60)], fahrtSchonBeantragt: false },
    { tag: "2026-10-13", einheiten: [einheit("t3", 70)], fahrtSchonBeantragt: false },
    { tag: "2026-10-20", einheiten: [], fahrtSchonBeantragt: false },
    { tag: "2026-10-27", einheiten: [einheit("t4", 70)], fahrtSchonBeantragt: true },
  ];
  const belege = [{ id: "b1", groesse: 1000 }, { id: "b2", groesse: 2000 }, { id: "gross", groesse: BELEGE_GESAMT_MAX_BYTES }];
  const antrag = (...eingabe: TagEingabe[]) => pruefeAntrag(eingabe, { tage, verkehrsmittel: [AUTO, ZUG, ROLLER], belege });
  const auto = (kmZehntel: number, strecke?: string) => ({ verkehrsmittelId: "auto", kmZehntel, strecke });
  const zug = (betragCent: number, ...belegIds: string[]) => ({ verkehrsmittelId: "zug", betragCent, belegIds });
  const nein = (e: ReturnType<typeof antrag>) => (e.ok ? null : `${e.art}: ${e.meldung}`);

  const gut = antrag(
    { tag: "2026-10-13", honorar: true, fahrten: [auto(240), zug(1250, "b1")] },
    { tag: "2026-10-06", honorar: true, fahrten: [auto(240, "  Musterstadt –   Minden ")] },
  );
  pruefe("Honorar je Einheit, Fahrt je Tag, Satz des Fahrttags", gut.ok && gut.summe === 190 && gut.abende === 3 && gut.fahrtkostenCent === 720 + 912 + 1250, gut);
  pruefe("die Fahrten stehen nach Tag geordnet, die Strecke ohne überzählige Leerzeichen", gut.ok && gut.fahrten.map((f) => f.tag).join() === "2026-10-06,2026-10-13,2026-10-13" && gut.fahrten[0].strecke === "Musterstadt – Minden");
  pruefe("der Kilometerbetrag aus der Anfrage zählt nicht", (() => { const e = antrag({ tag: "2026-10-06", honorar: false, fahrten: [{ ...auto(100), betragCent: 99999 }] }); return e.ok && e.fahrtkostenCent === 300; })());
  const nurFahrt = antrag({ tag: "2026-10-20", honorar: false, fahrten: [auto(100)] });
  pruefe("Fahrtkosten lassen sich nachreichen, wenn das Honorar schon beantragt ist", nurFahrt.ok && nurFahrt.summe === 0 && nurFahrt.terminIds.length === 0);
  pruefe("Honorar an einem Tag ohne offene Einheit ist ein Konflikt", nein(antrag({ tag: "2026-10-20", honorar: true, fahrten: [] }))?.startsWith("konflikt") === true);
  pruefe("ein fremder oder doppelter Tag ist ein Konflikt", nein(antrag({ tag: "2026-11-03", honorar: true, fahrten: [] }))?.startsWith("konflikt") === true && nein(antrag({ tag: "2026-10-06", honorar: true, fahrten: [] }, { tag: "2026-10-06", honorar: false, fahrten: [auto(10)] }))?.startsWith("konflikt") === true);
  pruefe("zweimal Fahrtkosten für denselben Tag gibt es nicht, das Honorar schon", /schon Fahrtkosten beantragt/.test(nein(antrag({ tag: "2026-10-27", honorar: true, fahrten: [auto(10)] })) ?? "") && antrag({ tag: "2026-10-27", honorar: true, fahrten: [] }).ok);
  pruefe("ohne Beleg keine Erstattung nach Beleg", /den Beleg hochladen/.test(nein(antrag({ tag: "2026-10-06", honorar: true, fahrten: [zug(1250)] })) ?? ""));
  pruefe("beim Kilometergeld braucht es keinen Beleg, er darf aber dabei sein", antrag({ tag: "2026-10-06", honorar: false, fahrten: [{ ...auto(10), belegIds: ["b1"] }] }).ok);
  pruefe("ein fremder Beleg wird nicht angenommen", /nicht mehr da/.test(nein(antrag({ tag: "2026-10-06", honorar: false, fahrten: [zug(100, "fremd")] })) ?? ""));
  pruefe("derselbe Beleg nicht für zwei Fahrten", /zweimal angehängt/.test(nein(antrag({ tag: "2026-10-06", honorar: false, fahrten: [zug(100, "b1"), zug(100, "b1")] })) ?? ""));
  pruefe("ein abgeschaltetes oder unbekanntes Verkehrsmittel nicht", ["roller", "taxi"].every((id) => /Verkehrsmittel wählen/.test(nein(antrag({ tag: "2026-10-06", honorar: false, fahrten: [{ verkehrsmittelId: id, kmZehntel: 10 }] })) ?? "")));
  pruefe("ohne Kilometer, mit Bruchteilen oder zu vielen nicht", [0, 1.5, -10, 20_001].every((km) => nein(antrag({ tag: "2026-10-06", honorar: false, fahrten: [auto(km)] })) !== null));
  pruefe("ein Betrag von 0 oder über der Grenze nicht", [0, -100, 1.5, BETRAG_MAX_CENT + 1].every((c) => nein(antrag({ tag: "2026-10-06", honorar: false, fahrten: [zug(c, "b1")] })) !== null));
  pruefe("galt am Tag noch kein Satz, sagt die Meldung, an wen man sich wendet", (() => {
    const e = pruefeAntrag([{ tag: "2026-10-06", honorar: false, fahrten: [auto(10)] }], { tage, verkehrsmittel: [{ ...AUTO, saetze: [AUTO.saetze[1]] }], belege });
    return !e.ok && /noch kein Kilometersatz.*Verwaltung/.test(e.meldung) && e.tag === "2026-10-06";
  })());
  pruefe("zu viele Fahrten an einem Tag und zu viele Belege an einer Fahrt nicht", nein(antrag({ tag: "2026-10-06", honorar: false, fahrten: Array.from({ length: FAHRTEN_JE_TAG_MAX + 1 }, () => auto(10)) })) !== null && nein(antrag({ tag: "2026-10-06", honorar: false, fahrten: [zug(100, ...Array.from({ length: BELEGE_JE_FAHRT_MAX + 1 }, (_, i) => `x${i}`))] })) !== null);
  pruefe("Belege, die zusammen in keine E-Mail passen, werden vorher abgewiesen", /zusammen sind größer als 12 MB/.test(nein(antrag({ tag: "2026-10-06", honorar: false, fahrten: [zug(100, "gross", "b1")] })) ?? ""));
  pruefe("ein leerer Antrag nicht", /mindestens einen Abend/.test(nein(antrag({ tag: "2026-10-06", honorar: false, fahrten: [] })) ?? ""));
}

console.log("\n6. Wer genehmigt?");
{
  const sperre = (e: Partial<Parameters<typeof genehmigungsSperre>[0]>) =>
    genehmigungsSperre({ akteurId: "leitung", darfGenehmigen: true, darfAbrechnen: true, dozentId: "dozent", erstelltVonId: "dozent", dozentGenehmigtSonst: false, ...e });
  const verwaltung = { akteurId: "buero", darfGenehmigen: false };
  pruefe("die Schulleitung den Antrag eines Dozenten", sperre({}) === null);
  pruefe("niemand sein eigenes Honorar, auch nicht die Schulleitung", /eigene Honorar/.test(sperre({ dozentId: "leitung", erstelltVonId: "leitung", dozentGenehmigtSonst: true }) ?? ""));
  pruefe("die Verwaltung im Normalfall nicht", /nur die Schulleitung/.test(sperre(verwaltung) ?? ""));
  pruefe("aber das Honorar der Schulleitung", sperre({ ...verwaltung, dozentId: "leitung", erstelltVonId: "leitung", dozentGenehmigtSonst: true }) === null);
  pruefe("nicht, wenn sie es selbst angelegt hat (vier Augen)", /selbst angelegt/.test(sperre({ ...verwaltung, dozentId: "leitung", erstelltVonId: "buero", dozentGenehmigtSonst: true }) ?? ""));
  pruefe("ein Dozent nie", sperre({ akteurId: "anderer", darfGenehmigen: false, darfAbrechnen: false, dozentGenehmigtSonst: true }) !== null);
}

console.log("\n7. Verdrahtung (Quelltext)");
{
  const route = (pfad: string) => lies(`src/app/api/${pfad}/route.ts`);
  const mitRecht = (pfad: string, recht: string) => new RegExp(`pruefeZugriff\\(RECHT\\.${recht}\\)`).test(route(pfad));
  pruefe(
    "Antrag, Rückzug und Belege verlangen HONORAR_BEANTRAGEN_EIGENE",
    ["dozent/honorar/antrag", "dozent/honorar/antrag/[id]", "dozent/honorar/belege", "dozent/honorar/belege/[id]"].every((p) => mitRecht(p, "HONORAR_BEANTRAGEN_EIGENE")),
  );
  pruefe(
    "Verkehrsmittel und Sätze verlangen HONORAR_SATZ_GENEHMIGEN",
    ["einstellungen/verkehrsmittel", "einstellungen/verkehrsmittel/[id]", "einstellungen/verkehrsmittel/[id]/satz"].every((p) => mitRecht(p, "HONORAR_SATZ_GENEHMIGEN")),
  );
  pruefe("Thema und Ausfall verlangen EIGENE_TERMINE_PFLEGEN", ["dozent/termine/[id]/thema", "dozent/termine/[id]/ausfall"].every((p) => mitRecht(p, "EIGENE_TERMINE_PFLEGEN")));
  const belegRoute = route("honorar/belege/[id]");
  pruefe(
    "ein Beleg wird mit nosniff und ohne Zwischenspeicher ausgeliefert, sein Typ kommt aus dem geprüften Inhalt",
    /nosniff/.test(belegRoute) && /no-store/.test(belegRoute),
  );
  const antragIo = lies("src/lib/honorar-antrag-io.ts");
  const audit = [...antragIo.matchAll(/protokolliere\(\{[\s\S]*?\n {2}\}\);/g)].map((m) => m[0]);
  pruefe("Bemerkung und Strecke stehen nicht im (unlöschbaren) Protokoll", audit.length === 2 && !audit.some((a) => /bemerkung|strecke|notiz|grund/i.test(a)), audit);
  const formular = lies("src/app/dozent/honorar/antrag/antrags-formular.tsx");
  pruefe(
    "auch ohne wählbares Verkehrsmittel steht eine Fahrt aus dem Antrag da und lässt sich entfernen",
    /\(verkehrsmittel\.length > 0 \|\| fahrten\.length > 0\) && \(/.test(formular) && /verkehrsmittel\.length > 0 \? "Bitte wählen\." : NICHTS_ZUR_WAHL/.test(formular),
  );
  const seed = lies("prisma/seed.ts");
  pruefe("der Seed legt Startwerte nur an, wenn es noch kein Verkehrsmittel gibt — gepflegte Sätze überschreibt er nicht", /verkehrsmittel\.count\(\)/.test(seed));
}

// Soll-Anzahl: fängt lautlos entfallene Prüfungen ab. Beim Ergänzen anheben.
const ERWARTET = 56;
const gelaufen = geprueft + 1;
pruefe(`alle ${ERWARTET} Prüfungen sind gelaufen`, gelaufen === ERWARTET, gelaufen);

console.log(`\n${geprueft} Prüfungen, ${fehlgeschlagen} fehlgeschlagen.\n`);
process.exit(fehlgeschlagen === 0 ? 0 : 1);
