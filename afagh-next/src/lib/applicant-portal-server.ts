import 'server-only';

import { createHash, randomBytes } from 'node:crypto';
import { and, desc, eq, gt, inArray, or } from 'drizzle-orm';
import { cookies } from 'next/headers';
import { db } from '@/db';
import {
  admissions_staging,
  applicant_submissions,
  universities,
  verification_otps,
} from '@/db/schema';
import { appendAudit } from '@/lib/audit';
import { createLogger } from '@/lib/logger';
import { sendSms } from '@/lib/messaging';
import { newOtpCode, otpDigest, otpEqual } from '@/lib/otp';
import { ADMISSIONS_STAGING_NC_CONTEXT, blindIndex, decryptPii, encryptPii } from '@/lib/pii';
import { clientIp, rateLimit } from '@/lib/rateLimit';
import {
  APPLICANT_COOKIE_NAME,
  APPLICANT_DPIA_VERSION,
  APPLICANT_OTP_TARGET,
  APPLICANT_STEPS,
  buildApplicantAuditDetails,
  buildApplicantPortalCode,
  buildApplicantReceiptMeta,
  buildApplicantSessionToken,
  buildApplicantTrackingCode,
  canEditApplicantSubmission,
  canSubmitApplicant,
  isApplicantSubmissionLocked,
  isForeignApplicantSnapshot,
  isValidApplicantNationalCodeShape,
  isValidApplicantPortalCodeShape,
  mapApplicantReviewStatusToPublicStage,
  mapApplicantStatusToPublicStage,

  maskApplicantMobile,
  maskApplicantNationalCode,
  mergeApplicantSnapshot,
  nextApplicantStep,
  normalizeApplicantNationalCode,
  normalizeApplicantOtp,
  normalizeApplicantPortalCode,
  normalizeApplicantReviewStatus,
  requiredApplicantSteps,
  validateApplicantStep,
  verifyApplicantSessionToken,
  type ApplicantExpectedFields,
  type ApplicantSessionPayload,
  type ApplicantStep,
} from './applicant-portal-core';
import {
  buildSmsAuditDetails,
  normalizeSmsRecipient,
  renderSmsTemplate,
} from './sms-core';

const log = createLogger({ mod: 'applicant-portal' });

const STAGING_NC_CONTEXT = 'sanjesh_file_rows.nationalCode';
const SUBMISSION_NC_CONTEXT = 'applicant_submissions.nationalCode';
const OTP_TTL_MS = 10 * 60 * 1000;
const SESSION_TTL_MS = 30 * 60 * 1000;
const ACCESS_LIMIT = 8;
const VERIFY_LIMIT = 12;

export const APPLICANT_GENERIC_ACCESS_MESSAGE =
  'اگر کد ملی در فهرست پذیرفتگان باشد، کد دسترسی و کد تأیید به شمارهٔ موبایل ثبتشده ارسال میشود.';
export const APPLICANT_INVALID_ACCESS_MESSAGE =
  'کد دسترسی یا کد تأیید نامعتبر است یا منقضی شده است. دوباره کد بگیرید.';
export const APPLICANT_LOCKED_MESSAGE =
  'اطلاعات پس از ثبت نهایی قفل شده و قابل ویرایش نیست.';

function portalSecret(): string {
  const s = (process.env.AFAGH_APPLICANT_PORTAL_SECRET ?? '').trim();
  if (s) return s;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('[applicant-portal] AFAGH_APPLICANT_PORTAL_SECRET در production ست نشده — fail-closed.');
  }
  return 'afagh-dev-applicant-portal-secret';
}

function hashedKey(prefix: string, value: string): string {
  return `${prefix}:${createHash('sha256').update(value).digest('hex').slice(0, 24)}`;
}

async function ipKey(prefix: string): Promise<string> {
  let ip = 'unknown';
  try {
    ip = await clientIp();
  } catch {
    // سنجهٔ IP نباید مسیر مجاز را ببندد.
  }
  return hashedKey(prefix, ip);
}

