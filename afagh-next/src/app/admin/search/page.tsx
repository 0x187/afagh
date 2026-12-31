import Link from 'next/link';
import { cookies } from 'next/headers';
import SubHeader from '@/components/SubHeader';
import { and, desc, eq, exists, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import { db } from '@/db';
import {
  academic_terms,
  course_offerings,
  courses,
  degree_level_configs,
  departments,
  faculties,
  majors,
  staff,
  students,
  users,
} from '@/db/schema';
import { requireRoleOrPermission } from '@/lib/permissions-enforcer';
import { getCurrentUniversity, isRealUniversityId, universityEq } from '@/lib/university-scope';
import { fullNameCond, normCol } from '@/lib/persian-search';
import { maskNationalCode } from '@/lib/pii-mask';
import { decryptPii, normalizePiiValue, usersNcSearchBlind } from '@/lib/pii';
import { currentExpertFilters, scopedMajorIds, type ExpertScopeFilters } from '@/lib/expert-scope';
import { STUDENT_STATUS_FA } from '@/lib/student-labels';
import {
  ADVANCED_SEARCH_ENTITIES,
  ENTITY_LABELS,
  MAX_PAGE,
  MAX_QUERY_LENGTH,
  PAGE_SIZE,
  SEARCH_NID_FILTER_COOKIE,
  buildAdvancedSearchPlan,
  normalizeSearchEntity,
  normalizeSearchStatus,
  statusOptionsFor,
  type AdvancedSearchEntity,
} from '@/lib/advanced-search-core';
import { setNationalIdFilterAction } from './actions';

export const dynamic = 'force-dynamic';

const SEARCH_ROLES = [
  'ADMIN',
  'EDU_EXPERT',
  'ARCHIVE_EXPERT',
  'MILITARY_OFFICER',
  'VICE_EDU',
  'DEP_HEAD',
  'GRADUATEAFFAIRS',
];
const SEARCH_PERMISSIONS = ['students:view_dossier'];

type SearchPageParams = {
  entity?: string;
  q?: string;
  name?: string;
  code?: string;
  faculty?: string;
  major?: string;
  degree?: string;
  status?: string;
  term?: string;
  page?: string;
};

type StudentRow = {
  id: number;
  studentCode: string;
  fullName: string;
  nationalCodeMasked: string;
  majorName: string | null;
  facultyName: string | null;
  degreeTitle: string | null;
  entryYear: number;
  status: string;
};

type CourseRow = {
  id: number;
  code: string;
  title: string;
  degreeTitle: string | null;
  facultyName: string | null;
  departmentName: string | null;
  units: string | null;
  isActive: number | null;
};

type ProfessorRow = {
  id: number;
  staffCode: string;
  personnelNo: string | null;
  fullName: string;
  nationalCodeMasked: string;
  academicRank: string | null;
  degree: string | null;
  fieldMain: string | null;
  facultyName: string | null;
  departmentName: string | null;
  isActive: number | null;
};

function likeCond(expr: SQL, pattern: string): SQL {
  return sql`${expr} ILIKE ${pattern} ESCAPE '\\'`;
}

function buildQueryString(params: Record<string, string | number | null | undefined>): string {
  const parts: string[] = [];
  for (const [key, value] of Object.entries(params)) {
    if (value === null || value === undefined || value === '') continue;
    parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
  }
  return parts.join('&');
}

/** دامنهٔ کارشناس آموزش برای استادان/کارکنان — هم‌راستا با فهرست استادان. */
async function staffExpertCond(eff: ExpertScopeFilters | null, uniId: number): Promise<SQL | undefined> {
  if (!eff) return undefined;
  if (eff.universityIds && !eff.universityIds.includes(uniId)) return sql`1 = 0`;
  if (eff.departmentIds && eff.departmentIds.length) {
    return inArray(staff.departmentId, eff.departmentIds);
  }
  if (eff.facultyIds && eff.facultyIds.length) {
    return inArray(staff.facultyId, eff.facultyIds);
  }
  if (eff.majorIds && eff.majorIds.length) {
    const rows = await db
      .select({ departmentId: majors.departmentId })
      .from(majors)
      .where(and(eq(majors.universityId, uniId), inArray(majors.id, eff.majorIds)))
      .limit(5000)
      .catch(() => [] as { departmentId: number | null }[]);
    const deptIds = [...new Set(rows.map(r => r.departmentId).filter((n): n is number => typeof n === 'number'))];
    return deptIds.length ? inArray(staff.departmentId, deptIds) : sql`1 = 0`;
  }
  return undefined;
}

/** دامنهٔ کارشناس آموزش برای دروس (گروه/دانشکده/رشته). */
async function courseExpertCond(eff: ExpertScopeFilters | null, uniId: number): Promise<SQL | undefined> {
  if (!eff) return undefined;
  if (eff.universityIds && !eff.universityIds.includes(uniId)) return sql`1 = 0`;
  const hasDetail = Boolean(
    (eff.departmentIds && eff.departmentIds.length) ||
    (eff.facultyIds && eff.facultyIds.length) ||
    (eff.majorIds && eff.majorIds.length),
  );
  if (!hasDetail) return undefined;

  const deptIds = new Set<number>(eff.departmentIds ?? []);
  if (eff.majorIds && eff.majorIds.length) {
    const rows = await db
      .select({ departmentId: majors.departmentId })
      .from(majors)
      .where(and(eq(majors.universityId, uniId), inArray(majors.id, eff.majorIds)))
      .limit(5000)
      .catch(() => [] as { departmentId: number | null }[]);
    for (const r of rows) if (typeof r.departmentId === 'number') deptIds.add(r.departmentId);
  }
  const parts: SQL[] = [];
  if (deptIds.size) parts.push(inArray(courses.departmentId, [...deptIds]));
  if (eff.facultyIds && eff.facultyIds.length) parts.push(inArray(departments.facultyId, eff.facultyIds));
  if (!parts.length) return sql`1 = 0`;
  return parts.length === 1 ? parts[0] : or(...parts)!;
}

export default async function AdminAdvancedSearchPage({
  searchParams,
}: {
  searchParams: Promise<SearchPageParams>;
}) {
  const user = await requireRoleOrPermission(SEARCH_ROLES, SEARCH_PERMISSIONS);
  const sp = await searchParams;
  const cookieStore = await cookies();
  const nidFromCookie = (cookieStore.get(SEARCH_NID_FILTER_COOKIE)?.value ?? '').slice(0, 10);

  const plan = buildAdvancedSearchPlan(
    {
      entity: sp.entity,
      q: sp.q,
      name: sp.name,
      code: sp.code,
      faculty: sp.faculty,
      major: sp.major,
      degree: sp.degree,
      status: sp.status,
      term: sp.term,
      page: sp.page,
      nationalId: nidFromCookie,
    },
    PAGE_SIZE,
  );

  const uni = await getCurrentUniversity();
  const uniId = uni.id;

  // fail-closed: بدون دانشگاه معتبر هیچ کوئری‌ای اجرا نمی‌شود.
  if (!isRealUniversityId(uniId)) {
    return (
      <div dir="rtl" className="mx-auto max-w-2xl rounded-2xl border border-rose-200 bg-white p-6 text-center shadow-sm dark:border-rose-900 dark:bg-slate-900">
        <p className="text-base font-black text-rose-700 dark:text-rose-300">دسترسی به جستجوی دانشگاهی مجاز نیست</p>
        <p className="mt-2 text-xs leading-6 text-slate-600 dark:text-slate-300">
          حساب شما به دانشگاه معتبری متصل نیست؛ بنابراین نتیجه‌ای برای نمایش وجود ندارد.
        </p>
      </div>
    );
  }

  const degreeScope = or(eq(degree_level_configs.universityId, uniId), isNull(degree_level_configs.universityId));

  let expertScopeLoadFailed = false;
  const [
    facultyOptions,
    majorOptions,
    degreeOptions,
    termOptions,
    expertFilters,
  ] = await Promise.all([
    db
      .select({ id: faculties.id, name: faculties.name })
      .from(faculties)
      .where(eq(faculties.universityId, uniId))
      .orderBy(faculties.name)
      .limit(1000)
      .catch(() => [] as { id: number; name: string }[]),
    db
      .select({ id: majors.id, name: majors.name, facultyId: majors.facultyId, degreeLevelId: majors.degreeLevelId })
      .from(majors)
      .where(eq(majors.universityId, uniId))
      .orderBy(majors.name)
      .limit(5000)
      .catch(() => [] as { id: number; name: string; facultyId: number | null; degreeLevelId: number }[]),
    db
      .select({ id: degree_level_configs.id, title: degree_level_configs.title })
      .from(degree_level_configs)
      .where(degreeScope)
      .orderBy(degree_level_configs.id)
      .limit(200)
      .catch(() => [] as { id: number; title: string }[]),
    db
      .select({ id: academic_terms.id, title: academic_terms.title, termCode: academic_terms.termCode })
      .from(academic_terms)
      .where(eq(academic_terms.universityId, uniId))
      .orderBy(desc(academic_terms.sortOrder), desc(academic_terms.termCode))
      .limit(500)
      .catch(() => [] as { id: number; title: string; termCode: string }[]),
    user.roles.includes('EDU_EXPERT')
      ? currentExpertFilters().catch(() => {
          // fail-closed: خطای خواندن دامنهٔ کارشناس نباید به دسترسی نامحدود تبدیل شود.
          expertScopeLoadFailed = true;
          return null;
        })
      : Promise.resolve(null),
  ]);

  // اعتبارسنجی شناسهٔ فیلترها فقط درون گزینه‌های همان دانشگاه (fail-closed).
  const facultyIds = new Set(facultyOptions.map(f => f.id));
  const majorIds = new Set(majorOptions.map(m => m.id));
  const degreeIds = new Set(degreeOptions.map(d => d.id));
  const termIds = new Set(termOptions.map(t => t.id));
  const invalidScopeFilter =
    (plan.facultyId !== null && !facultyIds.has(plan.facultyId)) ||
    (plan.majorId !== null && !majorIds.has(plan.majorId)) ||
    (plan.degreeId !== null && !degreeIds.has(plan.degreeId)) ||
    (plan.termId !== null && !termIds.has(plan.termId));

  let studentRows: StudentRow[] = [];
  let courseRows: CourseRow[] = [];
  let professorRows: ProfessorRow[] = [];
  let hasMore = false;
  let queryError = false;

  if (!invalidScopeFilter) {
    try {
      if (plan.entity === 'student') {
        const conds: SQL[] = [universityEq(students.universityId, uniId) as SQL];

        if (user.roles.includes('EDU_EXPERT')) {
          if (expertScopeLoadFailed) {
            conds.push(sql`1 = 0`);
          } else {
            const scopedMajors = await scopedMajorIds(expertFilters, uniId).catch((): number[] | null => []);
            if (Array.isArray(scopedMajors)) {
              conds.push(scopedMajors.length ? inArray(students.majorId, scopedMajors) : sql`1 = 0`);
            }
          }
        }

        if (plan.namePattern) {
          const c = fullNameCond(users.firstName, users.lastName, plan.name);
          if (c) conds.push(c);
        }
        if (plan.codePattern) {
          conds.push(likeCond(normCol(students.studentCode), plan.codePattern));
        }
        if (plan.nationalIdPattern) {
          const nidBlind = usersNcSearchBlind(plan.nationalId);
          conds.push(nidBlind
            ? eq(users.nationalCodeBlindIndex, nidBlind)
            : sql`1 = 0`);
        }

        const qParts: SQL[] = [];
        const qName = fullNameCond(users.firstName, users.lastName, plan.q);
        if (qName) qParts.push(qName);
        if (plan.qCodePattern) qParts.push(likeCond(normCol(students.studentCode), plan.qCodePattern));
        if (plan.qNationalIdPattern) {
          const qBlind = usersNcSearchBlind(plan.q);
          if (qBlind) qParts.push(eq(users.nationalCodeBlindIndex, qBlind));
        }
        if (qParts.length) conds.push(qParts.length === 1 ? qParts[0] : or(...qParts)!);

        if (plan.facultyId !== null) conds.push(eq(majors.facultyId, plan.facultyId));
        if (plan.majorId !== null) conds.push(eq(students.majorId, plan.majorId));
        if (plan.degreeId !== null) conds.push(eq(students.degreeLevelId, plan.degreeId));
        if (plan.status !== 'ALL') conds.push(eq(students.status, plan.status));

        const rows = await db
          .select({
            id: students.id,
            studentCode: students.studentCode,
            firstName: users.firstName,
            lastName: users.lastName,
            nationalCodeEnc: users.nationalCodeEnc,
            entryYear: students.entryYear,
            status: students.status,
            majorName: majors.name,
            facultyName: faculties.name,
            degreeTitle: degree_level_configs.title,
          })
          .from(students)
          .innerJoin(users, eq(users.id, students.userId))
          .leftJoin(majors, eq(majors.id, students.majorId))
          .leftJoin(faculties, eq(faculties.id, majors.facultyId))
          .leftJoin(degree_level_configs, eq(degree_level_configs.id, students.degreeLevelId))
          .where(and(...conds))
          .orderBy(desc(students.id))
          .limit(plan.limit + 1)
          .offset(plan.offset);

        hasMore = rows.length > plan.limit;
        studentRows = rows.slice(0, plan.limit).map(r => ({
          id: r.id,
          studentCode: r.studentCode,
          fullName: `${r.firstName || ''} ${r.lastName || ''}`.trim() || '—',
          nationalCodeMasked: maskNationalCode(decryptPii(r.nationalCodeEnc)),
          majorName: r.majorName,
          facultyName: r.facultyName,
          degreeTitle: r.degreeTitle,
          entryYear: r.entryYear,
          status: r.status,
        }));
      } else if (plan.entity === 'course') {
        const conds: SQL[] = [universityEq(courses.universityId, uniId) as SQL];

        if (user.roles.includes('EDU_EXPERT')) {
          if (expertScopeLoadFailed) {
            conds.push(sql`1 = 0`);
          } else {
            const sc = await courseExpertCond(expertFilters, uniId);
            if (sc) conds.push(sc);
          }
        }

        if (plan.namePattern) conds.push(likeCond(normCol(courses.title), plan.namePattern));
        if (plan.codePattern) conds.push(likeCond(normCol(courses.code), plan.codePattern));

        const qParts: SQL[] = [];
        if (plan.qNamePattern) qParts.push(likeCond(normCol(courses.title), plan.qNamePattern));
        if (plan.qCodePattern) qParts.push(likeCond(normCol(courses.code), plan.qCodePattern));
        if (qParts.length) conds.push(qParts.length === 1 ? qParts[0] : or(...qParts)!);

        if (plan.facultyId !== null) conds.push(eq(departments.facultyId, plan.facultyId));
        if (plan.degreeId !== null) conds.push(eq(courses.degreeLevelId, plan.degreeId));
        if (plan.status === 'ACTIVE') conds.push(sql`COALESCE(${courses.courseIsActive}, 1) = 1`);
        if (plan.status === 'INACTIVE') conds.push(sql`COALESCE(${courses.courseIsActive}, 1) = 0`);
        if (plan.termId !== null) {
          const termId = plan.termId;
          conds.push(
            exists(
              db
                .select({ one: sql`1` })
                .from(course_offerings)
                .where(and(
                  eq(course_offerings.courseId, courses.id),
                  eq(course_offerings.termId, termId),
                  eq(course_offerings.universityId, uniId),
                )),
            ),
          );
        }

        const rows = await db
          .select({
            id: courses.id,
            code: courses.code,
            title: courses.title,
            units: courses.units,
            isActive: courses.courseIsActive,
            degreeTitle: degree_level_configs.title,
            facultyName: faculties.name,
            departmentName: departments.name,
          })
          .from(courses)
          .leftJoin(departments, eq(departments.id, courses.departmentId))
          .leftJoin(faculties, eq(faculties.id, departments.facultyId))
          .leftJoin(degree_level_configs, eq(degree_level_configs.id, courses.degreeLevelId))
          .where(and(...conds))
          .orderBy(desc(courses.id))
          .limit(plan.limit + 1)
          .offset(plan.offset);

        hasMore = rows.length > plan.limit;
        courseRows = rows.slice(0, plan.limit).map(r => ({
          id: r.id,
          code: r.code,
          title: r.title,
          degreeTitle: r.degreeTitle,
          facultyName: r.facultyName,
          departmentName: r.departmentName,
          units: r.units,
          isActive: r.isActive,
        }));
      } else {
        const conds: SQL[] = [universityEq(staff.universityId, uniId) as SQL];

        if (user.roles.includes('EDU_EXPERT')) {
          if (expertScopeLoadFailed) {
            conds.push(sql`1 = 0`);
          } else {
            const sc = await staffExpertCond(expertFilters, uniId);
            if (sc) conds.push(sc);
          }
        }

        if (plan.namePattern) {
          const c = fullNameCond(users.firstName, users.lastName, plan.name);
          if (c) conds.push(c);
        }
        if (plan.codePattern) {
          conds.push(or(
            likeCond(normCol(staff.staffCode), plan.codePattern),
            likeCond(normCol(staff.personnelNo), plan.codePattern),
          )!);
        }
        if (plan.nationalIdPattern) {
          const nidBlind = usersNcSearchBlind(plan.nationalId);
          conds.push(nidBlind
            ? eq(users.nationalCodeBlindIndex, nidBlind)
            : sql`1 = 0`);
        }

        const qParts: SQL[] = [];
        const qName = fullNameCond(users.firstName, users.lastName, plan.q);
        if (qName) qParts.push(qName);
        if (plan.qCodePattern) {
          qParts.push(likeCond(normCol(staff.staffCode), plan.qCodePattern));
          qParts.push(likeCond(normCol(staff.personnelNo), plan.qCodePattern));
        }
        if (plan.qNationalIdPattern) {
          const qBlind = usersNcSearchBlind(plan.q);
          if (qBlind) qParts.push(eq(users.nationalCodeBlindIndex, qBlind));
        }
        if (qParts.length) conds.push(qParts.length === 1 ? qParts[0] : or(...qParts)!);

        if (plan.facultyId !== null) {
          conds.push(or(
            eq(staff.facultyId, plan.facultyId),
            eq(departments.facultyId, plan.facultyId),
          )!);
        }
        if (plan.status === 'ACTIVE') conds.push(sql`COALESCE(${staff.isActive}, 1) = 1`);
        if (plan.status === 'INACTIVE') conds.push(sql`COALESCE(${staff.isActive}, 1) = 0`);

        const rows = await db
          .select({
            id: staff.id,
            staffCode: staff.staffCode,
            personnelNo: staff.personnelNo,
            firstName: users.firstName,
            lastName: users.lastName,
            nationalCodeEnc: users.nationalCodeEnc,
            academicRank: staff.academicRank,
            degree: staff.degree,
            fieldMain: staff.fieldMain,
            isActive: staff.isActive,
            facultyName: faculties.name,
            departmentName: departments.name,
          })
          .from(staff)
          .innerJoin(users, eq(users.id, staff.userId))
          .leftJoin(departments, eq(departments.id, staff.departmentId))
          .leftJoin(faculties, eq(faculties.id, staff.facultyId))
          .where(and(...conds))
          .orderBy(desc(staff.id))
          .limit(plan.limit + 1)
          .offset(plan.offset);

        hasMore = rows.length > plan.limit;
        professorRows = rows.slice(0, plan.limit).map(r => ({
          id: r.id,
          staffCode: r.staffCode,
          personnelNo: r.personnelNo,
          fullName: `${r.firstName || ''} ${r.lastName || ''}`.trim() || '—',
          nationalCodeMasked: maskNationalCode(decryptPii(r.nationalCodeEnc)),
          academicRank: r.academicRank,
          degree: r.degree,
          fieldMain: r.fieldMain,
          facultyName: r.facultyName,
          departmentName: r.departmentName,
          isActive: r.isActive,
        }));
      }
    } catch {
      queryError = true;
      studentRows = [];
      courseRows = [];
      professorRows = [];
      hasMore = false;
    }
  }

  const statusOptions = statusOptionsFor(plan.entity);

  const hrefWith = (overrides: Record<string, string | number | null | undefined>): string => {
    const entity = normalizeSearchEntity(overrides.entity ?? plan.entity);
    const status = normalizeSearchStatus(entity, overrides.status ?? plan.status);
    const params: Record<string, string | number | null | undefined> = {
      entity,
      q: plan.q,
      name: plan.name,
      code: plan.code,
      faculty: plan.facultyId,
      major: entity === 'student' ? plan.majorId : null,
      degree: entity === 'student' || entity === 'course' ? plan.degreeId : null,
      status: status === 'ALL' ? undefined : status,
      term: entity === 'course' ? plan.termId : null,
      page: 1,
      ...overrides,
    };
    if (entity === 'course') {
      params.major = null;
      params.term = overrides.term ?? plan.termId;
    } else if (entity === 'professor') {
      params.major = null;
      params.degree = null;
      params.term = null;
    } else {
      params.term = null;
    }
    if (overrides.entity !== undefined) {
      const ovStatus = normalizeSearchStatus(entity, overrides.status ?? 'ALL');
      params.status = ovStatus === 'ALL' ? undefined : ovStatus;
    }
    const qs = buildQueryString(params);
    return qs ? `/admin/search?${qs}` : '/admin/search';
  };

  const pageHref = (page: number) => {
    const qs = buildQueryString({
      entity: plan.entity,
      q: plan.q,
      name: plan.name,
      code: plan.code,
      faculty: plan.facultyId,
      major: plan.majorId,
      degree: plan.degreeId,
      status: plan.status === 'ALL' ? undefined : plan.status,
      term: plan.termId,
      page,
    });
    return qs ? `/admin/search?${qs}` : '/admin/search';
  };

  const totalShown = studentRows.length + courseRows.length + professorRows.length;
  const activeNid = nidFromCookie.length > 0;
  const summaryChips = [
    plan.q ? `عبارت: ${plan.q}` : null,
    plan.name ? `نام: ${plan.name}` : null,
    plan.code ? `کد: ${plan.code}` : null,
    activeNid ? `کد ملی: ${maskNationalCode(nidFromCookie)}` : null,
    plan.facultyId ? `دانشکده: ${facultyOptions.find(f => f.id === plan.facultyId)?.name ?? '—'}` : null,
    plan.majorId ? `رشته: ${majorOptions.find(m => m.id === plan.majorId)?.name ?? '—'}` : null,
    plan.degreeId ? `مقطع: ${degreeOptions.find(d => d.id === plan.degreeId)?.title ?? '—'}` : null,
    plan.termId ? `نیمسال: ${termOptions.find(t => t.id === plan.termId)?.title ?? '—'}` : null,
    plan.status !== 'ALL'
      ? `وضعیت: ${statusOptions.find(o => o.value === plan.status)?.label ?? plan.status}`
      : null,
  ].filter((c): c is string => Boolean(c));

  const selectCls =
    'w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-200 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100';
  const inputCls = selectCls;
  const labelCls = 'mb-1 block text-2xs font-bold text-slate-600 dark:text-slate-300';

  return (
    <div dir="rtl" className="space-y-4">
      <SubHeader
        titleLevel={1}
        printHidden={false}
        title={<><span aria-hidden>🔎</span> جستجوی پیشرفتهٔ یکپارچه</>}
        subtitle={<>جستجوی ترکیبی در دانشجویان، دروس و استادان — محدود به دانشگاه فعال «{uni.title}».</>}
        meta={<span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-2xs font-bold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">{uni.title}</span>}
        controls={(
          <nav aria-label="نوع موجودیت" className="flex flex-wrap gap-1.5">
            {ADVANCED_SEARCH_ENTITIES.map((entity: AdvancedSearchEntity) => {
              const active = plan.entity === entity;
              return (
                <Link
                  key={entity}
                  href={hrefWith({ entity })}
                  prefetch={false}
                  aria-current={active ? 'page' : undefined}
                  className={`inline-flex min-h-[44px] items-center rounded-lg px-3 py-1.5 text-xs font-bold transition-colors ${
                    active
                      ? 'bg-indigo-700 text-white shadow-sm'
                      : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700'
                  }`}
                >
                  {ENTITY_LABELS[entity]}
                </Link>
              );
            })}
          </nav>
        )}
      />

      <div className="card space-y-3 p-4">
        <form action="/admin/search" method="get" className="space-y-3">
          <input type="hidden" name="entity" value={plan.entity} />
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            <div className="sm:col-span-2">
              <label htmlFor="adv-q" className={labelCls}>عبارت جستجو (نام، کد، شناسه)</label>
              <input
                id="adv-q"
                name="q"
                defaultValue={plan.q}
                maxLength={MAX_QUERY_LENGTH}
                placeholder="مثلاً نام و نام خانوادگی یا کد دانشجویی/درس/پرسنلی…"
                className={inputCls}
              />
            </div>
            <div>
              <label htmlFor="adv-name" className={labelCls}>نام / نام خانوادگی</label>
              <input id="adv-name" name="name" defaultValue={plan.name} maxLength={100} className={inputCls} />
            </div>
            <div>
              <label htmlFor="adv-code" className={labelCls}>
                {plan.entity === 'course' ? 'کد درس' : plan.entity === 'student' ? 'شمارهٔ دانشجویی' : 'کد استادی / پرسنلی'}
              </label>
              <input id="adv-code" name="code" defaultValue={plan.code} maxLength={30} className={inputCls} />
            </div>

            <div>
              <label htmlFor="adv-faculty" className={labelCls}>دانشکده</label>
              <select id="adv-faculty" name="faculty" defaultValue={plan.facultyId ?? ''} className={selectCls}>
                <option value="">همه</option>
                {facultyOptions.map(f => (
                  <option key={f.id} value={f.id}>{f.name}</option>
                ))}
              </select>
            </div>

            {plan.entity === 'student' && (
              <div>
                <label htmlFor="adv-major" className={labelCls}>رشته</label>
                <select id="adv-major" name="major" defaultValue={plan.majorId ?? ''} className={selectCls}>
                  <option value="">همه</option>
                  {majorOptions.map(m => (
                    <option key={m.id} value={m.id}>{m.name}</option>
                  ))}
                </select>
              </div>
            )}

            {(plan.entity === 'student' || plan.entity === 'course') && (
              <div>
                <label htmlFor="adv-degree" className={labelCls}>مقطع</label>
                <select id="adv-degree" name="degree" defaultValue={plan.degreeId ?? ''} className={selectCls}>
                  <option value="">همه</option>
                  {degreeOptions.map(d => (
                    <option key={d.id} value={d.id}>{d.title}</option>
                  ))}
                </select>
              </div>
            )}

            {plan.entity === 'course' && (
              <div>
                <label htmlFor="adv-term" className={labelCls}>نیمسال ارائه</label>
                <select id="adv-term" name="term" defaultValue={plan.termId ?? ''} className={selectCls}>
                  <option value="">همه</option>
                  {termOptions.map(t => (
                    <option key={t.id} value={t.id}>{t.title}</option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label htmlFor="adv-status" className={labelCls}>وضعیت</label>
              <select id="adv-status" name="status" defaultValue={plan.status} className={selectCls}>
                <option value="ALL">همه</option>
                {statusOptions.map(o => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button type="submit" className="btn-primary !py-1.5 text-xs">جستجو</button>
            <Link
              href={`/admin/search?entity=${plan.entity}`}
              prefetch={false}
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              پاک کردن فیلترها
            </Link>
            {summaryChips.length > 0 && (
              <span className="text-2xs text-slate-500 dark:text-slate-400">
                فیلترهای فعال: {summaryChips.join(' · ')}
              </span>
            )}
          </div>
        </form>

        <div className="border-t border-slate-100 pt-3 dark:border-slate-800">
          <form action={setNationalIdFilterAction} className="flex flex-wrap items-end gap-2">
            <div className="min-w-[190px] flex-1 sm:max-w-xs">
              <label htmlFor="adv-nid" className={labelCls}>کد ملی (فیلتر محرمانه)</label>
              <input
                id="adv-nid"
                name="nationalId"
                type="password"
                inputMode="numeric"
                autoComplete="off"
                maxLength={10}
                placeholder={activeNid ? 'برای تغییر، کد ملی تازه را وارد کنید' : 'کد ملی ۱۰ رقمی'}
                className={inputCls}
              />
            </div>
            <button type="submit" className="rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-bold text-indigo-800 hover:bg-indigo-100 dark:border-indigo-800 dark:bg-indigo-950/50 dark:text-indigo-200">
              اعمال فیلتر کد ملی
            </button>
            {activeNid && (
              <button
                type="submit"
                name="clear"
                value="1"
                className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700 hover:bg-rose-100 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200"
              >
                حذف فیلتر کد ملی
              </button>
            )}
            <p className="w-full text-2xs leading-5 text-slate-500 dark:text-slate-400">
              کد ملی در نشانی صفحه یا تاریخچهٔ مرورگر قرار نمی‌گیرد؛ فقط تا ۱۵ دقیقه در کوکی محرمانهٔ نشست می‌ماند و در نتایج به‌صورت پوشانده‌شده نمایش داده می‌شود.
            </p>
          </form>
        </div>
      </div>

      {invalidScopeFilter && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-bold text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          یکی از فیلترهای انتخاب‌شده در دامنهٔ این دانشگاه معتبر نیست؛ نتیجه‌ای نمایش داده نمی‌شود.
        </div>
      )}
      {queryError && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-bold text-rose-800 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200">
          خطا در اجرای جستجو. لطفاً دوباره تلاش کنید یا فیلترها را ساده‌تر کنید.
        </div>
      )}

      {!invalidScopeFilter && !queryError && (
        <section className="card !p-0">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3 dark:border-slate-800">
            <h2 className="text-sm font-black text-slate-800 dark:text-slate-100">
              نتایج {ENTITY_LABELS[plan.entity]}
            </h2>
            <span className="ui-chip">
              {hasMore
                ? `نمایش ${totalShown.toLocaleString('fa-IR')} نتیجه (نتایج بیشتری موجود است)`
                : `${totalShown.toLocaleString('fa-IR')} نتیجه`}
            </span>
          </div>

          {totalShown === 0 ? (
            <p className="px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
              نتیجه‌ای با این فیلترها یافت نشد.
            </p>
          ) : plan.entity === 'student' ? (
            <div className="overflow-x-auto">
              <table className="dt-head w-full min-w-[760px] text-xs">
                <caption className="sr-only">نتایج جست‌وجوی دانشجویان</caption>
                <thead className="bg-slate-50 text-2xs text-slate-600 dark:bg-slate-800/60 dark:text-slate-300">
                  <tr>
                    <th scope="col" className="px-3 py-2 text-start font-bold">نام و نام خانوادگی</th>
                    <th scope="col" className="px-3 py-2 text-start font-bold">شمارهٔ دانشجویی</th>
                    <th scope="col" className="px-3 py-2 text-start font-bold">کد ملی</th>
                    <th scope="col" className="px-3 py-2 text-start font-bold">مقطع</th>
                    <th scope="col" className="px-3 py-2 text-start font-bold">رشته</th>
                    <th scope="col" className="px-3 py-2 text-start font-bold">دانشکده</th>
                    <th scope="col" className="px-3 py-2 text-start font-bold">ورودی</th>
                    <th scope="col" className="px-3 py-2 text-start font-bold">وضعیت</th>
                  </tr>
                </thead>
                <tbody>
                  {studentRows.map(r => (
                    <tr key={r.id} className="border-t border-slate-100 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/50">
                      <th scope="row" className="px-3 py-2 font-bold text-slate-800 dark:text-slate-100">
                        <Link href={`/admin/students?f_code=${encodeURIComponent(r.studentCode)}`} prefetch={false} className="text-indigo-700 hover:underline dark:text-indigo-300">
                          {r.fullName}
                        </Link>
                      </th>
                      <td className="px-3 py-2 font-mono" dir="ltr">{r.studentCode}</td>
                      <td className="px-3 py-2 font-mono" dir="ltr">{r.nationalCodeMasked || '—'}</td>
                      <td className="px-3 py-2">{r.degreeTitle || '—'}</td>
                      <td className="px-3 py-2">{r.majorName || '—'}</td>
                      <td className="px-3 py-2">{r.facultyName || '—'}</td>
                      <td className="px-3 py-2">{r.entryYear.toLocaleString('fa-IR')}</td>
                      <td className="px-3 py-2">{STUDENT_STATUS_FA[r.status] ?? r.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : plan.entity === 'course' ? (
            <div className="overflow-x-auto">
              <table className="dt-head w-full min-w-[720px] text-xs">
                <caption className="sr-only">نتایج جست‌وجوی دروس</caption>
                <thead className="bg-slate-50 text-2xs text-slate-600 dark:bg-slate-800/60 dark:text-slate-300">
                  <tr>
                    <th scope="col" className="px-3 py-2 text-start font-bold">کد درس</th>
                    <th scope="col" className="px-3 py-2 text-start font-bold">عنوان درس</th>
                    <th scope="col" className="px-3 py-2 text-start font-bold">مقطع</th>
                    <th scope="col" className="px-3 py-2 text-start font-bold">دانشکده</th>
                    <th scope="col" className="px-3 py-2 text-start font-bold">گروه آموزشی</th>
                    <th scope="col" className="px-3 py-2 text-start font-bold">واحد</th>
                    <th scope="col" className="px-3 py-2 text-start font-bold">وضعیت</th>
                  </tr>
                </thead>
                <tbody>
                  {courseRows.map(r => (
                    <tr key={r.id} className="border-t border-slate-100 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/50">
                      <th scope="row" className="px-3 py-2 font-mono font-normal" dir="ltr">{r.code}</th>
                      <td className="px-3 py-2 font-bold text-slate-800 dark:text-slate-100">
                        <Link href="/admin/curriculum" prefetch={false} className="text-indigo-700 hover:underline dark:text-indigo-300">
                          {r.title}
                        </Link>
                      </td>
                      <td className="px-3 py-2">{r.degreeTitle || '—'}</td>
                      <td className="px-3 py-2">{r.facultyName || '—'}</td>
                      <td className="px-3 py-2">{r.departmentName || '—'}</td>
                      <td className="px-3 py-2">{r.units ?? '—'}</td>
                      <td className="px-3 py-2">{r.isActive === 0 ? 'غیرفعال' : 'فعال'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="dt-head w-full min-w-[760px] text-xs">
                <caption className="sr-only">نتایج جست‌وجوی استادان</caption>
                <thead className="bg-slate-50 text-2xs text-slate-600 dark:bg-slate-800/60 dark:text-slate-300">
                  <tr>
                    <th scope="col" className="px-3 py-2 text-start font-bold">نام و نام خانوادگی</th>
                    <th scope="col" className="px-3 py-2 text-start font-bold">کد استادی</th>
                    <th scope="col" className="px-3 py-2 text-start font-bold">کد پرسنلی</th>
                    <th scope="col" className="px-3 py-2 text-start font-bold">کد ملی</th>
                    <th scope="col" className="px-3 py-2 text-start font-bold">رتبهٔ علمی</th>
                    <th scope="col" className="px-3 py-2 text-start font-bold">گروه / دانشکده</th>
                    <th scope="col" className="px-3 py-2 text-start font-bold">وضعیت</th>
                  </tr>
                </thead>
                <tbody>
                  {professorRows.map(r => (
                    <tr key={r.id} className="border-t border-slate-100 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/50">
                      <th scope="row" className="px-3 py-2 font-bold text-slate-800 dark:text-slate-100">
                        <Link href="/admin/staff" prefetch={false} className="text-indigo-700 hover:underline dark:text-indigo-300">
                          {r.fullName}
                        </Link>
                      </th>
                      <td className="px-3 py-2 font-mono" dir="ltr">{r.staffCode}</td>
                      <td className="px-3 py-2 font-mono" dir="ltr">{r.personnelNo || '—'}</td>
                      <td className="px-3 py-2 font-mono" dir="ltr">{r.nationalCodeMasked || '—'}</td>
                      <td className="px-3 py-2">{r.academicRank || r.degree || '—'}</td>
                      <td className="px-3 py-2">{[r.departmentName, r.facultyName].filter(Boolean).join(' / ') || '—'}</td>
                      <td className="px-3 py-2">{r.isActive === 0 ? 'غیرفعال' : 'فعال'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {(plan.page > 1 || (hasMore && plan.page < MAX_PAGE)) && (
            <div className="flex items-center justify-between gap-2 border-t border-slate-100 px-4 py-3 text-xs dark:border-slate-800">
              {plan.page > 1 ? (
                <Link
                  href={pageHref(plan.page - 1)}
                  prefetch={false}
                  className="rounded-lg border border-slate-200 px-3 py-1.5 font-bold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  صفحهٔ قبل
                </Link>
              ) : <span />}
              <span className="text-2xs text-slate-500">صفحهٔ {plan.page.toLocaleString('fa-IR')}</span>
              {hasMore && plan.page < MAX_PAGE ? (
                <Link
                  href={pageHref(plan.page + 1)}
                  prefetch={false}
                  className="rounded-lg border border-slate-200 px-3 py-1.5 font-bold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  صفحهٔ بعد
                </Link>
              ) : <span />}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
