// ═══ Door-sign poster (پوستر سردر کلاس) — port of weekly-board/door-sign-print.tsx ═══
//
// One A4 landscape sheet (297×210mm, no browser scaling), whole week on one
// page. Model A: days as columns; model B: days as rows. Detail modes are
// explicit user choices: 'title' (course name only, largest font) or
// 'prof' (name + professor) — class time is never printed on the card
// because its position on the time axis shows it. Week badge (فرد/زوج/زوج و
// فرد) is always inline in the title; busy days get weighted space
// (doorSignDayWeights) and title font is shrink-to-fit (fitTitlePt).
// Data comes from the existing weekly-board payload filtered to one room —
// no student-level data ever reaches the poster.
import type { CSSProperties } from 'react';

import { faDigits } from '@/lib/fa';
import { layoutCalendarDay, type CalendarWeekType } from '@/lib/calendar-layout';
import {
  BODY_MM_A, GRID_INNER_MM, HOUR_COL_MM, LABEL_COL_MM, ROW_MM_B_TOTAL,
  doorSignBadgeMetrics, doorSignDayShare, doorSignDayWeights, fitTitlePt,
  maxTitleLines, normalizeDoorSignAxis,
} from '@/lib/door_sign-fit';

export type DoorSignDetail = 'title' | 'prof';
export const DOOR_DETAIL_COOKIE = 'door_sign_detail';

export type DoorSignEntry = {
  offeringId: number;
  groupNumber?: number;
  courseCode?: string;
  courseTitle: string;
  courseType?: string;
  dayOfWeek: number | null;
  startTime: string;
  endTime: string;
  professor?: string;
  enrolledCount?: number;
  capacity?: number;
  weekType?: CalendarWeekType;
  merged?: boolean;
};

export type DoorSignProps = {
  entries: DoorSignEntry[];
  room: { id: number; name: string; buildingName?: string | null; floor?: string | null } | null;
  termTitle: string;
  universityName?: string | null;
  logoUrl?: string | null;
  headerFaculty?: string;
  headerDept?: string;
  appVersion?: string;
  /** تصویر QR آماده (data URL) برای تأیید حضور استاد — /p/room-<id> */
  qrDataUrl?: string;
  mono?: boolean;
  model?: 'A' | 'B';
  startHour?: number;
  endHour?: number;
  detail?: DoorSignDetail;
  showCode?: boolean;
  printCount?: boolean;
};

const DAYS = ['شنبه', 'یکشنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنج‌شنبه', 'جمعه'];
const WEEK_FA: Record<CalendarWeekType, string> = { ODD: 'فرد', EVEN: 'زوج', BOTH: 'زوج و فرد', ALL: '' };

const spaceDigits = (s: string) =>
  s.replace(/([^\s۰-۹])([۰-۹])/g, '$1 $2').replace(/([۰-۹])([^\s۰-۹])/g, '$1 $2');

function WeekBadge({ weekType }: { weekType: CalendarWeekType }) {
  const w = WEEK_FA[weekType];
  if (!w) return null;
  return <span className={`ds-wk${w.length > 4 ? ' ds-wk-lg' : ''}`}>{w}</span>;
}

