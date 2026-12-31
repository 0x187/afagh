# ممیزی معماری عمیق بک‌اند ماژول مالی سامانه آفاق

**مأموریت:** Task #2 — بررسی معماری بک‌اند ماژول مالی  
**محدودهٔ کد:** `D:\farzi\git\afagh\afagh-next` (ریپو FINAL، HEAD=`863fa763`)  
**پشته:** Next.js 16.5.1 (App Router / Server Actions) + Drizzle ORM + PostgreSQL + Redis  
**روش:** خواندن ایستا و ردیابی جریان واقعی کد (بدون اصلاح هیچ فایلی در `src/`)، با تکیه بر شاهد `فایل:خط`.  
**تاریخ:** ۱۴۰۵/۱۰/۰۷ (۲۸ دسامبر ۲۰۲۶)

---

## ۱. خلاصهٔ اجرایی و جمع‌بندی معماری

ماژول مالی آفاق از نظر **پوشش عملیاتی و دفاع لایه‌ای** پیشرفته است: ۲۰ نوع تراکنش مجاز با `CHECK` در دیتابیس، ایندکس یکتای جزئی `uq_student_ledger_tuition_charge`، قفل `FOR UPDATE`، گاردهای `requireStudentScope` / `requireStudentUni` / `assertServerActionOrigin`، دو استخر اتصال (مالک و `afagh_app` با RLS)، رمزنگاری PII و Blind Index، رمزنگاری سکرت‌های `system_settings`، و لاگ ممیزی در عملیات حساس.

با این حال، **معماری «تک‌منبعی شارژ» ادعا‌شده در کد، در عمل سه مسیر موازی و ناسازگار دارد**، و چند حفرهٔ ساختاری در همزمانی، تفکیک حوزهٔ دسترسی خواندن، و پوشش RLS وجود دارد که می‌تواند به صدور فاکتور نادرست، شکست شارژ همزمان، یا افشای PII مالی منجر شود.

| شدت | تعداد | محور غالب |
|---|---:|---|
| Critical | ۳ | همزمانی/23505، تک‌منبعی شارژ، پوشش RLS |
| High | ۵ | OLA خواندن، واگرایی موتورها، تخفیف/پوشش، fail-open تنظیمات، عدم ممیزی شارژ خودکار |
| Medium | ۱۱ | N+1 و کارایی، گردکردن، سقف ضریب، کش تنظیمات، تناقض گزارش‌ها |
| Low | ۶ | تکرار کوئری، کد مرده، کپلینگ |

**۵ ریسک برتر (Critical/High):**
1. **C1** — بازیابی 23505 *داخل* `db.transaction` بدون SAVEPOINT؛ در PostgreSQL تراکنش پس از خطا aborted می‌شود و بک‌استاپ «به‌روزرسانی ردیف برنده» عملاً غیرقابل اجراست.
2. **C2** — `chargeByFormulaAction` مستقیماً `TUITION_CHARGE` درج می‌کند (بدون قفل/upsert و با موتور محاسبهٔ متفاوت) ⇒ همپوشانی و تناقض با دو مسیر شارژ دیگر.
3. **C3** — `GRANT SELECT ON ALL TABLES` به `afagh_app` در حالی که `student_subject_fees` و `student_course_tuition_overrides` RLS ندارند ⇒ عایق سطری در مسیر RLS شکسته است.
4. **H1** — صفحات خواندن مالی ادمین فقط `requireRole(FINANCE)` دارند، نه `requireStudentScope` ⇒ دسترسی بین‌بخشی به کد ملی/شماره کارت/گردش مالی دانشجویان همان دانشگاه.
5. **H2/H3/H4** — واگرایی محاسبه میان `computeTermTuition` و `computeFormulaTuition`، و نادیده‌گرفتن `appliesTo` / `maxPercent` / `startTermId..endTermId` در تخفیف و پوشش بنیاد ⇒ مبلغ نمایشی و فاکتور/کارNAMه می‌توانند اینچنین از هم فاصله بگیرند.

---

## ۲. نمودارهای معماری

### ۲.۱ جریان شارژ شهریه (Charge Paths)

```mermaid
flowchart TD
  A1["Admin: chargeByFormulaAction<br/>actions/ledger.ts:282"] --> B1["computeFormulaTuition<br/>finance-engine/formulas.ts:26"]
  A2["Enrollment/Equivalence<br/>enroll-engine/equivalence.ts:218"] --> B2["chargeTermTuition<br/>tuition-engine.ts:402"]
  A3["Admin: chargeSpecialTermTuitionAction<br/>actions/tuition-leave.ts:97"] --> B3["chargeLeaveWithdrawalTuition<br/>leave-tuition-charge.ts:144"]

  B2 --> SP{"resolveSpecialTermCharge<br/>student_term_states.statusTitle"}
  SP -- "مرخصی/انصراف" --> B3
  SP -- "عادی" --> B4["computeTermTuition<br/>tuition-engine.ts:219"]
  B4 --> R1["resolveTuitionRule + tuition_coefficients<br/>+ subject_fees + overrides"]
  B3 --> R2["resolveTuitionRule + getLeaveWithdrawalRules<br/>system_settings"]

  B1 --> G1["gates: requireRole/Origin/Scope/Uni<br/>+ tuitionAppliesForStudent"]
  B2 --> G2["NO role/origin/session gate<br/>inside library"]
  B3 --> G3["gates (when from Action only)"]

  G1 --> I1["INSERT TUITION_CHARGE<br/>referenceId=formula.id<br/>NO FOR UPDATE / NO upsert"]
  G2 --> T1["db.transaction"]
  G3 --> T2["db.transaction"]
  T1 --> L1["SELECT ... FOR UPDATE on TUITION_CHARGE"]
  T2 --> L2["SELECT ... FOR UPDATE on TUITION_CHARGE"]
  L1 --> M1["tuitionAppliesForMode gate"]
  L2 --> M2["tuitionAppliesForMode gate"]
  M1 --> U1["UPDATE existing / INSERT new<br/>catch 23505 INSIDE tx (dead fallback)"]
  M2 --> U2["UPDATE existing / INSERT new<br/>catch 23505 INSIDE tx (dead fallback)<br/>+ appendAudit"]
  I1 --> DB[("student_ledger<br/>uq_student_ledger_tuition_charge<br/>(studentId, termId, TUITION_CHARGE)")]
  U1 --> DB
  U2 --> DB

  style I1 fill:#ffe4e6,stroke:#e11d48
  style U1 fill:#fef3c7,stroke:#d97706
  style U2 fill:#fef3c7,stroke:#d97706
  style DB fill:#dbeafe,stroke:#2563eb
```

### ۲.۲ مدل دادهٔ مالی (روابط کلیدی)

