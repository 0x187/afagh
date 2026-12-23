import { useQuery } from '@tanstack/react-query';
import { FileText } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';

import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { faDigits, toEnDigits } from '@/lib/fa';
import {
  exportEduReport, exportFinanceReport, getEduReportOptions, getReportOptions,
  runEduReport, runFinanceReport,
  type ReportFilters, type ReportResult,
} from '@/lib/reports-api';

// ═══ Education reports center — port of admin/reports ═══

type ReportCat = 'students' | 'probation' | 'program' | 'exams' | 'classes'
  | 'finance' | 'finance-tuition' | 'finance-teaching' | 'finance-ops'
  | 'graduates' | 'council' | 'research';

// تمام دسته‌های مالی — فیلتر scope (FINANCE_CATS در ReportsClient)
const FINANCE_CATS = new Set<ReportCat>(['finance', 'finance-tuition', 'finance-teaching', 'finance-ops']);
type CardDef = {
  kind: string; icon: string; title: string; cat: ReportCat; needsTerm?: boolean;
  customs?: { key: string; title: string; type?: 'text' | 'number' | 'select'; options?: { value: string; label: string }[] }[];
};

const CATEGORIES: { key: ReportCat; label: string }[] = [
  { key: 'students', label: '🧑‍🎓 دانشجویی و فهرست' },
  { key: 'probation', label: '⚠️ مشروطی و آیین‌نامه' },
  { key: 'program', label: '🗓️ برنامه و نمره' },
  { key: 'exams', label: '📝 امتحانات' },
  { key: 'classes', label: '🏫 کلاس‌ها و استادان' },
  { key: 'graduates', label: '🎓 دانش‌آموختگان و مدارک' },
  { key: 'council', label: '🏛️ شورا و مکاتبات' },
  { key: 'research', label: '🔬 پژوهش و آزمون جامع' },
  { key: 'finance', label: '💰 پرداخت و حسابداری' },
  { key: 'finance-tuition', label: '🎓 شهریهٔ دانشجو' },
  { key: 'finance-teaching', label: '👨‍🏫 حق‌التدریس و شاخص‌های اساتید' },
  { key: 'finance-ops', label: '📦 انبار، قرارداد‌ها و پیمانکاران' },
];

