/**
 * GET: der E-Mail-Versand, wie er gilt und wie er gespeichert ist — ohne Passwort.
 * PUT: speichern, nur nach erfolgreicher Verbindungsprüfung; danach Audit und
 *      Warnung an Administratoren und Schulleitung (E-27).
 *
 * 11_SPEC-Mailversand-Einstellungen.md, Abschnitt 5.3. Die Abläufe stehen in
 * `mail-einstellungen-io.ts`.
 */

import { NextRequest } from "next/server";
import { pruefeZugriff } from "@/lib/berechtigung";
import { RECHT } from "@/lib/constants";
import { erfolg, mitFehlerbehandlung, nieErreicht } from "@/lib/api";
import { aendereMailversand, mailversandUebersicht } from "@/lib/mail-einstellungen-io";
import { eingabeFehler, gedrosselt, verbindungsFehler } from "@/lib/mail-einstellungen-antwort";

export async function GET() {
  const benutzer = await pruefeZugriff(RECHT.SYSTEM_MAILVERSAND);
  if (benutzer instanceof Response) return benutzer;

  return mitFehlerbehandlung("MAILVERSAND", "Der E-Mail-Versand konnte nicht geladen werden.", async () => {
    const antwort = erfolg(await mailversandUebersicht());
    antwort.headers.set("Cache-Control", "no-store");
    return antwort;
  });
}

export async function PUT(request: NextRequest) {
  const benutzer = await pruefeZugriff(RECHT.SYSTEM_MAILVERSAND);
  if (benutzer instanceof Response) return benutzer;

  return mitFehlerbehandlung("MAILVERSAND", "Der E-Mail-Versand konnte nicht gespeichert werden.", async () => {
    const roh = await request.json().catch(() => null);
    const ergebnis = await aendereMailversand(roh, benutzer, request.headers);
    if (ergebnis.ok) {
      return erfolg({ gespeichert: true, aenderungen: ergebnis.aenderungen, warnung: ergebnis.warnung });
    }
    switch (ergebnis.art) {
      case "EINGABE":
        return eingabeFehler(ergebnis);
      case "GEDROSSELT":
        return gedrosselt();
      case "VERBINDUNG":
        return verbindungsFehler("Nicht gespeichert, die bisherige Konfiguration gilt weiter.", ergebnis.erklaerung, 400);
      default:
        return nieErreicht(ergebnis);
    }
  });
}
