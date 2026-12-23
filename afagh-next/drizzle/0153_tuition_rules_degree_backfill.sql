-- Backfill degreeLevelId for tuition rules that reference a major.
--
-- Why: rules imported/created per major had majorId set but degreeLevelId NULL.
-- The UI displayed "همهٔ مقاطع" even though every major belongs to exactly one
-- degree, and the resolver's degree-specificity priority was lower than it
-- should be. A major is the source of truth for its degree.
--
-- Safe: only fills NULL degrees; never overwrites an existing degree.

UPDATE "tuition_rules" AS r
SET "degreeLevelId" = m."degreeLevelId",
    "updatedAt" = now()
FROM "majors" AS m
WHERE r."majorId" = m.id
  AND r."degreeLevelId" IS NULL;
