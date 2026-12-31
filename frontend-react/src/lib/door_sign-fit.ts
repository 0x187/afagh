// ═══ Door-sign title fit — port of lib/door-sign-fit.ts (FINAL) ═══
/**
 * برازشِ عنوانِ کارت‌های پوستر سردر کلاس (مدل الف: روزها ستون / مدل ب: روزها سطر).
 *
 * این توابع خالص‌اند تا هم رندرِ سرور از آن‌ها استفاده کند و هم تست‌های واحد
 * بتوانند دقیقاً همان هندسهٔ زندهٔ پوستر را بسنجند. پیش از این `lines` با
 * تقسیمِ سادهٔ «مجموع پهنای متن ÷ پهنای سطر» حساب می‌شد که سه خطا داشت:
 *  ۱) شکستِ سطر روی مرزِ کلمه را نمی‌دید (مثلاً «حقوق بين الملل خصوصي 1» به
 *     جای ۲ سطر واقعاً ۳ سطر می‌شد و سطر سوم با line-clamp بریده می‌شد)،
 *  ۲) ایموجی 🔗 را ۰.۳۲em می‌شمرد (در واقع ~۱em است) و برچسبِ زوج/فرد را
 *     تنها به‌صورت یک عددِ تقریبی اضافه می‌کرد،
 *  ۳) بودجهٔ ارتفاع، پدینگ/بوردر/گپ/ردیفِ استاد و هندسهٔ واقعیِ جدول را کم
 *     می‌گرفت؛ نتیجه کارت‌های ۲ سطری‌ای بود که ۱–۵px از ارتفاعشان بیشتر متن
 *     می‌خواستند و پایینِ حروف بریده می‌شد.
 *
 * هندسهٔ مبنا (اندازه‌گیری‌شده روی پوستر واقعی A4 افقی ۲۹۷×۲۱۰mm در ۹۶dpi):
 *  • برگه: padding ۶mm افقی و ۵+۴mm عمودی، سربرگ ۳۰mm، دو خط جداکننده ~۲.۸mm،
 *    پانویس ~۸mm → جدول (flex:1) در مجموع ~۱۵۷.۵mm ارتفاع می‌گیرد.
 *  • مدل ب: سرستونِ ساعت ۹mm + ۷ سطرِ روزِ وزن‌دار (مجموعِ وزن‌ها × ~۱۴.۸mm برای وزن ۱).
 *  • مدل الف: سرستونِ روز ۸.۵mm + ستونِ ساعت ۱۳.۵mm + ۷ ستونِ روزِ وزن‌دار.
 *  • داخلِ هر اسلات: پدینگ اسلات ۰.۳۵/۰.۴mm، پدینگ کارت ۰.۹/۰.۵mm، بوردر
 *    ۰.۷pt و گپ ۰.۲mm (بین عنوان و استاد) از فضای متن کم می‌شود.
 */
export type DoorSignFitDetail = 'title' | 'prof';

/** سقفِ مطلقِ فونتِ تیتر بر حسب pt برای هر حالت (مستقل از ابعاد کارت). */
export const DOOR_SIGN_FIT_MAX_PT: Record<DoorSignFitDetail, number> = {
  title: 15,
  prof: 13,
};

export const FIT_PT_PER_MM = 72 / 25.4;
/** line-height مؤثرِ .ds-t (۱.۱۴) + حاشیهٔ اطمینان ~۲٪ برای گردکردنِ سطرها. */
export const FIT_LINE_H = 1.16;
export const FIT_SPACE_EM = 0.28;
/** گپِ عمودیِ flex بین عنوان و استاد (۰.۲mm). */
const FIT_GAP_MM = 0.2;
/** پدینگ/بوردر عمودیِ اسلات+کارت+سطر (۰.۴×۲ + ۰.۵×۲ + ۰.۷pt×۲ + ~۰.۲۴mm لبهٔ سطر). */
const CARD_CHROME_V_MM = 2.55;
/** پدینگ/بوردر افقیِ اسلات+کارت (۰.۳۵×۲ + ۰.۹×۲ + ۰.۷pt×۲ + ~۰.۱mm اطمینان). */
const CARD_CHROME_H_MM = 3.05;

/** ابعادِ واقعیِ جدولِ پوستر (mm) — اندازه‌گیری‌شده روی DOM زندهٔ ۲۹۷×۲۱۰mm. */
export const SHEET_MM = 297;
export const SHEET_PAD_MM = 12; // 6 + 6
export const GRID_MM = 157.5;
export const GRID_BORDER_MM = 0.8; // 1.1pt ≈ 0.39mm در هر طرف
export const LABEL_COL_MM = 24; // ستون برچسب روز در مدل ب
export const HOUR_COL_MM = 13.5; // ستون ساعت در مدل الف
export const BODY_MM_A = GRID_MM - GRID_BORDER_MM - 8.5; // محورِ زمان در مدل الف
export const ROW_MM_B_TOTAL = GRID_MM - GRID_BORDER_MM - 9; // مجموع هفت سطرِ روز در مدل ب
export const GRID_INNER_MM = SHEET_MM - SHEET_PAD_MM - GRID_BORDER_MM;

