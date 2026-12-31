'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { adminBulkEducationalDropAction, backfillRolesAction, bulkForcePasswordChangeAction, bulkResetPasswordsAction, createStaffExpertAction, deleteStudentCompletelyAction, getCohortStats, getTranscript, getTranscriptRegulation, loadStaffListAction, resetUserPasswordAction, saveUserRolesAction, setStudentRegulationAction, setStudentTermStateAction, setUserActiveAction, updateStaffProfileAction, updateStudentProfileAction, adminDropEnrollmentAction, type TranscriptRow, type StudentProfilePatch } from './actions';
import { askConfirm } from '@/lib/ui-feedback';
import { requestStepUpAction } from '@/lib/step-up-actions';
import type { RegulationConfig } from '@/lib/regulations-engine';
import { ClientTh, ServerTh, useClientTable, type ColumnDef } from '@/components/DataTable';
import { gradeStatusChip, gradeStatusFa, studentStatusChip, studentStatusFa } from '@/lib/student-labels';
import MobileCardList from '@/components/MobileCardList';
import { useConfirm } from '@/components/ui/Confirm';
import Modal from '@/components/ui/Modal';

// ── هستهٔ خالص و قرارداد داده از ماژول‌های جدا (ریفکتور دور ۱۱) ──
import type { StudentItem, RegulationPick, Pagination, StaffItem, CodeLabels, TranscriptPrintOptions, OriginUniversity, CohortStats} from './types';
import { DEFAULT_PRINT_OPTIONS } from './types';
import { regThresholds, groupTranscript, faNum } from './transcript-utils';
import ExportWordButton from '@/components/ExportWordButton';
import OfficialTranscriptView from './components/OfficialTranscriptView';
import { adminSetGradeAction, getStudentGradeAuditLog, resolveSamaCodeForGradeAction } from '@/app/admin/grades/actions';
import { GRADE_STATUS_CODES } from '@/lib/grade-status-codes';
import { faAllTokens, faIncludes } from '@/lib/persian-search';

// ── پنل‌های پرونده (ریفکتور UI/UX): فرم دانشجو و فرم استاد از این فایل جدا شدند ──
import StudentProfilePanel from './profile/StudentProfilePanel';
import StaffProfilePanel from './profile/StaffProfilePanel';
import {
 buildStaffDraft, buildStudentDraft, isDraftDirty, staffPatchFromDraft, studentPatchFromDraft,
 type ProfileDraft,
} from './profile/profile-draft';

import PrintTranscriptButton from '@/components/PrintTranscriptButton';
import { formatJalaliDateTime } from '@/lib/calendar';

/**
 * میان‌برهای «امور اساتید و آموزش» — فقط مسیر‌های واقعیِ ثبت‌شده در
 * `ADMIN_MODULES` (بدون مسیر ساختگی).
 *
 * قاعده: یک کارت = یک مقصد؛ هیچ دو کارتی href یکسان ندارند.
 * کارت‌های حذف‌شده و دلیلشان:
 * • «تغییر کلمهٔ عبور جاری» → با اکشن سربرگ/صفحهٔ `/change-password` تکراری بود.
 * • «معرفی استاد جدید» → همان تب «معرفی و پرونده اساتید» بالای همین صفحه.
 * • «تخصیص استاد راهنمای جمعی» و «ارسال پیامک به دانشجویان کلاس» → فقط toast
 * نمایش می‌دادند و هیچ صفحه‌ای باز نمی‌کردند (میان‌بر بی‌مقصد).
 */
const EDU_QUICK_LINKS: { href: string; icon: string; title: string; desc: string; tone: string }[] = [
 {
 href: '/admin/class-sessions',
 icon: '🎓',
 title: 'مدیریت جلسات درس (حضور و غیاب و جبرانی)',
 desc: 'جدول جلسات درس با پرچم‌های تعطیل/فوق‌برنامه/فعال، ممیزی زمانی و لیست دانشجویان',
 tone: 'bg-purple-100 text-purple-800',
 },
 {
 href: '/admin/attendance-control',
 icon: '⏱️',
 title: 'کنترل حضور و غیاب کلاس‌ها',
 desc: 'ثبتِ تشکیلِ کلاس‌های امروز در اتاق‌های تحت مسئولیت — به‌نامِ استاد هر درس',
 tone: 'bg-indigo-100 text-indigo-800',
 },
 {
 href: '/admin/weekly-board',
 icon: '🗓️',
 title: 'سردر برنامهٔ هفتگی',
 desc: 'برنامهٔ هفتگی کلاس‌ها — قابل چاپ برای نصب روی سردر',
 tone: 'bg-teal-100 text-teal-800',
 },
 {
 href: '/admin/offering-editor',
 icon: '🛠️',
 title: 'تعریف درس در ترم',
 desc: 'ظرفیت، زمان کلاس، سالن و امتحان — با گارد تداخل',
 tone: 'bg-violet-100 text-violet-800',
 },
 {
 href: '/admin/curriculum',
 icon: '📚',
 title: 'کاتالوگ و سرفصل رشته‌ها',
 desc: 'مدیریت چارت، انتقال کاتالوگ و سقف واحد‌ها',
 tone: 'bg-emerald-100 text-emerald-800',
 },
 {
 href: '/admin/reports',
 icon: '📑',
 title: 'مرکز گزارش‌های آموزشی',
 desc: 'فعال ترم، خلاصه وضعیت، مشروطی، برترها + خروجی Excel',
 tone: 'bg-blue-100 text-blue-800',
 },
];

