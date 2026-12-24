-- =============================================================================
-- GBS Campus — Gruppen und Infomails (Migration 29)
--
-- Auftrag der Projektleitung vom 24.12.2026: Infomails an einen Kurs, an alle
-- Schueler oder an Interessenten, nachvollziehbar samt Text in der Akte und im
-- Gesamtprotokoll; dazu eigene Gruppen, denen man Personen einfach zuordnet.
--
-- `gruppen` und `gruppen_mitglieder`: nur die von Hand gepflegten Gruppen.
-- „Dieses Semester“, „Interessenten“ oder „Dozenten“ ergeben sich aus Status,
-- Teilnahme und Rolle (src/lib/gruppen.ts) und stehen deshalb nirgends — so
-- koennen sie nicht veralten.
--
-- `email_versand.text`: der Text, den genau diese Person bekommen hat, NUR bei
-- Infomails. Bei automatischen Mails bleibt er leer, denn dort stehen
-- Anmeldelinks darin, und ein Protokoll mit Kontoschluesseln waere ein Risiko.
-- `versuchAm` ist die Belegung einer Zeile vor dem Senden: Nur wer sie setzt,
-- verschickt — App und Worker koennen so nie dieselbe Mail zweimal senden.
--
-- `EmailStatus.AUSGELASSEN`: Wer Infomails abbestellt, waehrend eine noch wartet
-- oder erneut gesendet werden soll, bekommt sie nicht mehr. Das ist kein Fehler,
-- um den sich jemand kuemmern muss. ADD VALUE laeuft in der Transaktion der
-- Migration, solange sie den neuen Wert nicht selbst benutzt.
--
-- Rechte fuer gbs_app vergibt prisma/setup-app-nutzer.ts bei jedem Start.
-- Nur additive Anweisungen; das vorige Image laeuft mit diesem Schema weiter
-- (Ausnahme: die DSGVO-Auskunft fuer Personen mit einer AUSGELASSEN-Zeile).
-- =============================================================================

-- AlterEnum
ALTER TYPE "EmailStatus" ADD VALUE 'AUSGELASSEN';

-- CreateTable
CREATE TABLE "gruppen" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "beschreibung" TEXT,
    "erstelltAm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "erstelltVonId" TEXT,

    CONSTRAINT "gruppen_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gruppen_mitglieder" (
    "gruppeId" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "hinzugefuegtAm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "hinzugefuegtVonId" TEXT,

    CONSTRAINT "gruppen_mitglieder_pkey" PRIMARY KEY ("gruppeId","personId")
);

-- CreateTable
CREATE TABLE "infomails" (
    "id" TEXT NOT NULL,
    "betreff" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "antwortAn" TEXT,
    "empfaengerText" TEXT NOT NULL,
    "erstelltAm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "erstelltVonId" TEXT,

    CONSTRAINT "infomails_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "email_versand" ADD COLUMN     "infomailId" TEXT,
ADD COLUMN     "text" TEXT,
ADD COLUMN     "versuchAm" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "personen" ADD COLUMN     "infomailAbbestelltAm" TIMESTAMP(3);

-- CreateIndex
CREATE UNIQUE INDEX "gruppen_name_key" ON "gruppen"("name");

-- CreateIndex
CREATE INDEX "gruppen_mitglieder_personId_idx" ON "gruppen_mitglieder"("personId");

-- CreateIndex
CREATE INDEX "infomails_erstelltAm_idx" ON "infomails"("erstelltAm");

-- CreateIndex
CREATE INDEX "email_versand_infomailId_idx" ON "email_versand"("infomailId");

-- CreateIndex
CREATE INDEX "email_versand_erstelltAm_idx" ON "email_versand"("erstelltAm");

-- AddForeignKey
ALTER TABLE "gruppen_mitglieder" ADD CONSTRAINT "gruppen_mitglieder_gruppeId_fkey" FOREIGN KEY ("gruppeId") REFERENCES "gruppen"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gruppen_mitglieder" ADD CONSTRAINT "gruppen_mitglieder_personId_fkey" FOREIGN KEY ("personId") REFERENCES "personen"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "infomails" ADD CONSTRAINT "infomails_erstelltVonId_fkey" FOREIGN KEY ("erstelltVonId") REFERENCES "personen"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "email_versand" ADD CONSTRAINT "email_versand_infomailId_fkey" FOREIGN KEY ("infomailId") REFERENCES "infomails"("id") ON DELETE SET NULL ON UPDATE CASCADE;
