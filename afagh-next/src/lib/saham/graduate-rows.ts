import 'server-only';
import { cityTitle, type SahamInstituteCode, type GeoTitles } from './saham-maps';
import { mapSahamClosed } from './codes';
import { sahamNative, sahamBirthYear, sahamEntryYear, sahamGradTermFromDate, type RawStudent } from './student-rows';
import { decryptPii } from '@/lib/pii';

/**
 * گزارش دانش‌آموختگان سهام (2-Graduate.xlsx):
 * شیت ۱ «اطلاعات ثبتی دانش آموختگان» (۴۳ ستون) + شیت ۲ «وضعیت نظام وظیفه».
 * منبع: همان RawStudent با فیلتر status=GRADUATED + بازهٔ تاریخ فراغت.
 */

/** سرستون‌های رسمی شیت اول — ترتیب عیناً همین باشد */
export const SAHAM_GRADUATE_HEADERS = [
  'نام موسسه آموزش عالی',
  'کد دانشکده / مرکز / واحد',
  'نام  دانشکده / مرکز / واحد',
  'استان محل استقرار  دانشکده / مرکز / واحد',
  'شهر محل استقرار  دانشکده / مرکز / واحد',
  'شیوه آموزش',
  'نوع تحصیل',
  'کد دوره تحصیلی',
  'دوره تحصیلی',
  'کد رشته تحصیلی',
  'رشته تحصیلی',
  'وضعیت کلی دانشجو',
  'کد وضعیت کلی دانشجو',
  'شماره دانشجویی',
  'سال ورود/ نیمسال اول یا دوم',
  'نیمسال فارغ‌التحصیلی',
  'نام',
  'نام خانوادگی',
  'جنسیت',
  'نام پدر',
  'شماره شناسنامه',
  'شماره ملی',
  'وضعیت تاهل',
  'دین',
  'سال تولد',
  'استان محل تولد',
  'شهر محل تولد',
  'بومی یا غیربومی',
  'استان محل سکونت دائمی',
  'شهر محل سکونت دائمی',
  'کد پستی محل سکونت دائمی',
  'آدرس محل سکونت دائمی',
  'شماره تلفن ثابت',
  'شماره تلفن همراه',
  'پست الکترونیکی',
  'تابعیت',
  'کشور تابعیت',
  'تعداد نیمسال های مرخصی',
  'تعداد نیمسال های مشروطی',
  'معدل کل',
  'جمع واحد گذرانده',
  'جمع واحد مردودی',
  'شناسه فراگیر اتباع خارجی',
] as const;

/** سرستون‌های رسمی شیت دوم «وضعیت نظام وظیفه» */
export const SAHAM_MILITARY_HEADERS = [
  'شماره ملی',
  'شماره دانشجویی',
  'نام',
  'نام خانوادگی',
  'وضعیت نظام وظیفه',
] as const;

export function toSahamGraduateRow(
  r: RawStudent,
  maps: Record<string, Record<string, string>>,
  codeRow: SahamInstituteCode | null,
  geo: GeoTitles,
): string[] {
  const m = (field: string, v: unknown) => mapSahamClosed(maps, field, v);
  const inst = codeRow ? { code: codeRow.code, title: codeRow.title } : { code: '', title: r.facultyTitle ?? '' };
  const provName = codeRow?.provinceCode ? (geo.province[codeRow.provinceCode] ?? '') : '';
  const cityName = cityTitle(geo, codeRow?.provinceCode ?? null, codeRow?.cityCode ?? null);
  // نیمسال فراغت: سه رقم آخر سال + شمارهٔ نیمسال (بند ۱۶ راهنمای سهام).
  // `eduEndYear` در دیتابیس خالی است، پس از تاریخ فراغت ساخته می‌شود.
  const gradTerm = r.eduEndYear != null
    ? sahamEntryYear(r.eduEndYear, r.eduEndSemester)
    : sahamGradTermFromDate(r.graduateDate);

  return [
    r.universityTitle,
    inst.code,
    inst.title,
    provName,
    cityName,
    r.teachingMode ? m('teaching_mode', r.teachingMode) : 'حضوری',
    m('study_type', r.studyType),
    r.degreeCode ?? '',
    m('degree', r.degreeTitle),
    r.majorCode ?? '',
    r.majorTitle ?? '',
    m('student_status', r.status),
    m('student_status_code', r.status),
    r.studentCode,
    sahamEntryYear(r.entryYear, r.entryTerm),
    gradTerm,
    r.firstName ?? '',
    r.lastName ?? '',
    m('gender', r.gender),
    r.fatherName ?? '',
    r.birthCertNo ?? '',
    decryptPii(r.nationalCodeEnc) || '',
    m('marital', r.maritalStatus),
    m('religion', r.religion),
    sahamBirthYear(r.birthDate),
    r.birthProvince ?? '',
    r.birthCity ?? '',
    sahamNative(r.nativeType),
    r.residenceProvince ?? '',
    r.residenceCity ?? '',
    r.postalCode ?? '',
    r.address ?? '',
    r.homeTell ?? '',
    r.mobile ?? '',
    r.email ?? '',
    r.countryTitle ?? (r.nationality === '120001' ? 'ایران' : ''),
    r.countryTitle ?? '',
    r.leaveSemesters != null ? String(r.leaveSemesters) : '',
    r.probationSemesters != null ? String(r.probationSemesters) : '',
    r.totalAverage ?? '',
    r.totalPassedUnits != null ? String(r.totalPassedUnits) : '',
    r.totalFailedUnits != null ? String(r.totalFailedUnits) : '',
    r.foreignStudentId ?? '',
  ];
}

export function toSahamMilitaryRow(r: RawStudent): string[] {
  return [
    decryptPii(r.nationalCodeEnc) || '',
    r.studentCode,
    r.firstName ?? '',
    r.lastName ?? '',
    r.militaryStatus ?? '',
  ];
}
