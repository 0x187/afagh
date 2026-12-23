/**
 * منطق خالص پرچم «شهریهپرداز» کد‌های دوره — بدون DB، بدون React.
 *
 * قرارداد (ماتریس ۱ سند TUITION-APPLY-MATRIX-DESIGN-V1):
 *   • studyingMode تهی/نامشخص → مشمول (fail-closed به رفتار فعلی)
 *   • جدول course_modes خالی → همه مشمول
 *   • کد دوره بدون رکورد → مشمول
 *   • رکورد با appliesTuition = 0 → معاف
 */
export interface CourseModeRow {
  code: string;
  appliesTuition: number | string | null;
}

export function tuitionAppliesForMode(
  modeCode: string | null | undefined,
  rows: readonly CourseModeRow[] | null | undefined,
): boolean {
  const m = String(modeCode ?? '').trim().toLowerCase();
  if (!m) return true;
  if (!rows || rows.length === 0) return true;
  const hit = rows.find((r) => String(r.code ?? '').trim().toLowerCase() === m);
  if (!hit) return true;
  return Number(hit.appliesTuition) !== 0;
}
