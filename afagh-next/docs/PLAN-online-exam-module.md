# ماژول آزمون آنلاین — پلن اجرایی (v2)

**نسخه:** ۳ · **تاریخ:** ۱۴۰۵/۰۹/۲۲ · **وضعیت:** فازهای ۰–۶ اجرا و تکمیل شد — تنها موارد عملیاتی باقی است: آزمون دودی SEB واقعی پیش از اولین آزمون رسمی
**مخزن:** `afagh-next` · **مهاجرت‌ها:** `0160` (هسته) → `0161` (اجرا/رخداد) → `0162` (تصحیح/انتشار) → `0163` (نظارت سخت)

---

## ۰) خلاصهٔ اجرایی

- سامانه **هیچ ماژول آزمون آنلاین ندارد**؛ آنچه «امتحانات» نام دارد چرخهٔ کاغذی/حضوری است (سالن، صندلی، مراقب، صورتجلسه، تحویل اوراق).
- زیرساخت لازم آماده است: نقش‌ها/نشست، چنددانشگاهی، Redis، cron، MinIO، واردسازی Excel، نرمال‌سازی فارسی، زنجیرهٔ ممیزی، اجزای نمره.
- **تصمیم‌های قطعی:** پوشش همهٔ انواع آزمون (شامل جامع و تعیین‌سطح) · استاد می‌سازد و منتشر می‌کند با نظارت آموزش · نظارت سخت (قفل مرورگر + وب‌کم) · کارنامه فعلاً **فقط گزارش** با نقطهٔ اتصال آماده.
- **تطبیق با مودل:** ۱۶ نوع سؤال هستهٔ مودل + ۳ نوع رایج افزونه‌ای، ۷ رفتار تعاملی، ۴ روش نمره‌دهی، ماتریس بازخورد، و قفل مرورگر به سبک Safe Exam Browser.
- اجرا در **۷ فاز** (~۴۰ روز کاری) با تست واحد، تست امنیتی و بار-آزمایی ۲۰۰۰ نفره. آزمون تطبیقی (CAT/MST) فاز ۷ است، چون پیش‌نیازش کالیبراسیون سؤال با دادهٔ واقعی است.

---

## ۱) وضعیت فعلی — نتیجهٔ بررسی کد

| قابلیت | وضعیت | محل |
|---|---|---|
| برنامه‌ریزی امتحان حضوری (تقویم/سالن/صندلی/مراقب) | موجود، بالغ | `src/lib/exam-planning.ts`, `exam-scheduler.ts` |
| چرخهٔ تحویل اوراق و صورتجلسه (هش زنجیره‌ای) | موجود | `src/lib/exam-engine.ts`, `exam-core.ts` |
| کارت ورود به جلسه | موجود | `student/exam-card` |
| بانک سؤال | **غایب** | — |
| اجرای آزمون (Attempt/Answer/Timer) | **غایب** | — |
| تصحیح خودکار و صف تشریحی | **غایب** | — |
| قفل مرورگر / وب‌کم / رخداد تقلب | **غایب** | — |
| اجزای نمره و محاسبهٔ نهایی | موجود | `enrollments.*Score`, `professor/grades/grades-core.ts` |
| Redis (قفل/نرخ/حضور) | موجود | `session-lock.ts`, `rateLimit.ts`, `waitingRoom.ts` |
| cron | موجود (۸ مسیر) | `src/app/api/cron/*` |
| ذخیره‌سازی فایل | موجود | `src/lib/uploader.ts` (MinIO) |
| RLS + دروازهٔ استقرار | موجود و **اجباری** | `src/db/pg-hardening.sql`, `scripts/hardening.mjs` |

**نتیجه:** جداول `exam_sessions`/`exam_halls` فیزیکی‌اند و بازاستفاده نمی‌شوند. ماژول جدید فضای نام `online_exam_*` دارد و فقط با `offeringId` و `physicalSessionId` (اختیاری) به آن‌ها وصل می‌شود.

---

## ۲) مدل‌های آزمون آنلاین

### ۲٫۱ بر اساس هدف

| مدل | ماهیت | v1 |
|---|---|---|
| تمرینی / خودآزمایی | تلاش نامحدود، بازخورد فوری | ✔ |
| کوییز کلاسی | کوتاه، کم‌ریسک | ✔ |
| میان‌ترم | رسمی، نیم‌ترم | ✔ |
| پایان‌ترم | رسمی، حساس، نظارت سخت | ✔ |
| جبرانی / تکمیلی | غایبان موجه، با مجوز | ✔ |
| تعیین سطح / ورودی | بدون وابستگی به ترم، خروجی «سطح» | ✔ |
| جامع (دکتری) | چند سرفصل، مدت طولانی، اتصال به `comprehensive_exams` | ✔ |
| مهارتی / شبیه‌سازی | پروژه/نرم‌افزار | v3 |
| نظرسنجی/ارزشیابی | خارج از دامنه (ماژول `evaluations`) | — |

### ۲٫۲ بر اساس زمان‌بندی

