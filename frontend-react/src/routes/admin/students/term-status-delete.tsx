import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, Trash2 } from 'lucide-react';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  deleteStudentCompletely,
  getTermStatusTypes,
  setStudentTermState,
  setStudentTermStatus,
} from '@/lib/students-dossier-api';

// ═══ وضعیت ترمی دانشجو + حذف کامل — port of the students actions ═══
// Latest-term status: ADMIN/EDU_EXPERT · specific term + reason:
// +GRADUATEAFFAIRS · complete deletion: ADMIN only, guarded server-side
// (any enrollment/ledger/term-state/FK row blocks it).

export function StudentTermStatusDelete({ studentId, studentCode, onMsg }: {
  studentId: number;
  studentCode: string;
  onMsg: (m: string) => void;
}) {
  const qc = useQueryClient();
  const [code, setCode] = useState<number>(0);
  const [termCode, setTermCode] = useState('');
  const [reason, setReason] = useState('');
  const types = useQuery({
    queryKey: ['term-status-types'], queryFn: getTermStatusTypes, staleTime: 300_000,
  });

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ['students-dossier-list'] });
    void qc.invalidateQueries({ queryKey: ['students-dossier-student'] });
  };
  const onError = (e: Error) => onMsg(`⛔ ${e.message}`);

  const latestMut = useMutation({
    mutationFn: () => setStudentTermStatus(studentId, code),
    onSuccess: (title) => { onMsg(`✅ وضعیت آخرین ترم دانشجو «${title}» شد.`); invalidate(); },
    onError,
  });
  const termMut = useMutation({
    mutationFn: () => setStudentTermState({ studentId, termCode: termCode.trim(), statusCode: code, reason: reason.trim() }),
    onSuccess: (title) => { onMsg(`✅ وضعیت ترم ${termCode} دانشجو «${title}» شد.`); setReason(''); invalidate(); },
    onError,
  });
  const deleteMut = useMutation({
    mutationFn: () => deleteStudentCompletely(studentId),
    onSuccess: () => { onMsg('✅ پروندهٔ دانشجو به‌طور کامل حذف شد.'); invalidate(); },
    onError,
  });

  const selectCls = 'h-8 rounded-md border border-slate-300 bg-white px-2 text-[11px] text-slate-900';

  return (
    <div className="space-y-2 rounded border border-slate-300 bg-white p-2.5 text-xs text-slate-800">
      <p className="font-black">🗂 وضعیت ترمی دانشجو و حذف کامل پرونده</p>
      <div className="flex flex-wrap items-center gap-2">
        <select value={code} onChange={(e) => setCode(Number(e.target.value))}
          className={`${selectCls} max-w-72`} aria-label="کد وضعیت ترم">
          <option value={0}>وضعیت را از کدینگ انتخاب کنید</option>
          {(types.data ?? []).map((t) => (
            <option key={t.code} value={t.code}>{t.code} — {t.title}</option>
          ))}
        </select>
        <Button size="sm" variant="outline" className="h-8 text-[11px]"
          disabled={latestMut.isPending || !code} onClick={() => latestMut.mutate()}>
          {latestMut.isPending ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
          اعمال روی آخرین ترم
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Input value={termCode} onChange={(e) => setTermCode(e.target.value)}
          placeholder="کد ترم (مثل 14051)" className="h-8 w-36 text-[11px]" dir="ltr" />
        <Input value={reason} onChange={(e) => setReason(e.target.value)}
          placeholder="دلیل تغییر وضعیت (الزامی)" className="h-8 min-w-52 flex-1 text-[11px]" />
        <Button size="sm" variant="outline" className="h-8 text-[11px]"
          disabled={termMut.isPending || !code || !termCode.trim() || reason.trim().length < 3}
          onClick={() => termMut.mutate()}>
          {termMut.isPending ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
          ثبت وضعیت این ترم
        </Button>
      </div>
      <p className="text-[10px] text-slate-500">
        اگر رکورد وضعیت آن ترم وجود نداشته باشد ساخته می‌شود؛ «مرخصی» وقتی در آن ترم درس ثبت‌شده باشد مسدود است.
      </p>
      <div className="flex flex-wrap items-center gap-2 border-t border-dashed border-rose-300 pt-2">
        <Button size="sm" variant="outline" className="h-8 text-[11px] text-rose-700"
          disabled={deleteMut.isPending}
          onClick={() => {
            const typed = window.prompt(
              `حذف کامل پرونده فقط وقتی ممکن است که دانشجو هیچ سابقهٔ درسی/مالی/ترمی نداشته باشد.\nبرای تأیید، شماره دانشجویی (${studentCode}) را وارد کنید:`,
            );
            if (typed?.trim() === studentCode) deleteMut.mutate();
            else if (typed != null) onMsg('⛔ شماره دانشجویی درست وارد نشد؛ حذف انجام نشد.');
          }}>
          {deleteMut.isPending ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Trash2 className="size-3.5" aria-hidden />}
          حذف کامل دانشجو (فقط مدیر سیستم)
        </Button>
        <span className="text-[10px] text-slate-500">گارد سرور: هر سابقهٔ وابسته (ثبت‌نام، مالی، وضعیت ترم یا هر ارجاع دیگر) حذف را متوقف می‌کند.</span>
      </div>
    </div>
  );
}
