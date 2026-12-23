import { and, asc, eq, inArray } from 'drizzle-orm';
import {
  academic_terms,
  course_offerings,
  course_rules,
  courses,
  curriculum_courses,
  curriculum_versions,
  degree_level_configs,
  enrollments,
  majors,
} from '@/db/schema';
import { db, withUserRls } from '@/db';
import { getStudentByUser, requireRole } from '@/lib/auth';
import { currentTermFor } from '@/lib/terms';
import { getTermScope } from '@/lib/term-scope';
import { isDemoStudentUser } from '@/lib/demo-accounts';
import TermAutoScroll from '@/components/TermAutoScroll';
import { resolveApplicableCurriculum, type ResolvableVersion } from '@/lib/curriculum-resolution';
import { buildEquivalenceIndex, expandPassedCourseIds } from '@/lib/course-equivalence-map';
import { parseRequisiteText } from '@/lib/prereq-text';
import PrintButton from '@/components/PrintButton';
import { faNum } from '@/lib/report-format';
import { getCurrentUniversity } from '@/lib/university-scope';
import { windowStatus } from '@/lib/enrollment-window';
import { getBool } from '@/lib/settings';
import Link from 'next/link';
import { DemoChart } from '../demo-sections';

export const dynamic = 'force-dynamic';

const roleFa: Record<string, string> = {
  CORE: 'پایه',
  MAJOR: 'اصلی',
  SPECIALIZED: 'تخصصی',
  ELECTIVE: 'اختیاری',
  GENERAL: 'عمومی',
  THESIS: 'پایان‌نامه',
  INTERNSHIP: 'کارآموزی',
  WORKSHOP: 'کارگاه',
  COMPENSATORY: 'جبرانی',
};

const semesterTitle: Record<number, string> = {
  1: 'نیمسال اول (ترم ۱)',
  2: 'نیمسال دوم (ترم ۲)',
  3: 'نیمسال سوم (ترم ۳)',
  4: 'نیمسال چهارم (ترم ۴)',
  5: 'نیمسال پنجم (ترم ۵)',
  6: 'نیمسال ششم (ترم ۶)',
  7: 'نیمسال هفتم (ترم ۷)',
  8: 'نیمسال هشتم (ترم ۸)',
  9: 'ترم تابستان',
};

function prereqCodes(logicTree: string): string[] {
  try {
    const root = JSON.parse(logicTree);
    const out: string[] = [];
    const walk = (node: any) => {
      if (!node || typeof node !== 'object') return;
      for (const cond of node.conditions ?? []) {
        if (cond.course) out.push(String(cond.course));
        else if (cond.conditions) walk(cond);
      }
    };
    walk(root);
    return out;
  } catch {
    return [];
  }
}