| مدل | تعریف | پیامد فنی |
|---|---|---|
| همزمان (Scheduled) | شروع/پایان ثابت | زمان مطلق سرور؛ سیاست «دیرآمد» |
| پنجره‌ای (Windowed) | پنجرهٔ چندروزه، شروع آزاد، مدت ثابت | `expiresAt = min(startedAt + duration, exam.endAt)` |
| آزاد (Self-paced) | بدون پنجره | فقط تمرینی/کم‌ریسک |
| خانه‌بر (Take-home) | مهلت چندروزه، بدون نظارت | تصحیح تشریحی و تشابه‌یابی مهم می‌شود |

### ۲٫۳ بر اساس ساختار تولید سؤال

| مدل | توضیح | v1 |
|---|---|---|
| خطی (Linear) | ترتیب و مجموعهٔ ثابت | ✔ |
| تصادفی (Shuffled) | همان مجموعه، ترتیب/گزینه تصادفی | ✔ |
| استخر تصادفی (Pooled/LOFT) | هر دانشجو n سؤال از استخر موضوعی | ✔ |
| چندفرمی (A/B/C) | نسخه‌های کامل متفاوت | ✔ |
| بخش‌دار با تایمر مستقل | هر بخش زمان خودش | ✔ |
| انشعابی (Branching) | سؤال بعدی وابسته به پاسخ | v2 |
| چندمرحله‌ای (MST) | ماژول‌های سختی بر اساس مرحلهٔ قبل | فاز ۷ |
| تطبیقی (CAT) | انتخاب سؤال با IRT | فاز ۷ |

**پیش‌نیاز CAT/MST:** کالیبراسیون سؤال (~۲۰۰ پاسخ معتبر به هر سؤال). v1 دادهٔ پاسخ را کامل ذخیره می‌کند تا پس از دو ترم قابل کالیبراسیون باشد.

### ۲٫۴ انواع سؤال — تطبیق با مودل

| # | نوع مودل | نوع داخلی | تصحیح خودکار | نمرهٔ جزئی | فاز |
|---|---|---|---|---|---|
| ۱ | Multiple choice (تک/چندپاسخ) | `MCQ_SINGLE` / `MCQ_MULTI` | ✔ | ✔ | P1 |
| ۲ | True/False | `TRUE_FALSE` | ✔ | — | P1 |
| ۳ | Matching | `MATCHING` | ✔ | ✔ | P1 |
| ۴ | Short answer (wildcard/alternate) | `SHORT_ANSWER` | ✔ | — | P1 |
| ۵ | Numerical (تلورانس/واحد) | `NUMERICAL` | ✔ | — | P1 |
| ۶ | Essay (پیوست/تصحیح دستی) | `ESSAY` | دستی | — | P1 |
| ۷ | Description (بدون پاسخ) | `DESCRIPTION` | — | — | P1 |
| ۸ | Ordering (افزونه‌ای، پرکاربرد) | `ORDERING` | ✔ | ✔ | P1 |
| ۹ | Calculated | `CALCULATED` | ✔ | ✔ | P2 |
| ۱۰ | Calculated multichoice | `CALC_MULTI` | ✔ | ✔ | P2 |
| ۱۱ | Calculated simple | `CALC_SIMPLE` | ✔ | — | P2 |
| ۱۲ | Drag & drop into text | `DD_TEXT` | ✔ | ✔ | P2 |
| ۱۳ | Drag & drop markers | `DD_MARKERS` | ✔ | ✔ | P2 |
| ۱۴ | Drag & drop onto image | `DD_IMAGE` | ✔ | ✔ | P2 |
| ۱۵ | Embedded answers (Cloze) | `CLOZE` | ✔ | ✔ | P2 |
| ۱۶ | Random short-answer matching | `RANDOM_MATCHING` | ✔ | ✔ | P2 |
| ۱۷ | Select missing words | `SELECT_MISSING` | ✔ | ✔ | P2 |
| ۱۸ | CodeRunner (اجرای کد) | `CODE` | سندباکس | ✔ | P3 |
| ۱۹ | STACK (ریاضی نمادین) | `FORMULA` | CAS | ✔ | P3 |

**فاز ۱ (۱۱ نوع):** ۱–۸ + `CLOZE` ساده؟ خیر — P1 شامل ۱ تا ۸ است؛ بقیه در P2. برای شروع، همین ۸ نوع ۹۰٪ نیاز یک ترم را پوشش می‌دهد.

### ۲٫۵ رفتار تعاملی (Quiz behaviours در مودل)

| رفتار | معنی | پیامد فنی | فاز |
|---|---|---|---|
| `DEFERRED` | پاسخ به همه، بازخورد در پایان | پیش‌فرض؛ ذخیرهٔ آزاد | P1 |
| `IMMEDIATE` | بازخورد پس از ثبت هر سؤال | قفل پاسخ پس از ثبت | P2 |
| `ADAPTIVE` | ارسال هر سؤال + تلاش مجدد با جریمه | نمرهٔ هر تلاش، کسر جریمه | P2 |
| `ADAPTIVE_NOPENALTY` | همان بدون جریمه | — | P2 |
| `INTERACTIVE` | راهنما و تلاش چندباره در هر سؤال | آستانهٔ تلاش، بازخورد مرحله‌ای | P2 |
| `CBM` | نمره‌دهی بر پایهٔ قطعیت (۱–۳) | جریمهٔ قطعیت بالا + پاسخ غلط | P3 |
| `MANUAL` | فقط تشریحی | بدون تصحیح خودکار | P1 |