```mermaid
erDiagram
  students ||--o{ student_ledger : "studentId"
  students ||--o| student_term_states : "studentId + termId"
  students ||--o{ student_discounts : "studentId"
  students ||--o{ student_sponsorships : "studentId"
  students ||--o{ student_loans : "studentId"
  students ||--o{ payment_cheques : "studentId"
  students ||--o{ student_tuition_overrides : "studentId"
  students ||--o{ student_course_tuition_overrides : "studentId"
  students ||--o{ student_subject_fees : "studentId"
  students ||--o{ financial_clearances : "studentId + termId"

  academic_terms ||--o{ student_ledger : "termId"
  academic_terms ||--o| tuition_coefficients : "termId (unique)"
  academic_terms ||--o{ student_term_states : "termId"
  financial_terms ||--o{ tuition_rules : "entryTermId / currentTermId"
  course_modes ||--o{ students : "studyingMode (logic, no FK)"

  tuition_rules ||--o{ tuition_coefficients : "termType / priority"
  tuition_discount_types ||--o{ student_discounts : "discountTypeId"
  tuition_sponsors ||--o{ student_sponsorships : "sponsorId"
  loan_products ||--o{ student_loans : "loanProductId"
  welfare_funds ||--o{ student_loans : "welfareFundId"
  subject_fee_types ||--o{ student_subject_fees : "subjectFeeTypeId"
  student_ledger ||--o{ payment_cheques : "ledgerTxnId (on cleared)"
  student_ledger ||--o{ student_loans : "ledgerTxnId (legacy)"

  student_ledger {
    int id PK
    int studentId FK
    int termId FK
    int financialTermId FK
    varchar transactionType "20-type CHECK"
    numeric amount "12,0"
    varchar depositType
    varchar cardNo "PII"
    varchar payerNationalCode "PII"
    text legacyRem "PII"
    unique uq_student_ledger_tuition_charge
  }
  tuition_rules {
    int id PK
    int degreeLevelId
    int majorId
    varchar termType
    varchar offeringType
    numeric fixedAmount "12,0"
    numeric perUnitTheory "12,0"
    numeric perUnitPractical "12,0"
    numeric perUnitGeneral "12,0"
    int priority
  }
  tuition_coefficients {
    int id PK
    int termId UK
    numeric fixed_coefficient "4,2"
    numeric variable_coefficient "4,2"
  }
  student_term_states {
    int id PK
    int studentId
    int termId
    varchar statusTitle "مرخصی/انصراف"
    varchar sourceStatusCode "سما"
    unique uq_student_term_states
  }
```

### ۲.۳ رقابت همزمان روی شارژ (نمودار توالی مشکل‌ساز)

```mermaid
sequenceDiagram
  participant R1 as Request A (FOR UPDATE)
  participant R2 as Request B (INSERT)
  participant PG as PostgreSQL
  Note over PG: هر دو TUITION_CHARGE ندارند
  R1->>PG: BEGIN; SELECT ... FOR UPDATE → 0 rows (قفل gap وجود ندارد)
  R2->>PG: BEGIN; SELECT ... FOR UPDATE → 0 rows
  R1->>PG: INSERT TUITION_CHARGE → OK
  R2->>PG: INSERT TUITION_CHARGE → ERROR 23505 (tx aborted)
  R2->>PG: catch 23505 → SELECT ... FOR UPDATE
  PG-->>R2: ERROR 25P02: current transaction is aborted
  Note over R2: بک‌استاپ غیرفعال؛ ROLLBACK کامل
  R1->>PG: COMMIT
```

---

## ۳. مدل داده و یکپارچگی ساختاری

### ۳.۱ ساختار و قیود کلیدی

| جدول | شاهد | نکات معماری |
|---|---|---|
| `student_ledger` | `src/db/schema.ts:1883-1932` | `amount numeric(12,0)` (ریال صحیح، دقیق در DB)؛ `transactionType` با `ck_student_ledger_txn_type` شامل **۲۰ نوع** (خط ۱۹۲۸)؛ `uniqueIndex` جزئی `uq_student_ledger_tuition_charge` روی `(studentId, termId, transactionType) WHERE transactionType='TUITION_CHARGE'` (خط ۱۹۳۱)؛ ایندکس‌های `idx_student_ledger_student` (خط ۱۹۲۴)، `idx_student_ledger_fin_term`، `idx_student_ledger_deposit_type`؛ ستون‌های PII مهاجرتی `payerNationalCode`, `cardNo`, `accountNo`, `legacyRem` (خطوط ۱۹۰۴-۱۹۱۵). |
| `tuition_rules` | `src/db/schema.ts:4041-4077` | جدول یکپارچه جایگزین `tuition_fee_rules` و `tuition_formulas`؛ چهار نرخ `numeric(12,0)`؛ کلیدهای محدودکننده `degreeLevelId`, `majorId`, `facultyId`, `termType`, `offeringType`, `entryYearFrom/To`, `termFrom/To`, `entryTermId`, `currentTermId`, `clinicalPhase`, `priority`, `universityId`؛ **فاقد cualquier unique index** ⇒ امکان تعریف قواعد هم‌ساخت متعدد (با تکیه بر گره‌شکن `resolveTuitionRule`). |
| `tuition_coefficients` | `src/db/schema.ts:4159-4171` | `fixed_coefficient` و `variable_coefficient` هر دو `numeric(4,2)`؛ `unique(termId)` و `unique(financialTermId)`؛ **امکان ضریب صفر در DB وجود دارد** ولی در موتور به ۱ تبدیل می‌شود (ر.ک M3). |
| `student_term_states` | `src/db/schema.ts:670-695` | `unique(studentId, termId)`؛ سه لایه وضعیت `source*` / `normalized*` / وضعیت نهایی؛ منبع تشخیص مرخصی/انصراف صرفاً `statusTitle` است (ر.ک M12). |
| `tuition_discount_types` / `student_discounts` | `src/db/schema.ts:3679-3746` | `maxPercent numeric(5,2)` و `requiresApproval` در کاتالوگ؛ `appliesTo` و `status` در تخصیص؛ **فاقد unique** و فاقد ایندکس روی `studentId` / `termId`. |
| `tuition_sponsors` / `student_sponsorships` | `src/db/schema.ts:3749-3790` | `startTermId`, `endTermId`, `fixedPercent`, `variablePercent`, `appliesTo`, `coverageKind`؛ ایندکس‌های `idx_student_sponsorships_fin_term` و `idx_student_sponsorships_start_end` وجود دارند ولی ستون‌های بازه در محاسبه استفاده نمی‌شوند (H4). |
| `loan_products` / `student_loans` | `src/db/schema.ts:3966-4002` | `maxAmount` در کاتالوگ اعمال می‌شود (`actions/loans.ts:61`)؛ `student_loans.welfareFundId` فاقد FK در اسکیما (فقط در SQL مهاجرت، خط ۳۹۹۰)؛ `ledgerTxnId` به `student_ledger` برای پیوندlegacy. |
| `subject_fee_types` / `student_subject_fees` | `src/db/schema.ts:4174-4204` | `code` یکتا؛ `variablePercent numeric(5,2)`؛ `unique(studentId, termId, subjectFeeTypeId)` و نسخهٔ مالی؛ **بدون RLS** (C3). |
| `course_modes` | `src/db/schema.ts:1872-1881` | `appliesTuition` (۰=معاف) + `unique(code, universityId)`؛ رابطه با `students.studyingMode` منطقی و بدون FK است؛ fail-closed به «مشمول» (`finance-rules/course-modes.ts:15-25`). |
| `student_tuition_overrides` / `student_course_tuition_overrides` / `welfare_funds` | `src/db/schema-welfare.ts:17-67` | عمداً در `schema.ts` نیستند (مهاجرت دستی `0081_welfare_student_formula.sql`)؛ `idx_scto_lookup` فقط روی `(studentId, termId, courseId)`؛ **دومی بدون RLS** (C3). |
| `payment_cheques` | `src/db/schema.ts:3793-3810` | `amount numeric(12,0)`؛ `status` چهارحالته؛ `ledgerTxnId` FK به `student_ledger`؛ فقط `CLEARED` در مانده اثر دارد (`finance-rules/index.ts:14-16`). |
| `financial_clearances` | `src/db/schema.ts:1934-1942` | `unique(studentId, termId)`؛ ستون عجیب `UNIQUE: text('UNIQUE')` (خط ۱۹۴۱) — احتمالاً باقی‌ماندهٔ مهاجرت از اسکیما قدیمی. |

