/**
 * تیمِ راهنماییِ یک پایان‌نامه — راهنمای اول، راهنمای دوم و مشاوران.
 *
 * چرا این ماژول جدا است:
 *   ۱) «درصد مشارکت» فقط وقتی معنا دارد که **مجموعش ۱۰۰ باشد**؛ و این قاعده
 *      باید در یک نقطه‌ی واحد نگه‌داری شود (هم در اکشنِ سرور، هم در UI).
 *   ۲) «حق‌الزحمه» از همین درصدها تقسیم می‌شود؛ پس محاسبهٔ سهم باید **خالص**
 *      و قابل‌تست باشد و روی «ریال» درست بنشیند (بدون افتِ گردکردن).
 *   ۳) همین تیم است که روی **کارنامه** چاپ می‌شود.
 *
 * قرارداد نقش‌ها در `types.ts` است: SUPERVISOR | CO_SUPERVISOR | ADVISOR_1 | ADVISOR_2
 * و هر چهار نقش در `SHARED_PAYMENT_ROLES` (یعنی در حق‌الزحمه سهیم‌اند).
 */
import {
  SUPERVISION_MEMBER_ROLE_LABELS,
  type SupervisionMemberRole,
} from './types';

export interface TeamMember {
  staffId: number;
  role: SupervisionMemberRole;
  /** سهم از حق‌الزحمه (درصد؛ مجموعِ تیم باید ۱۰۰ باشد) */
  contributionPercent: number;
  /** نامِ استاد — فقط برای نمایش */
  name?: string | null;
}

export interface RemunerationShare extends TeamMember {
  /** سهمِ ریالی (صحیح؛ جمعِ سهم‌ها = مبلغِ کل) */
  amount: number;
}

/** برچسبِ نقش برای نمایش — «راهنما»، «راهنمای دوم»، «مشاور»… */
export const TEAM_ROLE_SHORT_LABELS: Record<SupervisionMemberRole, string> = {
  SUPERVISOR: 'استاد راهنما',
  CO_SUPERVISOR: 'استاد راهنمای دوم',
  ADVISOR_1: 'مشاور اول',
  ADVISOR_2: 'مشاور دوم',
};

/** جمعِ درصدهای مشارکتِ یک تیم */
export function sumContributions(members: readonly Pick<TeamMember, 'contributionPercent'>[]): number {
  return members.reduce((s, m) => s + (Number(m.contributionPercent) || 0), 0);
}

/** آیا مجموعِ درصدها ۱۰۰ است (با تلورانسِ مهندسی)؟ */
export function hasFullContributions(members: readonly Pick<TeamMember, 'contributionPercent'>[]): boolean {
  return Math.abs(sumContributions(members) - 100) <= 0.01;
}

/**
 * تقسیمِ حق‌الزحمه بر پایهٔ درصدِ مشارکت.
 *
 * گردکردن با «بزرگ‌ترین باقی‌مانده» انجام می‌شود تا جمعِ سهم‌ها **دقیقاً**
 * برابرِ مبلغِ کل بماند (گردکردنِ سادهٔ هر سهم، ریال‌ها را گم می‌کند).
 */
export function computeRemunerationShares(
  members: readonly TeamMember[],
  totalAmount: number,
): RemunerationShare[] {
  const total = Math.max(0, Math.trunc(Number(totalAmount) || 0));
  if (members.length === 0) return [];
  const percentSum = sumContributions(members);
  if (percentSum <= 0) return members.map((m) => ({ ...m, amount: 0 }));

  const rows = members.map((m) => {
    const exact = (total * (Number(m.contributionPercent) || 0)) / percentSum;
    const base = Math.floor(exact);
    return { member: m, base, fraction: exact - base };
  });
  let remainder = total - rows.reduce((s, r) => s + r.base, 0);
  // باقی‌مانده (در حد چند ریال) به سهم‌هایی می‌رود که کسرِ بزرگ‌تری دارند.
  const order = [...rows].sort((a, b) => b.fraction - a.fraction || a.member.staffId - b.member.staffId);
  let i = 0;
  while (remainder > 0 && order.length > 0) {
    order[i % order.length].base += 1;
    remainder -= 1;
    i += 1;
  }
  return rows.map((r) => ({ ...r.member, amount: r.base }));
}

/**
 * سطر‌های کارنامه برای چاپِ تیمِ راهنمایی.
 * خروجی به ترتیب نقش است (راهنما اول، راهنمای دوم، مشاور‌ها).
 */
export function teamPrintLines(
  members: readonly TeamMember[],
): { role: SupervisionMemberRole; label: string; name: string }[] {
  const order: SupervisionMemberRole[] = ['SUPERVISOR', 'CO_SUPERVISOR', 'ADVISOR_1', 'ADVISOR_2'];
  return [...members]
    .sort((a, b) => order.indexOf(a.role) - order.indexOf(b.role))
    .filter((m) => !!m.name?.trim())
    .map((m) => ({
      role: m.role,
      label: SUPERVISION_MEMBER_ROLE_LABELS[m.role] ?? TEAM_ROLE_SHORT_LABELS[m.role] ?? m.role,
      name: m.name!.trim(),
    }));
}

/** خلاصهٔ متنیِ تیم برای نمایش در یک خط (مثلاً «راهنما: …؛ مشاور: …») */
export function teamSummaryFa(members: readonly TeamMember[]): string {
  const lines = teamPrintLines(members);
  if (lines.length === 0) return '—';
  return lines.map((l) => `${TEAM_ROLE_SHORT_LABELS[l.role] ?? l.label}: ${l.name}`).join(' • ');
}
