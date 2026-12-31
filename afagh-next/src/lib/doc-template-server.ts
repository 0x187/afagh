import 'server-only';

/**
 * «قالب اسناد» — لایهٔ داده و دادهٔ واقعی سند (سرور).
 *
 * قواعد:
 *  • نبودِ ردیف = قالب پیش‌فرض کد؛ چاپ سند هرگز به وجود ردیف وابسته نیست.
 *  • اولویت: تعریف دانشگاه فعال > تعریف سراسری > پیش‌فرض کد.
 *  • منبع QR قابل تنظیم است (AUTO/CUSTOM/NONE) و نشانی از الگوی قالب ساخته
 *    می‌شود؛ محل چاپ QR در خودِ قالب (`{{qr}}` یا `{%qr}`) تعیین می‌شود.
 *  • دادهٔ سند از دو منبع می‌آید: پروندهٔ دانشجو (گواهی اشتغال به تحصیل) یا
 *    مدرک صادرشده (گواهی موقت/دانشنامه/ریزنمرات).
 */
import { and, asc, eq, isNull, or, sql, desc } from 'drizzle-orm';
import { db } from '@/db';
import { decryptPii } from '@/lib/pii';
import {
  academic_terms, degree_level_configs, doc_template_defs, issued_degrees, majors,
  student_requests, students, users,
} from '@/db/schema';
import { createLogger } from '@/lib/logger';
import { getPublicBaseUrl } from '@/lib/settings';
import { getReportPrintBrand } from '@/lib/report-print-brand';
import { qrSvg } from '@/lib/qr';
import QRCode from 'qrcode';
import { faDigits, toJalaliFromDate } from '@/lib/calendar';
import {
  DOC_KIND_BY_CODE, DOC_KINDS, defaultTemplateFor, isDocKind, missingPlaceholders,
  renderDocTemplate, sampleDocVars,
  type DocKindCode, type DocTemplateRow, type DocTemplateView, type QrSource,
} from '@/lib/doc-template';

export type { DocTemplateRow, DocTemplateView } from '@/lib/doc-template';

const log = createLogger({ module: 'doc-template' });
const MAX_TEMPLATE = 60_000;

export type IssuedDegreeRow = typeof issued_degrees.$inferSelect;

const normalizeOrientation = (v: unknown): 'portrait' | 'landscape' => (v === 'landscape' ? 'landscape' : 'portrait');
const normalizeQrSource = (v: unknown): QrSource => (v === 'CUSTOM' || v === 'NONE' ? v : 'AUTO');

function toRow(r: typeof doc_template_defs.$inferSelect): DocTemplateRow | null {
  if (!isDocKind(r.code)) return null;
  return {
    id: r.id,
    code: r.code,
    title: r.title,
    templateKind: r.templateKind === 'DOCX' ? 'DOCX' : 'HTML',
    hasDocx: !!r.templateDocx && (r.docxSize ?? 0) > 0,
    docxFileName: r.docxFileName ?? null,
    docxSize: r.docxSize ?? null,
    docxUpdatedAt: r.docxUpdatedAt ? new Date(r.docxUpdatedAt).toISOString() : null,
    templateHtml: r.templateHtml,
    orientation: normalizeOrientation(r.orientation),
    paperSize: r.paperSize ?? 'A4',
    requiresMinistryCode: r.requiresMinistryCode === 1,
    qrSource: normalizeQrSource(r.qrSource),
    qrUrlTemplate: r.qrUrlTemplate ?? null,
    isActive: r.isActive === 1,
    sortOrder: r.sortOrder ?? 100,
    universityId: r.universityId ?? null,
    updatedAt: r.updatedAt ? new Date(r.updatedAt).toISOString() : null,
  };
}

export async function listDocTemplates(universityId: number | null): Promise<DocTemplateRow[]> {
  const scope = universityId
    ? or(eq(doc_template_defs.universityId, universityId), isNull(doc_template_defs.universityId))
    : isNull(doc_template_defs.universityId);
  const rows = await db.select().from(doc_template_defs)
    .where(scope)
    .orderBy(asc(doc_template_defs.sortOrder), asc(doc_template_defs.id));
  return rows.map(toRow).filter((r): r is DocTemplateRow => r !== null);
}

