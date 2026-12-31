'use client';

import { useEffect, useMemo, useRef, useState, useTransition } from 'react';
import Button from '@/components/ui/Button';
import Modal from '@/components/ui/Modal';
import RequestArchiveTabs, { type RequestListView } from '@/components/RequestArchiveTabs';
import { THESIS_REQUEST_TERMINAL_STATUSES, splitActiveArchived } from '@/lib/request-status';
import { notify } from '@/lib/ui-feedback';
import SupervisionTeamModal, { type TeamMemberRow } from './SupervisionTeamModal';
import type { SupervisionMemberRole } from '@/lib/thesis/types';
import {
  COHORT_STATE_LABELS,
  coveragePercent,
  formatAcademicRangeFa,
  formatYearFa,
  sumCohort,
  type CohortState,
  type CohortStudent,
  type CohortSummary,
} from '@/lib/thesis/cohort-stats';
import { formatJalaliDate } from '@/lib/calendar';

type Quota = {
  id: number; academicYear: number; majorId: number; majorName: string | null;
  supervisorStaffId: number; supervisorName: string | null; proposedCapacity: number;
  approvedCapacity: number | null; reservedCount: number; confirmedCount: number;
  legacyConfirmedCount: number; remaining: number; used: number; status: string;
  isLegacy: boolean; reviewNote: string | null;
  /** تعدادِ پایان‌نامه‌هایی که این استاد واقعاً راهنمایی/همکاری می‌کند (مبنایِ حق‌الزحمه). */
  supervisedCount: number;
};
type RequestRow = {
  id: number; status: string; studentId: number; studentName: string; studentCode: string;
  majorName: string | null; supervisorName: string | null; titleFa: string | null;
  academicYear: number; createdAt: string | null;
};
type Board = {
  academicYear: number; currentAcademicYear: number; quotaYearBasis: 'ACADEMIC_YEAR' | 'STUDENT_ENTRY_YEAR'; role: string; defaultCapacity: number; requireApproval: boolean;
  departments: { id: number; name: string }[];
  majors: { id: number; name: string; majorCode: string | null; departmentId: number | null; departmentName: string; degreeLevelCode: string; isPostgraduate: boolean }[];
  professors: { id: number; name: string; departmentId: number | null; staffCode: string; academicRank: string }[];
  quotas: Quota[]; requests: RequestRow[];
  /** آمار جمعیتی دانشجویان: رشته × سال ورودی */
  cohorts: CohortSummary[];
};
type ActionResult<T = unknown> = { ok: true } & T | { ok: false; error: string };

const STATUS: Record<string, string> = {
  DRAFT: 'پیش‌نویس', PROPOSED: 'در انتظار تأیید', APPROVED: 'تأییدشده', REJECTED: 'ردشده', SUSPENDED: 'تعلیق',
  SUBMITTED: 'در انتظار استاد', SUPERVISOR_APPROVED: 'تأیید استاد', SUPERVISOR_REJECTED: 'رد استاد',
  CONFIRMED: 'قطعی‌شده', RETURNED: 'ارجاع‌شده برای اصلاح', CANCELLED: 'لغوشده', EXPIRED: 'منقضی', SUPERSEDED: 'جایگزین‌شده',
};

/** نشانهٔ «عملیات در جریان» — اگر صفحه وسط کار بازخوانی/ناوبری شود، در بار بعدی گزارش می‌شود. */
const INFLIGHT_KEY = 'thesis-quota-inflight';

/** تعدادِ سطر‌های جدولِ آمارِ جمعیتی در نمای «مختصر» (قبل از «نمایش همه»). */
const COHORT_PAGE_SIZE = 40;

/** کارتِ عددیِ خلاصه (آمار جمعیتی). */
function StatCard({ label, value, tone = 'slate' }: { label: string; value: number; tone?: 'slate' | 'emerald' | 'amber' | 'rose' }) {
  const toneCls =
    tone === 'emerald' ? 'text-emerald-700 bg-emerald-50'
    : tone === 'amber' ? 'text-amber-700 bg-amber-50'
    : tone === 'rose' ? 'text-rose-700 bg-rose-50'
    : 'text-slate-800 bg-slate-50';
  return (
    <div className="card p-3 text-center">
      <div className={`inline-block rounded px-2.5 py-1 text-lg font-extrabold tabular-nums ${toneCls}`}>
        {value.toLocaleString('fa-IR')}
      </div>
      <div className="text-xs text-slate-600 mt-1.5">{label}</div>
    </div>
  );
}

function markInflight(label: string) {
  try { sessionStorage.setItem(INFLIGHT_KEY, JSON.stringify({ label, at: Date.now(), url: location.href })); } catch { /* ignore */ }
}
function clearInflight() {
  try { sessionStorage.removeItem(INFLIGHT_KEY); } catch { /* ignore */ }
}
function reportClientError(where: string, err: unknown, extra?: Record<string, unknown>) {
  const e = err instanceof Error ? err : new Error(typeof err === 'string' ? err : String(err));
  console.error('[thesis-quotas]', where, e);
  try {
    void fetch('/api/client-error', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        where: `thesis-quotas:${where}`,
        url: typeof location !== 'undefined' ? location.href : '',
        message: e.message,
        stack: e.stack,
        ...extra,
      }),
    }).catch(() => {});
  } catch { /* ignore */ }
}

