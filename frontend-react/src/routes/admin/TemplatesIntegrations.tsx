import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CreditCard, GraduationCap, Landmark, Megaphone, Save } from 'lucide-react';
import { useEffect, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { getAdminSettings, saveAdminSettingsBatch, type AdminSetting } from '@/lib/admin-api';
import {
  broadcastToChannels, getIntegrations, testMoodleConnection,
  type BroadcastResult, type MoodleTestResult,
} from '@/lib/integrations-api';

// ═══ Integration settings + consumers — port of the MESSAGING_BOTS /
// LMS_BBB / SHAPARAK tabs of admin/templates (TemplateEngineClient), wired
// to the real Go consumers: channel broadcast, Moodle connection test,
// LMS pull API, payment wage/merchant-key, KYC/Shaparak registry.
// Secrets arrive masked; saving the mask unchanged is a server no-op.

const BOT_FIELDS = [
  'BALE_TOKEN', 'BALE_CHANNEL', 'EITAA_TOKEN', 'EITAA_CHANNEL',
  'TELEGRAM_TOKEN', 'TELEGRAM_CHANNEL', 'SOROUSH_TOKEN', 'SOROUSH_CHANNEL',
];
const MOODLE_FIELDS = ['MOODLE_URL', 'MOODLE_TOKEN', 'MOODLE_PULL_TOKEN'];
const PAY_FIELDS = [
  'PAY_PROVIDER', 'PAY_TERMINAL_ID', 'PAY_MERCHANT_ID', 'PAY_MERCHANT_KEY',
  'PAY_CALLBACK_URL', 'PAY_SANDBOX', 'PAY_WAGE_PERCENT',
];
const GOV_FIELDS = ['KYC_BASE_URL', 'SHAPARAK_BASE_URL'];
const BROADCAST_CHANNELS = ['BALE', 'EITAA', 'SOROUSH', 'TELEGRAM'] as const;
const CHANNEL_FA: Record<string, string> = { BALE: 'بله', EITAA: 'ایتا', SOROUSH: 'سروش', TELEGRAM: 'تلگرام' };

export function TemplatesIntegrations({ onMsg }: { onMsg: (m: { kind: 'ok' | 'err'; text: string }) => void }) {
  const qc = useQueryClient();
  const settingsQ = useQuery({ queryKey: ['admin-settings'], queryFn: getAdminSettings, staleTime: 15_000 });
  const integrationsQ = useQuery({ queryKey: ['admin-integrations'], queryFn: getIntegrations, staleTime: 15_000 });
  const [values, setValues] = useState<Record<string, string>>({});
  const [broadcastText, setBroadcastText] = useState('');
  const [broadcastChannels, setBroadcastChannels] = useState<string[]>([...BROADCAST_CHANNELS]);
  const [broadcastResults, setBroadcastResults] = useState<BroadcastResult[]>([]);
  const [moodleResult, setMoodleResult] = useState<MoodleTestResult | null>(null);

  useEffect(() => {
    if (settingsQ.data) {
      const next: Record<string, string> = {};
      for (const s of settingsQ.data.settings) next[s.key] = s.value;
      setValues(next);
    }
  }, [settingsQ.data]);

  const defOf = (key: string): AdminSetting | undefined =>
    settingsQ.data?.settings.find((s) => s.key === key);

  const saveMut = useMutation({
    mutationFn: (keys: string[]) =>
      saveAdminSettingsBatch(Object.fromEntries(keys.map((k) => [k, values[k] ?? '']))),
    onSuccess: async (message) => {
      onMsg({ kind: 'ok', text: message });
      await qc.invalidateQueries({ queryKey: ['admin-settings'] });
      await qc.invalidateQueries({ queryKey: ['admin-integrations'] });
    },
    onError: (e: Error) => onMsg({ kind: 'err', text: e.message }),
  });
  const broadcastMut = useMutation({
    mutationFn: () => broadcastToChannels(broadcastText.trim(), broadcastChannels),
    onSuccess: (results) => {
      setBroadcastResults(results);
      const sent = results.filter((r) => r.status === 'SENT').length;
      onMsg({ kind: sent > 0 ? 'ok' : 'err', text: `انتشار در کانال‌ها: ${sent} ارسال موفق از ${results.length} کانال.` });
    },
    onError: (e: Error) => onMsg({ kind: 'err', text: e.message }),
  });
  const moodleMut = useMutation({
    mutationFn: testMoodleConnection,
    onSuccess: (r) => setMoodleResult(r),
    onError: (e: Error) => onMsg({ kind: 'err', text: e.message }),
  });

  const field = (key: string) => {
    const def = defOf(key);
    if (!def) return null;
    const value = values[key] ?? '';
    const set = (v: string) => setValues((prev) => ({ ...prev, [key]: v }));
    return (
      <label key={key} className="block space-y-1 text-[10px] text-muted-foreground">
        <span className="font-bold">{def.label} <span className="font-mono" dir="ltr">({key})</span></span>
        {def.type === 'boolean' ? (
          <select value={value === 'true' ? 'true' : 'false'} onChange={(e) => set(e.target.value)}
            className="h-8 w-full rounded-lg border border-input bg-card px-2 text-[11px] font-bold">
            <option value="true">روشن</option>
            <option value="false">خاموش</option>
          </select>
        ) : def.type === 'select' && def.options?.length ? (
          <select value={value} onChange={(e) => set(e.target.value)}
            className="h-8 w-full rounded-lg border border-input bg-card px-2 text-[11px] font-bold">
            {def.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        ) : (
          <Input
            value={value}
            onChange={(e) => set(e.target.value)}
            type={def.type === 'secret' ? 'password' : def.type === 'number' ? 'number' : 'text'}
            dir={def.type === 'url' || def.type === 'secret' ? 'ltr' : undefined}
            className="h-8 text-[11px]"
            autoComplete="off"
          />
        )}
        {def.help ? <span className="block leading-4">{def.help}</span> : null}
      </label>
    );
  };

  const saveButton = (keys: string[], label: string) => (
    <Button size="sm" disabled={saveMut.isPending} onClick={() => saveMut.mutate(keys)}>
      <Save className="size-4" aria-hidden /> {label}
    </Button>
  );

  return (
    <div className="space-y-4">
      {/* ── Messaging bots + public channels + broadcast ── */}
      <Card>
        <CardContent className="space-y-3 pt-4">
          <h2 className="flex items-center gap-2 text-sm font-black">
            <Megaphone className="size-4" aria-hidden /> ربات‌های پیام‌رسان و کانال‌های عمومی
          </h2>
          <div className="grid gap-3 sm:grid-cols-2">{BOT_FIELDS.map(field)}</div>
          {saveButton(BOT_FIELDS, 'ذخیرهٔ تنظیمات پیام‌رسان‌ها')}
          <div className="space-y-2 border-t border-border/60 pt-3">
            <h3 className="text-[11px] font-black">انتشار اطلاعیه در کانال‌ها</h3>
            <textarea
              value={broadcastText}
              onChange={(e) => setBroadcastText(e.target.value)}
              rows={3}
              placeholder="متن اطلاعیه برای انتشار در کانال‌های عمومی دانشگاه…"
              className="w-full rounded-lg border border-input bg-card px-2 py-1.5 text-[11px]"
            />
            <div className="flex flex-wrap items-center gap-3">
              {BROADCAST_CHANNELS.map((ch) => (
                <label key={ch} className="flex items-center gap-1 text-[10px] font-bold">
                  <input
                    type="checkbox"
                    className="size-3.5 accent-violet-600"
                    checked={broadcastChannels.includes(ch)}
                    onChange={(e) => setBroadcastChannels((prev) =>
                      e.target.checked ? [...prev, ch] : prev.filter((x) => x !== ch))}
                  />
                  {CHANNEL_FA[ch]}
                </label>
              ))}
              <Button
                size="sm"
                disabled={broadcastMut.isPending || !broadcastText.trim() || broadcastChannels.length === 0}
                onClick={() => broadcastMut.mutate()}
              >
                <Megaphone className="size-4" aria-hidden />
                {broadcastMut.isPending ? 'در حال انتشار…' : 'انتشار در کانال‌ها'}
              </Button>
            </div>
            {broadcastResults.length > 0 ? (
              <ul className="space-y-1 text-[11px]">
                {broadcastResults.map((r) => (
                  <li key={r.channel} className="flex flex-wrap items-center gap-2">
                    <Badge variant={r.status === 'SENT' ? 'success' : 'secondary'} className="text-[9px]">
                      {CHANNEL_FA[r.channel] ?? r.channel}: {r.status}
                    </Badge>
                    {r.error ? <span className="text-muted-foreground">{r.error}</span> : null}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        </CardContent>
      </Card>

      {/* ── Moodle / LMS ── */}
      <Card>
        <CardContent className="space-y-3 pt-4">
          <h2 className="flex items-center gap-2 text-sm font-black">
            <GraduationCap className="size-4" aria-hidden /> سامانهٔ یادگیری Moodle
          </h2>
          <div className="grid gap-3 sm:grid-cols-2">{MOODLE_FIELDS.map(field)}</div>
          <div className="flex flex-wrap items-center gap-2">
            {saveButton(MOODLE_FIELDS, 'ذخیرهٔ تنظیمات Moodle')}
            <Button size="sm" variant="outline" disabled={moodleMut.isPending} onClick={() => moodleMut.mutate()}>
              {moodleMut.isPending ? 'در حال بررسی…' : 'تست اتصال به Moodle'}
            </Button>
          </div>
          {moodleResult ? (
            moodleResult.site ? (
              <p className="text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                اتصال برقرار است: {moodleResult.site.siteName} — نسخهٔ {moodleResult.site.release}
                {' '}({moodleResult.site.functions} تابع وب‌سرویس در دسترس)
              </p>
            ) : (
              <p className="text-[11px] font-bold text-rose-700 dark:text-rose-300">{moodleResult.error}</p>
            )
          ) : null}
          <p className="text-[10px] leading-5 text-muted-foreground">
            API کششی مودل (LMS pull) در نشانی <span className="font-mono" dir="ltr">/api/lms</span> فعال است:
            پلاگین مودل با هدر <span className="font-mono" dir="ltr">x-lms-token</span> درس‌ها، کاربران،
            ثبت‌نامی‌ها و برنامهٔ کلاسی همین دانشگاه را می‌کشد. توکن خالی یعنی API بسته است.
          </p>
        </CardContent>
      </Card>

      {/* ── Payment gateway ── */}
      <Card>
        <CardContent className="space-y-3 pt-4">
          <h2 className="flex items-center gap-2 text-sm font-black">
            <CreditCard className="size-4" aria-hidden /> درگاه پرداخت الکترونیک
          </h2>
          <div className="grid gap-3 sm:grid-cols-2">{PAY_FIELDS.map(field)}</div>
          {saveButton(PAY_FIELDS, 'ذخیرهٔ تنظیمات درگاه پرداخت')}
          <p className="text-[10px] leading-5 text-muted-foreground">
            درصد کارمزد (PAY_WAGE_PERCENT) هنگام تأیید هر پرداخت آنلاین محاسبه و در ممیزی تراکنش
            ثبت می‌شود؛ مبلغ کامل به حساب دانشجو منظور می‌گردد.
          </p>
        </CardContent>
      </Card>

      {/* ── Government verification services (KYC / Shaparak registry) ── */}
      <Card>
        <CardContent className="space-y-3 pt-4">
          <h2 className="flex items-center gap-2 text-sm font-black">
            <Landmark className="size-4" aria-hidden /> سرویس‌های استعلام دولتی
          </h2>
          <div className="grid gap-3 sm:grid-cols-2">{GOV_FIELDS.map(field)}</div>
          {saveButton(GOV_FIELDS, 'ذخیرهٔ نشانی سرویس‌های استعلام')}
          {integrationsQ.data ? (
            <>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-right text-[11px]">
                  <thead className="bg-muted/60 text-muted-foreground">
                    <tr>{['سرویس', 'نشانی پایه', 'احراز هویت', 'وضعیت'].map((h) => (
                      <th key={h} className="p-2 text-right font-black">{h}</th>
                    ))}</tr>
                  </thead>
                  <tbody>
                    {integrationsQ.data.services.map((s) => (
                      <tr key={s.serviceName} className="border-t border-border/50">
                        <td className="p-2">
                          <div className="font-bold">{s.titleFa}</div>
                          <div className="text-[10px] text-muted-foreground">{s.description}</div>
                          <div className="font-mono text-[10px]" dir="ltr">{s.settingKey} · {s.sampleEndpoint}</div>
                        </td>
                        <td className="p-2 font-mono text-[10px]" dir="ltr">{s.baseUrl || '—'}</td>
                        <td className="p-2 font-mono text-[10px]" dir="ltr">{s.authType}</td>
                        <td className="p-2">
                          {s.configured
                            ? <Badge variant="success" className="text-[9px]">پیکربندی شده</Badge>
                            : <Badge variant="secondary" className="text-[9px]">پیکربندی نشده</Badge>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {integrationsQ.data.audit.length > 0 ? (
                <div className="overflow-x-auto">
                  <h3 className="mb-1 text-[11px] font-black">آخرین استعلام‌های ثبت‌شده</h3>
                  <table className="w-full border-collapse text-right text-[11px]">
                    <thead className="bg-muted/60 text-muted-foreground">
                      <tr>{['سرویس', 'نشانی', 'وضعیت پاسخ', 'مدت (ms)'].map((h) => (
                        <th key={h} className="p-2 text-right font-black">{h}</th>
                      ))}</tr>
                    </thead>
                    <tbody>
                      {integrationsQ.data.audit.slice(0, 10).map((r) => (
                        <tr key={r.id} className="border-t border-border/50">
                          <td className="p-2 font-mono text-[10px]" dir="ltr">{r.serviceName}</td>
                          <td className="p-2 font-mono text-[10px]" dir="ltr">{r.requestUrl}</td>
                          <td className="p-2">{r.responseStatus ?? '—'}</td>
                          <td className="p-2">{r.durationMs ?? '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
            </>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
