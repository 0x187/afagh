-- 0152 — همگامسازی course_modes با واژهنامهٔ آموزش (COURSE_TYPE_FA — فایل دوره.txt سما)
-- پاسخ به سؤال کاربر: دوره باید از همان واژهنامهٔ آموزش بیاید، نه جدولی جدا.
-- عنوان‌ها دقیقاً همان COURSE_TYPE_FA (src/lib/student-labels.ts) است.
UPDATE course_modes SET "title" = 'نامشخص'                   WHERE "code" = '0';
UPDATE course_modes SET "title" = 'روزانه'                   WHERE "code" = '1';
UPDATE course_modes SET "title" = 'شبانه'                    WHERE "code" = '2';
UPDATE course_modes SET "title" = 'نیمه حضوری'               WHERE "code" = '3';
UPDATE course_modes SET "title" = 'غیرانتفاعی'               WHERE "code" = '4';
UPDATE course_modes SET "title" = 'دانشجویان خارجی'          WHERE "code" = '5';
UPDATE course_modes SET "title" = 'روزانه - موارد خاص'       WHERE "code" = '6';
UPDATE course_modes SET "title" = 'پیام نور'                 WHERE "code" = '7';
UPDATE course_modes SET "title" = 'دوره‌های آموزش عالی آزاد'  WHERE "code" = '8';
UPDATE course_modes SET "title" = 'مجازی'                    WHERE "code" = '10';
UPDATE course_modes SET "title" = 'مهمانی'                   WHERE "code" = '202';

-- کدهای واژهنامه که هنوز رکورد ندارند (کل دورههای تعریفشدهٔ سما در UI باشند)
INSERT INTO course_modes ("code", "title", "appliesTuition")
SELECT v.code, v.title, 1
FROM (VALUES
  ('0',  'نامشخص'),
  ('1',  'روزانه'),
  ('2',  'شبانه'),
  ('3',  'نیمه حضوری'),
  ('4',  'غیرانتفاعی'),
  ('5',  'دانشجویان خارجی'),
  ('6',  'روزانه - موارد خاص'),
  ('7',  'پیام نور'),
  ('8',  'دوره‌های آموزش عالی آزاد'),
  ('10', 'مجازی'),
  ('202','مهمانی')
) AS v(code, title)
WHERE NOT EXISTS (
  SELECT 1 FROM course_modes cm WHERE cm."code" = v.code AND cm."universityId" IS NULL
);

-- تصمیم کاربر (۱۴۰۵/۰۹/۱۰): کد ۱ = روزانه، در حالت عادی شهریه نمیدهد → معاف
UPDATE course_modes SET "appliesTuition" = 0 WHERE "code" = '1';
