/**
 * نگهبان گزارش پایش آزمون آنلاین (P1-02):
 *     npx tsx tests/online-exam-monitor-report.test.ts
 *
 * پوشش: دامنهٔ دانشگاه، آمار حضور/غیاب و غایبین، بدون بارگذاری سؤال/بدون پاسخ،
 * مغایرت سؤال/نمره، وضعیت قفل/پایان، فیلتر ترم/درس/استاد و قطعیت با now تزریقی.
 */
import {
  analyzeAttemptIssues,
  buildMonitorReport,
  filterMonitorExamRows,
  lockdownRank,
  parsePositiveFilterId,
  scopeStudentsForExamUniversity,
  type MonitorExamListRow,
  type MonitorReportAttemptInput,
  type MonitorReportExamInput,
  type MonitorReportStudentInput,
} from '../src/lib/online-exam-monitor-report.ts';

let pass = 0;
let fail = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.error(`  ✗ ${name}\n      got:  ${JSON.stringify(got)}\n      want: ${JSON.stringify(want)}`); }
};
const hasCode = (issues: readonly { code: string }[], code: string) => issues.some(i => i.code === code);
const codesOf = (issues: readonly { code: string }[]) => issues.map(i => i.code);

const NOW = '2026-06-15T12:00:00.000Z';
const NOW_MS = Date.parse(NOW);

const baseExam: MonitorReportExamInput = {
  id: 10,
  title: 'آزمون پایگاه داده',
  status: 'RUNNING',
  examType: 'FINAL',
  lockdownLevel: 'BASIC',
  graceSeconds: 60,
  termId: 3,
  termTitle: 'نیمسال دوم ۱۴۰۴',
  courseId: 20,
  courseTitle: 'پایگاه داده',
  courseCode: 'CS301',
  groupNumber: 1,
  professorName: 'دکتر رضایی',
  startAt: '2026-06-15T09:00:00.000Z',
  endAt: '2026-06-15T14:00:00.000Z',
  questionCount: 2,
  poolRuleCount: 0,
  universityId: 1,
};

const mkAttempt = (over: Partial<MonitorReportAttemptInput> = {}): MonitorReportAttemptInput => ({
  id: 100,
  attemptNo: 1,
  status: 'IN_PROGRESS',
  lockdownLevel: 'BASIC',
  startedAt: '2026-06-15T09:05:00.000Z',
  expiresAt: '2026-06-15T13:00:00.000Z',
  submittedAt: null,
  score: null,
  maxScore: null,
  percentage: null,
  passed: null,
  questionCount: 2,
  answeredCount: 1,
  questionMaxSum: 4,
  questionFinalSum: 0,
  ...over,
});

const mkStudent = (
  studentId: number,
  studentCode: string,
  studentName: string,
  attempt: MonitorReportAttemptInput | null,
  universityId: number | null = 1,
): MonitorReportStudentInput => ({ studentId, studentCode, studentName, universityId, attempt });

const build = (
  students: MonitorReportStudentInput[],
  examOver: Partial<MonitorReportExamInput> = {},
  now = NOW,
) => buildMonitorReport({
  exam: { ...baseExam, ...examOver },
  students,
  now,
});

console.log('\n۱) دامنهٔ دانشگاه');
{
  const students: MonitorReportStudentInput[] = [
    mkStudent(1, '401', 'الف', mkAttempt({ id: 1 })),
    mkStudent(2, '402', 'ب', mkAttempt({ id: 2, status: 'GRADED', score: 2, maxScore: 4, percentage: 50, questionFinalSum: 2, answeredCount: 2, submittedAt: '2026-06-15T09:50:00.000Z' }), 2),
    mkStudent(3, '403', 'ج', null, null),
    mkStudent(1, '401', 'الف تکراری', mkAttempt({ id: 3 }), 1),
  ];
  const scoped = scopeStudentsForExamUniversity(students, 1);
  eq('دانشجوی دانشگاه دیگر حذف می‌شود', scoped.map(s => s.studentId), [1, 3]);
  eq('دانشجوی NULL (دادهٔ قدیمی) حفظ می‌شود', scoped.some(s => s.studentId === 3), true);
  const rep = build(students);
  eq('scopeUniversityId گزارش', rep.scopeUniversityId, 1);
  eq('فقط دانشجویان هم‌دانشگاه در ردیف‌ها', rep.rows.map(r => r.studentId).sort(), [1, 3]);
  eq('ثبت‌نامی دامنه', rep.summary.enrolled, 2);
  eq('حاضر دامنه', rep.summary.present, 1);
  eq('غایب دامنه', rep.summary.absent, 1);
}