/** نمای همهٔ انواع سند — حتی آن‌هایی که ردیف ذخیره‌شده ندارند (پیش‌فرض کد). */
export async function docTemplateViews(universityId: number | null): Promise<DocTemplateView[]> {
  const rows = await listDocTemplates(universityId);
  return DOC_KINDS.map((meta) => {
    const own = rows.find((r) => r.code === meta.code && r.universityId === universityId) ?? null;
    const global = rows.find((r) => r.code === meta.code && r.universityId === null) ?? null;
    const def = own ?? global;
    return {
      kind: meta.code,
      label: meta.title,
      hint: meta.hint,
      dataSource: meta.dataSource,
      def,
      effectiveTemplate: def?.templateHtml ?? defaultTemplateFor(meta.code),
      effectiveKind: def?.templateKind === 'DOCX' && def.hasDocx ? 'DOCX' : 'HTML',
      hasDocx: !!def?.hasDocx,
      effectiveOrientation: def?.orientation ?? 'portrait',
      requiresMinistryCode: def?.requiresMinistryCode ?? meta.code === 'GRAD_DIPLOMA',
      qrSource: def?.qrSource ?? meta.defaultQrSource,
      qrUrlTemplate: def?.qrUrlTemplate || meta.defaultQrTemplate,
      isDefault: !def,
    };
  });
}

export async function effectiveDocTemplate(kind: DocKindCode, universityId: number | null): Promise<{
  template: string;
  kind: 'HTML' | 'DOCX';
  hasDocx: boolean;
  orientation: 'portrait' | 'landscape';
  requiresMinistryCode: boolean;
  qrSource: QrSource;
  qrUrlTemplate: string;
  title: string;
  source: 'UNIVERSITY' | 'GLOBAL' | 'DEFAULT';
}> {
  const rows = await db.select().from(doc_template_defs)
    .where(and(eq(doc_template_defs.code, kind), eq(doc_template_defs.isActive, 1)))
    .orderBy(sql`CASE WHEN "universityId" = ${universityId ?? -1} THEN 0 WHEN "universityId" IS NULL THEN 1 ELSE 2 END`, asc(doc_template_defs.id));

  const row = rows.length ? toRow(rows[0]) : null;
  const meta = DOC_KIND_BY_CODE[kind];
  if (row) {
    return {
      template: row.templateHtml,
      kind: row.templateKind === 'DOCX' && row.hasDocx ? 'DOCX' : 'HTML',
      hasDocx: row.hasDocx,
      orientation: row.orientation,
      requiresMinistryCode: row.requiresMinistryCode,
      qrSource: row.qrSource,
      qrUrlTemplate: row.qrUrlTemplate || meta.defaultQrTemplate,
      title: row.title || meta.title,
      source: row.universityId === null ? 'GLOBAL' : 'UNIVERSITY',
    };
  }
  return {
    template: defaultTemplateFor(kind),
    kind: 'HTML',
    hasDocx: false,
    orientation: 'portrait',
    requiresMinistryCode: kind === 'GRAD_DIPLOMA',
    qrSource: meta.defaultQrSource,
    qrUrlTemplate: meta.defaultQrTemplate,
    title: meta.title,
    source: 'DEFAULT',
  };
}

export type SaveDocTemplateInput = {
  kind: string;
  title: string;
  templateHtml: string;
  templateKind?: string;
  qrSource?: string;
  qrUrlTemplate?: string;
  orientation?: string;
  requiresMinistryCode?: boolean;
  isActive?: boolean;
  userId: number;
  universityId: number | null;
};

