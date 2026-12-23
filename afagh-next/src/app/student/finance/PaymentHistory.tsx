import { toJalaliFromDate, faDigits } from '@/lib/calendar';

/**
 * تاریخچهٔ تراکنش‌های پرداخت آنلاین دانشجو — فقط ردیف‌های خودِ او.
 * مبلغ، وضعیت و شمارهٔ پیگیریِ درگاه را نشان می‌دهد؛ ردیف دفتر مالی جداگانه
 * در صورت حساب (`FinancialTranscript`) قابل مشاهده است.
 */
export default function PaymentHistory({
  rows,
}: {
  rows: {
    id: number;
    createdAt: Date | string | null;
    amount: string | number | null;
    status: string | null;
    gatewayStatus: string | null;
    bankRefId: string | null;
    authority: string | null;
    description: string | null;
  }[];
}) {
  const labels: Record<string, string> = {
    INITIATED: 'آغاز شده',
    REDIRECTED: 'ارسال به درگاه',
    VERIFIED: 'تأیید و ثبت شده',
    FAILED: 'ناموفق',
    CANCELLED: 'لغو شده',
    EXPIRED: 'منقضی شده',
  };
  const fa = (n: number | string | null) => faDigits(Math.round(Number(n || 0)).toLocaleString('en-US'));
  const date = (d: Date | string | null) => {
    if (!d) return '—';
    const dt = d instanceof Date ? d : new Date(d);
    if (Number.isNaN(dt.getTime())) return '—';
    const { jy, jm, jd } = toJalaliFromDate(dt);
    return faDigits(`${jy}/${String(jm).padStart(2, '0')}/${String(jd).padStart(2, '0')}`);
  };

  return (
    <section className="card print:hidden mt-4 p-4">
      <h2 className="font-extrabold text-slate-800 text-sm"><span aria-hidden="true">🧾</span> تراکنش‌های پرداخت آنلاین من</h2>
      {rows.length === 0 ? (
        <p className="mt-2 text-xs text-slate-500">هنوز پرداخت آنلاینی ثبت نشده است.</p>
      ) : (
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-right text-xs rt">
              <caption className="sr-only">جدول سابقه پرداخت‌ها</caption>
            <thead className="bg-slate-50 text-slate-700">
              <tr>
                <th scope="col" className="p-2 font-bold">تاریخ</th>
                <th scope="col" className="p-2 font-bold">توضیح</th>
                <th scope="col" className="p-2 font-bold">مبلغ (ریال)</th>
                <th scope="col" className="p-2 font-bold">وضعیت</th>
                <th scope="col" className="p-2 font-bold">کد پیگیری</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(r => (
                <tr key={r.id} className="border-t border-slate-100 align-top">
                  <td className="whitespace-nowrap p-2">{date(r.createdAt)}</td>
                  <td className="max-w-[18rem] p-2 break-words">{r.description || 'پرداخت آنلاین شهریه'}</td>
                  <td className="whitespace-nowrap p-2 font-bold">{fa(r.amount)}</td>
                  <td className="whitespace-nowrap p-2 font-bold">
                    <span className={r.status === 'VERIFIED' ? 'text-emerald-700' : r.status === 'FAILED' || r.status === 'CANCELLED' ? 'text-rose-700' : 'text-amber-700'}>
                      {labels[r.status ?? ''] || r.status || '—'}
                    </span>
                  </td>
                  <td className="max-w-[12rem] p-2 font-mono text-3xs" dir="ltr">
                    <span className="block truncate" title={r.bankRefId || r.authority || undefined}>
                      {r.bankRefId || r.authority || '—'}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
