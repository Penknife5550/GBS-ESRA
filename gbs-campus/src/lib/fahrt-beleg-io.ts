/**
 * GBS Campus — Belege zu Fahrtkosten: Datenbank-Operationen
 *
 * Fahrkarten und Quittungen liegen in der Datenbank, nicht im Dateisystem: Der
 * Container ist flüchtig, und Sicherung wie Löschung laufen so über denselben
 * Weg wie alles andere. Eine Datei wird sofort beim Auswählen hochgeladen und
 * hängt erst mit dem Absenden des Antrags an einer Fahrt.
 */

import { prisma } from "@/lib/db";
import { TAG_MS } from "@/lib/constants";
import type { KorrekturFehler } from "@/lib/honorar-korrektur";
import { BELEG_MAX_BYTES, BELEGE_OFFEN_MAX, belegDateiname, belegTyp, groesseText } from "@/lib/fahrtkosten";

export type GespeicherterBeleg = { id: string; dateiname: string; typ: string; groesse: number };

/** Speichert eine hochgeladene Datei. Was sie ist, entscheidet ihr Inhalt, nicht der Name. */
export async function speichereBeleg(e: {
  dozentId: string;
  dateiname: string;
  inhalt: Uint8Array<ArrayBuffer>;
}): Promise<{ ok: true; beleg: GespeicherterBeleg } | { ok: false; code: KorrekturFehler; meldung: string }> {
  if (e.inhalt.length === 0) return { ok: false, code: "eingabe", meldung: "Die Datei ist leer." };
  if (e.inhalt.length > BELEG_MAX_BYTES) {
    return { ok: false, code: "eingabe", meldung: `Die Datei ist größer als ${groesseText(BELEG_MAX_BYTES)}. Bitte eine kleinere hochladen.` };
  }
  const typ = belegTyp(e.inhalt);
  if (!typ) return { ok: false, code: "eingabe", meldung: "Bitte ein PDF oder ein Foto (JPG oder PNG) hochladen." };

  const offen = await prisma.fahrtBeleg.count({ where: { dozentId: e.dozentId, fahrtId: null } });
  if (offen >= BELEGE_OFFEN_MAX) {
    return { ok: false, code: "konflikt", meldung: "Sie haben sehr viele Belege hochgeladen, die an keinem Antrag hängen. Bitte zuerst den Antrag absenden." };
  }

  const beleg = await prisma.fahrtBeleg.create({
    data: { dozentId: e.dozentId, dateiname: belegDateiname(e.dateiname, typ), typ, groesse: e.inhalt.length, inhalt: e.inhalt },
    select: { id: true, dateiname: true, typ: true, groesse: true },
  });
  return { ok: true, beleg };
}

/** Löscht eine eigene Datei, die noch an keiner Fahrt hängt. true, wenn sie danach weg ist. */
export async function loescheFreienBeleg(e: { dozentId: string; belegId: string }): Promise<boolean> {
  const { count } = await prisma.fahrtBeleg.deleteMany({ where: { id: e.belegId, dozentId: e.dozentId, fahrtId: null } });
  return count > 0;
}

/** Eine Datei samt Inhalt; `inhalt` ist null, wenn sie nach der Frist gelöscht wurde. */
export async function ladeBelegDatei(id: string) {
  return prisma.fahrtBeleg.findUnique({
    where: { id },
    select: { dozentId: true, fahrtId: true, dateiname: true, typ: true, inhalt: true },
  });
}

/**
 * Aufräumlauf: Dateien ohne Antrag nach einem Tag, Dateien ausgezahlter Anträge
 * nach `tage`. Aufbewahrt wird das Original in der Buchhaltung; das Portal ist
 * kein Archiv. Was dort nachweislich nicht ankam, bleibt liegen.
 */
export async function raeumeFahrtBelegeAuf(tage: number, jetzt: Date): Promise<number> {
  const [frei, alte] = await Promise.all([
    prisma.fahrtBeleg.deleteMany({ where: { fahrtId: null, hochgeladenAm: { lt: new Date(jetzt.getTime() - TAG_MS) } } }),
    prisma.fahrtBeleg.updateMany({
      where: {
        inhaltGeloeschtAm: null,
        fahrt: {
          abrechnung: { status: "AUSGEZAHLT", ausgezahltAm: { lt: new Date(jetzt.getTime() - tage * TAG_MS) }, fibuGesendetAm: { not: null } },
        },
      },
      data: { inhalt: null, inhaltGeloeschtAm: jetzt },
    }),
  ]);
  return frei.count + alte.count;
}
