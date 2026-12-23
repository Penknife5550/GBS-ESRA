import Link from "next/link";
import { knopf } from "@/components/ui/knopf";
import { OeffentlicheSeite, ZustandsSymbol } from "./anmelden/oeffentlich";

export default function NichtGefunden() {
  return (
    <OeffentlicheSeite
      symbol={<ZustandsSymbol icon="suche" />}
      titel="Diese Seite gibt es nicht"
      satz="Vielleicht hat sich ein Tippfehler in die Adresse geschlichen, oder der Link ist veraltet."
    >
      <Link href="/" className={`${knopf("primaer", "gross")} mt-6`}>
        Zur Startseite
      </Link>
    </OeffentlicheSeite>
  );
}
