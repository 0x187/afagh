/**
 * نگهبان قرارداد «توضیحات صفحهٔ اول آزمون» و «تفکیک دروس بر اساس کد گروه»:
 *     npx tsx tests/arch-online-exam-instructions.test.ts
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let pass = 0;
let fail = 0;
const ok = (name: string, cond: boolean, detail = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.error(`  ✗ ${name}${detail ? `\n      ${detail}` : ''}`); }
};

const actions = read('src/app/admin/online-exams/actions.ts');
const settings = read('src/lib/online-exam-builder.ts');
const engine = read('src/lib/online-exam-attempt-engine.ts');
const runner = read('src/app/student/online-exams/attempt/[attemptId]/AttemptRunner.tsx');
const studio = read('src/components/QuestionAuthoringStudio.tsx');
const examBuilder = read('src/app/admin/online-exams/[id]/ExamBuilderClient.tsx');
const examPage = read('src/app/admin/online-exams/[id]/page.tsx');
const importRoute = read('src/app/api/admin/question-bank/import/route.ts');
const importLib = read('src/lib/online-exam-import.ts');
const authoringLib = read('src/lib/online-exam-authoring.ts');

console.log('\n۱) توضیحات آزمون (جدای از راهنمای تک‌تک سؤال‌ها)');
ok('پارس «توضیحات» در ورودی تنظیمات آزمون', /description\?: string/.test(settings));
ok('ذخیرهٔ description در saveExamSettingsAction', /description: \(normalized\.description \?\? ''\)\.trim\(\) \|\| null/.test(actions));
ok('اکشن مستقل ذخیرهٔ توضیحات از موتور طرح سؤال', /export async function saveExamInstructionsAction/.test(actions));
ok('صفحهٔ سازنده description را از سرور می‌گیرد', /description: exam\.description/.test(examPage));
ok('موتور طرح سؤال پس از سؤال‌ها «آیا توضیحی هست؟» می‌پرسد',
  /آیا توضیحی برای صفحهٔ اول آزمون دارید\؟/.test(studio));
ok('موتور طرح سؤال توضیحات را ذخیره می‌کند', /saveInstructions/.test(studio));
ok('موتور آزمون description را به وضعیت تلاش برمی‌گرداند', /description: exam\.description \?\? null/.test(engine));
ok('فهرست آزمون‌های دانشجو description را select می‌کند', /e\."description"/.test(engine));
ok('صفحهٔ اول آزمون description را نمایش می‌دهد',
  /idx === 0 && data\.exam\.description\?\.trim\(\)/.test(runner));

console.log('\n۲) کد درس قابل تایپ + حساسیت به کد گروه');
ok('فیلد کد درس قابل تایپ است (input + datalist)', /list="afagh-course-codes"/.test(studio));
ok('فیلد کد گروه آموزشی در موتور طرح سؤال', /courseGroup/.test(studio));
ok('پارس‌کننده ستون «کد گروه» را می‌شناسد', /courseGroupRef: at\(idx\.group\)/.test(importLib));
ok('ردیف خروجی موتور طرح سؤال شامل کد گروه است', /d\.courseGroup, d\.status/.test(authoringLib));
ok('ایمپورت دروس را با departmentId محدود می‌کند', /deptIds\.has\(c\.departmentId\)/.test(importRoute));
ok('ایمپورت کد گروه را از departments.departmentCode حل می‌کند', /deptByCode\.get\(norm\(q\.courseGroupRef\)\)/.test(importRoute));
ok('صفحهٔ بانک و سازنده فهرست دروس را همراه کد گروه می‌دهند',
  /groupCode: departments\.departmentCode/.test(examPage) && /groupCode: departments\.departmentCode/.test(read('src/app/admin/question-bank/page.tsx')));
ok('سازندهٔ آزمون فهرست دروس را به موتور طرح سؤال می‌دهد',
  /courses=\{courses \?\? \[\]\}/.test(examBuilder));

console.log('\n۳) برچسب فارسی گزینه‌ها و تقویم شمسی');
const optionLib = read('src/lib/option-labels.ts');
const jalali = read('src/components/JalaliDateTimeInput.tsx');
const bankClient = read('src/app/admin/question-bank/QuestionBankClient.tsx');
const grading = read('src/app/admin/online-exams/[id]/grading/GradingClient.tsx');
const labels = read('src/lib/online-exam-labels.ts');
ok('حروف فارسی گزینه‌ها تعریف شده (الف..ح)', /PERSIAN_OPTION_LETTERS = \['الف', 'ب', 'ج', 'د', 'ه', 'و', 'ز', 'ح'\]/.test(optionLib));
ok('موتور طرح سؤال گزینه‌ها را فارسی نشان می‌دهد', /گزینه \{optionLabelByIndexFa\(i\)\}/.test(studio));
ok('راهنمای کلید در موتور طرح سؤال فارسی است (پارس سخت با پیام صریح)', /parseAnswerKeyStrict\(d\.correct\)/.test(authoringLib) && /مثلاً ب یا الف,ب/.test(importLib));
ok('بانک سؤال گزینه‌ها را فارسی نشان می‌دهد', /optionLabelByIndexFa\(i\)/.test(bankClient));
ok('صفحهٔ تصحیح کلید را فارسی نشان می‌دهد', /formatAnswerKeyFa\(q\.correctLabels\)/.test(grading));
ok('گزینه‌های آزمون دانشجو حرف فارسی دارند', /optionLabelFa\(/.test(runner) && /optionLabelFa\(String\.fromCharCode\(65 \+ oi\)\)/.test(runner));
ok('تقویم شمسی داخلی در ورودی تاریخ/ساعت', /FA_MONTHS/.test(jalali) && /WEEKDAYS/.test(jalali) && /type="time"/.test(jalali));
ok('تقویم شمسی دیگر از input تاریخ میلادی مرورگر استفاده نمی‌کند', !/type="date"/.test(jalali));

console.log('\n۴) اصطلاح‌شناسی و ویزارد');
ok('«استخر» در برچسب ساختار به «انتخاب تصادفی سؤال» تغییر کرد', /POOLED: 'انتخاب تصادفی سؤال'/.test(labels));
ok('«per دانشجو» حذف شده است', !/per دانشجو/.test(examBuilder));
ok('حالت کشیدن سؤال به تفکیک هر دانشجو توضیح فارسی دارد', /هر دانشجو جداگانه/.test(examBuilder) && /یکسان برای همه/.test(examBuilder));
ok('مرحلهٔ بخش‌ها/انتخاب تصادفی همیشه نمایان است تا قواعد استخر شبح نشوند',
  /showSectionsStep = true/.test(examBuilder) && /قواعد شبح/.test(examBuilder));
ok('پیش‌فرض ماتریس بازخورد تعریف و استفاده شد',
  /DEFAULT_REVIEW_MATRIX/.test(labels) && /DEFAULT_REVIEW_MATRIX/.test(examBuilder));
ok('گزینهٔ انتخاب گروه در فرم‌ها نام درس + گروه را نشان می‌دهد', /\{g\.courseTitle\} — گروه \{o\.groupNumber\}/.test(examPage));
ok('ورودی عنوان کپی دیگر با عنوان آزمون پرنما نیست', !/placeholder=\{exam\.title\}/.test(examPage));

console.log('\n۵) قواعد آزمون رسمی و زمان برنامه‌ریزی (تنظیمات مدیر)');
const settingsDefs = read('src/lib/settings.ts');
const builderLib = read('src/lib/online-exam-builder.ts');
ok('تنظیم انواع آزمون رسمی در تنظیمات مدیر', /ONLINE_EXAM_FORMAL_TYPES/.test(settingsDefs));
ok('تنظیم انواع آزمون با زمان از برنامه‌ریزی در تنظیمات مدیر', /ONLINE_EXAM_PLANNING_TYPES/.test(settingsDefs));
ok('تنظیم حداکثر مدت آزمون رسمی (پیش‌فرض ۱۲۰ دقیقه)', /ONLINE_EXAM_MAX_DURATION_MINUTES/.test(settingsDefs));
ok('گروه «آزمون آنلاین» در فهرست گروه‌های تنظیمات دیده می‌شود', /'آزمون آنلاین'/.test(settingsDefs));
ok('اکشن تنظیمات، قواعد رسمی و زمان برنامه‌ریزی را اعمال می‌کند',
  /normalizeFormalExamSettings\(effectiveInput, formalTypes\)/.test(actions)
  && /schedules\.scheduleType, 'EXAM'/.test(actions)
  && /plannedStartText\(slot\?\.examDate, slot\?\.startTime\)/.test(actions));
ok('اکشن تنظیمات سقف ۱۲۰ دقیقه و تداخل با سایر آزمون‌ها را بررسی می‌کند',
  /validateExamWindowPolicy\(\{/.test(actions)
  && /فاصلهٔ شروع تا پایان آزمون رسمی نباید بیش از/.test(actions)
  && /تداخل دارد/.test(actions));
ok('انتشار و تأیید آزمون همان قواعد مدت/تداخل/الزام زمان هم‌زمان را اجرا می‌کنند',
  (actions.match(/validateExamWindowPolicy\(\{/g) ?? []).length === 3
  && /برای آزمون هم‌زمان، شروع و پایان الزامی است/.test(actions));
ok('اکشن تنظیمات مهلت شبکه/جزء کارنامه را فقط برای مدیر تغییر می‌دهد',
  /isPrivileged\(user\) \? Math\.round\(normalized\.graceSeconds\) : exam\.graceSeconds/.test(actions)
  && /isPrivileged\(user\) \? normalized\.gradeComponent : exam\.gradeComponent/.test(actions));
ok('صفحهٔ سازنده سیاست‌ها، زمان برنامه‌ریزی و سقف مدت را به کلاینت می‌دهد',
  /formalTypes=\{formalTypes\}/.test(examPage) && /planningTypes=\{planningTypes\}/.test(examPage)
  && /plannedStart=\{plannedStart\}/.test(examPage) && /maxDurationMinutes=\{maxDurationMinutes\}/.test(examPage));
ok('کلاینت: نوع رسمی تلاش و شیوهٔ تحویل را قفل می‌کند',
  /const isFormalExam = formalTypes\.includes\(f\.examType\)/.test(examBuilder)
  && /attemptsAllowed: attemptsNum/.test(examBuilder)
  && /disabled=\{!editable \|\| isFormalExam\}/.test(examBuilder));
ok('کلاینت: زمان شروع و پایان دست استاد است (قفل نیست)',
  /const usesPlanningPrefill = planningTypes\.includes\(f\.examType\) && planned != null/.test(examBuilder)
  && !/disabled=\{!editable \|\| lock(Start|End)\}/.test(examBuilder));
ok('کلاینت: متن «قابل تغییر نیست» حذف شده است', !/قابل تغییر نیست/.test(examBuilder));
ok('کلاینت: عنوان فیلدها بدون «(شمسی)» است', !/شروع آزمون \(شمسی\)/.test(examBuilder) && !/پایان آزمون \(شمسی\)/.test(examBuilder));
ok('کلاینت: زیر فیلد پایان «خودکار: شروع + مدت زمان امتحان» نوشته شده', /خودکار: شروع \+ مدت زمان امتحان/.test(examBuilder) && /setEndTouched\(true\)/.test(examBuilder));
ok('کلاینت: برچسب مدت‌زمان «مدت زمان امتحان (دقیقه)» است', /مدت زمان امتحان \(دقیقه\)/.test(examBuilder));
ok('کلاینت: اعتبارسنجی سقف مدت پیش از ذخیره', /فاصلهٔ شروع تا پایان آزمون رسمی نباید بیش از/.test(examBuilder));
ok('کلاینت: نظارت در آزمون رسمی برای استاد قفل است (مدیر آزاد)',
  /disabled=\{!editable \|\| \(isFormalExam && !canApprove\)\}/.test(examBuilder));
ok('سرور: نظارت/وب‌کم آزمون رسمی برای غیرمدیر تغییر نمی‌کند',
  /const keepLockdown = formalTypes\.includes\(normalized\.examType\) && !isPrivileged\(user\)/.test(actions)
  && /lockdownLevel: finalLockdown/.test(actions));
ok('کلاینت: مهلت شبکه و جزء کارنامه فقط برای مدیر نمایش داده می‌شود',
  /canApprove && \(\s*<label[^>]*title="زمان اضافه/.test(examBuilder)
  && /canApprove && \(\s*(?:<>\s*)?<label[^>]*>\s*جزء کارنامه/.test(examBuilder));
ok('راهنمای تغییر سیاست در تنظیمات مدیر', /href="\/admin\/settings"/.test(examBuilder));

console.log('\n۶) بخش مجزای بانک سؤالات و تطابق مجموع بارم با نمرهٔ کل');
ok('مرحلهٔ «بانک سؤالات» در SEQ و BUILDER_STEPS تعریف و رندر می‌شود',
  /bank: 2, questions: 3/.test(examBuilder) && /'بانک سؤالات'/.test(examBuilder) && /step === SEQ\.bank/.test(examBuilder));
ok('انتخابگر بانک مشترک هم در بخش مجزا و هم در پنجره است',
  (examBuilder.match(/\{renderBankPickerPanel\(\)\}/g) ?? []).length === 2);
ok('سؤال‌های موجود در آزمون در بانک علامت «در آزمون» دارند و دوباره انتخاب نمی‌شوند',
  /alreadyInExam = usedBankIds\.has\(b\.id\)/.test(examBuilder) && /در آزمون/.test(examBuilder));
ok('دکمهٔ «+ افزودن از بانک سؤالات» تغییر نام یافته است',
  examBuilder.includes('+ افزودن از بانک سؤالات') && !examBuilder.includes('+ افزودن از بانک\n'));
ok('نمرهٔ کل در بخش سؤال‌ها از مجموع بارم خوانده می‌شود و هشدار اصلاح دارد',
  /نمرهٔ کل \(از بارم\):/.test(examBuilder) && /نیاز به اصلاح بارم/.test(examBuilder)
  && /برو و بارم سؤال‌ها را/.test(examBuilder) && /goStep\(SEQ\.questions\)/.test(examBuilder));
ok('تنظیم نمرهٔ کل مطلوب در تنظیمات مدیر و بررسی سمت سرور هنگام انتشار',
  /ONLINE_EXAM_TARGET_TOTAL_SCORE/.test(settingsDefs)
  && /targetTotalScore=\{targetTotalScore\}/.test(examPage)
  && /targetTotalScore,/.test(actions)
  && /targetTotalScore/.test(builderLib));

console.log('\n۷) هماهنگی انتشار/نمره‌دهی با فرانت‌اند (P1)');
const gradingLib = read('src/lib/online-exam-grading.ts');
const gradingEngine = read('src/lib/online-exam-grading-engine.ts');
const studentExams = read('src/app/student/online-exams/StudentExamsClient.tsx');
ok('بارم استخرهای «هر دانشجو جداگانه» در کنترل آمادگی انتشار حساب می‌شود',
  /deferredPools/.test(actions) && /pools: deferredPools/.test(actions));
ok('استاد نمی‌تواند نوع آزمون رسمی را عوض کند (دور زدن قفل‌ها)',
  /formalTypes\.includes\(exam\.examType as ExamType\).*input\.examType !== exam\.examType/.test(actions)
  && /formalTypes\.includes\(input\.examType as ExamType\)/.test(actions)
  && /formalTypes\.includes\(exam\.examType\) && !canApprove/.test(examBuilder));
ok('انتشار با تغییرات ذخیره‌نشدهٔ فرم هشدار و انتخاب می‌دهد',
  /settingsDirty/.test(examBuilder) && /publishConfirmOpen/.test(examBuilder)
  && /ابتدا ذخیرهٔ تنظیمات و سپس انتشار/.test(examBuilder));
ok('پیام انتشار بر اساس وضعیت واقعی (در انتظار تأیید یا منتشرشده) است',
  /r\.status === 'PENDING_APPROVAL' \? 'آزمون برای تأیید مدیر ارسال شد/.test(examBuilder));
ok('سؤال «توضیح» نمره ندارد و از مخرج نمره حذف می‌شود',
  /isDescription \? 0 : q\.maxScore/.test(gradingLib)
  && /type === 'DESCRIPTION' \? 0 : \(scoreRaw == null \? 1 : scoreRaw\)/.test(importLib));
ok('نمرهٔ منفی بانک به snapshot می‌رود و در تصحیح همهٔ انواع عینی اعمال می‌شود',
  /negativeScore: Math\.max\(0, Number\(item\.negativeScore \?\? 0\) \|\| 0\)/.test(builderLib)
  && /const negativeOf = \(snapshot: QuestionSnapshot\)/.test(gradingLib)
  && (gradingLib.match(/negativeScore: negative/g) ?? []).length >= 5);
ok('روش نمره‌دهی چندتلاش (gradingMethod) در انتشار نتایج اعمال می‌شود',
  /const method = \(exam\.gradingMethod \|\| 'HIGHEST'\) as GradingMethod/.test(gradingEngine)
  && /pickAttemptScore\(method,/.test(gradingEngine));
ok('«قبول/مردود» تا تکمیل تصحیح دستی null می‌ماند',
  /graded\.needsManual \|\| exam\.passScore == null/.test(engine)
  && /pending > 0 \|\| exam\?\.passScore == null/.test(gradingEngine));
ok('قفل «بازگشت به سؤال قبل» پالت شماره‌ها را هم می‌بندد',
  /target < maxReachedIdxRef\.current/.test(runner)
  && /disabled=\{!data\.exam\.allowBackwardNav && i < maxReachedIdxRef\.current\}/.test(runner));
ok('آزمون با وضعیت RUNNING برای دانشجو دکمهٔ شروع دارد',
  /r\.status === 'PUBLISHED' \|\| r\.status === 'RUNNING'/.test(studentExams));
ok('اعداد فارسی در ذخیرهٔ تنظیمات و بارم پذیرفته می‌شود',
  /const toNum = \(s: string\) => Number\(normalizeDigits\(s\)\)/.test(examBuilder)
  && /Number\(normalizeDigits\(raw\)\)/.test(examBuilder));
ok('زمان پایان ذخیره‌شده در بار اول بازنویسی نمی‌شود',
  /useState\(\(\) => Boolean\(splitJalaliDateTime\(exam\.endAtText\)\.date\)\)/.test(examBuilder));

console.log(`\nنتیجه: ${pass} گذشت، ${fail} شکست`);
if (fail) process.exit(1);