console.log('\n۲) آمار حضور/غیاب و غایبین');
{
  const students: MonitorReportStudentInput[] = [
    mkStudent(101, '501', 'در حال اجرا', mkAttempt({ id: 101 })),
    mkStudent(102, '502', 'ارسال‌شده', mkAttempt({
      id: 102, status: 'SUBMITTED', submittedAt: '2026-06-15T09:55:00.000Z',
      score: 0, maxScore: 4, percentage: 0, answeredCount: 2, questionFinalSum: 0,
      expiresAt: '2026-06-15T10:00:00.000Z',
    })),
    mkStudent(103, '503', 'تصحیح‌شده', mkAttempt({
      id: 103, status: 'GRADED', submittedAt: '2026-06-15T09:56:00.000Z',
      score: 2, maxScore: 4, percentage: 50, passed: false, answeredCount: 2, questionFinalSum: 2,
    })),
    mkStudent(104, '504', 'منتشرشده', mkAttempt({
      id: 104, status: 'PUBLISHED', submittedAt: '2026-06-15T09:57:00.000Z',
      score: 4, maxScore: 4, percentage: 100, passed: true, answeredCount: 2, questionFinalSum: 4,
    })),
    mkStudent(105, '505', 'شروع‌نکرده', null),
    mkStudent(106, '506', 'ابطال‌شده', mkAttempt({ id: 106, status: 'VOIDED', lockdownLevel: 'NONE', voidReason: 'تخلف نظارتی' })),
  ];
  const rep = build(students);
  const s = rep.summary;
  eq('ثبت‌نامی', s.enrolled, 6);
  eq('حاضر', s.present, 4);
  eq('غایب', s.absent, 2);
  eq('شروع‌نکرده', s.notStarted, 1);
  eq('ابطال‌شده', s.voided, 1);
  eq('در حال اجرا', s.inProgress, 1);
  eq('ارسال‌شده/در انتظار تصحیح', s.submitted, 1);
  eq('تصحیح‌شده (شامل منتشرشده)', s.graded, 2);
  eq('منتشرشده', s.published, 1);
  eq('پایان‌یافته', s.finished, 3);
  eq('نرخ حضور = ۴ از ۶', s.attendanceRate, 0.667);
  eq('غایبین', rep.absentees.map(a => [a.studentCode, a.reason]), [['505', 'NO_ATTEMPT'], ['506', 'VOIDED']]);
  eq('توضیح ابطال غایب', rep.absentees.find(a => a.studentCode === '506')?.voidReason, 'تخلف نظارتی');
  eq('غایبین شامل دانشجوی حاضر نیست', rep.absentees.some(a => a.studentCode === '501'), false);
  eq('مغایرتی برای دادهٔ سالم نیست', rep.totalIssueCount, 0);
  eq('تلاش ابطال‌شده مغایرت قفل تولید نمی‌کند', rep.rows.find(r => r.studentCode === '506')?.issues, []);
  eq('ردیف حاضر/غایب', rep.rows.map(r => [r.studentCode, r.present]), [
    ['501', true], ['502', true], ['503', true], ['504', true], ['505', false], ['506', false],
  ]);
}