export default function ThesisQuotasClient({ initial, onPropose, onReview, onAdjustCapacity, onConfirmRequest, onRefresh, onLoadCohortStudents, onLoadSupervisionTeam, onSetSupervisionTeam }: {
  initial: Board;
  onPropose: (input: { majorId: number; supervisorStaffId: number; proposedCapacity: number; note?: string; academicYear?: number }) => Promise<ActionResult<{ quotaId: number }>>;
  onReview: (input: { quotaId: number; decision: 'APPROVE' | 'REJECT'; approvedCapacity?: number | null; note?: string }) => Promise<ActionResult<{ quotaId: number }>>;
  onAdjustCapacity: (input: { quotaId: number; approvedCapacity: number; note: string }) => Promise<ActionResult<{ quotaId: number }>>;
  onConfirmRequest: (input: { requestId: number; note?: string }) => Promise<ActionResult>;
  onRefresh: (input?: { academicYear?: number }) => Promise<ActionResult<{ board: Board }>>;
  onLoadCohortStudents: (input: { majorId: number; entryYear: number }) => Promise<ActionResult<{ students: CohortStudent[] }>>;
  onLoadSupervisionTeam: (input: { studentId: number }) => Promise<ActionResult<{ team: TeamMemberRow[]; remunerationRials: number }>>;
  onSetSupervisionTeam: (input: { studentId: number; items: { staffId: number; role: SupervisionMemberRole; contributionPercent: number }[] }) => Promise<ActionResult>;
}) {
  const [board, setBoard] = useState(initial);
  const [tab, setTab] = useState<'quotas' | 'rejected' | 'requests' | 'cohorts'>('quotas');
  const [requestView, setRequestView] = useState<RequestListView>('active');
  const [pending, start] = useTransition();
  const [selectedYear, setSelectedYear] = useState<number>(initial.academicYear);
  const [depFilter, setDepFilter] = useState<number | ''>('');
  const [majorFilter, setMajorFilter] = useState<number | ''>('');
  const [textFilter, setTextFilter] = useState('');
  const [postgradOnly, setPostgradOnly] = useState(true);
  const [majorId, setMajorId] = useState<number | ''>('');
  const [supervisorStaffId, setSupervisorStaffId] = useState<number | ''>('');
  const [capacity, setCapacity] = useState(String(initial.defaultCapacity));
  const [note, setNote] = useState('');

  const [reviewTarget, setReviewTarget] = useState<{ q: Quota; decision: 'APPROVE' | 'REJECT' } | null>(null);
  const [reviewCap, setReviewCap] = useState('');
  const [reviewNote, setReviewNote] = useState('');
  const [adjustTarget, setAdjustTarget] = useState<Quota | null>(null);
  const [adjustCap, setAdjustCap] = useState('');
  const [adjustNote, setAdjustNote] = useState('');
  const [confirmTarget, setConfirmTarget] = useState<RequestRow | null>(null);
  const [confirmNote, setConfirmNote] = useState('');
  /* ── تیمِ راهنمایی: راهنمای دوم و مشاوران + درصدِ مشارکت ── */
  const [teamTarget, setTeamTarget] = useState<RequestRow | null>(null);
  /* ── آمار جمعیتی دانشجویان (رشته × سال ورودی) ── */
  const [cohortYearFilter, setCohortYearFilter] = useState<number | ''>(() => {
    /* پیش‌فرض: تازه‌ترین سال ورودیِ موجود — همان چیزی که معمولاً پرسیده می‌شود. */
    const years = initial.cohorts.map((c) => c.entryYear);
    return years.length ? Math.max(...years) : '';
  });
  const [cohortShowAll, setCohortShowAll] = useState(false);
  const [cohortSelection, setCohortSelection] = useState<{ majorId: number; entryYear: number } | null>(null);
  const [cohortStudents, setCohortStudents] = useState<CohortStudent[] | null>(null);
  const [cohortError, setCohortError] = useState<string | null>(null);
  const mountedRef = useRef(false);

  const canPropose = ['ADMIN', 'DEP_HEAD'].includes(board.role);
  const canReview = ['ADMIN', 'VICE_EDU'].includes(board.role);
  const canConfirm = ['ADMIN', 'EDU_EXPERT', 'VICE_EDU'].includes(board.role);

  /* اگر صفحه وسط یک عملیات (تأیید/رد/اصلاح ظرفیت) بازخوانی یا ناوبری شود،
     علت «صفحهٔ سفید/بی‌نتیجه» همین است؛ بار بعد به سرور گزارش می‌دهیم. */
  useEffect(() => {
    if (mountedRef.current) return;
    mountedRef.current = true;
    try {
      const raw = sessionStorage.getItem(INFLIGHT_KEY);
      if (!raw) return;
      sessionStorage.removeItem(INFLIGHT_KEY);
      const data = JSON.parse(raw) as { at?: number; label?: string };
      if (typeof data.at === 'number' && Date.now() - data.at < 120_000) {
        reportClientError('interrupted', new Error('page reloaded/navigated during in-flight action'), data as Record<string, unknown>);
        notify('عملیات قبلی نیمه‌کاره ماند و صفحه بازخوانی شد؛ لطفاً دوباره تلاش کنید.', 'error');
      }
    } catch { /* ignore */ }
  }, []);

  const loadBoard = async (year = selectedYear) => {
    const res = await onRefresh({ academicYear: year });
    if (res.ok) setBoard(res.board); else notify(((res.error || 'عملیات انجام نشد.') + ((res as any).nextStep ? ' ' + (res as any).nextStep : '')), 'error');
  };

  const refresh = (year = selectedYear) => start(async () => {
    try {
      await loadBoard(year);
    } catch (e) {
      reportClientError('refresh', e);
      notify('خطا در بازخوانی کارتابل سهمیه.', 'error');
    }
  });

  const filteredMajors = useMemo(() => {
    return board.majors.filter((m) => {
      if (postgradOnly && !m.isPostgraduate) return false;
      if (depFilter && m.departmentId !== depFilter) return false;
      return true;
    });
  }, [board.majors, depFilter, postgradOnly]);

  const filteredQuotas = useMemo(() => {
    const majorById = new Map(board.majors.map((m) => [m.id, m]));
    const profById = new Map(board.professors.map((p) => [p.id, p]));
    const needle = textFilter.trim().toLowerCase();
    return board.quotas.filter((q) => {
      const m = majorById.get(q.majorId);
      if (depFilter && m?.departmentId !== depFilter) return false;
      if (postgradOnly && !m?.isPostgraduate) return false;
      if (majorFilter && q.majorId !== majorFilter) return false;
      if (needle) {
        const prof = profById.get(q.supervisorStaffId);
        const hay = `${q.supervisorName ?? ''} ${prof?.staffCode ?? ''} ${prof?.name ?? ''}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
  }, [board.quotas, board.majors, board.professors, depFilter, postgradOnly, majorFilter, textFilter]);

  /* سهمیه‌های ردشده از فهرست اصلی جدا می‌شوند تا کارتابل شلوغ نشود. */
  const activeQuotas = useMemo(() => filteredQuotas.filter((q) => q.status !== 'REJECTED'), [filteredQuotas]);
  const rejectedQuotas = useMemo(() => filteredQuotas.filter((q) => q.status === 'REJECTED'), [filteredQuotas]);

  const filteredRequests = useMemo(() => {
    const majorByName = new Map(board.majors.map((m) => [m.name, m]));
    return board.requests.filter((r) => {
      const m = r.majorName ? majorByName.get(r.majorName) : undefined;
      if (depFilter && m && m.departmentId !== depFilter) return false;
      if (depFilter && !m) return false;
      if (postgradOnly && m && !m.isPostgraduate) return false;
      if (postgradOnly && !m) return false;
      return true;
    });
  }, [board.requests, board.majors, depFilter, postgradOnly]);

  /* درخواست‌های ردشده/لغوشده/منقضی از فهرست فعال جدا می‌شوند. */
  const { active: activeRequests, archived: archivedRequests } = useMemo(
    () => splitActiveArchived(filteredRequests, (r) => r.status, THESIS_REQUEST_TERMINAL_STATUSES),
    [filteredRequests],
  );
  const visibleRequests = requestView === 'active' ? activeRequests : archivedRequests;

  /* ── آمار جمعیتی: رشته × سال ورودی ────────────────────────────────────────
     همهٔ فیلتر‌های بالای صفحه (گروه/رشته/سال و «فقط تحصیلات تکمیلی») روی این
     گزارش هم اثر می‌کنند؛ عددِ تب = جمعِ دانشجویانِ فعالِ ردیف‌های دیده‌شده. */
  const majorById = useMemo(() => new Map(board.majors.map((m) => [m.id, m])), [board.majors]);

  const cohortYears = useMemo(() => {
    const set = new Set<number>();
    for (const c of board.cohorts) set.add(c.entryYear);
    return Array.from(set).sort((a, b) => b - a);
  }, [board.cohorts]);

  const visibleCohorts = useMemo(() => {
    const rows = board.cohorts.filter((c) => {
      const m = majorById.get(c.majorId);
      if (!m) return false;
      if (depFilter && m.departmentId !== depFilter) return false;
      if (majorFilter && c.majorId !== majorFilter) return false;
      if (cohortYearFilter && c.entryYear !== cohortYearFilter) return false;
      /* «فقط تحصیلات تکمیلی» روی این گزارش هم اعمال می‌شود — رشته‌های
         کاردانی/کارشناسی نباید در آمارِ این تب دیده شوند. */
      if (postgradOnly && !m.isPostgraduate) return false;
      return true;
    });
    /* بزرگ‌ترین جمعیت‌ها اول — تا مهم‌ترین cohort جلوی چشم باشد. */
    return rows.sort((a, b) => b.activeCount - a.activeCount || b.entryYear - a.entryYear);
  }, [board.cohorts, majorById, depFilter, majorFilter, cohortYearFilter, postgradOnly]);

  const cohortTotals = useMemo(() => sumCohort(visibleCohorts), [visibleCohorts]);

  const shownCohorts = useMemo(
    () => (cohortShowAll ? visibleCohorts : visibleCohorts.slice(0, COHORT_PAGE_SIZE)),
    [visibleCohorts, cohortShowAll],
  );

  /* سه فهرستِ تفکیکیِ cohort انتخاب‌شده */
  const cohortBuckets = useMemo(() => {
    const buckets: Record<CohortState, CohortStudent[]> = { ASSIGNED: [], PENDING: [], NONE: [] };
    for (const s of cohortStudents ?? []) buckets[s.state].push(s);
    return buckets;
  }, [cohortStudents]);

  const filteredProfs = useMemo(() => {
    const mid = Number(majorId);
    const depId = board.majors.find((m) => m.id === mid)?.departmentId;
    const base = depId ? board.professors.filter((p) => p.departmentId === depId) : (depFilter ? board.professors.filter((p) => p.departmentId === depFilter) : board.professors);
    return base;
  }, [board.majors, board.professors, majorId, depFilter]);

  useEffect(() => {
    if (filteredMajors.length === 0) { if (majorId !== '') setMajorId(''); return; }
    if (!filteredMajors.some((m) => m.id === majorId)) setMajorId(filteredMajors[0].id);
  }, [filteredMajors, majorId]);

  useEffect(() => {
    if (filteredProfs.length === 0) { if (supervisorStaffId !== '') setSupervisorStaffId(''); return; }
    if (!filteredProfs.some((p) => p.id === supervisorStaffId)) setSupervisorStaffId(filteredProfs[0].id);
  }, [filteredProfs, supervisorStaffId]);

  const submitPropose = () => start(async () => {
    if (!majorId || !supervisorStaffId) return notify('رشته و استاد را انتخاب کنید.', 'error');
    const cap = Number(capacity);
    if (!Number.isFinite(cap) || cap < 0) return notify('ظرفیت نامعتبر است.', 'error');
    try {
      markInflight(`propose:${majorId}:${supervisorStaffId}`);
      const res = await onPropose({ majorId: Number(majorId), supervisorStaffId: Number(supervisorStaffId), proposedCapacity: cap, note: note || undefined, academicYear: selectedYear });
      clearInflight();
      if (!res.ok) return notify(((res.error || 'عملیات انجام نشد.') + ((res as any).nextStep ? ' ' + (res as any).nextStep : '')), 'error');
      notify('سهمیه ثبت شد.', 'success');
      setNote('');
      await loadBoard();
    } catch (e) {
      clearInflight();
      reportClientError('propose', e);
      notify('خطای غیرمنتظره در ثبت سهمیه؛ صفحه را بازخوانی کنید.', 'error');
    }
  });

  const openReview = (q: Quota, decision: 'APPROVE' | 'REJECT') => {
    setReviewTarget({ q, decision });
    setReviewCap(String(q.proposedCapacity));
    setReviewNote('');
  };

  const submitReview = () => start(async () => {
    const t = reviewTarget;
    if (!t) return;
    let approvedCapacity: number | null = null;
    if (t.decision === 'APPROVE') {
      const cap = Number(reviewCap);
      if (!Number.isFinite(cap) || cap < 0) return notify('ظرفیت تأییدشده نامعتبر است.', 'error');
      approvedCapacity = Math.trunc(cap);
    }
    try {
      markInflight(`review:${t.decision}:${t.q.id}`);
      const res = await onReview({ quotaId: t.q.id, decision: t.decision, approvedCapacity, note: reviewNote.trim() || undefined });
      clearInflight();
      if (!res.ok) return notify(((res.error || 'عملیات انجام نشد.') + ((res as any).nextStep ? ' ' + (res as any).nextStep : '')), 'error');
      setReviewTarget(null);
      notify(t.decision === 'APPROVE' ? 'سهمیه تأیید شد.' : 'سهمیه رد شد.', 'success');
      await loadBoard();
    } catch (e) {
      clearInflight();
      reportClientError('review', e, { quotaId: t.q.id, decision: t.decision });
      notify('خطای غیرمنتظره در بررسی سهمیه؛ صفحه را بازخوانی کنید.', 'error');
    }
  });

  const openAdjust = (q: Quota) => {
    setAdjustTarget(q);
    setAdjustCap(String(q.approvedCapacity ?? q.proposedCapacity));
    setAdjustNote('');
  };

  const submitAdjust = () => start(async () => {
    const q = adjustTarget;
    if (!q) return;
    const nextCap = Number(adjustCap);
    if (!Number.isFinite(nextCap) || nextCap < 0) return notify('ظرفیت نامعتبر است.', 'error');
    if (!adjustNote.trim()) return notify('ثبت یادداشت تغییر ظرفیت الزامی است.', 'error');
    try {
      markInflight(`adjust:${q.id}`);
      const res = await onAdjustCapacity({ quotaId: q.id, approvedCapacity: Math.trunc(nextCap), note: adjustNote.trim() });
      clearInflight();
      if (!res.ok) return notify(((res.error || 'عملیات انجام نشد.') + ((res as any).nextStep ? ' ' + (res as any).nextStep : '')), 'error');
      setAdjustTarget(null);
      notify('ظرفیت سهمیه اصلاح شد.', 'success');
      await loadBoard();
    } catch (e) {
      clearInflight();
      reportClientError('adjust', e, { quotaId: q.id });
      notify('خطای غیرمنتظره در اصلاح ظرفیت؛ صفحه را بازخوانی کنید.', 'error');
    }
  });

  const openConfirm = (r: RequestRow) => {
    setConfirmTarget(r);
    setConfirmNote('');
  };

  const submitConfirm = () => start(async () => {
    const r = confirmTarget;
    if (!r) return;
    try {
      markInflight(`confirm:${r.id}`);
      const res = await onConfirmRequest({ requestId: r.id, note: confirmNote.trim() || undefined });
      clearInflight();
      if (!res.ok) return notify(((res.error || 'عملیات انجام نشد.') + ((res as any).nextStep ? ' ' + (res as any).nextStep : '')), 'error');
      setConfirmTarget(null);
      notify('درخواست نهایی شد.', 'success');
      await loadBoard();
    } catch (e) {
      clearInflight();
      reportClientError('confirm', e, { requestId: r.id });
      notify('خطای غیرمنتظره در نهایی‌سازی درخواست؛ صفحه را بازخوانی کنید.', 'error');
    }
  });

  const fmtDate = (v: string | null) => v ? formatJalaliDate(v) : '—';

  /** بارگذاری فهرست دانشجویانِ یک cohort (رشته × سال ورودی) برای فهرست‌های تفکیکی. */
  const openCohort = (c: { majorId: number; entryYear: number }) => {
    setCohortSelection({ majorId: c.majorId, entryYear: c.entryYear });
    setCohortStudents(null);
    setCohortError(null);
    start(async () => {
      try {
        const res = await onLoadCohortStudents({ majorId: c.majorId, entryYear: c.entryYear });
        if (!res.ok) { setCohortError(res.error); return; }
        setCohortStudents(res.students);
      } catch (e) {
        reportClientError('cohort', e);
        setCohortError('خطا در بازخوانی فهرست دانشجویان.');
      }
    });
  };

  const renderQuotaTable = (rows: Quota[], emptyText: string) => (
    <div className="card p-0 overflow-x-auto">
      <table className="w-full text-sm">
        <caption className="sr-only">سهمیه‌های راهنمایی پایان‌نامه</caption>
        <thead className="bg-slate-50 text-slate-600">
          <tr>
            <th scope="col" className="p-3 text-right">استاد</th><th scope="col" className="p-3 text-right">رشته</th>
            <th scope="col" className="p-3 whitespace-nowrap" title={board.quotaYearBasis === 'STUDENT_ENTRY_YEAR' ? 'سال ورودیِ دانشجویان — یک شناسهٔ دوره است، نه مبلغ' : 'سال تحصیلیِ سهمیه'}>
              {board.quotaYearBasis === 'STUDENT_ENTRY_YEAR' ? 'سال ورودی' : 'سال تحصیلی'}
            </th>
            <th scope="col" className="p-3">پیشنهادی</th><th scope="col" className="p-3">تأییدشده</th>
            <th scope="col" className="p-3">مصرف</th><th scope="col" className="p-3">باقی‌مانده</th>
            <th scope="col" className="p-3 whitespace-nowrap" title="تعدادِ پایان‌نامه‌هایی که این استاد در نقشِ راهنما/راهنمای دوم/مشاور دارد — مبنایِ محاسبهٔ حق‌الزحمه">راهنمایی‌شده</th>
            <th scope="col" className="p-3">وضعیت</th><th scope="col" className="p-3">عملیات</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((q) => (
            <tr key={q.id} className="border-t">
              <th scope="row" className="p-3 text-right font-normal">{q.supervisorName ?? '—'}{q.isLegacy && <span className="mr-2 text-xs text-amber-600">(قدیمی)</span>}</th>
              <td className="p-3">{q.majorName ?? '—'}</td>
              <td className="p-3 text-center">
                {/* سال = شناسه؛ بدون جداکنندهٔ هزارگان (۱٬۴۰۵ ≠ ۱۴۰۵) و با ظاهرِ متمایز از ستون‌های مبلغ */}
                <span className="inline-block rounded bg-slate-100 px-2 py-0.5 text-xs font-extrabold tracking-wide text-slate-800">
                  {board.quotaYearBasis === 'STUDENT_ENTRY_YEAR' ? formatYearFa(q.academicYear) : formatAcademicRangeFa(q.academicYear)}
                </span>
              </td>
              <td className="p-3 text-center">{q.proposedCapacity.toLocaleString('fa-IR')}</td>
              <td className="p-3 text-center">{q.approvedCapacity?.toLocaleString('fa-IR') ?? '—'}</td>
              <td className="p-3 text-center">{q.used.toLocaleString('fa-IR')}</td>
              <td className="p-3 text-center">{q.approvedCapacity === null ? '—' : q.remaining.toLocaleString('fa-IR')}</td>
              <td className="p-3 text-center">
                <span className="inline-block rounded bg-indigo-50 px-2 py-0.5 text-xs font-extrabold tabular-nums text-indigo-800">
                  {q.supervisedCount.toLocaleString('fa-IR')}
                </span>
              </td>
              <td className="p-3 text-center"><span className="px-2 py-1 rounded bg-slate-100 text-xs">{STATUS[q.status] ?? q.status}</span></td>
              <td className="p-3 text-center">
                <div className="flex gap-2 justify-center flex-wrap">
                  {canReview && q.status === 'PROPOSED' && (
                    <>
                      <Button size="sm" onClick={() => openReview(q, 'APPROVE')} disabled={pending}>تأیید</Button>
                      <Button size="sm" variant="danger" onClick={() => openReview(q, 'REJECT')} disabled={pending}>رد</Button>
                    </>
                  )}
                  {canReview && q.status === 'APPROVED' && (
                    <Button size="sm" variant="secondary" onClick={() => openAdjust(q)} disabled={pending}>اصلاح ظرفیت</Button>
                  )}
                </div>
              </td>
            </tr>
          ))}
          {rows.length === 0 && <tr><td colSpan={10} className="p-6 text-center text-slate-500">{emptyText}</td></tr>}
        </tbody>
      </table>
    </div>
  );

  return (
    <div className="space-y-4">
                  <div className="flex flex-wrap gap-2 items-center">
        <Button variant={tab === 'quotas' ? 'primary' : 'secondary'} onClick={() => setTab('quotas')}>ظرفیت‌ها ({activeQuotas.length})</Button>
        <Button variant={tab === 'rejected' ? 'primary' : 'secondary'} onClick={() => setTab('rejected')}>ردشده‌ها ({rejectedQuotas.length})</Button>
        <Button variant={tab === 'requests' ? 'primary' : 'secondary'} onClick={() => setTab('requests')}>درخواست‌ها ({activeRequests.length})</Button>
        <Button variant={tab === 'cohorts' ? 'primary' : 'secondary'} onClick={() => setTab('cohorts')}>آمار دانشجویان ({cohortTotals.activeCount.toLocaleString('fa-IR')})</Button>
        <label className="flex items-center gap-2 text-sm mr-auto">
          <span className="text-slate-600">{board.quotaYearBasis === 'STUDENT_ENTRY_YEAR' ? 'سال ورودی:' : 'سال تحصیلی:'}</span>
          <select className="input !py-1 !px-2 w-32" value={selectedYear} onChange={(e) => { const y = Number(e.target.value); setSelectedYear(y); refresh(y); }}>
            {Array.from({ length: 6 }, (_, i) => board.currentAcademicYear - 2 + i).map((y) => (
              <option key={y} value={y}>{`${y}-${y + 1}`}</option>
            ))}
          </select>
        </label>
        <span className="text-xs text-slate-500">نمایش: {board.quotaYearBasis === 'STUDENT_ENTRY_YEAR' ? 'سال ورودی' : 'سال تحصیلی'} {formatYearFa(board.academicYear)}</span>
        <Button variant="secondary" onClick={() => refresh()} disabled={pending}>بازخوانی</Button>
      </div>

      <div className="card p-3 flex flex-wrap gap-4 items-center text-sm">
        <label className="flex items-center gap-2">
          <span className="text-slate-600">گروه آموزشی:</span>
          <select className="input !py-1 !px-2 min-w-44" value={depFilter} onChange={(e) => setDepFilter(Number(e.target.value) || '')}>
            <option value="">همه گروه‌ها</option>
            {board.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-2">
          <span className="text-slate-600">رشته:</span>
          <select className="input !py-1 !px-2 min-w-52" value={majorFilter} onChange={(e) => setMajorFilter(Number(e.target.value) || '')}>
            <option value="">همه رشته‌ها</option>
            {filteredMajors.map((m) => <option key={m.id} value={m.id}>{m.name}{m.majorCode ? ` (${m.majorCode})` : ''}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-2">
          <span className="text-slate-600">نام/کد استاد:</span>
          <input className="input !py-1 !px-2 w-48" value={textFilter} onChange={(e) => setTextFilter(e.target.value)} placeholder="مثلاً ساسان یا ۱۰۲۳" />
        </label>
        <label className="flex items-center gap-2 cursor-pointer select-none">
          <input type="checkbox" checked={postgradOnly} onChange={(e) => setPostgradOnly(e.target.checked)} />
          <span>فقط رشته‌های تحصیلات تکمیلی (ارشد/دکتری)</span>
        </label>
      </div>

      {tab === 'quotas' && (
        <>
          {canPropose && (
            <div className="card p-4 space-y-3">
              <div className="font-bold text-sm">ثبت/به‌روزرسانی پیشنهاد سهمیه</div>
              <div className="grid md:grid-cols-4 gap-3">
                <label className="text-sm space-y-1">
                  <div className="text-slate-600">رشته</div>
                  <select className="input w-full" value={majorId} onChange={(e) => {
                    const next = Number(e.target.value) || '';
                    setMajorId(next);
                    const depId = board.majors.find((m) => m.id === next)?.departmentId;
                    const base = depId ? board.professors.filter((p) => p.departmentId === depId) : (depFilter ? board.professors.filter((p) => p.departmentId === depFilter) : board.professors);
                    if (!base.some((p) => p.id === supervisorStaffId)) setSupervisorStaffId(base[0]?.id ?? '');
                  }}>
                    <option value="">{filteredMajors.length ? 'انتخاب...' : 'رشته‌ای با این فیلتر یافت نشد'}</option>
                    {filteredMajors.map((m) => <option key={m.id} value={m.id}>{m.name}{m.majorCode ? ` (${m.majorCode})` : ''}{m.departmentName ? ` — ${m.departmentName}` : ''}</option>)}
                  </select>
                </label>
                <label className="text-sm space-y-1">
                  <div className="text-slate-600">استاد</div>
                  <select className="input w-full" value={supervisorStaffId} onChange={(e) => setSupervisorStaffId(Number(e.target.value) || '')}>
                    <option value="">{filteredProfs.length ? 'انتخاب...' : 'استاد فعالی در این گروه یافت نشد'}</option>
                    {filteredProfs.map((p) => {
                      const meta = [p.staffCode, p.academicRank].filter(Boolean).join(' • ');
                      return <option key={p.id} value={p.id}>{p.name}{meta ? ` — ${meta}` : ''}</option>;
                    })}
                  </select>
                </label>
                <label className="text-sm space-y-1">
                  <div className="text-slate-600">ظرفیت پیشنهادی</div>
                  <input className="input w-full" type="number" min={0} value={capacity} onChange={(e) => setCapacity(e.target.value)} />
                </label>
                <label className="text-sm space-y-1">
                  <div className="text-slate-600">یادداشت</div>
                  <input className="input w-full" value={note} onChange={(e) => setNote(e.target.value)} placeholder="اختیاری" />
                </label>
              </div>
              <div className="text-xs text-slate-500">
                {board.requireApproval ? 'پس از ثبت، سهمیه برای تأیید معاون آموزش ارسال می‌شود.' : 'سهمیه بلافاصله تأییدشده ثبت می‌شود.'}
              </div>
              <Button onClick={submitPropose} disabled={pending}>ثبت پیشنهاد</Button>
            </div>
          )}

          {renderQuotaTable(activeQuotas, 'سهمیه‌ای با این فیلتر یافت نشد.')}
        </>
      )}

      {tab === 'rejected' && (
        <>
          <div className="text-xs text-slate-500">
            سهمیه‌های ردشده از فهرست اصلی جدا شده‌اند و فقط برای پیگیری در این بخش نگهداری می‌شوند.
          </div>
          {renderQuotaTable(rejectedQuotas, 'سهمیهٔ ردشده‌ای با این فیلتر یافت نشد.')}
        </>
      )}

      {tab === 'requests' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <RequestArchiveTabs
              view={requestView}
              activeCount={activeRequests.length}
              archivedCount={archivedRequests.length}
              onChange={setRequestView}
              activeLabel="درخواست‌های فعال"
              archivedLabel="ردشده / لغوشده"
            />
            <span className="text-xs text-slate-500">
              {requestView === 'active'
                ? 'درخواست‌های در جریان رسیدگی.'
                : 'درخواست‌های پایانی‌یافته (رد استاد، لغو، انقضا یا جایگزینی) — فقط برای پیگیری.'}
            </span>
          </div>
          <div className="card p-0 overflow-x-auto">
            <table className="w-full text-sm">
              <caption className="sr-only">فهرست درخواست‌های پایان‌نامه</caption>
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th scope="col" className="p-3 text-right">دانشجو</th><th scope="col" className="p-3 text-right">استاد</th>
                  <th scope="col" className="p-3 text-right">عنوان</th><th scope="col" className="p-3">وضعیت</th>
                  <th scope="col" className="p-3">تاریخ</th><th scope="col" className="p-3">عملیات</th>
                </tr>
              </thead>
              <tbody>
                {visibleRequests.map((r) => (
                  <tr key={r.id} className="border-t">
                    <th scope="row" className="p-3 text-right font-normal">
                      <div className="font-medium">{r.studentName}</div>
                      <div className="text-xs text-slate-500">{r.studentCode} {r.majorName ? `• ${r.majorName}` : ''}</div>
                    </th>
                    <td className="p-3">{r.supervisorName ?? '—'}</td>
                    <td className="p-3">{r.titleFa ?? '—'}</td>
                    <td className="p-3 text-center"><span className="px-2 py-1 rounded bg-slate-100 text-xs">{STATUS[r.status] ?? r.status}</span></td>
                    <td className="p-3 text-center">{fmtDate(r.createdAt)}</td>
                    <td className="p-3 text-center">
                      <div className="flex flex-wrap items-center justify-center gap-1.5">
                        {requestView === 'active' && canConfirm && (r.status === 'SUPERVISOR_APPROVED' || r.status === 'SUBMITTED') && (
                          <Button size="sm" onClick={() => openConfirm(r)} disabled={pending}>نهایی‌سازی</Button>
                        )}
                        {r.status === 'CONFIRMED' && canConfirm && (
                          <Button size="sm" variant="secondary" onClick={() => setTeamTarget(r)} disabled={pending}>
                            تیم راهنمایی
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
                {visibleRequests.length === 0 && (
                  <tr><td colSpan={6} className="p-6 text-center text-slate-500">
                    {requestView === 'active' ? 'درخواست فعالی با این فیلتر یافت نشد.' : 'درخواست ردشده/لغوشده‌ای با این فیلتر یافت نشد.'}
                  </td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'cohorts' && (
        <div className="space-y-3">
          <div className="card p-3 flex flex-wrap items-center gap-3 text-sm">
            <span className="font-bold">آمار جمعیتی دانشجویان (رشته × سال ورودی)</span>
            <label className="flex items-center gap-2">
              <span className="text-slate-600">سال ورودی:</span>
              <select className="input !py-1 !px-2 w-32" value={cohortYearFilter} onChange={(e) => {
                const y = Number(e.target.value) || '';
                setCohortYearFilter(y);
                setCohortShowAll(false);
              }}>
                <option value="">همه سال‌ها</option>
                {cohortYears.map((y) => <option key={y} value={y}>{formatYearFa(y)}</option>)}
              </select>
            </label>
            <span className="text-xs text-slate-500">
              فیلترِ گروه و رشتهٔ بالای صفحه روی این گزارش هم اثر دارد. «فعال» یعنی دانشجوی در حال تحصیل.
            </span>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            <StatCard label="دانشجوی فعال" value={cohortTotals.activeCount} />
            <StatCard label="درخواست راهنمایی داده" value={cohortTotals.requestedCount} />
            <StatCard label="استاد راهنما تعیین شده" value={cohortTotals.assignedCount} tone="emerald" />
            <StatCard label="در انتظار تأیید" value={cohortTotals.pendingCount} tone="amber" />
            <StatCard label="بدون اقدام" value={cohortTotals.noActionCount} tone="rose" />
          </div>

          <div className="card p-0 overflow-x-auto">
            <table className="w-full text-sm">
              <caption className="sr-only">پوشش سهمیه به تفکیک رشته و ورودی</caption>
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th scope="col" className="p-3 text-right">رشته</th>
                  <th scope="col" className="p-3 whitespace-nowrap">سال ورودی</th>
                  <th scope="col" className="p-3">فعال</th>
                  <th scope="col" className="p-3">درخواست داده</th>
                  <th scope="col" className="p-3">استاد تعیین شده</th>
                  <th scope="col" className="p-3">در انتظار</th>
                  <th scope="col" className="p-3">بدون اقدام</th>
                  <th scope="col" className="p-3">پوشش</th>
                  <th scope="col" className="p-3">فهرست</th>
                </tr>
              </thead>
              <tbody>
                {shownCohorts.map((c) => {
                  const m = majorById.get(c.majorId);
                  const selected = cohortSelection?.majorId === c.majorId && cohortSelection?.entryYear === c.entryYear;
                  const pct = coveragePercent(c);
                  return (
                    <tr key={`${c.majorId}-${c.entryYear}`} className={`border-t ${selected ? 'bg-emerald-50/70' : ''}`}>
                      <th scope="row" className="p-3 text-right font-normal">
                        <div className="font-medium">{m?.name ?? '—'}</div>
                        {m?.majorCode ? <div className="text-xs text-slate-500">کد رشته: {m.majorCode}</div> : null}
                      </th>
                      <td className="p-3 text-center">
                        <span className="inline-block rounded bg-slate-100 px-2 py-0.5 text-xs font-extrabold tracking-wide text-slate-800">
                          {formatYearFa(c.entryYear)}
                        </span>
                      </td>
                      <td className="p-3 text-center font-extrabold tabular-nums">{c.activeCount.toLocaleString('fa-IR')}</td>
                      <td className="p-3 text-center tabular-nums">{c.requestedCount.toLocaleString('fa-IR')}</td>
                      <td className="p-3 text-center font-bold tabular-nums text-emerald-700">{c.assignedCount.toLocaleString('fa-IR')}</td>
                      <td className="p-3 text-center tabular-nums text-amber-700">{c.pendingCount.toLocaleString('fa-IR')}</td>
                      <td className="p-3 text-center tabular-nums text-rose-700">{c.noActionCount.toLocaleString('fa-IR')}</td>
                      <td className="p-3 text-center">
                        <div className="flex items-center gap-2 justify-center">
                          <div className="w-14 h-1.5 rounded bg-slate-200 overflow-hidden">
                            <div className="h-full bg-emerald-500" style={{ width: `${pct}%` }} />
                          </div>
                          <span className="text-xs tabular-nums text-slate-600">{pct.toLocaleString('fa-IR')}٪</span>
                        </div>
                      </td>
                      <td className="p-3 text-center">
                        <Button size="sm" variant="secondary" onClick={() => openCohort(c)} disabled={pending}>
                          {selected && cohortStudents ? 'نمایش داده شد' : 'مشاهدهٔ فهرست'}
                        </Button>
                      </td>
                    </tr>
                  );
                })}
                {visibleCohorts.length === 0 && (
                  <tr><td colSpan={9} className="p-6 text-center text-slate-500">با این فیلتر، رشته/سال ورودی‌ای یافت نشد.</td></tr>
                )}
              </tbody>
            </table>
          </div>

          {visibleCohorts.length > shownCohorts.length && (
            <div className="text-center">
              <Button variant="secondary" size="sm" onClick={() => setCohortShowAll(true)}>
                نمایش همهٔ {visibleCohorts.length.toLocaleString('fa-IR')} رشته/سال ورودی
              </Button>
            </div>
          )}
          {cohortShowAll && visibleCohorts.length > COHORT_PAGE_SIZE && (
            <div className="text-center">
              <Button variant="secondary" size="sm" onClick={() => setCohortShowAll(false)}>
                نمایش مختصر
              </Button>
            </div>
          )}

          <div className="card p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-bold text-sm">
                فهرست تفکیکی دانشجویان
                {cohortSelection ? (
                  <span className="font-normal text-slate-600">
                    {' '}— {majorById.get(cohortSelection.majorId)?.name ?? '—'} • سال ورودی {formatYearFa(cohortSelection.entryYear)}
                  </span>
                ) : null}
              </div>
              {cohortSelection && cohortStudents ? (
                <span className="text-xs text-slate-500">مجموع {cohortStudents.length.toLocaleString('fa-IR')} دانشجو</span>
              ) : null}
            </div>

            {cohortError && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm font-bold text-rose-800">{cohortError}</div>
            )}
            {!cohortSelection && !cohortError && (
              <div className="text-sm text-slate-500">
                برای دیدن فهرست تفکیکی، در سطرِ رشته/سالِ موردنظر «مشاهدهٔ فهرست» را بزنید.
              </div>
            )}
            {cohortSelection && !cohortStudents && !cohortError && (
              <div className="text-sm text-slate-500">در حال بازخوانی فهرست دانشجویان…</div>
            )}

            {cohortStudents && (
              <div className="grid md:grid-cols-3 gap-3">
                {(['ASSIGNED', 'PENDING', 'NONE'] as CohortState[]).map((state) => (
                  <div key={state} className="rounded-lg border border-slate-200 overflow-hidden flex flex-col">
                    <div className={`px-3 py-2 text-xs font-extrabold flex items-center justify-between ${
                      state === 'ASSIGNED' ? 'bg-emerald-50 text-emerald-800'
                      : state === 'PENDING' ? 'bg-amber-50 text-amber-800'
                      : 'bg-rose-50 text-rose-800'
                    }`}>
                      <span>{COHORT_STATE_LABELS[state]}</span>
                      <span className="tabular-nums">{cohortBuckets[state].length.toLocaleString('fa-IR')}</span>
                    </div>
                    <ul className="max-h-72 overflow-y-auto divide-y divide-slate-100 text-xs flex-1">
                      {cohortBuckets[state].map((s) => (
                        <li key={s.studentId} className="px-3 py-2 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-bold text-slate-800 truncate">{s.studentName || '—'}</div>
                            <div className="text-slate-500 truncate">
                              {s.studentCode}
                              {s.supervisorName ? ` • ${s.supervisorName}` : ''}
                            </div>
                          </div>
                          {s.requestStatus && (
                            <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-3xs text-slate-600">
                              {STATUS[s.requestStatus] ?? s.requestStatus}
                            </span>
                          )}
                        </li>
                      ))}
                      {cohortBuckets[state].length === 0 && (
                        <li className="px-3 py-4 text-center text-slate-400">موردی نیست</li>
                      )}
                    </ul>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      <Modal
        open={!!reviewTarget}
        onClose={() => { if (!pending) setReviewTarget(null); }}
        title={reviewTarget ? `${reviewTarget.decision === 'APPROVE' ? 'تأیید' : 'رد'} سهمیه` : ''}
        size="sm"
        footer={
          <>
            <Button type="button" variant="secondary" full onClick={() => setReviewTarget(null)} disabled={pending}>انصراف</Button>
            <Button type="button" variant={reviewTarget?.decision === 'REJECT' ? 'danger' : 'primary'} full onClick={submitReview} disabled={pending}>
              {reviewTarget?.decision === 'APPROVE' ? 'تأیید سهمیه' : 'رد سهمیه'}
            </Button>
          </>
        }
      >
        {reviewTarget && (
          <div className="space-y-3 text-sm">
            <p className="text-xs leading-6 text-slate-600">
              {reviewTarget.q.supervisorName ?? '—'} — {reviewTarget.q.majorName ?? '—'} (سال {formatYearFa(reviewTarget.q.academicYear)})
            </p>
            {reviewTarget.decision === 'APPROVE' ? (
              <label className="block space-y-1">
                <span className="text-xs text-slate-600">ظرفیت تأییدشده</span>
                <input className="input w-full" type="number" min={0} value={reviewCap} onChange={(e) => setReviewCap(e.target.value)} />
              </label>
            ) : (
              <p className="rounded-lg border border-rose-200 bg-rose-50 p-2 text-xs font-bold text-rose-800">
                این سهمیه رد می‌شود و قابل استفاده نخواهد بود.
              </p>
            )}
            <label className="block space-y-1">
              <span className="text-xs text-slate-600">یادداشت (اختیاری)</span>
              <input className="input w-full" value={reviewNote} onChange={(e) => setReviewNote(e.target.value)} placeholder="برای ثبت در سابقه" />
            </label>
          </div>
        )}
      </Modal>

      <Modal
        open={!!adjustTarget}
        onClose={() => { if (!pending) setAdjustTarget(null); }}
        title="اصلاح ظرفیت سهمیه"
        size="sm"
        footer={
          <>
            <Button type="button" variant="secondary" full onClick={() => setAdjustTarget(null)} disabled={pending}>انصراف</Button>
            <Button type="button" variant="primary" full onClick={submitAdjust} disabled={pending}>ثبت اصلاح ظرفیت</Button>
          </>
        }
      >
        {adjustTarget && (
          <div className="space-y-3 text-sm">
            <p className="text-xs leading-6 text-slate-600">
              {adjustTarget.supervisorName ?? '—'} — {adjustTarget.majorName ?? '—'}
            </p>
            <p className="text-xs text-slate-500">
              ظرفیت فعلی: {adjustTarget.approvedCapacity?.toLocaleString('fa-IR') ?? '—'} • مصرف‌شده: {adjustTarget.used.toLocaleString('fa-IR')}
            </p>
            <label className="block space-y-1">
              <span className="text-xs text-slate-600">ظرفیت جدید</span>
              <input className="input w-full" type="number" min={0} value={adjustCap} onChange={(e) => setAdjustCap(e.target.value)} />
            </label>
            <label className="block space-y-1">
              <span className="text-xs text-slate-600">علت تغییر (الزامی)</span>
              <input className="input w-full" value={adjustNote} onChange={(e) => setAdjustNote(e.target.value)} placeholder="در سابقهٔ سهمیه ثبت می‌شود" />
            </label>
          </div>
        )}
      </Modal>

      <Modal
        open={!!confirmTarget}
        onClose={() => { if (!pending) setConfirmTarget(null); }}
        title="نهایی‌سازی درخواست راهنمایی"
        size="sm"
        footer={
          <>
            <Button type="button" variant="secondary" full onClick={() => setConfirmTarget(null)} disabled={pending}>انصراف</Button>
            <Button type="button" variant="primary" full onClick={submitConfirm} disabled={pending}>نهایی‌سازی</Button>
          </>
        }
      >
        {confirmTarget && (
          <div className="space-y-3 text-sm">
            <p className="text-xs leading-6 text-slate-600">
              {confirmTarget.studentName} برای راهنمایی {confirmTarget.supervisorName ?? '—'}
              {confirmTarget.titleFa ? ` — «${confirmTarget.titleFa}»` : ''}
            </p>
            <label className="block space-y-1">
              <span className="text-xs text-slate-600">یادداشت (اختیاری)</span>
              <input className="input w-full" value={confirmNote} onChange={(e) => setConfirmNote(e.target.value)} />
            </label>
          </div>
        )}
      </Modal>

      <SupervisionTeamModal
        open={!!teamTarget}
        onClose={() => setTeamTarget(null)}
        studentId={teamTarget?.studentId ?? null}
        studentName={teamTarget?.studentName ?? ''}
        studentCode={teamTarget?.studentCode ?? ''}
        titleFa={teamTarget?.titleFa ?? null}
        professors={board.professors}
        onLoadTeam={onLoadSupervisionTeam}
        onSetTeam={onSetSupervisionTeam}
      />
    </div>
  );
}