// Full canonical catalog (ALL_REPORT_KINDS, 106 kinds) — cards, categories
// and titles verbatim from ReportsClient.tsx.
const CARDS: CardDef[] = [
  { kind: 'active-term', cat: 'students', icon: '🧑‍🎓', title: 'گزارش دانشجویان فعال ترم', needsTerm: true },
  { kind: 'status-summary', cat: 'students', icon: '📊', title: 'گزارش خلاصه وضعیت تحصیلی' },
  { kind: 'by-faculty', cat: 'students', icon: '🏛️', title: 'گزارش به تفکیک دانشکده' },
  { kind: 'by-major', cat: 'students', icon: '📚', title: 'گزارش دانشجویان هر رشته' },
  { kind: 'grade-status', cat: 'students', icon: '📝', title: 'دانشجویان برحسب وضعیت نمره', needsTerm: true },
  { kind: 'probation', cat: 'probation', icon: '⚠️', title: 'مشروطی‌های ترم', needsTerm: true },
  { kind: 'top', cat: 'program', icon: '🏆', title: 'گزارش نمرات برتر هر رشته' },
  { kind: 'incomplete', cat: 'students', icon: '📋', title: 'تکمیلی دانشجویان (پرونده ناقص)' },
  { kind: 'graduates', cat: 'graduates', icon: '🎓', title: 'دانش‌آموختگان' },
  { kind: 'entries', cat: 'students', icon: '📥', title: 'ورودی‌های جدید' },
  { kind: 'noshow', cat: 'students', icon: '🚫', title: 'عدم مراجعه‌ها' },
  { kind: 'transfers', cat: 'students', icon: '🔀', title: 'میهمان / انتقالی' },
  { kind: 'tuition', cat: 'finance-tuition', icon: '💰', title: 'گزارش شهریه / تراکنش مالی', needsTerm: true },
  { kind: 'payesh', cat: 'research', icon: '🗂️', title: 'گزارش پاسخ‌های طرح پایش' },
  { kind: 'jame', cat: 'research', icon: '🧮', title: 'دانشجویان واجد شرایط آزمون جامع' },
  { kind: 'docs', cat: 'graduates', icon: '📎', title: 'مدارک دانشجویان' },
  { kind: 'probation-violations', cat: 'probation', icon: '⚠️', title: 'تخلفات مشروطی', needsTerm: true },
  { kind: 'probation-chains', cat: 'probation', icon: '🔗', title: 'مشروطی متناوب و متوالی', needsTerm: true },
  { kind: 'unit-cap-violations', cat: 'probation', icon: '📏', title: 'عدم رعایت سقف و کف واحد', needsTerm: true },
  { kind: 'repeated-courses', cat: 'probation', icon: '🔁', title: 'دروس چندبار اخذشده' },
  { kind: 'student-weekly-conflicts', cat: 'program', icon: '🗓', title: 'تداخل برنامه هفتگی دانشجویان', needsTerm: true },
  { kind: 'student-exam-conflicts', cat: 'program', icon: '📝', title: 'تداخل برنامه امتحانی', needsTerm: true },
  { kind: 'prereq-violations', cat: 'probation', icon: '⛓', title: 'عدم رعایت پیش‌نیاز/هم‌نیاز', needsTerm: true },
  { kind: 'course-grade-status', cat: 'probation', icon: '📋', title: 'وضعیت درس و نمره', needsTerm: true, customs: [{ key: 'gradeStatus', title: 'وضع نمره' }, { key: 'samaCode', title: 'کد سما' }] },
  { kind: 'enrollment-pick', cat: 'program', icon: '🧾', title: 'انتخاب واحد دانشجویان', needsTerm: true },
  { kind: 'offered-course-roster', cat: 'program', icon: '👥', title: 'دانشجویان درس ارائه‌شده', needsTerm: true },
  { kind: 'top-students', cat: 'program', icon: '🏆', title: 'نفرات برتر (معدل کل)', customs: [
      { key: 'gpaMode', title: 'ملاک', type: 'select', options: [
        { value: 'OVERALL', label: 'معدل کل' }, { value: 'TERM', label: 'معدل نیمسال' }, { value: 'CUMULATIVE', label: 'معدل تا پایان ترم' }] },
      { key: 'gpaTerm', title: 'ترم ملاک' }, { key: 'gpaTermFrom', title: 'از ترم (اختیاری)' },
      { key: 'topN', title: 'تعداد نفرات (۰=همه)', type: 'number' }] },
  { kind: 'no-photo', cat: 'students', icon: '📷', title: 'دانشجویان فاقد عکس' },
  { kind: 'graduates-info', cat: 'graduates', icon: '🎓', title: 'اطلاعات دانش‌آموختگان' },
  { kind: 'status-report', cat: 'students', icon: '📊', title: 'وضعیت دانشجویان' },
  { kind: 'major-change-report', cat: 'students', icon: '🔀', title: 'تغییر رشته' },
  { kind: 'status-change-report', cat: 'students', icon: '🔄', title: 'تغییر وضعیت' },
  { kind: 'gpa-refresh-preview', cat: 'program', icon: '🧮', title: 'به‌روزرسانی معدل نیمسال' },
  { kind: 'profile-refresh', cat: 'program', icon: '👤', title: 'به‌روزرسانی نیمرخ تحصیلی' },
  { kind: 'portal-export', cat: 'program', icon: '📡', title: 'ارسال به پرتال' },
  { kind: 'exam-session-sheet', cat: 'exams', icon: '📄', title: 'صورت‌جلسه امتحان', needsTerm: true },
  { kind: 'seat-numbers', cat: 'exams', icon: '💺', title: 'شماره صندلی', needsTerm: true },
  { kind: 'final-exam-schedule', cat: 'exams', icon: '🗓', title: 'برنامه امتحانات پایان ترم', needsTerm: true },
  { kind: 'grade-entry-report', cat: 'exams', icon: '✍️', title: 'ثبت نمره استادان', needsTerm: true },
  { kind: 'grade-deadline', cat: 'exams', icon: '⏰', title: 'زمان‌بندی ثبت نمرات', needsTerm: true },
  { kind: 'empty-rooms', cat: 'classes', icon: '🏚', title: 'کلاس‌های خالی', needsTerm: true },
  { kind: 'weekly-timetable', cat: 'classes', icon: '🗓', title: 'برنامه هفتگی کلاس‌ها', needsTerm: true },
  { kind: 'room-conflicts', cat: 'classes', icon: '⚠️', title: 'تداخل برنامه کلاس‌ها', needsTerm: true },
  { kind: 'low-enrollment', cat: 'classes', icon: '📉', title: 'ظرفیت به حدنصاب نرسیده', needsTerm: true },
  { kind: 'makeup-courses', cat: 'classes', icon: '🩹', title: 'دروس جبرانی/پیش‌دانشگاهی' },
  { kind: 'staff-list', cat: 'classes', icon: '👨‍🏫', title: 'اساتید', needsTerm: true },
  { kind: 'staff-courses', cat: 'classes', icon: '📚', title: 'استادان مدرس دروس', needsTerm: true },
  { kind: 'staff-timetable', cat: 'classes', icon: '🗓', title: 'برنامه هفتگی اساتید', needsTerm: true },
  { kind: 'prof-formation-summary', cat: 'classes', icon: '📊', title: 'تشکیل کلاس استادان (خلاصه)', needsTerm: true },
  { kind: 'prof-formation-detail', cat: 'classes', icon: '📚', title: 'تشکیل کلاس استادان (به تفکیک درس)', needsTerm: true },
  { kind: 'prof-formation-none', cat: 'classes', icon: '🚫', title: 'استادان بدون جلسهٔ تشکیل‌شده', needsTerm: true },
  { kind: 'prof-sessions-unformed', cat: 'classes', icon: '⏳', title: 'جلسات تشکیل‌نشده', needsTerm: true, customs: [{ key: 'dateFrom', title: 'از تاریخ' }, { key: 'dateTo', title: 'تا تاریخ' }] },
  { kind: 'attendance-list', cat: 'classes', icon: '📝', title: 'حضور و غیاب', needsTerm: true },
  { kind: 'tuition-tariff', cat: 'finance-tuition', icon: '💰', title: 'تعرفه تحصیلی', needsTerm: true },
  { kind: 'tuition-statement', cat: 'finance-tuition', icon: '🧾', title: 'صورت‌حساب شهریه', needsTerm: true },
  { kind: 'total-payments', cat: 'finance', icon: '📊', title: 'گزارش کل پرداختی دانشجویان', needsTerm: true },
  { kind: 'student-payments', cat: 'finance', icon: '🧾', title: 'گزارش پرداختی دانشجویان (تفصیلی)', needsTerm: true },
  { kind: 'term-payments', cat: 'finance', icon: '💳', title: 'گزارش مبلغ پرداختی نیمسال', needsTerm: true },
  { kind: 'accounting-voucher', cat: 'finance', icon: '📑', title: 'سند حسابداری (دفتر روزنامه)', needsTerm: true, customs: [{ key: 'voucherNo', title: 'شماره سند' }] },
  { kind: 'term-financial', cat: 'finance-tuition', icon: '📈', title: 'گزارش مالی نیمسال (تجمیعی)', needsTerm: true },
  { kind: 'tuition-overview', cat: 'finance-tuition', icon: '🧮', title: 'مدیریت کلان وضعیت شهریه (هر دانشجو)', needsTerm: true },
  { kind: 'tuition-faculty-detail', cat: 'finance-tuition', icon: '🏛️', title: 'تفصیلی مالی (دانشکده × مقطع)', needsTerm: true },
  { kind: 'semester-detail', cat: 'finance-tuition', icon: '🧾', title: 'گزارش تفصیلی مالی دانشجویان در نیمسال', needsTerm: true },
  { kind: 'semester-major-detail', cat: 'finance-tuition', icon: '📐', title: 'گزارش مالی نیمسال (رشته × نیمسال ورود)', needsTerm: true },
  { kind: 'faculty-financial', cat: 'finance-tuition', icon: '🏢', title: 'گزارش مالی دانشکده‌ها', needsTerm: true },
  { kind: 'semester-financial', cat: 'finance-tuition', icon: '🧮', title: 'گزارش مالی نیمسال (تجمیع ورودی‌ها)', needsTerm: true },
  { kind: 'major-financial', cat: 'finance-tuition', icon: '📚', title: 'گزارش مالی نیمسال (مقطع × رشته)', needsTerm: true },
  { kind: 'sales-report', cat: 'finance', icon: '🧾', title: 'فروش مالی (خدمات آموزشی)', needsTerm: true },
  { kind: 'income-statement', cat: 'finance', icon: '📈', title: 'صورت سود و زیان', needsTerm: true },
  { kind: 'costing-report', cat: 'finance', icon: '🧮', title: 'بهای تمام‌شده و حاشیه', needsTerm: true },
  { kind: 'budget-variance', cat: 'finance', icon: '🎯', title: 'انحراف بودجه', needsTerm: true },
  { kind: 'balance-sheet', cat: 'finance', icon: '⚖️', title: 'ترکیب مطالبات و تعهدات', needsTerm: true },
  { kind: 'cash-flow', cat: 'finance', icon: '💧', title: 'صورت جریان نقدی (دریافت و پرداخت)', needsTerm: true },
  { kind: 'contractor-report', cat: 'finance-ops', icon: '🏗️', title: 'پیمانکاران و قرارداد‌ها', needsTerm: true },
  { kind: 'contractor-settlement', cat: 'finance-ops', icon: '🧾', title: 'ماه‌حساب پیمانکاران', needsTerm: true },
  { kind: 'insurance-report', cat: 'finance-ops', icon: '🛡️', title: 'بیمه و کسورات حق‌التدریس', needsTerm: true },
  { kind: 'legal-report', cat: 'finance-ops', icon: '⚖️', title: 'پرونده‌های حقوقی' },
  { kind: 'vat-report', cat: 'finance', icon: '🏷️', title: 'مالیات بر ارزش افزوده', needsTerm: true },
  { kind: 'general-ledger', cat: 'finance', icon: '📚', title: 'ریز دفتر کل', needsTerm: true },
  { kind: 'daily-journal', cat: 'finance', icon: '📅', title: 'گزارش روزانهٔ مالی', needsTerm: true },
  { kind: 'inventory-report', cat: 'finance-ops', icon: '📦', title: 'موجودی کالا' },
  { kind: 'company-expenses', cat: 'finance', icon: '💸', title: 'هزینه‌های شرکت', needsTerm: true },
  { kind: 'allocation-report', cat: 'finance', icon: '🔀', title: 'تخصیص هزینه‌های مشترک', needsTerm: true },
  { kind: 'revenue-hierarchy', cat: 'finance', icon: '🏛️', title: 'درآمد به تفکیک سلسله‌مراتب دانشکده/رشته', needsTerm: true },
  { kind: 'gl-trial-balance', cat: 'finance', icon: '🧮', title: 'تراز آزمایشی دفتر کل', needsTerm: true },
  { kind: 'gl-balance-sheet', cat: 'finance', icon: '⚖️', title: 'ترازنامه' },
  { kind: 'gl-income-statement', cat: 'finance', icon: '📈', title: 'صورت سود و زیان', needsTerm: true },
  { kind: 'defenses', cat: 'research', icon: '🎤', title: 'لیست دفاعیات' },
  { kind: 'proposals', cat: 'research', icon: '📄', title: 'پروپوزال' },
  { kind: 'council-edu', cat: 'council', icon: '🏛', title: 'شورای آموزشی', needsTerm: true },
  { kind: 'letter-templates', cat: 'council', icon: '📄', title: 'قالب‌های مکاتبات' },
  { kind: 'pending-requests', cat: 'council', icon: '⏳', title: 'درخواست‌های درانتظار' },
  { kind: 'transcript-card', cat: 'exams', icon: '🎓', title: 'کارنامه دانشجویان' },
  { kind: 'exam-entry-card', cat: 'exams', icon: '🎟', title: 'کارت ورود به جلسه', needsTerm: true },
  { kind: 'student-card', cat: 'graduates', icon: '🪪', title: 'کارت دانشجویی' },
  { kind: 'study-cert', cat: 'graduates', icon: '📜', title: 'گواهی اشتغال به تحصیل' },
  { kind: 'edu-confirm', cat: 'graduates', icon: '✅', title: 'تاییدیه تحصیلی' },
  { kind: 'grad-cert', cat: 'graduates', icon: '🎓', title: 'گواهی پایان تحصیلات' },
  { kind: 'military-defer', cat: 'graduates', icon: '🎖', title: 'معافیت تحصیلی' },
  { kind: 'finance-worklist', cat: 'finance', icon: '🗂️', title: 'کارتابل مالی (مانده دانشجویان)', customs: [{ key: 'onlyDebtors', title: 'فقط بدهکار (1)' }] },
  { kind: 'payroll-overview', cat: 'finance-teaching', icon: '💵', title: 'حق‌التدریس اساتید', needsTerm: true },
  { kind: 'bi-teaching-quality', cat: 'finance-teaching', icon: '🎯', title: 'کیفیت تدریس اساتید (BI)' },
  { kind: 'bi-facilities', cat: 'finance-teaching', icon: '🏫', title: 'امکانات کلاس‌ها (BI)' },
  { kind: 'graduation-dossiers', cat: 'graduates', icon: '🎓', title: 'پرونده‌های فراغت‌التحصیل', customs: [{ key: 'dossierStatus', title: 'وضعیت (کد)' }] },
  { kind: 'grade-audit-log', cat: 'program', icon: '📜', title: 'لاگ تغییرات نمرات', needsTerm: true },
  { kind: 'third-attempt', cat: 'probation', icon: '🔁', title: 'دروس بار سوم (مردودی دو بار)', needsTerm: true },
];

