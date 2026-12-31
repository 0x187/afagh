import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BookPlus, Save, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import {
  addCurriculumEditCourse,
  bulkAddCurriculumEditCourses,
  deleteCurriculumEditVersion,
  getCurriculumEditData,
  saveCurriculumEditRules,
  syncCurriculumEditRequisites,
  updateCurriculumEditMeta,
  type CurriculumEditAddInput,
} from '@/lib/curriculum-edit-api';
import {
  buildCurriculumRule,
  CURRICULUM_ROLE_LABELS,
  CURRICULUM_ROLE_OPTIONS,
  curriculumRuleText,
  deriveCurriculumRole,
  emptyCurriculumRuleRow,
  flattenCurriculumRule,
  type CurriculumRuleRow,
} from '@/lib/curriculum-edit-core';
import { faDigits, faNumber, toEnDigits } from '@/lib/fa';
import { getBankCourses, type BankCourse } from '@/lib/grade-codes-api';

type MetaForm = {
  title: string;
  versionCode: string;
  trackId: string;
  entryYearFrom: string;
  entryYearTo: string;
  effectiveFrom: string;
  effectiveTo: string;
  totalRequiredUnits: string;
  maxUnitsPerTerm: string;
  minRoleUnits: Record<string, string>;
};

const EMPTY_META: MetaForm = {
  title: '',
  versionCode: '',
  trackId: '',
  entryYearFrom: '',
  entryYearTo: '',
  effectiveFrom: '',
  effectiveTo: '',
  totalRequiredUnits: '',
  maxUnitsPerTerm: '',
  minRoleUnits: {},
};

function numberOrNull(value: string): number | null {
  const normalized = toEnDigits(value.trim());
  return normalized ? Number(normalized) : null;
}