/** پهنای تقریبی متن بر حسب em (حروف فارسی عریض‌تر از لاتین؛ ایموجی/نماد ~۱em). */
export function emOfText(s: string): number {
  let em = 0;
  for (const ch of s) {
    const cp = ch.codePointAt(0) ?? 0;
    // نیم‌فاصله/اتصال‌دهنده/انتخابگرِ شکل — بدون عرض
    if (cp === 0x200c || cp === 0x200d || (cp >= 0xfe00 && cp <= 0xfe0f)) continue;
    if (cp === 0x20 || cp === 0x00a0 || cp === 0x2009) { em += FIT_SPACE_EM; continue; }
    // ایموجی‌ها و نمادهای تصویری (🔗 👥 …) در فونت‌های فارسی تقریباً یک‌em هستند
    if (cp >= 0x1f000 || (cp >= 0x2190 && cp <= 0x27bf) || (cp >= 0x2b00 && cp <= 0x2bff)) { em += 1; continue; }
    if ((cp >= 0x0600 && cp <= 0x06ff) || (cp >= 0xfb50 && cp <= 0xfdff) || (cp >= 0xfe70 && cp <= 0xfeff)) {
      em += 0.54;
      continue;
    }
    // لاتین/ارقام/نشانه‌ها — محافظه‌کارانه ۰.۵em
    em += 0.5;
  }
  return em;
}

export interface DoorSignBadgeMetrics {
  /** پهنای متنِ برچسب بر حسب em از فونتِ تیتر (font-size برچسب ۰.۵۶/۰.۴۶em است) */
  em: number;
  /** پدینگ+بوردرِ ثابتِ برچسب بر حسب pt (به فونتِ تیتر وابسته نیست) */
  fixedPt: number;
}

/**
 * متریکِ برچسبِ هفته (فرد/زوج/زوج و فرد) برای محاسبهٔ fit.
 * برچسب inline-block و nowrap است: یک توکنِ نشکستنی با متنِ کوچک‌شده + پدینگ
 * و بوردرِ ثابت. فاصلهٔ margin-inline-start (۱mm / ۰.۷mm) در شمارشِ سطر به
 * شکلِ فاصلهٔ بین توکن‌ها (~۰.۲۸em) لحاظ می‌شود.
 */
export function doorSignBadgeMetrics(label: string | null | undefined): DoorSignBadgeMetrics | null {
  if (!label) return null;
  const long = label.length > 4;
  return {
    em: (long ? 0.46 : 0.56) * emOfText(label),
    fixedPt: long ? 3.5 : 4.1, // padding 0.4/0.5mm×2 + border 0.6pt×2
  };
}

/**
 * تعداد سطرهای واقعی با شبیه‌سازیِ شکستِ حریصانه (greedy word-wrap) مرورگر:
 *  • بین کلمات شکست می‌خورد،
 *  • برچسبِ هفته توکنِ نشکستنی است (اگر در سطر جا نشود به سطرِ بعد می‌رود)،
 *  • کلمهٔ پهن‌تر از سطر با overflow-wrap:anywhere وسطِ حرف شکسته می‌شود.
 */
export function countWrappedLines(
  text: string,
  pt: number,
  innerWpt: number,
  badge?: DoorSignBadgeMetrics | null,
): number {
  const innerW = Math.max(innerWpt, 1);
  const tokens: number[] = [];
  for (const w of text.split(/\s+/).filter(Boolean)) tokens.push(emOfText(w) * pt);
  if (badge) tokens.push(badge.em * pt + badge.fixedPt);
  if (!tokens.length) return 1;
  const spacePt = FIT_SPACE_EM * pt;
  let lines = 1;
  let cur = 0;
  for (const w of tokens) {
    if (w > innerW) {
      if (cur > 0) { lines += 1; }
      const chunks = Math.ceil(w / innerW);
      lines += chunks - 1;
      cur = w - (chunks - 1) * innerW;
      continue;
    }
    if (cur === 0) { cur = w; continue; }
    if (cur + spacePt + w <= innerW) { cur += spacePt + w; }
    else { lines += 1; cur = w; }
  }
  return lines;
}

/**
 * بزرگ‌ترین فونتِ تیتر (pt) که عنوان (همراه با 🔗 و برچسبِ زوج/فرد) هم در
 * عرضِ واقعیِ کارت و هم در ارتفاعِ واقعیِ باقی‌مانده جا شود.
 *
 * @param title متنِ عنوان شاملِ نشانگر ادغام («… 🔗») — همان چیزی که رندر می‌شود
 * @param cardWmm پهنای اسلاتِ کارت از هندسهٔ گرید (mm)
 * @param cardHmm ارتفاعِ اسلاتِ کارت از هندسهٔ گرید (mm)
 * @param maxLines حداکثر سطرِ مجاز (از maxTitleLines)
 * @param mode 'title' فقط درس | 'prof' درس + استاد
 * @param badge متریک برچسبِ هفته (یا null)
 * @param opts profName (برای رزرو ارتفاع واقعیِ ردیف استاد) و extraMm (کد درس/تعداد دانشجو)
 */
