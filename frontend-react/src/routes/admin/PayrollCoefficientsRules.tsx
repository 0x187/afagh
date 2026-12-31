import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, Pencil, Plus, Scale, Trash2 } from 'lucide-react';
import { useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { faNumber, toEnDigits } from '@/lib/fa';
import {
  createCalculationRule,
  deleteCalculationRule,
  deleteTeachingCoefficient,
  getCalculationRules,
  getTeachingCoefficients,
  saveTeachingCoefficient,
  updateCalculationRule,
  type CalculationRule,
  type CalculationRuleInput,
} from '@/lib/payroll-api';

// ═══ ضرایب تدریس و قواعد محاسبه — port of CoefficientsRulesTab ═══
// Reads: ADMIN/EDU_EXPERT · writes: ADMIN (server-enforced).

const CLASS_MODE_FA: Record<string, string> = {
  ANY: 'هر وضعیت کلاس', WITH_CLASS: 'فقط با کلاس', NO_CLASS: 'فقط بدون کلاس',
};

const num = (s: string): number | null => {
  const v = toEnDigits(s.trim());
  if (!v) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const str = (v: string): string | null => (v.trim() ? v.trim() : null);

type RuleForm = {
  title: string; offeringType: string; professorRole: string; academicRank: string;
  expression: string; departmentId: string; courseType: string; repeatNumber: string;
  flatBase: string; classMode: string; minStudents: string; maxStudents: string;
  perStudentHours: string; isActive: boolean;
};

const emptyRuleForm: RuleForm = {
  title: '', offeringType: '', professorRole: '', academicRank: '', expression: '',
  departmentId: '', courseType: '', repeatNumber: '', flatBase: '', classMode: 'ANY',
  minStudents: '', maxStudents: '', perStudentHours: '', isActive: true,
};

function ruleToForm(r: CalculationRule): RuleForm {
  const s = (v: string | number | null) => (v == null ? '' : String(v));
  return {
    title: r.title ?? '', offeringType: s(r.offeringType), professorRole: s(r.professorRole),
    academicRank: s(r.academicRank), expression: s(r.expression), departmentId: s(r.departmentId),
    courseType: s(r.courseType), repeatNumber: s(r.repeatNumber), flatBase: s(r.flatBase),
    classMode: r.classMode || 'ANY', minStudents: s(r.minStudents), maxStudents: s(r.maxStudents),
    perStudentHours: s(r.perStudentHours), isActive: r.isActive === 1,
  };
}

function formToInput(f: RuleForm): CalculationRuleInput {
  return {
    title: f.title.trim(),
    offeringType: str(f.offeringType), professorRole: str(f.professorRole),
    academicRank: str(f.academicRank), expression: str(f.expression),
    departmentId: num(f.departmentId), courseType: str(f.courseType),
    repeatNumber: num(f.repeatNumber), flatBase: num(f.flatBase),
    classMode: f.classMode, minStudents: num(f.minStudents), maxStudents: num(f.maxStudents),
    perStudentHours: num(f.perStudentHours), isActive: f.isActive ? 1 : 0,
  };
}

export function PayrollCoefficientsRules() {
  const qc = useQueryClient();
  const [msg, setMsg] = useState<string | null>(null);
  const [coefName, setCoefName] = useState('');
  const [coefMult, setCoefMult] = useState('');
  const [editingRule, setEditingRule] = useState<number | null>(null);
  const [ruleForm, setRuleForm] = useState<RuleForm>(emptyRuleForm);
  const [showRuleForm, setShowRuleForm] = useState(false);

  const coefs = useQuery({ queryKey: ['payroll-coefficients'], queryFn: getTeachingCoefficients, staleTime: 30_000 });
  const rules = useQuery({ queryKey: ['payroll-calculation-rules'], queryFn: () => getCalculationRules(true), staleTime: 30_000 });

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ['payroll-coefficients'] });
    void qc.invalidateQueries({ queryKey: ['payroll-calculation-rules'] });
    void qc.invalidateQueries({ queryKey: ['payroll-config'] });
  };
  const onError = (e: Error) => setMsg(`⛔ ${e.message}`);

  const saveCoef = useMutation({
    mutationFn: () => saveTeachingCoefficient(coefName.trim(), num(coefMult) ?? NaN),
    onSuccess: () => { setMsg('✅ ضریب ذخیره شد.'); setCoefName(''); setCoefMult(''); invalidate(); },
    onError,
  });
  const delCoef = useMutation({
    mutationFn: deleteTeachingCoefficient,
    onSuccess: () => { setMsg('✅ ضریب حذف شد.'); invalidate(); },
    onError,
  });
  const saveRule = useMutation({
    mutationFn: () => (editingRule
      ? updateCalculationRule(editingRule, formToInput(ruleForm))
      : createCalculationRule(formToInput(ruleForm)).then(() => undefined)),
    onSuccess: () => {
      setMsg(editingRule ? '✅ قانون محاسبه به‌روزرسانی شد.' : '✅ قانون محاسبه ساخته شد.');
      setEditingRule(null); setRuleForm(emptyRuleForm); setShowRuleForm(false); invalidate();
    },
    onError,
  });
  const delRule = useMutation({
    mutationFn: deleteCalculationRule,
    onSuccess: () => { setMsg('✅ قانون محاسبه حذف شد.'); invalidate(); },
    onError,
  });

  const setF = (k: keyof RuleForm, v: string | boolean) => setRuleForm((f) => ({ ...f, [k]: v }));

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-sm">
          <Scale className="size-4" aria-hidden /> ضرایب تدریس و قواعد محاسبه
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 text-xs">
        {msg ? <div className="rounded-lg border border-border bg-muted/40 px-3 py-2 font-bold">{msg}</div> : null}

        <section className="space-y-2">
          <h3 className="font-black">ضرایب تدریس (teaching_coefficients)</h3>
          {coefs.isLoading ? <Skeleton className="h-20 w-full" /> : coefs.isError ? (
            <p className="text-muted-foreground">دریافت ضرایب ناموفق بود (دسترسی: مدیر/کارشناس آموزشی).</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-right text-[11px]">
                <thead><tr className="border-b border-border text-muted-foreground">
                  <th className="p-1.5">نام ضریب</th><th className="p-1.5 text-center">ضریب</th>
                  <th className="p-1.5 text-center">آستانه/گام جمعی</th><th className="p-1.5">عملیات</th>
                </tr></thead>
                <tbody>
                  {(coefs.data ?? []).map((c) => (
                    <tr key={c.id} className="border-b border-border/40 last:border-0">
                      <td className="p-1.5 font-bold">{c.ruleName}{c.universityId == null ? <Badge variant="outline" className="mr-1 text-[9px]">سراسری</Badge> : null}</td>
                      <td className="p-1.5 text-center font-mono">{faNumber(c.multiplier)}</td>
                      <td className="p-1.5 text-center text-muted-foreground">
                        {c.minStudents != null ? `${faNumber(c.minStudents)} نفر · گام ${faNumber(c.stepSize ?? 0)} · +${faNumber(c.stepIncrement ?? 0)}` : '—'}
                      </td>
                      <td className="p-1.5">
                        <div className="flex gap-1">
                          <Button size="sm" variant="outline" className="h-6 text-[10px]"
                            onClick={() => { setCoefName(c.ruleName); setCoefMult(String(c.multiplier)); }}>
                            <Pencil className="size-3" aria-hidden /> ویرایش
                          </Button>
                          <Button size="sm" variant="outline" className="h-6 text-[10px] text-rose-700" disabled={delCoef.isPending}
                            onClick={() => { if (window.confirm(`ضریب «${c.ruleName}» حذف شود؟`)) delCoef.mutate(c.id); }}>
                            <Trash2 className="size-3" aria-hidden /> حذف
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                  {(coefs.data ?? []).length === 0 ? (
                    <tr><td colSpan={4} className="p-3 text-center text-muted-foreground">ضریبی ثبت نشده است.</td></tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Input value={coefName} onChange={(e) => setCoefName(e.target.value)} placeholder="نام ضریب (مثل ضریب درس عملی)" className="h-8 min-w-52 flex-1 text-[11px]" />
            <Input value={coefMult} onChange={(e) => setCoefMult(e.target.value)} placeholder="ضریب (۰ تا ۹٫۹۹)" className="h-8 w-32 text-[11px]" dir="ltr" inputMode="decimal" />
            <Button size="sm" className="h-8 text-[11px]" disabled={saveCoef.isPending || !coefName.trim() || num(coefMult) == null}
              onClick={() => saveCoef.mutate()}>
              {saveCoef.isPending ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Plus className="size-3.5" aria-hidden />}
              ذخیرهٔ ضریب
            </Button>
          </div>
        </section>

        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="font-black">قواعد محاسبه (payroll_calculation_rules)</h3>
            <Button size="sm" variant="outline" className="h-7 text-[11px]"
              onClick={() => { setEditingRule(null); setRuleForm(emptyRuleForm); setShowRuleForm((v) => !v); }}>
              <Plus className="size-3.5" aria-hidden /> قانون جدید
            </Button>
          </div>
          {rules.isLoading ? <Skeleton className="h-20 w-full" /> : rules.isError ? (
            <p className="text-muted-foreground">دریافت قواعد محاسبه ناموفق بود.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-right text-[11px]">
                <thead><tr className="border-b border-border text-muted-foreground">
                  <th className="p-1.5">عنوان</th><th className="p-1.5">ابعاد</th><th className="p-1.5">فرمول</th>
                  <th className="p-1.5 text-center">وضعیت</th><th className="p-1.5">عملیات</th>
                </tr></thead>
                <tbody>
                  {(rules.data ?? []).map((r) => (
                    <tr key={r.id} className="border-b border-border/40 last:border-0">
                      <td className="p-1.5 font-bold">{r.title ?? '—'}{r.universityId == null ? <Badge variant="outline" className="mr-1 text-[9px]">سراسری</Badge> : null}</td>
                      <td className="p-1.5 text-muted-foreground">
                        {[r.offeringType, r.professorRole, r.academicRank, r.courseType,
                          r.departmentId != null ? `گروه ${faNumber(r.departmentId)}` : null,
                          r.repeatNumber != null ? `تکرار ${faNumber(r.repeatNumber)}` : null,
                          CLASS_MODE_FA[r.classMode] ?? r.classMode,
                          r.minStudents != null || r.maxStudents != null
                            ? `${faNumber(r.minStudents ?? 0)} تا ${r.maxStudents != null ? faNumber(r.maxStudents) : '∞'} دانشجو` : null,
                        ].filter(Boolean).join(' · ') || '—'}
                      </td>
                      <td className="p-1.5 font-mono" dir="ltr">{r.expression ?? '—'}</td>
                      <td className="p-1.5 text-center">{r.isActive === 1
                        ? <Badge className="bg-emerald-600 text-white">فعال</Badge>
                        : <Badge variant="outline">غیرفعال</Badge>}</td>
                      <td className="p-1.5">
                        <div className="flex gap-1">
                          <Button size="sm" variant="outline" className="h-6 text-[10px]"
                            onClick={() => { setEditingRule(r.id); setRuleForm(ruleToForm(r)); setShowRuleForm(true); }}>
                            <Pencil className="size-3" aria-hidden /> ویرایش
                          </Button>
                          <Button size="sm" variant="outline" className="h-6 text-[10px] text-rose-700" disabled={delRule.isPending}
                            onClick={() => { if (window.confirm(`قانون «${r.title ?? r.id}» حذف شود؟`)) delRule.mutate(r.id); }}>
                            <Trash2 className="size-3" aria-hidden /> حذف
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                  {(rules.data ?? []).length === 0 ? (
                    <tr><td colSpan={5} className="p-3 text-center text-muted-foreground">قانونی ثبت نشده است.</td></tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          )}

          {showRuleForm ? (
            <div className="space-y-2 rounded-xl border border-border bg-muted/30 p-3">
              <p className="font-black">{editingRule ? 'ویرایش قانون محاسبه' : 'قانون محاسبهٔ جدید'}</p>
              <div className="grid gap-2 sm:grid-cols-3">
                <Input value={ruleForm.title} onChange={(e) => setF('title', e.target.value)} placeholder="عنوان قانون *" className="h-8 text-[11px]" />
                <Input value={ruleForm.expression} onChange={(e) => setF('expression', e.target.value)} placeholder="فرمول (UN * RT * CF)" className="h-8 font-mono text-[11px]" dir="ltr" />
                <select value={ruleForm.classMode} onChange={(e) => setF('classMode', e.target.value)}
                  className="h-8 rounded-md border border-border bg-background px-2 text-[11px]" aria-label="وضعیت کلاس">
                  {Object.entries(CLASS_MODE_FA).map(([v, label]) => <option key={v} value={v}>{label}</option>)}
                </select>
                <Input value={ruleForm.offeringType} onChange={(e) => setF('offeringType', e.target.value)} placeholder="نوع ارائه (خالی = همه)" className="h-8 text-[11px]" dir="ltr" />
                <Input value={ruleForm.professorRole} onChange={(e) => setF('professorRole', e.target.value)} placeholder="نقش استاد (خالی = همه)" className="h-8 text-[11px]" dir="ltr" />
                <Input value={ruleForm.academicRank} onChange={(e) => setF('academicRank', e.target.value)} placeholder="مرتبهٔ علمی (خالی = همه)" className="h-8 text-[11px]" />
                <Input value={ruleForm.courseType} onChange={(e) => setF('courseType', e.target.value)} placeholder="نوع درس (خالی = همه)" className="h-8 text-[11px]" />
                <Input value={ruleForm.departmentId} onChange={(e) => setF('departmentId', e.target.value)} placeholder="شناسهٔ گروه (خالی = همه)" className="h-8 text-[11px]" dir="ltr" inputMode="numeric" />
                <Input value={ruleForm.repeatNumber} onChange={(e) => setF('repeatNumber', e.target.value)} placeholder="دفعهٔ تدریس ۱ تا ۲۰" className="h-8 text-[11px]" dir="ltr" inputMode="numeric" />
                <Input value={ruleForm.minStudents} onChange={(e) => setF('minStudents', e.target.value)} placeholder="حداقل دانشجو" className="h-8 text-[11px]" dir="ltr" inputMode="numeric" />
                <Input value={ruleForm.maxStudents} onChange={(e) => setF('maxStudents', e.target.value)} placeholder="حداکثر دانشجو" className="h-8 text-[11px]" dir="ltr" inputMode="numeric" />
                <Input value={ruleForm.flatBase} onChange={(e) => setF('flatBase', e.target.value)} placeholder="مبلغ مبنا F (ریال)" className="h-8 text-[11px]" dir="ltr" inputMode="numeric" />
                <Input value={ruleForm.perStudentHours} onChange={(e) => setF('perStudentHours', e.target.value)} placeholder="ساعت به‌ازای دانشجو" className="h-8 text-[11px]" dir="ltr" inputMode="decimal" />
                <label className="flex items-center gap-2 text-[11px] font-bold">
                  <input type="checkbox" className="size-4" checked={ruleForm.isActive}
                    onChange={(e) => setF('isActive', e.target.checked)} />
                  فعال
                </label>
              </div>
              <p className="text-[10px] text-muted-foreground">
                متغیرهای فرمول: TH ساعت نظری · PH ساعت عملی · WH کارگاهی · UN واحد · ST دانشجو · RT نرخ · CF ضریب جمعی · BS مبلغ مبنا · HR ساعت دانشجویی
              </p>
              <div className="flex gap-2">
                <Button size="sm" className="h-8 text-[11px]" disabled={saveRule.isPending || !ruleForm.title.trim()}
                  onClick={() => saveRule.mutate()}>
                  {saveRule.isPending ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
                  {editingRule ? 'ذخیرهٔ تغییرات' : 'ساخت قانون'}
                </Button>
                <Button size="sm" variant="ghost" className="h-8 text-[11px]"
                  onClick={() => { setShowRuleForm(false); setEditingRule(null); setRuleForm(emptyRuleForm); }}>
                  انصراف
                </Button>
              </div>
            </div>
          ) : null}
        </section>
      </CardContent>
    </Card>
  );
}