async function activeUniversityIds(): Promise<number[]> {
  const rows = await db
    .select({ id: universities.id })
    .from(universities)
    .where(and(eq(universities.isActive, 1), eq(universities.status, 'ACTIVE')))
    .orderBy(universities.id);
  return rows.map((r) => r.id);
}

async function rateLimited(prefix: string, value: string | null, limit: number): Promise<boolean> {
  const ipRl = await rateLimit(await ipKey(prefix), limit, 15 * 60);
  if (!ipRl.ok) return true;
  if (!value) return false;
  const idRl = await rateLimit(hashedKey(`${prefix}-id`, value), Math.ceil(limit / 2), 15 * 60);
  return !idRl.ok;
}

/** ممیزی پیش/پس از ارسال OTP — فقط متادیتای غیرPII؛ متن کد و شمارهٔ موبایل هرگز ثبت نمی‌شود. */
async function appendApplicantOtpDispatchAudit(input: {
  submissionId: number;
  universityId: number;
  status: string;
  action: 'APPLICANT_OTP_DISPATCH_STARTED' | 'APPLICANT_OTP_DISPATCH_FINISHED';
  result: string;
}): Promise<void> {
  await db.transaction(async (tx) => {
    await appendAudit(tx, {
      actorUserId: null,
      action: input.action,
      entityType: 'applicant_submission',
      entityId: input.submissionId,
      details: buildApplicantAuditDetails({
        submissionId: input.submissionId,
        universityId: input.universityId,
        action: input.action,
        status: input.status,
        result: input.result,
      }),
    });
  });
}

type AccessResult =
  | { ok: true; message: string }
  | { ok: false; error: string };

