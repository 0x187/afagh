'use client';

// انتخاب واحد Optimistic UI + اتاق انتظار Redis — سند §۱۰۱۶/§۳۷۵۹/§۶۹۰۶
// «ثبت نهایی» بی‌درنگ پاسخ می‌گیرد؛ نتیجه از صف با polling می‌رسد.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  addToCartAction,
  autoFillCartFromChartAction,
  cancelBypassAction,
  clearCartAction,
  removeFromCartAction,
  referCouncilAction,
  requestBypassAction,
  requestHigherTermAction,
  submitCartAction,
  previewExamConflictsAction,
} from './actions';
import type { SubmitResult } from '@/lib/enroll-engine';
import { isSafeLinkUrl } from '@/lib/safe-url';
import { useToast } from '@/components/ui/Toast';
import { BYPASS_KIND_LABEL, BYPASS_STATUS_LABEL, type BypassRequestRow } from '@/lib/bypass-labels';
import { askConfirm } from '@/lib/ui-feedback';
import { presentError } from '@/lib/error-engine';
import { formatJalaliDateTime } from '@/lib/calendar';

export type ClassScheduleItem = {
  dayOfWeek: number;
  dayName: string;
  startTime: string;
  endTime: string;
  room?: string;
};

export type ExamScheduleItem = {
  examDate: string;
  startTime: string;
  endTime: string;
};

export type OfferingItem = {
  id: number;
  courseId: number;
  code: string;
  title: string;
  units: number;
  capacity: number;
  enrolled: number;
  group: number;
  professor: string;
  prereq?: string | null;
  /** آیا پیش‌نیاز‌های این درس پاس شده است؟ (false = نیازمند درخواست بایپس) */
  prereqMet?: boolean;
  classSchedules: ClassScheduleItem[];
  examSchedule: ExamScheduleItem | null;
  // توجه: `tuitionFixed` / `tuitionVariable` / `tuitionPerUnit` از این نوع حذف شدند
  // چون هیچ‌جای این صفحه خوانده نمی‌شدند. ساخت آن‌ها در page.tsx است (فایلی که
  // در این تغییر قابل ویرایش نیست)، بنابراین تا اصلاح آن فایل هنوز در payload
  // می‌آیند؛ فقط قرارداد سمت کلاینت دیگر به آن‌ها وابسته نیست.
  tuitionTotal: number;
};

/** درس ترم بالاتر + نتیجهٔ بررسی قواعد همان درس (از سرور) */
export type HigherTermOfferingItem = OfferingItem & {
  recommendedSemester: number;
  classConflict: string | null;
  examConflict: string | null;
  capacityFull: boolean;
  alreadyRequested: boolean;
  checkReasons: string[];
};

/** خلاصهٔ شرایط کلی دانشجو برای «درخواست اخذ از ترم بالاتر» */
export type HigherTermEligibility = {
  eligible: boolean;
  reasons: string[];
  gpa: number | null;
  minGpa: number;
  usedUnits: number;
  capUnits: number;
  remainingUnits: number;
  /** 🎓 دانشجوی ترم آخر — معاف از شرایط معدل/ترم‌های قبل/اخذ کامل ترم جاری */
  graduating: boolean;
  remainingUnitsToGraduate: number;
  currentOrdinal: number | null;
  previousRemainingCount: number;
  ownTermMissingCount: number;
};

export type CartItem = {
  id: number;
  courseId: number;
  code: string;
  title: string;
  units: number;
  group: number;
  /** نام استاد — در عکس فوریِ برگشتی از اکشن‌های سبد پر می‌شود */
  professor?: string;
  classSchedules: ClassScheduleItem[];
  examSchedule: ExamScheduleItem | null;
};

/** درسی که در همین نیمسال به‌صورت قطعی/انتظار ثبت شده است (نه سبدِ موقت). */
export type EnrolledItem = {
  enrollmentId: number;
  status: string;
  code: string;
  title: string;
  units: number;
  group: number;
  professor: string | null;
};

const ENROLLED_STATUS_LABEL: Record<string, string> = {
  REGISTERED: 'ثبت‌شده',
  FINALIZED: 'نهایی',
  WAITLISTED: 'لیست انتظار',
  PENDING_COUNCIL: 'در انتظار شورا',
};

type Live = Record<number, { cap: number; enrolled: number; remaining: number }>;

// تبدیل اعداد به فارسی جهت جلوگیری از به‌هم‌ریختگی و ادغام در متن راست‌به‌چپ (Bidi)
const faNum = (n: any) => (n === null || n === undefined) ? '—' : String(n).replace(/\d/g, d => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]);

function checkTimeOverlap(s1: string, e1: string, s2: string, e2: string) {
  return s1.slice(0, 5) < e2.slice(0, 5) && s2.slice(0, 5) < e1.slice(0, 5);
}

/**
 * نرمال‌سازی جست‌وجوی فارسی/عربی — هم‌رفتار با `normalizeFa`/`toEnDigits` در
 * `src/lib/persian-search.ts` (ي→ی · ك→ک · ة→ه · ؤ→و · ئ→ی · أ/إ/آ→ا + حذف
 * اعراب و نیم‌فاصله + ارقام فارسی/عربی → انگلیسی). به‌صورت محلی نوشته شده تا
 * ماژول سروریِ persian-search (که drizzle-orm را import می‌کند) وارد باندل
 * کلاینت نشود.
 */
