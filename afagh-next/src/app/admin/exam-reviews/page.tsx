import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getSessionUser } from '@/lib/auth';
import { listProfessorsForAssignment, listReviewQueue, REVIEW_STATUS_LABELS } from '@/lib/online-exam-review';
import { answerObjectionAction, assignGraderAction, rejectReviewAction } from './actions';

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

  const q = await listReviewQueue(user);
  const rows = q.ok ? q.data : [];
  const profs = await listProfessorsForAssignment();

  const open = rows.filter(r => ['OBJECTION_PENDING', 'PENDING_HEAD', 'ASSIGNED', 'COUNCIL'].includes(r.status));
  const done = rows.filter(r => !['OBJECTION_PENDING', 'PENDING_HEAD', 'ASSIGNED', 'COUNCIL'].includes(r.status));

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
                {r.kind === 'OBJECTION' && r.status === 'OBJECTION_PENDING' && r.professorStaffId != null && (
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
                {r.kind === 'REVIEW' && r.status === 'PENDING_HEAD' && (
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
                      <input name="note" placeholder="دلیل رد (اختیاری)"
                        className="w-44 rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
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