const CSS = `
@page ds-a4 { size: A4 landscape; margin: 0; }
.ds-sheet { page: ds-a4; width:297mm; height:210mm; padding:5mm 6mm 4mm; display:flex; flex-direction:column;
  background:#fff; color:#0f172a; direction:rtl; font-family:'Vazirmatn',Tahoma,sans-serif; overflow:hidden; }
.ds-sheet * { box-sizing:border-box; }
.ds-hd { display:flex; align-items:center; gap:5mm; height:30mm; }
.ds-logo-col { display:flex; flex-direction:column; align-items:center; justify-content:center; height:30mm; }
.ds-logo { height:16mm; width:auto; display:block; }
.ds-uni { font-size:8pt; font-weight:700; color:#1e2a6e; text-align:center; margin-top:1.4mm; line-height:1.2; }
.ds-mid { flex:1; text-align:center; min-width:0; }
.ds-kicker { font-size:8pt; font-weight:700; color:#1e2a6e; }
.ds-title { font-size:30pt; font-weight:900; line-height:1.15; }
.ds-sub { font-size:8.2pt; color:#334155; margin-top:1.6mm; }
.ds-room { text-align:center; min-width:32mm; border-inline-start:0.6pt solid #cbd5e1; border-inline-end:0.6pt solid #cbd5e1; padding:0 3mm; }
.ds-rm-label { font-size:6.5pt; color:#475569; }
.ds-rm-num { font-size:22pt; font-weight:700; line-height:1.05; }
.ds-rm-sub { font-size:5.8pt; color:#475569; line-height:1.25; }
.ds-qr { text-align:center; width:28mm; }
.ds-qr img { width:22mm; height:22mm; display:block; margin:0 auto; }
.ds-qr-cap { font-size:5.2pt; color:#475569; line-height:1.25; margin-top:0.5mm; }
.ds-rule { border-top:1.1pt solid #1e2a6e; margin:1.2mm 0 0; }
.ds-rule2 { border-top:0.4pt solid #94a3b8; margin:0.4mm 0 1.2mm; }
.ds-brand-b { text-align:center; font-size:7pt; font-weight:800; color:#1e2a6e; padding-top:1mm; }
.ds-grid { flex:1; display:grid; grid-template-rows:8.5mm 1fr; border:1.1pt solid #000; min-height:0; }
.ds-dh { background:#1e2a6e; color:#fff; font-size:12pt; font-weight:700; display:flex; align-items:center; justify-content:center; border-inline-start:1.1pt solid #000; }
.ds-dh.fri { background:#334155; }
.ds-dh.corner { background:#fff; color:#0f172a; font-size:8pt; border-inline-start:0; }
.ds-gut { position:relative; }
.ds-hl { position:absolute; inset-inline:0; font-size:11pt; font-weight:700; text-align:center; font-variant-numeric:tabular-nums; }
.ds-hh { position:absolute; inset-inline:0; font-size:6.2pt; font-weight:600; color:#6b7280; text-align:center; }
.ds-day { position:relative; border-inline-start:1.1pt solid #000; }
.ds-day.fri { background:#f1f5f9; }
.ds-ln { position:absolute; inset-inline:0; border-top:0.7pt solid #64748b; }
.ds-ln.half { border-top:0.5pt dashed #94a3b8; }
.ds-ln.end { border-top:0; }
.ds-grid-b { flex:1; display:grid; border:1.1pt solid #000; min-height:0; }
.ds-th-b { position:relative; border-bottom:1.1pt solid #000; }
.ds-thl-b { position:absolute; top:50%; font-size:12pt; font-weight:700; text-align:center; font-variant-numeric:tabular-nums; white-space:nowrap; }
.ds-dl-b { border-inline-end:1.1pt solid #000; border-bottom:1.1pt solid #000; display:flex; align-items:center; justify-content:center; font-size:12pt; font-weight:700; text-align:center; }
.ds-dl-b.fri { background:#f1f5f9; }
.ds-corner-b { border-inline-end:1.1pt solid #000; border-bottom:1.1pt solid #000; display:flex; align-items:center; justify-content:center; font-size:8pt; font-weight:700; }
.ds-day-b { position:relative; border-bottom:1.1pt solid #000; }
.ds-day-b.fri { background:#f1f5f9; }
.ds-lnv { position:absolute; top:0; bottom:0; width:0; border-inline-start:.7pt solid #64748b; }
.ds-lnv.half { border-inline-start:.5pt dashed #94a3b8; }
.ds-slot { position:absolute; padding:0.4mm 0.35mm; }
.ds-card { container-type:size; width:100%; height:100%; overflow:hidden; border:0.7pt solid #6366f1; background:#eef2ff;
  border-radius:1mm; padding:0.5mm 0.9mm; display:flex; flex-direction:column; justify-content:center; gap:0.2mm; }
.ds-card.lab { border-color:#d97706; background:#fffbeb; }
.ds-t { font-weight:700; line-height:1.14; color:#0b1020; display:-webkit-box; -webkit-box-orient:vertical; overflow:hidden; overflow-wrap:anywhere; }
.ds-wk { display:inline-block; margin-inline-start:1mm; border:0.6pt solid #b45309; border-radius:0.7mm; padding:0 0.5mm;
  color:#b45309; font-weight:700; font-size:0.56em; white-space:nowrap; vertical-align:middle; }
.ds-wk-lg { font-size:0.46em; padding:0 0.4mm; margin-inline-start:0.7mm; }
.ds-p { font-weight:400; line-height:1.14; color:#334155; display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2; overflow:hidden;
  font-size:clamp(6pt, min(17cqh, 8cqi), 9.5pt); }
.ds-code { display:inline-block; max-width:100%; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;
  font-size:6pt; font-weight:700; color:#475569; }
.ds-cnt { display:block; font-weight:600; line-height:1.1; color:#0f766e; font-size:6.5pt; }
.ds-m1 .ds-p { display:none !important; }
.ds-ft { display:flex; align-items:center; justify-content:space-between; gap:4mm; font-size:7pt; color:#334155; padding-top:1.2mm; }
.ds-chip { display:inline-block; border:0.6pt solid #b45309; border-radius:0.7mm; padding:0 0.9mm; color:#b45309; font-weight:700; font-size:6pt; }
.ds-sw { display:inline-block; width:3mm; height:2mm; border:0.6pt solid #6366f1; background:#eef2ff; border-radius:0.5mm; vertical-align:middle; }
.ds-sw.lab { border-color:#d97706; background:#fffbeb; }
.ds-mono .ds-dh, .ds-mono .ds-dh.fri { background:#fff; color:#0f172a; }
.ds-mono .ds-rule, .ds-mono .ds-rule2 { border-top-color:#000; }
.ds-mono .ds-kicker, .ds-mono .ds-brand-b, .ds-mono .ds-uni { color:#000; }
.ds-mono .ds-card { background:#fff; border:0.8pt solid #000; }
.ds-mono .ds-card.lab { background:#fff; border:0.9pt dashed #000; }
.ds-mono .ds-wk, .ds-mono .ds-chip { border-color:#000; color:#000; }
.ds-mono .ds-ln, .ds-mono .ds-lnv { border-color:#000; }
.ds-mono .ds-sub, .ds-mono .ds-ft, .ds-mono .ds-qr-cap { color:#000; }
.ds-mono .ds-sw { border-color:#000; background:#fff; }
.ds-mono .ds-sw.lab { border-style:dashed; }
.ds-mono .ds-cnt, .ds-mono .ds-code { color:#000; }
@media print { .ds-sheet { box-shadow:none !important; } }
`;

