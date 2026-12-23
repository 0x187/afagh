// Professor grades core — port of Next professor/grades/grades-core.ts
// (rubric presets, group bonus, distribution, class stats). Rubric is
// client-side in Next too (no server rubric table); it caps component
// inputs/totals locally while component scores persist via the Go API.

export interface RubricWeights {
  midterm: number;
  homework: number;
  participation: number;
  practical: number;
  finalExam: number;
}

export const DEFAULT_RUBRIC: RubricWeights = {
  midterm: 5, homework: 3, participation: 2, practical: 0, finalExam: 10,
};

export const RUBRIC_PRESETS: { key: string; label: string; rubric: RubricWeights }[] = [
  { key: 'STANDARD_THEORY', label: 'نظری استاندارد', rubric: { midterm: 6, homework: 4, participation: 0, practical: 0, finalExam: 10 } },
  { key: 'BALANCED', label: 'متوازن', rubric: { midterm: 5, homework: 3, participation: 2, practical: 0, finalExam: 10 } },
  { key: 'PRACTICAL_HEAVY', label: 'عملی‌محور', rubric: { midterm: 3, homework: 3, participation: 2, practical: 7, finalExam: 5 } },
  { key: 'FINAL_HEAVY', label: 'پایان‌ترم‌محور', rubric: { midterm: 4, homework: 0, participation: 0, practical: 0, finalExam: 16 } },
];

export const rubricTotal = (r: RubricWeights): number =>
  r.midterm + r.homework + r.participation + r.practical + r.finalExam;

export const isRubricValid = (r: RubricWeights): boolean => rubricTotal(r) === 20;

/** Group bonus (+0.5): non-co-taught adds to finalExam capped by rubric;
 *  co-taught adds to the current professor's theory/lab score capped at 20. */
export function bonusTarget(
  student: { finalExamScore: number | null; theoryProfScore: number | null; labProfScore: number | null },
  offering: { isCoTaught: boolean; coTaughtRole: string | null },
  rubric: RubricWeights,
  bonus = 0.5,
): { field: 'finalExamScore' | 'theoryProfScore' | 'labProfScore'; value: number } {
  if (offering.isCoTaught) {
    const field = offering.coTaughtRole === 'LAB' ? 'labProfScore' : 'theoryProfScore';
    return { field, value: Math.min(20, (student[field] ?? 0) + bonus) };
  }
  return {
    field: 'finalExamScore',
    value: Math.min(rubric.finalExam, (student.finalExamScore ?? 0) + bonus),
  };
}

/** Distribution buckets over graded students (Next computeDistribution). */
export function computeDistribution(grades: (number | null)[]) {
  let excellent = 0; let good = 0; let fair = 0; let fail = 0;
  for (const g of grades) {
    if (g == null) continue;
    if (g >= 17) excellent++;
    else if (g >= 14) good++;
    else if (g >= 10) fair++;
    else fail++;
  }
  return { excellent, good, fair, fail };
}

/** Class stats (Next computeClassStats): average divides by ALL students,
 *  ungraded count as 0. */
export function computeClassStats(grades: (number | null)[]) {
  const passed = grades.filter((g) => (g ?? 0) >= 10).length;
  const failed = grades.filter((g) => g != null && g < 10).length;
  const average = grades.length > 0
    ? Number((grades.reduce<number>((acc, g) => acc + (g ?? 0), 0) / grades.length).toFixed(2))
    : 0;
  return { passed, failed, average };
}

/** Appeal component total with DEFAULT_RUBRIC caps (server recomputes too). */
export function appealComponentsTotal(c: Partial<Record<keyof RubricWeights, string>>): number | null {
  let sum = 0;
  let seen = false;
  (Object.keys(DEFAULT_RUBRIC) as (keyof RubricWeights)[]).forEach((k) => {
    const raw = c[k];
    if (raw === undefined || raw.trim() === '') return;
    const v = Number(raw);
    if (!Number.isFinite(v) || v < 0) return;
    sum += Math.min(v, DEFAULT_RUBRIC[k]);
    seen = true;
  });
  return seen ? Math.min(20, Math.round(sum * 100) / 100) : null;
}