### ۳.۲ تحلیل دقت عددی و حذف/تغییر

- **DB دقیق، لایهٔ محاسبه شناور:** تمام مبالغ در DB `numeric(12,0)` (ریال صحیح) و ضرایب `numeric(4,2)`/`numeric(5,2)`اند؛ ولی `_engine`ها ردیف‌ها را با `Number()` به `number` JS تبدیل می‌کنند (`tuition-resolver.ts:24-27`, `finance-rules/numbers.ts:14-22`) و سپس `Math.round` می‌زنند (`tuition-engine.ts:330,349-350`, `finance-rules/formulas.ts:222-228`). در مقیاس ۴۲ هزار پرونده و تجمیع صدها هزار ردیف، جمع‌های JS (`statement.ts:530-739`, `list-students.ts:263-272`) در معرض خطای ممیز شناور قرار دارند؛ در حالی که SQL تجمیع `numeric` دقیق است. پیشنهاد: تجمیع نهایی در SQL با `numeric`، یا محاسبهٔ صحیح با مقیاس ثابت (`money.ts` الگوی موجود) در لایهٔ دامنه.
- **دو `toNum` متفاوت:** `tuition-rules.ts:57` از `Number(v)` سهل‌گیرانه و `finance-rules/numbers.ts:14` regex سخت‌گیرانه استفاده می‌کند؛ `tuition-engine.ts:27` مورد اول را re-export می‌کند. ورودی نامعتبر بدون خطا به ۰ تبدیل می‌شود (r.ک M11).
- **رفتار حذف:** تقریباً تمام FKها WITHOUT `ON DELETE CASCADE` هستند (مثلاً `student_ledger.studentId` خط ۱۸۸۵) ⇒ حذف دانشجو/ترم/قاعده با تراکنش‌های مالی شکست می‌خورد (حفاظت خوب)، ولی Absence of ARCHIVE policy برای `student_ledger` (۴۰۹٬۲۷۸ ردیف در پروفایل production، `patches.sql:457`) ریسک رشد بدون پارتیشن‌بندی دارد (`pg-hardening.sql:16-20` الگوی پارتیشن صرفاً کامنت است).

---

## ۴. موتور محاسبه و تک‌منبعی شارژ

### ۴.۱ مسیرهای موجود و میزان همپوشانی

| مسیر | نقطهٔ ورود | محاسبه | قفل/idempotency | ممیزی | گارد |
|---|---|---|---|---|---|
| A | `chargeTermTuition` (`tuition-engine.ts:402`) | `computeTermTuition` | `FOR UPDATE` + unique + fallback معیوب | **ندارد** | **ندارد** (تابع کتابخانه) |
| B | `chargeLeaveWithdrawalTuition` (`leave-tuition-charge.ts:144`) | `resolveSpecialTermCharge` | `FOR UPDATE` + unique + fallback معیوب | `FINANCE_LEAVE_WITHDRAWAL_CHARGED` (خط ۲۴۳) | فقط در `chargeSpecialTermTuitionAction` |
| C | `chargeByFormulaAction` (`actions/ledger.ts:282`) | `computeFormulaTuition` | **هیچ‌کدام** (INSERT ساده) | `FINANCE_TUITION_CHARGED` (خط ۳۲۴) | کامل (`FINANCE`, Origin, Scope, Uni) |

**نتیجه:** ادعای «تک‌منبعی صدور فاکتور» (`leave-tuition-charge.ts:141-142`, `tuition-engine.ts:399-400`) تنها در رابطهٔ A↔B برقرار است؛ مسیر C خارج از این چتر است و حتی از همان `transactionType='TUITION_CHARGE'` استفاده می‌کند. بنابراین:
- اگر کارشناس هم «شارژ فرمولی» و هم «شارژ ترم» را بزند، دومی با `23505` مواجه می‌شود؛ و برعکس، `chargeTermTuition` ردیف C را پیدا کرده و **مبلغش را با فرمول کاملاً متفاوتی بازنویسی می‌کند** (`tuition-engine.ts:442-477`).
- `chargeByFormulaAction` `referenceId = formula.id` می‌نویسد (خط ۳۲۰)، حال آنکه A و B `referenceId` را تهی می‌گذارند؛ گزارش‌هایی چون `discounts.ts:26` و `sponsorships.ts:108` صرفاً `transactionType` را جمع می‌زنند، ولی سایر مصرف‌کنندگان `referenceId` دچار ابهام می‌شوند.

### ۴.۲ واگرایی الگوریتمی `computeTermTuition` در برابر `computeFormulaTuition`

| بُعد | `computeTermTuition` (`tuition-engine.ts:219-373`) | `computeFormulaTuition` (`finance-engine/formulas.ts:26-77`) |
|---|---|---|
| انتخاب قاعده | `resolveTuitionRule` با `termType`, `offeringType`, `universityId`, `termLevelOnly` (خطوط ۲۵۹، ۳۲۴) | `pickFormula` بدون `termType`/`offeringType`/`universityId` و با فیلتر ویژهٔ `termFrom/termTo` (خطوط ۵۰-۵۵، `finance-rules/formulas.ts:73-117`) |
| شهریهٔ ثابت | قاعدهٔ `termLevelOnly` + `includeFixed` | همان فرمولِ تک‌قاعده‌ای برای ثابت و متغیر |
| ضریب نیمسال | `tuition_coefficients` (خط ۳۴۸) | **اعمال نمی‌شود** |
| مبالغ موضوعی | `subject_fee_types` + `student_subject_fees` (خط ۳۵۳) | **اعمال نمی‌شود** |
| فرمول ویژهٔ دانشجو / درس | `student_tuition_overrides` + `student_course_tuition_overrides` (خطوط ۲۳۷-۲۵۶) | **اعمال نمی‌شود** |
| سطل‌بندی واحد | `bucketCourseUnits` به تفکیک درس (خط ۳۲۹) | `totalBuckets` تجمیعی (خط ۷۳) |
| دروس انتقالی | `isNull(enrollments.sourceUniversityId)` (خط ۲۸۷) | همان (خط ۷۰) |
| محدودیت دانشگاه | در بافت resolver (خط ۲۳۱) | **ندارد** ⇒ قواعد دانشگاه دیگر هم کاندید می‌شوند |