console.log('\n۳) بدون بارگذاری سؤال / بدون پاسخ');
{
  const repNoQuestions = build([mkStudent(1, '601', 'الف', mkAttempt({ id: 1 }))], { questionCount: 0, poolRuleCount: 0 });
  eq('آزمون بدون سؤال ⇒ مغایرت سطح آزمون', codesOf(repNoQuestions.examIssues), ['EXAM_WITHOUT_QUESTIONS']);

  const repPool = build([mkStudent(1, '601', 'الف', mkAttempt({ id: 1 }))], { questionCount: 0, poolRuleCount: 2 });
  eq('آزمون استخری بدون سؤال ثابت ⇒ مغایرت سطح آزمون ندارد', repPool.examIssues.length, 0);

  const attemptNoQ = mkAttempt({ id: 2, status: 'IN_PROGRESS', questionCount: 0, answeredCount: 0, questionMaxSum: 0, questionFinalSum: 0 });
  eq('بدون بارگذاری سؤال', codesOf(analyzeAttemptIssues(attemptNoQ, baseExam, NOW_MS)), ['NO_QUESTIONS_LOADED']);

  const gradedNoQ = mkAttempt({
    id: 3, status: 'GRADED', submittedAt: '2026-06-15T09:50:00.000Z',
    questionCount: 0, answeredCount: 0, questionMaxSum: 0, questionFinalSum: 0,
    score: 3, maxScore: 4, percentage: 75,
  });
  const noQIssues = analyzeAttemptIssues(gradedNoQ, baseExam, NOW_MS);
  eq('نمره بدون سؤال ⇒ NO_QUESTIONS_LOADED + SCORE_WITHOUT_QUESTIONS', codesOf(noQIssues), ['NO_QUESTIONS_LOADED', 'SCORE_WITHOUT_QUESTIONS']);

  const noAnswersSubmitted = mkAttempt({
    id: 4, status: 'SUBMITTED', submittedAt: '2026-06-15T09:50:00.000Z',
    answeredCount: 0, score: 0, maxScore: 4, percentage: 0, questionFinalSum: 0,
  });
  eq('تلاش پایان‌یافته بدون پاسخ ⇒ NO_ANSWERS', hasCode(analyzeAttemptIssues(noAnswersSubmitted, baseExam, NOW_MS), 'NO_ANSWERS'), true);

  const noAnswersInProgress = mkAttempt({ id: 5, status: 'IN_PROGRESS', answeredCount: 0 });
  eq('تلاش در جریان بدون پاسخ ⇒ هشدار نیست', analyzeAttemptIssues(noAnswersInProgress, baseExam, NOW_MS).length, 0);

  const rep = build([
    mkStudent(1, '601', 'بدون سؤال', attemptNoQ),
    mkStudent(2, '602', 'بدون پاسخ', noAnswersSubmitted),
  ]);
  eq('شمارندهٔ بدون بارگذاری سؤال', rep.summary.noQuestionsLoaded, 1);
  eq('شمارندهٔ بدون پاسخ', rep.summary.noAnswers, 1);
  eq('شمارندهٔ بدون پاسخ روی ردیف بدون سؤال هم شمرده نمی‌شود', rep.rows.find(r => r.studentCode === '601')?.issues.some(i => i.code === 'NO_ANSWERS'), false);
}

