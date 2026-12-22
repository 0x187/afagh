import { requireRole, getStaffByUser } from '@/lib/auth';
import { getCurrentUniversity, isRealUniversityId } from '@/lib/university-scope';
import { getSelectedTerm } from '@/lib/term-scope';
import { listQuotas } from '@/lib/thesis/quota-engine';
import { listResearchAreas } from '@/lib/thesis/research-areas';
import ResearchAreasClient from './ResearchAreasClient';
import { createAreaAction, deactivateAreaAction, updateAreaAction } from './actions';

export const dynamic = 'force-dynamic';

export default async function ProfessorResearchAreasPage() {
  const user = await requireRole(['PROFESSOR', 'DEP_HEAD']);
  const me = await getStaffByUser(user.id);
  if (!me) return <div className="card p-6 text-center text-rose-700 font-bold">پروندهٔ هیئت علمی یافت نشد.</div>;
  const uni = await getCurrentUniversity().catch(() => null);
  if (!uni || !isRealUniversityId(uni.id)) return <div className="card p-6 text-center text-rose-700 font-bold">دانشگاه فعال نامشخص است.</div>;
  const term = await getSelectedTerm(uni.id);
  if (!term?.academicYear) return <div className="card p-6 text-center text-amber-700 font-bold">سال تحصیلی ترم انتخاب‌شده مشخص نیست.</div>;

  const quotas = await listQuotas({ universityId: uni.id, academicYear: term.academicYear, supervisorStaffId: me.id });
  const areas = await listResearchAreas({ universityId: uni.id, supervisorStaffId: me.id, academicYear: term.academicYear, includeInactive: true });

  return (
    <div className="space-y-4">
      <div className="card !p-4 bg-white border-slate-300 shadow-sm">
        <h1 className="text-base font-extrabold text-slate-900"><span aria-hidden="true">🧭</span> حوزه‌های پژوهشی من</h1>
        <p className="text-xs text-slate-500 mt-0.5">پس از تأیید سهمیه، حوزه‌های پژوهشی را ثبت کنید. انتخاب حوزه توسط دانشجو اختیاری است.</p>
      </div>
      <ResearchAreasClient
        quotas={quotas.map((q) => ({ id: q.id, majorName: q.majorName, academicYear: q.academicYear, status: q.status }))}
        areas={areas}
        onCreate={createAreaAction}
        onUpdate={updateAreaAction}
        onDeactivate={deactivateAreaAction}
      />
    </div>
  );
}
