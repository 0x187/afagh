/**
 * ═══════════════════════════════════════════════════════════════════════
 *  کپی آزمون آنلاین بین گروه‌ها/درس‌های ادغامی — هستهٔ خالص (بدون DB)
 *
 *  چرا (درخواست اساتید):
 *  ─────────────────────────────────────────────────────────────────────
 *  استادی که ۳ گروه «معارف ۱» دارد و زمان امتحان همه یکسان است، نمی‌خواهد
 *  سه بار سؤال و بارم‌بندی تعریف کند. او آزمونِ گروه اول را می‌سازد و
 *  باید با یک کلیک — همراه با کل بارم‌بندی، بخش‌ها و قواعد استخر — برای
 *  گروه‌های دیگرِ همان ترم (و درس‌های ادغامیِ هم‌جلسه) کپی شود.
 *
 *  قواعد مجاز بودنِ مقصد:
 *    • همان ترمِ آزمون مبدأ (termId برابر)
 *    • همان دانشگاه (یا هر دو بدون دانشگاه)
 *    • ارائهٔ فعال (isActive = 1)
 *    • مقصد ≠ مبدأ
 *    • برای استاد: ارائهٔ مقصد هم باید مالِ خودش باشد (در actions چک می‌شود)
 *
 *  این فایل خالص است تا `tsx` بتواند رفتارش را تست کند؛
 *  منطقِ DB و دسترسی در `app/admin/online-exams/actions.ts` است.
 * ═══════════════════════════════════════════════════════════════════════
 */

export interface CopySourceCtx {
  examId: number;
  offeringId: number;
  termId: number;
  universityId: number | null;
}

export interface CopyTargetCtx {
  offeringId: number;
  termId: number;
  universityId: number | null;
  isActive: number;
}

/**
 * مجاز بودنِ مقصد کپی — پیام خطای فارسی، یا null یعنی مجاز است.
 * (چرا «همان ترم» سخت‌گیرانه است: کپی برای «هم‌زمانیِ امتحان» است؛
 *  ترمِ دیگر یعنی زمانِ دیگر و سناریوی کپی بی‌معنا می‌شود.)
 */
export function copyTargetError(source: CopySourceCtx, target: CopyTargetCtx): string | null {
  if (!Number.isFinite(target.offeringId) || target.offeringId <= 0) return 'ارائهٔ مقصد پیدا نشد.';
  if (target.offeringId === source.offeringId) return 'مقصدِ کپی همان ارائهٔ مبدأ است؛ گروهِ دیگری را انتخاب کنید.';
  if (Number(target.isActive) !== 1) return 'ارائهٔ مقصد غیرفعال است.';
  if (Number(target.termId) !== Number(source.termId)) return 'کپی فقط به ارائه‌های همان ترم مجاز است.';
  const su = source.universityId ?? null;
  const tu = target.universityId ?? null;
  if (su !== tu) return 'ارائهٔ مقصد به دانشگاه دیگری تعلق دارد.';
  return null;
}

/** نگاشت بخش‌های مبدأ → مقصد؛ بخشِ ناموجود → null (سؤال بی‌بخش می‌شود، حذف نمی‌شود). */
export function remapSectionId(sectionId: number | null | undefined, idMap: Map<number, number>): number | null {
  if (sectionId == null) return null;
  return idMap.get(Number(sectionId)) ?? null;
}

/**
 * بازنویسی `poolGroupId` سؤال‌های استخری برای آزمونِ مقصد.
 * قالبِ سمتِ سازنده `pool:<ruleId>` است و id قاعده در مقصد تازه است —
 * بدون این نگاشت، سؤال‌های استخریِ کپی‌شده به قاعدهٔ مبدأ اشاره می‌کردند.
 */
export function remapPoolGroupId(poolGroupId: string | null | undefined, ruleIdMap: Map<number, number>): string | null {
  const raw = String(poolGroupId ?? '').trim();
  if (!raw) return null;
  const m = /^pool:(\d+)$/.exec(raw);
  if (!m) return null; // قالب ناشناخته → در انتشار استخر از نو ماده‌سازی می‌شود
  const mapped = ruleIdMap.get(Number(m[1]));
  return mapped != null ? `pool:${mapped}` : null;
}

/** کلید مشترکِ «ادغام واقعی»؟ (SOLO یعنی کارشناس عمداً جدا کرده → نشان نمی‌خواهد) */
export function isMergedOfferingKey(sharedScheduleGroupKey: string | null | undefined): boolean {
  const k = String(sharedScheduleGroupKey ?? '').trim();
  if (!k) return false;
  return !k.startsWith('SOLO-');
}

export interface OfferingRowLike {
  id: number;
  title: string;
  groupNumber: number;
  term?: string;
  sharedScheduleGroupKey?: string | null;
  mergeKey?: string | null;
}

export interface OfferingGroup {
  courseTitle: string;
  offerings: OfferingRowLike[];
}

/**
 * گروه‌بندیِ پشت‌سرهم بر اساس نام درس — برای `<optgroup>` در فرم ایجاد آزمون.
 * ورودی باید از قبل با `order by c.title, groupNumber` مرتب شده باشد تا
 * گروه‌های «معارف ۱» (۳ گروه) دقیقاً یکجا دیده شوند.
 */
export function groupConsecutiveByCourse(rows: readonly OfferingRowLike[]): OfferingGroup[] {
  const groups: OfferingGroup[] = [];
  const byTitle = new Map<string, OfferingGroup>();
  for (const r of rows) {
    const t = String(r.title ?? '').trim() || '—';
    let g = byTitle.get(t);
    if (!g) {
      g = { courseTitle: t, offerings: [] };
      byTitle.set(t, g);
      groups.push(g);
    }
    g.offerings.push(r);
  }
  return groups;
}
