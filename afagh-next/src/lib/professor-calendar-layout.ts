export const PROFESSOR_CALENDAR_START_MINUTES = 7 * 60;
export const PROFESSOR_CALENDAR_END_MINUTES = 20 * 60;
export const PROFESSOR_CALENDAR_DAY_COUNT = 7;
export const PROFESSOR_CALENDAR_MIN_ENTRY_MINUTES = 30;

/** بازهٔ محور زمانِ تقویم/پوستر — پیش‌فرض ۷→۲۰، ولی بعضی دانشگاه‌ها ۸→۱۸ دارند. */
export interface ProfessorCalendarRange {
  startMinutes: number;
  endMinutes: number;
}

export const DEFAULT_PROFESSOR_CALENDAR_RANGE: ProfessorCalendarRange = {
  startMinutes: PROFESSOR_CALENDAR_START_MINUTES,
  endMinutes: PROFESSOR_CALENDAR_END_MINUTES,
};

/** اعتبارسنجی بازه: نامعتبر (پایان ≤ آغاز یا غیرعددی) → پیش‌فرضِ ۷→۲۰. */
export function normalizeProfessorCalendarRange(
  range?: Partial<ProfessorCalendarRange> | null,
): ProfessorCalendarRange {
  const s = Number(range?.startMinutes);
  const e = Number(range?.endMinutes);
  if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) return DEFAULT_PROFESSOR_CALENDAR_RANGE;
  return { startMinutes: s, endMinutes: e };
}

export type ProfessorCalendarWeekType = 'ALL' | 'EVEN' | 'ODD' | 'BOTH';
export type ProfessorCalendarWeekFilter = 'ALL' | 'EVEN' | 'ODD';

export interface ProfessorCalendarSchedulable {
  id: number;
  dayOfWeek: number | null;
  startTime: string;
  endTime: string;
  weekType: ProfessorCalendarWeekType;
}

export function professorCalendarTimeToMinutes(value: string | null | undefined): number | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(value ?? '').trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

export function professorCalendarDayIndex(dayOfWeek: number | null | undefined): number | null {
  if (dayOfWeek == null) return null;
  const d = Number(dayOfWeek);
  if (!Number.isInteger(d) || d < 0 || d >= PROFESSOR_CALENDAR_DAY_COUNT) return null;
  return d;
}

export function professorCalendarEntryKey(row: ProfessorCalendarSchedulable): string {
  const s = String(row.startTime ?? '').slice(0, 5);
  const e = String(row.endTime ?? '').slice(0, 5);
  return `${row.id}|${row.weekType}|${row.dayOfWeek}|${s}|${e}`;
}

export function filterProfessorCalendarByWeek<T extends ProfessorCalendarSchedulable>(
  rows: T[],
  filter: ProfessorCalendarWeekFilter,
): T[] {
  if (filter === 'EVEN') return rows.filter(r => r.weekType === 'ALL' || r.weekType === 'EVEN' || r.weekType === 'BOTH');
  if (filter === 'ODD') return rows.filter(r => r.weekType === 'ALL' || r.weekType === 'ODD' || r.weekType === 'BOTH');
  return rows.slice();
}

export type MergeSlotLike = {
  dayOfWeek?: number | null;
  startTime?: string | null;
  endTime?: string | null;
  roomKey?: string | number | null;
};

export function normMergeTime(v: string | null | undefined): string | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(v ?? '').trim());
  if (!m) return null;
  return `${m[1].padStart(2, '0')}:${m[2]}`;
}

export function mergedGroupKey(
  sharedScheduleGroupKey: string | null | undefined,
  slots: MergeSlotLike | MergeSlotLike[],
): string | null {
  const shared = String(sharedScheduleGroupKey ?? '').trim();
  if (shared) return `K:${shared}`;
  const list = (Array.isArray(slots) ? slots : [slots])
    .map(s => {
      const st = normMergeTime(s.startTime);
      const en = normMergeTime(s.endTime);
      if (s.dayOfWeek == null || !st || !en) return null;
      const room = s.roomKey == null || String(s.roomKey) === '' ? '-' : String(s.roomKey);
      return `${s.dayOfWeek}|${st}|${en}|${room}`;
    })
    .filter((x): x is string => x != null);
  if (list.length === 0) return null;
  return `S:${[...new Set(list)].sort().join(';')}`;
}

export type MergedGroup<T> = {
  key: string | null;
  merged: boolean;
  primaryId: number;
  memberIds: number[];
  members: T[];
};

export function groupIntoMerged<T>(
  items: T[],
  idOf: (item: T) => number,
  keyOf: (item: T) => string | null,
): MergedGroup<T>[] {
  const groups: MergedGroup<T>[] = [];
  const byKey = new Map<string, MergedGroup<T>>();
  for (const item of items) {
    const k = keyOf(item);
    if (k == null) {
      groups.push({ key: null, merged: false, primaryId: idOf(item), memberIds: [idOf(item)], members: [item] });
      continue;
    }
    let g = byKey.get(k);
    if (!g) {
      g = { key: k, merged: false, primaryId: idOf(item), memberIds: [], members: [] };
      byKey.set(k, g);
      groups.push(g);
    }
    g.members.push(item);
    g.memberIds.push(idOf(item));
  }
  for (const g of groups) {
    if (g.members.length > 1) {
      g.merged = true;
      g.members.sort((a, b) => idOf(a) - idOf(b));
      g.memberIds = g.members.map(idOf);
      g.primaryId = g.memberIds[0];
    }
  }
  return groups;
}