### ۲٫۶ روش نمره‌دهی و امتیازدهی

- **روش تلاش‌ها:** بالاترین / میانگین / اولین / آخرین (`gradingMethod`).
- **نمرهٔ سؤال:** کل-یا-هیچ، جزئی (سه حالت چندپاسخ)، منفی، وزن‌دار.
- **نرمال‌سازی:** مجموع به ۲۰، با `passScore` قابل تنظیم؛ اعشار قابل تنظیم.
- **تعیین سطح:** `levelCuts` (JSON) نگاشت درصد به سطح (A1…C2)؛ بدون اثر در کارنامه.
- **دو تصحیح‌کننده / rubric:** v2.

### ۲٫۷ ماتریس بازخورد و انتشار

چهار مرحله (در حین آزمون، بلافاصله پس از ارسال، تا باز بودن، پس از بسته‌شدن) × هفت قلم (نمره، درستی، پاسخ صحیح، پاسخ خود، بازخورد سؤال، بازخورد کل، بازخورد کلی). در `reviewMatrix` (JSON) ذخیره و در سرور فیلتر می‌شود — نه در کلاینت.

### ۲٫۸ سطوح نظارت (پیش‌فرض: سخت برای رسمی)

| سطح | مکانیزم | پیش‌فرض |
|---|---|---|
| `NONE` | فقط زمان و ذخیرهٔ خودکار | تمرینی |
| `BASIC` | تصادفی‌سازی، تک‌نشست، لاگ تب/کپی، بلاک کپی/راست‌کلیک | کوییز |
| `STRICT` | **SEB** + وب‌کم + تمام‌صفحه + تشخیص دستگاه/نمایشگر + پایش زنده | میان‌ترم/پایان‌ترم/جامع |

---

## ۳) تصمیم‌های معماری

1. **Snapshot در انتشار.** متن/گزینه‌ها/کلید در `snapshotJson` قفل می‌شود؛ ویرایش بانک، آزمون در حال اجرا را تغییر نمی‌دهد.
2. **زمان فقط از سرور.** هر پاسخ `serverNow` و `remainingMs` می‌دهد؛ کلاینت فقط نمایش می‌دهد.
3. **ذخیرهٔ خودکار + ادامه + بافر آفلاین.** upsert هر پاسخ، صف محلی، تلاش مجدد، ادامه پس از قطعی/رفرش.
4. **نمرهٔ آزمون ≠ نمرهٔ کارنامه.** فعلاً `REPORT_ONLY`؛ جدول `online_exam_grade_syncs` از حالا ساخته می‌شود تا فعال‌سازی بعدی فقط تغییر تنظیم باشد، نه مهاجرت.
5. **کلید پاسخ به کلاینت نمی‌رود.** یک serializer امن + تست منفی روی خروجی API. (RLS سطح ردیف است نه ستون؛ بنابراین حفاظت ستونی در لایهٔ برنامه است.)
6. **Seed قطعی.** ترتیب سؤال/گزینه با seed ذخیره‌شده بازتولید می‌شود؛ برای بازبینی و شکایت لازم است.
7. **چرخهٔ عمر idempotent.** `pg_advisory_xact_lock` + `FOR UPDATE`؛ ارسال دوباره همان نتیجه را برمی‌گرداند.
8. **RLS در همان زنجیرهٔ مهاجرت.** جداول تلاش/رخداد در ۰۱۶۱ و بقیه در ۰۱۶۲ سیاست می‌گیرند و به `RLS_TABLES` اضافه می‌شوند؛ قبل از هر استقرار دروازهٔ سخت‌سازی باید سبز باشد.
9. **رخدادها append-only.** گزارش یکپارچگی از `online_exam_events` ساخته می‌شود، نه از حدس کلاینت.
10. **قفل مرورگر یک قرارداد است، نه یک ادعا.** در حالت `STRICT` هر درخواست اجرا باید هدرهای SEB معتبر داشته باشد؛ در غیر این صورت ۴۰۳ + رخداد. در مرورگر عادی، بلاک کپی/پیست «بازدارنده» است نه «قفل» — و این را در UI هم صادقانه می‌گوییم.

---

## ۴) مدل داده (۱۲ جدول)

