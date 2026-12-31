// ══════════════════════════════════════════════════════════════════════
//  آفاق ERP — کالبد Drizzle/PostgreSQL — نگاشت ۱:۱ از کالبد فاز صفر + تکمیلی‌ها
//  شمارش واقعی (اندازه‌گیری‌شده در 2026-12-24):
//    • همین فایل (schema.ts): 260 جدول pgTable
//    • 8 قطعهٔ schema-*.ts (schema-council, discipline, dorm, enrollment-approvals,
//      payroll-plus, timecontrol, warnings, welfare): 25 جدول pgTable
//    • مجموع جداول Drizzle: 285 جدول (نام‌های جدول یکتا؛ schema.ts این قطعه‌ها را
//      re-export نمی‌کند، ولی drizzle.config.ts هر دو را در schema دارد)
//    • patches.sql: 9 دستور CREATE TABLE (هر 9 مورد هم‌پوشان با همین 285 جدول) و
//      121 دستور ALTER TABLE برای افزودن ستون/قیدهای تکمیلی؛ بنابراین جدولِ
//      «فقط-در-patches» وجود ندارد (اما document_verify_codes و
//      student_course_tuition_overrides فعلاً CREATE TABLE در drizzle/*.sql یا
//      patches.sql ندارند و باید در مهاجرت افزایشی آینده اضافه شوند).
//  لایهٔ سخت‌سازی (ایندکس/پارتیشن/RLS — سند §۲۰۹۳–۲۲۴۰) → src/db/pg-hardening.sql
//  مهاجرت پروداکشن: scripts/migrate-db.mjs (drizzle/*.sql) → apply-patches.mjs، نه push.
// ══════════════════════════════════════════════════════════════════════
import { pgTable, serial, bigserial, integer, bigint, smallint, varchar, text, timestamp, date, time, numeric, jsonb, boolean, unique, uniqueIndex, primaryKey, index, check, customType, type AnyPgColumn } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

export const roles = pgTable('roles', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(),
  title: text('title').notNull(),
  isSystem: integer('isSystem').default(0)
});

export const permissions = pgTable('permissions', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(),
  title: text('title').notNull(),
  category: varchar('category', { length: 50 }).default('عمومی'),
  description: varchar('description', { length: 255 })
});

export const role_permissions = pgTable('role_permissions', {
  roleId: integer('roleId').notNull().references(() => roles.id),
  permissionId: integer('permissionId').notNull().references(() => permissions.id)
}, (t) => ({ pk: primaryKey({ columns: [t.roleId, t.permissionId] }) }));

// ══════════════════════════════════════════════════════════════════════
//  هستهٔ هویت مستقل (Identity Core / Persons / Multi-University)
// ══════════════════════════════════════════════════════════════════════

export const persons = pgTable('persons', {
  id: serial('id').primaryKey(),
  canonicalFirstName: varchar('canonicalFirstName', { length: 100 }),
  canonicalLastName: varchar('canonicalLastName', { length: 100 }),
  canonicalFatherName: varchar('canonicalFatherName', { length: 100 }),
  // ── PII (کد ملی) ── نسخهٔ رمزشدهٔ AES-256-GCM + شاخص کور؛ ستون خام در مهاجرت 0188 حذف شد
  canonicalNationalCodeEnc: text('canonicalNationalCodeEnc'),
  canonicalNationalCodeBlindIndex: text('canonicalNationalCodeBlindIndex'),
  canonicalBirthDate: date('canonicalBirthDate'),
  createdAt: timestamp('createdAt').defaultNow(),
  updatedAt: timestamp('updatedAt').defaultNow(),
}, (t) => [
  uniqueIndex('uq_persons_nc_blind_uni').on(t.canonicalNationalCodeBlindIndex).where(sql`"canonicalNationalCodeBlindIndex" IS NOT NULL`),
]);

export const person_source_identities = pgTable('person_source_identities', {
  id: serial('id').primaryKey(),
  personId: integer('personId').references(() => persons.id),
  universityId: integer('universityId').notNull().references((): AnyPgColumn => universities.id),
  studentId: integer('studentId').references((): AnyPgColumn => students.id),
  sourceStudentCode: varchar('sourceStudentCode', { length: 50 }).notNull(),
  sourceNationalCodeEnc: text('sourceNationalCodeEnc'),
  sourceNationalCodeBlindIndex: text('sourceNationalCodeBlindIndex'),
  sourceFirstName: varchar('sourceFirstName', { length: 100 }),
  sourceLastName: varchar('sourceLastName', { length: 100 }),
  sourceFatherName: varchar('sourceFatherName', { length: 100 }),
  sourceBirthDate: date('sourceBirthDate'),
  normalizedFirstName: varchar('normalizedFirstName', { length: 100 }),
  normalizedLastName: varchar('normalizedLastName', { length: 100 }),
  normalizedFatherName: varchar('normalizedFatherName', { length: 100 }),
  identityStatus: varchar('identityStatus', { length: 40 }).notNull().default('UNRESOLVED'),
  matchMethod: varchar('matchMethod', { length: 60 }),
  matchConfidence: numeric('matchConfidence', { precision: 5, scale: 4 }),
  isPrimarySource: integer('isPrimarySource').notNull().default(0),
  createdAt: timestamp('createdAt').defaultNow(),
  updatedAt: timestamp('updatedAt').defaultNow(),
}, (t) => [
  unique('uq_person_source_identity').on(t.universityId, t.sourceStudentCode),
  index('idx_person_source_identity_person').on(t.personId),
  index('idx_psi_source_nc_blind').on(t.sourceNationalCodeBlindIndex),
  index('idx_person_source_identity_student').on(t.studentId),
]);

export const identity_resolution_reviews = pgTable('identity_resolution_reviews', {
  id: serial('id').primaryKey(),
  sourceIdentityId: integer('sourceIdentityId').notNull().references(() => person_source_identities.id, { onDelete: 'cascade' }),
  candidatePersonId: integer('candidatePersonId').references(() => persons.id),
  candidateSourceIdentityId: integer('candidateSourceIdentityId').references(() => person_source_identities.id),
  resolution: varchar('resolution', { length: 40 }).notNull(),
  matchMethod: varchar('matchMethod', { length: 60 }),
  confidence: numeric('confidence', { precision: 5, scale: 4 }),
  sourceNationalCodeEnc: text('sourceNationalCodeEnc'),
  sourceNationalCodeBlindIndex: text('sourceNationalCodeBlindIndex'),
  candidateNationalCodeEnc: text('candidateNationalCodeEnc'),
  candidateNationalCodeBlindIndex: text('candidateNationalCodeBlindIndex'),
  sourceStudentCode: varchar('sourceStudentCode', { length: 50 }),
  candidateStudentCode: varchar('candidateStudentCode', { length: 50 }),
  sourceUniversityId: integer('sourceUniversityId'),
  candidateUniversityId: integer('candidateUniversityId'),
  reason: text('reason'),
  reviewStatus: varchar('reviewStatus', { length: 30 }).notNull().default('PENDING'),
  reviewedBy: integer('reviewedBy'),
  reviewedAt: timestamp('reviewedAt'),
  createdAt: timestamp('createdAt').defaultNow(),
}, (t) => [
  index('idx_identity_reviews_source').on(t.sourceIdentityId),
  index('idx_identity_reviews_candidate').on(t.candidatePersonId),
  index('idx_identity_reviews_status').on(t.reviewStatus),
  index('idx_identity_reviews_resolution').on(t.resolution),
]);

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  personId: integer('personId').references(() => persons.id),
  // ستون خام nationalCode در مهاجرت 0187 حذف شد (cutover کامل PII)؛ هویت فقط با Enc/BlindIndex
  nationalCodeEnc: text('nationalCodeEnc'),
  nationalCodeBlindIndex: text('nationalCodeBlindIndex'),
  firstName: varchar('firstName', { length: 100 }).notNull(),
  lastName: varchar('lastName', { length: 100 }).notNull(),
  mobile: varchar('mobile', { length: 11 }),
  email: varchar('email', { length: 150 }),
  // ── اطلاعات شناسنامه‌ای (هویت ثبت‌احوال) — برای مهاجرت از سیستم قدیم و صدور اسناد رسمی ──
  birthCertNo: varchar('birthCertNo', { length: 20 }),        // شماره شناسنامه
  birthCertSeries: varchar('birthCertSeries', { length: 30 }), // سریال شناسنامه (سری/سریال)
  placeOfBirth: varchar('placeOfBirth', { length: 150 }),      // محل تولد
  placeOfIssue: varchar('placeOfIssue', { length: 150 }),      // محل صدور شناسنامه
  birthDate: timestamp('birthDate'),                           // تاریخ تولد
  fatherName: varchar('fatherName', { length: 100 }),          // نام پدر
  gender: varchar('gender', { length: 10 }),                   // جنسیت: MALE / FEMALE
  address: varchar('address', { length: 300 }),                // نشانی پستی
  // ── عکس پرسنلی/دانشجویی (مهاجرت از سیستم قدیمی + کارت دانشجویی و کارت ورود به جلسه) ──
  // خودِ فایل در Object Storage می‌ماند (سند §۲۴۳۸: «فقط کلید در دیتابیس»).
  photoKey: varchar('photoKey', { length: 500 }),        // کلید شیء در باکت
  photoMime: varchar('photoMime', { length: 100 }),      // image/jpeg …
  photoFileName: varchar('photoFileName', { length: 255 }), // نام فایل عکس در سیستم قدیمی (ستون اکسل)
  photoUpdatedAt: timestamp('photoUpdatedAt'),
  // ── توسعهٔ ثمین / چنددانشگاهی ──
  firstNameEn: varchar('firstNameEn', { length: 100 }),        // نام انگلیسی (ثمین: first_name_en)
  lastNameEn: varchar('lastNameEn', { length: 100 }),          // نام خانوادگی انگلیسی
  passportNumber: varchar('passportNumber', { length: 20 }),   // گذرنامهٔ اتباع (ثمین: passport_number)
  nationality: varchar('nationality', { length: 10 }),         // کد ملیت ثمین (ایران=120001)
  religion: varchar('religion', { length: 10 }),               // کد دین ثمین
  birthPlaceCode: varchar('birthPlaceCode', { length: 10 }),  // کد محل تولد (ثمین: birth_place)
  issuePlaceCode: varchar('issuePlaceCode', { length: 10 }),  // کد محل صدور (ثمین: iden_issue_place)
  postalCode: varchar('postalCode', { length: 10 }),          // کد پستی ۱۰ رقمی
  isAlive: integer('isAlive').notNull().default(1),            // ثمین: is_alive
  saminPersonPk: varchar('saminPersonPk', { length: 40 }),    // کلید فرد در مبدأ ثمین (person_pk_in_source)
  saminIsVerified: integer('saminIsVerified'),                 // ثمین: is_verified
  saminVerifyCheckDate: timestamp('saminVerifyCheckDate'),
  passwordHash: varchar('passwordHash', { length: 255 }).notNull(),
  isActive: integer('isActive').default(1),
  // ── فلگ «تغییر اجباری رمز در اولین ورود» (برای حساب‌های پذیرش‌شده با رمز پیش‌فرض) ──
  mustChangePassword: integer('mustChangePassword').default(0),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  createdAt: timestamp('createdAt').defaultNow()
}, (t) => ({
  // جستجوی هویت = (شاخص کور کد ملی + دانشگاه)؛ غیر یکتا (چند حساب برای یک شخص وجود دارد)
  idxNcBlindUni: index('idx_users_nc_blind_uni').on(t.nationalCodeBlindIndex, t.universityId),
}));

export const user_roles = pgTable('user_roles', {
  userId: integer('userId').notNull().references(() => users.id),
  roleId: integer('roleId').notNull().references(() => roles.id),
  // اعتبار زمانی نقش (بخش B — ردیف ۱۳): تهی = بدون محدودیت زمانی (رفتار پیشین)
  validFrom: timestamp('validFrom'),
  validUntil: timestamp('validUntil'),
}, (t) => ({ pk: primaryKey({ columns: [t.userId, t.roleId] }) }));

export const sessions = pgTable('sessions', {
  token: varchar('token', { length: 64 }).primaryKey(),
  userId: integer('userId').notNull().references(() => users.id),
  // «این دستگاه را به خاطر بسپار»: ۱ = نشست بلندمدت دستگاه شخصی؛ قفل بیکاری/غیبت
  // روی آن اعمال نمی‌شود و ورود روی دستگاه دیگر آن را باطل نمی‌کند.
  rememberDevice: integer('rememberDevice').notNull().default(0),
  expiresAt: timestamp('expiresAt').notNull(),
  // زمان صدور نشست — سیگنال بادوامِ «لاگین تازه» برای گارد انقضای فوری
  // (مقدار Redisِ فعالیت per-user و میان workerها گم می‌شود؛ این ردیف نه).
  createdAt: timestamp('createdAt').notNull().defaultNow()
}, (t) => ({
  // M-4: پاکسازی نشست‌های منقضی (WHERE expiresAt) و چرخش per-user (WHERE userId ORDER BY expiresAt)
  sessionsUserIdIdx: index('sessions_userId_idx').on(t.userId),
  sessionsExpiresAtIdx: index('sessions_expiresAt_idx').on(t.expiresAt),
  // پاک‌سازیِ «نشست‌های عادیِ کاربر» هنگام ورود (WHERE userId AND rememberDevice=0)
  sessionsUserRememberIdx: index('sessions_userId_remember_idx').on(t.userId, t.rememberDevice),
}));

export const degree_level_configs = pgTable('degree_level_configs', {
  id: serial('id').primaryKey(),
  title: varchar('title', { length: 100 }).notNull(),
  code: varchar('code', { length: 30 }).notNull().unique(),
  standardCode: varchar('standardCode', { length: 50 }),    // کد استاندارد وزارت علوم
  ministryCode: varchar('ministryCode', { length: 50 }),    // کد وزارت علوم
  defaultPassingGrade: numeric('defaultPassingGrade', { precision: 4, scale: 2 }).notNull().default('10.00'),
  conditionalGpaThreshold: numeric('conditionalGpaThreshold', { precision: 4, scale: 2 }).notNull().default('12.00'),
  maxUnitsPerTerm: integer('maxUnitsPerTerm').default(20),
  /** تعداد ترم تحصیل چارت این مقطع (کاردانی/ناپیوسته/ارشد: ۴ · پیوسته: ۸) — NULL = استنتاج از عنوان/کد */
  termCount: integer('termCount'),
  /** تحصیلات تکمیلی (ارشد/دکترا) یا نه — ۱/۰ (NULL هم یعنی نه؛ بدون default تا backfill با COALESCE درست کار کند) */
  isGraduate: integer('isGraduate'),
  /** دانشگاه مالک این کاربر */
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  /** حالت نمایش نمره در کارنامه: NUMERIC | QUALITATIVE | BOTH */
  transcriptDisplayMode: varchar('transcriptDisplayMode', { length: 20 }).default('NUMERIC'),
  /** مبلغ علیالحسابِ شهریهٔ این مقطع (ریال) — ملاکِ سیاست قفل مالی ADVANCE_BY_DEGREE در انتخاب واحد */
  advanceAmount: numeric('advanceAmount', { precision: 12, scale: 0 }),
});

/** آستانه‌های نمره کیفی (عالی/خیلی خوب/خوب/مردود) بر اساس مقطع */
export const grade_thresholds = pgTable('grade_thresholds', {
  id: serial('id').primaryKey(),
  degreeLevelId: integer('degreeLevelId').notNull().references(() => degree_level_configs.id),
  label: varchar('label', { length: 50 }).notNull(),
  minValue: numeric('minValue', { precision: 4, scale: 2 }).notNull(),
  maxValue: numeric('maxValue', { precision: 4, scale: 2 }).notNull(),
  passed: integer('passed').notNull().default(1),
  sortOrder: integer('sortOrder').notNull().default(0),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

export const faculties = pgTable('faculties', {
  id: serial('id').primaryKey(),
  name: varchar('name', { length: 150 }).notNull(),
  // ── کد دانشکده از دیتابیس قدیمی/سازمان (فایل reshtelist—ستون «کد دانشکده») ──
  facultyCode: varchar('facultyCode', { length: 10 }),
  standardCode: varchar('standardCode', { length: 50 }),    // کد استاندارد وزارت علوم
  ministryCode: varchar('ministryCode', { length: 50 }),    // کد وزارت علوم
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

export const departments = pgTable('departments', {
  id: serial('id').primaryKey(),
  name: varchar('name', { length: 150 }).notNull(),
  facultyId: integer('facultyId').notNull().references(() => faculties.id),
  // ── کد گروه آموزشی از دیتابیس قدیمی (فایل reshtelist—ستون «گروه آموزشی») ──
  departmentCode: varchar('departmentCode', { length: 10 }),
  standardCode: varchar('standardCode', { length: 50 }),    // کد استاندارد وزارت علوم
  ministryCode: varchar('ministryCode', { length: 50 }),    // کد وزارت علوم
  /**
   * مدیر گروه — از میان پرونده‌های کارمندی/هیئت علمی انتخاب می‌شود.
   * عمداً اینجا (روی گروه) ذخیره می‌شود نه روی staff، چون مدیر گروهِ «دروس
   * عمومی و مشترک» معمولاً عضو همان گروه نیست؛ او استادی از یک گروه دیگر
   * است که سرپرستی گروه عمومی را هم دارد. یک نفر می‌تواند مدیر چند گروه باشد.
   */
  headStaffId: integer('headStaffId'),
  /**
   * نوع گروه: ACADEMIC = گروه آموزشیِ رشته‌دار · GENERAL = گروه دروس عمومی و
   * مشترک (معارف، تربیت بدنی، زبان، ریاضی عمومی…) که رشتهٔ مستقل ندارد ولی
   * دروسش برای همهٔ رشته‌ها ارائه می‌شود.
   */
  kind: varchar('kind', { length: 20 }).default('ACADEMIC'),
  isActive: integer('isActive').default(1),
  /** دانشگاه مالک این گروه */
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

export const majors = pgTable('majors', {
  id: serial('id').primaryKey(),
  name: varchar('name', { length: 150 }).notNull(),
  degreeLevelId: integer('degreeLevelId').notNull().references(() => degree_level_configs.id),
  departmentId: integer('departmentId').references(() => departments.id),
  majorCode: varchar('majorCode', { length: 10 }).unique(),  // 🔒 کلید ON CONFLICT سیّد — باید یکتا باشد (CI در این‌جا شکست می‌خورد)
  // ── فیلدهای تکمیلی از دیتابیس قدیمی/سازمان (فایل reshtelist) ──
  facultyId: integer('facultyId').references(() => faculties.id),      // کد دانشکده
  minUnits: integer('minUnits'),                                        // حداقل واحد
  standardCode: varchar('standardCode', { length: 20 }),                // کد استاندارد رشته
  ministryCode: varchar('ministryCode', { length: 50 }),                // کد وزارت علوم
  establishedDate: varchar('establishedDate', { length: 10 }),          // تاریخ تاسیس (شمسی)
  terminatedDate: varchar('terminatedDate', { length: 10 }),            // تاریخ خاتمه (شمسی)
  isActive: integer('isActive').default(1),                             // فعال/غیرفعال
  headStaffCode: varchar('headStaffCode', { length: 20 }),              // کد استادی مدیر گروه
  headName: varchar('headName', { length: 150 }),                       // نام مدیر گروه (ستون جدای فایل قدیمی)
  expertName: varchar('expertName', { length: 150 }),                   // نام کارشناس رشته
  lastCouncilDate: varchar('lastCouncilDate', { length: 10 }),           // آخرین جلسه شورای گسترش (شمسی)
  /** رشتهٔ دارای دانشجوی شاغلِ زیاد — اولویت شیفت عصر در امتحانات (فاز ۹) */
  isWorkingClassMajority: boolean('isWorkingClassMajority').notNull().default(false),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

export const sanjesh_mappings = pgTable('sanjesh_mappings', {
  id: serial('id').primaryKey(),
  sanjeshCode: varchar('sanjeshCode', { length: 50 }).notNull(),
  internalMajorId: integer('internalMajorId').references(() => majors.id),
  sanjeshQuota: varchar('sanjeshQuota', { length: 50 }),
  internalQuotaCode: integer('internalQuotaCode'),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  /** تهی ⇒ نگاشت سراسری؛ مقدار‌دار ⇒ override همان فایل سنجش */
  fileId: integer('fileId').references((): AnyPgColumn => sanjesh_files.id, { onDelete: 'cascade' }),
  note: varchar('note', { length: 200 }),
}, (t) => [
  index('idx_sanjesh_mappings_file').on(t.fileId),
]);

/* ════════════════════════════════════════════════════════════════════════
   ماژول «تبدیل اطلاعات سازمان سنجش» (مهاجرت 0128)
   اصل: هیچ داده‌ای از فایل سنجش دور ریخته نمی‌شود — ستون‌های نگاشت‌نشده هم
   در `dataJson` با کلید شمارهٔ ستون ذخیره می‌شوند.
   ════════════════════════════════════════════════════════════════════════ */

/** قالب ساختار فایل — **کاربر می‌تواند تعریف/ویرایش کند** (نه فقط قالب‌های کد) */
export const sanjesh_templates = pgTable('sanjesh_templates', {
  id: serial('id').primaryKey(),
  key: varchar('key', { length: 60 }).notNull(),
  title: varchar('title', { length: 200 }).notNull(),
  examKind: varchar('examKind', { length: 20 }).notNull(),
  examYear: integer('examYear').notNull(),
  columnCount: integer('columnCount').notNull(),
  pdfRowCount: integer('pdfRowCount'),
  /** [{ colIndex, sanjeshTitle, charCount, targetField }] */
  columnsJson: jsonb('columnsJson').notNull(),
  /** { gender: [{ value, label, internalValue }], … } */
  decodeTablesJson: jsonb('decodeTablesJson').notNull().default({}),
  expandedRowsJson: jsonb('expandedRowsJson').notNull().default([]),
  notes: text('notes'),
  isBuiltin: boolean('isBuiltin').notNull().default(false),
  verifiedWithRealFile: boolean('verifiedWithRealFile').notNull().default(false),
  isActive: boolean('isActive').notNull().default(true),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  createdByUserId: integer('createdByUserId').references(() => users.id),
  createdAt: timestamp('createdAt').notNull().defaultNow(),
  updatedAt: timestamp('updatedAt').notNull().defaultNow(),
}, (t) => [
  // کلید در دامنهٔ هر دانشگاه یکتاست؛ قالب سراسری (NULL) با COALESCE→۰
  uniqueIndex('uq_sanjesh_templates_key').on(sql`COALESCE(${t.universityId}, 0)`, t.key),
  index('idx_sanjesh_templates_kind_year').on(t.examKind, t.examYear),
  index('idx_sanjesh_templates_uni').on(t.universityId),
]);

/** یک فایل بارگذاری‌شده (یک آزمون/یک سال) */
export const sanjesh_files = pgTable('sanjesh_files', {
  id: serial('id').primaryKey(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  termId: integer('termId').references(() => academic_terms.id),
  degreeLevelId: integer('degreeLevelId').references(() => degree_level_configs.id),
  templateId: integer('templateId').references(() => sanjesh_templates.id),
  templateKey: varchar('templateKey', { length: 60 }),
  title: varchar('title', { length: 200 }).notNull(),
  examKind: varchar('examKind', { length: 20 }),
  examYear: integer('examYear'),
  fileName: varchar('fileName', { length: 255 }),
  fileSize: integer('fileSize'),
  fileHash: varchar('fileHash', { length: 64 }),
  encoding: varchar('encoding', { length: 20 }),
  columnCount: integer('columnCount').notNull().default(0),
  rowCount: integer('rowCount').notNull().default(0),
  /** DRAFT | FIELDS_READY | VALUED | STAGED | DONE */
  status: varchar('status', { length: 20 }).notNull().default('DRAFT'),
  warningsJson: jsonb('warningsJson').notNull().default([]),
  uploadedByUserId: integer('uploadedByUserId').references(() => users.id),
  createdAt: timestamp('createdAt').notNull().defaultNow(),
  updatedAt: timestamp('updatedAt').notNull().defaultNow(),
}, (t) => [
  index('idx_sanjesh_files_status').on(t.status),
  index('idx_sanjesh_files_term').on(t.termId),
  index('idx_sanjesh_files_hash').on(t.fileHash),
]);

/** تطبیق فیلدها: شمارهٔ ستون ↔ فیلد مقصد */
export const sanjesh_file_fields = pgTable('sanjesh_file_fields', {
  id: serial('id').primaryKey(),
  fileId: integer('fileId').notNull().references(() => sanjesh_files.id, { onDelete: 'cascade' }),
  /** از فایل والد به ارث می‌رسد تا دامنه‌بندی بدون JOIN ممکن باشد */
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  colIndex: integer('colIndex').notNull(),
  sanjeshTitle: varchar('sanjeshTitle', { length: 200 }).notNull(),
  charCount: integer('charCount').notNull().default(0),
  /** تهی ⇒ نگاشت‌نشده (مدیر باید تعیین کند) */
  targetField: varchar('targetField', { length: 60 }),
  sampleValue: text('sampleValue'),
  observedLength: integer('observedLength'),
  isMapped: boolean('isMapped').notNull().default(false),
}, (t) => [
  unique('uq_sanjesh_file_fields').on(t.fileId, t.colIndex),
  index('idx_sanjesh_file_fields_file').on(t.fileId),
  index('idx_sanjesh_file_fields_uni').on(t.universityId),
]);

/** دادهٔ خام هر داوطلب — کامل و بی‌کم‌وکاست */
export const sanjesh_file_rows = pgTable('sanjesh_file_rows', {
  id: serial('id').primaryKey(),
  fileId: integer('fileId').notNull().references(() => sanjesh_files.id, { onDelete: 'cascade' }),
  /** از فایل والد به ارث می‌رسد؛ این جدول PII کامل دارد */
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  rowNo: integer('rowNo').notNull(),
  /** خط اصلی فایل، بدون هیچ دستکاری */
  rawLine: text('rawLine').notNull(),
  /** { fields: {targetField: value}, columns: {"1": "…"}, meta: {…} } */
  dataJson: jsonb('dataJson').notNull(),
  nationalCodeEnc: text('nationalCodeEnc'),
  nationalCodeBlindIndex: text('nationalCodeBlindIndex'),
  nationalCodeValid: boolean('nationalCodeValid').notNull().default(false),
  applicantNo: varchar('applicantNo', { length: 40 }),
  uniqueId: varchar('uniqueId', { length: 40 }),
  fullName: varchar('fullName', { length: 200 }),
  rowHash: varchar('rowHash', { length: 16 }),
  studentId: integer('studentId').references((): AnyPgColumn => students.id),
  /** PENDING | MATCHED | DUPLICATE | INVALID | IGNORED */
  matchStatus: varchar('matchStatus', { length: 20 }).notNull().default('PENDING'),
  matchNote: text('matchNote'),
  matchedAt: timestamp('matchedAt'),
  createdAt: timestamp('createdAt').notNull().defaultNow(),
}, (t) => [
  unique('uq_sanjesh_file_rows').on(t.fileId, t.rowNo),
  index('idx_sanjesh_file_rows_file').on(t.fileId),
  index('idx_sanjesh_file_rows_nc_blind').on(t.nationalCodeBlindIndex),
  index('idx_sanjesh_file_rows_status').on(t.matchStatus),
  index('idx_sanjesh_file_rows_hash').on(t.fileId, t.rowHash),
  index('idx_sanjesh_file_rows_uni').on(t.universityId),
]);

/** جدول براورد: کد سنجش ↔ عنوان/کد داخلی (fileId تهی ⇒ سراسری) */
export const sanjesh_value_maps = pgTable('sanjesh_value_maps', {
  id: serial('id').primaryKey(),
  fileId: integer('fileId').references(() => sanjesh_files.id, { onDelete: 'cascade' }),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  field: varchar('field', { length: 60 }).notNull(),
  sanjeshValue: varchar('sanjeshValue', { length: 100 }).notNull(),
  sanjeshLabel: varchar('sanjeshLabel', { length: 200 }),
  internalValue: varchar('internalValue', { length: 60 }),
  internalLabel: varchar('internalLabel', { length: 200 }),
  createdAt: timestamp('createdAt').notNull().defaultNow(),
}, (t) => [
  unique('uq_sanjesh_value_maps').on(t.fileId, t.field, t.sanjeshValue),
  index('idx_sanjesh_value_maps_field').on(t.field),
  index('idx_sanjesh_value_maps_uni').on(t.universityId),
]);

export const admissions_staging = pgTable('admissions_staging', {
  id: serial('id').primaryKey(),
  nationalCodeEnc: text('nationalCodeEnc'),
  nationalCodeBlindIndex: text('nationalCodeBlindIndex'),
  rawSanjeshData: text('rawSanjeshData'),
  mappedMajorId: integer('mappedMajorId').references(() => majors.id),
  status: varchar('status', { length: 20 }).default('pending'),
  userId: integer('userId').references(() => users.id),
  fullName: varchar('fullName', { length: 150 }),
  mobileEnc: text('mobileEnc'),
  entryYear: integer('entryYear'),
  degreeLevelId: integer('degreeLevelId').references(() => degree_level_configs.id),
  quotaType: varchar('quotaType', { length: 50 }).default('NORMAL'),
  profileJson: text('profileJson'),
  paidAdvance: integer('paidAdvance').default(0),
  paidAmount: integer('paidAmount').default(0),
  onboardingStatus: varchar('onboardingStatus', { length: 30 }).default('IMPORTED'),
  studentId: integer('studentId'),
  decisionNote: text('decisionNote'),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  // ── پیوند با فایل سنجش (مهاجرت 0128) ──
  fileId: integer('fileId'),
  rowNo: integer('rowNo'),
  assignedStudentCode: varchar('assignedStudentCode', { length: 14 }),
  matchedAt: timestamp('matchedAt'),
  targetMajorId: integer('targetMajorId').references(() => majors.id),
  academicProgramType: varchar('academicProgramType', { length: 20 }),
}, (t) => [
  index('idx_adm_stg_nc_blind').on(t.nationalCodeBlindIndex),
  index('idx_adm_stg_file').on(t.fileId, t.rowNo),
]);

/**
 * فاز ۱ نقشهٔ راه — چرخهٔ عمر جداگانهٔ داوطلب پیش از تبدیل به دانشجو.
 * PII رمزشده ذخیره میشود و هیچ شمارهٔ دانشجویی در این جدول وجود ندارد.
 */
export const applicant_submissions = pgTable('applicant_submissions', {
  id: serial('id').primaryKey(),
  universityId: integer('universityId').notNull().references((): AnyPgColumn => universities.id),
  stagingId: integer('stagingId').references((): AnyPgColumn => admissions_staging.id),
  portalCode: varchar('portalCode', { length: 20 }).notNull().unique(),
  trackingCode: varchar('trackingCode', { length: 30 }).unique(),
  nationalCodeEnc: text('nationalCodeEnc'),
  nationalCodeBlindIndex: varchar('nationalCodeBlindIndex', { length: 64 }).notNull(),
  mobileEnc: text('mobileEnc'),
  fullName: varchar('fullName', { length: 150 }),
  formJson: jsonb('formJson').$type<Record<string, unknown>>().default({}),
  completedSteps: jsonb('completedSteps').$type<string[]>().default([]),
  status: varchar('status', { length: 20 }).notNull().default('DRAFT'),
  reviewStatus: varchar('reviewStatus', { length: 20 }).notNull().default('NOT_SUBMITTED'),
  reviewedByUserId: integer('reviewedByUserId').references((): AnyPgColumn => users.id),
  reviewedAt: timestamp('reviewedAt'),
  reviewNote: varchar('reviewNote', { length: 500 }),
  dpiaVersion: varchar('dpiaVersion', { length: 60 }),
  privacyConsentAt: timestamp('privacyConsentAt'),
  submittedAt: timestamp('submittedAt'),
  createdAt: timestamp('createdAt').defaultNow(),
  updatedAt: timestamp('updatedAt').defaultNow(),
}, (t) => [
  index('idx_applicant_submissions_uni_status').on(t.universityId, t.status),
  index('idx_applicant_submissions_nc_blind').on(t.nationalCodeBlindIndex),
  index('idx_applicant_submissions_uni_review').on(t.universityId, t.reviewStatus),
]);

export const student_id_formulas = pgTable('student_id_formulas', {
  id: serial('id').primaryKey(),
  degreeLevelId: integer('degreeLevelId').references(() => degree_level_configs.id),
  entryYear: integer('entryYear'),
  formula: varchar('formula', { length: 255 }).notNull(),
  currentSequence: integer('currentSequence').default(0),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
}, (t) => ({
  // جلوگیری از رقابت روی شمارنده: هر مقطع فقط یک ردیف فرمول — مبنای onConflictDoNothing
  uqDegreeLevel: unique('student_id_formulas_degreeLevelId_unique').on(t.degreeLevelId)
}));

/**
 * کتابخانهٔ «مدل‌های فرمول» (مهاجرت 0132).
 * کارشناس چند الگو می‌سازد و هنگام تعریف فرمولِ هر مقطع یکی را انتخاب می‌کند.
 * خودِ فرمولِ فعال همچنان در `student_id_formulas` می‌ماند؛ این جدول فقط الگوست.
 */
export const student_id_formula_models = pgTable('student_id_formula_models', {
  id: serial('id').primaryKey(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  title: varchar('title', { length: 150 }).notNull(),
  formula: varchar('formula', { length: 255 }).notNull(),
  note: varchar('note', { length: 200 }),
  isActive: boolean('isActive').notNull().default(true),
  createdAt: timestamp('createdAt').notNull().defaultNow(),
}, (t) => [
  index('idx_formula_models_uni').on(t.universityId),
]);

export const educational_regulations = pgTable('educational_regulations', {
  id: serial('id').primaryKey(),
  title: varchar('title', { length: 150 }).notNull(),
  degreeLevelId: integer('degreeLevelId').notNull().references(() => degree_level_configs.id),
  effectiveFromYear: integer('effectiveFromYear').notNull(),
  effectiveToYear: integer('effectiveToYear'),
  rulesConfig: text('rulesConfig').notNull(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  createdAt: timestamp('createdAt').defaultNow()
});

export const students = pgTable('students', {
  id: serial('id').primaryKey(),
  personId: integer('personId').references(() => persons.id),
  userId: integer('userId').notNull().references(() => users.id),
  studentCode: varchar('studentCode', { length: 14 }).notNull(),
  majorId: integer('majorId').references(() => majors.id),
  degreeLevelId: integer('degreeLevelId').notNull().references(() => degree_level_configs.id),
  regulationId: integer('regulationId').notNull().references(() => educational_regulations.id),
  entryYear: integer('entryYear').notNull(),
  entryTerm: integer('entryTerm').default(1),
  entryDate: date('entryDate'),
  // ── اصلاحیهٔ مادهٔ ۱۲ (۲/۱۵۵۶۵۵): دادهٔ ساختاریافتهٔ پروندهٔ معادلسازی ──
  withdrawalOrExpulsionDate: varchar('withdrawalOrExpulsionDate', { length: 10 }),
  previousProgramExitType: varchar('previousProgramExitType', { length: 30 }),
  equivDestinationConfirmed: integer('equivDestinationConfirmed').notNull().default(0),
  equivDestinationNote: text('equivDestinationNote'),
  equivCurriculumVersionCode: varchar('equivCurriculumVersionCode', { length: 50 }),
  equivQualityCoefficient: numeric('equivQualityCoefficient', { precision: 5, scale: 3 }),
  equivSourceOfficialDegree: integer('equivSourceOfficialDegree').notNull().default(0),
  graduateDegreeLevelId: integer('graduateDegreeLevelId').references(() => degree_level_configs.id),
  status: varchar('status', { length: 30 }).notNull().default('ACTIVE'),
  quotaType: varchar('quotaType', { length: 50 }).notNull().default('NORMAL'),
  samaStatusCode: varchar('samaStatusCode', { length: 10 }), // کد خام «وضعيت دانشجو» سما (رهگیری/بازنگاشت)
  extraAllowedSemesters: integer('extraAllowedSemesters').notNull().default(0),
  extraAllowedProbations: integer('extraAllowedProbations').notNull().default(0),
  currentTermNo: integer('currentTermNo').default(1),
  // ── دروس جبرانی (دانشجوی انتقالی/رشتهٔ نامرتبط) ──
  // واحدهای جبرانیِ تعیین‌شده توسط مدیر گروه؛ به سقف واحد همان ترم اضافه می‌شود
  // (مثلاً سقف ۲۰ + ۶ جبرانی = ۲۶) و در «کف واحد» شمرده نمی‌شود.
  compensatoryUnits: integer('compensatoryUnits').notNull().default(0),
  /**
   * آینهٔ قابلِ کوئریِ «compensatoryUnits > 0» (مهاجرت ۰۱۳۷).
   * منبع حقیقت همان compensatoryUnits است؛ این ستون با تریگر
   * trg_students_needs_compensatory هم‌گام نگه داشته می‌شود و هرگز دستی
   * نوشته نمی‌شود. استفاده: resolveStudentCurricula / گزارش‌های گروه.
   */
  needsCompensatory: boolean('needsCompensatory').notNull().default(false),
  // ── منبع پذیرش (مهاجرت 0130): اعلام‌شده از سنجش یا ثبت متفرقه ──
  admissionSource: varchar('admissionSource', { length: 20 }).default('LEGACY'), // SANJESH | MANUAL | LEGACY
  sanjeshFileId: integer('sanjeshFileId'),
  sanjeshRowNo: integer('sanjeshRowNo'),
  manualReason: text('manualReason'),
  /** رشتهٔ قبلی (از سازمان سنجش) — برای تشخیص جبرانی در صفحهٔ مدیر گروه */
  previousMajorCode: varchar('previousMajorCode', { length: 20 }),
  previousMajorTitle: varchar('previousMajorTitle', { length: 150 }),
  /** RELATED | PARTIAL | UNRELATED — تشخیص خودکار/دستی مرتبط‌بودن رشتهٔ قبلی */
  previousMajorRelation: varchar('previousMajorRelation', { length: 20 }),
  /**
   * اورراید دستی «شاگرد ممتاز»: NULL = تشخیص خودکار از معدل ترم قبل،
   * ۱ = ممتاز (سقف honors_max_units)، ۰ = غیرممتاز. مدیر گروه می‌تواند تغییر دهد.
   */
  honorsOverride: integer('honorsOverride'),
  // ── توسعهٔ چنددانشگاهی / ثمین ──
  universityId: integer('universityId').references((): AnyPgColumn => universities.id), // دانشگاه مالک رکورد
  saminStudentPk: varchar('saminStudentPk', { length: 40 }), // کلید دانشجو در مبدأ ثمین
  senderUniversityCode: varchar('senderUniversityCode', { length: 20 }), // کد فرستنده ثمین
  nativeType: varchar('nativeType', { length: 10 }),         // بومی/غیربومی ثمین
  ethnicity: varchar('ethnicity', { length: 10 }),
  sanjeshFileNumber: varchar('sanjeshFileNumber', { length: 40 }),
  sanjeshApplicantNumber: varchar('sanjeshApplicantNumber', { length: 40 }),
  saminFieldCode: varchar('saminFieldCode', { length: 20 }), // کد متمرکز رشته ثمین
  saminLocalFieldCode: varchar('saminLocalFieldCode', { length: 20 }),
  acceptanceAllocation: varchar('acceptanceAllocation', { length: 30 }),
  acceptanceType: varchar('acceptanceType', { length: 30 }),
  studyingMode: varchar('studyingMode', { length: 20 }),
  trainingMethod: varchar('trainingMethod', { length: 20 }),
  isaarCode: varchar('isaarCode', { length: 20 }),
  totalAverage: numeric('totalAverage', { precision: 4, scale: 2 }),
  eduEndYear: integer('eduEndYear'),
  eduEndSemester: integer('eduEndSemester'),
  graduateDate: varchar('graduateDate', { length: 10 }),
  totalTakenUnits: integer('totalTakenUnits'),
  totalPassedUnits: integer('totalPassedUnits'),
  totalFailedUnits: integer('totalFailedUnits'),
  saminDescription: text('saminDescription'),
  // ── پروندهٔ تکمیلی سما (student2.txt + students1.txt): خوابگاه، ولی، مدرک، نظام وظیفه و... ──
  advisorCode: varchar('advisorCode', { length: 50 }),             // ADVISORDONCODE سما
  documentStatus: varchar('documentStatus', { length: 100 }),       // وضعیت مدارک (دستی)
  scholarshipType: varchar('scholarshipType', { length: 100 }),     // کد بورسیهٔ سما (ScholarshipRef)
  militaryStatus: varchar('militaryStatus', { length: 50 }),        // وضعیت نظام وظیفه (NEZAM/Moafiat سما)
  militaryExemptionNo: varchar('militaryExemptionNo', { length: 50 }), // شمارهٔ معافیت (MoafiatNumber/NezamNo)
  homeTell: varchar('homeTell', { length: 20 }),              // تلفن ثابت منزل (HOMETELL سما — students1 col18)
  studentCardStatus: varchar('studentCardStatus', { length: 50 }),  // وضعیت کارت دانشجویی (StCardPrinted)
  archiveNo: varchar('archiveNo', { length: 50 }),                  // کد آرشیو سما
  parvandehNo: varchar('parvandehNo', { length: 100 }),             // شمارهٔ پروندهٔ سما
  dormName: varchar('dormName', { length: 150 }),                   // نام خوابگاه (SuiteName)
  dormRoom: varchar('dormRoom', { length: 50 }),                    // شمارهٔ اتاق (RoomNumber)
  hasDorm: integer('hasDorm').default(0),                            // HasKhabgah سما (1/0)
  guardianJobTitle: varchar('guardianJobTitle', { length: 100 }),   // عنوان و شغل ولی (ValiJobTitle)
  guardianPhone: varchar('guardianPhone', { length: 30 }),          // تلفن ولی (ValiTellNo)
  guardianAddress: varchar('guardianAddress', { length: 300 }),      // نشانی ولی (ValiAddress)
  guardianEmail: varchar('guardianEmail', { length: 150 }),         // ایمیل ولی (ParentEmail)
  diplomaType: varchar('diplomaType', { length: 50 }),              // نوع دیپلم پایه (UPDiplomTypeCode خام)
  diplomaPlace: varchar('diplomaPlace', { length: 200 }),           // محل اخذ دیپلم (FoghedipPlace)
  diplomaYear: varchar('diplomaYear', { length: 10 }),              // سال اخذ دیپلم (FoghedipYear)
  diplomaGrade: varchar('diplomaGrade', { length: 20 }),            // معدل کتبی دیپلم (FoghedipMoadel)
  pishdPlace: varchar('pishdPlace', { length: 200 }),               // محل اخذ پیش‌دانشگاهی (PishdPlace)
  pishdYear: varchar('pishdYear', { length: 10 }),                  // سال پیش‌دانشگاهی (PishdYear)
  pishdGrade: varchar('pishdGrade', { length: 20 }),                // معدل پیش‌دانشگاهی (PishdMoadel)
  tuitionType: varchar('tuitionType', { length: 50 }),              // نوع دوره/شهریه (COURSTYPE خام)
  tuitionPayer: integer('tuitionPayer').default(0),                 // دانشجوی شهریه‌پرداز (دستی 1/0)
  englishExamType: varchar('englishExamType', { length: 50 }),      // نوع آزمون زبان (MSRT/IELTS/…)
  englishScore: varchar('englishScore', { length: 20 }),            // نمرهٔ آزمون زبان
  insertDate: varchar('insertDate', { length: 20 }),                // تاریخ ثبت در سما (LogInsertDate)
  insertTime: varchar('insertTime', { length: 20 }),                // ساعت ثبت در سما (LogInsertTime)
  certIssued3m: integer('certIssued3m').default(0),                 // تعداد گواهی ۳ ماههٔ صادره
  documentDeficiency: varchar('documentDeficiency', { length: 200 }), // نواقص پرونده
  unitsRemaining: integer('unitsRemaining'),                        // واحد مانده تا فارغ‌التحصیلی
  eqSemesters: integer('eqSemesters').default(0),                   // تعداد ترم معادل‌سازی
  // ── گزارش سالانهٔ «سهام» (IRPHE) — ستون‌هایی که هیچ منبع دیگری نداشت ──
  // سهام دو ستون جدا می‌خواهد که در سیستم ما قاطی شده بودند:
  //   شیوه آموزش (حضوری/نیمه حضوری/غیر حضوری) ≠ نوع تحصیل (روزانه/شبانه/…)
  teachingMode: varchar('teachingMode', { length: 50 }),      // شیوه آموزش سهام
  studyType: varchar('studyType', { length: 50 }),            // نوع تحصیل سهام (روزانه/شبانه/فراگیر)
  maritalStatus: varchar('maritalStatus', { length: 20 }),    // وضعیت تاهل: مجرد/متاهل
  birthProvince: varchar('birthProvince', { length: 100 }),    // استان محل تولد (سهام جدا می‌خواهد)
  birthCity: varchar('birthCity', { length: 100 }),            // شهر محل تولد
  residenceProvince: varchar('residenceProvince', { length: 100 }), // استان محل سکونت دائمی
  residenceCity: varchar('residenceCity', { length: 100 }),    // شهر محل سکونت دائمی
  transferGuestStatus: varchar('transferGuestStatus', { length: 100 }), // وضعیت انتقال/مهمان
  admissionMethod: varchar('admissionMethod', { length: 100 }),// روش پذیرش (متمرکز/نیمه متمرکز)
  tuitionPaymentMethod: varchar('tuitionPaymentMethod', { length: 100 }), // نحوه پرداخت شهریه
  entranceExamRank: varchar('entranceExamRank', { length: 20 }),// رتبه آزمون ورودی
  foreignStudentId: varchar('foreignStudentId', { length: 30 }),// شناسه فراگير اتباع خارجی
}, (t) => [
  // شماره دانشجویی در هر دانشگاه یکتاست (نه سراسری) — سما هر دانشگاه شماره‌گذاری جدا دارد
  unique('uq_students_uni_code').on(t.universityId, t.studentCode),
  // جست‌وجوی ردیف‌های دانشجویی هر کاربر (ورود، نقش‌ها، بنر جابه‌جایی حساب)
  index('idx_students_userid').on(t.userId),
]);

/**
 * وضعیت هر دانشجو در هر نیمسال — از «وضعيت نيمسال دانشجويان.txt» سما.
 * بالای هر نیمسال کارنامه همین نمایش داده می‌شود (نه وضعیت کلی دانشجو):
 * عنوان وضعیت (در حال تحصیل/مرخصی/میهمان/…) + مشروط/عادی از Mashroot.
 */
export const student_term_states = pgTable('student_term_states', {
  id: serial('id').primaryKey(),
  studentId: integer('studentId').notNull().references(() => students.id),
  termId: integer('termId').notNull().references(() => academic_terms.id),
  termCode: varchar('termCode', { length: 10 }).notNull(),
  statusCode: varchar('statusCode', { length: 10 }),
  statusTitle: varchar('statusTitle', { length: 150 }),
  isProbation: integer('isProbation'),
  termAvg: numeric('termAvg', { precision: 4, scale: 2 }),
  // ── فیلدهای تکمیلی Migration V2 جهت حفظ تفکیک داده مبدأ، نرمال‌شده و محاسبه آیین‌نامه ──
  sourceStatusCode: varchar('sourceStatusCode', { length: 20 }),
  sourceStatusTitle: varchar('sourceStatusTitle', { length: 150 }),
  sourceTermAvg: numeric('sourceTermAvg', { precision: 4, scale: 2 }),
  normalizedStatusCode: varchar('normalizedStatusCode', { length: 20 }),
  normalizedStatusTitle: varchar('normalizedStatusTitle', { length: 150 }),
  normalizedTermAvg: numeric('normalizedTermAvg', { precision: 4, scale: 2 }),
  sourceProbation: integer('sourceProbation'),
  calculatedProbation: integer('calculatedProbation'),
  sourceCompletedUnits: numeric('sourceCompletedUnits', { precision: 4, scale: 1 }),
  sourcePassedUnits: numeric('sourcePassedUnits', { precision: 4, scale: 1 }),
  sourceAttemptedUnits: numeric('sourceAttemptedUnits', { precision: 4, scale: 1 }),
  /** ردیابی فعال‌سازی ترم‌به‌ترم */
  activatedByUserId: integer('activatedByUserId').references(() => users.id),
  activatedAt: timestamp('activatedAt'),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
}, (t) => ({ uq: unique('uq_student_term_states').on(t.studentId, t.termId) }));

/**
 * جدول مرجع «وضعیت‌های نیمسال» — بازتولید دقیق از دیتابیس قدیمی سما (فایل
 * «وضعيت نيمسال.txt»). هر ردیف، یکی از ۶۷ وضعیتِ نیمسال (کد ۰ تا ۶۶) را با
 * پرچم‌های مالی/ثبت‌نامی‌اش تعریف می‌کند (فعال در ترم، محاسبه در سنوات، شمارش
 * در سال‌های مالی، شمول شهریه، اثر در رتبه/معدل، …). ردیف‌های مربوط‌به هر
 * دانشجو در `student_term_states` قرار دارند و از طریق `sourceStatusCode`
 * (کدِ سما) به این جدول ربط می‌خورند. ستون `studentTermTypeId` پیوند به نوع
 * ترمِ دانشجو در سما است (در خروجیِ مبدأ در ستون آخر آمده بود).
 *
 * این جدول دادهٔ شخصی/مالی ندارد ⇒ معاف از سخت‌سازی RLS. مهاجرت: ۰۱۲۰.
 */
export const term_status_types = pgTable('term_status_types', {
  id: serial('id').primaryKey(),
  code: integer('code').notNull().unique(),
  title: varchar('title', { length: 150 }).notNull(),
  activeInTerm: boolean('active_in_term').notNull().default(false),
  countInYears: boolean('count_in_years').notNull().default(false),
  allowRegister: boolean('allow_register').notNull().default(false),
  latinTitle: varchar('latin_title', { length: 150 }),
  standardCode: varchar('standard_code', { length: 20 }),
  includedTuition: boolean('included_tuition').notNull().default(false),
  rotbehEffect: boolean('rotbeh_effect').notNull().default(false),
  useRating: boolean('use_rating').notNull().default(false),
  allowTermStatusChangeTermEnter: boolean('allow_term_status_change_term_enter').notNull().default(false),
  effectFinancialYears: boolean('effect_financial_years').notNull().default(false),
  includeTermPriceMabSubject: boolean('include_term_price_mab_subject').notNull().default(false),
  isGraduateStatus: boolean('is_graduate_status').notNull().default(false),
  studentTermTypeId: integer('student_term_type_id'),
  source: varchar('source', { length: 20 }).notNull().default('SAMA'),
  createdAt: timestamp('created_at').defaultNow(),
});

export const staff = pgTable('staff', {
  id: serial('id').primaryKey(),
  userId: integer('userId').notNull().unique().references(() => users.id),
  staffCode: varchar('staffCode', { length: 20 }).notNull(),
  standardCode: varchar('standardCode', { length: 50 }),    // کد استاندارد وزارت علوم
  ministryCode: varchar('ministryCode', { length: 50 }),    // کد وزارت علوم
  departmentId: integer('departmentId').references(() => departments.id),
  staffType: varchar('staffType', { length: 50 }),
  academicRank: varchar('academicRank', { length: 50 }),
  degree: varchar('degree', { length: 50 }),
  // ── فیلدهای تکمیلی از دیتابیس قدیمی/سازمان (فایل professorslist) ──
  title: varchar('title', { length: 50 }),                // لقب: آقاي/سركار خانم/دکتر/مهندس
  facultyId: integer('facultyId').references(() => faculties.id),  // دانشکده
  isActive: integer('isActive').default(1),               // فعال/غیرفعال
  cooperationType: varchar('cooperationType', { length: 50 }),      // طريقه همکاري: حق التدريس/رسمي...
  personnelNo: varchar('personnelNo', { length: 50 }),    // شماره مستخدم
  employmentType: varchar('employmentType', { length: 50 }),       // نوع استخدامي: قراردادي/رسمي...
  hireDate: varchar('hireDate', { length: 10 }),          // تاريخ استخدام (شمسی)
  lastDegreeYear: integer('lastDegreeYear'),              // سال اخذ آخرين مدرک تحصيلي
  fieldOfStudy: varchar('fieldOfStudy', { length: 200 }), // رشته و گرايش
  fieldMain: varchar('fieldMain', { length: 200 }),       // «رشته» (ستون جدا از «رشته و گرايش» در فایل قدیمی)
  maritalStatusCode: integer('maritalStatusCode'),        // کد وضعيت تاهل
  maritalStatus: varchar('maritalStatus', { length: 20 }),// وضعيت تاهل: مجرد/متاهل
  lastDegreeCountryCode: varchar('lastDegreeCountryCode', { length: 10 }), // کد کشور آخرين مدرک
  lastDegreeUniversity: varchar('lastDegreeUniversity', { length: 200 }), // دانشگاه محل اخذ آخرين مدرک
  academicBase: varchar('academicBase', { length: 20 }),  // پايه استادي
  birthProvince: varchar('birthProvince', { length: 100 }), // استان محل تولد
  birthCity: varchar('birthCity', { length: 100 }),       // شهر محل تولد
  bankAccountNo: varchar('bankAccountNo', { length: 50 }), // شماره حساب
  phone: varchar('phone', { length: 20 }),                 // تلفن ثابت
  photoUrl: text('photoUrl'),                              // عکس پرسنلی (مهاجرت 0087)
  isVeteran: integer('isVeteran').notNull().default(0),    // ایثارگر — معافیت مالیاتی (مهاجرت 0087)
  canManageServicePool: integer('canManageServicePool').default(0), // مدیر گروه خدماتی-سراسری (تربیت بدنی/زبان)
  /** دانشگاه مالک این پرونده */
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
}, (t) => [
  // کد استاد در هر دانشگاه یکتاست (نه سراسری)
  unique('uq_staff_uni_code').on(t.universityId, t.staffCode),
]);

/** خوشهٔ دروس هم‌ارز (مثل «ریاضی عمومی ۱» و «ریاضیات پایه» — یک محتوا، چند کد) */
export const equivalence_clusters = pgTable('equivalence_clusters', {
  id: serial('id').primaryKey(),
  clusterTitle: varchar('clusterTitle', { length: 100 }).notNull(),
  isGeneralService: integer('isGeneralService').default(0),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

export const courses = pgTable('courses', {
  id: serial('id').primaryKey(),
  code: varchar('code', { length: 20 }).notNull(),
  standardCode: varchar('standardCode', { length: 50 }),    // کد استاندارد وزارت علوم
  ministryCode: varchar('ministryCode', { length: 50 }),    // کد وزارت علوم
  title: varchar('title', { length: 150 }).notNull(),
  // scale=2 لازم است: سما برای درس‌هایی مثل «آشنایی با صنعت کامپیوتر» تفکیک
  // ۰.۷۵/۰.۲۵ دارد و با یک رقم اعشار، مبلغ شهریه ۵۰۰ هزار ریال به‌ازای هر دانشجو خطا می‌رفت.
  theoreticalUnits: numeric('theoreticalUnits', { precision: 4, scale: 2 }).default('0'),
  practicalUnits: numeric('practicalUnits', { precision: 4, scale: 2 }).default('0'),
  units: numeric('units', { precision: 3, scale: 1 }).notNull(),
  courseType: varchar('courseType', { length: 50 }),
  departmentId: integer('departmentId').references(() => departments.id),
  // مقطعِ ارائهٔ درس (کارشناسی/ارشد/…) — NULL = مشترک بین مقاطع.
  // در مهاجرت از سیستم قدیمی از ستون «مقطع» فایل اکسل پر می‌شود.
  degreeLevelId: integer('degreeLevelId').references(() => degree_level_configs.id),
  gradingType: varchar('gradingType', { length: 20 }).default('NUMERIC'),
  affectsGpa: integer('affectsGpa').default(1),
  // ── موتور برنامه‌ریزی درسی ──
  clusterId: integer('clusterId').references(() => equivalence_clusters.id), // NULL = درس مستقل
  offeringScope: varchar('offeringScope', { length: 20 }).default('DEPARTMENTAL'), // DEPARTMENTAL | GENERAL_SERVICE (کارتابل دوگانه)
  locationType: varchar('locationType', { length: 20 }).default('IN_CAMPUS'),        // IN_CAMPUS | OUT_CAMPUS (مهارتی/ورزشی خارج دانشگاه)
  /** دانشگاه مالک این درس */
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  // ── فیلدهای سما (اطلاعات تکمیلی درس) ──
  courseNature: varchar('courseNature', { length: 50 }),            // ماهیت درس: نظری/عملی/نظری-عملی/پروژه/رساله/کارآموزی/...
  englishName: varchar('englishName', { length: 200 }),             // نام انگلیسی درس
  description: text('description'),                                  // توضیحات درس
  weeklyTheoryHours: numeric('weeklyTheoryHours', { precision: 3, scale: 1 }),  // ساعت هفتگی نظری
  weeklyPracticalHours: numeric('weeklyPracticalHours', { precision: 3, scale: 1 }), // ساعت هفتگی عملی
  isThesis: integer('isThesis').default(0),                         // آیا پایان‌نامه است (0/1)
  hasProject: integer('hasProject').default(0),                     // آیا پروژه دارد (0/1)
  internshipUnits: numeric('internshipUnits', { precision: 3, scale: 1 }).default('0'), // واحد کارآموزی
  minPassedMark: numeric('minPassedMark', { precision: 4, scale: 2 }), // حداقل نمره قبولی
  defaultAcceptMarkState: varchar('defaultAcceptMarkState', { length: 10 }), // کد وضعیت پیش‌فرض قبولی سما
  defaultRejectMarkState: varchar('defaultRejectMarkState', { length: 10 }), // کد وضعیت پیش‌فرض مردودی سما
  courseIsActive: integer('courseIsActive').default(1),                // فعال/غیرفعال
  emergencyWithdrawal: integer('emergencyWithdrawal').default(0),       // حذف اضطراری مجاز
  coRequisites: varchar('coRequisites', { length: 200 }),              // همنیاز (کدها جداشده با کاما)
  /**
   * متن خام ستون «پیش‌نیاز» از جدول دروس سیستم قدیمی.
   * چرا لازم است: قواعد پیش‌نیاز در `course_rules` **مقیّد به نسخهٔ برنامه**
   * هستند، ولی منبعِ اصلی داده «جدول دروس» است (سراسری). متن خام این‌جا
   * نگه داشته می‌شود و با «همگام‌سازی» به course_rules هر نسخه ترجمه می‌شود
   * (`src/lib/requisite-sync.ts`) — بدون این ستون، مهاجرت دوباره لازم بود.
   */
  prereqText: text('prereqText'),
  /**
   * «تعداد واحد گذراندهٔ لازم» برای اخذ این درس — از تعریف درس در سیستم قدیم.
   * در درخت قاعده به شرط `unitsPassed` ترجمه می‌شود.
   */
  prereqMinUnits: integer('prereqMinUnits'),
  /** «ترم لازم» — حداقل ترمی که این درس می‌تواند اخذ/ارائه شود (به شرط `minSemester` ترجمه می‌شود) */
  prereqMinTerm: integer('prereqMinTerm'),
  facesHours: numeric('facesHours', { precision: 3, scale: 1 }),       // ساعات چهره‌به‌چهره
  /** کدهای دروس هم‌ارز (جداشده با کاما) — مثال: '101,102,103' */
  equivalentCourseCodes: text('equivalentCourseCodes'),
  /**
   * «نوع درس مالی» سما (Mali_type) — از جدول LT7 سامانهٔ مبدأ، به‌ازای کد درس.
   * نرخ هر واحد در تعرفهٔ سما به همین نوع وابسته است (نظری × Th + عملی × OP)،
   * پس بدون آن بازتولید ریز شهریهٔ کارنامهٔ قدیم ممکن نیست.
   */
  legacyMaliType: integer('legacyMaliType'),
}, (t) => [
  // کد درس در هر دانشگاه یکتاست (نه سراسری) — سما هر دانشگاه کدگذاری جدا دارد
  unique('uq_courses_uni_code').on(t.universityId, t.code),
]);

/** گرایش‌های برنامهٔ درسی (مثلاً «هوش مصنوعی و رباتیک») — جایگزین tracks[] Mock در Client قدیم (D4) */
export const curriculum_tracks = pgTable('curriculum_tracks', {
  id: serial('id').primaryKey(),
  majorId: integer('majorId').notNull().references(() => majors.id),
  title: varchar('title', { length: 100 }).notNull(),
  code: varchar('code', { length: 20 }),              // کد سازمانی گرایش
  isActive: integer('isActive').default(1),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
}, (t) => ({
  uqTrack: unique('uq_curriculum_tracks_major_title').on(t.majorId, t.title),
}));

/**
 * نسخهٔ برنامهٔ درسی (ارتقای syllabuses — تصمیم D1).
 *
 * چرخهٔ حیات (تصمیم D1/D2 همان سند طراحی):
 *   DRAFT → REVIEW → APPROVED → PUBLISHED → ARCHIVED
 * قاعدهٔ طلایی: نسخهٔ تأییدشده هرگز Mutable نیست؛ تغییر = نسخهٔ جدید (1404-R1).
 * ویرایش فقط در DRAFT مجاز است (curriculum-types.canEditStatus).
 *
 * ⚠ قیدهای یکتاییِ محافظت‌شده در برابر trackId NULL (coalesce) و «فقط یک
 *   PUBLISHED فعال به ازای هر رشته/مقطع/گرایش» در فایل مهاجرت (drizzle/0002_*.sql)
 *   به‌صورت ایندکس جزئی اعمال می‌شوند — در schema.ts عمداً نیستند چون Drizzle
 *   روی کوئری `sql` قید جزئی (partial/expression) پشتیبانی کامل ندارد.
 */
export const curriculum_versions = pgTable('curriculum_versions', {
  id: serial('id').primaryKey(),
  majorId: integer('majorId').notNull().references(() => majors.id),
  degreeLevelId: integer('degreeLevelId').notNull().references(() => degree_level_configs.id),
  trackId: integer('trackId').references(() => curriculum_tracks.id),   // NULL = گرایش آزاد
  versionCode: varchar('versionCode', { length: 20 }).notNull(),        // «1404» یا «1404-R1»
  title: varchar('title', { length: 150 }).notNull(),                   // «برنامهٔ مهندسی نرم‌افزار ۱۴۰۴»
  status: varchar('status', { length: 20 }).notNull().default('DRAFT'), // DRAFT|REVIEW|APPROVED|PUBLISHED|ARCHIVED
  /**
   * حالت برنامه‌ریزی/فارغ‌التحصیلی:
   * - TERM_MAPPED: چارت ترم‌به‌ترم (recommendedSemester معنا دارد) — رفتار پیشین.
   * - COURSE_LIST: فهرست دروس به تفکیک نوع بدون ترم‌بندی؛ مدیر گروه در هر ترم
   *   خودش درس‌ها را می‌چیند و ارائه‌ها را به رشته/نیمسال ورود تخصیص می‌دهد.
   */
  planningMode: varchar('planningMode', { length: 20 }).notNull().default('TERM_MAPPED'),
  /**
   * نوع کاتالوگ (مهاجرت ۰۱۳۷): NORMAL = برنامهٔ عادی، COMPENSATORY = کاتالوگ
   * جبرانیِ مستقل. پیش از این، دروس جبرانی داخل همان نسخهٔ عادی بودند و جمع
   * واحد ترم را از سقف می‌گذراندند. منطق کامل: src/lib/compensatory-catalog.ts
   */
  catalogKind: varchar('catalogKind', { length: 20 }).notNull().default('NORMAL'),
  /** ارجاع نسخهٔ عادی به کاتالوگ جبرانیِ متناظر (NULL = ندارد) */
  compensatoryVersionId: integer('compensatoryVersionId').references((): AnyPgColumn => curriculum_versions.id, { onDelete: 'set null' }),
  entryYearFrom: integer('entryYearFrom').notNull(),                    // بازهٔ ورودی: از
  entryYearTo: integer('entryYearTo'),                                  // بازهٔ ورودی: تا (NULL = به بعد)
  entryTermId: integer('entryTermId').references(() => financial_terms.id), // نیمسال ورودی مربوطه (۱=مهر، ۲=بهمن، ۳=تابستان)
  effectiveFrom: varchar('effectiveFrom', { length: 10 }),              // تاریخ مصوبه (شمسی)
  effectiveTo: varchar('effectiveTo', { length: 10 }),
  totalRequiredUnits: numeric('totalRequiredUnits', { precision: 5, scale: 1 }).notNull().default('0'),
  maxUnitsPerTerm: integer('maxUnitsPerTerm'),                          // override سقف واحد ترم (NULL = از degree_level_configs)
  minRoleUnits: text('minRoleUnits'),                                  // سهم واحد هر نقش، JSON مثل {"GENERAL":22,"CORE":25} (NULL = تعیین‌نشده)
  // آخرین رویداد تأیید (append-only). به‌دلیل ارجاع دوریِ (versions ↔ approvals)
  // در Drizzle عمداً بدون .references تعریف شده؛ FK واقعی در مهاجرت 0002 است.
  approvalId: integer('approvalId'),
  createdByStaffId: integer('createdByStaffId').references(() => staff.id),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  createdAt: timestamp('createdAt').defaultNow(),
  updatedAt: timestamp('updatedAt').defaultNow()
}, (t) => ({
  statusCheck: check('curriculum_versions_status_check', sql`${t.status} in ('DRAFT','REVIEW','APPROVED','PUBLISHED','ARCHIVED')`),
  catalogKindCheck: check('curriculum_versions_catalog_kind_check', sql`${t.catalogKind} in ('NORMAL','COMPENSATORY')`),
}));

/** دروسِ هر نسخهٔ برنامه (ارتقای syllabus_courses) */
export const curriculum_courses = pgTable('curriculum_courses', {
  id: serial('id').primaryKey(),
  curriculumVersionId: integer('curriculumVersionId').notNull().references(() => curriculum_versions.id),
  courseId: integer('courseId').notNull().references(() => courses.id),
  roleType: varchar('roleType', { length: 20 }).notNull().default('CORE'), // CORE|MAJOR|ELECTIVE|GENERAL|THESIS|INTERNSHIP|WORKSHOP
  units: numeric('units', { precision: 3, scale: 1 }),                   // NULL = همان courses.units
  theoryUnits: numeric('theoryUnits', { precision: 3, scale: 1 }),
  practicalUnits: numeric('practicalUnits', { precision: 3, scale: 1 }),
  isRequired: integer('isRequired').default(1),
  isElective: integer('isElective').default(0),
  isGraduationRequired: integer('isGraduationRequired').default(0),     // شرط الزامی فارغ‌التحصیلی
  recommendedSemester: integer('recommendedSemester'),                   // ۱..۸ + ۹=تابستان (NULL = آزاد/نامشخص)
  minGrade: numeric('minGrade', { precision: 4, scale: 2 }),             // کف قبولیِ خاص این درس در این نسخه
  /**
   * کد وضع نمرهٔ سما (از میز تطبیق GRADE_STATUS) که باید هنگام قبولی/مردودیِ
   * دانشجو در همین تخصیص درس ثبت شود — چون وضع نهایی به خودِ تعریف درس در
   * این کاتالوگ بستگی دارد، نه یک قاعدهٔ سراسری: مثلاً همین درس در یک کاتالوگ
   * می‌تواند «درس عادی - قبول» (کد ۱) باشد و در کاتالوگ دیگر (وقتی به‌عنوان
   * درس جبرانی/کمبود ارائه می‌شود) «جبرانی بدون احتساب در معدل - قبول»
   * (کد ۱۲)، با حد نصاب قبولی متفاوت (minGrade بالا). NULL = پیش‌فرض سیستم
   * (کد ۱ برای قبولی، کد ۲ برای مردودی).
   */
  passGradeStatusCode: varchar('passGradeStatusCode', { length: 10 }),
  failGradeStatusCode: varchar('failGradeStatusCode', { length: 10 }),
  autoCorequisiteAllowed: integer('autoCorequisiteAllowed').default(0),   // «هم‌نیاز خودکار ترم آخر» (آیین‌نامه)
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
}, (t) => ({
  uqCourse: unique('uq_curriculum_courses_version_course').on(t.curriculumVersionId, t.courseId),
  semIdx: index('curriculum_courses_semester_idx').on(t.curriculumVersionId, t.recommendedSemester),
  roleCheck: check('curriculum_courses_role_check', sql`${t.roleType} in ('CORE','MAJOR','SPECIALIZED','ELECTIVE','GENERAL','THESIS','INTERNSHIP','WORKSHOP','COMPENSATORY')`),
}));

/**
 * تخصیص صریحِ «درس ترم بالاتر» توسط مدیر گروه.
 *
 * قانون چارت در انتخاب واحد: دانشجو درسِ ترم جاری و ترم‌های پایین‌ترِ خودش را
 * می‌بیند؛ درسِ ترم‌های بالاتر فقط با تخصیصِ این جدول نمایان می‌شود (مثلاً
 * دانشجوی ترم ۵ که برای جبرانی باید درس ترم ۶ را بگیرد). درس حتماً باید عضو
 * چارتِ همان دانشجو باشد — تخصیص نمی‌تواند درسی از خارج چارت باز کند.
 */
export const student_course_grants = pgTable('student_course_grants', {
  id: serial('id').primaryKey(),
  studentId: integer('studentId').notNull().references(() => students.id, { onDelete: 'cascade' }),
  courseId: integer('courseId').notNull().references(() => courses.id, { onDelete: 'cascade' }),
  curriculumVersionId: integer('curriculumVersionId').references(() => curriculum_versions.id, { onDelete: 'set null' }),
  /** شمارهٔ ترمِ پیشنهادیِ همین درس در چارت (برای نمایش «چرا بالاتر است») */
  termOrdinal: integer('termOrdinal'),
  reason: text('reason'),
  grantedByStaffId: integer('grantedByStaffId').references(() => staff.id, { onDelete: 'set null' }),
  grantedByUserId: integer('grantedByUserId').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('createdAt').defaultNow(),
}, (t) => ({
  uqStudentCourse: unique('uq_student_course_grants_student_course').on(t.studentId, t.courseId),
  studentIdx: index('idx_scg_student').on(t.studentId),
  courseIdx: index('idx_scg_course').on(t.courseId),
}));

/**
 * چرخهٔ تأیید نسخهٔ برنامه — جدول append-only؛ هر گذارِ وضعیت دقیقاً یک ردیف.
 * (Audit دانشگاه: چه‌کسی، چه زمانی، از چه وضعیتی به کدام — با امضای الکترونیک اختیاری)
 */
export const curriculum_approvals = pgTable('curriculum_approvals', {
  id: serial('id').primaryKey(),
  curriculumVersionId: integer('curriculumVersionId').notNull().references(() => curriculum_versions.id),
  approvalType: varchar('approvalType', { length: 20 }).notNull(), // DRAFT_SUBMIT|HEAD_APPROVE|COUNCIL_APPROVE|REJECT|PUBLISH|ARCHIVE|CREATE_REVISION
  fromStatus: varchar('fromStatus', { length: 20 }),
  toStatus: varchar('toStatus', { length: 20 }).notNull(),          // CHECK در مهاجرت با مقادیر وضعیت
  approvedByStaffId: integer('approvedByStaffId').notNull().references(() => staff.id),
  approvedByUserId: integer('approvedByUserId').notNull().references(() => users.id),
  decisionNote: text('decisionNote'),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  approvedAt: timestamp('approvedAt').defaultNow(),
  signatureDocumentId: integer('signatureDocumentId').references(() => electronic_documents.id)
}, (t) => ({
  versionIdx: index('curriculum_approvals_version_idx').on(t.curriculumVersionId, t.approvedAt),
}));

/**
 * قالب برنامه‌ریزی ترم — پیش‌نویسِ قابل ویرایش (نه قرارداد فارغ‌التحصیلی).
 * هم دستی ساخته می‌شود و هم از «پیشنهاد کارنامهٔ فارغ‌التحصیل» پر می‌شود.
 * items = JSON آرایهٔ { courseId, semester, sourceTermCode?, note? }
 */
export const term_plan_templates = pgTable('term_plan_templates', {
  id: serial('id').primaryKey(),
  curriculumVersionId: integer('curriculumVersionId').notNull().references(() => curriculum_versions.id, { onDelete: 'cascade' }),
  majorId: integer('majorId').notNull().references(() => majors.id),
  degreeLevelId: integer('degreeLevelId').notNull().references(() => degree_level_configs.id),
  entryYearFrom: integer('entryYearFrom'),
  entryYearTo: integer('entryYearTo'),
  entryTermFrom: integer('entryTermFrom'), // 1=مهر،2=بهمن،3=تابستان؛ NULL=هر نیمسال
  entryTermTo: integer('entryTermTo'),
  title: varchar('title', { length: 150 }).notNull(),
  sourceType: varchar('sourceType', { length: 30 }).notNull().default('MANUAL'), // MANUAL | GRADUATE_TRANSCRIPT
  sourceStudentId: integer('sourceStudentId').references(() => students.id, { onDelete: 'set null' }),
  coveragePercent: numeric('coveragePercent', { precision: 5, scale: 2 }),
  items: text('items').notNull().default('[]'),
  createdByUserId: integer('createdByUserId').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('createdAt').notNull().defaultNow(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
}, (t) => ({
  versionIdx: index('term_plan_templates_version_idx').on(t.curriculumVersionId),
  majorIdx: index('term_plan_templates_major_idx').on(t.majorId),
}));

export const course_rules = pgTable('course_rules', {
  id: serial('id').primaryKey(),
  courseId: integer('courseId').notNull().references(() => courses.id),
  syllabusId: integer('syllabusId').references(() => curriculum_versions.id), // نام ستون حفظ شده (تصمیم D2) — مقیّدسازی قاعده به نسخهٔ برنامه
  ruleType: varchar('ruleType', { length: 20 }).notNull(), // PREREQ | COREQ | UNIT_BOUNDARY | EQUIV_OVERRIDE
  logicTree: text('logicTree').notNull(),
  customPassingGrade: numeric('customPassingGrade', { precision: 4, scale: 2 }),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

export const academic_terms = pgTable('academic_terms', {
  id: serial('id').primaryKey(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  termCode: varchar('termCode', { length: 10 }).notNull(),
  standardCode: varchar('standardCode', { length: 50 }),    // کد استاندارد وزارت علوم
  ministryCode: varchar('ministryCode', { length: 50 }),    // کد وزارت علوم
  title: varchar('title', { length: 100 }).notNull(),
  termType: varchar('termType', { length: 20 }).notNull().default('NORMAL'), // NORMAL | SUMMER | EQUIVALENCE | SPECIAL
  sortOrder: integer('sortOrder'), // رتبه ترتیبی زمانی دقیق (مثلاً ۱۴۰۱۵ قبل از ۱۴۰۲۱)
  academicYear: integer('academicYear'), // سال تحصیلی پایه (مثلاً ۱۴۰۱)
  isCurrent: integer('isCurrent').default(0),
  isSummer: integer('isSummer').default(0),
  isEnrollmentOpen: integer('isEnrollmentOpen').default(0),
  enrollmentStartDate: timestamp('enrollmentStartDate'),
  enrollmentEndDate: timestamp('enrollmentEndDate'),
  addDropStartDate: timestamp('addDropStartDate'), // شروع حذف و اضافه
  addDropEndDate: timestamp('addDropEndDate'),     // پایان حذف و اضافه
  startDate: timestamp('startDate'),
  endDate: timestamp('endDate'),
  // ── بازهٔ آموزشی (شروع/پایان کلاس‌ها) — جدا از شروع/پایان ترم ──
  // ثبت‌نام و شروع ترم ممکن است از تاریخی زودتر آغاز شود؛ کلاس‌ها از
  // classStartDate شروع و تا classEndDate ادامه می‌یابند. تولید جلسات
  // (class_sessions) بر پایهٔ همین بازه است (با fallback به startDate/endDate).
  classStartDate: timestamp('classStartDate'),
  classEndDate: timestamp('classEndDate'),
  gradeEntryDeadline: timestamp('gradeEntryDeadline'),
  midtermGradeEntryStart: timestamp('midtermGradeEntryStart'),
  midtermGradeEntryDeadline: timestamp('midtermGradeEntryDeadline'),
  // ── زمان‌بندی نیمسال از فایل سما (zamanbandi) ──
  singleDropStartDate: timestamp('singleDropStartDate'), // حذف تک‌درس از
  singleDropEndDate: timestamp('singleDropEndDate'),     // حذف تک‌درس تا
  examStartDate: timestamp('examStartDate'),             // امتحانات از
  examEndDate: timestamp('examEndDate'),                 // امتحانات تا
  preRegStartDate: timestamp('preRegStartDate'),         // تاریخ پیش (پیش‌ثبت‌نام) از
  preRegEndDate: timestamp('preRegEndDate'),             // تاریخ پیش (پیش‌ثبت‌نام) تا
  guestRegStartDate: timestamp('guestRegStartDate'),     // ثبت‌نام میهمانی (تابستان) از
  guestRegEndDate: timestamp('guestRegEndDate'),         // ثبت‌نام میهمانی (تابستان) تا
  appealWindowDays: integer('appealWindowDays').default(3),
  professorAppealSlaDays: integer('professorAppealSlaDays').default(5),
  // ── مهاجرت 0085: نسخه آیین‌نامه + تعداد هفته‌های آموزشی (NULL = آخرین نسخه / ۱۶) ──
  regulationVersionId: integer('regulationVersionId'),
  weeksCount: integer('weeksCount'),
  // ── درخواست اخذ درس بدون رعایت پیش‌نیاز/تداخل امتحانی (مهاجرت ۰۱۰۹) ──
  /** مهلت مدیر گروه برای تصمیم‌گیری (ساعت) — پیش‌فرض ۴۸ */
  bypassManagerHours: integer('bypassManagerHours').default(48),
  /** مهلت کارشناس آموزش رشته پس از ارجاع (ساعت) — پیش‌فرض ۱۲ */
  bypassExpertHours: integer('bypassExpertHours').default(12),
  /** چند ساعت مانده به پایان مهلت، یادآوری ارسال شود — پیش‌فرض ۱۰ */
  bypassReminderHours: integer('bypassReminderHours').default(10),
}, (t) => [
  unique('uq_terms_uni_code').on(t.universityId, t.termCode),
]);

/**
 * نیمسال‌های مالی — مجزا از ترم‌های تحصیلی برای تطبیق با سیستم‌های سنتی (سما).
 * کد ۵ رقمی (مثل ۱۴۰۱۱، ۱۴۰۲۱)، تاریخچه مضامین و اتصال به ترم تحصیلی مرجع.
 */
export const financial_terms = pgTable('financial_terms', {
  id: serial('id').primaryKey(),
  universityId: integer('universityId').notNull().references((): AnyPgColumn => universities.id),
  termCode: varchar('termCode', { length: 10 }).notNull(), // ۵ رقمی: ۱۴۰۱۱، ۱۴۰۲۱...
  title: varchar('title', { length: 100 }).notNull(),
  academicTermId: integer('academicTermId').references(() => academic_terms.id), // ترم تحصیلی مرجع
  startDate: timestamp('startDate').notNull(),
  endDate: timestamp('endDate').notNull(),
  isActive: integer('isActive').notNull().default(1),
  isCurrent: integer('isCurrent').default(0),
  sortOrder: integer('sortOrder'),
  note: text('note'),
  createdAt: timestamp('createdAt').defaultNow(),
  updatedAt: timestamp('updatedAt').defaultNow(),
}, (t) => [
  unique('uq_fin_terms_uni_code').on(t.universityId, t.termCode),
  index('idx_fin_terms_academic').on(t.academicTermId),
]);

export const classrooms = pgTable('classrooms', {
  id: serial('id').primaryKey(),
  name: varchar('name', { length: 100 }).notNull(),
  // ── کد کلاس (اختیاری) — همراهِ نام، کلاس را برای تفکیکِ کلاس‌های هم‌نام مشخص می‌کند (درخواست کاربر) ──
  code: varchar('code', { length: 30 }),
  capacity: integer('capacity').notNull(),
  roomType: varchar('roomType', { length: 30 }),
  /** آیا این کلاس «سالن امتحان» است؟ (۱ = بله، ۰ = خیر) */
  isExamHall: integer('isExamHall').notNull().default(0),
  /** ظرفیت امتحان کلاس؛ اگر خالی باشد از ظرفیت عادی کلاس استفاده می‌شود */
  examCapacity: integer('examCapacity'),
  buildingName: varchar('buildingName', { length: 100 }),
  // ── طبقه (Floor) — نمایش در پوستر سردر کلاسی (درخواست کاربر R-AA) ──
  floor: varchar('floor', { length: 20 }),
  rowsCount: integer('rowsCount'),
  colsCount: integer('colsCount'),
  // ── متعلق به کدام دانشکده است (زونینگ در برنامه‌ریزی درسی) ──
  facultyId: integer('facultyId').references(() => faculties.id),
  /**
   * گروهِ مسئولِ این اتاق (مهاجرت ۰۱۱۴) — ادغامِ تخصیص اتاق با تخصیصِ کلاس به
   * مدیرگروه. مدیرگروه از `departments.headStaffId` همان گروه خوانده می‌شود.
   * NULL = تخصیص صریح نشده؛ مسئولیت مثل قبل از سانس‌های اتاق استنتاج می‌شود.
   */
  departmentId: integer('departmentId').references(() => departments.id),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  // ── وضعیت فعال بودن کلاس — فقط کلاس‌های فعال در انتخاب‌گر سردر نمایش داده می‌شوند (R-AA) ──
  isActive: integer('isActive').notNull().default(1),
});

export const course_offerings = pgTable('course_offerings', {
  id: serial('id').primaryKey(),
  termId: integer('termId').notNull().references(() => academic_terms.id),
  courseId: integer('courseId').notNull().references(() => courses.id),
  professorId: integer('professorId').references(() => staff.id),
  groupNumber: integer('groupNumber').notNull().default(1),
  capacity: integer('capacity').notNull(),
  waitlistCapacity: integer('waitlistCapacity').default(0),
  enrolledCount: integer('enrolledCount').notNull().default(0),
  genderRestriction: varchar('genderRestriction', { length: 10 }),
  sharedScheduleGroupKey: varchar('sharedScheduleGroupKey', { length: 50 }),
  offeringType: varchar('offeringType', { length: 30 }).notNull().default('NORMAL'),
  customGradeDeadline: timestamp('customGradeDeadline'),
  customMidtermGradeDeadline: timestamp('customMidtermGradeDeadline'),
  isActive: integer('isActive').notNull().default(1),
  gradesHash: text('gradesHash'),
  gradesTemporaryAt: timestamp('gradesTemporaryAt'),
  gradesFinalizedAt: timestamp('gradesFinalizedAt'),
  targetDegreeLevelId: integer('targetDegreeLevelId'),   // مقطع هدف (NULL = همهٔ مقاطع)
  targetMajorId: integer('targetMajorId'),               // رشتهٔ هدف (NULL = همهٔ رشته‌ها)
  entryYearStart: integer('entryYearStart'),             // بازهٔ ورودی (NULL = بدون محدودیت)
  entryYearEnd: integer('entryYearEnd'),
  /** نیمسالِ ورودیِ مرزِ شروع (۱=مهر، ۲=بهمن، ۳=تابستان) — NULL = شروعِ سال (مهر) */
  entryTermStart: integer('entryTermStart'),
  /** نیمسالِ ورودیِ مرزِ پایان — NULL = پایانِ سال (تابستان) */
  entryTermEnd: integer('entryTermEnd'),
  // ── فاز تأمین/تخصیص درس‌های مشترک (موتور برنامه‌ریزی درسی) ──
  ownerDepartmentId: integer('ownerDepartmentId').references(() => departments.id), // گروه سازندهٔ کلاس
  isSharedService: integer('isSharedService').default(0),                            // 1 = استخر خدمات عمومی (فاز تأمین)
  equivalenceClusterId: integer('equivalenceClusterId').references(() => equivalence_clusters.id), // استخر ظرفیت مشترک
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  /** کارشناس آموزشِ «اصلیِ» همین کلاس — اولین نفرِ فهرستِ چندکارشناسه.
   *  NULL = تخصیص در سطح کلاس نشده؛ آن‌وقت از expert_scopes (نقش‌ها) پایین‌می‌آید.
   *  فهرستِ کامل در جدولِ واسطِ `course_offering_edu_experts` است (مهاجرت 0111)؛
   *  این ستون فقط برای مصرف‌کننده‌های تک‌مقداری و گزارش‌های قدیمی نگه داشته شده. */
  eduExpertUserId: integer('eduExpertUserId').references((): AnyPgColumn => users.id),
}, (t) => ({
  // H1: حداکثر یک ارائهٔ «فعال» برای هر (ترم+درس+گروه) — ارائهٔ غیرفعال‌شده
  // تاریخچه است و مانع ساخت ارائهٔ جدید نمی‌شود (مهاجرت 0103).
  uqTermCourseGroup: uniqueIndex('uq_course_offerings_term_course_group')
    .on(t.termId, t.courseId, t.groupNumber)
    .where(sql`"isActive" = 1`),
}));

/** ────────────────────────────────────────────────────────────────────────
 *  کارشناسان آموزشِ یک ارائه — رابطهٔ چند‌به‌چند (مهاجرت 0111).
 *
 *  چرا جدولِ واسط و نه ستونِ آرایه: یک کلاس می‌تواند بین دو یا چند کارشناس
 *  مشترک باشد (درسِ مشترکِ دو گروه، تقسیمِ کارِ کارشناسِ آموزش و دانشکده).
 *  با جدولِ واسط، «کلاس‌های یک کارشناس» یک ایندکس ساده است و حذفِ کاربر
 *  خودکار (ON DELETE CASCADE) پاک می‌شود.
 *  ──────────────────────────────────────────────────────────────────────── */
export const course_offering_edu_experts = pgTable('course_offering_edu_experts', {
  id: serial('id').primaryKey(),
  offeringId: integer('offeringId').notNull().references(() => course_offerings.id, { onDelete: 'cascade' }),
  userId: integer('userId').notNull().references(() => users.id, { onDelete: 'cascade' }),
  createdAt: timestamp('createdAt').notNull().defaultNow(),
}, (t) => ({
  uqOfferingUser: uniqueIndex('uq_co_edu_experts_offering_user').on(t.offeringId, t.userId),
  idxUser: index('idx_co_edu_experts_user').on(t.userId),
}));

/** ────────────────────────────────────────────────────────────────────────
 *  کارشناسان آموزشِ یک اتاق (کلاس فیزیکی) — مهاجرت ۰۱۱۲.
 *
 *  چرا اتاق و نه ارائه: کارشناس آموزش مسئولِ یک فضاست و ساعت‌به‌ساعت همان
 *  اتاق را می‌گردد؛ در ترمِ ۱۱۱، ۱۳۴۵ ارائه در ۴۹ اتاق برگزار می‌شوند. پس
 *  تخصیص در سطحِ اتاق ۲۷ برابر کم‌کارتر است و با تغییرِ برنامه خودکار
 *  به‌روز می‌ماند. تخصیصِ سطحِ درس (`course_offering_edu_experts`) به‌عنوان
 *  «استثنا» بالاتر از این می‌نشیند.
 *  ──────────────────────────────────────────────────────────────────────── */
export const classroom_edu_experts = pgTable('classroom_edu_experts', {
  id: serial('id').primaryKey(),
  classroomId: integer('classroomId').notNull().references(() => classrooms.id, { onDelete: 'cascade' }),
  userId: integer('userId').notNull().references(() => users.id, { onDelete: 'cascade' }),
  createdAt: timestamp('createdAt').notNull().defaultNow(),
}, (t) => ({
  uqRoomUser: uniqueIndex('uq_classroom_edu_experts_room_user').on(t.classroomId, t.userId),
  idxUser: index('idx_classroom_edu_experts_user').on(t.userId),
}));

/** ────────────────────────────────────────────────────────────────────────
 *  معادل‌سازی درس بین دو دانشگاه (کارنامهٔ فارغ‌التحصیلان دانشگاه مبدأ)
 *  جهت A→B است: A مبدأ (معمولاً AFAGH)، B مقصد (دانشگاه محلی).
 *  `decidedAt === NULL` یعنی پیشنهادِ ماشینی و در انتظار تأیید آدم.
 *  `rejected = 1` یعنی آدم صریحاً «نه» گفته — آن تصمیم هم ماندگار است تا
 *  ابزار هرگز دوباره همان پیشنهاد را نکند.
 *  ──────────────────────────────────────────────────────────────────────── */
export const course_equivalences = pgTable('course_equivalences', {
  id: serial('id').primaryKey(),
  universityIdA: integer('universityIdA').notNull().references(() => universities.id),
  courseIdA: integer('courseIdA').notNull().references(() => courses.id),
  universityIdB: integer('universityIdB').notNull().references(() => universities.id),
  courseIdB: integer('courseIdB').notNull().references(() => courses.id),
  /** CODE_EXACT | TITLE_EXACT | TITLE_WORD_CONTAINMENT | TITLE_FUZZY | MANUAL */
  matchMethod: varchar('matchMethod', { length: 30 }).notNull(),
  matchScore: numeric('matchScore', { precision: 5, scale: 4 }),
  confidence: numeric('confidence', { precision: 4, scale: 3 }),
  decidedBy: integer('decidedBy').references(() => users.id),
  decidedAt: timestamp('decidedAt', { withTimezone: true }),
  rejected: integer('rejected').notNull().default(0),
  decidedReason: varchar('decidedReason', { length: 200 }),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  pair: unique('uq_course_equivalences_pair').on(t.universityIdA, t.courseIdA, t.universityIdB, t.courseIdB),
  idxB: index('idx_course_equivalences_b').on(t.universityIdB, t.courseIdB),
  idxPending: index('idx_course_equivalences_pending').on(t.universityIdA, t.courseIdA),
}));

export const offering_professors = pgTable('offering_professors', {
  id: serial('id').primaryKey(),
  offeringId: integer('offeringId').notNull().references(() => course_offerings.id),
  staffId: integer('staffId').notNull().references(() => staff.id),
  role: varchar('role', { length: 50 }).notNull().default('MAIN_LECTURER'),
  sharePercentage: numeric('sharePercentage', { precision: 5, scale: 2 }).default('100.00'),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  /** تاریخ معرفی درس به استاد — برای تشخیص «درس دیرمعرفی‌شده» در بازهٔ ثبت نمره (ردیف‌های قدیمی NULL) */
  assignedAt: timestamp('assignedAt').defaultNow(),
});

/**
 * درخواست بازگشایی نمرات نهایی‌شده توسط استاد — تأیید ادمین/کارشناس.
 * چرخه: استاد (finalized، اشتباه) → درخواست PENDING با دلیل → بررسی‌کننده
 * APPROVED (بازگشایی به TEMPORARY + لاگ UNFINALIZE) یا REJECTED با توضیح.
 */
export const grade_unfinalize_requests = pgTable('grade_unfinalize_requests', {
  id: serial('id').primaryKey(),
  offeringId: integer('offeringId').notNull().references(() => course_offerings.id),
  requestedByUserId: integer('requestedByUserId').notNull().references(() => users.id),
  reason: text('reason').notNull(),
  status: varchar('status', { length: 20 }).notNull().default('PENDING'), // PENDING|REVIEWED|APPROVED|REJECTED
  reviewedByUserId: integer('reviewedByUserId').references(() => users.id),
  reviewNote: text('reviewNote'),
  createdAt: timestamp('createdAt').defaultNow(),
  reviewedAt: timestamp('reviewedAt'),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
}, (t) => ({
  offeringIdx: index('idx_unfinalize_offering').on(t.offeringId),
  statusIdx: index('idx_unfinalize_status').on(t.status),
}));

export const schedules = pgTable('schedules', {
  id: serial('id').primaryKey(),
  offeringId: integer('offeringId').notNull().references(() => course_offerings.id),
  scheduleType: varchar('scheduleType', { length: 20 }).notNull(),
  dayOfWeek: integer('dayOfWeek'),
  examDate: date('examDate'),
  startTime: time('startTime').notNull(),
  endTime: time('endTime').notNull(),
  roomId: integer('roomId').references(() => classrooms.id),
  /** الگوی هفتهٔ کلاس: EVERY=هر هفته، ODD=هفته‌های فرد، EVEN=هفته‌های زوج */
  weekPattern: varchar('weekPattern', { length: 10 }).default('EVERY'),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

export const professor_availabilities = pgTable('professor_availabilities', {
  id: serial('id').primaryKey(),
  staffId: integer('staffId').notNull().references(() => staff.id),
  termId: integer('termId').references(() => academic_terms.id),
  dayOfWeek: integer('dayOfWeek'),
  startTime: time('startTime'),
  endTime: time('endTime'),
  /** وضعیت پنل استاد: PREF (اولویت) / AVAIL (قابل حضور) — UNAVAIL یعنی ردیف ذخیره نمی‌شود */
  status: varchar('status', { length: 10 }).default('AVAIL'),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

// ═══════════════════════════════════════════════════════════════════════
// موتور برنامه‌ریزی درسی — تکهٔ دیتابیس (فاز تأمین/تخصیص، سهمیه و استخر شناور)
// ═══════════════════════════════════════════════════════════════════════

/** فازهای برنامه‌ریزی ترم: تأمین ← تخصیص ← بازبینی کارشناس ← منتشرشده */
export const term_scheduling_states = pgTable('term_scheduling_states', {
  id: serial('id').primaryKey(),
  termId: integer('termId').notNull().unique().references(() => academic_terms.id),
  phase: varchar('phase', { length: 20 }).notNull().default('SUPPLY'),
  supplyEndsAt: timestamp('supplyEndsAt'),
  allocationEndsAt: timestamp('allocationEndsAt'),
  reviewEndsAt: timestamp('reviewEndsAt'),
  publishedAt: timestamp('publishedAt'),
  publishedByStaffId: integer('publishedByStaffId').references(() => staff.id),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

/**
 * سهمیهٔ کلاس فیزیکی به تفکیک شیفت (صبح/عصر).
 * هر (سالن، شیفت) در هر ترم یک مالک دارد؛ با آزادسازی → استخر مشترک دانشکده.
 */
export const scheduling_room_grants = pgTable('scheduling_room_grants', {
  id: serial('id').primaryKey(),
  termId: integer('termId').notNull().references(() => academic_terms.id),
  classroomId: integer('classroomId').notNull().references(() => classrooms.id),
  shift: varchar('shift', { length: 10 }).notNull(), // MORNING | EVENING
  ownerDepartmentId: integer('ownerDepartmentId').notNull().references(() => departments.id),
  status: varchar('status', { length: 10 }).notNull().default('ALLOCATED'), // ALLOCATED | RELEASED
  releasedAt: timestamp('releasedAt'),
  releasedByStaffId: integer('releasedByStaffId').references(() => staff.id),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
}, (t) => ({ roomShiftUniq: unique('uq_scheduling_room_shift').on(t.termId, t.classroomId, t.shift) }));

/** اتصال «کلاس ساخته‌شده در فاز تأمین» به گروه‌های متقاضی در فاز تخصیص */
export const scheduling_allocations = pgTable('scheduling_allocations', {
  id: serial('id').primaryKey(),
  termId: integer('termId').notNull().references(() => academic_terms.id),
  offeringId: integer('offeringId').notNull().references(() => course_offerings.id),
  departmentId: integer('departmentId').notNull().references(() => departments.id),
  allocatedByStaffId: integer('allocatedByStaffId').references(() => staff.id),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  createdAt: timestamp('createdAt').defaultNow()
}, (t) => ({
  offerDeptUniq: unique('uq_scheduling_allocation').on(t.offeringId, t.departmentId),
  deptIdx: index('scheduling_allocations_dept_idx').on(t.termId, t.departmentId),
}));

export const cart_items = pgTable('cart_items', {
  id: serial('id').primaryKey(),
  studentId: integer('studentId').notNull().references(() => students.id),
  offeringId: integer('offeringId').notNull().references(() => course_offerings.id),
  createdAt: timestamp('createdAt').defaultNow(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  UNIQUE: text('UNIQUE')
}, (t) => [
  // سبد انتخاب واحد: یک ردیف برای هر (دانشجو، ارائه) — لازمهٔ ON CONFLICT در addToCartAction
  uniqueIndex('uq_cart_items_student_offering').on(t.studentId, t.offeringId),
]);

export const enrollments = pgTable('enrollments', {
  id: serial('id').primaryKey(),
  studentId: integer('studentId').notNull().references(() => students.id),
  offeringId: integer('offeringId').notNull().references(() => course_offerings.id),
  status: varchar('status', { length: 30 }).notNull().default('REGISTERED'),
  waitlistPosition: integer('waitlistPosition'),
  workflowRequestId: integer('workflowRequestId'),
  hasEvaluated: integer('hasEvaluated').notNull().default(0),
  gradeValue: numeric('gradeValue', { precision: 4, scale: 2 }),
  gradeStatus: varchar('gradeStatus', { length: 20 }).notNull().default('PENDING'),
  isDirectedReading: integer('isDirectedReading').default(0),
  registeredAt: timestamp('registeredAt').defaultNow(),
  absenceMarkedAt: timestamp('absenceMarkedAt'),
  /** کد وضعیت نمرهٔ سما هنگام نهایی‌سازی (از curriculum_courses.passGradeStatusCode / failGradeStatusCode) */
  samaGradeStatusCode: varchar('samaGradeStatusCode', { length: 10 }),
  /** کد اصلی اولیه سما (هنگام واردات داده) — برای مقایسه بعدی با موتور آیین‌نامه حفظ می‌شود */
  originalSamaCode: varchar('originalSamaCode', { length: 10 }),
  /** مادهٔ ۷ (بند ۳/۱۶): پرچم «مشمول نمرهٔ صفر بهدلیل غیبت» — هنگام نهاییسازی اعمال میشود */
  absencePenalty: integer('absencePenalty').notNull().default(0),
  // ── ثبت‌نام توسط کارشناس آموزش (به‌جای دانشجو) + ردگیری ──
  // کی زده، آیا قیود آیین‌نامه (پیش‌نیاز/ظرفیت/سقف واحد) نادیده گرفته شد و چرا
  enrolledByUserId: integer('enrolledByUserId').references(() => users.id),
  enrollOverrideReason: text('enrollOverrideReason'),
  enrollOverride: integer('enrollOverride').notNull().default(0),
  /** ثبت بر اساس حکم شورا/کمیسیون (تداخل هفتگی/امتحانی) — متن حکم در enrollOverrideReason */
  councilRuling: integer('councilRuling').notNull().default(0),
  /** کدهای اخطار نادیده‌گرفته‌شده هنگام صدور مجوز (JSON array) — مشروطی/سنوات/مالی/… */
  overriddenRules: text('overriddenRules'),
  /** تأییدیهٔ دیجیتال دانشجو برای داشتن دو امتحان هم‌روز (شیفت‌های متفاوت) — فاز ۱۰ */
  hasAcceptedSameDayExam: integer('hasAcceptedSameDayExam').notNull().default(0),
  /** حذف اضطراری (پس از مهلت حذف و اضافه) — سند §۲۲۴۳ */
  emergencyWithdrawal: integer('emergencyWithdrawal').notNull().default(0),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  /** دانشگاهی که این نمره در آن گرفته شده — برای نمراتِ منتقل‌شده از دانشگاه مبدأ. NULL = همین دانشگاه. */
  sourceUniversityId: integer('sourceUniversityId').references((): AnyPgColumn => universities.id),
  /** ردیف enrollments مبدأ — کلید idempotency: هر نمرهٔ خارجی فقط یک‌بار قابل اعمال است. */
  sourceEnrollmentId: integer('sourceEnrollmentId').references((): AnyPgColumn => enrollments.id),
  // ── اجزای نمره (مهاجرت ۰۱۴۳) ──
  // هر جزء ستون مستقل خود را دارد تا ثبت میان‌ترم، پایان‌ترم را بازنویسی نکند.
  // gradeValue تنها مرجع «نمرهٔ نهایی» است و پس از هر ثبت جزء، از روی همین
  // ستون‌ها با calculateFinalScore بازمحاسبه و به‌صورت DRAFT ذخیره می‌شود.
  midtermScore: numeric('midtermScore', { precision: 4, scale: 2 }),
  finalExamScore: numeric('finalExamScore', { precision: 4, scale: 2 }),
  homeworkScore: numeric('homeworkScore', { precision: 4, scale: 2 }),
  participationScore: numeric('participationScore', { precision: 4, scale: 2 }),
  theoryProfScore: numeric('theoryProfScore', { precision: 4, scale: 2 }),
  labProfScore: numeric('labProfScore', { precision: 4, scale: 2 }),
  practicalScore: numeric('practicalScore', { precision: 4, scale: 2 }),
}, (t) => ({ uq: unique('uq_enrollments').on(t.studentId, t.offeringId) }));

/**
 * درخواست اخذ درس بدون رعایت پیش‌نیاز یا با تداخل امتحانی.
 *
 * گردش کار: PENDING_MANAGER → (مهلت مدیر) ESCALATED_EXPERT → (مهلت کارشناس) AUTO_REJECTED
 * مدیر گروه و کارشناس هر کدام زودتر تصمیم بگیرند پرونده بسته می‌شود؛ معاون آموزش
 * می‌تواند تصمیم را بازبینی کند (تأیید/رد/بازگرداندن).
 *
 * صندلی: هنگام ثبت درخواست `course_offerings.enrolledCount` یک واحد افزایش می‌یابد
 * (رزرو). تأیید = تبدیل همان رزرو به ثبت‌نام قطعی (بدون افزایش دوباره)؛
 * رد/انقضا = آزادسازی صندلی.
 */
/**
 * «پنجرهٔ بازبینی برگه» — بازکردن دستیِ مهلت برای دانشجوی خاص (موارد خاص).
 * طبق آیین‌نامهٔ آموزشی، استاد موظف به نگهداری برگه تا یک نیمسال است؛ درخواست
 * بازبینی از نیمسال‌های قدیمی‌تر فقط وقتی ممکن است که ادمین/کارشناس آموزش برای
 * آن دانشجو تا تاریخ مشخصی پنجره باز کرده باشد. لغو = حذف ردیف.
 */
export const review_window_grants = pgTable('review_window_grants', {
  id: serial('id').primaryKey(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  studentId: integer('studentId').notNull().references(() => students.id, { onDelete: 'cascade' }),
  /** تا این تاریخ دانشجو میتواند «درخواست بازبینی برگه» برای نیمسال‌های قدیمی بزند */
  validUntil: timestamp('validUntil').notNull(),
  note: text('note'),
  grantedByUserId: integer('grantedByUserId').references(() => users.id),
  createdAt: timestamp('createdAt').defaultNow(),
}, (t) => [
  index('idx_rwg_student').on(t.studentId),
]);

export const enroll_bypass_requests = pgTable('enroll_bypass_requests', {
  id: serial('id').primaryKey(),
  studentId: integer('studentId').notNull().references(() => students.id, { onDelete: 'cascade' }),
  offeringId: integer('offeringId').notNull().references(() => course_offerings.id, { onDelete: 'cascade' }),
  termId: integer('termId').notNull().references(() => academic_terms.id, { onDelete: 'cascade' }),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  /** PREREQ | EXAM_CONFLICT | HIGHER_TERM */
  kind: varchar('kind', { length: 20 }).notNull(),
  /** PENDING_MANAGER | ESCALATED_EXPERT | APPROVED | REJECTED | AUTO_REJECTED | CANCELLED */
  status: varchar('status', { length: 30 }).notNull().default('PENDING_MANAGER'),
  /** کد دلیل رد: LOW_GPA_PREV_TERM | GROUP_COUNCIL_DISAGREE | UNRESOLVABLE_EXAM_CONFLICT | OTHER | NO_RESPONSE */
  reasonCode: varchar('reasonCode', { length: 40 }),
  reasonText: text('reasonText'),
  /** MANAGER | EXPERT | VICE | SYSTEM */
  decidedRole: varchar('decidedRole', { length: 20 }),
  decidedByUserId: integer('decidedByUserId').references(() => users.id),
  decidedAt: timestamp('decidedAt'),
  managerDeadlineAt: timestamp('managerDeadlineAt').notNull(),
  expertDeadlineAt: timestamp('expertDeadlineAt'),
  escalatedAt: timestamp('escalatedAt'),
  managerReminderAt: timestamp('managerReminderAt'),
  expertReminderAt: timestamp('expertReminderAt'),
  studentWarnedAt: timestamp('studentWarnedAt'),
  /** ۱ = صندلی این درخواست رزرو شده است */
  seatReserved: integer('seatReserved').notNull().default(1),
  createdAt: timestamp('createdAt').defaultNow(),
  updatedAt: timestamp('updatedAt').defaultNow(),
}, (t) => [
  index('idx_bypass_student').on(t.studentId),
  index('idx_bypass_offering_status').on(t.offeringId, t.status),
  index('idx_bypass_status_deadline').on(t.status, t.managerDeadlineAt),
  index('idx_bypass_term').on(t.termId),
]);

/**
 * ثبتِ «بررسی/پذیرش» تداخل‌های واقعی برنامهٔ هفتگی (مهاجرت ۰۱۱۶).
 *
 * چرا جدول جدا؟ شمارشِ خامِ هم‌پوشانیِ اسلات‌ها در ۱۴۰۵۱ معادل ۷۱۶ مورد بود
 * ولی تداخلِ واقعی فقط ۶۹ تا — بقیه «کلاس ادغامی» بودند که قاعده‌اش در
 * `src/lib/professor-calendar-layout.ts` است. کارشناس آموزش باید بتواند
 * باقی‌مانده را یکی‌یکی بررسی و **پذیرش** کند تا هفتهٔ بعد دوباره به‌عنوان
 * خطای تازه بالا نیایند. اینجا فقط وضعیتِ بررسی ذخیره می‌شود؛ رفعِ واقعی
 * یا اصلاحِ `schedules` است یا تعیینِ `course_offerings.sharedScheduleGroupKey`.
 */
export const schedule_conflict_reviews = pgTable('schedule_conflict_reviews', {
  id: serial('id').primaryKey(),
  termId: integer('termId').notNull().references(() => academic_terms.id, { onDelete: 'cascade' }),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  /** PROFESSOR | ROOM */
  kind: varchar('kind', { length: 20 }).notNull(),
  /** staff.id برای PROFESSOR، classrooms.id برای ROOM */
  entityId: integer('entityId').notNull(),
  dayOfWeek: integer('dayOfWeek').notNull(),
  scheduleAId: integer('scheduleAId').notNull().references(() => schedules.id, { onDelete: 'cascade' }),
  scheduleBId: integer('scheduleBId').notNull().references(() => schedules.id, { onDelete: 'cascade' }),
  /** اثرانگشتِ پایدار: kind:entityId:day:min(scheduleId):max(scheduleId) */
  fingerprint: varchar('fingerprint', { length: 120 }).notNull(),
  /** REVIEWED (بررسی و پذیرفته شد) | RESOLVED (رفعِ واقعی ثبت شد) */
  status: varchar('status', { length: 20 }).notNull().default('REVIEWED'),
  /** کد دلیل: MERGED_OK | PROF_OK | ROOM_OK | WILL_FIX | OTHER */
  reasonCode: varchar('reasonCode', { length: 40 }),
  reasonText: text('reasonText'),
  reviewedByUserId: integer('reviewedByUserId').references(() => users.id),
  reviewedAt: timestamp('reviewedAt').defaultNow(),
  createdAt: timestamp('createdAt').defaultNow(),
  updatedAt: timestamp('updatedAt').defaultNow(),
}, (t) => [
  index('idx_sconflict_term').on(t.termId),
  index('idx_sconflict_entity').on(t.kind, t.entityId),
  uniqueIndex('uq_sconflict_term_fp').on(t.termId, t.fingerprint),
]);

export const grade_appeals = pgTable('grade_appeals', {
  id: serial('id').primaryKey(),
  enrollmentId: integer('enrollmentId').notNull().references(() => enrollments.id),
  studentMessage: text('studentMessage').notNull(),
  professorReply: text('professorReply'),
  oldGrade: numeric('oldGrade', { precision: 4, scale: 2 }),
  newGrade: numeric('newGrade', { precision: 4, scale: 2 }),
  status: varchar('status', { length: 20 }).default('OPEN'),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  createdAt: timestamp('createdAt').defaultNow()
});

/** تاریخچهٔ تغییرات نمره — هر تغییر یک ردیف (append-only audit trail) */
export const grade_change_log = pgTable('grade_change_log', {
  id: serial('id').primaryKey(),
  enrollmentId: integer('enrollmentId').notNull().references(() => enrollments.id),
  studentId: integer('studentId').notNull().references(() => students.id),
  offeringId: integer('offeringId').notNull().references(() => course_offerings.id),
  action: varchar('action', { length: 30 }).notNull(),  // DRAFT|TEMPORARY|FINALIZED|APPEAL|ADMIN_OVERRIDE
  oldGradeValue: varchar('oldGradeValue', { length: 20 }),
  newGradeValue: varchar('newGradeValue', { length: 20 }),
  oldGradeStatus: varchar('oldGradeStatus', { length: 20 }),
  newGradeStatus: varchar('newGradeStatus', { length: 20 }),
  oldSamaStatusCode: varchar('oldSamaStatusCode', { length: 10 }),
  newSamaStatusCode: varchar('newSamaStatusCode', { length: 10 }),
  reason: text('reason'),
  actorUserId: integer('actorUserId').references(() => users.id),
  actorRole: varchar('actorRole', { length: 30 }),  // PROFESSOR|ADMIN|GRADUATEAFFAIRS
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  createdAt: timestamp('createdAt').defaultNow(),
}, (t) => ({
  enrollmentIdx: index('idx_grade_change_log_enrollment').on(t.enrollmentId),
  studentIdx: index('idx_grade_change_log_student').on(t.studentId),
  createdIdx: index('idx_grade_change_log_created').on(t.createdAt),
}));

export const grade_submission_otps = pgTable('grade_submission_otps', {
  id: serial('id').primaryKey(),
  staffId: integer('staffId').notNull().references(() => staff.id),
  offeringId: integer('offeringId').notNull().references(() => course_offerings.id),
  otpHash: text('otpHash').notNull(),
  expiresAt: timestamp('expiresAt').notNull(),
  isUsed: integer('isUsed').default(0),
  attempts: integer('attempts').default(0),
  lockedAt: timestamp('lockedAt'),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  createdAt: timestamp('createdAt').defaultNow()
});

export const transcript_snapshots = pgTable('transcript_snapshots', {
  id: serial('id').primaryKey(),
  studentId: integer('studentId').notNull().references(() => students.id),
  termId: integer('termId').notNull().references(() => academic_terms.id),
  snapshotJson: text('snapshotJson').notNull(),
  snapshotHash: text('snapshotHash').notNull(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  createdAt: timestamp('createdAt').defaultNow(),
  UNIQUE: text('UNIQUE')
}, (t) => ({ uq: unique('uq_transcript_snapshots').on(t.studentId, t.termId) }));

export const evaluation_periods = pgTable('evaluation_periods', {
  id: serial('id').primaryKey(),
  termId: integer('termId').references(() => academic_terms.id),
  title: varchar('title', { length: 150 }).notNull(),
  startDate: timestamp('startDate').notNull(),
  endDate: timestamp('endDate').notNull(),
  isActive: integer('isActive').default(0),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

export const evaluation_forms = pgTable('evaluation_forms', {
  id: serial('id').primaryKey(),
  title: varchar('title', { length: 150 }).notNull(),
  targetType: varchar('targetType', { length: 50 }),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

export const evaluation_questions = pgTable('evaluation_questions', {
  id: serial('id').primaryKey(),
  formId: integer('formId').references(() => evaluation_forms.id),
  questionText: text('questionText').notNull(),
  questionType: varchar('questionType', { length: 20 }),
  weight: numeric('weight', { precision: 3, scale: 2 }).default('1.0'),
  orderIndex: integer('orderIndex'),
  axisLabel: varchar('axisLabel', { length: 60 })
});

export const question_options = pgTable('question_options', {
  id: serial('id').primaryKey(),
  questionId: integer('questionId').references(() => evaluation_questions.id),
  optionLabel: varchar('optionLabel', { length: 100 }).notNull(),
  scoreValue: numeric('scoreValue', { precision: 4, scale: 2 })
});

export const form_assignments = pgTable('form_assignments', {
  id: serial('id').primaryKey(),
  formId: integer('formId').notNull().references(() => evaluation_forms.id),
  departmentId: integer('departmentId').references(() => departments.id),
  courseType: varchar('courseType', { length: 50 }),
  practicalOnly: integer('practicalOnly')
});

export const evaluation_responses = pgTable('evaluation_responses', {
  id: serial('id').primaryKey(),
  periodId: integer('periodId').references(() => evaluation_periods.id),
  offeringId: integer('offeringId').references(() => course_offerings.id),
  questionId: integer('questionId').references(() => evaluation_questions.id),
  selectedOptionId: integer('selectedOptionId').references(() => question_options.id),
  textAnswer: text('textAnswer'),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  // منبع پاسخ (بخش B — ردیف ۹): STUDENT | VICE_EDU | DEP_HEAD
  source: varchar('source', { length: 20 }).notNull().default('STUDENT'),
  // هویت پاسخ‌دهنده فقط برای جلوگیری از پاسخ تکراری نگهداری می‌شود؛ هرگز نمایش داده نمی‌شود
  respondentUserId: integer('respondentUserId').references((): AnyPgColumn => users.id),
}, (t) => [
  // پاسخ یک‌بارهٔ هر پاسخ‌دهندهٔ غیردانشجو روی هر سؤال/ارائه/دوره
  unique('uq_eval_staff_response').on(t.periodId, t.offeringId, t.questionId, t.source, t.respondentUserId),
  index('idx_eval_resp_source').on(t.periodId, t.offeringId, t.source),
]);

export const integrations_config = pgTable('integrations_config', {
  id: serial('id').primaryKey(),
  serviceName: varchar('serviceName', { length: 100 }).notNull().unique(),
  baseUrl: varchar('baseUrl', { length: 255 }),
  authType: varchar('authType', { length: 30 }),
  authCredentials: text('authCredentials'),
  timeoutSeconds: integer('timeoutSeconds').default(10),
  isActive: integer('isActive').default(1)
});

export const step_api_actions = pgTable('step_api_actions', {
  id: serial('id').primaryKey(),
  stepId: integer('stepId').notNull().references(() => process_steps.id),
  integrationId: integer('integrationId').notNull().references(() => integrations_config.id),
  endpointPath: varchar('endpointPath', { length: 255 }).notNull(),
  httpMethod: varchar('httpMethod', { length: 10 }).notNull().default('POST'),
  payloadMapping: text('payloadMapping'),
  successCondition: text('successCondition'),
  fallbackAction: varchar('fallbackAction', { length: 50 }).default('MANUAL_REVIEW'),
  circuitBreakerThreshold: integer('circuitBreakerThreshold').default(3)
});

export const api_audit_logs = pgTable('api_audit_logs', {
  id: serial('id').primaryKey(),
  serviceName: varchar('serviceName', { length: 100 }).notNull(),
  requestId: integer('requestId').references(() => student_requests.id),
  stepId: integer('stepId').references(() => process_steps.id),
  requestUrl: varchar('requestUrl', { length: 500 }).notNull(),
  requestPayload: text('requestPayload'),
  responseStatus: integer('responseStatus'),
  responseBody: text('responseBody'),
  durationMs: integer('durationMs'),
  isSuccess: integer('isSuccess').default(1),
  executedAt: timestamp('executedAt').defaultNow()
});

export const process_definitions = pgTable('process_definitions', {
  id: serial('id').primaryKey(),
  code: varchar('code', { length: 50 }).notNull().unique(),
  title: varchar('title', { length: 150 }).notNull(),
  category: varchar('category', { length: 50 }).notNull().default('عمومی'),
  description: text('description'),
  formSchema: text('formSchema'), // Dynamic JSON schema of fields
  outputTemplate: varchar('outputTemplate', { length: 50 }),
  feeAmount: integer('feeAmount').default(0),
  isActive: integer('isActive').default(1),
  createdAt: timestamp('createdAt').defaultNow(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

export const process_steps = pgTable('process_steps', {
  id: serial('id').primaryKey(),
  processId: integer('processId').notNull().references(() => process_definitions.id),
  stepOrder: integer('stepOrder').notNull(),
  title: varchar('title', { length: 150 }).notNull(),
  stepType: varchar('stepType', { length: 30 }).notNull().default('USER'), // USER, AUTO_INTEGRATION, PARALLEL_GATEWAY
  roleCode: varchar('roleCode', { length: 50 }),
  assigneeStaffId: integer('assigneeStaffId').references(() => staff.id),
  slaHours: integer('slaHours').default(48), // Max duration allowed in hours
  timeoutAction: varchar('timeoutAction', { length: 30 }).default('ESCALATE'), // ESCALATE, AUTO_APPROVE, AUTO_REJECT, NOTIFY
  timeoutEscalateToRole: varchar('timeoutEscalateToRole', { length: 50 }),
  integrationId: integer('integrationId').references(() => integrations_config.id),
  apiConfig: text('apiConfig'),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  // پست سازمانیِ الزامیِ گام (بخش B — ردیف ۱۰): تهی = رفتار پیشین (نقش ثابت roleCode)
  requiredPostId: integer('requiredPostId').references((): AnyPgColumn => org_posts.id),
});

export const process_transitions = pgTable('process_transitions', {
  id: serial('id').primaryKey(),
  stepId: integer('stepId').notNull().references(() => process_steps.id),
  action: varchar('action', { length: 30 }).notNull(), // APPROVE, REJECT, RETURN_FOR_REVISION, ESCALATE
  toStepId: integer('toStepId').references(() => process_steps.id),
  isFinal: integer('isFinal').default(0)
});

// ── ماتریس سیاست درخواست (P0-01) — محدودیت/شرط ثبت درخواست به ازای دانشگاه+فرآیند ──
export const request_policies = pgTable('request_policies', {
  id: serial('id').primaryKey(),
  universityId: integer('universityId').notNull().references((): AnyPgColumn => universities.id),
  processId: integer('processId').notNull().references(() => process_definitions.id, { onDelete: 'cascade' }),
  // بازهٔ زمانی مجاز ثبت (تهی = بدون محدودیت)
  windowStartAt: timestamp('windowStartAt'),
  windowEndAt: timestamp('windowEndAt'),
  // سقف تعداد درخواست در هر ترم جاری
  maxCountPerTerm: integer('maxCountPerTerm'),
  // سقف واحد (برای فرآیندهای مرتبط با واحد/درس)
  maxUnits: integer('maxUnits'),
  // هزینهٔ ترم اول (ریال) — در صورت تعیین، جایگزین/مبنای هزینهٔ ترم اول می‌شود
  firstTermFee: integer('firstTermFee'),
  // حداکثر نیمسال مجاز برای ثبت این درخواست
  maxSemesters: integer('maxSemesters'),
  // حداکثر طول پیامک (کاراکتر)
  smsMaxLength: integer('smsMaxLength'),
  // جلوگیری از ثبت درخواست تکراریِ باز (در جریان) برای همان فرآیند
  preventDuplicateOpen: integer('preventDuplicateOpen').notNull().default(0),
  // وابستگی: کد فرآیندی که باید پیش‌تر تأیید نهایی شده باشد
  prereqProcessCode: varchar('prereqProcessCode', { length: 50 }),
  isActive: integer('isActive').notNull().default(1),
  updatedAt: timestamp('updatedAt').defaultNow(),
  createdAt: timestamp('createdAt').defaultNow(),
}, (t) => [
  unique('uq_request_policies_uni_proc').on(t.universityId, t.processId),
  index('idx_request_policies_uni').on(t.universityId),
  index('idx_request_policies_proc').on(t.processId),
]);

export const student_requests = pgTable('student_requests', {
  id: serial('id').primaryKey(),
  trackingCode: varchar('trackingCode', { length: 30 }).notNull().unique(),
  studentId: integer('studentId').notNull().references(() => students.id),
  processId: integer('processId').notNull().references(() => process_definitions.id),
  currentStepId: integer('currentStepId').references(() => process_steps.id),
  formData: text('formData'),
  status: varchar('status', { length: 30 }).notNull().default('SUBMITTED'), // DRAFT, SUBMITTED, IN_REVIEW, APPROVED, REJECTED, READY_TO_PRINT, CANCELLED
  autoCreated: integer('autoCreated').default(0),
  relatedEnrollmentId: integer('relatedEnrollmentId').references(() => enrollments.id),
  satisfactionScore: integer('satisfactionScore'), // 1 to 5 CSAT stars
  feedbackText: text('feedbackText'),
  digitalStampHash: varchar('digitalStampHash', { length: 64 }),
  certificateNumber: varchar('certificateNumber', { length: 50 }),
  issuedAt: timestamp('issuedAt'),
  createdAt: timestamp('createdAt').defaultNow(),
  updatedAt: timestamp('updatedAt').defaultNow(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  targetMajorId: integer('targetMajorId').references(() => majors.id),
  targetDegreeLevel: varchar('targetDegreeLevel', { length: 50 }),
  targetField: varchar('targetField', { length: 100 }),
  targetGroup: varchar('targetGroup', { length: 100 }),
  targetAcademicStatus: varchar('targetAcademicStatus', { length: 50 }),
});

// ── اعتراض به نمره (دانشجو → کارشناس آموزش) ──
// دانشجو در بازهٔ زمانی اعتراض (تنظیم GRADE_OBJECTION_DEADLINE) می‌تواند به
// نمرهٔ یک درسِ قطعی اعتراض کند؛ کارشناس بررسی و نتیجه را ثبت می‌کند.
export const grade_objections = pgTable('grade_objections', {
  id: serial('id').primaryKey(),
  studentId: integer('studentId').notNull().references(() => students.id),
  enrollmentId: integer('enrollmentId').notNull().references(() => enrollments.id),
  termId: integer('termId').references(() => academic_terms.id),
  courseCode: varchar('courseCode', { length: 30 }),
  courseTitle: varchar('courseTitle', { length: 200 }),
  gradeAtObjection: numeric('gradeAtObjection', { precision: 6, scale: 2 }),
  requestText: text('requestText').notNull(),
  status: varchar('status', { length: 20 }).notNull().default('PENDING'), // PENDING, REVIEWED, ACCEPTED, REJECTED
  reviewerId: integer('reviewerId').references(() => staff.id),
  reviewerNote: text('reviewerNote'),
  resolvedAt: timestamp('resolvedAt'),
  createdAt: timestamp('createdAt').defaultNow(),
  updatedAt: timestamp('updatedAt').defaultNow(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

export const request_step_logs = pgTable('request_step_logs', {
  id: serial('id').primaryKey(),
  requestId: integer('requestId').notNull().references(() => student_requests.id),
  stepId: integer('stepId').notNull().references(() => process_steps.id),
  assignedAt: timestamp('assignedAt').defaultNow(),
  firstViewedAt: timestamp('firstViewedAt'),
  completedAt: timestamp('completedAt'),
  actorStaffId: integer('actorStaffId').references(() => staff.id),
  actorRole: varchar('actorRole', { length: 50 }),
  action: varchar('action', { length: 30 }), // APPROVE, REJECT, RETURN_FOR_REVISION, ESCALATE, AUTO_TIMEOUT
  note: text('note'),
  durationMinutes: integer('durationMinutes'),
  slaStatus: varchar('slaStatus', { length: 30 }), // ON_TIME, WARNING, SLA_BREACHED, ESCALATED
  satisfactionScore: integer('satisfactionScore'),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

export const request_parallel_checkpoints = pgTable('request_parallel_checkpoints', {
  id: serial('id').primaryKey(),
  requestId: integer('requestId').notNull().references(() => student_requests.id),
  departmentCode: varchar('departmentCode', { length: 50 }).notNull(), // FINANCE, LIBRARY, WELFARE_FUND, LABORATORY, DORMITORY
  departmentTitle: varchar('departmentTitle', { length: 100 }).notNull(),
  isCleared: integer('isCleared').default(0),
  clearedByStaffId: integer('clearedByStaffId').references(() => staff.id),
  clearedAt: timestamp('clearedAt'),
  notes: text('notes')
});

export const term_financial_rules = pgTable('term_financial_rules', {
  id: serial('id').primaryKey(),
  termId: integer('termId').notNull().references(() => academic_terms.id),
  financialTermId: integer('financialTermId').references(() => financial_terms.id),
  degreeLevelId: integer('degreeLevelId').notNull().references(() => degree_level_configs.id),
  fixedTuition: numeric('fixedTuition', { precision: 12, scale: 0 }).notNull(),
  perUnitTuition: numeric('perUnitTuition', { precision: 12, scale: 0 }).default('0'),
  advancePaymentRequired: numeric('advancePaymentRequired', { precision: 12, scale: 0 }).notNull(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
}, (t) => [
  index('idx_term_fin_rules_fin_term').on(t.financialTermId),
]);

/**
 * قواعد شهریهٔ قابل تنظیم (بدون مقدار سخت‌کد) — موتور شهریه از اینجا می‌خواند.
 *
 * هر قاعده می‌تواند بر اساس سه کلید محدود شود:
 *   - مقطع (degreeLevelId): NULL = همهٔ مقاطع
 *   - نوع ترم (termType):   NORMAL / SUMMER / EQUIVALENCE — NULL = همه
 *   - نوع گذراندن درس (offeringType): NORMAL / TRANSFER / … — NULL = همه
 *
 * شهریهٔ ثابت (fixedTuition) یک‌بار به ازای «نوع ترم» و شهریهٔ متغیر
 * (perUnitTuition) به ازای هر واحد و بر اساس «نوع گذراندن درس» اعمال می‌شود؛
 * بنابراین معادل‌سازی می‌تواند نرخ ثابت و نرخ هر واحد کاملاً جداگانه داشته باشد.
 * هنگام انتخاب، خاص‌ترین قاعدهٔ منطبق (بر اساس تعداد کلیدهای غیرخالی) برنده است.
 */
export const tuition_fee_rules = pgTable('tuition_fee_rules', {
  id: serial('id').primaryKey(),
  degreeLevelId: integer('degreeLevelId').references(() => degree_level_configs.id), // NULL = همهٔ مقاطع
  termType: varchar('termType', { length: 20 }),        // NORMAL | SUMMER | EQUIVALENCE — NULL = همه
  offeringType: varchar('offeringType', { length: 30 }),// NORMAL | TRANSFER | … — NULL = همه
  fixedTuition: numeric('fixedTuition', { precision: 12, scale: 0 }).notNull().default('0'),
  perUnitTuition: numeric('perUnitTuition', { precision: 12, scale: 0 }).notNull().default('0'),
  effectiveFromYear: integer('effectiveFromYear'),      // NULL = بدون محدودیت ورودی
  isActive: integer('isActive').notNull().default(1),
  note: text('note'),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  updatedAt: timestamp('updatedAt').defaultNow()
});

/** ۹ نوع تراکنش مالی دقیق (سازگار با سما) */
export const TransactionType = {
  TUITION_FIXED: 'TUITION_FIXED',       // شهریه ثابت
  TUITION_VARIABLE: 'TUITION_VARIABLE', // شهریه متغیر
  PAYMENT: 'PAYMENT',                   // پرداختی/فیش
  DISCOUNT_FIXED: 'DISCOUNT_FIXED',     // تخفیف شهریه ثابت
  DISCOUNT_VARIABLE: 'DISCOUNT_VARIABLE', // تخفیف شهریه متغیر
  SUBJECT_ADDITIVE: 'SUBJECT_ADDITIVE',   // مبلغ موضوعی افزایشی
  SUBJECT_DEDUCTIVE: 'SUBJECT_DEDUCTIVE', // مبلغ موضوعی کاهشی
  SPONSORSHIP: 'SPONSORSHIP',           // مساعده/پوشش بنیاد
  LOAN: 'LOAN',                         // وام
} as const;

/**
 * کدهای دوره (studyingMode سما) + پرچم «شهریهپرداز» — ماتریس ۱ سند
 * docs/design/TUITION-APPLY-MATRIX-DESIGN-V1.md: کد دورهٔ معاف اقلام TUITION_*
 * نمیگیرد (مثال کاربر: «روزانه» در حالت عادی شهریه نمیدهد).
 * رکورد نبودن کد دوره یا تهی بودن studyingMode دانشجو = مشمول (fail-closed
 * به رفتار فعلی — هیچ تغییر مالی پنهانی رخ نمیدهد).
 */
export const course_modes = pgTable('course_modes', {
  id: serial('id').primaryKey(),
  code: varchar('code', { length: 20 }).notNull(),
  title: varchar('title', { length: 60 }).notNull(),
  appliesTuition: integer('appliesTuition').notNull().default(1), // ۱ = مشمول، ۰ = معاف
  note: text('note'),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
}, (t) => [
  unique('uq_course_modes_code_uni').on(t.code, t.universityId),
]);

export const student_ledger = pgTable('student_ledger', {
  id: serial('id').primaryKey(),
  studentId: integer('studentId').notNull().references(() => students.id),
  termId: integer('termId').references(() => academic_terms.id),
  financialTermId: integer('financialTermId').references(() => financial_terms.id),
  transactionType: varchar('transactionType', { length: 32 }).notNull(),
  amount: numeric('amount', { precision: 12, scale: 0 }).notNull(),
  description: text('description'),
  referenceId: integer('referenceId'),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  // ── فیلدهای قابل گزارش/فیلتر برای بخش مالی (مهاجرت ۰۱۱۹) ──
  // نوع واریز (نقدی/آنلاین/چک/کارت‌خوان/وام...). ردیف‌های منتقل‌شده از سیستم
  // قدیمی از متنِ description پر می‌شوند (scripts/backfill-deposit-type.sql).
  depositType: varchar('depositType', { length: 50 }),
  // تاریخ واریز واقعی. در مهاجرت از سیستم قدیمی منتقل نشده → NULL می‌ماند.
  depositDate: timestamp('depositDate'),
  // ── مستندسازت پرداختِ مهاجرت‌یافته از سیستم قدیمی (سما) ──
  // پر می‌شوند توسط scripts/backfill-legacy-payment-provenance.mjs (مهاجرت ۰۱۲۱).
  // کلید اتصال: referenceId = StdPays.stdpaysId.
  // نکتهٔ RLS: جدول از پیش RLS دارد (ستون studentId)؛ افزودن این ستون‌ها
  // هیچ تغییری در سیاست نمی‌دهد و سخت‌گیری fail-closed رعایت می‌شود.
  payerName: varchar('payerName', { length: 120 }),         // VW_StdPays.NAME (پرداخت‌کننده)
  payerNationalCode: varchar('payerNationalCode', { length: 12 }), // VW_StdPays.NationalCode
  receiptNo: varchar('receiptNo', { length: 40 }),          // StdPays.Fish_no (شماره فیش)
  voucherNo: varchar('voucherNo', { length: 80 }),          // StdPays.SanadNumber (شماره سند)
  payTypeCode: integer('payTypeCode'),                      // StdPays.pay_type (کد نوع پرداخت سما)
  accountNo: varchar('accountNo', { length: 30 }),          // StdPays.Acc_No (شماره حساب وصولی دانشگاه)
  cardNo: varchar('cardNo', { length: 30 }),               // استخراج‌شده از StdPays.Rem (شماره کارت پرداخت‌کننده)
  bankName: varchar('bankName', { length: 60 }),            // StdPays.BankName
  branchName: varchar('branchName', { length: 60 }),        // StdPays.BranchName
  recorderCode: integer('recorderCode'),                    // StdPays.userCode (ثبت‌کننده)
  recorderName: varchar('recorderName', { length: 120 }),   // Users.FullName
  legacyRem: text('legacyRem'),                              // StdPays.Rem (یادداشت آزاد اصل — شامل کارت/بانک/حساب)
  createdAt: timestamp('createdAt').defaultNow()
}, (t) => [
  index('idx_student_ledger_fin_term').on(t.financialTermId),
  // فیلترِ گزارشِ تفکیک وصولی بر اساس نوع واریز (مهاجرت ۰۱۱۹).
  index('idx_student_ledger_deposit_type').on(t.depositType),
  /* هر گزارش/صفحه‌ای که «بدهی یک دانشجو» یا «گردش حساب» را می‌خواند با
     studentId فیلتر می‌کند؛ بدون این ایندکس هر چنین کوئری‌ای اسکن کامل
     ۳۴۳ هزار ردیف بود (باگ ۵۰۴ کارت دانشجویی — ۱۸ اکتبر ۲۰۲۶). */
  index('idx_student_ledger_student').on(t.studentId),
  // ۱۵ نوع معتبر — همراستا با 0073_ledger_types (منبع حقیقت: ledger-balance.ts)
  // ۱۷ نوع معتبر — همراستا با 0075_tuition_adjust (منبع حقیقت: ledger-balance.ts)
  // ۲۰ نوع معتبر — همراستا با 0137_ledger_bates_breakdown (منبع حقیقت: ledger-balance.ts)
  check('ck_student_ledger_txn_type', sql`"transactionType" IN ('TUITION_FIXED','TUITION_VARIABLE','PAYMENT','POS_PAYMENT','DISCOUNT_FIXED','DISCOUNT_VARIABLE','SUBJECT_ADDITIVE','SUBJECT_DEDUCTIVE','SPONSORSHIP','LOAN','TUITION_CHARGE','CHARGE','CREDIT','POS_REFUND','TUITION_BATES','TUITION_ADJUST_DEC','TUITION_ADJUST_INC','TUITION_BATES_FIXED','TUITION_BATES_VARIABLE','TUITION_BATES_AMOUNT')`),
  // 🔒 شارژ شهریهٔ هر ترم یکتاست (بک‌استاپِ chargeTermTuition اتمیک): جزئی روی
  // TUITION_CHARGE تا برگشتی‌ها (همان transactionType با referenceId) نشکنند.
  uniqueIndex('uq_student_ledger_tuition_charge').on(t.studentId, t.termId, t.transactionType).where(sql`"transactionType" = 'TUITION_CHARGE'`),
]);

export const financial_clearances = pgTable('financial_clearances', {
  id: serial('id').primaryKey(),
  studentId: integer('studentId').notNull().references(() => students.id),
  termId: integer('termId').notNull().references(() => academic_terms.id),
  isCleared: integer('isCleared').default(0),
  clearedAt: timestamp('clearedAt'),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  UNIQUE: text('UNIQUE')
}, (t) => ({ uq: unique('uq_financial_clearances').on(t.studentId, t.termId) }));

export const exam_halls = pgTable('exam_halls', {
  id: serial('id').primaryKey(),
  name: varchar('name', { length: 100 }).notNull(),
  totalCapacity: integer('totalCapacity').notNull(),
  rowsCount: integer('rowsCount'),
  colsCount: integer('colsCount'),
  buildingName: varchar('buildingName', { length: 100 }),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

export const exam_sessions = pgTable('exam_sessions', {
  id: serial('id').primaryKey(),
  termId: integer('termId').notNull().references(() => academic_terms.id),
  examDate: varchar('examDate', { length: 10 }).notNull(),
  startTime: varchar('startTime', { length: 5 }).notNull(),
  endTime: varchar('endTime', { length: 5 }).notNull(),
  UNIQUE: text('UNIQUE'),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
}, (t) => ({ uq: unique('uq_exam_sessions').on(t.termId, t.examDate, t.startTime) }));

/** زون‌بندی تقویم امتحانات هر ترم (فاز ۹): ارشد = کل ۳ هفته؛ عمومی = هفتهٔ اول؛ تخصصی = هفتهٔ ۲–۳ */
export const exam_calendar_configs = pgTable('exam_calendar_configs', {
  id: serial('id').primaryKey(),
  termId: integer('termId').notNull().references(() => academic_terms.id),
  globalStart: varchar('globalStart', { length: 10 }).notNull(),
  globalEnd: varchar('globalEnd', { length: 10 }).notNull(),
  generalStart: varchar('generalStart', { length: 10 }).notNull(),
  generalEnd: varchar('generalEnd', { length: 10 }).notNull(),
  specializedStart: varchar('specializedStart', { length: 10 }).notNull(),
  specializedEnd: varchar('specializedEnd', { length: 10 }).notNull(),
  updatedByUserId: integer('updatedByUserId').references(() => users.id),
  updatedAt: timestamp('updatedAt').defaultNow(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
}, (t) => ({ uq: unique('uq_exam_calendar_configs_term').on(t.termId) }));

export const seat_allocations = pgTable('seat_allocations', {
  id: serial('id').primaryKey(),
  enrollmentId: integer('enrollmentId').notNull().references(() => enrollments.id),
  sessionId: integer('sessionId').notNull().references(() => exam_sessions.id),
  hallId: integer('hallId').notNull().references(() => exam_halls.id),
  seatNumber: integer('seatNumber').notNull(),
  blockKey: varchar('blockKey', { length: 120 }),
  UNIQUE: text('UNIQUE'),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
}, (t) => ({ uq: unique('uq_seat_allocations').on(t.sessionId, t.hallId, t.seatNumber) }));

export const invigilators = pgTable('invigilators', {
  id: serial('id').primaryKey(),
  staffId: integer('staffId').notNull().references(() => staff.id),
  sessionId: integer('sessionId').notNull().references(() => exam_sessions.id),
  hallId: integer('hallId').notNull().references(() => exam_halls.id),
  role: varchar('role', { length: 50 }).default('PROCTOR'),
  attendanceStatus: varchar('attendanceStatus', { length: 20 }).default('PENDING'),
  hoursWorked: numeric('hoursWorked', { precision: 4, scale: 2 }).default('2.0'),
  calculatedPayment: numeric('calculatedPayment', { precision: 12, scale: 0 }).default('0'),
  paymentStatus: varchar('paymentStatus', { length: 20 }).default('UNPAID'),
  paidAt: timestamp('paidAt'),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

export const exam_remuneration_rates = pgTable('exam_remuneration_rates', {
  id: serial('id').primaryKey(),
  role: varchar('role', { length: 50 }).notNull(),
  roleTitle: varchar('roleTitle', { length: 100 }).notNull(),
  ratePerHour: numeric('ratePerHour', { precision: 12, scale: 0 }).notNull(),
  effectiveYear: integer('effectiveYear').default(1405),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

export const professor_exam_attendance = pgTable('professor_exam_attendance', {
  id: serial('id').primaryKey(),
  offeringId: integer('offeringId').references(() => course_offerings.id),
  sessionId: integer('sessionId').references(() => exam_sessions.id),
  staffId: integer('staffId').references(() => staff.id),
  attendanceStatus: varchar('attendanceStatus', { length: 30 }).default('PENDING'),
  penaltyApplied: integer('penaltyApplied').default(0),
  penaltyAmount: numeric('penaltyAmount', { precision: 12, scale: 0 }).default('0'),
  notes: text('notes'),
  recordedAt: timestamp('recordedAt').defaultNow(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

export const exam_minutes = pgTable('exam_minutes', {
  id: serial('id').primaryKey(),
  sessionId: integer('sessionId').notNull().references(() => exam_sessions.id),
  hallId: integer('hallId').notNull().references(() => exam_halls.id),
  totalStudentsExpected: integer('totalStudentsExpected').default(0),
  totalStudentsPresent: integer('totalStudentsPresent').default(0),
  totalStudentsAbsent: integer('totalStudentsAbsent').default(0),
  cheatingIncidentsCount: integer('cheatingIncidentsCount').default(0),
  supervisorStaffId: integer('supervisorStaffId').references(() => staff.id),
  isSignedAndFinalized: integer('isSignedAndFinalized').default(0),
  signedAt: timestamp('signedAt'),
  notes: text('notes'),
  summaryHash: varchar('summaryHash', { length: 255 }),
  /** لحظهٔ تحویل برگه‌های این سالن به مخزن — دقیقاً یک‌بار (گلوله همان لوله) */
  vaultReceivedAt: timestamp('vaultReceivedAt'),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

export const teaching_rates = pgTable('teaching_rates', {
  id: serial('id').primaryKey(),
  academicRank: varchar('academicRank', { length: 50 }),
  degree: varchar('degree', { length: 50 }),
  baseRatePerUnit: numeric('baseRatePerUnit', { precision: 12, scale: 0 }).notNull(),
  effectiveYear: integer('effectiveYear'),
  // ── مهاجرت 0090: بُعد پایه (NULL = همهٔ پایه‌ها؛ مربی پایه ۱ ≠ پایه ۲)
  academicBase: varchar('academicBase', { length: 20 }),
  versionId: integer('versionId'), // نسخه آیین‌نامه (مهاجرت 0085؛ NULL = همه نسخه‌ها)
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

/**
 * نرخ ساعتی حق‌التدریس هر ترم — مهاجرت 0154.
 *
 * سیاست مالی: مبلغ حق‌التدریس بر مبنای «ساعت واقعی تدریس × نرخ ساعتی» است و
 * نرخ هر ترم مستقل تعریف می‌شود؛ فقط بر اساس رتبه + پایه (بدون بُعد مدرک).
 * جدول سالانهٔ teaching_rates فقط پیش‌فرض است (نرخ ساعتی آن = baseRatePerUnit ÷ ۱۶).
 *
 * اولویت در موتور (rate-match.ts):
 *   ۱) سطر staffId-دار همین ترم  ۲) سطر رتبه+پایه همین ترم  ۳) پیش‌فرض سالانه
 */
export const teaching_term_rates = pgTable('teaching_term_rates', {
  id: serial('id').primaryKey(),
  termId: integer('termId').notNull().references(() => academic_terms.id),
  /** NULL = نرخ بر اساس رتبه/پایه برای همهٔ اساتید؛ مقدار دار = override همان استاد */
  staffId: integer('staffId').references(() => staff.id),
  academicRank: varchar('academicRank', { length: 50 }),
  academicBase: varchar('academicBase', { length: 20 }),
  hourlyRate: numeric('hourlyRate', { precision: 12, scale: 0 }).notNull(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  updatedAt: timestamp('updatedAt').defaultNow(),
}, (t) => [
  index('idx_teaching_term_rates_term').on(t.termId),
]);

/**
 * مشخصات ترمی استاد (مهاجرت 0155) — رتبه/پایه هر نیمسال.
 *
 * رتبه و پایهٔ استاد ممکن است در هر ترم عوض شود؛ برای هر ترم می‌توان مشخصات
 * ترمی را ثبت کرد. اگر برای استادی در ترم سطری ثبت نشده باشد، موتور از
 * پروندهٔ استاد (staff) می‌خواند.
 *
 * اولویت مقطع/پایهٔ مؤثر در موتور:
 *   ۱) professor_term_profiles  ۲) اسنپ‌شات قرارداد ترم  ۳) پروندهٔ استاد
 */
export const professor_term_profiles = pgTable('professor_term_profiles', {
  id: serial('id').primaryKey(),
  termId: integer('termId').notNull().references(() => academic_terms.id),
  staffId: integer('staffId').notNull().references(() => staff.id),
  academicRank: varchar('academicRank', { length: 50 }),
  academicBase: varchar('academicBase', { length: 20 }),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  updatedAt: timestamp('updatedAt').defaultNow(),
}, (t) => [
  index('idx_professor_term_profiles_term').on(t.termId),
]);

export const teaching_coefficients = pgTable('teaching_coefficients', {
  id: serial('id').primaryKey(),
  ruleName: varchar('ruleName', { length: 100 }).notNull(),
  multiplier: numeric('multiplier', { precision: 3, scale: 2 }).notNull(),
  versionId: integer('versionId'), // نسخه آیین‌نامه (مهاجرت 0085)
  // ── مهاجرت 0086: کلاس پرجمعیت پلکانی — آستانه، گام، افزایش هر پله، سقف واحد ──
  minStudents: integer('minStudents'),       // NULL = آستانه سراسری PAYROLL_CROWDED_THRESHOLD
  stepSize: integer('stepSize'),             // هر چند نفر = یک پله (NULL = PAYROLL_CROWDED_STEP)
  stepIncrement: numeric('stepIncrement', { precision: 6, scale: 4 }), // افزایش ضریب هر پله (NULL = PAYROLL_CROWDED_STEP_UP)
  capUnits: numeric('capUnits', { precision: 6, scale: 2 }),           // سقف واحد مشمول این ضریب
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

export const payroll_calculation_rules = pgTable('payroll_calculation_rules', {
  id: serial('id').primaryKey(),
  offeringType: varchar('offeringType', { length: 50 }),
  professorRole: varchar('professorRole', { length: 50 }),
  academicRank: varchar('academicRank', { length: 50 }),
  // ── مهاجرت 0092: عبارت یکپارچه + ابعاد گروه/نوع/تکرار (جای ۳ ستون قدیمی) ──
  expression: text('expression'),                 // عبارت ریاضی با N/A/W/U/C/R/K/F/H (خروجی: ریال)
  departmentId: integer('departmentId'),          // گروه آموزشی (NULL = همه)
  courseType: varchar('courseType', { length: 50 }), // نوع دقیق درس (NULL = همه)
  repeatNumber: integer('repeatNumber'),          // دفعهٔ Nام تدریس (NULL = همه)
  flatBase: numeric('flatBase', { precision: 12, scale: 0 }), // مبلغ مبنا برای F (NULL = ۰)
  title: varchar('title', { length: 150 }),
  isActive: integer('isActive').default(1),
  versionId: integer('versionId'), // نسخه آیین‌نامه (مهاجرت 0085؛ NULL = همه نسخه‌ها)
  // ── مهاجرت 0086: ابعاد فرمول (مقطع، تکرار، دوری، پنجره‌ها) ──
  degreeLevelId: integer('degreeLevelId'),            // NULL = همه مقاطع
  repeatPolicy: varchar('repeatPolicy', { length: 20 }).default('ALLOW'), // ALLOW | FIRST_ONLY | HALF_AFTER
  distanceScope: varchar('distanceScope', { length: 20 }).default('ALL'), // ALL | PRESENT_ONLY | VIRTUAL_ONLY
  repeatCourseWindow: integer('repeatCourseWindow'),  // پنجره تکرار همان درس (تعداد ترم)
  termCountWindow: integer('termCountWindow'),        // پنجره شمارش تکرار (تعداد ترم)
  excludeTerms: text('excludeTerms'),                 // کد ترم‌های مستثنی (CSV)
  // ── مهاجرت 0089: بُعد وضعیت کلاس (ANY | WITH_CLASS | NO_CLASS) ──
  classMode: varchar('classMode', { length: 20 }).notNull().default('ANY'),
  // ── مهاجرت 0091: بازه دانشجو + فرمول ساعتی (الگوریتم یکپارچه؛ NULL = بدون قید) ──
  minStudents: integer('minStudents'),            // کف بازه (NULL = بدون کف)
  maxStudents: integer('maxStudents'),            // سقف بازه (NULL = بی‌نهایت)
  perStudentHours: numeric('perStudentHours', { precision: 5, scale: 2 }), // ساعت به‌ازای هر دانشجو (NULL = فرمول عادی)
  updatedAt: timestamp('updatedAt').defaultNow(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

export const professor_term_contracts = pgTable('professor_term_contracts', {
  id: serial('id').primaryKey(),
  staffId: integer('staffId').notNull().references(() => staff.id),
  termId: integer('termId').notNull().references(() => academic_terms.id),
  contractType: varchar('contractType', { length: 50 }),
  baseDutyUnits: numeric('baseDutyUnits', { precision: 4, scale: 2 }).default('0'),
  taxRate: numeric('taxRate', { precision: 4, scale: 2 }),
  // ── مهاجرت 0056: اسنپ‌شات ترمی — هنگام ساخت قرارداد از staff مهر می‌شود؛
  // NULL = ردیف قدیمی ← موتور مقدار زنده می‌خواند (بدون backfill) ──
  rankSnapshot: varchar('rankSnapshot', { length: 50 }),
  baseSnapshot: varchar('baseSnapshot', { length: 20 }),
  rateSnapshot: numeric('rateSnapshot', { precision: 12, scale: 0 }),
  // ── مهاجرت 0087: مبنای حکم (مجموع حقوق مرتبه+پایه+فوق‌العاده) برای حالت نرخ ۱/N ──
  salaryBase: integer('salaryBase'),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

export const payroll_statements = pgTable('payroll_statements', {
  id: serial('id').primaryKey(),
  contractId: integer('contractId').notNull().references(() => professor_term_contracts.id),
  totalEquivalentUnits: numeric('totalEquivalentUnits', { precision: 6, scale: 2 }),
  payableUnits: numeric('payableUnits', { precision: 6, scale: 2 }),
  grossAmount: numeric('grossAmount', { precision: 12, scale: 0 }),
  deductions: numeric('deductions', { precision: 12, scale: 0 }),
  netAmount: numeric('netAmount', { precision: 12, scale: 0 }),
  status: varchar('status', { length: 20 }).default('DRAFT'),
  detailJson: text('detailJson'),
  midtermPaidAmount: numeric('midtermPaidAmount', { precision: 12, scale: 0 }).default('0'),
  midtermPaidAt: timestamp('midtermPaidAt'),
  finalPaidAmount: numeric('finalPaidAmount', { precision: 12, scale: 0 }).default('0'),
  finalPaidAt: timestamp('finalPaidAt'),
  computedAt: timestamp('computedAt').defaultNow(),
  // ── مهاجرت 0056: اسنپ‌شات ترمی — هنگام compute مهر می‌شود؛ NULL = ردیف قدیمی ──
  rankSnapshot: varchar('rankSnapshot', { length: 50 }),
  baseSnapshot: varchar('baseSnapshot', { length: 20 }),
  rateSnapshot: numeric('rateSnapshot', { precision: 12, scale: 0 }),
  // ── مهاجرت 0087: اقلام تکمیلی + ابلاغیه ──
  activityPay: integer('activityPay').notNull().default(0),
  allowancePay: integer('allowancePay').notNull().default(0),
  examPay: integer('examPay').notNull().default(0),
  cashExtraPay: integer('cashExtraPay').notNull().default(0),
  decreeId: integer('decreeId'),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
}, (t) => [
  // 🔒 وضعیت فیش فقط از ماشین حالت زنجیرهٔ تأیید (NULL قدیمی مجاز می‌ماند).
  check('ck_payroll_statements_status', sql`"status" IN ('DRAFT','MID_TERM_PAID','DEPT_HEAD_APPROVED','DEAN_APPROVED','FINAL_SETTLED','REJECTED')`),
]);

export const class_sessions = pgTable('class_sessions', {
  id: serial('id').primaryKey(),
  offeringId: integer('offeringId').notNull().references(() => course_offerings.id),
  sessionDate: varchar('sessionDate', { length: 10 }).notNull(),
  startTime: varchar('startTime', { length: 5 }).notNull(),
  endTime: varchar('endTime', { length: 5 }).notNull(),
  status: varchar('status', { length: 20 }).notNull().default('SCHEDULED'),
  isMakeUpSession: integer('isMakeUpSession').default(0),
  replacedSessionId: integer('replacedSessionId').references((): AnyPgColumn => class_sessions.id),
  sessionNo: integer('sessionNo'),
  // ── کارتابل واقعی کلاس جبرانی (مهاجرت ۰۰۶۰) ──
  roomId: integer('roomId').references(() => classrooms.id),
  topic: varchar('topic', { length: 300 }),
  absenceReason: text('absenceReason'),
  rejectionReason: text('rejectionReason'),
  // ── پرچم‌ها و مهرهای زمانی جلسه (مهاجرت ۰۱۰۱) ──
  /** تعطیل: جلسه به‌خاطر تعطیلی برگزار نشد (جدا از غیبت استاد) */
  isHoliday: integer('isHoliday').notNull().default(0),
  /** فوق‌برنامه: جلسهٔ اضافه بیرون از جلسات استاندارد ترم */
  isExtraSession: integer('isExtraSession').notNull().default(0),
  /** فعال: جلسهٔ لغوشده/منقضی در فهرست عملیاتی نیاید */
  isActive: integer('isActive').notNull().default(1),
  createdAt: timestamp('createdAt').defaultNow(),
  /** آخرین باری که استاد این جلسه را در کارتابل خود دیده است */
  professorViewedAt: timestamp('professorViewedAt'),
  updatedAt: timestamp('updatedAt').defaultNow(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

export const student_class_attendance = pgTable('student_class_attendance', {
  id: serial('id').primaryKey(),
  sessionId: integer('sessionId').notNull().references(() => class_sessions.id),
  enrollmentId: integer('enrollmentId').notNull().references(() => enrollments.id),
  status: varchar('status', { length: 10 }).notNull(),
  /** فقط برای وضعیت LATE: مدت تأخیر به دقیقه (۱..۶۰) */
  lateMinutes: integer('lateMinutes'),
  UNIQUE: text('UNIQUE'),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

export const professor_class_attendance = pgTable('professor_class_attendance', {
  id: serial('id').primaryKey(),
  sessionId: integer('sessionId').notNull().references(() => class_sessions.id),
  staffId: integer('staffId').notNull().references(() => staff.id),
  verificationMethod: varchar('verificationMethod', { length: 30 }).notNull(),
  recordedIpAddress: varchar('recordedIpAddress', { length: 50 }),
  deviceUserAgent: text('deviceUserAgent'),
  status: varchar('status', { length: 20 }).notNull().default('VALID'),
  recordedAt: timestamp('recordedAt').defaultNow(),
  /** یادداشت تأیید دستی توسط کارشناس آموزش */
  note: varchar('note', { length: 300 }),
  /** کارشناسی که حضور را دستی تأیید کرده (ممیزی) */
  confirmedByStaffId: integer('confirmedByStaffId').references(() => staff.id),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

/**
 * حضور مراقب/استاد در جلسهٔ امتحان — جدا از حضور دانشجویان.
 * به‌ازای هر (جلسه، نفر) یک ردیف: روش ثبت (CLOCK_IN/QR_SCAN/MANUAL_BY_EXPERT)
 * و هویت تأییدکننده نگه داشته می‌شود تا زنجیرهٔ ممیزی کامل باشد.
 */
export const exam_session_staff_attendance = pgTable('exam_session_staff_attendance', {
  id: serial('id').primaryKey(),
  sessionId: integer('sessionId').notNull().references(() => exam_sessions.id),
  hallId: integer('hallId').references(() => exam_halls.id),
  staffId: integer('staffId').notNull().references(() => staff.id),
  /** PROCTOR | PROFESSOR */
  role: varchar('role', { length: 30 }).notNull(),
  isPresent: integer('isPresent').notNull().default(0),
  /** CLOCK_IN | QR_SCAN | MANUAL_BY_EXPERT */
  method: varchar('method', { length: 30 }),
  confirmedByStaffId: integer('confirmedByStaffId').references(() => staff.id),
  note: varchar('note', { length: 300 }),
  recordedAt: timestamp('recordedAt').defaultNow(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
}, (t) => ({
  uq: unique('uq_exam_session_staff_attendance').on(t.sessionId, t.staffId),
}));

export const physical_access_logs = pgTable('physical_access_logs', {
  id: serial('id').primaryKey(),
  staffId: integer('staffId').notNull().references(() => staff.id),
  punchTime: timestamp('punchTime').notNull(),
  deviceLocation: varchar('deviceLocation', { length: 100 })
});

export const electronic_documents = pgTable('electronic_documents', {
  id: serial('id').primaryKey(),
  contractId: integer('contractId').references(() => professor_term_contracts.id),
  staffId: integer('staffId').notNull().references(() => staff.id),
  termId: integer('termId').notNull().references(() => academic_terms.id),
  docType: varchar('docType', { length: 50 }),
  title: varchar('title', { length: 200 }),
  documentSnapshot: text('documentSnapshot').notNull(),
  documentHash: varchar('documentHash', { length: 255 }).notNull(),
  signatureStatus: varchar('signatureStatus', { length: 20 }).default('PENDING'),
  signedAt: timestamp('signedAt'),
  createdAt: timestamp('createdAt').defaultNow(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

/** کد یکبارمصرف امضای دیجیتال اسناد (قرارداد، تأیید نمرات و…) — فقط هش ذخیره می‌شود */
export const signature_otps = pgTable('signature_otps', {
  id: serial('id').primaryKey(),
  staffId: integer('staffId').notNull().references(() => staff.id),
  purpose: varchar('purpose', { length: 50 }).notNull(), // CONTRACT_SIGN, GRADE_FINALIZE, …
  refId: integer('refId').notNull(), // شناسهٔ سند/درس هدف
  otpHash: varchar('otpHash', { length: 64 }).notNull(), // SHA-256 کد
  expiresAt: timestamp('expiresAt').notNull(),
  isUsed: integer('isUsed').default(0),
  attempts: integer('attempts').default(0),
  lockedAt: timestamp('lockedAt'),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  createdAt: timestamp('createdAt').defaultNow()
});

/** یادداشت استاد برای مدیر گروه در هر ترم (درخواست‌های تکمیلی زمان‌بندی) */
export const professor_availability_notes = pgTable('professor_availability_notes', {
  id: serial('id').primaryKey(),
  staffId: integer('staffId').notNull().references(() => staff.id),
  termId: integer('termId').notNull().references(() => academic_terms.id),
  note: text('note').notNull(),
  updatedAt: timestamp('updatedAt').defaultNow()
}, (t) => ({ uq: unique('uq_prof_avail_note').on(t.staffId, t.termId) }));

export const document_signatures = pgTable('document_signatures', {
  id: serial('id').primaryKey(),
  documentId: integer('documentId').notNull().references(() => electronic_documents.id),
  staffId: integer('staffId').notNull().references(() => staff.id),
  signedAt: timestamp('signedAt').notNull(),
  ipAddress: varchar('ipAddress', { length: 50 }),
  userAgent: text('userAgent'),
  otpUsed: varchar('otpUsed', { length: 10 })
});

export const verification_otps = pgTable('verification_otps', {
  id: serial('id').primaryKey(),
  targetId: integer('targetId').notNull(),
  targetType: varchar('targetType', { length: 50 }).notNull(),
  otpHash: varchar('otpHash', { length: 64 }).notNull(), // فقط هش کد (HMAC نمک‌دار) — هرگز متن خام OTP
  expiresAt: timestamp('expiresAt').notNull(),
  isUsed: integer('isUsed').default(0)
});

export const military_service_records = pgTable('military_service_records', {
  id: serial('id').primaryKey(),
  studentId: integer('studentId').notNull().unique().references(() => students.id),
  status: varchar('status', { length: 50 }),
  exemptionExpiry: date('exemptionExpiry'),
  sakhaStatus: varchar('sakhaStatus', { length: 50 }),
  exemptionStartDate: date('exemptionStartDate'),
  sakhaTrackingCode: varchar('sakhaTrackingCode', { length: 50 }),
  pendingExtraSemesters: integer('pendingExtraSemesters'),
  lastSyncAt: timestamp('lastSyncAt'),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

export const document_categories = pgTable('document_categories', {
  id: serial('id').primaryKey(),
  title: varchar('title', { length: 100 }).notNull(),
  scope: varchar('scope', { length: 20 }).default('STUDENT'),
  accessRoles: text('accessRoles'),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

export const document_types = pgTable('document_types', {
  id: serial('id').primaryKey(),
  categoryId: integer('categoryId').notNull().references(() => document_categories.id),
  code: varchar('code', { length: 40 }).notNull().unique(),
  title: varchar('title', { length: 100 }).notNull(),
  targetAudience: varchar('targetAudience', { length: 10 }).default('BOTH'),
  isRequired: integer('isRequired').default(1),
  needsVerification: integer('needsVerification').default(1),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

export const student_documents = pgTable('student_documents', {
  id: serial('id').primaryKey(),
  personUserId: integer('personUserId').notNull().references(() => users.id),
  categoryId: integer('categoryId').notNull().references(() => document_categories.id),
  typeId: integer('typeId').references(() => document_types.id),
  fileName: varchar('fileName', { length: 255 }).notNull(),
  fileUrl: varchar('fileUrl', { length: 500 }).notNull(),
  mimeType: varchar('mimeType', { length: 100 }),
  contentHash: varchar('contentHash', { length: 64 }),   // SHA-256 محتوای سند — مبنای استعلام اصالت فرم‌های ممهور
  verificationStatus: varchar('verificationStatus', { length: 20 }).default('PENDING'),
  verifiedBy: integer('verifiedBy'),
  rejectionReason: text('rejectionReason'),
  uploadedAt: timestamp('uploadedAt').defaultNow(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  // ── بررسی خودکار کیفیت (مهاجرت ۰۱۶۷) ──
  /** PASS | WARN | FAIL — نتیجهٔ تحلیل خودکار وضوح/ابعاد/حجم هنگام بارگذاری */
  qualityStatus: varchar('qualityStatus', { length: 20 }),
  qualityScore: integer('qualityScore'),
  qualityNotes: text('qualityNotes'),
  /** اگر از مسیر «درخواست مدرک» بارگذاری شده باشد، شناسهٔ همان درخواست */
  requestId: integer('requestId'),
});

/**
 * درخواست مدرک از دانشجو (مهاجرت ۰۱۶۷):
 * ادمین/کارشناس بایگانی سندی را از دانشجو درخواست می‌کند → دانشجو بارگذاری
 * می‌کند → کیفیت فایل خودکار سنجیده می‌شود (ابعاد/وضوح/حجم) → کارشناس بایگانی
 * تأیید یا رد می‌کند → با تأیید، سند در بایگانی اصلی (VERIFIED) می‌نشیند.
 */
export const document_requests = pgTable('document_requests', {
  id: serial('id').primaryKey(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  studentUserId: integer('studentUserId').notNull().references(() => users.id),
  requestedByUserId: integer('requestedByUserId').references(() => users.id),
  categoryId: integer('categoryId').references(() => document_categories.id),
  typeId: integer('typeId').references(() => document_types.id),
  title: varchar('title', { length: 200 }).notNull(),
  note: text('note'),
  dueDate: timestamp('dueDate'),
  /** PENDING (در انتظار بارگذاری) | UPLOADED (بارگذاری شد — در انتظار کارشناس) | APPROVED | REJECTED | CANCELLED */
  status: varchar('status', { length: 20 }).notNull().default('PENDING'),
  documentId: integer('documentId').references(() => student_documents.id),
  qualityStatus: varchar('qualityStatus', { length: 20 }),
  qualityScore: integer('qualityScore'),
  qualityNotes: text('qualityNotes'),
  expertNote: text('expertNote'),
  reviewedByUserId: integer('reviewedByUserId').references(() => users.id),
  reviewedAt: timestamp('reviewedAt'),
  createdAt: timestamp('createdAt').defaultNow(),
  updatedAt: timestamp('updatedAt').defaultNow(),
});

export const kyc_verifications = pgTable('kyc_verifications', {
  id: serial('id').primaryKey(),
  userId: integer('userId').notNull().references(() => users.id),
  civilRegistryStatus: varchar('civilRegistryStatus', { length: 30 }).default('PENDING'),
  shahkarStatus: varchar('shahkarStatus', { length: 30 }).default('PENDING'),
  fetchedCivilData: text('fetchedCivilData'),
  livenessVideoUrl: varchar('livenessVideoUrl', { length: 500 }),
  livenessChallenge: varchar('livenessChallenge', { length: 150 }),
  faceMatchScore: numeric('faceMatchScore', { precision: 5, scale: 2 }),
  aiVerificationStatus: varchar('aiVerificationStatus', { length: 30 }).default('PENDING'),
  expertDecision: varchar('expertDecision', { length: 20 }),
  reviewedBy: integer('reviewedBy'),
  ipAddress: varchar('ipAddress', { length: 50 }),
  deviceInfo: text('deviceInfo'),
  completedAt: timestamp('completedAt'),
  createdAt: timestamp('createdAt').defaultNow(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

export const notification_templates = pgTable('notification_templates', {
  id: serial('id').primaryKey(),
  eventCode: varchar('eventCode', { length: 50 }).notNull().unique(),
  channel: varchar('channel', { length: 20 }),
  templateText: text('templateText').notNull(),
  isActive: integer('isActive').default(1),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  // ── ویرایشگر قالب‌های چندکاناله (مهاجرت ۰۰۶۲) ──
  title: varchar('title', { length: 150 }),
  variables: text('variables'),
  channels: varchar('channels', { length: 100 }),
  updatedAt: timestamp('updatedAt').defaultNow(),
});

export const notifications = pgTable('notifications', {
  id: serial('id').primaryKey(),
  userId: integer('userId').notNull().references(() => users.id),
  eventCode: varchar('eventCode', { length: 50 }),
  payload: text('payload'),
  isRead: integer('isRead').default(0),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  createdAt: timestamp('createdAt').defaultNow()
});

/** ترجیحات اعلان هر کاربر — P1-E3 گزارش UX: مرکز اعلان با ترجیح کاربر. */
export const user_notification_prefs = pgTable('user_notification_prefs', {
  id: serial('id').primaryKey(),
  userId: integer('userId').notNull().unique().references((): AnyPgColumn => users.id, { onDelete: 'cascade' }),
  /** اعلان رویدادهای آزمون (ثبت/اعلام نمره): ۱ فعال، ۰ خاموش */
  examEvents: integer('examEvents').notNull().default(1),
  updatedAt: timestamp('updatedAt').defaultNow(),
});

export const audit_logs = pgTable('audit_logs', {
  id: serial('id').primaryKey(),
  actorUserId: integer('actorUserId'),
  action: varchar('action', { length: 100 }).notNull(),
  entityType: varchar('entityType', { length: 50 }),
  entityId: integer('entityId'),
  details: text('details'),
  prevHash: varchar('prevHash', { length: 64 }),
  hash: varchar('hash', { length: 64 }).notNull(),
  ipAddress: varchar('ipAddress', { length: 50 }),
  createdAt: timestamp('createdAt').defaultNow()
});

export const system_settings = pgTable('system_settings', {
  key: varchar('key', { length: 60 }).primaryKey(),
  value: text('value').notNull(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

export const document_templates = pgTable('document_templates', {
  id: serial('id').primaryKey(),
  code: varchar('code', { length: 50 }).notNull().unique(),
  title: varchar('title', { length: 150 }).notNull(),
  templateText: text('templateText').notNull(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

export const doc_sign_otps = pgTable('doc_sign_otps', {
  id: serial('id').primaryKey(),
  staffId: integer('staffId').notNull().references(() => staff.id),
  documentId: integer('documentId').notNull().references(() => electronic_documents.id),
  otpHash: text('otpHash').notNull(),
  expiresAt: timestamp('expiresAt').notNull(),
  isUsed: integer('isUsed').default(0),
  attempts: integer('attempts').default(0),
  lockedAt: timestamp('lockedAt'),
  createdAt: timestamp('createdAt').defaultNow()
});

// ============================================================================
// ماژول آموزش‌های آزاد، بوت‌کمپ‌ها و دوره‌های کوتاه‌مدت (Continuing Education)
// ============================================================================

export const short_term_courses = pgTable('short_term_courses', {
  id: serial('id').primaryKey(),
  code: varchar('code', { length: 50 }).notNull().unique(),
  title: varchar('title', { length: 255 }).notNull(),
  titleEn: varchar('titleEn', { length: 255 }),
  category: varchar('category', { length: 100 }).notNull().default('مهندسی و فناوری'),
  description: text('description'),
  hours: integer('hours').notNull().default(40),
  tuitionPrice: integer('tuitionPrice').notNull().default(0), // مبلغ شهریه به تومان
  capacity: integer('capacity').notNull().default(30),
  enrolledCount: integer('enrolledCount').notNull().default(0),
  instructorName: varchar('instructorName', { length: 150 }).notNull(),
  instructorBio: text('instructorBio'),
  syllabusJson: text('syllabusJson'), // سرفصل‌های دوره به‌صورت آرایه JSON
  startDate: varchar('startDate', { length: 20 }),
  endDate: varchar('endDate', { length: 20 }),
  scheduleText: varchar('scheduleText', { length: 200 }),
  passingGrade: numeric('passingGrade', { precision: 4, scale: 2 }).default('12.00'),
  maxAbsences: integer('maxAbsences').default(3),
  status: varchar('status', { length: 20 }).default('OPEN'), // OPEN, IN_PROGRESS, COMPLETED, ARCHIVED
  createdAt: timestamp('createdAt').defaultNow(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

export const short_term_learners = pgTable('short_term_learners', {
  id: serial('id').primaryKey(),
  mobile: varchar('mobile', { length: 20 }).notNull().unique(),
  nationalId: varchar('nationalId', { length: 10 }),
  fullName: varchar('fullName', { length: 150 }).notNull(),
  fullNameEn: varchar('fullNameEn', { length: 150 }),
  email: varchar('email', { length: 150 }),
  createdAt: timestamp('createdAt').defaultNow(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

export const short_term_discounts = pgTable('short_term_discounts', {
  id: serial('id').primaryKey(),
  code: varchar('code', { length: 50 }).notNull().unique(),
  courseId: integer('courseId').references(() => short_term_courses.id),
  discountPercent: integer('discountPercent').notNull().default(10),
  maxDiscountAmount: integer('maxDiscountAmount'),
  maxUsage: integer('maxUsage').default(100),
  usedCount: integer('usedCount').default(0),
  isActive: integer('isActive').default(1),
  createdAt: timestamp('createdAt').defaultNow(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

export const short_term_registrations = pgTable('short_term_registrations', {
  id: serial('id').primaryKey(),
  learnerId: integer('learnerId').notNull().references(() => short_term_learners.id),
  courseId: integer('courseId').notNull().references(() => short_term_courses.id),
  trackingCode: varchar('trackingCode', { length: 50 }).notNull().unique(),
  amountPaid: integer('amountPaid').notNull().default(0),
  discountAmount: integer('discountAmount').default(0),
  discountCode: varchar('discountCode', { length: 50 }),
  paymentStatus: varchar('paymentStatus', { length: 20 }).notNull().default('PAID'), // PAID, PENDING, REFUNDED
  paymentRefId: varchar('paymentRefId', { length: 100 }),
  attendanceCount: integer('attendanceCount').default(0),
  totalSessions: integer('totalSessions').default(10),
  finalGrade: numeric('finalGrade', { precision: 4, scale: 2 }),
  isPassed: integer('isPassed').default(0),
  certificateIssued: integer('certificateIssued').default(0),
  certificateId: integer('certificateId'),
  createdAt: timestamp('createdAt').defaultNow(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

export const short_term_certificates = pgTable('short_term_certificates', {
  id: serial('id').primaryKey(),
  certificateNumber: varchar('certificateNumber', { length: 50 }).notNull().unique(),
  verificationHash: varchar('verificationHash', { length: 64 }).notNull(), // SHA-256
  learnerId: integer('learnerId').notNull().references(() => short_term_learners.id),
  courseId: integer('courseId').notNull().references(() => short_term_courses.id),
  registrationId: integer('registrationId').notNull().references(() => short_term_registrations.id),
  fullNameFa: varchar('fullNameFa', { length: 150 }).notNull(),
  fullNameEn: varchar('fullNameEn', { length: 150 }),
  courseTitleFa: varchar('courseTitleFa', { length: 255 }).notNull(),
  courseTitleEn: varchar('courseTitleEn', { length: 255 }),
  grade: numeric('grade', { precision: 4, scale: 2 }).notNull(),
  totalHours: integer('totalHours').notNull(),
  issueDate: varchar('issueDate', { length: 20 }).notNull(),
  isRevoked: integer('isRevoked').default(0),
  createdAt: timestamp('createdAt').defaultNow(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

// ============================================================================
// کارت دانشجویی هوشمند و ره‌گیری فیزیکی (Student ID Cards)
// ============================================================================

export const student_cards = pgTable('student_cards', {
  id: serial('id').primaryKey(),
  studentId: integer('studentId').notNull().references(() => students.id),
  secureToken: varchar('secureToken', { length: 64 }).notNull().unique(),
  printStatus: varchar('printStatus', { length: 20 }).default('PENDING'), // PENDING, PRINTED, LOST, REVOKED
  rfidSerialNumber: varchar('rfidSerialNumber', { length: 100 }),
  /** شناسهٔ طراحیِ انتخاب‌شده هنگام صدور (STUDENT_CARD_DESIGNS) — null = طراحی پیش‌فرض */
  designId: varchar('designId', { length: 40 }),
  issuedAt: timestamp('issuedAt'),
  expiresAt: timestamp('expiresAt'),
  createdAt: timestamp('createdAt').defaultNow(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

// ============================================================================
// حضور و غیاب آزمون، مراقبین و بسته‌های تحویل مخزن (Invigilators & Chain of Custody)
// ============================================================================

export const exam_attendances = pgTable('exam_attendances', {
  id: serial('id').primaryKey(),
  examId: integer('examId').notNull().references(() => exam_sessions.id),
  studentId: integer('studentId').notNull().references(() => students.id),
  isPresent: integer('isPresent').default(0),
  checkInMethod: varchar('checkInMethod', { length: 30 }).default('QR_SCAN'), // QR_SCAN, MANUAL_BY_INVIGILATOR, SYSTEM_EXCUSE
  verifiedByStaffId: integer('verifiedByStaffId').references(() => staff.id),
  hasTemporaryPermit: integer('hasTemporaryPermit').default(0), // دارای مجوز موقت / تعهد کتبی
  checkInTime: timestamp('checkInTime'),
  createdAt: timestamp('createdAt').defaultNow(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

export const exam_invigilators = pgTable('exam_invigilators', {
  id: serial('id').primaryKey(),
  examId: integer('examId').notNull().references(() => exam_sessions.id),
  staffId: integer('staffId').notNull().references(() => staff.id),
  role: varchar('role', { length: 50 }).notNull().default('INVIGILATOR'), // HEAD_INVIGILATOR, INVIGILATOR, TECHNICAL_SUPPORT
  clockInTime: timestamp('clockInTime'),
  clockOutTime: timestamp('clockOutTime'),
  isBilledToPayroll: integer('isBilledToPayroll').default(0),
  createdAt: timestamp('createdAt').defaultNow(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

export const exam_course_packets = pgTable('exam_course_packets', {
  id: serial('id').primaryKey(),
  examId: integer('examId').notNull().references(() => exam_sessions.id),
  courseId: integer('courseId').notNull().references(() => courses.id),
  invigilatorStaffId: integer('invigilatorStaffId').references(() => staff.id),
  expectedSheetCount: integer('expectedSheetCount').notNull().default(0),
  actualDeliveredCount: integer('actualDeliveredCount'),
  handoverStatus: varchar('handoverStatus', { length: 30 }).default('NOT_STARTED'), // NOT_STARTED, AWAITING_HANDOVER, DISCREPANCY, RECEIVED_BY_VAULT
  receivedByVaultManagerId: integer('receivedByVaultManagerId').references(() => staff.id),
  handoverCompletedAt: timestamp('handoverCompletedAt'),
  discrepancyNote: text('discrepancyNote'),
  createdAt: timestamp('createdAt').defaultNow(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

export const notification_logs = pgTable('notification_logs', {
  id: serial('id').primaryKey(),
  userId: integer('userId').notNull().references(() => users.id),
  channel: varchar('channel', { length: 20 }).notNull(), // SMS, EMAIL, PUSH
  eventType: varchar('eventType', { length: 50 }).notNull(),
  messageBody: text('messageBody').notNull(),
  deliveryStatus: varchar('deliveryStatus', { length: 20 }).default('PENDING'), // DELIVERED, FAILED, SEEN, PENDING
  providerResponse: text('providerResponse'),
  sentAt: timestamp('sentAt').defaultNow(),
  deliveredAt: timestamp('deliveredAt'),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

// ============================================================================
// تجمیع سالن‌های امتحان، تحویل اوراق به استاد و چرخه بایگانی (Exam Handover & Chain)
// ============================================================================

export const course_exam_sessions = pgTable('course_exam_sessions', {
  id: serial('id').primaryKey(),
  courseOfferingId: integer('courseOfferingId').notNull(),
  totalHallsCount: integer('totalHallsCount').notNull().default(1),
  receivedHallsCount: integer('receivedHallsCount').notNull().default(0),
  totalExpectedSheets: integer('totalExpectedSheets').notNull().default(0),
  totalDeliveredSheets: integer('totalDeliveredSheets').notNull().default(0),
  isFullyCollected: integer('isFullyCollected').default(0),
  notificationSentAt: timestamp('notificationSentAt'),
  createdAt: timestamp('createdAt').defaultNow(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

export const instructor_deliveries = pgTable('instructor_deliveries', {
  id: serial('id').primaryKey(),
  courseOfferingId: integer('courseOfferingId').notNull(),
  instructorId: integer('instructorId').notNull().references(() => staff.id),
  sheetCount: integer('sheetCount').notNull(),
  pickupToken: varchar('pickupToken', { length: 64 }).notNull().unique(),
  deliveredAt: timestamp('deliveredAt').defaultNow(),
  vaultManagerId: integer('vaultManagerId').references(() => staff.id),
  gradeDeadline: timestamp('gradeDeadline').notNull(),
  status: varchar('status', { length: 30 }).default('PENDING_GRADING'), // PENDING_GRADING, GRADES_SUBMITTED, ARCHIVED
  papersReturnedToArchive: integer('papersReturnedToArchive').default(0),
  archiveManagerId: integer('archiveManagerId').references(() => staff.id),
  returnedAt: timestamp('returnedAt'),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

// ============================================================================
// ماژول مساعده، مالیات و بیمه روزانه تامین اجتماعی اساتید (Advances & Social Security)
// ============================================================================

export const instructor_advances = pgTable('instructor_advances', {
  id: serial('id').primaryKey(),
  instructorId: integer('instructorId').notNull().references(() => staff.id),
  courseOfferingId: integer('courseOfferingId').notNull(),
  requestedAmount: integer('requestedAmount').notNull(),
  approvedAmount: integer('approvedAmount'),
  status: varchar('status', { length: 30 }).default('PENDING_APPROVAL'), // PENDING_APPROVAL, APPROVED, PAID, REJECTED
  approvedByFinanceId: integer('approvedByFinanceId').references(() => staff.id),
  paidAt: timestamp('paidAt'),
  isDeductedFromFinalPayroll: integer('isDeductedFromFinalPayroll').default(0),
  createdAt: timestamp('createdAt').defaultNow(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

export const instructor_financial_profiles = pgTable('instructor_financial_profiles', {
  id: serial('id').primaryKey(),
  instructorId: integer('instructorId').notNull().references(() => staff.id).unique(),
  canRequestAdvance: integer('canRequestAdvance').default(0), // کلید کنترلی پنهان مساعده (پیش‌فرض ۰)
  isInsuranceEnabled: integer('isInsuranceEnabled').default(1), // بیمه روزانه تامین اجتماعی
  isTaxExempt: integer('isTaxExempt').default(0),
  taxRatePercent: integer('taxRatePercent').default(10), // ۱۰٪ مالیات تکلیفی
  insuranceType: varchar('insuranceType', { length: 50 }).default('TAMIN_DAILY'),
  taminBranchCode: varchar('taminBranchCode', { length: 50 }),
  updatedAt: timestamp('updatedAt').defaultNow(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

export const instructor_attendance_days = pgTable('instructor_attendance_days', {
  id: serial('id').primaryKey(),
  instructorId: integer('instructorId').notNull().references(() => staff.id),
  attendanceDate: varchar('attendanceDate', { length: 20 }).notNull(), // تاریخ روز تدریس (مثال: ۱۴۰۵/۰۸/۱۲)
  sessionsHeldCount: integer('sessionsHeldCount').default(1),
  insuranceCalculated: integer('insuranceCalculated').default(1),
  syncedWithTamin: integer('syncedWithTamin').default(0),
  createdAt: timestamp('createdAt').defaultNow(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

// ============================================================================
// مدیریت سطوح دسترسی پویا و مجوزهای ریزدانه (Dynamic RBAC Matrix)
// ============================================================================

export const staff_roles = pgTable('staff_roles', {
  id: serial('id').primaryKey(),
  staffId: integer('staffId').notNull().references(() => staff.id),
  roleId: integer('roleId').notNull().references(() => roles.id),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

// ============================================================================
// سامانه آموزش مجازی و اتصال به مودل و بیگ‌بلوباتن (Moodle & BigBlueButton)
// ============================================================================

export const virtual_classrooms = pgTable('virtual_classrooms', {
  id: serial('id').primaryKey(),
  courseOfferingId: integer('courseOfferingId').notNull(),
  bbbMeetingId: varchar('bbbMeetingId', { length: 100 }).notNull(),
  meetingName: varchar('meetingName', { length: 255 }).notNull(),
  moderatorPw: varchar('moderatorPw', { length: 50 }).notNull(),
  attendeePw: varchar('attendeePw', { length: 50 }).notNull(),
  isRunning: integer('isRunning').default(0),
  currentAttendanceCount: integer('currentAttendanceCount').default(0),
  /** آخرین بار که وضعیت این جلسه از سرور BBB خوانده شد */
  lastSyncedAt: timestamp('lastSyncedAt'),
  /** آخرین زمانی که جلسه «در حال برگزاری» دیده شد (برای گزارش «برگزار شده») */
  lastRunningAt: timestamp('lastRunningAt'),
  moodleCourseId: integer('moodleCourseId'),
  createdAt: timestamp('createdAt').defaultNow(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

export const virtual_class_recordings = pgTable('virtual_class_recordings', {
  id: serial('id').primaryKey(),
  classroomId: integer('classroomId').notNull().references(() => virtual_classrooms.id),
  sessionTitle: varchar('sessionTitle', { length: 255 }).notNull(),
  recordingUrl: varchar('recordingUrl', { length: 500 }).notNull(),
  durationMinutes: integer('durationMinutes').notNull().default(90),
  recordedAt: timestamp('recordedAt').defaultNow(),
  viewsCount: integer('viewsCount').default(0),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

// ═══ سامانهٔ مهاجرت داده از سیستم قدیمی (ETL) ═══
export const migration_runs = pgTable('migration_runs', {
  id: serial('id').primaryKey(),
  entity: varchar('entity', { length: 30 }).notNull(),       // student/course/term/enrollment/ledger/clearance
  fileName: varchar('fileName', { length: 255 }),
  mode: varchar('mode', { length: 10 }).notNull(),           // DRY | COMMIT
  totalRows: integer('totalRows').default(0),
  inserted: integer('inserted').default(0),
  skippedExisting: integer('skippedExisting').default(0),
  invalid: integer('invalid').default(0),
  report: text('report'),                                    // JSON کامل گزارش
  status: varchar('status', { length: 20 }).notNull(),       // OK | FAILED
  triggeredByUserId: integer('triggeredByUserId'),
  createdAt: timestamp('createdAt').defaultNow()
});

// ══════════════════════════════════════════════════════════════════════
//  مهاجرت از سرورهای قدیمی — میز کار تطبیق کد، شهریه و نمرات
//  (سند «انتقال داده‌های قدیمی»: staging جدا از دادهٔ عملیاتی تا مقایسه و
//   بازبینی ممکن باشد و هیچ‌چیز کورکورانه روی سامانهٔ جدید نوشته نشود)
// ══════════════════════════════════════════════════════════════════════

/** سرور/سامانهٔ مبدأ (گلستان، سما، اکسل واحد مالی و…) */
export const legacy_sources = pgTable('legacy_sources', {
  id: serial('id').primaryKey(),
  code: varchar('code', { length: 50 }).notNull().unique(),   // LEGACY, GOLESTAN, SAMA…
  title: varchar('title', { length: 150 }).notNull(),
  kind: varchar('kind', { length: 30 }).default('OTHER'),     // GOLESTAN | SAMA | EXCEL | OTHER
  note: text('note'),
  isActive: integer('isActive').notNull().default(1),
  createdAt: timestamp('createdAt').defaultNow()
});

/** جدول تطبیق کدها: کد سیستم قدیمی → موجودیت سامانهٔ جدید */
export const legacy_code_maps = pgTable('legacy_code_maps', {
  id: serial('id').primaryKey(),
  sourceCode: varchar('sourceCode', { length: 50 }).notNull().default('LEGACY'),
  domain: varchar('domain', { length: 30 }).notNull(),        // MAJOR|DEGREE|TERM|COURSE|DEPARTMENT|STUDENT_STATUS|GRADE_STATUS|TX_TYPE|FEE_ITEM|COURSE_TYPE|QUOTA
  legacyCode: varchar('legacyCode', { length: 100 }).notNull(),
  legacyTitle: varchar('legacyTitle', { length: 250 }),
  targetId: integer('targetId'),                              // شناسهٔ رکورد متناظر در سامانهٔ جدید
  targetCode: varchar('targetCode', { length: 100 }),         // کد/مقدار متناظر (برای فهرست‌های ثابت)
  targetTitle: varchar('targetTitle', { length: 250 }),
  confidence: numeric('confidence', { precision: 5, scale: 2 }).default('0'),
  status: varchar('status', { length: 20 }).notNull().default('UNMAPPED'), // UNMAPPED|SUGGESTED|CONFIRMED|IGNORED
  note: text('note'),
  updatedByUserId: integer('updatedByUserId'),
  createdAt: timestamp('createdAt').defaultNow(),
  updatedAt: timestamp('updatedAt').defaultNow()
}, (t) => ({ uq: unique('uq_legacy_code_maps').on(t.sourceCode, t.domain, t.legacyCode) }));

/** فرمول شهریهٔ سیستم قدیمی (قابل ارزیابی و مقایسه با دادهٔ مالی قدیمی) */
export const legacy_tuition_formulas = pgTable('legacy_tuition_formulas', {
  id: serial('id').primaryKey(),
  sourceCode: varchar('sourceCode', { length: 50 }).notNull().default('LEGACY'),
  formulaCode: varchar('formulaCode', { length: 60 }).notNull(),
  title: varchar('title', { length: 200 }),
  termCode: varchar('termCode', { length: 10 }),              // خام از سیستم قدیمی (خالی = همهٔ ترم‌ها)
  degreeCode: varchar('degreeCode', { length: 60 }),          // کد مقطع قدیمی
  majorCode: varchar('majorCode', { length: 60 }),            // کد رشتهٔ قدیمی
  entryYearFrom: integer('entryYearFrom'),
  entryYearTo: integer('entryYearTo'),
  fixedAmount: numeric('fixedAmount', { precision: 14, scale: 0 }).notNull().default('0'),
  perUnitTheory: numeric('perUnitTheory', { precision: 14, scale: 0 }).notNull().default('0'),
  perUnitPractical: numeric('perUnitPractical', { precision: 14, scale: 0 }).notNull().default('0'),
  perUnitGeneral: numeric('perUnitGeneral', { precision: 14, scale: 0 }).notNull().default('0'),
  expression: text('expression'),                             // فرمول متنی اختیاری (اولویت با آن)
  variables: text('variables'),                               // JSON متغیرهای کمکی {"ضریب":1.2}
  isActive: integer('isActive').notNull().default(1),
  note: text('note'),
  createdByUserId: integer('createdByUserId'),
  createdAt: timestamp('createdAt').defaultNow()
}, (t) => ({ uq: unique('uq_legacy_tuition_formulas').on(t.sourceCode, t.formulaCode, t.termCode) }));

/** صورت‌حساب/شهریهٔ واقعیِ ثبت‌شده در سیستم قدیمی — مبنای مقایسه */
export const legacy_financial_records = pgTable('legacy_financial_records', {
  id: serial('id').primaryKey(),
  sourceCode: varchar('sourceCode', { length: 50 }).notNull().default('LEGACY'),
  studentCode: varchar('studentCode', { length: 20 }).notNull(),
  studentName: varchar('studentName', { length: 150 }),
  termCode: varchar('termCode', { length: 10 }).notNull(),
  formulaCode: varchar('formulaCode', { length: 60 }),
  degreeCode: varchar('degreeCode', { length: 60 }),
  majorCode: varchar('majorCode', { length: 60 }),
  entryYear: integer('entryYear'),
  totalUnits: numeric('totalUnits', { precision: 6, scale: 2 }).default('0'),
  theoryUnits: numeric('theoryUnits', { precision: 6, scale: 2 }).default('0'),
  practicalUnits: numeric('practicalUnits', { precision: 6, scale: 2 }).default('0'),
  generalUnits: numeric('generalUnits', { precision: 6, scale: 2 }).default('0'),
  legacyTuition: numeric('legacyTuition', { precision: 14, scale: 0 }).notNull().default('0'),
  legacyDiscount: numeric('legacyDiscount', { precision: 14, scale: 0 }).notNull().default('0'),
  legacyPaid: numeric('legacyPaid', { precision: 14, scale: 0 }).notNull().default('0'),
  batchId: integer('batchId'),                                 // دستهٔ واردسازی (برای واگرد)
  raw: text('raw'),                                            // JSON ردیف خام برای رهگیری
  /** دانشگاه مالک این ردیف — هویت = (universityId + studentCode + termCode) */
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  importedAt: timestamp('importedAt').defaultNow()
}, (t) => ({ uq: unique('uq_legacy_financial_records').on(t.sourceCode, t.studentCode, t.termCode) }));

/** اجرای مقایسهٔ شهریه: فرمول‌های منتقل‌شده در برابر دادهٔ مالی قدیمی */
export const tuition_compare_runs = pgTable('tuition_compare_runs', {
  id: serial('id').primaryKey(),
  sourceCode: varchar('sourceCode', { length: 50 }).notNull().default('LEGACY'),
  termCode: varchar('termCode', { length: 10 }),
  tolerance: numeric('tolerance', { precision: 14, scale: 0 }).notNull().default('0'),
  totalRows: integer('totalRows').default(0),
  matched: integer('matched').default(0),
  mismatched: integer('mismatched').default(0),
  unresolved: integer('unresolved').default(0),
  sumLegacy: numeric('sumLegacy', { precision: 16, scale: 0 }).default('0'),
  sumComputed: numeric('sumComputed', { precision: 16, scale: 0 }).default('0'),
  sumDiff: numeric('sumDiff', { precision: 16, scale: 0 }).default('0'),
  createdByUserId: integer('createdByUserId'),
  createdAt: timestamp('createdAt').defaultNow()
});

export const tuition_compare_items = pgTable('tuition_compare_items', {
  id: serial('id').primaryKey(),
  runId: integer('runId').notNull().references(() => tuition_compare_runs.id),
  studentCode: varchar('studentCode', { length: 20 }).notNull(),
  studentName: varchar('studentName', { length: 150 }),
  termCode: varchar('termCode', { length: 10 }),
  formulaCode: varchar('formulaCode', { length: 60 }),
  totalUnits: numeric('totalUnits', { precision: 6, scale: 2 }).default('0'),
  legacyAmount: numeric('legacyAmount', { precision: 14, scale: 0 }).default('0'),
  computedAmount: numeric('computedAmount', { precision: 14, scale: 0 }).default('0'),
  diff: numeric('diff', { precision: 14, scale: 0 }).default('0'),
  status: varchar('status', { length: 20 }).notNull(),        // MATCH | DIFF | NO_FORMULA | ERROR
  resolutionStatus: varchar('resolutionStatus', { length: 20 }).notNull().default('UNRESOLVED'), // UNRESOLVED|MATCHED|DISCREPANCY|FORCED_LEGACY
  resolvedAt: timestamp('resolvedAt'),
  detail: text('detail')
});

/** نمرات سیستم قدیمی (staging) — قبل از اعمال، با سامانهٔ جدید مقایسه می‌شود */
export const legacy_grades = pgTable('legacy_grades', {
  id: serial('id').primaryKey(),
  sourceCode: varchar('sourceCode', { length: 50 }).notNull().default('LEGACY'),
  studentCode: varchar('studentCode', { length: 20 }).notNull(),
  studentName: varchar('studentName', { length: 150 }),
  termCode: varchar('termCode', { length: 10 }).notNull(),
  courseCode: varchar('courseCode', { length: 40 }).notNull(),
  courseTitle: varchar('courseTitle', { length: 200 }),
  units: numeric('units', { precision: 5, scale: 2 }),
  gradeRaw: varchar('gradeRaw', { length: 40 }),              // مقدار خام («۱۷.۵»، «قبول»، «الف»)
  gradeValue: numeric('gradeValue', { precision: 5, scale: 2 }),
  gradeStatus: varchar('gradeStatus', { length: 20 }).notNull().default('FINALIZED'),
  professorName: varchar('professorName', { length: 150 }),
  batchId: integer('batchId'),                                 // دستهٔ واردسازی (برای واگرد)
  compareStatus: varchar('compareStatus', { length: 20 }).default('PENDING'), // PENDING|SAME|DIFF|MISSING_IN_NEW|NO_STUDENT|NO_TERM
  compareNote: text('compareNote'),
  appliedAt: timestamp('appliedAt'),
  raw: text('raw'),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  importedAt: timestamp('importedAt').defaultNow()
}, (t) => ({ uq: unique('uq_legacy_grades').on(t.sourceCode, t.studentCode, t.termCode, t.courseCode) }));

// ── دسته‌های واردسازی: هر فایل اکسل = یک batch با سطرهای خام JSON ──
// چرا خام نگه می‌داریم: اگر بعداً نگاشت کدی اصلاح شد، بدون آپلود دوبارهٔ فایل
// می‌توان فقط ردیف‌های خطادار را دوباره پردازش کرد؛ و برای «واگرد» سند داریم.
export const legacy_import_batches = pgTable('legacy_import_batches', {
  id: serial('id').primaryKey(),
  sourceCode: varchar('sourceCode', { length: 50 }).notNull().default('LEGACY'),
  importType: varchar('importType', { length: 40 }).notNull(),
  fileName: varchar('fileName', { length: 255 }),
  sheetName: varchar('sheetName', { length: 120 }),
  headers: text('headers'),                                   // JSON: سرستون‌های فایل
  columnMap: text('columnMap'),                               // JSON: نگاشت دستی ستون‌ها {فیلد: شمارهٔ ستون}
  totalRows: integer('totalRows').notNull().default(0),
  okRows: integer('okRows').notNull().default(0),
  errorRows: integer('errorRows').notNull().default(0),
  status: varchar('status', { length: 20 }).notNull().default('PARSED'), // PARSED|PROCESSED|PARTIAL|ROLLED_BACK
  note: text('note'),
  createdByUserId: integer('createdByUserId'),
  createdAt: timestamp('createdAt').defaultNow(),
  processedAt: timestamp('processedAt'),
  rolledBackAt: timestamp('rolledBackAt'),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

export const legacy_import_rows = pgTable('legacy_import_rows', {
  id: serial('id').primaryKey(),
  batchId: integer('batchId').notNull().references(() => legacy_import_batches.id, { onDelete: 'cascade' }),
  rowNumber: integer('rowNumber').notNull(),                  // شمارهٔ خط در فایل (۱ = سرستون)
  rawData: jsonb('rawData').notNull(),                        // کل سطر اکسل، خام
  validationStatus: varchar('validationStatus', { length: 20 }).notNull().default('PENDING'), // PENDING|IMPORTED|ERROR|SKIPPED
  errorMessage: text('errorMessage'),
  processedAt: timestamp('processedAt'),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

// ── دفتر واگرد: هر نوشتن روی جدول‌های عملیاتی اینجا سند می‌خورد ──
export const migration_audit_entries = pgTable('migration_audit_entries', {
  id: serial('id').primaryKey(),
  batchId: integer('batchId'),                                // ممکن است عملیات بدون فایل باشد (اعمال نمره/تراز)
  opGroup: varchar('opGroup', { length: 40 }).notNull(),      // apply-grades | apply-formulas | opening-balance | commit-student…
  sourceCode: varchar('sourceCode', { length: 50 }).notNull().default('LEGACY'),
  tableName: varchar('tableName', { length: 60 }).notNull(),
  rowId: integer('rowId').notNull(),
  op: varchar('op', { length: 10 }).notNull(),                // INSERT | UPDATE
  beforeData: jsonb('beforeData'),                            // مقدار پیشین برای UPDATE
  afterData: jsonb('afterData'),                              // مقداری که مهاجرت نوشت (برای تشخیص تغییرِ بعدی)
  revertedAt: timestamp('revertedAt'),
  revertNote: text('revertNote'),
  createdByUserId: integer('createdByUserId'),
  createdAt: timestamp('createdAt').defaultNow(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

// ═══════════════════════════════════════════════════════════════════
//  چنددانشگاهی + ثمین (سازمان امور دانشجویان)
//  هر دانشگاه منحل‌شده با کد و کلید جدا؛ آینده با افزودن یک ردیف
// ═══════════════════════════════════════════════════════════════════

export const universities = pgTable('universities', {
  id: serial('id').primaryKey(),
  code: varchar('code', { length: 30 }).notNull().unique(), // ZARINE, ALLAME, SHAMS, NAZHAND, AFAGH
  title: varchar('title', { length: 150 }).notNull(),
  kind: varchar('kind', { length: 20 }).notNull().default('DISSOLVED'), // OWN | DISSOLVED | MERGED
  status: varchar('status', { length: 20 }).notNull().default('ACTIVE'), // ACTIVE | ARCHIVED
  saminCode: varchar('saminCode', { length: 20 }), // کد ثمین sender_university
  logoUrl: varchar('logoUrl', { length: 255 }), // ارم اختصاصی هر دانشگاه (کارنامه/مدارک)؛ خالی = ارم سراسری تنظیمات
  province: varchar('province', { length: 80 }),
  dissolvedAt: varchar('dissolvedAt', { length: 10 }),
  note: text('note'),
  brandJson: jsonb('brand_json'), // برندینگ اختصاصی (بازنویسیِ UNI_THEMES؛ NULL = تمِ پیش‌فرض)
  isActive: integer('isActive').notNull().default(1),
  createdAt: timestamp('createdAt').defaultNow()
});

export const samin_connections = pgTable('samin_connections', {
  id: serial('id').primaryKey(),
  universityId: integer('universityId').notNull().unique().references(() => universities.id, { onDelete: 'cascade' }),
  apiBaseUrl: varchar('apiBaseUrl', { length: 255 }).notNull().default('https://apim.saorg.ir'),
  authBaseUrl: varchar('authBaseUrl', { length: 255 }).notNull().default('https://apiauth.saorg.ir/oauth2/token'),
  clientId: varchar('clientId', { length: 200 }),
  clientSecretEnc: text('clientSecretEnc'), // AES-256-GCM
  username: varchar('username', { length: 150 }),
  passwordEnc: text('passwordEnc'),
  tokenEnc: text('tokenEnc'),
  tokenExpiresAt: timestamp('tokenExpiresAt'),
  lastSyncAt: timestamp('lastSyncAt'),
  isEnabled: integer('isEnabled').notNull().default(1),
  updatedAt: timestamp('updatedAt').defaultNow()
});

export const samin_staging = pgTable('samin_staging', {
  id: serial('id').primaryKey(),
  universityId: integer('universityId').notNull().references(() => universities.id, { onDelete: 'cascade' }),
  entityCode: varchar('entityCode', { length: 20 }).notNull(), // 2001/1000/...
  personPkInSource: varchar('personPkInSource', { length: 40 }),
  studentPkInSource: varchar('studentPkInSource', { length: 40 }),
  payload: jsonb('payload').notNull(), // JSON کامل ثمین
  status: varchar('status', { length: 20 }).notNull().default('PENDING'), // PENDING|READY|SENT|ACCEPTED|FAILED
  traceId: integer('traceId'),
  errorMessage: text('errorMessage'),
  createdAt: timestamp('createdAt').defaultNow(),
  sentAt: timestamp('sentAt')
}, (t) => ({ uq: unique('uq_samin_staging').on(t.universityId, t.entityCode, t.personPkInSource) }));

export const samin_sync_logs = pgTable('samin_sync_logs', {
  id: serial('id').primaryKey(),
  universityId: integer('universityId').notNull().references(() => universities.id, { onDelete: 'cascade' }),
  entityCode: varchar('entityCode', { length: 20 }).notNull(),
  traceId: integer('traceId'),
  status: varchar('status', { length: 20 }).notNull(), // ACCEPTED|REJECTED|PENDING...
  summaryResult: jsonb('summaryResult'),
  rawResponse: text('rawResponse'),
  createdAt: timestamp('createdAt').defaultNow()
});

// ═══════════════════════════════════════════════════════════════════
//  ماژول ۱۲: فارغ‌التحصیلی، صدور مدارک و پورتال دانش‌آموختگان
//  الگو: «رویدادمحور» — دانشجو هیچ درخواستی باز نمی‌کند؛ با قطعی‌شدن
//  آخرین نمره، سیستم خودش پرونده را باز و مراحل را جلو می‌برد.
// ═══════════════════════════════════════════════════════════════════

/** دپارتمان‌های تسویه‌حساب — قابل تعریف از پنل مدیر (هیچ فهرست ثابتی در کد نیست) */
export const clearance_departments = pgTable('clearance_departments', {
  id: serial('id').primaryKey(),
  code: varchar('code', { length: 40 }).notNull().unique(),   // LIBRARY / FINANCE / DORMITORY / …
  title: varchar('title', { length: 120 }).notNull(),
  /** منبع بررسی خودکار: NONE (کارشناس) | FINANCE_LEDGER (دفتر مالی) | HTTP_API (سرویس بیرونی) */
  autoCheck: varchar('autoCheck', { length: 30 }).notNull().default('NONE'),
  apiUrl: varchar('apiUrl', { length: 500 }),                 // برای HTTP_API
  responsibleRoleCode: varchar('responsibleRoleCode', { length: 40 }),
  sortOrder: integer('sortOrder').notNull().default(100),
  isActive: integer('isActive').notNull().default(1),
  hint: text('hint'),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

/** پروندهٔ فارغ‌التحصیلی هر دانشجو (یک ردیف به‌ازای هر دانشجو) */
export const graduation_audits = pgTable('graduation_audits', {
  id: serial('id').primaryKey(),
  studentId: integer('studentId').notNull().references(() => students.id),
  // CATALOG_REVIEW → HEAD_APPROVAL → IRANDOC_VERIFICATION → CLEARANCE → FINAL_DOCS → READY_TO_ISSUE → ISSUED
  workflowStatus: varchar('workflowStatus', { length: 40 }).notNull().default('CATALOG_REVIEW'),
  // ── نتیجهٔ تطبیق خودکار با سرفصل ──
  requiredUnits: numeric('requiredUnits', { precision: 6, scale: 2 }).default('0'),
  passedUnits: numeric('passedUnits', { precision: 6, scale: 2 }).default('0'),
  gpa: numeric('gpa', { precision: 4, scale: 2 }),
  missingCourses: jsonb('missingCourses'),                    // [{code,title,units}]
  catalogOk: integer('catalogOk').notNull().default(0),
  // ── تأیید مدیر گروه ──
  headApprovalStatus: integer('headApprovalStatus').notNull().default(0),
  headApprovedBy: integer('headApprovedBy'),
  headApprovedAt: timestamp('headApprovedAt'),
  headNote: text('headNote'),
  // ── ایرانداک (ارشد/دکتری) ──
  thesisRequired: integer('thesisRequired').notNull().default(0),
  thesisTitle: varchar('thesisTitle', { length: 300 }),
  irandocTrackingCode: varchar('irandocTrackingCode', { length: 60 }),
  irandocSimilarityScore: numeric('irandocSimilarityScore', { precision: 5, scale: 2 }),
  irandocStatus: varchar('irandocStatus', { length: 30 }).default('PENDING'), // PENDING|PASSED|REJECTED|SKIPPED
  irandocCheckedAt: timestamp('irandocCheckedAt'),
  // ── درخواست کد صحت در سامانهٔ سجاد (اقدام خودِ دانشجو، پیش از کارشناس صدور) ──
  sajjadStatus: varchar('sajjadStatus', { length: 30 }).default('PENDING'),   // PENDING|SUBMITTED|CONFIRMED|SKIPPED
  sajjadRequestCode: varchar('sajjadRequestCode', { length: 60 }),            // کد رهگیری درخواست دانشجو در سجاد
  sajjadRequestedAt: timestamp('sajjadRequestedAt'),
  sajjadConfirmedAt: timestamp('sajjadConfirmedAt'),
  // ── مدارک پایانی که فقط اینجا از دانشجو خواسته می‌شود ──
  photoDocumentId: integer('photoDocumentId'),
  stampFeePaid: integer('stampFeePaid').notNull().default(0),
  stampFeeAmount: numeric('stampFeeAmount', { precision: 12, scale: 0 }).default('0'),
  finalDocsAt: timestamp('finalDocsAt'),
  // ── عمومی ──
  graduationTermId: integer('graduationTermId').references(() => academic_terms.id),
  note: text('note'),
  startedAt: timestamp('startedAt').defaultNow(),
  lastEventAt: timestamp('lastEventAt').defaultNow(),
  completedAt: timestamp('completedAt'),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
}, (t) => ({ uq: unique('uq_graduation_audits_student').on(t.studentId) }));

/** پیشرفت پایان‌نامه (فاز ۱ تا ۳) — برای مقاطع ارشد/دکتری */
export const thesis_progress = pgTable('thesis_progress', {
  id: serial('id').primaryKey(),
  auditId: integer('auditId').notNull().references(() => graduation_audits.id),
  studentId: integer('studentId').notNull().references(() => students.id),

  // Phase 1: Supervisor & Title
  supervisorId: integer('supervisorId').references(() => staff.id),
  advisorId: integer('advisorId').references(() => staff.id),
  titleFa: varchar('titleFa', { length: 300 }),
  titleEn: varchar('titleEn', { length: 300 }),
  keywords: text('keywords'),
  abstract: text('abstract'),

  // Irandoc prior-check
  irandocPriorTracking: varchar('irandocPriorTracking', { length: 60 }),
  irandocPriorSimilarity: numeric('irandocPriorSimilarity', { precision: 5, scale: 2 }),
  irandocPriorStatus: varchar('irandocPriorStatus', { length: 30 }).default('PENDING'), // PENDING|PASSED|REJECTED|SKIPPED
  irandocPriorCheckedAt: timestamp('irandocPriorCheckedAt'),

  // Phase 2: Proposal
  proposalFileId: integer('proposalFileId'),
  proposalSubmittedAt: timestamp('proposalSubmittedAt'),
  proposalSimilarity: numeric('proposalSimilarity', { precision: 5, scale: 2 }),
  proposalStatus: varchar('proposalStatus', { length: 30 }).default('NOT_STARTED'), // NOT_STARTED|SUBMITTED|SIMILARITY_CHECK|SIMILARITY_PASSED|SIMILARITY_HIGH|EXPERT_REVIEW|APPROVED|REJECTED|PRIOR_REJECTED
  proposalApprovedAt: timestamp('proposalApprovedAt'),
  proposalApprovedBy: integer('proposalApprovedBy').references(() => users.id),

  // Irandoc upload after approval
  irandocUploadTracking: varchar('irandocUploadTracking', { length: 60 }),
  irandocUploadStatus: varchar('irandocUploadStatus', { length: 30 }).default('PENDING'), // PENDING|UPLOADED|CERTIFICATE_ISSUED
  irandocCertificateFileId: integer('irandocCertificateFileId'),
  irandocUploadedAt: timestamp('irandocUploadedAt'),

  // Phase 3: Progress Reports
  lastProgressReportAt: timestamp('lastProgressReportAt'),
  nextProgressReportDue: timestamp('nextProgressReportDue'),
  progressReportCount: integer('progressReportCount').default(0),

  // Defense Request
  defenseRequestedAt: timestamp('defenseRequestedAt'),
  defenseRequestStatus: varchar('defenseRequestStatus', { length: 30 }).default('NOT_REQUESTED'), // NOT_REQUESTED|SUPERVISOR_REVIEW|SUPERVISOR_REJECTED|EXPERT_REVIEW|SCHEDULED|CONDUCTED|PASSED|FAILED
  defenseRoomId: integer('defenseRoomId').references(() => classrooms.id),
  defenseScheduledAt: timestamp('defenseScheduledAt'),
  defenseConductedAt: timestamp('defenseConductedAt'),
  defenseResult: varchar('defenseResult', { length: 30 }), // PASSED|FAILED|CONDITIONAL
  defenseNote: text('defenseNote'),
  defenseAttemptCount: integer('defenseAttemptCount').default(0),

  //Scientific output gate (خروجی علمی)
  scientificOutputApproved: integer('scientificOutputApproved').default(0),
  scientificOutputNote: text('scientificOutputNote'),
  scientificOutputApprovedAt: timestamp('scientificOutputApprovedAt'),
  scientificOutputApprovedBy: integer('scientificOutputApprovedBy').references(() => users.id),

  // Final Thesis
  finalThesisFileId: integer('finalThesisFileId'),
  finalThesisSubmittedAt: timestamp('finalThesisSubmittedAt'),
  finalIrandocTracking: varchar('finalIrandocTracking', { length: 60 }),
  finalIrandocSimilarity: numeric('finalIrandocSimilarity', { precision: 5, scale: 2 }),
  finalIrandocStatus: varchar('finalIrandocStatus', { length: 30 }).default('PENDING'), // PENDING|PASSED|REJECTED
  finalIrandocCheckedAt: timestamp('finalIrandocCheckedAt'),

  // Jury
  juryChairId: integer('juryChairId').references(() => staff.id),
  jurySupervisorId: integer('jurySupervisorId').references(() => staff.id),
  juryInternalId: integer('juryInternalId').references(() => staff.id),
  juryExternalId: integer('juryExternalId').references(() => staff.id),

  createdAt: timestamp('createdAt').defaultNow(),
  updatedAt: timestamp('updatedAt').defaultNow(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
}, (t) => ({
  uq: unique('uq_thesis_progress_audit').on(t.auditId),
  idxStudent: index('idx_thesis_progress_student').on(t.studentId),
  idxStatus: index('idx_thesis_progress_status').on(t.proposalStatus, t.defenseRequestStatus),
}));

/** گزارش‌های پیشرفت ۳/۶ ماهه */
export const thesis_progress_reports = pgTable('thesis_progress_reports', {
  id: serial('id').primaryKey(),
  thesisProgressId: integer('thesisProgressId').notNull().references(() => thesis_progress.id, { onDelete: 'cascade' }),
  studentId: integer('studentId').notNull().references(() => students.id),
  reportPeriodStart: date('reportPeriodStart').notNull(),
  reportPeriodEnd: date('reportPeriodEnd').notNull(),
  reportText: text('reportText').notNull(),
  supervisorConfirmed: integer('supervisorConfirmed').default(0),
  supervisorConfirmedAt: timestamp('supervisorConfirmedAt'),
  fileId: integer('fileId'),
  createdAt: timestamp('createdAt').defaultNow(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
}, (t) => ({
  uq: unique('uq_thesis_report_period').on(t.thesisProgressId, t.reportPeriodStart, t.reportPeriodEnd),
}));

/** استخر هیأت داوران دفاع (برای تخصیص خودکار) */
export const defense_jury_pools = pgTable('defense_jury_pools', {
  id: serial('id').primaryKey(),
  departmentCode: varchar('departmentCode', { length: 40 }).notNull(),
  majorId: integer('majorId').references(() => majors.id),
  chairId: integer('chairId').references(() => staff.id),
  internalIds: integer('internalIds').array().default(sql`'{}'`),
  externalIds: integer('externalIds').array().default(sql`'{}'`),
  roomId: integer('roomId').references(() => classrooms.id),
  isActive: integer('isActive').default(1),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

/** جلسات دفاع (برنامه‌ریزی شده) */
export const defense_sessions = pgTable('defense_sessions', {
  id: serial('id').primaryKey(),
  thesisProgressId: integer('thesisProgressId').notNull().references(() => thesis_progress.id),
  studentId: integer('studentId').notNull().references(() => students.id),
  scheduledAt: timestamp('scheduledAt').notNull(),
  roomId: integer('roomId').references(() => classrooms.id),
  chairId: integer('chairId').references(() => staff.id),
  supervisorId: integer('supervisorId').references(() => staff.id),
  internalId: integer('internalId').references(() => staff.id),
  externalId: integer('externalId').references(() => staff.id),
  status: varchar('status', { length: 30 }).default('SCHEDULED'), // SCHEDULED|CONDUCTED|CANCELLED|RESCHEDULED
  result: varchar('result', { length: 30 }), // PASSED|FAILED|CONDITIONAL
  /** مواد ۳۶ و ۴۸: نمرهٔ کیفی (خارج از معدل) و تاریخ دفاع = تاریخ دانشآموختگی */
  qualitativeGrade: varchar('qualitativeGrade', { length: 50 }),
  defenseDate: varchar('defenseDate', { length: 10 }),
  minutes: text('minutes'),
  createdAt: timestamp('createdAt').defaultNow(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
}, (t) => ({
  uq: unique('uq_defense_session_progress').on(t.thesisProgressId),
}));

// ══════════════════════════════════════════════════════════════════════
//  پایان‌نامه — فاز ۰/۱: سهمیهٔ راهنمایی، حوزهٔ پژوهشی، درخواست و اعضا
//  جداول افزایشی‌اند؛ جریان فعلی thesis_progress دست‌نخورده می‌ماند و
//  فعال‌سازی رفتار جدید فقط با کلیدهای THESIS_* انجام می‌شود.
// ══════════════════════════════════════════════════════════════════════

/**
 * سهمیهٔ سالانهٔ راهنمایی هر استاد در هر رشته.
 * `majorId` عمداً NOT NULL است تا یکتایی (دانشگاه، سال، رشته، استاد) در
 * PostgreSQL بدون ترفند NULLS NOT DISTINCT درست کار کند.
 */
export const thesis_supervisor_quotas = pgTable('thesis_supervisor_quotas', {
  id: serial('id').primaryKey(),
  universityId: integer('universityId').notNull().references(() => universities.id),
  academicYear: integer('academicYear').notNull(),
  majorId: integer('majorId').notNull().references(() => majors.id),
  supervisorStaffId: integer('supervisorStaffId').notNull().references(() => staff.id),

  proposedCapacity: integer('proposedCapacity').notNull().default(0),
  approvedCapacity: integer('approvedCapacity'),
  /** رزروهای فعال (در انتظار تصمیم استاد) — با قفل ردیف به‌روز می‌شود */
  reservedCount: integer('reservedCount').notNull().default(0),
  /** تخصیص‌های تأییدشدهٔ جدید */
  confirmedCount: integer('confirmedCount').notNull().default(0),
  /** دانشجویان موجود پیش از فعال‌سازی سهمیه — برای نمایش و آشتی‌سازی */
  legacyConfirmedCount: integer('legacyConfirmedCount').notNull().default(0),

  status: varchar('status', { length: 30 }).notNull().default('DRAFT'), // DRAFT|PROPOSED|APPROVED|REJECTED|SUSPENDED
  /** ردیف ساخته‌شده از دادهٔ قدیمی؛ سقف آن ممکن است کمتر از مصرف واقعی باشد */
  isLegacy: integer('isLegacy').notNull().default(0),

  proposedByUserId: integer('proposedByUserId').references(() => users.id),
  proposedAt: timestamp('proposedAt'),
  reviewedByUserId: integer('reviewedByUserId').references(() => users.id),
  reviewedAt: timestamp('reviewedAt'),
  reviewNote: text('reviewNote'),

  createdAt: timestamp('createdAt').defaultNow(),
  updatedAt: timestamp('updatedAt').defaultNow(),
}, (t) => [
  unique('uq_thesis_quota_scope').on(t.universityId, t.academicYear, t.majorId, t.supervisorStaffId),
  index('idx_thesis_quota_supervisor').on(t.supervisorStaffId, t.academicYear, t.status),
  index('idx_thesis_quota_major').on(t.universityId, t.academicYear, t.majorId, t.status),
]);

/** حوزهٔ پژوهشی اعلام‌شدهٔ استاد برای یک سهمیه (انتخاب دانشجو اختیاری است) */
export const thesis_supervisor_research_areas = pgTable('thesis_supervisor_research_areas', {
  id: serial('id').primaryKey(),
  universityId: integer('universityId').notNull().references(() => universities.id),
  quotaId: integer('quotaId').references(() => thesis_supervisor_quotas.id, { onDelete: 'cascade' }),
  supervisorStaffId: integer('supervisorStaffId').notNull().references(() => staff.id),
  academicYear: integer('academicYear').notNull(),
  majorId: integer('majorId').notNull().references(() => majors.id),
  title: varchar('title', { length: 200 }).notNull(),
  description: text('description'),
  keywords: text('keywords'),
  isActive: integer('isActive').notNull().default(1),
  sortOrder: integer('sortOrder').notNull().default(0),
  createdAt: timestamp('createdAt').defaultNow(),
  updatedAt: timestamp('updatedAt').defaultNow(),
}, (t) => [
  index('idx_thesis_area_supervisor').on(t.supervisorStaffId, t.academicYear, t.isActive),
  index('idx_thesis_area_quota').on(t.quotaId, t.sortOrder),
]);

/** درخواست/رزرو دانشجو برای راهنمایی — چرخهٔ وضعیت در thesis/types.ts */
export const thesis_supervision_requests = pgTable('thesis_supervision_requests', {
  id: serial('id').primaryKey(),
  universityId: integer('universityId').notNull().references(() => universities.id),
  studentId: integer('studentId').notNull().references(() => students.id),
  thesisProgressId: integer('thesisProgressId').references(() => thesis_progress.id, { onDelete: 'set null' }),
  quotaId: integer('quotaId').notNull().references(() => thesis_supervisor_quotas.id),
  academicYear: integer('academicYear').notNull(),
  termId: integer('termId').references(() => academic_terms.id),
  majorId: integer('majorId').notNull().references(() => majors.id),

  requestedSupervisorStaffId: integer('requestedSupervisorStaffId').notNull().references(() => staff.id),
  requestedResearchAreaId: integer('requestedResearchAreaId').references(() => thesis_supervisor_research_areas.id, { onDelete: 'set null' }),

  titleFa: varchar('titleFa', { length: 300 }),
  titleEn: varchar('titleEn', { length: 300 }),
  abstractText: text('abstractText'),
  keywords: text('keywords'),

  status: varchar('status', { length: 30 }).notNull().default('SUBMITTED'), // SUBMITTED|SUPERVISOR_APPROVED|SUPERVISOR_REJECTED|CONFIRMED|CANCELLED|EXPIRED|SUPERSEDED
  supervisorDecisionByUserId: integer('supervisorDecisionByUserId').references(() => users.id),
  supervisorDecisionAt: timestamp('supervisorDecisionAt'),
  supervisorDecisionNote: text('supervisorDecisionNote'),
  reviewedByUserId: integer('reviewedByUserId').references(() => users.id),
  reviewedAt: timestamp('reviewedAt'),
  reviewNote: text('reviewNote'),

  /** درخواست جایگزین (تغییر استاد) — زنجیرهٔ تغییرات را نگه می‌دارد */
  supersedesRequestId: integer('supersedesRequestId').references((): AnyPgColumn => thesis_supervision_requests.id, { onDelete: 'set null' }),
  /** عکس فوری نتیجهٔ کنترل صلاحیت (اخذ درس THESIS، ترم، رشته) */
  eligibilitySnapshotJson: jsonb('eligibilitySnapshotJson'),

  createdAt: timestamp('createdAt').defaultNow(),
  updatedAt: timestamp('updatedAt').defaultNow(),
}, (t) => [
  index('idx_thesis_request_student').on(t.studentId, t.status),
  index('idx_thesis_request_supervisor').on(t.requestedSupervisorStaffId, t.status),
  index('idx_thesis_request_quota').on(t.quotaId, t.status),
  // هر دانشجو در هر سال تحصیلی فقط یک درخواست فعال دارد.
  uniqueIndex('uq_thesis_request_active_student')
    .on(t.studentId, t.academicYear)
    .where(sql`"status" IN ('SUBMITTED','SUPERVISOR_APPROVED','CONFIRMED')`),
]);

/** اعضای راهنمایی/مشاورهٔ یک پایان‌نامه (چند راهنما/مشاور با درصد مشارکت) */
export const thesis_supervision_members = pgTable('thesis_supervision_members', {
  id: serial('id').primaryKey(),
  universityId: integer('universityId').notNull().references(() => universities.id),
  thesisProgressId: integer('thesisProgressId').notNull().references(() => thesis_progress.id, { onDelete: 'cascade' }),
  requestId: integer('requestId').references(() => thesis_supervision_requests.id, { onDelete: 'set null' }),
  staffId: integer('staffId').notNull().references(() => staff.id),
  role: varchar('role', { length: 30 }).notNull(), // SUPERVISOR|CO_SUPERVISOR|ADVISOR_1|ADVISOR_2
  contributionPercent: numeric('contributionPercent', { precision: 5, scale: 2 }).notNull().default('100'),
  isActive: integer('isActive').notNull().default(1),
  createdAt: timestamp('createdAt').defaultNow(),
}, (t) => [
  unique('uq_thesis_member_role').on(t.thesisProgressId, t.staffId, t.role),
  index('idx_thesis_member_staff').on(t.staffId, t.isActive),
]);

/** پیوست‌های درخواست راهنمایی — فایل‌های دانشجو (پیشینهٔ تحقیق و …) روی یک درخواست */
export const thesis_request_attachments = pgTable('thesis_request_attachments', {
  id: serial('id').primaryKey(),
  universityId: integer('universityId').notNull().references(() => universities.id),
  requestId: integer('requestId').notNull().references(() => thesis_supervision_requests.id, { onDelete: 'cascade' }),
  documentId: integer('documentId').notNull().references(() => student_documents.id, { onDelete: 'cascade' }),
  label: varchar('label', { length: 150 }),
  createdAt: timestamp('createdAt').defaultNow(),
}, (t) => [
  unique('uq_thesis_req_att').on(t.requestId, t.documentId),
  index('idx_thesis_req_att_request').on(t.requestId),
  index('idx_thesis_req_att_doc').on(t.documentId),
]);

/** تاریخچهٔ گذارهای وضعیت درخواست — برای کارتابل و حسابرسی */
export const thesis_supervision_request_events = pgTable('thesis_supervision_request_events', {
  id: serial('id').primaryKey(),
  universityId: integer('universityId').notNull().references(() => universities.id),
  requestId: integer('requestId').notNull().references(() => thesis_supervision_requests.id, { onDelete: 'cascade' }),
  fromStatus: varchar('fromStatus', { length: 30 }),
  toStatus: varchar('toStatus', { length: 30 }).notNull(),
  actorUserId: integer('actorUserId').references(() => users.id),
  note: text('note'),
  createdAt: timestamp('createdAt').defaultNow(),
}, (t) => [
  index('idx_thesis_request_event_request').on(t.requestId, t.createdAt),
]);

/** تاریخچهٔ گذارهای وضعیت سهمیه — پیشنهاد/تأیید/رد/تعلیق */
export const thesis_quota_events = pgTable('thesis_quota_events', {
  id: serial('id').primaryKey(),
  universityId: integer('universityId').notNull().references(() => universities.id),
  quotaId: integer('quotaId').notNull().references(() => thesis_supervisor_quotas.id, { onDelete: 'cascade' }),
  fromStatus: varchar('fromStatus', { length: 30 }),
  toStatus: varchar('toStatus', { length: 30 }).notNull(),
  actorUserId: integer('actorUserId').references(() => users.id),
  note: text('note'),
  createdAt: timestamp('createdAt').defaultNow(),
}, (t) => [
  index('idx_thesis_quota_event_quota').on(t.quotaId, t.createdAt),
]);

/** لاگ استعلام‌های ایرانداک */
export const irandoc_logs = pgTable('irandoc_logs', {
  id: serial('id').primaryKey(),
  thesisProgressId: integer('thesisProgressId').references(() => thesis_progress.id),
  studentId: integer('studentId').notNull().references(() => students.id),
  checkType: varchar('checkType', { length: 30 }).notNull(), // PRIOR|PROPOSAL|FINAL
  trackingCode: varchar('trackingCode', { length: 60 }),
  title: varchar('title', { length: 300 }),
  similarityPercentage: numeric('similarityPercentage', { precision: 5, scale: 2 }),
  decision: varchar('decision', { length: 30 }), // AUTO_APPROVE|MANUAL_REVIEW|REJECT
  rawResponse: jsonb('rawResponse'),
  checkedAt: timestamp('checkedAt').defaultNow(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
}, (t) => ({
  idxStudentType: index('idx_irandoc_logs_student_type').on(t.studentId, t.checkType),
}));

/** چک‌لیست تسویه‌حساب موازی (یک ردیف به‌ازای هر دپارتمان برای هر دانشجو) */
export const clearance_checklist = pgTable('clearance_checklist', {
  id: serial('id').primaryKey(),
  studentId: integer('studentId').notNull().references(() => students.id),
  auditId: integer('auditId').references(() => graduation_audits.id),
  department: varchar('department', { length: 40 }).notNull(),
  status: varchar('status', { length: 20 }).notNull().default('PENDING'), // PENDING|CLEARED|HAS_DEBT|WAIVED
  amountDue: numeric('amountDue', { precision: 14, scale: 0 }).default('0'),
  detail: text('detail'),
  autoChecked: integer('autoChecked').notNull().default(0),
  resolvedBy: integer('resolvedBy'),
  resolvedAt: timestamp('resolvedAt'),
  notifiedAt: timestamp('notifiedAt'),
  createdAt: timestamp('createdAt').defaultNow(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
}, (t) => ({ uq: unique('uq_clearance_checklist').on(t.studentId, t.department) }));

/** مدارک صادرشده: گواهینامهٔ موقت، دانشنامه، ریزنمرات رسمی */
export const issued_degrees = pgTable('issued_degrees', {
  id: serial('id').primaryKey(),
  studentId: integer('studentId').notNull().references(() => students.id),
  degreeType: varchar('degreeType', { length: 30 }).notNull(), // TEMPORARY|PERMANENT|TRANSCRIPT
  serialNo: varchar('serialNo', { length: 60 }).notNull().unique(),
  verifyCode: varchar('verifyCode', { length: 40 }).notNull().unique(), // مبنای QR استعلام عمومی
  ministryVerificationCode: varchar('ministryVerificationCode', { length: 60 }), // کد صحت وزارت علوم
  documentHash: varchar('documentHash', { length: 255 }).notNull(),
  snapshot: jsonb('snapshot'),                                 // نام، رشته، معدل، تاریخ — لحظهٔ صدور
  issuedByUserId: integer('issuedByUserId'),
  issuedAt: timestamp('issuedAt').defaultNow().notNull(),
  isDelivered: integer('isDelivered').notNull().default(0),
  deliveredAt: timestamp('deliveredAt'),
  deliveredTo: varchar('deliveredTo', { length: 150 }),
  revokedAt: timestamp('revokedAt'),
  revokeReason: text('revokeReason'),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

/** ستون باینری (bytea) برای نگه‌داری فایل ورد قالب در همان ردیف تعریف. */
const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() { return 'bytea'; },
});

/**
 * «قالب اسناد» — تعریف سراسری قالبِ هر نوع سند رسمی (نه فقط مدرک پایانی).
 *
 * چرا سراسری: انواع سند (گواهی اشتغال به تحصیل، گواهی موقت، دانشنامه،
 * ریزنمرات) هر یک قالب و چیدمان خودشان را دارند و مدیر باید بتواند بدون
 * تغییر کد، قالب جدید طراحی/آپلود کند.
 *
 * دو نوع قالب: HTML (ویرایشگر داخلی) و DOCX (فایل ورد — mail merge).
 * منبع QR: `qrSource` = AUTO | CUSTOM | NONE؛ در حالت CUSTOM نشانی از
 * `qrUrlTemplate` (با placeholder) ساخته می‌شود و محل چاپ آن با `{{qr}}`
 * در HTML یا `{{%qr}}` در Word تعیین می‌شود — کاملاً جابه‌جاشدنی.
 *
 * یکتایی: هر نوع سند در هر دانشگاه فقط یک تعریف (ردیف universityId تهی =
 * سراسری). نبودِ ردیف = قالب پیش‌فرض کد (`DEFAULT_DOC_TEMPLATES`).
 */
export const doc_template_defs = pgTable('doc_template_defs', {
  id: serial('id').primaryKey(),
  code: varchar('code', { length: 40 }).notNull(),                 // نوع سند: ENROLLMENT_CERT | GRAD_DIPLOMA | ...
  title: varchar('title', { length: 150 }).notNull(),
  templateHtml: text('templateHtml').notNull(),
  templateKind: varchar('templateKind', { length: 10 }).notNull().default('HTML'),
  templateDocx: bytea('templateDocx'),
  docxFileName: varchar('docxFileName', { length: 200 }),
  docxSize: integer('docxSize'),
  docxUpdatedAt: timestamp('docxUpdatedAt'),
  /** منبع QR: AUTO (پیش‌فرض نوع سند) | CUSTOM (از qrUrlTemplate) | NONE */
  qrSource: varchar('qrSource', { length: 10 }).notNull().default('AUTO'),
  qrUrlTemplate: varchar('qrUrlTemplate', { length: 500 }),
  orientation: varchar('orientation', { length: 10 }).notNull().default('portrait'),
  paperSize: varchar('paperSize', { length: 10 }).notNull().default('A4'),
  requiresMinistryCode: integer('requiresMinistryCode').notNull().default(0),
  isActive: integer('isActive').notNull().default(1),
  sortOrder: integer('sortOrder').notNull().default(100),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  updatedByUserId: integer('updatedByUserId'),
  createdAt: timestamp('createdAt').defaultNow().notNull(),
  updatedAt: timestamp('updatedAt').defaultNow().notNull(),
}, (t) => ({
  uqUniCode: uniqueIndex('uq_doc_template_defs_uni_code').on(sql`COALESCE(${t.universityId}, 0)`, t.code),
  codeIdx: index('idx_doc_template_defs_code').on(t.code),
})); /** پروفایل دانش‌آموخته (پورتال آلومنای) */
export const alumni_profiles = pgTable('alumni_profiles', {
  id: serial('id').primaryKey(),
  studentId: integer('studentId').notNull().references(() => students.id),
  employmentStatus: varchar('employmentStatus', { length: 40 }), // EMPLOYED|SEEKING|STUDYING|SELF_EMPLOYED
  organization: varchar('organization', { length: 150 }),
  jobTitle: varchar('jobTitle', { length: 150 }),
  contactEmail: varchar('contactEmail', { length: 150 }),
  contactMobile: varchar('contactMobile', { length: 11 }),
  linkedinUrl: varchar('linkedinUrl', { length: 300 }),
  allowContact: integer('allowContact').notNull().default(1),
  updatedAt: timestamp('updatedAt').defaultNow(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
}, (t) => ({ uq: unique('uq_alumni_profiles_student').on(t.studentId) }));

/** درخواست‌های خدمات دانش‌آموختگان (ریزنمرات رسمی، آزادسازی مدرک، تأییدیه ترجمه) */
export const alumni_requests = pgTable('alumni_requests', {
  id: serial('id').primaryKey(),
  studentId: integer('studentId').notNull().references(() => students.id),
  requestType: varchar('requestType', { length: 40 }).notNull(), // OFFICIAL_TRANSCRIPT|DEGREE_RELEASE|TRANSLATION_CONFIRM|DUPLICATE_DEGREE
  trackingCode: varchar('trackingCode', { length: 30 }).notNull().unique(),
  status: varchar('status', { length: 30 }).notNull().default('AWAITING_PAYMENT'), // AWAITING_PAYMENT|PAID|IN_REVIEW|DONE|REJECTED
  fee: numeric('fee', { precision: 12, scale: 0 }).default('0'),
  paidAt: timestamp('paidAt'),
  ledgerId: integer('ledgerId'),
  destination: varchar('destination', { length: 200 }),        // دارالترجمه / سازمان مقصد
  description: text('description'),
  resultFileUrl: varchar('resultFileUrl', { length: 500 }),
  handledBy: integer('handledBy'),
  adminNote: text('adminNote'),
  createdAt: timestamp('createdAt').defaultNow(),
  updatedAt: timestamp('updatedAt').defaultNow(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

// ═══ کانال‌های اعلان بیرونی (پیامک و پیام‌رسان‌ها) ═══

/** نشانی هر کاربر در هر پیام‌رسان (شناسهٔ چت ربات) — کاربر خودش ثبت می‌کند */
export const notification_channels = pgTable('notification_channels', {
  id: serial('id').primaryKey(),
  userId: integer('userId').notNull().references(() => users.id),
  channel: varchar('channel', { length: 20 }).notNull(),      // SMS|TELEGRAM|BALE|EITAA
  address: varchar('address', { length: 120 }).notNull(),     // شمارهٔ موبایل یا chat id
  isActive: integer('isActive').notNull().default(1),
  verifiedAt: timestamp('verifiedAt'),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  createdAt: timestamp('createdAt').defaultNow()
}, (t) => ({ uq: unique('uq_notification_channels').on(t.userId, t.channel) }));

// ═══ توکن‌های اتصال پیام‌رسان (پیوند امن بدون رمز عبور در چت) ═══
//
//  جریان: کاربر وارد پورتال می‌شود → mintLinkToken (کد انسانی + دیپ‌لینک)
//  → در بات /start <token> می‌فرستد (poll worker ثبت PENDING می‌کند)
//  → کاربر در پورتال confirmLink را می‌زند → verifiedAt=now.
//  کد/توکن خام هرگز ذخیره نمی‌شود؛ فقط sha256 آن‌ها.
export const messenger_link_tokens = pgTable('messenger_link_tokens', {
  id: serial('id').primaryKey(),
  userId: integer('userId').notNull().references(() => users.id, { onDelete: 'cascade' }),
  channel: varchar('channel', { length: 20 }).notNull(),      // TELEGRAM|BALE|EITAA (SOROUSH|IGAP فریز)
  tokenHash: varchar('tokenHash', { length: 64 }).notNull(),  // sha256 hex توکن کامل دیپ‌لینک
  codeHash: varchar('codeHash', { length: 64 }).notNull(),    // sha256 hex کد انسانی کوتاه
  pendingChatId: varchar('pendingChatId', { length: 64 }),    // chatId ثبت‌شده از پیام /start (تا تأیید نهایی)
  expiresAt: timestamp('expiresAt').notNull(),
  usedAt: timestamp('usedAt'),
  attempts: integer('attempts').notNull().default(0),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  createdAt: timestamp('createdAt').defaultNow(),
}, (t) => ({
  tokenHx: index('ix_messenger_link_tokens_token').on(t.tokenHash),
  codeHx: index('ix_messenger_link_tokens_code').on(t.codeHash),
}));

// ═══ آفست poll پیام‌رسان‌ها (getUpdates بله/ایتا) ═══
export const messenger_poll_offsets = pgTable('messenger_poll_offsets', {
  channel: varchar('channel', { length: 20 }).primaryKey(),   // BALE|EITAA
  offset: integer('offset').notNull().default(0),
  updatedAt: timestamp('updatedAt').defaultNow(),
});

// ═══ رویدادهای موتور گردش کار (Workflow Event Bus) ═══
// موتور BPM فقط وضعیت‌ها را جابه‌جا می‌کند؛ اثر تجاری هر فرایند (مثلاً ثبت درس
// تطبیق‌داده‌شده در کارنامه) در «هندلر» همان ماژول اجرا می‌شود. رویداد پیش از
// commitِ تراکنشِ گردش کار به‌صورت PENDING ثبت می‌شود تا اگر سرویس وسط کار
// خاموش شد، رد آن در دیتابیس باشد و بتوان دوباره اجرا/واگرد کرد.

/** رویدادهای شلیک‌شده توسط موتور گردش کار و نتیجهٔ پردازش هر هندلر */
export const workflow_events = pgTable('workflow_events', {
  id: serial('id').primaryKey(),
  requestId: integer('requestId').notNull().references(() => student_requests.id),
  processCode: varchar('processCode', { length: 50 }).notNull(),
  eventCode: varchar('eventCode', { length: 60 }).notNull(),   // WORKFLOW_FINAL_APPROVED | WORKFLOW_REJECTED | ...
  payload: text('payload'),                                   // JSON — دادهٔ مورد نیاز هندلرها
  handler: varchar('handler', { length: 60 }).notNull(),      // نام هندلر (مثلاً COURSE_TRANSFER)
  status: varchar('status', { length: 20 }).notNull().default('PENDING'), // PENDING|PROCESSED|FAILED|SKIPPED
  error: text('error'),
  attempts: integer('attempts').notNull().default(0),
  firedAt: timestamp('firedAt').defaultNow(),
  processedAt: timestamp('processedAt')
});

// ═══ گزارش تحویل پیام‌های بیرونی ═══

/** گزارش تحویل هر پیام بیرونی — برای پیگیری و ممیزی */
export const notification_deliveries = pgTable('notification_deliveries', {
  id: serial('id').primaryKey(),
  userId: integer('userId').notNull().references(() => users.id),
  notificationId: integer('notificationId'),
  eventCode: varchar('eventCode', { length: 60 }),
  channel: varchar('channel', { length: 20 }).notNull(),
  target: varchar('target', { length: 120 }),
  status: varchar('status', { length: 20 }).notNull(),        // SENT|FAILED|SKIPPED
  providerRef: varchar('providerRef', { length: 120 }),
  error: text('error'),
  body: text('body'),
  durationMs: integer('durationMs'),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  createdAt: timestamp('createdAt').defaultNow()
});

// ═══ حافظهٔ گزارش‌های تحلیلی (BI Snapshot Cache) ═══
// گزارش‌های هوش تجاری (داشبورد مدیریتی، تحلیل امکانات، ابر کلمات) روی کل
// پاسخ‌های ارزشیابی محاسبه می‌شوند. در پایان ترم این حجم زیاد است، پس نتیجه
// اینجا کش می‌شود: خواندن داشبورد = یک SELECT، و محاسبهٔ سنگین فقط توسط
// job زمان‌بندی‌شده (/api/cron/bi-refresh) یا اولین درخواستِ منقضی‌شده انجام
// می‌شود. هرگز در حلقهٔ رویداد سرور وب پردازش متن اجرا نمی‌شود.

/** نتیجهٔ کش‌شدهٔ یک گزارش تحلیلی */
export const analytics_snapshots = pgTable('analytics_snapshots', {
  id: serial('id').primaryKey(),
  cacheKey: varchar('cacheKey', { length: 160 }).notNull().unique(),
  reportType: varchar('reportType', { length: 60 }).notNull(),   // MANAGEMENT_OVERVIEW | FACILITIES | WORDCLOUD | ...
  payload: text('payload').notNull(),                            // JSON نتیجه
  rowCount: integer('rowCount'),                                 // برای پایش حجم گزارش
  durationMs: integer('durationMs'),                             // هزینهٔ محاسبهٔ آخرین بار
  computedAt: timestamp('computedAt').notNull().defaultNow(),
  expiresAt: timestamp('expiresAt'),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

// ══════════════════════════════════════════════════════════════════════
//  موتور مالی دانشجویان — تخفیف، حامی (بنیاد)، چک، وام و فرمول تخصیص
//
//  هیچ عنوان، درصد یا مبلغی در کد سخت‌کد نیست: انواع تخفیف، بنیادها و
//  فرمول‌ها همه ردیف دیتابیسی‌اند و از پنل کارشناس مالی مدیریت می‌شوند.
// ══════════════════════════════════════════════════════════════════════

/**
 * انواع تخفیف شهریه — فهرست قابل تنظیم توسط کارشناس مالی.
 * نمونه: رتبهٔ برتر، قهرمان ورزشی، فعال فرهنگی، خانوادهٔ چنددانشجویی.
 */
export const tuition_discount_types = pgTable('tuition_discount_types', {
  id: serial('id').primaryKey(),
  code: varchar('code', { length: 40 }).notNull().unique(),
  title: varchar('title', { length: 150 }).notNull(),
  /** PERCENT = درصدی از شهریه | FIXED = مبلغ ثابت ریالی */
  kind: varchar('kind', { length: 20 }).notNull().default('PERCENT'),
  defaultPercent: numeric('defaultPercent', { precision: 5, scale: 2 }).notNull().default('0'),
  defaultAmount: numeric('defaultAmount', { precision: 12, scale: 0 }).notNull().default('0'),
  /** سقف درصد مجاز؛ NULL = بدون سقف */
  maxPercent: numeric('maxPercent', { precision: 5, scale: 2 }),
  requiresApproval: integer('requiresApproval').notNull().default(1),
  requiresDocument: integer('requiresDocument').notNull().default(0),
  isActive: integer('isActive').notNull().default(1),
  note: text('note'),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  createdAt: timestamp('createdAt').defaultNow()
});

/** اطلاعیه‌های صفحه ورود — universityId خالی = سراسری (همه دانشگاه‌ها) */
export const login_notices = pgTable('login_notices', {
  id: serial('id').primaryKey(),
  universityId: integer('universityId').references(() => universities.id, { onDelete: 'cascade' }),
  title: varchar('title', { length: 150 }).notNull(),
  body: text('body').notNull().default(''),
  kind: varchar('kind', { length: 20 }).notNull().default('info'), // info | warning | important
  isActive: integer('isActive').notNull().default(1),
  sortOrder: integer('sortOrder').notNull().default(0),
  createdAt: timestamp('createdAt').defaultNow(),
  updatedAt: timestamp('updatedAt').defaultNow(),
}, (t) => [
  index('idx_login_notices_scope').on(t.universityId, t.isActive, t.sortOrder),
]);

/** اسلایدهای صفحه ورود — universityId خالی = سراسری؛ imageUrl خالی = گرادیان پیش‌فرض */
export const login_slides = pgTable('login_slides', {
  id: serial('id').primaryKey(),
  universityId: integer('universityId').references(() => universities.id, { onDelete: 'cascade' }),
  title: varchar('title', { length: 150 }).notNull(),
  subtitle: varchar('subtitle', { length: 255 }).notNull().default(''),
  imageUrl: varchar('imageUrl', { length: 500 }).notNull().default(''),
  linkUrl: varchar('linkUrl', { length: 500 }).notNull().default(''),
  isActive: integer('isActive').notNull().default(1),
  sortOrder: integer('sortOrder').notNull().default(0),
  createdAt: timestamp('createdAt').defaultNow(),
  updatedAt: timestamp('updatedAt').defaultNow(),
}, (t) => [
  index('idx_login_slides_scope').on(t.universityId, t.isActive, t.sortOrder),
]);

/** تخفیف تخصیص‌یافته به یک دانشجو (برای یک ترم، یا NULL = همهٔ ترم‌ها) */
export const student_discounts = pgTable('student_discounts', {
  id: serial('id').primaryKey(),
  studentId: integer('studentId').notNull().references(() => students.id),
  termId: integer('termId').references(() => academic_terms.id),
  discountTypeId: integer('discountTypeId').notNull().references(() => tuition_discount_types.id),
  kind: varchar('kind', { length: 20 }).notNull().default('PERCENT'),
  percent: numeric('percent', { precision: 5, scale: 2 }).notNull().default('0'),
  amount: numeric('amount', { precision: 12, scale: 0 }).notNull().default('0'),
  /** روی کدام بخش شهریه اثر بگذارد: FIXED | VARIABLE | BOTH */
  appliesTo: varchar('appliesTo', { length: 20 }).notNull().default('BOTH'),
  status: varchar('status', { length: 20 }).notNull().default('PENDING'), // PENDING | APPROVED | REJECTED
  reason: text('reason'),
  documentUrl: text('documentUrl'),
  approvedBy: integer('approvedBy').references(() => users.id),
  approvedAt: timestamp('approvedAt'),
  createdAt: timestamp('createdAt').defaultNow(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

/** بنیادها و نهادهای حامی — کمیتهٔ امداد، بنیاد شهید، خیرین و … */
export const tuition_sponsors = pgTable('tuition_sponsors', {
  id: serial('id').primaryKey(),
  code: varchar('code', { length: 40 }).notNull().unique(),
  title: varchar('title', { length: 150 }).notNull(),
  contactInfo: text('contactInfo'),
  /** DIRECT = پرداخت مستقیم به دانشگاه | REIMBURSE = دانشجو پرداخت و بنیاد بازپرداخت می‌کند */
  settlementMethod: varchar('settlementMethod', { length: 30 }).notNull().default('DIRECT'),
  isActive: integer('isActive').notNull().default(1),
  note: text('note'),
  createdAt: timestamp('createdAt').defaultNow(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

/** تعهد پرداخت یک بنیاد بابت شهریهٔ یک دانشجو — با بازه زمانی و تفکیک ثابت/متغیر */
export const student_sponsorships = pgTable('student_sponsorships', {
  id: serial('id').primaryKey(),
  studentId: integer('studentId').notNull().references(() => students.id),
  termId: integer('termId').references(() => academic_terms.id), // ترم تحصیلی مرجع (برای جستجو)
  financialTermId: integer('financialTermId').references(() => financial_terms.id), // ترم مالی مرجع
  sponsorId: integer('sponsorId').notNull().references(() => tuition_sponsors.id),
  /** بازه زمانی اثربخشی (نیمسال‌های مالی) */
  startTermId: integer('startTermId').references(() => financial_terms.id),
  endTermId: integer('endTermId').references(() => financial_terms.id),
  /** نوع پوشش: PERCENT = درصدی | FIXED = مبلغ ثابت */
  coverageKind: varchar('coverageKind', { length: 20 }).notNull().default('PERCENT'),
  /** درصد پوشش شهریه ثابت */
  fixedPercent: numeric('fixed_percent', { precision: 5, scale: 2 }).notNull().default('0'),
  /** درصد پوشش شهریه متغیر */
  variablePercent: numeric('variable_percent', { precision: 5, scale: 2 }).notNull().default('0'),
  /** مبلغ ثابت پوشش (اگر coverageKind = FIXED) */
  amount: numeric('amount', { precision: 12, scale: 0 }).notNull().default('0'),
  /** روی کدام بخش شهریه اثر بگذارد: FIXED | VARIABLE | BOTH */
  appliesTo: varchar('appliesTo', { length: 20 }).notNull().default('BOTH'),
  referenceNo: varchar('referenceNo', { length: 80 }),
  status: varchar('status', { length: 20 }).notNull().default('PENDING'), // PENDING | CONFIRMED | REJECTED | PAID
  note: text('note'),
  createdAt: timestamp('createdAt').defaultNow(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
}, (t) => [
  index('idx_student_sponsorships_fin_term').on(t.financialTermId),
  index('idx_student_sponsorships_start_end').on(t.startTermId, t.endTermId),
]);

/** چک‌های دریافتی از دانشجو — مبنای یادآوری پیش از سررسید */
export const payment_cheques = pgTable('payment_cheques', {
  id: serial('id').primaryKey(),
  studentId: integer('studentId').notNull().references(() => students.id),
  termId: integer('termId').references(() => academic_terms.id),
  chequeNo: varchar('chequeNo', { length: 40 }).notNull(),
  bankName: varchar('bankName', { length: 100 }),
  branchCode: varchar('branchCode', { length: 40 }),
  amount: numeric('amount', { precision: 12, scale: 0 }).notNull(),
  dueDate: timestamp('dueDate').notNull(),
  status: varchar('status', { length: 20 }).notNull().default('PENDING'), // PENDING | CLEARED | BOUNCED | CANCELLED
  /** شناسهٔ تراکنش دفتر مالی پس از وصول */
  ledgerTxnId: integer('ledgerTxnId').references(() => student_ledger.id),
  remindedAt: timestamp('remindedAt'),
  clearedAt: timestamp('clearedAt'),
  note: text('note'),
  createdAt: timestamp('createdAt').defaultNow(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

// ══════════════════════════════════════════════════════════════════════
//  درگاه پرداخت آنلاین (POS) — پرداخت شهریه اینترنتی
// ══════════════════════════════════════════════════════════════════════

/** پیکربندی درگاه‌های پرداخت (زرین‌پال، ملت، سامان، پارسیان، پاسارگاد، ...) */
export const payment_gateways = pgTable('payment_gateways', {
  id: serial('id').primaryKey(),
  universityId: integer('universityId').notNull().references((): AnyPgColumn => universities.id),
  code: varchar('code', { length: 40 }).notNull(), // ZARINPAL, MELLAT, SAMAN, PARSIAN, PASARGAD, SADAD, ...
  title: varchar('title', { length: 100 }).notNull(),
  isActive: integer('isActive').notNull().default(1),
  isSandbox: integer('isSandbox').notNull().default(1),
  /** تنظیمات درگاه (JSON): merchantId, terminalId, callbackUrl, apiKey, pin, ... */
  config: jsonb('config').notNull().default('{}'),
  /** اولویت نمایش در لیست درگاه‌ها */
  sortOrder: integer('sortOrder').default(0),
  note: text('note'),
  createdAt: timestamp('createdAt').defaultNow(),
  updatedAt: timestamp('updatedAt').defaultNow(),
}, (t) => [
  unique('uq_payment_gateway_uni_code').on(t.universityId, t.code),
]);

/** تراکنش‌های پرداخت آنلاین — ردیابی کامل از درخواست تا تایید/انصراف */
export const payment_transactions = pgTable('payment_transactions', {
  id: serial('id').primaryKey(),
  universityId: integer('universityId').notNull().references((): AnyPgColumn => universities.id),
  studentId: integer('studentId').notNull().references(() => students.id),
  termId: integer('termId').references(() => academic_terms.id),
  financialTermId: integer('financialTermId').references(() => financial_terms.id),
  gatewayId: integer('gatewayId').notNull().references(() => payment_gateways.id),
  /** مرجع یکتا برای ارجاع به درگاه (Authority/RefId/Token) */
  authority: varchar('authority', { length: 100 }).notNull(),
  /** مبلغ به ریال */
  amount: numeric('amount', { precision: 12, scale: 0 }).notNull(),
  /** توضیحات (مثال: شهریه ترم ۱۴۰۲۱) */
  description: text('description'),
  /** وضعیت تراکنش در سیستم ما */
  status: varchar('status', { length: 20 }).notNull().default('INITIATED'), // INITIATED | REDIRECTED | VERIFIED | FAILED | CANCELLED | EXPIRED
  /** وضعیت برگشتی از درگاه (کد نتیجه) */
  gatewayStatus: varchar('gateway_status', { length: 50 }),
  /** مرجع تراکنش در بانک (RRN/STAN/TransId) */
  bankRefId: varchar('bank_ref_id', { length: 50 }),
  /** کارت번호 (ماسک‌شده) */
  cardPan: varchar('card_pan', { length: 20 }),
  /** پرداخت‌کننده (دانشجو/پدر/مادر/سایر) */
  payerName: varchar('payer_name', { length: 100 }),
  /** موبایل پرداخت‌کننده برای پیامک */
  payerMobile: varchar('payer_mobile', { length: 15 }),
  /** ایمیل پرداخت‌کننده */
  payerEmail: varchar('payer_email', { length: 100 }),
  /** IP آدرس برای امنیتی */
  clientIp: varchar('client_ip', { length: 45 }),
  /** User-Agent برای لاگ */
  userAgent: text('user_agent'),
  /** زمان انقضای Authority (برای چک کردن انقضا) */
  expiresAt: timestamp('expires_at'),
  /** زمان تایید نهایی */
  verifiedAt: timestamp('verified_at'),
  /** شناسه تراکنش در دفتر مالی (student_ledger) پس از تایید */
  ledgerTxnId: integer('ledgerTxnId'),
  createdAt: timestamp('createdAt').defaultNow(),
  updatedAt: timestamp('updatedAt').defaultNow(),
}, (t) => [
  unique('uq_payment_txn_authority').on(t.authority),
  index('idx_payment_txn_student').on(t.studentId),
  index('idx_payment_txn_term').on(t.termId),
  index('idx_payment_txn_fin_term').on(t.financialTermId),
  index('idx_payment_txn_status').on(t.status),
  index('idx_payment_txn_gateway').on(t.gatewayId),
]);

// ══════════════════════════════════════════════════════════════════════
//  ترمینال‌های POS حضوری (کارت‌خوان فیزیکی در دانشگاه)
// ══════════════════════════════════════════════════════════════════════

/** ترمینال‌های POS فیزیکی در واحدهای دانشگاه (صندوق، حسابداری، واحداً و...) */
export const pos_terminals = pgTable('pos_terminals', {
  id: serial('id').primaryKey(),
  universityId: integer('universityId').notNull().references((): AnyPgColumn => universities.id),
  code: varchar('code', { length: 40 }).notNull(), // کد یکتای ترمینال (مثال: POS-FIN-01)
  title: varchar('title', { length: 100 }).notNull(), // نام نمایشی (مثال: ترمینال صندوق مرکزی)
  location: varchar('location', { length: 200 }), // مکان فیزیکی (مثال: ساختمان مدیریت، طبقه ۱، اتاق ۱۰۱)
  gatewayId: integer('gatewayId').notNull().references(() => payment_gateways.id), // درگاه متصل (بانک ملت، پارسیان، ...)
  terminalId: varchar('terminal_id', { length: 50 }).notNull(), // Terminal ID (TID) صادره از بانک
  merchantId: varchar('merchant_id', { length: 50 }).notNull(), // Merchant ID (MID) صادره از بانک
  /** تنظیمات ترمینال (JSON): pinPadSerial, ipAddress, port, baudRate, ... */
  config: jsonb('config').notNull().default('{}'),
  isActive: integer('isActive').notNull().default(1),
  /** آخرین اتصال موفق (heartbeat) */
  lastHeartbeatAt: timestamp('last_heartbeat_at'),
  /** نسخه فریموررم ترمینال */
  firmwareVersion: varchar('firmware_version', { length: 50 }),
  sortOrder: integer('sortOrder').default(0),
  note: text('note'),
  createdAt: timestamp('createdAt').defaultNow(),
  updatedAt: timestamp('updatedAt').defaultNow(),
}, (t) => [
  unique('uq_pos_terminal_uni_code').on(t.universityId, t.code),
  unique('uq_pos_terminal_tid').on(t.terminalId),
  index('idx_pos_terminal_gateway').on(t.gatewayId),
]);

/** تراکنش‌های POS حضوری — کارت‌خوان فیزیکی (Chip/PIN, Contactless, Magstripe) */
export const pos_transactions = pgTable('pos_transactions', {
  id: serial('id').primaryKey(),
  universityId: integer('universityId').notNull().references((): AnyPgColumn => universities.id),
  studentId: integer('studentId').notNull().references(() => students.id),
  termId: integer('termId').references(() => academic_terms.id),
  financialTermId: integer('financialTermId').references(() => financial_terms.id),
  terminalId: integer('terminalId').notNull().references(() => pos_terminals.id),
  /** مرجع یکتا ترمینال (STAN/RRN/TraceNumber) */
  stan: varchar('stan', { length: 20 }).notNull(),
  rrn: varchar('rrn', { length: 20 }),
  /** مبلغ به ریال */
  amount: numeric('amount', { precision: 12, scale: 0 }).notNull(),
  /** نوع تراکنش */
  txnType: varchar('txn_type', { length: 20 }).notNull().default('SALE'), // SALE | REFUND | VOID | SETTLEMENT
  /** روش ورود کارت */
  entryMode: varchar('entry_mode', { length: 20 }).notNull(), // CHIP | CONTACTLESS | MAGSTRIPE | FALLBACK | MANUAL
  /** وضعیت تراکنش */
  status: varchar('status', { length: 20 }).notNull().default('APPROVED'), // APPROVED | DECLINED | ERROR | VOIDED | PENDING_SETTLEMENT
  /** کد پاسخ بانک (Response Code) */
  responseCode: varchar('response_code', { length: 10 }),
  /** پیام پاسخ */
  responseMessage: varchar('response_message', { length: 200 }),
  /** کارت شماره (ماسک‌شده: 621986******1234) */
  cardPan: varchar('card_pan', { length: 20 }),
  /** نام کارت‌دار */
  cardholderName: varchar('cardholder_name', { length: 100 }),
  /** شناسه اپراتور/صندوق‌دار */
  operatorId: integer('operator_id').references(() => users.id),
  /** شناسه تراکنش در دفتر مالی (student_ledger) */
  ledgerTxnId: integer('ledgerTxnId').references(() => student_ledger.id),
  /** توضیحات */
  description: text('description'),
  createdAt: timestamp('createdAt').defaultNow(),
  updatedAt: timestamp('updatedAt').defaultNow(),
}, (t) => [
  unique('uq_pos_txn_terminal_stan').on(t.terminalId, t.stan),
  index('idx_pos_txn_student').on(t.studentId),
  index('idx_pos_txn_term').on(t.termId),
  index('idx_pos_txn_fin_term').on(t.financialTermId),
  index('idx_pos_txn_status').on(t.status),
  index('idx_pos_txn_rrn').on(t.rrn),
  index('idx_pos_txn_operator').on(t.operatorId),
]);

/** وام‌های دانشجویی */
/**
 * کاتالوگ وام‌های قابل ارائه — نمونه: وام صندوق رفاه، وام ضروری،
 * ودیعهٔ مسکن. بدون این جدول، نام وام متن آزاد بود و هر کارشناس می‌توانست
 * یک جور بنویسد؛ اکنون مانند انواع تخفیف و بنیادها قابل تعریف است.
 */
export const loan_products = pgTable('loan_products', {
  id: serial('id').primaryKey(),
  code: varchar('code', { length: 40 }).notNull().unique(),
  title: varchar('title', { length: 150 }).notNull(),
  /** نام نهاد پرداخت‌کننده که هنگام تخصیص پیش‌فرض می‌شود */
  lender: varchar('lender', { length: 150 }).notNull(),
  /** سقف مبلغ مجاز؛ NULL = بدون سقف */
  maxAmount: numeric('maxAmount', { precision: 12, scale: 0 }),
  defaultAmount: numeric('defaultAmount', { precision: 12, scale: 0 }).notNull().default('0'),
  defaultInstallments: integer('defaultInstallments').notNull().default(1),
  /** ۱ = کارمزد ندارد */
  isInterestFree: integer('isInterestFree').notNull().default(1),
  requiresApproval: integer('requiresApproval').notNull().default(1),
  isActive: integer('isActive').notNull().default(1),
  note: text('note'),
  createdAt: timestamp('createdAt').defaultNow(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

export const student_loans = pgTable('student_loans', {
  id: serial('id').primaryKey(),
  studentId: integer('studentId').notNull().references(() => students.id),
  termId: integer('termId').references(() => academic_terms.id),
  loanProductId: integer('loanProductId').references(() => loan_products.id),
  /** صندوق رفاه/حمایتی تأمین‌کنندهٔ وام (ماژول 0081 — FK در SQL مهاجرت) */
  welfareFundId: integer('welfareFundId'),
  lender: varchar('lender', { length: 150 }).notNull(),
  loanCode: varchar('loanCode', { length: 40 }),
  amount: numeric('amount', { precision: 12, scale: 0 }).notNull(),
  installments: integer('installments').notNull().default(1),
  firstDueDate: timestamp('firstDueDate'),
  status: varchar('status', { length: 20 }).notNull().default('ACTIVE'), // ACTIVE | SETTLED | CANCELLED
  ledgerTxnId: integer('ledgerTxnId').references(() => student_ledger.id),
  note: text('note'),
  createdAt: timestamp('createdAt').defaultNow(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

/**
 * فرمول تخصیص شهریه — قابل تعریف توسط کارشناس مالی.
 * تفکیک نرخ هر واحد بر اساس نوع درس (نظری/عملی/عمومی) و بازهٔ ورودی.
 */
export const tuition_formulas = pgTable('tuition_formulas', {
  id: serial('id').primaryKey(),
  code: varchar('code', { length: 40 }).notNull().unique(),
  title: varchar('title', { length: 150 }).notNull(),
  degreeLevelId: integer('degreeLevelId').references(() => degree_level_configs.id),
  majorId: integer('majorId').references(() => majors.id),
  entryYearFrom: integer('entryYearFrom'),
  entryYearTo: integer('entryYearTo'),
  fixedAmount: numeric('fixedAmount', { precision: 12, scale: 0 }).notNull().default('0'),
  perUnitTheory: numeric('perUnitTheory', { precision: 12, scale: 0 }).notNull().default('0'),
  perUnitPractical: numeric('perUnitPractical', { precision: 12, scale: 0 }).notNull().default('0'),
  perUnitGeneral: numeric('perUnitGeneral', { precision: 12, scale: 0 }).notNull().default('0'),
  /** عدد کوچک‌تر = اولویت بالاتر در انتخاب فرمول */
  priority: integer('priority').notNull().default(100),
  isActive: integer('isActive').notNull().default(1),
  note: text('note'),
  updatedAt: timestamp('updatedAt').defaultNow(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

/**
 * جدول یکپارچهٔ قواعد شهریه — جایگزین `tuition_fee_rules` و `tuition_formulas`.
 *
 * هر قاعده می‌تواند بر اساس کلیدهای زیر محدود شود (تهی = همه):
 *   مقطع (degreeLevelId) ← اولویت اول، رشته (majorId) ← اولویت دوم،
 *   دانشکده (facultyId)، نوع ترم (termType)، نوع گذراندن درس (offeringType)،
 *   بازهٔ ورودی (entryYearFrom/To)، نیمسال ورود/جاری (entryTermId/currentTermId - FK به financial_terms),
 *   فاز بالینی (clinicalPhase: NORMAL | CLINICAL | INTERNSHIP).
 *
 * انتخاب قاعده با resolver یکتا در `src/lib/tuition-resolver.ts` انجام می‌شود
 * با سلسله‌مراتب: مقطع > رشته > دانشکده > نوع ترم > نوع درس > فاز بالینی > بازهٔ ورودی > نیمسال ورود/جاری,
 * و گره‌شکن‌های priority (کوچک‌تر برنده)، تازگی entryYearFrom، سپس id.
 */
export const tuition_rules = pgTable('tuition_rules', {
  id: serial('id').primaryKey(),
  code: varchar('code', { length: 40 }),
  title: varchar('title', { length: 150 }),
  degreeLevelId: integer('degreeLevelId').references(() => degree_level_configs.id),
  majorId: integer('majorId').references(() => majors.id),
  facultyId: integer('facultyId').references(() => faculties.id),
  termType: varchar('termType', { length: 20 }),
  offeringType: varchar('offeringType', { length: 30 }),
  entryYearFrom: integer('entryYearFrom'),
  entryYearTo: integer('entryYearTo'),
  /** بازهٔ اعتبار نیمسال قاعده (کد نیمسال مثل ۱۴۰۵۱) — تهی = همهٔ نیمسال‌ها (فرم گروهی قدیمی «از نیمسال / تا نیمسال») */
  termFrom: varchar('termFrom', { length: 10 }),
  termTo: varchar('termTo', { length: 10 }),
  entryTermId: integer('entryTermId').references(() => financial_terms.id),
  currentTermId: integer('currentTermId').references(() => financial_terms.id),
  clinicalPhase: varchar('clinicalPhase', { length: 20 }).default('NORMAL'), // NORMAL | CLINICAL | INTERNSHIP
  fixedAmount: numeric('fixedAmount', { precision: 12, scale: 0 }).notNull().default('0'),
  perUnitTheory: numeric('perUnitTheory', { precision: 12, scale: 0 }).notNull().default('0'),
  perUnitPractical: numeric('perUnitPractical', { precision: 12, scale: 0 }).notNull().default('0'),
  perUnitGeneral: numeric('perUnitGeneral', { precision: 12, scale: 0 }).notNull().default('0'),
  /** حداقل واحد تابستان برای محاسبه درصد متعلقه (سما) */
  minSummerUnits: integer('minSummerUnits'),
  /** درصد متعلقه به واحد کمتر از حداقل (سما) */
  percentUnderMin: numeric('percentUnderMin', { precision: 5, scale: 2 }),
  /** عدد کوچک‌تر = اولویت بالاتر — فقط بین قواعدِ هم‌سطحِ ساختاری */
  priority: integer('priority').notNull().default(100),
  isActive: integer('isActive').notNull().default(1),
  note: text('note'),
  updatedAt: timestamp('updatedAt').defaultNow(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
}, (t) => [
  index('idx_tuition_rules_entry_term').on(t.entryTermId),
  index('idx_tuition_rules_current_term').on(t.currentTermId),
  index('idx_tuition_rules_faculty').on(t.facultyId),
  index('idx_tuition_rules_clinical').on(t.clinicalPhase),
]);

/**
 * تعرفهٔ تفصیلی نیمسال‌های گذشته (سامانهٔ سما) — «نوع درس مالی» × نیمسال × رشته × ورودی.
 *
 * چرا جدا از `tuition_rules`؟ مدل `tuition_rules` سه نرخ دارد (نظری/عملی/عمومی) و
 * به نیمسال وابسته نیست، ولی سما شهریهٔ هر درس را با نرخِ «نوع درس مالی» خودش در
 * همان نیمسال می‌سازد:
 *
 *     مبلغ درس = واحدهای نظری × thPrice + واحدهای عملی × opPrice
 *
 * برای بازتولید دقیقِ ریال‌به‌ریال کارنامهٔ مالیِ نیمسال‌های گذشته (سند رسمی
 * دانشگاه) همین تفصیل لازم است. تعرفهٔ نیمسال‌های جاری/آینده همچنان از
 * `tuition_rules` می‌آید.
 */
export const tuition_term_tariff = pgTable('tuition_term_tariff', {
  id: serial('id').primaryKey(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  /** کد نیمسال سما — مثل '14031' (نمونهٔ نمایندهٔ آن سال) */
  termCode: varchar('termCode', { length: 20 }).notNull(),
  /**
   * سالِ تعرفه (۱۴۰۳ = 1403). کدِ قیمت سما سالانه است و برای همهٔ نیمسال‌های
   * آن سال یکسان؛ پس کلید تطبیق همین است (نه کد نیمسال).
   */
  termYear: integer('termYear'),
  majorId: integer('majorId').references(() => majors.id),
  /** سالِ ورودِ گروه (نیمسالِ ورود ÷ ۱۰) */
  entryYear: integer('entryYear').notNull(),
  /** نوع درس مالی سما (Mali_type) */
  maliType: integer('maliType').notNull(),
  thPrice: numeric('thPrice', { precision: 16, scale: 2 }).notNull().default('0'),
  opPrice: numeric('opPrice', { precision: 16, scale: 2 }).notNull().default('0'),
  /** «کد قیمت واحد» (UPrice_code) — کد متغیر شهریه، سالبهسال عوض میشود */
  uPriceCode: varchar('uPriceCode', { length: 20 }),
  /** «کد قیمت ثابت» (FPrice_code) — کد ثابت شهریه؛ مهاجرت ۰۱۳۶ (واردسازی TermPrice) */
  fPriceCode: varchar('fPriceCode', { length: 30 }),
  source: varchar('source', { length: 40 }).default('SAMA'),
  updatedAt: timestamp('updatedAt').defaultNow(),
}, (t) => [
  unique('uq_tuition_term_tariff').on(t.universityId, t.termCode, t.majorId, t.entryYear, t.maliType),
  index('idx_tuition_term_tariff_lookup').on(t.universityId, t.termCode, t.majorId, t.entryYear),
  index('idx_tuition_term_tariff_year').on(t.universityId, t.termYear, t.majorId, t.entryYear),
]);

/**
 * «قالب کدهای شهریه» بهازای نیمسالِ ورود دانشجو (مهاجرت ۰۱۳۶).
 *
 * سربرگ کارنامهٔ مالی نوع الف چهار کد دارد: «کد ثابت» و «اولیهٔ ثابت» که
 * در تمام ترمها یکیاند، و «کد متغیر» (سالبهسال از tuition_term_tariff) و
 * «اولیهٔ متغیر» که کد متغیرِ همان سالِ ورود است. FPrice_code در واردسازی
 * اولیهٔ سما ذخیره نشده بود؛ این جدول محلِ قابلپیکربندی آن است تا لایهٔ
 * نمایش هرگز عددی را سختکد نکند. کلیدهای NULL یعنی «همه» (wildcard) و
 * خاصترین ردیف برنده است.
 */
export const tuition_price_code_templates = pgTable('tuition_price_code_templates', {
  id: serial('id').primaryKey(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  majorId: integer('majorId').references(() => majors.id),
  degreeLevelId: integer('degreeLevelId').references(() => degree_level_configs.id),
  /** ۰ = همهٔ سالهای ورود */
  entryYear: integer('entryYear').notNull().default(0),
  /** ۰ = همهٔ نیمسالهای ورود (۱=مهر، ۲=بهمن، ۳=تابستان) */
  entryTerm: integer('entryTerm').notNull().default(0),
  /** کد ثابت (FPrice_code) — در تمام ترمها ثابت */
  fixedPriceCode: varchar('fixedPriceCode', { length: 30 }),
  /** اولیهٔ کد ثابت؛ اگر خالی باشد همان fixedPriceCode */
  initialFixedPriceCode: varchar('initialFixedPriceCode', { length: 30 }),
  /** اولیهٔ کد متغیر = UPrice_code سالِ ورود */
  initialVariablePriceCode: varchar('initialVariablePriceCode', { length: 30 }),
  source: varchar('source', { length: 40 }).notNull().default('SAMA'),
  note: text('note'),
  isActive: integer('isActive').notNull().default(1),
  updatedAt: timestamp('updatedAt').defaultNow(),
}, (t) => [
  index('idx_tuition_price_code_lookup').on(t.universityId, t.majorId, t.entryYear, t.entryTerm),
]);

// ══════════════════════════════════════════════════════════════════════
//  فاز ۱+۲: ضریب افزایشی نیمسال + مبالغ موضوعی (سیستم مالی مشابه سما)
// ══════════════════════════════════════════════════════════════════════

/** ضریب افزایشی شهریه به ازای هر نیمسال — مشابه سما */
export const tuition_coefficients = pgTable('tuition_coefficients', {
  id: serial('id').primaryKey(),
  termId: integer('termId').notNull().references(() => academic_terms.id),
  financialTermId: integer('financialTermId').references(() => financial_terms.id),
  variableCoefficient: numeric('variable_coefficient', { precision: 4, scale: 2 }).notNull().default('1.00'),
  fixedCoefficient: numeric('fixed_coefficient', { precision: 4, scale: 2 }).notNull().default('1.00'),
  note: text('note'),
  updatedAt: timestamp('updated_at').defaultNow(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
}, (t) => [
  unique('uq_tuition_coeff_term').on(t.termId),
  unique('uq_tuition_coeff_fin_term').on(t.financialTermId),
]);

/** کاتالوگ انواع مبالغ موضوعی شهریه */
export const subject_fee_types = pgTable('subject_fee_types', {
  id: serial('id').primaryKey(),
  code: varchar('code', { length: 40 }).notNull().unique(),
  title: varchar('title', { length: 150 }).notNull(),
  kind: varchar('kind', { length: 20 }).notNull().default('ADDITIVE'),
  fixedAmount: numeric('fixed_amount', { precision: 12, scale: 0 }).notNull().default('0'),
  variablePercent: numeric('variable_percent', { precision: 5, scale: 2 }).notNull().default('0'),
  appliesTo: varchar('applies_to', { length: 20 }).notNull().default('BOTH'),
  isActive: integer('is_active').notNull().default(1),
  note: text('note'),
  createdAt: timestamp('created_at').defaultNow(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
});

/** تخصیص مبلغ موضوعی به دانشجو */
export const student_subject_fees = pgTable('student_subject_fees', {
  id: serial('id').primaryKey(),
  studentId: integer('student_id').notNull().references(() => students.id),
  termId: integer('term_id').notNull().references(() => academic_terms.id),
  financialTermId: integer('financial_term_id').references(() => financial_terms.id),
  subjectFeeTypeId: integer('subject_fee_type_id').notNull().references(() => subject_fee_types.id),
  amount: numeric('amount', { precision: 12, scale: 0 }).notNull().default('0'),
  isActive: integer('is_active').notNull().default(1),
  note: text('note'),
  createdAt: timestamp('created_at').defaultNow(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
}, (t) => ({
  uq: unique('uq_student_subject_fees').on(t.studentId, t.termId, t.subjectFeeTypeId),
  uqFin: unique('uq_student_subject_fees_fin').on(t.studentId, t.financialTermId, t.subjectFeeTypeId),
  idxFinTerm: index('idx_student_subject_fees_fin_term').on(t.financialTermId),
}));

// ══════════════════════════════════════════════════════════════════════
//  نرخ رشد تجمعی شهریه (View) — محاسبه از tuition_coefficients
//  معادل جداول نرخ رشد در راهنمای سما (صفحات ۲۳۱-۲۵۸)
// ══════════════════════════════════════════════════════════════════════
export const tuition_growth_rates = pgTable('tuition_growth_rates', {
  id: serial('id').primaryKey(),
  universityId: integer('universityId').notNull().references((): AnyPgColumn => universities.id),
  entryTermId: integer('entryTermId').notNull().references(() => financial_terms.id),
  currentTermId: integer('currentTermId').notNull().references(() => financial_terms.id),
  variableGrowthRate: numeric('variable_growth_rate', { precision: 6, scale: 4 }).notNull(), // ضریب تجمعی متغیر
  fixedGrowthRate: numeric('fixed_growth_rate', { precision: 6, scale: 4 }).notNull(),     // ضریب تجمعی ثابت
  computedAt: timestamp('computed_at').defaultNow(),
}, (t) => [
  unique('uq_growth_rates_uni_entry_current').on(t.universityId, t.entryTermId, t.currentTermId),
  index('idx_growth_rates_entry').on(t.entryTermId),
  index('idx_growth_rates_current').on(t.currentTermId),
]);

// ══════════════════════════════════════════════════════════════════════
//  کدینگ‌های جغرافیایی پایه (کشور، استان، شهر، بخش)
// ══════════════════════════════════════════════════════════════════════

export const geo_countries = pgTable('geo_countries', {
  code: varchar('code', { length: 20 }).primaryKey(),
  title: varchar('title', { length: 150 }).notNull(),
  standardCode: varchar('standardCode', { length: 50 }),
  ministryCode: varchar('ministryCode', { length: 50 }),
  createdAt: timestamp('createdAt').defaultNow(),
});

export const geo_provinces = pgTable('geo_provinces', {
  code: varchar('code', { length: 20 }).primaryKey(),
  title: varchar('title', { length: 150 }).notNull(),
  standardCode: varchar('standardCode', { length: 50 }),
  sanjeshCode: varchar('sanjeshCode', { length: 50 }),
  ministryCode: varchar('ministryCode', { length: 50 }),
  createdAt: timestamp('createdAt').defaultNow(),
});

export const geo_cities = pgTable('geo_cities', {
  id: serial('id').primaryKey(),
  provinceCode: varchar('provinceCode', { length: 20 }).notNull().references(() => geo_provinces.code),
  code: varchar('code', { length: 20 }).notNull(),
  title: varchar('title', { length: 150 }).notNull(),
  standardCode: varchar('standardCode', { length: 50 }),
  ministryCode: varchar('ministryCode', { length: 50 }),
  createdAt: timestamp('createdAt').defaultNow(),
}, (t) => ({
  uq: unique('uq_geo_cities_province_code').on(t.provinceCode, t.code),
  idxCityCode: index('idx_geo_cities_code').on(t.code),
  idxCityProv: index('idx_geo_cities_province').on(t.provinceCode),
}));

export const geo_districts = pgTable('geo_districts', {
  id: serial('id').primaryKey(),
  provinceCode: varchar('provinceCode', { length: 20 }).notNull(),
  cityCode: varchar('cityCode', { length: 20 }).notNull(),
  code: varchar('code', { length: 20 }).notNull(),
  title: varchar('title', { length: 150 }).notNull(),
  ministryCode: varchar('ministryCode', { length: 50 }),
  createdAt: timestamp('createdAt').defaultNow(),
}, (t) => ({
  uq: unique('uq_geo_districts_hierarchy').on(t.provinceCode, t.cityCode, t.code),
  idxDistCode: index('idx_geo_districts_code').on(t.code),
}));

/**
 * کدینگ‌های مشترک وزارت (KODING سما) — مرجع سراسری دامنه‌های کوچک.
 * دامنه‌ها: GENDER | MARITAL | RELIGION | ACADEMIC_RANK | STUDENT_STATUS | DEGREE
 * سید از E:\GIT3\KODING در مهاجرت 0043؛ سراسری است (بدون universityId).
 */
export const ministry_shared_codes = pgTable('ministry_shared_codes', {
  domain: varchar('domain', { length: 30 }).notNull(),
  code: varchar('code', { length: 20 }).notNull(),
  title: varchar('title', { length: 150 }).notNull(),
  latinTitle: varchar('latinTitle', { length: 150 }),
  standardCode: varchar('standardCode', { length: 50 }),
  ministryCode: varchar('ministryCode', { length: 50 }),
  createdAt: timestamp('createdAt').defaultNow(),
}, (t) => ({
  pk: primaryKey({ columns: [t.domain, t.code] }),
}));

// ══════════════════════════════════════════════════════════════════════
//  گزارش سالانهٔ «سهام» (IRPHE — saham.irphe.ac.ir)
// ══════════════════════════════════════════════════════════════════════

/**
 * کد ۱۲ رقمی «واحد/دانشکده» که سهام می‌خواهد. جدول از `faculties` جداست چون:
 *  · faculties.standardCode در همهٔ ردیف‌ها خالی بود؛
 *  · یک واحد می‌تواند چند «دانشکده» در سهام داشته باشد (حوزهٔ ستادی + …)؛
 *  · کد باید در اکسل حتماً Text باشد (وگرنه صفرهای اول می‌پرند و ارسال رد می‌شود).
 * مؤسسه‌های منحل هم سطر دارند؛ اگر دانشگاهی سطر فعال نداشته باشد، در
 * خروجی از کد پیش‌فرض آفاق استفاده می‌شود.
 */
export const saham_institute_codes = pgTable('saham_institute_codes', {
  id: serial('id').primaryKey(),
  universityId: integer('universityId').notNull().references((): AnyPgColumn => universities.id),
  facultyId: integer('facultyId').references((): AnyPgColumn => faculties.id),
  title: varchar('title', { length: 150 }).notNull(),
  code: varchar('code', { length: 20 }).notNull(),
  provinceCode: varchar('provinceCode', { length: 20 }),
  cityCode: varchar('cityCode', { length: 20 }),
  isDefault: integer('isDefault').default(0),
  isActive: integer('isActive').default(1),
  createdAt: timestamp('createdAt').defaultNow(),
}, (t) => [
  unique('uq_saham_inst_code').on(t.universityId, t.code),
  index('idx_saham_inst_fac').on(t.facultyId),
]);

/**
 * نگاشت «مقدار داخلی ما → متنی که سهام می‌پذیرد». سهام مقادیر را *متنی* و
 * با فهرست بسته می‌گیرد (codes.xlsx)، پس کدهای داخلی ما باید صریح نگاشت شوند.
 * از رابط کاربری قابل ویرایش است.
 */
export const saham_value_maps = pgTable('saham_value_maps', {
  id: serial('id').primaryKey(),
  field: varchar('field', { length: 40 }).notNull(),
  sourceValue: varchar('sourceValue', { length: 100 }).notNull(),
  sahamTitle: varchar('sahamTitle', { length: 150 }).notNull(),
  isActive: integer('isActive').default(1),
  createdAt: timestamp('createdAt').defaultNow(),
}, (t) => [
  unique('uq_saham_value_map').on(t.field, t.sourceValue),
  index('idx_saham_value_map_field').on(t.field),
]);

// ══════════════════════════════════════════════════════════════════════
//  ماژول اختیاری «طرح درس» (Lesson-Plan) — مهاجرت 0055
//  قرارداد منجمد: نام جدول‌ها/ستون‌ها عیناً مطابق drizzle/0055_lesson_plan.sql.
//  lesson_plan_weights بارم‌بندیِ درصدیِ همین ماژول است و ربطی به بارمِ /۲۰
//  سمت‌کاربرِ صفحهٔ نمرات استاد (RubricWeights در grades-core.ts) ندارد.
// ══════════════════════════════════════════════════════════════════════

export const lesson_plans = pgTable('lesson_plans', {
  id: serial('id').primaryKey(),
  offeringId: integer('offeringId').notNull().unique().references(() => course_offerings.id),
  courseMode: varchar('courseMode', { length: 10 }).notNull().default('THEORY'),
  totalSessions: integer('totalSessions').notNull().default(16),
  objectives: text('objectives'),
  resources: text('resources'),
  status: varchar('status', { length: 12 }).default('DRAFT'),
  submittedAt: timestamp('submittedAt'),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  createdAt: timestamp('createdAt').defaultNow(),
  updatedAt: timestamp('updatedAt').defaultNow(),
});

export const lesson_plan_weights = pgTable('lesson_plan_weights', {
  id: serial('id').primaryKey(),
  planId: integer('planId').notNull().references(() => lesson_plans.id, { onDelete: 'cascade' }),
  title: varchar('title', { length: 100 }).notNull(),
  percent: numeric('percent', { precision: 5, scale: 2 }).notNull(),
  sortOrder: integer('sortOrder').default(0),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
}, (t) => ({
  planIdx: index('idx_lesson_plan_weights_plan').on(t.planId),
}));

export const lesson_plan_sessions = pgTable('lesson_plan_sessions', {
  id: serial('id').primaryKey(),
  planId: integer('planId').notNull().references(() => lesson_plans.id, { onDelete: 'cascade' }),
  sessionNo: integer('sessionNo').notNull(),
  sessionKind: varchar('sessionKind', { length: 10 }).default('THEORY'),
  topic: varchar('topic', { length: 300 }),
  details: text('details'),
  weightId: integer('weightId').references(() => lesson_plan_weights.id, { onDelete: 'set null' }),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
}, (t) => ({
  uqPlanSession: unique('uq_lesson_plan_sessions_plan_session').on(t.planId, t.sessionNo),
  planIdx: index('idx_lesson_plan_sessions_plan').on(t.planId),
}));

export const lesson_plan_settings = pgTable('lesson_plan_settings', {
  universityId: integer('universityId').primaryKey().references(() => universities.id),
  isRequired: integer('isRequired').default(0),
  notice: text('notice'),
  updatedAt: timestamp('updatedAt').defaultNow(),
});

// ══════════════════════════════════════════════════════════════════════
//  مهاجرت 0056 — موظفیِ نقش‌محور + اسنپ‌شاتِ ترمیِ مرتبه/پایه/نرخ
//  قرارداد منجمد: نام جدول‌ها/ستون‌ها عیناً مطابق drizzle/0056_payroll_role_duty.sql.
//  ستون‌های rankSnapshot/baseSnapshot/rateSnapshot روی professor_term_contracts
//  و payroll_statements NULLپذیرند: NULL = ردیف قدیمی ← موتور مقدار زنده می‌خواند.
// ══════════════════════════════════════════════════════════════════════

/** کاتالوگ باز سمت‌های موظفی (دانشگاه‌محور) — موظفی از «نقش» می‌آید نه مرتبه */
export const payroll_duty_roles = pgTable('payroll_duty_roles', {
  id: serial('id').primaryKey(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  code: varchar('code', { length: 40 }).notNull(),
  title: varchar('title', { length: 150 }).notNull(),
  dutyUnits: numeric('dutyUnits', { precision: 4, scale: 2 }),
  reductionUnits: numeric('reductionUnits', { precision: 4, scale: 2 }).notNull().default('0'),
  isTeaching: integer('isTeaching').notNull().default(1),
  sortOrder: integer('sortOrder').notNull().default(0),
}, (t) => ([
  unique('uq_payroll_duty_roles_uni_code').on(t.universityId, t.code),
]));

/** انتساب نقش به استاد در هر ترم */
export const staff_term_roles = pgTable('staff_term_roles', {
  id: serial('id').primaryKey(),
  staffId: integer('staffId').notNull().references(() => staff.id, { onDelete: 'cascade' }),
  termId: integer('termId').notNull().references(() => academic_terms.id, { onDelete: 'cascade' }),
  roleId: integer('roleId').notNull().references(() => payroll_duty_roles.id, { onDelete: 'cascade' }),
  isPrimary: integer('isPrimary').notNull().default(0),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
}, (t) => ([
  unique('uq_staff_term_roles').on(t.staffId, t.termId, t.roleId),
  index('idx_staff_term_roles_term').on(t.termId),
]));

/** دامنهٔ دسترسی کارشناسان آموزش — محدود به دانشگاه/دانشکده/گروه/رشته */
export const expert_scopes = pgTable('expert_scopes', {
  id: serial('id').primaryKey(),
  userId: integer('userId').notNull().references(() => users.id, { onDelete: 'cascade' }),
  /** UNIVERSITY | FACULTY | DEPARTMENT | MAJOR */
  scopeType: varchar('scopeType', { length: 20 }).notNull(),
  scopeId: integer('scopeId'),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  /** پرچم «ویرایش نمره» برای این کارشناس (دایره‌العمل‌ها یکسان نگه داشته می‌شوند) */
  canEditGrades: integer('canEditGrades').notNull().default(0),
  createdAt: timestamp('createdAt').defaultNow(),
}, (t) => ({
  uq: unique('uq_expert_scopes').on(t.userId, t.scopeType, t.scopeId, t.universityId),
  ux: index('idx_expert_scopes_user').on(t.userId),
}));

/**
 * ══════════════════════════════════════════════════════════════════════
 *  گزارش‌ساز — گزارش‌های ذخیره‌شده (Saved Reports)
 * ══════════════════════════════════════════════════════════════════════
 *  در این سامانه «گزارش» کد نیست؛ پیکربندیِ آن داده است: منبع، ستون‌ها،
 *  شرط‌ها، گروه‌بندی و ترتیب. هر مدیر می‌تواند گزارشی بسازد، به آن نام بدهد
 *  و آن را (خصوصی یا اشتراکی) در اختیار دیگران بگذارد تا اجرا کنند.
 *
 *  چرا config از نوع jsonb است و نه ستون‌های جداگانه؟
 *  شکلِ گزارش پیوسته تغییر می‌کند (ستون تازه، شرط تازه، تجمیع تازه)؛ با jsonb
 *  افزودن قابلیت تازه به گزارش‌ساز هیچ مهاجرتِ اسکیمایی نمی‌خواهد.
 *
 *  🔒 این جدول دادهٔ دانشجویی نگه نمی‌دارد (آن در student_ledger است)؛ فقط
 *  «تعریفِ گزارش» است. هیچ SQL آزادی اینجا ذخیره نمی‌شود: «کدام ستون» و
 *  «با چه عملگری» از کاتالوگِ کد (src/app/admin/reports/catalog) می‌آید و
 *  فقط «مقدارِ» فیلتر به‌صورت bind parameter به موتور اجرا می‌رود.
 */
export const saved_reports = pgTable('saved_reports', {
  id: serial('id').primaryKey(),
  /** دانشگاهِ مالک — اسکوپ fail-closed در لایهٔ اپ + RLS */
  universityId: integer('universityId').notNull().references(() => universities.id),
  /** نامی که سازنده برای گزارش گذاشته */
  name: varchar('name', { length: 150 }).notNull(),
  description: text('description'),
  /** کلید منبع از کاتالوگ (مثلاً finance-ledger) */
  sourceKey: varchar('sourceKey', { length: 60 }).notNull(),
  /** { columns: [...], filters: [...], groupBy: [...], orderBy: [...] } */
  config: jsonb('config').notNull().default('{}'),
  /** PRIVATE (فقط مالک) | ROLE (اعضای نقش‌های مجاز) | PUBLIC (همه) */
  visibility: varchar('visibility', { length: 20 }).notNull().default('PRIVATE'),
  /** کدِ نقش‌های مجاز — وقتی visibility = ROLE */
  allowedRoles: jsonb('allowedRoles').notNull().default('[]'),
  ownerUserId: integer('ownerUserId').notNull().references(() => users.id),
  createdAt: timestamp('createdAt').notNull().defaultNow(),
  updatedAt: timestamp('updatedAt').notNull().defaultNow(),
}, (t) => [
  index('idx_saved_reports_uni').on(t.universityId),
  index('idx_saved_reports_owner').on(t.ownerUserId),
  // نامِ گزارش در هر دانشگاه یکتاست تا دو گزارش هم‌نام مبهم نشوند
  uniqueIndex('uq_saved_reports_uni_name').on(t.universityId, t.name),
]);


// ══════════════════════════════════════════════════════════════════════
//  انطباق آییننامهٔ ۱۴۰۲ — مهاجرت ۰۱۳۵
//  رفتار صحیح قانونی در کد «پیشفرض» است؛ این دو جدول فقط «قابل تغییر کردن»
//  دامنهدار و دادهٔ ساختاریافتهای را فراهم میکنند که مواد ۱۲ و ۴۱ لازم دارند.
// ══════════════════════════════════════════════════════════════════════

/** اورراید صریح مدیر: دانشگاه / مقطع / آییننامه / سال ورود + دلیل ثبتشده */
export const compliance_policy_overrides = pgTable('compliance_policy_overrides', {
  id: serial('id').primaryKey(),
  key: varchar('key', { length: 80 }).notNull(),
  value: jsonb('value').notNull(),
  reason: text('reason').notNull().default(''),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  degreeLevelId: integer('degreeLevelId'),
  regulationId: integer('regulationId'),
  entryYear: integer('entryYear'),
  updatedBy: integer('updatedBy'),
  updatedAt: timestamp('updatedAt').notNull().defaultNow(),
  createdAt: timestamp('createdAt').notNull().defaultNow(),
}, (t) => [
  index('idx_compliance_override_uni').on(t.universityId),
  index('idx_compliance_override_key').on(t.key),
]);

/** مادهٔ ۴۱: ارزیابی جامع دکتری — پیش از این هیچ موجودیتی در سامانه نداشت */
export const comprehensive_exams = pgTable('comprehensive_exams', {
  id: serial('id').primaryKey(),
  studentId: integer('studentId').notNull().references(() => students.id),
  attemptNo: integer('attemptNo').notNull().default(1),
  examDate: varchar('examDate', { length: 10 }),
  gradeValue: numeric('gradeValue', { precision: 5, scale: 2 }),
  result: varchar('result', { length: 20 }).notNull().default('PENDING'),
  languageConfirmed: integer('languageConfirmed').notNull().default(0),
  alternativeCode: varchar('alternativeCode', { length: 50 }),
  alternativeConfirmed: integer('alternativeConfirmed').notNull().default(0),
  notes: text('notes'),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  createdAt: timestamp('createdAt').notNull().defaultNow(),
  updatedAt: timestamp('updatedAt').notNull().defaultNow(),
}, (t) => [
  uniqueIndex('uq_comprehensive_exam_attempt').on(t.studentId, t.attemptNo),
  index('idx_comprehensive_exam_student').on(t.studentId),
]);

// ══════════════════════════════════════════════════════════════════════
//  پایهٔ گزارش‌های مالیِ کلان (مهاجرت ۰۱۳۸)
//
//  تا پیش از این، بخشِ مالیِ آفاق فقط «امور مالیِ دانشجو» (شهریه، تخفیف،
//  پرداخت، چک، وام) را پوشش می‌داد و گزارش‌های کلانِ حسابداری — بودجه،
//  پیمانکاری، هزینه‌های شرکت، موجودی کالا، مالیات ارزش افزوده و پرونده‌های
//  حقوقی — هیچ داده‌ای نداشتند.
//
//  این جدول‌ها «دادهٔ پایه»ٔ آن گزارش‌ها هستند. همهٔ آن‌ها دانشگاه‌محور
//  (universityId) و در گزارش‌ها با اسکوپِ fail-closed خوانده می‌شوند.
// ══════════════════════════════════════════════════════════════════════

/** بودجهٔ مصوب — مبنای «انحراف بودجه» (بودجه درآمدی یا هزینه‌ای) */
export const financial_budgets = pgTable('financial_budgets', {
  id: serial('id').primaryKey(),
  /** کد نیمسال؛ NULL = بودجهٔ سالانه/کل دوره */
  termCode: varchar('termCode', { length: 10 }),
  /** گروهِ بودجه (مثلاً «آموزشی»، «اداری»، «پشتیبانی») */
  category: varchar('category', { length: 80 }).notNull(),
  /** عنوان قلم بودجه */
  lineItem: varchar('lineItem', { length: 160 }).notNull(),
  /** جهت: REVENUE (درآمد) یا EXPENSE (هزینه) */
  direction: varchar('direction', { length: 12 }).notNull().default('EXPENSE'),
  /** مبلغِ مصوب (ریال) */
  amount: numeric('amount', { precision: 14, scale: 0 }).notNull().default('0'),
  description: text('description'),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  createdAt: timestamp('createdAt').notNull().defaultNow(),
  updatedAt: timestamp('updatedAt').notNull().defaultNow(),
}, (t) => [
  check('ck_fin_budgets_direction', sql`"direction" IN ('REVENUE','EXPENSE')`),
  index('idx_fin_budgets_uni').on(t.universityId),
  index('idx_fin_budgets_term').on(t.universityId, t.termCode),
]);

/** پیمانکار / تأمین‌کننده — طرفِ قراردادهای بیرونی دانشگاه */
export const financial_contractors = pgTable('financial_contractors', {
  id: serial('id').primaryKey(),
  name: varchar('name', { length: 160 }).notNull(),
  /** شناسهٔ ملی/ economic — یکتا در سطح دانشگاه */
  identifier: varchar('identifier', { length: 40 }),
  /** نوع (پیمانکار، مشاور، تأمین‌کننده، …) */
  category: varchar('category', { length: 60 }),
  phone: varchar('phone', { length: 40 }),
  address: text('address'),
  email: varchar('email', { length: 120 }),
  notes: text('notes'),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  createdAt: timestamp('createdAt').notNull().defaultNow(),
}, (t) => [
  index('idx_fin_contractors_uni').on(t.universityId),
]);

/** قرارداد با پیمانکار */
export const financial_contracts = pgTable('financial_contracts', {
  id: serial('id').primaryKey(),
  contractorId: integer('contractorId').notNull().references(() => financial_contractors.id),
  contractNo: varchar('contractNo', { length: 60 }),
  /** موضوع قرارداد */
  subject: varchar('subject', { length: 240 }),
  /** نیمسالِ مرتبط (NULL = قراردادِ سالانه) */
  termId: integer('termId').references(() => academic_terms.id),
  signedAt: date('signedAt'),
  /** مبلغ قرارداد (ریال) */
  amount: numeric('amount', { precision: 14, scale: 0 }).notNull().default('0'),
  /** مجموعِ پرداخت‌شده (ریال) */
  paidAmount: numeric('paidAmount', { precision: 14, scale: 0 }).notNull().default('0'),
  /** DRAFT | ACTIVE | SETTLED | TERMINATED */
  status: varchar('status', { length: 20 }).notNull().default('ACTIVE'),
  notes: text('notes'),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  createdAt: timestamp('createdAt').notNull().defaultNow(),
  updatedAt: timestamp('updatedAt').notNull().defaultNow(),
}, (t) => [
  check('ck_fin_contracts_status', sql`"status" IN ('DRAFT','ACTIVE','SETTLED','TERMINATED')`),
  index('idx_fin_contracts_uni').on(t.universityId),
  index('idx_fin_contracts_contractor').on(t.contractorId),
]);

/** صورتحسابِ پیمانکار (مبنای «ماه‌حساب پیمانکاران») */
export const financial_contract_invoices = pgTable('financial_contract_invoices', {
  id: serial('id').primaryKey(),
  contractId: integer('contractId').notNull().references(() => financial_contracts.id),
  invoiceNo: varchar('invoiceNo', { length: 60 }),
  invoiceDate: date('invoiceDate'),
  description: text('description'),
  /** مبلغ بدون مالیات ارزش افزوده (ریال) */
  grossAmount: numeric('grossAmount', { precision: 14, scale: 0 }).notNull().default('0'),
  /** مالیات بر ارزش افزوده (ریال) */
  vatAmount: numeric('vatAmount', { precision: 14, scale: 0 }).notNull().default('0'),
  /** پرداخت‌شده (ریال) */
  paidAmount: numeric('paidAmount', { precision: 14, scale: 0 }).notNull().default('0'),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  createdAt: timestamp('createdAt').notNull().defaultNow(),
}, (t) => [
  index('idx_fin_contract_inv_uni').on(t.universityId),
  index('idx_fin_contract_inv_contract').on(t.contractId),
]);

/** هزینه‌های شرکت/عمومی — مبنای هزینهٔ سود و زیان و استخرِ تخصیص */
export const financial_expenses = pgTable('financial_expenses', {
  id: serial('id').primaryKey(),
  /** گروه هزینه (اداری، تأسیسات، فناوری، پشتیبانی، …) */
  category: varchar('category', { length: 80 }).notNull(),
  /** شرح هزینه */
  title: varchar('title', { length: 240 }).notNull(),
  /** نیمسالِ مرتبط (NULL = سالانه) */
  termId: integer('termId').references(() => academic_terms.id),
  expenseDate: date('expenseDate'),
  /** شمارهٔ سند/فاکتور */
  documentNo: varchar('documentNo', { length: 60 }),
  /** مبلغ بدون مالیات (ریال) */
  netAmount: numeric('netAmount', { precision: 14, scale: 0 }).notNull().default('0'),
  /** مالیات بر ارزش افزوده (ریال) */
  vatAmount: numeric('vatAmount', { precision: 14, scale: 0 }).notNull().default('0'),
  /** پرداخت‌شده (ریال) */
  paidAmount: numeric('paidAmount', { precision: 14, scale: 0 }).notNull().default('0'),
  description: text('description'),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  createdAt: timestamp('createdAt').notNull().defaultNow(),
}, (t) => [
  index('idx_fin_expenses_uni').on(t.universityId),
  index('idx_fin_expenses_term').on(t.universityId, t.termId),
]);

/** ردیف‌های مالیات بر ارزش افزوده (خروجیِ یکپارچهٔ فاکتورها و صورتحساب‌ها) */
export const financial_vat_entries = pgTable('financial_vat_entries', {
  id: serial('id').primaryKey(),
  /** منبع سند: INVOICE (فاکتور فروش) | CONTRACT (صورتحساب پیمانکار) | EXPENSE */
  source: varchar('source', { length: 30 }).notNull().default('INVOICE'),
  documentNo: varchar('documentNo', { length: 60 }),
  entryDate: date('entryDate'),
  termId: integer('termId').references(() => academic_terms.id),
  /** مبلغ مشمول (ریال) */
  netAmount: numeric('netAmount', { precision: 14, scale: 0 }).notNull().default('0'),
  /** نرخ مالیات (درصد) */
  rate: numeric('rate', { precision: 5, scale: 2 }).notNull().default('0'),
  /** مبلغ مالیات (ریال) */
  vatAmount: numeric('vatAmount', { precision: 14, scale: 0 }).notNull().default('0'),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  createdAt: timestamp('createdAt').notNull().defaultNow(),
}, (t) => [
  check('ck_fin_vat_source', sql`"source" IN ('INVOICE','CONTRACT','EXPENSE')`),
  index('idx_fin_vat_uni').on(t.universityId),
]);

/** کالا/ملزومات — پایهٔ «موجودی کالا» */
export const inventory_items = pgTable('inventory_items', {
  id: serial('id').primaryKey(),
  code: varchar('code', { length: 40 }),
  name: varchar('name', { length: 160 }).notNull(),
  category: varchar('category', { length: 80 }),
  /** واحد شمارش (عدد، کیلوگرم، بسته، …) */
  unitName: varchar('unitName', { length: 30 }).default('عدد'),
  /** بهای واحد (ریال) */
  unitPrice: numeric('unitPrice', { precision: 14, scale: 0 }).notNull().default('0'),
  notes: text('notes'),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  createdAt: timestamp('createdAt').notNull().defaultNow(),
}, (t) => [
  index('idx_inventory_items_uni').on(t.universityId),
]);

/** گردشِ کالا (ورود/خروج) — موجودی از جمعِ همین جدول می‌آید */
export const inventory_movements = pgTable('inventory_movements', {
  id: serial('id').primaryKey(),
  itemId: integer('itemId').notNull().references(() => inventory_items.id),
  /** IN (ورود) | OUT (خروج) */
  direction: varchar('direction', { length: 8 }).notNull().default('IN'),
  quantity: numeric('quantity', { precision: 14, scale: 2 }).notNull().default('0'),
  unitPrice: numeric('unitPrice', { precision: 14, scale: 0 }).notNull().default('0'),
  movementDate: date('movementDate'),
  description: text('description'),
  /** مرجع سند (شمارهٔ فاکتور/سند) */
  documentNo: varchar('documentNo', { length: 60 }),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  createdAt: timestamp('createdAt').notNull().defaultNow(),
}, (t) => [
  check('ck_inventory_moves_direction', sql`"direction" IN ('IN','OUT')`),
  index('idx_inventory_moves_item').on(t.itemId),
  index('idx_inventory_moves_uni').on(t.universityId),
]);

/** پرونده‌های حقوقی — مبنای «گزارش حقوقی» */
export const legal_cases = pgTable('legal_cases', {
  id: serial('id').primaryKey(),
  caseNo: varchar('caseNo', { length: 60 }),
  subject: varchar('subject', { length: 240 }).notNull(),
  /** نوع پرونده (حقوقی، انضباطی، شکایت دانشجو، …) */
  caseType: varchar('caseType', { length: 60 }),
  /** طرف پرونده */
  partyName: varchar('partyName', { length: 160 }),
  /** OPEN | IN_PROGRESS | CLOSED | SUSPENDED */
  status: varchar('status', { length: 20 }).notNull().default('OPEN'),
  /** مبلغِ مورد دعوا (ریال) */
  amount: numeric('amount', { precision: 14, scale: 0 }).notNull().default('0'),
  openedAt: date('openedAt'),
  closedAt: date('closedAt'),
  description: text('description'),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  createdAt: timestamp('createdAt').notNull().defaultNow(),
}, (t) => [
  check('ck_legal_cases_status', sql`"status" IN ('OPEN','IN_PROGRESS','CLOSED','SUSPENDED')`),
  index('idx_legal_cases_uni').on(t.universityId),
]);

// ══════════════════════════════════════════════════════════════════════
//  حسابداریِ دوبل — دفتر کل (مهاجرت 0142_gl_accounting.sql)
//
//  بدونِ دفترِ کل، «ترازنامه» فقط یک عددِ مشتق از ماندهٔ دانشجویان است و
//  سندِ متوازن (بدهکار = بستانکار) وجود ندارد. این پنج جدول اسکلتِ
//  حسابداریِ دوبل را می‌سازند: کدینگ، دورهٔ مالی، سند، ردیفِ سند و
//  قاعدهٔ ثبت. پول همیشه ریال و numeric(18,0) است.
// ══════════════════════════════════════════════════════════════════════

/** کدینگ حساب‌ها (درختِ حساب) — type/normalSide واژگانِ ثابت دارند */
export const gl_accounts = pgTable('gl_accounts', {
  id: serial('id').primaryKey(),
  universityId: integer('universityId').notNull().references(() => universities.id),
  /** کدِ حساب (مثلاً 1101) — در هر دانشگاه یکتا */
  code: varchar('code', { length: 20 }).notNull(),
  name: varchar('name', { length: 120 }).notNull(),
  /** حسابِ والد در همان درخت (NULL = حسابِ سطحِ اول) */
  parentId: integer('parentId').references((): AnyPgColumn => gl_accounts.id),
  /** ASSET | LIABILITY | EQUITY | REVENUE | EXPENSE */
  type: varchar('type', { length: 12 }).notNull(),
  /** DEBIT | CREDIT — طرفِ طبیعیِ حساب */
  normalSide: varchar('normalSide', { length: 6 }).notNull(),
  level: smallint('level').notNull().default(1),
  isActive: integer('isActive').notNull().default(1),
  /** آیا می‌توان روی این حساب سند زد؟ (حساب‌های تجمیعی: 0) */
  isPostable: integer('isPostable').notNull().default(1),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  check('ck_gl_accounts_type', sql`"type" IN ('ASSET','LIABILITY','EQUITY','REVENUE','EXPENSE')`),
  check('ck_gl_accounts_normal_side', sql`"normalSide" IN ('DEBIT','CREDIT')`),
  uniqueIndex('uq_gl_accounts_uni_code').on(t.universityId, t.code),
  index('idx_gl_accounts_uni_type').on(t.universityId, t.type),
]);

/** دوره‌های مالی (ماهانه) — سند فقط در دورهٔ OPEN قابل ثبت است */
export const gl_periods = pgTable('gl_periods', {
  id: serial('id').primaryKey(),
  universityId: integer('universityId').notNull().references(() => universities.id),
  /** عنوانِ دوره، مثل 2025-11 (میلادی) */
  title: varchar('title', { length: 60 }).notNull(),
  startDate: date('startDate').notNull(),
  endDate: date('endDate').notNull(),
  /** OPEN | CLOSED */
  status: varchar('status', { length: 8 }).notNull().default('OPEN'),
  closedAt: timestamp('closedAt', { withTimezone: true }),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  check('ck_gl_periods_status', sql`"status" IN ('OPEN','CLOSED')`),
  uniqueIndex('uq_gl_periods_uni_title').on(t.universityId, t.title),
]);

/** سندِ حسابداری (سرسند) — همیشه باید متوازن باشد */
export const gl_vouchers = pgTable('gl_vouchers', {
  id: serial('id').primaryKey(),
  universityId: integer('universityId').notNull().references(() => universities.id),
  voucherNo: bigint('voucherNo', { mode: 'number' }).notNull(),
  voucherDate: date('voucherDate').notNull(),
  periodId: integer('periodId').references(() => gl_periods.id),
  /** LEDGER | MANUAL | OPENING | PAYROLL | EXPENSE | CONTRACTOR | BACKFILL */
  source: varchar('source', { length: 20 }).notNull(),
  /** مرجعِ یکتا در مبدأ (مثلاً شناسهٔ ردیفِ student_ledger) — ضدِ ثبتِ تکراری */
  sourceRef: varchar('sourceRef', { length: 80 }).notNull(),
  description: varchar('description', { length: 300 }),
  /** DRAFT | POSTED | REVERSED */
  status: varchar('status', { length: 10 }).notNull().default('POSTED'),
  totalDebit: numeric('totalDebit', { precision: 18, scale: 0 }).notNull().default('0'),
  totalCredit: numeric('totalCredit', { precision: 18, scale: 0 }).notNull().default('0'),
  createdByUserId: integer('createdByUserId').references(() => users.id),
  postedAt: timestamp('postedAt', { withTimezone: true }),
  /** سندِ برگشتی که این سند را خنثی کرده است */
  reversedByVoucherId: integer('reversedByVoucherId').references((): AnyPgColumn => gl_vouchers.id),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  check('ck_gl_voucher_balanced', sql`"totalDebit" >= 0 AND "totalCredit" >= 0`),
  check('ck_gl_vouchers_status', sql`"status" IN ('DRAFT','POSTED','REVERSED')`),
  check('ck_gl_vouchers_source', sql`"source" IN ('LEDGER','MANUAL','OPENING','PAYROLL','EXPENSE','CONTRACTOR','BACKFILL')`),
  uniqueIndex('uq_gl_vouchers_uni_no').on(t.universityId, t.voucherNo),
  uniqueIndex('uq_gl_vouchers_source_ref').on(t.universityId, t.source, t.sourceRef),
  index('idx_gl_vouchers_uni_date').on(t.universityId, sql`"voucherDate" DESC`),
  index('idx_gl_vouchers_period').on(t.periodId),
]);

/** ردیف‌های سند — هر ردیف دقیقاً یک طرف (بدهکار یا بستانکار) و بزرگ‌تر از صفر */
export const gl_voucher_lines = pgTable('gl_voucher_lines', {
  id: serial('id').primaryKey(),
  voucherId: integer('voucherId').notNull().references(() => gl_vouchers.id, { onDelete: 'cascade' }),
  accountId: integer('accountId').notNull().references(() => gl_accounts.id),
  debit: numeric('debit', { precision: 18, scale: 0 }).notNull().default('0'),
  credit: numeric('credit', { precision: 18, scale: 0 }).notNull().default('0'),
  description: varchar('description', { length: 200 }),
  /** ابعادِ تحلیلی: دانشجو و نیمسال (اختیاری، برای گزارشِ تفصیلی) */
  studentId: integer('studentId').references(() => students.id),
  termId: integer('termId').references(() => academic_terms.id),
}, (t) => [
  check('ck_gl_line_one_side', sql`"debit" >= 0 AND "credit" >= 0 AND ("debit" = 0 OR "credit" = 0) AND ("debit" + "credit") > 0`),
  index('idx_gl_lines_voucher').on(t.voucherId),
  index('idx_gl_lines_account').on(t.accountId),
  index('idx_gl_lines_student').on(t.studentId),
]);

/** قواعدِ ثبت — نگاشتِ رویداد به حسابِ بدهکار/بستانکار (کدها، نه id) */
export const gl_posting_rules = pgTable('gl_posting_rules', {
  id: serial('id').primaryKey(),
  universityId: integer('universityId').notNull().references(() => universities.id),
  /** عیناً همان student_ledger."transactionType" */
  eventKey: varchar('eventKey', { length: 40 }).notNull(),
  debitAccountCode: varchar('debitAccountCode', { length: 20 }).notNull(),
  creditAccountCode: varchar('creditAccountCode', { length: 20 }).notNull(),
  isActive: integer('isActive').notNull().default(1),
  updatedAt: timestamp('updatedAt', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex('uq_gl_rules_uni_event').on(t.universityId, t.eventKey),
]);


/**
 * کدِ کوتاهِ استعلام — نگاشتِ «کدِ روی کاغذ» به توکنِ امضاشده.
 *
 * توکن‌های استعلام ۱۰۰+ کاراکترند و روی سند چاپی قابل تایپ نیستند. این جدول
 * یک کدِ ۸ کاراکتری می‌دهد که کاربر می‌تواند در صفحهٔ /verify بزند.
 * ⚠ این کد خودش اعتبارسنجی نمی‌کند؛ فقط به توکنِ امضاشده اشاره می‌کند و
 * اعتبار/انقضا در همان مسیرِ verify-* دوباره بررسی می‌شود.
 */
export const document_verify_codes = pgTable('document_verify_codes', {
  code: varchar('code', { length: 16 }).primaryKey(),
  token: text('token').notNull(),
  kind: varchar('kind', { length: 20 }).notNull(),
  expiresAt: timestamp('expiresAt').notNull(),
  createdAt: timestamp('createdAt').defaultNow(),
}, (t) => [
  index('idx_dvc_expires').on(t.expiresAt),
]);

// ══════════════════════════════════════════════════════════════════════
//  ماژول آزمون آنلاین — مهاجرت 0160 (هستهٔ تعریف و بانک سؤال)
//  جدا از exam_sessions/exam_halls که چرخهٔ حضوری/کاغذی‌اند.
//  مرجع طراحی: docs/PLAN-online-exam-module.md
// ══════════════════════════════════════════════════════════════════════

/** تعریف یک آزمون آنلاین — همهٔ ابعاد مدل (نوع، زمان، ساختار، رفتار، نظارت). */
export const online_exam_defs = pgTable('online_exam_defs', {
  id: serial('id').primaryKey(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  termId: integer('termId').notNull().references(() => academic_terms.id),
  offeringId: integer('offeringId').notNull().references(() => course_offerings.id),
  comprehensiveExamId: integer('comprehensiveExamId').references((): AnyPgColumn => comprehensive_exams.id),

  title: varchar('title', { length: 200 }).notNull(),
  description: text('description'),

  examType: varchar('examType', { length: 20 }).notNull().default('QUIZ'),
  deliveryMode: varchar('deliveryMode', { length: 20 }).notNull().default('SCHEDULED'),
  structureMode: varchar('structureMode', { length: 20 }).notNull().default('LINEAR'),
  gradingMode: varchar('gradingMode', { length: 20 }).notNull().default('AUTO'),
  questionBehaviour: varchar('questionBehaviour', { length: 30 }).notNull().default('DEFERRED'),
  gradingMethod: varchar('gradingMethod', { length: 20 }).notNull().default('HIGHEST'),

  startAt: timestamp('startAt', { withTimezone: true }),
  endAt: timestamp('endAt', { withTimezone: true }),
  durationMinutes: integer('durationMinutes').notNull().default(60),
  graceSeconds: integer('graceSeconds').notNull().default(60),
  attemptsAllowed: integer('attemptsAllowed').notNull().default(1),
  passScore: numeric('passScore', { precision: 5, scale: 2 }),
  decimalPlaces: smallint('decimalPlaces').notNull().default(2),

  shuffleQuestions: smallint('shuffleQuestions').notNull().default(0),
  shuffleOptions: smallint('shuffleOptions').notNull().default(0),
  questionsPerPage: integer('questionsPerPage').notNull().default(1),
  allowBackwardNav: smallint('allowBackwardNav').notNull().default(1),
  allowReviewBeforeSubmit: smallint('allowReviewBeforeSubmit').notNull().default(1),

  accessCodeHash: varchar('accessCodeHash', { length: 128 }),
  ipAllowlist: text('ipAllowlist'),

  requireProctor: smallint('requireProctor').notNull().default(0),
  lockdownLevel: varchar('lockdownLevel', { length: 20 }).notNull().default('NONE'),
  sebConfigKeyHash: varchar('sebConfigKeyHash', { length: 128 }),
  sebExamKeyHash: varchar('sebExamKeyHash', { length: 128 }),
  sebQuitPasswordHash: varchar('sebQuitPasswordHash', { length: 128 }),
  webcamRequired: smallint('webcamRequired').notNull().default(0),
  /** فاصلهٔ پایهٔ عکس‌برداری وب‌کم (ثانیه) — کلاینت بین این و ۲× تصادفی می‌گیرد. */
  webcamIntervalSeconds: integer('webcamIntervalSeconds').notNull().default(90),

  resultPolicy: varchar('resultPolicy', { length: 30 }).notNull().default('AFTER_PUBLISH'),
  reviewPolicy: varchar('reviewPolicy', { length: 30 }).notNull().default('AFTER_CLOSE'),
  reviewMatrix: jsonb('reviewMatrix'),

  gradeComponent: varchar('gradeComponent', { length: 20 }).notNull().default('NONE'),
  gradeSyncMode: varchar('gradeSyncMode', { length: 20 }).notNull().default('REPORT_ONLY'),
  requireEduApproval: smallint('requireEduApproval').notNull().default(0),
  levelCuts: jsonb('levelCuts'),

  settingsJson: jsonb('settingsJson'),
  status: varchar('status', { length: 20 }).notNull().default('DRAFT'),
  publishedAt: timestamp('publishedAt', { withTimezone: true }),
  publishedByUserId: integer('publishedByUserId').references((): AnyPgColumn => users.id),
  closedAt: timestamp('closedAt', { withTimezone: true }),
  createdByUserId: integer('createdByUserId').references((): AnyPgColumn => users.id),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updatedAt', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index('idx_oe_defs_term_status').on(t.termId, t.status),
  index('idx_oe_defs_offering').on(t.offeringId),
  index('idx_oe_defs_window').on(t.startAt, t.endAt).where(sql`"status" IN ('PUBLISHED', 'RUNNING')`),
]);

/**
 * نگاشت آزمون ↔ ارائه — مهاجرت 0165 (آزمون مشترک دروس ادغامی/هم‌جلسه).
 *
 * `online_exam_defs.offeringId` ارائهٔ اصلی (نمایش/مالکیت) می‌ماند؛ این جدول
 * همهٔ ارائه‌هایی را که در همان آزمون شرکت می‌کنند نگه می‌دارد. یک دانشجو از
 * ارائهٔ خودش (enrollmentId روی تلاش) در آزمون مشترک شرکت می‌کند.
 */
export const online_exam_offerings = pgTable('online_exam_offerings', {
  examId: integer('examId').notNull().references(() => online_exam_defs.id, { onDelete: 'cascade' }),
  offeringId: integer('offeringId').notNull().references(() => course_offerings.id, { onDelete: 'cascade' }),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.examId, t.offeringId] }),
  index('idx_oe_offerings_offering').on(t.offeringId),
]);

/** بخش‌های آزمون — تایمر مستقل و دستورالعمل جدا. */
export const online_exam_sections = pgTable('online_exam_sections', {
  id: serial('id').primaryKey(),
  examId: integer('examId').notNull().references(() => online_exam_defs.id, { onDelete: 'cascade' }),
  title: varchar('title', { length: 200 }).notNull(),
  order: integer('order').notNull().default(0),
  timeLimitMinutes: integer('timeLimitMinutes'),
  instructions: text('instructions'),
  shuffleQuestions: smallint('shuffleQuestions'),
  questionsPerPage: integer('questionsPerPage'),
}, (t) => [
  unique('uq_oe_sections_order').on(t.examId, t.order),
]);

/** بانک سؤال — مستقل از آزمون؛ در انتشار به snapshot تبدیل می‌شود. */
export const question_bank_items = pgTable('question_bank_items', {
  id: serial('id').primaryKey(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  courseId: integer('courseId').references(() => courses.id),
  ownerStaffId: integer('ownerStaffId').references(() => staff.id),
  type: varchar('type', { length: 30 }).notNull(),
  stem: text('stem').notNull(),
  stemFormat: varchar('stemFormat', { length: 20 }).notNull().default('MARKDOWN'),
  mediaJson: jsonb('mediaJson'),
  difficulty: smallint('difficulty').default(3),
  bloomLevel: varchar('bloomLevel', { length: 20 }),
  topicTags: text('topicTags'),
  defaultScore: numeric('defaultScore', { precision: 6, scale: 2 }).notNull().default('1'),
  negativeScore: numeric('negativeScore', { precision: 6, scale: 2 }).notNull().default('0'),
  partialCreditMode: varchar('partialCreditMode', { length: 30 }).notNull().default('PROPORTIONAL'),
  answerKeyJson: jsonb('answerKeyJson'),
  explanation: text('explanation'),
  settingsJson: jsonb('settingsJson'),
  status: varchar('status', { length: 20 }).notNull().default('DRAFT'),
  version: integer('version').notNull().default(1),
  usageCount: integer('usageCount').notNull().default(0),
  lastUsedAt: timestamp('lastUsedAt', { withTimezone: true }),
  createdByUserId: integer('createdByUserId').references((): AnyPgColumn => users.id),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updatedAt', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index('idx_qbi_pick').on(t.universityId, t.courseId, t.type, t.status),
  index('idx_qbi_owner').on(t.ownerStaffId),
  index('idx_qbi_course').on(t.courseId),
]);

/** گزینه/جفت/ناحیهٔ سؤال. */
export const question_bank_options = pgTable('question_bank_options', {
  id: serial('id').primaryKey(),
  questionId: integer('questionId').notNull().references(() => question_bank_items.id, { onDelete: 'cascade' }),
  order: integer('order').notNull().default(0),
  label: varchar('label', { length: 10 }),
  body: text('body').notNull(),
  isCorrect: smallint('isCorrect').notNull().default(0),
  scoreShare: numeric('scoreShare', { precision: 6, scale: 2 }),
  matchKey: varchar('matchKey', { length: 100 }),
  feedback: text('feedback'),
}, (t) => [
  unique('uq_qbo_order').on(t.questionId, t.order),
]);

/** سؤال داخل آزمون + snapshot قفل‌شده در لحظهٔ انتشار. */
export const online_exam_questions = pgTable('online_exam_questions', {
  id: serial('id').primaryKey(),
  examId: integer('examId').notNull().references(() => online_exam_defs.id, { onDelete: 'cascade' }),
  sectionId: integer('sectionId').references(() => online_exam_sections.id, { onDelete: 'set null' }),
  questionId: integer('questionId').references(() => question_bank_items.id, { onDelete: 'set null' }),
  order: integer('order').notNull().default(0),
  score: numeric('score', { precision: 6, scale: 2 }).notNull().default('1'),
  isMandatory: smallint('isMandatory').notNull().default(1),
  poolGroupId: varchar('poolGroupId', { length: 40 }),
  snapshotJson: jsonb('snapshotJson'),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index('idx_oeq_exam').on(t.examId, t.order),
  index('idx_oeq_section').on(t.sectionId),
  index('idx_oeq_pool').on(t.examId, t.poolGroupId),
]);

/** قاعدهٔ استخر تصادفی — کدام سؤال‌ها و چند تا از بانک کشیده شوند. */
export const online_exam_pool_rules = pgTable('online_exam_pool_rules', {
  id: serial('id').primaryKey(),
  examId: integer('examId').notNull().references(() => online_exam_defs.id, { onDelete: 'cascade' }),
  sectionId: integer('sectionId').references(() => online_exam_sections.id, { onDelete: 'cascade' }),
  tagFilter: text('tagFilter'),
  typeFilter: varchar('typeFilter', { length: 60 }),
  difficultyMin: smallint('difficultyMin'),
  difficultyMax: smallint('difficultyMax'),
  drawCount: integer('drawCount').notNull(),
  scoreEach: numeric('scoreEach', { precision: 6, scale: 2 }).notNull().default('1'),
  drawMode: varchar('drawMode', { length: 20 }).notNull().default('PER_STUDENT'),
  /** استخر بستهٔ PER_STUDENT که هنگام انتشار از بانک مالک منجمد می‌شود (شناسه + فراداده + snapshot). */
  frozenPoolJson: jsonb('frozenPoolJson'),
}, (t) => [
  index('idx_oepr_exam').on(t.examId, t.sectionId),
]);


// ══════════════════════════════════════════════════════════════════════
//  ماژول آزمون آنلاین — مهاجرت 0161 (تلاش، پاسخ، رخداد)
// ══════════════════════════════════════════════════════════════════════

/** یک تلاش دانشجو — زمان پایان فقط از سرور. */
export const online_exam_attempts = pgTable('online_exam_attempts', {
  id: serial('id').primaryKey(),
  examId: integer('examId').notNull().references(() => online_exam_defs.id, { onDelete: 'cascade' }),
  studentId: integer('studentId').notNull().references(() => students.id),
  enrollmentId: integer('enrollmentId').notNull().references(() => enrollments.id),
  attemptNo: integer('attemptNo').notNull().default(1),
  status: varchar('status', { length: 20 }).notNull().default('IN_PROGRESS'),
  seed: varchar('seed', { length: 80 }).notNull(),
  formVariant: varchar('formVariant', { length: 40 }),
  startedAt: timestamp('startedAt', { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp('expiresAt', { withTimezone: true }).notNull(),
  submittedAt: timestamp('submittedAt', { withTimezone: true }),
  submitReason: varchar('submitReason', { length: 20 }),
  score: numeric('score', { precision: 8, scale: 2 }),
  maxScore: numeric('maxScore', { precision: 8, scale: 2 }),
  percentage: numeric('percentage', { precision: 6, scale: 2 }),
  passed: smallint('passed'),
  /** نتیجهٔ تعیین سطح — snapshot در لحظهٔ نمره‌دهی؛ تغییر برش‌ها آن را عوض نمی‌کند. */
  levelResult: jsonb('levelResult'),
  sessionTokenHash: varchar('sessionTokenHash', { length: 128 }),
  lastHeartbeatAt: timestamp('lastHeartbeatAt', { withTimezone: true }),
  extraTimePercent: smallint('extraTimePercent').notNull().default(0),
  integrityScore: smallint('integrityScore').notNull().default(100),
  ipFirst: varchar('ipFirst', { length: 64 }),
  ipLast: varchar('ipLast', { length: 64 }),
  uaHash: varchar('uaHash', { length: 64 }),

  // ── نظارت سخت (0163) ──
  /** قفل نظارتیِ همین تلاش در لحظهٔ شروع (snapshot؛ تغییر تنظیمات آزمون اثر ندارد). */
  lockdownLevelAtStart: varchar('lockdownLevelAtStart', { length: 20 }).notNull().default('NONE'),
  webcamRequiredAtStart: smallint('webcamRequiredAtStart').notNull().default(0),
  sebVerifiedAt: timestamp('sebVerifiedAt', { withTimezone: true }),
  sebMismatchCount: integer('sebMismatchCount').notNull().default(0),
  /** هش SHA-256 گذرواژهٔ خروج SEB — متن هرگز ذخیره نمی‌شود. */
  sebQuitPasswordHash: varchar('sebQuitPasswordHash', { length: 128 }),
  webcamConsentAt: timestamp('webcamConsentAt', { withTimezone: true }),
  lastWebcamAt: timestamp('lastWebcamAt', { withTimezone: true }),
  deviceHash: varchar('deviceHash', { length: 64 }),
  extendedMinutes: integer('extendedMinutes').notNull().default(0),
  voidReason: text('voidReason'),
  voidedByUserId: integer('voidedByUserId').references((): AnyPgColumn => users.id),
  voidedAt: timestamp('voidedAt', { withTimezone: true }),

  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex('uq_oea_attempt').on(t.examId, t.studentId, t.attemptNo),
  index('idx_oea_exam_status').on(t.examId, t.status),
  index('idx_oea_student').on(t.studentId, t.examId),
  index('idx_oea_live').on(t.examId, t.status, t.lastHeartbeatAt),
]);

/** سؤالِ همان تلاش + snapshot قفل‌شده (شامل کلید؛ فقط سرور). */
export const online_exam_attempt_questions = pgTable('online_exam_attempt_questions', {
  id: serial('id').primaryKey(),
  attemptId: integer('attemptId').notNull().references(() => online_exam_attempts.id, { onDelete: 'cascade' }),
  examQuestionId: integer('examQuestionId').references(() => online_exam_questions.id, { onDelete: 'set null' }),
  questionId: integer('questionId').references(() => question_bank_items.id, { onDelete: 'set null' }),
  order: integer('order').notNull(),
  score: numeric('score', { precision: 6, scale: 2 }).notNull().default('1'),
  snapshotJson: jsonb('snapshotJson').notNull(),
  renderOptionsJson: jsonb('renderOptionsJson'),
  answerJson: jsonb('answerJson'),
  answerUpdatedAt: timestamp('answerUpdatedAt', { withTimezone: true }),
  /** شمارهٔ توالی یکنواخت پاسخ برای جلوگیری از بازنویسی نسخهٔ کهنه در سطح DB. */
  answerSeq: integer('answerSeq').notNull().default(0),
  autoScore: numeric('autoScore', { precision: 6, scale: 2 }),
  manualScore: numeric('manualScore', { precision: 6, scale: 2 }),
  finalScore: numeric('finalScore', { precision: 6, scale: 2 }),
  gradingStatus: varchar('gradingStatus', { length: 20 }).notNull().default('UNGRADED'),
  graderUserId: integer('graderUserId').references((): AnyPgColumn => users.id),
  graderComment: text('graderComment'),
  isFlaggedByStudent: smallint('isFlaggedByStudent').notNull().default(0),
  timeSpentMs: integer('timeSpentMs').notNull().default(0),
}, (t) => [
  uniqueIndex('uq_oeaq_order').on(t.attemptId, t.order),
  index('idx_oeaq_attempt').on(t.attemptId),
  index('idx_oeaq_exam_question').on(t.examQuestionId),
]);

/** رخدادهای یکپارچگی — append-only. */
export const online_exam_events = pgTable('online_exam_events', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  attemptId: integer('attemptId').notNull().references(() => online_exam_attempts.id, { onDelete: 'cascade' }),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  type: varchar('type', { length: 40 }).notNull(),
  severity: varchar('severity', { length: 10 }).notNull().default('INFO'),
  payloadJson: jsonb('payloadJson'),
  ip: varchar('ip', { length: 64 }),
  uaHash: varchar('uaHash', { length: 64 }),
}, (t) => [
  index('idx_oee_attempt_at').on(t.attemptId, t.at),
  index('idx_oee_type_at').on(t.type, t.at),
]);

// ══════════════════════════════════════════════════════════════════════
//  ماژول آزمون آنلاین — مهاجرت 0162 (تعیین سطح، اتصال کارنامه، انتشار)
// ══════════════════════════════════════════════════════════════════════

/**
 * اتصال آیندهٔ نمرهٔ آزمون به کارنامه.
 * در v1 فقط `REPORT_ONLY` نوشته می‌شود: ردیف ثبت می‌شود تا فعال‌سازی بعدی
 * فقط تغییر تنظیم باشد، نه مهاجرت. هیچ نوشتنی روی `enrollments` انجام نمی‌شود.
 */
export const online_exam_grade_syncs = pgTable('online_exam_grade_syncs', {
  id: serial('id').primaryKey(),
  examId: integer('examId').notNull().references(() => online_exam_defs.id, { onDelete: 'cascade' }),
  enrollmentId: integer('enrollmentId').notNull().references(() => enrollments.id, { onDelete: 'cascade' }),
  attemptId: integer('attemptId').references(() => online_exam_attempts.id, { onDelete: 'set null' }),
  component: varchar('component', { length: 20 }).notNull().default('NONE'),
  /** نمرهٔ پیشنهادی در مقیاس ۲۰. */
  score: numeric('score', { precision: 6, scale: 2 }),
  previousValue: numeric('previousValue', { precision: 6, scale: 2 }),
  /** REPORT_ONLY | PENDING | APPLIED | FAILED | REVERTED */
  status: varchar('status', { length: 20 }).notNull().default('REPORT_ONLY'),
  appliedByUserId: integer('appliedByUserId').references((): AnyPgColumn => users.id),
  appliedAt: timestamp('appliedAt', { withTimezone: true }),
  note: text('note'),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex('uq_oegs_exam_enrollment_component').on(t.examId, t.enrollmentId, t.component),
  index('idx_oegs_exam_status').on(t.examId, t.status),
  index('idx_oegs_enrollment').on(t.enrollmentId),
]);

/**
 * تسهیلات زمان آزمون برای یک دانشجو (مثلاً ۲۵٪ زمان اضافه).
 * هنگام شروع هر تلاش خوانده و درصد مؤثر روی همان تلاش snapshot می‌شود؛
 * تغییر بعدی فقط بر تلاش‌های بعدی اثر دارد.
 */
export const online_exam_accommodations = pgTable('online_exam_accommodations', {
  id: serial('id').primaryKey(),
  examId: integer('examId').notNull().references(() => online_exam_defs.id, { onDelete: 'cascade' }),
  studentId: integer('studentId').notNull().references(() => students.id, { onDelete: 'cascade' }),
  extraTimePercent: smallint('extraTimePercent').notNull().default(0),
  reason: text('reason'),
  grantedByUserId: integer('grantedByUserId').references((): AnyPgColumn => users.id),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updatedAt', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex('uq_oea_accommodation').on(t.examId, t.studentId),
  index('idx_oea_accommodation_exam').on(t.examId),
]);

/** هر بار انتشار نتیجه برای دانشجوها — ردّ حسابرسی قابل ارجاع. */
export const online_exam_result_publications = pgTable('online_exam_result_publications', {
  id: serial('id').primaryKey(),
  examId: integer('examId').notNull().references(() => online_exam_defs.id, { onDelete: 'cascade' }),
  publishedByUserId: integer('publishedByUserId').references((): AnyPgColumn => users.id),
  publishedAt: timestamp('publishedAt', { withTimezone: true }).notNull().defaultNow(),
  /** ALL_GRADED | SELECTED */
  scope: varchar('scope', { length: 30 }).notNull().default('ALL_GRADED'),
  publishedCount: integer('publishedCount').notNull().default(0),
  note: text('note'),
}, (t) => [
  index('idx_oerp_exam_at').on(t.examId, t.publishedAt),
]);

/**
 * گزارش تخلف — چرخهٔ «باز → بررسی → بسته» دارد و باید قابل ویرایش باشد،
 * پس در `online_exam_events` فقط-افزودنی نمی‌گنجد (0163).
 */
export const online_exam_incidents = pgTable('online_exam_incidents', {
  id: serial('id').primaryKey(),
  examId: integer('examId').notNull().references(() => online_exam_defs.id, { onDelete: 'cascade' }),
  attemptId: integer('attemptId').notNull().references(() => online_exam_attempts.id, { onDelete: 'cascade' }),
  type: varchar('type', { length: 40 }).notNull(),
  description: text('description'),
  evidenceUrl: text('evidenceUrl'),
  reportedByUserId: integer('reportedByUserId').references((): AnyPgColumn => users.id),
  /** OPEN | REVIEWING | RESOLVED | DISMISSED */
  status: varchar('status', { length: 20 }).notNull().default('OPEN'),
  resolution: text('resolution'),
  resolvedByUserId: integer('resolvedByUserId').references((): AnyPgColumn => users.id),
  resolvedAt: timestamp('resolvedAt', { withTimezone: true }),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index('idx_oei_exam_status').on(t.examId, t.status, t.createdAt),
  index('idx_oei_attempt').on(t.attemptId, t.createdAt),
]);

/**
 * عکس وب‌کم — مدرک، نه دادهٔ آموزشی.
 * متن تصویر در MinIO است؛ این‌جا فقط کلید شیء + مهلت نگهداری. `deletedAt`
 * می‌ماند تا «حذف انجام شد» قابل حسابرسی باشد، در حالی که شیء پاک شده است.
 */
export const online_exam_webcam_shots = pgTable('online_exam_webcam_shots', {
  id: serial('id').primaryKey(),
  attemptId: integer('attemptId').notNull().references(() => online_exam_attempts.id, { onDelete: 'cascade' }),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  objectKey: varchar('objectKey', { length: 300 }).notNull(),
  mime: varchar('mime', { length: 40 }).notNull().default('image/jpeg'),
  bytes: integer('bytes').notNull().default(0),
  /** PERIODIC | EVENT | MANUAL */
  trigger: varchar('trigger', { length: 20 }).notNull().default('PERIODIC'),
  expiresAt: timestamp('expiresAt', { withTimezone: true }).notNull(),
  deletedAt: timestamp('deletedAt', { withTimezone: true }),
}, (t) => [
  index('idx_oews_attempt_at').on(t.attemptId, t.at),
  index('idx_oews_expiry').on(t.expiresAt),
]);

/**
 * اعتراض به نمره و درخواست بازبینی (مهاجرت ۰۱۶۴) — هم برای آزمون آنلاین و
 * هم برای امتحان آفلاین (کاغذی) با «کمی تغییر» همان گردشکار:
 *
 *  ① kind = 'OBJECTION' — «اعتراض به نمره» پیش از نهایی‌شدن نمرات:
 *     دانشجو روی نمرهٔ (گرید‌شدهٔ) درس اعتراض میزند → مستقیم به استادِ درس
 *     میرسد و خود استاد پاسخ میدهد. با نهایی‌شدن نمرات ارائه بسته میشود.
 *  ② kind = 'REVIEW' — «درخواست بازبینی نمره» فقط پس از نهایی‌شدن نمرات
 *     (course_offerings.gradesFinalizedAt):
 *     ۱. درخواست مستقیم به «مدیرگروه» میرود (departments.headStaffId گروهِ درس؛
 *        NULL = ادمین دستی تعیین میکند). مدیرگروه میتواند خودش مصحح دوم باشد.
 *     ۲. مدیرگروه «مصحح دوم» را تعیین میکند (یا رد میکند)؛ هنگام تخصیص،
 *        حق‌التدریسِ اصلاح (ساعتِ تنظیم‌شدهٔ ادمین) اسنپ‌شات میشود.
 *     ۳. مصحح دوم برگه را بازبینی و نمرهٔ پیشنهادی ثبت میکند — نمرهٔ اصلی تا
 *        حکم شورا دستنخورده میماند (audit-friendly).
 *     ۴. تفاوت نمره → ارجاع به «شورای آموزشی»؛ حکم (اعمال تغییر یا تأیید
 *        نمرهٔ اولیه) ادمین ثبت میکند.
 *
 * لنگرگاه:
 *  - source = 'ONLINE' → attemptId (تلاش آزمون آنلاین) + onlineExamId
 *  - source = 'OFFLINE' → فقط enrollmentId (برگه فیزیکی است؛ مصحح دوم کاغذ را
 *    بازبینی و فقط نمرهٔ پیشنهادی ثبت میکند — هیچ سؤالی سیستمی وجود ندارد)
 *  - در هر دو حالت enrollmentId پر میشود (اجزای نمرهٔ میان‌ترم/فعالیت و… از
 *    همان خوانده میشود تا مدیرگروه سنجش نسبی داشته باشد).
 */
export const online_exam_review_requests = pgTable('online_exam_review_requests', {
  id: serial('id').primaryKey(),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  /** ONLINE = آزمون آنلاین | OFFLINE = امتحان کاغذی */
  source: varchar('source', { length: 20 }).notNull().default('ONLINE'),
  /** OBJECTION = اعتراض به نمره (پیش از نهایی، پاسخ استاد) | REVIEW = بازبینی (پس از نهایی، گردشکار مدیرگروه) */
  kind: varchar('kind', { length: 20 }).notNull().default('REVIEW'),
  /** آزمون آنلاین (فقط ONLINE) */
  onlineExamId: integer('onlineExamId').references(() => online_exam_defs.id, { onDelete: 'cascade' }),
  /** تلاش آزمون آنلاین (فقط ONLINE؛ NULL برای OFFLINE) */
  attemptId: integer('attemptId').references(() => online_exam_attempts.id, { onDelete: 'cascade' }),
  /** لنگرگاه مشترک — ثبت‌نامِ همان درس (هر دو منبع) */
  enrollmentId: integer('enrollmentId').notNull().references(() => enrollments.id),
  studentId: integer('studentId').notNull().references(() => students.id),
  /** توضیح اعتراض/درخواست دانشجو */
  reasonText: text('reasonText').notNull(),
  /** OBJECTION: OBJECTION_PENDING → OBJECTION_ANSWERED · REVIEW: PENDING_HEAD → ASSIGNED → NO_CHANGE|COUNCIL → RESOLVED (یا REJECTED) */
  status: varchar('status', { length: 30 }).notNull().default('PENDING_HEAD'),
  /** استادِ صاحب درس (گیرندهٔ OBJECTION) */
  professorStaffId: integer('professorStaffId').references(() => staff.id),
  /** مدیرگروهِ رسیدگیکننده (از departments.headStaffId گروهِ درس — فقط REVIEW) */
  headStaffId: integer('headStaffId').references(() => staff.id),
  /** مصحح دومِ تعیینشده توسط مدیرگروه (فقط REVIEW) — مدیرگروه میتواند خودش مصحح دوم باشد */
  assignedStaffId: integer('assignedStaffId').references(() => staff.id),
  assignedAt: timestamp('assignedAt', { withTimezone: true }),
  /** ساعت حق‌التدریسِ اصلاحِ ثبتشده برای مصحح دوم هنگام تخصیص (اسنپ‌شاتِ تنظیم؛ 0/NULL = بدون حق‌التدریس) */
  graderPayHours: numeric('graderPayHours', { precision: 5, scale: 2 }),
  /** نمرهٔ فعلی هنگام ثبت درخواست (آنلاین: تلاش | آفلاین: gradeValue ثبتنام) */
  oldTotal: numeric('oldTotal', { precision: 8, scale: 2 }),
  /** نمرهٔ پیشنهادی مصحح دوم + توضیح (فقط REVIEW) */
  proposedTotal: numeric('proposedTotal', { precision: 8, scale: 2 }),
  regradeNote: text('regradeNote'),
  regradedAt: timestamp('regradedAt', { withTimezone: true }),
  /** پاسخ استاد به OBJECTION */
  professorReply: text('professorReply'),
  professorReplyAt: timestamp('professorReplyAt', { withTimezone: true }),
  /** متن مصوبهٔ شورای آموزشی + تصمیم (فقط REVIEW) */
  councilNote: text('councilNote'),
  /** APPLY_CHANGE | KEEP_ORIGINAL */
  councilDecision: varchar('councilDecision', { length: 30 }),
  councilDecidedAt: timestamp('councilDecidedAt', { withTimezone: true }),
  resolvedAt: timestamp('resolvedAt', { withTimezone: true }),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updatedAt', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  // حداکثر یک OBJECTION و یک REVIEW برای هر تلاش آنلاین
  uniqueIndex('uq_oerr_online_attempt').on(t.attemptId, t.kind).where(sql`"attemptId" is not null`),
  // و برای آفلاین، حداکثر یکی از هر kind برای هر ثبت‌نام
  uniqueIndex('uq_oerr_offline_enrollment').on(t.enrollmentId, t.kind).where(sql`"source" = 'OFFLINE'`),
  index('idx_oerr_head_status').on(t.headStaffId, t.status),
  index('idx_oerr_assigned_status').on(t.assignedStaffId, t.status),
  index('idx_oerr_prof_status').on(t.professorStaffId, t.status),
  index('idx_oerr_enrollment').on(t.enrollmentId),
]);

// ── P1-06: اعلان‌های زمان‌بندی‌شده (حذف‌و‌اضافه، معرفی به استاد و ...) ──
export const announcements = pgTable('announcements', {
  id: serial('id').primaryKey(),
  universityId: integer('universityId').notNull().references((): AnyPgColumn => universities.id),
  title: varchar('title', { length: 200 }).notNull(),
  body: text('body').notNull(),
  audience: varchar('audience', { length: 20 }).notNull().default('ALL'), // ALL | STUDENT | PROFESSOR
  startsAt: timestamp('startsAt').notNull(),
  endsAt: timestamp('endsAt').notNull(),
  isActive: integer('isActive').notNull().default(1),
  createdBy: integer('createdBy').references((): AnyPgColumn => users.id),
  createdAt: timestamp('createdAt').defaultNow(),
  updatedAt: timestamp('updatedAt').defaultNow(),
}, (t) => [
  index('idx_announcements_uni_active').on(t.universityId, t.isActive),
  index('idx_announcements_window').on(t.startsAt, t.endsAt),
]);

// ── P1-08: مرکز پیام یکپارچه (دانشجو/استاد/کارشناس) ──
export const message_center_messages = pgTable('message_center_messages', {
  id: serial('id').primaryKey(),
  universityId: integer('universityId').notNull().references((): AnyPgColumn => universities.id),
  senderUserId: integer('senderUserId').notNull().references((): AnyPgColumn => users.id),
  title: varchar('title', { length: 200 }).notNull(),
  body: text('body').notNull(),
  audience: varchar('audience', { length: 20 }).notNull().default('ALL'), // ALL | STUDENT | PROFESSOR | USER
  targetUserId: integer('targetUserId').references((): AnyPgColumn => users.id),
  createdAt: timestamp('createdAt').defaultNow(),
}, (t) => [
  index('idx_msgcenter_messages_uni_created').on(t.universityId, t.createdAt),
]);

export const message_center_recipients = pgTable('message_center_recipients', {
  id: serial('id').primaryKey(),
  messageId: integer('messageId').notNull().references((): AnyPgColumn => message_center_messages.id, { onDelete: 'cascade' }),
  userId: integer('userId').notNull().references((): AnyPgColumn => users.id),
  universityId: integer('universityId').notNull().references((): AnyPgColumn => universities.id),
  isRead: integer('isRead').notNull().default(0),
  readAt: timestamp('readAt'),
  createdAt: timestamp('createdAt').defaultNow(),
}, (t) => [
  unique('uq_msgcenter_recipient').on(t.messageId, t.userId),
  index('idx_msgcenter_recipients_user').on(t.universityId, t.userId, t.isRead),
  index('idx_msgcenter_recipients_message').on(t.messageId),
]);

// ── P3-02: نظرسنجی عمومی/انتخابات ─────────────────────────────────────────
// سه جدول با مالکیتِ دانشگاه؛ رأی یک‌باره با یکتاییِ (pollId, userId, optionId).
// شناسهٔ رأی‌دهنده فقط برای جلوگیری از رأیِ تکراری نگهداری می‌شود و در هیچ
// خروجی/گزارشی نمایش داده نمی‌شود (ناشناسی در سطح نمایش).
export const polls = pgTable('polls', {
  id: serial('id').primaryKey(),
  universityId: integer('universityId').notNull().references((): AnyPgColumn => universities.id),
  kind: varchar('kind', { length: 20 }).notNull().default('POLL'), // POLL | ELECTION
  title: varchar('title', { length: 200 }).notNull(),
  description: text('description'),
  audience: varchar('audience', { length: 20 }).notNull().default('STUDENT'), // STUDENT | PROFESSOR | ALL
  status: varchar('status', { length: 20 }).notNull().default('DRAFT'), // DRAFT | OPEN | CLOSED
  maxChoices: integer('maxChoices').notNull().default(1),
  showResults: varchar('showResults', { length: 20 }).notNull().default('AFTER_CLOSE'), // LIVE | AFTER_CLOSE | NEVER
  startsAt: timestamp('startsAt').notNull(),
  endsAt: timestamp('endsAt').notNull(),
  createdBy: integer('createdBy').references((): AnyPgColumn => users.id),
  createdAt: timestamp('createdAt').defaultNow(),
  updatedAt: timestamp('updatedAt').defaultNow(),
}, (t) => [
  index('idx_polls_uni_status').on(t.universityId, t.status),
  index('idx_polls_window').on(t.startsAt, t.endsAt),
]);

export const poll_options = pgTable('poll_options', {
  id: serial('id').primaryKey(),
  pollId: integer('pollId').notNull().references((): AnyPgColumn => polls.id, { onDelete: 'cascade' }),
  universityId: integer('universityId').notNull().references((): AnyPgColumn => universities.id),
  title: varchar('title', { length: 200 }).notNull(),
  sortOrder: integer('sortOrder').notNull().default(0),
  createdAt: timestamp('createdAt').defaultNow(),
}, (t) => [
  index('idx_poll_options_poll').on(t.pollId),
]);

export const poll_votes = pgTable('poll_votes', {
  id: serial('id').primaryKey(),
  pollId: integer('pollId').notNull().references((): AnyPgColumn => polls.id, { onDelete: 'cascade' }),
  optionId: integer('optionId').notNull().references((): AnyPgColumn => poll_options.id, { onDelete: 'cascade' }),
  userId: integer('userId').notNull().references((): AnyPgColumn => users.id),
  universityId: integer('universityId').references((): AnyPgColumn => universities.id),
  createdAt: timestamp('createdAt').defaultNow(),
}, (t) => [
  unique('uq_poll_votes_user_choice').on(t.pollId, t.userId, t.optionId),
  index('idx_poll_votes_poll').on(t.pollId),
  index('idx_poll_votes_user').on(t.pollId, t.userId),
]);

// ── بخش B — ردیف ۹ (G7): منابع و ضرایب ارزشیابی چندمنبعی (مثلثی‌سازی) ──────
// چهار منبع با وزن قابل تنظیم در سطح دانشگاه (یا دورهٔ خاص):
//   STUDENT      — دانشجوی عادیِ همان کلاس
//   STUDENT_TOP20 — ۲۰٪ بالای کلاس بر پایهٔ نمرهٔ نهایی (وزنِ بالاتر)
//   VICE_EDU     — معاون آموزش
//   DEP_HEAD     — مدیر گروه
export const evaluation_source_weights = pgTable('evaluation_source_weights', {
  id: serial('id').primaryKey(),
  universityId: integer('universityId').notNull().references((): AnyPgColumn => universities.id),
  // تهی = اعمال سراسریِ دانشگاه؛ مقداردار = مخصوص همان دورهٔ ارزشیابی
  periodId: integer('periodId').references((): AnyPgColumn => evaluation_periods.id),
  source: varchar('source', { length: 20 }).notNull(),
  weight: numeric('weight', { precision: 5, scale: 2 }).notNull().default('1.00'),
  isActive: integer('isActive').notNull().default(1),
  updatedAt: timestamp('updatedAt').defaultNow(),
}, (t) => [
  index('idx_eval_src_weights_uni').on(t.universityId, t.periodId),
]);

// ── بخش B — ردیف ۱۰ (G8-الف): پست سازمانی با اعتبار زمانی ──────────────────
export const org_posts = pgTable('org_posts', {
  id: serial('id').primaryKey(),
  universityId: integer('universityId').notNull().references((): AnyPgColumn => universities.id),
  code: varchar('code', { length: 30 }).notNull(),
  title: varchar('title', { length: 150 }).notNull(),
  description: text('description'),
  isActive: integer('isActive').notNull().default(1),
  createdAt: timestamp('createdAt').defaultNow(),
  updatedAt: timestamp('updatedAt').defaultNow(),
}, (t) => [
  unique('uq_org_posts_uni_code').on(t.universityId, t.code),
]);

export const org_post_assignments = pgTable('org_post_assignments', {
  id: serial('id').primaryKey(),
  userId: integer('userId').notNull().references((): AnyPgColumn => users.id),
  postId: integer('postId').notNull().references((): AnyPgColumn => org_posts.id, { onDelete: 'cascade' }),
  universityId: integer('universityId').notNull().references((): AnyPgColumn => universities.id),
  startsAt: timestamp('startsAt').notNull(),
  endsAt: timestamp('endsAt'),
  isActive: integer('isActive').notNull().default(1),
  createdAt: timestamp('createdAt').defaultNow(),
}, (t) => [
  index('idx_org_post_assign_post').on(t.postId),
  index('idx_org_post_assign_user').on(t.universityId, t.userId, t.isActive),
]);

// ── بخش B — ردیف ۱۰ (G8-ب): پنجره‌های تقویم آموزشی (گارد زمانی) ─────────────
export const term_windows = pgTable('term_windows', {
  id: serial('id').primaryKey(),
  universityId: integer('universityId').notNull().references((): AnyPgColumn => universities.id),
  termId: integer('termId').notNull().references((): AnyPgColumn => academic_terms.id),
  // ENROLL | LATE_ENROLL | DROP_ADD | EMERGENCY_DROP | EXAMS | THESIS_REVIEW
  kind: varchar('kind', { length: 30 }).notNull(),
  title: varchar('title', { length: 150 }).notNull(),
  audience: varchar('audience', { length: 20 }).notNull().default('STUDENT'), // STUDENT | STAFF | ALL
  startsAt: timestamp('startsAt').notNull(),
  endsAt: timestamp('endsAt').notNull(),
  allowAdminOverride: integer('allowAdminOverride').notNull().default(1),
  isActive: integer('isActive').notNull().default(1),
  createdAt: timestamp('createdAt').defaultNow(),
  updatedAt: timestamp('updatedAt').defaultNow(),
}, (t) => [
  index('idx_term_windows_scope').on(t.universityId, t.termId, t.kind),
]);

// ── بخش B — ردیف ۱۰ (G8-ج): بازبینی دروس توسط استاد راهنما ──────────────────
export const enrollment_supervisor_reviews = pgTable('enrollment_supervisor_reviews', {
  id: serial('id').primaryKey(),
  enrollmentId: integer('enrollmentId').notNull().references((): AnyPgColumn => enrollments.id, { onDelete: 'cascade' }),
  universityId: integer('universityId').notNull().references((): AnyPgColumn => universities.id),
  // کاربرِ بررسی‌کننده (استاد راهنما/مدیر گروه)
  reviewerUserId: integer('reviewerUserId').notNull().references((): AnyPgColumn => users.id),
  // SUBMITTED | IN_REVIEW | APPROVED | CHANGED | REJECTED
  status: varchar('status', { length: 20 }).notNull().default('SUBMITTED'),
  comment: text('comment'),
  createdAt: timestamp('createdAt').defaultNow(),
  updatedAt: timestamp('updatedAt').defaultNow(),
}, (t) => [
  unique('uq_supervisor_review_enrollment').on(t.enrollmentId),
  index('idx_supervisor_review_uni').on(t.universityId, t.reviewerUserId),
]);

// ── بخش B — ردیف ۱۲ (P3-03): درخواست خدمات رفاهی/سلفسرویس دانشجو ────────────
export const welfare_requests = pgTable('welfare_requests', {
  id: serial('id').primaryKey(),
  universityId: integer('universityId').notNull().references((): AnyPgColumn => universities.id),
  studentId: integer('studentId').notNull().references((): AnyPgColumn => students.id),
  // وام | کمک‌هزینه | خوابگاه | سبد غذا | سایر
  kind: varchar('kind', { length: 50 }).notNull(),
  title: varchar('title', { length: 200 }).notNull(),
  details: text('details'),
  // SUBMITTED | UNDER_REVIEW | ACCEPTED | REJECTED | DONE
  status: varchar('status', { length: 20 }).notNull().default('SUBMITTED'),
  decisionComment: text('decisionComment'),
  handledBy: integer('handledBy').references((): AnyPgColumn => users.id),
  createdAt: timestamp('createdAt').defaultNow(),
  updatedAt: timestamp('updatedAt').defaultNow(),
  closedAt: timestamp('closedAt'),
}, (t) => [
  index('idx_welfare_uni_status').on(t.universityId, t.status),
  index('idx_welfare_student').on(t.studentId),
]);
