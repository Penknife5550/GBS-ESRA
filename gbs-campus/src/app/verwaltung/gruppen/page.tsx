import Link from "next/link";
import { redirect } from "next/navigation";
import { hatRecht, ladeMitRecht } from "@/lib/berechtigung";
import { RECHT } from "@/lib/constants";
import type { AuswahlGruppe } from "@/lib/gruppen";
import { ladeAuswahl } from "@/lib/gruppen-io";
import { Icon } from "@/components/icons";
import { LeererZustand } from "@/components/ui/hinweis";
import { knopf } from "@/components/ui/knopf";
import { Abschnitt, Gruppe, Symbol, Zeile } from "@/components/ui/liste";
import { Inhalt, Seitenkopf } from "@/components/ui/seitenkopf";
import { PersonenUmschalter } from "../personen/personen-kopf";

export const metadata = { title: "Gruppen" };
export const dynamic = "force-dynamic";

function GruppenZeile({ gruppe }: { gruppe: AuswahlGruppe }) {
  const anzahl = gruppe.personIds.length;
  return (
    <Zeile
      href={`/verwaltung/gruppen/${gruppe.schluessel}`}
      symbol={<Symbol icon="personen" />}
      titel={gruppe.name}
      untertitel={gruppe.beschreibung || undefined}
      rechts={<span className="text-sm tabular-nums text-ink-2">{anzahl === 1 ? "1 Person" : `${anzahl} Personen`}</span>}
    />
  );
}

/**
 * Personen → Gruppen. Oben die eigenen, die jemand pflegt, darunter die, die sich
 * aus Semester, Status und Rolle ergeben. Beide führen auf dieselbe Seite: wer
 * darin ist, und „E-Mail an die Gruppe“.
 */
export default async function GruppenSeite() {
  const benutzer = await ladeMitRecht(RECHT.PERSON_LESEN_ALLE);
  if (!benutzer) redirect("/anmelden");
  const darfPflegen = hatRecht(benutzer, RECHT.PERSON_BEARBEITEN_ALLE);

  const { gruppen, semester } = await ladeAuswahl();
  const eigene = gruppen.filter((g) => g.eigene);
  const neu = (
    <Link href="/verwaltung/gruppen/neu" className={knopf("primaer")}>
      <Icon name="plus" className="h-4 w-4" />
      Neue Gruppe
    </Link>
  );

  return (
    <main>
      <Seitenkopf
        titel="Personen"
        untertitel="Gruppen für alles, was Sie öfter gemeinsam anschreiben."
        aktionen={darfPflegen && eigene.length > 0 ? neu : undefined}
      >
        <PersonenUmschalter ansicht="gruppen" semesterId={semester.find((s) => s.laeuft)?.id ?? null} />
      </Seitenkopf>
      <Inhalt breite="mittel">
        <Abschnitt titel="Eigene Gruppen" />
        {eigene.length > 0 ? (
          <Gruppe>
            {eigene.map((g) => (
              <GruppenZeile key={g.schluessel} gruppe={g} />
            ))}
          </Gruppe>
        ) : (
          <LeererZustand icon="personen" titel="Noch keine eigene Gruppe" aktion={darfPflegen ? neu : undefined}>
            Etwa „Chor“, „Praktikum Herbst“ oder „Abschlussfeier“. Sie geben ihr einen Namen und haken an, wer dazugehört.
          </LeererZustand>
        )}

        <Abschnitt titel="Ergeben sich von selbst" />
        <Gruppe>
          {gruppen
            .filter((g) => !g.eigene)
            .map((g) => (
              <GruppenZeile key={g.schluessel} gruppe={g} />
            ))}
        </Gruppe>
        <p className="mt-2 text-sm text-ink-2">
          Diese Gruppen folgen Semester, Status und Rolle. Sie stimmen immer und brauchen keine Pflege.
        </p>
      </Inhalt>
    </main>
  );
}