function validate(input: SaveDocTemplateInput) {
  if (!isDocKind(input.kind)) throw new Error('نوع سند نامعتبر است.');
  const kind = input.kind;
  const title = String(input.title ?? '').trim();
  if (title.length < 3) throw new Error('عنوان سند باید حداقل ۳ نویسه باشد.');
  if (title.length > 150) throw new Error('عنوان سند حداکثر ۱۵۰ نویسه است.');

  const templateKind: 'HTML' | 'DOCX' = input.templateKind === 'DOCX' ? 'DOCX' : 'HTML';
  const template = String(input.templateHtml ?? '');
  if (template.length > MAX_TEMPLATE) throw new Error('بدنهٔ قالب بیش از حد بزرگ است (سقف ۶۰ هزار نویسه).');

  const qrSource = normalizeQrSource(input.qrSource);
  const qrUrlTemplate = String(input.qrUrlTemplate ?? '').trim().slice(0, 500);
  if (qrSource === 'CUSTOM') {
    if (!qrUrlTemplate) throw new Error('در حالت «نشانی سفارشی»، الگوی نشانی QR الزامی است.');
    if (!/\{\{\s*[A-Za-z0-9_]+\s*\}\}/.test(qrUrlTemplate)) {
      throw new Error('الگوی نشانی QR باید حداقل یک placeholder داشته باشد (مثل {{verifyCode}}).');
    }
    const unknown = missingPlaceholders(qrUrlTemplate, sampleDocVars(kind));
    if (unknown.length) throw new Error(`الگوی QR شامل placeholder ناشناخته است: ${unknown.join('، ')}`);
  }

  if (templateKind === 'HTML') {
    if (!template.trim()) throw new Error('بدنهٔ قالب نمی‌تواند خالی باشد.');
    if (!/\{\{\s*[A-Za-z0-9_]+\s*\}\}/.test(template)) {
      throw new Error('قالب باید حداقل یک placeholder داشته باشد (مثل {{fullName}}).');
    }
    const unknown = missingPlaceholders(template, sampleDocVars(kind));
    if (unknown.length) throw new Error(`قالب شامل placeholder ناشناخته است: ${unknown.join('، ')}`);
  }

  return { kind, title, template, templateKind, qrSource, qrUrlTemplate };
}

export async function saveDocTemplate(input: SaveDocTemplateInput): Promise<DocTemplateRow> {
  const { kind, title, template, templateKind, qrSource, qrUrlTemplate } = validate(input);
  const orientation = normalizeOrientation(input.orientation);
  const active = input.isActive === false ? 0 : 1;
  const ministry = input.requiresMinistryCode ? 1 : 0;

  const [existing] = await db.select().from(doc_template_defs)
    .where(and(
      eq(doc_template_defs.code, kind),
      input.universityId === null ? isNull(doc_template_defs.universityId) : eq(doc_template_defs.universityId, input.universityId),
    ))
    .limit(1);

  const effectiveHtml = template.trim() ? template : (existing?.templateHtml || defaultTemplateFor(kind));

  if (existing) {
    const [updated] = await db.update(doc_template_defs).set({
      title, templateHtml: effectiveHtml, templateKind, qrSource, qrUrlTemplate: qrUrlTemplate || null,
      orientation, requiresMinistryCode: ministry, isActive: active,
      updatedByUserId: input.userId, updatedAt: new Date(),
    }).where(eq(doc_template_defs.id, existing.id)).returning();
    log.info('doc_template_updated', { id: existing.id, kind, universityId: input.universityId });
    const row = toRow(updated);
    if (!row) throw new Error('نوع سند ذخیره‌شده نامعتبر است.');
    return row;
  }

  const [inserted] = await db.insert(doc_template_defs).values({
    code: kind, title, templateHtml: effectiveHtml, templateKind, qrSource,
    qrUrlTemplate: qrUrlTemplate || null, orientation, requiresMinistryCode: ministry,
    isActive: active, updatedByUserId: input.userId, universityId: input.universityId,
  }).returning();
  log.info('doc_template_created', { id: inserted.id, kind, universityId: input.universityId });
  const row = toRow(inserted);
  if (!row) throw new Error('نوع سند ذخیره‌شده نامعتبر است.');
  return row;
}

