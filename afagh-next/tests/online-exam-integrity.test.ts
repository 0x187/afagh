/**
 * نگهبان امتیاز یکپارچگی و سیاست اجرا:
 *     npx tsx tests/online-exam-integrity.test.ts
 *
 * چرا مهم: داشبورد مراقب بر پایهٔ همین عدد «اولویت بازبینی» می‌سازد. اگر
 * سقفِ هر نوع رخداد برداشته شود، یک تبِ لرزان دانشجو را «بحرانی» می‌کند؛
 * اگر شدت را کلاینت تعیین کند، دانشجو می‌تواند رخداد HIGH را INFO بفرستد.
 */
import {
  EVENT_WEIGHTS, PER_TYPE_CAP, eventLabel, integrityScore, isHardEvent, needsReview,
  normalizeEventType, resolveRunPolicy, riskBand, severityFor,
} from '../src/lib/online-exam-integrity.ts';

let pass = 0;
let fail = 0;
const ok = (name: string, cond: boolean) => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.error(`  ✗ ${name}`); }
};
const eq = (name: string, got: unknown, want: unknown) => {
  const same = JSON.stringify(got) === JSON.stringify(want);
  if (same) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.error(`  ✗ ${name}\n      got:  ${JSON.stringify(got)}\n      want: ${JSON.stringify(want)}`); }
};

console.log('یکپارچگی — امتیاز');
{
  eq('بدون رخداد = ۱۰۰', integrityScore([]), 100);
  eq('ورود و ضربان امتیاز نمی‌خورند', integrityScore([{ type: 'JOIN' }, { type: 'HEARTBEAT' }, { type: 'SUBMIT' }]), 100);

  const one = integrityScore([{ type: 'TAB_BLUR' }]);
  eq('یک TAB_BLUR = ۹۸', one, 100 - (EVENT_WEIGHTS.TAB_BLUR as number));

  // سقف هر نوع: ۱۰ بار TAB_BLUR فقط ۳ بار شمرده می‌شود.
  const many = integrityScore(Array.from({ length: 10 }, () => ({ type: 'TAB_BLUR' })));
  eq(`سقف ${PER_TYPE_CAP} بار برای هر نوع`, many, 100 - PER_TYPE_CAP * (EVENT_WEIGHTS.TAB_BLUR as number));

  // کف صفر: با همهٔ انواع (نه یک نوع تکراری، چون سقف جلوی آن را می‌گیرد).
  const allTypes = Object.keys(EVENT_WEIGHTS);
  const floor = integrityScore(allTypes.flatMap(t => Array.from({ length: 4 }, () => ({ type: t }))));
  eq('کف صفر است', floor, 0);

  const unknown = integrityScore([{ type: 'HACK_THE_PLANET' }]);
  eq('نوع ناشناخته وزن پیش‌فرض می‌گیرد', unknown, 100 - (EVENT_WEIGHTS.OTHER as number));

  eq('نوع ناشناخته به OTHER نرمال می‌شود', normalizeEventType('HACK_THE_PLANET'), 'OTHER');
  eq('نوع کوچک‌نویس نرمال می‌شود', normalizeEventType(' tab_blur '), 'TAB_BLUR');
  eq('ورودی غیررشته OTHER می‌شود', normalizeEventType(42), 'OTHER');
}

console.log('یکپارچگی — شدت');
{
  eq('SEB_MISMATCH سخت است', severityFor('SEB_MISMATCH'), 'HIGH');
  eq('DEVICE_CHANGE سخت است', severityFor('DEVICE_CHANGE'), 'HIGH');
  eq('TAB_BLUR هشدار است', severityFor('TAB_BLUR'), 'WARN');
  eq('COPY_ATTEMPT هشدار است', severityFor('COPY_ATTEMPT'), 'WARN');
  eq('JOIN بی‌خطر است', severityFor('JOIN'), 'INFO');
  ok('isHardEvent فقط HIGH را می‌گیرد', isHardEvent('HIGH') && !isHardEvent('WARN') && !isHardEvent(null));
  eq('برچسب فارسی رخداد', eventLabel('FULLSCREEN_EXIT'), 'خروج از تمام‌صفحه');
  eq('برچسب ناشناخته = خودِ نوع', eventLabel('WHATEVER'), 'WHATEVER');
}

console.log('یکپارچگی — نوار ریسک');
{
  eq('۱۰۰ پاک', riskBand(100), 'CLEAN');
  eq('۸۵ پاک', riskBand(85), 'CLEAN');
  eq('۸۴ زیر نظر', riskBand(84), 'WATCH');
  eq('۶۵ زیر نظر', riskBand(65), 'WATCH');
  eq('۶۴ مشکوک', riskBand(64), 'SUSPECT');
  eq('۴۰ مشکوک', riskBand(40), 'SUSPECT');
  eq('۳۹ بحرانی', riskBand(39), 'CRITICAL');
  ok('امتیاز پایین نیازمند بررسی است', needsReview(50, 0));
  ok('رخداد سخت نیازمند بررسی است', needsReview(95, 1));
  ok('امتیاز بالا و بدون رخداد سخت نیاز ندارد', !needsReview(95, 0));
}

console.log('سیاست اجرا');
{
  const strict = resolveRunPolicy({ lockdownLevel: 'STRICT', webcamRequired: 1, webcamIntervalSeconds: 90 });
  eq('سطح STRICT', strict.level, 'STRICT');
  ok('SEB اجباری است', strict.requireSeb);
  ok('بلاک ورودی فعال است', strict.blockInput);
  ok('وب‌کم فعال است', strict.webcam);
  eq('فاصلهٔ عکس ۹۰ ثانیه', strict.captureIntervalMs, 90_000);
  ok('تمام‌صفحه سخت است', strict.fullscreenStrict);

  const basic = resolveRunPolicy({ lockdownLevel: 'BASIC', webcamRequired: 0 });
  ok('BASIC بدون SEB', basic.level === 'BASIC' && !basic.requireSeb);
  ok('BASIC بلاک ورودی دارد', basic.blockInput);
  ok('BASIC وب‌کم ندارد', !basic.webcam);

  const none = resolveRunPolicy({ lockdownLevel: 'NONE', webcamRequired: 1 });
  ok('NONE هیچ قفلی ندارد', !none.requireSeb && !none.blockInput && !none.webcam);

  const clamped = resolveRunPolicy({ lockdownLevel: 'STRICT', webcamRequired: 1, webcamIntervalSeconds: 5 });
  eq('فاصلهٔ خیلی کم به ۳۰ ثانیه بالا می‌رود', clamped.captureIntervalMs, 30_000);
  const clampedHigh = resolveRunPolicy({ lockdownLevel: 'STRICT', webcamRequired: 1, webcamIntervalSeconds: 10_000 });
  eq('فاصلهٔ خیلی زیاد به ۶۰۰ ثانیه پایین می‌آید', clampedHigh.captureIntervalMs, 600_000);

  // قرارداد مهم: webcam فقط وقتی معنا دارد که سطح قفل NONE نباشد.
  const inconsistent = resolveRunPolicy({ lockdownLevel: 'NONE', webcamRequired: 1 });
  ok('در NONE وب‌کم اعمال نمی‌شود', inconsistent.webcam === false);
}

console.log(`\n${fail === 0 ? '✅' : '❌'} integrity: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
