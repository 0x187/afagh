/**
 * تحلیل آزمون — خالص و قابل تست.
 *
 * p-value (شاخص سختی) و شاخص تمایز (تفاوت نسبت درستیِ ۲۷٪ بالا و پایین بر
 * اساس نمرهٔ کل) — همان تعریف کلاسیک روان‌سنجی. با دادهٔ پاسخِ فاز ۳ جمع
 * می‌شود؛ بعداً همین داده پایهٔ کالیبراسیون CAT (فاز ۷) است.
 */

export interface AnalysisRow {
  questionId: number;
  /** null = هنوز تصحیح نشده (تشریحی) */
  score: number | null;
  maxScore: number;
  /** null = نوع غیرعینی یا بی‌پاسخ */
  correct: boolean | null;
  /** نمرهٔ کل همان تلاش — برای شاخص تمایز */
  attemptTotal: number;
  /** گزینه(های) انتخابی (فقط MCQ/TF) برای تحلیل distractor */
  selected?: string | readonly string[];
}

export interface ItemStat {
  questionId: number;
  answered: number;
  correctCount: number;
  /** نسبت درستی ۰..۱ — null وقتی پاسخ عینی ندارد */
  pValue: number | null;
  /** تمایز ۱..+۱ — null برای n کوچک */
  discrimination: number | null;
  avgScore: number;
  maxScore: number;
  manualPending: number;
  optionCounts: Record<string, number>;
}

const round3 = (n: number) => Math.round((n + Number.EPSILON) * 1000) / 1000;

export function analyzeItems(rows: readonly AnalysisRow[]): ItemStat[] {
  const byQ = new Map<number, AnalysisRow[]>();
  for (const r of rows) {
    const list = byQ.get(r.questionId) ?? [];
    list.push(r);
    byQ.set(r.questionId, list);
  }

  const out: ItemStat[] = [];
  for (const [questionId, list] of byQ) {
    const answeredRows = list.filter(r => r.score != null);
    const objective = answeredRows.filter(r => r.correct != null);
    const correctCount = objective.filter(r => r.correct === true).length;

    let pValue: number | null = null;
    if (objective.length > 0) pValue = round3(correctCount / objective.length);

    // شاخص تمایز: ۲۷٪ بالا و پایین بر اساس نمرهٔ کل تلاش
    let discrimination: number | null = null;
    if (objective.length >= 10) {
      const sorted = [...objective].sort((a, b) => b.attemptTotal - a.attemptTotal);
      const k = Math.max(1, Math.floor(sorted.length * 0.27));
      if (sorted.length >= 2 * k) {
        const top = sorted.slice(0, k);
        const bottom = sorted.slice(sorted.length - k);
        const topRate = top.filter(r => r.correct === true).length / k;
        const bottomRate = bottom.filter(r => r.correct === true).length / k;
        discrimination = round3(topRate - bottomRate);
      }
    }

    const optionCounts: Record<string, number> = {};
    for (const r of answeredRows) {
      const selected = Array.isArray(r.selected) ? r.selected : (r.selected ? [r.selected] : []);
      for (const s of selected) if (s) optionCounts[s] = (optionCounts[s] ?? 0) + 1;
    }

    const avg = answeredRows.length
      ? answeredRows.reduce((s, r) => s + (r.score ?? 0), 0) / answeredRows.length
      : 0;

    out.push({
      questionId,
      answered: answeredRows.length,
      correctCount,
      pValue,
      discrimination,
      avgScore: round3(avg),
      maxScore: list[0]?.maxScore ?? 0,
      manualPending: list.filter(r => r.score == null).length,
      optionCounts,
    });
  }
  return out.sort((a, b) => a.questionId - b.questionId);
}

/** توزیع نمره در بازه‌های ۲۰٪ (نسبت به maxScore). */
export function scoreDistribution(
  entries: readonly { score: number; maxScore: number }[],
): { bucket: string; count: number }[] {
  const buckets = ['۰–۲۰٪', '۲۰–۴۰٪', '۴۰–۶۰٪', '۶۰–۸۰٪', '۸۰–۱۰۰٪'];
  const counts = [0, 0, 0, 0, 0];
  for (const e of entries) {
    if (e.maxScore <= 0) continue;
    const pct = (e.score / e.maxScore) * 100;
    const i = Math.min(4, Math.floor(pct / 20));
    counts[i]! += 1;
  }
  return buckets.map((bucket, i) => ({ bucket, count: counts[i] as number }));
}

export interface ExamSummary {
  attempts: number;
  graded: number;
  avgPercentage: number | null;
  passRate: number | null;
  manualPending: number;
}

export function examSummaryOf(
  attempts: readonly { status: string; score: number | null; maxScore: number | null; percentage: number | null; passed: boolean | null }[],
  passScoreEnabled: boolean,
): ExamSummary {
  const gradedRows = attempts.filter(a => a.status === 'GRADED' || a.status === 'PUBLISHED');
  const withPct = gradedRows.filter(a => a.percentage != null);
  const avgPercentage = withPct.length
    ? round3(withPct.reduce((s, a) => s + (a.percentage ?? 0), 0) / withPct.length)
    : null;
  const passRate = passScoreEnabled && gradedRows.length
    ? round3(gradedRows.filter(a => a.passed === true).length / gradedRows.length)
    : null;
  return {
    attempts: attempts.length,
    graded: gradedRows.length,
    avgPercentage,
    passRate,
    manualPending: attempts.filter(a => a.status === 'SUBMITTED').length,
  };
}