console.log('\n۴) مغایرت سؤال/نمره');
{
  const graded = (over: Partial<MonitorReportAttemptInput> = {}) => mkAttempt({
    id: 200, status: 'GRADED', submittedAt: '2026-06-15T09:50:00.000Z',
    score: 2, maxScore: 4, percentage: 50, answeredCount: 2,
    questionCount: 2, questionMaxSum: 4, questionFinalSum: 2,
    ...over,
  });

  eq('نمرهٔ سازگار ⇒ بدون مغایرت', analyzeAttemptIssues(graded(), baseExam, NOW_MS), []);
  eq('جمع نمرهٔ سؤال‌ها ≠ نمرهٔ تلاش', hasCode(analyzeAttemptIssues(graded({ questionFinalSum: 2.5 }), baseExam, NOW_MS), 'SCORE_SUM_MISMATCH'), true);
  eq('اختلاف در حد خطای گرد کردن ⇒ بدون مغایرت', hasCode(analyzeAttemptIssues(graded({ score: 2.004, percentage: 50.1 }), baseExam, NOW_MS), 'SCORE_SUM_MISMATCH'), false);
  eq('مجموع بارم سؤال‌ها ≠ حداکثر نمره', hasCode(analyzeAttemptIssues(graded({ maxScore: 5 }), baseExam, NOW_MS), 'MAX_SCORE_MISMATCH'), true);
  eq('نمره بیشتر از حداکثر', hasCode(analyzeAttemptIssues(graded({ score: 5, questionFinalSum: 5 }), baseExam, NOW_MS), 'SCORE_OUT_OF_RANGE'), true);
  eq('نمرهٔ منفی', hasCode(analyzeAttemptIssues(graded({ score: -1, questionFinalSum: -1 }), baseExam, NOW_MS), 'SCORE_OUT_OF_RANGE'), true);
  eq('درصد خارج از ۰..۱۰۰', hasCode(analyzeAttemptIssues(graded({ percentage: 120 }), baseExam, NOW_MS), 'SCORE_OUT_OF_RANGE'), true);
  eq('تعداد پاسخ بیشتر از سؤال', hasCode(analyzeAttemptIssues(graded({ answeredCount: 3 }), baseExam, NOW_MS), 'ANSWER_COUNT_MISMATCH'), true);
  eq('تلاش تصحیح‌شده بدون نمره', hasCode(analyzeAttemptIssues(graded({ score: null, percentage: null }), baseExam, NOW_MS), 'GRADED_WITHOUT_SCORE'), true);
  eq('تلاش تصحیح‌شده بدون نمره ⇒ مغایرت جمع ندارد', hasCode(analyzeAttemptIssues(graded({ score: null, percentage: null }), baseExam, NOW_MS), 'SCORE_SUM_MISMATCH'), false);

  const rep = build([
    mkStudent(1, '701', 'الف', graded({ id: 1, questionFinalSum: 1 })),
    mkStudent(2, '702', 'ب', graded({ id: 2, maxScore: 5 })),
    mkStudent(3, '703', 'ج', graded({ id: 3 })),
  ]);
  eq('شمارندهٔ دانشجویان دارای مغایرت نمره', rep.summary.scoreMismatch, 2);
  eq('شمارش SCORE_SUM_MISMATCH', rep.issueCounts.find(i => i.code === 'SCORE_SUM_MISMATCH')?.count, 1);
  eq('شمارش MAX_SCORE_MISMATCH', rep.issueCounts.find(i => i.code === 'MAX_SCORE_MISMATCH')?.count, 1);
  eq('مغایرت HIGH پیش از MEDIUM می‌آید', rep.issueCounts[0]?.severity, 'HIGH');
  eq('جمع کل مغایرت‌ها', rep.totalIssueCount, 2);
  eq('دانشجویان دارای مغایرت', rep.summary.studentsWithIssues, 2);
}

