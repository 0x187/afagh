/**
 * تست واحد خالص — هستهٔ «جستجوی پیشرفتهٔ یکپارچه» (`src/lib/advanced-search-core.ts`)
 * اجرا: npx tsx tests/advanced-search.test.ts
 *
 * پوشش: نرمال‌سازی کد/کد ملی، فرار LIKE، پارس/اعتبارسنجی فیلترها،
 * اعتبارسنجی وضعیت بر اساس موجودیت، محدودیت صفحه‌بندی، و گاردهای ایستا برای
 * دامنهٔ دانشگاهی/عدم قرار گرفتن کد ملی در URL.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  MAX_CODE_LENGTH,
  MAX_NATIONAL_ID_LENGTH,
  MAX_PAGE,
  MAX_QUERY_LENGTH,
  MAX_RESULTS,
  PAGE_SIZE,
  buildAdvancedSearchPlan,
  buildCodePattern,
  buildNamePattern,
  buildNationalIdPattern,
  buildPagination,
  clampResultLimit,
  clampSearchPage,
  cleanSearchText,
  normalizeNationalIdInput,
  normalizeSearchCode,
  normalizeSearchEntity,
  normalizeSearchStatus,
  parseAdvancedSearchParams,
  parsePositiveId,
} from '../src/lib/advanced-search-core';
import { maskNationalCode } from '../src/lib/pii-mask';

let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) { pass++; console.log('  ✓', m); } else { fail++; console.log('  ✗', m); } };

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(HERE, '..', 'src');
const read = (rel: string) => readFileSync(path.join(SRC, rel), 'utf8');

console.log('\n— cleanSearchText —');
ok(cleanSearchText('  علی   رضایی  ', 100) === 'علی رضایی', 'فاصله‌های اضافی یکسان و trim می‌شوند');
ok(cleanSearchText('a\u0000\u001fb', 100) === 'a b', 'کاراکترهای کنترلی حذف/جایگزین می‌شوند');
ok(cleanSearchText('abcdef', 3) === 'abc', 'برش طول اعمال می‌شود');
ok(cleanSearchText('  ', 10) === '', 'ورودی خالی → رشتهٔ خالی');
ok(cleanSearchText(null, 10) === '', 'null → رشتهٔ خالی');

console.log('\n— normalizeSearchCode —');
ok(normalizeSearchCode(' SA ۰۱۲۵ ') === 'SA0125', 'ارقام فارسی و فاصله‌ها نرمال می‌شوند');
ok(normalizeSearchCode('۱۲٣٤') === '1234', 'ارقام فارسی/عربی → لاتین');
ok(normalizeSearchCode('a\u0000b') === 'ab', 'کاراکتر کنترلی حذف می‌شود');
ok(normalizeSearchCode('x'.repeat(100)).length === MAX_CODE_LENGTH, 'طول کد به سقف مجاز برش می‌خورد');
ok(normalizeSearchCode(null) === '', 'null → رشتهٔ خالی');

console.log('\n— normalizeNationalIdInput —');
ok(normalizeNationalIdInput('۱۲۳۴۵۶۷۸۹۰') === '1234567890', 'ارقام فارسی → لاتین');
ok(normalizeNationalIdInput('ab-۱۲۳-۴۵') === '12345', 'فقط ارقام می‌مانند');
ok(normalizeNationalIdInput('123456789012345') === '1234567890', 'سقف ۱۰ رقم');
ok(normalizeNationalIdInput('').length === 0, 'رشتهٔ خالی');
ok(normalizeNationalIdInput('1234567890').length === MAX_NATIONAL_ID_LENGTH, 'طول خروجی حداکثر ۱۰');

console.log('\n— الگوهای LIKE امن —');
ok(buildNamePattern('علي') === '%علی%', 'نام عربی/فارسی نرمال می‌شود');
ok(buildNamePattern('a%b') === '%a\\%b%', 'درصد ورودی فرار می‌شود');
ok(buildNamePattern('a_b') === '%a\\_b%', 'زیرخط ورودی فرار می‌شود');
ok(buildNamePattern('a\\b') === '%a\\\\b%', 'بک‌اسلش ورودی فرار می‌شود');
ok(buildNamePattern('%_\\') === '%\\%\\_\\\\%', 'ترکیب wildcardها امن می‌شود');
ok(buildNamePattern('   ') === null, 'نام خالی → null (بدون شرط)');
ok(buildCodePattern('SA۰۱۲۵') === '%SA0125%', 'کد با ارقام فارسی → الگوی لاتین');
ok(buildCodePattern('A%B') === '%A\\%B%', 'کد حاوی wildcard امن می‌شود');
ok(buildCodePattern('') === null, 'کد خالی → null');
ok(buildNationalIdPattern('۱۲۳') === '%123%', 'کد ملی با ارقام فارسی → الگوی لاتین');
ok(buildNationalIdPattern('abc') === null, 'کد ملی بدون رقم → null');

console.log('\n— parsePositiveId —');
ok(parsePositiveId('5') === 5, 'عدد مثبت');
ok(parsePositiveId(' ۱۲ ') === 12, 'عدد فارسی با فاصله');
ok(parsePositiveId('0') === null, 'صفر پذیرفته نمی‌شود');
ok(parsePositiveId('-3') === null, 'منفی پذیرفته نمی‌شود');
ok(parsePositiveId('1.5') === null, 'اعشار پذیرفته نمی‌شود');
ok(parsePositiveId('abc') === null, 'متن پذیرفته نمی‌شود');
ok(parsePositiveId('99999999999') === null, 'خارج از محدودهٔ int رد می‌شود');

console.log('\n— entity/status —');
ok(normalizeSearchEntity('course') === 'course', 'course معتبر');
ok(normalizeSearchEntity(' PROFESSOR ') === 'professor', 'حروف بزرگ/فاصله');
ok(normalizeSearchEntity('unknown') === 'student', 'نامعتبر → پیش‌فرض دانشجو');
ok(normalizeSearchStatus('student', 'active') === 'ACTIVE', 'وضعیت دانشجو معتبر');
ok(normalizeSearchStatus('student', 'WITHDRAWN') === 'WITHDRAWN', 'وضعیت دانشجو پذیرفته می‌شود');
ok(normalizeSearchStatus('student', 'INACTIVE') === 'ALL', 'وضعیت نامعتبر برای دانشجو → ALL');
ok(normalizeSearchStatus('course', 'INACTIVE') === 'INACTIVE', 'وضعیت درس');
ok(normalizeSearchStatus('course', 'WITHDRAWN') === 'ALL', 'وضعیت دانشجویی برای درس مردود است');
ok(normalizeSearchStatus('professor', 'ACTIVE') === 'ACTIVE', 'وضعیت استاد');
ok(normalizeSearchStatus('professor', '') === 'ALL', 'خالی → ALL');

console.log('\n— سقف صفحه‌بندی —');
ok(clampResultLimit(undefined) === PAGE_SIZE, 'پیش‌فرض ۵۰');
ok(clampResultLimit('1000') === MAX_RESULTS, 'سقف سخت ۱۰۰');
ok(clampResultLimit('0') === 1, 'کمتر از ۱ → ۱');
ok(clampResultLimit('200') === 100, 'مقدار ۲۰۰ به ۱۰۰ محدود می‌شود');
ok(clampSearchPage('0') === 1, 'صفحهٔ صفر → ۱');
ok(clampSearchPage('-2') === 1, 'صفحهٔ منفی → ۱');
ok(clampSearchPage('9999') === MAX_PAGE, 'صفحهٔ خیلی بزرگ محدود می‌شود');
ok(clampSearchPage('۳') === 3, 'عدد فارسی صفحه');
{
  const p = buildPagination('3', '20');
  ok(p.page === 3 && p.limit === 20 && p.offset === 40, 'offset = (page-1)*limit');
  const d = buildPagination(undefined, undefined);
  ok(d.page === 1 && d.limit === PAGE_SIZE && d.offset === 0, 'پیش‌فرض‌ها درست‌اند');
  const capped = buildPagination('1000', '1000');
  ok(capped.page === MAX_PAGE && capped.limit === MAX_RESULTS && Number.isFinite(capped.offset), 'صفحه‌بندی هرگز از سقف‌ها رد نمی‌شود');
}

console.log('\n— parseAdvancedSearchParams —');
{
  const empty = parseAdvancedSearchParams({});
  ok(empty.entity === 'student' && empty.q === '' && empty.status === 'ALL' && empty.page === 1, 'ورودی خالی → پیش‌فرض امن');
  ok(empty.facultyId === null && empty.majorId === null && empty.degreeId === null && empty.termId === null, 'شناسه‌های خالی → null');

  const course = parseAdvancedSearchParams({
    entity: 'course', q: ' ریاضی  ', name: 'علي', code: ' ۱۰۱ ', faculty: '2', major: '9',
    degree: '4', status: 'inactive', term: '7', page: '2',
  });
  ok(course.entity === 'course', 'نوع درس');
  ok(course.q === 'ریاضی', 'عبارت trim می‌شود');
  ok(course.name === 'علی', 'نام نرمال‌سازی می‌شود');
  ok(course.code === '101', 'کد با ارقام فارسی');
  ok(course.facultyId === 2 && course.degreeId === 4 && course.termId === 7, 'شناسه‌های درس');
  ok(course.majorId === null, 'رشته برای درس نادیده گرفته می‌شود');
  ok(course.status === 'INACTIVE' && course.page === 2, 'وضعیت و صفحه');

  const prof = parseAdvancedSearchParams({ entity: 'professor', major: '1', degree: '2', term: '3', status: 'ACTIVE', nationalId: '۱۲-۳۴' });
  ok(prof.majorId === null && prof.degreeId === null && prof.termId === null, 'فیلترهای نامرتبط استاد حذف می‌شوند');
  ok(prof.nationalId === '1234', 'کد ملی فقط ارقام');
  ok(prof.status === 'ACTIVE', 'وضعیت استاد');

  const bad = parseAdvancedSearchParams({ entity: 'x', faculty: '-1', page: '0', status: 'BOGUS' });
  ok(bad.entity === 'student' && bad.facultyId === null && bad.page === 1 && bad.status === 'ALL', 'ورودی نامعتبر fail-safe می‌شود');

  const long = parseAdvancedSearchParams({ q: 'a'.repeat(200), name: 'ب'.repeat(200) });
  ok(long.q.length === MAX_QUERY_LENGTH, 'طول عبارت محدود می‌شود');
  ok(long.name.length <= 100, 'طول نام محدود می‌شود');

  const arr = parseAdvancedSearchParams({ entity: ['course', 'student'] as unknown as string[], q: ['علی', 'رضا'] as unknown as string[] });
  ok(arr.entity === 'course' && arr.q === 'علی', 'آرایهٔ پارامترها → اولین مقدار');

  const url = parseAdvancedSearchParams(new URLSearchParams('entity=professor&q=%D8%B9%D9%84%DB%8C&faculty=5&status=ACTIVE'));
  ok(url.entity === 'professor' && url.q === 'علی' && url.facultyId === 5, 'URLSearchParams هم پشتیبانی می‌شود');
}

console.log('\n— buildAdvancedSearchPlan —');
{
  const plan = buildAdvancedSearchPlan({ entity: 'student', q: 'علي', code: 'SA۰۱۲۵', nationalId: '۱۲۳۴' }, 500);
  ok(plan.limit === MAX_RESULTS, 'سقف نتایج در plan اعمال می‌شود');
  ok(plan.qNamePattern === '%علی%', 'الگوی نام q نرمال است');
  ok(plan.qCodePattern === null && plan.qNationalIdPattern === null, 'عبارت نامی الگوی کد/کد ملی نمی‌سازد');
  ok(plan.codePattern === '%SA0125%', 'الگوی فیلتر کد');
  ok(plan.nationalIdPattern === '%1234%', 'الگوی فیلتر کد ملی');
  ok(plan.namePattern === null, 'فیلتر نام خالی → null');
  const qCode = buildAdvancedSearchPlan({ q: 'SA۰۱۲۵' });
  ok(qCode.qCodePattern === '%SA0125%' && qCode.qNationalIdPattern === null, 'عبارت کد حرف‌دار فقط الگوی کد می‌سازد');
  const qNumeric = buildAdvancedSearchPlan({ q: '۱۲۳۴' });
  ok(qNumeric.qCodePattern === '%1234%' && qNumeric.qNationalIdPattern === '%1234%', 'عبارت عددی برای کد و کد ملی الگو می‌سازد');
  const noQ = buildAdvancedSearchPlan({});
  ok(noQ.qNamePattern === null && noQ.qCodePattern === null && noQ.qNationalIdPattern === null, 'بدون عبارت هیچ الگویی ساخته نمی‌شود');
}

console.log('\n— پوشاندن شناسه حساس —');
ok(maskNationalCode('1234567890') === '******7890', 'کد ملی فقط ۴ رقم آخر را نشان می‌دهد');
ok(maskNationalCode('') === '', 'خالی → خالی');

console.log('\n— گاردهای ایستا: دامنهٔ دانشگاهی و حریم خصوصی —');
{
  const page = read('app/admin/search/page.tsx');
  const actions = read('app/admin/search/actions.ts');
  const modules = read('lib/admin-modules.tsx');
  ok(/isRealUniversityId\(uniId\)/.test(page), 'صفحه گارد دانشگاه معتبر دارد');
  ok(/fail-closed/.test(page), 'رفتار fail-closed مستند شده است');
  ok(/universityEq\(students\.universityId, uniId\)/.test(page), 'کوئری دانشجو مقید به دانشگاه است');
  ok(/universityEq\(courses\.universityId, uniId\)/.test(page), 'کوئری درس مقید به دانشگاه است');
  ok(/universityEq\(staff\.universityId, uniId\)/.test(page), 'کوئری استاد مقید به دانشگاه است');
  ok(/eq\(faculties\.universityId, uniId\)/.test(page) && /eq\(majors\.universityId, uniId\)/.test(page), 'گزینه‌های دانشکده/رشته هم به دانشگاه محدودند');
  ok(/eq\(academic_terms\.universityId, uniId\)/.test(page), 'ترم‌های قابل انتخاب به دانشگاه محدودند');
  ok(/nationalId: nidFromCookie/.test(page) && !/nationalId:\s*sp\.nationalId/.test(page), 'کد ملی فقط از کوکی خوانده می‌شود نه پارامتر URL');
  ok(/SEARCH_NID_FILTER_COOKIE/.test(page) && /SEARCH_NID_FILTER_COOKIE/.test(actions), 'نام کوکی مشترک است');
  ok(/httpOnly:\s*true/.test(actions) && /maxAge:\s*15 \* 60/.test(actions), 'کوکی کد ملی HttpOnly و کوتاه‌مدت است');
  ok(/maskNationalCode\(decryptPii\(r\.nationalCodeEnc\)\)/.test(page), 'کد ملی در نتایج پوشانده می‌شود');
  ok(/maskNationalCode\(nidFromCookie\)/.test(page), 'خلاصهٔ فیلتر کد ملی هم پوشانده می‌شود');
  ok(/maxLength=\{MAX_QUERY_LENGTH\}/.test(page) && /PAGE_SIZE/.test(page), 'محدودیت طول و صفحه‌بندی در صفحه استفاده شده');
  ok(/\/admin\/search/.test(page) && /prefetch=\{false\}/.test(page), 'لینک‌های صفحه بدون prefetch هستند');
  ok(/requireRoleOrPermission/.test(page) && /requireRoleOrPermission/.test(actions), 'احراز هویت صفحه و اکشن');
  ok(!/\bdelete\b|deleteStudent|remove/.test(page.replace(/\/\*[\s\S]*?\*\//g, '')), 'صفحه هیچ کنش مخربی ندارد');
  ok(/href:\s*'\/admin\/search'/.test(modules), 'ماژول در رجیستری منوی مدیریت ثبت شده است');
}

if (fail) { console.log(`\n✗ ${fail} failed, ${pass} passed`); process.exit(1); }
console.log(`\n✓ همه (${pass}) گذشت`);
