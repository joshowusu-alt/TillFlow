BEGIN;
CREATE TEMP TABLE "Till" (id TEXT PRIMARY KEY, name TEXT NOT NULL);
INSERT INTO "Till" VALUES ('old-till', 'Existing till');
\ir ../prisma/migrations/20261128200000_till_customer_screen/migration.sql
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "Till" WHERE id = 'old-till' AND name = 'Existing till'
    AND "customerScreenEnabled" = false AND "customerScreenMode" = 'TOTAL_ONLY') THEN
    RAISE EXCEPTION 'Existing till defaults not preserved';
  END IF;
  INSERT INTO "Till" (id, name) VALUES ('new-till', 'New till');
  IF NOT EXISTS (SELECT 1 FROM "Till" WHERE id = 'new-till'
    AND "customerScreenEnabled" = false AND "customerScreenMode" = 'TOTAL_ONLY') THEN
    RAISE EXCEPTION 'New till defaults missing';
  END IF;
  UPDATE "Till" SET "customerScreenEnabled" = true, "customerScreenMode" = 'FULL_LIST' WHERE id = 'new-till';
  BEGIN
    UPDATE "Till" SET "customerScreenMode" = 'INVALID' WHERE id = 'new-till';
    RAISE EXCEPTION 'Invalid mode accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END $$;
ROLLBACK;
