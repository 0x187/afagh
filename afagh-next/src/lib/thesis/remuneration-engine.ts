/**
 * موتورِ «حق‌الزحمهٔ راهنمایی پایان‌نامه» — پلِ بین تیمِ راهنمایی و فیشِ حقوقی.
 *
 * چرا این ماژول جدا است:
 *  • موتورِ حقوق فقط «ساعتِ تدریس × نرخِ ساعتی» را می‌پردازد؛ راهنماییِ
 *    پایان‌نامه تدریس نیست و باید **منبعِ پرداختِ جدا** باشد.
 *  • تقسیمِ مبلغ بین راهنما/راهنمای دوم/مشاور از «درصدِ مشارکت» می‌آید و
 *    باید همان محاسبهٔ خالصِ `supervision-team.ts` باشد (بدون افتِ ریال).
 *
 * قاعدهٔ انتساب به ترم (تا هر پایان‌نامه **فقط یک بار** پرداخت شود):
 *   ۱) اگر ترم `startDate/endDate` دارد ← درخواستِ CONFIRMED که
 *      `reviewedAt` (زمانِ قطعی‌شدن) در همان بازه افتاده باشد.
 *   ۲) وگرنه ← درخواستِ CONFIRMED همان سالِ تحصیلیِ ترم.
 */
import 'server-only';

import { and, eq, sql } from 'drizzle-orm';
import { db } from '@/db';
import {
  academic_terms,
  students,
  thesis_supervision_requests,
  users,
} from '@/db/schema';
import { THESIS_SETTING_KEYS } from './types';
import { computeRemunerationShares, type TeamMember } from './supervision-team';
import { listSupervisionTeam } from './team-engine';
import { getNumber } from '@/lib/settings';

export type ThesisRemunerationEntry = {
  requestId: number;
  studentId: number;
  studentName: string;
  titleFa: string | null;
  academicYear: number;
  /** سهمِ این استاد از این پایان‌نامه (ریال) */
  amount: number;
  role: TeamMember['role'];
  contributionPercent: number;
};

export type ThesisRemunerationByStaff = Map<
  number,
  { rial: number; theses: ThesisRemunerationEntry[] }
>;

/** خواندنِ مبلغِ پایهٔ هر پایان‌نامه (ریال) — ۰ یعنی «ویژگی خاموش». */
export async function thesisRemunerationRials(): Promise<number> {
  return getNumber(THESIS_SETTING_KEYS.supervisionRemuneration, 0).catch(() => 0);
}

/**
 * حق‌الزحمهٔ راهنماییِ هر استاد در یک ترم — بر پایهٔ تیمِ راهنماییِ
 * درخواست‌های CONFIRMEDِ منتسب به همان ترم.
 */
export async function listTermThesisRemuneration(input: {
  termId: number;
  universityId?: number | null;
}): Promise<ThesisRemunerationByStaff> {
  const out: ThesisRemunerationByStaff = new Map();
  const remuneration = await thesisRemunerationRials();
  if (remuneration <= 0) return out;

  const [term] = await db
    .select({
      academicYear: academic_terms.academicYear,
      startDate: academic_terms.startDate,
      endDate: academic_terms.endDate,
    })
    .from(academic_terms)
    .where(eq(academic_terms.id, input.termId))
    .limit(1);
  if (!term) return out;

  /* ۱) انتسابِ بازه‌محور (اولویت)؛ ۲) fallback سالِ تحصیلی. */
  const baseConds = [
    eq(thesis_supervision_requests.status, 'CONFIRMED'),
    ...(input.universityId ? [eq(thesis_supervision_requests.universityId, input.universityId)] : []),
  ];
  const windowConds =
    term.startDate && term.endDate
      ? [
          ...baseConds,
          sql`${thesis_supervision_requests.reviewedAt} >= ${term.startDate}`,
          sql`${thesis_supervision_requests.reviewedAt} <= ${term.endDate}`,
        ]
      : [
          ...baseConds,
          term.academicYear
            ? eq(thesis_supervision_requests.academicYear, term.academicYear)
            : sql`false`,
        ];

  const requests = await db
    .select({
      id: thesis_supervision_requests.id,
      studentId: thesis_supervision_requests.studentId,
      titleFa: thesis_supervision_requests.titleFa,
      academicYear: thesis_supervision_requests.academicYear,
      firstName: users.firstName,
      lastName: users.lastName,
    })
    .from(thesis_supervision_requests)
    .innerJoin(students, eq(students.id, thesis_supervision_requests.studentId))
    .innerJoin(users, eq(users.id, students.userId))
    .where(and(...windowConds))
    .limit(2000);

  for (const req of requests) {
    const team = await listSupervisionTeam({ studentId: req.studentId, universityId: input.universityId ?? null });
    if (team.length === 0) continue;
    const members: TeamMember[] = team.map((m) => ({
      staffId: m.staffId,
      role: m.role,
      contributionPercent: m.contributionPercent,
      name: m.name,
    }));
    const shares = computeRemunerationShares(members, remuneration);
    const studentName = `${req.firstName ?? ''} ${req.lastName ?? ''}`.trim() || 'دانشجو';
    for (const s of shares) {
      if (s.amount <= 0) continue;
      const bucket = out.get(s.staffId) ?? { rial: 0, theses: [] };
      bucket.rial += s.amount;
      bucket.theses.push({
        requestId: req.id,
        studentId: req.studentId,
        studentName,
        titleFa: req.titleFa,
        academicYear: req.academicYear,
        amount: s.amount,
        role: s.role,
        contributionPercent: s.contributionPercent,
      });
      out.set(s.staffId, bucket);
    }
  }

  return out;
}
