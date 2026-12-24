-- =============================================================================
-- GBS Campus — Honorar digital beantragen, Fahrtkosten, „Ich falle aus“
-- (Migration 32)
--
-- Auftrag der Projektleitung vom 24.12.2026: Der Dozent beantragt Honorar und
-- Fahrtkosten selbst, die Schulleitung genehmigt oder gibt zurueck, danach geht
-- der Zahlungsbeleg samt Anlagen an das Postfach der Finanzbuchhaltung.
-- Verkehrsmittel und Saetze pflegt die Schule selbst.
--
-- Der Antrag IST die bestehende Honorar-Abrechnung. Ihre Garantien aus
-- 20260927160000_belege_unveraenderlich bleiben und gelten auch fuer Fahrten:
--   honorar_abrechnungen  zusaetzlich OFFEN -> ZURUECKGEGEBEN (nur mit Zeitpunkt
--                         und Grund); DELETE nur OFFEN oder ZURUECKGEGEBEN. Es
--                         gibt bewusst kein ZURUECKGEGEBEN -> OFFEN: Neu
--                         einreichen loescht die alte Fassung und legt sie in
--                         derselben Transaktion mit derselben Id neu an.
--                         `notiz` und `rueckgabeGrund` sind Freitext und lassen
--                         sich genau auf den Platzhalter '[anonymisiert]' setzen
--                         (ANONYM_PLATZHALTER in src/lib/anonymisierung.ts).
--   honorar_fahrten       wie Posten: nur zu einer OFFENEN Abrechnung, kein
--                         UPDATE (ausser dem Scrub der Strecke), DELETE nur mit
--                         der Abrechnung. Beim Commit gilt fahrtkostenCent =
--                         Summe der Fahrten.
--   fahrt_belege          Der Inhalt laesst sich loeschen, aber nie austauschen;
--                         der Dateiname nur auf den Platzhalter setzen.
--                         Ein Beleg an einer Fahrt bleibt an ihr; geloescht wird
--                         die Zeile nur, solange sie an keiner Fahrt haengt.
--
-- `unterrichtstermine.ausfallGemeldetAm`: Meldung des Dozenten, bewusst ohne
-- Grund, damit keine Gesundheitsdaten entstehen.
--
-- Rechte fuer gbs_app vergibt prisma/setup-app-nutzer.ts bei jedem Start.
-- Nur additive Anweisungen; das vorige Image laeuft mit diesem Schema weiter,
-- solange es keine Abrechnung mit Status ZURUECKGEGEBEN gibt.
-- `prisma migrate dev` kennt weder Trigger noch CHECK-Constraints — erzeugte
-- Migrationen vor dem Committen ansehen.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Tabellen und Spalten
-- -----------------------------------------------------------------------------

-- CreateEnum
CREATE TYPE "FahrtArt" AS ENUM ('KILOMETER', 'BELEG');

-- AlterEnum
ALTER TYPE "HonorarAbrechnungStatus" ADD VALUE 'ZURUECKGEGEBEN';

-- AlterTable
ALTER TABLE "honorar_abrechnungen" ADD COLUMN     "eingereichtAm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "fahrtkostenCent" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "fibuGesendetAm" TIMESTAMP(3),
ADD COLUMN     "rueckgabeGrund" TEXT,
ADD COLUMN     "zurueckgegebenAm" TIMESTAMP(3),
ADD COLUMN     "zurueckgegebenVonId" TEXT;

-- AlterTable
ALTER TABLE "mail_konfiguration" ADD COLUMN     "fibuEmail" TEXT;

