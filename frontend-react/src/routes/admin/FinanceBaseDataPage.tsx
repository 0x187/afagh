// ═══ Finance base data — port of admin/finance/base-data (BaseDataClient) ═══
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { useMemo, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { faDigits, faNumber } from '@/lib/fa';
import {
  BASE_ENTITIES, createBaseData, deleteBaseData, getBaseData, updateBaseData,
  type BaseDataPayload, type BaseEntitySpec, type BaseFieldSpec,
} from '@/lib/finance-wave-c-api';

type Row = Record<string, unknown>;

function cellText(spec: BaseEntitySpec, field: string, row: Row, refs: BaseDataPayload['refs']): string {
  const v = row[field];
  if (v === null || v === undefined || v === '') return '—';
  const f = spec.fields.find((x) => x.name === field);
  if (f?.kind === 'select' && f.options) {
    return f.options.find((o) => o.value === String(v))?.label ?? String(v);
  }
  if (f?.kind === 'ref' && f.ref) {
    const hit = (refs[f.ref] ?? []).find((o) => Number(o.value) === Number(v));
    return hit?.label ?? `#${v}`;
  }
  if (f?.kind === 'term') {
    const hit = (refs.__termIds ?? []).find((o) => Number(o.value) === Number(v));
    return hit?.label ?? `#${v}`;
  }
  if (f?.kind === 'money' || f?.kind === 'number') return faNumber(Number(v));
  if (f?.kind === 'date') return faDigits(String(v).slice(0, 10));
  return String(v);
}

export function AdminFinanceBaseDataPage() {
  const qc = useQueryClient();
  const [searchParams] = useSearchParams();
  const initial = searchParams.get('entity');
  const [active, setActive] = useState<string>(
    initial && BASE_ENTITIES.some((e) => e.key === initial) ? initial : BASE_ENTITIES[0].key,
  );
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<Row | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const spec = useMemo(
    () => BASE_ENTITIES.find((e) => e.key === active) ?? BASE_ENTITIES[0], [active]);
  const { data: payload, isLoading, error } = useQuery({
    queryKey: ['finance-base-data', active, page],
    queryFn: () => getBaseData(active, page),
    staleTime: 10_000,
  });
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['finance-base-data'] }); };
  const notify = (ok: boolean, text: string) => setMsg({ ok, text });

  const openCreate = () => {
    const init: Record<string, string> = {};
    for (const f of spec.fields) {
      init[f.name] = f.kind === 'select' && f.options?.length ? f.options[0].value : '';
    }
    setForm(init);
    setEditing(null);
    setFormOpen(true);
  };
  const openEdit = (row: Row) => {
    const init: Record<string, string> = {};
    for (const f of spec.fields) {
      const v = row[f.name];
      init[f.name] = v === null || v === undefined ? '' : String(v).slice(0, f.kind === 'date' ? 10 : undefined);
    }
    setForm(init);
    setEditing(row);
    setFormOpen(true);
  };

  const submit = useMutation({
    mutationFn: () => (editing
      ? updateBaseData(active, Number(editing.id), form)
      : createBaseData(active, form)),
    onSuccess: () => {
      notify(true, editing ? 'ویرایش ثبت شد' : 'ردیف جدید ثبت شد');
      setFormOpen(false);
      refresh();
    },
    onError: (e) => notify(false, e instanceof Error ? e.message : 'خطا در ثبت'),
  });
  const remove = useMutation({
    mutationFn: (row: Row) => deleteBaseData(active, Number(row.id)),
    onSuccess: () => { notify(true, 'حذف شد'); refresh(); },
    onError: (e) => notify(false, e instanceof Error ? e.message : 'خطا در حذف'),
  });

  const refs = payload?.refs ?? {};
  const terms = payload?.terms ?? [];
  const total = payload?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / (payload?.pageSize ?? 50)));

  return (
    <div className="space-y-3">
      <Card className="border-0 bg-gradient-to-l from-fuchsia-900 via-purple-900 to-slate-950 text-white">
        <CardContent className="flex flex-wrap items-center justify-between gap-2 p-5">
          <div>
            <h1 className="text-base font-black sm:text-lg"><span aria-hidden>🗂️</span> دادهٔ پایهٔ مالی</h1>
            <p className="mt-0.5 text-xs text-fuchsia-100">
              ورود داده برای گزارش‌های سود و زیان، ترازنامه، پیمانکاری، VAT، انبار، هزینه و حقوقی
            </p>
          </div>
          <Button size="sm" className="bg-white/15 text-white hover:bg-white/25" onClick={openCreate}>
            ＋ ردیف جدید
          </Button>
        </CardContent>
      </Card>

      {msg ? (
        <div className={`rounded-xl border px-4 py-2 text-xs ${msg.ok ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-rose-200 bg-rose-50 text-rose-900'}`}>
          {msg.text}
        </div>
      ) : null}

      <div className="flex flex-wrap gap-1" role="tablist" aria-label="موجودیت‌های دادهٔ پایه">
        {BASE_ENTITIES.map((e) => (
          <Button key={e.key} size="sm" variant={active === e.key ? 'default' : 'outline'} role="tab"
            aria-selected={active === e.key}
            onClick={() => { setActive(e.key); setPage(1); setFormOpen(false); }}>
            <span aria-hidden>{e.icon}</span> {e.title}
          </Button>
        ))}
      </div>

      {formOpen ? (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm">
              {editing ? `ویرایش ردیف #${faNumber(Number(editing.id))}` : `ردیف جدید — ${spec.title}`}
            </CardTitle>
            <Button size="sm" variant="outline" onClick={() => setFormOpen(false)}>✕ بستن</Button>
          </CardHeader>
          <CardContent className="space-y-2">
            <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
              {spec.fields.map((f) => (
                <FieldInput key={f.name} field={f} value={form[f.name] ?? ''}
                  onChange={(v) => setForm((s) => ({ ...s, [f.name]: v }))}
                  refs={refs} terms={terms} />
              ))}
            </div>
            <div className="flex gap-2">
              <Button size="sm" disabled={submit.isPending} onClick={() => submit.mutate()}>
                {editing ? 'ذخیرهٔ تغییرات' : 'ثبت'}
              </Button>
              <Button size="sm" variant="outline" onClick={() => setFormOpen(false)}>انصراف</Button>
            </div>
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">
            {spec.title}
            <span className="ms-2 text-[11px] font-normal text-muted-foreground">
              {faNumber(total)} ردیف · تغذیهٔ: {spec.feeds.join('، ')}
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {isLoading ? <Skeleton className="h-40 w-full" /> : error ? (
            <p className="py-8 text-center text-xs text-rose-700">
              {error instanceof Error ? error.message : 'بارگذاری ناموفق بود.'}
            </p>
          ) : !payload || payload.rows.length === 0 ? (
            <p className="py-8 text-center text-xs text-muted-foreground">
              هنوز ردیفی ثبت نشده است. با «＋ ردیف جدید» شروع کنید.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-right text-xs">
                <thead><tr className="border-b border-border bg-muted/60 text-muted-foreground">
                  {spec.list.map((c) => (
                    <th key={c} className="p-2">
                      {spec.fields.find((f) => f.name === c)?.label ?? c}
                    </th>
                  ))}
                  <th className="p-2 text-center">عملیات</th>
                </tr></thead>
                <tbody>
                  {payload.rows.map((row) => (
                    <tr key={String(row.id)} className="border-b border-border/60">
                      {spec.list.map((c) => (
                        <td key={c} className="p-2">{cellText(spec, c, row, refs)}</td>
                      ))}
                      <td className="p-2 text-center">
                        <div className="flex justify-center gap-1">
                          <Button size="sm" variant="outline" title="ویرایش" onClick={() => openEdit(row)}>
                            <span aria-hidden>✏️</span>
                          </Button>
                          <Button size="sm" variant="outline" title="حذف" disabled={remove.isPending}
                            onClick={() => {
                              if (window.confirm(`این ردیف از «${spec.title}» حذف شود؟ این عمل بازگشت‌ناپذیر است.`)) {
                                remove.mutate(row);
                              }
                            }}>
                            <span aria-hidden>🗑️</span>
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="flex items-center gap-2 text-xs">
            <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>قبلی</Button>
            <span>صفحهٔ {faNumber(page)} از {faNumber(pages)}</span>
            <Button size="sm" variant="outline" disabled={page >= pages} onClick={() => setPage(page + 1)}>بعدی</Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

const selectCls = 'h-9 w-full rounded-md border border-input bg-background px-2 text-xs';

function FieldInput({ field, value, onChange, refs, terms }: {
  field: BaseFieldSpec;
  value: string;
  onChange: (v: string) => void;
  refs: BaseDataPayload['refs'];
  terms: BaseDataPayload['terms'];
}) {
  let control: React.ReactNode;
  if (field.kind === 'select' && field.options) {
    control = (
      <select className={selectCls} value={value} onChange={(e) => onChange(e.target.value)}>
        {!field.required ? <option value="">—</option> : null}
        {field.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    );
  } else if (field.kind === 'ref' && field.ref) {
    control = (
      <select className={selectCls} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">— انتخاب کنید —</option>
        {(refs[field.ref] ?? []).map((o) => (
          <option key={o.value} value={String(o.value)}>{o.label}</option>
        ))}
      </select>
    );
  } else if (field.kind === 'term') {
    control = (
      <select className={selectCls} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">— سالانه —</option>
        {(refs.__termIds ?? []).map((o) => (
          <option key={o.value} value={String(o.value)}>{faDigits(o.label)}</option>
        ))}
      </select>
    );
  } else if (field.kind === 'termCode') {
    control = (
      <select className={selectCls} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">— سالانه —</option>
        {terms.map((o) => <option key={o.value} value={o.value}>{faDigits(o.label)}</option>)}
      </select>
    );
  } else if (field.kind === 'textarea') {
    control = (
      <textarea className="min-h-16 w-full rounded-md border border-input bg-background px-2 py-1.5 text-xs"
        value={value} maxLength={field.maxLength} onChange={(e) => onChange(e.target.value)} />
    );
  } else if (field.kind === 'date') {
    control = <Input type="date" value={value} onChange={(e) => onChange(e.target.value)} />;
  } else if (field.kind === 'money' || field.kind === 'number') {
    const isMoney = field.kind === 'money';
    control = (
      <Input type="text" inputMode={isMoney ? 'numeric' : 'decimal'} dir="ltr" value={value} placeholder="0"
        onChange={(e) => {
          const raw = e.target.value.replace(/[^\d.]/g, '');
          if (isMoney) { onChange(raw.replace(/\./g, '')); return; }
          const i = raw.indexOf('.');
          onChange(i === -1 ? raw : raw.slice(0, i + 1) + raw.slice(i + 1).replace(/\./g, ''));
        }} />
    );
  } else {
    control = (
      <Input type="text" value={value} maxLength={field.maxLength}
        onChange={(e) => onChange(e.target.value)} />
    );
  }
  return (
    <div>
      <Label className="text-xs">{field.label}{field.required ? ' *' : ''}</Label>
      {control}
      {field.hint ? <div className="mt-0.5 text-[11px] text-muted-foreground">{field.hint}</div> : null}
    </div>
  );
}
