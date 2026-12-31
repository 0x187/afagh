/**
 * صفحهٔ «رتبه و مقایسهٔ معدل دانشجو» (G8-د).
 *
 * - گیت نقش: requireRole(['STUDENT']) (علاوه بر گیت layout).
 * - داده از اکشن خواندنیِ سرور `getMyRankSnapshot` می‌آید؛ هیچ نوشتنی در کار نیست.
 * - خروجی صرفاً آمار تجمیعیِ خودِ دانشجو است: نام/نمرهٔ هیچ دانشجوی دیگری
 *   نه در payload می‌آید و نه در UI.
 */
import SubHeader from '@/components/SubHeader';
import { requireRole } from '@/lib/auth';
import { faNum } from '@/lib/report-format';
import { formatGpa } from '@/lib/student-rank-core';
import { getMyRankSnapshot, type RankSnapshot } from './actions';
import CompareBar from './CompareBar';

export const dynamic = 'force-dynamic';

function StatCell({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl border border-slate-100 bg-white p-3 text-center shadow-sm">
      <div className="text-3xs font-bold text-slate-500">{label}</div>
      <div className="mt-0.5 text-lg font-black text-slate-800" dir="rtl">{value}</div>
      {hint ? <div className="mt-0.5 text-3xs font-bold text-slate-400">{hint}</div> : null}
    </div>
  );
}

function MySummary({ snap }: { snap: RankSnapshot }) {
  const hasGpa = snap.my.gpa !== null;
  return (
    <div className="space-y-3">
      <SubHeader
        eyebrow="کارتابل دانشجو"
        titleLevel={1}
        title="رتبه و مقایسهٔ معدل"
        subtitle="معدل شما بر پایهٔ واحد درس و فقط بر اساس نمرات نهاییِ ثبت‌شده محاسبه می‌شود."
        meta={<span className="rounded-lg bg-emerald-50 border border-emerald-200 px-2.5 py-1 text-2xs font-black text-emerald-900 dark:bg-emerald-950 dark:border-emerald-800 dark:text-emerald-200">{hasGpa ? `معدل کل: ${faNum(formatGpa(snap.my.gpa))}` : 'معدل: ثبت نشده'}</span>}
      />

      <section className="card !p-4 space-y-3">
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
        <StatCell label="معدل کل شما" value={hasGpa ? faNum(formatGpa(snap.my.gpa)) : '—'} hint="از ۲۰" />
        <StatCell label="واحدِ لحاظ‌شده در معدل" value={faNum(snap.my.gradedUnits)} hint="واحد" />
        <StatCell label="درسِ لحاظ‌شده" value={faNum(snap.my.countedCourses)} hint="عنوان درسی" />
      </div>

      {!hasGpa && (
        <p className="rounded-lg bg-white/10 border border-white/20 p-2.5 text-2xs leading-6 text-slate-700 dark:text-slate-300">
          هنوز نمرهٔ نهایی برای شما ثبت نشده است؛ به‌محض قطعی‌شدن نمرات، معدل و رتبهٔ شما همین‌جا نمایش داده می‌شود.
        </p>
      )}

      <p className="text-3xs leading-6 text-slate-500 dark:text-slate-400">
        فرمول: میانگینِ وزنیِ نمرات (نمره × واحد) تقسیم بر جمع واحدهای همان نمرات — فقط وضعیت‌های
        «نهایی‌شده / معاف / قبولِ بدون نمره» و دروسِ دارای اثر در معدل لحاظ می‌شوند.
      </p>
      </section>
    </div>
  );
}

export default async function StudentRankPage() {
  await requireRole(['STUDENT']);
  const snapshot = await getMyRankSnapshot();

  if (!snapshot.ok) {
    return (
      <div className="card p-6 text-center text-sm font-bold text-slate-600">{snapshot.error}</div>
    );
  }

  return (
    <div className="space-y-4" dir="rtl">
      <MySummary snap={snapshot} />

      <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-3">
        <CompareBar
          title="مقایسه با گروه هم‌رشته"
          label={snapshot.major.label}
          gpa={snapshot.major.gpa}
          rank={snapshot.major.rank}
          total={snapshot.major.total}
          percentile={snapshot.major.percentile}
          band={snapshot.major.band}
          averageGpa={snapshot.major.averageGpa}
          deltaFromAverage={snapshot.major.deltaFromAverage}
        />
        <CompareBar
          title="مقایسه با هم‌ورودی‌ها"
          label={snapshot.cohort.label}
          gpa={snapshot.cohort.gpa}
          rank={snapshot.cohort.rank}
          total={snapshot.cohort.total}
          percentile={snapshot.cohort.percentile}
          band={snapshot.cohort.band}
          averageGpa={snapshot.cohort.averageGpa}
          deltaFromAverage={snapshot.cohort.deltaFromAverage}
        />
        <CompareBar
          title="مقایسه با کل دانشگاه"
          label={snapshot.university.label}
          gpa={snapshot.university.gpa}
          rank={snapshot.university.rank}
          total={snapshot.university.total}
          percentile={snapshot.university.percentile}
          band={snapshot.university.band}
          averageGpa={snapshot.university.averageGpa}
          deltaFromAverage={snapshot.university.deltaFromAverage}
        />
      </div>

      {/* حریم خصوصی: فقط آمار تجمیعی؛ هیچ نام/نمره‌ای از دیگران */}
      <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-2xs leading-6 text-slate-600">
        
        <span aria-hidden="true">🔒</span> <b className="text-slate-800">حریم خصوصی:</b> این صفحه فقط آمار تجمیعیِ گروه (میانگین، تعداد، رتبه و درصدک)
        را نشان می‌دهد؛ نام، شمارهٔ دانشجویی یا نمرهٔ هیچ دانشجوی دیگری در محاسبه یا نمایش افشا نمی‌شود.
        رتبه‌ها با تساویِ معدل، رتبهٔ مشترک می‌گیرند (مثلاً دو نفر با معدل یکسان هر دو رتبهٔ ۲ را می‌گیرند).
      </div>

      <p className="text-3xs font-bold text-slate-400">
        دامنهٔ مقایسه: «هم‌رشته» یعنی همان دانشگاه، همان رشته و همان مقطع؛ «هم‌ورودی» یعنی همان
        دانشگاه و همان سال/نیمسال ورود (همهٔ رشته‌ها)؛ «کل دانشگاه» یعنی همهٔ دانشجویان همان
        دانشگاه که معدل معتبر دارند.
      </p>
    </div>
  );
}
