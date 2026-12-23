import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';

import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { getStudentAccess, getStudentRank, type RankResult } from '@/lib/edu-api';
import { faDigits } from '@/lib/fa';

// ═══ Wave E student pages — ports of student/access and student/rank.
// Rank shows aggregate statistics only; no other student's data. ═══

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  ok: { label: 'مجاز', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  blocked: { label: 'مسدود', cls: 'bg-rose-50 text-rose-800 border-rose-200' },
  info: { label: 'اطلاع', cls: 'bg-slate-50 text-slate-700 border-slate-200' },
};

export function StudentAccessPage() {
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['student-access'],
    queryFn: getStudentAccess,
    staleTime: 30_000,
  });
  if (isLoading) return <Skeleton className="h-64 w-full" />;
  if (isError || !data) {
    return (
      <Card><CardContent className="bg-rose-50 py-4 text-center text-sm font-bold text-rose-800">
        {(error as Error | null)?.message ?? 'خواندن دسترسی‌ها ناموفق بود.'}
      </CardContent></Card>
    );
  }
  if (data.notFound) {
    return (
      <Card><CardContent className="p-6 text-center text-muted-foreground">
        پروندهٔ دانشجویی یافت نشد.
      </CardContent></Card>
    );
  }
  const cards = data.cards;
  return (
    <div className="space-y-4">
      <Card><CardContent className="p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-extrabold">دسترسی‌ها و قواعد فعال من</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              وضعیت ثبت هر نوع درخواست بر اساس قواعد تعریف‌شده برای دانشگاه شما و وضعیت پروندهٔ شما.
            </p>
          </div>
          <Link to="/student/requests"
            className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-bold text-emerald-800 hover:bg-emerald-100">
            میز خدمات و ثبت درخواست
          </Link>
        </div>
        <div className="mt-3 flex flex-wrap gap-2 text-xs font-bold">
          <span className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-emerald-800">
            مجاز: {faDigits(String(data.allowedCount))}
          </span>
          <span className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-rose-800">
            مسدود: {faDigits(String(cards.length - data.allowedCount))}
          </span>
          <span className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-slate-700">
            کل فرآیندهای قابل مشاهده: {faDigits(String(cards.length))}
          </span>
        </div>
      </CardContent></Card>

      {cards.length === 0 ? (
        <Card><CardContent className="p-6 text-center text-muted-foreground">
          فرآیند فعالی برای نمایش وجود ندارد.
        </CardContent></Card>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {cards.map((c) => (
            <Card key={c.id}><CardContent className="p-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="font-extrabold">{c.title}</h2>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {c.category} · کد: {c.code}
                  </p>
                </div>
                <span className={`shrink-0 rounded-lg border px-2 py-1 text-xs font-extrabold ${
                  c.evaluation.allowed
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    : 'border-rose-200 bg-rose-50 text-rose-800'
                }`}>
                  {c.evaluation.allowed ? 'ثبت مجاز' : 'ثبت مسدود'}
                </span>
              </div>
              <ul className="mt-3 space-y-2">
                {c.evaluation.rules.map((rule) => {
                  const badge = STATUS_BADGE[rule.status] ?? STATUS_BADGE.info;
                  return (
                    <li key={rule.key} className="rounded-xl border border-border/60 bg-muted/40 p-2.5 text-sm">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold">{rule.label}</span>
                        <span className={`shrink-0 rounded-md border px-1.5 py-0.5 text-xs font-extrabold ${badge.cls}`}>
                          {badge.label}
                        </span>
                      </div>
                      <p className="mt-1 text-xs leading-6 text-muted-foreground">{rule.reason}</p>
                    </li>
                  );
                })}
              </ul>
              <p className="mt-3 text-xs font-bold text-muted-foreground">{c.evaluation.summary}</p>
            </CardContent></Card>
          ))}
        </div>
      )}
    </div>
  );
}

// ── Rank ──

function formatGpa(gpa: number | null): string {
  if (gpa === null || !Number.isFinite(gpa)) return '—';
  return faDigits(gpa.toFixed(2));
}
function formatPercentile(p: number | null): string {
  if (p === null || !Number.isFinite(p)) return '—';
  return `${faDigits(String(Math.round(p)))}٪`;
}
function faNum(v: number): string {
  return faDigits(String(v));
}
function widthPct(value: number | null, max: number): number {
  if (value === null || !Number.isFinite(value) || max <= 0) return 0;
  return Math.max(0, Math.min(100, (value / max) * 100));
}