بنابراین «انتخاب قاعده یکتا» (`tuition-resolver.ts:4-5`) به معنای «نتیجهٔ مالی یکتا» **نیست**؛ تنها بخشی از منطق اشتراکی است. صفحهٔ پروندهٔ دانشجو دو عدد را کنار هم نمایش می‌دهد (`student/[id]/page.tsx:62-69`, `desk/page.tsx:326-327`) بدون آنکه توضیح دهد چرا دو محاسبهٔ متفاوت برای یک ترم وجود دارد.

### ۴.۳ اتصال فرمول مرخصی/انصراف (HEAD=`863fa763`)

`resolveSpecialTermCharge` (`leave-tuition-charge.ts:50-129`) وضعیت نیمسال را **صرفاً** از `student_term_states.statusTitle` با `title.includes('مرخص')` / `includes('انصراف')` تشخیص می‌دهد (خطوط ۶۲-۶۵)، سپس نرخ‌ها را از `resolveTuitionRule(..., termLevelOnly: true)` و `ratesOf` می‌گیرد (خطوط ۸۴-۹۵). نقاط قوت: فرمول خالص و clampشده در `leave-tuition.ts:45-110`، نوشتن فاکتور با توضیح حاوی فرمول، و لاگ ممیزی. نقاط ضعف:
- `statusTitle` تنها (نه `normalizedStatusCode` / `sourceStatusCode`) معیار است؛ املای legacy یا کدگذاری متفاوت، وضعیت را از مسیر ویژه خارج می‌کند و به مسیر عادی (بدون درس ⇒ شهریه صفر) می‌فرستد.
- `computeLeaveCharge` از `rates.theory` به‌عنوان «نرخ هر واحد» استفاده می‌کند (`leave-tuition-charge.ts:101`) و سطل عملی/عمومی را نادیده می‌گیرد، حال آنکه `computeWithdrawalCharge` هر سه سطل را لحاظ می‌کند (خطوط ۱۱۴-۱۱۹).
- `chargeTermTuition` هنگام شارژ ویژه، `opts.includeFixed` را نادیده می‌گیرد (`tuition-engine.ts:409-413`) ⇒ سیاست `EQUIV_FIXED_TUITION_MODE` در ترم Concurrent با وضعیت مرخصی/انصراف دور زده می‌شود.

---

## ۵. یکپارچگی تراکنش، همزمانی و Idempotency

### ۵.۱ نقاط قوت
- `chargeTermTuition` و `chargeLeaveWithdrawalTuition` محاسبه و نوشتن را در `db.transaction` با `SELECT ... FOR UPDATE` بر ردیف `TUITION_CHARGE` همان `(studentId, termId)` سریال می‌کنند (`tuition-engine.ts:435-451`, `leave-tuition-charge.ts:166-184`).
- بک‌استاپ دیتابیس `uq_student_ledger_tuition_charge` (`schema.ts:1931`, `drizzle/0074_integrity_constraints.sql:10-12`) تضمین می‌کند حتی با نبود قفل gap در READ COMMITTED، دو ردیف ایجاد نشود.
- جلوگیری از مبلغ منفی در شارژ: `Math.max(0, Math.round(...))` (`tuition-engine.ts:421`, `leave-tuition-charge.ts:158`) همراه با `log.warn('tuition_negative_total')` به‌جای صفرکردن بی‌صدا.
- `recordLedgerAction` ورودی منفی را رد می‌کند (`safeRials`، `ledger.ts:115-119`) و تنها مسیر منفی‌سازی `recordReversalAction` با `originalLedgerId` اجباری + `FOR UPDATE` + سقف برگشتی + تفکیک وظایف است (`ledger.ts:189-265`).
- الگوی «تراکنش بیرونی اختیاری» (`opts.tx`) از تراکنش تو در تو جلوگیری می‌کند (`ledger.ts:159-167`, `267-273`; `accounting/posting.ts:150-154`).
- گیت معافیت کد دوره (`tuitionAppliesForMode`) در **هر سه** مسیر شارژ اعمال شده و fail-closed به «مشمول» است (`course-modes.ts:15-25`, `tuition-engine.ts:455-468`, `leave-tuition-charge.ts:187-199`, `ledger.ts:295-300`).

### ۵.۲ نقاط شکست (Critical)

**C1 — بک‌استاپ 23505 داخل تراکنش، بدون SAVEPOINT:**  
در `tuition-engine.ts:488-509` و `leave-tuition-charge.ts:218-238`، خطای `23505` داخل `db.transaction` گرفته می‌شود و سپس `tx.select(...).for('update')` و `tx.update(...)` اجرا می‌گردد. در PostgreSQL هر خطا درون بلوک تراکنش، تراکنش را به حالت `aborted` می‌برد؛ تا زمانی که `SAVEPOINT` تعریف نشده باشد (در کل کدپایه هیچ `savepoint`ی یافت نشد)، هر دستور بعدی با `25P02: current transaction is aborted` شکست می‌خورد. نتیجه: در رقابت همزمان، درخواست دوم پروسهٔ «به‌روزرسانی ردیف برنده» را اجرا نمی‌کند و Rollback می‌خورد. این دقیقاً همان سناریویی است که کد مدعی پوشش آن است (`tuition-engine.ts:432-434`, `leave-tuition-charge.ts:134-139`). الگوی سالم در جاهای دیگری چون `pos-actions.ts:54-62` و `accounting/posting.ts:176-181` (رسیدگی به 23505 **خارج** از تراکنش) دیده می‌شود.

**راهکار معماری:** جایگزینی الگوی «SELECT-FOR-UPDATE then INSERT» با `INSERT ... ON CONFLICT (studentId, termId) WHERE transactionType='TUITION_CHARGE' DO UPDATE SET amount=..., description=...` (با قفل خودکار ردیف و بدون ابorted شدن تراکنش)، یا انتقال retry به **خارج** از `db.transaction` همراه با SAVEPOINT در صورت نیاز به منطق پیچیده‌تر.

**C2 — نبود idempotency در `chargeByFormulaAction`:**  
`ledger.ts:312-330` بدون قفل و بدون `onConflictDoNothing/DoUpdate`، مستقیماً INSERT می‌کند؛ تکرار کلیک یا اجرای همزمان ⇒ `23505` خام به‌صورت «خطا در شارژ شهریه» به کاربر نشان داده می‌شود (خط ۳۳۲).

**سایر ملاحظات همزمانی:**
- `computeTermTuition` **پیش از** اقتصادی‌شدن قفل در تراکنش اجرا می‌شود (`tuition-engine.ts:415` ← `435`)؛ تغییر ثبت‌نام/تعرفه بین این دو لحظه می‌تواند مبلغ کهنه را بنویسد (آخرین نویسنده برنده می‌شود، بدون نسخه‌سازی/optimistic concurrency).
- `chargeTermTuition` فاقد پارامتر `actorUserId` و فاقد `appendAudit` است (برخلاف B و C)؛ شارژ خودکار ناشی از معادل‌سازی (`enroll-engine/equivalence.ts:218`) هیچ ردیف ممیزی در `audit_logs` بر جای نمی‌گذارد.

---

## ۶. امنیت و دسترسی