export default async function StudentCurriculumChartPage() {
  const user = await requireRole(['STUDENT']);
  const me = await getStudentByUser(user.id);
  if (!me) return <p className="card p-6 text-center text-slate-500">پروندهٔ دانشجویی یافت نشد.</p>;
  const university = await getCurrentUniversity();

  const demo = await isDemoStudentUser(user.id);
  const termScope = await getTermScope(me.universityId);
  const filteredTerm = termScope.selectedId
    ? termScope.terms.find(t => t.id === termScope.selectedId) ?? null
    : null;

  if (demo) {
    return <DemoChart filteredTermTitle={filteredTerm?.title ?? null} />;
  }

  const [major] = me.majorId ? await db.select().from(majors).where(eq(majors.id, me.majorId)).limit(1) : [null];
  const [level] = me.degreeLevelId ? await db.select().from(degree_level_configs).where(eq(degree_level_configs.id, me.degreeLevelId)).limit(1) : [null];
  const currentTerm = await currentTermFor(me.universityId);
  const term = filteredTerm ?? currentTerm;

  // دکمهٔ «ورود به انتخاب واحد» فقط وقتی نمایش داده می‌شود که پنجرهٔ واقعیِ
  // انتخاب واحد باز باشد (پرچم ترم + کلید سراسری مدیر + بازهٔ تاریخ‌ها) — همان
  // مرجعِ سروریِ assertEnrollmentWrite.
  const enrollmentWindowOpen = await getBool('ENROLLMENT_WINDOW_OPEN').catch(() => true);
  // `getTermScope` فقط فیلد‌های سبک را برمی‌گرداند؛ برای سنجش پنجرهٔ انتخاب واحد
  // به ردیفِ کاملِ ترم (تاریخ‌ها و پرچم بازبودن) نیاز است.
  const windowTerm = filteredTerm
    ? (await db.select().from(academic_terms).where(eq(academic_terms.id, filteredTerm.id)).limit(1))[0] ?? currentTerm
    : currentTerm;
  const enrollWindow = windowStatus(windowTerm);
  const enrollOpen = enrollWindow.state === 'OPEN' && enrollmentWindowOpen;

  const enrollmentRows = await withUserRls(user.id, tx =>
    tx
      .select({
        courseId: courses.id,
        code: courses.code,
        units: courses.units,
        gradingType: courses.gradingType,
        affectsGpa: courses.affectsGpa,
        minPassedMark: courses.minPassedMark,
        grade: enrollments.gradeValue,
        status: enrollments.status,
        termId: course_offerings.termId,
      })
      .from(enrollments)
      .innerJoin(course_offerings, eq(course_offerings.id, enrollments.offeringId))
      .innerJoin(courses, eq(courses.id, course_offerings.courseId))
      .where(eq(enrollments.studentId, me.id))
  );

  const passedCourseIdsRaw = new Set<number>();
  const currentTermCourseIds = new Set<number>();
  for (const r of enrollmentRows) {
    const isDescriptive = r.gradingType === 'DESCRIPTIVE' || r.affectsGpa === 0;
    const minMark = Number(r.minPassedMark ?? 10);
    const grade = r.grade != null ? Number(r.grade) : null;
    const passed =
      r.status === 'EQUIV_PASSED' || (grade != null && (isDescriptive ? grade !== 0 : grade >= minMark));
    if (passed) passedCourseIdsRaw.add(r.courseId);
    if (term && r.termId === term.id && r.status !== 'DROPPED') currentTermCourseIds.add(r.courseId);
  }

  // هم‌ارزی درس (courses.equivalentCourseCodes): درسِ پاس‌شده با کد هم‌ارز هم
  // همان درس است — بدون این، ادغامِ درس‌های تکراری در چارت، تیک «پاس‌شده»
  // دانشجو را برمی‌داشت. واحد‌ها گسترده نمی‌شوند (فقط مجموعهٔ شناسه‌ها).
  const equivRows = await db
    .select({ id: courses.id, code: courses.code, equivalentCourseCodes: courses.equivalentCourseCodes })
    .from(courses)
    .where(eq(courses.universityId, me.universityId ?? 1));
  const passedCourseIds = expandPassedCourseIds(
    passedCourseIdsRaw,
    buildEquivalenceIndex(equivRows)
  );

  const versionRows = me.majorId
    ? await db
        .select({
          id: curriculum_versions.id,
          majorId: curriculum_versions.majorId,
          degreeLevelId: curriculum_versions.degreeLevelId,
          trackId: curriculum_versions.trackId,
          versionCode: curriculum_versions.versionCode,
          status: curriculum_versions.status,
          entryYearFrom: curriculum_versions.entryYearFrom,
          entryYearTo: curriculum_versions.entryYearTo,
        })
        .from(curriculum_versions)
        .where(
          me.universityId
            ? and(
                eq(curriculum_versions.majorId, me.majorId),
                eq(curriculum_versions.universityId, me.universityId)
              )
            : eq(curriculum_versions.majorId, me.majorId)
        )
    : [];

  const resolution = me.majorId
    ? resolveApplicableCurriculum(versionRows as ResolvableVersion[], {
        majorId: me.majorId,
        degreeLevelId: me.degreeLevelId,
        trackId: null,
        entryYear: me.entryYear,
        entryTerm: me.entryTerm,
      })
    : null;

  const version = resolution?.version ?? null;
  const versionFull = version
    ? (await db.select().from(curriculum_versions).where(eq(curriculum_versions.id, version.id)).limit(1))[0] ?? null
    : null;

  const chartRows = version
    ? await db
        .select({
          id: curriculum_courses.id,
          courseId: courses.id,
          code: courses.code,
          title: courses.title,
          units: courses.units,
          chartUnits: curriculum_courses.units,
          roleType: curriculum_courses.roleType,
          recommendedSemester: curriculum_courses.recommendedSemester,
          // منبع سراسری قواعد از «جدول دروس» — fallback وقتی قاعدهٔ نسخه نباشد
          prereqText: courses.prereqText,
          coRequisites: courses.coRequisites,
        })
        .from(curriculum_courses)
        .innerJoin(courses, eq(courses.id, curriculum_courses.courseId))
        .where(eq(curriculum_courses.curriculumVersionId, version.id))
        .orderBy(asc(curriculum_courses.recommendedSemester), asc(courses.code))
    : [];

  // قواعد همین نسخه (بدون syllabusId، قاعدهٔ نسخهٔ دیگر روی این چارت می‌نشست)
  const prereqRows = version && chartRows.length > 0
    ? await db
        .select({ courseId: course_rules.courseId, logicTree: course_rules.logicTree })
        .from(course_rules)
        .where(
          and(
            eq(course_rules.ruleType, 'PREREQ'),
            eq(course_rules.syllabusId, version.id),
            inArray(course_rules.courseId, chartRows.map(r => r.courseId))
          )
        )
    : [];

  const prereqMap = new Map<number, string[]>();
  for (const p of prereqRows) prereqMap.set(p.courseId, prereqCodes(p.logicTree));
  // fallback: اگر برای این درس قاعده‌ای در نسخه ثبت نشده، متن «جدول دروس» خوانده می‌شود
  for (const r of chartRows) {
    if (prereqMap.has(r.courseId)) continue;
    const tree = parseRequisiteText(r.prereqText);
    if (!tree) continue;
    const codes = tree.conditions.map(c => ('course' in c ? c.course : '')).filter(Boolean);
    if (codes.length) prereqMap.set(r.courseId, codes);
  }

  const isCourseListMode = String((versionFull as any)?.planningMode || 'TERM_MAPPED') === 'COURSE_LIST';
  // در حالت ترم‌بندی‌شده، «واحدهای مورد نیاز» و جمع‌بندی فقط از دروسِ دارای ترم
  // محاسبه می‌شود. دروس «بدون ترم» حذف نمی‌شوند: در انتهای صفحه (بعد از آخرین
  // ترم و پس از جمع‌بندی) به‌عنوان بخش جداگانه نمایش داده می‌شوند تا دانشجو
  // متوجه شود مثلاً درسی را با کد/هم‌ارز دیگری گذرانده است. فقط اگر دانشجو هیچ
  // درسِ ترم‌بندی‌شده‌ای نداشته باشد، همان دروس بدون ترم جای چارت می‌نشیند.
  const mappedRows = chartRows.filter(r => r.recommendedSemester != null);
  const unassignedRows = isCourseListMode ? [] : chartRows.filter(r => r.recommendedSemester == null);
  const hasMapped = mappedRows.length > 0;
  const effectiveRows = isCourseListMode ? chartRows : hasMapped ? mappedRows : chartRows;
  const effectivePassedCount = effectiveRows.filter(r => passedCourseIds.has(r.courseId)).length;
  const unassignedUnits = unassignedRows.reduce((s, c) => s + Number(c.chartUnits ?? c.units ?? 0), 0);
  const showUnassignedAtBottom = !isCourseListMode && hasMapped && unassignedRows.length > 0;
  const semesterGroups = new Map<number, typeof chartRows>();
  const groupLabels = new Map<number, string>();
  let chartUnitsTotal = 0;
  if (isCourseListMode) {
    const roleOrder = ['GENERAL','BASIC','CORE','MAJOR','SPECIALIZED','ELECTIVE','THESIS','INTERNSHIP','WORKSHOP','COMPENSATORY','OTHER'];
    const byRole = new Map<string, typeof chartRows>();
    for (const r of effectiveRows) {
      const u = Number(r.chartUnits ?? r.units ?? 0);
      chartUnitsTotal += u;
      const role = String((r as any).roleType || 'OTHER');
      const a = byRole.get(role) ?? []; a.push(r); byRole.set(role, a);
    }
    const roles = [...byRole.keys()].sort((a,b)=>{const ia=roleOrder.indexOf(a), ib=roleOrder.indexOf(b); return (ia<0?999:ia)-(ib<0?999:ib) || a.localeCompare(b);});
    roles.forEach((role, idx) => { const key = idx + 1; semesterGroups.set(key, byRole.get(role)!); groupLabels.set(key, roleFa[role] || role); });
  } else {
    for (const r of effectiveRows) {
      const u = Number(r.chartUnits ?? r.units ?? 0);
      chartUnitsTotal += u;
      const key = r.recommendedSemester ?? 0;
      if (!semesterGroups.has(key)) semesterGroups.set(key, []);
      semesterGroups.get(key)!.push(r);
    }
  }
  const semesterKeys = Array.from(semesterGroups.keys()).sort((a, b) => a - b);

  const requiredUnits = versionFull ? Number(versionFull.totalRequiredUnits ?? 0) : 0;
  const currentSemesters = new Set<number>(
    isCourseListMode ? [] : effectiveRows.filter(r => currentTermCourseIds.has(r.courseId)).map(r => r.recommendedSemester ?? 0)
  );
  const currentSemesterNo = currentSemesters.size > 0 ? Math.min(...currentSemesters) : null;
  const highlightSemesters = filteredTerm ? currentSemesters : new Set<number>();
  const highlightAnchor = filteredTerm && currentSemesters.size > 0
    ? `afagh-term-sem-${Math.min(...currentSemesters)}`
    : null;

  const passedUnitsTotal = effectiveRows
    .filter(r => passedCourseIds.has(r.courseId))
    .reduce((sum, c) => sum + Number(c.chartUnits ?? c.units ?? 0), 0);
  const remainingUnitsTotal = Math.max(0, (requiredUnits || chartUnitsTotal) - passedUnitsTotal);

  // جمع‌بندی نوع درس + پیشرفت (برای چک‌لیست دانشجو)
  const roleSummary = new Map<string, { total: number; passed: number; units: number; passedUnits: number }>();
  for (const r of effectiveRows) {
    const e = roleSummary.get(r.roleType) ?? { total: 0, passed: 0, units: 0, passedUnits: 0 };
    e.total += 1;
    e.units += Number(r.chartUnits ?? r.units ?? 0);
    if (passedCourseIds.has(r.courseId)) {
      e.passed += 1;
      e.passedUnits += Number(r.chartUnits ?? r.units ?? 0);
    }
    roleSummary.set(r.roleType, e);
  }

  const renderCourseGroup = (semKey: number, rows: typeof chartRows, opts?: { unassigned?: boolean }) => {
    const semUnits = rows.reduce((sum, c) => sum + Number(c.chartUnits ?? c.units ?? 0), 0);
    const isCurrentSemester = !opts?.unassigned && currentSemesters.has(semKey);
    const isHighlighted = !opts?.unassigned && highlightSemesters.has(semKey);
    const title = isCourseListMode
      ? (groupLabels.get(semKey) ?? `گروه ${semKey}`)
      : opts?.unassigned
        ? 'دروس بدون ترم پیشنهادی (خارج از چارت ترم‌بندی‌شده)'
        : semKey === 0
          ? 'دروس بدون ترم پیشنهادی'
          : semesterTitle[semKey] ?? `ترم ${semKey}`;

    return (
      <div
        key={opts?.unassigned ? 'unassigned-bottom' : `afagh-term-sem-${semKey}`}
        id={opts?.unassigned ? 'afagh-term-unassigned' : `afagh-term-sem-${semKey}`}
        className={`card !p-4 shadow-sm space-y-3 scroll-mt-24 ${
          opts?.unassigned
            ? 'bg-slate-50/60 border border-dashed border-slate-300'
            : `bg-white ${isHighlighted ? 'border-2 border-emerald-500 ring-2 ring-emerald-200' : 'border border-slate-200'}`
        }`}
      >
        <div className="flex items-center justify-between border-b border-slate-100 pb-2">
          <div className="flex items-center gap-2">
            <span className={`font-extrabold text-sm ${opts?.unassigned ? 'text-slate-600' : 'text-slate-800'}`}>{title}</span>
            <span className="text-2xs bg-slate-100 text-slate-600 px-2 py-0.5 rounded-full font-mono">
              {semUnits} واحد
            </span>
            {isHighlighted && (
              <span className="text-3xs bg-emerald-600 text-white font-bold px-1.5 py-0.5 rounded">
                نیمسال انتخابی: {filteredTerm?.title}
              </span>
            )}
          </div>
          {isCurrentSemester && (
            <Link prefetch={false}
              href="/student/enroll"
              className="text-2xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 px-2.5 py-1 rounded-lg transition-colors print:hidden"
            >
              
              <span aria-hidden="true">⚡</span> انتخاب هوشمند این ترم
            </Link>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-right text-xs rt">
              <caption className="sr-only">جدول چارت درسی</caption>
            <thead>
              <tr className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <th scope="col" className="p-2 text-center w-8" title="دروس گذرانده‌شده تیک ثابت دارند؛ دروس پاس‌نشده را می‌توانید برای نسخهٔ چاپی تیک بزنید">✓</th>
                <th scope="col" className="p-2">کد درس</th>
                <th scope="col" className="p-2">عنوان درس</th>
                <th scope="col" className="p-2 text-center">واحد</th>
                <th scope="col" className="p-2">نوع</th>
                <th scope="col" className="p-2">پیش‌نیاز‌ها</th>
                <th scope="col" className="p-2 text-left">وضعیت شما</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(c => {
                const isPassed = passedCourseIds.has(c.courseId);
                const isInProgress = !isPassed && currentTermCourseIds.has(c.courseId);
                const isPastSemester =
                  !opts?.unassigned && currentSemesterNo != null && semKey > 0 && semKey < currentSemesterNo;

                return (
                  <tr key={c.id} className="border-b border-slate-100 hover:bg-slate-50">
                    {/* تیک دستی نسخهٔ چاپی: دروس گذرانده‌شده تیک ثابت و غیرقابل تغییر دارند؛
                        فقط دروس پاس‌نشده را دانشجو می‌تواند برای چاپ تیک بزند. */}
                    <td className="p-2 text-center">
                      {isPassed ? (
                        <input
                          type="checkbox"
                          defaultChecked
                          disabled
                          readOnly
                          aria-label={`«${c.title}» گذرانده‌شده — تیک ثابت`}
                          title="گذرانده‌شده — تیک ثابت و غیرقابل برداشتن"
                          className="w-4 h-4 accent-emerald-600 cursor-not-allowed opacity-100"
                        />
                      ) : (
                        <span
                          aria-label={`وضعیت «${c.title}»: هنوز گذرانده نشده (فقط نشانهٔ برنامه‌ریزی)`}
                          title="هنوز گذرانده نشده — این نشانه فقط برای برنامه‌ریزی است و ذخیره نمی‌شود."
                          className="inline-flex h-4 w-4 items-center justify-center rounded-[3px] border-2 border-slate-300 bg-white text-2xs leading-none text-slate-300"
                        >
                          •
                        </span>
                      )}
                    </td>
                    <td className="p-2 font-mono text-slate-600" dir="ltr">{c.code}</td>
                    <td className="p-2 font-semibold text-slate-900">{c.title}</td>
                    <td className="p-2 text-center font-mono font-bold">{Number(c.chartUnits ?? c.units ?? 0)}</td>
                    <td className="p-2 text-slate-600">{roleFa[c.roleType] || c.roleType}</td>
                    <td className="p-2 text-slate-500">{(prereqMap.get(c.courseId) ?? []).join('، ') || '—'}</td>
                    <td className="p-2 text-left">
                      {isPassed ? (
                        <span className="inline-block px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold text-3xs">
                          
                          <span aria-hidden="true">✅</span> گذرانده‌شده
                        </span>
                      ) : isInProgress ? (
                        <span className="inline-block px-2.5 py-0.5 rounded-full bg-sky-100 text-sky-800 font-bold text-3xs">
                          
                          <span aria-hidden="true">⏳</span> در حال گذران (ترم جاری)
                        </span>
                      ) : opts?.unassigned ? (
                        <span className="inline-block px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-500 font-medium text-3xs">
                          
                          <span aria-hidden="true">📎</span> خارج از چارت
                        </span>
                      ) : isPastSemester ? (
                        <span className="inline-block px-2.5 py-0.5 rounded-full bg-rose-100 text-rose-800 font-bold text-3xs">
                          ✗ اخذ‌نشده (ترم گذشته)
                        </span>
                      ) : (
                        <span className="inline-block px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-500 font-medium text-3xs">
                          
                          <span aria-hidden="true">🔒</span> ترم‌های بعد
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    );
  };

  return (
    <div className="student-chart-print space-y-4">
      <TermAutoScroll targetId={highlightAnchor} />
      {/* هدر چاپی: دانشگاه + مشخصات دانشجو (نام/نام خانوادگی، رشته، مقطع، شماره دانشجویی) — فقط روی کاغذ */}
      <div className="chart-print-header hidden print:!block border-b-2 border-slate-800 pb-2 text-center">
        <div className="t">{university?.title || 'دانشگاه'}</div>
        <div>
          چارت تحصیلی — نام و نام خانوادگی: {user.name || '—'} · شمارهٔ دانشجویی: {me.studentCode}
        </div>
        <div>
          رشته: {major?.name || '—'} · مقطع: {level?.title || '—'} · سال ورود: {faNum(me.entryYear)}
          {versionFull ? ` · نسخهٔ چارت: ${versionFull.versionCode} (${faNum(chartUnitsTotal)} واحد)` : ''}
        </div>
        <div><span aria-hidden="true">☑</span> = درس گذرانده‌شده · ☐ = پاس‌نشده</div>
      </div>
      {/* هدر راهنمای چارت */}
      <div className="card !p-4 bg-gradient-to-r from-emerald-800 to-teal-900 text-white border-0 shadow-md print:hidden">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-base font-extrabold"><span aria-hidden="true">🗺️</span> چارت تحصیلی و کاتالوگ سرفصل دروس مصوب</h1>
            <p className="text-xs text-emerald-200 mt-0.5">
              رشته: {major?.name || '—'} — مقطع: {level?.title || '—'}
              {versionFull
                ? ` — نسخهٔ ${versionFull.versionCode} (${chartUnitsTotal} واحد در سرفصل${requiredUnits ? ` / ${requiredUnits} واحد الزامی` : ''})`
                : ''}
            </p>
          </div>
          {enrollOpen && (
            <Link prefetch={false}
              href="/student/enroll"
              className="text-xs bg-white text-emerald-900 font-bold px-3 py-2 rounded-xl hover:bg-emerald-50 transition-colors shadow-sm inline-flex items-center gap-1.5"
            >
              <span><span aria-hidden="true">🛒</span></span>
              <span>ورود به انتخاب واحد</span>
            </Link>
          )}
          <PrintButton />
        </div>
      </div>

      {chartRows.length > 0 && (
        <div className="card !p-3 bg-white border border-slate-200 shadow-sm print:hidden">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 flex-1">
              <div className="rounded-xl bg-emerald-50 border border-emerald-100 px-3 py-2">
                <div className="text-2xs font-bold text-emerald-700">واحدهای گذرانده</div>
                <div className="mt-0.5 text-sm font-black text-emerald-900 tabular-nums">{faNum(passedUnitsTotal)} <span className="text-2xs font-bold text-emerald-700">واحد</span></div>
              </div>
              <div className="rounded-xl bg-amber-50 border border-amber-100 px-3 py-2">
                <div className="text-2xs font-bold text-amber-700">واحدهای باقی‌مانده</div>
                <div className="mt-0.5 text-sm font-black text-amber-900 tabular-nums">{faNum(remainingUnitsTotal)} <span className="text-2xs font-bold text-amber-700">واحد</span></div>
              </div>
              <div className="rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 col-span-2 sm:col-span-1">
                <div className="text-2xs font-bold text-slate-600">ترم جاری در چارت</div>
                <div className="mt-0.5 text-sm font-black text-slate-900">{currentSemesterNo ? `ترم ${faNum(currentSemesterNo)}` : 'نامشخص'}</div>
              </div>
            </div>
            {highlightAnchor && (
              <a href={`#${highlightAnchor}`} className="inline-flex items-center justify-center rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800 hover:bg-emerald-100 transition-colors whitespace-nowrap">
                پرش به ترم جاری
              </a>
            )}
          </div>
        </div>
      )}

      {chartRows.length === 0 ? (
        <div className="card p-6 text-center space-y-2">
          <p className="text-sm font-bold text-slate-700">چارت برای این دانشجو تعریف نشده است.</p>
          <p className="text-xs text-slate-500">
            نسخهٔ برنامهٔ درسیِ منتشرشده‌ای برای رشته و مقطع شما (سال ورود {me.entryYear}) ثبت نشده است؛ به همین دلیل فهرست دروس و واحد‌های مصوب نمایش داده نمی‌شود.
          </p>
          <p className="text-xs text-slate-500">
            سوابق واقعی دروس اخذشدهٔ شما: {enrollmentRows.length} عنوان درسی در کارنامه ثبت شده است.
          </p>
        </div>
      ) : (
        <>
          {filteredTerm && currentSemesters.size === 0 && (
            <p className="card p-4 text-center text-xs text-slate-500">
              در نیمسال «{filteredTerm.title}» هیچ درسی برای شما اخذ ثبت نشده است؛ بلوکی از چارت به این نیمسال برجسته نمی‌شود.
            </p>
          )}
          <div className="space-y-4">
            {semesterKeys.map((semKey) => renderCourseGroup(semKey, semesterGroups.get(semKey)!))}
          </div>

          <div className="rounded-xl bg-amber-50/80 p-3.5 text-xs text-amber-900 border border-amber-200">
            
            <span aria-hidden="true">💡</span> <b>راهنمای سرفصل:</b> بر اساس چارت مصوب رشته، در صورت تمایل به اخذ دروس ترم‌های بالاتر، رعایت تمامی پیش‌نیاز‌ها و سقف واحد‌های ترم الزامی است.
            <span className="block mt-1 text-2xs text-emerald-800">
              
              <span aria-hidden="true">🔒</span> تیک دروس <b>گذرانده‌شده</b> ثابت و غیرقابل برداشتن است؛ تیک دروس پاس‌نشده فقط برای نسخهٔ چاپی و یادآوری شماست.
            </span>
          </div>

          {/* جمع‌بندی نوع درس + چک‌لیست پیشرفت دانشجو — فقط از دروسِ ترم‌بندی‌شدهٔ چارت */}
          {effectiveRows.length > 0 && (
            <div className="card !p-4 bg-white shadow-sm space-y-3">
              <h4 className="font-extrabold text-slate-900 text-sm"><span aria-hidden="true">📋</span> جمع‌بندی نوع درس و پیشرفت شما</h4>
              <div className="overflow-x-auto -mx-1 px-1 sm:mx-0 sm:px-0">
              <table className="w-full md:min-w-[520px] border-collapse text-xs rt">
                <caption className="sr-only">جمع‌بندی نوع درس و پیشرفت دانشجو</caption>
                <thead>
                  <tr className="bg-slate-100 text-center">
                    <th scope="col" className="p-2 border border-slate-300">نوع درس</th>
                    <th scope="col" className="p-2 border border-slate-300">تعداد (گذرانده / کل)</th>
                    <th scope="col" className="p-2 border border-slate-300">واحد (گذرانده / کل)</th>
                    <th scope="col" className="p-2 border border-slate-300">✓</th>
                  </tr>
                </thead>
                <tbody>
                  {Array.from(roleSummary.entries())
                    .sort((a, b) => Object.keys(roleFa).indexOf(a[0]) - Object.keys(roleFa).indexOf(b[0]))
                    .map(([role, v]) => (
                      <tr key={role} className="text-center">
                        <td className="p-2 border border-slate-200 font-extrabold">{roleFa[role] ?? role}</td>
                        <td className="p-2 border border-slate-200 font-black">{faNum(v.passed)} / {faNum(v.total)}</td>
                        <td className="p-2 border border-slate-200 font-black">{faNum(v.passedUnits)} / {faNum(v.units)}</td>
                        <td className="p-2 border border-slate-200">
                          {v.total > 0 && v.passed === v.total ? (
                            <span className="text-emerald-600 font-black">✓</span>
                          ) : (
                            <span className="inline-block w-4 h-4 border-2 border-slate-400 rounded-sm" />
                          )}
                        </td>
                      </tr>
                    ))}
                  <tr className="text-center bg-indigo-50 font-black">
                    <td className="p-2 border border-indigo-200">جمع کل</td>
                    <td className="p-2 border border-indigo-200">
                      {faNum(Array.from(roleSummary.values()).reduce((s, v) => s + v.passed, 0))} / {faNum(effectiveRows.length)}
                    </td>
                    <td className="p-2 border border-indigo-200">
                      {faNum(Array.from(roleSummary.values()).reduce((s, v) => s + v.passedUnits, 0))} / {faNum(chartUnitsTotal)}
                    </td>
                    <td className="p-2 border border-indigo-200">
                      {effectiveRows.length > 0 && effectivePassedCount === effectiveRows.length ? (
                        <span className="text-emerald-600 font-black">✓</span>
                      ) : (
                        <span className="inline-block w-4 h-4 border-2 border-slate-400 rounded-sm" />
                      )}
                    </td>
                  </tr>
                </tbody>
              </table>
              </div>
              <p className="text-3xs text-slate-400 font-bold">خانهٔ تیک‌دار = همهٔ دروس آن نوع گذرانده شده‌اند؛ خالی = هنوز مانده.</p>
            </div>
          )}

          {/* دروس بدون ترم — در انتهای صفحه، خارج از محاسبهٔ واحدهای مورد نیاز */}
          {showUnassignedAtBottom && (
            <div className="space-y-2 pt-1">
              <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/80 px-3.5 py-2.5 text-2xs leading-5 text-slate-600">
                <b className="text-slate-800"><span aria-hidden="true">📎</span> دروس بدون ترم ({faNum(unassignedRows.length)} درس، {faNum(unassignedUnits)} واحد)</b> —
                این دروس در چارت ترم‌بندی‌شده جایگاه مشخصی ندارند و در «واحدهای مورد نیاز» و جمع‌بندی بالا حساب نمی‌شوند؛ فقط برای اطلاع شما اینجا در انتهای صفحه آمده‌اند.
                اگر یکی از آن‌ها را با کد یا درسِ هم‌ارز دیگری گذرانده‌اید، در ستون «وضعیت شما» به‌صورت «گذرانده‌شده» مشخص می‌شود.
              </div>
              {renderCourseGroup(0, unassignedRows, { unassigned: true })}
            </div>
          )}
        </>
      )}
    </div>
  );
}
