import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getSessionUser, getStaffByUser } from '@/lib/auth';
import { listProfessorsForAssignment, listReviewQueue, REVIEW_STATUS_LABELS } from '@/lib/online-exam-review';
import { answerObjectionAction, assignGraderAction, openReviewWindowAction, rejectReviewAction, revokeReviewWindowAction } from './actions';
import { listReviewWindowGrants } from '@/lib/review-window';
import { formatJalaliDate } from '@/lib/calendar';

export const dynamic = 'force-dynamic';

const SOURCE_LABELS: Record<string, string> = {
  ONLINE: 'آنلاین',
  OFFLINE: 'کاغذی',
};

export default async function ExamReviewsPage({ searchParams }: {
  searchParams: Promise<{ msg?: string }>;
}) {
  const user = await getSessionUser();
  if (!user) redirect('/login');
  const sp = await searchParams;
  const privileged = user.roles.some(r => ['ADMIN', 'EDU_EXPERT', 'VICE_EDU'].includes(r));
  const staff = await getStaffByUser(user.id);
  const staffId = staff?.id ?? null;

  const q = await listReviewQueue(user);
  const rows = q.ok ? q.data : [];
  const profs = await listProfessorsForAssignment(user.universityId);

  const open = rows.filter(r => ['OBJECTION_PENDING', 'PENDING_HEAD', 'ASSIGNED', 'COUNCIL'].includes(r.status));
  const done = rows.filter(r => !['OBJECTION_PENDING', 'PENDING_HEAD', 'ASSIGNED', 'COUNCIL'].includes(r.status));

  const grants = privileged
    ? await listReviewWindowGrants().catch(() => [])
    : [];
  const faDate = (d: Date | string | null) =>
    d ? formatJalaliDate(d) : '—';

  return (
    <div className="space-y-4 p-4" dir="rtl">
      <div>
        <h1 className="text-lg font-black text-slate-900">اعتراض به نمره و بازبینی برگه</h1>
        <p className="mt-1 text-2xs leading-5 text-slate-500">
          اعتراض به نمره (پیش از نهایی‌شدن) مستقیم به استاد میرسد و خود استاد پاسخ میدهد؛
          درخواست بازبینی (پس از نهایی‌شدن نمرات) مستقیم به مدیرگروه میرود، مصحح دوم تعیین میشود و
          در صورت تغییر نمره به شورای آموزشی ارجاع میگردد. هنگام تخصیص مصحح دوم، حق‌التدریسِ اصلاح
          بر اساس تنظیم ادمین (ساعت) ثبت میشود؛ مدیرگروه میتواند خودش مصحح دوم باشد.
        </p>
      </div>
      {sp.msg && (
        <div className="rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800">
          {sp.msg}
        </div>
      )}
      {!q.ok && (
        <div className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-800">{q.error}</div>
      )}

      {privileged && (
        <section className="rounded-2xl border border-indigo-200 bg-indigo-50/50 p-4 space-y-3">
          <div>
            <h2 className="font-black text-slate-900"><span aria-hidden="true">🔓</span> پنجرهٔ بازبینی برگه برای دانشجوی خاص (موارد خاص)</h2>
            <p className="mt-1 text-2xs leading-5 text-slate-600">
              طبق آیین‌نامهٔ آموزشی، استاد موظف به نگهداری برگه تا یک نیمسال است و «درخواست بازبینی برگه» فقط برای نیمسال جاری و نیمسال قبل پذیرفته می‌شود.
              برای موارد خاص (مثلاً درس‌های دو نیمسال قبل)، تا تاریخ مشخصی برای این دانشجو پنجره باز کنید؛ دانشجو تا آن تاریخ می‌تواند درخواست بازبینی بدهد.
            </p>
          </div>
          <form action={openReviewWindowAction} className="flex flex-col gap-2 md:flex-row md:items-end">
            <label className="flex-1 text-2xs font-bold text-slate-700">
              شمارهٔ دانشجویی
              <input name="studentCode" required placeholder="مثلاً 4021251015"
                className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
            </label>
            <label className="text-2xs font-bold text-slate-700">
              باز تا تاریخ
              <input type="date" name="validUntil" required
                className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
            </label>
            <label className="flex-1 text-2xs font-bold text-slate-700">
              توضیح (اختیاری)
              <input name="note" placeholder="مثلاً مصوبهٔ شورای آموزشی …"
                className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
            </label>
            <button type="submit" className="rounded-lg bg-indigo-700 px-3 py-1.5 text-xs font-bold text-white">
              بازکردن پنجره
            </button>
          </form>
          {grants.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[520px] text-right text-2xs border-collapse">
                <caption className="sr-only">پنجره‌های بازبینی برگه</caption>
                <thead>
                  <tr className="bg-white text-slate-600 border-b border-slate-200">
                    <th scope="col" className="p-1.5">دانشجو</th>
                    <th scope="col" className="p-1.5 text-center">شمارهٔ دانشجویی</th>
                    <th scope="col" className="p-1.5 text-center">باز تا</th>
                    <th scope="col" className="p-1.5">توضیح</th>
                    <th scope="col" className="p-1.5 text-center">—</th>
                  </tr>
                </thead>
                <tbody>
                  {grants.map(g => (
                    <tr key={g.id} className="border-b border-slate-100 bg-white/70">
                      <td className="p-1.5 font-bold text-slate-900">{g.studentName}</td>
                      <td className="p-1.5 text-center font-mono" dir="ltr">{g.studentCode}</td>
                      <td className={`p-1.5 text-center font-bold ${new Date(g.validUntil).getTime() > Date.now() ? 'text-emerald-700' : 'text-slate-400 line-through'}`}>
                        {faDate(g.validUntil)}
                      </td>
                      <td className="p-1.5 text-slate-600">{g.note || '—'}</td>
                      <td className="p-1.5 text-center">
                        <form action={revokeReviewWindowAction}>
                          <input type="hidden" name="grantId" value={g.id} />
                          <button type="submit" className="rounded border border-rose-300 bg-rose-50 px-2 py-1 text-3xs font-bold text-rose-800 hover:bg-rose-100">
                            لغو
                          </button>
                        </form>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      <section className="rounded-2xl border border-slate-200 bg-white p-4">
        <h2 className="mb-2 font-black text-slate-900">در جریان ({open.length})</h2>
        {open.length === 0 ? (
          <p className="text-2xs text-slate-500">موردی در جریان نیست.</p>
        ) : (
          <div className="space-y-3">
            {open.map(r => (
              <div key={r.id} className="rounded-xl border border-slate-200 p-3">
                <div className="flex flex-wrap items-center gap-2 text-2xs">
                  <span className="rounded bg-sky-100 px-1.5 py-0.5 font-bold text-sky-900">{SOURCE_LABELS[r.source] ?? r.source}</span>
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 font-bold text-slate-700">{REVIEW_STATUS_LABELS[r.status] ?? r.status}</span>
                  <span className="font-black text-slate-900">{r.course}</span>
                  <span className="text-slate-600">{r.studentName} ({r.studentCode})</span>
                  {r.oldTotal != null && <span className="text-slate-600">نمرهٔ فعلی: {r.oldTotal}</span>}
                  {r.proposedTotal != null && <span className="text-emerald-800">پیشنهاد: {r.proposedTotal}</span>}
                  {r.graderPayHours != null && r.graderPayHours > 0 && (
                    <span className="rounded bg-amber-100 px-1.5 py-0.5 font-bold text-amber-900">
                      حق‌التدریس اصلاح: {r.graderPayHours} ساعت
                    </span>
                  )}
                  {r.assignedName && <span className="text-slate-600">مصحح دوم: {r.assignedName}</span>}
                </div>
                <p className="mt-2 rounded bg-slate-50 p-2 text-2xs leading-5 text-slate-700">{r.reasonText}</p>

                {/* استاد: پاسخ به اعتراض */}
                {r.kind === 'OBJECTION' && r.status === 'OBJECTION_PENDING'
                  && r.professorStaffId != null && r.professorStaffId === staffId && (
                  <form action={answerObjectionAction} className="mt-2 flex flex-col gap-2 md:flex-row">
                    <input type="hidden" name="requestId" value={r.id} />
                    <input name="reply" required minLength={5} placeholder="پاسخ استاد به اعتراض…"
                      className="flex-1 rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
                    <button type="submit" className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white">
                      ثبت پاسخ
                    </button>
                  </form>
                )}

                {/* مدیرگروه: تعیین مصحح دوم یا رد */}
                {r.kind === 'REVIEW' && r.status === 'PENDING_HEAD'
                  && (privileged || (r.headStaffId != null && r.headStaffId === staffId)) && (
                  <div className="mt-2 flex flex-col gap-2 md:flex-row">
                    <form action={assignGraderAction} className="flex flex-1 gap-2">
                      <input type="hidden" name="requestId" value={r.id} />
                      <select name="assignedStaffId" required
                        className="flex-1 rounded-lg border border-slate-300 px-2 py-1.5 text-xs">
                        <option value="">مصحح دوم… (خودتان هم میتوانید)</option>
                        {profs.ok && profs.data.map(p => (
                          <option key={p.id} value={p.id}>{p.name}</option>
                        ))}
                      </select>
                      <button type="submit" className="rounded-lg bg-sky-700 px-3 py-1.5 text-xs font-bold text-white">
                        تعیین مصحح دوم
                      </button>
                    </form>
                    <form action={rejectReviewAction} className="flex gap-2">
                      <input type="hidden" name="requestId" value={r.id} />
                      <input name="note" required minLength={3} placeholder="دلیل رد (الزامی، حداقل ۳ نویسه)"
                        className="w-52 rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
                      <button type="submit" className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-1.5 text-xs font-bold text-rose-800">
                        رد
                      </button>
                    </form>
                  </div>
                )}

                {/* مصحح دوم / مدیرگروه / ادمین: مشاهدهٔ پرونده */}
                {['ASSIGNED', 'COUNCIL'].includes(r.status) && (
                  <div className="mt-2">
                    <Link prefetch={false} href={`/admin/exam-reviews/${r.id}`}
                      className="text-xs font-bold text-sky-700 hover:underline">
                      مشاهدهٔ پرونده و {r.status === 'ASSIGNED' ? 'ثبت نمرهٔ پیشنهادی' : 'ثبت حکم شورا'} ←
                    </Link>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {done.length > 0 && (
        <details className="rounded-2xl border border-slate-200 bg-white p-4">
          <summary className="cursor-pointer font-black text-slate-900">مختومه‌شده‌ها ({done.length})</summary>
          <div className="mt-2 space-y-2">
            {done.map(r => (
              <div key={r.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-100 p-2 text-2xs">
                <span className="rounded bg-slate-100 px-1.5 py-0.5 font-bold text-slate-600">{REVIEW_STATUS_LABELS[r.status] ?? r.status}</span>
                <span className="font-bold">{r.course}</span>
                <span className="text-slate-600">{r.studentName} ({r.studentCode})</span>
                {r.oldTotal != null && <span>نمرهٔ اولیه: {r.oldTotal}</span>}
                {r.proposedTotal != null && <span>پیشنهاد: {r.proposedTotal}</span>}
                <Link prefetch={false} href={`/admin/exam-reviews/${r.id}`} className="text-sky-700 hover:underline">پرونده ←</Link>
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}
