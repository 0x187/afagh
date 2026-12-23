import { and, eq } from 'drizzle-orm';
import { db } from '@/db';
import { departments, professor_term_contracts } from '@/db/schema';
import { getStaffByUser, requireRole } from '@/lib/auth';
import ProfessorAvailabilityClient from './ProfessorAvailabilityClient';
import { termsFor } from '@/lib/terms';
import { professorTermFilter, demoProfessorTermFilterNotice } from '@/lib/professor-term-filter';
import { isDemoProfessorUser } from '@/lib/demo-accounts';
import { getTimeSlots } from '@/lib/schedule-config';
import { getSettings } from '@/lib/settings';
import {
  DEMO_ACADEMIC_RANK,
  DEMO_AVAILABILITY_TERM,
  DEMO_CONTRACT_TYPE,
  DEMO_DEPARTMENT_NAME,
  DEMO_UNIVERSITY_ID,
} from '@/lib/demo-professor-data';
import PanelHero from '@/components/PanelHero';

export const dynamic = 'force-dynamic';

export default async function ProfessorAvailabilityPage() {
  const user = await requireRole(['PROFESSOR']);
  const me = await getStaffByUser(user.id);

  if (!me) {
    return (
      <div className="card text-center p-8">
        <p className="text-slate-600 font-bold">پروندهٔ هیئت علمی یافت نشد.</p>
      </div>
    );
  }

  const demo = await isDemoProfessorUser(user.id);
  // زنگ‌های آموزشی از تنظیمات دانشگاه (طول زنگ، شروع/پایان روز، استراحت)
  const timeSlots = await getTimeSlots();

  const uniId = demo ? DEMO_UNIVERSITY_ID : me.universityId ?? user.universityId ?? null;
  const terms = demo ? [] : await termsFor(uniId);
  const { term, selectedTerm } = await professorTermFilter(uniId);

  if (demo) {
    return (
      <div className="space-y-3">
      <PanelHero tone="indigo" icon="🗓️" eyebrow="کارتابل استاد" title="اعلام ساعات حضور" subtitle="فرم اعلام ساعات حضور و اولویت‌های تدریس شما برای نیمسال جاری" />
      {selectedTerm && (
        <div className="space-y-2 print:hidden">
          <p className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-2xs text-slate-700">
            نمایش: <b className="font-bold text-slate-900">{selectedTerm.title}</b>
          </p>
          <p className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-2xs text-slate-600">
            {demoProfessorTermFilterNotice(selectedTerm.title)}
          </p>
        </div>
      )}
        <ProfessorAvailabilityClient
          demo
          professor={{
            id: me.id,
            name: user.name,
            staffCode: me.staffCode,
            academicRank: DEMO_ACADEMIC_RANK,
            contractType: DEMO_CONTRACT_TYPE,
            departmentName: DEMO_DEPARTMENT_NAME,
            maxWeeklyUnits: 12,
          }}
          terms={
            term
              ? [{ id: term.id, code: term.termCode, title: DEMO_AVAILABILITY_TERM.title, isCurrent: true }]
              : [DEMO_AVAILABILITY_TERM]
          }
          initialTermId={selectedTerm?.id ?? null}
          timeSlots={timeSlots}
        />
      </div>
    );
  }

  // کنترلِ ادمین: کدام ترم‌ها برای اعلام حضور بازند؟ (پیش‌فرض فقط ترم فعال)
  const avMode = (await getSettings(['AVAILABILITY_TERM_MODE'] as const)).AVAILABILITY_TERM_MODE?.trim() || 'ACTIVE';
  const curTerm = terms.find(t => t.isCurrent === 1) ?? null;
  let openTerms = terms;
  if (avMode === 'ACTIVE') {
    openTerms = curTerm ? terms.filter(t => t.id === curTerm.id) : terms;
  } else if (avMode === 'NEXT') {
    // ترم بعدی = اولین ترم بعد از ترمِ فعال بر اساس sortOrder (مثلاً ۱۴۰۲۱ بعد از ۱۴۰۱۵)
    const sorted = [...terms].sort((a, b) => (a.sortOrder ?? a.id) - (b.sortOrder ?? b.id));
    const idx = curTerm ? sorted.findIndex(t => t.id === curTerm.id) : -1;
    const next = idx >= 0 ? sorted[idx + 1] : undefined;
    openTerms = curTerm ? [curTerm, ...(next ? [next] : [])] : terms;
  }
  const avTerm = selectedTerm && openTerms.some(t => t.id === selectedTerm.id) ? selectedTerm : openTerms[0] ?? null;

  const [dep] = me.departmentId
    ? await db.select({ name: departments.name }).from(departments).where(eq(departments.id, me.departmentId)).limit(1)
    : [];
  const [termContract] = me && term
    ? await db.select({ baseDutyUnits: professor_term_contracts.baseDutyUnits })
        .from(professor_term_contracts)
        .where(and(eq(professor_term_contracts.staffId, me.id), eq(professor_term_contracts.termId, term.id)))
        .limit(1)
    : [];
  const maxWeeklyUnits = Number(termContract?.baseDutyUnits ?? 0);

  return (
    <div className="space-y-3">
      <PanelHero tone="indigo" icon="🗓️" eyebrow="کارتابل استاد" title="اعلام ساعات حضور" subtitle="فرم اعلام ساعات حضور و اولویت‌های تدریس شما برای نیمسال جاری" />
      {selectedTerm && (
        <div className="space-y-2 print:hidden">
          <p className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-2xs text-slate-700">
            نمایش: <b className="font-bold text-slate-900">{selectedTerm.title}</b>
          </p>
        </div>
      )}
      <ProfessorAvailabilityClient
        professor={{
          id: me.id,
          name: user.name,
          staffCode: me.staffCode,
          academicRank: me.academicRank ?? '',
          contractType: me.cooperationType ?? me.employmentType ?? '',
          departmentName: dep?.name ?? '',
          maxWeeklyUnits,
        }}
        terms={openTerms.map(t => ({
          id: t.id,
          code: t.termCode,
          title: t.title,
          isCurrent: Boolean(t.isCurrent),
        }))}
        initialTermId={avTerm?.id ?? null}
        openTermNote={avMode === 'NEXT' ? '📢 مدیریت اعلام حضور برای ترم آینده را باز کرده است — لطفاً ماتریس ترم بعد را هم پر کنید.' : avMode === 'ALL' ? '📢 همهٔ ترم‌ها برای اعلام حضور باز هستند.' : null}
        timeSlots={timeSlots}
      />
    </div>
  );
}
