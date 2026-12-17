-- =============================================================================
-- GBS Campus — Mailversand aus der Oberflaeche (Migration 26)
--
-- 11_SPEC-Mailversand-Einstellungen.md, freigegeben am 17.12.2026. Bisher kam
-- der SMTP-Zugang ausschliesslich aus der .env. Neu kann der Administrator ihn
-- in der Oberflaeche pflegen; die .env bleibt Rueckfall (E-25). Das DMS-Postfach
-- (DMS_EMAIL) zieht mit um (E-29).
--
-- Garantien in der Datenbank selbst, nicht nur im Code:
--   - genau eine Zeile (CHECK id = 1);
--   - nur die SMTP-Ports 25, 465, 587, 2525 — so laesst sich ueber „Verbindung
--     pruefen" kein interner Dienst wie db:5432 abtasten, auch nicht an der
--     Validierung (src/lib/mail-konfiguration.ts) vorbei.
-- Das Passwort steht nur verschluesselt in passwortVerschluesselt
-- (src/lib/encryption.ts); den Klartext sieht die Datenbank nie.
--
-- aktualisiertVonId ist eine Akteur-Id ohne Fremdschluessel (wie erstelltVonId
-- in datenauskuenfte): Das Loeschen eines Kontos soll den Nachweis nicht
-- mitziehen.
--
-- Die Rechte fuer gbs_app vergibt prisma/setup-app-nutzer.ts bei jedem Start
-- (GRANT ... ON ALL TABLES). DELETE bleibt bewusst erlaubt: Es gibt dem
-- Anwendungsnutzer nicht mehr Macht als UPDATE, und ein spaeteres „Zurueck zur
-- Server-Konfiguration" braucht es.
--
-- Handmigration im Prisma-Stil, nur additive Anweisungen (keine DROPs).
-- `prisma migrate dev` kennt keine CHECK-Constraints — erzeugte Migrationen vor
-- dem Committen ansehen.
-- =============================================================================

-- CreateEnum
CREATE TYPE "MailVerschluesselung" AS ENUM ('STARTTLS', 'TLS');

-- CreateTable
CREATE TABLE "mail_konfiguration" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "host" TEXT NOT NULL,
    "port" INTEGER NOT NULL,
    "verschluesselung" "MailVerschluesselung" NOT NULL,
    "benutzer" TEXT,
    "passwortVerschluesselt" TEXT,
    "absenderName" TEXT NOT NULL,
    "absenderAdresse" TEXT NOT NULL,
    "antwortAn" TEXT,
    "dmsEmail" TEXT,
    "zuletztGeprueftAm" TIMESTAMP(3),
    "letztePruefungOk" BOOLEAN,
    "letztePruefungMeldung" TEXT,
    "aktualisiertAm" TIMESTAMP(3) NOT NULL,
    "aktualisiertVonId" TEXT,

    CONSTRAINT "mail_konfiguration_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "mail_konfiguration_genau_eine_zeile" CHECK ("id" = 1),
    CONSTRAINT "mail_konfiguration_port_erlaubt" CHECK ("port" IN (25, 465, 587, 2525))
);