| جدول | نقش | ستون‌های کلیدی |
|---|---|---|
| `online_exam_defs` | تعریف آزمون | `termId`, `offeringId`, `comprehensiveExamId?`, `examType`, `deliveryMode`, `structureMode`, `gradingMode`, `questionBehaviour`, `gradingMethod`, `startAt`, `endAt`, `durationMinutes`, `graceSeconds`, `attemptsAllowed`, `passScore`, `shuffle*`, `questionsPerPage`, `allowBackwardNav`, `accessCodeHash`, `ipAllowlist`, `requireProctor`, `lockdownLevel`, `seb*Hash`, `webcamRequired`, `reviewMatrix`, `gradeComponent`, `gradeSyncMode`, `requireEduApproval`, `levelCuts`, `settingsJson`, `status`, `publishedAt/By` |
| `online_exam_sections` | بخش‌ها | `examId`, `title`, `order`, `timeLimitMinutes`, `instructions`, `shuffleQuestions`, `questionsPerPage` |
| `question_bank_items` | بانک سؤال | `universityId`, `courseId?`, `ownerStaffId?`, `type`, `stem`, `stemFormat`, `mediaJson`, `difficulty`, `bloomLevel`, `topicTags`, `defaultScore`, `negativeScore`, `partialCreditMode`, `answerKeyJson`, `explanation`, `settingsJson`, `status`, `version`, `usageCount` |
| `question_bank_options` | گزینه/جفت/ناحیه | `questionId`, `order`, `label`, `body`, `isCorrect`, `scoreShare`, `matchKey`, `feedback` |
| `online_exam_questions` | سؤالِ آزمون + snapshot | `examId`, `sectionId?`, `questionId?`, `order`, `score`, `isMandatory`, `poolGroupId?`, `snapshotJson` |
| `online_exam_pool_rules` | استخر تصادفی | `examId`, `sectionId?`, `tagFilter`, `difficultyMin/Max`, `typeFilter`, `drawCount`, `scoreEach`, `drawMode` |
| `online_exam_attempts` | تلاش | `examId`, `studentId`, `enrollmentId`, `attemptNo`, `status`, `seed`, `formVariant`, `startedAt`, `expiresAt`, `submittedAt`, `submitReason`, `score`, `maxScore`, `percentage`, `passed`, `sessionTokenHash`, `lastHeartbeatAt`, `extraTimePercent`, `integrityScore`, `levelResult` |
| `online_exam_attempt_questions` | پاسخ‌ها | `attemptId`, `examQuestionId`, `renderOrder`, `renderOptionsJson`, `answerJson`, `autoScore`, `manualScore`, `finalScore`, `gradingStatus`, `graderUserId`, `graderComment`, `triesCount`, `isFlaggedByStudent`, `timeSpentMs` |
| `online_exam_events` | رخداد یکپارچگی | `attemptId`, `at`, `type`, `severity`, `payloadJson`, `ip`, `uaHash` |
| `online_exam_incidents` | گزارش/بررسی مراقب | `attemptId`, `type`, `description`, `evidenceUrl`, `reportedByUserId`, `status`, `resolution` |
| `online_exam_grade_syncs` | اتصال آیندهٔ کارنامه | `examId`, `enrollmentId`, `component`, `score`, `previousValue`, `status`, `appliedByUserId` |
| `online_exam_result_publications` | انتشار نتیجه | `examId`, `publishedByUserId`, `publishedAt`, `scope` |
| `online_exam_incidents` | گزارش/بررسی تخلف (۰۱۶۳) | `examId`, `attemptId`, `type`, `description`, `evidenceUrl`, `reportedByUserId`, `status`, `resolution`, `resolvedByUserId/At` |
| `online_exam_webcam_shots` | مدرک وب‌کم (۰۱۶۳) | `attemptId`, `at`, `objectKey`, `mime`, `bytes`, `trigger`, `expiresAt`, `deletedAt` |

> **اصلاح §۴ (فاز ۵):** جدول سیزدهم `online_exam_webcam_shots` اضافه شد. دلیل: تصویر
> وب‌کم باید پس از ۳۰ روز حذف شود، ولی حذف ردیف از `online_exam_events` (که append-only
> است) زنجیرهٔ ممیزی را می‌شکند. پس مدرک در جدول جدا با `expiresAt`/`deletedAt` می‌نشیند
> و شیء MinIO پاک می‌شود. ستون‌های نظارتی تازه روی `online_exam_attempts`:
> `lockdownLevelAtStart`, `webcamRequiredAtStart`, `sebVerifiedAt`, `sebMismatchCount`,
> `sebQuitPasswordHash`, `webcamConsentAt`, `lastWebcamAt`, `deviceHash`,
> `extendedMinutes`, `voidReason`, `voidedByUserId`, `voidedAt`.

ایندکس‌های ضروری:

```sql
CREATE INDEX idx_oed_term_status ON "online_exam_defs" ("termId","status");
CREATE INDEX idx_oed_offering ON "online_exam_defs" ("offeringId");
CREATE INDEX idx_qbi_pick ON "question_bank_items" ("universityId","courseId","type","status");
CREATE UNIQUE INDEX uq_oea_attempt ON "online_exam_attempts" ("examId","studentId","attemptNo");
CREATE INDEX idx_oea_exam_status ON "online_exam_attempts" ("examId","status");
CREATE INDEX idx_oea_student ON "online_exam_attempts" ("studentId","examId");
CREATE UNIQUE INDEX uq_oeaq ON "online_exam_attempt_questions" ("attemptId","examQuestionId");
CREATE INDEX idx_oee_attempt_at ON "online_exam_events" ("attemptId","at" DESC);
```

