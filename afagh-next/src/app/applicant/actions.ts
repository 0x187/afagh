'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import {
  APPLICANT_CONSENT_VERSION,
  APPLICANT_DPIA_VERSION,
  APPLICANT_PRIVACY_VERSION,
  APPLICANT_STEPS,
  normalizeApplicantNationalCode,
  type ApplicantStep,
} from '@/lib/applicant-portal-core';
import {
  APPLICANT_INVALID_ACCESS_MESSAGE,
  clearApplicantSessionCookie,
  getApplicantExpectedFields,
  readApplicantSession,
  requestApplicantAccess,
  saveApplicantStep,
  setApplicantSessionCookie,
  submitApplicant,
  verifyApplicantAccess,
} from '@/lib/applicant-portal-server';
import {
  buildPrintFormMeta,
  buildPrintFormRows,
  validatePrintFormInput,
} from '@/lib/print-forms-core';
import {
  loadApplicantPrintFormStudent,
  recordApplicantPrintFormGenerated,
} from '@/lib/print-forms-server';

const FLASH_ERROR = 'applicant_flash_error';
const FLASH_NOTICE = 'applicant_flash_notice';

const COOKIE_BASE = {
  httpOnly: true,
  sameSite: 'lax' as const,
  secure: process.env.NODE_ENV === 'production',
  path: '/applicant',
  maxAge: 60,
};

async function flash(kind: 'error' | 'notice', message: string): Promise<void> {
  const store = await cookies();
  const name = kind === 'error' ? FLASH_ERROR : FLASH_NOTICE;
  const other = kind === 'error' ? FLASH_NOTICE : FLASH_ERROR;
  store.set(name, message.slice(0, 300), COOKIE_BASE);
  store.set(other, '', { ...COOKIE_BASE, maxAge: 0 });
}

export async function readApplicantFlash(): Promise<{ error: string | null; notice: string | null }> {
  const store = await cookies();
  return {
    error: store.get(FLASH_ERROR)?.value || null,
    notice: store.get(FLASH_NOTICE)?.value || null,
  };
}

function str(formData: FormData, key: string): string {
  const v = formData.get(key);
  return v === null || v === undefined ? '' : String(v);
}

export async function requestAccessAction(formData: FormData): Promise<void> {
  const result = await requestApplicantAccess(str(formData, 'nationalCode'));
  if (!result.ok) await flash('error', result.error);
  else await flash('notice', result.message);
  redirect('/applicant');
}

export async function verifyAccessAction(formData: FormData): Promise<void> {
  const result = await verifyApplicantAccess(
    str(formData, 'nationalCode'),
    str(formData, 'portalCode'),
    str(formData, 'otp'),
  );
  if (!result.ok) {
    await flash('error', result.error || APPLICANT_INVALID_ACCESS_MESSAGE);
    redirect('/applicant');
  }
  await setApplicantSessionCookie(result.token);
  await flash('notice', 'وارد پرتال داوطلب شدید.');
  redirect('/applicant');
}