### ۶.۱ معماری دواستخری و RLS
- `src/db/index.ts`: استخر `pool` (مالک `afagh`، BYPASSRLS) برای ادمین/موتورها؛ استخر `appPool` (نقش `afagh_app`، `NOSUPERUSER NOBYPASSRLS`) برای `withUserRls` (خطوط ۴۵-۵۲، ۹۵-۱۰۲).
- `withUserRls` با `set_config('app.user_id', ..., true)` در همان تراکنش و **fail-closed در production** (بدون fallback به استخر مالک؛ خطوط ۱۱۶-۱۵۱) — طراحی قوی.
- `pg-hardening.sql:136-182`: الگوی `uid = nullif(current_setting('app.user_id', true), '')::int` ⇒ نبود تنظیم = صفر ردیف. سیاست `ledger_self_read` (خط ۱۸۰)، `payment_cheques_self_read` (خط ۶۹۷)، `student_discounts_self_read` (خط ۷۱۴)، `student_sponsorships_self_read` (خط ۷۱۹)، `student_loans_self_read` (خط ۷۲۴)، `student_term_states_self_read` (خط ۷۳۴)، `tuition_overrides_self_read` (خط ۱۲۲۴).
- **C3 — شکاف پوشش:** `GRANT SELECT ON ALL TABLES IN SCHEMA public TO afagh_app` + `ALTER DEFAULT PRIVILEGES` (`pg-hardening.sql:51-52`) به این معناست که هر جدولی که `ENABLE ROW LEVEL SECURITY` نشده، برای `afagh_app` **کاملاً خواندنی** است. دو جدول مالی دارای `studentId` یعنی `student_subject_fees` (`schema.ts:4189`) و `student_course_tuition_overrides` (`schema-welfare.ts:54`) در فهرست `ENABLE` نشده‌اند. ازآنجاکه `computeTermTuition` این دو جدول را می‌خواند (`tuition-engine.ts:132-150`, `243-249`)، هر فراخوانی از درون `withUserRls` (یا هر مسیر آیندهٔ RLS) دادهٔ **همهٔ دانشجویان** را در این دو جدول دیده می‌شود. اسکریپت `scripts/rls-coverage-audit.mjs` آن‌ها را «user-private» طبقه‌بندی می‌کند ولی چون فقط مسیرهای `app/student/**` و `app/api/student/**` را پیمایش می‌کند و owner-pool-plus-filter را مجاز می‌شمارد (`app-isolated-audited`)، این شکاف را گزارش نداده است (نتیجه اجرا: `needs-review: 0`).

### ۶.۲ گاردها و تفکیک حوزهٔ دسترسی
- `assertServerActionOrigin` (`security.ts:122-146`): در نبود `Origin` (cron/curl/تست) **اجازه می‌دهد** و فقط لاگ می‌زند؛ بر خطا fail-closed است.
- `requireStudentScope` (`security.ts:194-258`): ابتدا مرز دانشگاه (`requireStudentUniversity`, fail-closed)، سپس بسته به `AFAGH_OBJECT_SCOPE` (پیش‌فرض `department`) تطبیق `staff.departmentId` با `majors.departmentId`؛ استثناء صریح `ADMIN`؛ fail-closed بر دادهٔ ناقص.
- `requireStudentUni` (`actions/shared.ts:50-68`): دانشجو باید به دانشگاه فعال تعلق داشته باشد؛ **`universityId === null` را می‌پذیرد** (خط ۶۴).
- **H1 — عدم تقارن خواندن/نوشتن:** تمام اکشن‌های نوشتن مالی `requireStudentScope` + `requireStudentUni` دارند (`ledger.ts:120-123`, `discounts.ts:48-50`, `loans.ts:44-46`, `cheques.ts:33-35`, `sponsorships.ts:29-31`, `tuition-leave.ts:69-72,105-108`). ولی صفحات **خواندن** مالی ادمین:
  - `src/app/admin/finance/student/[id]/page.tsx:38-57` فقط `requireRole(FINANCE)` + `getStudentFinance(studentId, { universityId })`؛
  - `src/app/admin/finance/desk/page.tsx:90-102,310-311` فقط `requireRole(FINANCE)` + `getStudentFinance(studentId, { universityId })`؛
  یعنی کارشناس مالی با حوزهٔ سازمانیِ محدود، می‌تواند با تغییر `studentId` در URL، صورت‌حساب، کد ملی رمزگشائی‌شده (`student-detail.ts:285`)، شماره شناسنامه (خط ۳۰۰)، شماره کارت/حساب و `legacyRem` (`student-detail.ts:255-268`) هر دانشجوی دانشگاه را ببیند، در حالی که نوشتن به همان دانشجو توسط `requireStudentScope` رد می‌شود. علاوه بر آن، `getStudentFinance` رکوردهای `universityId IS NULL` را هم مجاز می‌داند (`student-detail.ts:105-110`) و بنابراین مرز دانشگاهیِ خواندن حتی از `requireStudentUni` سخت‌گیرانه‌تر نیست.
- **نقش‌ها:** `FINANCE = ['ADMIN','FINANCE_EXPERT','FINANCE']` (`actions/shared.ts:5`)، `POS_FINANCE_ROLES` شامل `CASHIER` (`ledger.ts:18`). سیاست RLSِ `students_staff_read` فقط نقش‌های `ADMIN, EDU_EXPERT, VICE_EDU, DEP_HEAD` را می‌شناسد (`pg-hardening.sql:154-163`) ⇒ نقش مالی **هیچ‌گونه دسترسی RLS ندارد** و صرفاً از استخر مالک عبور می‌کند؛ بنابراین تمام ایزولاسیون مالی به گاردهای لایهٔ اپ وابسته است، نه به DB.

### ۶.۳ PII، رمزنگاری و لاگ ممیزی
- `src/lib/pii.ts`: AES-GCM/CBC همراه HMAC-SHA256 Blind Index (`piiUserFields`, `usersNcSearchBlind`, خطوط ۲۱۵-۳۵۰)؛ جستجوی کد ملی در میز کار مالی از Blind Index استفاده می‌کند (`desk/page.tsx:134`). مهاجرت ۰۱۸۷–۰۱۹۱ ستون‌های خام کد ملی/موبایل را حذف کرده است (مثلاً `drizzle/0191_drop_sanjesh_staging_nc.sql`)؛ PII خامی در `student_ledger` باقی مانده (`payerNationalCode`, `cardNo`, `legacyRem` — خطوط ۱۹۰۵، ۱۹۱۰، ۱۹۱۵) که برای سندlegacy نگه داشته شده و در کارنامهٔ نوع الف فقط با `maskNC`/`last4` نمایش داده می‌شود (`FinancialTranscript.tsx:858-866`) ولی در قالب تخت برای نقش مالی کامل چاپ می‌شود (`FinancialTranscriptFlat.tsx:917-927`).
- تنظیمات محرمانهٔ `system_settings` هنگام ذخیره با `encryptPii` رمزنگاری و هنگام خواندن رمزگشائی می‌شوند (`settings.ts:497-519`, `631-649`)؛ نوع `secret` تنها برای کلیدهای تعریف‌شده در `SETTING_DEFS` اعمال می‌شود.
- `appendAudit(tx, ...)` در اکشن‌های نوشتن (`ledger.ts:68-74`, `322-328`) و در `chargeLeaveWithdrawalTuition` (`leave-tuition-charge.ts:241-250`) به‌صورت اتمیک همان تراکنش نوشته می‌شود؛ نقطهٔ کور: `chargeTermTuition` و `equivalence.ts:218` (ر.ک بالا).