const BAND_CHIP: Record<string, string> = {
  TOP: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  ABOVE_AVERAGE: 'bg-sky-100 text-sky-800 border-sky-200',
  NEAR_AVERAGE: 'bg-slate-100 text-slate-700 border-slate-200',
  BELOW_AVERAGE: 'bg-rose-100 text-rose-800 border-rose-200',
  UNKNOWN: 'bg-slate-100 text-slate-500 border-slate-200',
};

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-border/60 bg-white p-2 text-center">
      <div className="text-[10px] font-bold text-slate-500">{label}</div>
      <div className="text-sm font-black text-slate-800" dir="rtl">{value}</div>
    </div>
  );
}

function BarRow({ label, value, color, max }: {
  label: string; value: number | null; color: string; max: number;
}) {
  return (
    <div className="flex items-center gap-2">
      <span className="w-[6.5rem] shrink-0 text-[11px] font-bold text-slate-600">{label}</span>
      <div className="h-3 flex-1 overflow-hidden rounded-full bg-slate-100 ring-1 ring-slate-200" dir="ltr">
        <div className={`h-full rounded-full ${color}`} style={{ width: `${widthPct(value, max)}%` }} />
      </div>
      <span className="w-12 shrink-0 text-left text-[11px] font-black text-slate-800" dir="ltr">
        {value === null ? '—' : formatGpa(value)}
      </span>
    </div>
  );
}

function CompareBar({ title, result }: { title: string; result: RankResult }) {
  const { label, gpa, rank, total, percentile, band, bandLabel, averageGpa, deltaFromAverage } = result;
  const empty = total <= 0;
  const deltaText = deltaFromAverage === null
    ? '—'
    : deltaFromAverage > 0
      ? `+${faDigits(deltaFromAverage.toFixed(2))}`
      : faDigits(deltaFromAverage.toFixed(2));
  return (
    <Card><CardContent className="space-y-3 p-4">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-2">
        <h3 className="text-sm font-extrabold">{title}</h3>
        <span className={`rounded-full border px-2 py-0.5 text-[10px] font-black ${BAND_CHIP[band] ?? BAND_CHIP.UNKNOWN}`}>
          {bandLabel}
        </span>
      </header>
      <p className="text-[11px] font-bold text-muted-foreground">{label}</p>
      {empty ? (
        <p className="rounded-lg bg-muted/50 p-3 text-[11px] leading-6 text-muted-foreground">
          برای این دامنه هنوز دادهٔ مقایسه‌ای ثبت نشده است؛ به‌همین دلیل رتبه و میانگین نمایش داده نمی‌شود.
        </p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Stat label="رتبهٔ شما" value={rank === null ? '—' : `${faNum(rank)} از ${faNum(total)}`} />
            <Stat label="تعداد دارای معدل" value={faNum(total)} />
            <Stat label="درصدک" value={percentile === null ? '—' : formatPercentile(percentile)} />
            <Stat label="اختلاف با میانگین" value={deltaText} />
          </div>
          <div className="space-y-2 rounded-xl bg-slate-50/80 p-3 ring-1 ring-slate-100">
            <BarRow label="معدل شما" value={gpa} color="bg-emerald-500" max={20} />
            <BarRow label="میانگین گروه" value={averageGpa} color="bg-slate-400" max={20} />
            <div className="flex items-center gap-2">
              <span className="w-[6.5rem] shrink-0 text-[11px] font-bold text-slate-600">درصدک شما</span>
              <div className="h-3 flex-1 overflow-hidden rounded-full bg-slate-100 ring-1 ring-slate-200" dir="ltr">
                <div className="h-full rounded-full bg-indigo-500"
                  style={{ width: `${widthPct(percentile, 100)}%` }} />
              </div>
              <span className="w-12 shrink-0 text-left text-[11px] font-black text-slate-800" dir="ltr">
                {percentile === null ? '—' : formatPercentile(percentile)}
              </span>
            </div>
            <p className="text-[10px] font-bold text-slate-400">
              مقیاس نوارها: ۰ تا ۲۰ (معدل) و ۰ تا ۱۰۰ (درصدک)؛ هرچه بلندتر، بالاتر.
            </p>
          </div>
        </>
      )}
    </CardContent></Card>
  );
}