export function DoorSignPoster({
  entries, room, termTitle, universityName, logoUrl, headerFaculty, headerDept,
  appVersion, qrDataUrl, mono = false, model = 'A', startHour, endHour,
  detail = 'prof', showCode = false, printCount = false,
}: DoorSignProps) {
  const axis = normalizeDoorSignAxis(startHour, endHour);
  const range = { startMinutes: axis.from * 60, endMinutes: axis.to * 60 };
  const hours = Array.from({ length: axis.to - axis.from + 1 }, (_, i) => axis.from + i);
  const byDay: DoorSignEntry[][] = Array.from({ length: 7 }, () => []);
  for (const e of entries) {
    if (e.dayOfWeek == null || e.dayOfWeek < 0 || e.dayOfWeek > 6) continue;
    byDay[e.dayOfWeek].push(e);
  }
  const placed = byDay.map((list) => layoutCalendarDay(
    list.map((e, i) => ({
      ...e, id: e.offeringId * 1000 + i,
      weekType: e.weekType ?? 'ALL' as CalendarWeekType,
    })),
    range,
  ));
  const dayWeights = doorSignDayWeights(placed);
  const dayShares = dayWeights.map((_, d) => doorSignDayShare(dayWeights, d));
  const clippedCount = placed.reduce((s, day) => s + day.filter((p) => p.clipped).length, 0);
  const printDate = new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
    timeZone: 'Asia/Tehran', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
  const roomPlace = [room?.buildingName, room?.floor].filter(Boolean).join(' · ');
  const termLabel = /^نیمسال/.test(termTitle) ? termTitle : `نیمسال ${termTitle}`;
  const subParts = [termLabel, headerFaculty, headerDept].filter(Boolean).join(' · ');
  const n = axis.to - axis.from;

  const card = (
    e: (typeof placed)[number][number]['entry'],
    cardWmm: number, cardHmm: number,
  ) => {
    const weekType = e.weekType ?? 'ALL';
    const lines = maxTitleLines(cardWmm, detail, cardHmm);
    const titlePt = fitTitlePt(
      e.merged ? `${e.courseTitle} 🔗` : e.courseTitle,
      cardWmm, cardHmm, lines, detail,
      doorSignBadgeMetrics(WEEK_FA[weekType]),
      { profName: detail === 'prof' ? e.professor : null, extraMm: (showCode ? 3 : 0) + (printCount ? 3 : 0) },
    );
    const isLab = /عملی|کارگاه|آزمایش/.test(e.courseType ?? '');
    return (
      <div className={`ds-card${isLab ? ' lab' : ''}`}>
        {showCode && e.courseCode ? <div className="ds-code">{faDigits(e.courseCode)}</div> : null}
        <div className="ds-t" style={{ fontSize: `${titlePt}pt`, WebkitLineClamp: lines }}>
          {e.courseTitle}{e.merged ? ' 🔗' : ''}<WeekBadge weekType={weekType} />
        </div>
        {detail === 'prof' && e.professor ? <div className="ds-p">{e.professor}</div> : null}
        {printCount ? (
          <div className="ds-cnt"><span dir="ltr">👥 {faDigits(e.enrolledCount ?? '—')}/{faDigits(e.capacity ?? '—')}</span></div>
        ) : null}
      </div>
    );
  };

  return (
    <div className={`ds-sheet print-area${mono ? ' ds-mono' : ''}${detail === 'title' ? ' ds-m1' : ' ds-m2'}`} dir="rtl">
      <style>{CSS}</style>
      <div className="ds-hd">
        <div className="ds-logo-col">
          {logoUrl ? <img src={logoUrl} alt="" className="ds-logo" /> : null}
          {universityName ? <div className="ds-uni">{universityName}</div> : null}
        </div>
        <div className="ds-mid">
          <div className="ds-kicker">برنامهٔ هفتگی کلاس</div>
          <div className="ds-title">{room ? spaceDigits(faDigits(room.name)) : 'سردر کلاسی'}</div>
          <div className="ds-sub">{subParts}</div>
        </div>
        <div className="ds-room">
          <div className="ds-rm-label">کلاس</div>
          <div className="ds-rm-num">{room ? spaceDigits(faDigits(room.name)) : '—'}</div>
          {roomPlace ? <div className="ds-rm-sub">{roomPlace}</div> : null}
        </div>
        <div className="ds-qr">
          {qrDataUrl ? <img src={qrDataUrl} alt="QR" /> : null}
          <div className="ds-qr-cap">تأیید حضور استاد<br />اسکن برای ثبت حضور</div>
        </div>
      </div>
      <div className="ds-rule" />
      <div className="ds-rule2" />
      <div className="ds-brand-b">سامانه جامع دانشگاهی آفاق{appVersion ? ` · نسخه ${faDigits(appVersion)}` : ''}</div>

      {model === 'A' ? (
        <div className="ds-grid" style={{ gridTemplateColumns: `${HOUR_COL_MM}mm ${dayWeights.map((w) => `${w}fr`).join(' ')}` }}>
          <div className="ds-dh corner">ساعت</div>
          {DAYS.map((d, i) => <div key={d} className={`ds-dh${i === 6 ? ' fri' : ''}`}>{d}</div>)}
          <div className="ds-gut">
            {hours.map((h, i) => (
              <div key={h} className="ds-hl" style={{ top: `${(i / n) * 100}%`, transform: i === 0 ? 'none' : i === n ? 'translateY(-100%)' : 'translateY(-50%)' } as CSSProperties}>
                {faDigits(String(h).padStart(2, '0'))}
              </div>
            ))}
            {hours.slice(0, -1).map((h, i) => (
              <div key={`half-${h}`} className="ds-hh" style={{ top: `${((i + 0.5) / n) * 100}%`, transform: 'translateY(-50%)' }}>
                {faDigits(String(h).padStart(2, '0'))}:۳۰
              </div>
            ))}
          </div>
          {placed.map((dayPlaced, dayIdx) => (
            <div key={dayIdx} className={`ds-day${dayIdx === 6 ? ' fri' : ''}`}>
              {hours.map((h, i) => (
                <div key={h} className={`ds-ln${i === n ? ' end' : ''}`} style={{ top: `${(i / n) * 100}%` }} />
              ))}
              {hours.slice(0, -1).map((h, i) => (
                <div key={`half-${h}`} className="ds-ln half" style={{ top: `${((i + 0.5) / n) * 100}%` }} />
              ))}
              {dayPlaced.map((p, i) => {
                const cardWmm = (GRID_INNER_MM - HOUR_COL_MM) * (dayShares[dayIdx] ?? 1 / 7) * (p.widthPercent / 100);
                const cardHmm = (p.heightPercent / 100) * BODY_MM_A;
                return (
                  <div key={i} className="ds-slot" style={{
                    top: `${p.topPercent}%`, height: `${p.heightPercent}%`,
                    right: `${p.leftPercent}%`, width: `${p.widthPercent}%`,
                  }}>
                    {card(p.entry, cardWmm, cardHmm)}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      ) : (
        <div className="ds-grid-b" style={{
          gridTemplateColumns: `${LABEL_COL_MM}mm 1fr`,
          gridTemplateRows: `9mm ${dayWeights.map((w) => `${w}fr`).join(' ')}`,
        }}>
          <div className="ds-corner-b">روز / ساعت</div>
          <div className="ds-th-b">
            {hours.map((h, i) => (
              <div key={h} className="ds-thl-b" style={{ right: `${(i / n) * 100}%`, transform: 'translate(50%, -50%)' }}>
                {faDigits(String(h).padStart(2, '0'))}
              </div>
            ))}
          </div>
          {placed.map((dayPlaced, dayIdx) => (
            <>
              <div key={`label-${dayIdx}`} className={`ds-dl-b${dayIdx === 6 ? ' fri' : ''}`}>{DAYS[dayIdx]}</div>
              <div key={`day-${dayIdx}`} className={`ds-day-b${dayIdx === 6 ? ' fri' : ''}`}>
                {hours.map((h, i) => (
                  <div key={h} className="ds-lnv" style={{ right: `${(i / n) * 100}%` }} />
                ))}
                {hours.slice(0, -1).map((h, i) => (
                  <div key={`half-${h}`} className="ds-lnv half" style={{ right: `${((i + 0.5) / n) * 100}%` }} />
                ))}
                {dayPlaced.map((p, i) => {
                  const cardWmm = (GRID_INNER_MM - LABEL_COL_MM) * (p.heightPercent / 100);
                  const cardHmm = ROW_MM_B_TOTAL * (dayShares[dayIdx] ?? 1 / 7) * (p.widthPercent / 100);
                  return (
                    <div key={i} className="ds-slot" style={{
                      right: `${p.topPercent}%`, width: `${p.heightPercent}%`,
                      top: `${p.leftPercent}%`, height: `${p.widthPercent}%`,
                    }}>
                      {card(p.entry, cardWmm, cardHmm)}
                    </div>
                  );
                })}
              </div>
            </>
          ))}
        </div>
      )}

      {clippedCount > 0 && (
        <p className="print:hidden" style={{ fontSize: '7pt', color: '#92400e', paddingTop: '1mm' }}>
          {faDigits(clippedCount)} سانس بیرون از بازهٔ {faDigits(axis.from)}:۰۰–{faDigits(axis.to)}:۰۰ است و به لبهٔ نمودار چسبانده شد.
        </p>
      )}
      <div className="ds-ft">
        <span>
          <span className="ds-sw" /> نظری{'  '}
          <span className="ds-sw lab" /> عملی{'  '}
          <span className="ds-chip">فرد</span> <span className="ds-chip">زوج</span> هفتهٔ برگزاری
        </span>
        <span>تاریخ چاپ: {printDate}</span>
      </div>
    </div>
  );
}

/** انتخاب جزئیات کارت سردر — در کوکی می‌ماند تا مسیر چاپ بدون پارامتر هم همان را بگیرد. */
export function DoorSignDetailSelect({ value, onChange }: {
  value: DoorSignDetail;
  onChange: (v: DoorSignDetail) => void;
}) {
  return (
    <label className="text-xs font-bold">جزئیات کارت سردر
      <select
        className="mt-1 block rounded-xl border border-border bg-background px-3 py-2 text-sm"
        value={value === 'title' ? '1' : ''}
        onChange={(e) => {
          document.cookie = `${DOOR_DETAIL_COOKIE}=${e.target.value}; path=/; max-age=31536000; samesite=lax`;
          onChange(e.target.value === '1' ? 'title' : 'prof');
        }}
      >
        <option value="">نام درس + استاد</option>
        <option value="1">فقط نام درس (درشت‌ترین فونت)</option>
      </select>
    </label>
  );
}

export function readDoorSignDetail(): DoorSignDetail {
  if (typeof document === 'undefined') return 'prof';
  const hit = document.cookie.split(';').map((s) => s.trim())
    .find((s) => s.startsWith(`${DOOR_DETAIL_COOKIE}=`));
  return hit?.endsWith('=1') ? 'title' : 'prof';
}
