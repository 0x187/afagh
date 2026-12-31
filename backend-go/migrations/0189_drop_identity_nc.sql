-- 0189: حذف ستون‌های خام کد ملی از جداول هویت (cutover PII)
-- person_source_identities.sourceNationalCode و
-- identity_resolution_reviews.sourceNationalCode/candidateNationalCode
-- هیچ سایت خواندن/نوشتنی در اپ ندارند؛ فقط ستون‌های Enc/BlindIndex می‌مانند.
-- درون‌ریزی idempotent است (IF EXISTS).

DROP INDEX IF EXISTS "idx_person_source_identity_national";
ALTER TABLE "person_source_identities" DROP COLUMN IF EXISTS "sourceNationalCode";
ALTER TABLE "identity_resolution_reviews" DROP COLUMN IF EXISTS "sourceNationalCode";
ALTER TABLE "identity_resolution_reviews" DROP COLUMN IF EXISTS "candidateNationalCode";