---

## ۷. کارایی و مقیاس‌پذیری (مقیاس ۴۲ هزار پرونده)

### ۷.1 نکات مثبت موجود
- بهینه‌سازی‌های پروفایل‌شده در `src/db/patches.sql:441-479`: `idx_ledger_uni_id`، `idx_ledger_uni_type`، **`idx_ledger_balance_cover`** (`studentId, transactionType, amount` برای index-only scan روی ۳۴۳٬۰۹۷–۴۰۹٬۲۷۸ ردیف)، و تنظیم `autovacuum` برای جداول داغ.
- `fetchBalances` (`finance-engine/list-students.ts:253-354`) تمام تجمیع را در **یک کوئری CTE** با `LIMIT/OFFSET` و window-sumها انجام می‌دهد و با ۴۲ هزار دانشجو از گروه‌بندی سه‌تایی_old اجتناب کرده است (توضیح خطوط ۲۶۰-۲۶۲).
- `getStudentFinance` عمداً کوئری‌هایش را **سریال** اجرا می‌کند تا با تک‌اتصالهٔ `withUserRls` سازگار بماند (`student-detail.ts:123-124`).

### ۷.2 نقاط داغ / N+1 (M1, M2, L1)

| نقطه | شاهد | هزینه تخمینی |
|---|---|---|
| `getStudentFinance` | `student-detail.ts:75-190` | **۱۲ کوئری سریال** به ازای هر پرونده (دانشجو، تسویه، ترم‌ها، کل دفتر مالی، تخفیف‌ها، پوشش‌ها، چک‌ها، وام‌ها، ۳ کاتالوگ، وضعیت ترم‌ها) بدون pagination روی `student_ledger`; بارگذاری کامل گردش مالی هر دانشجو. |
| `buildTranscriptCourses` → `computeCourseTuitionForTerms` | `transcript-courses.ts:118-152`, `tuition-engine.ts:381-396` | **N+1:** به ازای هر ترم کارنامه، `computeTermTuition` جداگانه با `Promise.all` اجرا می‌شود؛ هر فراخوانی ~۸ کوئری (students, academic_terms, loadActiveFeeRules, overrides, perCourseOverrides, enrollments, coefficient, subjectFees) ⇒ برای ۱۰ ترم ~۸۰ کوئری، به‌علاوه `computeTariffCourseLinesForTerms` و ۴ کوئری موازی دیگر در همان تابع. مجموع صفحهٔ کارنامه به‌آسانی **> ۱۰۰ کوئری** می‌شود. |
| `loadActiveFeeRules` | `tuition-engine.ts:42-44`, `leave-tuition-charge.ts:84` | در هر فراخوانی `computeTermTuition` **همهٔ** قواعد فعال `tuition_rules` (بدون فیلتر `universityId` در SQL) خوانده می‌شود؛ فیلتر دانشگاه در JS (`tuition-resolver.ts:95`) صورت می‌گیرد. |
| `resolveSpecialTermCharge` دوباره | `tuition-engine.ts:409-413`, `leave-tuition-charge.ts:153` | ۵ کوئری تکراری در مسیر مرخصی/انصراف (دانشجو، ترم، قواعد، تنظیمات×۲). |
| `r-finance.ts` / `r-finance-statements.ts` / `student-cards/page.tsx` | `r-finance.ts:187-235`, `student-cards/page.tsx:73-113` | تجمیع تمام‌جدولی با `HAVING SUM(...) > 0` و window functions؛ بدون محدودیت بازهٔ زمانی یا سقف حافظه؛ وابسته به ایندکس پوششی و منابع PostgreSQL. |

**پیشنهاد معماری:** (۱) استخراج «بافت محاسبهٔ ترم» (قواعد، ضرایب، overrides، subjectFees، enrollments) در **یک بارگذاری دسته‌ای** برای `termIds[]` و تزریق آن به تابع خالص محاسبه؛ (۲) حذف `Promise.all` در `computeCourseTuitionForTerms` به نفع فراخوانی دسته‌ای (امروز `Promise.all` روی استخر ۲۰تایی، در صورت فراخوانی داخل `withUserRls` با تک‌اتصاله، ریسک concurrent-query ایجاد می‌کند — همان مسئله‌ای که `student-detail.ts:123` از آن پرهیز کرده است)؛ (۳) فیلتر `universityId` در SQL و کش کوتاه‌مدت قواعد شهریه؛ (۴) pagination/limits صریح روی `ledger` در صفحات ادمین به‌جز کارنامهٔ چاپی.

---

## ۸. قابلیت نگهداشت، تنظیمات و مهاجرت

- **تکرار منطق:** علاوه بر واگرایی A/B/C (بخش ۴.۲)، دو پیاده‌سازی `toNum`، دو مسیر گیت `course_modes` (`tuition-engine.ts:455-459` در برابر `lib/course-modes.ts:14-34`)، و سه طبقه‌بندی متفاوت از `TUITION_CHARGE` در گزارش‌ها (`r-finance.ts:200` = «ثابت»، `r-finance-statements.ts:158` و `legacy-financial.ts:47` = «بدهکار ترکیبی»، `desk/page.tsx:37` = «شارژ فرمولی») وجود دارد.
- **تنظیمات (`settings.ts`):** کش ۱۵ ثانیه‌ای درون‌پردازه‌ای (خطوط ۴۶۷-۴۸۱) با `invalidateSettingsCache()` محلی (خط ۶۴۸). در استقرار چندپروسه‌ای `server-cluster.cjs`، تغییر `TUITION_LEAVE_RULE` / `TUITION_WITHDRAWAL_RULES` / `EQUIV_FIXED_TUITION_MODE` تا ۱۵ ثانیه در ورکرهای دیگر قدیمی می‌ماند. بدتر آنکه `dbSettings()` خطای دیتابیس را بلعیده و به ENV/پیش‌فرض سقوط می‌کند (خطوط ۴۷۳-۴۷۸) و `getLeaveWithdrawalRules()` تمام خطاهای تنظیمات را با `.catch(() => '')` به قاعدهٔ پیش‌فرض تبدیل می‌کند (`leave-tuition.ts:194-199`) ⇒ **fail-open مالی**: در اختلال موقت `system_settings`، فاکتور مرخصی با ضریب ۱ و بدون واحد متغیر صادر می‌شود (H5).
- **مهاجرت‌ها:** ۱۹۱ فایل مهاجرت؛ `0074` قیدهای یکپارچگی، `0102` ایندکس `student_ledger.studentId` (سابقهٔ ۵۰۴ شدن کارت دانشجویی)، `0187–0191` حذف PII خام، `0081` جدول‌های رفاه خارج از `schema.ts`. ریسک نگهداشت: بخشی از اسکیما در فایل مستقل (`schema-welfare.ts`) و برخی قیود فقط در SQL مهاجرت‌اند ⇒ `drizzle-kit generate` ممکن است drift ایجاد کند؛ لازم است ماتریس «اسکیما ↔ مهاجرت ↔ pg-hardening» به‌صورت CI چک شود.
- **کد مرده/ناخالصی:** وارداتunused `computeTermTuition` در `student/finance/page.tsx:9` و `student/finance/transcript/page.tsx:9`؛ ستون `UNIQUE` در `financial_clearances` (`schema.ts:1941`)؛ `resolveFeeRule` (`tuition-engine.ts:47-66`) تنها `perUnitTheory` را نگاشت می‌کند و نرخ عملی/عمومی را گم می‌کند.