console.log('\n۵) وضعیت قفل و پایان');
{
  eq('رتبهٔ قفل NONE < BASIC < STRICT', [lockdownRank('NONE'), lockdownRank('BASIC'), lockdownRank('STRICT')], [0, 1, 2]);

  const strictExam: MonitorReportExamInput = { ...baseExam, lockdownLevel: 'STRICT' };
  const lockBasic = analyzeAttemptIssues(mkAttempt({ lockdownLevel: 'BASIC' }), strictExam, NOW_MS);
  eq('قفل تلاش کمتر از سیاست آزمون ⇒ LOCK_MISMATCH', hasCode(lockBasic, 'LOCK_MISMATCH'), true);
  const lockStrict = analyzeAttemptIssues(mkAttempt({ lockdownLevel: 'STRICT' }), baseExam, NOW_MS);
  eq('قفل قوی‌تر از سیاست ⇒ بدون مغایرت', hasCode(lockStrict, 'LOCK_MISMATCH'), false);

  const repLock = build([mkStudent(1, '801', 'الف', mkAttempt({ id: 1, lockdownLevel: 'NONE' }))], { lockdownLevel: 'STRICT' });
  eq('خلاصهٔ مغایرت قفل', repLock.summary.lockMismatch, 1);
  eq('پرچم lockMismatch روی ردیف', repLock.rows[0]?.lockMismatch, true);

  // پایان: مهلت + graceSeconds
  const overdue = analyzeAttemptIssues(
    mkAttempt({ status: 'IN_PROGRESS', expiresAt: '2026-06-15T11:58:00.000Z' }),
    { ...baseExam, graceSeconds: 60 }, NOW_MS,
  );
  eq('مهلت گذشته + grace ⇒ OVERDUE_IN_PROGRESS', hasCode(overdue, 'OVERDUE_IN_PROGRESS'), true);
  const withinGrace = analyzeAttemptIssues(
    mkAttempt({ status: 'IN_PROGRESS', expiresAt: '2026-06-15T11:59:30.000Z' }),
    { ...baseExam, graceSeconds: 60 }, NOW_MS,
  );
  eq('درون grace ⇒ هنوز مهلت‌گذشته نیست', hasCode(withinGrace, 'OVERDUE_IN_PROGRESS'), false);
  const noGrace = analyzeAttemptIssues(
    mkAttempt({ status: 'IN_PROGRESS', expiresAt: '2026-06-15T11:59:30.000Z' }),
    { ...baseExam, graceSeconds: 0 }, NOW_MS,
  );
  eq('بدون grace ⇒ مهلت‌گذشته', hasCode(noGrace, 'OVERDUE_IN_PROGRESS'), true);

  const onClosed = analyzeAttemptIssues(
    mkAttempt({ status: 'IN_PROGRESS' }),
    { ...baseExam, status: 'CLOSED' }, NOW_MS,
  );
  eq('تلاش باز روی آزمون بسته‌شده ⇒ OPEN_ATTEMPT_ON_CLOSED_EXAM', hasCode(onClosed, 'OPEN_ATTEMPT_ON_CLOSED_EXAM'), true);

  const missingSubmit = analyzeAttemptIssues(
    mkAttempt({
      status: 'SUBMITTED', submittedAt: null, answeredCount: 2,
      score: 0, maxScore: 4, percentage: 0, questionFinalSum: 0,
    }),
    baseExam, NOW_MS,
  );
  eq('پایان‌یافته بدون زمان ارسال ⇒ MISSING_SUBMITTED_AT', hasCode(missingSubmit, 'MISSING_SUBMITTED_AT'), true);

  const repClosed = build(
    [mkStudent(1, '802', 'ب', mkAttempt({ id: 1, status: 'IN_PROGRESS' }))],
    { status: 'CLOSED', endAt: '2026-06-15T14:00:00.000Z' },
  );
  eq('آزمون بسته ⇒ finished', repClosed.exam.finished, true);
  eq('مغایرت تلاش باز روی آزمون بسته‌شده', codesOf(repClosed.issueCounts.map(i => ({ code: i.code }))), ['OPEN_ATTEMPT_ON_CLOSED_EXAM']);

  const repEnded = build(
    [mkStudent(1, '803', 'ج', null)],
    { status: 'RUNNING', endAt: '2026-06-15T11:00:00.000Z' },
  );
  eq('پنجرهٔ زمانی تمام‌شده', repEnded.exam.windowEnded, true);
  eq('آزمون باز با پنجرهٔ تمام‌شده ⇒ EXAM_ENDED_NOT_CLOSED', codesOf(repEnded.examIssues), ['EXAM_ENDED_NOT_CLOSED']);
  eq('آزمون بسته با پنجرهٔ تمام‌شده ⇒ بدون مغایرت سطح آزمون', build([], { status: 'CLOSED', endAt: '2026-06-15T11:00:00.000Z' }).examIssues, []);
  eq('آزمون باز داخل پنجره ⇒ بدون مغایرت سطح آزمون', build([], { status: 'RUNNING', endAt: '2026-06-15T14:00:00.000Z' }).examIssues, []);

  const repOverdue = build([mkStudent(1, '804', 'د', mkAttempt({ id: 1, status: 'IN_PROGRESS', expiresAt: '2026-06-15T10:00:00.000Z' }))]);
  eq('پرچم overdue روی ردیف', repOverdue.rows[0]?.overdue, true);
  eq('شمارندهٔ مهلت‌گذشته', repOverdue.summary.overdueInProgress, 1);
}