function normalizeSearchText(input: string | null | undefined): string {
  return String(input ?? '')
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ی')
    .replace(/[أإآ]/g, 'ا')
    .replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/ـ/g, '')
    .replace(/[\u200B-\u200F\uFEFF]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** آیا این ارائهٔ کاتالوگ با دروس سبد (غیر از گروه‌های هم‌درس) تداخل زمانی دارد؟ */
function offeringBlocksCart(offering: OfferingItem, cart: CartItem[]): boolean {
  for (const c of cart) {
    // گروه‌های هم‌درس جایگزین یکدیگرند؛ «تغییر گروه» نباید در فیلتر ناپدید شود
    if (c.courseId === offering.courseId) continue;
    for (const cs of offering.classSchedules) {
      for (const cc of c.classSchedules) {
        if (cs.dayOfWeek === cc.dayOfWeek && checkTimeOverlap(cs.startTime, cs.endTime, cc.startTime, cc.endTime)) return true;
      }
    }
    if (
      offering.examSchedule && c.examSchedule &&
      offering.examSchedule.examDate === c.examSchedule.examDate &&
      checkTimeOverlap(offering.examSchedule.startTime, offering.examSchedule.endTime, c.examSchedule.startTime, c.examSchedule.endTime)
    ) return true;
  }
  return false;
}


// ────────────────────────────────────────────────────────────────────────────
// برنامه هفتگی موقت سبد — چیدمان زندهٔ جلسات دروس داخل سبد تا دانشجو پیش از
// ثبت نهایی ببیند تایم‌ها چگونه پر می‌شوند؛ تداخل‌ها قرمز مشخص می‌شوند.
// ────────────────────────────────────────────────────────────────────────────
function TempWeeklySchedule({ cart }: { cart: CartItem[] }) {
  const days = ['شنبه', 'یکشنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنجشنبه', 'جمعه'];

  const byDay = useMemo(() => {
    const all: { day: number; start: string; end: string; title: string; room?: string; conflict: boolean }[] = [];
    for (const c of cart)
      for (const cs of c.classSchedules)
        all.push({ day: cs.dayOfWeek, start: cs.startTime, end: cs.endTime, title: c.title, room: cs.room, conflict: false });
    for (const a of all)
      for (const b of all)
        if (a !== b && a.day === b.day && checkTimeOverlap(a.start, a.end, b.start, b.end)) a.conflict = true;
    const map: Record<number, typeof all> = { 0: [], 1: [], 2: [], 3: [], 4: [], 5: [], 6: [] };
    for (const e of all) if (map[e.day]) map[e.day].push(e);
    for (const k of Object.keys(map)) map[Number(k)].sort((x, y) => x.start.localeCompare(y.start));
    return map;
  }, [cart]);

  if (cart.length === 0) return null;
  const anyConflict = Object.values(byDay).some(list => list.some(e => e.conflict));

  return (
    <div className="card !p-4 bg-white border border-slate-200 shadow-sm rounded-2xl space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
        <h2 className="font-extrabold text-sm sm:text-base text-slate-900"><span aria-hidden="true">🗓️</span> برنامه هفتگی موقت سبد شما</h2>
        <span className={`text-2xs font-bold px-2.5 py-1 rounded-lg ${anyConflict ? 'bg-rose-100 text-rose-800' : 'bg-emerald-100 text-emerald-800'}`}>
          {anyConflict ? <><span aria-hidden="true">{"⚠️"}</span>{" دارای تداخل زمانی"}</> : '✓ بدون تداخل زمانی'}
        </span>
      </div>
      <p className="text-2xs text-slate-500">
        این چیدمان بر اساس دروس فعلی سبد است و با هر افزودن/حذف به‌روز می‌شود تا پیش از ثبت نهایی ببینید تایم‌ها چگونه پر می‌شوند.
      </p>
      <div className="grid grid-cols-1 min-[420px]:grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-2">
        {days.map((dn, di) => (
          <div key={dn} className="rounded-xl border border-slate-200 bg-slate-50 p-2 space-y-1.5 min-h-[110px]">
            <p className="text-2xs font-black text-slate-700 text-center border-b border-slate-200 pb-1">{dn}</p>
            {byDay[di].length === 0 && <p className="text-3xs text-slate-400 text-center pt-3">—</p>}
            {byDay[di].map((e, i) => (
              <div
                key={i}
                className={`rounded-lg p-1.5 text-3xs font-bold border ${
                  e.conflict ? 'bg-rose-50 border-rose-300 text-rose-900' : 'bg-indigo-50 border-indigo-200 text-indigo-950'
                }`}
              >
                <p className="font-mono" dir="ltr">
                  {faNum(e.start)}–{faNum(e.end)}
                </p>
                <p className="leading-4 mt-0.5">{e.title}</p>
                {e.room && <p className="text-[9px] text-slate-500 mt-0.5"><span aria-hidden="true">🏛️</span> {e.room}</p>}
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

export default function EnrollClient(props: {
  sajjadPortalUrl: string;
  /** عنوان مقطع تحصیلی دانشجو (مثلاً «کارشناسی‌ارشد») — برای نوار وضعیت آیین‌نامه */
  degreeLevelTitle?: string;
  /** آیا کاتالوگ بر اساس چارت تحصیلی مصوب فیلتر شده است؟ */
  curriculumScoped?: boolean;
  /** آیا چارت تحصیلی در انتخاب واحد الزامی است؟ (تنظیم پنل مدیر) — تعیین‌کنندهٔ پیامِ خالی‌بودن کاتالوگ */
  curriculumRequired?: boolean;
  /** علتِ حل‌نشدن چارت (هنگامی که curriculumScoped=false) — برای پیام صریح به دانشجو */
  curriculumReason?: string | null;
  /** کد نسخهٔ برنامه (مثلاً «۱۴۰۴») — برای نمایش در بنر چارت */
  curriculumVersionLabel?: string | null;
  /** شمارهٔ ترم جاریِ تحصیلیِ دانشجو (برای نمایش در بنر چارت) */
  studentTermOrdinal?: number | null;
  student: { id: number; status: string };
  term: { id: number | null; title: string; open: boolean; isSummer?: boolean; windowState?: 'OPEN' | 'BEFORE' | 'AFTER' | 'CLOSED' | 'NO_TERM'; windowLabel?: string };
  offerings: OfferingItem[];
  cart: CartItem[];
  /** دروس ثبت‌شدهٔ همین نیمسال (خارج از سبدِ موقت) — برای نمایش در همین صفحه */
  enrolled: EnrolledItem[];
  cartStartedAt: number | null;
  regulationStatus?: {
    totalRequiredUnits: number;
    passedUnits: number;
    remainingUnits: number;
    isGraduating: boolean;
    lastTermGpa: number | null;
    isProbatedLastTerm: boolean;
    totalProbations: number;
    completedSemesters: number;
    status: string;
    effectiveMaxUnits: number;
    minAllowedUnits: number;
    isSummer: boolean;
    quotaType: string;
    /** شاگرد ممتاز (خودکار یا اورراید مدیر گروه) */
    isHonors?: boolean;
    /** واحد‌های جبرانی که به سقف اضافه شده‌اند */
    compensatoryUnits?: number;
  } | null;
  /** درخواست‌های باز «بدون رعایت پیش‌نیاز / تداخل امتحانی» */
  bypassRequests?: BypassRequestRow[];
  /** دروس ترم‌های بالاتر (خارج از کاتالوگ عادی) برای «درخواست اخذ از ترم بالاتر» */
  higherTermOfferings?: HigherTermOfferingItem[];
  /** خلاصهٔ شرایط کلی اخذ از ترم بالاتر */
  higherTermEligibility?: HigherTermEligibility | null;
}) {
  const router = useRouter();
  const sajjadHref = isSafeLinkUrl(props.sajjadPortalUrl) ? props.sajjadPortalUrl : 'https://portal.saorg.ir';
  const [busy, setBusy] = useState(false);
  /* پیام‌های عملیاتی از توستِ سراسری می‌آیند (نه alert بومی): دیالوگ بومی
     جریان انتخاب واحد را قطع می‌کرد، در موبایل کل صفحه را بلاک می‌کرد و
     امکان نمایش چند خطای هم‌زمان (سقف واحد + تداخل + ظرفیت) را نمی‌داد. */
  const toast = useToast();
  const [msg, setMsg] = useState('');
  const [result, setResult] = useState<SubmitResult | null>(null);
  /* پیشنهادِ چیدمان هوشمند: ثبت موقت در سبد؛ دانشجو با یک کلیک «تأیید ثبت نهایی همه» را می‌زند */
  const [autoFillInfo, setAutoFillInfo] = useState<{ count: number; units: number } | null>(null);
  const [queuePos, setQueuePos] = useState<number | null>(null);
  const [processing, setProcessing] = useState(false);
  const [live, setLive] = useState<Live>({});
  const [remain, setRemain] = useState(15 * 60);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  /* ── سبدِ محلی ─────────────────────────────────────────────────────────
     عملیات سبد (افزودن/حذف/تغییر گروه/خالی کردن) دیگر `router.refresh()`
     نمی‌کند؛ اکشن خودش عکس فوریِ تازهٔ سبد را برمی‌گرداند و همین‌جا جایگزین
     می‌شود. در خطا، سبدِ قبلی دست‌نخورده می‌ماند و پیام خطا نمایش داده می‌شود. */
  const [cart, setCart] = useState<CartItem[]>(props.cart);
  const [capOverride, setCapOverride] = useState<number | null>(null);
  const [cartStartedAt, setCartStartedAt] = useState<number | null>(props.cartStartedAt);
  /* با refresh (ثبت نهایی / چیدمان خودکار) props تازه می‌آید و وضعیت محلی هم‌گام می‌شود */
  useEffect(() => {
    setCart(props.cart);
    setCartStartedAt(props.cartStartedAt);
  }, [props.cart, props.cartStartedAt]);

  // سقف واحد: مقدار محاسبه‌شدهٔ صفحه اولویت دارد؛ اگر صفحه نتوانسته بود
  // آیین‌نامه را بخواند، سقفِ برگشتی از اکشن سبد (همان موتور) جای آن را می‌گیرد.
  const effectiveMaxUnits = props.regulationStatus?.effectiveMaxUnits ?? capOverride ?? (props.term.isSummer ? 6 : 20);
  const minAllowedUnits = props.regulationStatus?.minAllowedUnits ?? 0;
  // یک منبع حقیقت برای «پنجره باز است؟» — همان مقداری که سرور محاسبه کرده
  const windowOpen = props.term.open;
  const isBlockedCommission = props.student.status === 'BLOCKED_COMMISSION';

  // ⏱ مهلت ۱۵ دقیقه‌ای سبد (§۲۲۴۳)
  useEffect(() => {
    if (!cartStartedAt) {
      setRemain(15 * 60);
      return;
    }
    const calc = () => {
      const elapsed = Math.floor((Date.now() - cartStartedAt) / 1000);
      const left = Math.max(0, 15 * 60 - elapsed);
      setRemain(left);
    };
    calc();
    const t = setInterval(calc, 1000);
    return () => clearInterval(t);
  }, [cartStartedAt]);

  // ظرفیت زنده از Redis (§۳۴۰۳) — بدون فشار به PostgreSQL
  useEffect(() => {
    let stop = false;
    const pull = async () => {
      try {
        const r = await fetch('/api/enroll/live-capacity');
        if (!r.ok) return;
        const j = (await r.json()) as Live;
        if (!stop) setLive(j);
      } catch {
        /* ساکت */
      }
    };
    pull();
    const t = setInterval(pull, 4000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, []);

  // نظرسنجی وضعیت صف
  useEffect(() => {
    if (queuePos === null) return;
    const t = setInterval(async () => {
      try {
        const r = await fetch('/api/waiting-room/status');
        const j = (await r.json()) as { state: string; position?: number; result?: SubmitResult };
        if (j.state === 'WAITING' && j.position) setQueuePos(j.position);
        else if (j.state === 'PROCESSING') {
          setQueuePos(null);
          setProcessing(true);
        } else if (j.state === 'DONE' && j.result) {
          setQueuePos(null);
          setProcessing(false);
          setResult(j.result);
          if (pollRef.current) clearInterval(pollRef.current);
          router.refresh();
        }
      } catch {
        /* تلاش بعدی */
      }
    }, 1500);
    pollRef.current = t;
    return () => clearInterval(t);
  }, [queuePos, router]);

  const expired = cart.length > 0 && remain <= 0;
  const totalUnits = cart.reduce((s, c) => s + c.units, 0);
  // ── وضعیت واحد‌ها بر پایهٔ سقف/کفِ آیین‌نامه (نه عدد ثابت ۲۰) ──
  const overMaxUnits = totalUnits > effectiveMaxUnits;
  const underMinUnits = minAllowedUnits > 0 && totalUnits > 0 && totalUnits < minAllowedUnits;
  const unitStateLabel = overMaxUnits ? 'بیش از سقف' : underMinUnits ? 'کمتر از حداقل' : 'مجاز';
  const windowClosedMessage = props.term.windowLabel?.trim()
    || `پنجرهٔ انتخاب واحد برای «${props.term.title || '—'}» بسته است.`;
  // عنوان بنر از وضعیتِ محاسبه‌شدهٔ سرور (BEFORE | OPEN | AFTER | CLOSED | NO_TERM)
  const windowHeading = props.term.windowState === 'BEFORE'
    ? 'پنجرهٔ انتخاب واحد هنوز باز نشده است.'
    : props.term.windowState === 'AFTER'
    ? 'مهلت انتخاب واحد پایان یافته است.'
    : props.term.windowState === 'NO_TERM'
    ? 'ترم جاری تعریف نشده است.'
    : 'پنجرهٔ انتخاب واحد بسته است.';
  const mm = String(Math.floor(remain / 60)).padStart(2, '0');
  const ss = String(remain % 60).padStart(2, '0');

  // بررسی تداخل‌های زمانی درون سبد انتخاب واحد دانشجو
  // (منطق بدون تغییر است؛ فقط منبع سبد از props به وضعیت محلی منتقل شد تا
  //  افزودن/حذف بدون refresh کل صفحه هم تداخل‌ها را به‌روز کند.)
  const cartConflicts = useMemo(() => {
    const conflicts: Record<number, { classConflicts: string[]; examConflicts: string[]; alternateGroup?: OfferingItem }> = {};

    for (let i = 0; i < cart.length; i++) {
      const itemA = cart[i];
      const classConf: string[] = [];
      const examConf: string[] = [];

      for (let j = 0; j < cart.length; j++) {
        if (i === j) continue;
        const itemB = cart[j];

        // تداخل کلاسی
        for (const cA of itemA.classSchedules) {
          for (const cB of itemB.classSchedules) {
            if (cA.dayOfWeek === cB.dayOfWeek && checkTimeOverlap(cA.startTime, cA.endTime, cB.startTime, cB.endTime)) {
              classConf.push(`تداخل کلاس در روز ${cA.dayName} (${faNum(cA.startTime)} الی ${faNum(cA.endTime)}) با درس «${itemB.title}»`);
            }
          }
        }

        // تداخل امتحانی
        if (itemA.examSchedule && itemB.examSchedule && itemA.examSchedule.examDate === itemB.examSchedule.examDate) {
          if (checkTimeOverlap(itemA.examSchedule.startTime, itemA.examSchedule.endTime, itemB.examSchedule.startTime, itemB.examSchedule.endTime)) {
            examConf.push(`تداخل ساعت امتحان در تاریخ ${faNum(itemA.examSchedule.examDate)} با درس «${itemB.title}»`);
          }
        }
      }

      // جستجوی گروه جایگزینِ بدون تداخل برای همین درس
      let alternateGroup: OfferingItem | undefined;
      if (classConf.length > 0 || examConf.length > 0) {
        const otherGroups = props.offerings.filter(o => o.courseId === itemA.courseId && o.id !== itemA.id);
        alternateGroup = otherGroups.find(alt => {
          for (const other of cart) {
            if (other.id === itemA.id) continue;
            for (const ca of alt.classSchedules) {
              for (const cb of other.classSchedules) {
                if (ca.dayOfWeek === cb.dayOfWeek && checkTimeOverlap(ca.startTime, ca.endTime, cb.startTime, cb.endTime)) return false;
              }
            }
            if (alt.examSchedule && other.examSchedule && alt.examSchedule.examDate === other.examSchedule.examDate) {
              if (checkTimeOverlap(alt.examSchedule.startTime, alt.examSchedule.endTime, other.examSchedule.startTime, other.examSchedule.endTime)) return false;
            }
          }
          return true;
        });
      }

      conflicts[itemA.id] = { classConflicts: classConf, examConflicts: examConf, alternateGroup };
    }

    return conflicts;
  }, [cart, props.offerings]);

  const hasAnyConflict = useMemo(() => {
    return Object.values(cartConflicts).some(c => c.classConflicts.length > 0 || c.examConflicts.length > 0);
  }, [cartConflicts]);

  // ── جست‌وجو و فیلتر‌های کاتالوگ — تماماً کلاینتی (هیچ رفت‌وبرگشت سروری) ──
  const [query, setQuery] = useState('');
  const [onlyAvailable, setOnlyAvailable] = useState(false);
  const [onlyConflictFree, setOnlyConflictFree] = useState(false);
  const filtersActive = query.trim() !== '' || onlyAvailable || onlyConflictFree;

  const filteredOfferings = useMemo(() => {
    const q = normalizeSearchText(query);
    const cartOfferingIds = new Set(cart.map(c => c.id));
    return props.offerings.filter(o => {
      // ردیف‌های داخل سبد همیشه دیده شوند تا «حذف از سبد» در دسترس بماند
      const inCart = cartOfferingIds.has(o.id);
      if (q) {
        const haystack = [o.title, o.code, o.professor].map(v => normalizeSearchText(v));
        if (!haystack.some(h => h.includes(q))) return false;
      }
      if (onlyAvailable && !inCart) {
        const lv = live[o.id];
        const remaining = lv ? lv.remaining : o.capacity - o.enrolled;
        if (remaining <= 0) return false;
      }
      if (onlyConflictFree && !inCart && offeringBlocksCart(o, cart)) return false;
      return true;
    });
  }, [props.offerings, cart, query, onlyAvailable, onlyConflictFree, live]);

  function resetCatalogFilters() {
    setQuery('');
    setOnlyAvailable(false);
    setOnlyConflictFree(false);
  }

  // عملیاتِ سبد: نتیجهٔ سرور (از جمله گیتِ پنجرهٔ انتخاب واحد) باید دیده شود —
  // پیش از این پیام موفقیت بی‌قید چاپ می‌شد، حتی وقتی سرور خطا برگردانده بود.
    function failMsg(e: unknown) {
    const p = presentError(e, { code: 'NETWORK', message: 'ارتباط با سرور برقرار نشد.', nextStep: 'اتصال اینترنت را بررسی کنید و دوباره تلاش کنید. اگر مشکل ادامه داشت، صفحه را تازه‌سازی کنید.' });
    return `✖ ${p.message} ${p.nextStep}`;
  }

  /** جایگزینی سبد با عکس فوریِ برگشتی از اکشن — بدون refresh صفحه. */
  function applyCartSnapshot(snapshot: { cart: CartItem[]; effectiveMaxUnits: number }) {
    setCart(snapshot.cart);
    setCapOverride(snapshot.effectiveMaxUnits);
  }

  async function add(id: number) {
    if (!windowOpen) { setMsg(`⛔ ${windowClosedMessage}`); return; }
    const title = props.offerings.find(o => o.id === id)?.title ?? 'درس انتخاب‌شده';
    setBusy(true);
    setMsg('');
    try {
      const r = await addToCartAction(id);
      if (!r.ok) {
        setMsg(`⛔ ${(r.error || 'افزودن به سبد انجام نشد.') + ((r as any).nextStep ? ` ${ (r as any).nextStep}` : '')}`);
      } else {
        applyCartSnapshot(r);
        // سرور با هر افزودن، مهلت ۱۵ دقیقه‌ای سبد را تمدید می‌کند
        setCartStartedAt(Date.now());
        toast(`✅ «${title}» به سبد انتخاب واحد افزوده شد.`, 'success');
      }
    } catch (e) {
      setMsg(failMsg(e));
    }
    setBusy(false);
  }

  async function remove(id: number) {
    const title = cart.find(c => c.id === id)?.title ?? 'درس انتخاب‌شده';
    setBusy(true);
    setMsg('');
    try {
      const r = await removeFromCartAction(id);
      if (!r.ok) {
        setMsg(`⛔ ${(r.error || 'حذف از سبد انجام نشد.') + ((r as any).nextStep ? ` ${ (r as any).nextStep}` : '')}`);
      } else {
        applyCartSnapshot(r);
        toast(`🗑️ «${title}» از سبد حذف شد.`, 'success');
      }
    } catch (e) {
      setMsg(failMsg(e));
    }
    setBusy(false);
  }

  async function requestBypass(id: number, kind: 'PREREQ' | 'EXAM_CONFLICT') {
    if (!windowOpen) { setMsg(`✖ ${windowClosedMessage}`); return; }
    setBusy(true);
    setMsg('در حال ثبت درخواست…');
    try {
      const res = await requestBypassAction(id, kind);
      setMsg(res.ok
        ? '✓ درخواست ثبت شد؛ نتیجه پس از بررسی مدیر گروه / کارشناس آموزش برای شما مشخص می‌ماند.'
        : `✖ ${(res.error || 'ثبت درخواست انجام نشد.') + ((res as any).nextStep ? ` ${(res as any).nextStep}` : ' لطفاً دوباره تلاش کنید.')}`);
      router.refresh();
    } catch (e) {
      setMsg(failMsg(e));
    } finally {
      setBusy(false);
    }
  }

  async function requestHigherTerm(id: number) {
    if (!windowOpen) { setMsg(`✖ ${windowClosedMessage}`); return; }
    setBusy(true);
    setMsg('در حال ثبت درخواست اخذ از ترم بالاتر…');
    try {
      const res = await requestHigherTermAction(id);
      setMsg(res.ok
        ? '✓ درخواست اخذ از ترم بالاتر ثبت شد؛ نتیجه پس از بررسی مدیر گروه / کارشناس آموزش برای شما مشخص می‌ماند.'
        : `✖ ${(res.error || 'ثبت درخواست انجام نشد.') + ((res as any).nextStep ? ` ${(res as any).nextStep}` : ' لطفاً دوباره تلاش کنید.')}`);
      router.refresh();
    } catch (e) {
      setMsg(failMsg(e));
    } finally {
      setBusy(false);
    }
  }

  async function cancelBypass(id: number) {
    if (!(await askConfirm({ title: 'تأیید عملیات', body: 'درخواست لغو شود؟ صندلی رزروشده آزاد می‌شود.', confirmText: 'تأیید', cancelText: 'انصراف', danger: false }))) return;
    setBusy(true);
    setMsg('');
    try {
      const res = await cancelBypassAction(id);
      setMsg(res.ok ? 'درخواست لغو شد.' : `✖ ${(res.error || 'لغو درخواست انجام نشد.') + ((res as any).nextStep ? ` ${(res as any).nextStep}` : ' دوباره تلاش کنید.')}`);
      router.refresh();
    } catch (e) {
      setMsg(failMsg(e));
    } finally {
      setBusy(false);
    }
  }

  async function switchGroup(newOfferingId: number) {
    if (!windowOpen) { setMsg(`⛔ ${windowClosedMessage}`); return; }
    const target = props.offerings.find(o => o.id === newOfferingId);
    setBusy(true);
    setMsg('در حال جابجایی به گروه بدون تداخل...');
    try {
      const r = await addToCartAction(newOfferingId);
      if (!r.ok) {
        setMsg(`⛔ ${(r.error || 'جابجایی به گروه دیگر انجام نشد.') + ((r as any).nextStep ? ` ${ (r as any).nextStep}` : '')}`);
      } else {
        applyCartSnapshot(r);
        setCartStartedAt(Date.now());
        setMsg('✅ درس به گروه بدون تداخل جابجا گردید.');
        if (target) toast(`🔄 «${target.title}» به گروه ${faNum(target.group)} منتقل شد.`, 'success');
      }
    } catch (e) {
      setMsg(failMsg(e));
    }
    setBusy(false);
  }

  async function clearAll() {
    if (!(await askConfirm({ title: 'تأیید عملیات', body: 'آیا از خالی کردن تمام دروس موجود در سبد انتخاب واحد مطمئن هستید؟', confirmText: 'تأیید', cancelText: 'انصراف', danger: true }))) return;
    setBusy(true);
    setMsg('');
    try {
      const r = await clearCartAction();
      if (!r.ok) {
        setMsg(`⛔ ${(r.error || 'خالی کردن سبد انجام نشد.') + ((r as any).nextStep ? ` ${ (r as any).nextStep}` : '')}`);
      } else {
        applyCartSnapshot(r);
        setMsg('سبد انتخاب واحد کاملاً خالی گردید.');
      }
    } catch (e) {
      setMsg(failMsg(e));
    }
    setBusy(false);
  }

  // ── فاز ۱۰: گارد تداخل امتحان (HARD مسدود / SOFT با تأییدیهٔ دیجیتال) ──
  const [conflictModal, setConflictModal] = useState<null | {
    hard: { courseCode: string; title: string; examDate: string; startTime: string; withCourse: string }[];
    soft: { courseCode: string; title: string; examDate: string; startTime: string; withCourse: string }[];
  }>(null);
  const [acceptRisk, setAcceptRisk] = useState(false);
  const [submittingRisk, setSubmittingRisk] = useState(false);

  async function submit() {
    if (!windowOpen) {
      setMsg(`⛔ ${windowClosedMessage}`);
      return;
    }
    if (totalUnits > effectiveMaxUnits) {
      toast(`مجموع واحد‌های انتخابی (${totalUnits} واحد) از سقف مجاز آیین‌نامه برای شما (${effectiveMaxUnits} واحد) بیشتر است.`, 'error');
      return;
    }
    setBusy(true);
    setMsg('');
    setResult(null);

    // فاز ۱۰: پیش‌بینی تداخل امتحانی سبد (همان روز + هم‌ساعت → قطعی؛ هم‌روز + ساعت متفاوت → نرم)
    try {
      const prev = await previewExamConflictsAction();
      if (prev.hard.length > 0 || prev.soft.length > 0) {
        setConflictModal({ hard: prev.hard, soft: prev.soft });
        setBusy(false);
        return;
      }
    } catch {
      // اگر پیش‌بینی شکست خورد، گارد سمت سرور (کارگر صف) همچنان محکم است.
    }

    const res = await submitCartAction();
    setBusy(false);
    if (res.error) {
      setMsg(`⛔ ${res.error}`);
      return;
    }
    if (res.limited) {
      setMsg('سرعت درخواست‌ها بیش از حد مجاز است — چند لحظه صبر کنید (سپر نرخ).');
      return;
    }
    // اتاق انتظار در دسترس نبود و ثبت مستقیم انجام شد → همین نتیجه را نشان بده
    if (res.direct && res.result) {
      setResult(res.result);
      router.refresh();
      return;
    }
    if (!res.queued) {
      setMsg('ورود به صف انجام نشد. لطفاً دوباره تلاش کنید.');
      return;
    }
    setQueuePos(res.position); // پاسخ فوری §۱۰۱۶
  }

  async function submitWithRisk() {
    if (!windowOpen) {
      setConflictModal(null);
      setMsg(`⛔ ${windowClosedMessage}`);
      return;
    }
    setSubmittingRisk(true);
    setConflictModal(null);
    setBusy(true);
    setMsg('');
    setResult(null);
    const res = await submitCartAction(true);
    setBusy(false);
    setSubmittingRisk(false);
    if (res.error) { setMsg(`⛔ ${res.error}`); return; }
    if (res.limited) { setMsg('سرعت درخواست‌ها بیش از حد مجاز است — چند لحظه صبر کنید (سپر نرخ).'); return; }
    if (res.direct && res.result) { setResult(res.result); router.refresh(); return; }
    if (!res.queued) { setMsg('ورود به صف انجام نشد. لطفاً دوباره تلاش کنید.'); return; }
    setQueuePos(res.position);
  }

  async function refer(id: number, reason?: string) {
    setBusy(true);
    const res = await referCouncilAction(id, reason);
    setMsg(res.ok ? 'ارجاع به کمیسیون ثبت شد؛ نتیجه از کارتابل پیگیری می‌شود.' : res.error || 'عملیات انجام نشد. لطفاً دوباره تلاش کنید.');
    setBusy(false);
    router.refresh();
  }

  async function autoFill() {
    if (!windowOpen) { setMsg(`⛔ ${windowClosedMessage}`); return; }
    setBusy(true);
    setMsg('در حال چیدمان هوشمند و خودکار دروس ترم با کنترل ظرفیت و عدم تداخل...');
    const res = await autoFillCartFromChartAction();
    if (res.ok) {
      setMsg(`✅ ${res.message}`);
      // چیدمان به‌صورت «ثبت موقت» در سبد قرار گرفت؛ تأیید نهایی با دکمهٔ ثبت کلی است
      setAutoFillInfo(res.count > 0 ? { count: res.count, units: res.units } : null);
    } else {
      setMsg(`⛔ ${res.message || 'خطا در چیدمان دروس چارت.'}`);
      setAutoFillInfo(null);
    }
    router.refresh();
    setBusy(false);
  }

  return (
    <div className="space-y-4 text-slate-800 font-sans" dir="rtl">
      {/* اخطار وضعیت مسدود کمیسیون موارد خاص و راهنمای سامانه سجاد */}
      {isBlockedCommission && (
        <div className="p-5 bg-rose-50 border-2 border-rose-500 rounded-2xl text-rose-950 space-y-3 shadow-md animate-pulse">
          <div className="flex items-center gap-3">
            <span className="text-2xl"><span aria-hidden="true">⛔</span></span>
            <div>
              <h3 className="font-black text-base text-rose-900">
                وضعیت تحصیلی شما مسدود است (ارجاع به کمیسیون موارد خاص)
              </h3>
              <p className="text-xs text-rose-800 mt-0.5">
                به دلیل مشروطی بیش از حد یا اتمام سقف سنوات قانونی، ادامه تحصیل و انتخاب واحد شما منوط به تایید کمیسیون موارد خاص دانشگاه در <b>سامانه سجاد وزارت علوم</b> است.
              </p>
            </div>
          </div>
          <div className="bg-white/80 p-3.5 rounded-xl border border-rose-200 text-xs space-y-1.5">
            <p className="font-bold text-rose-950"><span aria-hidden="true">📌</span> مراحل رفع مسدودی:</p>
            <ol className="list-decimal list-inside space-y-1 text-slate-700 leading-relaxed">
              <li>
                ورود به <b>سامانه ملی سجاد</b> به نشانی{' '}
                <a href={sajjadHref} target="_blank" rel="noreferrer" className="text-blue-700 font-bold underline">
                  {sajjadHref.replace(/^https?:\/\//, '')}
                </a>{' '}
                و ثبت دادخواست در بخش کمیسیون بررسی موارد خاص دانشگاه آفاق.
              </li>
              <li>دریافت کد رهگیری و نامه ابلاغ رای کمیسیون موارد خاص.</li>
              <li>
                ثبت کد رهگیری و آپلود تصویر نامه رای در میز خدمات الکترونیک پورتال آفاق جهت بررسی کارشناس آموزش.
              </li>
            </ol>
          </div>
          <div className="flex items-center gap-3 pt-1">
            <Link prefetch={false}
              href="/student/requests"
              className="bg-rose-700 hover:bg-rose-800 text-white font-bold text-xs px-4 py-2 rounded-xl transition-all shadow"
            >
              
              <span aria-hidden="true">📝</span> ارسال رای کمیسیون و پیگیری در میز خدمات
            </Link>
            <a
              href={sajjadHref}
              target="_blank"
              rel="noreferrer"
              className="bg-slate-800 hover:bg-slate-900 text-white font-bold text-xs px-4 py-2 rounded-xl transition-all shadow"
            >
              
              <span aria-hidden="true">🌐</span> ورود مستقیم به سامانهٔ سجاد
            </a>
          </div>
        </div>
      )}

      {/* بنر اعمال چارت تحصیلی (فیلتر کاتالوگ بر اساس سرفصل و ترم دانشجو) */}
      {props.curriculumScoped ? (
        <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-medium flex items-start gap-2">
          <span className="text-base leading-none"><span aria-hidden="true">🗺️</span></span>
          <span>
            کاتالوگ بر اساس <b>چارت تحصیلی مصوب</b> شما
            {props.curriculumVersionLabel ? ` (نسخهٔ ${faNum(props.curriculumVersionLabel)})` : ''}
            {props.studentTermOrdinal ? ` و ترم ${faNum(props.studentTermOrdinal)}` : ''}
            فیلتر شده است؛ دروس چارت مصوبِ ترم جاری و ترم‌های پایین‌تر نمایش داده می‌شود (دروس ترم‌های بالاتر با تخصیص مدیرگروه قابل‌مشاهده‌اند).
          </span>
        </div>
      ) : props.curriculumRequired ? (
        <div className="p-3 rounded-2xl bg-amber-50 border border-amber-300 text-amber-900 text-xs font-medium flex items-start gap-2">
          <span className="text-base leading-none"><span aria-hidden="true">⚠️</span></span>
          <span>
            <b>دانشجوی گرامی جهت تخصیص چارت دروس به مدیرگروه مراجعه کنید.</b> تا زمان انتشار چارت تحصیلی مصوب،
            لیست دروس انتخاب واحد خالی نمایش داده می‌شود.
          </span>
        </div>
      ) : (
        <div className="p-3 rounded-2xl bg-sky-50 border border-sky-200 text-sky-900 text-xs font-medium flex items-start gap-2">
          <span className="text-base leading-none"><span aria-hidden="true">ℹ️</span></span>
          <span>
            چارت تحصیلی در انتخاب واحد الزامی نیست؛ کاتالوگ بر اساس <b>هدف‌گیریِ رشته و ورودیِ هر ارائه</b> نمایش داده می‌شود.
          </span>
        </div>
      )}

      {/* نوار وضعیت آیین‌نامه تحصیلی و سقف واحد */}
      {props.regulationStatus && (
        <div className="p-4 bg-slate-900 text-white rounded-2xl shadow space-y-3">
          {/* نوار وضعیت آیین‌نامه — هم‌راستا در قالب کارت‌های یک‌دست */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="rounded-xl bg-slate-800/70 border border-slate-700 px-3 py-2">
              <p className="text-3xs text-indigo-300 font-bold mb-1"><span aria-hidden="true">📜</span> مقطع تحصیلی</p>
              <p className="text-sm font-black text-white">{props.degreeLevelTitle || '—'}</p>
            </div>
            <div className="rounded-xl bg-slate-800/70 border border-slate-700 px-3 py-2">
              <p className="text-3xs text-indigo-300 font-bold mb-1"><span aria-hidden="true">🎯</span> سقف مجاز انتخاب واحد</p>
              <p className="text-sm font-black text-emerald-300">{faNum(effectiveMaxUnits)} واحد</p>
            </div>
            {props.regulationStatus.minAllowedUnits > 0 && (
              <div className="rounded-xl bg-slate-800/70 border border-slate-700 px-3 py-2">
                <p className="text-3xs text-indigo-300 font-bold mb-1"><span aria-hidden="true">⬇️</span> حداقل واحد این ترم</p>
                <p className="text-sm font-black text-white">{faNum(props.regulationStatus.minAllowedUnits)} واحد</p>
              </div>
            )}
            <div className="rounded-xl bg-slate-800/70 border border-slate-700 px-3 py-2">
              <p className="text-3xs text-indigo-300 font-bold mb-1"><span aria-hidden="true">📊</span> پیشرفت تحصیلی</p>
              <p className="text-xs font-bold text-slate-200 font-mono leading-relaxed">
                {faNum(props.regulationStatus.passedUnits)}/{faNum(props.regulationStatus.totalRequiredUnits)} واحد
                <span className="text-slate-400"> · {faNum(props.regulationStatus.remainingUnits)} باقی</span>
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {props.regulationStatus.isGraduating && (
              <span className="bg-amber-500 text-slate-950 font-black px-2.5 py-1 rounded-lg">
                
                <span aria-hidden="true">🎓</span> دانشجوی ترم آخر
              </span>
            )}
            {props.regulationStatus.isProbatedLastTerm && (
              <span className="bg-rose-600 text-white font-bold px-2.5 py-1 rounded-lg">
                
                <span aria-hidden="true">⚠️</span> وضعیت مشروط
              </span>
            )}
            {props.regulationStatus.isHonors && !props.regulationStatus.isProbatedLastTerm && (
              <span className="bg-yellow-400 text-slate-950 font-black px-2.5 py-1 rounded-lg">
                
                <span aria-hidden="true">⭐</span> شاگرد ممتاز
              </span>
            )}
            {props.term.isSummer && (
              <span className="bg-orange-600 text-white font-bold px-2.5 py-1 rounded-lg">
                
                <span aria-hidden="true">☀️</span> ترم تابستان
              </span>
            )}
            {(props.regulationStatus.compensatoryUnits ?? 0) > 0 && (
              <span className="text-3xs text-emerald-400/90">شامل {faNum(props.regulationStatus.compensatoryUnits ?? 0)} واحد جبرانی در سقف مجاز</span>
            )}
          </div>
        </div>
      )}

      {/* درخواست‌های در انتظار تصمیم (بدون رعایت پیش‌نیاز / تداخل امتحانی) */}
      {props.bypassRequests && props.bypassRequests.length > 0 && (
        <div className="card !p-4 rounded-2xl border border-amber-300 bg-amber-50 space-y-2">
          <h3 className="font-extrabold text-amber-950 text-sm flex items-center gap-2">
            <span><span aria-hidden="true">⏳</span></span>
            <span>درخواست‌های در انتظار تصمیم</span>
          </h3>
          <p className="text-2xs text-amber-800">
            ظرفیت این دروس تا زمان تصمیم مدیر گروه / کارشناس آموزش برای شما رزرو شده است.
          </p>
          <div className="space-y-2">
            {props.bypassRequests.map(r => (
              <div
                key={r.id}
                className="flex flex-wrap items-center justify-between gap-2 bg-white rounded-xl border border-amber-200 px-3 py-2 text-xs"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-bold text-slate-900">{r.courseTitle}</span>
                  <span className="font-mono text-3xs text-slate-500" dir="ltr">{r.courseCode}</span>
                  <span className="bg-amber-100 text-amber-900 font-bold rounded px-1.5 py-0.5">
                    {r.kind === 'HIGHER_TERM' ? BYPASS_KIND_LABEL[r.kind] : `بدون رعایت ${BYPASS_KIND_LABEL[r.kind]}`}
                  </span>
                  <span className="bg-slate-100 text-slate-700 rounded px-1.5 py-0.5">
                    {BYPASS_STATUS_LABEL[r.status]}
                  </span>
                  <span className="text-slate-500">
                    مهلت: {formatJalaliDateTime(r.managerDeadlineAt)}
                  </span>
                </div>
                <button
                  onClick={() => cancelBypass(r.id)}
                  disabled={busy}
                  className="text-2xs font-bold text-rose-700 border border-rose-300 rounded-lg px-2 py-1 hover:bg-rose-50 disabled:opacity-50"
                >
                  لغو درخواست
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* کلاس آنلاین — همیشه در دسترس (حتی خارج از زمان انتخاب واحد) */}
      <Link prefetch={false}
        href="/student/virtual-classes"
        className="card !p-4 bg-gradient-to-r from-sky-900 via-blue-900 to-slate-900 text-white rounded-2xl border-0 shadow-lg flex flex-wrap items-center justify-between gap-3 no-underline"
      >
        <div>
          <h3 className="font-extrabold text-white text-sm sm:text-base flex items-center gap-2">
            <span><span aria-hidden="true">💻</span></span>
            <span>کلاس آنلاین و جلسات وبینار LMS</span>
          </h3>
          <p className="text-xs text-sky-200 mt-0.5">
            ورود مستقیم به کلاس‌های مجازی BigBlueButton و پیگیری جلسات امروزِ دروس شما
          </p>
        </div>
        <span className="bg-sky-500 hover:bg-sky-400 text-sky-950 font-black text-xs px-4 py-2.5 rounded-xl transition-all shadow-md active:scale-95 inline-flex items-center gap-1.5">
          <span><span aria-hidden="true">🚪</span></span>
          <span>ورود به کلاس آنلاین</span>
        </span>
      </Link>

      {/* دکمه انتخاب هوشمند و سریع از روی چارت — فقط در زمان باز‌بودن پنجرهٔ انتخاب واحد */}
      {windowOpen && (
        <div className="card !p-4 bg-gradient-to-r from-emerald-900 via-teal-900 to-slate-900 text-white rounded-2xl border-0 shadow-lg flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-extrabold text-white text-sm sm:text-base flex items-center gap-2">
              <span aria-hidden="true">🤖</span>
              <span>انتخاب واحد هوشمند بر اساس چارت سرفصل و کنترل تداخل</span>
            </h3>
            <p className="text-xs text-emerald-200 mt-0.5">
              سیستم فقط <b>دروس باقی‌ماندهٔ چارت (تیک‌نخورده / پاس‌نشده) و متناسب با ترم ورودی شما</b> را برمی‌دارد و با بررسی تمام گروه‌های موازی، گروه‌های دارای ظرفیت و <b>فاقد تداخل کلاسی و امتحانی</b> را در سبد شما می‌چیند؛ واحدهای ثبت‌شده و درخواست‌های باز نیز در سقف واحد حساب می‌شوند.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={autoFill}
              disabled={busy || isBlockedCommission || !windowOpen}
              className="bg-emerald-500 hover:bg-emerald-400 text-emerald-950 font-black text-xs px-4 py-2.5 rounded-xl transition-all shadow-md active:scale-95 disabled:opacity-50 inline-flex items-center gap-1.5"
            >
              <span aria-hidden="true">⚡</span>
              <span>چیدمان خودکار دروس ترم (بدون تداخل)</span>
            </button>
          </div>
        </div>
      )}

      {/* ✅ پیشنهاد چیدمان هوشمند: ثبت موقت در سبد + تأیید ثبت کلی با یک دکمه */}
      {windowOpen && autoFillInfo && cart.length > 0 && (
        <div
          role="status"
          className="rounded-2xl bg-sky-50 border-2 border-sky-300 p-4 flex flex-wrap items-center justify-between gap-3 shadow-sm"
        >
          <div className="text-sky-950">
            <p className="font-extrabold text-sm flex items-center gap-1.5">
              <span aria-hidden="true">🧩</span>
              <span>
                چیدمان پیشنهادی آماده است: {faNum(autoFillInfo.count)} درس ({faNum(autoFillInfo.units)} واحد) به‌صورت <b>ثبت موقت</b> در سبد شما قرار گرفته است.
              </span>
            </p>
            <p className="text-2xs text-sky-800 mt-1">
              فهرست سبد را بررسی کنید (گروه‌ها، تایم کلاس‌ها و امتحان‌ها). اگر موافق هستید، با یک کلیک همهٔ دروس را ثبت نهایی کنید؛ در صورت نیاز می‌توانید هر درس را حذف یا گروهش را تغییر دهید.
            </p>
          </div>
          <button
            type="button"
            onClick={submit}
            disabled={busy || isBlockedCommission}
            className="bg-sky-700 hover:bg-sky-800 text-white font-black text-xs px-4 py-2.5 rounded-xl transition-all shadow-md active:scale-95 disabled:opacity-50 inline-flex items-center gap-1.5"
          >
            <span aria-hidden="true">✅</span>
            <span>تأیید ثبت نهایی همهٔ دروس پیشنهادی</span>
          </button>
        </div>
      )}

      {!windowOpen && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900 border border-amber-200 space-y-1"
        >
          <p className="font-extrabold">
            
            <span aria-hidden="true">⛔</span> {windowHeading}
          </p>
          <p className="text-xs leading-relaxed">
            «{props.term.title || '—'}» — {windowClosedMessage}
          </p>
          <p className="text-2xs text-amber-800">
            تا بازشدن پنجره، دکمه‌های افزودن به سبد، چیدمان خودکار، درخواست بدون رعایت محدودیت و ثبت نهایی غیرفعال است.
          </p>
        </div>
      )}

      {/* مهلت تکمیل سبد */}
      {cart.length > 0 && (
        <div
          className={`card !p-3 flex items-center justify-between rounded-xl border ${
            expired
              ? 'bg-rose-50 border-rose-300 text-rose-800'
              : remain < 180
              ? 'bg-amber-50 border-amber-300 text-amber-900'
              : 'bg-indigo-50 border-indigo-200 text-indigo-900'
          }`}
        >
          <div className="flex items-center gap-2 text-xs font-bold">
            <span><span aria-hidden="true">⏱️</span></span>
            <span>زمان تقریبی ساخت سبد (صندلی فقط هنگام «ثبت نهایی» رزرو می‌شود):</span>
          </div>
          <div className="flex items-center gap-3">
            <span className="font-mono text-base font-extrabold tracking-wider" dir="ltr">
              {expired ? 'بیش از ۱۵ دقیقه' : `${faNum(mm)}:${faNum(ss)}`}
            </span>
          </div>
        </div>
      )}

      {/* هشدار تداخل زمانی کلی */}
      {hasAnyConflict && (
        <div className="p-4 bg-amber-50 border-2 border-amber-300 rounded-2xl text-xs text-amber-900 space-y-1 shadow-sm">
          <div className="font-extrabold text-sm text-amber-950 flex items-center gap-2">
            <span><span aria-hidden="true">⚠️</span></span>
            <span>هشدار تداخل زمانی در سبد انتخاب واحد:</span>
          </div>
          <p>
            بین زمان برگزاری کلاس‌ها یا تاریخ امتحانات برخی دروس سبد تداخل وجود دارد. می‌توانید با زدن دکمهٔ «انتقال به گروه دیگر»، گروه بدون تداخل را جایگزین نمایید.
          </p>
        </div>
      )}

      {/* اتاق انتظار — پاسخ فوری §۱۰۱۶ */}
      {(queuePos !== null || processing) && (
        <div className="card flex items-center gap-3 border-emerald-300 bg-emerald-50 p-4 rounded-xl shadow-sm">
          <span className="h-3.5 w-3.5 animate-pulse rounded-full bg-emerald-600"></span>
          <div>
            <p className="text-sm font-bold text-emerald-900">درخواست شما در صف پردازش انتخاب واحد قرار گرفت</p>
            <p className="text-xs text-emerald-700">
              {processing ? 'در حال اعتبارسنجی و ثبت قطعی در پایگاه داده…' : `نوبت شما در اتاق انتظار: ${faNum(queuePos ?? '—')}`}
            </p>
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════════════ */}
      {/* سبد انتخاب واحد دانشجو با نمایش تفکیکی و تمیز گروه‌ها و واحد‌ها     */}
      {/* ══════════════════════════════════════════════════════════════════ */}
      <div className="card !p-4 bg-white border border-slate-200 shadow-sm rounded-2xl space-y-3">
        <div className="flex flex-wrap items-center justify-between border-b border-slate-100 pb-3 gap-2">
          <div className="flex items-center gap-3">
            <h2 className="font-extrabold text-base text-slate-900"><span aria-hidden="true">🛒</span> سبد انتخاب واحد</h2>
            <span
              className={`text-xs px-3 py-1 rounded-full font-bold inline-flex flex-wrap items-center gap-1.5 ${
                overMaxUnits
                  ? 'bg-rose-100 text-rose-800'
                  : underMinUnits
                  ? 'bg-amber-100 text-amber-900'
                  : 'bg-emerald-100 text-emerald-900'
              }`}
            >
              <span>{faNum(totalUnits)} واحد</span>
              <span>({faNum(cart.length)} درس)</span>
              <span>— سقف مجاز: {faNum(effectiveMaxUnits)} واحد</span>
              {minAllowedUnits > 0 && <span>· حداقل: {faNum(minAllowedUnits)} واحد</span>}
              <span className="font-black">· {unitStateLabel}</span>
            </span>
          </div>

          {cart.length > 0 && (
            <button
              onClick={clearAll}
              disabled={busy}
              className="text-xs bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 px-3 py-1.5 rounded-xl font-bold transition-colors flex items-center gap-1"
            >
              <span><span aria-hidden="true">🗑️</span></span>
              <span>حذف همه (خالی کردن سبد)</span>
            </button>
          )}
        </div>

        {cart.length === 0 ? (
          <div className="text-center py-6 bg-slate-50 rounded-xl border border-dashed border-slate-300 space-y-1">
            <p className="text-sm font-bold text-slate-600">سبد انتخاب واحد شما خالی است.</p>
            <p className="text-xs text-slate-400">
              {props.enrolled.length > 0
                ? 'دروس ثبت‌شدهٔ این نیمسال در پایین نمایش داده شده‌اند. برای افزودن درس جدید، از فهرست ارائه‌ها استفاده کنید.'
                : 'می‌توانید با دکمهٔ «چیدمان خودکار» دروس ترم را بدون تداخل بچینید یا از فهرست زیر گروه مورد نظر را اضافه کنید.'}
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {cart.map((c, idx) => {
              const conf = cartConflicts[c.id];
              const isConflicted = conf && (conf.classConflicts.length > 0 || conf.examConflicts.length > 0);
              // ارائهٔ متناظر در کاتالوگ — برای استاد (تا پیش از اولین عملیات سبد) و وضعیت ظرفیت
              const cartOffering = props.offerings.find(o => o.id === c.id);
              const professor = c.professor ?? cartOffering?.professor;

              return (
                <div
                  key={c.id || idx}
                  className={`rounded-xl border p-3 text-sm transition-all space-y-2 ${
                    isConflicted
                      ? 'bg-amber-50/80 border-amber-300 shadow-sm'
                      : 'bg-emerald-50/70 border-emerald-200/80'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="w-6 h-6 rounded-lg bg-emerald-200 text-emerald-900 flex items-center justify-center font-bold text-xs">
                        {faNum(idx + 1)}
                      </span>
                      <span className="font-extrabold text-slate-900 text-sm">{c.title}</span>
                      <span className="text-xs text-slate-500 font-mono" dir="ltr">
                        ({c.code})
                      </span>

                      {/* نشان گروه به‌صورت تفکیک‌شده و با عدد فارسی */}
                      <span className="inline-flex items-center px-2.5 py-0.5 rounded-md bg-indigo-100 text-indigo-900 border border-indigo-200 text-xs font-bold mr-1">
                        گروه {faNum(c.group)}
                      </span>

                      {/* نشان تعداد واحد به‌صورت تفکیک‌شده و با عدد فارسی */}
                      <span className="inline-flex items-center px-2.5 py-0.5 rounded-md bg-white text-emerald-800 border border-emerald-300 text-xs font-bold mr-1">
                        {faNum(c.units)} واحد
                      </span>

                      {/* استاد درس — از عکس فوریِ سبد یا کاتالوگ */}
                      {professor && (
                        <span className="inline-flex items-center px-2.5 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-300 text-xs font-medium mr-1">
                          استاد: {professor}
                        </span>
                      )}
                      {(() => {
                        const lv = live[c.id];
                        const isFull = cartOffering ? (lv ? lv.remaining <= 0 : cartOffering.enrolled >= cartOffering.capacity) : false;
                        return isFull ? (
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-md bg-amber-100 text-amber-900 border border-amber-300 text-xs font-bold mr-1">
                            
                            <span aria-hidden="true">⏳</span> اتاق انتظار — ظرفیت تکمیل
                          </span>
                        ) : null;
                      })()}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {conf?.alternateGroup && (
                        <button
                          onClick={() => switchGroup(conf.alternateGroup!.id)}
                          disabled={busy || !windowOpen}
                          aria-label={`تغییر «${c.title}» به گروه ${faNum(conf.alternateGroup.group)} بدون تداخل`}
                          className="text-xs bg-amber-600 hover:bg-amber-700 text-white px-3 py-1.5 rounded-xl font-bold shadow-sm transition-all flex items-center gap-1 disabled:opacity-50"
                        >
                          <span aria-hidden="true">🔄</span>
                          <span>انتقال به گروه {faNum(conf.alternateGroup.group)} (بدون تداخل)</span>
                        </button>
                      )}

                      <button
                        className="text-xs bg-white hover:bg-rose-600 hover:text-white text-rose-600 border border-rose-300 px-3 py-1.5 rounded-xl font-bold transition-all shadow-sm active:scale-95 flex items-center gap-1"
                        disabled={busy}
                        aria-label={`حذف «${c.title}» از سبد`}
                        onClick={() => remove(c.id)}
                      >
                        <span aria-hidden="true">✕</span>
                        <span>حذف از سبد</span>
                      </button>
                    </div>
                  </div>

                  {/* جزئیات زمان‌بندی کلاس و امتحان در کارت سبد با برچسب‌های تفکیک‌شده و اعداد فارسی */}
                  <div className="text-xs text-slate-700 flex flex-wrap items-center gap-x-4 gap-y-1 bg-white/80 p-2.5 rounded-lg border border-slate-200">
                    <div className="flex items-center gap-1">
                      <span><span aria-hidden="true">📅</span></span>
                      <span className="font-bold">جلسات هفتگی:</span>
                      <span className="text-slate-600 font-medium">
                        {c.classSchedules.length > 0
                          ? c.classSchedules.map(cs => `${cs.dayName} ساعت ${faNum(cs.startTime)} الی ${faNum(cs.endTime)}`).join(' و ')
                          : 'اعلام خواهد شد'}
                      </span>
                    </div>
                    {c.classSchedules.some(cs => cs.room) && (
                      <div className="flex items-center gap-1 border-r border-slate-200 pr-3 mr-1 font-bold text-indigo-950">
                        <span><span aria-hidden="true">🏛️</span></span>
                        <span>محل کلاس:</span>
                        <span className="bg-indigo-50 px-2 py-0.5 rounded border border-indigo-200">
                          {c.classSchedules.map(cs => cs.room).filter(Boolean).join('، ')}
                        </span>
                      </div>
                    )}
                    {c.examSchedule && (
                      <div className="flex items-center gap-1 border-r border-slate-200 pr-3 mr-1">
                        <span><span aria-hidden="true">📝</span></span>
                        <span className="font-bold">امتحان پایان‌ترم:</span>
                        <span className="text-slate-600 font-medium">
                          تاریخ {faNum(c.examSchedule.examDate)} ساعت {faNum(c.examSchedule.startTime)}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* هشدار‌های تداخل */}
                  {isConflicted && (
                    <div className="space-y-1 text-xs text-rose-800 bg-rose-50 p-2.5 rounded-lg border border-rose-200 font-medium">
                      {conf.classConflicts.map((cc, i) => (
                        <p key={i}><span aria-hidden="true">⚠️</span> {cc}</p>
                      ))}
                      {conf.examConflicts.map((ec, i) => (
                        <p key={i}><span aria-hidden="true">⚠️</span> {ec}</p>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {overMaxUnits && (
          <div className="p-3 bg-rose-50 border border-rose-300 rounded-xl text-xs text-rose-800 font-bold flex items-center gap-2">
            <span><span aria-hidden="true">⛔</span></span>
            <span>تعداد واحد‌های سبد ({faNum(totalUnits)} واحد) بیش از سقف مجاز ترمیک ({faNum(effectiveMaxUnits)} واحد) است. لطفاً حداقل {faNum(totalUnits - effectiveMaxUnits)} واحد را حذف کنید.</span>
          </div>
        )}

        {underMinUnits && (
          <div className="p-3 bg-amber-50 border border-amber-300 rounded-xl text-xs text-amber-900 font-bold flex items-center gap-2">
            <span><span aria-hidden="true">⚠️</span></span>
            <span>تعداد واحد‌های سبد ({faNum(totalUnits)} واحد) کمتر از حداقل مجاز این ترم ({faNum(minAllowedUnits)} واحد) است؛ حداقل {faNum(minAllowedUnits - totalUnits)} واحد دیگر اضافه کنید.</span>
          </div>
        )}

        {cart.length > 0 && (
          <button
            className="btn-primary mt-3 w-full py-3 text-sm font-extrabold shadow-lg rounded-xl"
            disabled={busy || overMaxUnits || !windowOpen || queuePos !== null || processing}
            onClick={submit}
          >
            {busy ? 'در حال ارسال و رزرو…' : `ثبت نهایی و اخذ قطعی (${faNum(totalUnits)} واحد)`}
          </button>
        )}
      </div>

      {/* دروس ثبت‌شدهٔ همین نیمسال — حتی وقتی سبدِ موقت خالی است */}
      {props.enrolled.length > 0 && (
        <div className="card !p-4 bg-white border border-slate-200 shadow-sm rounded-2xl space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
            <h2 className="font-extrabold text-sm text-slate-900"><span aria-hidden="true">📚</span> دروس ثبت‌شدهٔ این نیمسال</h2>
            <span className="text-2xs font-bold text-slate-500">
              {faNum(props.enrolled.length)} درس ·{' '}
              {faNum(props.enrolled.reduce((sum, e) => sum + e.units, 0))} واحد
            </span>
          </div>
          <ul className="divide-y divide-slate-100">
            {props.enrolled.map(e => (
              <li key={e.enrollmentId} className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-3xs text-slate-500" dir="ltr">{e.code}</span>
                  <span className="font-extrabold text-slate-900">{e.title}</span>
                  <span className="rounded-md bg-indigo-50 px-1.5 py-0.5 text-3xs font-bold text-indigo-800">
                    گروه {faNum(e.group)}
                  </span>
                  <span className="rounded-md bg-emerald-50 px-1.5 py-0.5 text-3xs font-bold text-emerald-800">
                    {faNum(e.units)} واحد
                  </span>
                  {e.professor && (
                    <span className="text-3xs text-slate-500">استاد: {e.professor}</span>
                  )}
                </div>
                <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-3xs font-bold text-emerald-800">
                  {ENROLLED_STATUS_LABEL[e.status] ?? e.status}
                </span>
              </li>
            ))}
          </ul>
          <p className="text-3xs text-slate-400">
            این دروس ثبت قطعی شده‌اند و در سبدِ موقت قابل ویرایش نیستند.
          </p>
        </div>
      )}

      <TempWeeklySchedule cart={cart} />

      {conflictModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-lg p-5 space-y-4">
            <h3 className="font-extrabold text-slate-900 text-sm"><span aria-hidden="true">⚠️</span> تداخل امتحانی در سبد شما شناسایی شد</h3>
            {conflictModal.hard.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-xs font-black text-rose-700"><span aria-hidden="true">⛔</span> تداخل قطعی (همان روز و همان ساعت) — امکان اخذ این درس‌ها وجود ندارد:</p>
                {conflictModal.hard.map((c, i) => (
                  <div key={i} className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-2xs font-bold text-rose-900">
                    {c.courseCode} — {c.title} در {c.examDate} ساعت {c.startTime} هم‌زمان با {c.withCourse}
                  </div>
                ))}
              </div>
            )}
            {conflictModal.soft.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-xs font-black text-amber-700"><span aria-hidden="true">🌗</span> تداخل نرم (همان روز، ساعت‌های متفاوت) — با تأییدیهٔ دیجیتال قابل ثبت است:</p>
                {conflictModal.soft.map((c, i) => (
                  <div key={i} className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-2xs font-bold text-amber-900">
                    {c.courseCode} — {c.title} در {c.examDate} ساعت {c.startTime} (با {c.withCourse} هم‌روز است)
                  </div>
                ))}
                <label className="flex items-center gap-2 text-xs font-bold text-slate-700 pt-1">
                  <input type="checkbox" checked={acceptRisk} onChange={e => setAcceptRisk(e.target.checked)} className="accent-amber-600 w-4 h-4" />
                  تأیید می‌کنم این دو امتحان در یک روز (شیفت‌های متفاوت) برگزار می‌شود و عواقب آن را می‌پذیرم. این تأییدیه به‌صورت امضای دیجیتال در پروندهٔ من ثبت می‌شود.
                </label>
              </div>
            )}
            <div className="flex justify-end gap-2 pt-1">
              <button onClick={() => setConflictModal(null)} className="px-4 py-2 rounded-lg bg-slate-200 text-slate-700 font-bold text-xs">انصراف</button>
              {conflictModal.soft.length > 0 && (
                <button
                  onClick={submitWithRisk}
                  disabled={!acceptRisk || submittingRisk}
                  className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-extrabold text-xs disabled:opacity-50"
                >
                  {submittingRisk ? '…' : 'تأیید عواقب و ادامهٔ ثبت'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {msg && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-xl bg-slate-900 text-white p-3 text-center text-xs font-bold animate-fade-in shadow-md"
        >
          {msg}
        </div>
      )}

      {result && (
        <div className="space-y-2" role="status" aria-live="polite">
          {result.ok && result.registered.length > 0 && (
            <div className="rounded-xl bg-emerald-50 p-4 text-sm text-emerald-900 border border-emerald-300 font-bold space-y-2 shadow-sm">
              <div className="flex items-center justify-between">
                <span><span aria-hidden="true">🎉</span> ثبت قطعی شد: {result.registered.join('، ')}</span>
                <Link prefetch={false}
                  href="/student/schedule"
                  className="bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-black px-4 py-2 rounded-xl shadow transition-all inline-flex items-center gap-1.5"
                >
                  <span><span aria-hidden="true">📄</span></span>
                  <span>مشاهده و چاپ تاییدیه انتخاب واحد و برنامه هفتگی</span>
                </Link>
              </div>
            </div>
          )}
          {result.waitlisted.length > 0 && (
            <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-800 border border-amber-200">
              اتاق انتظار (ظرفیت تکمیل): {result.waitlisted.join('، ')} — با آزادشدن ظرفیت، به‌طور خودکار ثبت می‌شوید و اعلان می‌گیرید.
            </p>
          )}
          {result.droppedCart && result.droppedCart.length > 0 && (
            <div className="rounded-xl bg-sky-50 p-3 text-sm text-sky-900 border border-sky-200 space-y-1">
              <p className="font-bold">
                این ردیف‌ها به‌طور خودکار از سبد حذف شدند و در این ثبت نیامدند (بقیهٔ سبد ثبت شد):
              </p>
              {result.droppedCart.map((d, i) => (
                <p key={i}>• «{d.title}» — {d.reason}</p>
              ))}
            </div>
          )}
          {result.hardErrors.map((e, i) => (
            <p key={i} className="rounded-xl bg-red-50 p-3 text-sm text-red-800 border border-red-200 font-bold">
              
              <span aria-hidden="true">⛔</span> {e}
            </p>
          ))}
          {result.softErrors.map((e, i) => (
            <div key={i} className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900 border border-amber-200 flex items-center justify-between">
              <span><span aria-hidden="true">⚠️</span> {e.msg}</span>
              <div className="flex flex-wrap items-center gap-1.5 mr-2">
                {e.msg.startsWith('تداخل نرم امتحان') && (
                  <button
                    className="bg-white hover:bg-amber-100 text-amber-800 border border-amber-400 rounded-lg !py-1 !px-2 text-xs font-bold disabled:opacity-50"
                    disabled={busy || !windowOpen}
                    onClick={() => requestBypass(e.offeringId, 'EXAM_CONFLICT')}
                  >
                    درخواست بدون رعایت تداخل امتحانی
                  </button>
                )}
                <button
                  className="btn-ghost !py-1 !px-2 text-xs"
                  disabled={busy}
                  onClick={() => refer(e.offeringId, e.msg)}
                >
                  ارجاع به کمیسیون موارد خاص
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════════════ */}
      {/* فهرست دروس ارائه‌شده با تفکیک دقیق گروه‌ها، ظرفیت و زمان‌بندی     */}
      {/* ══════════════════════════════════════════════════════════════════ */}
      <div className="card !p-4 bg-white border border-slate-200 shadow-sm rounded-2xl space-y-3">
        <div className="flex flex-wrap items-center justify-between border-b border-slate-100 pb-2">
          <div>
            <h2 className="font-extrabold text-sm sm:text-base text-slate-900">
              
              <span aria-hidden="true">📚</span> دروس و گروه‌های ارائه‌شده در نیمسال جاری — {props.term.title}
            </h2>
            <p className="text-2xs text-slate-500 mt-0.5">
              نمایش گروه‌های درسی موازی با زمان‌بندی کلاس، تاریخ امتحان و کنترل زندهٔ ظرفیت.
            </p>
          </div>
          <span className="text-xs text-slate-500 font-bold">تعداد کل گروه‌ها: {faNum(props.offerings.length)}</span>
        </div>

        {/* ── جست‌وجو و فیلتر کاتالوگ — کاملاً کلاینتی، بدون هیچ درخواست سروری ── */}
        {props.offerings.length > 0 && (
          <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-2.5">
            <label className="block">
              <span className="sr-only">جست‌وجو در فهرست دروس</span>
              <input
                type="search"
                value={query}
                onChange={e => setQuery(e.target.value)}
                placeholder="جست‌وجو بر اساس نام درس، کد درس یا نام استاد…"
                aria-label="جست‌وجو در فهرست دروس بر اساس نام درس یا کد درس یا نام استاد"
                className="w-full min-h-10 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
              />
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setOnlyAvailable(v => !v)}
                aria-pressed={onlyAvailable}
                className={`inline-flex min-h-10 items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold transition-colors ${
                  onlyAvailable
                    ? 'bg-emerald-600 border-emerald-600 text-white'
                    : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <span aria-hidden="true">✅</span>
                <span>ظرفیت دارد</span>
              </button>
              <button
                type="button"
                onClick={() => setOnlyConflictFree(v => !v)}
                aria-pressed={onlyConflictFree}
                className={`inline-flex min-h-10 items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold transition-colors ${
                  onlyConflictFree
                    ? 'bg-indigo-700 border-indigo-700 text-white'
                    : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <span aria-hidden="true">🧩</span>
                <span>بدون تداخل با سبد</span>
              </button>
              <span className="text-2xs font-bold text-slate-600" role="status" aria-live="polite">
                نمایش {faNum(filteredOfferings.length)} از {faNum(props.offerings.length)} گروه
              </span>
              {filtersActive && (
                <button
                  type="button"
                  onClick={resetCatalogFilters}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-bold text-rose-700 hover:bg-rose-100"
                >
                  <span aria-hidden="true">✕</span>
                  <span>پاک کردن جست‌وجو و فیلتر‌ها</span>
                </button>
              )}
            </div>
          </div>
        )}

        <div className="space-y-2.5">
          {props.offerings.length === 0 ? (
            <div className="flex flex-col items-center justify-center text-center py-16 px-4 rounded-xl border-2 border-dashed border-slate-200 bg-slate-50/60">
              <div className="text-4xl mb-3"><span aria-hidden="true">🗂️</span></div>
              {props.curriculumRequired ? (
                <>
                  <p className="font-extrabold text-slate-700 text-sm">فهرست دروس انتخاب واحد خالی است</p>
                  <p className="text-xs text-slate-500 mt-2 max-w-md leading-relaxed">
                    دانشجوی گرامی جهت تخصیص چارت دروس به مدیرگروه مراجعه کنید.
                    تا زمان انتشار چارت تحصیلی مصوب، هیچ درسی برای انتخاب نمایش داده نمی‌شود.
                  </p>
                </>
              ) : (
                <>
                  <p className="font-extrabold text-slate-700 text-sm">ارائه‌ای متناظر با هدف‌گیری شما یافت نشد</p>
                  <p className="text-xs text-slate-500 mt-2 max-w-md leading-relaxed">
                    چارت تحصیلی در انتخاب واحد الزامی نیست؛ نمایش دروس بر اساس هدف‌گیریِ رشته و ورودیِ هر ارائه است.
                    در حال حاضر ارائه‌ای با رشته/ورودیِ شما مطابقت ندارد.
                  </p>
                </>
              )}
            </div>
          ) : filteredOfferings.length === 0 ? (
            <div role="status" aria-live="polite" className="flex flex-col items-center justify-center text-center py-12 px-4 rounded-xl border-2 border-dashed border-slate-300 bg-slate-50/60 space-y-2">
              <div className="text-4xl"><span aria-hidden="true">🔍</span></div>
              <p className="font-extrabold text-slate-700 text-sm">درسی با این جست‌وجو یا فیلتر‌ها پیدا نشد.</p>
              <p className="text-xs text-slate-500 max-w-md leading-relaxed">
                عبارت جست‌وجو را کوتاه‌تر کنید یا فیلتر‌های «ظرفیت دارد» و «بدون تداخل با سبد» را بردارید تا همهٔ گروه‌های این نیمسال دیده شود.
              </p>
              <button
                type="button"
                onClick={resetCatalogFilters}
                className="mt-1 inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-indigo-700 px-4 py-2 text-xs font-bold text-white hover:bg-indigo-800"
              >
                <span aria-hidden="true">↺</span>
                <span>پاک کردن جست‌وجو و فیلتر‌ها</span>
              </button>
            </div>
          ) : filteredOfferings.map(o => {
            const inCart = cart.some(c => c.id === o.id);
            const lv = live[o.id];
            const remainingSeats = lv ? lv.remaining : o.capacity - o.enrolled;
            const full = remainingSeats <= 0;

            // آیا گروه دیگری از همین درس در سبد هست؟
            const otherGroupInCart = cart.find(c => c.courseId === o.courseId && c.id !== o.id);

            // درخواست باز بدون رعایت پیش‌نیاز برای همین گروه
            const openPrereqRequest = (props.bypassRequests ?? []).some(
              r => r.offeringId === o.id && r.kind === 'PREREQ'
            );

            return (
              <div
                key={o.id}
                className={`flex flex-wrap items-center justify-between rounded-xl p-3.5 text-sm border transition-all ${
                  inCart
                    ? 'bg-emerald-50/70 border-emerald-300 ring-2 ring-emerald-200 shadow-sm'
                    : 'bg-slate-50 border-slate-200 hover:bg-slate-100/80'
                }`}
              >
                <div className="space-y-1.5 max-w-2xl">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-extrabold text-slate-900 text-sm">{o.title}</p>
                    <span className="text-xs text-slate-500 font-mono" dir="ltr">
                      ({o.code})
                    </span>

                    <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-indigo-100 text-indigo-900 border border-indigo-200 text-xs font-bold">
                      گروه {faNum(o.group)}
                    </span>

                    <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-300 text-xs font-medium">
                      استاد: {o.professor}
                    </span>

                    <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-900 border border-emerald-200 text-xs font-bold">
                      {faNum(o.units)} واحد
                    </span>

                    {/* شهریه */}
                    {o.tuitionTotal > 0 && (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200 text-xs font-bold">
                        
                        <span aria-hidden="true">💰</span> {faNum(o.tuitionTotal)} ریال
                      </span>
                    )}
                  </div>

                  {/* زمان‌بندی کلاس و امتحان و شماره کلاس */}
                  <div className="text-xs text-slate-600 flex flex-wrap items-center gap-x-4 gap-y-1">
                    <span>
                      
                      <span aria-hidden="true">🕒</span> <b>جلسات هفتگی:</b>{' '}
                      {o.classSchedules.length > 0
                        ? o.classSchedules.map(cs => `${cs.dayName} ساعت ${faNum(cs.startTime)} الی ${faNum(cs.endTime)}`).join(' و ')
                        : 'اعلام نشده'}
                    </span>
                    {o.classSchedules.some(cs => cs.room) && (
                      <span className="font-bold text-indigo-950 bg-indigo-50 px-2 py-0.5 rounded border border-indigo-200 inline-flex items-center gap-1">
                        
                        <span aria-hidden="true">🏛️</span> <b>محل و شماره کلاس:</b> {o.classSchedules.map(cs => cs.room).filter(Boolean).join('، ')}
                      </span>
                    )}
                    {o.examSchedule && (
                      <span>
                        
                        <span aria-hidden="true">📝</span> <b>امتحان پایان‌ترم:</b> تاریخ {faNum(o.examSchedule.examDate)} ساعت {faNum(o.examSchedule.startTime)}
                      </span>
                    )}
                  </div>

                  {/* ظرفیت کلاس */}
                  <div className="text-xs">
                    {full ? (
                      <span className="text-rose-600 font-bold">
                        
                        <span aria-hidden="true">⛔</span> ظرفیت تکمیل ({faNum(o.enrolled)}/{faNum(o.capacity)}) — ورود به اتاق انتظار در صورت اخذ
                      </span>
                    ) : (
                      <span className="text-emerald-700 font-bold">
                        
                        <span aria-hidden="true">✅</span> ظرفیت باقی‌مانده: {faNum(remainingSeats)} از {faNum(o.capacity)} صندلی
                      </span>
                    )}
                  </div>

                  {o.prereq && <p className="text-xs text-amber-700 font-medium">پیش‌نیاز: {o.prereq}</p>}
                </div>

                {/* دکمه‌های افزودن / حذف / تعویض گروه */}
                <div className="flex flex-wrap items-center gap-2 mt-2 sm:mt-0">
                  {inCart ? (
                    <button
                      className="bg-rose-50 hover:bg-rose-600 hover:text-white text-rose-700 border border-rose-300 px-4 py-2 rounded-xl text-xs font-bold transition-all shadow-sm flex items-center gap-1.5 active:scale-95"
                      disabled={busy}
                      aria-label={`حذف «${o.title}» از سبد`}
                      onClick={() => remove(o.id)}
                    >
                      <span aria-hidden="true">✕</span>
                      <span>حذف از سبد</span>
                    </button>
                  ) : otherGroupInCart ? (
                    <button
                      className="bg-amber-600 hover:bg-amber-700 text-white px-3.5 py-2 rounded-xl text-xs font-bold transition-all shadow-sm flex items-center gap-1.5 active:scale-95 disabled:opacity-50"
                      disabled={busy || !windowOpen}
                      aria-label={`تغییر «${o.title}» به گروه ${faNum(o.group)}`}
                      onClick={() => add(o.id)}
                    >
                      <span aria-hidden="true">🔄</span>
                      <span>تغییر به گروه {faNum(o.group)}</span>
                    </button>
                  ) : full ? (
                    <button
                      className="bg-amber-500 hover:bg-amber-600 text-white px-4 py-2 rounded-xl text-xs font-bold transition-all shadow-sm flex items-center gap-1.5 active:scale-95 disabled:opacity-50"
                      disabled={busy || !windowOpen}
                      aria-label={`افزودن «${o.title}» به سبد و ورود به اتاق انتظار`}
                      onClick={() => add(o.id)}
                      title="ظرفیت این گروه تکمیل است؛ با افزودن، در اتاق انتظار قرار می‌گیرید و به محض آزادشدن صندلی، خودکار ثبت و اعلان می‌شوید"
                    >
                      <span aria-hidden="true">⏳</span>
                      <span>ورود به اتاق انتظار</span>
                    </button>
                  ) : (
                    <button
                      className="bg-indigo-700 hover:bg-indigo-800 text-white px-4 py-2 rounded-xl text-xs font-bold transition-all shadow-sm flex items-center gap-1.5 active:scale-95 disabled:opacity-50"
                      disabled={busy || !windowOpen}
                      aria-label={`افزودن «${o.title}» به سبد`}
                      onClick={() => add(o.id)}
                    >
                      <span aria-hidden="true">➕</span>
                      <span>افزودن به سبد</span>
                    </button>
                  )}

                  {o.prereqMet === false && !inCart && !openPrereqRequest && (
                    <button
                      className="bg-white hover:bg-amber-100 text-amber-800 border border-amber-400 px-3.5 py-2 rounded-xl text-xs font-bold transition-all shadow-sm flex items-center gap-1.5 active:scale-95 disabled:opacity-50"
                      disabled={busy || !windowOpen}
                      aria-label={`درخواست اخذ «${o.title}» بدون رعایت پیش‌نیاز`}
                      onClick={() => requestBypass(o.id, 'PREREQ')}
                      title="درخواست ثبت این درس بدون رعایت پیش‌نیاز؛ ظرفیت برای شما رزرو و به مدیر گروه ارجاع می‌شود"
                    >
                      <span aria-hidden="true">📝</span>
                      <span>درخواست بدون رعایت پیش‌نیاز</span>
                    </button>
                  )}

                  {openPrereqRequest && (
                    <span className="text-2xs font-bold text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1">
                      
                      <span aria-hidden="true">⏳</span> در انتظار تصمیم
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* ══════════════════════════════════════════════════════════════════ */}
      {/* ⬆️ دروس ترم‌های بالاتر — درخواست اخذ خودکار با بررسی شرایط و قواعد   */}
      {/* ══════════════════════════════════════════════════════════════════ */}
      {props.higherTermOfferings && props.higherTermOfferings.length > 0 && props.higherTermEligibility && (
        <div className="card !p-4 bg-white border border-indigo-200 shadow-sm rounded-2xl space-y-3">
          <div className="flex flex-wrap items-center justify-between border-b border-slate-100 pb-2 gap-2">
            <div>
              <h2 className="font-extrabold text-sm sm:text-base text-indigo-950"><span aria-hidden="true">⬆️</span> دروس ترم‌های بالاتر — درخواست اخذ</h2>
              <p className="text-2xs text-slate-500 mt-0.5">
                این دروس در چارت شما برای ترم‌های بعد تعریف شده‌اند. در صورت فراهم‌بودن شرایط، با زدن دکمهٔ کنار درس، درخواست اخذ به‌صورت خودکار ثبت و برای بررسی مدیر گروه / کارشناس آموزش ارسال می‌شود.
              </p>
            </div>
            <span className="text-2xs font-bold text-slate-500">{faNum(props.higherTermOfferings.length)} گروه</span>
          </div>

          <div className={`rounded-xl border p-3 text-xs space-y-2 ${props.higherTermEligibility.eligible ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-amber-50 border-amber-300 text-amber-900'}`}>
            <p className="font-extrabold flex items-center gap-1.5">
              <span aria-hidden="true">{props.higherTermEligibility.eligible ? '✅' : '⚠️'}</span>
              <span>
                {props.higherTermEligibility.eligible
                  ? 'شرایط کلی شما برای درخواست اخذ از ترم بالاتر فراهم است.'
                  : 'شرایط کلی شما برای درخواست اخذ از ترم بالاتر کامل نیست:'}
              </span>
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 text-2xs">
              <div className="bg-white/70 rounded-lg border border-slate-200 px-2.5 py-1.5">
                <p className="font-bold text-slate-600">معدل کل</p>
                <p className="font-black">
                  {props.higherTermEligibility.gpa != null ? faNum(props.higherTermEligibility.gpa) : '—'} / حداقل {faNum(props.higherTermEligibility.minGpa)}
                </p>
              </div>
              <div className="bg-white/70 rounded-lg border border-slate-200 px-2.5 py-1.5">
                <p className="font-bold text-slate-600">دروس ترم‌های قبل</p>
                <p className="font-black">
                  {props.higherTermEligibility.previousRemainingCount === 0
                    ? '✓ کامل گذرانده شده'
                    : `${faNum(props.higherTermEligibility.previousRemainingCount)} درس باقی‌مانده`}
                </p>
              </div>
              <div className="bg-white/70 rounded-lg border border-slate-200 px-2.5 py-1.5">
                <p className="font-bold text-slate-600">دروس ترم جاری</p>
                <p className="font-black">
                  {props.higherTermEligibility.ownTermMissingCount === 0
                    ? '✓ همه اخذ شده'
                    : `${faNum(props.higherTermEligibility.ownTermMissingCount)} درس اخذ نشده`}
                </p>
              </div>
              <div className="bg-white/70 rounded-lg border border-slate-200 px-2.5 py-1.5">
                <p className="font-bold text-slate-600">ظرفیت واحد تا سقف</p>
                <p className="font-black">
                  {faNum(props.higherTermEligibility.remainingUnits)} واحد باقی‌مانده از {faNum(props.higherTermEligibility.capUnits)} واحد
                </p>
              </div>
            </div>
            {props.higherTermEligibility.graduating && (
              <p className="text-2xs font-bold bg-white/70 border border-emerald-300 rounded-lg px-2.5 py-1.5 inline-block">
                
                <span aria-hidden="true">🎓</span> دانشجوی ترم آخر هستید ({faNum(props.higherTermEligibility.remainingUnitsToGraduate)} واحد تا فراغت) — از شرایط «معدل»، «گذراندن کامل ترم‌های قبل» و «اخذ کامل ترم جاری» معافید؛ فقط پیش‌نیاز، تداخل کلاسی/امتحانی، ظرفیت و سقف واحد برای هر درس بررسی می‌شود.
              </p>
            )}
            {props.higherTermEligibility.reasons.length > 0 && (
              <ul className="list-disc list-inside space-y-1 text-2xs font-medium">
                {props.higherTermEligibility.reasons.map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
            )}
          </div>

          <div className="space-y-2.5">
            {props.higherTermOfferings.map(o => {
              const localReasons = o.checkReasons.filter(r => !props.higherTermEligibility!.reasons.includes(r));
              const blocked = busy || !windowOpen || !props.higherTermEligibility!.eligible || o.prereqMet === false
                || !!o.classConflict || !!o.examConflict || o.capacityFull || o.alreadyRequested;
              return (
                <div
                  key={o.id}
                  className={`flex flex-wrap items-center justify-between rounded-xl p-3.5 text-sm border transition-all ${
                    o.alreadyRequested
                      ? 'bg-emerald-50/70 border-emerald-300'
                      : 'bg-indigo-50/40 border-indigo-200'
                  }`}
                >
                  <div className="space-y-1.5 max-w-2xl">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-extrabold text-slate-900 text-sm">{o.title}</p>
                      <span className="text-xs text-slate-500 font-mono" dir="ltr">({o.code})</span>
                      <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-indigo-100 text-indigo-900 border border-indigo-200 text-xs font-bold">
                        گروه {faNum(o.group)}
                      </span>
                      <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-300 text-xs font-medium">
                        استاد: {o.professor}
                      </span>
                      <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-900 border border-emerald-200 text-xs font-bold">
                        {faNum(o.units)} واحد
                      </span>
                      <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-amber-100 text-amber-900 border border-amber-300 text-xs font-bold">
                        
                        <span aria-hidden="true">⬆️</span> ترم پیشنهادی: {faNum(o.recommendedSemester)}
                      </span>
                    </div>

                    <div className="text-xs text-slate-600 flex flex-wrap items-center gap-x-4 gap-y-1">
                      <span>
                        
                        <span aria-hidden="true">🕒</span> <b>جلسات هفتگی:</b>{' '}
                        {o.classSchedules.length > 0
                          ? o.classSchedules.map(cs => `${cs.dayName} ساعت ${faNum(cs.startTime)} الی ${faNum(cs.endTime)}`).join(' و ')
                          : 'اعلام نشده'}
                      </span>
                      {o.examSchedule && (
                        <span>
                          
                          <span aria-hidden="true">📝</span> <b>امتحان پایان‌ترم:</b> تاریخ {faNum(o.examSchedule.examDate)} ساعت {faNum(o.examSchedule.startTime)}
                        </span>
                      )}
                    </div>

                    <div className="text-xs">
                      {o.capacityFull ? (
                        <span className="text-rose-600 font-bold"><span aria-hidden="true">⛔</span> ظرفیت تکمیل ({faNum(o.enrolled)}/{faNum(o.capacity)})</span>
                      ) : (
                        <span className="text-emerald-700 font-bold"><span aria-hidden="true">✅</span> ظرفیت باقی‌مانده: {faNum(o.capacity - o.enrolled)} از {faNum(o.capacity)} صندلی</span>
                      )}
                    </div>

                    {o.prereq && <p className="text-xs text-amber-700 font-medium">پیش‌نیاز: {o.prereq}</p>}

                    {localReasons.length > 0 && !o.alreadyRequested && (
                      <div className="space-y-1 text-2xs text-rose-800 bg-rose-50 p-2 rounded-lg border border-rose-200 font-medium">
                        {localReasons.map((r, i) => (
                          <p key={i}><span aria-hidden="true">⚠️</span> {r}</p>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 mt-2 sm:mt-0">
                    {o.alreadyRequested ? (
                      <span className="text-2xs font-bold text-amber-800 bg-amber-50 border border-amber-300 rounded-lg px-2.5 py-1.5">
                        
                        <span aria-hidden="true">⏳</span> درخواست ثبت شده — در انتظار تصمیم
                      </span>
                    ) : (
                      <button
                        type="button"
                        className="bg-indigo-700 hover:bg-indigo-800 text-white px-4 py-2 rounded-xl text-xs font-bold transition-all shadow-sm flex items-center gap-1.5 active:scale-95 disabled:opacity-50"
                        disabled={blocked}
                        aria-label={`درخواست اخذ «${o.title}» از ترم بالاتر`}
                        onClick={() => requestHigherTerm(o.id)}
                        title={
                          blocked
                            ? (localReasons[0] || props.higherTermEligibility!.reasons[0] || 'در حال حاضر امکان ثبت درخواست برای این درس نیست')
                            : 'ثبت خودکار درخواست اخذ از ترم بالاتر؛ صندلی رزرو و برای مدیر گروه/کارشناس آموزش ارسال می‌شود'
                        }
                      >
                        <span aria-hidden="true">⬆️</span>
                        <span>درخواست اخذ از ترم بالاتر</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <p className="text-3xs text-slate-400 font-bold">
            در این درخواست، قواعد انتخاب واحد (پیش‌نیاز، تداخل کلاسی، تداخل امتحانی، ظرفیت و سقف واحد) به‌صورت خودکار بررسی می‌شود؛ تأیید نهایی با مدیر گروه / کارشناس آموزش است و پس از تأیید، درس به‌صورت خودکار در انتخاب واحد شما ثبت می‌شود.
          </p>
        </div>
      )}
    </div>
  );
}