---

## ۹. جدول جامع یافته‌ها (شدت / شاهد / اثر / پیشنهاد معماری)

| # | شدت | عنوان | شاهد (`فایل:خط`) | اثر | پیشنهاد معماری |
|---|---|---|---|---|---|
| C1 | **Critical** | بک‌استاپ 23505 داخل تراکنش بدون SAVEPOINT | `tuition-engine.ts:488-509`; `leave-tuition-charge.ts:218-238` | در شارژ همزمان تراکنش aborted می‌شود و بازیابی «به‌روزرسانی ردیف برنده» با `25P02` شکست می‌خورد؛ فاکتور صادر نمی‌شود | `INSERT ... ON CONFLICT ... DO UPDATE` روی ایندکس جزئی، یا retry خارج از تراکنش |
| C2 | **Critical** | مسیر سوم شارژ خارج از تک‌منبعی و فاقد idempotency | `actions/ledger.ts:282-334`; `schema.ts:1931`; `finance-engine/formulas.ts:26-77` | تعارض مستقیم با A/B، مبلغ ناسازگار، خطای 23505 خام، `referenceId` ناهمگون | حذف INSERT مستقیم و فراخوانی «سرویس شارژ یکتا» با `actorUserId` و audit |
| C3 | **Critical** | GRANT SELECT عمومی به `afagh_app` + نبود RLS روی دو جدول مالی student-owned | `pg-hardening.sql:51-52`; `schema.ts:4189-4204`; `schema-welfare.ts:54-67`; `tuition-engine.ts:132-150,243-249` | هر خواندن تحت `withUserRls` از این دو جدول، دادهٔ همهٔ دانشجویان را نشان می‌دهد | `ENABLE RLS` + policy self-read برای هر دو جدول و REVOKE/GRANT حداقلی به‌جای `ALL TABLES` |
| H1 | **High** | شکاف OLA در خواندن صفحات مالی ادمین | `student/[id]/page.tsx:38-57`; `desk/page.tsx:90-102,310-311`; `student-detail.ts:105-110,285,300`; `security.ts:194-258` | افشای بین‌بخشی کد ملی، شناسنامه، کارت/حساب و گردش مالی؛ عدم تقارن با اکشن‌های نوشتن | اعمال `requireStudentScope` + `requireStudentUni` در لایهٔ صفحه/سرویس خواندن، یا middleware مشترک `getStudentFinanceForActor` |
| H2 | **High** | واگرایی محاسبهٔ `computeTermTuition` و `computeFormulaTuition` | `finance-engine/formulas.ts:26-77`; `finance-rules/formulas.ts:73-117`; `tuition-engine.ts:219-373` | دو مبلغ متفاوت برای یک ترم (نبود ضریب، موضوعی، override، termType، universityId) | تبدیل `computeTermTuition` به تنها موتور؛ حذف/تقلیل `computeFormulaTuition` به «پیش‌نمایش قاعده» |
| H3 | **High** | نادیده‌گرفتن `appliesTo` و `maxPercent` در تخفیف | `student-detail.ts:221-236`; `term-charges.ts:69-75`; `discounts.ts:30-47`; `schema.ts:3688,3738` | تخفیف «فقط ثابت/فقط متغیر» روی کل شهریه اعمال می‌شود؛ سقف درصد نوع تخفیف اجرا نمی‌شود | عبور `maxPercent` و `(fixed, variable)` تفکیک‌شده به `computeTermAdjustments` + تست قرارداد |
| H4 | **High** | نادیده‌گرفتن `startTermId/endTermId` و `appliesTo` در پوشش بنیاد | `schema.ts:3763-3790`; `student-detail.ts:229-235`; `sponsorships.ts:47-57` | تعهد چندترمهٔ بنیاد هرگز اعمال نمی‌شود؛ پوشش ثابت/متغیر با `Math.max` اشتباه جمع می‌شود | فیلتر بازهٔ ترم مالی و تفکیک درصد ثابت/متغیر در سرویس تعدیلات |
| H5 | **High** | fail-open مالی هنگام اختلال `system_settings` / کش چندپروسه‌ای | `settings.ts:470-481`; `leave-tuition.ts:194-199`; `tuition-leave.ts:33-36` | صدور فاکتور مرخصی با فرمول پیش‌فرض نادرست؛ تغییر قاعده تا ۱۵s در ورکرها تأخیر دارد | حذف `.catch(() => '')` در مسیر صدور فاکتور (fail-closed)، انتقال کش به Redis/PostgreSQL LISTEN-NOTIFY |
| H6 | **High** | شارژ خودکار `chargeTermTuition` فاقد گارد و ممیزی | `tuition-engine.ts:402-513`; `enroll-engine/equivalence.ts:213-226` | شارژ بدون ردیف `audit_logs` و بدون `actorUserId`؛ خطاها فقط `console.error` می‌شوند | الزام `actorUserId`/`origin` در لایهٔ فراخوان، `appendAudit` اتمیک و ثبت وضعیت شکست |
| M1 | Medium | ۱۲ کوئری سریال + N+1 در کارنامه | `student-detail.ts:75-190`; `transcript-courses.ts:118-152`; `tuition-engine.ts:381-396` | بیش از ۱۰۰ کوئری به ازای هر بارگذاری کارنامه؛ فشار استخر ۲۰تایی | بارگذاری دسته‌ای بافت ترم و تزریق به تابع خالص؛ حذف `Promise.all` در مسیر تک‌اتصالهٔ RLS |
| M2 | Medium | خواندن بی‌فیلتر همهٔ قواعد شهریه در هر محاسبه | `tuition-engine.ts:42-44`; `tuition-resolver.ts:95`; `leave-tuition-charge.ts:84` | هزینه تکراری و خواندن قواعد سایر دانشگاه‌ها | `WHERE isActive=1 AND (universityId=? OR universityId IS NULL)` + کش کوتاه |
| M3 | Medium | ضریب صفر به ۱ تبدیل می‌شود؛ صفر دستی subject fee بازمحاسبه می‌شود | `tuition-engine.ts:116-120,157-169` | نمی‌توان شهریهٔ رایگان با ضریب ۰ یا مبلغ موضوعی صفر تعریف کرد | `?? 1` به‌جای `\|\| 1`؛ معیار جداگانه برای «دستی صفر» در `student_subject_fees` |
| M4 | Medium | محاسبه پیش از کسب قفل `FOR UPDATE` | `tuition-engine.ts:415,435-451` | نوشتن مبلغ کهنه در صورت تغییر ثبت‌نام/تعرفه حین اجرا | محاسبه داخل تراکنش **پس از** قفل، یا نسخه‌سازی/optimistic check |
| M5 | Medium | خواندن ادمین، رکوردهای `universityId IS NULL` را مجاز می‌داند | `student-detail.ts:105-110`; `actions/shared.ts:64` | نشت احتمالی دادهٔlegacy بین دانشگاه‌ها | هم‌تراز کردن با `requireStudentUniversity` (fail-closed) |
| M6 | Medium | طبقه‌بندی متناقض `TUITION_CHARGE` در گزارش‌ها | `r-finance.ts:200`; `r-finance-statements.ts:158`; `legacy-financial.ts:47` | «شهریهٔ ثابت» در یک گزارش و «بدهکار» در گزارش دیگر ⇒ عدم تطبیق ارقام | یکسان‌سازی با واژگان کانونی (`ledger-balance.ts`) و تفکیک ثابت/متغیر در لحظهٔ صدور |
| M7 | Medium | دو پیاده‌سازی `toNum` و نگاشت ناقص `resolveFeeRule` | `tuition-rules.ts:57`; `finance-rules/numbers.ts:14`; `tuition-engine.ts:27,47-66` | رفتار متفاوت در برابر ورودی نامعتبر؛ گم‌شدن نرخ عملی/عمومی در مسیر legacy | یکسان‌سازی به `finance-rules/numbers.ts` و حذف helper مغالطه‌آمیز |
| M8 | Medium | محاسبه باfloat JS در حالی که DB `numeric` دقیق است | `schema.ts:1889`; `tuition-engine.ts:330,349-350`; `statement.ts:530-739` | انحراف ریالی در تجمیع انبوه / ضرایب اعشاری | انتقال تجمیع نهایی به SQL `numeric` یا حساب صحیح مقیاس‌شده |
| M9 | Medium | `assertServerActionOrigin` در `saveLeaveWithdrawalRulesAction` اعمال نشده | `tuition-leave.ts:20-43`; `security.ts:122-146` | لایهٔ دوم CSRF برای تنظیم فرمول فاکتور وجود ندارد | اضافه‌کردن `assertServerActionOrigin` به تمام اکشن‌های تنظیمات مالی |
| M10 | Medium | وضعیت مرخصی/انصراف صرفاً از `statusTitle` تشخیص داده می‌شود | `leave-tuition-charge.ts:54-65`; `student-detail.ts:188` | املایlegacy یا نرمال‌نشده ⇒ فاکتور ویژه صادر نمی‌شود | اولویت `normalizedStatusCode` / `sourceStatusCode` + نگاشت کد سما |
| M11 | Medium | `computeLeaveCharge` تنها نرخ نظری را به‌کار می‌برد | `leave-tuition-charge.ts:99-103`; `leave-tuition.ts:137-151` | اختلاف با مدل سه‌سطل (`theory/practical/general`) در انصراف | تعمیم `LeaveRule` به `unitsByType` مانند انصراف |
| L1 | Low | ارزیابی دوبارهٔ `resolveSpecialTermCharge` | `tuition-engine.ts:409-413`; `leave-tuition-charge.ts:153` | ~۵ کوئری اضافی per شارژ ویژه | ارسال نتیجهٔ resolved به تابع شارژ |
| L2 | Low | `opts.includeFixed` در مسیر ویژه نادیده گرفته می‌شود | `tuition-engine.ts:409-413` | دور زدن `EQUIV_FIXED_TUITION_MODE` | پاس‌دادن opts به سرویس ویژه |
| L3 | Low | `buildTranscriptCourses` از استخر مالک `db` در صفحات دانشجو | `transcript-courses.ts:103-151`; `student/finance/transcript/page.tsx:124` | دور زدن دفاع عمیق RLS (با وجود فیلتر session-derived `me.id`) | پذیرش `exec`/`dbx` و اجرا در همان `withUserRls` |
| L4 | Low | واردات unused و ستون `UNIQUE` اضافی | `student/finance/page.tsx:9`; `student/finance/transcript/page.tsx:9`; `schema.ts:1941` | آلودگی نگهداشت | حذف importها و ستون باقی‌مانده پس از تأیید مهاجرت |
| L5 | Low | فاقد پارتیشن‌بندی/آرشیو برای `student_ledger` | `pg-hardening.sql:16-20`; `patches.sql:457` | رشد خطی با ۴۰۹ هزار+ ردیف و تجمیع تمام‌جدولی | ارزیابی پارتیشن بر `financialTermId`/سال مالی و آرشیو سرد |
| L6 | Low | محدودیت‌های بلعیده‌شده در `dbSettings` فقط هشدار | `settings.ts:473-478` | پنهان‌ماندن اختلال DB تنظیمات تا بروز خطای مالی | شمارنده/آلارم observability برای `settings_db_error` |