/** گام ۱ — درخواست کد دسترسی: وجود یا نبود کد ملی افشا نمیشود. */
export async function requestApplicantAccess(nationalCodeRaw: unknown): Promise<AccessResult> {
  const nationalCode = normalizeApplicantNationalCode(nationalCodeRaw);
  if (!isValidApplicantNationalCodeShape(nationalCode)) {
    return { ok: false, error: 'کد ملی معتبر نیست.' };
  }
  if (await rateLimited('applicant-access', nationalCode, ACCESS_LIMIT)) {
    return { ok: false, error: 'تعداد درخواستها بیش از حد مجاز است. چند دقیقهٔ دیگر دوباره تلاش کنید.' };
  }

  // Keep both blind arms for dual-context history (legacy sanjesh_file_rows.nationalCode + admissions_staging.nationalCode).
  // Raw nationalCode/mobile columns removed (0191); backfill completed.
  const blindLegacy = blindIndex(nationalCode, STAGING_NC_CONTEXT);
  const blindStaging = blindIndex(nationalCode, ADMISSIONS_STAGING_NC_CONTEXT);
  const uniIds = await activeUniversityIds();
  if (!uniIds.length) return { ok: true, message: APPLICANT_GENERIC_ACCESS_MESSAGE };

  const candidates = await db
    .select({
      id: admissions_staging.id,
      universityId: admissions_staging.universityId,
      nationalCodeEnc: admissions_staging.nationalCodeEnc,
      fullName: admissions_staging.fullName,
      mobileEnc: admissions_staging.mobileEnc,
    })
    .from(admissions_staging)
    .where(and(
      inArray(admissions_staging.universityId, uniIds),
      or(
        eq(admissions_staging.nationalCodeBlindIndex, blindLegacy),
        eq(admissions_staging.nationalCodeBlindIndex, blindStaging),
      ),
    ))
    .orderBy(admissions_staging.id)
    .limit(3);

  // چنددانشگاهی بودن یا نبودن رکورد، هر دو با پیام عمومی پاسخ داده میشود.
  if (candidates.length !== 1) {
    log.info('access_request_unresolved', { candidates: candidates.length });
    return { ok: true, message: APPLICANT_GENERIC_ACCESS_MESSAGE };
  }

  const staging = candidates[0];
  const stagingMobile = decryptPii(staging.mobileEnc);
  if (!staging.universityId) return { ok: true, message: APPLICANT_GENERIC_ACCESS_MESSAGE };
  if (!stagingMobile) {
    log.info('access_request_no_mobile', { stagingId: staging.id });
    return { ok: true, message: APPLICANT_GENERIC_ACCESS_MESSAGE };
  }

  const ncBlind = blindIndex(nationalCode, SUBMISSION_NC_CONTEXT);
  const [existing] = await db
    .select()
    .from(applicant_submissions)
    .where(and(
      eq(applicant_submissions.stagingId, staging.id),
      eq(applicant_submissions.universityId, staging.universityId),
    ))
    .orderBy(desc(applicant_submissions.id))
    .limit(1);

  const portalCode = existing?.portalCode ?? buildApplicantPortalCode(randomBytes(8).toString('hex'));
  const submissionId = existing?.id ?? null;
  const otp = newOtpCode();

  const savedId = await db.transaction(async (tx) => {
    let id = submissionId;
    if (id === null) {
      const [inserted] = await tx.insert(applicant_submissions).values({
        universityId: staging.universityId!,
        stagingId: staging.id,
        portalCode,
        nationalCodeEnc: encryptPii(nationalCode),
        nationalCodeBlindIndex: ncBlind,
        mobileEnc: staging.mobileEnc,
        fullName: staging.fullName ?? null,
        formJson: {},
        completedSteps: [],
        status: 'DRAFT',
      }).returning({ id: applicant_submissions.id });
      id = inserted.id;
    }

    await tx.update(verification_otps)
      .set({ isUsed: 1 })
      .where(and(
        eq(verification_otps.targetId, id!),
        eq(verification_otps.targetType, APPLICANT_OTP_TARGET),
        eq(verification_otps.isUsed, 0),
      ));

    await tx.insert(verification_otps).values({
      targetId: id!,
      targetType: APPLICANT_OTP_TARGET,
      otpHash: otpDigest(otp, `applicant:${id}`),
      expiresAt: new Date(Date.now() + OTP_TTL_MS),
      isUsed: 0,
    });

    await appendAudit(tx, {
      actorUserId: null,
      action: 'APPLICANT_ACCESS_REQUESTED',
      entityType: 'applicant_submission',
      entityId: id,
      details: buildApplicantAuditDetails({
        submissionId: id,
        universityId: staging.universityId,
        action: 'ACCESS_REQUESTED',
        status: existing?.status ?? 'DRAFT',
      }),
    });

    return id!;
  });

  const recipient = normalizeSmsRecipient(stagingMobile);
  if (!recipient) {
    log.warn('access_otp_invalid_recipient', { submissionId: savedId });
    return { ok: true, message: APPLICANT_GENERIC_ACCESS_MESSAGE };
  }

  const rendered = renderSmsTemplate(
    'آفاق — کد دسترسی داوطلب: {{portalCode}}\nکد تأیید: {{otp}}\nاین کدها تا ۱۰ دقیقه معتبراند.',
    { portalCode, otp },
  );
  if (!rendered.ok) {
    log.warn('access_otp_template_failed', { submissionId: savedId, reason: rendered.reason });
    return { ok: true, message: APPLICANT_GENERIC_ACCESS_MESSAGE };
  }

  const smsAudit = buildSmsAuditDetails({
    universityId: staging.universityId,
    actorUserId: null,
    role: 'APPLICANT',
    providerId: 'afagh-applicant-otp',
    recipientCount: 1,
    success: true,
  });

  const submissionStatus = existing?.status ?? 'DRAFT';
  try {
    await appendApplicantOtpDispatchAudit({
      submissionId: savedId,
      universityId: staging.universityId,
      status: submissionStatus,
      action: 'APPLICANT_OTP_DISPATCH_STARTED',
      result: 'STARTED',
    });
  } catch {
    log.warn('access_otp_audit_pre_failed', { submissionId: savedId });
    return { ok: true, message: APPLICANT_GENERIC_ACCESS_MESSAGE };
  }

  const delivery = await sendSms(recipient, rendered.body).catch(() => null);
  const deliveryResult = delivery?.status ?? 'ERROR';
  await appendApplicantOtpDispatchAudit({
    submissionId: savedId,
    universityId: staging.universityId,
    status: submissionStatus,
    action: 'APPLICANT_OTP_DISPATCH_FINISHED',
    result: deliveryResult,
  }).catch(() => {
    log.warn('access_otp_audit_post_failed', { submissionId: savedId, status: deliveryResult });
  });
  if (!delivery || delivery.status !== 'SENT') {
    log.warn('access_otp_not_delivered', {
      submissionId: savedId,
      status: delivery?.status ?? 'ERROR',
      audit: smsAudit,
    });
  }

  return { ok: true, message: APPLICANT_GENERIC_ACCESS_MESSAGE };
}

