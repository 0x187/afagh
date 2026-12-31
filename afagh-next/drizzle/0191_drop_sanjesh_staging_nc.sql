-- 0191: drop raw nationalCode/mobile from sanjesh_file_rows + admissions_staging
-- Code no longer reads/writes these columns; Enc/Blind/(mobileEnc) are the source of truth.
-- nationalCodeValid is kept (boolean flag, recomputed from Enc in remap).

DROP INDEX IF EXISTS "idx_sanjesh_file_rows_nc";

ALTER TABLE "sanjesh_file_rows" DROP COLUMN IF EXISTS "nationalCode";

ALTER TABLE "admissions_staging" DROP COLUMN IF EXISTS "nationalCode";
ALTER TABLE "admissions_staging" DROP COLUMN IF EXISTS "mobile";
