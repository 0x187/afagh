import { openPrintStudio } from '@/lib/print-settings';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import { Skeleton } from '@/components/ui/skeleton';
import { getAttendanceList, type AttendanceListData } from '@/lib/edu-api';
import { faDigits } from '@/lib/fa';
import { PrintIssuerFooter } from './RemainingAdminPages';
import PersonPhoto from './students/PersonPhoto';

// ═══ Attendance list — port of admin/attendance-list (+ controls). ═══

const MAX_MATRIX_SESSION_COLS = 15;
const MAX_PHOTO_SESSION_COLS = 11;

function normFa(s: string): string {
  return (s ?? '')
    .replace(/[يﻱﻲ]/g, 'ی')
    .replace(/[كﻙﻚ]/g, 'ک')
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/‌/g, ' ')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function jalaliShort(s: string): string {
  const m = /^(\d{4})[/\-.](\d{1,2})[/\-.](\d{1,2})$/.exec(
    (s || '').trim().replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))),
  );
  return m ? `${m[2].padStart(2, '0')}/${m[3].padStart(2, '0')}` : (s || '');
}

function AttendanceControls({ data, go }: {
  data: AttendanceListData;
  go: (cid: number | null, photos: boolean, termId: number | null, sort: string) => void;
}) {
  const [q, setQ] = useState('');
  const [prof, setProf] = useState('');
  const [faculty, setFaculty] = useState('');
  const [dept, setDept] = useState('');
  const { terms, offerings, selectedTerm, selectedCid, photos, sortKey } = data;

  const navigate = (cid: number | null, newPhotos: boolean, termId: number | null, newSort: string) => {
    setQ('');
    go(cid, newPhotos, termId, newSort);
  };
  const facultyOpts = useMemo(
    () => [...new Set(offerings.map((o) => o.faculty).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'fa')),
    [offerings],
  );
  const deptOpts = useMemo(
    () => [...new Set(offerings.filter((o) => !faculty || o.faculty === faculty).map((o) => o.department).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b, 'fa')),
    [offerings, faculty],
  );
  const filtered = useMemo(() => {
    const nq = normFa(q);
    const np = normFa(prof);
    return offerings.filter((o) => {
      if (faculty && o.faculty !== faculty) return false;
      if (dept && o.department !== dept) return false;
      if (nq && !(normFa(o.displayTitle).includes(nq) || normFa(o.codes).includes(nq))) return false;
      if (np && !(normFa(o.profCodes).includes(np) || normFa(o.profs).includes(np))) return false;
      return true;
    });
  }, [offerings, faculty, dept, q, prof]);
  const filtersActive = q !== '' || prof !== '' || faculty !== '' || dept !== '';

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm print:hidden">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-sm font-black text-slate-900 sm:text-base">صدور لیست حضور و غیاب</h1>
          <p className="mt-0.5 text-xs font-bold text-slate-500">
            جستجوی درس/استاد، انتخاب کلاس و چاپ — کلاس‌های ادغامی یک لیست مشترک می‌گیرند
          </p>
        </div>
        <button
          type="button"
          onClick={() => openPrintStudio()}
          className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-medium text-white shadow-sm transition-colors hover:bg-slate-900 print:hidden"
        >
          <span aria-hidden>🖨️</span>
          <span>چاپ / ذخیره PDF</span>
        </button>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
          نیمسال
          <select
            value={selectedTerm ?? ''}
            onChange={(e) => navigate(selectedCid, photos, Number(e.target.value) || null, sortKey)}
            className="rounded-xl border border-slate-300 px-3 py-2 text-xs font-bold text-slate-900"
          >
            {terms.map((t) => (
              <option key={t.id} value={t.id}>{t.title}{t.isCurrent === 1 ? ' (جاری)' : ''}</option>
            ))}
          </select>
        </label>
        <label
          title="تیک: چاپ لیست همراه عکس دانشجویان — بدون تیک: ماتریس جلسات"
          className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-300 px-3 py-2 text-xs font-bold text-slate-900 hover:bg-slate-50"
        >
          <input
            type="checkbox"
            checked={photos}
            onChange={(e) => navigate(selectedCid, e.target.checked, selectedTerm, sortKey)}
            className="h-4 w-4 accent-slate-900"
          />
          عکسدار
        </label>
        <label className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
          مرتب‌سازی
          <select
            value={sortKey}
            onChange={(e) => navigate(selectedCid, photos, selectedTerm, e.target.value)}
            className="rounded-xl border border-slate-300 px-3 py-2 text-xs font-bold text-slate-900"
          >
            <option value="name">نام خانوادگی</option>
            <option value="code">شماره دانشجویی</option>
            <option value="row">ترتیب ثبت‌نام</option>
          </select>
        </label>
        {filtersActive && (
          <button
            type="button"
            onClick={() => { setQ(''); setProf(''); setFaculty(''); setDept(''); }}
            className="rounded-xl border border-slate-300 px-3 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50"
          >
            پاک‌کردن فیلتر‌ها
          </button>
        )}
      </div>

      <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && filtered.length > 0) {
              e.preventDefault();
              navigate(filtered[0].id, photos, selectedTerm, sortKey);
            }
          }}
          placeholder="جستجوی درس — کد یا عنوان (اینتر = اولین نتیجه)"
          title="با اینتر، اولین کلاسِ نتیجه مستقیم باز می‌شود"
          className="rounded-xl border border-slate-300 px-3 py-2 text-xs font-bold text-slate-900"
        />
        <input
          type="search"
          value={prof}
          onChange={(e) => setProf(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && filtered.length > 0) {
              e.preventDefault();
              navigate(filtered[0].id, photos, selectedTerm, sortKey);
            }
          }}
          placeholder="استاد — کد یا نام (اینتر = اولین نتیجه)"
          title="با اینتر، اولین کلاسِ نتیجه مستقیم باز می‌شود"
          className="rounded-xl border border-slate-300 px-3 py-2 text-xs font-bold text-slate-900"
        />
        <select
          value={faculty}
          onChange={(e) => { setFaculty(e.target.value); setDept(''); }}
          className="rounded-xl border border-slate-300 px-3 py-2 text-xs font-bold text-slate-900"
        >
          <option value="">همهٔ دانشکده‌ها</option>
          {facultyOpts.map((f) => <option key={f} value={f}>{f}</option>)}
        </select>
        <select
          value={dept}
          onChange={(e) => setDept(e.target.value)}
          className="rounded-xl border border-slate-300 px-3 py-2 text-xs font-bold text-slate-900"
        >
          <option value="">همهٔ گروه‌های آموزشی</option>
          {deptOpts.map((d) => <option key={d} value={d}>{d}</option>)}
        </select>
      </div>

      <div className="mt-3 max-h-72 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200">
        {filtered.length === 0 ? (
          <div className="p-4 text-center text-xs font-bold text-slate-500">کلاسی با این جستجو/فیلتر پیدا نشد.</div>
        ) : filtered.map((o) => (
          <button
            key={o.id}
            type="button"
            onClick={() => navigate(o.id, photos, selectedTerm, sortKey)}
            className={`block w-full px-3 py-2 text-right transition ${o.id === selectedCid ? 'bg-slate-900 text-white' : 'hover:bg-slate-50'}`}
          >
            <span className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-black">{o.displayTitle}</span>
              {o.mergedCount > 1 && (
                <span className={`rounded px-1.5 py-0.5 text-xs font-black ${o.id === selectedCid ? 'bg-white/20' : 'bg-amber-100 text-amber-800'}`}>
                  ادغامی × {o.mergedCount}
                </span>
              )}
              {o.groupNumber != null && (
                <span className={`text-xs font-bold ${o.id === selectedCid ? 'text-slate-200' : 'text-slate-500'}`}>گروه {o.groupNumber}</span>
              )}
            </span>
            <span className={`mt-0.5 block text-xs font-bold ${o.id === selectedCid ? 'text-slate-200' : 'text-slate-500'}`}>
              {[o.codes, o.department, o.faculty, o.profs ? `استاد: ${o.profs}` : '', o.profCodes ? `(${o.profCodes})` : ''].filter(Boolean).join(' — ')}
            </span>
          </button>
        ))}
        {filtered.length > 0 && (
          <div className="px-3 py-1.5 text-xs font-bold text-slate-400">{filtered.length} کلاس</div>
        )}
      </div>
    </div>
  );
}

