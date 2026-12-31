import { and, asc, desc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import type { ReactNode } from 'react';
import { academic_terms, course_offerings, courses, degree_level_configs, educational_regulations, enrollments, majors, online_exam_review_requests, process_definitions, staff, student_requests, students, universities, users } from '@/db/schema';
import { db, withUserRls } from '@/db';
import { getStudentByUser, requireRole } from '@/lib/auth';
import { calculateOfficialGpaBreakdown, getRegulationConfig } from '@/lib/regulations-engine';
import { maskNationalCode, issueTranscriptToken, issuerUserIdOfRequest } from '@/lib/verification';
import { decryptPii } from '@/lib/pii';
import { getPublicBaseUrl, getSetting, getBool } from '@/lib/settings';
import { THESIS_SETTING_KEYS } from '@/lib/thesis/types';
import { qrSvg } from '@/lib/qr';
import VerifyQrBlock from '@/components/VerifyQrBlock';
import { isDemoStudentUser } from '@/lib/demo-accounts';
import { DEMO_STUDENT } from '@/lib/demo-student-data';
import { COURSE_TYPE_FA } from '@/lib/student-labels';
import { sortTermsForTranscript, groupTermsByAcademicYear, EQUIVALENCE_GROUP_YEAR } from '@/lib/scheduling-core';
import PrintTranscriptButton from '@/components/PrintTranscriptButton';
import GradeObjectionPanel, { type ObjectionRequestState } from './GradeObjectionPanel';
import { isSheetReviewWindowOpen, type ReviewWindowInfo } from '@/lib/review-window';
import { listSupervisionTeam } from '@/lib/thesis/team-engine';
import { teamPrintLines } from '@/lib/thesis/supervision-team';
import { formatJalaliDate } from '@/lib/calendar';

const statusFa: Record<string, string> = {
  REGISTERED: 'ثبت قطعی',
  WAITLISTED: 'اتاق انتظار',
  PENDING_COUNCIL: 'در انتظار شورا',
  DROPPED: 'حذف‌شده',
  ABSENT: 'غایب',
  REJECTED: 'مردود',
  ACTIVE: 'مجاز به ادامه تحصیل',
  PROBATION: 'مشروط',
  GRADUATED: 'فارغ‌التحصیل',
};

export type TranscriptSearchParams = { record?: string; view?: string; term?: string };

export default async function TranscriptView({
  searchParams,
  forceView,
}: {
  searchParams: TranscriptSearchParams | Promise<TranscriptSearchParams>;
  /** مسیر /student/transcript/term همیشه نمای «کارنامهٔ نیمسال» را نشان می‌دهد. */
  forceView?: 'term';
}) {
  const user = await requireRole(['STUDENT']);
  const picked = await getStudentByUser(user.id);
  if (!picked) return <p className="card p-6 text-center text-slate-500">پروندهٔ دانشجویی یافت نشد.</p>;

  // ── دانش‌آموختهٔ چندمقطعی: یک کاربر می‌تواند چند پرونده داشته باشد
  //    (کاردانی + کارشناسی + ارشد). کارنامهٔ هر مقطع باید جدا و درست بیاید،
  //    و QR هر کارنامه هم همان پرونده را در خود نهفته دارد.
  const myRecords = await withUserRls(user.id, (tx) =>
    tx.select({
      id: students.id,
      studentCode: students.studentCode,
      status: students.status,
      degreeTitle: degree_level_configs.title,
      entryYear: students.entryYear,
    })
      .from(students)
      .leftJoin(degree_level_configs, eq(degree_level_configs.id, students.degreeLevelId))
      .where(eq(students.userId, user.id))
      .orderBy(desc(students.entryYear), desc(students.id)),
  );

  const sp = await searchParams;
  const wantedRecordId = Number(sp?.record ?? 0) || 0;
  let active = picked;
  if (wantedRecordId && wantedRecordId !== picked.id && myRecords.some(r => r.id === wantedRecordId)) {
    const [alt] = await withUserRls(user.id, (tx) =>
      tx.select()
        .from(students)
        .where(and(eq(students.id, wantedRecordId), eq(students.userId, user.id)))
        .limit(1),
    );
    if (alt) active = alt;
  }
  const me = active;

  const [major] = me.majorId ? await db.select().from(majors).where(eq(majors.id, me.majorId)).limit(1) : [null];
  const [level] = me.degreeLevelId ? await db.select().from(degree_level_configs).where(eq(degree_level_configs.id, me.degreeLevelId)).limit(1) : [null];
  const [uniRow] = me.universityId ? await db.select({ title: universities.title, logoUrl: universities.logoUrl }).from(universities).where(eq(universities.id, me.universityId)).limit(1) : [null];
  const universityLogo = uniRow?.logoUrl || (await getSetting('UNIVERSITY_LOGO').catch(() => '')) || null;
  // نام دانشگاه از رکورد دانشگاه و سپس تنظیمات سراسری — هیچ نامی هاردکد نیست
  const universityTitle = uniRow?.title || (await getSetting('UNIVERSITY_NAME').catch(() => '')) || null;
  const [identity] = await withUserRls(user.id, (tx) =>
    tx.select({ nationalCodeEnc: users.nationalCodeEnc }).from(users).where(eq(users.id, user.id)).limit(1),
  );

  /* ── تیمِ راهنمایی (دانشجوی تحصیلات تکمیلی) ───────────────────────────
     منبعِ حقیقت: عضوهایِ فعالِ پروندهٔ راهنمایی (`thesis_supervision_members`)
     — راهنمای اول، راهنمای دوم و مشاوران با درصدِ مشارکت. روی کارنامهٔ
     رسمی چاپ می‌شود (سندِ استنادی) و همان تیم، مبنایِ تقسیمِ حق‌الزحمه است. */
  const supervisionTeam = await listSupervisionTeam({ studentId: me.id });
  const allTeamLines = teamPrintLines(supervisionTeam);
  /* پیش‌فرض: فقط «استاد راهنمای اول» چاپ می‌شود؛ چاپِ راهنمای دوم/مشاوران
     اختیاری است و از تنظیمات (THESIS_TRANSCRIPT_PRINT_TEAM) کنترل می‌شود. */
  const printFullTeam = await getBool(THESIS_SETTING_KEYS.transcriptTeamPrint).catch(() => false);
  const supervisorLines = printFullTeam
    ? allTeamLines
    : allTeamLines.filter((l) => l.role === 'SUPERVISOR');

  const demo = await isDemoStudentUser(user.id);

  const regRows = me.degreeLevelId
    ? await db.select().from(educational_regulations).where(eq(educational_regulations.degreeLevelId, me.degreeLevelId))
    : [];
  const assignedReg = regRows.find(r => r.id === me.regulationId) ?? null;
  const inWindow = (r: typeof assignedReg) =>
    !!r && r.effectiveFromYear <= me.entryYear && (r.effectiveToYear == null || r.effectiveToYear >= me.entryYear);
  const reg =
    (inWindow(assignedReg) ? assignedReg : null) ??
    regRows.filter(inWindow).sort((a, b) => b.effectiveFromYear - a.effectiveFromYear)[0] ??
    assignedReg;

  const regCfg = await getRegulationConfig(me.regulationId, me.degreeLevelId);
  const regPolicy = regCfg.grading_and_gpa?.failed_course_gpa_policy === 'KEEP_ALWAYS'
    ? 'نگهداری همیشه نمرهٔ ردی در معدل کل'
    : 'حذف نمرهٔ مردودی از معدل کل پس از قبولی مجدد';

  const studyTypeRaw = (me.studyType || me.tuitionType || '').trim();
  const studyTypeFa = studyTypeRaw ? COURSE_TYPE_FA[studyTypeRaw] ?? studyTypeRaw : '—';

  const shownNationalCode = demo ? DEMO_STUDENT.nationalCodeFa : maskNationalCode(decryptPii(identity?.nationalCodeEnc));
  const shownLevel = level?.title || (demo ? DEMO_STUDENT.degreeTitle : '—');
  const shownMajor = major?.name || (demo ? DEMO_STUDENT.majorName : '—');
  const shownEntryYear = me.entryYear || (demo ? DEMO_STUDENT.entryYearFa : '—');
  const shownStudyType = demo ? DEMO_STUDENT.studyTypeFa : studyTypeFa;
  const shownRegulation = reg?.title
    || regCfg.grading_and_gpa?.regulationLabel
    || (demo ? DEMO_STUDENT.regulationTitle : 'آیین‌نامهٔ آموزشی دورهٔ تحصیلی');

  // خواندن کلیه سوابق دروس دانشجو از تمام ترم‌ها از مسیر امن RLS
  const allRows = await withUserRls(user.id, tx =>
    tx
      .select({
        id: enrollments.id,
        code: courses.code,
        title: courses.title,
        units: courses.units,
        practicalUnits: courses.practicalUnits,
        courseType: courses.courseType,
        gradingType: courses.gradingType,
        affectsGpa: courses.affectsGpa,
        courseMinMark: courses.minPassedMark,
        status: enrollments.status,
        samaCode: enrollments.samaGradeStatusCode,
        emergencyWithdrawal: enrollments.emergencyWithdrawal,
        grade: enrollments.gradeValue,
        gradeStatus: enrollments.gradeStatus,
        ev: enrollments.hasEvaluated,
        offeringId: enrollments.offeringId,
        termId: course_offerings.termId,
        termTitle: academic_terms.title,
        termCode: academic_terms.termCode,
        isCurrent: academic_terms.isCurrent,
      })
      .from(enrollments)
      .innerJoin(course_offerings, eq(course_offerings.id, enrollments.offeringId))
      .innerJoin(courses, eq(courses.id, course_offerings.courseId))
      .innerJoin(academic_terms, eq(academic_terms.id, course_offerings.termId))
      .where(eq(enrollments.studentId, me.id))
      .orderBy(asc(academic_terms.termCode), desc(enrollments.id))
  );

  // ── دو نمای سند: «کارنامهٔ کل دوره» و «کارنامهٔ نیمسال» ──
  // پیش‌تر فقط فیلترِ سراسریِ ترم (کوکیِ هدر) بود؛ دانشجو نمی‌فهمید سندش کل
  // دوره است یا یک نیمسال و دکمهٔ چاپ هم یکی بود. حالا دو سندِ مستقل با آدرس،
  // عنوان و دکمهٔ چاپ جدا:
  //     /student/transcript                    → کارنامهٔ کل تحصیلی
  //     /student/transcript?view=term&term=ID  → کارنامهٔ همان نیمسال
  const view: 'all' | 'term' = forceView === 'term' || sp?.view === 'term' ? 'term' : 'all';
  const wantedTermId = Number(sp?.term ?? 0) || 0;

  type TermBucket = { termId: number; title: string; termCode: string; isCurrent: boolean; rows: typeof allRows };
  const bucketMap = new Map<number, TermBucket>();
  for (const row of allRows) {
    if (!bucketMap.has(row.termId)) {
      bucketMap.set(row.termId, {
        termId: row.termId, title: row.termTitle, termCode: row.termCode,
        isCurrent: !!row.isCurrent, rows: [],
      });
    }
    bucketMap.get(row.termId)!.rows.push(row);
  }
  const allTermsAsc = sortTermsForTranscript([...bucketMap.values()]);
  const currentBucket = allTermsAsc.find(t => t.isCurrent) ?? allTermsAsc[allTermsAsc.length - 1] ?? null;
  const activeBucket = view === 'term'
    ? (allTermsAsc.find(t => t.termId === wantedTermId) ?? currentBucket)
    : null;
  const scopedRows = activeBucket ? allRows.filter(r => r.termId === activeBucket.termId) : allRows;

  // دسته‌بندی دروس بر اساس ترم‌ها
  const termsMap = new Map<number, TermBucket>();
  for (const row of scopedRows) {
    const base = bucketMap.get(row.termId);
    if (!base) continue;
    if (!termsMap.has(row.termId)) termsMap.set(row.termId, { ...base, rows: [] });
    termsMap.get(row.termId)!.rows.push(row);
  }

  const termsList = Array.from(termsMap.values());

  // نرمال‌سازی و مرتب‌سازی ترم‌ها برای کارنامه
  // ۱. معادل‌سازی‌ها اول می‌آیند
  // ۲. بعد ترم‌های تحصیلی بر اساس سال و نیمسال
  const sortedTerms = sortTermsForTranscript(
    termsList.map(t => ({ termId: t.termId, termCode: t.termCode, title: t.title, isCurrent: t.isCurrent, rows: t.rows }))
  );

  const groupedYears = groupTermsByAcademicYear(
    sortedTerms,
    t => t.rows
  );
  const equivalenceGroups = groupedYears.filter(g => g.academicYear === EQUIVALENCE_GROUP_YEAR);
  const academicYears = [
    ...equivalenceGroups,
    ...groupedYears.filter(g => g.academicYear !== EQUIVALENCE_GROUP_YEAR).reverse(),
  ];

  // محاسبه رسمی معدل کل/ترم‌به‌ترم بر اساس موتور آیین‌نامه‌ها (منبع یکتا)
  let officialGpaData = { gpa: 0, totalUnits: 0, passedUnits: 0, excludedCount: 0, policy: 'EXCLUDE_IF_PASSED' as string };
  let officialTermMap = new Map<string, { gpa: number | null; units: number; passedUnits: number; isProbation: boolean }>();
  try {
    const breakdown = await calculateOfficialGpaBreakdown(me.id);
    officialGpaData = {
      gpa: breakdown.gpa,
      totalUnits: breakdown.totalUnits,
      passedUnits: breakdown.passedUnits,
      excludedCount: breakdown.excludedCount,
      policy: breakdown.policy,
    };
    for (const t of breakdown.terms) {
      if (t.termCode) officialTermMap.set(String(t.termCode), { gpa: t.gpa, units: t.units, passedUnits: t.passedUnits, isProbation: t.isProbation });
    }
  } catch (err) {
    console.warn('Error calculating official GPA:', err);
  }

  // محاسبات کل دوره
  let totalEnrolledUnits = 0;
  let totalPassedUnits = officialGpaData.passedUnits;
  let totalGradedUnits = officialGpaData.totalUnits;
  let failedUnits = 0;

  for (const r of allRows) {
    const u = Number(r.units || 0);
    if (r.status === 'REGISTERED' || r.status === 'PENDING_COUNCIL') {
      totalEnrolledUnits += u;
    }
    const isDescriptive = r.gradingType === 'DESCRIPTIVE' || Number(r.grade) === 1 || r.affectsGpa === 0;
    const _cm = r.courseMinMark != null ? Number(r.courseMinMark) : NaN;
    const passMark = Number.isFinite(_cm) && _cm >= 0 && _cm <= 20 ? _cm : 10;
    if (isDescriptive) {
      if (r.grade != null && Number(r.grade) === 0) failedUnits += u;
    } else {
      if (r.grade != null && Number(r.grade) < passMark) failedUnits += u;
    }
  }

  const totalCumulativeGpa = officialGpaData.totalUnits > 0 ? officialGpaData.gpa.toFixed(2) : '—';

  // ── خلاصهٔ همان نیمسال (نمای «کارنامهٔ نیمسال») ──
  // معدل/واحد مؤثر از موتور رسمی آیین‌نامه خوانده می‌شود (نه محاسبهٔ دستی).
  let scopeEnrolledUnits = 0;
  let scopePassedUnits = 0;
  let scopeFailedUnits = 0;
  for (const r of scopedRows) {
    const u = Number(r.units || 0);
    const isDescriptive = r.gradingType === 'DESCRIPTIVE' || Number(r.grade) === 1 || r.affectsGpa === 0;
    const _cm = r.courseMinMark != null ? Number(r.courseMinMark) : NaN;
    const passMark = Number.isFinite(_cm) && _cm >= 0 && _cm <= 20 ? _cm : 10;
    if (r.status === 'REGISTERED' || r.status === 'PENDING_COUNCIL') scopeEnrolledUnits += u;
    if (isDescriptive) {
      if (Number(r.grade) === 1 || (r.grade != null && Number(r.grade) >= passMark)) scopePassedUnits += u;
      if (r.grade != null && Number(r.grade) === 0) scopeFailedUnits += u;
    } else {
      if (r.grade != null && Number(r.grade) >= passMark) scopePassedUnits += u;
      if (r.grade != null && Number(r.grade) < passMark) scopeFailedUnits += u;
    }
  }
  const scopeOfficial = activeBucket ? officialTermMap.get(String(activeBucket.termCode ?? '')) : undefined;
  const scopeGradedUnits = scopeOfficial?.units ?? 0;
  const scopeGpa = scopeOfficial && scopeOfficial.units > 0 && scopeOfficial.gpa != null
    ? scopeOfficial.gpa.toFixed(2)
    : '—';
  const isTermView = view === 'term' && !!activeBucket;
  const docTitle = isTermView ? 'کارنامهٔ نیمسال' : 'کارنامهٔ کل تحصیلی دانشجو';
  const docSubtitle = isTermView
    ? `ریزنمرات نیمسال ${activeBucket!.title}`
    : 'ریزنمرات قطعی دوره‌های آموزشی';
  const todayFa = formatJalaliDate(new Date());

  // ── درخواست‌های «کارنامه معتبر» دانشجو + بلوک رسمیت (فقط پس از تأیید) ──
  const transcriptReqRows = await withUserRls(user.id, (tx) =>
    tx.select({
      id: student_requests.id,
      status: student_requests.status,
      trackingCode: student_requests.trackingCode,
    })
      .from(student_requests)
      .innerJoin(process_definitions, eq(process_definitions.id, student_requests.processId))
      .where(and(eq(process_definitions.code, 'VALID_TRANSCRIPT'), eq(student_requests.studentId, me.id)))
      .orderBy(desc(student_requests.id)),
  );

  const approvedTranscriptReq = transcriptReqRows.find(r => r.status === 'APPROVED') ?? null;
  const pendingTranscriptReq = transcriptReqRows.find(r => r.status !== 'APPROVED' && r.status !== 'REJECTED') ?? null;

  // رمز تایید (QR) فقط وقتی درخواست تأیید شده باشد صادر می‌شود؛ کارنامهٔ خود‌نمایی فاقد اعتبار است.
  let transcriptQr: { url: string; qr: string; expiresAt: string | null } | null = null;
  if (approvedTranscriptReq) {
    try {
      const publicBaseUrl = await getPublicBaseUrl();
      const issuedBy = await issuerUserIdOfRequest(approvedTranscriptReq.id);
      const issued = await issueTranscriptToken(user.id, { id: me.id, code: me.studentCode, universityId: me.universityId }, { issuedByUserId: issuedBy });
      const url = `${publicBaseUrl}/verify-transcript/${encodeURIComponent(issued.token)}`;
      transcriptQr = { url, qr: await qrSvg(url, { errorCorrectionLevel: 'Q', size: 128, margin: 4 }), expiresAt: issued.expiresAt };
    } catch (err) {
      console.warn('transcript qr failed:', err);
    }
  }

  // ── دادهٔ پنل «اعتراض به نمره / بازبینی برگه» (دو مسیر جدا) ──
  // ① اعتراض به نمرهٔ موقت (پیش از نهایی‌شدن) → استاد درس
  // ② درخواست بازبینی برگه (پس از نهایی‌شدن نمرات) → مدیرگروه → مصحح دوم → شورای آموزشی
  const objectionCourseIds = allRows.map(r => r.id);
  const reviewRequestRows = objectionCourseIds.length
    ? await withUserRls(user.id, (tx) =>
        tx.select({
          id: online_exam_review_requests.id,
          enrollmentId: online_exam_review_requests.enrollmentId,
          kind: online_exam_review_requests.kind,
          status: online_exam_review_requests.status,
          reasonText: online_exam_review_requests.reasonText,
          professorReply: online_exam_review_requests.professorReply,
          proposedTotal: online_exam_review_requests.proposedTotal,
          regradeNote: online_exam_review_requests.regradeNote,
          councilDecision: online_exam_review_requests.councilDecision,
          councilNote: online_exam_review_requests.councilNote,
          createdAt: online_exam_review_requests.createdAt,
        })
          .from(online_exam_review_requests)
          .where(and(
            eq(online_exam_review_requests.studentId, me.id),
            inArray(online_exam_review_requests.enrollmentId, objectionCourseIds),
          ))
          .orderBy(desc(online_exam_review_requests.id)),
      )
    : [];
  const objectionExisting: Record<number, { objection?: ObjectionRequestState | null; review?: ObjectionRequestState | null }> = {};
  for (const q of reviewRequestRows) {
    const state: ObjectionRequestState = {
      id: q.id,
      kind: q.kind === 'OBJECTION' ? 'OBJECTION' : 'REVIEW',
      status: q.status,
      reasonText: q.reasonText,
      professorReply: q.professorReply,
      proposedTotal: q.proposedTotal != null ? Number(q.proposedTotal) : null,
      regradeNote: q.regradeNote,
      councilDecision: q.councilDecision,
      councilNote: q.councilNote,
      createdAt: q.createdAt instanceof Date ? q.createdAt.toISOString() : String(q.createdAt),
    };
    const cur = objectionExisting[q.enrollmentId] ?? {};
    if (state.kind === 'OBJECTION' && !cur.objection) cur.objection = state;
    if (state.kind === 'REVIEW' && !cur.review) cur.review = state;
    objectionExisting[q.enrollmentId] = cur;
  }
  // نهایی‌بودن نمره: ردیف ثبت‌نام FINALIZED یا ارائه مهر نهایی خورده
  const offeringIds = Array.from(new Set(allRows.map(r => r.offeringId)));
  const finalizedOfferingRows = offeringIds.length
    ? await withUserRls(user.id, (tx) =>
        tx
          .select({ id: course_offerings.id })
          .from(course_offerings)
          .where(and(inArray(course_offerings.id, offeringIds), isNotNull(course_offerings.gradesFinalizedAt))),
      )
    : [];
  const finalizedOfferingIds = new Set(finalizedOfferingRows.map(r => r.id));
  // ⏳ مهلت نگهداری برگه (آیین‌نامه: یک نیمسال) + پنجرهٔ خاص آموزش، برای هر نیمسال
  const EQUIV_SAMA_CODES = new Set(['3', '16', '17', '32']);
  const reviewWindowByTerm = new Map<number, ReviewWindowInfo | null>();
  for (const b of bucketMap.values()) {
    const w = await isSheetReviewWindowOpen(me.id, b.termId).catch(() => null);
    reviewWindowByTerm.set(b.termId, w);
  }
  const objectionTerms = academicYears
    .flatMap(g => g.terms)
    .map((t) => ({
      termTitle: t.title || `${t.normalized?.displayYear}/${t.normalized?.semester}`,
      termCode: `${t.normalized?.displayYear ?? ''}/${t.normalized?.semester ?? ''}`,
      isCurrent: t.isCurrent,
      rows: t.rows.map((r) => ({
        enrollmentId: r.id,
        code: r.code,
        title: r.title,
        grade: r.grade != null ? Number(r.grade) : null,
        gradeStatus: r.gradeStatus,
        hasGrade: r.grade != null,
        isFinalized: r.gradeStatus === 'FINALIZED' || finalizedOfferingIds.has(r.offeringId),
        // 📎 معادل‌سازی/انتقالی (میهمانی): برگه در دانشگاه میزبان است
        isEquivRow: r.status === 'EQUIV_PASSED' || EQUIV_SAMA_CODES.has(String(r.samaCode ?? '')),
        reviewWindow: (() => {
          const w = reviewWindowByTerm.get(r.termId);
          if (!w) return null;
          return {
            ok: w.ok,
            granted: w.granted,
            grantUntil: w.grantUntil ? w.grantUntil.toISOString() : null,
            windowTerms: w.windowTerms,
          };
        })(),
      })),
    }));

  return (
    <div className="space-y-4">
      {myRecords.length > 1 && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-3 text-xs shadow-sm print:hidden">
          <span className="font-bold text-slate-600">پروندهٔ تحصیلی (مقطع):</span>
          {myRecords.map(r => (
            <a
              key={r.id}
              href={`/student/transcript?record=${r.id}`}
              className={`rounded-lg border px-2.5 py-1 font-bold ${r.id === me.id
                ? 'border-indigo-500 bg-indigo-50 text-indigo-800'
                : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`}
            >
              {r.degreeTitle ?? 'مقطع نامشخص'} · <span className="font-mono" dir="ltr">{r.studentCode}</span>
              {r.status === 'GRADUATED' ? ' — فارغ‌التحصیل' : ''}
            </a>
          ))}
          <span className="text-3xs text-slate-400">هر مقطع کارنامهٔ جداگانه و QR جدا دارد.</span>
        </div>
      )}
      {/* نوار ابزار: انتخاب نمای سند (کل / نیمسال) + چاپ همان نما */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-3 px-4 shadow-sm print:hidden lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0 flex items-start gap-2">
          <span className="text-xl shrink-0" aria-hidden="true">📜</span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-bold text-slate-800">
                کارنامه {isTermView ? 'نیمسال' : 'کل'} — نسخهٔ مشاهده‌ای
              </h2>
              <span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-3xs font-bold text-slate-600">
                {isTermView ? `دامنه: ${activeBucket?.title ?? 'نیمسال انتخابی'}` : 'دامنه: کل دوره'}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              {docSubtitle} — این نسخه <b>فاقد اعتبار اداری (غیرقابل استناد)</b> است
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 lg:justify-end">
          {/* دو سند جدا با دکمهٔ جدا */}
          <div className="flex overflow-hidden rounded-lg border border-slate-300 text-xs font-bold">
            <a
              href={`/student/transcript${wantedRecordId ? `?record=${wantedRecordId}` : ''}`}
              className={view === 'all'
                ? 'inline-flex min-h-[44px] items-center bg-slate-800 px-3 py-1.5 text-white'
                : 'inline-flex min-h-[44px] items-center bg-white px-3 py-1.5 text-slate-600 hover:bg-slate-50'}
            >
              کارنامهٔ کل
            </a>
            <a
              href={`/student/transcript?view=term&term=${activeBucket?.termId ?? ''}${wantedRecordId ? `&record=${wantedRecordId}` : ''}`}
              className={view === 'term'
                ? 'inline-flex min-h-[44px] items-center border-r border-slate-300 bg-slate-800 px-3 py-1.5 text-white'
                : 'inline-flex min-h-[44px] items-center border-r border-slate-300 bg-white px-3 py-1.5 text-slate-600 hover:bg-slate-50'}
            >
              کارنامهٔ نیمسال
            </a>
          </div>
          {isTermView && allTermsAsc.length > 0 && (
            <form method="get" className="flex items-center gap-1">
              <input type="hidden" name="view" value="term" />
              {wantedRecordId ? <input type="hidden" name="record" value={wantedRecordId} /> : null}
              <select
                name="term"
                defaultValue={String(activeBucket?.termId ?? '')}
                className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs font-bold text-slate-700"
              >
                {[...allTermsAsc].reverse().map(t => (
                  <option key={t.termId} value={t.termId}>{t.title}</option>
                ))}
              </select>
              <button type="submit" className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-50">
                نمایش
              </button>
            </form>
          )}
          <PrintTranscriptButton
            orientation="landscape"
            label={isTermView ? 'چاپ کارنامهٔ نیمسال' : 'چاپ کارنامهٔ کل'}
          />
        </div>
      </div>

      {/* راهنمای چاپ — جلوگیری از دامهای رایجِ پنجرهٔ چاپ مرورگر */}
      <details className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 print:hidden">
        <summary className="cursor-pointer font-bold">
          
          <span aria-hidden="true">⚠️</span> چاپ یا ذخیرهٔ PDF درست انجام نمیشود؟ (راهنما)
        </summary>
        <ul className="mt-2 list-inside list-disc space-y-1 leading-6">
          <li>
            در پنجرهٔ چاپ، در بخش «مقصد» حتماً <b>«ذخیره به‌صورت PDF»</b> (Save as PDF) را انتخاب کنید.
            چاپگرِ <b>«Microsoft Print to PDF»</b> اندازهٔ کاغذ را نادیده میگیرد و خروجی
            <b> Letter عمودیِ چرخیده</b> میدهد.
          </li>
          <li>
            اگر مجبور به استفاده از آن چاپگر هستید، اول Paper Size را <b>A4</b> و Orientation را
            <b> Landscape (افقی)</b> بگذارید.
          </li>
          <li>
            ابعاد درست: <b>A4 افقی</b>؛ حاشیهها توسط سامانه تنظیم میشود — آنها را دستی تغییر ندهید.
          </li>
          <li>
            اگر ستونها بریده شدند، مقیاس (Scale) را روی <b>پیش‌فرض / ۱۰۰٪</b> بگذارید.
          </li>
        </ul>
      </details>

      {/* سند رسمی کارنامه (کاغذ رسمی کارنامه دانشگاهی) */}
      <div className="print:overflow-visible print:mx-0 print:px-0">
      <div className="transcript-print-area relative bg-white text-slate-900 border-2 border-slate-800 p-4 sm:p-8 shadow-xl print-area print:shadow-none print:border print:m-0 print:p-4 text-xs font-sans min-w-0 print:min-w-0">
        {!transcriptQr && (
          <div className="tr-watermark" aria-hidden="true">
            <span>غیرقابل استناد</span>
            <span>غیرقابل استناد</span>
            <span>غیرقابل استناد</span>
            <span>غیرقابل استناد</span>
          </div>
        )}
        
        {/* ۱. سربرگ سه‌بخشی رسمی دانشگاه */}
        <div className="border-b-2 border-slate-800 pb-4 mb-4">
          <div className="grid grid-cols-1 gap-3 text-center sm:grid-cols-3 sm:items-center sm:gap-0">
            {/* ستون وسط (نشان و عنوان سند) - اول در موبایل */}
            <div className="order-first flex flex-col items-center justify-center sm:order-none">
              {universityLogo ? (
                <img src={universityLogo} alt={"آرم دانشگاه"} className={"mb-1 h-12 w-12 shrink-0 object-contain"} />
              ) : null}
              <h1 className="text-base font-black tracking-wide text-slate-950 border-b border-slate-800 pb-0.5 px-4">
                {docTitle}
              </h1>
              <p className="text-3xs text-slate-600 mt-0.5">{docSubtitle}</p>
            </div>

            {/* ستون راست */}
            <div className="text-center sm:text-right space-y-1">
              <p className="font-bold text-slate-800">جمهوری اسلامی ایران</p>
              <p className="font-semibold text-slate-700">وزارت علوم، تحقیقات و فناوری</p>
              {universityTitle ? <p className="font-extrabold text-slate-900 text-sm">{universityTitle}</p> : null}
              <p className="text-2xs text-slate-500">معاونت آموزشی و تحصیلات تکمیلی</p>
            </div>

            {/* ستون چپ (اطلاعات سند) */}
            <div className="text-center sm:text-left space-y-1 font-mono text-2xs">
              <p><span className="font-sans text-slate-500">شماره پرونده: </span><b>{me.studentCode}</b></p>
              <p><span className="font-sans text-slate-500">تاریخ صدور: </span><b>{todayFa}</b></p>
              <p><span className="font-sans text-slate-500">صفحه: </span><b>۱ از ۱</b></p>
              <p><span className="font-sans text-slate-500">وضعیت: </span><b className="text-emerald-800 font-sans">{statusFa[me.status] ?? me.status}</b></p>
            </div>
          </div>
        </div>

        {/* ۱.۵ نوار «غیرقابل استناد» — باید در **چاپ** هم دیده شود، نه فقط روی صفحه.
            عمداً «متن + کادر ضخیم» است نه فقط پس‌زمینهٔ رنگی (بسیاری از چاپگر‌ها
            پس‌زمینه را حذف می‌کنند). متنِ نوار همان سیاست سند است: نسخهٔ مشاهده‌ای
            تا تأیید کارشناس، سند استنادی نیست و نسخهٔ معتبر از مسیر درخواست صادر می‌شود. */}
        {transcriptQr ? (
          <div className="tr-verified-band mb-3 flex flex-wrap items-center justify-between gap-2 border-2 border-emerald-700 bg-emerald-50 px-3 py-1.5 text-3xs font-black text-emerald-950">
            <span><span aria-hidden="true">✅</span> این کارنامه <u>معتبر</u> است — درخواست شما تأیید شده و رمز تایید (QR) دارد.</span>
            <span className="shrink-0 font-mono text-xs text-emerald-900">نسخهٔ استنادی — با QR</span>
          </div>
        ) : (
          <div className="tr-unverified-band mb-3 flex flex-wrap items-center justify-between gap-2 border-2 border-amber-700 bg-amber-50 px-3 py-1.5 text-3xs font-black text-amber-950">
            <span><span aria-hidden="true">⚠️</span> این کارنامه تا تأیید کارشناس امور آموزشی <u>غیرقابل استناد</u> است.</span>
            <span className="shrink-0 font-mono text-xs text-amber-900">نسخهٔ مشاهده‌ای — بدون رمز تایید</span>
          </div>
        )}

        {/* ۲. جدول مشخصات هویتی، آموزشی و آیین‌نامه اجرایی */}
        <div className="border border-slate-800 mb-5 overflow-hidden">
          <div className="bg-slate-100 px-3 py-1 font-bold text-slate-900 border-b border-slate-800 text-2xs">
            مشخصات فردی، تحصیلی و آیین‌نامه ملاک عمل
          </div>
          <div className="mc-desktop overflow-x-auto">
          <table className="w-full min-w-[560px] text-right text-2xs border-collapse rt">
            <caption className="sr-only">مشخصات فردی و تحصیلی دانشجو</caption>
            <tbody>
              <tr className="border-b border-slate-300">
                <td className="p-1.5 bg-slate-50 font-medium text-slate-600 w-1/6 border-l border-slate-300">نام و نام خانوادگی:</td>
                <td className="p-1.5 font-bold text-slate-900 w-2/6 border-l border-slate-300">{user.name}</td>
                <td className="p-1.5 bg-slate-50 font-medium text-slate-600 w-1/6 border-l border-slate-300">شماره دانشجویی:</td>
                <td className="p-1.5 font-bold font-mono text-slate-900 w-2/6" dir="ltr">{me.studentCode}</td>
              </tr>
              <tr className="border-b border-slate-300">
                <td className="p-1.5 bg-slate-50 font-medium text-slate-600 border-l border-slate-300">کد ملی:</td>
                <td className="p-1.5 font-mono text-slate-900 border-l border-slate-300" dir="ltr">{shownNationalCode}</td>
                <td className="p-1.5 bg-slate-50 font-medium text-slate-600 border-l border-slate-300">مقطع تحصیلی:</td>
                <td className="p-1.5 font-semibold text-slate-900">{shownLevel}</td>
              </tr>
              <tr className="border-b border-slate-300">
                <td className="p-1.5 bg-slate-50 font-medium text-slate-600 border-l border-slate-300">رشته تحصیلی:</td>
                <td className="p-1.5 font-bold text-slate-900 border-l border-slate-300">{shownMajor}</td>
                <td className="p-1.5 bg-slate-50 font-medium text-slate-600 border-l border-slate-300">سال ورود / نوع دوره:</td>
                <td className="p-1.5 font-semibold text-slate-900">{shownEntryYear} / {shownStudyType}</td>
              </tr>
              <tr className="border-b border-slate-300">
                <td className="p-1.5 bg-slate-50 font-medium text-slate-600 border-l border-slate-300">آیین‌نامه ملاک عمل:</td>
                <td colSpan={3} className="p-1.5 font-semibold text-slate-900">
                  <span className="text-indigo-950 font-bold">{shownRegulation}</span>
                  <span className="text-slate-500 text-3xs mr-2">({regPolicy})</span>
                </td>
              </tr>
              {/* استاد راهنما — فقط برای دانشجوی تحصیلات تکمیلی که راهنما دارد.
                  پیش‌فرض فقط «راهنمای اول»؛ چاپِ راهنمای دوم/مشاوران از تنظیمات. */}
              {supervisorLines.length > 0 && (
                <tr>
                  <td className="p-1.5 bg-slate-50 font-medium text-slate-600 border-l border-slate-300">
                    استاد راهنما{supervisorLines.length > 1 ? ' و همکاران' : ''}:
                  </td>
                  <td colSpan={3} className="p-1.5 font-bold text-slate-900">
                    {supervisorLines.map((l) => (
                      <span key={l.role} className="inline-block ml-3">
                        <span className="font-medium text-slate-600">{l.label}: </span>
                        {l.name}
                      </span>
                    ))}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          </div>
          {/* نمای کارتیِ موبایل — همان داده‌های جدول بالا با برچسبِ هر فیلد؛
              جدولِ رسمی برای دسکتاپ و چاپ دست‌نخورده می‌ماند. */}
          <div className="mc-list" aria-label="مشخصات فردی، تحصیلی و آیین‌نامه ملاک عمل">
            <div className="mc-card">
              <div className="mc-card__body">
                <div className="mc-field">
                  <span className="mc-field__label">نام و نام خانوادگی</span>
                  <span className="mc-field__value font-bold">{user.name}</span>
                </div>
                <div className="mc-field">
                  <span className="mc-field__label">شماره دانشجویی</span>
                  <span className="mc-field__value font-mono" dir="ltr">{me.studentCode}</span>
                </div>
                <div className="mc-field">
                  <span className="mc-field__label">کد ملی</span>
                  <span className="mc-field__value font-mono" dir="ltr">{shownNationalCode}</span>
                </div>
                <div className="mc-field">
                  <span className="mc-field__label">مقطع تحصیلی</span>
                  <span className="mc-field__value">{shownLevel}</span>
                </div>
                <div className="mc-field">
                  <span className="mc-field__label">رشته تحصیلی</span>
                  <span className="mc-field__value">{shownMajor}</span>
                </div>
                <div className="mc-field">
                  <span className="mc-field__label">سال ورود / نوع دوره</span>
                  <span className="mc-field__value">{shownEntryYear} / {shownStudyType}</span>
                </div>
                <div className="mc-field">
                  <span className="mc-field__label">آیین‌نامه ملاک عمل</span>
                  <span className="mc-field__value">
                    <span className="font-bold text-indigo-950">{shownRegulation}</span>
                    <span className="mr-2 text-3xs text-slate-500">({regPolicy})</span>
                  </span>
                </div>
                {supervisorLines.length > 0 && (
                  <div className="mc-field">
                    <span className="mc-field__label">استاد راهنما{supervisorLines.length > 1 ? ' و همکاران' : ''}</span>
                    <span className="mc-field__value">
                      {supervisorLines.map((l) => (
                        <span key={l.role} className="block">
                          <span className="font-medium text-slate-500">{l.label}: </span>
                          {l.name}
                        </span>
                      ))}
                    </span>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* ۳. ریزنمرات به تفکیک سال‌های تحصیلی و نیمسال‌ها */}
        {academicYears.length === 0 && (
          <div className="col-span-full p-8 text-center text-slate-400 border border-dashed border-slate-300">
            {isTermView
              ? `برای نیمسال «${activeBucket!.title}» درسی در کارنامه ثبت نشده است.`
              : 'هنوز درسی در پرونده کارنامه ثبت نشده است.'}
          </div>
        )}

        {academicYears.map(yearGroup => (
          <div key={yearGroup.academicYear} className="col-span-full space-y-3">
            {/* هدر سال تحصیلی — بلوک معادل‌سازی اول کارنامه با عنوان خودش */}
            <div className="card px-4 py-2.5 font-extrabold text-sm">
              {yearGroup.academicYear === EQUIVALENCE_GROUP_YEAR ? (
                <span>{yearGroup.displayYear}</span>
              ) : (
                <span>
                  سال تحصیلی{' '}
                  <bdi dir="ltr" style={{ unicodeBidi: 'isolate' }} className="font-mono">
                    {yearGroup.displayYear}
                  </bdi>
                </span>
              )}
            </div>
            
            {/* ترم‌های این سال */}
            <div className="grid grid-cols-1 md:grid-cols-[repeat(2,minmax(0,1fr))] 2xl:grid-cols-[repeat(3,minmax(0,1fr))] gap-4">
              {yearGroup.terms.map((termItem, idx) => {
                let termUnits = 0;
                let termPassed = 0;

                for (const r of termItem.rows) {
                  const u = Number(r.units || 0);
                  termUnits += u;

                  const isDescriptive = r.gradingType === 'DESCRIPTIVE' || Number(r.grade) === 1 || r.affectsGpa === 0;
                  const _cm = r.courseMinMark != null ? Number(r.courseMinMark) : NaN;
                  const passMark = Number.isFinite(_cm) && _cm >= 0 && _cm <= 20 ? _cm : 10;

                  if (isDescriptive) {
                    if (Number(r.grade) === 1 || (r.grade != null && Number(r.grade) >= passMark)) {
                      termPassed += u;
                    }
                  } else {
                    if (r.grade != null && Number(r.grade) >= passMark) {
                      termPassed += u;
                    }
                  }
                }

                // معدل/واحد مؤثر نیمسال از موتور رسمی آیین‌نامه (یکسان با استعلام برخط/معدل کل)
                const termOfficial = officialTermMap.get(String(termItem.termCode ?? ''));
                const termGpa = termOfficial && termOfficial.units > 0 && termOfficial.gpa != null
                  ? termOfficial.gpa.toFixed(2)
                  : '—';
                const termEffectiveUnits = termOfficial?.units ?? 0;

                // نمایش عنوان ترم: برای معادل‌سازی عنوان ثبت‌شده در دیتابیس
                // (مثل «سوابق پایه ۱۳۹۶»)، برای نرمال نیمسال
                const termDisplayTitle = termItem.normalized.termType === 'EQUIVALENCE'
                  ? (termItem.title || termItem.normalized.displaySemester)
                  : termItem.normalized.displaySemester;

                // محاسبهٔ نمایشی هر درس یک‌بار انجام می‌شود و هم جدول دسکتاپ/چاپ
                // و هم کارت‌های موبایل از همان نتیجه استفاده می‌کنند.
                const rowsView = termItem.rows.map((row, rIdx) => {
                  const isDescriptive = row.gradingType === 'DESCRIPTIVE' || Number(row.grade) === 1 || row.affectsGpa === 0;
                  const _cm = row.courseMinMark != null ? Number(row.courseMinMark) : NaN;
                  const passMark = Number.isFinite(_cm) && _cm >= 0 && _cm <= 20 ? _cm : 10;
                  const isPassed = isDescriptive
                    ? (Number(row.grade) === 1 || (row.grade != null && Number(row.grade) >= passMark))
                    : (row.grade != null && Number(row.grade) >= passMark);
                  const isFailed = isDescriptive
                    ? (row.grade != null && Number(row.grade) === 0)
                    : (row.grade != null && Number(row.grade) < passMark);
                  const isPending = row.grade == null;
                  const isEquiv = row.status === 'EQUIV_PASSED';
                  const isEmergency = row.emergencyWithdrawal === 1;
                  const totalU = Number(row.units || 0);

                  let resultDisplay: ReactNode = '';
                  if (isEmergency) resultDisplay = <span className="text-rose-700">حذف اضطراری</span>;
                  else if (isEquiv) resultDisplay = <span className="text-teal-700">معادل</span>;
                  else if (isPending) resultDisplay = row.status === 'DROPPED'
                    ? <span className="text-slate-500 font-normal">حذف‌شده</span>
                    : termItem.isCurrent
                      ? <span className="text-slate-500 font-normal">جاری</span>
                      : <span className="text-amber-700 font-normal" title="درسی از نیمسال‌های گذشته که نمرهٔ نهایی آن ثبت نشده است">بی‌نمره</span>;
                  else if (isFailed) resultDisplay = <span className="text-red-700">مردود</span>;
                  else if (isPassed) resultDisplay = <span className="text-emerald-700">قبول</span>;
                  else resultDisplay = <span className="text-slate-500">{statusFa[row.status] ?? row.status}</span>;

                  const gradeDisplay: ReactNode = row.grade != null ? (
                    isDescriptive ? (
                      <span className="text-emerald-800">قبول</span>
                    ) : (
                      Number(row.grade).toFixed(2)
                    )
                  ) : (
                    <span className="text-slate-400">—</span>
                  );

                  return { row, rIdx, totalU, gradeDisplay, resultDisplay };
                });

                return (
                  <div key={`${yearGroup.academicYear}-${idx}`} className="border border-slate-700 overflow-hidden flex flex-col justify-between bg-white min-w-0">
                    <div>
                      {/* هدر نیمسال */}
                      <div className="bg-slate-200/90 px-3 py-1.5 flex items-center justify-between border-b border-slate-700 font-bold">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-slate-950 text-xs inline-flex items-center gap-1.5 flex-wrap">
                            <span className="whitespace-nowrap"><span aria-hidden="true">📚</span> {termDisplayTitle}</span>
                            {termItem.normalized.termType === 'EQUIVALENCE' && (
                              <span className="text-2xs bg-amber-100 text-amber-800 font-bold px-1 py-0.2 rounded whitespace-nowrap">معادل‌سازی</span>
                            )}
                            {/* عنوان «نیمسال تابستان» خودش کلمهٔ تابستان را دارد؛ چیپ تکراری فقط وقتی
                                نشان داده می‌شود که در عنوان نباشد — تا «تابستان تابستان» چسبیده دیده نشود */}
                            {termItem.normalized.termType === 'SUMMER' && !termDisplayTitle.includes('تابستان') && (
                              <span className="text-2xs bg-sky-100 text-sky-800 font-bold px-1 py-0.2 rounded whitespace-nowrap">تابستان</span>
                            )}
                          </span>
                          {termItem.isCurrent && (
                            <span className="text-3xs bg-emerald-700 text-white font-bold px-1.5 py-0.2 rounded">
                              جاری
                            </span>
                          )}
                        </div>
                        <span className="font-mono text-slate-700 text-3xs" dir="ltr">
                          {termItem.normalized.displayYear} / {termItem.normalized.semester}
                        </span>
                      </div>
                    </div>

                    {/* جدول دروس */}
                  {/* جدولِ هر نیمسال باید بدون اسکرول افقی در کارت جا شود تا ستون «نمره» و
                      «نتیجه» همیشه دیده شوند؛ به‌جای min-width ثابت، عرض ستون‌ها ثابت و
                      ستون «نام درس» کشسان است و عنوان در صورت نیاز می‌شکند. */}
                  <div className="mc-desktop overflow-x-auto">
                  <table className="tr-term-table w-full table-fixed text-right text-2xs border-collapse rt">
                    <caption className="sr-only">دروس ترم</caption>
                    <colgroup>
                      <col className="w-6" />
                      <col className="w-[62px]" />
                      <col />
                      <col className="w-8" />
                      <col className="w-11" />
                      <col className="w-14" />
                    </colgroup>
                    <thead>
                      <tr className="bg-slate-100 border-b border-slate-700 font-bold text-slate-800">
                        <th scope="col" className="p-1 border-l border-slate-300 text-center">ردیف</th>
                        <th scope="col" className="p-1 border-l border-slate-300 text-center">کد درس</th>
                        <th scope="col" className="p-1 border-l border-slate-300">نام درس</th>
                        <th scope="col" className="p-1 border-l border-slate-300 text-center">واحد</th>
                        <th scope="col" className="p-1 border-l border-slate-300 text-center">نمره</th>
                        <th scope="col" className="p-1 text-center leading-tight">نتیجه / وضعیت</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rowsView.map(({ row, rIdx, totalU, gradeDisplay, resultDisplay }) => (
                          <tr key={row.id} className="border-b border-slate-200 hover:bg-slate-50">
                            <td className="p-1 border-l border-slate-200 text-center text-slate-600">{rIdx + 1}</td>
                            <td className="p-1 border-l border-slate-200 text-center font-mono text-3xs break-all leading-tight tabular-nums overflow-hidden" dir="ltr">{row.code}</td>
                            <td className="p-1 border-l border-slate-200 font-semibold text-slate-900 break-words leading-snug" dir="auto">
                              {row.title}
                            </td>
                            <td className="p-1 border-l border-slate-200 text-center font-bold font-mono">{totalU}</td>
                            <td className="p-1 border-l border-slate-200 text-center font-black text-slate-900">
                              {gradeDisplay}
                            </td>
                            <td className="p-1 text-center font-bold text-3xs">
                              {resultDisplay}
                            </td>
                          </tr>
                      ))}
                    </tbody>
                  </table>
                  </div>

                  {/* نمای کارتیِ دروس همین نیمسال در موبایل (به‌جای جدول پهن) */}
                  <div className="mc-list" aria-label={`دروس ${termDisplayTitle}`}>
                    {rowsView.length === 0 ? (
                      <div className="mc-empty">درسی در این نیمسال ثبت نشده است.</div>
                    ) : rowsView.map(({ row, totalU, gradeDisplay, resultDisplay }) => (
                      <div key={row.id} className="mc-card">
                        <div className="mc-card__head">
                          <div className="mc-card__head-main">
                            <p className="mc-card__title" dir="auto">{row.title}</p>
                            <p className="mc-card__subtitle">
                              کد درس: <span className="font-mono" dir="ltr">{row.code}</span>
                            </p>
                          </div>
                        </div>
                        <div className="mc-card__body">
                          <div className="mc-field">
                            <span className="mc-field__label">واحد</span>
                            <span className="mc-field__value font-mono font-bold">{totalU}</span>
                          </div>
                          <div className="mc-field">
                            <span className="mc-field__label">نمره</span>
                            <span className="mc-field__value font-black">{gradeDisplay}</span>
                          </div>
                          <div className="mc-field">
                            <span className="mc-field__label">نتیجه / وضعیت</span>
                            <span className="mc-field__value font-bold">{resultDisplay}</span>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>

                <div className="bg-slate-100 p-2 border-t border-slate-700 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 font-bold text-3xs text-slate-800 mt-auto">
                  <div className="flex flex-wrap gap-x-2 gap-y-0.5">
                    <span>اخذ: <b className="font-mono">{termUnits}</b></span>
                    <span>گذرانده: <b className="text-emerald-800 font-mono">{termPassed}</b></span>
                  </div>
                  <div className="flex flex-wrap gap-x-2 gap-y-0.5">
                    <span>مؤثر: <b className="font-mono">{termEffectiveUnits}</b></span>
                    <span>معدل: <b className="text-slate-950 font-mono">{termGpa}</b></span>
                  </div>
                </div>
              </div>
            );
          })}
            </div>
          </div>
        ))}

        <div className="border-2 border-slate-800 mt-6 overflow-hidden">
          <div className="bg-slate-800 text-white px-3 py-1 font-bold text-center text-xs">
            {isTermView
              ? `خلاصه وضعیت نیمسال ${activeBucket!.title}`
              : 'خلاصه وضعیت تحصیلی کل دوره تا تاریخ صدور کارنامه'}
          </div>
          <div className="mc-desktop overflow-x-auto">
          <table className="w-full min-w-[560px] text-center text-2xs border-collapse font-bold rt">
            <caption className="sr-only">خلاصه وضعیت تحصیلی</caption>
            <tbody>
              <tr className="bg-slate-100 border-b border-slate-400 text-slate-700">
                <td className="p-2 border-l border-slate-300">{isTermView ? 'واحد‌های اخذشده' : 'کل واحد‌های اخذشده'}</td>
                <td className="p-2 border-l border-slate-300">{isTermView ? 'واحد‌های گذرانده' : 'کل واحد‌های گذرانده'}</td>
                <td className="p-2 border-l border-slate-300">{isTermView ? 'واحد‌های مردودی' : 'کل واحد‌های مردودی'}</td>
                <td className="p-2 border-l border-slate-300">واحد‌های مؤثر در معدل</td>
                <td className="p-2 border-l border-slate-300 bg-slate-200 text-slate-950">
                  {isTermView ? 'معدل نیمسال' : 'معدل کل دوره (GPA)'}
                </td>
                <td className="p-2">{isTermView ? 'وضعیت دانشجو' : 'وضعیت نهایی دانشجو'}</td>
              </tr>
              <tr className="text-slate-950 text-xs font-mono">
                <td className="p-2 border-l border-slate-300">{isTermView ? scopeEnrolledUnits : totalEnrolledUnits} واحد</td>
                <td className="p-2 border-l border-slate-300 text-emerald-800">{isTermView ? scopePassedUnits : totalPassedUnits} واحد</td>
                <td className="p-2 border-l border-slate-300 text-red-700">{isTermView ? scopeFailedUnits : failedUnits} واحد</td>
                <td className="p-2 border-l border-slate-300">{isTermView ? scopeGradedUnits : totalGradedUnits} واحد</td>
                <td className="p-2 border-l border-slate-300 bg-emerald-50 text-emerald-950 font-black text-sm">
                  {isTermView ? scopeGpa : totalCumulativeGpa}
                </td>
                <td className="p-2 font-sans font-bold text-emerald-800">
                  {statusFa[me.status] ?? me.status}
                </td>
              </tr>
            </tbody>
          </table>
          </div>
          {/* خلاصهٔ وضعیت در موبایل — به‌صورت کارتِ برچسب/مقدار */}
          <div className="mc-list" aria-label="خلاصه وضعیت تحصیلی">
            <div className="mc-card">
              <div className="mc-card__body">
                <div className="mc-field">
                  <span className="mc-field__label">{isTermView ? 'واحد‌های اخذشده' : 'کل واحد‌های اخذشده'}</span>
                  <span className="mc-field__value font-mono font-bold">{isTermView ? scopeEnrolledUnits : totalEnrolledUnits} واحد</span>
                </div>
                <div className="mc-field">
                  <span className="mc-field__label">{isTermView ? 'واحد‌های گذرانده' : 'کل واحد‌های گذرانده'}</span>
                  <span className="mc-field__value font-mono font-bold text-emerald-800">{isTermView ? scopePassedUnits : totalPassedUnits} واحد</span>
                </div>
                <div className="mc-field">
                  <span className="mc-field__label">{isTermView ? 'واحد‌های مردودی' : 'کل واحد‌های مردودی'}</span>
                  <span className="mc-field__value font-mono font-bold text-red-700">{isTermView ? scopeFailedUnits : failedUnits} واحد</span>
                </div>
                <div className="mc-field">
                  <span className="mc-field__label">واحد‌های مؤثر در معدل</span>
                  <span className="mc-field__value font-mono font-bold">{isTermView ? scopeGradedUnits : totalGradedUnits} واحد</span>
                </div>
                <div className="mc-field">
                  <span className="mc-field__label">{isTermView ? 'معدل نیمسال' : 'معدل کل دوره (GPA)'}</span>
                  <span className="mc-field__value font-mono font-black text-emerald-950">{isTermView ? scopeGpa : totalCumulativeGpa}</span>
                </div>
                <div className="mc-field">
                  <span className="mc-field__label">{isTermView ? 'وضعیت دانشجو' : 'وضعیت نهایی دانشجو'}</span>
                  <span className="mc-field__value font-bold text-emerald-800">{statusFa[me.status] ?? me.status}</span>
                </div>
              </div>
            </div>
          </div>
          {!isTermView && officialGpaData.excludedCount > 0 && (
            <div className="bg-emerald-50 px-3 py-1.5 border-t border-emerald-200 text-3xs text-emerald-900 font-medium flex items-center justify-between">
              <span><span aria-hidden="true">✨</span> {officialGpaData.policy === 'EXCLUDE_ALWAYS'
                ? <>تعداد <b>{officialGpaData.excludedCount} نمره مردودی</b> طبق دادنامهٔ هیئت عمومی دیوان عدالت اداری و بخشنامهٔ ۲/۲۱/۲۸۳۴۲۸ از معدل کل حذف شد؛ در ریزنمرات و میانگین نیمسال باقی است.</>
                : <>تعداد <b>{officialGpaData.excludedCount} نمره مردودی</b> پس از قبولی مجدد در درس، طبق آیین‌نامهٔ ملاک از مخرج و صورت معدل کل کسر گردید.</>}</span>
              <span className="font-bold text-emerald-950">آیین‌نامه ملاک عمل</span>
            </div>
          )}
        </div>

        {/* ۵. بلوک رسمیت: در نسخهٔ مشاهده‌ای حذف شد — رمز تایید (QR) تنها پس از تأیید درخواست
            کارنامهٔ معتبر، در بخش تعاملیِ زیرِ سند نمایش داده می‌شود. */}

        {/* ۶. متن حقوقی سند و محل امضا و مهر‌های رسمی */}
        <div className="mt-6 pt-3 border-t border-slate-400 text-3xs text-slate-600 space-y-4">
          <p className="leading-relaxed">
            {transcriptQr ? (
              <>این کارنامه پس از تأیید کارشناس امور آموزشی صادر شده و <b>دارای اعتبار اداری</b> است؛ اصالت آن با اسکن رمز تایید (QR) در سامانه قابل استعلام می‌باشد. نمرات دروس توصیفی در مخرج معدل عددی لحاظ نمی‌شوند.</>
            ) : (
              <><b>تذکر مهم:</b> این کارنامه صرفاً جهت اطلاع و مشاهدهٔ شخصی دانشجو صادر گردیده و <b>فاقد اعتبار اداری (غیرقابل استناد)</b> می‌باشد؛ هرگونه سوءاستفاده یا جعل قابل پیگرد قانونی است. برای دریافت کارنامهٔ معتبر با رمز تایید (QR) از بخش «درخواست‌ها → درخواست کارنامه معتبر» اقدام نمایید. نمرات دروس توصیفی در مخرج معدل عددی لحاظ نمی‌شوند.</>
            )}
          </p>

          {transcriptQr ? (
            <div className="flex flex-wrap items-center gap-3 border-2 border-emerald-700 bg-emerald-50 px-3 py-2">
              <div className="w-[34mm] shrink-0">
                <VerifyQrBlock
                  title="استعلام اصالت"
                  url={transcriptQr.url}
                  qr={transcriptQr.qr}
                  expiresAt={transcriptQr.expiresAt}
                  shortUrl
                  compact
                />
              </div>
              <p className="min-w-0 flex-1 text-3xs leading-relaxed text-emerald-950">
                برای استعلام اصالت، <b>رمز تایید (QR)</b> را با دوربینِ گوشی اسکن کنید یا نشانی درج‌شده را در مرورگر باز کنید. اعتبار این رمز محدود است و پس از انقضا باید از بخش درخواست‌ها کارنامهٔ جدید بگیرید.
              </p>
            </div>
          ) : null}

          <div className="grid grid-cols-3 text-center pt-6 pb-4 font-bold text-slate-800">
            <div>
              <p>کارشناس امور آموزشی و بایگانی</p>
              <div className="h-12 flex items-end justify-center text-2xs text-slate-400">
                (امضا و تاریخ)
              </div>
            </div>
            <div>
              <p>محل مهر اداره کل آموزش دانشگاه</p>
              <div className="w-16 h-16 rounded-full border border-dashed border-slate-400 mx-auto mt-2 flex items-center justify-center text-2xs text-slate-400">
                محل مهر
              </div>
            </div>
            <div>
              <p>مدیر کل امور آموزشی و تحصیلات تکمیلی</p>
              <div className="h-12 flex items-end justify-center text-2xs text-slate-400">
                (امضا و تأیید نهایی)
              </div>
            </div>
          </div>
        </div>

      </div>

      {/* بخش تعاملی: دسترس به کارنامهٔ معتبر + اعتراض به نمره (زیر کارنامه — چاپ نمی‌شود) */}
      <div className="space-y-3 print:hidden">
        {transcriptQr ? (
          <div className="rounded-2xl border border-emerald-300 bg-emerald-50 p-4 shadow-sm">
            <h3 className="font-extrabold text-emerald-900 text-sm mb-1"><span aria-hidden="true">✅</span> کارنامهٔ معتبر (پس از تأیید کارشناس)</h3>
            <p className="text-xs text-emerald-800 leading-relaxed">
              این کارنامه دارای اعتبار اداری است و <b>رمز تایید (QR)</b> آن در پایینِ خودِ سند (کنار محل امضا) درج شده و در نسخهٔ چاپی هم می‌آید. اعتبار رمز محدود است؛ برای استعلام، QR را با دوربینِ گوشی اسکن کنید.
            </p>
          </div>
        ) : (
          <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 shadow-sm">
            <h3 className="font-extrabold text-amber-900 text-sm mb-1"><span aria-hidden="true">⚠️</span> این کارنامه غیرقابل استناد است</h3>
            <p className="text-xs text-amber-800 leading-relaxed mb-3">
              کارنامهٔ نمایش‌داده‌شده در پرتال صرفاً جهت مشاهدهٔ شخصی است و فاقد اعتبار اداری می‌باشد. برای دریافت <b>کارنامهٔ معتبر با رمز تایید (QR)</b> که در مراجع رسمی معتبر باشد، باید از بخش درخواست‌ها اقدام کنید.
            </p>
            {pendingTranscriptReq ? (
              <div className="text-xs font-bold text-amber-900 bg-amber-100 border border-amber-200 rounded-lg p-2 mb-2">
                درخواست کارنامهٔ معتبر شما در حال بررسی است (کد رهگیری: <span className="font-mono" dir="ltr">{pendingTranscriptReq.trackingCode}</span>). پس از تأیید کارشناس، رمز تایید در همین صفحه نمایش داده می‌شود.
              </div>
            ) : null}
            <a href="/student/requests" className="inline-flex min-h-[44px] items-center gap-1 px-4 py-2 rounded-xl bg-indigo-700 hover:bg-indigo-800 text-white text-xs font-extrabold shadow">
              
              <span aria-hidden="true">📨</span> درخواست کارنامه معتبر (با QR)
            </a>
          </div>
        )}

        <GradeObjectionPanel
          terms={objectionTerms}
          existing={objectionExisting}
        />
      </div>
      </div>

    </div>
  );
}
