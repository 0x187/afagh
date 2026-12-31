'use client';

/**
 * مودالِ «تیمِ راهنمایی» — راهنمای اول، راهنمای دوم و مشاوران + درصدِ مشارکت.
 *
 * چرا این مودال لازم است:
 *  • در عمل پایان‌نامه‌ها **راهنمای دوم** و **مشاور** دارند و این‌ها باید
 *    در پروندهٔ دانشجو ثبت شوند تا روی **کارنامه** چاپ شوند.
 *  • **حق‌الزحمهٔ استاد راهنما** بر پایهٔ همین درصدهای مشارکت تقسیم می‌شود،
 *    پس مجموعِ درصدها باید دقیقاً ۱۰۰ باشد (وگرنه سهم‌ها مبهم می‌شود).
 *  • پیش‌نمایشِ تقسیمِ مبلغ، همان چیزی است که در فیش حقوقی می‌نشیند؛
 *    پس کاربر پیش از ثبت، آن را می‌بیند.
 */
import { useEffect, useMemo, useState, useTransition } from 'react';
import Button from '@/components/ui/Button';
import Modal from '@/components/ui/Modal';
import { faNum } from '@/lib/report-format';
import {
  TEAM_ROLE_SHORT_LABELS,
  computeRemunerationShares,
  sumContributions,
  type TeamMember,
} from '@/lib/thesis/supervision-team';
import {
  SUPERVISION_MEMBER_ROLE_LABELS,
  SUPERVISION_MEMBER_ROLES,
  type SupervisionMemberRole,
} from '@/lib/thesis/types';

export type TeamSlot = {
  role: SupervisionMemberRole;
  staffId: number | null;
  percent: number;
};

export type TeamMemberRow = {
  staffId: number;
  role: SupervisionMemberRole;
  contributionPercent: number;
  name: string | null;
};

export type ProfessorOption = {
  id: number;
  name: string;
  staffCode: string;
  academicRank: string;
};

/** پیش‌فرضِ درصدها: تقسیم مساویِ ۱۰۰ بین اعضای انتخاب‌شده. */
function evenSplit(count: number): number[] {
  if (count <= 0) return [];
  const base = Math.floor((100 / count) * 100) / 100;
  const out = new Array(count).fill(base);
  const rest = Math.round((100 - base * count) * 100) / 100;
  out[0] = Math.round((out[0] + rest) * 100) / 100;
  return out;
}

/** ریال → نمایشِ فارسی با جداکنندهٔ هزارگان. */
function rials(n: number): string {
  return faNum(Math.round(Number(n || 0)).toLocaleString('en-US')) + ' ریال';
}

