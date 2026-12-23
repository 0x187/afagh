import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import {
  getAdminSettings,
  resetAdminSetting,
  saveAdminSettingsBatch,
  uploadAdminLogo,
  type AdminSetting,
} from '@/lib/admin-api';
import { ClassroomManager } from './ClassroomManager';

// پیکربندی سامانه — port of afagh-next admin/settings (SettingsClient.tsx).
// Every registered setting is grouped/labeled/edited exactly as in Next;
// secret values arrive masked (••••••••) and an untouched mask is never saved.

const SECRET_MASK = '••••••••';

const SOURCE_BADGE: Record<AdminSetting['source'], { text: string; cls: string }> = {
  db: { text: 'تنظیم‌شده در پنل', cls: 'bg-emerald-100 text-emerald-800 border-emerald-300' },
  env: { text: 'از ENV', cls: 'bg-sky-100 text-sky-800 border-sky-300' },
  default: { text: 'پیش‌فرض', cls: 'bg-slate-100 text-slate-600 border-slate-300' },
};

function LogoUploader({ current, pending, flash }: { current: string; pending: boolean; flash: (ok: boolean, text: string) => void }) {
  const qc = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const uploadMut = useMutation({
    mutationFn: (f: File) => uploadAdminLogo(f),
    onSuccess: async (message) => {
      flash(true, message);
      await qc.invalidateQueries({ queryKey: ['admin-settings'] });
    },
    onError: (e: Error) => flash(false, e.message),
  });
  return (
    <div className="flex w-full items-center gap-3">
      <div className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-muted">
        {current ? (
          <img src={current} alt="ارم فعلی" className="max-h-full max-w-full object-contain" />
        ) : (
          <span className="text-[10px] text-muted-foreground">بدون ارم</span>
        )}
      </div>
      <div className="flex items-center gap-2">
        <Input
          type="file"
          accept="image/png,image/jpeg,image/webp"
          disabled={pending || uploadMut.isPending}
          className="h-8 max-w-56 text-xs"
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        />
        <Button
          size="sm"
          disabled={pending || uploadMut.isPending}
          onClick={() => {
            if (!file || file.size === 0) return flash(false, 'فایلی انتخاب نشده است.');
            uploadMut.mutate(file);
          }}
        >
          {uploadMut.isPending ? 'در حال بارگذاری…' : 'بارگذاری ارم'}
        </Button>
      </div>
    </div>
  );
}