export async function saveApplicantStepAction(formData: FormData): Promise<void> {
  const ctx = await readApplicantSession();
  if (!ctx) {
    await flash('error', 'نشست شما منقضی شده است. دوباره وارد شوید.');
    redirect('/applicant');
  }

  const step = str(formData, 'step').toUpperCase() as ApplicantStep;
  if (!APPLICANT_STEPS.includes(step)) {
    await flash('error', 'مرحلۀ نامعتبر است.');
    redirect('/applicant');
  }

  const expected = await getApplicantExpectedFields(ctx);
  let payload: Record<string, unknown> = {};

  if (step === 'IDENTITY') {
    const mobileInput = str(formData, 'mobile').trim();
    payload = {
      nationalCode: normalizeApplicantNationalCode(expected.nationalCode),
      fullName: expected.fullName ?? '',
      mobile: mobileInput || expected.mobile || '',
    };
  } else if (step === 'EDUCATION') {
    payload = {
      majorId: expected.majorId ?? 0,
      entryYear: expected.entryYear ?? 0,
      degreeLevelId: expected.degreeLevelId ?? 0,
    };
  } else if (step === 'SUPPLEMENTARY') {
    payload = {
      address: str(formData, 'address'),
      postalCode: str(formData, 'postalCode'),
      fatherName: str(formData, 'fatherName'),
      motherName: str(formData, 'motherName'),
      emergencyContactName: str(formData, 'emergencyContactName'),
      emergencyContactPhone: str(formData, 'emergencyContactPhone'),
      emergencyContactRelation: str(formData, 'emergencyContactRelation'),
      isForeignNational: formData.get('isForeignNational') === 'on',
    };
  } else if (step === 'FOREIGN') {
    payload = {
      nationality: str(formData, 'nationality'),
      passportNo: str(formData, 'passportNo'),
      permitNo: str(formData, 'permitNo'),
      residenceCountry: str(formData, 'residenceCountry'),
    };
  } else {
    payload = {
      accepted: formData.get('accepted') === 'on',
      ackLock: formData.get('ackLock') === 'on',
      consentVersion: APPLICANT_CONSENT_VERSION,
      dpiaAccepted: formData.get('dpiaAccepted') === 'on',
      privacyAccepted: formData.get('privacyAccepted') === 'on',
      dpiaVersion: APPLICANT_DPIA_VERSION,
      privacyVersion: APPLICANT_PRIVACY_VERSION,
    };
  }

  const result = await saveApplicantStep(ctx, step, payload);
  if (!result.ok) {
    await flash('error', result.errors.join(' '));
    redirect(`/applicant?step=${step}`);
  }

  if (result.next) {
    await flash('notice', 'مرحله ذخیره شد.');
    redirect(`/applicant?step=${result.next}`);
  }
  await flash('notice', 'همۀ مراحل تکمیل شد. اطلاعات را ثبت نهایی کنید.');
  redirect('/applicant?step=CONFIRM');
}

export async function submitApplicantAction(): Promise<void> {
  const ctx = await readApplicantSession();
  if (!ctx) {
    await flash('error', 'نشست شما منقضی شده است. دوباره وارد شوید.');
    redirect('/applicant');
  }

  const result = await submitApplicant(ctx);
  if (!result.ok) {
    await flash('error', result.errors.join(' '));
    redirect('/applicant?step=CONFIRM');
  }
  await flash('notice', 'اطلاعات ثبت نهایی شد و کد رهگیری صادر گردید.');
  redirect('/applicant/receipt');
}

export async function logoutApplicantAction(): Promise<void> {
  await clearApplicantSessionCookie();
  await flash('notice', 'از پرتال داوطلب خارج شدید.');
  redirect('/applicant');
}

/**
 * تولید فرم چاپی ثبت‌نام/تعهد/تأییدیه برای خودِ داوطلب (P2-02).
 * فقط از نشست معتبر داوطلب استفاده می‌کند؛ هیچ شناسهٔ داوطلب/پرونده از
 * ورودی پذیرفته نمی‌شود و خروجی به همان پروندهٔ نشست محدود است.
 */
export async function generateApplicantPrintFormAction(input: {
  kind?: unknown;
  copy?: unknown;
}): Promise<{
  ok: boolean;
  error?: string;
  meta?: ReturnType<typeof buildPrintFormMeta>;
  rows?: ReturnType<typeof buildPrintFormRows>;
}> {
  try {
    const ctx = await readApplicantSession();
    if (!ctx) return { ok: false, error: 'نشست داوطلب معتبر نیست. دوباره وارد شوید.' };

    const student = await loadApplicantPrintFormStudent({
      submissionId: ctx.submission.id,
      universityId: ctx.session.universityId,
    });
    if (!student) return { ok: false, error: 'اطلاعات ثبت‌نام داوطلب یافت نشد.' };

    const validation = validatePrintFormInput({ kind: input.kind, copy: input.copy, student });
    if (!validation.ok || !validation.kind || !validation.copy) {
      return { ok: false, error: validation.errors.join(' ') || 'ورودی فرم نامعتبر است.' };
    }

    const record = await recordApplicantPrintFormGenerated({
      universityId: ctx.session.universityId,
      submissionId: student.applicantSubmissionId,
      kind: validation.kind,
      copy: validation.copy,
    });

    const meta = buildPrintFormMeta({
      kind: validation.kind,
      copy: validation.copy,
      generatedAt: record.generatedAtIso,
      version: record.version,
    });
    const rows = buildPrintFormRows({ kind: validation.kind, copy: validation.copy, student });

    return { ok: true, meta, rows };
  } catch {
    return { ok: false, error: 'خطا در تولید فرم چاپی.' };
  }
}
