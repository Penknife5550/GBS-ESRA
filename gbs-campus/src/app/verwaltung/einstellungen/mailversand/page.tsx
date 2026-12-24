/**
 * GBS Campus — Einstellungen → E-Mail-Versand (P3)
 *
 * 11_SPEC-Mailversand-Einstellungen.md, Abschnitt 5.4. Nur mit dem Recht
 * SYSTEM_MAILVERSAND (E-28, nur ADMIN). Die Seite lädt die Übersicht ohne
 * Passwort; alles Weitere läuft über /api/einstellungen/mailversand.
 */

import { redirect } from "next/navigation";
import { ladeMitRecht } from "@/lib/berechtigung";
import { RECHT } from "@/lib/constants";
import { mailversandUebersicht } from "@/lib/mail-einstellungen-io";
import { Inhalt, Seitenkopf } from "@/components/ui/seitenkopf";
import { MailversandFormular } from "./mailversand-formular";

export const metadata = { title: "E-Mail-Versand" };
export const dynamic = "force-dynamic";

export default async function MailversandSeite() {
  const benutzer = await ladeMitRecht(RECHT.SYSTEM_MAILVERSAND);
  if (!benutzer) redirect("/anmelden");

  const ansicht = await mailversandUebersicht();

  return (
    <main>
      <Seitenkopf
        zurueck={{ href: "/verwaltung/einstellungen", text: "Einstellungen" }}
        titel="E-Mail-Versand"
        untertitel="Über diesen Zugang gehen alle Mails des Portals, auch die Anmeldelinks."
      />
      <Inhalt breite="lesen">
        <MailversandFormular ansicht={ansicht} eigeneAdresse={benutzer.email} />
      </Inhalt>
    </main>
  );
}