---

## ۵) معماری کد

| فایل | مسئولیت | وابستگی |
|---|---|---|
| `src/lib/online-exam-types.ts` | تایپ‌ها و قراردادها | — |
| `src/lib/online-exam-core.ts` | ماشین حالت، زمان، seed/shuffle، نرمال‌سازی پاسخ | **خالص** |
| `src/lib/online-exam-grading.ts` | تصحیح انواع سؤال، جزئی/منفی، تحلیل سؤال | **خالص** |
| `src/lib/online-exam-integrity.ts` | قاعدهٔ پرچم و امتیاز یکپارچگی | **خالص** |
| `src/lib/online-exam-seb.ts` | ساخت کانفیگ SEB، هش کلیدها، اعتبارسنجی هدرها | `node:crypto` |
| `src/lib/online-exam-proctor.ts` | گارد اجرا، SEB، وب‌کم، داشبورد، ابطال/تمدید (فاز ۵) | `server-only` |
| `src/lib/online-exam-engine.ts` | شروع/ذخیره/ارسال/تصحیح/انتشار | `server-only` |
| `src/lib/online-exam-queries.ts` | خواندن UI + **serializer امن** | `server-only` |
| `src/app/{admin,professor,student}/online-exams/actions.ts` | اکشن‌های گارددار | `requireRole` |
| `src/app/api/exam/*` | اجرا (answer/heartbeat/submit/event/seb) | session + rate limit |

```
UI ─► /api/exam/attempt/:id/answer ─► engine.saveAnswer ─► core.validate ─► DB
submit ─► grading.autoGrade ─► (تشریحی؟) صف دستی ─► publish ─► گزارش
STRICT ─► seb.verify(headers) ─► 403 یا ادامه + رخداد
```

---

## ۶) صفحات و جریان‌ها

**دانشجو:** `/student/online-exams` (پیش‌رو/باز/پایان‌یافته) · `/student/online-exams/[id]/check` (تست دستگاه/SEB) · `/student/online-exams/[id]` (اجرا) · `/result`.

**استاد:** `/professor/online-exams` · `/[id]/builder` · `/[id]/monitor` (زنده) · `/[id]/grading` · `/[id]/report`.

**آموزش/مدیر:** `/admin/online-exams` (همه + اقدام اضطراری) · `/admin/question-bank` · `/admin/online-exams/reports`.

```
CREATED ─start─► IN_PROGRESS ─submit─► SUBMITTING ─► SUBMITTED ─► GRADING? ─► GRADED ─publish─► PUBLISHED
                     │                                  │
                     ├─ timeout/force ───────────────────┤
                     └─ void ─► VOIDED                   └─ void ─► VOIDED
```

---

## ۷) امنیت و ضدتقلب

| تهدید | کنترل |
|---|---|
| افشای کلید | serializer امن، تست منفی، عدم ارسال کل آزمون یک‌جا، snapshot |
| اشتراک حساب | توکن مقید به attempt، heartbeat، هش دستگاه، قفل دستگاه جدید تا آزادسازی مراقب |
| کپی/پیست/راست‌کلیک/درگ | در `BASIC`: بلاک `copy/cut/paste/contextmenu/selectstart/dragstart/print` + میان‌برهای `Ctrl+C/V/X/P/S/U`، `F12`, `Ctrl+Shift+I/J/C`؛ در `STRICT`: SEB این‌ها را در سطح سیستم‌عامل می‌بندد |
| جابه‌جایی تب/پنجره | `visibilitychange` + `blur` + خروج از تمام‌صفحه → رخداد با شدت و شمارش |
| اسکرین‌شات | مرورگر نمی‌تواند بگیرد؛ SEB/kiosk تلاش می‌کند؛ باقی با پایش و بازبینی پس‌رویدادی |
| نمایشگر دوم | `screen.isExtended` → هشدار/رخداد در `STRICT` |
| دستکاری زمان | `expiresAt` سرور + grace + اختلاف ساعت |
| ارسال دوباره | idempotent submit + `FOR UPDATE` + advisory lock |
| IDOR | `studentId` از نشست؛ بررسی ثبت‌نام در همان ارائه |
| اسکرپینگ سؤال | rate limit، صفحه‌به‌صفحه، عدم افشای بانک |
| بازپخش | CSRF + توکن attempt + nonce رخداد + هدر SEB |

### قفل مرورگر (SEB) — طراحی

- کلیدها: `configKey` و `examKey` تصادفی per-exam؛ فقط **هش** در DB (`sebConfigKeyHash`, `sebExamKeyHash`).
- تولید فایل `.seb`: مسیر `/api/exam/seb-config?attempt=…` (نیازمند نشست دانشجو + تلاش فعال)؛ شامل start URL، کلیدها، quit password، allowed URLs.
- اعتبارسنجی: هدرهای `X-SafeExamBrowser-ConfigKeyHash` و `X-SafeExamBrowser-RequestHash` با HMAC محاسبه و مقایسه می‌شوند (زمان‌ثابت). نبود/ناهمخوانی → ۴۰۳ + رخداد `SEB_MISMATCH`.
- quit password هر تلاش جداگانه و فقط برای مراقب نمایش داده می‌شود.
- **ماتریس پلتفرم:** Windows/macOS/iOS پشتیبانی رسمی SEB دارند. برای Android سیاست باید انتخاب شود: kiosk مدیریت‌شده (Android Enterprise) یا پذیرش سطح `BASIC` با هشدار. این تنها شکاف واقعی قفل موبایل است و باید صریح اعلام شود.

