-- =============================================================================
-- GBS Campus — Mailtexte durch die Schule anpassbar (Migration 27)
--
-- Auftrag der Projektleitung vom 24.12.2026: Texte, Empfaenger und An/Aus der
-- automatischen Mails sollen sich unter Einstellungen → E-Mails aendern lassen,
-- je Vorgang.
--
-- Bisher standen die Texte in `email_vorlagen`, und der Seed schrieb sie bei
-- JEDEM Containerstart neu. Eine Anpassung haette das naechste Update wortlos
-- ueberschrieben. Der Standard steht deshalb jetzt im Code
-- (src/lib/mail-vorlagen.ts), hier nur, was davon abweicht.
--
-- `email_vorlagen` bleibt fuer genau ein Release stehen, wird aber nicht mehr
-- benutzt: Ihr Seed-Schritt und ihre Leser stecken im vorigen Image. Ohne die
-- Tabelle startete es bei einem Ruecksprung nicht mehr. Uebernommen wird nichts
-- daraus: Jede Zeile ist eine Kopie des Seeds, denn der hat jede Abweichung beim
-- letzten Start ueberschrieben.
--
-- Rechte fuer gbs_app vergibt prisma/setup-app-nutzer.ts bei jedem Start.
-- Nur additive Anweisungen.
-- =============================================================================

-- CreateTable
CREATE TABLE "mail_anpassungen" (
    "code" TEXT NOT NULL,
    "betreff" TEXT,
    "text" TEXT,
    "aktiv" BOOLEAN NOT NULL DEFAULT true,
    "rollen" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "kopienAn" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "antwortAn" TEXT,
    "aktualisiertAm" TIMESTAMP(3) NOT NULL,
    "aktualisiertVonId" TEXT,

    CONSTRAINT "mail_anpassungen_pkey" PRIMARY KEY ("code")
);

COMMENT ON TABLE "email_vorlagen" IS 'Abgeloest durch mail_anpassungen und den Mailkatalog im Code. Wird nicht mehr gelesen; Aenderungen hier wirken nicht.';
