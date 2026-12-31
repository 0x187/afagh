// ═══ Executable restore + MinIO object management panel (cluster 2) ═══
//
// Connectable component — coordinator mounts it in AdminBackupPage:
//   import { BackupRestorePanel } from './backup_restore';
//   <BackupRestorePanel jobs={jobs ?? []} />
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, FileUp, FolderOpen, HardDrive, Trash2 } from 'lucide-react';
import { useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { formatBackupSize, type BackupJob } from '@/lib/backup-api';
import {
  deleteMinioObject,
  getBackupStats,
  listMinioObjects,
  minioObjectDownloadUrl,
  planRestoreJob,
  planRestoreUpload,
  restoreFilesFromJob,
  restoreFilesFromUpload,
  restoreFromJob,
  restoreFromUpload,
  uploadMinioObject,
  type RestorePlan,
} from '@/lib/backup_restore-api';

function PlanView({ plan }: { plan: RestorePlan }) {
  return (
    <div className="flex flex-wrap gap-2 text-xs">
      <Badge variant={plan.validSignature ? 'success' : 'destructive'}>
        امضا: {plan.validSignature ? 'معتبر' : 'نامعتبر'}
      </Badge>
      <Badge variant="secondary">{plan.isDr ? 'بکاپ کامل DR' : 'بکاپ داده‌ای'}</Badge>
      <Badge variant="secondary">حالت اجرا: {plan.mode === 'data-only' ? 'فقط داده (نقش اختصاصی)' : 'کامل (ساختار + داده)'}</Badge>
      <Badge variant="secondary">دستور: {plan.statements} (درج: {plan.insertStatements})</Badge>
      <Badge variant="secondary">جدول در فایل: {plan.tables}</Badge>
      <Badge variant={plan.targetTables > 0 ? 'warning' : 'success'}>جدول مقصد: {plan.targetTables}</Badge>
      {plan.redacted !== undefined ? (
        <Badge variant={plan.redacted ? 'success' : 'warning'}>
          {plan.redacted ? 'رازها حذف شده‌اند' : 'شامل رازها'}
        </Badge>
      ) : null}
      <Badge variant="secondary">حجم: {formatBackupSize(plan.size)}</Badge>
    </div>
  );
}

export function BackupRestorePanel({ jobs }: { jobs: BackupJob[] }) {
  const qc = useQueryClient();
  const [msg, setMsg] = useState<string | null>(null);
  const [plan, setPlan] = useState<RestorePlan | null>(null);
  const [confirm, setConfirm] = useState('');
  const [force, setForce] = useState(false);
  const [dumpFile, setDumpFile] = useState<File | null>(null);
  const [bundleFile, setBundleFile] = useState<File | null>(null);
  const [prefix, setPrefix] = useState('');
  const [objectKey, setObjectKey] = useState('');
  const [objectFile, setObjectFile] = useState<File | null>(null);

  const statsQ = useQuery({ queryKey: ['admin-backup-stats'], queryFn: getBackupStats });
  const objectsQ = useQuery({
    queryKey: ['admin-backup-objects', prefix],
    queryFn: () => listMinioObjects(prefix, 1000),
    enabled: false,
  });

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ['admin-backup-jobs'] });
    void qc.invalidateQueries({ queryKey: ['admin-backup-stats'] });
  };
  const onErr = (e: Error) => setMsg(e.message);

  const planJobMut = useMutation({
    mutationFn: planRestoreJob,
    onSuccess: (p) => { setPlan(p); setMsg(null); },
    onError: onErr,
  });
  const restoreJobMut = useMutation({
    mutationFn: (jobId: string) => restoreFromJob(jobId, confirm, force),
    onSuccess: () => { setMsg('بازیابی آغاز شد؛ وضعیت را در فهرست کارها ببینید.'); invalidate(); },
    onError: onErr,
  });
  const planUploadMut = useMutation({
    mutationFn: () => planRestoreUpload(dumpFile as File),
    onSuccess: (p) => { setPlan(p); setMsg(null); },
    onError: onErr,
  });
  const restoreUploadMut = useMutation({
    mutationFn: () => restoreFromUpload(dumpFile as File, confirm, force),
    onSuccess: () => { setMsg('بازیابی از فایل آغاز شد.'); invalidate(); },
    onError: onErr,
  });
  const restoreFilesJobMut = useMutation({
    mutationFn: (jobId: string) => restoreFilesFromJob(jobId, confirm),
    onSuccess: () => { setMsg('بازیابی فایل‌ها آغاز شد.'); invalidate(); },
    onError: onErr,
  });
  const restoreFilesUploadMut = useMutation({
    mutationFn: () => restoreFilesFromUpload(bundleFile as File, confirm),
    onSuccess: () => { setMsg('بازیابی باندل فایل‌ها آغاز شد.'); invalidate(); },
    onError: onErr,
  });
  const uploadObjectMut = useMutation({
    mutationFn: () => uploadMinioObject(objectKey.trim(), objectFile as File),
    onSuccess: () => { setMsg('فایل در MinIO ذخیره شد.'); void objectsQ.refetch(); invalidate(); },
    onError: onErr,
  });
  const deleteObjectMut = useMutation({
    mutationFn: (key: string) => deleteMinioObject(key, 'حذف'),
    onSuccess: () => { void objectsQ.refetch(); invalidate(); },
    onError: onErr,
  });

  const dbJobs = jobs.filter((j) => j.kind === 'db' && j.status === 'done');
  const fileJobs = jobs.filter((j) => j.kind === 'files' && j.status === 'done');
  const confirmOk = confirm.trim() === 'بازیابی' || confirm.trim().toUpperCase() === 'RESTORE';
  const stats = statsQ.data;

  return (
    <div className="space-y-3">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <HardDrive className="size-5" aria-hidden /> آمار پشتیبان و MinIO
          </CardTitle>
        </CardHeader>
        <CardContent>
          {stats ? (
            <div className="flex flex-wrap gap-2 text-xs">
              <Badge variant="secondary">جدول: {stats.tables}</Badge>
              <Badge variant="secondary">ردیف{stats.rowsEstimate ? ' (برآورد)' : ''}: {stats.totalRows.toLocaleString('fa-IR')}</Badge>
              <Badge variant="secondary">حجم دیتابیس: {stats.dbSize}</Badge>
              <Badge variant={stats.minioReady ? 'success' : 'warning'}>
                MinIO: {stats.minioReady ? `${stats.objects} شیء · ${formatBackupSize(stats.objectsSize)}${stats.objectsCapped ? ' (سقف شمارش)' : ''}` : 'پیکربندی نشده'}
              </Badge>
              {stats.bucket ? <Badge variant="secondary" dir="ltr">{stats.bucket}</Badge> : null}
              <Badge variant="secondary">{stats.dedicatedRole ? 'نقش اختصاصی بکاپ فعال است' : 'بکاپ با نقش مالک'}</Badge>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">در حال خواندن آمار…</p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">بازیابی اجراشدنی (گارددار)</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-xs text-muted-foreground">
            فقط فایل امضاشدهٔ همین سامانه اجرا می‌شود؛ امضا پیش از هر دستوری بررسی می‌شود و کل بازیابی در یک تراکنش است
            (خطا = برگشت کامل). بازیابی DR روی دیتابیس غیرخالی، اسکیمای مقصد را پاک و بازسازی می‌کند — پیش از آن از
            سامانه بکاپ تازه بگیرید و ترافیک را متوقف کنید. برای اجرا عبارت «بازیابی» را وارد کنید.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Input className="w-44" value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder="بازیابی" />
            <label className="flex items-center gap-1 text-xs">
              <input type="checkbox" checked={force} onChange={(e) => setForce(e.target.checked)} />
              بازیابی روی دیتابیس غیرخالی (پاکسازی اسکیما)
            </label>
          </div>
          {plan ? <PlanView plan={plan} /> : null}
          {msg ? <p className="text-sm text-destructive">{msg}</p> : null}

          {dbJobs.length > 0 ? (
            <ul className="space-y-2 text-sm">
              {dbJobs.map((j) => (
                <li key={j.id} className="flex flex-wrap items-center gap-2">
                  <span dir="ltr" className="font-mono text-xs">{j.id.slice(0, 8)}</span>
                  <span className="text-muted-foreground">{new Date(j.startedAt).toLocaleString('fa-IR')}</span>
                  <span>{formatBackupSize(j.size)}</span>
                  <Button size="sm" variant="outline" disabled={planJobMut.isPending} onClick={() => planJobMut.mutate(j.id)}>
                    بررسی و برنامه
                  </Button>
                  <Button
                    size="sm"
                    variant="destructive"
                    disabled={!confirmOk || restoreJobMut.isPending}
                    onClick={() => {
                      if (window.confirm('بازیابی این پشتیبان روی دیتابیس فعلی اجرا شود؟')) restoreJobMut.mutate(j.id);
                    }}
                  >
                    بازیابی این پشتیبان
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">پشتیبان دیتابیس آماده‌ای در فهرست نیست.</p>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <Input type="file" accept=".gz,.sql" className="w-72" onChange={(e) => setDumpFile(e.target.files?.[0] ?? null)} />
            <Button size="sm" variant="secondary" disabled={!dumpFile || planUploadMut.isPending} onClick={() => planUploadMut.mutate()}>
              <FileUp className="size-4" aria-hidden /> بررسی فایل امضاشده
            </Button>
            <Button
              size="sm"
              variant="destructive"
              disabled={!dumpFile || !confirmOk || restoreUploadMut.isPending}
              onClick={() => {
                if (window.confirm('بازیابی از فایل آپلودشده اجرا شود؟')) restoreUploadMut.mutate();
              }}
            >
              بازیابی از فایل
            </Button>
          </div>

          <div className="space-y-2 border-t pt-3">
            <p className="text-sm font-bold">بازیابی فایل‌ها (MinIO)</p>
            {fileJobs.map((j) => (
              <div key={j.id} className="flex flex-wrap items-center gap-2 text-sm">
                <span dir="ltr" className="font-mono text-xs">{j.id.slice(0, 8)}</span>
                <span>{formatBackupSize(j.size)}</span>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={!confirmOk || restoreFilesJobMut.isPending}
                  onClick={() => restoreFilesJobMut.mutate(j.id)}
                >
                  بازیابی باندل فایل‌ها
                </Button>
              </div>
            ))}
            <div className="flex flex-wrap items-center gap-2">
              <Input type="file" accept=".gz,.zip" className="w-72" onChange={(e) => setBundleFile(e.target.files?.[0] ?? null)} />
              <Button
                size="sm"
                variant="secondary"
                disabled={!bundleFile || !confirmOk || restoreFilesUploadMut.isPending}
                onClick={() => restoreFilesUploadMut.mutate()}
              >
                بازیابی از باندل آپلودشده
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <FolderOpen className="size-5" aria-hidden /> مدیریت آبجکت‌های MinIO
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Input
              className="w-64"
              dir="ltr"
              value={prefix}
              onChange={(e) => setPrefix(e.target.value)}
              placeholder="archive/ یا photos/"
            />
            <Button size="sm" variant="secondary" disabled={objectsQ.isFetching} onClick={() => void objectsQ.refetch()}>
              فهرست آبجکت‌ها
            </Button>
            {objectsQ.data?.truncated ? <Badge variant="warning">فهرست به ۱۰۰۰ مورد محدود شد</Badge> : null}
          </div>
          {objectsQ.error ? <p className="text-sm text-destructive">{(objectsQ.error as Error).message}</p> : null}
          {(objectsQ.data?.objects ?? []).length > 0 ? (
            <ul className="max-h-72 space-y-1 overflow-auto text-xs">
              {(objectsQ.data?.objects ?? []).map((o) => (
                <li key={o.key} className="flex flex-wrap items-center gap-2">
                  <span dir="ltr" className="font-mono">{o.key}</span>
                  <span className="text-muted-foreground">{formatBackupSize(o.size)}</span>
                  <Button asChild size="sm" variant="ghost">
                    <a href={minioObjectDownloadUrl(o.key)}>
                      <Download className="size-4" aria-hidden /> دانلود
                    </a>
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={deleteObjectMut.isPending}
                    onClick={() => {
                      if (window.confirm(`آبجکت ${o.key} حذف شود؟`)) deleteObjectMut.mutate(o.key);
                    }}
                  >
                    <Trash2 className="size-4" aria-hidden /> حذف
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
          <div className="flex flex-wrap items-center gap-2 border-t pt-3">
            <Input
              className="w-80"
              dir="ltr"
              value={objectKey}
              onChange={(e) => setObjectKey(e.target.value)}
              placeholder="archive/12/12-1700000000000-0123456789abcdef.pdf"
            />
            <Input type="file" className="w-64" onChange={(e) => setObjectFile(e.target.files?.[0] ?? null)} />
            <Button
              size="sm"
              disabled={!objectKey.trim() || !objectFile || uploadObjectMut.isPending}
              onClick={() => uploadObjectMut.mutate()}
            >
              آپلود/بازیابی آبجکت
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">حداکثر دانلود و آپلود هر آبجکت ۵۰ مگابایت؛ کلید نامعتبر (مسیر مطلق یا ..) رد می‌شود.</p>
        </CardContent>
      </Card>
    </div>
  );
}
