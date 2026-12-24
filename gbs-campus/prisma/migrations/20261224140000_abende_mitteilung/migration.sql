-- =============================================================================
-- GBS Campus — Abende: zuletzt gueltiger Termin, offene Mitteilung (Migration 31)
--
-- Auftrag der Projektleitung vom 24.12.2026 („Alles umsetzen“, nach dem zweiten
-- Blick auf Paket 1).
--
-- `zuletztVon`: Beginn vor der juengsten Verlegung. `verlegtVon` haelt den
-- allerersten Termin fest; wird ein Abend ein zweites Mal verlegt, rechnen die
-- Teilnehmer aber mit dem dazwischen.
--
-- `bekanntBeginn`/`bekanntAbgesagt`: der Stand, den die Teilnehmer kennen,
-- solange eine Absage oder Verlegung noch nicht per E-Mail mitgeteilt ist.
-- `bekanntBeginn` leer = nichts offen. Daran haengt die Erinnerung auf „Heute“;
-- verschickt wird weiterhin nur von Hand.
--
-- Nur additive Anweisungen; das vorige Image laeuft mit diesem Schema weiter.
-- =============================================================================

-- AlterTable
ALTER TABLE "unterrichtstermine" ADD COLUMN     "bekanntAbgesagt" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "bekanntBeginn" TIMESTAMP(3),
ADD COLUMN     "zuletztVon" TIMESTAMP(3);
