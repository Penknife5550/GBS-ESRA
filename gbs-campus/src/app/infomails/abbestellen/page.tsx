import { OeffentlicheSeite } from "@/app/anmelden/oeffentlich";
import { EINRICHTUNG } from "@/lib/constants";
import { InfomailsAbbestellen } from "./abbestellen";

/**
 * Öffentliche Seite hinter dem Link unter Infomails an Interessenten und
 * Ehemalige. Der Token steht im Fragment (#token=…) und kommt deshalb nicht beim
 * Server an, bevor jemand auf den Knopf drückt — ein Link-Scanner bestellt so
 * niemanden ab.
 */
export const metadata = { title: "Infomails abbestellen" };

export default function AbbestellenSeite() {
  return (
    <OeffentlicheSeite
      zurueck={{ href: "/", text: "Start" }}
      titel="Infomails abbestellen"
      satz={<>Sie bekommen dann keine allgemeinen Infomails der {EINRICHTUNG.name} mehr.</>}
    >
      <InfomailsAbbestellen />
    </OeffentlicheSeite>
  );
}