console.log('\n۶) فیلتر ترم/درس/استاد روی فهرست آزمون‌ها');
{
  const mkRow = (id: number, termId: number, courseId: number, profIds: number[]): MonitorExamListRow => ({
    id,
    title: `آزمون ${id}`,
    status: 'PUBLISHED',
    examType: 'QUIZ',
    termId,
    termTitle: `ترم ${termId}`,
    courseId,
    courseCode: null,
    courseTitle: `درس ${courseId}`,
    groupNumber: 1,
    universityId: 1,
    professorId: profIds[0] ?? null,
    professorIds: profIds,
    professorNames: profIds.map(p => `استاد ${p}`),
    professorName: profIds.length ? `استاد ${profIds[0]}` : null,
    startAt: null,
    endAt: null,
    questionCount: 3,
    enrolled: 10,
    attempts: 8,
    inProgress: 0,
  });
  const rows = [
    mkRow(1, 1, 10, [5]),
    mkRow(2, 1, 11, [6]),
    mkRow(3, 2, 10, [5, 7]),
  ];
  const ids = (f: Parameters<typeof filterMonitorExamRows>[1]) => filterMonitorExamRows(rows, f).map(r => r.id);
  eq('بدون فیلتر', ids({}), [1, 2, 3]);
  eq('فیلتر ترم', ids({ termId: 1 }), [1, 2]);
  eq('فیلتر درس', ids({ courseId: 10 }), [1, 3]);
  eq('فیلتر استاد اصلی', ids({ professorId: 5 }), [1, 3]);
  eq('فیلتر استاد مشترک', ids({ professorId: 7 }), [3]);
  eq('ترکیب ترم + درس + استاد', ids({ termId: 2, courseId: 10, professorId: 5 }), [3]);
  eq('ترکیب بدون نتیجه', ids({ termId: 1, courseId: 10, professorId: 7 }), []);
  eq('فیلتر نامعتبر نادیده گرفته می‌شود', ids({ termId: 0, courseId: -2, professorId: null }), [1, 2, 3]);
  eq('parsePositiveFilterId رشتهٔ عددی', parsePositiveFilterId('12'), 12);
  eq('parsePositiveFilterId آرایه (اولین مقدار)', parsePositiveFilterId(['7', '8']), 7);
  eq('parsePositiveFilterId غیرعددی ⇒ null', parsePositiveFilterId('abc'), null);
  eq('parsePositiveFilterId صفر/منفی ⇒ null', [parsePositiveFilterId('0'), parsePositiveFilterId(-3)], [null, null]);
}

console.log('\n۷) قطعیت، now تزریقی و دامنهٔ خالی');
{
  const rep = build([], {}, NOW);
  eq('generatedAt از now تزریقی', rep.generatedAt, NOW);
  eq('بدون ثبت‌نامی: نرخ حضور null', rep.summary.attendanceRate, null);
  eq('بدون ثبت‌نامی: غایبین خالی', rep.absentees, []);
  eq('بدون ثبت‌نامی: بدون مغایرت دانشجو', rep.issueCounts, []);
  eq('عنوان ترم/درس در سربرگ', [rep.exam.termTitle, rep.exam.courseTitle, rep.exam.courseCode], ['نیمسال دوم ۱۴۰۴', 'پایگاه داده', 'CS301']);
}

console.log(`\nنتیجه: ${pass} موفق، ${fail} ناموفق`);
if (fail > 0) process.exit(1);