---

## ۱۰. نقشهٔ اصلاح پیشنهادی (اولویت‌بندی معماری)

**فاز ۰ (جلوگیری از خطای مالی — فوری):**
1. جایگزینی الگوی `FOR UPDATE` + catch-23505 در `tuition-engine.ts` و `leave-tuition-charge.ts` با `ON CONFLICT DO UPDATE` (C1).
2. بستن مسیر C (`chargeByFormulaAction`) و هدایت آن به سرویس شارژ یکتا (C2).
3. fail-closed کردن خواندن تنظیمات فرمول مرخصی/انصراف (H5) و افزودن `appendAudit` به `chargeTermTuition` (H6).

**فاز ۱ (ایزولاسیون و امنیت):**
4. `ENABLE RLS` + policy self-read برای `student_subject_fees` و `student_course_tuition_overrides`، و محدودسازی `GRANT SELECT ON ALL TABLES` (C3).
5. اعمال `requireStudentScope` + `requireStudentUni` در تمام صفحات/سرویس‌های خواندن مالی ادمین (H1) و حذف پذیرش `universityId IS NULL` در بافت ادمین (M5).
6. اضافه‌کردن `assertServerActionOrigin` به اکشن‌های تنظیمات مالی (M9).

**فاز ۲ (یکپارچگی محاسبه و گزارش):**
7. تبدیل `computeTermTuition` به تنها موتور محاسبه و حذف `computeFormulaTuition` از مسیر شارژ (H2)؛ یکسان‌سازی واژگان `TUITION_CHARGE` در گزارش‌ها (M6).
8. تکمیل `computeTermAdjustments` برای `appliesTo`, `maxPercent` و `startTermId/endTermId` (H3, H4)؛ تعمیم تشخیص وضعیت ترم به کدهای نرمال‌شده (M10, M11).
9. رفع `|| 1` و سنتل «صفر دستی» (M3) و انتقال محاسبه پس از قفل (M4).

**فاز ۳ (مقیاس‌پذیری):**
10. بارگذاری دسته‌ای بافت محاسبه برای `termIds[]` و حذف N+1 در `buildTranscriptCourses` (M1, M2)؛ فیلتر `universityId` در SQL؛ کش تنظیمات متمرکز (H5)؛ پارتیشن‌بندی/آرشیو دفتر مالی (L5).

---

*تهیه‌شده توسط «Gao · Architect» — صرفاً خواندن/تحقیق؛ هیچ تغییری در `src/` اعمال نشد.*