type VerifyResult =
  | { ok: true; token: string; submissionId: number; universityId: number }
  | { ok: false; error: string };

/** گام ۲ — تأیید OTP و صدور نشست کماختیار امضاشده. */
export async function verifyApplicantAccess(
  nationalCodeRaw: unknown,
  portalCodeRaw: unknown,
  otpRaw: unknown,
): Promise<VerifyResult> {
  const nationalCode = normalizeApplicantNationalCode(nationalCodeRaw);
  const portalCode = normalizeApplicantPortalCode(portalCodeRaw);
  const otp = normalizeApplicantOtp(otpRaw);
  if (!isValidApplicantNationalCodeShape(nationalCode) || !isValidApplicantPortalCodeShape(portalCode) || !/^\d{6}$/.test(otp)) {
    return { ok: false, error: APPLICANT_INVALID_ACCESS_MESSAGE };
  }
  if (await rateLimited('applicant-verify', nationalCode, VERIFY_LIMIT)) {
    return { ok: false, error: 'تعداد تلاشها بیش از حد مجاز است. چند دقیقهٔ دیگر دوباره تلاش کنید.' };
  }

  const uniIds = await activeUniversityIds();
  if (!uniIds.length) return { ok: false, error: APPLICANT_INVALID_ACCESS_MESSAGE };

  const [row] = await db
    .select()
    .from(applicant_submissions)
    .where(and(
      eq(applicant_submissions.portalCode, portalCode),
      eq(applicant_submissions.nationalCodeBlindIndex, blindIndex(nationalCode, SUBMISSION_NC_CONTEXT)),
      inArray(applicant_submissions.universityId, uniIds),
    ))
    .limit(1);

  if (!row || !row.universityId) return { ok: false, error: APPLICANT_INVALID_ACCESS_MESSAGE };

  const [otpRow] = await db
    .select()
    .from(verification_otps)
    .where(and(
      eq(verification_otps.targetId, row.id),
      eq(verification_otps.targetType, APPLICANT_OTP_TARGET),
      eq(verification_otps.isUsed, 0),
      gt(verification_otps.expiresAt, new Date()),
    ))
    .orderBy(desc(verification_otps.id))
    .limit(1);

  if (!otpRow || !otpEqual(otpRow.otpHash, otpDigest(otp, `applicant:${row.id}`))) {
    return { ok: false, error: APPLICANT_INVALID_ACCESS_MESSAGE };
  }

  await db.transaction(async (tx) => {
    await tx.update(verification_otps)
      .set({ isUsed: 1 })
      .where(eq(verification_otps.id, otpRow.id));
    await appendAudit(tx, {
      actorUserId: null,
      action: 'APPLICANT_ACCESS_VERIFIED',
      entityType: 'applicant_submission',
      entityId: row.id,
      details: buildApplicantAuditDetails({
        submissionId: row.id,
        universityId: row.universityId,
        action: 'ACCESS_VERIFIED',
        status: row.status,
      }),
    });
  });

  const exp = Date.now() + SESSION_TTL_MS;
  const token = buildApplicantSessionToken(
    { submissionId: row.id, universityId: row.universityId, exp },
    portalSecret(),
  );
  return { ok: true, token, submissionId: row.id, universityId: row.universityId };
}

export type ApplicantSessionContext = {
  session: ApplicantSessionPayload;
  submission: typeof applicant_submissions.$inferSelect;
};

