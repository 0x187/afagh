'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireRole } from '@/lib/auth';
import { getCurrentUniversity } from '@/lib/university-scope';
import {
  isStaffEvalSource,
  persistStaffEvaluation,
  STAFF_EVAL_ROLES,
} from '@/lib/evaluation-staff-server';
import { isEvaluationPayloadObject } from '@/lib/evaluation-response-core';

const s = (fd: FormData, k: string) => String(fd.get(k) ?? '').trim();
const n = (fd: FormData, k: string) => Number(String(fd.get(k) ?? '').trim() || 0);

const back = (key: 'msg' | 'err', text: string, extra?: Record<string, string>): never => {
  const p = new URLSearchParams();
  p.set(key, text);
  if (extra) for (const [k, v] of Object.entries(extra)) if (v) p.set(k, v);
  redirect('/admin/evaluation-staff?' + p.toString());
};

export async function submitStaffEvaluationAction(fd: FormData) {
  const user = await requireRole([...STAFF_EVAL_ROLES]);

  const periodId = n(fd, 'periodId');
  const offeringId = n(fd, 'offeringId');
  const sourceRaw = s(fd, 'source');
  const payloadRaw = s(fd, 'payloadJson');

  if (!periodId) back('err', 'دوره ارزشیابی را انتخاب کنید.');
  if (!offeringId) back('err', 'ارائه درسی را انتخاب کنید.');
  if (!isStaffEvalSource(sourceRaw)) back('err', 'منبع ارزشیابی نامعتبر است.');

  let payload: unknown;
  try {
    payload = JSON.parse(payloadRaw);
  } catch {
    back('err', 'داده فرم نامعتبر است.');
    return;
  }
  if (!isEvaluationPayloadObject(payload)) {
    back('err', 'ساختار پاسخ نامعتبر است.');
  }

  // جلوگیری از هرگونه هویت پاسخ‌دهنده در payload (ناشناسی)
  const rec = payload as Record<string, unknown>;
  if ('respondentUserId' in rec || 'respondent_user_id' in rec || 'userId' in rec || 'nationalId' in rec) {
    back('err', 'اطلاعات ارسالی نامعتبر است.');
  }

  const uni = await getCurrentUniversity();
  const source = sourceRaw as import('@/lib/evaluation-staff-server').StaffEvalSource;
  const result = await persistStaffEvaluation({
    periodId,
    offeringId,
    universityId: uni.id,
    source,
    respondentUserId: user.id,
    payload: rec,
  });

  if (!result.ok) {
    const msg =
      result.reason === 'ALREADY_SUBMITTED'
        ? 'برای این دوره/ارائه/منبع قبلاً ثبت کرده‌اید.'
        : result.reason === 'WINDOW_CLOSED'
          ? 'پنجره ارزشیابی فعال نیست.'
          : result.reason === 'INVALID_SOURCE'
            ? 'منبع ارزشیابی نامعتبر است.'
            : 'اطلاعات انتخاب‌شده نامعتبر است.';
    back('err', msg, { periodId: String(periodId), offeringId: String(offeringId), source: sourceRaw });
  }

  revalidatePath('/admin/evaluation-staff');
  back('msg', 'ارزشیابی با موفقیت ثبت شد.', { periodId: String(periodId), offeringId: String(offeringId), source: sourceRaw });
}