### وب‌کم

- فقط `STRICT`؛ رضایت‌نامهٔ صریح پیش از شروع.
- اسنپ‌شات JPEG کم‌حجم هر ۶۰–۱۲۰ ثانیه (تصادفی) + هنگام رخداد (خروج از تمام‌صفحه/تغییر دستگاه).
- ذخیره در MinIO، نگهداری ۳۰ روز، دسترسی فقط مراقب/آموزش، حذف خودکار پس از مهلت.
- هیچ تحلیل خودکار چهره/هویت در v1؛ فقط بازبینی انسانی.

---

## ۸) یکپارچگی با ماژول‌های موجود

| ماژول | اتصال |
|---|---|
| `course_offerings` / `enrollments` | فهرست و مجوز ورود؛ `enrollmentId` روی attempt |
| `professor/grades` | **فعلاً گزارش**؛ جدول sync آمادهٔ فعال‌سازی بعدی |
| قفل نهایی‌سازی نمره | در حالت اتصال آینده، sync رد و مسیر بازگشایی پیشنهاد می‌شود |
| `student/exam-card` | کارت جدا برای آزمون آنلاین؛ فیزیکی دست‌نخورده |
| `exam_sessions` | `physicalSessionId` اختیاری برای آزمون رایانه‌ای در سالن |
| `comprehensive_exams` | `comprehensiveExamId` برای آزمون جامع |
| اعلان‌ها | v2: یادآوری ۲۴/۱ ساعت، اعلان انتشار |
| `verification` | رسید با کد رهگیری |
| `audit-chain` | publish، تمدید، ابطال، تصحیح دستی، SEB mismatch |

---

## ۹) فازبندی

| فاز | تحویل | معیار پذیرش | تخمین | وضعیت |
|---|---|---|---|---|
| **۰ — پایه** | تصمیم‌ها، مهاجرت ۰۱۶۰، جدول‌ها، تایپ‌ها، هستهٔ خالص، تست | `tsc` صفر، تست هسته سبز، SQL بدون خطا | ۲ روز | ✔ انجام شد |
| **۱ — بانک سؤال** | ۸ نوع اول + Ordering، CRUD، برچسب/سختی، import Excel، پیش‌نمایش | ساخت ۵۰ سؤال از ۹ نوع، import ۱۰۰ سؤال | ۷ روز | ✔ انجام شد |
| **۲ — سازنده و رفتارها** | بخش‌ها، استخر، چندفرمی، snapshot، رفتار تعاملی، ماتریس بازخورد، انتشار | آزمون ۳ بخشی با استخر و رفتار ADAPTIVE | ۷ روز | ✔ انجام شد |
| **۳ — اجرای دانشجو** | لابی/تست دستگاه، رانر، autosave، ادامه، تایمر سرور، ارسال idempotent | قطع شبکه + رفرش بدون از دست رفتن پاسخ | ۸ روز | ✔ انجام شد |
| **۴ — تصحیح و گزارش** | تصحیح همهٔ انواع، صف تشریحی، تحلیل سؤال، تعیین سطح، خروجی CSV | ۳۰ دانشجو، ۵ تشریحی، گزارش سختی/تمایز | ۵ روز | ✔ انجام شد |
| **۵ — نظارت سخت** | SEB (تولید/اعتبارسنجی)، بلاک کپی/پیست، وب‌کم، داشبورد زنده، ابطال/تمدید | ۵۰ دانشجو، ۳ رخداد، ۱ تلاش ابطال‌شده | ۸ روز | ✔ انجام شد — `docs/online-exam-proctoring.md` |
| **۶ — سخت‌سازی و انتشار** | RLS کامل، بار ۲۰۰۰، مستندات، runbook، deploy | health 200، مهاجرت‌ها، صفر نشت کلید، p95<۳۰۰ms | ۴ روز | ✅ RLS ۱۲۴/۱۲۴ + rls-test ۲۲/۰ سبز · runbook: `docs/online-exam-phase6-runbook.md` · **بار ۲۰۰۰ (۲۰۲۶-۱۲-۱۴، cluster ۸ ورکر): ۴۸٬۰۰۰ درخواست، ۰ خطا، p95=۱۷۲ms، p50=۶۸ms — دروازهٔ p95<۳۰۰ms سبز** · سه اهرم: کش‌های in-process (نشست/دانشجو/تنظیمات آزمون)، کاهش رفت‌وبرگشت DB (saveAnswer ۵→۲ + پیش‌خواندن تلاش)، سناریوی ضربان ۴۰ث/پنجره ۶۰ث |
| **۷ — CAT/MST** | کالیبراسیون و انتخاب تطبیقی | پس از دو ترم دادهٔ پاسخ | بعدی | — |