export interface ProfessorCalendarCollapseRow {
  id: number;
  dayOfWeek: number | null;
  startTime: string;
  endTime: string;
  weekType: ProfessorCalendarWeekType;
  code?: string;
  title?: string;
  groupNumber?: number;
  units?: number;
  enrolledCount?: number | null;
  capacity?: number | null;
  roomName?: string | null;
  buildingName?: string | null;
  roomKey?: string | number | null;
  sharedScheduleGroupKey?: string | null;
  merged?: boolean;
}

const finiteNum = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v : null;

export function collapseCalendarEntries<T extends ProfessorCalendarCollapseRow>(rows: T[]): T[] {
  const groups = groupIntoMerged(
    rows,
    r => r.id,
    r => {
      const slot = mergedGroupKey(null, {
        dayOfWeek: r.dayOfWeek ?? null,
        startTime: r.startTime ?? '',
        endTime: r.endTime ?? '',
        roomKey: r.roomKey ?? r.roomName ?? null,
      });
      const shared = String(r.sharedScheduleGroupKey ?? '').trim();
      // مرج دستی (M-...) در همه‌جای برنامه بر سانس خودکار اولویت دارد؛
      // SOLO- یعنی شکستن مرج → رفتار مثل خودکار (تک‌تک).
      if (shared && !shared.startsWith('SOLO-')) return `K:${shared}`;
      return slot;
    },
  );
  const out: T[] = [];
  for (const g of groups) {
    if (!g.merged) {
      out.push(g.members[0]);
      continue;
    }
    const codes = [...new Set(g.members.map(m => String(m.code ?? '').trim()).filter(c => c !== ''))];
    const perId = new Map<number, T>();
    for (const m of g.members) if (!perId.has(m.id)) perId.set(m.id, m);
    const uniq = [...perId.values()];
    const multiOffering = uniq.length > 1;
    // هر سانس متمایز یک بلوک جدا در گرید (و چاپ) — همه با کد مشترک و بج 🔗.
    // «سانس» فقط روز+ساعت است، نه زوج/فرد: دو ردیف هم‌سانسِ EVEN/ODD باید در
    // یک سطل بیفتند تا به یک ورودی BOTH ادغام شوند (وگرنه شاخهٔ BOTH پایین
    // کد مرده می‌شد — رگرسیون 0c69030 که weekType را جزئی از کلید کرده بود).
    const bySlot = new Map<string, T[]>();
    for (const m of g.members) {
      const sk = `${m.dayOfWeek}|${m.startTime}|${m.endTime}`;
      const arr = bySlot.get(sk) ?? [];
      arr.push(m);
      bySlot.set(sk, arr);
    }
    for (const slotMembers of bySlot.values()) {
      const primary = slotMembers.find(m => m.id === g.primaryId) ?? slotMembers[0];
      const weekSet = new Set(slotMembers.map(m => String(m.weekType)));
      const weekType = (weekSet.size === 1 ? primary.weekType : 'BOTH') as T['weekType'];
      const slotIds = new Set(slotMembers.map(m => m.id));
      const inSlot = uniq.filter(m => slotIds.has(m.id));
      const enrolledParts = inSlot.map(m => finiteNum(m.enrolledCount)).filter((v): v is number => v != null);
      const capacityParts = inSlot.map(m => finiteNum(m.capacity)).filter((v): v is number => v != null);
      const unitParts = uniq.map(m => finiteNum(m.units)).filter((v): v is number => v != null);
      out.push({
        ...primary,
        code: (codes.length > 0 ? codes.join(' / ') : primary.code) as T['code'],
        title: primary.title as T['title'],
        weekType,
        merged: (multiOffering || primary.merged === true) as T['merged'],
        enrolledCount: (enrolledParts.length > 0
          ? enrolledParts.reduce((s, v) => s + v, 0)
          : primary.enrolledCount) as T['enrolledCount'],
        capacity: (capacityParts.length > 0 ? Math.max(...capacityParts) : primary.capacity) as T['capacity'],
        units: (unitParts.length > 0 ? Math.max(...unitParts) : primary.units) as T['units'],
      } as T);
    }
  }
  return out;
}

export function professorCalendarHourLabels(): string[] {
  const out: string[] = [];
  for (let h = PROFESSOR_CALENDAR_START_MINUTES / 60; h <= PROFESSOR_CALENDAR_END_MINUTES / 60; h += 1) {
    out.push(`${String(h).padStart(2, '0')}:00`);
  }
  return out;
}

