-- ════════════════════════════════════════════════════════════════════════
--  pgbench — گلوگاه تسویهٔ تک استاد (شکلِ سبکِ loadStaffGates)
--
--  منبع: src/lib/payroll-engine.ts:842-877  (تابع loadStaffGates)
--  دو کوئری سبک که settleFinal داخل هر تراکنش تسویه اجرا میکند.
--  جای termId و staffId در کوئری اصلی، متغیرهای pgbench :term_id و
--  :staff_id نشانده شدهاند. مقدارها با گزینه -D (یا توسط wrapper) میآیند:
--
--      pgbench -f gate.sql -D term_id=1405 -D staff_pinned=0 …
--
--  در ابتدای فایل، staff_id بهطور تصادفی از بازه ۱ تا ۱۵۰۰ انتخاب میشود،
--  مگر آنکه متغیر staff_pinned برابر ۱ باشد؛ در آن صورت مقداری که با
--  -D staff_id=… داده شده حفظ میشود. wrapper همیشه staff_pinned را میدهد
--  (پیشفرض ۰) تا اسکریپت بهتنهایی هم قابل اجرا باشد.
--
--  دلیل شکلِ union: جلوگیری از OR همبسته و حاصلضرب دکارتی
--  staff در برابر course_offerings (همان بازنویسی کوئری ۵ در موتور حقوق).
-- ════════════════════════════════════════════════════════════════════════

\if :staff_pinned
\else
\set staff_id random(1, 1500)
\endif

-- ۱) گلوگاه نمرات: شمارش ثبتنامهای REGISTERED با نمره غیر FINALIZED
--    برای ارائههای ترم که استاد یا professorId آنها یا در جدول
--    offering_professors حضور دارد.
WITH my_offerings AS (
    SELECT o.id AS "offeringId"
    FROM course_offerings o
    WHERE o."termId" = :term_id
      AND o."professorId" = :staff_id
    UNION
    SELECT op."offeringId" AS "offeringId"
    FROM offering_professors op
    JOIN course_offerings o2 ON o2.id = op."offeringId"
    WHERE o2."termId" = :term_id
      AND op."staffId" = :staff_id
)
SELECT count(e.id) AS pending_grades
FROM my_offerings m
JOIN enrollments e
  ON e."offeringId" = m."offeringId"
 AND e.status = 'REGISTERED'
 AND coalesce(e."gradeStatus", '') <> 'FINALIZED';

-- ۲) گلوگاه اسناد: شمارش اسناد امضانشده همان استاد در همان ترم.
SELECT count(*) AS unsigned_docs
FROM electronic_documents ed
WHERE ed."termId" = :term_id
  AND ed."staffId" = :staff_id
  AND coalesce(ed."signatureStatus", '') <> 'SIGNED';
