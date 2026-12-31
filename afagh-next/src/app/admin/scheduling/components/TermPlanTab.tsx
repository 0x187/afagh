'use client';

import { useEffect, useMemo, useState } from 'react';
import { faNum } from '../planning-core';
import { usePlanning } from '../PlanningProvider';
import { useSearchParams } from 'next/navigation';
import { buildTranscriptPlanProposalAction, createTargetedOfferingAction, getEquivalenceGapReportAction, getTermPlanBoardAction, listTranscriptPlanCandidatesAction, saveTermPlanTemplateAction, updateTargetedOfferingAction } from '@/app/admin/curriculum/actions/term-plan';
import { getCurriculumOverviewAction } from '@/app/admin/curriculum/actions/read';

type Candidate = {
  studentId: number; studentCode: string; fullName: string; entryYear: number; entryTerm: number | null;
  status: string; passedChartCourses: number; totalChartCourses: number; coveragePercent: number; gpa: number | null;
};
type ProposalItem = {
  courseId: number; courseCode: string; courseTitle: string; units: number; roleType: string;
  proposedSemester: number | null; sourceTermCode: string | null; sourceCourseCode: string | null; viaEquivalence: boolean; warnings: string[];
};
type BoardRow = {
  courseId: number; code: string; title: string; units: number; roleType: string; recommendedSemester: number | null;
  offerings: { id: number; groupNumber: number; capacity: number; enrolledCount: number; targetDegreeLevelId: number | null; targetMajorId: number | null; entryYearStart: number | null; entryYearEnd: number | null; entryTermStart: number | null; entryTermEnd: number | null }[];
};

const TERM_FA: Record<number, string> = { 1: 'مهر', 2: 'بهمن', 3: 'تابستان' };
const termLabel = (y: number | null, t: number | null, fallback: number) => y == null ? '—' : `${TERM_FA[t ?? fallback] ?? 'مهر'} ${faNum(y)}`;