export function AdminAttendanceListPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const queryString = searchParams.toString();
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['attendance-list', queryString],
    queryFn: () => getAttendanceList(new URLSearchParams(queryString)),
    retry: false,
  });

  if (isLoading) return <Skeleton className="h-96 w-full" />;
  if (isError || !data) {
    return (
      <div className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-800">
        {error instanceof Error ? error.message : 'خواندن لیست حضور و غیاب ناموفق بود.'}
      </div>
    );
  }

  const go = (cid: number | null, photos: boolean, termId: number | null, sort: string) => {
    const params = new URLSearchParams();
    if (termId) params.set('term', String(termId));
    if (cid) params.set('cid', String(cid));
    if (photos) params.set('photos', '1');
    if (sort && sort !== 'name') params.set('sort', sort);
    setSearchParams(params);
  };

  const { chosen, columns, roster, photos } = data;
  const shownCols = columns.slice(0, photos ? MAX_PHOTO_SESSION_COLS : MAX_MATRIX_SESSION_COLS);
  const extraCols = columns.length - shownCols.length;
  const colSpan = photos
    ? 4 + shownCols.length + (extraCols > 0 ? 1 : 0) + 1
    : 3 + shownCols.length + (extraCols > 0 ? 1 : 0);

  const headerBox = (
    <div className="attl-head">
      <div className="flex items-center justify-center gap-3">
        {data.universityLogoUrl ? (
          <img src={data.universityLogoUrl} alt="آرم دانشگاه" className="attl-logo" />
        ) : (
          <span className="attl-logo-ph">ارم دانشگاه</span>
        )}
        <div className="min-w-0">
          <div className="attl-uni">{data.universityTitle || 'دانشگاه'}</div>
          <div className="attl-title">{photos ? 'لیست حضور و غیاب (همراه عکس)' : 'لیست حضور و غیاب'}</div>
          {chosen && (
            <div className="attl-meta">
              <span>{chosen.displayTitle} ({chosen.codes})</span>
              {chosen.merged && <span className="attl-badge">ادغامی × {faDigits(chosen.memberIds.length)}</span>}
              {chosen.groupNumber != null && <span>— گروه {faDigits(chosen.groupNumber)}</span>}
              <span className="attl-sep">|</span>
              <span>استاد: {chosen.profs || '—'}{chosen.profCodes ? ` (${chosen.profCodes})` : ''}</span>
            </div>
          )}
          <div className="attl-meta attl-meta2">
            <span>{data.termTitle}</span>
            <span className="attl-sep">|</span>
            <span>تعداد جلسات: {faDigits(columns.length)}</span>
            <span className="attl-sep">|</span>
            <span>تعداد دانشجو: {faDigits(roster.length)}</span>
            <span className="attl-sep">|</span>
            <span>تاریخ چاپ: {faDigits(data.todayJalali)}</span>
            {chosen?.faculty && <span className="attl-sep">|</span>}
            {chosen?.faculty && <span>{chosen.department ? `${chosen.faculty} — ${chosen.department}` : chosen.faculty}</span>}
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div className="space-y-4">
      <AttendanceControls data={data} go={go} />

      {!data.selectedTerm || !chosen ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 print:hidden">
          ابتدا نیمسال و کلاس را انتخاب کنید.
        </div>
      ) : roster.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 print:hidden">
          برای این کلاس ثبت‌نام فعالی وجود ندارد.
        </div>
      ) : (
        <div className="print-area">
          <style>{`
            @media print {
              @page { size: A4 portrait; margin: 8mm; }
            }
            table.attl { width: 100%; max-width: 100%; border-collapse: collapse; table-layout: fixed; font-size: ${photos ? '8.5pt' : '8pt'}; }
            table.attl th, table.attl td { border: 1px solid #64748b; padding: ${photos ? '3px 3px' : '2px 2px'}; text-align: center; vertical-align: middle; overflow: hidden; }
            table.attl thead { display: table-header-group; }
            table.attl tr { break-inside: avoid; page-break-inside: avoid; }
            table.attl th { background: #f1f5f9; font-weight: 900; font-size: 7pt; line-height: 1.4; }
            table.attl th.attl-headcell { background: #ffffff; border: 0; padding: 0 0 3px; }
            .attl-name { text-align: right !important; font-weight: 700; white-space: nowrap; overflow: hidden; }
            .attl-code { direction: ltr; white-space: nowrap; overflow: hidden; font-size: 8.5pt; }
            .attl-photo { width: 9mm; height: 12mm; }
            .attl-photo > div, .attl-photo > img { width: 9mm !important; height: 12mm !important; }
            .attl-head { border: 1.5px solid #334155; border-radius: 6px; padding: 6px 10px; text-align: center; }
            .attl-logo { height: 14mm; width: 14mm; object-fit: contain; }
            .attl-logo-ph { display: inline-block; height: 12mm; width: 12mm; border: 1.5px dashed #94a3b8; border-radius: 4px; line-height: 12mm; font-size: 6.5pt; font-weight: 700; color: #94a3b8; }
            .attl-uni { font-weight: 900; font-size: 10.5pt; }
            .attl-title { font-weight: 900; font-size: 11pt; margin-top: 1px; }
            .attl-meta { font-size: 8.5pt; font-weight: 700; color: #1e293b; margin-top: 2px; }
            .attl-badge { display: inline-block; margin: 0 3px; padding: 0 4px; border: 1px solid #b45309; border-radius: 3px; color: #b45309; font-size: 7pt; }
            .attl-meta2 { color: #475569; font-size: 8pt; }
            .attl-sep { padding: 0 4px; color: #94a3b8; }
            .attl-sign-row td { height: 14mm; border: 1px solid #64748b; text-align: right; font-size: 9pt; font-weight: 700; padding: 2px 4px; }
            .attl-note { margin-top: 4px; font-size: 7.5pt; font-weight: 700; color: #475569; text-align: right; }
          `}</style>
          <table className="attl">
            <caption className="sr-only">لیست حضور و غیاب کلاس</caption>
            <colgroup>
              <col style={{ width: '7mm' }} />
              {photos && <col style={{ width: '12mm' }} />}
              <col />
              <col style={{ width: '26mm' }} />
              {shownCols.map((c) => <col key={c.key} style={{ width: '7mm' }} />)}
              {extraCols > 0 && <col style={{ width: '7mm' }} />}
              {photos && <col style={{ width: '18mm' }} />}
            </colgroup>
            <thead>
              <tr><th scope="col" colSpan={colSpan} className="attl-headcell">{headerBox}</th></tr>
              <tr>
                <th scope="col">#</th>
                {photos && <th scope="col">عکس</th>}
                <th scope="col">نام و نام خانوادگی</th>
                <th scope="col">شماره دانشجویی</th>
                {shownCols.map((c, i) => (
                  <th scope="col" key={c.key}>
                    {photos ? faDigits(c.sessionNo ?? i + 1) : `ج${faDigits(c.sessionNo ?? i + 1)}`}
                    <br />
                    <span style={{ fontWeight: 700, fontSize: '6pt' }}>
                      {faDigits(jalaliShort(c.sessionDate))}{c.isMakeUp ? '*' : ''}
                    </span>
                  </th>
                ))}
                {extraCols > 0 && <th scope="col">…</th>}
                {photos && <th scope="col">امضا</th>}
              </tr>
            </thead>
            <tbody>
              {roster.map((r, i) => (
                <tr key={r.studentId}>
                  <td>{faDigits(i + 1)}</td>
                  {photos && (
                    <td className="attl-photo">
                      <PersonPhoto userId={r.userId} hasPhoto={r.hasPhoto} className="w-10 h-12" icon="👤" label="عکس" />
                    </td>
                  )}
                  <td className="attl-name">{`${r.firstName ?? ''} ${r.lastName ?? ''}`.trim()}</td>
                  <td className="attl-code">{r.studentCode}</td>
                  {shownCols.map((c) => <td key={c.key} />)}
                  {extraCols > 0 && <td />}
                  {photos && <td />}
                </tr>
              ))}
            </tbody>
          </table>
          {extraCols > 0 && (
            <div className="attl-note">
              تعداد کل جلسات {faDigits(columns.length)} است و {faDigits(shownCols.length)} جلسهٔ نخست در جدول آمده؛
              جلسات {faDigits(shownCols.length + 1)} به بعد را در ستون «…» با دست بنویسید
              {columns.some((c) => c.isMakeUp) ? ' — ستارهٔ (*) یعنی جلسهٔ جبرانی' : ''}.
            </div>
          )}
          {columns.some((c) => c.isMakeUp) && extraCols <= 0 && (
            <div className="attl-note">ستارهٔ (*) بالای شمارهٔ جلسه یعنی جلسهٔ جبرانی.</div>
          )}
          <table className="attl" style={{ marginTop: '4mm' }}>
            <caption className="sr-only">امضای استاد درس و کارشناس آموزش</caption>
            <tbody>
              <tr className="attl-sign-row">
                <td style={{ width: '50%' }}>امضای استاد درس</td>
                <td style={{ width: '50%' }}>امضای کارشناس آموزش</td>
              </tr>
            </tbody>
          </table>
          <PrintIssuerFooter issuer={data.issuer} />
        </div>
      )}
    </div>
  );
}