export function fitTitlePt(
  title: string,
  cardWmm: number,
  cardHmm: number,
  maxLines: number,
  mode: DoorSignFitDetail,
  badge: DoorSignBadgeMetrics | null,
  opts?: { profName?: string | null; extraMm?: number },
): number {
  const innerWmm = Math.max(cardWmm - CARD_CHROME_H_MM, 3);
  const innerHmm = Math.max(cardHmm - CARD_CHROME_V_MM, 3);
  const innerWpt = innerWmm * FIT_PT_PER_MM;
  const innerHpt = innerHmm * FIT_PT_PER_MM;

  const words = title.split(/\s+/).filter(Boolean);
  const widestWordEm = words.length ? Math.max(...words.map(emOfText)) : 0;
  const maxPt = DOOR_SIGN_FIT_MAX_PT[mode];

  // ارتفاعِ ردیفِ استاد (اگر در این حالت و برای این درس رندر می‌شود) + کد/تعداد
  let reservePt = Math.max(0, opts?.extraMm ?? 0) * FIT_PT_PER_MM;
  const profName = (opts?.profName ?? '').trim();
  if (mode === 'prof' && profName) {
    // فونت .ds-p در حالت prof: clamp(6pt, min(17cqh, 8cqi), 9.5pt)
    const cqhPt = 0.17 * innerHmm * FIT_PT_PER_MM;
    const cqiPt = 0.08 * innerWmm * FIT_PT_PER_MM;
    const profPt = Math.min(9.5, Math.max(6, Math.min(cqhPt, cqiPt)));
    const profLines = Math.min(2, countWrappedLines(profName, profPt, innerWpt));
    reservePt += profLines * profPt * FIT_LINE_H + FIT_GAP_MM * FIT_PT_PER_MM;
  }
  const budgetHpt = innerHpt - reservePt;

  // نردبانِ ریزِ ۰.۲۵pt از سقفِ حالت به پایین؛ اولین اندازه‌ای که جا شود برنده است
  for (let pt = maxPt; pt >= 5; pt -= 0.25) {
    // هیچ کلمه/برچسبی نباید از سطر پهن‌تر باشد (تا مرورگر وسطِ کلمه نشکند)
    if (widestWordEm * pt > innerWpt) continue;
    if (badge && badge.em * pt + badge.fixedPt > innerWpt) continue;
    const lines = countWrappedLines(title, pt, innerWpt, badge);
    if (lines > maxLines) continue;
    if (lines * pt * FIT_LINE_H > budgetHpt) continue;
    return Math.round(pt * 10) / 10;
  }
  return 5;
}

/**
 * حداکثر سطرِ مجازِ عنوان بر اساس پهنای/ارتفاع واقعیِ کارت.
 * کارتِ عریض‌تر سطرِ کمتری می‌خواهد؛ کارتِ باریک‌و‌بلند (سانس هم‌پوشان)
 * می‌تواند ۳ سطر بگیرد تا متن بریده نشود. کارتِ خیلی کوتاه (نیم‌ساعت) به ۲ سطر محدود می‌شود.
 */
export function maxTitleLines(cardWmm: number, mode: DoorSignFitDetail, cardHmm = 999): number {
  const outerW = cardWmm - 1.2; // پدینگ اسلات+کارت + بوردر
  let base = outerW >= 74 ? 1 : outerW >= 34 ? 2 : 3;
  if (cardHmm < 13) base = Math.min(base, 2);
  return mode === 'title' ? Math.min(base + 1, 4) : base;
}

/** وزن هر روز = بیشترین هم‌پوشانی همان روز (professorCalendarDayWeights). */
export function doorSignDayWeights(
  placementsByDay: ReadonlyArray<ReadonlyArray<{ columnCount: number }>>,
  dayCount = 7,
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

/** سهم هر روز از فضای کل (۰..۱) بر پایهٔ وزن‌ها (professorCalendarDayShare). */
export function doorSignDayShare(weights: ReadonlyArray<number>, dayIdx: number): number {
  const w = weights.map((v) => (Number.isFinite(v) && v > 0 ? v : 1));
  const total = w.reduce((s, v) => s + v, 0) || 1;
  const mine = Number.isFinite(w[dayIdx]) && w[dayIdx] > 0 ? w[dayIdx] : 1;
  return mine / total;
}

/** نرمال‌سازی محور ساعت پوستر (پیش‌فرض ۸→۲۰، حداکثر بازه ۱۸ ساعت). */
export function normalizeDoorSignAxis(from?: number, to?: number): { from: number; to: number } {
  const clamp = (v: number | undefined, d: number) =>
    Number.isInteger(v) ? Math.min(Math.max(v as number, 0), 24) : d;
  const a = clamp(from, 8);
  const b = clamp(to, 20);
  if (b - a < 1 || b - a > 18) return { from: 8, to: 20 };
  return { from: a, to: b };
}
