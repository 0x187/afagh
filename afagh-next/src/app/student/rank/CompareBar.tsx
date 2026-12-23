/**
 * نوار مقایسهٔ معدل (G8-د) — کامپوننت نمایشیِ صرفاً Tailwind، بدون هیچ دادهٔ هویتی.
 *
 * فقط همین چیزها به آن می‌رسد: معدل خود دانشجو + آمار تجمیعی گروه
 * (میانگین/رتبه/تعداد/درصدک/بازه). هیچ نام، شناسه یا نمرهٔ فردِ دیگری
 * حتی به‌صورت prop هم به این کامپوننت وارد نمی‌شود.
 */
import { bandLabelFa, formatGpa, formatPercentile, type RankBand } from '@/lib/student-rank-core';
import { faNum } from '@/lib/report-format';

const MAX_GPA = 20;

export type CompareBarProps = {
  /** عنوان کارت مقایسه (مثلاً «گروه هم‌رشته»). */
  title: string;
  /** برچسب دقیقِ دامنهٔ مقایسه از سمت سرور. */
  label: string;
  /** معدل خود دانشجو (null = هنوز نمرهٔ نهایی ندارد). */
  gpa: number | null;
  rank: number | null;
  total: number;
  percentile: number | null;
  band: RankBand;
  averageGpa: number | null;
  deltaFromAverage: number | null;
};

function widthPct(value: number | null, max: number): number {
  if (value === null || !Number.isFinite(value) || max <= 0) return 0;
  return Math.max(0, Math.min(100, (value / max) * 100));
}

const BAND_CHIP: Record<RankBand, string> = {
  TOP: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  ABOVE_AVERAGE: 'bg-sky-100 text-sky-800 border-sky-200',
  NEAR_AVERAGE: 'bg-slate-100 text-slate-700 border-slate-200',
  BELOW_AVERAGE: 'bg-rose-100 text-rose-800 border-rose-200',
  UNKNOWN: 'bg-slate-100 text-slate-500 border-slate-200',
};

function BarRow({
  label,
  value,
  color,
  max,
}: {
  label: string;
  value: number | null;
  color: string;
  max: number;
}) {
  return (
    <div className="flex items-center gap-2">
      <span className="w-[6.5rem] shrink-0 text-2xs font-bold text-slate-600">{label}</span>
      <div className="h-3 flex-1 overflow-hidden rounded-full bg-slate-100 ring-1 ring-slate-200" dir="ltr">
        <div
          className={`h-full rounded-full ${color}`}
          style={{ width: `${widthPct(value, max)}%` }}
        />
      </div>
      <span className="w-12 shrink-0 text-2xs font-black text-slate-800 text-left" dir="ltr">
        {value === null ? '—' : faNum(formatGpa(value))}
      </span>
    </div>
  );
}

/** کارت مقایسهٔ یک دامنه (هم‌رشته یا کل دانشگاه) با نوارهای مقیاس‌دار. */
export default function CompareBar(props: CompareBarProps) {
  const { title, label, gpa, rank, total, percentile, band, averageGpa, deltaFromAverage } = props;
  const empty = total <= 0;

  const deltaText =
    deltaFromAverage === null
      ? '—'
      : deltaFromAverage > 0
        ? `+${faNum(deltaFromAverage.toFixed(2))}`
        : faNum(deltaFromAverage.toFixed(2));

  return (
    <section className="card !p-4 bg-white border border-slate-200 shadow-sm space-y-3">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
        <h3 className="text-sm font-extrabold text-slate-800">{title}</h3>
        <span className={`rounded-full border px-2 py-0.5 text-3xs font-black ${BAND_CHIP[band]}`}>
          {bandLabelFa(band)}
        </span>
      </header>
      <p className="text-3xs font-bold text-slate-500">{label}</p>

      {empty ? (
        <p className="rounded-lg bg-slate-50 p-3 text-2xs leading-6 text-slate-500">
          برای این دامنه هنوز دادهٔ مقایسه‌ای ثبت نشده است؛ به‌همین دلیل رتبه و میانگین نمایش داده نمی‌شود.
        </p>
      ) : (
        <>
          {/* آمار تجمیعی — فقط عدد؛ بدون هیچ هویتی از دیگران */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <Stat label="رتبهٔ شما" value={rank === null ? '—' : `${faNum(rank)} از ${faNum(total)}`} />
            <Stat label="تعداد دارای معدل" value={faNum(total)} />
            <Stat label="درصدک" value={percentile === null ? '—' : faNum(formatPercentile(percentile))} />
            <Stat label="اختلاف با میانگین" value={deltaText} />
          </div>

          {/* نوارهای مقایسه روی یک مقیاس مشترک ۰ تا ۲۰ */}
          <div className="space-y-2 rounded-xl bg-slate-50/80 p-3 ring-1 ring-slate-100">
            <BarRow label="معدل شما" value={gpa} color="bg-emerald-500" max={MAX_GPA} />
            <BarRow label="میانگین گروه" value={averageGpa} color="bg-slate-400" max={MAX_GPA} />
            <div className="flex items-center gap-2">
              <span className="w-[6.5rem] shrink-0 text-2xs font-bold text-slate-600">درصدک شما</span>
              <div className="h-3 flex-1 overflow-hidden rounded-full bg-slate-100 ring-1 ring-slate-200" dir="ltr">
                <div
                  className="h-full rounded-full bg-indigo-500"
                  style={{ width: `${widthPct(percentile, 100)}%` }}
                />
              </div>
              <span className="w-12 shrink-0 text-2xs font-black text-slate-800 text-left" dir="ltr">
                {percentile === null ? '—' : faNum(formatPercentile(percentile))}
              </span>
            </div>
            <p className="text-3xs font-bold text-slate-400">
              مقیاس نوارها: ۰ تا ۲۰ (معدل) و ۰ تا ۱۰۰ (درصدک)؛ هرچه بلندتر، بالاتر.
            </p>
          </div>
        </>
      )}
    </section>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-slate-100 bg-white p-2 text-center">
      <div className="text-3xs font-bold text-slate-500">{label}</div>
      <div className="text-sm font-black text-slate-800" dir="rtl">{value}</div>
    </div>
  );
}
