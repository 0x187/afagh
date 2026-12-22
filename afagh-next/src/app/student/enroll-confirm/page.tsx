import { getSessionUser, getStudentByUser } from '@/lib/auth';
import { getTermScope } from '@/lib/term-scope';
import { getCurrentUniversity } from '@/lib/university-scope';
import { getPublicBaseUrl, getSetting } from '@/lib/settings';
import { issueEnrollConfirmToken, verifyEnrollConfirm } from '@/lib/verification';
import { qrDataUrl } from '@/lib/qr';
import { issueShortCode } from '@/lib/verify-short-code';
import EnrollConfirmClient from './EnrollConfirmClient';
import { getSupervisorReviewSummaryForStudentTerm } from '@/lib/supervisor-review-server';
import { statusLabel } from '@/lib/supervisor-review-core';

export const dynamic = 'force-dynamic';

/**
 * تأییدیهٔ انتخاب واحد دانشجو — گزارش چاپی با QR استعلام برخط.
 * پس از نهایی شدن انتخاب واحد، دانشجو از اینجا برگه را چاپ می‌کند؛
 * نگهبان/کارشناس با اسکن QR به صفحهٔ عمومی /verify-enrollment می‌رسد.
 */
export default async function StudentEnrollConfirmPage() {
  const user = await getSessionUser();
  if (!user) return null;

  const me = await getStudentByUser(user.id);
  const { terms, selectedId, effectiveId } = await getTermScope(me?.universityId ?? user.universityId);
  // پیش‌فرض: اگر کاربر نیمسالی انتخاب نکرده باشد (کوکی خالی)، نیمسالِ جاری
  // به‌صورت خودکار انتخاب می‌شود تا صفحه بدون پیام خالی نماند.
  const chosenId = selectedId ?? effectiveId;
  const selectedTerm = chosenId ? terms.find(t => t.id === chosenId) ?? null : null;
  const publicBaseUrl = await getPublicBaseUrl();
  const university = await getCurrentUniversity().catch(() => null);
  // آرم: ابتدا از رکورد دانشگاه، سپس از تنظیم سراسری (همان منبعی که کارنامه/سربرگ استفاده می‌کند)
  const logoSetting = await getSetting('UNIVERSITY_LOGO').catch(() => '');
  const rawLogo = university?.logoUrl || logoSetting || null;
  // در PDF/چاپ، مسیر نسبی ممکن است بارگذاری نشود؛ آدرس مطلق می‌سازیم.
  const universityLogo = rawLogo
    ? (/^https?:\/\//i.test(rawLogo) || rawLogo.startsWith('data:') ? rawLogo : `${publicBaseUrl}${rawLogo.startsWith('/') ? '' : '/'}${rawLogo}`)
    : null;

  if (!selectedTerm) {
    return (
      <div className="space-y-3">
        <p className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-2xs text-slate-600">
          نیمسالی انتخاب نشده است؛ از سوییچر «نیمسال‌ها» در نوار بالای صفحه یک نیمسال را انتخاب کنید
          (در موبایل: از نوار ابزار داخل «منو» — کنار «همه نیمسال‌ها»).
        </p>
      </div>
    );
  }

  // صدور توکن امضاشده برای همین نیمسال + خواندن زندهٔ دروس (تک‌منبع: verifyEnrollConfirm)
  let token: string | null = null;
  let expiresAt: string | null = null;
  let verifyCode: string | null = null;
  let blocked: string | null = null;
  try {
    const issued = await issueEnrollConfirmToken(user.id, selectedTerm.id, me ? { id: me.id, code: me.studentCode, universityId: me.universityId } : null);
    token = issued.token;
    expiresAt = issued.expiresAt;
    verifyCode = await issueShortCode(issued.token, 'ENROLLMENT', issued.expiresAt);
  } catch (err) {
    blocked = (err as Error)?.message || 'صدور تأییدیه ممکن نشد.';
  }

  const data = token ? await verifyEnrollConfirm(token) : null;
  const supervisorReview = me && selectedTerm ? await getSupervisorReviewSummaryForStudentTerm(me.id, selectedTerm.id).catch(() => null) : null;

  let qr = '';
  if (token) {
    try {
      // PNG با رزولوشن بالا: در خروجی PDF/چاپ، SVG درون‌خطی بعضی موتور‌ها به
      // تصویر کم‌کیفیت تبدیل می‌شود و QR ناخوانا می‌افتد. PNG ۶۰۰px تضمین می‌کند
      // ماژول‌ها تیز بمانند.
      qr = await qrDataUrl(`${publicBaseUrl}/verify-enrollment/${encodeURIComponent(token)}`, {
        size: 600,
        errorCorrectionLevel: 'Q',
      });
    } catch (err) {
      console.error('[enroll-confirm] qr failed', err);
      qr = '';
    }
  }

  return (
    <div className="space-y-3">
      {supervisorReview?.latestStatus && <p className="rounded-xl border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-800">وضعیت بازبینی استاد راهنما/مدیر گروه: <b>{statusLabel(supervisorReview.latestStatus)}</b>{supervisorReview.latestComment ? ` — ${supervisorReview.latestComment}` : ''}</p>}
      <EnrollConfirmClient
        termTitle={selectedTerm.title}
        universityTitle={university?.title || 'دانشگاه'}
        universityLogo={universityLogo}
        blocked={blocked}
        verifyUrl={token ? `${publicBaseUrl}/verify-enrollment/${encodeURIComponent(token)}` : null}
        expiresAt={expiresAt}
        verifyCode={verifyCode}
        qrPng={qr}
        data={data && data.ok ? data : null}
        emptyMessage={!data || data.ok === false ? (data && !data.ok ? data.message : blocked) : null}
      />
    </div>
  );
}
