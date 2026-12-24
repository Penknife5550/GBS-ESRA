import { redirect } from "next/navigation";
import { uebrigeHinweise } from "@/lib/abend-aenderung";
import { ladeAngemeldeten, hatRecht } from "@/lib/berechtigung";
import { RECHT } from "@/lib/constants";
import { tagLang } from "@/lib/datum";
import { ladeMeinHonorar } from "@/lib/honorar-antrag-io";
import { dozentJetzt } from "@/lib/klarer-weg";
import { ladeEigeneDozentKurseinheiten } from "@/lib/leistung-io";
import { KalenderBlock } from "@/components/ui/anzeige";
import { LeererZustand } from "@/components/ui/hinweis";
import { knopf } from "@/components/ui/knopf";
import { Abschnitt, Gruppe, Zeile } from "@/components/ui/liste";
import { JetztDranKasten } from "@/components/ui/prozessleiste";
import { StatusPunkt } from "@/components/ui/status-punkt";
import { Aenderungen } from "@/app/meine-daten/aenderungen";
import { HandySeite, KARTE } from "@/app/meine-daten/handy-seite";
import { TeamsLink } from "@/app/meine-daten/links";
import { ladeDozentUebersicht, type KartenAbend } from "./daten";
import { StundenplanDozent } from "./stundenplan-dozent";

export const metadata = { title: "Mein Unterricht" };
export const dynamic = "force-dynamic";

/**
 * „Mein Unterricht“ — die Startseite des Dozenten (Weiche in `/verwaltung`).
 * Oben der Kasten „Jetzt dran“ (`dozentJetzt`), darunter der nächste Abend mit
 * Thema, dann alle Abende mit Stand. Erfasst wird
 * die Anwesenheit im Blatt (Recht `ANWESENHEIT_ERFASSEN_EIGENE`), die Noten der
 * eigenen Fächer stehen auf /dozent/noten (Recht `NOTEN_ERFASSEN_EIGENE`).
 */
export default async function DozentSeite() {
  const benutzer = await ladeAngemeldeten();
  if (!benutzer || !hatRecht(benutzer, RECHT.EIGENE_TERMINE_LESEN)) redirect("/anmelden");

  const darfErfassen = hatRecht(benutzer, RECHT.ANWESENHEIT_ERFASSEN_EIGENE);
  const darfNoten = hatRecht(benutzer, RECHT.NOTEN_ERFASSEN_EIGENE);

  const darfPflegen = hatRecht(benutzer, RECHT.EIGENE_TERMINE_PFLEGEN);

  const [uebersicht, notenGruppen, honorar] = await Promise.all([
    ladeDozentUebersicht(benutzer.id, new Date()),
    darfNoten ? ladeEigeneDozentKurseinheiten(benutzer.id) : Promise.resolve([]),
    hatRecht(benutzer, RECHT.HONORAR_BEANTRAGEN_EIGENE) ? ladeMeinHonorar(benutzer.id) : Promise.resolve(null),
  ]);
  const { gruppen, offen, weitereOffen, naechste, aenderungen } = uebersicht;
  const hinweise = uebrigeHinweise(naechste.map((e) => e.hinweis), aenderungen);
  const hatGehaltene = gruppen.some((g) => g.abende.some((a) => a.istVergangen));

  const notenOffen = [
    ...new Set(
      notenGruppen.flatMap((g) =>
        g.kurseinheiten
          .filter((k) => k.teilnehmer.some((t) => !k.leistungen[t.teilnahmeId]?.ergebnis))
          .map((k) => k.fach),
      ),
    ),
  ];
  const dran = dozentJetzt({
    offen:
      darfErfassen && offen
        ? {
            tag: offen.tagMitName,
            zeile: [offen.fach, offen.kurzThema].filter(Boolean).join(" · "),
            stand: erfassStand(offen),
            ziel: `#termin-${offen.id}`,
          }
        : null,
    notenOffen,
    naechsterAbend:
      naechste.length > 0
        ? { beginn: naechste[0].beginn, zeile: naechste.map((e) => [[e.zeit, e.fach].filter(Boolean).join(" "), e.kurzThema].filter(Boolean).join(": ")).join(", ") }
        : null,
    hatGehaltene,
    honorarZurueck: honorar?.antraege.filter((a) => a.selbst && a.status === "ZURUECKGEGEBEN"),
    honorarOffen: honorar?.offen.reduce((n, s) => n + s.einheiten.length, 0),
  });
  const erfassen = darfErfassen && offen;

  const oben = (
    <div key="oben" className="grid gap-4">
      <Aenderungen liste={aenderungen} />
      <JetztDranKasten
        dran={dran}
        aktion={
          // Ein schlichter Anker (kein next/link) auf den Abend in der Liste: Die
          // Liste fängt den Klick ab und öffnet das Blatt (als Adresse mit
          // #termin-… auch von außen). Ohne JavaScript springt er zum Abend.
          erfassen ? (
            <a
              href={`#termin-${offen.id}`}
              className={knopf("primaer")}
              aria-label={`Anwesenheit vom ${offen.tagMitName} jetzt erfassen`}
            >
              Jetzt erfassen
            </a>
          ) : undefined
        }
      >
        {erfassen && weitereOffen.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 border-t border-hairline pt-3">
            <p className="mr-1 text-sm text-ink-2">Danach noch offen:</p>
            {weitereOffen.map((w) => (
              <a
                key={w.id}
                href={`#termin-${w.id}`}
                className={knopf("sekundaer", "klein")}
                aria-label={`Anwesenheit vom ${w.tagMitName} erfassen`}
              >
                {w.tag}
              </a>
            ))}
          </div>
        )}
        {/* Ist nichts offen, nennt schon der Kasten den nächsten Abend. */}
        {dran.bei === "Niemand" && naechste.length > 0 && <AbendDetails einheiten={naechste} hinweise={hinweise} darfPflegen={darfPflegen} className="border-t border-hairline pt-3" />}
      </JetztDranKasten>
      {dran.bei !== "Niemand" && naechste.length > 0 && <NaechsterAbendKarte einheiten={naechste} hinweise={hinweise} darfPflegen={darfPflegen} />}
    </div>
  );

  return (
    <HandySeite ueber={uebersicht.semester} titel="Mein Unterricht">
      {gruppen.length === 0 ? (
        <LeererZustand icon="kalender" titel="Noch keine Abende">
          Ihnen sind noch keine Unterrichtsabende zugeordnet. Die Zuordnung nimmt die Verwaltung im Stundenplan vor.
        </LeererZustand>
      ) : (
        <StundenplanDozent gruppen={gruppen} darfErfassen={darfErfassen} darfPflegen={darfPflegen} oben={oben} />
      )}

      {darfNoten && notenGruppen.length > 0 && (
        <section className="mt-7">
          <Abschnitt titel="Meine Noten" />
          <Gruppe>
            {notenGruppen.flatMap((g) =>
              g.kurseinheiten.map((k) => {
                const gesamt = k.teilnehmer.length;
                const benotet = k.teilnehmer.filter((t) => k.leistungen[t.teilnahmeId]?.ergebnis).length;
                return (
                  <Zeile
                    key={`${g.semesterId}-${k.kurseinheitId}`}
                    href="/dozent/noten"
                    titel={k.fach}
                    untertitel={notenGruppen.length > 1 ? `${k.titel} · ${g.semesterBezeichnung}` : k.titel}
                    rechts={
                      <StatusPunkt ton={gesamt > 0 && benotet === gesamt ? "gruen" : benotet > 0 ? "gelb" : "grau"}>
                        {benotet} von {gesamt}
                      </StatusPunkt>
                    }
                  />
                );
              }),
            )}
          </Gruppe>
        </section>
      )}
    </HandySeite>
  );
}

