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
import { ZurueckLeiste } from "@/components/ui/zurueck-leiste";
import { MailversandFormular } from "./mailversand-formular";

export const metadata = { title: "E-Mail-Versand" };
export const dynamic = "force-dynamic";

export default async function MailversandSeite() {
  const benutzer = await ladeMitRecht(RECHT.SYSTEM_MAILVERSAND);
  if (!benutzer) redirect("/anmelden");

  const ansicht = await mailversandUebersicht();

  return (
    <main className="mx-auto max-w-3xl px-6 py-12">
      <ZurueckLeiste
        href="/verwaltung/einstellungen"
        label="Einstellungen"
        breadcrumb="Verwaltung · Einstellungen · E-Mail-Versand"
      />

      <h1 className="mt-6 text-2xl font-bold tracking-tight">E-Mail-Versand</h1>
      <p className="mt-2 max-w-prose text-sm text-muted-foreground">
        Über diesen Zugang gehen alle Mails des Portals, auch die Anmeldelinks. Gespeichert wird nur, was die
        Verbindungsprüfung besteht. Jede Änderung steht im Audit, und Administratoren und Schulleitung bekommen einen
        Hinweis.
      </p>

      <MailversandFormular ansicht={ansicht} eigeneAdresse={benutzer.email} />
    </main>
  );
}