export async function resetDocTemplate(kind: DocKindCode, userId: number, universityId: number | null): Promise<DocTemplateRow> {
  const meta = DOC_KIND_BY_CODE[kind];
  return saveDocTemplate({
    kind,
    title: meta.title,
    templateHtml: defaultTemplateFor(kind),
    templateKind: 'HTML',
    qrSource: meta.defaultQrSource,
    qrUrlTemplate: meta.defaultQrTemplate,
    orientation: 'portrait',
    requiresMinistryCode: kind === 'GRAD_DIPLOMA',
    isActive: true,
    userId,
    universityId,
  });
}

export async function saveDocxTemplate(input: {
  kind: DocKindCode;
  buffer: Buffer;
  fileName: string;
  userId: number;
  universityId: number | null;
}): Promise<DocTemplateRow> {
  const [existing] = await db.select().from(doc_template_defs)
    .where(and(
      eq(doc_template_defs.code, input.kind),
      input.universityId === null ? isNull(doc_template_defs.universityId) : eq(doc_template_defs.universityId, input.universityId),
    ))
    .limit(1);

  const fileName = String(input.fileName || 'template.docx').slice(0, 200);
  const size = input.buffer.length;
  const meta = DOC_KIND_BY_CODE[input.kind];

  if (existing) {
    const [updated] = await db.update(doc_template_defs).set({
      templateKind: 'DOCX',
      templateDocx: input.buffer,
      docxFileName: fileName,
      docxSize: size,
      docxUpdatedAt: new Date(),
      isActive: 1,
      updatedByUserId: input.userId,
      updatedAt: new Date(),
    }).where(eq(doc_template_defs.id, existing.id)).returning();
    log.info('doc_docx_uploaded', { id: existing.id, kind: input.kind, size });
    const row = toRow(updated);
    if (!row) throw new Error('نوع سند ذخیره‌شده نامعتبر است.');
    return row;
  }

  const [inserted] = await db.insert(doc_template_defs).values({
    code: input.kind,
    title: meta.title,
    templateHtml: defaultTemplateFor(input.kind),
    templateKind: 'DOCX',
    templateDocx: input.buffer,
    docxFileName: fileName,
    docxSize: size,
    docxUpdatedAt: new Date(),
    qrSource: meta.defaultQrSource,
    qrUrlTemplate: meta.defaultQrTemplate,
    requiresMinistryCode: input.kind === 'GRAD_DIPLOMA' ? 1 : 0,
    isActive: 1,
    updatedByUserId: input.userId,
    universityId: input.universityId,
  }).returning();
  log.info('doc_docx_created', { id: inserted.id, kind: input.kind, size });
  const row = toRow(inserted);
  if (!row) throw new Error('نوع سند ذخیره‌شده نامعتبر است.');
  return row;
}

export async function loadDocxTemplate(kind: DocKindCode, universityId: number | null): Promise<{ buffer: Buffer; fileName: string; requiresMinistryCode: boolean } | null> {
  const rows = await db.select().from(doc_template_defs)
    .where(and(eq(doc_template_defs.code, kind), eq(doc_template_defs.isActive, 1)))
    .orderBy(sql`CASE WHEN "universityId" = ${universityId ?? -1} THEN 0 WHEN "universityId" IS NULL THEN 1 ELSE 2 END`, asc(doc_template_defs.id));

  for (const r of rows) {
    if (r.templateKind === 'DOCX' && r.templateDocx && (r.docxSize ?? 0) > 0) {
      return {
        buffer: Buffer.from(r.templateDocx),
        fileName: r.docxFileName || `${kind}.docx`,
        requiresMinistryCode: r.requiresMinistryCode === 1,
      };
    }
  }
  return null;
}

// ── دادهٔ سند ──────────────────────────────────────────────────────────
const STATUS_LABELS: Record<string, string> = {
  ACTIVE: 'مشغول به تحصیل',
  GRADUATED: 'فارغ‌التحصیل',
  SUSPENDED: 'مهمان/معلق',
  WITHDRAWN: 'انصراف',
  EXPELLED: 'اخراج',
  TRANSFERRED: 'انتقال',
  NO_SHOW: 'عدم مراجعه',
};

