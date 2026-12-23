import Link from "next/link";
import { redirect } from "next/navigation";
import { hatRecht, ladeMitRecht } from "@/lib/berechtigung";
import { RECHT } from "@/lib/constants";
import { anzahl, wartetSeit } from "@/lib/heute";
import { AnmeldungStatusBadge } from "@/components/ui/badges";
import { LeererZustand } from "@/components/ui/hinweis";
import { knopf } from "@/components/ui/knopf";
import { JetztDranKasten } from "@/components/ui/prozessleiste";
import { Inhalt, Seitenkopf } from "@/components/ui/seitenkopf";
import { zustaendig } from "@/lib/klarer-weg";
import { AnmeldungsFilter, AnmeldungsListe, alsListenZeile, anmeldungsAnsicht, ladeAnmeldungsListe } from "./anmeldungs-liste";

export const metadata = { title: "Anmeldungen" };
export const dynamic = "force-dynamic";

/**
 * Die Anmeldungen („Offen“ oder „Entschieden“). Oben steht, womit es losgeht:
 * die Anmeldung, die am längsten wartet. Gelesen und entschieden wird auf der
 * eigenen Seite (/verwaltung/anmeldungen/[id]).
 *
 * Diese Seite öffnet bewusst keine Anmeldung von selbst: Jede Einzelansicht
 * steht im Protokoll, und ein Abruf soll nur entstehen, wenn jemand eine
 * Anmeldung wirklich öffnet.
 */
export default async function AnmeldungenSeite({ searchParams }: { searchParams: Promise<{ ansicht?: string }> }) {
  const benutzer = await ladeMitRecht(RECHT.ANMELDUNG_LESEN);
  if (!benutzer) redirect("/anmelden");

  const darfEntscheiden = hatRecht(benutzer, RECHT.ANMELDUNG_ENTSCHEIDEN);
  const ansicht = anmeldungsAnsicht((await searchParams).ansicht);
  const { anzahlOffen, anmeldungen } = await ladeAnmeldungsListe(ansicht);
  const jetzt = new Date();
  const zeilen = anmeldungen.map((anmeldung) =>
    alsListenZeile(anmeldung, ansicht, jetzt, <AnmeldungStatusBadge status={anmeldung.status} />),
  );
  // Die Liste steht neueste zuerst — die älteste offene wartet am längsten.
  const aelteste = ansicht === "offen" ? anmeldungen[anmeldungen.length - 1] : undefined;

  return (
    <main>
      <Seitenkopf titel="Anmeldungen">
        <AnmeldungsFilter ansicht={ansicht} anzahlOffen={anzahlOffen} />
      </Seitenkopf>
      <Inhalt breite="mittel">
        {aelteste && (
          <JetztDranKasten
            className="mb-7 rounded-xl bg-card ring-1 ring-hairline"
            dran={{
              satz: `${anzahl(anzahlOffen, "Anmeldung wartet", "Anmeldungen warten")} auf eine Entscheidung`,
              bei: zustaendig(darfEntscheiden, "Schulleitung"),
              unterzeile: aelteste.eingereichtAm
                ? `${anzahlOffen === 1 ? "Sie" : "Die älteste"} ${wartetSeit(aelteste.eingereichtAm, jetzt)}.`
                : undefined,
            }}
            aktion={
              <Link href={`/verwaltung/anmeldungen/${aelteste.id}`} prefetch={false} className={knopf("primaer")}>
                {anzahlOffen === 1 ? "Anmeldung lesen" : "Älteste lesen"}
              </Link>
            }
          />
        )}
        {zeilen.length === 0 ? (
          <LeererZustand
            icon={ansicht === "offen" ? "bestaetigt" : "eingang"}
            titel={ansicht === "offen" ? "Keine offenen Anmeldungen" : "Noch nichts entschieden"}
          >
            {ansicht === "offen"
              ? "Zurzeit ist hier nichts zu tun. Neue Anmeldungen erscheinen von selbst, die Verwaltung bekommt dazu eine E-Mail."
              : null}
          </LeererZustand>
        ) : (
          <AnmeldungsListe zeilen={zeilen} />
        )}
      </Inhalt>
    </main>
  );
}