export default function TermPlanTab() {
  const p = usePlanning() as any;
  const showToast = p?.showToast as ((m: string, k?: string) => void) | undefined;
  const selectedTermId = p?.selectedTermId as number | undefined;
  const sp = useSearchParams();
  const initialVersionId = Number(sp.get('versionId') || 0);
  const [versionId, setVersionId] = useState<number | ''>(initialVersionId > 0 ? initialVersionId : '');
  const [board, setBoard] = useState<{ planningMode: string; versionCode: string; title: string } | null>(null);
  const [rows, setRows] = useState<BoardRow[]>([]);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [loading, setLoading] = useState(false);
  const [proposal, setProposal] = useState<{ candidate: Candidate; items: ProposalItem[]; unmapped: ProposalItem[]; coveragePercent: number } | null>(null);
  const [saving, setSaving] = useState(false);
 const [gaps, setGaps] = useState<any[]>([]);
 const [createFor, setCreateFor] = useState<number | null>(null);
 const [editingOfferingId, setEditingOfferingId] = useState<number | null>(null);
 const [createForm, setCreateForm] = useState({ groupNumber: 1, capacity: 30, targetMajorId: '', entryYearStart: '', entryYearEnd: '', entryTermStart: '', entryTermEnd: '' });
  const [versions, setVersions] = useState<any[]>([]);

  const loadVersions = async () => {
    setLoading(true);
    try {
      const res = await getCurriculumOverviewAction();
      if ((res as any).ok) setVersions((res as any).data?.versions ?? []);
      else showToast?.('خطا در بارگذاری نسخه‌ها', 'warning');
    } finally { setLoading(false); }
  };

  const loadBoard = async () => {
    if (!versionId || !selectedTermId) { showToast?.('نسخهٔ چارت و ترم جاری را مشخص کنید.', 'warning'); return; }
    setLoading(true); setProposal(null);
    try {
      const res = await getTermPlanBoardAction(Number(versionId), Number(selectedTermId));
      if (!res.ok) { showToast?.('خطا در بارگذاری تابلو', 'warning'); return; }
      setBoard(res.version as any);
      setRows(res.rows as any);
    } finally { setLoading(false); }
  };

  const loadGaps = async () => {
    if (!versionId) return;
    setLoading(true);
    try {
      const res = await getEquivalenceGapReportAction(Number(versionId));
      if ((res as any).ok) setGaps((res as any).gaps || []);
      else showToast?.('خطا در گزارش هم‌ارزی', 'warning');
    } finally { setLoading(false); }
  };

  const quickCreate = async (courseId: number) => {
    if (!versionId || !selectedTermId) return;
    setLoading(true);
    try {
      const payload = {
        groupNumber: Number(createForm.groupNumber || 1), capacity: Number(createForm.capacity || 30),
        targetMajorId: createForm.targetMajorId ? Number(createForm.targetMajorId) : (board as any)?.majorId ?? null,
        targetDegreeLevelId: (board as any)?.degreeLevelId ?? null,
        entryYearStart: createForm.entryYearStart ? Number(createForm.entryYearStart) : null,
        entryYearEnd: createForm.entryYearEnd ? Number(createForm.entryYearEnd) : null,
        entryTermStart: createForm.entryTermStart ? Number(createForm.entryTermStart) : null,
        entryTermEnd: createForm.entryTermEnd ? Number(createForm.entryTermEnd) : null,
      };
      const res = editingOfferingId
        ? await updateTargetedOfferingAction({ offeringId: editingOfferingId, ...payload })
        : await createTargetedOfferingAction({ versionId: Number(versionId), termId: Number(selectedTermId), courseId, ...payload });
      if (!(res as any).ok) { showToast?.((res as any).error || 'خطا در ذخیره ارائه', 'warning'); return; }
      showToast?.(editingOfferingId ? 'ارائهٔ هدف‌دار به‌روزرسانی شد.' : 'ارائهٔ هدف‌دار ساخته شد.', 'success');
      setCreateFor(null); setEditingOfferingId(null);
      await loadBoard();
    } finally { setLoading(false); }
  };

  const loadCandidates = async () => {
    if (!versionId) return;
    setLoading(true); setProposal(null);
    try {
      const res = await listTranscriptPlanCandidatesAction(Number(versionId));
      if (!res.ok) { showToast?.('خطا در دریافت کاندید‌ها', 'warning'); return; }
      setCandidates(res.candidates as any);
      if (!res.candidates.length) showToast?.('کاندید مناسبی با پوشش کافی پیدا نشد.', 'info');
    } finally { setLoading(false); }
  };

  const buildProposal = async (studentId: number) => {
    if (!versionId) return;
    setLoading(true);
    try {
      const res = await buildTranscriptPlanProposalAction(Number(versionId), studentId);
      if (!res.ok) { showToast?.((res as any).error, 'warning'); return; }
      setProposal((res as any).proposal);
    } finally { setLoading(false); }
  };

  const saveTemplate = async () => {
    if (!proposal || !versionId) return;
    setSaving(true);
    try {
      const items = [...proposal.items, ...proposal.unmapped].map(i => ({ courseId: i.courseId, semester: i.proposedSemester, sourceTermCode: i.sourceTermCode, note: i.viaEquivalence ? 'equivalence' : null }));
      const res = await saveTermPlanTemplateAction({ versionId: Number(versionId), title: `پیشنهاد از کارنامه ${proposal.candidate.studentCode}`, sourceType: 'GRADUATE_TRANSCRIPT', sourceStudentId: proposal.candidate.studentId, coveragePercent: proposal.coveragePercent, items });
      if (!(res as any).ok) showToast?.('ذخیرهٔ قالب ناموفق بود.', 'warning');
      else showToast?.('قالب برنامه‌ریزی ذخیره شد (بدون تغییر در چارت).', 'success');
    } finally { setSaving(false); }
  };

  const byRole = useMemo(() => {
    const m = new Map<string, BoardRow[]>();
    for (const r of rows) { const k = r.roleType || 'OTHER'; const a = m.get(k) ?? []; a.push(r); m.set(k, a); }
    return [...m.entries()];
  }, [rows]);

  const groups = proposal ? Array.from(new Set([...proposal.items, ...proposal.unmapped].map(i => i.proposedSemester ?? 0))).sort((a,b)=>a-b) : [];

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-2xl p-5 shadow-sm border border-slate-200 space-y-3">
        <div>
          <h3 className="font-extrabold text-slate-900 text-base"><span aria-hidden="true">🧩</span> برنامه‌ریزی ترم و تخصیص به نیمسال ورود</h3>
          <p className="text-xs text-slate-500 mt-1">
            برای چارت‌های «فهرست بدون ترم‌بندی»، مدیر گروه درس‌ها را می‌چیند و هر ارائه را به رشته/نیمسال ورود تخصیص می‌دهد. این تابلو وضعیت پوشش دروس قرارداد در ترم انتخاب‌شده را نشان می‌دهد.
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs font-bold text-slate-600">نسخهٔ چارت
            <div className="flex gap-1 mt-1">
              <select value={versionId} onChange={e => setVersionId(e.target.value ? Number(e.target.value) : '')} className="input w-72">
                <option value="">انتخاب نسخه...</option>
                {versions.map((v: any) => <option key={v.id} value={v.id}>{v.title} ({v.versionCode}) — {v.planningMode === 'COURSE_LIST' ? 'بدون ترم' : 'ترم‌به‌ترم'}{v.status ? ` · ${v.status}` : ''}</option>)}
              </select>
              <button onClick={loadVersions} disabled={loading} className="btn-ghost !py-2 text-xs">بارگذاری نسخه‌ها</button>
            </div>
          </label>
          <label className="text-xs font-bold text-slate-600">یا شناسه دستی
            <input value={versionId} onChange={e => setVersionId(e.target.value ? Number(e.target.value) : '')} className="input mt-1 w-28" dir="ltr" placeholder="ID" />
          </label>
          <button onClick={loadBoard} disabled={!versionId || loading} className="btn-primary !py-2 text-xs disabled:opacity-50">{loading ? '...' : 'بارگذاری تابلو'}</button>
          <button onClick={loadCandidates} disabled={!versionId || loading} className="btn-ghost !py-2 text-xs disabled:opacity-50">پیشنهاد از کارنامه فارغ‌التحصیل</button>
          <button onClick={loadGaps} disabled={!versionId || loading} className="btn-ghost !py-2 text-xs disabled:opacity-50">گزارش هم‌ارزی ناقص</button>
        </div>
        {board && <p className="text-xs text-slate-600">نسخه: <b>{board.title}</b> <span className="font-mono" dir="ltr">({board.versionCode})</span> — حالت: <b>{board.planningMode === 'COURSE_LIST' ? 'فهرست بدون ترم' : 'ترم‌به‌ترم'}</b></p>}
      </div>

      {gaps.length > 0 && (
        <div className="bg-white rounded-2xl p-5 shadow-sm border border-amber-200 space-y-2">
          <h4 className="font-extrabold text-sm text-amber-900">گزارش هم‌ارزی/کد مشکوک ({faNum(gaps.length)})</h4>
          <div className="grid gap-1">
            {gaps.map((g, i) => (
              <div key={i} className="text-xs bg-amber-50 rounded-lg px-2 py-1.5">
                <b>{g.courseCode}</b> — {g.title} · <span className="text-amber-800">{g.type === 'MISSING_EQ_CODE' ? 'کد هم‌ارز در بانک پیدا نشد' : 'هم‌نام احتمالی بدون ثبت هم‌ارزی'}: {g.detail}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {byRole.length > 0 && (
        <div className="bg-white rounded-2xl p-5 shadow-sm border border-slate-200 space-y-4">
          <h4 className="font-extrabold text-sm">پوشش قرارداد در ترم جاری</h4>
          {byRole.map(([role, items]) => (
            <div key={role} className="border border-slate-200 rounded-xl p-3">
              <div className="font-extrabold text-xs mb-2">{role} <span className="text-slate-400">({faNum(items.length)} درس)</span></div>
              <div className="space-y-1">
                {items.map(r => (
                  <div key={r.courseId} className="flex flex-col md:flex-row md:items-center justify-between gap-2 bg-slate-50 rounded-lg px-2 py-2 text-xs">
                    <div>
                      <span className="font-bold">{r.title}</span> <span className="text-slate-400 font-mono" dir="ltr">{r.code}</span> <span className="text-slate-500">· {faNum(r.units)} واحد</span>
                    </div>
                    <div className="flex flex-col gap-1 items-end">
                      <div className="flex flex-wrap gap-1 justify-end">
                        {r.offerings.length === 0 ? <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 font-bold">ارائه نشده</span>
                          : r.offerings.map(o => (
                            <button key={o.id} onClick={() => { setCreateFor(r.courseId); setEditingOfferingId(o.id); setCreateForm({ groupNumber:o.groupNumber, capacity:o.capacity, targetMajorId:String(o.targetMajorId ?? ''), entryYearStart:String(o.entryYearStart ?? ''), entryYearEnd:String(o.entryYearEnd ?? ''), entryTermStart:String(o.entryTermStart ?? '1'), entryTermEnd:String(o.entryTermEnd ?? '3') }); }} className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold hover:bg-emerald-200" title={`ویرایش ارائه · ظرفیت ${o.capacity} ثبت‌نام ${o.enrolledCount}`}>
                              گ.{faNum(o.groupNumber)} · {o.targetMajorId ? `رشته ${faNum(o.targetMajorId)}` : 'همه رشته‌ها'} · {termLabel(o.entryYearStart, o.entryTermStart, 1)} تا {termLabel(o.entryYearEnd, o.entryTermEnd, 3)}
                            </button>
                          ))}
                      </div>
                      <button onClick={() => { const open = createFor===r.courseId && !editingOfferingId; setCreateFor(open?null:r.courseId); setEditingOfferingId(null); setCreateForm(f=>({ ...f, groupNumber:1, capacity:30, targetMajorId: f.targetMajorId || String((board as any)?.majorId ?? ''), entryYearStart: f.entryYearStart || String((board as any)?.entryYearFrom ?? ''), entryYearEnd: f.entryYearEnd || String((board as any)?.entryYearTo ?? ''), entryTermStart: f.entryTermStart || '1', entryTermEnd: f.entryTermEnd || '3' })); }} className="btn-ghost !py-1 !px-2 text-2xs">+ ارائه هدف‌دار</button>
                    </div>
                    {createFor === r.courseId && (
                      <div className="mt-2 p-2 rounded-lg border border-sky-200 bg-sky-50 grid grid-cols-2 md:grid-cols-7 gap-1 text-2xs">
                        <input className="input !py-1" placeholder="گروه" type="number" value={createForm.groupNumber} onChange={e=>setCreateForm(f=>({...f,groupNumber:Number(e.target.value||1)}))} />
                        <input className="input !py-1" placeholder="ظرفیت" type="number" value={createForm.capacity} onChange={e=>setCreateForm(f=>({...f,capacity:Number(e.target.value||30)}))} />
                        <input className="input !py-1" placeholder="رشته هدف (ID)" value={createForm.targetMajorId} onChange={e=>setCreateForm(f=>({...f,targetMajorId:e.target.value}))} />
                        <input className="input !py-1" placeholder="ورودی از سال" value={createForm.entryYearStart} onChange={e=>setCreateForm(f=>({...f,entryYearStart:e.target.value}))} />
                        <select className="input !py-1" value={createForm.entryTermStart} onChange={e=>setCreateForm(f=>({...f,entryTermStart:e.target.value}))}><option value="1">مهر</option><option value="2">بهمن</option><option value="3">تابستان</option></select>
                        <input className="input !py-1" placeholder="ورودی تا سال" value={createForm.entryYearEnd} onChange={e=>setCreateForm(f=>({...f,entryYearEnd:e.target.value}))} />
                        <select className="input !py-1" value={createForm.entryTermEnd} onChange={e=>setCreateForm(f=>({...f,entryTermEnd:e.target.value}))}><option value="1">مهر</option><option value="2">بهمن</option><option value="3">تابستان</option></select>
                        <div className="col-span-2 md:col-span-7 flex gap-2 justify-end">
                          <button onClick={()=>{setCreateFor(null); setEditingOfferingId(null);}} className="btn-ghost !py-1 text-2xs">انصراف</button>
                          <button onClick={()=>quickCreate(r.courseId)} disabled={loading} className="btn-primary !py-1 text-2xs">{editingOfferingId ? 'ذخیره تغییرات' : 'ساخت ارائه'}</button>
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          ))}
          <p className="text-2xs text-slate-500">ارائهٔ هدف‌دار از همین تابلو ساخته می‌شود؛ موتور انتخاب واحد فقط ارائه‌های درون چارت و هم‌خوان با نیمسال ورود دانشجو را نشان می‌دهد.</p>
        </div>
      )}

      {candidates.length > 0 && (
        <div className="bg-white rounded-2xl p-5 shadow-sm border border-slate-200">
          <h4 className="font-extrabold text-sm mb-2">کاندید‌های کارنامهٔ مرجع (پوشش ≥ ۶۰٪)</h4>
          <div className="overflow-x-auto">
            <table className="w-full text-xs rt rt--scroll">
              <caption className="sr-only">کاندیدهای کارنامهٔ مرجع</caption>
              <thead><tr className="text-slate-500 text-right"><th scope="col" className="p-2">دانشجو</th><th scope="col" className="p-2">ورودی</th><th scope="col" className="p-2">پوشش</th><th scope="col" className="p-2">معدل</th><th scope="col" className="p-2"></th></tr></thead>
              <tbody>
                {candidates.map(c => (
                  <tr key={c.studentId} className="border-t border-slate-100">
                    <th scope="row" className="p-2 font-bold">{c.fullName} <span className="text-slate-400 font-mono" dir="ltr">({c.studentCode})</span></th>
                    <td className="p-2">{faNum(c.entryYear)}/{c.entryTerm ? faNum(c.entryTerm) : '—'}</td>
                    <td className="p-2"><span className={`px-2 py-0.5 rounded-full font-black ${c.coveragePercent>=90?'bg-emerald-100 text-emerald-800':'bg-amber-100 text-amber-800'}`}>{faNum(c.coveragePercent)}٪</span></td>
                    <td className="p-2">{c.gpa == null ? '—' : faNum(c.gpa)}</td>
                    <td className="p-2"><button onClick={() => buildProposal(c.studentId)} className="btn-ghost !py-1 !px-2 text-xs">ساخت پیشنهاد</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {proposal && (
        <div className="bg-white rounded-2xl p-5 shadow-sm border border-slate-200 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="font-extrabold text-sm">پیشنهاد ترم‌بندی از کارنامهٔ {proposal.candidate.fullName}</h4>
              <p className="text-2xs text-slate-500">پوشش {faNum(proposal.coveragePercent)}٪ — ذخیره فقط قالب برنامه‌ریزی می‌سازد؛ چارت تغییر نمی‌کند.</p>
            </div>
            <button onClick={saveTemplate} disabled={saving} className="btn-primary !py-2 text-xs disabled:opacity-50">{saving ? 'در حال ذخیره…' : 'ذخیره قالب'}</button>
          </div>
          {groups.map(g => {
            const items = [...proposal.items, ...proposal.unmapped].filter(i => (i.proposedSemester ?? 0) === g);
            return (
              <div key={g} className="border border-slate-200 rounded-xl p-3">
                <div className="font-extrabold text-xs mb-2">{g === 0 ? 'نامشخص' : `ترم ${faNum(g)}`}</div>
                <div className="grid gap-1">
                  {items.map(i => (
                    <div key={i.courseId} className="flex flex-wrap items-center justify-between gap-2 text-xs bg-slate-50 rounded-lg px-2 py-1.5">
                      <span><span className="font-bold">{i.courseTitle}</span> <span className="text-slate-400 font-mono" dir="ltr">{i.courseCode}</span></span>
                      <span className="text-slate-500">{i.roleType} · {faNum(i.units)} واحد {i.viaEquivalence ? '· هم‌ارز' : ''}{i.warnings.length ? ` · ⚠ ${i.warnings.join('، ')}` : ''}</span>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