export async function readApplicantSession(): Promise<ApplicantSessionContext | null> {
  const store = await cookies();
  const token = store.get(APPLICANT_COOKIE_NAME)?.value;
  const verified = verifyApplicantSessionToken(token, portalSecret(), Date.now());
  if (!verified.ok) return null;

  const [submission] = await db
    .select()
    .from(applicant_submissions)
    .where(and(
      eq(applicant_submissions.id, verified.payload.submissionId),
      eq(applicant_submissions.universityId, verified.payload.universityId),
    ))
    .limit(1);
  if (!submission) return null;

  return { session: verified.payload, submission };
}

export async function getApplicantExpectedFields(
  ctx: ApplicantSessionContext,
): Promise<ApplicantExpectedFields> {
  return expectedFieldsFor(ctx.submission);
}

export async function loadApplicantSessionView(ctx: ApplicantSessionContext) {
  const expected = await expectedFieldsFor(ctx.submission);
  const snapshot = ctx.submission.formJson ?? {};
  const completed = (ctx.submission.completedSteps ?? []).map((s) => String(s).toUpperCase());
  return {
    maskedNationalCode: maskApplicantNationalCode(expected.nationalCode),
    maskedMobile: maskApplicantMobile(expected.mobile),
    fullName: expected.fullName ?? '',
    stage: mapApplicantStatusToPublicStage(ctx.submission.status),
    reviewStatus: normalizeApplicantReviewStatus(ctx.submission.reviewStatus),
    reviewStage: mapApplicantReviewStatusToPublicStage(ctx.submission.reviewStatus),
    next: nextApplicantStep(completed, snapshot),
    completed,
    isLocked: isApplicantSubmissionLocked(ctx.submission.status),
    trackingCode: ctx.submission.trackingCode ?? null,
    form: {
      address: String(snapshot.address ?? ''),
      postalCode: String(snapshot.postalCode ?? ''),
      fatherName: String(snapshot.fatherName ?? ''),
      motherName: String(snapshot.motherName ?? ''),
      emergencyContactName: String(snapshot.emergencyContactName ?? ''),
      emergencyContactPhone: String(snapshot.emergencyContactPhone ?? ''),
      emergencyContactRelation: String(snapshot.emergencyContactRelation ?? ''),
      isForeignNational: snapshot.isForeignNational === true,
      nationality: String(snapshot.nationality ?? ''),
      passportNo: String(snapshot.passportNo ?? ''),
      permitNo: String(snapshot.permitNo ?? ''),
      residenceCountry: String(snapshot.residenceCountry ?? ''),
    },
  };
}

async function expectedFieldsFor(
  submission: typeof applicant_submissions.$inferSelect,
): Promise<ApplicantExpectedFields> {
  if (!submission.stagingId || !submission.universityId) return {};
  const [staging] = await db
    .select()
    .from(admissions_staging)
    .where(and(
      eq(admissions_staging.id, submission.stagingId),
      eq(admissions_staging.universityId, submission.universityId),
    ))
    .limit(1);
  if (!staging) return {};

  // raw nationalCode/mobile removed (0191); backfill completed for staging.
  const storedNc =
    decryptPii(submission.nationalCodeEnc) ||
    decryptPii(staging.nationalCodeEnc) ||
    '';
  return {
    nationalCode: storedNc,
    fullName: staging.fullName ?? submission.fullName ?? null,
    mobile: decryptPii(submission.mobileEnc) || decryptPii(staging.mobileEnc) || null,
    majorId: staging.mappedMajorId ?? null,
    entryYear: staging.entryYear ?? null,
    degreeLevelId: staging.degreeLevelId ?? null,
  };
}

type StepResult =
  | { ok: true; next: ApplicantStep | null }
  | { ok: false; errors: string[] };