function StatCell({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl border border-slate-100 bg-white p-3 text-center shadow-sm">
      <div className="text-[10px] font-bold text-slate-500">{label}</div>
      <div className="mt-0.5 text-lg font-black text-slate-800" dir="rtl">{value}</div>
      {hint ? <div className="mt-0.5 text-[10px] font-bold text-slate-400">{hint}</div> : null}
    </div>
  );
}

export function StudentRankPage() {
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['student-rank'],
    queryFn: getStudentRank,
    staleTime: 30_000,
    retry: false,
  });
  if (isLoading) return <Skeleton className="h-64 w-full" />;
  if (isError || !data) {
    return (
      <Card><CardContent className="p-6 text-center text-sm font-bold text-muted-foreground">
        {(error as Error | null)?.message ?? 'پروندهٔ دانشجویی یافت نشد.'}
      </CardContent></Card>
    );
  }
  const hasGpa = data.my.gpa !== null;
  return (
    <div className="space-y-4" dir="rtl">
      <section className="space-y-3 rounded-xl border-0 bg-gradient-to-r from-emerald-800 to-teal-900 p-4 text-white shadow-md">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-extrabold"><span aria-hidden="true">📊</span> رتبه و مقایسهٔ معدل</h2>
            <p className="mt-0.5 text-xs text-emerald-200">
              معدل شما بر پایهٔ واحد درس و فقط بر اساس نمرات نهاییِ ثبت‌شده محاسبه می‌شود.
            </p>
          </div>
          <span className="rounded-lg border border-white/25 bg-white/15 px-2.5 py-1 text-[11px] font-black">
            {hasGpa ? `معدل کل: ${formatGpa(data.my.gpa)}` : 'معدل: ثبت نشده'}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          <StatCell label="معدل کل شما" value={hasGpa ? formatGpa(data.my.gpa) : '—'} hint="از ۲۰" />
          <StatCell label="واحدِ لحاظ‌شده در معدل" value={faNum(data.my.gradedUnits)} hint="واحد" />
          <StatCell label="درسِ لحاظ‌شده" value={faNum(data.my.countedCourses)} hint="عنوان درسی" />
        </div>
        {!hasGpa && (
          <p className="rounded-lg border border-white/20 bg-white/10 p-2.5 text-[11px] leading-6 text-emerald-50">
            هنوز نمرهٔ نهایی برای شما ثبت نشده است؛ به‌محض قطعی‌شدن نمرات، معدل و رتبهٔ شما همین‌جا نمایش داده می‌شود.
          </p>
        )}
        <p className="text-[11px] leading-6 text-emerald-200">
          فرمول: میانگینِ وزنیِ نمرات (نمره × واحد) تقسیم بر جمع واحدهای همان نمرات — فقط وضعیت‌های
          «نهایی‌شده / معاف / قبولِ بدون نمره» و دروسِ دارای اثر در معدل لحاظ می‌شوند.
        </p>
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <CompareBar title="مقایسه با گروه هم‌رشته" result={data.major} />
        <CompareBar title="مقایسه با کل دانشگاه" result={data.university} />
      </div>

      <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-[11px] leading-6 text-slate-600">
        <span aria-hidden="true">🔒</span> <b className="text-slate-800">حریم خصوصی:</b> این صفحه فقط آمار تجمیعیِ گروه (میانگین، تعداد، رتبه و درصدک)
        را نشان می‌دهد؛ نام، شمارهٔ دانشجویی یا نمرهٔ هیچ دانشجوی دیگری در محاسبه یا نمایش افشا نمی‌شود.
        رتبه‌ها با تساویِ معدل، رتبهٔ مشترک می‌گیرند (مثلاً دو نفر با معدل یکسان هر دو رتبهٔ ۲ را می‌گیرند).
      </div>

      <p className="text-[11px] font-bold text-slate-400">
        دامنهٔ مقایسه: «هم‌رشته» یعنی همان دانشگاه، همان رشته و همان مقطع؛ «کل دانشگاه» یعنی همهٔ
        دانشجویان همان دانشگاه که معدل معتبر دارند.
      </p>
    </div>
  );
}
