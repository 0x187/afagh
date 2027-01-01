import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';

import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { faDigits } from '@/lib/fa';
import {
  EXAM_STATUS_FA, EXAM_TYPE_FA, LOCKDOWN_FA, createExam, faDateTime, isMergedOfferingKey, listExams,
} from '@/lib/online-exam-api';

// ═══ آزمون‌های آنلاین — port of admin/online-exams (list + create) ═══

const selectCls =
  'h-9 w-full rounded-md border border-input bg-background px-2 text-sm';


export function OnlineExamsListPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [offeringId, setOfferingId] = useState('');
  const [title, setTitle] = useState('');
  const [examType, setExamType] = useState('QUIZ');
  const [filter, setFilter] = useState('');

  const { hash } = useLocation();
  useEffect(() => {
    if (!hash) return;
    const el = document.getElementById(hash.slice(1));
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [hash]);

  const q = useQuery({ queryKey: ['online-exams'], queryFn: listExams });
  const exams = (q.data?.exams ?? []).filter(
    (e) => !filter || e.title.includes(filter) || (e.courseTitle ?? '').includes(filter),
  );
  const offerings = q.data?.offerings ?? [];

  const doCreate = async () => {
    setMsg(null);
    if (!offeringId) {
      setMsg('درس (ارائه) را انتخاب کنید.');
      return;
    }
    setBusy(true);
    try {
      const r = await createExam(Number(offeringId), title, examType);
      void qc.invalidateQueries({ queryKey: ['online-exams'] });
      navigate(`/admin/online-exams/${r.id}`);
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <Card className="border-0 bg-gradient-to-l from-indigo-900 to-slate-900 text-white">
        <CardContent className="p-5">
          <h1 className="text-base font-black">🧪 آزمون‌های آنلاین</h1>
          <p className="mt-1 text-xs opacity-80">
            ساخت، برگزاری، نظارت و تصحیح آزمون‌های آنلاین درس‌ها
          </p>
          <div className="mt-3 flex flex-wrap gap-2 text-xs">
            <Link className="rounded-full bg-white/15 px-3 py-1 font-bold" to="/admin/question-bank">
              بانک سؤال
            </Link>
            <Link className="rounded-full bg-white/15 px-3 py-1 font-bold" to="/admin/online-exams/reports">
              گزارش نظارت
            </Link>
            <Link className="rounded-full bg-white/15 px-3 py-1 font-bold" to="/admin/exam-reviews">
              اعتراض و بازبینی برگه
            </Link>
          </div>
        </CardContent>
      </Card>

      {msg && <p className="rounded-md bg-rose-50 p-3 text-sm font-bold text-rose-800">{msg}</p>}

      <Card id="new-exam" className="scroll-mt-24">
        <CardContent className="space-y-3 p-4">
          <h2 className="text-sm font-black">ساخت آزمون جدید</h2>
          <div className="grid gap-3 md:grid-cols-4">
            <select className={selectCls} value={offeringId} onChange={(e) => setOfferingId(e.target.value)}>
              <option value="">انتخاب درس…</option>
              {offerings.map((o) => (
                <option key={o.id} value={o.id}>
                  {isMergedOfferingKey(o.mergeKey) ? '🔗 ' : ''}{o.title} — گروه {faDigits(o.groupNumber)}{o.term ? ` (${o.term})` : o.code ? ` (${o.code})` : ''}
                </option>
              ))}
            </select>
            <Input placeholder="عنوان آزمون" value={title} onChange={(e) => setTitle(e.target.value)} />
            <select className={selectCls} value={examType} onChange={(e) => setExamType(e.target.value)}>
              {Object.entries(EXAM_TYPE_FA).map(([k, v]) => (
                <option key={k} value={k}>{v}</option>
              ))}
            </select>
            <Button disabled={busy} onClick={() => void doCreate()}>ساخت آزمون</Button>
          </div>
        </CardContent>
      </Card>

      <div id="exams" className="scroll-mt-24">
        <Input placeholder="جست‌وجو در آزمون‌ها…" value={filter} onChange={(e) => setFilter(e.target.value)} />
      </div>

      {q.isLoading ? (
        <Skeleton className="h-40 w-full" />
      ) : exams.length === 0 ? (
        <p className="rounded-md bg-muted p-4 text-sm">آزمونی پیدا نشد.</p>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {exams.map((e) => (
            <Card key={e.id}>
              <CardContent className="space-y-2 p-4">
                <div className="flex items-start justify-between gap-2">
                  <Link className="font-black hover:underline" to={`/admin/online-exams/${e.id}`}>
                    {e.title}
                  </Link>
                  <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] font-black text-indigo-900">
                    {EXAM_STATUS_FA[e.status] ?? e.status}
                  </span>
                </div>
                <p className="text-xs text-muted-foreground">
                  {e.courseTitle} — گروه {faDigits(e.groupNumber ?? 0)} · {EXAM_TYPE_FA[e.examType] ?? e.examType}
                  {' · '}{LOCKDOWN_FA[e.lockdownLevel] ?? e.lockdownLevel}
                </p>
                <p className="text-xs text-muted-foreground">
                  {faDateTime(e.startAt)} تا {faDateTime(e.endAt)} · {faDigits(e.durationMinutes)} دقیقه
                  {' · '}{faDigits(e.questionCount ?? 0)} سؤال · {faDigits(e.attemptCount ?? 0)} تلاش
                </p>
                <div className="flex flex-wrap gap-2 pt-1 text-xs font-bold">
                  <Link className="text-indigo-700 hover:underline" to={`/admin/online-exams/${e.id}`}>سازنده</Link>
                  <Link className="text-indigo-700 hover:underline" to={`/admin/online-exams/${e.id}/monitor`}>نظارت زنده</Link>
                  <Link className="text-indigo-700 hover:underline" to={`/admin/online-exams/${e.id}/grading`}>تصحیح</Link>
                  <Link className="text-indigo-700 hover:underline" to={`/admin/online-exams/${e.id}/report`}>گزارش</Link>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