**جمع v1: ~۴۱ روز کاری.** فازهای ۱→۲→۳ ترتیبی؛ ۴ و ۵ هم‌پوشان.

**تحویل فاز ۵ (خلاصه):** مهاجرت `0163` · `online-exam-seb.ts` · `online-exam-integrity.ts` ·
`online-exam-proctor.ts` · مسیرهای `/api/exam/seb-config`, `.../consent`, `.../webcam`,
`/api/admin/online-exams/[id]/monitor`, `/api/cron/exam-webcam-purge` · داشبورد
`/admin/online-exams/[id]/monitor` · پیش‌پرواز `/student/online-exams/[id]/check` ·
`ExamGuard` در رانر. تست خودکار: `tests/online-exam-integrity.test.ts` (۴۰ سنجه) +
`tests/online-exam-seb.test.ts` (۳۵ سنجه) — هر دو در زنجیرهٔ `npm test` — و `tsc` صفر.

**فاز ۶ — مرز دانشگاه (خلاصه):** `universityId` انتها-به-انتها اعمال شد — فهرست/شروع/وضعیت تلاش و صدور کانفیگ SEB دانشجو؛ و در مدیریت `loadExamForUser` با fallback به دانشگاه ارائه، به‌همراه فهرست آزمون‌ها/ارائه‌ها، ساخت و کپی. جزئیات در بخش «مرز دانشگاه (universityId)» در انتهای همین سند.

---

## ۱۰) تست و کیفیت

- **واحد:** ماشین حالت، زمان/grace، shuffle با seed، نرمال‌سازی فارسی، هر گریدر، جزئی/منفی، CBM، تحلیل سؤال.
- **قرارداد:** assert روی منبع — serializer کلید را حذف می‌کند، submit قفل دارد، `STRICT` بدون هدر SEB رد می‌شود.
  پوشش خودکار فاز ۵: `tests/online-exam-seb.test.ts` (مشتق‌سازی کلید، هش درخواست، پنج خروجی
  `verifySebRequest`، چرخش راز، plist و escape تزریق XML) و `tests/online-exam-integrity.test.ts`
  (وزن/سقف/شدت/نوار ریسک/سیاست اجرا).
- **یکپارچه:** start→answer→reload→submit→grade→publish روی DB تست.
- **امنیت:** اسکن خروجی API برای `answerKey`/`isCorrect`، IDOR، ارسال پس از انقضا، SEB mismatch.
- **بار:** ۲۰۰۰ هم‌زمان، autosave هر ۲۰ثانیه (~۱۰۰ req/s)، p95<۳۰۰ms.
- **مهاجرت:** اجرای دوبارهٔ ۰۱۶۰–۰۱۶۲، دروازهٔ RLS سبز.

---

## ۱۱) ریسک‌ها

| ریسک | کاهش |
|---|---|
| قطعی اینترنت | autosave + بافر محلی + grace + تمدید مراقب |
| بار دقیقهٔ اول | Redis حضور، upsert سبک، ایندکس، ورود پله‌ای |
| نشت سؤال | snapshot، عدم ارسال کلید، تصادفی‌سازی، انتشار پس از بسته‌شدن |
| دعوای نمره | snapshot تغییرناپذیر، seed بازتولیدپذیر، audit |
| SEB روی Android | سیاست kiosk یا `BASIC` با هشدار صریح |
| وب‌کم و حریم خصوصی | رضایت، نگهداری ۳۰ روز، دسترسی محدود، حذف خودکار |
| توقف استقرار با RLS | سیاست در همان مهاجرت + افزودن به `RLS_TABLES` |
| گسترش دامنه | فازبندی؛ CAT/MST فقط فاز ۷ |

---

## ۱۲) تصمیم‌های قطعی‌شده

1. **دامنه:** همهٔ انواع آزمون، شامل جامع و تعیین‌سطح. CAT/MST فاز ۷.
2. **سازنده:** استاد می‌سازد و می‌تواند منتشر کند؛ آموزش نظارت کامل دارد (مشاهده، ابطال، تمدید، توقف انتشار). گیت «تأیید پیش از انتشار» به‌صورت تنظیم (`requireEduApproval`) هست، پیش‌فرض خاموش.
3. **نظارت:** `STRICT` (SEB + وب‌کم) برای آزمون رسمی؛ `BASIC` برای کوییز؛ `NONE` برای تمرینی.
4. **کارنامه:** فعلاً فقط گزارش؛ جدول و قرارداد اتصال از حالا ساخته می‌شود تا فعال‌سازی بعدی مهاجرت نخواهد.

**موارد باز — در فاز ۵ نهایی شد:**

1. **سیاست Android:** آزمون `STRICT` روی Android مجاز نیست (SEB رسمی kiosk کامل ندارد). دانشجو باید
   دسکتاپ یا iOS استفاده کند؛ جایگزین، برگزاری `BASIC` با هشدار صریح برای همان دانشجو. سیاست در
   `resolveRunPolicy` و UI صریح اعلام شده است. اگر Android Enterprise مستقر شود، فقط همین سیاست عوض می‌شود.