/** Wie weit die Anwesenheit eines Abends ist, in Worten. */
function erfassStand(abend: KartenAbend): string {
  if (abend.erfasst === 0) return "noch niemand erfasst";
  if (abend.selbst === abend.erfasst) return `${abend.selbst} von ${abend.gesamt} haben sich schon selbst eingetragen`;
  return abend.selbst > 0
    ? `${abend.erfasst} von ${abend.gesamt} erfasst, ${abend.selbst} davon selbst eingetragen`
    : `${abend.erfasst} von ${abend.gesamt} erfasst`;
}

/** Der nächste eigene Unterrichtstag mit Uhrzeit, Fach, Thema und Teilnehmerzahl. */
function NaechsterAbendKarte({ einheiten, hinweise, darfPflegen }: { einheiten: KartenAbend[]; hinweise: string[]; darfPflegen: boolean }) {
  const erster = einheiten[0];
  return (
    <section aria-labelledby="naechster-titel" className={`${KARTE} flex items-start gap-4`}>
      <KalenderBlock datum={erster.beginn} className="pt-0.5" />
      <div className="min-w-0">
        <h2 id="naechster-titel" className="text-sm text-ink-2">
          Nächster Abend<span className="sr-only">{`: ${tagLang(erster.beginn)}`}</span>
        </h2>
        {einheiten.map((e) => (
          <div key={e.id} className="mt-0.5">
            <p className="text-base font-semibold text-ink">{[e.zeit, e.fach].filter(Boolean).join(" · ")}</p>
            {e.thema && <p className="text-sm text-ink">{e.thema}</p>}
          </div>
        ))}
        <AbendDetails einheiten={einheiten} hinweise={hinweise} darfPflegen={darfPflegen} className="mt-1" />
      </div>
    </section>
  );
}

/** Wie viele kommen, wer sich abgemeldet hat, und der Weg in die Teams-Besprechung. */
function AbendDetails({
  einheiten,
  hinweise,
  darfPflegen,
  className = "",
}: {
  einheiten: KartenAbend[];
  hinweise: string[];
  darfPflegen: boolean;
  className?: string;
}) {
  const erster = einheiten[0];
  const abgemeldete = [...new Set(einheiten.flatMap((e) => e.abgemeldete))];
  const online = einheiten.find((e) => e.onlineLink)?.onlineLink;
  return (
    <div className={`text-sm text-ink-2 ${className}`}>
      <p>{`${erster.teilnehmer} Teilnehmer${abgemeldete.length > 0 ? `, ${abgemeldete.length} abgemeldet: ${abgemeldete.join(", ")}` : ""}`}</p>
      {hinweise.map((h) => (
        <p key={h} className="mt-1">
          {h}
        </p>
      ))}
      {einheiten.some((e) => e.ausfallGemeldet) && (
        <p className="mt-1 text-ink">
          <StatusPunkt ton="gelb">Ausfall gemeldet, die Schule entscheidet</StatusPunkt>
        </p>
      )}
      {(online || darfPflegen) && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {online && <TeamsLink href={online}>Teams-Besprechung öffnen</TeamsLink>}
          {/* Anker wie bei „Jetzt erfassen“: Die Liste öffnet daraus das Blatt des Abends. */}
          {darfPflegen &&
            einheiten
              .filter((e) => !e.istVergangen)
              .map((e) => (
                <a key={e.id} href={`#termin-${e.id}`} className={knopf("sekundaer")}>
                  {einheiten.length > 1 ? `Thema ${e.zeit}, Ausfall melden` : "Thema oder Ausfall eintragen"}
                </a>
              ))}
        </div>
      )}
    </div>
  );
}