/** ذخیرۀ مرحلهای با قفل خوشبینانهٔ وضعیت — post-submit write رد میشود. */
export async function saveApplicantStep(
  ctx: ApplicantSessionContext,
  stepRaw: string,
  payload: Record<string, unknown>,
): Promise<StepResult> {
  const step = String(stepRaw ?? '').toUpperCase() as ApplicantStep;
  if (!APPLICANT_STEPS.includes(step)) return { ok: false, errors: ['مرحلۀ نامعتبر است.'] };
  if (!canEditApplicantSubmission(ctx.submission.status)) {
    return { ok: false, errors: [APPLICANT_LOCKED_MESSAGE] };
  }

  const expected = await expectedFieldsFor(ctx.submission);
  const currentSnapshot = ctx.submission.formJson ?? {};
  // FOREIGN فقط برای پرونده‌ای که خود را غیرایرانی اعلام کرده معنا دارد؛
  // جلوگیری از ثبت کورکورانهٔ این مرحله پیش از روشن‌شدن پرچم در SUPPLEMENTARY.
  if (step === 'FOREIGN' && !isForeignApplicantSnapshot(currentSnapshot)) {
    return { ok: false, errors: ['مرحلهٔ اطلاعات اتباع خارجی برای این پرونده کاربرد ندارد.'] };
  }
  const validation = validateApplicantStep(step, payload, expected, currentSnapshot);
  if (!validation.ok) return { ok: false, errors: validation.errors };

  const snapshot = mergeApplicantSnapshot(currentSnapshot, step, payload, expected);
  const completed = Array.from(new Set([
    ...(ctx.submission.completedSteps ?? []).map((s) => String(s).toUpperCase()),
    step,
  ]));
  const confirmSet = step === 'CONFIRM'
    ? {
        dpiaVersion: String(snapshot.dpiaVersion ?? APPLICANT_DPIA_VERSION),
        privacyConsentAt: new Date(),
      }
    : {};

  try {
    await db.transaction(async (tx) => {
      const updated = await tx.update(applicant_submissions)
        .set({ formJson: snapshot, completedSteps: completed, ...confirmSet, updatedAt: new Date() })
        .where(and(
          eq(applicant_submissions.id, ctx.submission.id),
          eq(applicant_submissions.universityId, ctx.session.universityId),
          eq(applicant_submissions.status, 'DRAFT'),
        ))
        .returning({ id: applicant_submissions.id });
      if (!updated.length) throw new Error('APPLICANT_LOCKED');

      await appendAudit(tx, {
        actorUserId: null,
        action: 'APPLICANT_STEP_SAVED',
        entityType: 'applicant_submission',
        entityId: ctx.submission.id,
        details: buildApplicantAuditDetails({
          submissionId: ctx.submission.id,
          universityId: ctx.session.universityId,
          action: 'STEP_SAVED',
          status: 'DRAFT',
          step,
        }),
      });
    });
  } catch (e) {
    if ((e as Error).message === 'APPLICANT_LOCKED') return { ok: false, errors: [APPLICANT_LOCKED_MESSAGE] };
    throw e;
  }

  return { ok: true, next: nextApplicantStep(completed, snapshot) };
}

type SubmitResult =
  | { ok: true; trackingCode: string }
  | { ok: false; errors: string[] };

