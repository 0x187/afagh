-- ════════════════════════════════════════════════════════════════════════
--  pgbench — بارگذاری حجمی کل ترم (شکلِ loadTermPayrollData)
--
--  منبع: src/lib/payroll-engine.ts:437-557  (تابع loadTermPayrollData)
--  چهار کوئری سنگین همان تابع، با جایگزینی termId به متغیر :term_id.
--  مقدار آن توسط wrapper (یا -D term_id=…) داده میشود.
--
--  این همان شکلی است که در پروفایلِ ترم تست LOAD-1405 (۱۵۰۰ استاد،
--  ۳۳۰۰ ارائه، ۵۳۷۸۸ جلسه) گلوگاه چندصدثانیهای تسویه را ساخت.
--  برخلاف gate.sql که تک استاد را هدف میگیرد، این اسکریپت تمام ترم
--  را با GROUP BY های همبسته بهازای هر اجرا میخواند.
-- ════════════════════════════════════════════════════════════════════════

-- ۱) کوئری ۳: کلاسهای ترم همراه نقش و سهم هر استاد (یک کوئری برای همه).
SELECT o.id AS "offeringId",
       o."professorId" AS "professorId",
       o."groupNumber" AS "groupNumber",
       o."enrolledCount" AS "enrolledCount",
       o."offeringType" AS "offeringType",
       o."courseId" AS "courseId",
       coalesce(c."theoreticalUnits", 0) AS "theoryUnits",
       c."departmentId" AS "deptId",
       c."courseType" AS "courseType",
       o."sharedScheduleGroupKey" AS "mergeKey",
       c.code AS "courseCode",
       c.title AS "courseTitle",
       c.units AS "units",
       coalesce(c."practicalUnits", 0) AS "practicalUnits",
       op."staffId" AS "coStaffId",
       op.role AS "coRole",
       op."sharePercentage" AS "sharePct"
FROM course_offerings o
JOIN courses c ON c.id = o."courseId"
LEFT JOIN offering_professors op ON op."offeringId" = o.id
WHERE o."termId" = :term_id
  AND o."isActive" = 1;

-- ۲) کوئری ۴: آمار جلسات تمام کلاسهای ترم — یک GROUP BY.
SELECT cs."offeringId" AS "offeringId",
       sum(case when cs."isMakeUpSession" = 0 then 1 else 0 end) AS planned,
       sum(case when cs.status = 'HELD' and cs."isMakeUpSession" = 0 then 1 else 0 end) AS held,
       sum(case when cs.status = 'ABSENT' then 1 else 0 end) AS absents,
       sum(case when cs.status = 'HELD' and cs."isMakeUpSession" = 1 then 1 else 0 end) AS makeup
FROM class_sessions cs
JOIN course_offerings o ON o.id = cs."offeringId"
WHERE o."termId" = :term_id
GROUP BY cs."offeringId";

-- ۳) کوئری ۵: گلوگاه نمرات — جفتهای (ارائه، استاد) با union تساویمحور،
--    سپس GROUP BY استاد. (همان بازنویسیِ عملکردی کوئریِ ۱ تا ۵ ثانیهای).
WITH teacher_offerings AS (
    SELECT o.id AS "offeringId", o."professorId" AS "staffId"
    FROM course_offerings o
    WHERE o."termId" = :term_id
      AND o."professorId" IS NOT NULL
    UNION
    SELECT op."offeringId" AS "offeringId", op."staffId" AS "staffId"
    FROM offering_professors op
    JOIN course_offerings o2 ON o2.id = op."offeringId"
    WHERE o2."termId" = :term_id
)
SELECT t."staffId" AS "staffId", count(e.id) AS "pendingGrades"
FROM teacher_offerings t
JOIN enrollments e
  ON e."offeringId" = t."offeringId"
 AND e.status = 'REGISTERED'
 AND coalesce(e."gradeStatus", '') <> 'FINALIZED'
GROUP BY t."staffId";

-- ۴) کوئری ۶: گلوگاه اسناد امضانشده — GROUP BY استاد.
SELECT ed."staffId" AS "staffId", count(*) AS "unsignedDocs"
FROM electronic_documents ed
WHERE ed."termId" = :term_id
  AND coalesce(ed."signatureStatus", '') <> 'SIGNED'
GROUP BY ed."staffId";