export function AdminSettingsPage() {
  const qc = useQueryClient();
  const { data, isLoading, isError } = useQuery({
    queryKey: ['admin-settings'],
    queryFn: getAdminSettings,
    staleTime: 30_000,
  });
  const settings = useMemo(() => data?.settings ?? [], [data]);
  const groups = useMemo(() => data?.groups ?? [], [data]);

  const [activeGroup, setActiveGroup] = useState<string | null>(null);
  const [tab, setTab] = useState<'settings' | 'base'>('settings');
  const [values, setValues] = useState<Record<string, string>>({});
  const [dirty, setDirty] = useState<Record<string, boolean>>({});
  const [toast, setToast] = useState<{ ok: boolean; text: string } | null>(null);
  const [savedNote, setSavedNote] = useState<string | null>(null);

  // Sync drafts when fresh server data arrives (render-phase adjustment,
  // same semantics as Next useState initializer + reload).
  const [syncedData, setSyncedData] = useState<typeof data>(undefined);
  if (data && data !== syncedData) {
    setSyncedData(data);
    setValues(Object.fromEntries(data.settings.map((s) => [s.key, s.value])));
    setDirty({});
    setActiveGroup((prev) => prev ?? data.groups[0] ?? null);
  }

  const flash = (ok: boolean, text: string) => {
    setToast({ ok, text });
    setTimeout(() => setToast(null), 5000);
  };

  const setValue = (key: string, v: string) => {
    setValues((prev) => ({ ...prev, [key]: v }));
    setDirty((prev) => ({ ...prev, [key]: true }));
  };

  const byGroup = useMemo(
    () => settings.filter((s) => s.group === activeGroup),
    [settings, activeGroup],
  );
  const dirtyCount = Object.values(dirty).filter(Boolean).length;

  const saveMut = useMutation({
    mutationFn: (payload: Record<string, string>) => saveAdminSettingsBatch(payload),
    onSuccess: async (message, payload) => {
      flash(true, message);
      setDirty((prev) => {
        const next = { ...prev };
        for (const k of Object.keys(payload)) next[k] = false;
        return next;
      });
      setSavedNote('✓ ذخیره شد');
      setTimeout(() => setSavedNote(null), 5000);
      await qc.invalidateQueries({ queryKey: ['admin-settings'] });
    },
    onError: (e: Error) => flash(false, e.message),
  });

  const resetMut = useMutation({
    mutationFn: (key: string) => resetAdminSetting(key),
    onSuccess: async (message) => {
      flash(true, message);
      await qc.invalidateQueries({ queryKey: ['admin-settings'] });
    },
    onError: (e: Error) => flash(false, e.message),
  });

  const pending = saveMut.isPending || resetMut.isPending;

  const handleSaveGroup = () => {
    const payload: Record<string, string> = {};
    for (const s of byGroup) {
      if (s.envOnly || !dirty[s.key]) continue;
      payload[s.key] = values[s.key] ?? '';
    }
    if (!Object.keys(payload).length) return flash(false, 'تغییری برای ذخیره وجود ندارد.');
    saveMut.mutate(payload);
  };

  if (isLoading) return <Skeleton className="h-72 w-full" />;
  if (isError) {
    return (
      <Card>
        <CardContent className="py-8 text-center text-sm text-muted-foreground">
          دریافت تنظیمات ناموفق بود (فقط مدیر سامانه).
        </CardContent>
      </Card>
    );
  }

  const selectCls =
    'h-9 w-full rounded-lg border border-input bg-background px-3 text-sm disabled:opacity-50';

  return (
    <div className="space-y-4" dir="rtl">
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base font-black">پیکربندی سامانه</CardTitle>
        </CardHeader>
        <CardContent className="text-xs leading-6 text-muted-foreground">
          هیچ نشانی، کلید یا توکنی در کد سامانه ثابت نیست. هر مقدار ابتدا از این پنل خوانده می‌شود؛
          اگر اینجا تنظیم نشده باشد از <b>متغیر محیطی (ENV)</b> و در نهایت از مقدار پیش‌فرض استفاده می‌شود.
          مقادیر محرمانه هرگز به مرورگر ارسال نمی‌شوند و به شکل{' '}
          <span className="font-mono">{SECRET_MASK}</span> نمایش داده می‌شوند.
        </CardContent>
      </Card>

      {toast ? (
        <div
          className={`rounded-xl border px-4 py-3 text-sm font-bold ${
            toast.ok
              ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
              : 'border-rose-300 bg-rose-50 text-rose-800'
          }`}
        >
          {toast.text}
        </div>
      ) : null}

      <div className="flex flex-wrap gap-2">
        {groups.map((g) => {
          const count = settings.filter((s) => s.group === g).length;
          const active = activeGroup === g && tab === 'settings';
          return (
            <button
              key={g}
              type="button"
              onClick={() => {
                setActiveGroup(g);
                setTab('settings');
              }}
              className={`rounded-xl border px-4 py-2 text-sm font-bold transition-colors ${
                active
                  ? 'border-indigo-700 bg-indigo-700 text-white'
                  : 'border-border bg-card text-foreground hover:bg-muted'
              }`}
            >
              {g} <span className="opacity-70">({count})</span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => setTab('base')}
          className={`rounded-xl border px-4 py-2 text-sm font-bold transition-colors ${
            tab === 'base'
              ? 'border-sky-700 bg-sky-700 text-white'
              : 'border-sky-200 bg-card text-sky-700 hover:bg-sky-50'
          }`}
        >
          🏫 داده‌های پایه (کلاس‌ها)
        </button>
        <Link
          to="/admin/backup"
          className="rounded-xl border border-emerald-200 bg-card px-4 py-2 text-sm font-bold text-emerald-700 transition-colors hover:bg-emerald-50"
        >
          پشتیبان‌گیری و بازیابی
        </Link>
      </div>

      {tab === 'base' ? (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base font-extrabold">داده‌های پایه (رکوردها)</CardTitle>
            <p className="text-xs text-muted-foreground">
              افزودن/ویرایش کلاس‌ها و دیگر موجودیت‌ها — مختص دانشگاه فعال.
            </p>
          </CardHeader>
          <CardContent>
            <ClassroomManager />
          </CardContent>
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <div className="divide-y divide-border">
            {byGroup.map((s) => {
              const badge = SOURCE_BADGE[s.source];
              return (
                <div key={s.key} className="p-4 md:flex md:items-start md:gap-6">
                  <div className="mb-2 md:mb-0 md:w-1/3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold">{s.label}</span>
                      <Badge variant="outline" className={`text-[10px] ${badge.cls}`}>
                        {badge.text}
                      </Badge>
                      {s.envOnly ? (
                        <Badge variant="outline" className="border-amber-300 bg-amber-100 text-[10px] text-amber-800">
                          فقط از تنظیمات سرور
                        </Badge>
                      ) : null}
                    </div>
                    <p className="mt-0.5 font-mono text-[10px] text-muted-foreground" dir="ltr">
                      {s.key} · {s.env}
                    </p>
                    {s.help ? (
                      <p className="mt-1 text-xs leading-6 text-muted-foreground">{s.help}</p>
                    ) : null}
                  </div>

                  <div className="flex flex-1 items-center gap-2">
                    {s.type === 'image' ? (
                      <LogoUploader current={values[s.key] ?? ''} pending={pending} flash={flash} />
                    ) : s.type === 'boolean' ? (
                      <select
                        aria-label={s.label}
                        disabled={s.envOnly || pending}
                        value={values[s.key] === '1' || values[s.key] === 'true' ? 'true' : values[s.key] ?? 'false'}
                        onChange={(e) => setValue(s.key, e.target.value)}
                        className={selectCls}
                      >
                        <option value="true">فعال</option>
                        <option value="false">غیرفعال</option>
                      </select>
                    ) : s.type === 'select' ? (
                      <select
                        aria-label={s.label}
                        dir="rtl"
                        disabled={s.envOnly || pending}
                        value={values[s.key] ?? s.default}
                        onChange={(e) => setValue(s.key, e.target.value)}
                        className={`${selectCls} font-bold`}
                      >
                        {(s.options ?? []).map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    ) : s.type === 'textarea' ? (
                      <textarea
                        aria-label={s.label}
                        dir="rtl"
                        disabled={s.envOnly || pending}
                        value={values[s.key] ?? ''}
                        placeholder={s.envOnly ? 'از تنظیمات سرور خوانده می‌شود' : 'خالی = استفاده از مقدار پیش‌فرض'}
                        onChange={(e) => setValue(s.key, e.target.value)}
                        rows={3}
                        className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm leading-7 disabled:opacity-50"
                      />
                    ) : (
                      <Input
                        aria-label={s.label}
                        dir="ltr"
                        type={s.type === 'secret' ? 'password' : s.type === 'number' ? 'number' : 'text'}
                        disabled={s.envOnly || pending}
                        value={values[s.key] ?? ''}
                        placeholder={s.envOnly ? 'از تنظیمات سرور خوانده می‌شود' : 'خالی = استفاده از مقدار پیش‌فرض'}
                        onChange={(e) => setValue(s.key, e.target.value)}
                        onFocus={(e) => {
                          if (s.type === 'secret' && e.target.value === SECRET_MASK) setValue(s.key, '');
                        }}
                        className="h-9 font-mono text-xs"
                      />
                    )}

                    {!s.envOnly && s.source === 'db' ? (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={pending}
                        title="حذف مقدار پنل و بازگشت به ENV/پیش‌فرض"
                        onClick={() => resetMut.mutate(s.key)}
                        className="shrink-0"
                      >
                        بازنشانی
                      </Button>
                    ) : null}
                    {dirty[s.key] ? (
                      <span className="shrink-0 text-lg leading-none text-amber-600" title="ذخیره نشده">
                        ●
                      </span>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex items-center justify-between border-t border-border bg-muted/40 p-4">
            <span className="text-xs text-muted-foreground">
              {dirtyCount > 0 ? `${dirtyCount} تغییر ذخیره‌نشده` : 'همهٔ تغییرات ذخیره شده‌اند'}
            </span>
            <div className="flex items-center gap-3">
              {savedNote ? <span className="text-xs font-black text-emerald-700">{savedNote}</span> : null}
              <Button
                disabled={pending || !byGroup.some((s) => dirty[s.key])}
                onClick={handleSaveGroup}
              >
                {pending ? 'در حال ذخیره…' : 'ذخیرهٔ این بخش'}
              </Button>
            </div>
          </div>
        </Card>
      )}

      <p className="text-xs leading-6 text-muted-foreground">
        نکته: مقادیر گروه «زیرساخت» پیش از اتصال به دیتابیس لازم‌اند، بنابراین فقط از طریق فایل{' '}
        <span className="mx-1 font-mono">.env</span> یا متغیر‌های محیطی داکر قابل تغییرند.
      </p>
    </div>
  );
}