-- AlterTable
ALTER TABLE "unterrichtstermine" ADD COLUMN     "ausfallGemeldetAm" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "verkehrsmittel" (
    "id" TEXT NOT NULL,
    "bezeichnung" TEXT NOT NULL,
    "art" "FahrtArt" NOT NULL,
    "aktiv" BOOLEAN NOT NULL DEFAULT true,
    "sortierung" INTEGER NOT NULL DEFAULT 0,
    "erstelltAm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "verkehrsmittel_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "verkehrsmittel_saetze" (
    "id" TEXT NOT NULL,
    "verkehrsmittelId" TEXT NOT NULL,
    "centJeKm" INTEGER NOT NULL,
    "gueltigAb" DATE NOT NULL,
    "eingetragenVonId" TEXT,
    "eingetragenAm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "verkehrsmittel_saetze_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "honorar_fahrten" (
    "id" TEXT NOT NULL,
    "abrechnungId" TEXT NOT NULL,
    "verkehrsmittelId" TEXT NOT NULL,
    "tag" DATE NOT NULL,
    "reihenfolge" INTEGER NOT NULL DEFAULT 0,
    "bezeichnung" TEXT NOT NULL,
    "art" "FahrtArt" NOT NULL,
    "strecke" TEXT,
    "kmZehntel" INTEGER,
    "satzCent" INTEGER,
    "betragCent" INTEGER NOT NULL,

    CONSTRAINT "honorar_fahrten_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fahrt_belege" (
    "id" TEXT NOT NULL,
    "dozentId" TEXT NOT NULL,
    "fahrtId" TEXT,
    "dateiname" TEXT NOT NULL,
    "typ" TEXT NOT NULL,
    "groesse" INTEGER NOT NULL,
    "inhalt" BYTEA,
    "hochgeladenAm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "inhaltGeloeschtAm" TIMESTAMP(3),

    CONSTRAINT "fahrt_belege_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "verkehrsmittel_bezeichnung_key" ON "verkehrsmittel"("bezeichnung");

-- CreateIndex
CREATE INDEX "verkehrsmittel_saetze_verkehrsmittelId_gueltigAb_idx" ON "verkehrsmittel_saetze"("verkehrsmittelId", "gueltigAb");

-- CreateIndex
CREATE INDEX "honorar_fahrten_abrechnungId_idx" ON "honorar_fahrten"("abrechnungId");

-- CreateIndex
CREATE INDEX "honorar_fahrten_verkehrsmittelId_idx" ON "honorar_fahrten"("verkehrsmittelId");

-- CreateIndex
CREATE INDEX "fahrt_belege_fahrtId_idx" ON "fahrt_belege"("fahrtId");

-- CreateIndex
CREATE INDEX "fahrt_belege_dozentId_idx" ON "fahrt_belege"("dozentId");

-- AddForeignKey
ALTER TABLE "verkehrsmittel_saetze" ADD CONSTRAINT "verkehrsmittel_saetze_verkehrsmittelId_fkey" FOREIGN KEY ("verkehrsmittelId") REFERENCES "verkehrsmittel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "honorar_fahrten" ADD CONSTRAINT "honorar_fahrten_abrechnungId_fkey" FOREIGN KEY ("abrechnungId") REFERENCES "honorar_abrechnungen"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "honorar_fahrten" ADD CONSTRAINT "honorar_fahrten_verkehrsmittelId_fkey" FOREIGN KEY ("verkehrsmittelId") REFERENCES "verkehrsmittel"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fahrt_belege" ADD CONSTRAINT "fahrt_belege_dozentId_fkey" FOREIGN KEY ("dozentId") REFERENCES "personen"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fahrt_belege" ADD CONSTRAINT "fahrt_belege_fahrtId_fkey" FOREIGN KEY ("fahrtId") REFERENCES "honorar_fahrten"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- -----------------------------------------------------------------------------
-- 2. Bestehende Abrechnungen: eingereicht, als sie erstellt wurden. Bisher war der
--    Beleg an das DMS-Postfach zugleich die Zahlungsanweisung: Was dort ankam, ist
--    angewiesen und darf nicht noch einmal zum Nachsenden an die Buchhaltung
--    auffordern. Der Trigger haelt die Spalten fest; er pausiert nur fuer diese
--    eine Anweisung.
-- -----------------------------------------------------------------------------
ALTER TABLE "honorar_abrechnungen" DISABLE TRIGGER honorar_abrechnung_nur_statuskette;
UPDATE "honorar_abrechnungen" SET "eingereichtAm" = "erstelltAm", "fibuGesendetAm" = "dmsGesendetAm";
ALTER TABLE "honorar_abrechnungen" ENABLE TRIGGER honorar_abrechnung_nur_statuskette;

-- -----------------------------------------------------------------------------
-- 3. Konsistenz auch beim INSERT. Der neue Enum-Wert laesst sich erst nach dem
--    Commit benutzen, deshalb der Vergleich ueber ::text.
-- -----------------------------------------------------------------------------
ALTER TABLE "honorar_abrechnungen" ADD CONSTRAINT "honorar_abrechnungen_rueckgabe_konsistent" CHECK (
    ("status"::text = 'ZURUECKGEGEBEN') = ("zurueckgegebenAm" IS NOT NULL)
    AND ("zurueckgegebenAm" IS NULL) = ("rueckgabeGrund" IS NULL)
    AND ("rueckgabeGrund" IS NULL OR btrim("rueckgabeGrund") <> '')
);
ALTER TABLE "honorar_abrechnungen" ADD CONSTRAINT "honorar_abrechnungen_fahrtkosten_positiv" CHECK ("fahrtkostenCent" >= 0);

ALTER TABLE "verkehrsmittel_saetze" ADD CONSTRAINT "verkehrsmittel_saetze_positiv" CHECK ("centJeKm" >= 0);

ALTER TABLE "honorar_fahrten" ADD CONSTRAINT "honorar_fahrten_betrag_passt" CHECK (
    "betragCent" >= 0
    AND CASE "art"::text
      WHEN 'KILOMETER' THEN "kmZehntel" IS NOT NULL AND "kmZehntel" > 0 AND "satzCent" IS NOT NULL AND "satzCent" >= 0
        AND "betragCent" = round("kmZehntel"::numeric * "satzCent" / 10)
      ELSE "kmZehntel" IS NULL AND "satzCent" IS NULL AND "betragCent" > 0
    END
);

ALTER TABLE "fahrt_belege" ADD CONSTRAINT "fahrt_belege_inhalt_konsistent" CHECK (
    ("inhalt" IS NULL) = ("inhaltGeloeschtAm" IS NOT NULL)
);

-- -----------------------------------------------------------------------------
-- 4. honorar_abrechnungen: Statuskette mit Rueckgabe, FiBu-Versand, Scrub
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION honorar_abrechnung_ist_eingefroren()
RETURNS TRIGGER AS $$
DECLARE
  frei text[] := ARRAY['status', 'belegNr', 'dmsGesendetAm', 'fibuGesendetAm', 'freigegebenVonId', 'freigegebenAm',
                       'ausgezahltVonId', 'ausgezahltAm', 'zurueckgegebenVonId', 'zurueckgegebenAm', 'rueckgabeGrund', 'notiz'];
BEGIN
  IF TG_OP = 'DELETE' THEN
    -- Storno, Zurueckziehen, Neueinreichen: Eine OFFENE oder ZURUECKGEGEBENE
    -- Abrechnung hat noch keinen Beleg herausgegeben. Eine genehmigte
    -- (Zahlungsbeleg mit IBAN bei der FiBu) oder ausgezahlte bleibt.
    IF OLD.status IN ('OFFEN', 'ZURUECKGEGEBEN') THEN
      RETURN OLD;
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF (to_jsonb(NEW) - frei) IS NOT DISTINCT FROM (to_jsonb(OLD) - frei)
       AND (NEW.status = OLD.status
            OR (OLD.status = 'OFFEN' AND NEW.status = 'FREIGEGEBEN')
            OR (OLD.status = 'OFFEN' AND NEW.status = 'ZURUECKGEGEBEN')
            OR (OLD.status = 'FREIGEGEBEN' AND NEW.status = 'AUSGEZAHLT'))
       AND (OLD."belegNr" IS NULL OR NEW."belegNr" IS NOT DISTINCT FROM OLD."belegNr")
       AND (OLD."dmsGesendetAm" IS NULL OR NEW."dmsGesendetAm" IS NOT DISTINCT FROM OLD."dmsGesendetAm")
       AND (OLD."fibuGesendetAm" IS NULL OR NEW."fibuGesendetAm" IS NOT DISTINCT FROM OLD."fibuGesendetAm")
       AND (OLD."freigegebenVonId" IS NULL OR NEW."freigegebenVonId" IS NOT DISTINCT FROM OLD."freigegebenVonId")
       AND (OLD."freigegebenAm" IS NULL OR NEW."freigegebenAm" IS NOT DISTINCT FROM OLD."freigegebenAm")
       AND (OLD."ausgezahltVonId" IS NULL OR NEW."ausgezahltVonId" IS NOT DISTINCT FROM OLD."ausgezahltVonId")
       AND (OLD."ausgezahltAm" IS NULL OR NEW."ausgezahltAm" IS NOT DISTINCT FROM OLD."ausgezahltAm")
       AND (OLD."zurueckgegebenVonId" IS NULL OR NEW."zurueckgegebenVonId" IS NOT DISTINCT FROM OLD."zurueckgegebenVonId")
       AND (OLD."zurueckgegebenAm" IS NULL OR NEW."zurueckgegebenAm" IS NOT DISTINCT FROM OLD."zurueckgegebenAm")
       AND (OLD."rueckgabeGrund" IS NULL OR NEW."rueckgabeGrund" IS NOT DISTINCT FROM OLD."rueckgabeGrund"
            OR NEW."rueckgabeGrund" IS NOT DISTINCT FROM '[anonymisiert]')
       AND (NEW.notiz IS NOT DISTINCT FROM OLD.notiz
            OR (OLD.notiz IS NOT NULL AND NEW.notiz IS NOT DISTINCT FROM '[anonymisiert]')) THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION
    '% auf % ist nicht zulaessig: Eine Honorar-Abrechnung ist eingefroren. Erlaubt sind nur die Schritte OFFEN -> ZURUECKGEGEBEN (mit Grund) bzw. OFFEN -> FREIGEGEBEN -> AUSGEZAHLT (Beleg-, Freigabe-, Auszahlungs- und Versandangaben einmalig nachtragen), die Anonymisierung von Vermerk und Grund und das Loeschen einer OFFENEN oder ZURUECKGEGEBENEN Abrechnung.',
    TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;

-- -----------------------------------------------------------------------------
-- 5. honorar_fahrten: eingefroren wie die Posten
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION honorar_fahrt_ist_eingefroren()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF EXISTS (SELECT 1 FROM honorar_abrechnungen WHERE id = NEW."abrechnungId" AND status = 'OFFEN') THEN
      RETURN NEW;
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF (to_jsonb(NEW) - 'strecke') IS NOT DISTINCT FROM (to_jsonb(OLD) - 'strecke')
       AND (NEW.strecke IS NOT DISTINCT FROM OLD.strecke
            OR (OLD.strecke IS NOT NULL AND NEW.strecke IS NOT DISTINCT FROM '[anonymisiert]')) THEN
      RETURN NEW;
    END IF;
  ELSIF TG_OP = 'DELETE' THEN
    -- Nur als Folge des Loeschens der Abrechnung (Cascade), siehe
    -- honorar_posten_ist_eingefroren.
    IF NOT EXISTS (SELECT 1 FROM honorar_abrechnungen WHERE id = OLD."abrechnungId") THEN
      RETURN OLD;
    END IF;
  END IF;
  RAISE EXCEPTION
    '% auf % ist nicht zulaessig: Eine abgerechnete Fahrt ist eingefroren. Neue Fahrten gibt es nur beim Einreichen einer (OFFENEN) Abrechnung; eine Fahrt verschwindet nur mit ihr.',
    TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER honorar_fahrt_insert_nur_offen
  BEFORE INSERT ON honorar_fahrten
  FOR EACH ROW EXECUTE FUNCTION honorar_fahrt_ist_eingefroren();
CREATE TRIGGER honorar_fahrt_kein_update
  BEFORE UPDATE ON honorar_fahrten
  FOR EACH ROW EXECUTE FUNCTION honorar_fahrt_ist_eingefroren();
CREATE TRIGGER honorar_fahrt_delete_nur_mit_abrechnung
  BEFORE DELETE ON honorar_fahrten
  FOR EACH ROW EXECUTE FUNCTION honorar_fahrt_ist_eingefroren();
CREATE TRIGGER honorar_fahrt_kein_truncate
  BEFORE TRUNCATE ON honorar_fahrten
  FOR EACH STATEMENT EXECUTE FUNCTION honorar_fahrt_ist_eingefroren();

REVOKE DELETE, TRUNCATE ON honorar_fahrten FROM PUBLIC;

-- -----------------------------------------------------------------------------
-- 6. Summen beim Commit: Honorar = Posten, Fahrtkosten = Fahrten
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION honorar_abrechnung_summe_pruefen()
RETURNS TRIGGER AS $$
DECLARE
  kopf_id text;
  kopf_summe integer;
  kopf_fahrtkosten integer;
  posten_summe bigint;
  fahrten_summe bigint;
BEGIN
  IF TG_TABLE_NAME = 'honorar_abrechnungen' THEN
    kopf_id := NEW.id;
  ELSE
    kopf_id := NEW."abrechnungId";
  END IF;
  SELECT summe, "fahrtkostenCent" INTO kopf_summe, kopf_fahrtkosten FROM honorar_abrechnungen WHERE id = kopf_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT COALESCE(SUM(betrag), 0) INTO posten_summe FROM honorar_abrechnung_posten WHERE "abrechnungId" = kopf_id;
  IF posten_summe <> kopf_summe THEN
    RAISE EXCEPTION
      'Die Summe der Honorar-Abrechnung % (%) passt nicht zur Summe ihrer Posten (%).',
      kopf_id, kopf_summe, posten_summe
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT COALESCE(SUM("betragCent"), 0) INTO fahrten_summe FROM honorar_fahrten WHERE "abrechnungId" = kopf_id;
  IF fahrten_summe <> kopf_fahrtkosten THEN
    RAISE EXCEPTION
      'Die Fahrtkosten der Honorar-Abrechnung % (% Cent) passen nicht zur Summe ihrer Fahrten (% Cent).',
      kopf_id, kopf_fahrtkosten, fahrten_summe
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER honorar_fahrt_summe_passt
  AFTER INSERT ON honorar_fahrten
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION honorar_abrechnung_summe_pruefen();

-- -----------------------------------------------------------------------------
-- 7. fahrt_belege: loeschen ja, austauschen nie
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fahrt_beleg_ist_eingefroren()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."fahrtId" IS NULL THEN
      RETURN OLD;
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    -- Der Vergleich ohne `inhalt`: to_jsonb wuerde die Datei je Zeile zweimal
    -- als Text aufblasen.
    IF NEW.id = OLD.id AND NEW."dozentId" = OLD."dozentId"
       AND (NEW.dateiname = OLD.dateiname OR NEW.dateiname = '[anonymisiert]')
       AND NEW.typ = OLD.typ AND NEW.groesse = OLD.groesse AND NEW."hochgeladenAm" = OLD."hochgeladenAm"
       AND ((NEW.inhalt IS NOT DISTINCT FROM OLD.inhalt AND NEW."inhaltGeloeschtAm" IS NOT DISTINCT FROM OLD."inhaltGeloeschtAm")
            OR (OLD.inhalt IS NOT NULL AND NEW.inhalt IS NULL))
       AND (NEW."fahrtId" IS NOT DISTINCT FROM OLD."fahrtId"
            OR OLD."fahrtId" IS NULL
            -- ON DELETE SET NULL: Die Fahrt ist dann schon weg.
            OR (NEW."fahrtId" IS NULL AND NOT EXISTS (SELECT 1 FROM honorar_fahrten WHERE id = OLD."fahrtId"))) THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION
    '% auf % ist nicht zulaessig: Ein Beleg laesst sich nicht austauschen oder umhaengen. Loeschen geht nur, solange er an keiner Fahrt haengt; danach laesst sich nur sein Inhalt entfernen.',
    TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER fahrt_beleg_nur_zuordnen_oder_leeren
  BEFORE UPDATE ON fahrt_belege
  FOR EACH ROW EXECUTE FUNCTION fahrt_beleg_ist_eingefroren();
CREATE TRIGGER fahrt_beleg_delete_nur_frei
  BEFORE DELETE ON fahrt_belege
  FOR EACH ROW EXECUTE FUNCTION fahrt_beleg_ist_eingefroren();
CREATE TRIGGER fahrt_beleg_kein_truncate
  BEFORE TRUNCATE ON fahrt_belege
  FOR EACH STATEMENT EXECUTE FUNCTION fahrt_beleg_ist_eingefroren();
