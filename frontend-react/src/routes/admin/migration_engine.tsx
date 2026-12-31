// ═══ Entity migration engine panel (cluster 1) ═══
//
// Connectable component — coordinator mounts it in AdminMigrationPage:
//   import { MigrationEnginePanel } from './migration_engine';
//   <MigrationEnginePanel />
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Camera, Download, FileSearch, Play, Upload } from 'lucide-react';
import { useMemo, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { getUniversitiesAdmin } from '@/lib/admin-modules6-api';
import {
  commitMig,
  dryRunMig,
  getMigEntities,
  getMigRuns,
  importMigPhotos,
  inspectMigFile,
  migExportUrl,
  migTemplateUrl,
  type MigEngineReport,
  type MigInspectResult,
  type MigPhotoReport,
} from '@/lib/migration_engine-api';

const selectCls =
  'h-9 rounded-md border border-input bg-background px-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring';

function ReportView({ rep }: { rep: MigEngineReport }) {
  const otpWarnings = rep.warnings.filter((w) => w.msg.includes('رمز یکبارمصرف') || w.msg.includes('رمز یک‌بارمصرف'));
  return (
    <div className="space-y-2 text-sm">
      <div className="flex flex-wrap gap-2">
        <Badge variant="secondary">کل ردیف: {rep.total}</Badge>
        <Badge variant="success">درج جدید: {rep.willInsert}</Badge>
        <Badge variant="secondary">موجود: {rep.existing}</Badge>
        <Badge variant={rep.invalid > 0 ? 'destructive' : 'secondary'}>نامعتبر: {rep.invalid}</Badge>
        {rep.sheet ? <Badge variant="secondary">شیت: {rep.sheet}</Badge> : null}
      </div>
      {otpWarnings.length > 0 ? (
        <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-900">
          <p className="font-bold">رمزهای یک‌بارمصرف کاربران تازه — فقط همین‌جا دیده می‌شوند و در گزارش ذخیره نمی‌شوند:</p>
          <ul className="mt-1 space-y-1" dir="ltr">
            {otpWarnings.map((w, i) => (
              <li key={i} className="flex items-center justify-between gap-2 font-mono text-xs">
                <span>{w.msg}</span>
                <Button size="sm" variant="outline" onClick={() => void navigator.clipboard?.writeText(w.msg)}>
                  کپی
                </Button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {rep.errors.length > 0 ? (
        <ul className="max-h-48 space-y-1 overflow-auto text-destructive">
          {rep.errors.map((e, i) => (
            <li key={i}>ردیف {e.row}: {e.msg}</li>
          ))}
        </ul>
      ) : null}
      {rep.warnings.filter((w) => !otpWarnings.includes(w)).length > 0 ? (
        <ul className="max-h-48 space-y-1 overflow-auto text-muted-foreground">
          {rep.warnings.filter((w) => !otpWarnings.includes(w)).map((w, i) => (
            <li key={i}>{w.row > 0 ? `ردیف ${w.row}: ` : ''}{w.msg}</li>
          ))}
        </ul>
      ) : null}
      {rep.sample.length > 0 ? (
        <pre className="max-h-40 overflow-auto rounded-md bg-muted p-2 text-xs" dir="ltr">
          {JSON.stringify(rep.sample, null, 1)}
        </pre>
      ) : null}
    </div>
  );
}

export function MigrationEnginePanel() {
  const qc = useQueryClient();
  const [entity, setEntity] = useState('faculty');
  const [sourceCode, setSourceCode] = useState('');
  const [universityId, setUniversityId] = useState<number | null>(null);
  const [rewriteCodes, setRewriteCodes] = useState(true);
  const [file, setFile] = useState<File | null>(null);
  const [inspect, setInspect] = useState<MigInspectResult | null>(null);
  const [sheet, setSheet] = useState('');
  const [columnMap, setColumnMap] = useState<Record<string, number>>({});
  const [report, setReport] = useState<MigEngineReport | null>(null);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoScope, setPhotoScope] = useState('all');
  const [photoReport, setPhotoReport] = useState<MigPhotoReport | null>(null);
  const [exportKind, setExportKind] = useState('codes');
  const [msg, setMsg] = useState<string | null>(null);

  const entitiesQ = useQuery({ queryKey: ['mig-engine-entities'], queryFn: getMigEntities });
  const runsQ = useQuery({ queryKey: ['mig-engine-runs'], queryFn: () => getMigRuns(30) });
  const unisQ = useQuery({ queryKey: ['admin-universities'], queryFn: getUniversitiesAdmin });

  const activeSheet = useMemo(
    () => inspect?.sheets.find((s) => s.sheet === (sheet || inspect.best)) ?? inspect?.sheets[0],
    [inspect, sheet],
  );

  const runOpts = () => ({
    entity,
    file: file as File,
    sourceCode: sourceCode || undefined,
    universityId,
    sheet: sheet || undefined,
    columnMap: Object.fromEntries(Object.entries(columnMap).filter(([, v]) => v >= 0)),
    rewriteCodes,
  });

  const inspectMut = useMutation({
    mutationFn: () => inspectMigFile(entity, file as File),
    onSuccess: (r) => {
      setInspect(r);
      setSheet(r.best ?? '');
      setColumnMap({});
      setMsg(null);
    },
    onError: (e: Error) => setMsg(e.message),
  });
  const dryMut = useMutation({
    mutationFn: () => dryRunMig(runOpts()),
    onSuccess: (r) => {
      setReport(r);
      void qc.invalidateQueries({ queryKey: ['mig-engine-runs'] });
    },
    onError: (e: Error) => setMsg(e.message),
  });
  const commitMut = useMutation({
    mutationFn: () => commitMig(runOpts()),
    onSuccess: (r) => {
      setReport(r);
      setMsg('مهاجرت انجام شد.');
      void qc.invalidateQueries({ queryKey: ['mig-engine-runs'] });
    },
    onError: (e: Error) => setMsg(e.message),
  });
  const photoMut = useMutation({
    mutationFn: (mode: 'dry' | 'commit') =>
      importMigPhotos({ file: photoFile as File, scope: photoScope, mode, universityId }),
    onSuccess: (r) => setPhotoReport(r),
    onError: (e: Error) => setMsg(e.message),
  });

  const entities = entitiesQ.data?.entities ?? [];
  const templateKinds = entitiesQ.data?.templateKinds ?? [];

  return (
    <div className="space-y-3">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">موتور مهاجرت داده (۱۱ موجودیت)</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-xs text-muted-foreground">
            ترتیب پیشنهادی: دانشکده ← گروه ← رشته ← استاد/دانشجو ← درس ← ترم ← ثبت‌نام/مالی ← چارت.
            اول بررسی فایل و اجرای آزمایشی، بعد اجرای نهایی. اجرای نهایی idempotent است و فقط فیلدهای خالی رکورد موجود را کامل می‌کند.
          </p>
          <div className="flex flex-wrap items-end gap-2">
            <label className="space-y-1 text-xs">
              موجودیت
              <select className={selectCls} value={entity} onChange={(e) => { setEntity(e.target.value); setInspect(null); setReport(null); }}>
                {entities.map((e) => (
                  <option key={e.id} value={e.id}>{e.title}</option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-xs">
              دانشگاه مقصد
              <select
                className={selectCls}
                value={universityId ?? ''}
                onChange={(e) => setUniversityId(e.target.value ? Number(e.target.value) : null)}
              >
                <option value="">بدون دانشگاه (دادهٔ مرجع)</option>
                {(unisQ.data?.rows ?? []).map((u) => (
                  <option key={u.id} value={u.id}>{u.title}</option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-xs">
              کد منبع (codemap)
              <Input className="w-36" value={sourceCode} onChange={(e) => setSourceCode(e.target.value)} placeholder="legacy" />
            </label>
            <label className="flex items-center gap-1 pb-2 text-xs">
              <input type="checkbox" checked={rewriteCodes} onChange={(e) => setRewriteCodes(e.target.checked)} />
              بازنویسی کد قدیمی با کد تأییدشده
            </label>
            <Button asChild size="sm" variant="outline">
              <a href={migTemplateUrl(entity)}>
                <Download className="size-4" aria-hidden /> قالب اکسل
              </a>
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Input
              type="file"
              accept=".xlsx,.csv,.tsv"
              className="w-72"
              onChange={(e) => { setFile(e.target.files?.[0] ?? null); setInspect(null); setReport(null); }}
            />
            <Button size="sm" variant="secondary" disabled={!file || inspectMut.isPending} onClick={() => inspectMut.mutate()}>
              <FileSearch className="size-4" aria-hidden /> بررسی فایل
            </Button>
            <Button size="sm" variant="secondary" disabled={!file || dryMut.isPending} onClick={() => dryMut.mutate()}>
              <Play className="size-4" aria-hidden /> اجرای آزمایشی
            </Button>
            <Button
              size="sm"
              disabled={!file || commitMut.isPending}
              onClick={() => {
                if (window.confirm('اجرای نهایی مهاجرت انجام شود؟')) commitMut.mutate();
              }}
            >
              <Upload className="size-4" aria-hidden /> اجرای نهایی
            </Button>
          </div>
          {msg ? <p className="text-sm text-destructive">{msg}</p> : null}

          {inspect && activeSheet ? (
            <div className="space-y-2 rounded-md border p-3">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="font-bold">نگاشت ستون‌ها</span>
                <select className={selectCls} value={activeSheet.sheet} onChange={(e) => { setSheet(e.target.value); setColumnMap({}); }}>
                  {inspect.sheets.map((s) => (
                    <option key={s.sheet} value={s.sheet}>{s.sheet} ({s.rowCount} ردیف)</option>
                  ))}
                </select>
                {activeSheet.missingRequired.length > 0 ? (
                  <Badge variant="destructive">الزامیِ گمشده: {activeSheet.missingRequired.join('، ')}</Badge>
                ) : (
                  <Badge variant="success">همهٔ فیلدهای الزامی پیدا شدند</Badge>
                )}
              </div>
              <div className="grid gap-2 md:grid-cols-2">
                {activeSheet.fields.map((f) => (
                  <label key={f.key} className="flex items-center justify-between gap-2 text-xs">
                    <span>{f.title}{f.required ? ' *' : ''}</span>
                    <select
                      className={selectCls}
                      value={columnMap[f.key] ?? f.detectedIndex}
                      onChange={(e) => setColumnMap((m) => ({ ...m, [f.key]: Number(e.target.value) }))}
                    >
                      <option value={-1}>— ندارد —</option>
                      {activeSheet.headers.map((h, i) => (
                        <option key={i} value={i}>{h || `ستون ${i + 1}`}</option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
              {activeSheet.sample.length > 0 ? (
                <pre className="max-h-32 overflow-auto rounded-md bg-muted p-2 text-xs">
                  {activeSheet.sample.map((r) => r.join(' | ')).join('\n')}
                </pre>
              ) : null}
            </div>
          ) : null}

          {report ? <ReportView rep={report} /> : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Camera className="size-5" aria-hidden /> واردسازی عکس افراد (ZIP)
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-xs text-muted-foreground">
            نام فایل عکس: نام اعلام‌شده در اکسل، یا کد ملی، یا کد استادی/دانشجویی. نام مبهم به هیچ‌کس وصل نمی‌شود. هر عکس حداکثر ۵ مگابایت.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <select className={selectCls} value={photoScope} onChange={(e) => setPhotoScope(e.target.value)}>
              <option value="all">همه</option>
              <option value="professor">استادان</option>
              <option value="student">دانشجویان</option>
              <option value="staff">کارکنان</option>
            </select>
            <Input type="file" accept=".zip" className="w-72" onChange={(e) => setPhotoFile(e.target.files?.[0] ?? null)} />
            <Button size="sm" variant="secondary" disabled={!photoFile || photoMut.isPending} onClick={() => photoMut.mutate('dry')}>
              بررسی آزمایشی
            </Button>
            <Button
              size="sm"
              disabled={!photoFile || photoMut.isPending}
              onClick={() => {
                if (window.confirm('عکس‌ها ذخیره و به افراد وصل شوند؟')) photoMut.mutate('commit');
              }}
            >
              ذخیرهٔ عکس‌ها
            </Button>
          </div>
          {photoReport ? (
            <div className="space-y-1 text-sm">
              <div className="flex flex-wrap gap-2">
                <Badge variant="secondary">ورودی: {photoReport.totalEntries}</Badge>
                <Badge variant="success">تطبیق: {photoReport.matched}</Badge>
                <Badge variant="secondary">ذخیره‌شده: {photoReport.stored}</Badge>
                <Badge variant="secondary">جایگزین: {photoReport.replaced}</Badge>
                <Badge variant="secondary">بی‌صاحب: {photoReport.orphans.length}</Badge>
                <Badge variant="secondary">بدون عکس: {photoReport.missingCount}</Badge>
              </div>
              {[...photoReport.errors, ...photoReport.orphans.map((o) => `${o.path}: ${o.reason}`),
                ...photoReport.skipped.map((o) => `${o.path}: ${o.reason}`)].slice(0, 50).map((line, i) => (
                <p key={i} className="text-xs text-muted-foreground">{line}</p>
              ))}
            </div>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">خروجی و قالب‌ها</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <select className={selectCls} value={exportKind} onChange={(e) => setExportKind(e.target.value)}>
              <option value="codes">نگاشت کدها</option>
              <option value="tuition-compare">مقایسهٔ شهریه</option>
              <option value="grades">نمرات</option>
              <option value="legacy-financial">مالی قدیمی</option>
            </select>
            <Button asChild size="sm" variant="outline">
              <a href={migExportUrl(exportKind, { sourceCode: sourceCode || undefined })}>
                <Download className="size-4" aria-hidden /> دانلود خروجی
              </a>
            </Button>
          </div>
          <div className="flex flex-wrap gap-1">
            {templateKinds.map((k) => (
              <Button key={k.id} asChild size="sm" variant="ghost">
                <a href={migTemplateUrl(k.id)}>{k.title}</a>
              </Button>
            ))}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">اجراهای اخیر مهاجرت</CardTitle>
        </CardHeader>
        <CardContent>
          {(runsQ.data ?? []).length === 0 ? (
            <p className="text-sm text-muted-foreground">هنوز اجرایی ثبت نشده است.</p>
          ) : (
            <ul className="space-y-1 text-xs">
              {(runsQ.data ?? []).map((r, i) => (
                <li key={i} className="flex flex-wrap gap-2">
                  <Badge variant="secondary">{String(r.mode ?? '')}</Badge>
                  <span>{String(r.entity ?? '')}</span>
                  <span className="text-muted-foreground">{String(r.fileName ?? '')}</span>
                  <span>کل {String(r.totalRows ?? 0)} · درج {String(r.inserted ?? 0)} · موجود {String(r.skippedExisting ?? 0)} · نامعتبر {String(r.invalid ?? 0)}</span>
                  <span className="text-muted-foreground">{String(r.createdAt ?? '')}</span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