export default function StudentsManagerClient(props: {
 /** اکشن سروری: فیلتر کد ملی را در کوکی HttpOnly ذخیره می‌کند (نه در URL) */
 setNationalCodeFilter: (code: string) => Promise<void>;
 logoUrl?: string | null;
 codeLabels?: CodeLabels | null;
 regulations?: RegulationPick[];
 students: StudentItem[];
 /**
 * فهرست استادان دیگر در رندر اولیه ارسال نمی‌شود (۱.۶۶MB → ~۱۲۰KB).
 * با باز شدن تب «استادان» از اکشن `loadStaffListAction` واکشی می‌شود.
 * این پراپ فقط برای سازگاری/تست باقی مانده است.
 */
 staffList?: StaffItem[];
 pagination?: Pagination;
 degrees?: { id: number; title: string }[];
 majorOptions?: { id: number; name: string; code?: string | null; facultyId?: number | null; degreeLevelId?: number | null }[];
 facultyOptions?: { id: number; name: string }[];
 acceptOptions?: { code: string; title: string }[];
 termStatusOptions?: { code: number; title: string }[];
 /** فهرست ترم‌های دانشگاه — برای تعیین وضعیت روی ترمی که هنوز ردیفی ندارد */
 termChoices?: { code: string; title: string }[];
 deptOptions?: { id: number; name: string; facultyId: number | null }[];
 /** گزینه‌های محل تولد/صدور از geo (سراسری) — کد وزارت در سرور resolve می‌شود */
 geoPlaces?: { title: string; ministryCode: string | null }[];
 statusCounts?: { status: string; n: number }[];
 canEditGrades?: boolean;
 /** نام و نقش کاربر جاری — برای درج «صادرکننده» زیر کارنامه */
 issuerName?: string;
 issuerRole?: string;
 /** EDU_EXPERT / ADMIN / GRADUATEAFFAIRS — تغییر وضعیت نیمسال و ساخت ترم مرخصی */
 canEditTermStatus?: boolean;
 /** فقط ADMIN — ویرایش/ذخیرهٔ پروندهٔ دانشجو و استاد (سمت سرور هم همین است) */
 canPrintForms?: boolean;
 canEditProfile?: boolean;
 /** ADMIN / EDU_EXPERT / GRADUATEAFFAIRS — اکشن تغییر آیین‌نامهٔ دانشجو */
 canEditRegulation?: boolean;
 /** ADMIN / FINANCE_EXPERT / FINANCE — میانبر کارنامهٔ مالی (همان نقش‌های صفحهٔ مالی) */
 canViewFinance?: boolean;
 rolesAll?: { id: number; code: string; title: string; isSystem: number | boolean | null }[];
 userRoleIds?: Record<number, number[]>;
 universities?: { id: number; code: string; title: string; kind: string; saminCode?: string | null }[];
 currentUniversityCode?: string;
}) {
 // انتخاب بخش اصلی (دانشجویان / اساتید / عملیات سریع)
 const [mainView, setMainView] = useState<'students' | 'professors' | 'quick_menu'>('students');
 // مجوز‌ها (از صفحهٔ سرور می‌آید؛ اکشن‌ها هم مستقلاً همین را بررسی می‌کنند)
 const canEditProfile = props.canEditProfile ?? false;
 const canEditRegulation = props.canEditRegulation ?? false;

 // تب‌های فرم دانشجو — لیست اول است و ۴ تب اطلاعات در یک تب ادغام شده‌اند
 const [stuTab, setStuTab] = useState<'list' | 'info_combined' | 'transcript'>('list');

 // تب‌های فرم استاد — لیست اول است و ۳ تب اطلاعات در یک تب ادغام شده‌اند
 const [profTab, setProfTab] = useState<'list' | 'info_combined'>('list');

 // ناوبری و انتخاب
 const [selectedStuIdx, setSelectedStuIdx] = useState<number>(0);
 const [selectedProfIdx, setSelectedProfIdx] = useState<number>(0);

 /**
 * فهرست استادان — **واکشی تنبل**.
 * چرا؟ قبلاً ~۱۴۰۰ ردیف × ۳۵ فیلد در رندر اولیه به مرورگر می‌آمد
 * (HTML ۱.۶۶MB / ۱۷۰KB gzip و رندر ۶۷۳ms). حالا فقط با باز کردن تب
 * «استادان» یک‌بار واکشی و در همین state کش می‌شود.
 */
 const [staffList, setStaffList] = useState<StaffItem[]>(props.staffList ?? []);
 const [staffRoleIds, setStaffRoleIds] = useState<Record<number, number[]>>(props.userRoleIds ?? {});
 const [staffLoading, setStaffLoading] = useState(false);
 const [staffLoadError, setStaffLoadError] = useState<string>('');
 // جست‌وجوی استادان سمتِ سرور است — state باید قبل از effectِ واکشی تعریف شود
 const [staffQuery, setStaffQuery] = useState('');
 const [staffTotal, setStaffTotal] = useState<number | null>(null);
 const staffRequestedRef = useRef(false);
 // اسکرول جدول نتیجه به دید کاربر بعد از جستجو (نتیجه زیر فولد گم نشود)
 const staffTableWrapRef = useRef<HTMLDivElement | null>(null);
 const studentsTableWrapRef = useRef<HTMLDivElement | null>(null);
 const [searchQuery, setSearchQuery] = useState<string>(props.pagination?.q ?? '');
 const [toastMsg, setToastMsg] = useState<string>('');
 /* دیالوگ تأییدِ استایل‌دار به‌جای `window.confirm` بومی — برای عملیات
 برگشت‌پذیرنشدنی (غیرفعال‌کردن حساب کامل) پیام هشدار و دکمهٔ قرمز دارد. */
 const confirmDialog = useConfirm();
 const [quickActionModal, setQuickActionModal] = useState<string | null>(null);
 const [transcript, setTranscript] = useState<TranscriptRow[] | null>(null);
 const [transcriptLoading, setTranscriptLoading] = useState(false);
 // پیکربندی اجرایی آیین‌نامه ملاک دانشجو (مبنای قبولی/مشروطی کارنامه)
 const [regConfig, setRegConfig] = useState<RegulationConfig | null>(null);
 // نمای کارنامه: رسمی (پیش‌فرض) یا جدول سادهٔ نمرات
 const [transcriptView, setTranscriptView] = useState<'official' | 'simple'>('official');
 // گزینه‌های چاپ کارنامه (تیک‌های تنظیمات چاپ سما) + آمار رتبهٔ هم‌رشته‌ای
 const [printOptions, setPrintOptions] = useState<TranscriptPrintOptions>(DEFAULT_PRINT_OPTIONS);
 const [rankScope, setRankScope] = useState<'year' | 'term'>('year');
 const [cohortStats, setCohortStats] = useState<CohortStats | null>(null);
 const [cohortLoading, setCohortLoading] = useState(false);
 const [cohortError, setCohortError] = useState(false);

 // مودال ثبت / اصلاح نمره
 const [gradeEditTarget, setGradeEditTarget] = useState<TranscriptRow | null>(null);
 const [gradeEditModalOpen, setGradeEditModalOpen] = useState(false);
 const [gradeValueInput, setGradeValueInput] = useState<string>('');
 const [gradeReasonInput, setGradeReasonInput] = useState<string>('');
 const [gradeSaving, setGradeSaving] = useState(false);
 // تأیید دومرحله‌ای ثبت نمره (رمز عبور — ۱۰ دقیقه معتبر)
 const [gradeNeedsStepUp, setGradeNeedsStepUp] = useState(false);
 const [gradeStepUpPw, setGradeStepUpPw] = useState('');
 const [gradeStepUpBusy, setGradeStepUpBusy] = useState(false);
 const [autoSamaCode, setAutoSamaCode] = useState<{ code: string | null; title: string }>({ code: null, title: 'در حال محاسبه...' });
 const [selectedSamaCode, setSelectedSamaCode] = useState<string>('AUTO');

  // ── تغییر وضعیت نیمسال (مرخصی/در حال تحصیل/...) ──
  const [termStatusModal, setTermStatusModal] = useState<{ termCode: string; termTitle: string | null; current: string | null } | null>(null);
  const [termStatusCode, setTermStatusCode] = useState<string>('');
  const [termStatusReason, setTermStatusReason] = useState<string>('');
  const [termStatusSaving, setTermStatusSaving] = useState(false);
 const [termPickCode, setTermPickCode] = useState<string>('');
 // ── حذف آموزشی گروهی ──
 const [bulkDropOpen, setBulkDropOpen] = useState(false);
 const [bulkDropIds, setBulkDropIds] = useState<number[]>([]);
 const [bulkDropReason, setBulkDropReason] = useState('');
 const [bulkDropSaving, setBulkDropSaving] = useState(false);

 // مودال تاریخچه لاگ تغییرات نمره
 const [auditLogModalOpen, setAuditLogModalOpen] = useState(false);
 const [auditLogs, setAuditLogs] = useState<any[]>([]);
 const [auditLogsLoading, setAuditLogsLoading] = useState(false);

 // ── مدیریت حساب وب کاربر (فعال/غیرفعال + تغییر رمز — فقط ADMIN) ──
 const [pwModalFor, setPwModalFor] = useState<{ userId: number; name: string } | null>(null);
 const [pwInput, setPwInput] = useState('');
 const [bulkOpen, setBulkOpen] = useState(false);
 const [bulkScope, setBulkScope] = useState<'student' | 'professor'>('student');
 const [bulkPass, setBulkPass] = useState('');
 const [bulkSaving, setBulkSaving] = useState(false);
 const [bulkBackfill, setBulkBackfill] = useState(false);
 const [bulkMode, setBulkMode] = useState<'password' | 'force_change'>('password');
 // ── ثبت استاد/کارکن جدید (مودال) ──
 const [createStaffOpen, setCreateStaffOpen] = useState(false);
 const [createStaffBusy, setCreateStaffBusy] = useState(false);
 const [createStaffMsg, setCreateStaffMsg] = useState('');
 const [csf, setCsf] = useState({ nc: '', fn: '', ln: '', father: '', bcn: '', gender: '', mobile: '', email: '', code: '', type: '' });
 const [pwSaving, setPwSaving] = useState(false);
 // ── تخصیص نقش (کارشناس/استاد/… — فقط ADMIN) ──
 const [roleModalFor, setRoleModalFor] = useState<{ userId: number; name: string } | null>(null);
 const [roleSel, setRoleSel] = useState<Set<number>>(new Set());
 const [roleSaving, setRoleSaving] = useState(false);
 const [roleMsg, setRoleMsg] = useState('');
 const roleTitle = (r: { id: number; code: string; title: string }) => (r.title && r.title.trim()) || r.code;
 const staffIsAdmin = (st: StaffItem) => (st.staffType ?? '').includes('اداری') || (st.staffType ?? '').includes('کارشناس');
 const staffIsEdu = (st: StaffItem) => (st.staffType ?? '').includes('هیئت') || (st.staffType ?? '').includes('مربی') || (st.staffType ?? '').includes('استاد');
 const staffEngageLabel = (st: StaffItem) => {
 if (staffIsAdmin(st) && staffIsEdu(st)) return 'فعال / اشتغال به تدریس و کار اداری';
 if (staffIsAdmin(st)) return 'فعال / اشتغال به کار اداری';
 return 'فعال / اشتغال به تدریس';
 };
 const openRoleModalFor = (st: StaffItem) => {
 if (!st.userId) { showToast('شناسه کاربری این پرونده یافت نشد.'); return; }
 setRoleMsg('');
 setRoleSel(new Set(staffRoleIds?.[st.userId] ?? []));
 setRoleModalFor({ userId: st.userId, name: `${st.firstName} ${st.lastName}` });
 };
 const handleToggleActive = async (userId: number | null | undefined, next: boolean, name: string) => {
 if (!userId) { showToast('شناسه کاربری این پرونده یافت نشد.'); return; }
 const ok = await confirmDialog({
 title: next ? 'فعال‌سازی حساب کامل' : 'غیرفعال‌سازی حساب کامل',
 body: `حساب «${name}» ${next ? 'فعال' : 'غیرفعال'} شود؟ شامل ورود، کارتابل، برنامه‌ریزی، نشست‌ها و OTPها.`,
 confirmText: next ? 'فعال کن' : 'غیرفعال کن',
 danger: !next,
 });
 if (!ok) return;
 const r = await setUserActiveAction(userId, next).catch(() => ({ ok: false, error: 'ارتباط با سامانه برقرار نشد. اتصال اینترنت را بررسی کنید و دوباره تلاش کنید.' }));
 showToast(r.ok ? (next ? '✅ حساب کامل فعال شد.' : '⛔ حساب کامل غیرفعال شد (ورود/کارتابل/برنامه‌ریزی/نشست‌ها قطع شدند).') : (r.error || 'انجام نشد.'));
 if (r.ok) router.refresh();
 };
 // ── ذخیرهٔ پروندهٔ استاد: از پیش‌نویس فرم (به‌جای خواندن DOM با data-f) ──
 const [staffSaving, setStaffSaving] = useState(false);
 const handleSaveStaff = async () => {
 if (!currentStaff) { showToast('پروندهٔ استادی انتخاب نشده است.'); return; }
 if (!canEditProfile) { showToast('فقط مدیر سیستم (ADMIN) اجازهٔ ویرایش پروندهٔ استاد را دارد.'); return; }
 const built = staffPatchFromDraft(staffDraft, JSON.parse(staffDraftInitRef.current || '{}') as ProfileDraft);
 if ('error' in built) { showToast(built.error); return; }
 if (!Object.keys(built.patch).length) { showToast('تغییری برای ذخیره نیست.'); return; }
 setStaffSaving(true);
 try {
 const r = await updateStaffProfileAction(currentStaff.id, built.patch as Parameters<typeof updateStaffProfileAction>[1]);
 showToast(r.ok ? '✅ اطلاعات استاد با موفقیت ذخیره شد.' : (r.error || 'انجام نشد.'));
 if (r.ok) {
 // مقادیر ذخیره‌شده مبنای مقایسهٔ بعدی می‌شوند تا شاخص «تغییرات ذخیره‌نشده» پاک شود
 staffDraftInitRef.current = JSON.stringify(staffDraft);
 setStaffEditing(false);
 router.refresh();
 }
 } catch {
 showToast('ارتباط با سامانه برقرار نشد. اتصال اینترنت را بررسی کنید و دوباره تلاش کنید.');
 } finally {
 setStaffSaving(false);
 }
 };
 const handleResetPassword = async (e: React.FormEvent) => {
 e.preventDefault();
 if (!pwModalFor) return;
 setPwSaving(true);
 try {
 const r = await resetUserPasswordAction(pwModalFor.userId, pwInput);
 showToast(r.ok ? `✅ رمز «${pwModalFor.name}» تغییر کرد (در اولین ورود باید عوض شود).` : (r.error || 'انجام نشد.'));
 if (r.ok) { setPwModalFor(null); setPwInput(''); router.refresh(); }
 } finally {
 setPwSaving(false);
 }
 };

 const handleBulkReset = async (e: React.FormEvent) => {
 e.preventDefault();
 setBulkSaving(true);
 try {
 let r;
  if (bulkMode === 'force_change') {
 r = await bulkForcePasswordChangeAction(bulkScope);
 if (!r.ok) { showToast(r.error || 'انجام نشد.'); return; }
 showToast(`✅ ${(r.count ?? 0).toLocaleString('fa-IR')} حساب ${bulkScope === 'student' ? 'دانشجویی' : 'استادی'} ملزم به تغییر رمز در ورود بعدی شدند (رمز فعلی دست نخورد).`);
 setBulkOpen(false);
 router.refresh();
 return;
 } else {
 r = await bulkResetPasswordsAction(bulkScope, bulkPass);
 }
 if (!r.ok) { showToast(r.error || 'انجام نشد.'); return; }
 let extra = '';
 if (bulkBackfill) {
 const b = await backfillRolesAction();
 extra = b.ok ? ` | نقش‌ها: +${(b.inserted ?? 0).toLocaleString('fa-IR')}` : ` | نقش‌ها: ${b.error || 'عملیات انجام نشد. لطفاً دوباره تلاش کنید.'}`;
 }
 const modeLabel = 'رمز';
 showToast(`✅ رمز ${modeLabel} ${(r.count ?? 0).toLocaleString('fa-IR')} حساب ${bulkScope === 'student' ? 'دانشجویی' : 'استادی'} بازنشانی شد (ورود اول اجباری به تغییر).${extra}`);
 setBulkOpen(false);
 setBulkPass('');
 router.refresh();
 } catch (err: any) {
 showToast(err?.message || 'ارتباط با سامانه برقرار نشد. اتصال اینترنت را بررسی کنید و دوباره تلاش کنید.');
 } finally {
 setBulkSaving(false);
 }
 };

 const handleSaveRoles = async (e: React.FormEvent) => {
 e.preventDefault();
 if (!roleModalFor) return;
 setRoleSaving(true);
 setRoleMsg('');
 try {
 const r = await saveUserRolesAction(roleModalFor.userId, [...roleSel]);
 if (!r.ok) { setRoleMsg(`⚠ ${r.error || 'ذخیره نشد.'}`); return; }
 setRoleMsg(`✅ ${(r.added ?? 0).toLocaleString('fa-IR')} نقش اضافه، ${(r.removed ?? 0).toLocaleString('fa-IR')} نقش حذف شد.`);
 setRoleModalFor(null);
 showToast(`نقش‌های «${roleModalFor.name}» ذخیره شد.`);
 router.refresh();
 } catch (err: any) {
 setRoleMsg(`⚠ ${err?.message || 'ارتباط با سامانه برقرار نشد. اتصال اینترنت را بررسی کنید و دوباره تلاش کنید.'}`);
 } finally {
 setRoleSaving(false);
 }
 };

 const handleCreateStaff = async (e: React.FormEvent) => {
 e.preventDefault();
 setCreateStaffBusy(true);
 setCreateStaffMsg('');
 try {
 const r = await createStaffExpertAction({
 nationalCode: csf.nc, firstName: csf.fn, lastName: csf.ln,
 fatherName: csf.father, birthCertNo: csf.bcn, gender: csf.gender || undefined,
 mobile: csf.mobile, email: csf.email, staffCode: csf.code, staffType: csf.type,
 });
 if (!r.ok) { setCreateStaffMsg(`⚠ ${r.error || 'ثبت نشد.'}`); return; }
 setCreateStaffMsg(r.reused
 ? '✅ این کد ملی از قبل در سامانه بود؛ رکورد استادی/کارمندی به همان کاربر متصل شد. نقش‌ها را از ستون «نقش‌ها» تنظیم کنید.'
 : '✅ حساب ساخته شد؛ نقش‌های کارشناس را می‌توانید از ستون «نقش‌ها» بدهید.');
 setCsf({ nc: '', fn: '', ln: '', father: '', bcn: '', gender: '', mobile: '', email: '', code: '', type: '' });
 setCreateStaffOpen(false);
 router.refresh();
 } catch (err: any) {
 setCreateStaffMsg(`⚠ ${err?.message || 'ارتباط با سامانه برقرار نشد. اتصال اینترنت را بررسی کنید و دوباره تلاش کنید.'}`);
 } finally {
 setCreateStaffBusy(false);
 }
 };

  const openTermStatus = (termCode: string, termTitle: string | null, current: string | null) => {
    const cur = (props.termStatusOptions ?? []).find(o => o.title === current);
    setTermStatusCode(cur ? String(cur.code) : '');
    setTermStatusReason('');
    setTermPickCode(termCode);
    setTermStatusModal({ termCode, termTitle, current });
  };
  /** بازکردن مودال با انتخاب ترم — برای ترمی که هنوز هیچ ردیفی در کارنامه ندارد (مرخصی) */
  const openTermStatusPicker = () => {
    setTermStatusCode('');
    setTermStatusReason('');
    setTermPickCode((props.termChoices ?? [])[0]?.code ?? '');
    setTermStatusModal({ termCode: '', termTitle: null, current: null });
  };
  /** حذف آموزشی گروهی — یک دلیل، چند درس، لاگ ممیزی برای هر ردیف */
 const saveBulkDrop = async () => {
   if (!currentStudent) return;
   if (bulkDropIds.length === 0) { showToast('حداقل یک درس را انتخاب کنید.'); return; }
   if (bulkDropReason.trim().length < 3) { showToast('دلیل حذف الزامی است.'); return; }
   setBulkDropSaving(true);
   try {
     const res = await adminBulkEducationalDropAction({ studentId: currentStudent.id, enrollmentIds: bulkDropIds, reason: bulkDropReason.trim() });
     if (res.ok) {
       const sk = res.skipped?.length ?? 0;
       showToast(`✅ ${res.dropped ?? 0} درس حذف آموزشی شد${sk ? ` — ${sk} ردیف رد شد` : ''}.`);
       setBulkDropOpen(false); setBulkDropIds([]); setBulkDropReason('');
       setTranscriptLoading(true);
       getTranscript(currentStudent.id).then(r => setTranscript(r)).catch(() => setTranscript([])).finally(() => setTranscriptLoading(false));
     } else {
       showToast(((res.error || 'حذف گروهی ناموفق بود.') + ((res as any).nextStep ? ' — ' + (res as any).nextStep : '')));
     }
   } finally { setBulkDropSaving(false); }
 };
 const saveTermStatus = async () => {
    if (!currentStudent || !termStatusModal) return;
    const code = Number(termStatusCode);
    if (!Number.isInteger(code) || !termStatusCode) { showToast('وضعیت نیمسال را انتخاب کنید.'); return; }
    if (!termStatusReason.trim()) { showToast('دلیل تغییر وضعیت الزامی است.'); return; }
    setTermStatusSaving(true);
    try {
      const termCode = termStatusModal.termCode || termPickCode;
      if (!termCode) { showToast('نیمسال را انتخاب کنید.'); setTermStatusSaving(false); return; }
      const res = await setStudentTermStateAction({ studentId: currentStudent.id, termCode, statusCode: code, reason: termStatusReason.trim() });
      if (res.ok) { showToast(`وضعیت نیمسال به «${res.title || '—'}» تغییر کرد.`); setTermStatusModal(null); setTranscriptLoading(true); getTranscript(currentStudent.id).then(r => { setTranscript(r); }).catch(() => setTranscript([])).finally(() => setTranscriptLoading(false)); }
      else { showToast(((res.error || 'خطا در تغییر وضعیت نیمسال.') + ((res as any).nextStep ? ' — ' + (res as any).nextStep : ''))); }
    } finally { setTermStatusSaving(false); }
  };
  const handleDropEnrollment = async (mode: 'educational_drop' | 'delete_no_grade') => {
    if (!currentStudent || !gradeEditTarget?.enrollmentId) { showToast('این ردیف ثبت‌نام قابل حذف نیست.'); return; }
    const reason = gradeReasonInput.trim();
    if (reason.length < 3) { showToast('برای حذف/حذف آموزشی، دلیل را در کادر «دلیل تغییر» وارد کنید.'); return; }
    const label = mode === 'educational_drop' ? 'ثبت حذف آموزشی (کد ۴۰۰)' : 'حذف درس بدون نمره';
    const ok = await askConfirm({
      title: 'تأیید تغییر ثبتنام',
      body: `${label} برای این درس انجام شود؟`,
      confirmText: 'انجام',
      danger: true,
    });
    if (!ok) return;
    setGradeSaving(true);
    try {
      const res = await adminDropEnrollmentAction({ studentId: currentStudent.id, enrollmentId: gradeEditTarget.enrollmentId, reason, mode });
      if (res.ok) { showToast(mode === 'educational_drop' ? 'حذف آموزشی ثبت شد.' : 'درس بدون نمره حذف شد.'); setGradeEditModalOpen(false); setTranscriptLoading(true); getTranscript(currentStudent.id).then(r => { setTranscript(r); }).catch(() => setTranscript([])).finally(() => setTranscriptLoading(false)); }
      else { showToast(((res.error || 'خطا در انجام عملیات.') + ((res as any).nextStep ? ' — ' + (res as any).nextStep : ''))); }
    } finally { setGradeSaving(false); }
  };

 const openEditGrade = (row: TranscriptRow) => {
 setGradeEditTarget(row);
 setGradeValueInput(row.gradeValue ?? '');
 setGradeReasonInput('');
 setSelectedSamaCode('AUTO');
 setGradeNeedsStepUp(false);
 setGradeStepUpPw('');
 setGradeEditModalOpen(true);
 };

 const handleSaveGrade = async (e: React.FormEvent) => {
 e.preventDefault();
 await doSaveGrade();
 };

 const doSaveGrade = async () => {
 if (!currentStudent || !gradeEditTarget) return; const num = gradeValueInput.trim() === '' ? null : Number(gradeValueInput.trim());
 if (num !== null && (isNaN(num) || num < 0 || num > 20)) {
 showToast('نمره باید بین ۰ تا ۲۰ باشد.');
 return;
 }
 if (!gradeReasonInput.trim()) {
 showToast('لطفاً دلیل تغییر را وارد کنید.');
 return;
 }
 setGradeSaving(true);
 try {
 const res = await adminSetGradeAction({ ok: false }, {
 enrollmentId: gradeEditTarget.enrollmentId,
 offeringId: gradeEditTarget.offeringId,
 studentId: currentStudent.id,
 studentCode: currentStudent.studentCode,
 termCode: gradeEditTarget.termCode,
 courseCode: gradeEditTarget.courseCode,
 gradeValue: num,
 customSamaStatusCode: selectedSamaCode === 'AUTO' ? null : selectedSamaCode,
 reason: gradeReasonInput.trim(),
 });
 if (res.ok) {
 showToast(res.message || 'نمره با موفقیت ثبت شد.');
 setGradeEditModalOpen(false);
 setTranscriptLoading(true);
getTranscript(currentStudent.id).then(r => { setTranscript(r); }).catch(e => { console.error('[transcript] ERROR', e); setTranscript([]); }).finally(() => setTranscriptLoading(false));
 } else if (res.error && res.error.startsWith('STEPUP_REQUIRED:')) {
 // تأیید دومرحله‌ای لازم است — مودال باز می‌ماند و باکس رمز نشان داده می‌شود
 setGradeNeedsStepUp(true);
 showToast('🔐 برای ثبت نمره، ابتدا رمز عبور خود را تأیید کنید.');
 } else {
 showToast(((res.error || 'خطا در ثبت نمره.') + ((res as any).nextStep ? ' — ' + (res as any).nextStep : '')));
 }
 } catch (err: any) {
 showToast(err?.message || 'ارتباط با سامانه برقرار نشد. اتصال اینترنت را بررسی کنید و دوباره تلاش کنید.');
 } finally {
 setGradeSaving(false);
 }
 };

 /** تأیید رمز دومرحله‌ای و تلاش مجدد ثبت نمره */
 const handleStepUpConfirm = async () => {
 if (!gradeStepUpPw) { showToast('رمز عبور را وارد کنید.'); return; }
 setGradeStepUpBusy(true);
 try {
 const r = await requestStepUpAction('grades:edit', gradeStepUpPw).catch(() => ({ ok: false as const, error: 'ارتباط با سامانه برقرار نشد. اتصال اینترنت را بررسی کنید و دوباره تلاش کنید.' }));
 if (!r.ok) { showToast(r.error || 'تأیید نشد.'); return; }
 setGradeNeedsStepUp(false);
 setGradeStepUpPw('');
 showToast('✅ تأیید شد — در حال ثبت نمره…');
 await doSaveGrade();
 } finally {
 setGradeStepUpBusy(false);
 }
 };

 const openAuditLogs = async () => {
 if (!currentStudent) return;
 setAuditLogModalOpen(true);
 setAuditLogsLoading(true);
 try {
 const logs = await getStudentGradeAuditLog(currentStudent.id);
 setAuditLogs(logs);
 } catch {
 setAuditLogs([]);
 } finally {
 setAuditLogsLoading(false);
 }
 };

 /**
 * واکشی فهرست استادان — با جست‌وجوی سمتِ سرور:
 * قبلاً همهٔ ~۱۴۰۰ نفر × ۲۸ فیلد یکجا منتقل می‌شد (روی خطوط کم‌سرعت ده‌ها
 * ثانیه). حالا سرور با ILIKE نرمال‌شدهٔ فارسی جستجو می‌کند و حداکثر ۱۰۰
 * ردیف برمی‌گرداند؛ تایپ کاربر با debounce ۳۵۰ms دوباره واکشی می‌کند.
 * اگر پراپ اولیه وجود داشته باشد (مسیر قدیمی/تست) واکشی نمیکند.
 */
 useEffect(() => {
 if (mainView !== 'professors') return;
 if ((props.staffList?.length ?? 0) > 0) return;
 let alive = true;
 setStaffLoading(true);
 setStaffLoadError('');
 const t = setTimeout(() => {
 loadStaffListAction(staffQuery)
 .then(res => {
 if (!alive) return;
 if (res.ok && res.staffList) {
 setStaffList(res.staffList);
 setStaffRoleIds(res.userRoleIds ?? {});
 setStaffTotal(typeof res.total === 'number' ? res.total : null);
 } else {
 setStaffLoadError(res.error || 'فهرست استادان بارگذاری نشد.');
 }
 })
 .catch(() => {
 if (!alive) return;
 setStaffLoadError('ارتباط برقرار نشد. دوباره تلاش کنید.');
 })
 .finally(() => { if (alive) setStaffLoading(false); });
 }, staffQuery ? 350 : 0);
 return () => { alive = false; clearTimeout(t); };
 // eslint-disable-next-line react-hooks/exhaustive-deps
 }, [mainView, staffQuery]);

 const currentStudent = props.students[selectedStuIdx] || props.students[0];
 const currentStaff = staffList[selectedProfIdx] || staffList[0];

 // ── پیش‌نویس پروندهٔ استاد — همان الگوی «یک ویرایش + یک ذخیره» ──
 const [staffDraft, setStaffDraft] = useState<ProfileDraft>({});
 const staffDraftInitRef = useRef<string>('{}');
 const [staffEditing, setStaffEditing] = useState(false);
 const syncStaffProfile = (s: StaffItem) => {
 const d = buildStaffDraft(s);
 setStaffDraft(d);
 staffDraftInitRef.current = JSON.stringify(d);
 };
 useEffect(() => {
 if (currentStaff) syncStaffProfile(currentStaff);
 setStaffEditing(false);
 // eslint-disable-next-line react-hooks/exhaustive-deps
 }, [currentStaff?.id]);
 const sf = (k: string, v: string | number) => setStaffDraft(p => ({ ...p, [k]: v }));
 const staffDirty = isDraftDirty(staffDraft, staffDraftInitRef.current);
 const cancelStaffEdit = () => {
 if (currentStaff) syncStaffProfile(currentStaff);
 setStaffEditing(false);
 };
 /** اگر فرم استاد تغییر ذخیره‌نشده دارد، تأیید بگیر */
 const confirmDiscardStaffEdits = async (): Promise<boolean> => {
 if (!(staffEditing && staffDirty)) return true;
 return confirmDialog({
 title: 'تغییر پروندهٔ استاد با تغییرات ذخیره‌نشده',
 body: 'تغییرات این پرونده ذخیره نشده است و از دست می‌رود. ادامه می‌دهید؟',
 confirmText: 'ادامه',
 danger: true,
 });
 };

 /** انتخاب رکورد استاد — محافظت از تغییرات ذخیره‌نشده */
 const selectStaff = async (idx: number) => {
 if (idx < 0 || idx >= staffList.length) return;
 if (idx !== selectedProfIdx && !(await confirmDiscardStaffEdits())) return;
 setSelectedProfIdx(idx);
 setProfTab('info_combined');
 };

 /** دانشگاه مبدا دانشجو برای درج در کارنامه (برجسته اگر منحله باشد) */
 const originUniversity: OriginUniversity | null = (() => {
 const st = currentStudent;
 const list = props.universities ?? [];
 if (!st) return null;
 const byId = new Map(list.map(u => [u.id, u]));
 const mine = st.universityId != null ? byId.get(st.universityId) : undefined;
 if (mine && mine.kind === 'DISSOLVED') return { title: mine.title, dissolved: true };
 const sender = (st.senderUniversityCode || '').trim();
 if (sender) {
 const hit = list.find(u => u.saminCode === sender || u.code === sender);
 if (hit && hit.code !== (props.currentUniversityCode ?? 'AFAGH')) {
 return { title: hit.title, dissolved: hit.kind === 'DISSOLVED' };
 }
 }
 return null;
 })();

 // آمار رتبهٔ هم‌رشته‌ای فقط وقتی تیک «رتبه» روشن است (محاسبهٔ سنگین، کش به‌ازای دانشجو+بازه)
 useEffect(() => {
 if (!printOptions.showRank || !currentStudent) { setCohortStats(null); setCohortError(false); return; }
 let active = true;
 setCohortLoading(true);
 setCohortError(false);
 setCohortStats(null);
 getCohortStats(currentStudent.id, rankScope)
 .then(r => { if (active) { setCohortStats(r); if (!r) setCohortError(true); } })
 .catch(() => { if (active) { setCohortStats(null); setCohortError(true); } })
 .finally(() => { if (active) setCohortLoading(false); });
 return () => { active = false; };
 }, [printOptions.showRank, rankScope, currentStudent?.id]);

 useEffect(() => {
 if (!gradeEditModalOpen || !currentStudent || !gradeEditTarget?.offeringId) return;
 const num = gradeValueInput.trim() === '' ? null : Number(gradeValueInput.trim());
 if (num !== null && (isNaN(num) || num < 0 || num > 20)) return;
 let active = true;
 resolveSamaCodeForGradeAction(currentStudent.id, gradeEditTarget.offeringId, num)
 .then(res => {
 if (active) setAutoSamaCode(res);
 })
 .catch(() => {
 if (active) setAutoSamaCode({ code: null, title: 'خطا در محاسبه' });
 });
 return () => { active = false; };
 }, [gradeEditModalOpen, currentStudent?.id, gradeEditTarget?.offeringId, gradeValueInput]);

 useEffect(() => {
 if (stuTab !== 'transcript' || !currentStudent) return;
 setTranscriptLoading(true);
 setTranscript(null);
 setRegConfig(null);
 getTranscript(currentStudent.id).then(r => { setTranscript(r); }).catch(e => { console.error('[transcript] ERROR', e); setTranscript([]); }).finally(() => setTranscriptLoading(false));
 getTranscriptRegulation(currentStudent.id).then(r => setRegConfig(r?.config ?? null)).catch(() => setRegConfig(null));
 }, [stuTab, currentStudent?.id]);

 // ── فرم ویرایش پروندهٔ دانشجو (هویت + تکمیلی سما) — فقط ADMIN ──
 // یک پیش‌نویس برای کل فرم؛ «✏️ ویرایش» آن را فعال و «💾 ذخیره» فقط
 // کلید‌های تغییرکرده را در یک وصله می‌فرستد.
 const [profile, setProfile] = useState<ProfileDraft>({});
 const profileInitRef = useRef<string>('{}');
 const [profileSaving, setProfileSaving] = useState(false);
 const [studentEditing, setStudentEditing] = useState(false);
 const syncProfile = (s: StudentItem) => {
 const d = buildStudentDraft(s);
 setProfile(d);
 profileInitRef.current = JSON.stringify(d);
 };
 useEffect(() => {
 if (currentStudent) syncProfile(currentStudent);
 setStudentEditing(false);
 // eslint-disable-next-line react-hooks/exhaustive-deps
 }, [currentStudent?.id]);
 const pf = (k: string, v: string | number) => setProfile(p => ({ ...p, [k]: v }));
 const profileDirty = isDraftDirty(profile, profileInitRef.current);
 // کد دانشگاه از روی شناسه — برای استثنا‌های دانشگاهی نگاشت وضعیت سما
 const uniCodeOf = (id: number | null | undefined) =>
 props.universities?.find(u => u.id === id)?.code ?? null;

 /**
 * ذخیرهٔ یکجای پروندهٔ دانشجو: فقط کلید‌های تغییرکرده و فقط کلید‌های
 * مجاز اکشن (`studentProfilePatchSchema.strict()`) ارسال می‌شوند.
 */
 const saveProfile = async () => {
 if (!currentStudent) return;
 if (!canEditProfile) { showToast('فقط مدیر سیستم (ADMIN) اجازهٔ ویرایش پروندهٔ دانشجو را دارد.'); return; }
 const built = studentPatchFromDraft(profile, JSON.parse(profileInitRef.current || '{}') as ProfileDraft);
 if ('error' in built) { showToast(built.error); return; }
 if (!Object.keys(built.patch).length) { showToast('تغییری برای ذخیره نیست.'); return; }
 setProfileSaving(true);
 try {
 const r = await updateStudentProfileAction(currentStudent.id, built.patch as StudentProfilePatch);
 showToast(r.ok ? '✅ پروندهٔ دانشجو ذخیره شد.' : (r.error || 'انجام نشد.'));
 if (r.ok) {
 profileInitRef.current = JSON.stringify(profile);
 setStudentEditing(false);
 router.refresh();
 }
 } catch (err: any) {
 showToast(err?.message || 'ارتباط با سامانه برقرار نشد. اتصال اینترنت را بررسی کنید و دوباره تلاش کنید.');
 } finally {
 setProfileSaving(false);
 }
 };

 const cancelProfileEdit = () => {
 if (currentStudent) syncProfile(currentStudent);
 setStudentEditing(false);
 };

 /**
 * تغییر آیین‌نامه — عمداً جدا از فرم است: کد‌های وضعیت نمرات بازمحاسبه
 * می‌شوند و به تأیید صریح نیاز دارد. خروجی: آیا تغییر اعمال شد؟
 */
 const handleRegulationChange = async (regulationId: number): Promise<boolean> => {
 if (!currentStudent || !regulationId) return false;
 const ok = await confirmDialog({
 title: 'تغییر آیین‌نامهٔ ملاک',
 body: 'با تغییر آیین‌نامه، کد‌های وضعیت نمرات این دانشجو بازمحاسبه می‌شوند. ادامه می‌دهید؟',
 confirmText: 'تغییر و بازمحاسبه',
 });
 if (!ok) return false;
 showToast('⏳ در حال تغییر آیین‌نامه و بازمحاسبه کد‌های نمرات...');
 try {
 const r = await setStudentRegulationAction(currentStudent.id, regulationId);
 showToast(r.ok ? `آیین‌نامه تغییر کرد — ${r.scanned ?? 0} نمره بررسی، ${r.updated ?? 0} کد اصلاح شد.` : (r.error || 'انجام نشد.'));
 if (!r.ok) return false;
 router.refresh();
 return true;
 } catch {
 showToast('انجام نشد.');
 return false;
 }
 };

 /** اگر فرم دانشجو تغییر ذخیره‌نشده دارد، تأیید بگیر */
 const confirmDiscardStudentEdits = async (): Promise<boolean> => {
 if (!(studentEditing && profileDirty)) return true;
 return confirmDialog({
 title: 'تغییر پرونده با تغییرات ذخیره‌نشده',
 body: 'تغییرات این پرونده ذخیره نشده است و از دست می‌رود. ادامه می‌دهید؟',
 confirmText: 'ادامه',
 danger: true,
 });
 };

 /** انتخاب رکورد دانشجو — اگر فرم تغییر ذخیره‌نشده داشته باشد اول تأیید می‌گیرد */
 const selectStudent = async (idx: number): Promise<boolean> => {
 if (idx < 0 || idx >= props.students.length) return false;
 if (idx !== selectedStuIdx && !(await confirmDiscardStudentEdits())) return false;
 setSelectedStuIdx(idx);
 return true;
 };

 /** باز کردن پرونده از لیست (با همان محافظت تغییرات ذخیره‌نشده) */
 const openStudent = async (studentId: number) => {
 const realIdx = props.students.findIndex(x => x.id === studentId);
 if (await selectStudent(realIdx >= 0 ? realIdx : 0)) setStuTab('info_combined');
 };

 const showToast = (msg: string) => {
 setToastMsg(msg);
 setTimeout(() => setToastMsg(''), 4000);
 };

 const router = useRouter();
 const pathname = usePathname();
 const pg = props.pagination;
 // جست‌وجوی دانشجو و استاد هر دو سمتِ سرور است (props.students فقط یک صفحه؛
 // فهرست استادان حداکثر ۱۰۰ ردیف با ILIKE نرمال‌شدهٔ فارسی)
 const [staffVisible, setStaffVisible] = useState(100);
 const [staffTypeFilter, setStaffTypeFilter] = useState('ALL');
 // ── ساخت URL فقط با فیلتر‌های غیرحساس ──
 // کد ملی عمداً در URL قرار نمی‌گیرد (لاگ دسترسی وب‌سرور، تاریخچه و Referer)؛
 // مقدار آن در کوکی HttpOnlyِ نشست روی سرور نگه‌داری می‌شود.
 const buildUrl = (patch: Record<string, string>) => {
 const cur = {
 q: pg?.q ?? '', status: pg?.status ?? 'ALL', degree: String(pg?.degree ?? 0), page: '1',
 sort: pg?.sort ?? '', f_code: pg?.f_code ?? '', f_name: pg?.f_name ?? '',
 f_major: pg?.f_major ?? '', f_year: pg?.f_year ?? '',
 ...patch,
 };
 const p = new URLSearchParams();
 if (cur.q) p.set('q', cur.q);
 if (cur.status && cur.status !== 'ALL') p.set('status', cur.status);
 if (cur.degree && cur.degree !== '0') p.set('degree', cur.degree);
 if (cur.page && cur.page !== '1') p.set('page', cur.page);
 if (cur.sort) p.set('sort', cur.sort);
 if (cur.f_code) p.set('f_code', cur.f_code);
 if (cur.f_name) p.set('f_name', cur.f_name);
 if (cur.f_major) p.set('f_major', cur.f_major);
 if (cur.f_year) p.set('f_year', cur.f_year);
 const qs = p.toString();
 return qs ? `${pathname}?${qs}` : pathname;
 };
 const nav = (patch: Record<string, string>) => {
 // تغییر فهرست/فیلتر با فرم نیمه‌ویرایش‌شده → اول تأیید
 if (studentEditing && profileDirty) {
 void confirmDiscardStudentEdits().then(ok => { if (ok) router.push(buildUrl(patch)); });
 return;
 }
 router.push(buildUrl(patch));
 };
 // سورت ستونی دانشجویان (سروری): key -> asc -> desc -> بدون سورت
 const [stuSortKey, stuSortDir] = (pg?.sort ?? '').split(':') as [string, string?];
 const toggleStuSort = (key: string) => {
 if (stuSortKey !== key) nav({ sort: `${key}:asc` });
 else if (stuSortDir === 'asc') nav({ sort: `${key}:desc` });
 else nav({ sort: '' });
 };
 // فیلتر‌های ستونی (لوکال + اعمال با Enter)
 const [stuFilters, setStuFilters] = useState({ f_code: pg?.f_code ?? '', f_name: pg?.f_name ?? '', f_nc: pg?.f_nc ?? '', f_major: pg?.f_major ?? '', f_year: pg?.f_year ?? '' });

 // کد ملی با اکشن سروری در کوکی HttpOnly ذخیره می‌شود و بقیهٔ فیلتر‌ها
 // مثل قبل در URL می‌مانند. اگر فقط کد ملی تغییر کرده باشد URL عوض
 // نمی‌شود، پس برای خوانده‌شدن کوکی صریحاً رفرش می‌کنیم تا فیلتر
 // بعد از رفرش/بازگشت به‌طور گیج‌کننده از دست نرود.
 const applyStuFilters = async () => {
 if (!(await confirmDiscardStudentEdits())) return;
 const nc = stuFilters.f_nc.trim();
 try {
 await props.setNationalCodeFilter(nc);
 } catch {
 showToast('خطا در اعمال فیلتر کد ملی.');
 return;
 }
 const target = buildUrl({
 f_code: stuFilters.f_code.trim(), f_name: stuFilters.f_name.trim(),
 f_major: stuFilters.f_major.trim(), f_year: stuFilters.f_year.trim(), page: '1',
 });
 if (target === `${pathname}${window.location.search}`) router.refresh();
 else router.push(target);
 };

 // پاک‌سازی همهٔ فیلتر‌ها؛ کوکی کد ملی هم باید پاک شود
 const clearStuFilters = async () => {
 if (!(await confirmDiscardStudentEdits())) return;
 setSearchQuery('');
 setStuFilters({ f_code: '', f_name: '', f_nc: '', f_major: '', f_year: '' });
 try {
 await props.setNationalCodeFilter('');
 } catch {
 // پاک‌شدن بقیهٔ فیلتر‌ها نباید به خطای کوکی وابسته باشد
 }
 const target = buildUrl({ q: '', status: 'ALL', degree: '0', sort: '', f_code: '', f_name: '', f_major: '', f_year: '', page: '1' });
 if (target === `${pathname}${window.location.search}`) router.refresh();
 else router.push(target);
 };

 const staffQueryFiltered = staffList.filter(s =>
 (!staffQuery ||
 faIncludes(s.staffCode ?? '', staffQuery) ||
 faIncludes(s.nationalCode ?? '', staffQuery) ||
 // «علی رضایی» یا «رضایی علی» — هر ترتیبی (هم‌رفتار با جست‌وجوی سروری)
 faAllTokens(`${s.firstName ?? ''} ${s.lastName ?? ''}`, staffQuery)) &&
 (staffTypeFilter === 'ALL' || (staffTypeFilter === 'EDU' && (s.staffType ?? '').includes('هیئت')) || (staffTypeFilter === 'ADMIN' && (s.staffType ?? '').includes('اداری')) || (staffTypeFilter === 'OTHER' && s.staffType && !(s.staffType as string).includes('هیئت') && !(s.staffType as string).includes('اداری')))
 );

 // جدول اساتید: سورت + فیلتر هر ستون (کلاینتی — کل لیست دست مرورگر است)
 const STAFF_COLS: ColumnDef<StaffItem>[] = [
 { key: 'staffCode', label: 'کد استاد', get: s => s.staffCode ?? '' },
 { key: 'name', label: 'نام و نام خانوادگی', get: s => `${s.firstName ?? ''} ${s.lastName ?? ''}`.trim() },
 { key: 'nationalCode', label: 'کد ملی', get: s => s.nationalCode ?? '' },
 { key: 'department', label: 'گروه آموزشی', get: s => s.departmentName && s.departmentName !== '—' ? s.departmentName : '' },
 { key: 'rank', label: 'مرتبه علمی', get: s => s.academicRank },
 { key: 'degree', label: 'مدرک', get: s => s.degree },
 { key: 'coop', label: 'نوع همکاری', get: s => s.staffType },
 ];
 const staffTable = useClientTable(staffQueryFiltered, STAFF_COLS);
 const filteredStaff = staffTable.visible;

 // نتیجهٔ جستجو را به دید بیاور: اگر جدول زیر فولد بود، بالای جدول اسکرول کن
 // (گزارش کاربر: «میاره بعد پایین صفحه گم میشه» — ردیف زیر viewport می‌افتاد).
 useEffect(() => {
   if (!staffQuery.trim() || staffLoading || filteredStaff.length === 0) return;
   const el = staffTableWrapRef.current;
   if (!el) return;
   const r = el.getBoundingClientRect();
   if (r.top > window.innerHeight * 0.55) {
     el.scrollIntoView({ behavior: 'smooth', block: 'start' });
   }
   // فقط وقتی عبارت جستجو تثبیت شد (پایان debounce/واکشی)؛ تغییر طول نتایج هم کافی است
   // eslint-disable-next-line react-hooks/exhaustive-deps
 }, [staffQuery, staffLoading, filteredStaff.length]);

 // هر تغییر فیلتر/جست‌وجوی دانشجویان (چیپ وضعیت، مقطع، فیلتر ستون، جست‌وجو) جدول نتیجه را به دید می‌آورد
 useEffect(() => {
   const hasQuery = Boolean(
     (pg?.q ?? '').trim() || (pg?.f_name ?? '').trim() || (pg?.f_code ?? '').trim() ||
     (pg?.f_major ?? '').trim() || (pg?.f_year ?? '').trim() ||
     (pg?.status && pg.status !== 'ALL') || Number(pg?.degree ?? 0) !== 0,
   );
   if (!hasQuery) return;
   const el = studentsTableWrapRef.current;
   if (!el) return;
   const r = el.getBoundingClientRect();
   if (r.top > window.innerHeight * 0.55) {
     el.scrollIntoView({ behavior: 'smooth', block: 'start' });
   }
 }, [pg]);

 return (
 <div className="space-y-4 font-sans text-xs text-slate-900">
 
 {/* ─── نوار سوئیچ بین بخش دانشجویان، اساتید و منوی عملیات سریع ─── */}
 {/* سوییچر دانشگاه فقط در سربرگ سراسری است (UniversitySwitcher) — اینجا تکراری بود و حذف شد */}
 <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-800 text-white p-2.5 px-4 rounded-xl shadow-md border border-slate-700">
 <div className="flex items-center gap-2">
 <span className="text-xs font-bold text-slate-300">
 {props.universities?.find(u => u.code === (props.currentUniversityCode ?? 'AFAGH'))?.title ?? ''}
 </span>
 <button
 onClick={() => setMainView('students')}
 className={`min-h-[44px] px-3 py-1.5 rounded-lg font-bold transition-all flex items-center gap-1.5 ${
 mainView === 'students' ? 'bg-emerald-600 text-white shadow' : 'bg-slate-700/80 hover:bg-slate-700 text-slate-200'
 }`}
 >
 <span><span aria-hidden="true">👨‍🎓</span></span>
 <span>فرم پرونده و ثبت‌نام دانشجو</span>
 </button>

 <button
 onClick={() => setMainView('professors')}
 className={`min-h-[44px] px-3 py-1.5 rounded-lg font-bold transition-all flex items-center gap-1.5 ${
 mainView === 'professors' ? 'bg-indigo-600 text-white shadow' : 'bg-slate-700/80 hover:bg-slate-700 text-slate-200'
 }`}
 >
 <span><span aria-hidden="true">👨‍🏫</span></span>
 <span>معرفی و پرونده اساتید</span>
 </button>

 <button
 onClick={() => setMainView('quick_menu')}
 className={`min-h-[44px] px-3 py-1.5 rounded-lg font-bold transition-all flex items-center gap-1.5 ${
 mainView === 'quick_menu' ? 'bg-amber-600 text-white shadow' : 'bg-slate-700/80 hover:bg-slate-700 text-slate-200'
 }`}
 >
 <span><span aria-hidden="true">⚡</span></span>
 <span>کاشی‌ها و عملیات سریع</span>
 </button>
 </div>

 <div className="text-2xs text-slate-300 font-mono">
 {mainView === 'students' ? `دانشجو: ${currentStudent?.studentCode || '—'}` : `استاد: ${currentStaff?.staffCode || '—'}`}
 </div>
 </div>

 {toastMsg && (
 <div className="p-3 bg-emerald-100 text-emerald-900 font-bold border border-emerald-300 rounded-xl shadow-sm text-center animate-fade dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">
 {toastMsg}
 </div>
 )}

 {/* ══════════════════════════════════════════════════════════════════ */}
 {/* ۱. فرم پرونده و ثبت‌نام دانشجو (مطابق تصاویر ۱ تا ۴) */}
 {/* ══════════════════════════════════════════════════════════════════ */}
 {mainView === 'students' && (
 <div className="bg-slate-200 p-2 sm:p-4 rounded-xl border border-slate-400 shadow-xl space-y-2">
 
 {/* تب‌های اصلی بالای فرم ثبت‌نام دانشجو — لیست اول + اطلاعات ادغام‌شده */}
 <div className="flex flex-wrap items-center gap-1 border-b border-slate-400 pb-1 text-slate-800">
 <button
 onClick={() => setStuTab('list')}
 className={`min-h-[44px] px-3 py-1.5 font-bold rounded-t-md border-t border-x transition-colors ${
 stuTab === 'list' ? 'bg-white border-slate-400 text-indigo-950 shadow-sm' : 'bg-slate-300 border-transparent hover:bg-slate-100'
 }`}
 >
 
 <span aria-hidden="true">📋</span> لیست دانشجویان
 </button>
 <button
 onClick={() => setStuTab('info_combined')}
 className={`min-h-[44px] px-3 py-1.5 font-bold rounded-t-md border-t border-x transition-colors ${
 stuTab === 'info_combined' ? 'bg-white border-slate-400 text-indigo-950 shadow-sm' : 'bg-slate-300 border-transparent hover:bg-slate-100'
 }`}
 >
 
 <span aria-hidden="true">📄</span> اطلاعات دانشجو (اصلی + تکمیلی + سایر + اضافی)
 </button>
 <button
 onClick={() => setStuTab('transcript')}
 className={`min-h-[44px] px-3 py-1.5 font-bold rounded-t-md border-t border-x transition-colors ${
 stuTab === 'transcript' ? 'bg-white border-slate-400 text-indigo-950 shadow-sm' : 'bg-emerald-50 border-transparent hover:bg-emerald-100 text-emerald-900'
 }`}
 >
 
 <span aria-hidden="true">📊</span> کارنامه و نمرات
 </button>
 {props.canViewFinance && currentStudent && (
 <button
 type="button"
 onClick={() => router.push(`/admin/finance/student/${currentStudent.id}`)}
 className="min-h-[44px] px-3 py-1.5 font-bold rounded-t-md border-t border-x transition-colors bg-emerald-50 border-transparent hover:bg-emerald-100 text-emerald-900"
 >
 
 <span aria-hidden="true">📄</span> کارنامهٔ مالی
 </button>
 )}
 </div>

 {/* ── پروندهٔ دانشجو: سربرگ چسبان + کارت‌ها + تب‌های داخلی پرونده ── */}
 {stuTab === 'info_combined' && currentStudent && (
 <StudentProfilePanel
 student={currentStudent}
 profile={profile}
 onField={pf}
 editing={studentEditing}
 canEditProfile={canEditProfile}
 canPrintForms={props.canPrintForms ?? false}
 canEditRegulation={canEditRegulation}
 saving={profileSaving}
 dirty={profileDirty}
 onEdit={() => setStudentEditing(true)}
 onSave={saveProfile}
 onCancel={cancelProfileEdit}
 onPrev={() => void selectStudent(selectedStuIdx - 1)}
 onNext={() => void selectStudent(selectedStuIdx + 1)}
 canPrev={selectedStuIdx > 0}
 canNext={selectedStuIdx < props.students.length - 1}
 positionLabel={`پروندهٔ ${faNum(selectedStuIdx + 1, 0)} از ${faNum(props.students.length, 0)}`}
 geoPlaces={(props.geoPlaces ?? []).map(g => g.title).filter(Boolean)}
 regulations={props.regulations ?? []}
 degrees={props.degrees ?? []}
 majors={props.majorOptions ?? []}
 faculties={props.facultyOptions ?? []}
 acceptOptions={props.acceptOptions ?? []}
 onDelete={async () => {
 const ok = await askConfirm({
 title: 'حذف کامل پروندهٔ دانشجو',
 body: `پروندهٔ ${currentStudent.studentCode} فقط وقتی حذف می‌شود که هیچ ثبت‌نام درسی، سابقهٔ مالی یا وضعیت ترمی نداشته باشد.`,
 danger: true,
 confirmText: 'حذف کامل',
 });
 if (!ok) return;
 const r = await deleteStudentCompletelyAction(currentStudent.id);
 showToast(r.ok ? 'پروندهٔ دانشجو حذف شد.' : (r.error || 'حذف انجام نشد.'));
 if (r.ok) router.refresh();
 }}
 uniCode={uniCodeOf(currentStudent.universityId)}
 onRegulationChange={handleRegulationChange}
 onToggleActive={() => void handleToggleActive(currentStudent.userId, currentStudent.isActive === 0, `${currentStudent.firstName} ${currentStudent.lastName}`)}
 onChangePassword={() => {
 setPwModalFor({ userId: currentStudent.userId ?? 0, name: `${currentStudent.firstName} ${currentStudent.lastName}` });
 setPwInput('');
 }}
 />
 )}

 {/* ── تب ۵: کارنامهٔ رسمی + جدول نمرات ── */}
 {stuTab === 'transcript' && currentStudent && (
 <div key={`stu-tr-${currentStudent.id}`} className="transcript-print-area bg-white p-3 sm:p-4 border border-slate-400 rounded-b-md space-y-3">
 <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
 <h3 className="font-extrabold text-slate-900"><span aria-hidden="true">📊</span> کارنامهٔ {currentStudent.lastName} - {currentStudent.firstName} ({currentStudent.studentCode})</h3>
 <div className="flex items-center gap-1.5">
 <span className="text-2xs text-slate-500 ml-1">{transcript ? `${transcript.length} درس` : ''}</span>
 <button
 onClick={() => setTranscriptView('official')}
 className={`px-2.5 py-1 rounded-lg text-2xs font-bold border ${transcriptView === 'official' ? 'bg-indigo-700 text-white border-indigo-700' : 'bg-slate-50 border-slate-300 hover:bg-slate-100'}`}
 >
 
 <span aria-hidden="true">🧾</span> کارنامه رسمی
 </button>
 <button
 onClick={() => setTranscriptView('simple')}
 className={`px-2.5 py-1 rounded-lg text-2xs font-bold border ${transcriptView === 'simple' ? 'bg-indigo-700 text-white border-indigo-700' : 'bg-slate-50 border-slate-300 hover:bg-slate-100'}`}
 >
 
 <span aria-hidden="true">📋</span> جدول نمرات
 </button>
 {props.canEditGrades && (
 <>
 <button
 onClick={() => {
 if (transcript && transcript.length > 0) {
 openEditGrade(transcript[0]);
 } else {
 setGradeEditTarget({
 termCode: '',
 termTitle: null,
 courseCode: '',
 courseTitle: '',
 units: null,
 courseType: null,
 gradeValue: null,
 gradeStatus: 'PENDING',
 gradeStatusTitle: null,
 gradeStatusCode: null,
 offeringType: null,
 termStatusTitle: null,
 termProbation: null,
 });
 setGradeValueInput('');
 setGradeReasonInput('');
 setGradeEditModalOpen(true);
 }
 }}
 className="px-2.5 py-1 rounded-lg text-2xs font-bold bg-amber-600 text-white hover:bg-amber-700"
 title="ثبت یا اصلاح نمره توسط آموزش / فارغ‌التحصیلان"
 >
 
 <span aria-hidden="true">✏️</span> ثبت / تغییر نمره
 </button>
 <button
 onClick={openAuditLogs}
 className="px-2.5 py-1 rounded-lg text-2xs font-bold bg-slate-700 text-white hover:bg-slate-800"
 title="مشاهده لاگ ممیزی و تاریخچه تغییرات نمرات دانشجو"
 >
 
 <span aria-hidden="true">📜</span> لاگ ممیزی نمرات
 </button>
 </>
 )}
 {transcript && transcript.length > 0 && (
 <PrintTranscriptButton orientation="landscape" bw={printOptions.printBw !== false} />
 )}
 {transcript && transcript.length > 0 && (
 <ExportWordButton
 targetSelector=".transcript-print-area"
 fileName={`کارنامه-تحصیلی-${currentStudent.studentCode}`}
 label="📄 Word"
 className="rounded-lg bg-sky-700 px-2.5 py-1 text-2xs font-bold text-white hover:bg-sky-800"
 />
 )}

 </div>
 {props.issuerName && (
 <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 border-t border-slate-200 pt-1.5 text-3xs text-slate-600">
 <span><span aria-hidden="true">🧾</span> <b>صادرکنندهٔ این نسخه:</b> {props.issuerName}</span>
 {props.issuerRole ? <span>— {props.issuerRole}</span> : null}
 <span className="text-slate-400">· صدور از کارتابل سامانه</span>
 </p>
 )}
 {transcript && transcript.length > 0 && (
 <p className="text-3xs text-slate-500">
 
 <span aria-hidden="true">⚖️</span> مبنای محاسبه: <b>{currentStudent.regulationTitle}</b>
 {(() => { const th = regThresholds(regConfig); return ` (قبولی ${faNum(th.pass, 0)} — مشروطی زیر ${faNum(th.prob, 0)}${th.minUnits > 0 ? ` — حدنصاب واحد ترم ${faNum(th.minUnits, 0)}` : ''}${th.exclFailed ? ' — حذف مردودی قبول‌شده از معدل کل' : ''})`; })()}
 </p>
 )}
 {/* ── تنظیمات چاپ کارنامه (تیک‌های سما) — در چاپ نمی‌آید ── */}
 {transcript && transcript.length > 0 && transcriptView === 'official' && (
 <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-200 pt-2 print:hidden">
 <span className="text-2xs font-bold text-slate-500"><span aria-hidden="true">⚙️</span> تنظیمات چاپ:</span>
 {([
 ['showLegend', 'توضیح وضع نمرات'],
 ['showBreakdown', 'جدول وضعیت دروس'],
 ['showRank', 'رتبه هم‌رشته‌ای'],
 ['showNationality', 'ملیت'],
 ['showPhoto', 'عکس'],
 ['showLogo', 'آرم دانشگاه'],
 ['showAcceptance', 'نحوه ورود'],
 ['showStudyMode', 'شیوه آموزشی'],
 ['showAllQuotas', 'همهٔ انواع سهمیه'],
 ['unverified', 'غیرقابل استناد (واترمارک)'],
  ['printBw', 'چاپ سیاه‌وسفید'],
 ['thesisQualitative', 'پایان‌نامه کیفی'],
 ] as [keyof Omit<TranscriptPrintOptions, 'layout'>, string][]).map(([k, label]) => (
 <label
 key={k}
 className={`flex items-center gap-1 px-2 py-0.5 rounded-lg text-2xs font-bold border cursor-pointer ${printOptions[k] ? 'bg-indigo-50 border-indigo-300 text-indigo-900' : 'bg-slate-50 border-slate-300 text-slate-500'}`}
 >
 <input
 type="checkbox"
 checked={printOptions[k]}
 onChange={e => setPrintOptions(o => ({ ...o, [k]: e.target.checked }))}
 className="w-3.5 h-3.5 accent-indigo-700"
 />
 {label}
 </label>
 ))}
 {/* تعداد ستونهای نیمسالها — کنترل دوگزینهای (نه چکباکس) */}
 <div className="flex items-center gap-1 border-r border-slate-200 pr-2 mr-1">
 <span className="text-2xs font-bold text-slate-500">چیدمان:</span>
 {([['3col', 'سه\u200cستونه'], ['2col', 'دوستونه']] as const).map(([value, label]) => (
 <button
 key={value}
 type="button"
 onClick={() => setPrintOptions(o => ({ ...o, layout: value }))}
 className={`px-2 py-0.5 rounded-lg text-2xs font-bold border ${(printOptions.layout ?? '3col') === value ? 'bg-indigo-700 text-white border-indigo-700' : 'bg-slate-50 border-slate-300 text-slate-500 hover:bg-slate-100'}`}
 aria-pressed={(printOptions.layout ?? '3col') === value}
 >
 {label}
 </button>
 ))}
 </div>
 {printOptions.showRank && (
 <select
 value={rankScope}
 onChange={e => setRankScope(e.target.value as 'year' | 'term')}
 className="px-2 py-0.5 rounded-lg text-2xs font-bold border border-indigo-300 bg-indigo-50 text-indigo-900"
 title="بازهٔ رتبه: هم‌ورودی‌های یک سال یا یک ترم"
 >
 <option value="year">هم‌ورودی سال</option>
 <option value="term">هم‌ورودی ترم</option>
 </select>
 )}
 {cohortLoading && <span className="text-2xs text-indigo-700"><span aria-hidden="true">⏳</span> محاسبه رتبه…</span>}
 {cohortError && !cohortLoading && <span className="text-2xs text-red-700 font-bold"><span aria-hidden="true">⚠</span> رتبه محاسبه نشد — تیک را بردارید و دوباره بزنید</span>}
 </div>
 )}
 </div>
 {props.canEditTermStatus && currentStudent && (
 <div className="mb-2 flex justify-end print:hidden">
 <button
 type="button"
 onClick={openTermStatusPicker}
 className="rounded-lg border border-indigo-300 bg-indigo-50 px-3 py-1.5 text-2xs font-black text-indigo-800 transition-colors hover:bg-indigo-100"
 title="تعیین وضعیت نیمسال (مرخصی، اخراج، …) حتی برای ترمی که درس ثبت نشده"
 >
 
 <span aria-hidden="true">📅</span> تعیین وضعیت نیمسال
 </button>
 <button
 type="button"
 onClick={() => { setBulkDropIds([]); setBulkDropReason(''); setBulkDropOpen(true); }}
 className="mr-2 rounded-lg border border-rose-300 bg-rose-50 px-3 py-1.5 text-2xs font-black text-rose-800 transition-colors hover:bg-rose-100"
 title="حذف آموزشی (کد ۴۰۰) چند درس با یک دلیل"
 >
 
 <span aria-hidden="true">🗑</span> حذف آموزشی گروهی
 </button>
 </div>
 )}
 {transcriptLoading ? (
 <p className="text-center text-slate-500 py-6">در حال بارگذاری کارنامه…</p>
 ) : !transcript || transcript.length === 0 ? (
 <p className="text-center text-amber-700 bg-amber-50 border border-amber-200 rounded p-3 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">کارنامه‌ای برای این دانشجو یافت نشد (ممکن است نمرات در مرحلهٔ انتقال باشد).</p>
 ) : transcriptView === 'simple' ? (
 <div className="overflow-x-auto border border-slate-300 rounded">
 <table className="dt-head w-full text-right text-2xs rt rt--scroll">
 <caption className="sr-only">کارنامهٔ دانشجو</caption>
 <thead className="bg-slate-100 border-b border-slate-300 font-bold">
 <tr>
 <th scope="col" className="p-1.5">ترم</th>
 <th scope="col" className="p-1.5">کد درس</th>
 <th scope="col" className="p-1.5">عنوان درس</th>
 <th scope="col" className="p-1.5 text-center">واحد</th>
 <th scope="col" className="p-1.5 text-center">نمره</th>
 <th scope="col" className="p-1.5 text-center">وضعیت</th>
 {props.canEditGrades && <th scope="col" className="p-1.5 text-center">عملیات</th>}
 </tr>
 </thead>
 <tbody>
 {transcript.map((r, i) => (
 <tr key={i} className="border-b border-slate-200 hover:bg-slate-50">
 <th scope="row" className="p-1.5 font-mono text-right font-normal" dir="ltr">{r.termCode}</th>
 <td className="p-1.5 font-mono" dir="ltr">{r.courseCode}</td>
 <td className="p-1.5" dir="auto">{r.courseTitle}</td>
 <td className="p-1.5 text-center font-mono">{r.units ?? '—'}</td>
 <td className="p-1.5 text-center font-mono font-bold">{r.gradeValue ?? '—'}</td>
 <td className="p-1.5 text-center">
 {r.gradeStatusTitle && <span className="ml-1 font-bold">{r.gradeStatusTitle}</span>}
 <span className={`px-2 py-0.5 rounded-full text-3xs font-bold ${gradeStatusChip(r.gradeStatus)}`}>
 {gradeStatusFa(r.gradeStatus)}
 </span>
 </td>
 {props.canEditGrades && (
 <td className="p-1.5 text-center">
 <button
 onClick={() => openEditGrade(r)}
 className="px-2 py-0.5 rounded text-3xs font-bold bg-amber-100 text-amber-900 hover:bg-amber-200 border border-amber-300 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200 dark:hover:bg-amber-900"
 title="ویرایش یا اصلاح نمره"
 >
 
 <span aria-hidden="true">✏️</span> ویرایش
 </button>
 </td>
 )}
 </tr>
 ))}
 </tbody>
 </table>
 </div>
 ) : (
 <OfficialTranscriptView
 student={currentStudent}
 summary={groupTranscript(transcript, regConfig)}
 logoUrl={props.logoUrl}
 codeLabels={props.codeLabels}
 canEditGrades={props.canEditGrades}
 onEditGrade={openEditGrade}
 canEditTermStatus={props.canEditTermStatus}
 onEditTermStatus={openTermStatus}
 issuerName={props.issuerName}
 issuerRole={props.issuerRole}
 printOptions={printOptions}
 originUniversity={originUniversity}
 universityCode={uniCodeOf(currentStudent.universityId)}
 cohortStats={printOptions.showRank ? cohortStats : null}
 cohortLoading={cohortLoading && printOptions.showRank}
 />
 )}
 </div>
 )}

 {/* ── تب ۶: لیست و جستجوی سریع دانشجویان (صفحه‌بندی سمت سرور) ── */}
 {stuTab === 'list' && (
 <div className="bg-white p-4 border border-slate-400 rounded-b-md space-y-3">
 <form
 className="flex flex-wrap items-center gap-2"
 onSubmit={e => {
 e.preventDefault();
 void (async () => {
 if (!(await confirmDiscardStudentEdits())) return;
 setSelectedStuIdx(0);
 router.push(buildUrl({ q: searchQuery }));
 })();
 }}
 >
 <input
 type="text"
 placeholder="جستجو: نام و نام خانوادگی (حتی با هم)، شماره دانشجویی یا کد ملی..."
 value={searchQuery}
 onChange={e => setSearchQuery(e.target.value)}
 className="w-full max-w-md min-h-[44px] bg-slate-50 border border-slate-300 rounded px-3 py-1.5 text-xs"
 />
 <button type="submit" className="min-h-[44px] px-3 py-1.5 bg-indigo-700 hover:bg-indigo-800 text-white text-xs font-bold rounded">جستجو</button>
 {(pg?.q || pg?.status !== 'ALL' || (pg?.degree ?? 0) > 0 || pg?.sort || pg?.f_code || pg?.f_name || pg?.f_nc || pg?.f_major || pg?.f_year) && (
 <button type="button" onClick={clearStuFilters} className="min-h-[44px] px-3 py-1.5 bg-slate-100 hover:bg-slate-200 border border-slate-300 text-xs rounded"><span aria-hidden="true">✖</span> پاک‌سازی فیلتر</button>
 )}
 <span className="text-xs text-slate-500 mr-auto">{(pg?.total ?? props.students.length).toLocaleString('fa-IR')} پرونده</span>
 </form>

 <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-200">
 <button
 onClick={() => { setBulkOpen(true); setBulkScope('student'); setBulkPass(''); }}
 className="min-h-[44px] px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold"
 title="تعیین یک رمز واحد برای همهٔ دانشجویان/اساتید فعال وب (فقط مدیر سیستم)"
 >
 
 <span aria-hidden="true">🔑</span> بازنشانی گروهی رمز
 </button>
 <span className="text-3xs text-slate-500">در اولین ورود، اجباری به تغییر رمز — به‌همراه ساخت خودکار نقش‌های جاافتاده</span>
 </div>

 {/* چیپ‌های وضعیت — در موبایل پنهان پنهان شده می‌شود */}
 <div className="flex flex-wrap items-center gap-1.5 text-2xs">
 <div className="hidden flex-wrap items-center gap-1.5 md:flex">
 <button onClick={() => nav({ status: 'ALL' })} className={`inline-flex min-h-[36px] items-center px-2.5 py-1 rounded-full border font-bold ${(!pg || pg.status === 'ALL') ? 'bg-slate-900 text-white border-slate-900' : 'bg-slate-50 border-slate-300 hover:bg-slate-100'}`}>
 همه ({(props.statusCounts ?? []).reduce((a, c) => a + c.n, 0).toLocaleString('fa-IR')})
 </button>
 {(props.statusCounts ?? []).map(c => (
 <button key={c.status} onClick={() => nav({ status: c.status })} title={c.status}
 className={`inline-flex min-h-[36px] items-center px-2.5 py-1 rounded-full border font-bold ${pg?.status === c.status ? 'bg-slate-900 text-white border-slate-900' : 'bg-slate-50 border-slate-300 hover:bg-slate-100'}`}>
 {studentStatusFa(c.status)} <span className="opacity-70">({c.n.toLocaleString('fa-IR')})</span>
 </button>
 ))}
 </div>
 <select
 value={pg?.degree ?? 0}
 onChange={e => nav({ degree: e.target.value })}
 className="min-h-[44px] mr-auto bg-slate-50 border border-slate-300 rounded px-2 py-1 text-2xs"
 >
 <option value={0}>همه مقاطع</option>
 {(props.degrees ?? []).map(d => <option key={d.id} value={d.id}>{d.title}</option>)}
 </select>
 </div>



 <div className="flex flex-wrap items-center gap-2 rounded border border-slate-200 bg-slate-50 px-2 py-1.5">
 <button
 onClick={applyStuFilters}
 className="min-h-[44px] px-3 py-1.5 bg-indigo-700 hover:bg-indigo-800 text-white text-xs font-bold rounded"
 >
 اعمال فیلتر ستون‌ها
 </button>
 <span className="text-3xs text-slate-500">فیلتر هر ستون با نوشتن و Enter هم اعمال می‌شود.</span>
 </div>

 <div ref={studentsTableWrapRef} style={{ scrollMarginTop: 'calc(var(--app-header-h, 72px) + 8px)' }} className="mc-desktop overflow-x-auto border border-slate-300 rounded">
 <table className="dt-head w-full min-w-[760px] table-fixed text-right text-xs rt rt--scroll">
 <caption className="sr-only">فهرست دانشجویان</caption>
   <colgroup>
  <col style={{ width: 140 }} />
  <col style={{ width: 190 }} />
  <col style={{ width: 120 }} />
  <col />
  <col style={{ width: 96 }} />
  <col style={{ width: 80 }} />
  <col style={{ width: 112 }} />
  </colgroup>
 <thead className="border-b border-slate-300 text-slate-700 font-bold">
 <tr className="bg-slate-100">
 <ServerTh label="شماره دانشجویی" sortKey="studentCode" activeKey={stuSortKey || null} dir={(stuSortDir as 'asc' | 'desc') ?? 'asc'} onSort={() => toggleStuSort('studentCode')} filter={stuFilters.f_code} onFilter={v => setStuFilters(f => ({ ...f, f_code: v }))} onApply={applyStuFilters} />
 <ServerTh label="نام و نام خانوادگی" sortKey="name" activeKey={stuSortKey || null} dir={(stuSortDir as 'asc' | 'desc') ?? 'asc'} onSort={() => toggleStuSort('name')} filter={stuFilters.f_name} onFilter={v => setStuFilters(f => ({ ...f, f_name: v }))} onApply={applyStuFilters} />
 <ServerTh label="کد ملی" filter={stuFilters.f_nc} onFilter={v => setStuFilters(f => ({ ...f, f_nc: v }))} onApply={applyStuFilters} filterPlaceholder="۱۰ رقم دقیق" />
 <ServerTh label="رشته" sortKey="major" activeKey={stuSortKey || null} dir={(stuSortDir as 'asc' | 'desc') ?? 'asc'} onSort={() => toggleStuSort('major')} filter={stuFilters.f_major} onFilter={v => setStuFilters(f => ({ ...f, f_major: v }))} onApply={applyStuFilters} />
 <ServerTh label="مقطع" sortKey="degree" activeKey={stuSortKey || null} dir={(stuSortDir as 'asc' | 'desc') ?? 'asc'} onSort={() => toggleStuSort('degree')} />
 <ServerTh label="سال ورود" sortKey="year" activeKey={stuSortKey || null} dir={(stuSortDir as 'asc' | 'desc') ?? 'asc'} onSort={() => toggleStuSort('year')} filter={stuFilters.f_year} onFilter={v => setStuFilters(f => ({ ...f, f_year: v }))} onApply={applyStuFilters} />
 <ServerTh label="وضعیت" sortKey="status" activeKey={stuSortKey || null} dir={(stuSortDir as 'asc' | 'desc') ?? 'asc'} onSort={() => toggleStuSort('status')} />
 </tr>
 </thead>
 <tbody>
 {props.students.map((s) => (
 <tr key={s.id} className="border-b border-slate-200 hover:bg-slate-50">
  <th scope="row" className="p-2 font-mono font-bold whitespace-nowrap tabular-nums" dir="ltr">
    <button type="button" onClick={() => void openStudent(s.id)} className="inline-flex min-h-[44px] items-center font-mono font-bold text-indigo-800 underline-offset-2 hover:underline" title="نمایش پرونده">
      {s.studentCode}
    </button>
  </th>
 <td className="p-2 font-bold truncate" dir="auto" title={`${s.firstName} ${s.lastName}`.trim()}>{s.firstName} {s.lastName}</td>
 <td className="p-2 font-mono whitespace-nowrap tabular-nums" dir="ltr">{s.nationalCode}</td>
 <td className="p-2 truncate" dir="auto" title={s.majorName || ''}>{s.majorName}</td>
 <td className="p-2 whitespace-nowrap truncate" dir="auto" title={s.degreeLevel || ''}>{s.degreeLevel}</td>
 <td className="p-2 font-mono whitespace-nowrap tabular-nums">{s.entryYear}</td>
 <td className="p-2 whitespace-nowrap">
 <span title={s.samaStatusCode ? `کد سما: ${s.samaStatusCode}` : s.status} className={`${studentStatusChip(s.status)} text-3xs font-bold px-2 py-0.5 rounded-full whitespace-nowrap`}>
 {studentStatusFa(s.status, s.samaStatusCode, uniCodeOf((s as { universityId?: number | null }).universityId))}
 </span>
 </td>
 </tr>
 ))}
							{props.students.length === 0 && (
								<tr>
									<td colSpan={7} className="p-6 text-center text-xs text-slate-400">موردی یافت نشد.</td>
								</tr>
							)}
 </tbody>
 </table>
 </div>

   <div className="md:hidden">
  <MobileCardList<StudentItem>
  rows={props.students}
  columns={[
  { key: 'name', label: 'نام و نام خانوادگی', title: true, render: (s) => (
    <button type="button" onClick={() => void openStudent(s.id)} className="inline-flex min-h-[44px] items-center text-right font-black text-indigo-900 underline-offset-4 hover:underline">
      {`${s.firstName} ${s.lastName}`.trim() || '—'}
    </button>
  ) },
  { key: 'studentCode', label: 'شماره دانشجویی', subtitle: true, render: (s) => (
    <span className="tabular-nums font-bold text-slate-600">{s.studentCode || '—'}</span>
  ) },
  ]}
  getKey={(s) => s.id}
  empty={<div className="p-6 text-center text-xs text-slate-400">موردی یافت نشد.</div>}
  />
 </div>

 {/* صفحه‌بندی */}
 {pg && pg.totalPages > 1 && (
 <div className="flex items-center justify-center gap-2 text-xs">
 <button disabled={pg.page <= 1} onClick={() => nav({ page: String(pg.page - 1) })} className="min-h-[44px] min-w-[44px] px-3 py-1.5 bg-white border border-slate-300 rounded font-bold disabled:opacity-40 hover:bg-slate-50">قبلی <span aria-hidden="true">▶</span></button>
 <span className="font-bold text-slate-700">صفحه {pg.page.toLocaleString('fa-IR')} از {pg.totalPages.toLocaleString('fa-IR')}</span>
 <button disabled={pg.page >= pg.totalPages} onClick={() => nav({ page: String(pg.page + 1) })} className="min-h-[44px] min-w-[44px] px-3 py-1.5 bg-white border border-slate-300 rounded font-bold disabled:opacity-40 hover:bg-slate-50"><span aria-hidden="true">◀</span> بعدی</button>
 </div>
 )}
 <p className="text-3xs text-slate-400 text-center">ناوبری پرونده (قبلی/بعدی) در محدوده همین صفحه (۵۰ رکورد) است — برای پرونده خاص، جست‌وجو کنید.</p>
 </div>
 )}

 {/* دکمه‌های F2/F4/انصراف حذف شدند: هیچ‌کدام به عملیات واقعی وصل
 نبودند و فقط توستِ موفقیت نشان می‌دادند. ذخیرهٔ هر کارت، دکمهٔ
 واقعی خودش را دارد. */}

 </div>
 )}

 {/* ══════════════════════════════════════════════════════════════════ */}
 {/* ۲. فرم معرفی و پرونده استاد (مطابق تصاویر ۵ تا ۷) */}
 {/* ══════════════════════════════════════════════════════════════════ */}
 {mainView === 'professors' && (
 <div className="bg-slate-200 p-2 sm:p-4 rounded-xl border border-slate-400 shadow-xl space-y-2">
 
 {/* تب‌های بالای فرم معرفی استاد — لیست اول + اطلاعات ادغام‌شده */}
 <div className="flex flex-wrap items-center gap-1 border-b border-slate-400 pb-1 text-slate-800">
 <button
 onClick={() => {
 void (async () => {
 if (!(await confirmDiscardStaffEdits())) return;
 setProfTab('list');
 })();
 }}
 className={`min-h-[44px] px-3 py-1.5 font-bold rounded-t-md border-t border-x transition-colors ${
 profTab === 'list' ? 'bg-white border-slate-400 text-indigo-950 shadow-sm' : 'bg-slate-300 border-transparent hover:bg-slate-100'
 }`}
 >
 
 <span aria-hidden="true">📋</span> لیست اطلاعات اساتید
 </button>
 <button
 onClick={() => setProfTab('info_combined')}
 className={`min-h-[44px] px-3 py-1.5 font-bold rounded-t-md border-t border-x transition-colors ${
 profTab === 'info_combined' ? 'bg-white border-slate-400 text-indigo-950 shadow-sm' : 'bg-slate-300 border-transparent hover:bg-slate-100'
 }`}
 >
 
 <span aria-hidden="true">📄</span> اطلاعات استاد (آموزشی + استخدامی + فردی)
 </button>
 </div>

 {/* ── پروندهٔ استاد: سربرگ چسبان + کارت‌ها (فرم ادغام‌شده) ── */}
 {profTab === 'info_combined' && !currentStaff && (
 <div className="rounded-b-md border border-slate-400 bg-white p-6 text-center text-xs font-bold text-slate-600">
 {staffLoading ? 'در حال بارگذاری دوسیهٔ استاد…' : 'استادی برای نمایش انتخاب نشده است.'}
 </div>
 )}
 {profTab === 'info_combined' && currentStaff && (
 <StaffProfilePanel
 staff={currentStaff}
 draft={staffDraft}
 deptOptions={props.deptOptions ?? []}
 onField={sf}
 editing={staffEditing}
 canEdit={canEditProfile}
 saving={staffSaving}
 dirty={staffDirty}
 onEdit={() => setStaffEditing(true)}
 onSave={handleSaveStaff}
 onCancel={cancelStaffEdit}
 engageLabel={staffEngageLabel(currentStaff)}
 roleCount={(staffRoleIds?.[currentStaff.userId ?? 0] ?? []).length}
 rolesTitle={`نقش‌های «${currentStaff.firstName} ${currentStaff.lastName}»: ${((staffRoleIds?.[currentStaff.userId ?? 0] ?? []).map(id => roleTitle(props.rolesAll?.find(r => r.id === id) ?? { id, code: '؟', title: '' }))).join('، ') || 'هیچ'}`}
 onOpenRoles={() => openRoleModalFor(currentStaff)}
 onToggleActive={() => void handleToggleActive(currentStaff.userId, (currentStaff.userIsActive ?? 1) === 0, `${currentStaff.firstName} ${currentStaff.lastName}`)}
 onChangePassword={() => {
 setPwModalFor({ userId: currentStaff.userId ?? 0, name: `${currentStaff.firstName} ${currentStaff.lastName}` });
 setPwInput('');
 }}
 />
 )}

 {/* ── تب ۴ استاد: لیست اساتید ── */}
 {profTab === 'list' && (
 <div className="bg-white p-4 border border-slate-400 rounded-b-md space-y-3">
 {/* فهرست استادان تنبل واکشی می‌شود — حالت بارگذاری/خطا */}
 {staffLoading && (
 <div className="flex items-center gap-2 rounded border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-bold text-indigo-900">
 <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-indigo-500 border-t-transparent" />
 در حال بارگذاری فهرست استادان و کارکنان…
 </div>
 )}
 {staffLoadError && !staffLoading && (
 <div className="flex items-center justify-between gap-2 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-950">
 <span><span aria-hidden="true">⚠</span> {staffLoadError}</span>
 <button
 onClick={() => { staffRequestedRef.current = false; setMainView('students'); setTimeout(() => setMainView('professors'), 0); }}
 className="shrink-0 rounded border border-amber-700 bg-white px-2 py-0.5 font-bold"
 >
 تلاش دوباره
 </button>
 </div>
 )}
 {!staffLoading && !staffLoadError && staffTotal != null && staffList.length < staffTotal && (
 <div className="rounded border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-700">
 نمایش {staffList.length.toLocaleString('fa-IR')} نفر از {staffTotal.toLocaleString('fa-IR')} نتیجه — برای رسیدن به فرد موردنظر در کادر جست‌وجو تایپ کنید (کد پرسنلی، کد ملی یا نام).
 </div>
 )}
 <div className="flex items-center justify-between gap-3 flex-wrap">
 <input
 type="text"
 placeholder="جستجو بر اساس کد پرسنلی، کد ملی یا نام استاد..."
 value={staffQuery}
 onChange={e => { setStaffQuery(e.target.value); setStaffVisible(100); }}
 className="w-full max-w-md min-h-[44px] bg-slate-50 border border-slate-300 rounded px-3 py-1.5 text-xs"
 />
 <div className="flex items-center gap-2">
 {/* فیلتر سمت به‌صورت منوی جمع‌شونده — فقط وقتی لازم است باز می‌شود تا ردیف کنترل‌ها جا نگیرد */}
 <details className="relative">
 <summary className="inline-flex min-h-[44px] cursor-pointer list-none items-center gap-1.5 rounded bg-slate-50 border border-slate-300 px-3 py-1.5 text-xs font-bold text-slate-700 [&::-webkit-details-marker]:hidden">
 فیلتر سمت‌ها: {{ ALL: 'همه', EDU: 'استاد / هیئت علمی', ADMIN: 'کارشناس / اداری', OTHER: 'سایر سمت‌ها' }[staffTypeFilter] ?? 'همه'}
 <span aria-hidden="true">▾</span>
 </summary>
 <div className="absolute inset-inline-start-0 top-full z-30 mt-1 min-w-[190px] rounded-xl border border-slate-200 bg-white p-2 shadow-lg">
 <select value={staffTypeFilter} onChange={e => { setStaffTypeFilter(e.target.value); setStaffVisible(100); }} className="min-h-[44px] w-full bg-slate-50 border border-slate-300 rounded px-2 py-1.5 text-xs" aria-label="فیلتر بر اساس سمت">
 <option value="ALL">همهٔ سمت‌ها</option>
 <option value="EDU">استاد / هیئت علمی</option>
 <option value="ADMIN">کارشناس / اداری</option>
 <option value="OTHER">سایر سمت‌ها</option>
 </select>
 </div>
 </details>
 <button
 onClick={() => { setCsf({ nc: '', fn: '', ln: '', father: '', bcn: '', gender: '', mobile: '', email: '', code: '', type: '' }); setCreateStaffMsg(''); setCreateStaffOpen(true); }}
 className="min-h-[44px] px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold whitespace-nowrap"
 >
 ＋ استاد / کارمند جدید
 </button>
 <span className="text-xs text-slate-500">{filteredStaff.length} استاد و کارکن</span>
 </div>
 </div>

 <div ref={staffTableWrapRef} style={{ scrollMarginTop: 'calc(var(--app-header-h, 72px) + 8px)' }} className="mc-desktop overflow-x-auto border border-slate-300 rounded">
 <table className="dt-head w-full min-w-[900px] table-fixed text-right text-xs rt rt--scroll">
 <caption className="sr-only">فهرست استادان و کارکنان</caption>
   <colgroup>
  <col style={{ width: 100 }} />
  <col />
  <col style={{ width: 120 }} />
  <col />
  <col style={{ width: 110 }} />
  <col style={{ width: 90 }} />
  <col style={{ width: 110 }} />
  </colgroup>
  <thead className="border-b border-slate-300 text-slate-700 font-bold">
  <tr className="bg-slate-100">
  {STAFF_COLS.map(c => (
 <ClientTh
 key={c.key}
 col={c}
 sortKey={staffTable.sortKey}
 sortDir={staffTable.sortDir}
 filter={staffTable.filters[c.key] ?? ''}
 onSort={() => staffTable.toggleSort(c.key)}
 onFilter={v => { staffTable.setFilter(c.key, v); setStaffVisible(100); }}
 />
 ))}
 </tr>
 </thead>
 <tbody>
   {filteredStaff.slice(0, staffVisible).map((st, idx) => (
  <tr key={st.id} className="border-b border-slate-200 hover:bg-slate-50">
  <th scope="row" className="p-2 font-mono font-bold whitespace-nowrap" dir="ltr">
    <button type="button" onClick={() => void selectStaff(staffList.findIndex(x => x.id === st.id))} className="inline-flex min-h-[44px] items-center font-mono font-bold text-indigo-800 underline-offset-2 hover:underline" title="نمایش پرونده">
      {st.staffCode}
    </button>
  </th>
 <td className="p-2 font-bold break-words" dir="auto">{st.firstName} {st.lastName}</td>
 <td className="p-2 font-mono whitespace-nowrap" dir="ltr">{st.nationalCode}</td>
 <td className="p-2" dir="auto">{st.departmentName && st.departmentName !== '—' ? st.departmentName : '—'}</td>
 <td className="p-2 font-semibold text-indigo-950 whitespace-nowrap" dir="auto">{st.academicRank}</td>
 <td className="p-2 whitespace-nowrap" dir="auto">{st.degree}</td>
 <td className="p-2 whitespace-nowrap" dir="auto">{st.staffType}</td>
 </tr>
 ))}
 </tbody>
 </table>
 </div>
   <div className="md:hidden">
  <MobileCardList<StaffItem>
  rows={filteredStaff.slice(0, staffVisible)}
  columns={[
  { key: 'name', label: 'نام و نام خانوادگی', title: true, render: (st) => (
    <button type="button" onClick={() => void selectStaff(staffList.findIndex(x => x.id === st.id))} className="inline-flex min-h-[44px] items-center text-right font-black text-indigo-900 underline-offset-4 hover:underline">
      {`${st.firstName} ${st.lastName}`.trim() || '—'}
    </button>
  ) },
  { key: 'staffCode', label: 'کد استاد', subtitle: true, render: (st) => (
    <span className="tabular-nums font-bold text-slate-600">{st.staffCode || '—'}</span>
  ) },
  ]}
  getKey={(st) => st.id}
  empty={<div className="p-6 text-center text-xs text-slate-400">استادی یافت نشد.</div>}
  />
 </div>
 {filteredStaff.length > staffVisible && (
 <div className="text-center">
 <button onClick={() => setStaffVisible(v => v + 200)} className="px-4 py-1.5 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded text-xs font-bold">
 نمایش {Math.min(200, filteredStaff.length - staffVisible).toLocaleString('fa-IR')} نفر بعدی ({(filteredStaff.length - staffVisible).toLocaleString('fa-IR')} باقی‌مانده)
 </button>
 </div>
 )}
 </div>
 )}

 </div>
 )}

 {/* ══════════════════════════════════════════════════════════════════ */}
 {/* ۳. کاشی‌ها و منوی عملیات سریع اساتید و آموزش */}
 {/* ══════════════════════════════════════════════════════════════════ */}
 {mainView === 'quick_menu' && (
 <div className="bg-slate-200 p-5 sm:p-8 rounded-xl border border-slate-400 shadow-xl space-y-4">
 <div className="bg-white p-3 rounded-lg border border-slate-300 font-bold text-slate-800 text-sm flex flex-wrap items-center justify-between gap-2">
 <span><span aria-hidden="true">⚡</span> کاشی‌ها و منوی میان‌برهای امور اساتید و آموزش</span>
 <span className="text-3xs font-bold text-slate-500">{EDU_QUICK_LINKS.length.toLocaleString('fa-IR')} میان‌بر</span>
 </div>

 <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-3xl mx-auto">
 {EDU_QUICK_LINKS.map((c) => (
 <Link
 key={c.href}
 href={c.href}
 prefetch={false}
 className="p-4 bg-gradient-to-b from-white to-slate-100 border-2 border-slate-300 hover:border-indigo-500 rounded-xl shadow-md hover:shadow-lg transition-all flex items-center gap-3 text-right group"
 >
 <div
 aria-hidden
 className={`w-12 h-12 shrink-0 rounded-lg flex items-center justify-center text-2xl group-hover:scale-110 transition-transform ${c.tone}`}
 >
 {c.icon}
 </div>
 <div className="min-w-0">
 <p className="font-extrabold text-sm text-slate-900">{c.title}</p>
 <p className="text-2xs text-slate-500 mt-0.5 leading-5">{c.desc}</p>
 </div>
 </Link>
 ))}
 </div>
 </div>
 )}

 {/* ── مودال ثبت / اصلاح نمره (ادمین و کارشناس فارغ‌التحصیلان) ── */}
 {gradeEditModalOpen && currentStudent && (
 <Modal
 open={gradeEditModalOpen}
 onClose={() => setGradeEditModalOpen(false)}
 title="ثبت و اصلاح نمره (آموزش / فارغ‌التحصیلان)"
 size="md"
 footer={(
 <div className="ms-auto flex items-center gap-2">
 <button
 type="button"
 onClick={() => setGradeEditModalOpen(false)}
 className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-lg transition-colors"
 >
 انصراف
 </button>
 <button
 type="submit"
 form="grade-edit-form"
 disabled={gradeSaving}
 className="px-5 py-2 bg-amber-600 hover:bg-amber-700 disabled:bg-amber-400 text-white font-bold rounded-lg transition-colors flex items-center gap-1.5"
 >
 {gradeSaving ? 'در حال ثبت…' : <><span aria-hidden="true">{"💾"}</span>{" ثبت نمره و لاگ ممیزی"}</>}
 </button>
 </div>
 )}
 >
 <form id="grade-edit-form" onSubmit={handleSaveGrade} className="space-y-4 text-xs">
 <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 space-y-1 text-slate-800">
 <p><b>دانشجو:</b> {currentStudent.firstName} {currentStudent.lastName} ({currentStudent.studentCode})</p>
 <p><b>رشته:</b> {currentStudent.majorName} — <b>مقطع:</b> {currentStudent.degreeLevel}</p>
 {gradeEditTarget?.courseTitle ? (
 <p><b>درس:</b> {gradeEditTarget.courseTitle} (<span className="font-mono">{gradeEditTarget.courseCode}</span>) — <b>ترم:</b> <span className="font-mono">{gradeEditTarget.termCode}</span></p>
 ) : transcript && transcript.length > 0 ? (
 <div>
 <label className="block font-bold text-slate-700 mb-1">انتخاب درس از کارنامه:</label>
 <select
 className="w-full bg-white border border-slate-300 rounded p-1.5 text-xs font-mono"
 value={gradeEditTarget?.courseCode ? `${gradeEditTarget.termCode}|${gradeEditTarget.courseCode}` : ''}
 onChange={e => {
 const [tCode, cCode] = e.target.value.split('|');
 const found = transcript.find(r => r.termCode === tCode && r.courseCode === cCode);
 if (found) {
 setGradeEditTarget(found);
 setGradeValueInput(found.gradeValue ?? '');
 }
 }}
 >
 {transcript.map((r, i) => (
 <option key={i} value={`${r.termCode}|${r.courseCode}`}>
 {r.termCode} — {r.courseCode} ({r.courseTitle}) — نمره: {r.gradeValue ?? '—'}
 </option>
 ))}
 </select>
 </div>
 ) : null}
 <p><b>نمره فعلی:</b> <span className="font-mono font-bold text-indigo-700">{gradeEditTarget?.gradeValue ?? 'ثبت نشده'}</span> ({gradeEditTarget?.gradeStatusTitle || (gradeEditTarget?.gradeStatus ? gradeStatusFa(gradeEditTarget.gradeStatus) : '—')})</p>
 </div>

 <div>
 <label className="block font-bold text-slate-700 mb-1">
 نمره جدید (۰ تا ۲۰):
 </label>
 <input
 type="number"
 step="0.01"
 min="0"
 max="20"
 required
 placeholder="مثال: ۱۶.۵۰"
 value={gradeValueInput}
 onChange={e => setGradeValueInput(e.target.value)}
 className="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 text-sm font-mono focus:ring-2 focus:ring-amber-500 focus:outline-none"
 />
 </div>

 <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1.5">
 <div className="flex items-center justify-between">
 <label className="block font-bold text-slate-700 text-xs">کد وضعیت نمره سما:</label>
 <span className="text-2xs text-slate-500 font-mono">
 کد فعلی: {gradeEditTarget?.gradeStatusCode || '—'} {gradeEditTarget?.gradeStatusTitle ? `(${gradeEditTarget.gradeStatusTitle})` : ''}
 </span>
 </div>
 <select
 value={selectedSamaCode}
 onChange={e => setSelectedSamaCode(e.target.value)}
 className="w-full bg-white border border-slate-300 rounded-lg p-2 text-xs font-bold text-slate-800 focus:ring-2 focus:ring-amber-500 focus:outline-none"
 >
 <option value="AUTO">
 {`⚡ خودکار طبق تعریف درس و آیین‌نامه: [کد ${autoSamaCode.code || '—'}] ${autoSamaCode.title}`}
 </option>
 <optgroup label="انتخاب دستی کد وضعیت سما">
 {GRADE_STATUS_CODES.map(c => (
 <option key={c.code} value={c.code}>
 [{c.code}] {c.title} {!c.affectsGpa ? '(بدون احتساب در معدل)' : ''}
 </option>
 ))}
 </optgroup>
 </select>
 <p className="text-3xs text-slate-500">
 {selectedSamaCode === 'AUTO'
 ? <><span aria-hidden="true">{"💡"}</span>{" کد به‌صورت هوشمند ابتدا از جدول دروس (courses) و سپس طبق آیین‌نامهٔ آموزشی دانشجو حل می‌شود."}</>
 : <><span aria-hidden="true">{"⚠️"}</span>{" شما به‌صورت دستی کد وضعیت این نمره را تعیین کرده‌اید."}</>}
 </p>
 </div>

 <div>
 <label className="block font-bold text-slate-700 mb-1">
 دلیل تغییر و مستند قانونی (الزامی):
 </label>
 <textarea
 required
 rows={3}
 placeholder="مثال: حکم کمیسیون موارد خاص به شماره ۱۲۳۴ یا اصلاح نمره طبق صورت‌جلسه شورای آموزشی"
 value={gradeReasonInput}
 onChange={e => setGradeReasonInput(e.target.value)}
 className="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 text-xs focus:ring-2 focus:ring-amber-500 focus:outline-none"
 />
 </div>

 {gradeNeedsStepUp && (
 <div className="bg-indigo-50 border-2 border-indigo-400 rounded-lg p-3 space-y-2">
 <p className="font-bold text-indigo-900"><span aria-hidden="true">🔐</span> تأیید دومرحله‌ای: رمز عبور خود را وارد کنید (۱۰ دقیقه معتبر می‌ماند).</p>
 <div className="flex gap-2">
 <input
 type="password"
 value={gradeStepUpPw}
 onChange={e => setGradeStepUpPw(e.target.value)}
 onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void handleStepUpConfirm(); } }}
 placeholder="رمز عبور شما"
 className="flex-1 bg-white border border-indigo-300 rounded-lg px-3 py-2 text-sm font-mono focus:ring-2 focus:ring-indigo-500 focus:outline-none"
 dir="ltr"
 />
 <button
 type="button"
 disabled={gradeStepUpBusy}
 onClick={() => void handleStepUpConfirm()}
 className="px-4 py-2 bg-indigo-700 hover:bg-indigo-800 disabled:bg-indigo-400 text-white font-bold rounded-lg"
 >
 {gradeStepUpBusy ? '…' : 'تأیید و ثبت'}
 </button>
 </div>
 </div>
 )}

 <div className="bg-slate-50 border border-slate-200 rounded p-2.5 text-2xs text-slate-600 space-y-1">
 <p><span aria-hidden="true">🔒</span> <b>قوانین ممیزی:</b></p>
 <ul className="list-disc list-inside space-y-0.5">
 <li>این عملیات مستقیماً در لاگ ممیزی نمرات (<span className="font-mono">grade_change_log</span>) با نام کاربری، نقش و زمان دقیق ثبت می‌شود.</li>
 <li>کد وضعیت سما (<span className="font-mono">samaGradeStatusCode</span>) متناسب با حدنصاب قبولی رشته به‌طور خودکار محاسبه و درج می‌گردد.</li>
 <li>نمره به‌صورت قطعی (<span className="font-mono">FINALIZED</span>) منظور می‌شود.</li>
 </ul>
 </div>

 </form>
 </Modal>
 )}

 {/* ── مودال لاگ ممیزی تغییرات نمره (Audit Trail) ── */}
 {auditLogModalOpen && currentStudent && (
 <Modal
 open={auditLogModalOpen}
 onClose={() => setAuditLogModalOpen(false)}
 title="تاریخچه و لاگ ممیزی نمرات (Audit Trail)"
 size="lg"
 footer={(
 <>
 <a href="/admin/grades/audit" className="text-xs font-bold text-indigo-700 hover:text-indigo-900 underline"><span aria-hidden="true">📋</span> مشاهدهٔ همهٔ لاگ‌های نمرات (سراسری)</a>
 <button
 type="button"
 onClick={() => setAuditLogModalOpen(false)}
 className="ms-auto px-4 py-1.5 bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold rounded-lg transition-colors"
 >
 بستن
 </button>
 </>
 )}
 >
 <>
 <div className="border-b border-slate-200 bg-slate-50 text-xs flex flex-wrap items-center justify-between gap-2 pb-2 mb-3">
 <p><b>دانشجو:</b> {currentStudent.firstName} {currentStudent.lastName} — <b>شماره دانشجویی:</b> <span className="font-mono">{currentStudent.studentCode}</span></p>
 <span className="text-2xs text-slate-500 font-mono">{auditLogs.length} رکورد ثبت‌شده</span>
 </div>
 <div className="text-xs">
 {auditLogsLoading ? (
 <p className="text-center text-slate-500 py-8">در حال بارگذاری سوابق ممیزی…</p>
 ) : auditLogs.length === 0 ? (
 <p className="text-center text-slate-500 py-8 bg-slate-50 rounded-lg border border-slate-200">هیچ لاگ تغییری برای نمرات این دانشجو در سامانه ثبت نشده است.</p>
 ) : (
 <div className="border border-slate-300 rounded-lg overflow-x-auto">
 <table className="dt-head w-full text-right text-2xs rt rt--scroll">
 <caption className="sr-only">سوابق تغییرات نمرات دانشجو</caption>
 <thead className="bg-slate-100 border-b border-slate-300 font-bold">
 <tr>
 <th scope="col" className="p-2">#</th>
 <th scope="col" className="p-2">تاریخ و زمان</th>
 <th scope="col" className="p-2">اقدام‌کننده</th>
 <th scope="col" className="p-2">عملیات</th>
 <th scope="col" className="p-2">درس</th>
 <th scope="col" className="p-2 text-center">نمره قبلی → جدید</th>
 <th scope="col" className="p-2 text-center">کد وضعیت سما</th>
 <th scope="col" className="p-2">دلیل ثبت‌شده</th>
 </tr>
 </thead>
 <tbody>
 {auditLogs.map((log, idx) => (
 <tr key={log.id || idx} className="border-b border-slate-200 hover:bg-slate-50">
 <td className="p-2 font-mono text-slate-500">{idx + 1}</td>
 <td className="p-2 font-mono text-slate-700" dir="ltr">
 {log.createdAt ? formatJalaliDateTime(log.createdAt) : '—'}
 </td>
 <td className="p-2">
 <span className="font-bold">{log.actorFirstName || log.actorLastName ? `${log.actorFirstName ?? ''} ${log.actorLastName ?? ''}`.trim() : `کاربر #${log.actorUserId ?? 'سیستم'}`}</span>
 <span className="block text-3xs text-slate-500 font-mono">[{log.actorRole || 'SYSTEM'}]</span>
 </td>
 <td className="p-2">
 <span className="px-2 py-0.5 rounded font-mono text-3xs font-bold bg-slate-200 text-slate-800">
 {log.action}
 </span>
 </td>
 <td className="p-2">
 <span className="font-mono font-bold">{log.courseCode ?? '—'}</span>
 <span className="block text-3xs text-slate-600 truncate max-w-[160px]" dir="auto" title={log.courseTitle ?? undefined}>{log.courseTitle ?? (log.termCode ? `ترم ${log.termCode}` : '—')}</span>
 {log.termCode && <span className="block text-3xs text-slate-400 font-mono">{log.termCode}{log.termTitle ? ` — ${log.termTitle}` : ''}</span>}
 </td>
 <td className="p-2 text-center font-mono font-bold">
 <span className="text-slate-500">{log.oldGradeValue ?? '—'}</span>
 <span className="mx-1 text-slate-400">←</span>
 <span className="text-indigo-700">{log.newGradeValue ?? '—'}</span>
 </td>
 <td className="p-2 text-center font-mono">
 <span className="text-slate-500">{log.oldSamaStatusCode ?? '—'}</span>
 <span className="mx-1 text-slate-400">←</span>
 <span className="text-emerald-700 font-bold">{log.newSamaStatusCode ?? '—'}</span>
 </td>
 <td className="p-2 text-slate-700 max-w-xs truncate" title={log.reason ?? undefined}>
 {log.reason ?? '—'}
 </td>
 </tr>
 ))}
 </tbody>
 </table>
 </div>
 )}
 </div>
 </>
 </Modal>
 )}

 {/* ── مودال تغییر رمز کاربر (فقط ADMIN) ── */}
 {bulkOpen && (
 <Modal
 open={bulkOpen}
 onClose={() => setBulkOpen(false)}
 title="بازنشانی گروهی رمز"
 size="md"
 footer={(
 <div className="ms-auto flex items-center gap-2">
 <button type="button" onClick={() => setBulkOpen(false)} className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-lg">انصراف</button>
 <button type="submit" form="bulk-reset-form" disabled={bulkSaving} className="px-5 py-2 bg-red-700 hover:bg-red-800 disabled:bg-slate-400 text-white font-bold rounded-lg">
 {bulkSaving ? 'در حال اجرا…' : <><span aria-hidden="true">{"⚠"}</span>{" اعمال به همه"}</>}
 </button>
 </div>
 )}
 >
 <form id="bulk-reset-form" onSubmit={handleBulkReset} className="space-y-3 text-xs">
 <div className="flex items-center gap-3">
 <label className="text-slate-600 font-bold">گروه:</label>
 <label className="flex items-center gap-1 cursor-pointer">
 <input type="radio" name="bulkScope" checked={bulkScope === 'student'} onChange={() => setBulkScope('student')} className="accent-slate-800" />
 دانشجویان (فعال وب)
 </label>
 <label className="flex items-center gap-1 cursor-pointer">
 <input type="radio" name="bulkScope" checked={bulkScope === 'professor'} onChange={() => setBulkScope('professor')} className="accent-slate-800" />
 اساتید (فعال وب)
 </label>
 </div>
 <div className="space-y-1.5">
 <label className="text-slate-600 font-bold block mb-1">نوع بازنشانی:</label>
 <div className="space-y-2">

 <label className="flex items-center gap-2 cursor-pointer">
 <input type="radio" name="bulkMode" checked={bulkMode === 'password'} onChange={() => setBulkMode('password')} className="accent-slate-800" />
 <span>رمز دلخواه</span>
 </label>
 <label className="flex items-center gap-2 cursor-pointer">
 <input type="radio" name="bulkMode" checked={bulkMode === 'force_change'} onChange={() => setBulkMode('force_change')} className="accent-indigo-600" />
 <span className="font-bold text-indigo-700"><span aria-hidden="true">🔐</span> فقط اجبار به تغییر رمز (بدون تغییر رمز فعلی)</span>
 </label>
 </div>
 </div>
 {bulkMode === 'force_change' ? (
 <div className="rounded-lg bg-indigo-50 border border-indigo-300 p-3 text-indigo-800 leading-relaxed">
 <b><span aria-hidden="true">🔐</span> اجبار به تغییر رمز</b>
 <p className="text-3xs mt-1">رمز هیچ حسابی عوض نمی‌شود؛ همهٔ حساب‌های فعال این گروه در ورود بعدی ملزم به تعیین رمز جدید خواهند بود.</p>
 </div>
 ) : (
 <div>
 <label className="text-slate-600 font-bold block mb-1">رمز جدید (۱۰ تا ۱۲۸ کاراکتر):</label>
 <input
 type="text"
 required
 minLength={10}
 maxLength={128}
 dir="ltr"
 placeholder="رمز جدید همهٔ این گروه"
 value={bulkPass}
 onChange={e => setBulkPass(e.target.value)}
 className="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 text-sm font-mono focus:ring-2 focus:ring-slate-500 focus:outline-none"
 />
 </div>
  )}
 <label className="flex items-center gap-1.5 cursor-pointer pt-1">
 <input type="checkbox" checked={bulkBackfill} onChange={e => setBulkBackfill(e.target.checked)} className="w-4 h-4 accent-slate-800 rounded" />
 <span>همچنین نقش‌های جاافتادهٔ همهٔ حساب‌ها را بساز (ترمیم norole)</span>
 </label>
 <p className="text-3xs text-slate-500">این عملیات بی‌بازگشت است؛ رمز جاری همهٔ حساب‌های این گروه باطل می‌شود.</p>
 </form>
 </Modal>
 )}

 {roleModalFor && (
 <Modal
 open={!!roleModalFor}
 onClose={() => setRoleModalFor(null)}
 title={`⚙ نقش‌های «${roleModalFor.name}»`}
 size="md"
 footer={(
 <div className="ms-auto flex items-center gap-2">
 <button type="button" onClick={() => setRoleModalFor(null)} className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-lg">انصراف</button>
 <button type="submit" form="roles-form" disabled={roleSaving} className="px-5 py-2 bg-indigo-700 hover:bg-indigo-800 disabled:bg-slate-400 text-white font-bold rounded-lg">
 {roleSaving ? 'در حال ثبت…' : <><span aria-hidden="true">{"💾"}</span>{" ثبت نقش‌ها"}</>}
 </button>
 </div>
 )}
 >
 <form id="roles-form" onSubmit={handleSaveRoles} className="space-y-3 text-xs">
 <p className="text-xs text-slate-500 leading-relaxed">
 نقش‌های تعریف‌شده را تیک بزنید/بردارید (کارشناس مالی، کارشناس آموزش، مدیر گروه، …). برای تعریف نقش جدید به صفحهٔ{' '}
 <a href="/admin/permissions" className="font-bold text-indigo-700 underline">مدیریت سطوح دسترسی و نقش‌ها</a> بروید.
 </p>
 {props.rolesAll && props.rolesAll.length > 0 ? (
 <div className="max-h-72 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100">
 {props.rolesAll.map(r => (
 <label key={r.id} className="flex items-center gap-3 px-3 py-2 hover:bg-slate-50 cursor-pointer">
 <input
 type="checkbox"
 checked={roleSel.has(r.id)}
 onChange={e => {
 const next = new Set(roleSel);
 if (e.target.checked) next.add(r.id); else next.delete(r.id);
 setRoleSel(next);
 }}
 className="accent-indigo-600"
 />
 <span className="font-bold flex-1">{roleTitle(r)}</span>
 <span className="font-mono text-3xs text-slate-400" dir="ltr">{r.code}</span>
 </label>
 ))}
 </div>
 ) : (
 <div className="rounded-lg bg-amber-50 border border-amber-300 p-3 text-amber-800 leading-relaxed">
 هنوز نقشی تعریف نشده است. ابتدا در{' '}
 <a href="/admin/permissions" className="font-bold underline">مدیریت سطوح دسترسی و نقش‌ها</a> نقش‌های موردنیاز مثل «کارشناس مالی» و «کارشناس آموزش» را بسازید، بعد همین‌جا تخصیص دهید.
 </div>
 )}
 {roleMsg && <p className="text-xs font-bold break-words">{roleMsg}</p>}
 </form>
 </Modal>
 )}

 {createStaffOpen && (
 <Modal
 open={createStaffOpen}
 onClose={() => setCreateStaffOpen(false)}
 title="＋ ثبت استاد / کارمند جدید"
 size="md"
 footer={(
 <div className="ms-auto flex items-center gap-2">
 <button type="button" onClick={() => setCreateStaffOpen(false)} className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-lg">انصراف</button>
 <button type="submit" form="create-staff-form" disabled={createStaffBusy} className="px-5 py-2 bg-slate-800 hover:bg-slate-900 disabled:bg-slate-400 text-white font-bold rounded-lg">
 {createStaffBusy ? 'در حال ثبت…' : '＋ ثبت حساب جدید'}
 </button>
 </div>
 )}
 >
 <form id="create-staff-form" onSubmit={handleCreateStaff} className="space-y-3 text-xs">
 <p className="text-xs text-slate-500 leading-relaxed">
 حساب کاربری ساخته می‌شود (ورود اولیه با <b>کد ملی</b> + تغییر اجباری رمز). پس از ثبت، از <b>ستون «نقش‌ها»</b> در همین صفحه یا صفحهٔ استاد و کارکنان، تخصص هر کارشناس را تعیین کنید.
 </p>
 <div className="grid grid-cols-2 gap-3">
 <label className="block">
 <span className="text-red-700 font-bold">* کد ملی</span>
 <input dir="ltr" value={csf.nc} onChange={e => setCsf({ ...csf, nc: e.target.value })} required className="mt-1 w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 font-mono focus:ring-2 focus:ring-slate-500 focus:outline-none" placeholder="۱۰ رقم" />
 </label>
 <label className="block">
 <span className="text-indigo-900 font-bold">* نام</span>
 <input value={csf.fn} onChange={e => setCsf({ ...csf, fn: e.target.value })} required className="mt-1 w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 focus:ring-2 focus:ring-slate-500 focus:outline-none" />
 </label>
 <label className="block">
 <span className="text-indigo-900 font-bold">* نام خانوادگی</span>
 <input value={csf.ln} onChange={e => setCsf({ ...csf, ln: e.target.value })} required className="mt-1 w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 focus:ring-2 focus:ring-slate-500 focus:outline-none" />
 </label>
 <label className="block">
 <span>نام پدر</span>
 <input value={csf.father} onChange={e => setCsf({ ...csf, father: e.target.value })} className="mt-1 w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 focus:ring-2 focus:ring-slate-500 focus:outline-none" />
 </label>
 <label className="block">
 <span>شماره شناسنامه</span>
 <input value={csf.bcn} onChange={e => setCsf({ ...csf, bcn: e.target.value })} className="mt-1 w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 focus:ring-2 focus:ring-slate-500 focus:outline-none" />
 </label>
 <label className="block">
 <span>جنسیت</span>
 <select value={csf.gender} onChange={e => setCsf({ ...csf, gender: e.target.value })} className="mt-1 w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 focus:ring-2 focus:ring-slate-500 focus:outline-none">
 <option value="">—</option>
 <option>مرد</option>
 <option>زن</option>
 </select>
 </label>
 <label className="block">
 <span>موبایل</span>
 <input dir="ltr" value={csf.mobile} onChange={e => setCsf({ ...csf, mobile: e.target.value })} className="mt-1 w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 font-mono focus:ring-2 focus:ring-slate-500 focus:outline-none" />
 </label>
 <label className="block">
 <span>ایمیل</span>
 <input dir="ltr" value={csf.email} onChange={e => setCsf({ ...csf, email: e.target.value })} className="mt-1 w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 font-mono focus:ring-2 focus:ring-slate-500 focus:outline-none" />
 </label>
 <label className="block">
 <span>کد پرسنلی</span>
 <input dir="ltr" value={csf.code} onChange={e => setCsf({ ...csf, code: e.target.value })} className="mt-1 w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 font-mono focus:ring-2 focus:ring-slate-500 focus:outline-none" placeholder="پیش‌فرض: کد ملی" />
 </label>
 <label className="block">
 <span>نوع سمت</span>
 <select value={csf.type} onChange={e => setCsf({ ...csf, type: e.target.value })} className="mt-1 w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 focus:ring-2 focus:ring-slate-500 focus:outline-none">
 <option value="اداری">اداری / کارشناس</option>
 <option value="هیئت علمی">استاد / هیئت علمی</option>
 <option value="هیئت علمی-اداری">استاد و کارمند اداری (هیئت علمی + اداری)</option>
 <option value="مربی">مربی</option>
 </select>
 </label>
 </div>
 {createStaffMsg && <p className="text-xs font-bold leading-relaxed break-words">{createStaffMsg}</p>}
 </form>
 </Modal>
 )}

 {pwModalFor && (
 <Modal
 open={!!pwModalFor}
 onClose={() => setPwModalFor(null)}
 title={`🔑 تغییر رمز «${pwModalFor.name}»`}
 size="sm"
 footer={(
 <div className="ms-auto flex items-center gap-2">
 <button type="button" onClick={() => setPwModalFor(null)} className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-lg">انصراف</button>
 <button type="submit" form="pw-change-form" disabled={pwSaving} className="px-5 py-2 bg-slate-800 hover:bg-slate-900 disabled:bg-slate-400 text-white font-bold rounded-lg">
 {pwSaving ? 'در حال ثبت…' : <><span aria-hidden="true">{"💾"}</span>{" ثبت رمز جدید"}</>}
 </button>
 </div>
 )}
 >
 <form id="pw-change-form" onSubmit={handleResetPassword} className="space-y-3 text-xs">
 <p className="text-slate-600">رمز جدید را وارد کنید (۱۰ تا ۱۲۸ کاراکتر). کاربر در اولین ورود ملزم به تغییر رمز می‌شود.</p>
 <input
 type="text"
 required
 minLength={10}
 maxLength={128}
 dir="ltr"
 placeholder="رمز جدید"
 value={pwInput}
 onChange={e => setPwInput(e.target.value)}
 className="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 text-sm font-mono focus:ring-2 focus:ring-slate-500 focus:outline-none"
 />
 </form>
 </Modal>
 )}

 <Modal
 open={bulkDropOpen}
 onClose={() => setBulkDropOpen(false)}
 title="حذف آموزشی گروهی"
 size="lg"
 footer={(
 <div className="ms-auto flex items-center gap-2">
 <button type="button" onClick={() => setBulkDropOpen(false)} className="rounded-lg bg-slate-100 px-4 py-2 font-bold text-slate-700 hover:bg-slate-200">انصراف</button>
 <button type="button" onClick={saveBulkDrop} disabled={bulkDropSaving} className="rounded-lg bg-rose-700 px-5 py-2 font-bold text-white hover:bg-rose-800 disabled:bg-rose-400">
 {bulkDropSaving ? 'در حال حذف…' : `🗑 حذف ${bulkDropIds.length} درس`}
 </button>
 </div>
 )}
 >
 <div className="space-y-3 text-xs">
 <p className="rounded-lg border border-rose-200 bg-rose-50 p-2 text-2xs leading-5 text-rose-900">
 درس‌های انتخاب‌شده با کد وضع «۴۰۰ — حذف آموزشی» ثبت می‌شوند و در کارنامه می‌مانند. ردیف‌هایی که نمرهٔ ثبت‌شده دارند حذف نمی‌شوند.
 </p>
 <div className="max-h-64 overflow-y-auto rounded-lg border border-slate-200">
 {(() => {
   const rows = (transcript ?? []).filter(r => r.enrollmentId);
   if (rows.length === 0) return <p className="p-3 text-slate-500">درسی برای این دانشجو ثبت نشده است.</p>;
   const byTerm = new Map<string, typeof rows>();
   for (const r of rows) {
     const key = r.termTitle || r.termCode;
     const arr = byTerm.get(key) ?? [];
     arr.push(r);
     byTerm.set(key, arr);
   }
   return [...byTerm.entries()].map(([term, list]) => (
     <div key={term} className="border-b border-slate-100 last:border-0">
       <p className="bg-slate-50 px-2 py-1 text-2xs font-black text-slate-700">{term}</p>
       {list.map((r, i) => {
         const id = Number(r.enrollmentId);
         const hasGrade = r.gradeValue !== null && String(r.gradeValue).trim() !== '';
         const checked = bulkDropIds.includes(id);
         return (
           <label key={`${id}-${i}`} className={`flex cursor-pointer items-center gap-2 px-2 py-1 text-2xs ${hasGrade ? 'cursor-not-allowed opacity-50' : 'hover:bg-rose-50'}`}>
             <input
               type="checkbox"
               disabled={hasGrade}
               checked={checked}
               onChange={e => setBulkDropIds(prev => e.target.checked ? [...prev, id] : prev.filter(x => x !== id))}
             />
             <span className="font-mono">{r.courseCode}</span>
             <span className="flex-1" dir="auto">{r.courseTitle}</span>
             <span className="text-slate-500">نمره: {r.gradeValue ?? '—'}</span>
             {hasGrade && <span className="font-bold text-amber-700">قابل حذف نیست</span>}
           </label>
         );
       })}
     </div>
   ));
 })()}
 </div>
 <div>
 <label className="mb-1 block font-bold text-slate-700">دلیل حذف (الزامی)</label>
 <textarea value={bulkDropReason} onChange={e => setBulkDropReason(e.target.value)} rows={2} className="w-full rounded-lg border border-slate-300 p-2" placeholder="مثلاً: حذف آموزشی پایان ترم با تأیید شورای آموزشی" />
 </div>
 </div>
 </Modal>

 <Modal
 open={!!termStatusModal}
 onClose={() => setTermStatusModal(null)}
 title="وضعیت نیمسال"
 size="md"
 footer={(
 <div className="ms-auto flex items-center gap-2">
 <button type="button" onClick={() => setTermStatusModal(null)} className="rounded-lg bg-slate-100 px-4 py-2 font-bold text-slate-700 transition-colors hover:bg-slate-200">انصراف</button>
 <button type="button" onClick={saveTermStatus} disabled={termStatusSaving} className="rounded-lg bg-indigo-700 px-5 py-2 font-bold text-white transition-colors hover:bg-indigo-800 disabled:bg-indigo-400">
 {termStatusSaving ? 'در حال ذخیره…' : <><span aria-hidden="true">{"💾"}</span>{" ذخیرهٔ وضعیت"}</>}
 </button>
 </div>
 )}
 >
 <div className="space-y-3 text-xs">
 <div>
 <label className="mb-1 block font-bold text-slate-700">نیمسال</label>
 {termStatusModal?.termCode ? (
 <p className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 font-mono text-slate-800">
 {termStatusModal.termTitle || termStatusModal.termCode}
 </p>
 ) : (
 <select value={termPickCode} onChange={e => setTermPickCode(e.target.value)} className="w-full rounded-lg border border-slate-300 bg-white p-2 font-mono">
 {(props.termChoices ?? []).map(t => (
 <option key={t.code} value={t.code}>{t.title}</option>
 ))}
 </select>
 )}
 </div>
 <div>
 <label className="mb-1 block font-bold text-slate-700">وضعیت</label>
 <select value={termStatusCode} onChange={e => setTermStatusCode(e.target.value)} className="w-full rounded-lg border border-slate-300 bg-white p-2">
 <option value="">— انتخاب کنید —</option>
 {(props.termStatusOptions ?? []).map(o => (
 <option key={o.code} value={o.code}>{o.title}</option>
 ))}
 </select>
 </div>
 <div>
 <label className="mb-1 block font-bold text-slate-700">دلیل (الزامی)</label>
 <textarea value={termStatusReason} onChange={e => setTermStatusReason(e.target.value)} rows={3} className="w-full rounded-lg border border-slate-300 p-2" placeholder="مثلاً: مرخصی تحصیلی با تأیید شورای آموزشی" />
 </div>
 <p className="rounded-lg border border-amber-200 bg-amber-50 p-2 text-2xs leading-5 text-amber-900">
 برای «مرخصی» باید دانشجو در آن نیمسال هیچ درس ثبت‌شده‌ای نداشته باشد؛ در غیر این صورت ابتدا دروس را حذف کنید.
 </p>
 </div>
 </Modal>

 </div>
 );
}