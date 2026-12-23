import { requireRole, getStudentByUser } from '@/lib/auth';
import { getCurrentUniversity, isRealUniversityId } from '@/lib/university-scope';
import { getSelectedTerm } from '@/lib/term-scope';
import { getBool, getSetting } from '@/lib/settings';
import { THESIS_SETTING_KEYS, type QuotaYearBasis } from '@/lib/thesis/types';
import { listAvailableQuotas } from '@/lib/thesis/quota-engine';
import { listActiveAreasForQuota } from '@/lib/thesis/research-areas';
import { evaluateThesisEligibility, listStudentRequests } from '@/lib/thesis/request-engine';
import ThesisSupervisorClient from './ThesisSupervisorClient';
import { cancelSupervisorRequestAction, submitSupervisorRequestAction, reviseSupervisorRequestAction, attachmentCategoryAction } from './actions';

export const dynamic = 'force-dynamic';

export default async function StudentThesisSupervisorPage({
  searchParams,
}: {
  searchParams?: Promise<{ year?: string }>;
}) {
  const user = await requireRole(['STUDENT']);
  const me = await getStudentByUser(user.id);
  if (!me) return <div className="card p-6 text-center text-rose-700 font-bold">پروندهٔ دانشجویی یافت نشد.</div>;
  const uni = await getCurrentUniversity().catch(() => null);
  if (!uni || !isRealUniversityId(uni.id)) return <div className="card p-6 text-center text-rose-700 font-bold">دانشگاه فعال نامشخص است.</div>;
  const term = await getSelectedTerm(uni.id);
  if (!term?.id || !term.academicYear) return <div className="card p-6 text-center text-amber-700 font-bold">ترم انتخاب‌شده یا سال تحصیلی آن مشخص نیست.</div>;

  const sp = (await searchParams) ?? {};
  const [quotaEnabled, areasEnabled, basisRaw, allowOtherEntryYears] = await Promise.all([
    getBool(THESIS_SETTING_KEYS.quotaEnabled).catch(() => false),
    getBool(THESIS_SETTING_KEYS.researchAreasEnabled).catch(() => true),
    getSetting(THESIS_SETTING_KEYS.quotaYearBasis).catch(() => 'STUDENT_ENTRY_YEAR'),
    getBool(THESIS_SETTING_KEYS.quotaAllowOtherEntryYears).catch(() => false),
  ]);
  const basis: QuotaYearBasis = basisRaw === 'STUDENT_ENTRY_YEAR' ? 'STUDENT_ENTRY_YEAR' : 'ACADEMIC_YEAR';
  const defaultBasisYear = basis === 'STUDENT_ENTRY_YEAR' ? (me.entryYear ?? term.academicYear) : term.academicYear;
  const requestedYear = Number(sp.year);
  const basisYear = (allowOtherEntryYears && Number.isInteger(requestedYear) && requestedYear > 1300) ? requestedYear : defaultBasisYear;

  const eligibility = await evaluateThesisEligibility({ studentId: me.id, termId: term.id });
  const requests = await listStudentRequests({ studentId: me.id, academicYear: basisYear });

  let supervisors: Array<{ id: number; supervisorName: string | null; majorName: string | null; remaining: number; areas: { id: number; title: string }[] }> = [];
  if (quotaEnabled && eligibility.ok && me.majorId) {
    const quotas = await listAvailableQuotas({ universityId: uni.id, academicYear: basisYear, majorId: me.majorId });
    supervisors = await Promise.all(quotas.map(async (q) => ({
      id: q.id,
      supervisorName: q.supervisorName,
      majorName: q.majorName,
      remaining: q.remaining,
      areas: areasEnabled ? (await listActiveAreasForQuota(q.id)).map((a) => ({ id: a.id, title: a.title })) : [],
    })));
  }

  return (
    <div className="space-y-4">
      <div className="card !p-4 bg-white border-slate-300 shadow-sm">
        <h1 className="text-base font-extrabold text-slate-900">انتخاب استاد راهنما</h1>
        <p className="text-xs text-slate-500 mt-0.5">
          انتخاب استاد، حوزهٔ پژوهشی و ثبت درخواست اولیه — سال مبنا {basisYear}
          {basis === 'STUDENT_ENTRY_YEAR' ? ' (بر اساس سال ورود)' : ' (بر اساس سال تحصیلی)'}
        </p>
      </div>
      <ThesisSupervisorClient
        studentUserId={user.id}
        quotaEnabled={quotaEnabled}
        eligibility={eligibility}
        supervisors={supervisors}
        requests={requests}
        basisYear={basisYear}
        basis={basis}
        allowOtherEntryYears={allowOtherEntryYears}
        defaultBasisYear={defaultBasisYear}
        onSubmit={submitSupervisorRequestAction}
        onCancel={cancelSupervisorRequestAction}
        onRevise={reviseSupervisorRequestAction}
        onAttachmentCategory={attachmentCategoryAction}
      />
    </div>
  );
}