2. **مدت نگهداری تصاویر وب‌کم:** ۳۰ روز، با cron روزانه (`/api/cron/exam-webcam-purge`)؛ ردیف با
   `deletedAt` می‌ماند تا حذف قابل حسابرسی باشد.
3. **دامنهٔ اجباری‌بودن وب‌کم:** اجباری برای همهٔ پایان‌ترم‌ها نیست؛ هر آزمون با `webcamRequired` خودش
   تصمیم می‌گیرد و پیش‌فرض `STRICT` = روشن است. دلیل: تفاوت زیرساخت و ملاحظات حریم خصوصی دانشکده‌ها.

---

## ۱۳) خارج از محدودهٔ v1

- CAT/MST (فاز ۷، نیازمند کالیبراسیون)
- تصحیح دوگانهٔ کور و rubric تحلیلی (v2)
- آزمون گروهی/همکاری و شبیه‌سازی نرم‌افزار
- import/export استاندارد QTI
- تحلیل چهره/هویت خودکار
- اپ موبایل اختصاصی (v1 وب واکنش‌گرا + SEB موبایل)

---

## ۱۴) پیوست — پیکربندی نمونه

```json
{
  "title": "پایان‌ترم پایگاه داده — گروه ۱",
  "examType": "FINAL",
  "deliveryMode": "SCHEDULED",
  "structureMode": "SECTIONED",
  "gradingMode": "HYBRID",
  "questionBehaviour": "DEFERRED",
  "gradingMethod": "HIGHEST",
  "startAt": "1405-10-20T09:00:00+03:30",
  "endAt": "1405-10-20T11:00:00+03:30",
  "durationMinutes": 90,
  "graceSeconds": 60,
  "attemptsAllowed": 1,
  "shuffleQuestions": true,
  "shuffleOptions": true,
  "questionsPerPage": 1,
  "lockdownLevel": "STRICT",
  "webcamRequired": true,
  "gradeSyncMode": "REPORT_ONLY",
  "reviewMatrix": { "closed": ["MARKS", "CORRECT_ANSWER", "FEEDBACK"] },
  "sections": [
    { "title": "چندگزینه‌ای", "timeLimitMinutes": 40, "pool": { "drawCount": 15, "scoreEach": 1 } },
    { "title": "تشریحی", "timeLimitMinutes": 50, "questions": 2 }
  ]
}
```

### مرز دانشگاه (universityId)

مرز دانشگاه یک قید **لایهٔ برنامه** است، نه RLS؛ خلاصهٔ منابع و نقاط اجرا:

- **منبع دانشجو:** `students.universityId` (نشست دانشجو)؛ **منبع آزمون:** `online_exam_defs.universityId` که هنگام ساخت از `course_offerings.universityId` کپی می‌شود.
- **دانشگاه مؤثر (fallback):** `resolveExamUniversityId` در `src/lib/online-exam-access.ts` اول مقدار غیرتهی خودِ آزمون را برمی‌گرداند و اگر NULL بود، `course_offerings.universityId` همان ارائه را جایگزین می‌کند.
- **سیاست NULL:** `universityMismatch` فقط وقتی رد می‌کند که **هر دو** طرف مقدار داشته باشند و متفاوت باشند؛ NULL در هر طرف یعنی بدون تعارض (سازگاری با دادهٔ قدیمی و نصب تک‌دانشگاهی).
- **اجرا — دانشجو:** فهرست `/student/online-exams` با `coalesce(e.universityId, o.universityId)` فیلتر می‌شود؛ شروع تلاش (`startAttempt`)، وضعیت تلاش (`getAttemptState`) و صدور کانفیگ SEB (`issueSebConfig`) هم دوباره همین بررسی را انجام می‌دهند (دفاع در عمق).
- **اجرا — مدیر/آموزش:** `loadExamForUser` با دانشگاه مؤثر + `canActOnUniversity` گارد می‌کند؛ فهرست آزمون‌ها، فهرست ارائه‌های قابل انتخاب/مقصد کپی، ساخت آزمون و کپی هم به همان دانشگاه محدود شده‌اند (استاد علاوه بر آن مالکیت ارائه را دارد).
- **بانک سؤال:** انتخاب/افزودن سؤال از بانک به دانشگاه آزمون محدود است و سؤال‌های NULL به‌عنوان مشترک پذیرفته می‌شوند.
- **تفکیک از RLS:** RLS فعلی نقش/مالکیت‌محور است (`app.user_id` + `user_roles`) و تفکیک دانشگاه را تضمین نمی‌کند؛ سبز بودن RLS ۱۲۳/۱۲۳ یعنی پوشش جدول‌ها، نه مرز دانشگاه. هر مسیر جدید باید از `resolveExamUniversityId`/`universityMismatch` (دانشجو) یا `loadExamForUser` (مدیریت) عبور کند.

---

> این سند مرجع اجراست. با پیشرفت هر فاز به‌روزرسانی می‌شود؛ تغییر تصمیم‌های بخش ۱۲ باید صریح ثبت شود.
