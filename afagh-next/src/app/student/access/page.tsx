import Link from 'next/link';
import { and, eq } from 'drizzle-orm';
import {
  academic_terms,
  degree_level_configs,
  process_definitions,
  student_requests,
} from '@/db/schema';
import { db, withUserRls } from '@/db';
import { getStudentByUser, requireRole } from '@/lib/auth';
import { ensureDefaultProcesses } from '@/lib/workflow-engine';
import { isGraduateDegreeLevel, isThesisProcess } from '@/lib/request-visibility';
import { listRequestPoliciesForUniversity } from '@/lib/request-policy';
import { evaluateRequestAccess, type AccessRule } from '@/lib/student-access';

export const dynamic = 'force-dynamic';

const OPEN_STATUSES = ['SUBMITTED', 'IN_REVIEW', 'RETURNED'];
const COUNTED_STATUSES = ['SUBMITTED', 'IN_REVIEW', 'RETURNED', 'APPROVED', 'READY_TO_PRINT'];

const STATUS_BADGE: Record<AccessRule['status'], { label: string; cls: string }> = {
  ok: { label: 'مجاز', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  blocked: { label: 'مسدود', cls: 'bg-rose-50 text-rose-800 border-rose-200' },
  info: { label: 'اطلاع', cls: 'bg-slate-50 text-slate-700 border-slate-200' },
};

export default async function StudentAccessPage() {
  const user = await requireRole(['STUDENT']);
  const me = await getStudentByUser(user.id);
  if (!me) {
    return <p className="card p-6 text-center text-slate-500">پروندهٔ دانشجویی یافت نشد.</p>;
  }

  await ensureDefaultProcesses();

  const [level] = me.degreeLevelId
    ? await db.select().from(degree_level_configs).where(eq(degree_level_configs.id, me.degreeLevelId)).limit(1)
    : [null];

  const rawProcesses = await db
    .select()
    .from(process_definitions)
    .where(eq(process_definitions.isActive, 1))
    .orderBy(process_definitions.id);

  const showThesisRequests = isGraduateDegreeLevel(
    level ? { code: level.code, title: level.title, isGraduate: level.isGraduate } : null
  );
  const visibleProcesses = rawProcesses
    .filter(p => p.code !== 'PREREQ_WAIVER')
    .filter(p => showThesisRequests || !isThesisProcess(p));

  const policies = me.universityId ? await listRequestPoliciesForUniversity(me.universityId) : [];
  const policyByProcess = new Map(policies.map(p => [p.processId, p]));

  const myRequests = await withUserRls(user.id, tx =>
    tx
      .select({
        processId: student_requests.processId,
        status: student_requests.status,
        createdAt: student_requests.createdAt,
      })
      .from(student_requests)
      .where(eq(student_requests.studentId, me.id))
  );

  const [currentTerm] = me.universityId
    ? await db
        .select({ id: academic_terms.id, startDate: academic_terms.startDate, endDate: academic_terms.endDate })
        .from(academic_terms)
        .where(and(eq(academic_terms.isCurrent, 1), eq(academic_terms.universityId, me.universityId)))
        .limit(1)
    : [null];

  const inCurrentTerm = (createdAt: Date | null): boolean => {
    if (!currentTerm) return true;
    if (!createdAt) return false;
    if (currentTerm.startDate && createdAt < currentTerm.startDate) return false;
    if (currentTerm.endDate && createdAt > currentTerm.endDate) return false;
    return true;
  };

  const approvedProcessIds = new Set(
    myRequests.filter(r => r.status === 'APPROVED').map(r => r.processId)
  );

  const now = new Date();
  const cards = visibleProcesses.map(proc => {
    const procRequests = myRequests.filter(r => r.processId === proc.id);
    const hasOpenRequest = procRequests.some(r => OPEN_STATUSES.includes(r.status || ''));
    const currentTermCount = procRequests.filter(
      r => COUNTED_STATUSES.includes(r.status || '') && inCurrentTerm(r.createdAt)
    ).length;

    const policy = policyByProcess.get(proc.id) ?? null;
    let prereqTitle: string | null = null;
    let prereqApproved: boolean | null = null;
    if (policy?.prereqProcessCode) {
      const prereqProc = rawProcesses.find(p => p.code.toUpperCase() === policy.prereqProcessCode!.toUpperCase());
      prereqTitle = prereqProc?.title ?? policy.prereqProcessCode;
      prereqApproved = prereqProc ? approvedProcessIds.has(prereqProc.id) : false;
    }

    const evaluation = evaluateRequestAccess({
      policy,
      currentTermNo: me.currentTermNo ?? null,
      currentTermCount,
      hasOpenRequest,
      prereqTitle,
      prereqApproved,
      now,
    });

    return {
      id: proc.id,
      code: proc.code,
      title: proc.title,
      category: proc.category || 'عمومی',
      evaluation,
    };
  });

  const allowedCount = cards.filter(c => c.evaluation.allowed).length;

  return (
    <div className="space-y-4">
      <div className="card p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-extrabold text-slate-900">دسترسی‌ها و قواعد فعال من</h1>
            <p className="mt-1 text-sm text-slate-600">
              وضعیت ثبت هر نوع درخواست بر اساس قواعد تعریف‌شده برای دانشگاه شما و وضعیت پروندهٔ شما.
            </p>
          </div>
          <Link
            prefetch={false}
            href="/student/requests"
            className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-bold text-emerald-800 hover:bg-emerald-100"
          >
            میز خدمات و ثبت درخواست
          </Link>
        </div>
        <div className="mt-3 flex flex-wrap gap-2 text-xs font-bold">
          <span className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-emerald-800">
            مجاز: {allowedCount.toLocaleString('fa-IR')}
          </span>
          <span className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-rose-800">
            مسدود: {(cards.length - allowedCount).toLocaleString('fa-IR')}
          </span>
          <span className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-slate-700">
            کل فرآیندهای قابل مشاهده: {cards.length.toLocaleString('fa-IR')}
          </span>
        </div>
      </div>

      {cards.length === 0 ? (
        <p className="card p-6 text-center text-slate-500">فرآیند فعالی برای نمایش وجود ندارد.</p>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {cards.map(c => (
            <section key={c.id} className="card p-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="font-extrabold text-slate-900">{c.title}</h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {c.category} · کد: {c.code}
                  </p>
                </div>
                <span
                  className={`shrink-0 rounded-lg border px-2 py-1 text-xs font-extrabold ${
                    c.evaluation.allowed
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-rose-200 bg-rose-50 text-rose-800'
                  }`}
                >
                  {c.evaluation.allowed ? 'ثبت مجاز' : 'ثبت مسدود'}
                </span>
              </div>

              <ul className="mt-3 space-y-2">
                {c.evaluation.rules.map(rule => {
                  const badge = STATUS_BADGE[rule.status];
                  return (
                    <li
                      key={rule.key}
                      className="rounded-xl border border-slate-100 bg-slate-50/60 p-2.5 text-sm"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-slate-800">{rule.label}</span>
                        <span className={`shrink-0 rounded-md border px-1.5 py-0.5 text-xs font-extrabold ${badge.cls}`}>
                          {badge.label}
                        </span>
                      </div>
                      <p className="mt-1 text-xs leading-6 text-slate-600">{rule.reason}</p>
                    </li>
                  );
                })}
              </ul>

              <p className="mt-3 text-xs font-bold text-slate-500">{c.evaluation.summary}</p>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