export function CurriculumEditPanel({
  versionId,
  onChanged,
  onDeleted,
}: {
  versionId: number;
  onChanged: () => Promise<void>;
  onDeleted: (message: string) => Promise<void>;
}) {
  const qc = useQueryClient();
  const edit = useQuery({
    queryKey: ['curriculum-edit', versionId],
    queryFn: () => getCurriculumEditData(versionId),
    enabled: versionId > 0,
    staleTime: 10_000,
  });
  const [meta, setMeta] = useState<MetaForm>(EMPTY_META);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [bankQuery, setBankQuery] = useState('');
  const [bankSearch, setBankSearch] = useState('');
  const [selectedBank, setSelectedBank] = useState<Record<number, BankCourse>>({});
  const [addRole, setAddRole] = useState('');
  const [addSemester, setAddSemester] = useState('');
  const [addFlags, setAddFlags] = useState({ required: true, elective: false, graduation: false, autoCoreq: false });
  const [addMinGrade, setAddMinGrade] = useState('');
  const [addPassCode, setAddPassCode] = useState('');
  const [addFailCode, setAddFailCode] = useState('');
  const [ruleCourseId, setRuleCourseId] = useState<number | null>(null);
  const [prereqOperator, setPrereqOperator] = useState<'AND' | 'OR'>('AND');
  const [coreqOperator, setCoreqOperator] = useState<'AND' | 'OR'>('AND');
  const [prereqRows, setPrereqRows] = useState<CurriculumRuleRow[]>([]);
  const [coreqRows, setCoreqRows] = useState<CurriculumRuleRow[]>([]);
  const [complexWarning, setComplexWarning] = useState('');
  const [ruleMinGrade, setRuleMinGrade] = useState('');
  const [rulePassCode, setRulePassCode] = useState('');
  const [ruleFailCode, setRuleFailCode] = useState('');
  const [syncOverwrite, setSyncOverwrite] = useState(false);

  const bank = useQuery({
    queryKey: ['curriculum-edit-bank', bankSearch],
    queryFn: () => getBankCourses(bankSearch, 1, 50),
    enabled: bankSearch.length > 0,
  });

  const [metaSource, setMetaSource] = useState('');
  const nextMetaSource = JSON.stringify(edit.data?.version ?? null);
  if (edit.data && metaSource !== nextMetaSource) {
    const v = edit.data.version;
    setMetaSource(nextMetaSource);
    setMeta({
      title: v.title,
      versionCode: v.versionCode,
      trackId: v.trackId == null ? '' : String(v.trackId),
      entryYearFrom: String(v.entryYearFrom),
      entryYearTo: v.entryYearTo == null ? '' : String(v.entryYearTo),
      effectiveFrom: v.effectiveFrom ?? '',
      effectiveTo: v.effectiveTo ?? '',
      totalRequiredUnits: String(v.totalRequiredUnits),
      maxUnitsPerTerm: v.maxUnitsPerTerm == null ? '' : String(v.maxUnitsPerTerm),
      minRoleUnits: Object.fromEntries(
        CURRICULUM_ROLE_OPTIONS.map((role) => [role.value, v.minRoleUnits[role.value] == null ? '' : String(v.minRoleUnits[role.value])]),
      ),
    });
  }

  const selectedRuleCourse = useMemo(() => {
    const courses = edit.data?.courses ?? [];
    return courses.find((course) => course.courseId === ruleCourseId) ?? courses[0] ?? null;
  }, [edit.data, ruleCourseId]);

  const [ruleSource, setRuleSource] = useState('');
  const nextRuleSource = JSON.stringify({
    course: selectedRuleCourse,
    rules: edit.data?.rules.filter((rule) => rule.courseId === selectedRuleCourse?.courseId) ?? [],
  });
  if (edit.data && selectedRuleCourse && ruleSource !== nextRuleSource) {
    setRuleSource(nextRuleSource);
    const prereq = edit.data.rules.find((rule) => rule.courseId === selectedRuleCourse.courseId && rule.ruleType === 'PREREQ');
    const coreq = edit.data.rules.find((rule) => rule.courseId === selectedRuleCourse.courseId && rule.ruleType === 'COREQ');
    const flatPrereq = flattenCurriculumRule(prereq?.logicTree);
    const flatCoreq = flattenCurriculumRule(coreq?.logicTree);
    setPrereqOperator(flatPrereq.operator);
    setCoreqOperator(flatCoreq.operator);
    setPrereqRows(flatPrereq.rows);
    setCoreqRows(flatCoreq.rows);
    const warnings: string[] = [];
    if (prereq?.error) warnings.push(`پیش‌نیاز فعلی خوانا نیست: ${prereq.error}`);
    if (coreq?.error) warnings.push(`هم‌نیاز فعلی خوانا نیست: ${coreq.error}`);
    if (flatPrereq.complex) warnings.push(`پیش‌نیاز تو‌در‌تو است: ${curriculumRuleText(prereq?.logicTree)}`);
    if (flatCoreq.complex) warnings.push(`هم‌نیاز تو‌در‌تو است: ${curriculumRuleText(coreq?.logicTree)}`);
    setComplexWarning(warnings.join(' '));
    setRuleMinGrade(selectedRuleCourse.minGrade == null ? '' : String(selectedRuleCourse.minGrade));
    setRulePassCode(selectedRuleCourse.passGradeStatusCode ?? '');
    setRuleFailCode(selectedRuleCourse.failGradeStatusCode ?? '');
  }

  const refresh = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['curriculum-edit', versionId] }),
      onChanged(),
    ]);
  };

  const metaMut = useMutation({
    mutationFn: () => {
      const status = edit.data?.version.status;
      if (status !== 'DRAFT') {
        return updateCurriculumEditMeta(versionId, {
          entryYearFrom: Number(toEnDigits(meta.entryYearFrom)),
          entryYearTo: numberOrNull(meta.entryYearTo),
        });
      }
      const minRoleUnits: Record<string, number> = {};
      for (const role of CURRICULUM_ROLE_OPTIONS) {
        const value = meta.minRoleUnits[role.value]?.trim();
        if (value) minRoleUnits[role.value] = Number(toEnDigits(value));
      }
      return updateCurriculumEditMeta(versionId, {
        title: meta.title.trim(),
        versionCode: meta.versionCode.trim(),
        trackId: meta.trackId ? Number(meta.trackId) : null,
        entryYearFrom: Number(toEnDigits(meta.entryYearFrom)),
        entryYearTo: numberOrNull(meta.entryYearTo),
        effectiveFrom: meta.effectiveFrom.trim() || null,
        effectiveTo: meta.effectiveTo.trim() || null,
        totalRequiredUnits: Number(toEnDigits(meta.totalRequiredUnits)),
        maxUnitsPerTerm: numberOrNull(meta.maxUnitsPerTerm),
        minRoleUnits,
      });
    },
    onSuccess: async () => {
      setMsg({ kind: 'ok', text: 'متادیتای نسخه ذخیره شد.' });
      await refresh();
    },
    onError: (e: Error) => setMsg({ kind: 'err', text: e.message }),
  });

  const deleteMut = useMutation({
    mutationFn: () => deleteCurriculumEditVersion(versionId),
    onSuccess: async (result) => {
      await qc.invalidateQueries({ queryKey: ['curriculum-edit', versionId] });
      await onDeleted(result.message);
    },
    onError: (e: Error) => setMsg({ kind: 'err', text: e.message }),
  });

  const buildAddInput = (course: BankCourse): CurriculumEditAddInput => ({
    courseId: course.id,
    roleType: addRole || deriveCurriculumRole(course.courseType),
    recommendedSemester: addSemester ? Number(addSemester) : null,
    isRequired: addFlags.required ? 1 : 0,
    isElective: addFlags.elective ? 1 : 0,
    isGraduationRequired: addFlags.graduation ? 1 : 0,
    autoCorequisiteAllowed: addFlags.autoCoreq ? 1 : 0,
    minGrade: numberOrNull(addMinGrade),
    passGradeStatusCode: addPassCode || null,
    failGradeStatusCode: addFailCode || null,
  });

  const addMut = useMutation({
    mutationFn: async () => {
      const courses = Object.values(selectedBank);
      if (courses.length === 0) throw new Error('دست‌کم یک درس از بانک انتخاب کنید.');
      return courses.length === 1
        ? addCurriculumEditCourse(versionId, buildAddInput(courses[0]))
        : bulkAddCurriculumEditCourses(versionId, courses.map(buildAddInput));
    },
    onSuccess: async (result) => {
      setMsg({ kind: 'ok', text: result.message });
      setSelectedBank({});
      await refresh();
    },
    onError: (e: Error) => setMsg({ kind: 'err', text: e.message }),
  });

  const rulesMut = useMutation({
    mutationFn: () => {
      if (!selectedRuleCourse) throw new Error('درسی برای ویرایش قواعد انتخاب نشده است.');
      if (complexWarning && !window.confirm(`${complexWarning}\n\nذخیرهٔ فرم ساده، درخت فعلی را جایگزین می‌کند. ادامه می‌دهید؟`)) {
        throw new Error('ذخیرهٔ قواعد لغو شد.');
      }
      return saveCurriculumEditRules(versionId, {
        courseId: selectedRuleCourse.courseId,
        prereq: buildCurriculumRule(prereqOperator, prereqRows),
        coreq: buildCurriculumRule(coreqOperator, coreqRows),
        minGrade: numberOrNull(ruleMinGrade),
        passGradeStatusCode: rulePassCode || null,
        failGradeStatusCode: ruleFailCode || null,
      });
    },
    onSuccess: async (result) => {
      setMsg({ kind: 'ok', text: result.message });
      await refresh();
    },
    onError: (e: Error) => setMsg({ kind: 'err', text: e.message }),
  });

  const syncMut = useMutation({
    mutationFn: () => syncCurriculumEditRequisites(versionId, syncOverwrite),
    onSuccess: async (result) => {
      setMsg({
        kind: 'ok',
        text: `${result.message}${result.unknownCodes.length ? ` کدهای ناشناخته: ${result.unknownCodes.join('، ')}` : ''}`,
      });
      await refresh();
    },
    onError: (e: Error) => setMsg({ kind: 'err', text: e.message }),
  });

  if (edit.isLoading) return <Skeleton className="h-64 w-full" />;
  if (edit.isError || !edit.data) {
    return (
      <Card>
        <CardContent className="py-6 text-xs text-muted-foreground">
          {edit.error instanceof Error ? edit.error.message : 'دریافت ویرایش کامل برنامهٔ درسی ناموفق بود.'}
        </CardContent>
      </Card>
    );
  }

  const data = edit.data;
  const version = data.version;
  const isDraft = version.status === 'DRAFT';
  const existingCourseIds = new Set(data.courses.map((course) => course.courseId));

  return (
    <div className="space-y-4">
      {msg ? (
        <div className={`rounded-xl border px-3 py-2 text-xs font-bold ${msg.kind === 'ok' ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200' : 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200'}`}>
          {msg.text}
        </div>
      ) : null}

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex flex-wrap items-center gap-2 text-sm">
            ویرایش کامل متادیتا
            <Badge variant="secondary" className="text-[9px]">{version.status}</Badge>
            <span className="text-[10px] font-normal text-muted-foreground">
              {version.majorName} · {faNumber(version.courseCount)} درس · {faNumber(version.ruleCount)} قاعده
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {!isDraft ? (
            <p className="text-[11px] text-muted-foreground">در وضعیت غیر DRAFT فقط بازهٔ سال ورودی قابل ویرایش است؛ بقیهٔ فیلدها غیرفعال‌اند و ارسال نمی‌شوند.</p>
          ) : null}
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="عنوان نسخه">
              <Input value={meta.title} disabled={!isDraft} onChange={(e) => setMeta({ ...meta, title: e.target.value })} className="h-8" />
            </Field>
            <Field label="کد نسخه">
              <Input value={meta.versionCode} disabled={!isDraft} onChange={(e) => setMeta({ ...meta, versionCode: e.target.value })} className="h-8" dir="ltr" />
            </Field>
            <Field label="گرایش">
              <select value={meta.trackId} disabled={!isDraft} onChange={(e) => setMeta({ ...meta, trackId: e.target.value })} className="h-8 w-full rounded-md border border-input bg-card px-2 text-[11px]">
                <option value="">بدون گرایش</option>
                {data.tracks.map((track) => <option key={track.id} value={track.id}>{track.title}{track.code ? ` (${track.code})` : ''}</option>)}
              </select>
            </Field>
            <Field label="ورودی از">
              <Input value={meta.entryYearFrom} onChange={(e) => setMeta({ ...meta, entryYearFrom: e.target.value })} className="h-8" inputMode="numeric" />
            </Field>
            <Field label="ورودی تا (خالی = بدون پایان)">
              <Input value={meta.entryYearTo} onChange={(e) => setMeta({ ...meta, entryYearTo: e.target.value })} className="h-8" inputMode="numeric" />
            </Field>
            <Field label="اثرگذاری از">
              <Input value={meta.effectiveFrom} disabled={!isDraft} onChange={(e) => setMeta({ ...meta, effectiveFrom: e.target.value })} className="h-8" placeholder="۱۴۰۵/۰۷/۰۱" />
            </Field>
            <Field label="اثرگذاری تا">
              <Input value={meta.effectiveTo} disabled={!isDraft} onChange={(e) => setMeta({ ...meta, effectiveTo: e.target.value })} className="h-8" placeholder="۱۴۰۹/۰۶/۳۱" />
            </Field>
            <Field label="کل واحدهای لازم">
              <Input value={meta.totalRequiredUnits} disabled={!isDraft} onChange={(e) => setMeta({ ...meta, totalRequiredUnits: e.target.value })} className="h-8" inputMode="decimal" />
            </Field>
            <Field label="سقف واحد ترم (خالی = نامحدود)">
              <Input value={meta.maxUnitsPerTerm} disabled={!isDraft} onChange={(e) => setMeta({ ...meta, maxUnitsPerTerm: e.target.value })} className="h-8" inputMode="numeric" />
            </Field>
          </div>

          <div>
            <Label>حداقل واحد هر نقش</Label>
            <div className="mt-1 grid gap-2 sm:grid-cols-3 lg:grid-cols-5">
              {CURRICULUM_ROLE_OPTIONS.map((role) => (
                <Field key={role.value} label={role.label}>
                  <Input
                    value={meta.minRoleUnits[role.value] ?? ''}
                    disabled={!isDraft}
                    onChange={(e) => setMeta({ ...meta, minRoleUnits: { ...meta.minRoleUnits, [role.value]: e.target.value } })}
                    className="h-8"
                    inputMode="decimal"
                    placeholder="—"
                  />
                </Field>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" disabled={metaMut.isPending} onClick={() => metaMut.mutate()}>
              <Save className="size-4" aria-hidden /> ذخیرهٔ متادیتا
            </Button>
            <Button
              size="sm"
              variant="destructive"
              disabled={!version.canDelete || deleteMut.isPending}
              title={version.deleteBlockReason}
              onClick={() => {
                if (window.confirm(`نسخهٔ «${version.title}» با کد ${version.versionCode} و ${version.courseCount} درس حذف شود؟ این عمل قابل بازگشت نیست.`)) {
                  deleteMut.mutate();
                }
              }}
            >
              <Trash2 className="size-4" aria-hidden /> حذف نسخهٔ منتشرنشده
            </Button>
            {!version.canDelete && version.deleteBlockReason ? (
              <span className="text-[11px] text-muted-foreground">{version.deleteBlockReason}</span>
            ) : null}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-sm">
            <BookPlus className="size-4 text-teal-600" aria-hidden /> افزودن درس از بانک
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {!isDraft ? <p className="text-[11px] text-muted-foreground">افزودن درس فقط در نسخهٔ DRAFT مجاز است.</p> : null}
          <div className="flex flex-wrap items-end gap-2">
            <Field label="جستجوی بانک درس">
              <Input value={bankQuery} onChange={(e) => setBankQuery(e.target.value)} className="h-8 w-64" placeholder="کد یا عنوان درس" />
            </Field>
            <Button size="sm" variant="outline" disabled={!bankQuery.trim()} onClick={() => setBankSearch(bankQuery.trim())}>جستجو</Button>
            <Field label="نقش">
              <select value={addRole} onChange={(e) => setAddRole(e.target.value)} className="h-8 rounded-md border border-input bg-card px-2 text-[11px]">
                <option value="">خودکار از نوع بانک</option>
                {CURRICULUM_ROLE_OPTIONS.map((role) => <option key={role.value} value={role.value}>{role.label}</option>)}
              </select>
            </Field>
            <Field label="ترم پیشنهادی">
              <select value={addSemester} onChange={(e) => setAddSemester(e.target.value)} className="h-8 rounded-md border border-input bg-card px-2 text-[11px]">
                <option value="">—</option>
                {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => <option key={n} value={n}>{n === 9 ? 'تابستان' : faNumber(n)}</option>)}
              </select>
            </Field>
            <Field label="کف نمره">
              <Input value={addMinGrade} onChange={(e) => setAddMinGrade(e.target.value)} className="h-8 w-24" inputMode="decimal" />
            </Field>
            <GradeCodeSelect label="کد قبولی" value={addPassCode} onChange={setAddPassCode} codes={data.gradeCodes.filter((code) => code.passed)} />
            <GradeCodeSelect label="کد مردودی" value={addFailCode} onChange={setAddFailCode} codes={data.gradeCodes.filter((code) => !code.passed)} />
          </div>

          <div className="flex flex-wrap gap-3 text-[11px]">
            {([
              ['required', 'الزامی'],
              ['elective', 'اختیاری'],
              ['graduation', 'شرط فارغ‌التحصیلی'],
              ['autoCoreq', 'هم‌نیاز خودکار'],
            ] as const).map(([key, label]) => (
              <label key={key} className="flex items-center gap-1">
                <input
                  type="checkbox"
                  className="size-3.5 accent-teal-600"
                  checked={addFlags[key]}
                  onChange={(e) => setAddFlags({ ...addFlags, [key]: e.target.checked })}
                />
                {label}
              </label>
            ))}
          </div>

          {bank.isLoading ? <Skeleton className="h-24 w-full" /> : null}
          {bank.isError ? <p className="text-[11px] text-rose-600">{bank.error instanceof Error ? bank.error.message : 'جستجوی بانک ناموفق بود.'}</p> : null}
          {bank.data ? (
            <div className="max-h-72 overflow-auto rounded-xl border border-border">
              <table className="w-full border-collapse text-right text-[11px]">
                <thead className="sticky top-0 bg-muted"><tr><th className="p-2" /><th className="p-2">درس</th><th className="p-2">واحد</th><th className="p-2">نوع بانک</th><th className="p-2">نقش پیشنهادی</th></tr></thead>
                <tbody>
                  {bank.data.courses.map((course) => {
                    const exists = existingCourseIds.has(course.id);
                    return (
                      <tr key={course.id} className="border-t border-border/50">
                        <td className="p-2">
                          <input
                            type="checkbox"
                            className="size-3.5 accent-teal-600"
                            disabled={!isDraft || exists}
                            checked={!!selectedBank[course.id]}
                            onChange={(e) => setSelectedBank((prev) => {
                              const next = { ...prev };
                              if (e.target.checked) next[course.id] = course;
                              else delete next[course.id];
                              return next;
                            })}
                          />
                        </td>
                        <td className="p-2 font-bold">
                          {course.title} <span className="font-mono text-[10px] text-muted-foreground" dir="ltr">{course.code}</span>
                          {exists ? <Badge variant="secondary" className="ms-1 text-[9px]">در نسخه هست</Badge> : null}
                        </td>
                        <td className="p-2">{faDigits(course.units)}</td>
                        <td className="p-2">{course.courseType ?? '—'}</td>
                        <td className="p-2">{CURRICULUM_ROLE_LABELS[deriveCurriculumRole(course.courseType)]}</td>
                      </tr>
                    );
                  })}
                  {bank.data.courses.length === 0 ? <tr><td colSpan={5} className="p-4 text-center text-muted-foreground">درسی یافت نشد.</td></tr> : null}
                </tbody>
              </table>
            </div>
          ) : null}
          <p className="text-[10px] text-muted-foreground">
            بانک ممکن است درس بدون دانشگاه مشخص را هم نشان دهد؛ افزودن چنین درسی برای حفظ اسکوپ دانشگاه با خطای صریح رد می‌شود.
          </p>
          <Button size="sm" disabled={!isDraft || addMut.isPending || Object.keys(selectedBank).length === 0} onClick={() => addMut.mutate()}>
            افزودن {faNumber(Object.keys(selectedBank).length)} درس انتخابی
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">ویرایش کامل قواعد پیش‌نیاز و هم‌نیاز</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          {!isDraft ? <p className="text-[11px] text-muted-foreground">ویرایش دستی قواعد فقط در DRAFT مجاز است؛ همگام‌سازی از جدول دروس برای تکمیل دادهٔ مهاجرت جداگانه انجام می‌شود.</p> : null}
          <div className="flex flex-wrap items-end gap-2">
            <Field label="درس نسخه">
              <select
                value={selectedRuleCourse?.courseId ?? ''}
                onChange={(e) => setRuleCourseId(Number(e.target.value))}
                className="h-8 min-w-72 rounded-md border border-input bg-card px-2 text-[11px]"
              >
                {data.courses.map((course) => (
                  <option key={course.courseId} value={course.courseId}>
                    {course.title} ({course.code}) — {CURRICULUM_ROLE_LABELS[course.roleType] ?? course.roleType}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="کف نمرهٔ درس">
              <Input value={ruleMinGrade} disabled={!isDraft} onChange={(e) => setRuleMinGrade(e.target.value)} className="h-8 w-24" inputMode="decimal" />
            </Field>
            <GradeCodeSelect label="کد قبولی" value={rulePassCode} onChange={setRulePassCode} codes={data.gradeCodes.filter((code) => code.passed)} disabled={!isDraft} />
            <GradeCodeSelect label="کد مردودی" value={ruleFailCode} onChange={setRuleFailCode} codes={data.gradeCodes.filter((code) => !code.passed)} disabled={!isDraft} />
          </div>

          {complexWarning ? (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-[11px] text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
              {complexWarning} فرم ساده فقط پس از تأیید شما جایگزین آن می‌شود.
            </div>
          ) : null}

          <RuleRowsEditor
            title="پیش‌نیاز"
            operator={prereqOperator}
            setOperator={setPrereqOperator}
            rows={prereqRows}
            setRows={setPrereqRows}
            courses={data.courses}
            disabled={!isDraft}
          />
          <RuleRowsEditor
            title="هم‌نیاز"
            operator={coreqOperator}
            setOperator={setCoreqOperator}
            rows={coreqRows}
            setRows={setCoreqRows}
            courses={data.courses}
            disabled={!isDraft}
          />

          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" disabled={!isDraft || !selectedRuleCourse || rulesMut.isPending} onClick={() => rulesMut.mutate()}>
              ذخیرهٔ اتمیک قواعد
            </Button>
            <label className="flex items-center gap-1 text-[11px]">
              <input type="checkbox" className="size-3.5 accent-teal-600" checked={syncOverwrite} onChange={(e) => setSyncOverwrite(e.target.checked)} />
              بازنویسی قواعد دستی هنگام همگام‌سازی
            </label>
            <Button size="sm" variant="outline" disabled={syncMut.isPending} onClick={() => syncMut.mutate()}>
              همگام‌سازی از جدول دروس
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-[10px] font-bold text-muted-foreground">
      <span>{label}</span>
      {children}
    </label>
  );
}

function GradeCodeSelect({
  label,
  value,
  onChange,
  codes,
  disabled,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  codes: { code: string; title: string }[];
  disabled?: boolean;
}) {
  return (
    <Field label={label}>
      <select value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} className="h-8 min-w-40 rounded-md border border-input bg-card px-2 text-[11px]">
        <option value="">پیش‌فرض سیستم</option>
        {codes.map((code) => <option key={code.code} value={code.code}>{code.title} ({code.code})</option>)}
      </select>
    </Field>
  );
}

function RuleRowsEditor({
  title,
  operator,
  setOperator,
  rows,
  setRows,
  courses,
  disabled,
}: {
  title: string;
  operator: 'AND' | 'OR';
  setOperator: (value: 'AND' | 'OR') => void;
  rows: CurriculumRuleRow[];
  setRows: (rows: CurriculumRuleRow[]) => void;
  courses: { courseId: number; code: string; title: string }[];
  disabled: boolean;
}) {
  const update = (index: number, patch: Partial<CurriculumRuleRow>) => {
    setRows(rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  };
  return (
    <div className="rounded-xl border border-border p-3">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h3 className="text-xs font-black">{title}</h3>
        <select value={operator} disabled={disabled} onChange={(e) => setOperator(e.target.value as 'AND' | 'OR')} className="h-7 rounded-md border border-input bg-card px-2 text-[11px]">
          <option value="AND">همهٔ شرط‌ها (AND)</option>
          <option value="OR">یکی از شرط‌ها (OR)</option>
        </select>
        <Button size="sm" variant="outline" className="h-7 text-[10px]" disabled={disabled} onClick={() => setRows([...rows, emptyCurriculumRuleRow()])}>
          + شرط
        </Button>
        {rows.length ? (
          <Button size="sm" variant="ghost" className="h-7 text-[10px] text-rose-600" disabled={disabled} onClick={() => setRows([])}>
            حذف همه
          </Button>
        ) : null}
      </div>
      {rows.length === 0 ? <p className="text-[11px] text-muted-foreground">شرطی ثبت نشده است.</p> : null}
      <div className="space-y-2">
        {rows.map((row, index) => (
          <div key={index} className="flex flex-wrap items-end gap-2">
            <Field label="درس شرط">
              <select value={row.course} disabled={disabled} onChange={(e) => update(index, { course: e.target.value })} className="h-8 min-w-64 rounded-md border border-input bg-card px-2 text-[11px]">
                <option value="">بدون درس (فقط واحد/ترم)</option>
                {courses.map((course) => <option key={course.courseId} value={course.code}>{course.title} ({course.code})</option>)}
              </select>
            </Field>
            <Field label="کف نمرهٔ شرط">
              <Input value={row.minGrade} disabled={disabled} onChange={(e) => update(index, { minGrade: e.target.value })} className="h-8 w-24" inputMode="decimal" />
            </Field>
            <Field label="واحد گذرانده">
              <Input value={row.unitsPassed} disabled={disabled} onChange={(e) => update(index, { unitsPassed: e.target.value })} className="h-8 w-28" inputMode="decimal" />
            </Field>
            <Field label="حداقل ترم">
              <Input value={row.minSemester} disabled={disabled} onChange={(e) => update(index, { minSemester: e.target.value })} className="h-8 w-24" inputMode="numeric" />
            </Field>
            <Button size="sm" variant="ghost" className="h-8 text-rose-600" disabled={disabled} onClick={() => setRows(rows.filter((_, i) => i !== index))}>
              حذف
            </Button>
          </div>
        ))}
      </div>
    </div>
  );
}
