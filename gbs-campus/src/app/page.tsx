import Link from "next/link";
import { knopf } from "@/components/ui/knopf";
import { EINRICHTUNG } from "@/lib/constants";
import { OeffentlicherKopf, Wegweiser } from "./anmelden/oeffentlich";

/**
 * Startseite unter gbs.fes-credo.de.
 *
 * Vorher stand hier eine Entwickler-Statusseite mit internen Zählwerten der
 * Statusmaschine und Rechtematrix — ungeschützt, und ohne Link auf die
 * Anmeldung. Am 20.08. ist das die erste Seite, die ein Interessent sieht.
 *
 * Zwei klare Wege: „Jetzt anmelden“ für Interessenten, „Ins Portal“ für alle,
 * die schon dabei sind — und darunter, wie es nach der Anmeldung weitergeht.
 * Der Name trennt am Handy mit Silbentrennung, statt rechts aus dem Bild zu
 * laufen.
 */
export const metadata = {
  // Ohne „· GBS Campus": Die Startseite ist die Seite der Bibelschule.
  title: { absolute: EINRICHTUNG.name },
};

export default function Startseite() {
  return (
    <>
      <OeffentlicherKopf />
      <main className="mx-auto w-full max-w-lg px-4 pb-12 pt-6 sm:pt-12">
        <div className="rounded-xl bg-card px-5 py-7 ring-1 ring-hairline sm:px-8 sm:py-9">
          <p className="text-2xs font-semibold uppercase tracking-label text-ink-2">{EINRICHTUNG.traeger}</p>
          <h1 className="mt-1.5 hyphens-auto [hyphenate-limit-chars:14] text-titel font-bold tracking-titel text-ink wrap-break-word sm:text-[32px] sm:leading-[1.15]">
            {EINRICHTUNG.name}
          </h1>
          <p className="mt-2.5 text-base text-ink-2">Drei Jahre Bibelschule am Abend, getragen von sechs Gemeinden.</p>

          <div className="mt-7 grid gap-3">
            <Link href="/anmeldung" className={knopf("primaer", "gross")}>
              Jetzt anmelden
            </Link>
            <Link href="/anmelden" className={knopf("sekundaer", "gross")}>
              Ins Portal
            </Link>
          </div>
          <p className="mt-3 text-center text-sm text-ink-2">„Ins Portal“ ist für alle, die schon dabei sind.</p>

          <Wegweiser
            className="mt-8 border-t border-hairline pt-6"
            titel="So läuft die Anmeldung"
            schritte={[
              { titel: "Formular ausfüllen", text: "Für den Jahrgang 2026 bis 2029, dauert etwa zehn Minuten." },
              { titel: "Die Schulleitung entscheidet", text: "Sie liest jede Anmeldung und meldet sich bei Ihnen." },
              { titel: "Zusage per E-Mail", text: "Danach kommen Sie ins Portal und sehen Ihre Termine." },
            ]}
          />
        </div>
      </main>
    </>
  );
}
