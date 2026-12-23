import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { getCurriculumOverview, type CurriculumVersion } from '@/lib/curriculum-api';
import { faDigits, faNumber } from '@/lib/fa';
import {
  buildTranscriptPlanProposal, createTargetedOffering, getEquivalenceGaps, getTermPlanBoard,
  listTermPlanTemplates, listTranscriptPlanCandidates, saveTermPlanTemplate, updateTargetedOffering,
  type EquivalenceGap, type TermPlanBoardRow, type TermPlanBoardVersion, type TermPlanTemplate,
  type TranscriptPlanCandidate, type TranscriptPlanProposal,
} from '@/lib/term-plan-api';

// ═══ Term-plan tab — port of admin/scheduling/components/TermPlanTab.tsx ═══

const TERM_FA: Record<number, string> = { 1: 'مهر', 2: 'بهمن', 3: 'تابستان' };
const termLabel = (y: number | null, t: number | null, fallback: number) =>
  y == null ? '—' : `${TERM_FA[t ?? fallback] ?? 'مهر'} ${faDigits(y)}`;

export function TermPlanTab({ selectedTermId }: { selectedTermId: number | null }) {
  const [searchParams] = useSearchParams();
  const initialVersionId = Number(searchParams.get('versionId') || 0);
  const [versionId, setVersionId] = useState<number | ''>(initialVersionId > 0 ? initialVersionId : '');
  const [board, setBoard] = useState<TermPlanBoardVersion | null>(null);
  const [rows, setRows] = useState<TermPlanBoardRow[]>([]);
  const [candidates, setCandidates] = useState<TranscriptPlanCandidate[]>([]);
  const [loading, setLoading] = useState(false);
  const [proposal, setProposal] = useState<TranscriptPlanProposal | null>(null);
  const [saving, setSaving] = useState(false);
  const [gaps, setGaps] = useState<EquivalenceGap[]>([]);
  const [templates, setTemplates] = useState<TermPlanTemplate[]>([]);
  const [createFor, setCreateFor] = useState<number | null>(null);
  const [editingOfferingId, setEditingOfferingId] = useState<number | null>(null);
  const [createForm, setCreateForm] = useState({
    groupNumber: 1, capacity: 30, targetMajorId: '', entryYearStart: '',
    entryYearEnd: '', entryTermStart: '', entryTermEnd: '',
  });
  const [versions, setVersions] = useState<CurriculumVersion[]>([]);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const showToast = (text: string, kind?: string) => setNotice({ ok: kind === 'success', text });

  async function guard<T>(fn: () => Promise<T>, errText: string): Promise<T | null> {
    setLoading(true);
    try {
      return await fn();
    } catch (e) {
      showToast(e instanceof Error ? e.message : errText, 'warning');
      return null;
    } finally {
      setLoading(false);
    }
  }

  const loadVersions = async () => {
    const data = await guard(() => getCurriculumOverview(), 'خطا در بارگذاری نسخه‌ها');
    if (data) setVersions(data.versions ?? []);
  };

  const loadBoard = async () => {
    if (!versionId || !selectedTermId) { showToast('نسخهٔ چارت و ترم جاری را مشخص کنید.', 'warning'); return; }
    setProposal(null);
    const res = await guard(() => getTermPlanBoard(Number(versionId), Number(selectedTermId)), 'خطا در بارگذاری تابلو');
    if (!res) return;
    setBoard(res.version);
    setRows(res.rows);
  };

  const loadGaps = async () => {
    if (!versionId) return;
    const res = await guard(() => getEquivalenceGaps(Number(versionId)), 'خطا در گزارش هم‌ارزی');
    if (res) setGaps(res);
  };

  const loadTemplates = async () => {
    if (!versionId) return;
    const res = await guard(() => listTermPlanTemplates(Number(versionId)), 'خطا در بارگذاری قالب‌ها');
    if (res) setTemplates(res);
  };

  const quickCreate = async (courseId: number) => {
    if (!versionId || !selectedTermId) return;
    const payload = {
      groupNumber: Number(createForm.groupNumber || 1),
      capacity: Number(createForm.capacity || 30),
      targetMajorId: createForm.targetMajorId ? Number(createForm.targetMajorId) : board?.majorId ?? null,
      targetDegreeLevelId: board?.degreeLevelId ?? null,
      entryYearStart: createForm.entryYearStart ? Number(createForm.entryYearStart) : null,
      entryYearEnd: createForm.entryYearEnd ? Number(createForm.entryYearEnd) : null,
      entryTermStart: createForm.entryTermStart ? Number(createForm.entryTermStart) : null,
      entryTermEnd: createForm.entryTermEnd ? Number(createForm.entryTermEnd) : null,
    };
    const res = await guard(async () => {
      if (editingOfferingId) await updateTargetedOffering({ offeringId: editingOfferingId, ...payload });
      else await createTargetedOffering({ versionId: Number(versionId), termId: Number(selectedTermId), courseId, ...payload });
      return true;
    }, 'خطا در ذخیره ارائه');
    if (!res) return;
    showToast(editingOfferingId ? 'ارائهٔ هدف‌دار به‌روزرسانی شد.' : 'ارائهٔ هدف‌دار ساخته شد.', 'success');
    setCreateFor(null);
    setEditingOfferingId(null);
    await loadBoard();
  };

  const loadCandidates = async () => {
    if (!versionId) return;
    setProposal(null);
    const res = await guard(() => listTranscriptPlanCandidates(Number(versionId)), 'خطا در دریافت کاندید‌ها');
    if (!res) return;
    setCandidates(res);
    if (!res.length) showToast('کاندید مناسبی با پوشش کافی پیدا نشد.', 'info');
  };

  const buildProposal = async (studentId: number) => {
    if (!versionId) return;
    const res = await guard(() => buildTranscriptPlanProposal(Number(versionId), studentId), 'خطا در ساخت پیشنهاد');
    if (res) setProposal(res);
  };

  const saveTemplate = async () => {
    if (!proposal || !versionId) return;
    setSaving(true);
    try {
      const items = [...proposal.items, ...proposal.unmapped].map((i) => ({
        courseId: i.courseId, semester: i.proposedSemester,
        sourceTermCode: i.sourceTermCode, note: i.viaEquivalence ? 'equivalence' : null,
      }));
      await saveTermPlanTemplate({
        versionId: Number(versionId),
        title: `پیشنهاد از کارنامه ${proposal.candidate.studentCode}`,
        sourceType: 'GRADUATE_TRANSCRIPT',
        sourceStudentId: proposal.candidate.studentId,
        coveragePercent: proposal.coveragePercent,
        items,
      });
      showToast('قالب برنامه‌ریزی ذخیره شد (بدون تغییر در چارت).', 'success');
      await loadTemplates();
    } catch {
      showToast('ذخیرهٔ قالب ناموفق بود.', 'warning');
    } finally {
      setSaving(false);
    }
  };

  const byRole = useMemo(() => {
    const m = new Map<string, TermPlanBoardRow[]>();
    for (const r of rows) {
      const k = r.roleType || 'OTHER';
      const a = m.get(k) ?? [];
      a.push(r);
      m.set(k, a);
    }
    return [...m.entries()];
  }, [rows]);

  const groups = proposal
    ? Array.from(new Set([...proposal.items, ...proposal.unmapped].map((i) => i.proposedSemester ?? 0))).sort((a, b) => a - b)
    : [];

  const selectCls = 'h-8 rounded-lg border border-input bg-card px-2 text-[11px] font-bold';

  return (
    <div className="space-y-4">
      {notice ? (
        <div className={`rounded-xl border px-3 py-2 text-xs font-bold ${notice.ok
          ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200'
          : 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200'}`}>
          {notice.text}
        </div>
      ) : null}

      <Card>
        <CardContent className="space-y-3 pt-4">
          <div>
            <h3 className="text-base font-extrabold">🧩 برنامه‌ریزی ترم و تخصیص به نیمسال ورود</h3>
            <p className="mt-1 text-xs text-muted-foreground">
              برای چارت‌های «فهرست بدون ترم‌بندی»، مدیر گروه درس‌ها را می‌چیند و هر ارائه را به رشته/نیمسال ورود تخصیص می‌دهد. این تابلو وضعیت پوشش دروس قرارداد در ترم انتخاب‌شده را نشان می‌دهد.
            </p>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-xs font-bold text-muted-foreground">نسخهٔ چارت
              <span className="mt-1 flex gap-1">
                <select value={versionId} onChange={(e) => setVersionId(e.target.value ? Number(e.target.value) : '')} className={`${selectCls} w-72`}>
                  <option value="">انتخاب نسخه...</option>
                  {versions.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.title} ({v.versionCode}) — {v.planningMode === 'COURSE_LIST' ? 'بدون ترم' : 'ترم‌به‌ترم'}{v.status ? ` · ${v.status}` : ''}
                    </option>
                  ))}
                </select>
                <Button size="sm" variant="outline" disabled={loading} onClick={() => void loadVersions()}>بارگذاری نسخه‌ها</Button>
              </span>
            </label>
            <label className="text-xs font-bold text-muted-foreground">یا شناسه دستی
              <Input value={versionId} onChange={(e) => setVersionId(e.target.value ? Number(e.target.value) : '')} className="mt-1 h-8 w-28 text-[11px]" dir="ltr" placeholder="ID" />
            </label>
            <Button size="sm" disabled={!versionId || loading} onClick={() => void loadBoard()}>{loading ? '...' : 'بارگذاری تابلو'}</Button>
            <Button size="sm" variant="outline" disabled={!versionId || loading} onClick={() => void loadCandidates()}>پیشنهاد از کارنامه فارغ‌التحصیل</Button>
            <Button size="sm" variant="outline" disabled={!versionId || loading} onClick={() => void loadGaps()}>گزارش هم‌ارزی ناقص</Button>
            <Button size="sm" variant="outline" disabled={!versionId || loading} onClick={() => void loadTemplates()}>قالب‌های ذخیره‌شده</Button>
          </div>
          {board ? (
            <p className="text-xs text-muted-foreground">
              نسخه: <b>{board.title}</b> <span className="font-mono" dir="ltr">({board.versionCode})</span> — حالت:{' '}
              <b>{board.planningMode === 'COURSE_LIST' ? 'فهرست بدون ترم' : 'ترم‌به‌ترم'}</b>
            </p>
          ) : null}
        </CardContent>
      </Card>

      {gaps.length > 0 ? (
        <Card className="border-amber-200">
          <CardContent className="space-y-2 pt-4">
            <h4 className="text-sm font-extrabold text-amber-900 dark:text-amber-200">گزارش هم‌ارزی/کد مشکوک ({faNumber(gaps.length)})</h4>
            <div className="grid gap-1">
              {gaps.map((g, i) => (
                <div key={i} className="rounded-lg bg-amber-50 px-2 py-1.5 text-xs dark:bg-amber-950/30">
                  <b>{g.courseCode}</b> — {g.title} ·{' '}
                  <span className="text-amber-800 dark:text-amber-200">
                    {g.type === 'MISSING_EQ_CODE' ? 'کد هم‌ارز در بانک پیدا نشد' : 'هم‌نام احتمالی بدون ثبت هم‌ارزی'}: {g.detail}
                  </span>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      ) : null}

      {templates.length > 0 ? (
        <Card>
          <CardContent className="space-y-2 pt-4">
            <h4 className="text-sm font-extrabold">قالب‌های برنامه‌ریزی ذخیره‌شده ({faNumber(templates.length)})</h4>
            <div className="grid gap-1">
              {templates.map((t) => (
                <div key={t.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/50 px-2 py-1.5 text-xs">
                  <span className="font-bold">{t.title}</span>
                  <span className="text-muted-foreground">
                    {t.sourceType === 'GRADUATE_TRANSCRIPT' ? 'از کارنامهٔ فارغ‌التحصیل' : 'دستی'}
                    {t.coveragePercent != null ? ` · پوشش ${faDigits(t.coveragePercent)}٪` : ''}
                    {' · '}{faNumber(t.items.length)} درس
                    {t.entryYearFrom != null ? ` · ورودی ${faDigits(t.entryYearFrom)}${t.entryYearTo != null ? ` تا ${faDigits(t.entryYearTo)}` : ''}` : ''}
                  </span>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      ) : null}

      {byRole.length > 0 ? (
        <Card>
          <CardContent className="space-y-4 pt-4">
            <h4 className="text-sm font-extrabold">پوشش قرارداد در ترم جاری</h4>
            {byRole.map(([role, items]) => (
              <div key={role} className="rounded-xl border border-border p-3">
                <div className="mb-2 text-xs font-extrabold">{role} <span className="text-muted-foreground">({faNumber(items.length)} درس)</span></div>
                <div className="space-y-1">
                  {items.map((r) => (
                    <div key={r.courseId} className="flex flex-col justify-between gap-2 rounded-lg bg-muted/40 px-2 py-2 text-xs md:flex-row md:items-center">
                      <div>
                        <span className="font-bold">{r.title}</span>{' '}
                        <span className="font-mono text-muted-foreground" dir="ltr">{r.code}</span>{' '}
                        <span className="text-muted-foreground">· {faDigits(r.units)} واحد</span>
                      </div>
                      <div className="flex flex-col items-end gap-1">
                        <div className="flex flex-wrap justify-end gap-1">
                          {r.offerings.length === 0
                            ? <span className="rounded-full bg-rose-100 px-2 py-0.5 font-bold text-rose-800">ارائه نشده</span>
                            : r.offerings.map((o) => (
                              <button
                                key={o.id}
                                type="button"
                                onClick={() => {
                                  setCreateFor(r.courseId);
                                  setEditingOfferingId(o.id);
                                  setCreateForm({
                                    groupNumber: o.groupNumber, capacity: o.capacity,
                                    targetMajorId: String(o.targetMajorId ?? ''),
                                    entryYearStart: String(o.entryYearStart ?? ''),
                                    entryYearEnd: String(o.entryYearEnd ?? ''),
                                    entryTermStart: String(o.entryTermStart ?? '1'),
                                    entryTermEnd: String(o.entryTermEnd ?? '3'),
                                  });
                                }}
                                className="rounded-full bg-emerald-100 px-2 py-0.5 font-bold text-emerald-800 hover:bg-emerald-200"
                                title={`ویرایش ارائه · ظرفیت ${o.capacity} ثبت‌نام ${o.enrolledCount}`}
                              >
                                گ.{faNumber(o.groupNumber)} · {o.targetMajorId ? `رشته ${faNumber(o.targetMajorId)}` : 'همه رشته‌ها'} · {termLabel(o.entryYearStart, o.entryTermStart, 1)} تا {termLabel(o.entryYearEnd, o.entryTermEnd, 3)}
                              </button>
                            ))}
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const open = createFor === r.courseId && !editingOfferingId;
                            setCreateFor(open ? null : r.courseId);
                            setEditingOfferingId(null);
                            setCreateForm((f) => ({
                              ...f, groupNumber: 1, capacity: 30,
                              targetMajorId: f.targetMajorId || String(board?.majorId ?? ''),
                              entryYearStart: f.entryYearStart || String(board?.entryYearFrom ?? ''),
                              entryYearEnd: f.entryYearEnd || String(board?.entryYearTo ?? ''),
                              entryTermStart: f.entryTermStart || '1',
                              entryTermEnd: f.entryTermEnd || '3',
                            }));
                          }}
                          className="rounded-lg border border-border px-2 py-1 text-[10px] font-bold hover:bg-muted/50"
                        >
                          + ارائه هدف‌دار
                        </button>
                      </div>
                      {createFor === r.courseId ? (
                        <div className="mt-2 grid grid-cols-2 gap-1 rounded-lg border border-sky-200 bg-sky-50 p-2 text-[10px] dark:border-sky-800 dark:bg-sky-950/30 md:grid-cols-7">
                          <Input className="h-7 text-[11px]" placeholder="گروه" type="number" value={createForm.groupNumber} onChange={(e) => setCreateForm((f) => ({ ...f, groupNumber: Number(e.target.value || 1) }))} />
                          <Input className="h-7 text-[11px]" placeholder="ظرفیت" type="number" value={createForm.capacity} onChange={(e) => setCreateForm((f) => ({ ...f, capacity: Number(e.target.value || 30) }))} />
                          <Input className="h-7 text-[11px]" placeholder="رشته هدف (ID)" value={createForm.targetMajorId} onChange={(e) => setCreateForm((f) => ({ ...f, targetMajorId: e.target.value }))} />
                          <Input className="h-7 text-[11px]" placeholder="ورودی از سال" value={createForm.entryYearStart} onChange={(e) => setCreateForm((f) => ({ ...f, entryYearStart: e.target.value }))} />
                          <select className={selectCls} value={createForm.entryTermStart} onChange={(e) => setCreateForm((f) => ({ ...f, entryTermStart: e.target.value }))}>
                            <option value="1">مهر</option><option value="2">بهمن</option><option value="3">تابستان</option>
                          </select>
                          <Input className="h-7 text-[11px]" placeholder="ورودی تا سال" value={createForm.entryYearEnd} onChange={(e) => setCreateForm((f) => ({ ...f, entryYearEnd: e.target.value }))} />
                          <select className={selectCls} value={createForm.entryTermEnd} onChange={(e) => setCreateForm((f) => ({ ...f, entryTermEnd: e.target.value }))}>
                            <option value="1">مهر</option><option value="2">بهمن</option><option value="3">تابستان</option>
                          </select>
                          <div className="col-span-2 flex justify-end gap-2 md:col-span-7">
                            <Button size="sm" variant="outline" onClick={() => { setCreateFor(null); setEditingOfferingId(null); }}>انصراف</Button>
                            <Button size="sm" disabled={loading} onClick={() => void quickCreate(r.courseId)}>{editingOfferingId ? 'ذخیره تغییرات' : 'ساخت ارائه'}</Button>
                          </div>
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              </div>
            ))}
            <p className="text-[10px] text-muted-foreground">ارائهٔ هدف‌دار از همین تابلو ساخته می‌شود؛ موتور انتخاب واحد فقط ارائه‌های درون چارت و هم‌خوان با نیمسال ورود دانشجو را نشان می‌دهد.</p>
          </CardContent>
        </Card>
      ) : null}

      {candidates.length > 0 ? (
        <Card>
          <CardContent className="pt-4">
            <h4 className="mb-2 text-sm font-extrabold">کاندید‌های کارنامهٔ مرجع (پوشش ≥ ۶۰٪)</h4>
            <div className="overflow-x-auto">
              <table className="w-full text-right text-xs">
                <caption className="sr-only">کاندیدهای کارنامهٔ مرجع</caption>
                <thead>
                  <tr className="text-muted-foreground">
                    <th scope="col" className="p-2">دانشجو</th>
                    <th scope="col" className="p-2">ورودی</th>
                    <th scope="col" className="p-2">پوشش</th>
                    <th scope="col" className="p-2">معدل</th>
                    <th scope="col" className="p-2" />
                  </tr>
                </thead>
                <tbody>
                  {candidates.map((c) => (
                    <tr key={c.studentId} className="border-t border-border/50">
                      <td className="p-2 font-bold">{c.fullName} <span className="font-mono text-muted-foreground" dir="ltr">({c.studentCode})</span></td>
                      <td className="p-2">{faDigits(c.entryYear)}/{c.entryTerm ? faDigits(c.entryTerm) : '—'}</td>
                      <td className="p-2">
                        <span className={`rounded-full px-2 py-0.5 font-black ${c.coveragePercent >= 90 ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                          {faDigits(c.coveragePercent)}٪
                        </span>
                      </td>
                      <td className="p-2">{c.gpa == null ? '—' : faDigits(c.gpa)}</td>
                      <td className="p-2"><Button size="sm" variant="outline" onClick={() => void buildProposal(c.studentId)}>ساخت پیشنهاد</Button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {proposal ? (
        <Card>
          <CardContent className="space-y-3 pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-extrabold">پیشنهاد ترم‌بندی از کارنامهٔ {proposal.candidate.fullName}</h4>
                <p className="text-[10px] text-muted-foreground">پوشش {faDigits(proposal.coveragePercent)}٪ — ذخیره فقط قالب برنامه‌ریزی می‌سازد؛ چارت تغییر نمی‌کند.</p>
              </div>
              <Button size="sm" disabled={saving} onClick={() => void saveTemplate()}>{saving ? 'در حال ذخیره…' : 'ذخیره قالب'}</Button>
            </div>
            {groups.map((g) => {
              const items = [...proposal.items, ...proposal.unmapped].filter((i) => (i.proposedSemester ?? 0) === g);
              return (
                <div key={g} className="rounded-xl border border-border p-3">
                  <div className="mb-2 text-xs font-extrabold">{g === 0 ? 'نامشخص' : `ترم ${faNumber(g)}`}</div>
                  <div className="grid gap-1">
                    {items.map((i) => (
                      <div key={i.courseId} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/40 px-2 py-1.5 text-xs">
                        <span><span className="font-bold">{i.courseTitle}</span> <span className="font-mono text-muted-foreground" dir="ltr">{i.courseCode}</span></span>
                        <span className="text-muted-foreground">
                          {i.roleType} · {faDigits(i.units)} واحد{i.viaEquivalence ? ' · هم‌ارز' : ''}
                          {i.warnings.length ? ` · ⚠ ${i.warnings.join('، ')}` : ''}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
