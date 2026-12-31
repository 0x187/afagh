import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, Loader2, Pencil, Plus, Unlink, Users } from 'lucide-react';
import { useMemo, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import {
  assignOrphans,
  createDepartment,
  getDepartmentContent,
  getDepartmentsOrg,
  getOrphanCourses,
  getOrphanMajors,
  setDepartmentHead,
  setFacultyCode,
  setStaffDepartment,
  unassignFromDepartment,
  updateDepartment,
  type OrgDepartment,
} from '@/lib/admin-api';
import { faNumber } from '@/lib/fa';

// ═══ مدیریت سازمانی گروه‌ها — port of admin/departments (ADMIN/VICE_EDU) ═══

type DeptForm = { name: string; facultyId: number; code: string; kind: string; isActive: boolean; headStaffId: number | null };
const selectCls = 'h-8 rounded-md border border-border bg-background px-2 text-[11px]';
const emptyForm: DeptForm = { name: '', facultyId: 0, code: '', kind: 'ACADEMIC', isActive: true, headStaffId: null };

export function AdminDepartmentsPage() {
  const qc = useQueryClient();
  const [msg, setMsg] = useState<string | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState<DeptForm>(emptyForm);
  const [contentDept, setContentDept] = useState<number | null>(null);
  const [staffSearch, setStaffSearch] = useState('');
  const [orphanKind, setOrphanKind] = useState<'courses' | 'majors'>('courses');
  const [orphanQ, setOrphanQ] = useState('');
  const [orphanPage, setOrphanPage] = useState(1);
  const [orphanTarget, setOrphanTarget] = useState<number>(0);
  const [orphanSelected, setOrphanSelected] = useState<number[]>([]);
  const [facultyCodes, setFacultyCodes] = useState<Record<number, string>>({});

  const { data, isLoading, isError } = useQuery({
    queryKey: ['admin-departments-org'], queryFn: getDepartmentsOrg, staleTime: 30_000,
  });
  const content = useQuery({
    queryKey: ['admin-department-content', contentDept],
    queryFn: () => getDepartmentContent(contentDept ?? 0),
    enabled: contentDept != null,
  });
  const orphans = useQuery({
    queryKey: ['admin-department-orphans', orphanKind, orphanQ, orphanPage],
    queryFn: async (): Promise<{ rows: { id: number; code: string | null; label: string }[]; total: number; page: number; per: number }> => {
      if (orphanKind === 'courses') {
        const r = await getOrphanCourses(orphanQ, orphanPage);
        return { ...r, rows: r.rows.map((c) => ({ id: c.id, code: c.code, label: c.title })) };
      }
      const r = await getOrphanMajors(orphanQ, orphanPage);
      return { ...r, rows: r.rows.map((m) => ({ id: m.id, code: m.code, label: m.name })) };
    },
    staleTime: 10_000,
  });

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ['admin-departments-org'] });
    void qc.invalidateQueries({ queryKey: ['admin-department-content'] });
    void qc.invalidateQueries({ queryKey: ['admin-department-orphans'] });
    void qc.invalidateQueries({ queryKey: ['admin-departments'] });
  };
  const onError = (e: Error) => setMsg(`⛔ ${e.message}`);
  const ok = (m: string) => () => { setMsg(m); invalidate(); };

  const saveDept = useMutation({
    mutationFn: () => (editing ? updateDepartment(editing, form) : createDepartment(form).then(() => undefined)),
    onSuccess: () => {
      setMsg(editing ? '✅ گروه به‌روزرسانی شد.' : '✅ گروه ساخته شد.');
      setEditing(null); setShowForm(false); setForm(emptyForm); invalidate();
    },
    onError,
  });
  const headMut = useMutation({
    mutationFn: ({ deptId, staffId }: { deptId: number; staffId: number | null }) => setDepartmentHead(deptId, staffId),
    onSuccess: ok('✅ مدیر گروه تعیین شد (نقش DEP_HEAD خودکار مدیریت می‌شود).'), onError,
  });
  const staffDeptMut = useMutation({
    mutationFn: ({ staffId, deptId }: { staffId: number; deptId: number | null }) => setStaffDepartment(staffId, deptId),
    onSuccess: ok('✅ عضویت کارمند به‌روزرسانی شد.'), onError,
  });
  const facultyCodeMut = useMutation({
    mutationFn: ({ facultyId, code }: { facultyId: number; code: string }) => setFacultyCode(facultyId, code),
    onSuccess: ok('✅ کد دانشکده ذخیره شد.'), onError,
  });
  const assignMut = useMutation({
    mutationFn: ({ all }: { all: boolean }) => assignOrphans(orphanTarget, orphanKind, orphanSelected, all),
    onSuccess: (moved) => { setMsg(`✅ ${faNumber(moved)} مورد به گروه مقصد متصل شد.`); setOrphanSelected([]); invalidate(); },
    onError,
  });
  const unassignMut = useMutation({
    mutationFn: ({ kind, id }: { kind: 'course' | 'major'; id: number }) => unassignFromDepartment(kind, id),
    onSuccess: ok('✅ از گروه جدا شد.'), onError,
  });

  const staffList = useMemo(() => {
    const all = data?.staff ?? [];
    const q = staffSearch.trim();
    return (q ? all.filter((s) => s.name.includes(q) || (s.staffCode ?? '').includes(q)) : all).slice(0, 50);
  }, [data, staffSearch]);

  if (isLoading) return <Skeleton className="h-64 w-full" />;
  if (isError || !data) {
    return <Card><CardContent className="py-8 text-center text-sm text-muted-foreground">دریافت گروه‌های آموزشی ناموفق بود (دسترسی: مدیر/معاونت آموزشی).</CardContent></Card>;
  }

  const startEdit = (d: OrgDepartment) => {
    setEditing(d.id);
    setForm({ name: d.name, facultyId: d.facultyId, code: d.code ?? '', kind: d.kind, isActive: d.isActive, headStaffId: d.headStaffId });
    setShowForm(true);
  };

  return (
    <div className="space-y-4">
      <Card className="border-0 bg-gradient-to-l from-indigo-800 to-sky-700 text-white">
        <CardContent className="p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h1 className="text-base font-black">دانشکده‌ها و گروه‌های آموزشی</h1>
              <p className="mt-0.5 text-xs text-indigo-100">
                {faNumber(data.faculties.length)} دانشکده · {faNumber(data.departments.length)} گروه ·
                دروس بی‌گروه: {faNumber(data.orphanCourses)} · رشته‌های بی‌گروه: {faNumber(data.orphanMajors)}
              </p>
            </div>
            <Button size="sm" className="bg-white/15 text-white hover:bg-white/25"
              onClick={() => { setEditing(null); setForm({ ...emptyForm, facultyId: data.faculties[0]?.id ?? 0 }); setShowForm((v) => !v); }}>
              <Plus className="size-4" aria-hidden /> گروه جدید
            </Button>
          </div>
        </CardContent>
      </Card>

      {msg ? <div className="rounded-xl border border-border bg-card px-4 py-2 text-xs font-bold shadow-xs">{msg}</div> : null}

      {showForm ? (
        <Card><CardContent className="space-y-2 p-4 text-xs">
          <p className="font-black">{editing ? 'ویرایش گروه' : 'ساخت گروه جدید'}</p>
          <div className="flex flex-wrap items-center gap-2">
            <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="نام گروه *" className="h-8 min-w-48 flex-1 text-[11px]" />
            <select value={form.facultyId} onChange={(e) => setForm({ ...form, facultyId: Number(e.target.value) })}
              className={selectCls} aria-label="دانشکده">
              <option value={0}>دانشکده را انتخاب کنید</option>
              {data.faculties.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
            </select>
            <Input value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })}
              placeholder="کد گروه (یکتا)" className="h-8 w-32 text-[11px]" dir="ltr" />
            <select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}
              className={selectCls} aria-label="نوع گروه">
              <option value="ACADEMIC">گروه آموزشی</option>
              <option value="GENERAL">دروس عمومی و مشترک</option>
            </select>
            {!editing ? (
              <select value={form.headStaffId ?? ''} aria-label="مدیر گروه"
                onChange={(e) => setForm({ ...form, headStaffId: e.target.value ? Number(e.target.value) : null })}
                className={selectCls}>
                <option value="">بدون مدیر</option>
                {data.staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            ) : (
              <label className="flex items-center gap-2 font-bold">
                <input type="checkbox" className="size-4" checked={form.isActive}
                  onChange={(e) => setForm({ ...form, isActive: e.target.checked })} /> فعال
              </label>
            )}
            <Button size="sm" className="h-8 text-[11px]" disabled={saveDept.isPending || !form.name.trim() || !form.facultyId}
              onClick={() => saveDept.mutate()}>
              {saveDept.isPending ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
              {editing ? 'ذخیرهٔ تغییرات' : 'ساخت گروه'}
            </Button>
            <Button size="sm" variant="ghost" className="h-8 text-[11px]" onClick={() => { setShowForm(false); setEditing(null); }}>انصراف</Button>
          </div>
        </CardContent></Card>
      ) : null}

      <div className="grid gap-3 lg:grid-cols-2">
        {data.faculties.map((f) => {
          const deps = data.departments.filter((d) => d.facultyId === f.id);
          return (
            <Card key={f.id}>
              <CardHeader className="pb-2">
                <CardTitle className="flex flex-wrap items-center gap-2 text-sm">
                  <Building2 className="size-4 text-indigo-600" aria-hidden /> {f.name}
                  <span className="flex items-center gap-1">
                    <Input value={facultyCodes[f.id] ?? f.code ?? ''}
                      onChange={(e) => setFacultyCodes({ ...facultyCodes, [f.id]: e.target.value })}
                      placeholder="کد دانشکده" className="h-6 w-24 text-[10px]" dir="ltr" />
                    <Button size="sm" variant="outline" className="h-6 text-[10px]" disabled={facultyCodeMut.isPending}
                      onClick={() => facultyCodeMut.mutate({ facultyId: f.id, code: (facultyCodes[f.id] ?? f.code ?? '').trim() })}>
                      ثبت کد
                    </Button>
                  </span>
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                {deps.length === 0 ? <p className="text-xs text-muted-foreground">گروهی ثبت نشده است.</p> : deps.map((d) => (
                  <div key={d.id} className="space-y-1.5 rounded-lg border border-border bg-muted/30 px-2.5 py-2 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 font-bold">
                        <Users className="size-3.5 text-muted-foreground" aria-hidden /> {d.name}
                        {d.kind === 'GENERAL' ? <Badge variant="outline" className="text-[9px]">عمومی</Badge> : null}
                        {!d.isActive ? <Badge variant="outline" className="text-[9px] text-rose-700">غیرفعال</Badge> : null}
                        {d.code ? <span className="font-mono text-[10px] text-muted-foreground" dir="ltr">{d.code}</span> : null}
                      </span>
                      <span className="text-[10px] text-muted-foreground">
                        اعضا {faNumber(d.members)} · دروس {faNumber(d.coursesCount)} · رشته‌ها {faNumber(d.majorsCount)}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[10px] text-muted-foreground">مدیر: {d.headName ?? '—'}</span>
                      <select value={d.headStaffId ?? ''} aria-label={`مدیر گروه ${d.name}`} className={`${selectCls} h-7 max-w-52`}
                        disabled={headMut.isPending}
                        onChange={(e) => headMut.mutate({ deptId: d.id, staffId: e.target.value ? Number(e.target.value) : null })}>
                        <option value="">بدون مدیر</option>
                        {data.staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                      </select>
                      <Button size="sm" variant="outline" className="h-7 text-[10px]" onClick={() => startEdit(d)}>
                        <Pencil className="size-3" aria-hidden /> ویرایش
                      </Button>
                      <Button size="sm" variant="outline" className="h-7 text-[10px]"
                        onClick={() => setContentDept(contentDept === d.id ? null : d.id)}>
                        دروس و رشته‌ها
                      </Button>
                    </div>
                    {contentDept === d.id ? (
                      <div className="space-y-1 rounded-md bg-background/70 p-2 text-[11px]">
                        {content.isLoading ? <Skeleton className="h-10 w-full" /> : (
                          <>
                            <p className="font-bold">دروس ({faNumber(content.data?.courses.length ?? 0)})</p>
                            {(content.data?.courses ?? []).map((c) => (
                              <div key={c.id} className="flex items-center justify-between gap-2">
                                <span>{c.title} <span className="font-mono text-[9px] text-muted-foreground" dir="ltr">{c.code}</span></span>
                                <button type="button" className="flex items-center gap-0.5 font-bold text-rose-700"
                                  onClick={() => unassignMut.mutate({ kind: 'course', id: c.id })}>
                                  <Unlink className="size-3" aria-hidden /> جدا کردن
                                </button>
                              </div>
                            ))}
                            <p className="pt-1 font-bold">رشته‌ها ({faNumber(content.data?.majors.length ?? 0)})</p>
                            {(content.data?.majors ?? []).map((m) => (
                              <div key={m.id} className="flex items-center justify-between gap-2">
                                <span>{m.name} {m.code ? <span className="font-mono text-[9px] text-muted-foreground" dir="ltr">{m.code}</span> : null}</span>
                                <button type="button" className="flex items-center gap-0.5 font-bold text-rose-700"
                                  onClick={() => unassignMut.mutate({ kind: 'major', id: m.id })}>
                                  <Unlink className="size-3" aria-hidden /> جدا کردن
                                </button>
                              </div>
                            ))}
                          </>
                        )}
                      </div>
                    ) : null}
                  </div>
                ))}
              </CardContent>
            </Card>
          );
        })}
      </div>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">انتساب کارمند به گروه</CardTitle></CardHeader>
        <CardContent className="space-y-2 text-xs">
          <Input value={staffSearch} onChange={(e) => setStaffSearch(e.target.value)}
            placeholder="جست‌وجوی کارمند (نام یا کد پرسنلی)…" className="h-8 max-w-sm text-[11px]" />
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-right text-[11px]">
              <thead><tr className="border-b border-border text-muted-foreground">
                <th className="p-1.5">کارمند</th><th className="p-1.5">مرتبه</th><th className="p-1.5">گروه فعلی</th><th className="p-1.5">انتساب به</th>
              </tr></thead>
              <tbody>
                {staffList.map((s) => (
                  <tr key={s.id} className="border-b border-border/40 last:border-0">
                    <td className="p-1.5 font-bold">{s.name} {s.staffCode ? <span className="font-mono text-[9px] text-muted-foreground" dir="ltr">{s.staffCode}</span> : null}</td>
                    <td className="p-1.5">{s.rank ?? '—'}</td>
                    <td className="p-1.5">{s.deptName ?? 'بدون گروه'}</td>
                    <td className="p-1.5">
                      <select value={s.deptId ?? ''} aria-label={`گروه ${s.name}`} className={`${selectCls} h-7 max-w-52`}
                        disabled={staffDeptMut.isPending}
                        onChange={(e) => staffDeptMut.mutate({ staffId: s.id, deptId: e.target.value ? Number(e.target.value) : null })}>
                        <option value="">بدون گروه</option>
                        {data.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">{orphanKind === 'courses' ? 'دروس یتیم (بی‌گروه)' : 'رشته‌های بی‌گروه'} — تعیین تکلیف</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <select value={orphanKind} aria-label="نوع"
              onChange={(e) => { setOrphanKind(e.target.value as 'courses' | 'majors'); setOrphanPage(1); setOrphanSelected([]); }}
              className={selectCls}>
              <option value="courses">دروس بی‌گروه ({faNumber(data.orphanCourses)})</option>
              <option value="majors">رشته‌های بی‌گروه ({faNumber(data.orphanMajors)})</option>
            </select>
            <Input value={orphanQ} onChange={(e) => { setOrphanQ(e.target.value); setOrphanPage(1); }}
              placeholder="جست‌وجو (کد یا عنوان)…" className="h-8 min-w-48 flex-1 text-[11px]" />
            <select value={orphanTarget} onChange={(e) => setOrphanTarget(Number(e.target.value))}
              className={selectCls} aria-label="گروه مقصد">
              <option value={0}>گروه مقصد را انتخاب کنید</option>
              {data.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
            <Button size="sm" className="h-8 text-[11px]" disabled={assignMut.isPending || !orphanTarget || orphanSelected.length === 0}
              onClick={() => assignMut.mutate({ all: false })}>
              اتصال انتخاب‌شده‌ها ({faNumber(orphanSelected.length)})
            </Button>
            {orphanKind === 'courses' ? (
              <Button size="sm" variant="outline" className="h-8 text-[11px]" disabled={assignMut.isPending || !orphanTarget}
                onClick={() => { if (window.confirm('همهٔ دروس بی‌گروه به این گروه متصل شوند؟')) assignMut.mutate({ all: true }); }}>
                اتصال همهٔ دروس یتیم
              </Button>
            ) : null}
          </div>
          {orphans.isLoading ? <Skeleton className="h-24 w-full" /> : (
            <>
              <div className="space-y-1">
                {(orphans.data?.rows ?? []).map((r) => (
                  <label key={r.id} className="flex items-center gap-2 rounded-md border border-border/60 px-2 py-1.5">
                    <input type="checkbox" className="size-4" checked={orphanSelected.includes(r.id)}
                      onChange={(e) => setOrphanSelected((sel) => (e.target.checked ? [...sel, r.id] : sel.filter((x) => x !== r.id)))} />
                    <span className="font-bold">{r.label}</span>
                    {r.code ? <span className="font-mono text-[10px] text-muted-foreground" dir="ltr">{r.code}</span> : null}
                  </label>
                ))}
                {(orphans.data?.rows ?? []).length === 0 ? (
                  <p className="py-3 text-center text-muted-foreground">مورد بی‌گروهی یافت نشد. 🎉</p>
                ) : null}
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">مجموع: {faNumber(orphans.data?.total ?? 0)} · صفحهٔ {faNumber(orphanPage)}</span>
                <div className="flex gap-1">
                  <Button size="sm" variant="outline" className="h-7 text-[10px]" disabled={orphanPage <= 1}
                    onClick={() => setOrphanPage((p) => Math.max(1, p - 1))}>قبلی</Button>
                  <Button size="sm" variant="outline" className="h-7 text-[10px]"
                    disabled={orphanPage * (orphans.data?.per ?? 20) >= (orphans.data?.total ?? 0)}
                    onClick={() => setOrphanPage((p) => p + 1)}>بعدی</Button>
                </div>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