export default function SupervisionTeamModal({
  open,
  onClose,
  studentId,
  studentName,
  studentCode,
  titleFa,
  professors,
  onLoadTeam,
  onSetTeam,
}: {
  open: boolean;
  onClose: () => void;
  studentId: number | null;
  studentName: string;
  studentCode: string;
  titleFa?: string | null;
  professors: ProfessorOption[];
  onLoadTeam: (
    input: { studentId: number },
  ) => Promise<
    | { ok: true; team: TeamMemberRow[]; remunerationRials: number }
    | { ok: false; error: string }
  >;
  onSetTeam: (
    input: { studentId: number; items: { staffId: number; role: SupervisionMemberRole; contributionPercent: number }[] },
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
}) {
  const [pending, start] = useTransition();
  const [slots, setSlots] = useState<TeamSlot[]>([]);
  const [remunerationRials, setRemunerationRials] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const emptySlots = (): TeamSlot[] =>
    SUPERVISION_MEMBER_ROLES.map((role) => ({ role, staffId: null, percent: 0 }));

  useEffect(() => {
    if (!open || !studentId) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    onLoadTeam({ studentId })
      .then((res) => {
        if (cancelled) return;
        if (!res.ok) {
          setError(((res.error || 'خطا در انجام عملیات.') + ((res as any).nextStep ? ' — ' + (res as any).nextStep : '')));
          setSlots(emptySlots());
          return;
        }
        setRemunerationRials(res.remunerationRials);
        const next = emptySlots();
        for (const m of res.team) {
          const idx = next.findIndex((s) => s.role === m.role);
          if (idx >= 0) next[idx] = { ...next[idx], staffId: m.staffId, percent: Number(m.contributionPercent) || 0 };
        }
        setSlots(next);
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : 'خطا در خواندنِ تیمِ راهنمایی.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, studentId]);

  /** اعضای انتخاب‌شده (نقش + استاد) به‌همراه درصد. */
  const selected = useMemo(
    () =>
      slots
        .filter((s): s is TeamSlot & { staffId: number } => !!s.staffId)
        .map((s) => ({
          staffId: s.staffId,
          role: s.role,
          contributionPercent: Number(s.percent) || 0,
          name: professors.find((p) => p.id === s.staffId)?.name ?? null,
        })),
    [slots, professors],
  );

  const total = useMemo(() => sumContributions(selected), [selected]);
  const filledCount = selected.length;
  const hasSupervisor = selected.some((s) => s.role === 'SUPERVISOR');
  const sumOk = Math.abs(total - 100) <= 0.01;
  const canSave = !!studentId && hasSupervisor && sumOk && filledCount > 0 && !pending;

  /** پیش‌نمایشِ تقسیمِ حق‌الزحمه (دقیقاً همان محاسبهٔ موتور). */
  const preview = useMemo(() => {
    if (selected.length === 0) return [];
    const members: TeamMember[] = selected.map((s) => ({
      staffId: s.staffId,
      role: s.role,
      contributionPercent: s.contributionPercent,
      name: s.name,
    }));
    return computeRemunerationShares(members, remunerationRials);
  }, [selected, remunerationRials]);

  function setSlot(role: SupervisionMemberRole, patch: Partial<TeamSlot>) {
    setSlots((prev) => prev.map((s) => (s.role === role ? { ...s, ...patch } : s)));
  }

  /** انتخاب/حذفِ یک استاد در یک نقش — درصد به‌صورت مساوی بازتوزیع می‌شود. */
  function pickStaff(role: SupervisionMemberRole, staffId: number | null) {
    setSlots((prev) => {
      const next = prev.map((s) => (s.role === role ? { ...s, staffId } : s));
      const used = next.filter((s) => !!s.staffId);
      const shares = evenSplit(used.length);
      let i = 0;
      return next.map((s) => {
        if (!s.staffId) return { ...s, percent: 0 };
        const p = shares[i] ?? 0;
        i += 1;
        return { ...s, percent: p };
      });
    });
  }

  function autoBalance() {
    setSlots((prev) => {
      const used = prev.filter((s) => !!s.staffId);
      const shares = evenSplit(used.length);
      let i = 0;
      return prev.map((s) => {
        if (!s.staffId) return { ...s, percent: 0 };
        const p = shares[i] ?? 0;
        i += 1;
        return { ...s, percent: p };
      });
    });
  }

  function submit() {
    if (!studentId || !canSave) return;
    setError(null);
    start(async () => {
      const res = await onSetTeam({
        studentId,
        items: selected.map((s) => ({
          staffId: s.staffId,
          role: s.role,
          contributionPercent: s.contributionPercent,
        })),
      });
      if (!res.ok) {
        setError(((res.error || 'خطا در انجام عملیات.') + ((res as any).nextStep ? ' — ' + (res as any).nextStep : '')));
        return;
      }
      onClose();
    });
  }

  const professorName = (id: number | null) =>
    id ? (professors.find((p) => p.id === id)?.name ?? `#${id}`) : '—';

  return (
    <Modal
      open={open}
      onClose={() => { if (!pending) onClose(); }}
      title="تیمِ راهنمایی (راهنمای اول، راهنمای دوم و مشاوران)"
      size="lg"
      footer={
        <>
          <Button type="button" variant="secondary" full onClick={onClose} disabled={pending}>انصراف</Button>
          <Button type="button" variant="primary" full onClick={submit} disabled={!canSave}>
            {pending ? 'در حال ذخیره…' : 'ذخیرهٔ تیمِ راهنمایی'}
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
          <div className="font-bold text-slate-900">{studentName}</div>
          <div className="text-xs text-slate-600 mt-0.5">
            کد دانشجویی: {studentCode}
            {titleFa ? ` — «${titleFa}»` : ''}
          </div>
        </div>

        {error && (
          <p className="rounded-lg border border-rose-200 bg-rose-50 p-2 text-xs font-bold text-rose-800">{error}</p>
        )}

        {loading ? (
          <p className="text-xs text-slate-500">در حال خواندنِ تیمِ راهنمایی…</p>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <caption className="sr-only">اعضای تیم راهنمایی</caption>
                <thead className="bg-slate-50 text-slate-600">
                  <tr>
                    <th scope="col" className="p-2 text-right">نقش</th>
                    <th scope="col" className="p-2 text-right">استاد</th>
                    <th scope="col" className="p-2 text-center">درصد مشارکت</th>
                  </tr>
                </thead>
                <tbody>
                  {slots.map((s) => (
                    <tr key={s.role} className="border-t">
                      <th scope="row" className="p-2 text-right font-normal">
                        <div className="font-bold text-slate-800">{SUPERVISION_MEMBER_ROLE_LABELS[s.role]}</div>
                        <div className="text-3xs text-slate-500">{TEAM_ROLE_SHORT_LABELS[s.role]}</div>
                      </th>
                      <td className="p-2">
                        <select
                          className="input w-full !py-1 !px-2 text-xs"
                          value={s.staffId ?? ''}
                          onChange={(e) => pickStaff(s.role, e.target.value ? Number(e.target.value) : null)}
                        >
                          <option value="">— بدون عضو —</option>
                          {professors.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                              {p.staffCode ? ` (${p.staffCode})` : ''}
                              {p.academicRank ? ` — ${p.academicRank}` : ''}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="p-2 text-center">
                        <input
                          type="number"
                          min={0}
                          max={100}
                          step={1}
                          dir="ltr"
                          className="input w-24 !py-1 !px-2 text-center text-xs"
                          value={s.staffId ? s.percent : 0}
                          disabled={!s.staffId}
                          onChange={(e) => setSlot(s.role, { percent: Number(e.target.value) })}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* نوارِ جمعِ درصدها — باید دقیقاً ۱۰۰ شود */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white p-3">
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold text-slate-700">مجموعِ درصدهای مشارکت:</span>
                <span
                  className={`inline-block rounded px-2 py-0.5 text-xs font-extrabold tabular-nums ${
                    sumOk ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
                  }`}
                >
                  {faNum(Math.round(total * 100) / 100)}٪
                </span>
                {!hasSupervisor && (
                  <span className="text-3xs font-bold text-rose-700">«استاد راهنمای اول» الزامی است.</span>
                )}
                {hasSupervisor && !sumOk && (
                  <span className="text-3xs font-bold text-rose-700">
                    مجموع باید ۱۰۰ باشد (اختلاف: {faNum(Math.round((100 - total) * 100) / 100)}).
                  </span>
                )}
              </div>
              <Button type="button" variant="secondary" size="sm" onClick={autoBalance} disabled={filledCount === 0}>
                تقسیم مساوی
              </Button>
            </div>

            {/* پیش‌نمایشِ تقسیمِ حق‌الزحمه */}
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-700">پیش‌نمایشِ تقسیمِ حق‌الزحمه</span>
                <span className="text-3xs text-slate-500">
                  مبلغِ پایهٔ هر پایان‌نامه: {remunerationRials > 0 ? rials(remunerationRials) : 'ثبت نشده'}
                </span>
              </div>
              {remunerationRials <= 0 && (
                <p className="mt-2 text-3xs text-amber-700">
                  برای پیش‌نمایشِ ریالی، تنظیمِ «حق‌الزحمهٔ هر پایان‌نامه» در بخشِ تنظیمات لازم است. تقسیمِ درصدها بدون آن هم معتبر است.
                </p>
              )}
              {preview.length > 0 && (
                <table className="mt-2 w-full text-xs">
                  <caption className="sr-only">پیش‌نمایش سهم اعضای تیم</caption>
                  <thead className="text-slate-500">
                    <tr>
                      <th scope="col" className="p-1 text-right">عضو</th>
                      <th scope="col" className="p-1 text-right">نقش</th>
                      <th scope="col" className="p-1 text-center">درصد</th>
                      <th scope="col" className="p-1 text-left">سهم (ریال)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.map((p) => (
                      <tr key={`${p.staffId}-${p.role}`} className="border-t border-slate-200">
                        <th scope="row" className="p-1 font-medium text-slate-800 text-right">{p.name ?? professorName(p.staffId)}</th>
                        <td className="p-1 text-slate-600">{TEAM_ROLE_SHORT_LABELS[p.role]}</td>
                        <td className="p-1 text-center tabular-nums text-slate-700">{faNum(p.contributionPercent)}٪</td>
                        <td className="p-1 text-left tabular-nums font-bold text-slate-900">{faNum(p.amount.toLocaleString('en-US'))}</td>
                      </tr>
                    ))}
                    <tr className="border-t border-slate-300 bg-white">
                      <td className="p-1 font-bold text-slate-700" colSpan={3}>جمع</td>
                      <td className="p-1 text-left tabular-nums font-black text-slate-900">
                        {faNum(preview.reduce((s, p) => s + p.amount, 0).toLocaleString('en-US'))}
                      </td>
                    </tr>
                  </tbody>
                </table>
              )}
            </div>

            <p className="text-3xs leading-5 text-slate-500">
              این تیم روی <strong className="font-bold text-slate-700">کارنامهٔ دانشجوی تحصیلات تکمیلی</strong> چاپ می‌شود و مبنایِ تقسیمِ حق‌الزحمهٔ استادان است.
              با ذخیره، عضوِ قبلی از تیم خارج می‌شود (سابقه در سامانه می‌ماند) و «استاد راهنمای اول» روی پرونده هم‌راستا می‌شود.
            </p>
          </>
        )}
      </div>
    </Modal>
  );
}
