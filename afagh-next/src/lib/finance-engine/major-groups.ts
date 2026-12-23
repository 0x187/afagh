/**
 * گروه‌بندیِ رکورد‌های تکراریِ رشته.
 *
 * جدولِ `majors` برای یک نامِ واحد، چند رکورد دارد (ورودِ کهنهٔ سما):
 * «الکتروتکنيک» سه رکورد با همان مقطع، و «حسابداري» هفت رکورد با چهار
 * مقطعِ متفاوت. کاربر در فهرستِ کشویی نام را چند بار می‌دید و با انتخابِ
 * یکی، بقیهٔ دانشجویانِ همان رشته از کارتابل حذف می‌شدند.
 *
 * این ماژول خالص است (بدون DB) تا قابلِ آزمون باشد.
 */

export interface MajorGroupRow {
  id: number;
  name: string;
  degreeLevelId: number | null;
  degreeTitle: string | null;
  /** شمارِ دانشجویانِ این رکورد. */
  cnt: number;
}

export interface MajorOption {
  /** شناسهٔ نماینده — در URL همین می‌رود و سرور گروه را باز می‌کند. */
  id: number;
  title: string;
  /** برچسبِ نمایشی (نام + مقطع، وقتی نام در چند مقطع آمده باشد). */
  label: string;
  degreeTitle: string | null;
  /** شمارِ دانشجویانِ کلِ گروه. */
  studentCount: number;
  /** همهٔ شناسه‌های هم‌نام در همین مقطع. */
  ids: number[];
}

/**
 * هر «نام + مقطع» یک گروه می‌شود. نماینده = رکوردی که بیشترین دانشجو را
 * دارد (شکستِ تساوی: شناسهٔ کوچک‌تر) تا انتخابِ کاربر بیشترین دانشجو را
 * پوشش دهد.
 */
export function groupMajorRows(rows: MajorGroupRow[]): MajorOption[] {
  const groups = new Map<string, MajorGroupRow[]>();
  for (const r of rows) {
    const key = `${r.name}${r.degreeLevelId ?? 0}`;
    const arr = groups.get(key) || [];
    arr.push(r);
    groups.set(key, arr);
  }
  const options: MajorOption[] = [];
  for (const [, group] of groups) {
    const sorted = [...group].sort((a, b) => b.cnt - a.cnt || a.id - b.id);
    const rep = sorted[0];
    options.push({
      id: rep.id,
      title: rep.name,
      label: rep.name,
      degreeTitle: rep.degreeTitle,
      studentCount: sorted.reduce((s, r) => s + r.cnt, 0),
      ids: sorted.map((r) => r.id),
    });
  }
  // اگر یک نام در چند مقطع آمده باشد، مقطع هم به برچسب اضافه می‌شود تا
  // دو گزینهٔ هم‌نام قابل تفکیک باشند.
  const nameCount = new Map<string, number>();
  for (const o of options) nameCount.set(o.title, (nameCount.get(o.title) ?? 0) + 1);
  for (const o of options) {
    if ((nameCount.get(o.title) ?? 0) > 1) {
      o.label = o.degreeTitle ? `${o.title} — ${o.degreeTitle}` : o.title;
    }
  }
  return options.sort(
    (a, b) => a.title.localeCompare(b.title, 'fa') || (a.degreeTitle ?? '').localeCompare(b.degreeTitle ?? '', 'fa'),
  );
}
