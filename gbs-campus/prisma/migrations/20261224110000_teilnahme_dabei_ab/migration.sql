-- =============================================================================
-- GBS Campus — Wer spaeter dazukommt: fruehere Abende zaehlen nicht (Migration 28)
--
-- Entscheidung der Projektleitung vom 24.12.2026. Bisher galten fuer jede
-- Teilnahme alle Abende des Semesters: Wer im November dazukam, stand fuer
-- September und Oktober als „noch nicht erfasst“ da.
--
-- NULL = von Anfang an dabei. Bestehende Teilnahmen bleiben NULL: Aus
-- `erstelltAm` laesst sich der erste Abend nicht ableiten, weil der Bestand
-- nachtraeglich erfasst wurde. Einzelfaelle traegt die Schule in der Akte ein.
--
-- Nur additiv.
-- =============================================================================

-- AlterTable
ALTER TABLE "teilnahmen" ADD COLUMN     "dabeiAb" DATE;
