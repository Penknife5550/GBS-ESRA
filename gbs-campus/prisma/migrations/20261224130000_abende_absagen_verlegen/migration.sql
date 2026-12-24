-- =============================================================================
-- GBS Campus — Abende absagen, verlegen, Abmeldungen, Teams-Links (Migration 30)
--
-- Auftrag der Projektleitung vom 24.12.2026 („Paket 1: Der Dienstagabend“).
--
-- `unterrichtstermine.abgesagtAm`: Der Abend faellt aus. Er wird nicht geloescht,
-- damit Teilnehmer und Dozent „faellt aus“ lesen und die Absage sich
-- zuruecknehmen laesst. Gezaehlt wird er nirgends mehr (src/lib/termin-filter.ts).
-- `verlegtVon`: urspruenglicher Beginn, solange der Abend an einem anderen Termin
-- steht. `onlineLink`/`aufzeichnungLink`: Verweise nach Teams, keine Dateien.
--
-- `abend_abmeldungen`: „Ich kann nicht kommen“. Ohne Grund, damit keine
-- Gesundheitsdaten entstehen; der Aufraeumlauf loescht sie nach einer Frist.
--
-- Rechte fuer gbs_app vergibt prisma/setup-app-nutzer.ts bei jedem Start.
-- Nur additive Anweisungen; das vorige Image laeuft mit diesem Schema weiter
-- (es kennt Absagen nicht und zaehlt abgesagte Abende dann wieder mit).
-- =============================================================================

-- AlterTable
ALTER TABLE "semester" ADD COLUMN     "onlineLink" TEXT;

-- AlterTable
ALTER TABLE "unterrichtstermine" ADD COLUMN     "abgesagtAm" TIMESTAMP(3),
ADD COLUMN     "aenderungHinweis" TEXT,
ADD COLUMN     "aufzeichnungLink" TEXT,
ADD COLUMN     "onlineLink" TEXT,
ADD COLUMN     "verlegtVon" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "abend_abmeldungen" (
    "terminId" TEXT NOT NULL,
    "teilnahmeId" TEXT NOT NULL,
    "erstelltAm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "abend_abmeldungen_pkey" PRIMARY KEY ("terminId","teilnahmeId")
);

-- CreateIndex
CREATE INDEX "abend_abmeldungen_teilnahmeId_idx" ON "abend_abmeldungen"("teilnahmeId");

-- AddForeignKey
ALTER TABLE "abend_abmeldungen" ADD CONSTRAINT "abend_abmeldungen_terminId_fkey" FOREIGN KEY ("terminId") REFERENCES "unterrichtstermine"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "abend_abmeldungen" ADD CONSTRAINT "abend_abmeldungen_teilnahmeId_fkey" FOREIGN KEY ("teilnahmeId") REFERENCES "teilnahmen"("id") ON DELETE CASCADE ON UPDATE CASCADE;