export interface ProfessorCalendarPlacement<T> {
  entry: T;
  key: string;
  topPercent: number;
  heightPercent: number;
  leftPercent: number;
  widthPercent: number;
  column: number;
  columnCount: number;
  clipped: boolean;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function layoutProfessorCalendarDay<T extends ProfessorCalendarSchedulable>(
  dayEntries: T[],
  range?: Partial<ProfessorCalendarRange> | null,
): ProfessorCalendarPlacement<T>[] {
  const { startMinutes: start0, endMinutes: end0 } = normalizeProfessorCalendarRange(range);
  const total = end0 - start0;
  const items = dayEntries
    .map(entry => {
      const start = professorCalendarTimeToMinutes(entry.startTime);
      const end = professorCalendarTimeToMinutes(entry.endTime);
      return { entry, start, end };
    })
    .filter((x): x is { entry: T; start: number; end: number } => x.start != null && x.end != null && x.end > x.start)
    .sort((a, b) => a.start - b.start || a.end - b.end);

  const out: ProfessorCalendarPlacement<T>[] = [];
  let cluster: typeof items = [];
  let clusterEnd = -1;

  const flush = () => {
    if (cluster.length === 0) return;
    const colEnd: number[] = [];
    const assigned = cluster.map(item => {
      let c = colEnd.findIndex(e => e <= item.start);
      if (c === -1) {
        c = colEnd.length;
        colEnd.push(item.end);
      } else {
        colEnd[c] = item.end;
      }
      return { item, col: c };
    });
    const n = colEnd.length;
    for (const { item, col } of assigned) {
      const cs = Math.min(Math.max(item.start, start0), end0);
      const ce = Math.min(Math.max(item.end, start0), end0);
      let top = ((cs - start0) / total) * 100;
      const height = (Math.max(ce - cs, PROFESSOR_CALENDAR_MIN_ENTRY_MINUTES) / total) * 100;
      if (top + height > 100) top = Math.max(0, 100 - height);
      out.push({
        entry: item.entry,
        key: professorCalendarEntryKey(item.entry),
        topPercent: round2(top),
        heightPercent: round2(height),
        leftPercent: round2((col / n) * 100),
        widthPercent: round2(100 / n),
        column: col,
        columnCount: n,
        clipped: item.start < start0 || item.end > end0,
      });
    }
    cluster = [];
    clusterEnd = -1;
  };

  for (const it of items) {
    if (cluster.length > 0 && it.start >= clusterEnd) flush();
    cluster.push(it);
    clusterEnd = Math.max(clusterEnd, it.end);
  }
  flush();
  return out;
}

/**
 * وزنِ هر روز برای تقسیم فضای گرید (استاندارد خوانایی کارت‌های هم‌پوشان):
 * روزی که n سانس هم‌زمان دارد n برابرِ جای بیشتری می‌گیرد (ارتفاعِ سطر در مدل
 * «روز در سطر»، عرضِ ستون در مدل «روز در ستون»). بدون این تخصیص، سه کلاسِ
 * هم‌زمان در یک روز هرکدام یک‌سومِ ارتفاع/عرضِ روز را می‌گرفتند و عنوان به کفِ
 * فونت می‌رسید و بریده می‌شد. مجموعِ وزن‌ها ثابت است، پس فضای کلِ جدول عوض
 * نمی‌شود و فقط از روزهای خلوت‌تر به روزهای شلوغ منتقل می‌شود.
 */
export function professorCalendarDayWeights(
  placementsByDay: ReadonlyArray<ReadonlyArray<{ columnCount: number }>>,
  dayCount = PROFESSOR_CALENDAR_DAY_COUNT,
): number[] {
  return Array.from({ length: dayCount }, (_, d) => {
    const list = placementsByDay[d] ?? [];
    let maxCols = 1;
    for (const p of list) {
      const c = Number(p.columnCount);
      if (Number.isFinite(c) && c > maxCols) maxCols = c;
    }
    return Math.max(1, Math.floor(maxCols));
  });
}

/** سهمِ هر روز از فضای کل (بین ۰ و ۱) بر پایهٔ وزن‌های `professorCalendarDayWeights`. */
export function professorCalendarDayShare(weights: ReadonlyArray<number>, dayIdx: number): number {
  const w = weights.map(v => (Number.isFinite(v) && v > 0 ? v : 1));
  const total = w.reduce((s, v) => s + v, 0) || 1;
  const mine = Number.isFinite(w[dayIdx]) && w[dayIdx] > 0 ? w[dayIdx] : 1;
  return mine / total;
}

export function layoutProfessorCalendarWeek<T extends ProfessorCalendarSchedulable>(
  rows: T[],
  range?: Partial<ProfessorCalendarRange> | null,
): Map<number, ProfessorCalendarPlacement<T>[]> {
  const byDay = new Map<number, T[]>();
  for (let d = 0; d < PROFESSOR_CALENDAR_DAY_COUNT; d += 1) byDay.set(d, []);
  for (const r of rows) {
    const d = professorCalendarDayIndex(r.dayOfWeek);
    if (d == null) continue;
    byDay.get(d)!.push(r);
  }
  const out = new Map<number, ProfessorCalendarPlacement<T>[]>();
  for (const [d, list] of byDay) out.set(d, layoutProfessorCalendarDay(list, range));
  return out;
}