const jalali = (d: Date): string => {
  const j = toJalaliFromDate(d);
  return faDigits(`${j.jy}/${String(j.jm).padStart(2, '0')}/${String(j.jd).padStart(2, '0')}`);
};

/** ساخت نشانی QR از منبع تنظیم‌شدهٔ قالب (AUTO/CUSTOM/NONE). */
export async function resolveQrUrl(
  kind: DocKindCode,
  def: { qrSource: QrSource; qrUrlTemplate: string },
  vars: Record<string, string>,
): Promise<string> {
  if (def.qrSource === 'NONE') return '';
  const tpl = (def.qrSource === 'CUSTOM' ? def.qrUrlTemplate : DOC_KIND_BY_CODE[kind].defaultQrTemplate) || '';
  if (!tpl.trim()) return '';
  const path = renderDocTemplate(tpl, vars).trim();
  if (!path) return '';
  if (/^https?:\/\//i.test(path)) return path;
  const base = (await getPublicBaseUrl().catch(() => '')).replace(/\/+$/, '');
  return `${base}${path.startsWith('/') ? '' : '/'}${path}`;
}

export type DocDataInput = {
  kind: DocKindCode;
  universityId: number | null;
  degree?: IssuedDegreeRow;
  studentId?: number;
  certificateNumber?: string;
};

/** بارگذاری سند با گارد تعلق (مدرک) یا دانشجوی همان دانشگاه. */
export async function loadIssuedDegree(degreeId: number, universityId: number | null): Promise<IssuedDegreeRow | null> {
  const [row] = await db.select().from(issued_degrees).where(eq(issued_degrees.id, degreeId)).limit(1);
  if (!row) return null;
  if (row.universityId && universityId && row.universityId !== universityId) return null;
  return row;
}

async function loadStudentDoc(studentId: number, universityId: number | null) {
  const [row] = await db.select({
    studentCode: students.studentCode, entryYear: students.entryYear, status: students.status,
    universityId: students.universityId, currentTermNo: students.currentTermNo,
    firstName: users.firstName, lastName: users.lastName, nationalCodeEnc: users.nationalCodeEnc,
    majorName: majors.name, degreeTitle: degree_level_configs.title,
  }).from(students)
    .innerJoin(users, eq(users.id, students.userId))
    .leftJoin(majors, eq(majors.id, students.majorId))
    .leftJoin(degree_level_configs, eq(degree_level_configs.id, students.degreeLevelId))
    .where(eq(students.id, studentId)).limit(1);

  if (!row) return null;
  if (row.universityId && universityId && row.universityId !== universityId) return null;

  const [term] = await db.select({ title: academic_terms.title })
    .from(academic_terms)
    .where(and(
      universityId ? eq(academic_terms.universityId, universityId) : sql`1 = 1`,
      eq(academic_terms.isCurrent, 1),
    ))
    .orderBy(desc(academic_terms.sortOrder))
    .limit(1);

  return { row, termTitle: term?.title ?? '—' };
}

/** شمارهٔ گواهی: از درخواست صادرشدهٔ «گواهی اشتغال به تحصیل» یا مقدار ورودی. */
async function latestCertificateNumber(studentId: number): Promise<string> {
  const [req] = await db.select({ certificateNumber: student_requests.certificateNumber, trackingCode: student_requests.trackingCode })
    .from(student_requests)
    .where(eq(student_requests.studentId, studentId))
    .orderBy(desc(student_requests.id))
    .limit(1);
  return (req?.certificateNumber || req?.trackingCode || '').trim();
}

export async function buildDocVars(input: DocDataInput): Promise<{
  vars: Record<string, string>;
  qrUrl: string;
  qrSvg: string;
  def: Awaited<ReturnType<typeof effectiveDocTemplate>>;
}> {
  const def = await effectiveDocTemplate(input.kind, input.universityId);
  const brand = await getReportPrintBrand('degree', input.universityId);
  const signers = brand.signers.length ? brand.signers : ['مدیر آموزش', 'معاون آموزشی و تحصیلات تکمیلی', 'رئیس دانشگاه'];

  const base: Record<string, string> = {
    universityName: brand.universityTitle,
    universityLogo: brand.universityLogoUrl,
    docTitle: def.title,
    signer1: signers[0] ?? '—',
    signer2: signers[1] ?? '—',
    signer3: signers[2] ?? '—',
    todayJalali: jalali(new Date()),
  };

  if (input.degree) {
    const d = input.degree;
    const snap = (d.snapshot ?? {}) as Record<string, unknown>;
    Object.assign(base, {
      fullName: String(snap.fullName ?? '—'),
      nationalCodeMasked: faDigits(String(snap.nationalCodeMasked ?? '—')),
      studentCode: faDigits(String(snap.studentCode ?? '—')),
      major: String(snap.major ?? '—'),
      degree: String(snap.degree ?? '—'),
      entryYear: faDigits(String(snap.entryYear ?? '—')),
      gpa: snap.gpa === null || snap.gpa === undefined ? '—' : faDigits(Number(snap.gpa).toFixed(2)),
      passedUnits: faDigits(String(snap.passedUnits ?? '—')),
      serialNo: d.serialNo,
      verifyCode: d.verifyCode,
      ministryCode: d.ministryVerificationCode ? faDigits(d.ministryVerificationCode) : '—',
      issuedAtJalali: jalali(d.issuedAt ? new Date(d.issuedAt) : new Date()),
    });
  } else if (input.studentId) {
    const loaded = await loadStudentDoc(input.studentId, input.universityId);
    if (!loaded) throw new Error('دانشجو یافت نشد یا به دانشگاه فعال تعلق ندارد.');
    const s = loaded.row;
    const nationalCode = decryptPii(s.nationalCodeEnc) || '';
    const certNo = input.certificateNumber?.trim() || await latestCertificateNumber(input.studentId);
    Object.assign(base, {
      fullName: `${s.firstName} ${s.lastName}`.trim(),
      nationalCodeMasked: String(nationalCode).replace(/^(\d{3})\d{4}(\d{3})$/, '$1****$2'),
      studentCode: faDigits(s.studentCode),
      major: s.majorName ?? '—',
      degree: s.degreeTitle ?? '—',
      entryYear: faDigits(String(s.entryYear ?? '—')),
      termTitle: loaded.termTitle,
      statusTitle: STATUS_LABELS[s.status] ?? s.status,
      certificateNumber: certNo || '—',
      issuedAtJalali: jalali(new Date()),
      gpa: '—',
      passedUnits: '—',
    });
  } else {
    throw new Error('برای ساخت سند، مدرک یا دانشجو لازم است.');
  }

  const qrUrl = await resolveQrUrl(input.kind, def, base);
  let svg = '';
  if (qrUrl) {
    try {
      const raw = await qrSvg(qrUrl, { size: 128, errorCorrectionLevel: 'M' });
      svg = raw.replace(/width="[^"]*"\s*height="[^"]*"/, 'width="100%" height="100%"');
    } catch { svg = ''; }
  }

  return {
    vars: { ...base, qrUrl, verifyUrl: qrUrl, qr: svg },
    qrUrl,
    qrSvg: svg,
    def,
  };
}

/** PNG از نشانی QR — برای جای‌گذاری تصویر در قالب ورد. */
export async function qrPngBuffer(url: string, size = 240): Promise<Buffer | undefined> {
  if (!url) return undefined;
  try {
    return await QRCode.toBuffer(url, { type: 'png', width: size, margin: 2, errorCorrectionLevel: 'M' });
  } catch {
    return undefined;
  }
}

/** یافتن شناسهٔ دانشجو با شمارهٔ دانشجویی (محدود به دانشگاه فعال). */
export async function findStudentIdByCode(code: string, universityId: number | null): Promise<number | null> {
  const clean = String(code ?? '').trim();
  if (!clean) return null;
  const [row] = await db.select({ id: students.id, universityId: students.universityId })
    .from(students)
    .where(eq(students.studentCode, clean))
    .limit(1);
  if (!row) return null;
  if (row.universityId && universityId && row.universityId !== universityId) return null;
  return row.id;
}
