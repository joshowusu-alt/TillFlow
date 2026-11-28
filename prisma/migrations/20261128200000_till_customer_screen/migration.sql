ALTER TABLE "Till"
  ADD COLUMN "customerScreenEnabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "customerScreenMode" TEXT NOT NULL DEFAULT 'TOTAL_ONLY',
  ADD CONSTRAINT "Till_customerScreenMode_check"
    CHECK ("customerScreenMode" IN ('TOTAL_ONLY', 'TOTAL_AND_CHANGE', 'FULL_LIST'));