/** ثبت نهایی: تنها جایی که کد رهگیری صادر و رکورد قفل میشود. */
export async function submitApplicant(ctx: ApplicantSessionContext): Promise<SubmitResult> {
  if (!canEditApplicantSubmission(ctx.submission.status)) {
    return { ok: false, errors: [APPLICANT_LOCKED_MESSAGE] };
  }
  const check = canSubmitApplicant({
    status: ctx.submission.status,
    completedSteps: ctx.submission.completedSteps ?? [],
    snapshot: ctx.submission.formJson ?? {},
  });
  if (!check.ok) return { ok: false, errors: check.errors };

  const [uni] = await db
    .select({ code: universities.code })
    .from(universities)
    .where(eq(universities.id, ctx.session.universityId))
    .limit(1);

  let trackingCode = '';
  for (let attempt = 0; attempt < 5; attempt++) {
    const candidate = buildApplicantTrackingCode({
      entryYear: String(ctx.submission.formJson?.entryYear ?? 0),
      universityCode: uni?.code ?? 'AFQ',
      random: randomBytes(6).toString('hex').slice(0, 8),
    });
    const [dup] = await db
      .select({ id: applicant_submissions.id })
      .from(applicant_submissions)
      .where(eq(applicant_submissions.trackingCode, candidate))
      .limit(1);
    if (!dup) {
      trackingCode = candidate;
      break;
    }
  }
  if (!trackingCode) {
    return { ok: false, errors: ['صدور کد رهگیری ناموفق بود. دوباره تلاش کنید.'] };
  }

  try {
    await db.transaction(async (tx) => {
      const updated = await tx.update(applicant_submissions)
        .set({
          status: 'SUBMITTED',
          reviewStatus: 'PENDING_REVIEW',
          trackingCode,
          submittedAt: new Date(),
          privacyConsentAt: ctx.submission.privacyConsentAt ?? new Date(),
          updatedAt: new Date(),
        })
        .where(and(
          eq(applicant_submissions.id, ctx.submission.id),
          eq(applicant_submissions.universityId, ctx.session.universityId),
          eq(applicant_submissions.status, 'DRAFT'),
        ))
        .returning({ id: applicant_submissions.id });
      if (!updated.length) throw new Error('APPLICANT_LOCKED');

      await appendAudit(tx, {
        actorUserId: null,
        action: 'APPLICANT_SUBMITTED',
        entityType: 'applicant_submission',
        entityId: ctx.submission.id,
        details: buildApplicantAuditDetails({
          submissionId: ctx.submission.id,
          universityId: ctx.session.universityId,
          action: 'SUBMITTED',
          status: 'SUBMITTED',
          trackingCode,
          result: 'PENDING_REVIEW',
        }),
      });
    });
  } catch (e) {
    if ((e as Error).message === 'APPLICANT_LOCKED') return { ok: false, errors: [APPLICANT_LOCKED_MESSAGE] };
    throw e;
  }

  return { ok: true, trackingCode };
}

export type ApplicantReceiptView = {
  meta: ReturnType<typeof buildApplicantReceiptMeta>;
  maskedNationalCode: string;
  maskedMobile: string;
  fullName: string;
  stage: ReturnType<typeof mapApplicantStatusToPublicStage>;
  reviewStatus: ReturnType<typeof normalizeApplicantReviewStatus>;
  reviewStage: ReturnType<typeof mapApplicantReviewStatusToPublicStage>;
  steps: Array<{ key: string; done: boolean; applicable: boolean }>;
};

export async function loadApplicantReceipt(
  ctx: ApplicantSessionContext,
): Promise<ApplicantReceiptView | null> {
  if (!ctx.submission.trackingCode) return null;
  const [uni] = await db
    .select({ title: universities.title })
    .from(universities)
    .where(eq(universities.id, ctx.session.universityId))
    .limit(1);
  const expected = await expectedFieldsFor(ctx.submission);
  const snapshot = ctx.submission.formJson ?? {};
  const done = new Set((ctx.submission.completedSteps ?? []).map((s) => String(s).toUpperCase()));
  const applicable = new Set<string>(requiredApplicantSteps(snapshot));
  const nowMs = (ctx.submission.submittedAt ?? new Date()).getTime();

  return {
    meta: buildApplicantReceiptMeta({
      trackingCode: ctx.submission.trackingCode,
      universityTitle: uni?.title ?? '',
      nowMs,
    }),
    maskedNationalCode: maskApplicantNationalCode(expected.nationalCode),
    maskedMobile: maskApplicantMobile(expected.mobile),
    fullName: expected.fullName ?? '',
    stage: mapApplicantStatusToPublicStage(ctx.submission.status),
    reviewStatus: normalizeApplicantReviewStatus(ctx.submission.reviewStatus),
    reviewStage: mapApplicantReviewStatusToPublicStage(ctx.submission.reviewStatus),
    steps: APPLICANT_STEPS.map((s) => ({ key: s, done: done.has(s), applicable: applicable.has(s) })),
  };
}

export async function setApplicantSessionCookie(token: string): Promise<void> {
  const store = await cookies();
  store.set(APPLICANT_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/applicant',
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  });
}

export async function clearApplicantSessionCookie(): Promise<void> {
  const store = await cookies();
  store.set(APPLICANT_COOKIE_NAME, '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/applicant',
    maxAge: 0,
  });
}
