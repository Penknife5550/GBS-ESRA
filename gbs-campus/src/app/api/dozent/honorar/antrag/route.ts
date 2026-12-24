import { NextRequest } from "next/server";
import { z } from "zod";
import { pruefeZugriff } from "@/lib/berechtigung";
import { RECHT } from "@/lib/constants";
import { BELEGE_JE_FAHRT_MAX, BEMERKUNG_MAX, FAHRTEN_JE_TAG_MAX } from "@/lib/fahrtkosten";
import { reicheAntragEin } from "@/lib/honorar-antrag-io";
import { statusFuer } from "@/lib/honorar-korrektur";
import { erfolg, fehler, mitFehlerbehandlung } from "@/lib/api";

const id = z.string().min(1).max(60);

// Nur die Form; was gilt (offene Abende, Sätze, Belegpflicht), prüft `pruefeAntrag`.
const schema = z.object({
  semesterId: id,
  /** Gesetzt: Diese Fassung ersetzen, und zwar genau die von `stand`. */
  antragId: id.nullable().default(null),
  stand: z.string().datetime().nullable().default(null),
  tage: z
    .array(
      z.object({
        tag: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        honorar: z.boolean(),
        fahrten: z
          .array(
            z.object({
              verkehrsmittelId: z.string().max(60),
              strecke: z.string().max(500).nullish(),
              kmZehntel: z.number().int().nullish(),
              betragCent: z.number().int().nullish(),
              belegIds: z.array(id).max(BELEGE_JE_FAHRT_MAX * 2).default([]),
            }),
          )
          .max(FAHRTEN_JE_TAG_MAX * 2),
      }),
    )
    .max(200),
  bemerkung: z
    .string()
    .trim()
    .max(BEMERKUNG_MAX, `Die Bemerkung ist zu lang (höchstens ${BEMERKUNG_MAX} Zeichen).`)
    .nullish(),
  /** Die Summen, die im Formular standen. */
  erwartet: z.object({ summe: z.number().int().min(0), fahrtkostenCent: z.number().int().min(0) }),
});

/**
 * Reicht den eigenen Antrag auf Honorar und Fahrtkosten ein, neu oder geändert.
 * Fachliches Nein: 400 (Eingabe), 409 (inzwischen geändert, schon beantragt oder
 * ohne Bankverbindung). Nennt die Antwort einen Tag, steht er in `details`.
 */
export async function POST(request: NextRequest) {
  const benutzer = await pruefeZugriff(RECHT.HONORAR_BEANTRAGEN_EIGENE);
  if (benutzer instanceof Response) return benutzer;

  const geprueft = schema.safeParse(await request.json().catch(() => null));
  if (!geprueft.success) {
    const bemerkung = geprueft.error.issues.find((i) => i.path[0] === "bemerkung");
    return fehler(bemerkung?.message ?? "Ungültige Anfrage.", 400);
  }
  const { antragId, stand, bemerkung, ...daten } = geprueft.data;
  if ((antragId === null) !== (stand === null)) return fehler("Ungültige Anfrage.", 400);

  return mitFehlerbehandlung("HONORAR-ANTRAG", "Der Antrag konnte nicht gespeichert werden.", async () => {
    const ergebnis = await reicheAntragEin(
      { ...daten, dozentId: benutzer.id, antragId, stand: stand ? new Date(stand) : null, bemerkung: bemerkung || null },
      request.headers,
    );
    if (!ergebnis.ok) {
      return fehler(
        ergebnis.meldung,
        statusFuer(ergebnis.code),
        ergebnis.tag ? [{ feld: ergebnis.tag, meldung: ergebnis.meldung }] : undefined,
      );
    }
    return erfolg({ antragId: ergebnis.id, summe: ergebnis.summe, fahrtkostenCent: ergebnis.fahrtkostenCent }, 201);
  });
}
