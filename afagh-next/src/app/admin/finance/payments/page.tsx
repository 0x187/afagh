import { and, desc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { payment_gateways, payment_transactions, students, users } from '@/db/schema';
import { requireRoleOrPermission } from '@/lib/permissions-enforcer';
import { getCurrentUniversity } from '@/lib/university-scope';
import { getEnrollmentPaymentPolicy, PAYMENT_POLICY_LABELS } from '@/lib/enrollment-payment-policy';
import { getSetting } from '@/lib/settings';
import PaymentsClient from './PaymentsClient';

export const dynamic = 'force-dynamic';

/**
 * پنل مالی — تراکنش‌های پرداخت آنلاین و درگاه‌ها.
 * فقط تراکنش‌های دانشگاهِ جاری را میبیند (RLS/scope)، و تمام تغییرات از
 * طریق اقداماتِ سمت سرور با قفل/idempotency انجام میشود.
 */
export default async function AdminPaymentsPage() {
  await requireRoleOrPermission(['ADMIN', 'FINANCE', 'FINANCE_EXPERT'], ['finance:view', 'finance:settings']);
  const uni = await getCurrentUniversity().catch(() => null);
  const universityId = uni?.id ?? null;

  if (!universityId) {
    return <div className="card p-6 text-center text-sm text-slate-500">دانشگاه جاری مشخص نیست.</div>;
  }

  const [rows, gateways, policyRaw] = await Promise.all([
    db
      .select({
        id: payment_transactions.id,
        amount: payment_transactions.amount,
        status: payment_transactions.status,
        gatewayStatus: payment_transactions.gatewayStatus,
        bankRefId: payment_transactions.bankRefId,
        authority: payment_transactions.authority,
        description: payment_transactions.description,
        createdAt: payment_transactions.createdAt,
        payerName: payment_transactions.payerName,
        studentId: payment_transactions.studentId,
        studentCode: students.studentCode,
        studentName: users.firstName,
        studentLast: users.lastName,
      })
      .from(payment_transactions)
      .leftJoin(students, eq(students.id, payment_transactions.studentId))
      .leftJoin(users, eq(users.id, students.userId))
      .where(eq(payment_transactions.universityId, universityId))
      .orderBy(desc(payment_transactions.id))
      .limit(200),
    db
      .select()
      .from(payment_gateways)
      .where(eq(payment_gateways.universityId, universityId))
      .orderBy(desc(payment_gateways.sortOrder), payment_gateways.id),
    getEnrollmentPaymentPolicy(universityId),
  ]);

  const provider = await getSetting('PAY_PROVIDER').catch(() => '');

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-base font-extrabold text-slate-800 sm:text-lg"><span aria-hidden="true">💳</span> تراکنش‌های پرداخت آنلاین و درگاه‌ها</h1>
        <p className="mt-1 text-xs text-slate-500">
          سیاست قفل مالی انتخاب واحد: <b>{PAYMENT_POLICY_LABELS[policyRaw]}</b>
          {' · '}درگاهِ تنظیمات: <b>{provider || 'پیکربندی نشده'}</b>
          {' · '}برای تغییر سیاست، به «تنظیمات → شهریه و امور مالی → سیاست قفل مالی انتخاب واحد» بروید.
        </p>
      </div>
      <PaymentsClient
        rows={rows.map(r => ({
          ...r,
          amount: String(r.amount ?? '0'),
          createdAt: r.createdAt ? new Date(r.createdAt).toISOString() : null,
          studentName: `${r.studentName ?? ''} ${r.studentLast ?? ''}`.trim() || '—',
        }))}
        gateways={gateways.map(g => ({
          id: g.id,
          code: g.code,
          title: g.title,
          isActive: !!g.isActive,
          isSandbox: !!g.isSandbox,
          config: JSON.stringify(g.config ?? {}),
        }))}
      />
    </div>
  );
}