const COURSE_LEVEL_KINDS = new Set([
  'weekly-timetable', 'room-conflicts', 'empty-rooms', 'low-enrollment', 'makeup-courses',
  'staff-list', 'staff-courses', 'staff-timetable', 'payesh',
  'prof-formation-summary', 'prof-formation-detail', 'prof-formation-none', 'prof-sessions-unformed',
  'tuition-tariff', 'letter-templates', 'payroll-overview', 'bi-teaching-quality',
  'bi-facilities', 'graduation-dossiers', 'grade-audit-log',
]);

const faNum = (v: unknown): string =>
  v === null || v === undefined || v === '' ? '—' : String(v).replace(/\d/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]);

function jalaliSmart(value: unknown, withTime = false): string {
  if (value === null || value === undefined || value === '') return '—';
  const raw = String(value).trim();
  if (/^1[34]\d{2}[/-]\d{1,2}[/-]\d{1,2}/.test(raw)) return faDigits(raw.replace(/-/g, '/'));
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return faDigits(raw);
  try {
    const date = new Intl.DateTimeFormat('fa-IR-u-ca-persian', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
    if (!withTime) return date;
    return `${date} ${faDigits(String(d.getHours()).padStart(2, '0'))}:${faDigits(String(d.getMinutes()).padStart(2, '0'))}`;
  } catch {
    return faDigits(raw);
  }
}

type PhysicalCol = { key: string; title: string; format?: string; bottom?: { key: string; title: string; format?: string } };

// Sama forms: pair columns (top/bottom) share one physical column.
function physicalCols(columns: { key: string; title: string; format?: string; pair?: string; line?: string }[]): PhysicalCol[] {
  const out: PhysicalCol[] = [];
  for (const c of columns) {
    if (c.pair && c.line === 'bottom') {
      const top = out[out.length - 1];
      if (top) { top.bottom = c; continue; }
    }
    out.push({ key: c.key, title: c.title, format: c.format });
  }
  return out;
}

// «ستون‌های بیشتر» — همان کاتالوگ report-extra-columns (گزارش‌های فهرست دانشجو)
const EXTRA_COLS: { key: string; title: string; group: string }[] = [
  { key: 'nc', title: 'کد ملی', group: 'هویتی و تماس' }, { key: 'fatherName', title: 'نام پدر', group: 'هویتی و تماس' },
  { key: 'gender', title: 'جنسیت', group: 'هویتی و تماس' }, { key: 'mobile', title: 'موبایل', group: 'هویتی و تماس' },
  { key: 'email', title: 'ایمیل', group: 'هویتی و تماس' }, { key: 'birthDate', title: 'تاریخ تولد', group: 'هویتی و تماس' },
  { key: 'birthCertNo', title: 'شماره شناسنامه', group: 'هویتی و تماس' }, { key: 'placeOfBirth', title: 'محل تولد', group: 'هویتی و تماس' },
  { key: 'address', title: 'نشانی', group: 'هویتی و تماس' }, { key: 'postalCode', title: 'کد پستی', group: 'هویتی و تماس' },
  { key: 'st', title: 'وضعیت تحصیلی', group: 'تحصیلی' }, { key: 'y', title: 'سال ورود', group: 'تحصیلی' },
  { key: 'entryTerm', title: 'نیمسال ورود', group: 'تحصیلی' }, { key: 'entryDate', title: 'تاریخ ورود', group: 'تحصیلی' },
  { key: 'currentTermNo', title: 'شمارهٔ ترم جاری', group: 'تحصیلی' }, { key: 'totalAverage', title: 'معدل کل', group: 'تحصیلی' },
  { key: 'totalTakenUnits', title: 'واحد اخذشده', group: 'تحصیلی' }, { key: 'totalPassedUnits', title: 'واحد گذرانده', group: 'تحصیلی' },
  { key: 'totalFailedUnits', title: 'واحد مردودی', group: 'تحصیلی' }, { key: 'studyingMode', title: 'نحوهٔ تحصیل', group: 'تحصیلی' },
  { key: 'militaryStatus', title: 'وضعیت نظام وظیفه', group: 'تحصیلی' },
  { key: 'quotaType', title: 'سهمیه', group: 'پذیرش و سهمیه' }, { key: 'scholarshipType', title: 'نوع بورس', group: 'پذیرش و سهمیه' },
  { key: 'admissionSource', title: 'منبع پذیرش', group: 'پذیرش و سهمیه' }, { key: 'sanjeshFileNumber', title: 'شمارهٔ پروندهٔ سنجش', group: 'پذیرش و سهمیه' },
  { key: 'nativeType', title: 'بومی / غیربومی', group: 'پذیرش و سهمیه' },
  { key: 'faculty', title: 'دانشکده', group: 'گروه و رشته' }, { key: 'department', title: 'گروه آموزشی', group: 'گروه و رشته' },
  { key: 'majorCode', title: 'کد رشته', group: 'گروه و رشته' }, { key: 'degreeCode', title: 'کد مقطع', group: 'گروه و رشته' },
  { key: 'graduateDate', title: 'تاریخ دانش‌آموختگی', group: 'پایان تحصیلات' },
  { key: 'eduEndYear', title: 'سال پایان تحصیل', group: 'پایان تحصیلات' },
  { key: 'eduEndSemester', title: 'نیمسال پایان تحصیل', group: 'پایان تحصیلات' },
];
const EXTRA_COL_KINDS = new Set(['tuition', 'tuition-statement', 'total-payments', 'student-payments']);

function fmtCell(value: unknown, format?: string): string {
  if (value === null || value === undefined || value === '') return '—';
  switch (format) {
    case 'DATE': return jalaliSmart(value);
    case 'DATETIME': return jalaliSmart(value, true);
    case 'MONEY': return `${faNum(Math.round(Number(value) || 0).toLocaleString('en-US'))} ریال`;
    case 'AMOUNT': return faNum(Math.round(Number(value) || 0).toLocaleString('en-US'));
    case 'YEAR': return faNum(value);
    case 'NUMBER': return faNum(Number(value).toLocaleString('en-US'));
    default: return String(value);
  }
}

export type EduReportsPageProps = {
  initialKind?: string;
  initialTerm?: string;
  initialCourseCode?: string;
  initialAuto?: boolean;
  singleReport?: boolean;
  scope?: 'edu' | 'finance';
};

export function AdminEduReportsPage(props: EduReportsPageProps = {}) {
  const scope = props.scope ?? 'edu';
  const { data: opts, isLoading } = useQuery({
    queryKey: ['report-options', scope],
    queryFn: scope === 'finance' ? getReportOptions : getEduReportOptions,
    staleTime: 60_000,
  });

  const [kind, setKind] = useState(props.initialKind ?? 'active-term');
  const [cat, setCat] = useState<ReportCat>('students');
  const [search, setSearch] = useState('');
  const [term, setTerm] = useState(props.initialTerm ?? '');
  const [degreeId, setDegreeId] = useState(0);
  const [facultyId, setFacultyId] = useState(0);
  const [departmentId, setDepartmentId] = useState(0);
  const [majorId, setMajorId] = useState(0);
  const [entryYear, setEntryYear] = useState(0);
  const [q, setQ] = useState('');
  const [nationalCode, setNationalCode] = useState('');
  const [miss, setMiss] = useState('national');
  const [extra, setExtra] = useState<Record<string, string>>(props.initialCourseCode ? { courseCode: props.initialCourseCode } : {});
  const [termMode, setTermMode] = useState<'one' | 'many'>('one');
  const [manyTerms, setManyTerms] = useState<string[]>([]);
  const [extraCols, setExtraCols] = useState<string[]>([]);
  const [res, setRes] = useState<ReportResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [err, setErr] = useState('');

  // محدودسازی بر اساس مرکز (scope) + مجوزها (allowedKinds؛ null = مدیر ارشد، همه)
  const scopeFiltered = CARDS.filter((c) =>
    scope === 'finance' ? FINANCE_CATS.has(c.cat) : !FINANCE_CATS.has(c.cat));
  const allowedCards = opts?.allowedKinds
    ? scopeFiltered.filter((c) => opts.allowedKinds?.includes(c.kind))
    : scopeFiltered;
  const card = allowedCards.find((c) => c.kind === kind)
    ?? (props.singleReport ? CARDS.find((c) => c.kind === kind) : undefined);
  const kindAllowed = !opts?.allowedKinds || opts.allowedKinds.includes(kind);
  const showStudentFilters = !COURSE_LEVEL_KINDS.has(kind);
  const termValue = term || opts?.latestTerm || '';

  const visibleCards = useMemo(() => {
    const needle = toEnDigits(search.trim().toLowerCase());
    if (!needle) return allowedCards;
    return allowedCards.filter((c) => toEnDigits(c.title.toLowerCase()).includes(needle) || c.kind.includes(needle));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, opts, scope]);
  const tabKeys = CATEGORIES.map((c) => c.key).filter((k) => visibleCards.some((c) => c.cat === k));
  const activeCat = tabKeys.includes(cat) ? cat : tabKeys[0];
  const grid = visibleCards.filter((c) => c.cat === activeCat);

  const filters: ReportFilters = {
    term: card?.needsTerm ? termValue : '',
    terms: card?.needsTerm && termMode === 'many' && manyTerms.length > 1 ? manyTerms.join(',') : undefined,
    extraCols: EXTRA_COL_KINDS.has(kind) && extraCols.length ? extraCols.join(',') : undefined,
    degreeId, facultyId, departmentId, majorId, entryYear,
    q: q.trim(), nationalCode: nationalCode.trim(), miss, page: 1,
    ...extra,
  } as ReportFilters;

  async function run(page = 1) {
    setLoading(true);
    setErr('');
    try {
      setRes(await (scope === 'finance' ? runFinanceReport : runEduReport)(kind, { ...filters, page }));
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'خطای نامشخص در اجرای گزارش');
    } finally {
      setLoading(false);
    }
  }

  async function doExport() {
    setExporting(true);
    setErr('');
    try {
      const { header, lines } = await (scope === 'finance' ? exportFinanceReport : exportEduReport)(kind, { ...filters, page: 1 });
      const esc = (v: string) => {
        const s = /^[=+\-@|\t\r]/.test(v.trimStart()) ? `'${v}` : v;
        return `"${s.replace(/"/g, '""')}"`;
      };
      const csv = '\ufeff' + [header.map(esc).join(','), ...lines.map((l) => l.map(esc).join(','))].join('\r\n');
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `report-${kind}.csv`;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'خطای نامشخص در خروجی');
    } finally {
      setExporting(false);
    }
  }

  function pick(k: string) {
    setKind(k);
    setRes(null);
    setErr('');
    setExtra({});
    setExtraCols([]);
  }

  async function fetchExport() {
    return (scope === 'finance' ? exportFinanceReport : exportEduReport)(kind, { ...filters, page: 1 });
  }

  // خروجی صفحه‌گسترده (XLS = SpreadsheetML) از همان دادهٔ CSV
  async function doExcel() {
    setExporting(true);
    setErr('');
    try {
      const { header, lines } = await fetchExport();
      const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
      const row = (cells: string[]) => `<Row>${cells.map((c) => `<Cell><Data ss:Type="String">${esc(c)}</Data></Cell>`).join('')}</Row>`;
      const xml = '<?xml version="1.0" encoding="UTF-8"?>\n<?mso-application progid="Excel.Sheet"?>\n'
        + '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">'
        + `<Worksheet ss:Name="گزارش"><Table>${row(header)}${lines.map(row).join('')}</Table></Worksheet></Workbook>`;
      const blob = new Blob(['\ufeff' + xml], { type: 'application/vnd.ms-excel;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `report-${kind}.xls`;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'خطای نامشخص در خروجی');
    } finally {
      setExporting(false);
    }
  }

  // نمای چاپی: همهٔ ردیف‌های خروجی + سربرگ دانشگاه و امضاکنندگان
  async function doPrint() {
    setExporting(true);
    setErr('');
    try {
      const { header, lines } = await fetchExport();
      const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      const signers = opts?.signers?.length
        ? `<div style="display:flex;gap:16px;margin-top:24px;text-align:center">${opts.signers.map((sg) => `<div style="flex:1"><div style="height:40px"></div>${esc(sg)}</div>`).join('')}</div>`
        : '';
      const html = `<!doctype html><html dir="rtl" lang="fa"><head><meta charset="utf-8"><title>${esc(card?.title ?? 'گزارش')}</title>`
        + '<style>body{font-family:Tahoma,sans-serif;font-size:11px}table{width:100%;border-collapse:collapse}'
        + 'th,td{border:1px solid #999;padding:4px;text-align:right}th{background:#eee}</style></head><body>'
        + `<h2>${esc(opts?.universityTitle ?? '')}</h2><h3>${esc(card?.title ?? 'گزارش')}</h3>`
        + (res?.summary ? `<p>${esc(res.summary)}</p>` : '')
        + `<table><thead><tr>${header.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead>`
        + `<tbody>${lines.map((l) => `<tr>${l.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`
        + signers + '</body></html>';
      const w = window.open('', '_blank');
      if (!w) throw new Error('پنجرهٔ چاپ باز نشد؛ مسدودکنندهٔ پنجره را بررسی کنید.');
      w.document.write(html);
      w.document.close();
      w.focus();
      w.print();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'خطای نامشخص در چاپ');
    } finally {
      setExporting(false);
    }
  }

  const autoRan = useRef(false);
  useEffect(() => {
    if (props.initialAuto && opts && !autoRan.current) {
      autoRan.current = true;
      void run(1);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.initialAuto, opts]);

  if (isLoading || !opts) return <Skeleton className="h-72 w-full" />;

  return (
    <div className="space-y-4">
      <Card className="border-0 bg-gradient-to-l from-sky-800 via-indigo-900 to-slate-900 text-white">
        <CardContent className="flex flex-wrap items-start justify-between gap-3 p-5">
          <div>
            <h1 className="flex items-center gap-2 text-lg font-black"><FileText className="size-5" aria-hidden /> {props.singleReport ? (card?.title ?? 'گزارش') : 'مرکز گزارش‌های آموزشی'}</h1>
            <p className="mt-1 text-xs text-sky-100/80">{props.singleReport
              ? 'فیلترها را تنظیم کنید و گزارش را اجرا کنید.'
              : 'دانشجویان، وضعیت، نمرات، ورودی‌ها، فارغ‌التحصیلان و پژوهش — صفحه‌بندی‌شده با خروجی CSV'}</p>
            {props.singleReport ? (
              <Link to={scope === 'finance' ? '/admin/finance/reports' : '/admin/reports'} className="mt-1 inline-block text-[11px] font-bold text-sky-100 underline">
                ← بازگشت به فهرست گزارش‌ها
              </Link>
            ) : null}
            {opts.universityTitle ? (
              <p className="mt-1 flex items-center gap-1.5 text-[11px] font-bold text-sky-100/90">
                {opts.universityLogoUrl ? <img src={opts.universityLogoUrl} alt="" className="size-5 rounded bg-white object-contain" /> : null}
                {opts.universityTitle}
                {opts.signers?.length ? <span className="font-normal text-sky-100/70">— امضاکنندگان: {opts.signers.join(' · ')}</span> : null}
              </p>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" className="bg-white text-slate-900 hover:bg-white/90" disabled={loading} onClick={() => void run(1)}>{loading ? 'در حال اجرا…' : '▶ اجرای گزارش'}</Button>
            <Button size="sm" variant="outline" className="border-white/25 bg-white/10 text-white hover:bg-white/20" disabled={exporting} onClick={() => void doExport()}>{exporting ? '⏳…' : '📥 خروجی CSV'}</Button>
            <Button size="sm" variant="outline" className="border-white/25 bg-white/10 text-white hover:bg-white/20" disabled={exporting} onClick={() => void doExcel()}>📊 خروجی Excel</Button>
            <Button size="sm" variant="outline" className="border-white/25 bg-white/10 text-white hover:bg-white/20" disabled={exporting} onClick={() => void doPrint()}>🖨️ چاپ</Button>
          </div>
        </CardContent>
      </Card>

      {!props.singleReport && (
      <Card>
        <CardContent className="space-y-3 pt-4">
          <div className="flex flex-wrap items-center gap-2">
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="جستجوی گزارش…" className="h-8 max-w-xs text-[11px]" />
            {tabKeys.map((k) => (
              <button key={k} type="button" onClick={() => setCat(k)} className={`rounded-lg px-3 py-1.5 text-[11px] font-bold ${activeCat === k ? 'bg-indigo-700 text-white' : 'border border-border bg-card text-muted-foreground hover:bg-muted/50'}`}>{CATEGORIES.find((c) => c.key === k)?.label}</button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
            {grid.map((c) => (
              <button key={c.kind} type="button" onClick={() => pick(c.kind)} className={`flex items-center gap-2 rounded-xl border p-2 text-right text-[11px] font-bold transition ${kind === c.kind ? 'border-indigo-500 bg-indigo-50 text-indigo-900 dark:bg-indigo-950/40 dark:text-indigo-200' : 'border-border bg-card hover:border-indigo-300'}`}>
                <span className="text-base">{c.icon}</span><span className="line-clamp-2">{c.title}</span>
              </button>
            ))}
            {grid.length === 0 ? <p className="col-span-full py-4 text-center text-xs text-muted-foreground">گزارشی یافت نشد.</p> : null}
          </div>
        </CardContent>
      </Card>
      )}

      {props.singleReport && !kindAllowed ? (
        <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-bold text-rose-800 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-200">
          دسترسی به این گزارش در ماتریس دسترسی‌ها داده نشده است.
        </p>
      ) : null}

      <Card>
        <CardContent className="space-y-3 pt-4">
          <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-6">
            {card?.needsTerm ? (
              <label className="space-y-1 text-[10px] font-bold text-muted-foreground"><span>ترم</span>
                <select value={termValue} onChange={(e) => setTerm(e.target.value)} className="h-8 w-full rounded-lg border border-input bg-card px-1.5 text-[11px] font-bold"><option value="">—</option>{opts.terms.map((t) => <option key={t.code} value={t.code}>{t.code} {t.title ? `— ${t.title}` : ''}</option>)}</select>
              </label>
            ) : null}
            {card?.needsTerm ? (
              <div className="space-y-1 text-[10px] font-bold text-muted-foreground sm:col-span-2 lg:col-span-3">
                <span>حالت ترم</span>
                <div className="flex gap-1">
                  <button type="button" onClick={() => setTermMode('one')} className={`h-8 rounded-lg px-2 text-[11px] font-bold ${termMode === 'one' ? 'bg-indigo-700 text-white' : 'border border-border bg-card'}`}>یک ترم</button>
                  <button type="button" onClick={() => setTermMode('many')} className={`h-8 rounded-lg px-2 text-[11px] font-bold ${termMode === 'many' ? 'bg-indigo-700 text-white' : 'border border-border bg-card'}`}>چند ترم</button>
                </div>
                {termMode === 'many' ? (
                  <div className="flex max-h-24 flex-wrap gap-1 overflow-y-auto rounded-lg border border-border p-1.5">
                    {opts.terms.map((t) => (
                      <label key={t.code} className="flex items-center gap-1 rounded bg-muted/50 px-1.5 py-0.5 text-[10px]">
                        <input type="checkbox" checked={manyTerms.includes(t.code)} onChange={(e) => setManyTerms(e.target.checked ? [...manyTerms, t.code].slice(0, 60) : manyTerms.filter((x) => x !== t.code))} />
                        {faNum(t.code)}
                      </label>
                    ))}
                    <span className="w-full text-[10px]">{faNum(manyTerms.length)} ترم انتخاب‌شده (حداکثر ۶۰)</span>
                  </div>
                ) : null}
              </div>
            ) : null}
            {showStudentFilters ? (
              <>
                <label className="space-y-1 text-[10px] font-bold text-muted-foreground"><span>مقطع</span><select value={degreeId} onChange={(e) => setDegreeId(Number(e.target.value))} className="h-8 w-full rounded-lg border border-input bg-card px-1.5 text-[11px] font-bold"><option value={0}>همه</option>{opts.degrees.map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}</select></label>
                <label className="space-y-1 text-[10px] font-bold text-muted-foreground"><span>دانشکده</span><select value={facultyId} onChange={(e) => setFacultyId(Number(e.target.value))} className="h-8 w-full rounded-lg border border-input bg-card px-1.5 text-[11px] font-bold"><option value={0}>همه</option>{opts.faculties.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select></label>
                <label className="space-y-1 text-[10px] font-bold text-muted-foreground"><span>گروه</span><select value={departmentId} onChange={(e) => setDepartmentId(Number(e.target.value))} className="h-8 w-full rounded-lg border border-input bg-card px-1.5 text-[11px] font-bold"><option value={0}>همه</option>{opts.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
                <label className="space-y-1 text-[10px] font-bold text-muted-foreground"><span>رشته</span><select value={majorId} onChange={(e) => setMajorId(Number(e.target.value))} className="h-8 w-full rounded-lg border border-input bg-card px-1.5 text-[11px] font-bold"><option value={0}>همه</option>{opts.majors.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
                <label className="space-y-1 text-[10px] font-bold text-muted-foreground"><span>ورودی</span><select value={entryYear} onChange={(e) => setEntryYear(Number(e.target.value))} className="h-8 w-full rounded-lg border border-input bg-card px-1.5 text-[11px] font-bold"><option value={0}>همه</option>{opts.entryYears.map((y) => <option key={y} value={y}>{y}</option>)}</select></label>
                <label className="space-y-1 text-[10px] font-bold text-muted-foreground"><span>جستجو (کد/نام/کدملی)</span><Input value={q} onChange={(e) => setQ(e.target.value)} className="h-8 text-[11px]" /></label>
                <label className="space-y-1 text-[10px] font-bold text-muted-foreground"><span>کد ملی</span><Input value={nationalCode} onChange={(e) => setNationalCode(e.target.value)} className="h-8 font-mono text-[11px]" dir="ltr" /></label>
                {kind === 'incomplete' ? (
                  <label className="space-y-1 text-[10px] font-bold text-muted-foreground"><span>کمبود</span><select value={miss} onChange={(e) => setMiss(e.target.value)} className="h-8 w-full rounded-lg border border-input bg-card px-1.5 text-[11px] font-bold"><option value="national">کد ملی</option><option value="mobile">موبایل</option><option value="major">رشته</option></select></label>
                ) : null}
              </>
            ) : null}
          </div>
          {card?.customs?.length ? (
            <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-6">
              {card.customs.map((cu) => (
                <label key={cu.key} className="space-y-1 text-[10px] font-bold text-muted-foreground"><span>{cu.title}</span>
                  {cu.type === 'select' ? (
                    <select value={extra[cu.key] ?? ''} onChange={(e) => setExtra({ ...extra, [cu.key]: e.target.value })} className="h-8 w-full rounded-lg border border-input bg-card px-1.5 text-[11px] font-bold">
                      <option value="">{cu.key === 'gpaMode' ? 'معدل کل' : '—'}</option>
                      {(cu.options ?? []).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                    </select>
                  ) : (
                    <Input type={cu.type === 'number' ? 'number' : 'text'} value={extra[cu.key] ?? ''} onChange={(e) => setExtra({ ...extra, [cu.key]: e.target.value })} className="h-8 text-[11px]" />
                  )}
                </label>
              ))}
            </div>
          ) : null}
          {EXTRA_COL_KINDS.has(kind) ? (
            <details className="rounded-lg border border-border p-2">
              <summary className="cursor-pointer text-[11px] font-bold">ستون‌های بیشتر{extraCols.length ? ` (${faNum(extraCols.length)} انتخاب‌شده)` : ''}</summary>
              <div className="mt-2 grid gap-2 sm:grid-cols-3 lg:grid-cols-5">
                {[...new Set(EXTRA_COLS.map((c) => c.group))].map((g) => (
                  <div key={g} className="space-y-1">
                    <p className="text-[10px] font-black text-muted-foreground">{g}</p>
                    {EXTRA_COLS.filter((c) => c.group === g).map((c) => (
                      <label key={c.key} className="flex items-center gap-1 text-[11px]">
                        <input type="checkbox" checked={extraCols.includes(c.key)} onChange={(e) => setExtraCols(e.target.checked ? [...extraCols, c.key] : extraCols.filter((x) => x !== c.key))} />
                        {c.title}
                      </label>
                    ))}
                  </div>
                ))}
              </div>
            </details>
          ) : null}
          <div className="flex justify-end"><Button size="sm" disabled={loading} onClick={() => void run(1)}>{loading ? 'در حال اجرا…' : 'اجرا'}</Button></div>
        </CardContent>
      </Card>

      {err ? <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-bold text-rose-800 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-200">{err}</p> : null}

      {res ? (
        <Card id="report-result">
          <CardContent className="space-y-2 pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-black">{card?.title}</h2>
              <span className="text-[11px] text-muted-foreground">{faNum(res.total)} ردیف — صفحهٔ {faNum(res.page)} از {faNum(res.totalPages)}</span>
            </div>
            {res.summary ? <p className="text-[11px] font-bold text-indigo-700 dark:text-indigo-300">{res.summary}</p> : null}
            {res.rows.length === 0 ? <p className="py-8 text-center text-xs text-muted-foreground">داده‌ای برای این گزارش یافت نشد.</p> : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-right text-[11px]">
                    <thead className="bg-muted/60 text-muted-foreground"><tr>{physicalCols(res.columns).map((c) => (
                      <th key={c.key} className="whitespace-nowrap p-2 text-right font-black">
                        {c.bottom ? <span className="flex flex-col leading-4"><span>{c.title}</span><span className="border-t border-border/60">{c.bottom.title}</span></span> : c.title}
                      </th>))}</tr></thead>
                    <tbody>
                      {res.rows.map((row, i) => row.__kind === 'band' ? (
                        <tr key={i} className="border-t border-border/50 bg-indigo-50 font-black dark:bg-indigo-950/40">
                          <td colSpan={physicalCols(res.columns).length} className="whitespace-pre-line p-2">{String(row.__label ?? '')}</td>
                        </tr>
                      ) : (
                        <tr key={i} className={`border-t border-border/50 ${row.__kind === 'subtotal' ? 'bg-muted/60 font-black' : ''}`}>
                          {physicalCols(res.columns).map((c) => (
                            <td key={c.key} className="whitespace-nowrap p-2">
                              {c.bottom ? (
                                <span className="flex flex-col leading-4">
                                  <span>{fmtCell(row[c.key], c.format)}</span>
                                  <span className="border-t border-border/40">{fmtCell(row[c.bottom.key], c.bottom.format)}</span>
                                </span>
                              ) : fmtCell(row[c.key], c.format)}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                    {res.totals ? (
                      <tfoot>
                        <tr className="border-t-2 border-border bg-muted/70 font-black">
                          {physicalCols(res.columns).map((c) => (
                            <td key={c.key} className="whitespace-nowrap p-2">
                              {c.bottom ? (
                                <span className="flex flex-col leading-4">
                                  <span>{fmtCell(res.totals?.[c.key], c.format)}</span>
                                  <span className="border-t border-border/40">{fmtCell(res.totals?.[c.bottom.key], c.bottom.format)}</span>
                                </span>
                              ) : fmtCell(res.totals?.[c.key], c.format)}
                            </td>
                          ))}
                        </tr>
                      </tfoot>
                    ) : null}
                  </table>
                </div>
                {opts.signers?.length ? (
                  <div className="grid gap-2 border-t border-dashed border-border pt-4 text-center text-[11px] font-bold text-muted-foreground" style={{ gridTemplateColumns: `repeat(${opts.signers.length}, minmax(0, 1fr))` }}>
                    {opts.signers.map((s) => (
                      <div key={s}><div className="flex h-10 items-end justify-center text-[9px] font-normal">(امضا)</div>{s}</div>
                    ))}
                  </div>
                ) : null}
                <div className="flex justify-end gap-1">
                  <Button size="sm" variant="outline" className="h-7 text-[10px]" disabled={res.page <= 1 || loading} onClick={() => void run(res.page - 1)}>قبلی</Button>
                  <Button size="sm" variant="outline" className="h-7 text-[10px]" disabled={res.page >= res.totalPages || loading} onClick={() => void run(res.page + 1)}>بعدی</Button>
                </div>
              </>
            )}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}


// ── Single-report detail (admin/reports/:id) ──
// Validates the kind against the ported catalog; query params term /
// courseCode / scope / auto mirror the reference page.
export function AdminReportDetailPage() {
  const { id = '' } = useParams();
  const [searchParams] = useSearchParams();
  if (!CARDS.some((c) => c.kind === id)) {
    return (
      <Card><CardContent className="py-8 text-center text-sm font-bold">
        گزارش یافت نشد.
      </CardContent></Card>
    );
  }
  return (
    <AdminEduReportsPage
      key={id}
      initialKind={id}
      initialTerm={searchParams.get('term') ?? undefined}
      initialCourseCode={searchParams.get('courseCode') ?? undefined}
      initialAuto={searchParams.get('auto') === '1'}
      scope={searchParams.get('scope') === 'finance' ? 'finance' : 'edu'}
      singleReport
    />
  );
}
