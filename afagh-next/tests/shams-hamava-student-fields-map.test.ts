/**
 * گارد نگاشت فیلدهای پروندهٔ دانشجو از هم‌آوا (شمس).
 *
 * رگرسیون واقعی: ایمپورت اولیهٔ شمس ستون‌های studyingMode/trainingMethod/
 * acceptanceType را خالی گذاشته بود و کارنامه «نحوه ورود»، «نوع دوره» و
 * «شیوه آموزشی» را «—» نشان می‌داد. کدهای هم‌آوا با سما هم‌شماره نیستند و
 * نگاشت باید صریح و آزموده باشد.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  HAMAVA_ENTRANCE_TYPE_TITLES,
  HAMAVA_STUDYING_MODE_TO_COURSE_TYPE,
  HAMAVA_TRAINING_METHOD_TO_STUDY_MODE,
  hamavaEntranceTypeTitle,
  hamavaStudyingModeToCourseType,
  hamavaTrainingMethodToStudyMode,
} from '../scripts/lib/hamava-student-fields-map.mjs';
import { COURSE_TYPE_FA, STUDY_MODE_FA } from '../src/lib/student-labels.ts';
import { placeOfBirthDisplay } from '../src/lib/place-of-birth.ts';

let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) { pass++; console.log('  ✓', m); } else { fail++; console.log('  ✗', m); } };
const eq = (m: string, got: unknown, want: unknown) => ok(got === want, `${m} (got=${String(got)} want=${String(want)})`);

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const read = (rel: string) => readFileSync(path.join(ROOT, rel), 'utf8');

console.log('\n— نگاشت نوع دوره (studyingMode) —');
eq('غیرانتفاعی هم‌آوا → کد ۴ سما', hamavaStudyingModeToCourseType('1'), '4');
eq('کد ۴ در COURSE_TYPE_FA = غیرانتفاعی', COURSE_TYPE_FA['4'], 'غیرانتفاعی');
eq('کد ناشناخته ⇒ null', hamavaStudyingModeToCourseType('99'), null);

console.log('\n— نگاشت شیوهٔ آموزشی (trainingMethod) —');
eq('۱ آموزشی', hamavaTrainingMethodToStudyMode('1'), '1');
eq('۲ پژوهش محور (نه کد ۲ سما)', hamavaTrainingMethodToStudyMode('2'), '11');
eq('۳ آموزشی پژوهشی', hamavaTrainingMethodToStudyMode('3'), '4');
eq('۴ آموزش محور', hamavaTrainingMethodToStudyMode('4'), '12');
eq('۵ پژوهشی', hamavaTrainingMethodToStudyMode('5'), '13');
for (const [code, label] of [['1', 'آموزشی'], ['11', 'پژوهش محور'], ['4', 'آموزشی پژوهشی'], ['12', 'آموزش محور'], ['13', 'پژوهشی']]) {
  eq(`کد ${code} در STUDY_MODE_FA = ${label}`, STUDY_MODE_FA[code], label);
}
eq('کدهای نگاشت‌شده همگی در STUDY_MODE_FA موجودند',
  Object.values(HAMAVA_TRAINING_METHOD_TO_STUDY_MODE).every((c) => c in STUDY_MODE_FA), true);

console.log('\n— نگاشت نحوهٔ ورود (acceptanceType) —');
eq('کد ۱۴ = تغییر رشته (دانشجوی 9711143020)', hamavaEntranceTypeTitle('14'), 'تغییر رشته');
eq('کد ۱۲ = آزمون کاردانی به کارشناسی', hamavaEntranceTypeTitle('12'), 'آزمون کاردانی به کارشناسی');
eq('عنوان‌ها حداکثر ۳۰ نویسه (طول ستون acceptanceType)',
  Object.values(HAMAVA_ENTRANCE_TYPE_TITLES).every((t) => t.length <= 30), true);
eq('کد ناشناخته ⇒ null', hamavaEntranceTypeTitle('99'), null);

console.log('\n— محل تولد —');
eq('استان و شهر یکسان ⇒ یک‌بار (تهران)', placeOfBirthDisplay('تهران', 'تهران', 'آذربایجان غربی - تهران'), 'تهران');
eq('استان و شهر متفاوت ⇒ استان - شهر', placeOfBirthDisplay('آذربایجان غربی', 'ارومیه', null), 'آذربایجان غربی - ارومیه');
eq('فقط استان ⇒ استان', placeOfBirthDisplay('آذربایجان غربی', null, 'آذربایجان غربی - تهران'), 'آذربایجان غربی');
eq('ساختاری خالی ⇒ fallback کاربر', placeOfBirthDisplay(null, '', 'خوی'), 'خوی');
eq('همه خالی ⇒ رشته خالی', placeOfBirthDisplay(null, null, null), '');
const page = read('src/app/admin/students/page.tsx');
ok(page.includes('placeOfBirthDisplay(s.birthProvince, s.birthCity, s.placeOfBirth)'),
  'صفحهٔ دانشجویان محل تولد ساختاریافته را بر مقدار legacy کاربر مقدم می‌داند');
ok(/birthProvince:\s*students\.birthProvince/.test(page) && /birthCity:\s*students\.birthCity/.test(page),
  'ستون‌های ساختاریافتهٔ محل تولد در کوئری صفحه انتخاب می‌شوند');

console.log('\n— اسکریپت تکمیل داده —');
const backfill = read('scripts/backfill-shams-hamava-student-fields.mjs');
ok(/hamava-student-fields-map\.mjs/.test(backfill), 'از نگاشت مشترک استفاده می‌کند');
ok(/code = 'SHAMS'/.test(backfill), 'دامنه را با کد دانشگاه SHAMS مشخص می‌کند');
ok(/!clean\(cur\.studyingMode\)/.test(backfill) && /!clean\(cur\.trainingMethod\)/.test(backfill)
  && /!clean\(cur\.acceptanceType\)/.test(backfill),
  'فقط ستون‌های خالی را پر می‌کند (idempotent)');
ok(/args\.dry === 'true'/.test(backfill), 'حالت --dry دارد');
ok(/ROLLBACK/.test(backfill) && /COMMIT/.test(backfill), 'حالت آزمایشی و واقعی تراکنشی است');

console.log(`\nنتیجه: ${pass} موفق، ${fail} ناموفق`);
if (fail > 0) process.exit(1);
