/**
 * GBS Campus — der Rahmen um alle angemeldeten Seiten
 *
 * Kopf mit Navigation wie im CREDO HR-Portal („Klarer Weg“), darunter der
 * Inhalt auf hellgrauem Grund. Dozenten und Teilnehmer haben am Handy zusätzlich
 * ihre drei Punkte unten, erreichbar mit dem Daumen. Welche Punkte jemand sieht,
 * regelt `src/lib/navigation.ts`.
 *
 * Wird von den Layouts unter /verwaltung, /dozent und /meine-daten eingesetzt.
 * Ohne Anmeldung zeichnet der Rahmen nichts dazu — die Seite selbst leitet dann
 * zur Anmeldung um.
 */

import type { ReactNode } from "react";
import { prisma } from "@/lib/db";
import { hatRecht, ladeAngemeldeten } from "@/lib/berechtigung";
import { RECHT, type RechtCode } from "@/lib/constants";
import {
  DOZENT_NAV,
  MEINE_DATEN,
  MEIN_HONORAR,
  MEIN_UNTERRICHT,
  TEILNEHMER_NAV,
  VERWALTUNG_HAUPT,
  VERWALTUNG_WEITERE,
  bereichFuer,
  initialen,
  rollenBezeichnung,
  sichtbarePunkte,
} from "@/lib/navigation";
import { ANMELDUNG_SICHTBAR } from "@/lib/teilnahme-filter";
import { KurzmeldungsAnzeige } from "@/components/ui/kurzmeldung";
import { Marke } from "./marke";
import { PortalKopf } from "./portal-kopf";
import { Reiterleiste } from "./reiterleiste";

export async function AppRahmen({ children }: { children: ReactNode }) {
  const benutzer = await ladeAngemeldeten();
  if (!benutzer) return <>{children}</>;

  const hat = (recht: RechtCode) => hatRecht(benutzer, recht);
  const bereich = bereichFuer(hat);
  const [semester, offeneAnmeldungen] = await Promise.all([
    prisma.semester.findFirst({ where: { istAktuell: true }, select: { bezeichnung: true } }),
    hat(RECHT.ANMELDUNG_LESEN) ? prisma.anmeldung.count({ where: { status: "EINGEREICHT", ...ANMELDUNG_SICHTBAR } }) : Promise.resolve(0),
  ]);

  const gemeinsam = {
    marke: <Marke unterzeile={semester?.bezeichnung ?? "Gemeindebibelschule"} schmalOhne={bereich === "verwaltung"} />,
    name: `${benutzer.vorname} ${benutzer.nachname}`,
    initialen: initialen(benutzer.vorname, benutzer.nachname),
    rolle: rollenBezeichnung(benutzer.rollen),
  };

  if (bereich === "verwaltung") {
    return (
      <>
        <PortalKopf
          {...gemeinsam}
          startPfad="/verwaltung"
          mitSuche
          punkte={sichtbarePunkte(VERWALTUNG_HAUPT, hat).map((punkt) =>
            punkt.schluessel === "anmeldungen" ? { ...punkt, zahl: offeneAnmeldungen } : punkt,
          )}
          weitere={sichtbarePunkte(VERWALTUNG_WEITERE, hat)}
          persoenlich={sichtbarePunkte([MEIN_UNTERRICHT, MEIN_HONORAR, MEINE_DATEN], hat)}
        />
        <div id="inhalt" tabIndex={-1} className="pb-10 outline-none">
          {children}
        </div>
        <KurzmeldungsAnzeige />
      </>
    );
  }

  const punkte = sichtbarePunkte(bereich === "dozent" ? DOZENT_NAV : TEILNEHMER_NAV, hat);
  return (
    <>
      <PortalKopf {...gemeinsam} startPfad={punkte[0].pfad} handyMenue={false} punkte={punkte} />
      <div id="inhalt" tabIndex={-1} className="pb-[calc(env(safe-area-inset-bottom)+5rem)] outline-none sm:pb-10">
        {children}
      </div>
      <Reiterleiste punkte={punkte} />
      <KurzmeldungsAnzeige />
    </>
  );
}
