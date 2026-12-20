'use client';

import { useMemo, useState } from 'react';
import { EVALUATION_FORM_DEFS, EVALUATION_OPTION_LABELS, EVALUATION_SCORE_MAX, EVALUATION_SCORE_MIN } from '@/lib/evaluation-response-core';

type Props = {
  action: (formData: FormData) => void | Promise<void>;
  periods: Array<{ id: number; label: string }>;
  offerings: Array<{ id: number; label: string }>;
  defaultPeriodId?: number;
  defaultOfferingId?: number;
  defaultSource?: 'VICE_EDU' | 'DEP_HEAD';
};

const scoreOptions = Array.from({ length: EVALUATION_SCORE_MAX - EVALUATION_SCORE_MIN + 1 }, (_, i) => {
  const score = EVALUATION_SCORE_MIN + i;
  return { score, label: EVALUATION_OPTION_LABELS[score] ?? String(score) };
});

export default function StaffEvalForm({ action, periods, offerings, defaultPeriodId, defaultOfferingId, defaultSource }: Props) {
  const [periodId, setPeriodId] = useState(String(defaultPeriodId ?? periods[0]?.id ?? ''));
  const [offeringId, setOfferingId] = useState(String(defaultOfferingId ?? offerings[0]?.id ?? ''));
  const [source, setSource] = useState<'VICE_EDU' | 'DEP_HEAD'>(defaultSource ?? 'VICE_EDU');
  const [comment, setComment] = useState('');
  const [scores, setScores] = useState<Record<string, number>>(() => {
    const init: Record<string, number> = {};
    for (const form of EVALUATION_FORM_DEFS) {
      for (const q of form.questions) init[q.key] = 3;
    }
    return init;
  });

  const payloadJson = useMemo(() => JSON.stringify({ ...scores, comment }), [scores, comment]);

  return (
    <form action={action} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <h2 className="text-sm font-bold text-slate-800">Ø«Ø¨Øª Ø§Ø±Ø²Ø´ÛŒØ§Ø¨ÛŒ Ù‡Ù…Ú©Ø§Ø±Ø§Ù†</h2>
      <p className="text-xs text-slate-500">Ù‡ÙˆÛŒØª Ù¾Ø§Ø³Ø®â€ŒØ¯Ù‡Ù†Ø¯Ù‡ Ø°Ø®ÛŒØ±Ù‡ Ù†Ù…ÛŒâ€ŒØ´ÙˆØ¯ Ùˆ Ø¯Ø± Ù‡ÛŒÚ† Ú¯Ø²Ø§Ø±Ø´ÛŒ Ù†Ù…Ø§ÛŒØ´ Ø¯Ø§Ø¯Ù‡ Ù†Ù…ÛŒâ€ŒØ´ÙˆØ¯.</p>

      <div className="grid gap-3 sm:grid-cols-3">
        <label className="space-y-1 text-xs font-bold text-slate-700">
          <span className="block">Ø¯ÙˆØ±Ù‡ Ø§Ø±Ø²Ø´ÛŒØ§Ø¨ÛŒ</span>
          <select name="periodId" value={periodId} onChange={(e) => setPeriodId(e.target.value)} required className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs">
            <option value="">Ø§Ù†ØªØ®Ø§Ø¨ Ú©Ù†ÛŒØ¯</option>
            {periods.map((p) => (
              <option key={p.id} value={p.id}>{p.label}</option>
            ))}
          </select>
        </label>

        <label className="space-y-1 text-xs font-bold text-slate-700">
          <span className="block">Ø§Ø±Ø§Ø¦Ù‡ Ø¯Ø±Ø³ÛŒ</span>
          <select name="offeringId" value={offeringId} onChange={(e) => setOfferingId(e.target.value)} required className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs">
            <option value="">Ø§Ù†ØªØ®Ø§Ø¨ Ú©Ù†ÛŒØ¯</option>
            {offerings.map((o) => (
              <option key={o.id} value={o.id}>{o.label}</option>
            ))}
          </select>
        </label>

        <label className="space-y-1 text-xs font-bold text-slate-700">
          <span className="block">Ù…Ù†Ø¨Ø¹ Ù¾Ø§Ø³Ø®</span>
          <select name="source" value={source} onChange={(e) => setSource(e.target.value as 'VICE_EDU' | 'DEP_HEAD')} className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs">
            <option value="VICE_EDU">Ù…Ø¹Ø§ÙˆÙ† Ø¢Ù…ÙˆØ²Ø´</option>
            <option value="DEP_HEAD">Ù…Ø¯ÛŒØ± Ú¯Ø±ÙˆÙ‡</option>
          </select>
        </label>
      </div>

      <input type="hidden" name="payloadJson" value={payloadJson} />

      {EVALUATION_FORM_DEFS.map((form) => (
        <div key={form.targetType} className="rounded-xl border border-slate-100 bg-slate-50 p-3">
          <h3 className="mb-2 text-xs font-bold text-slate-800">{form.title}</h3>
          <div className="space-y-3">
            {form.questions.map((q) => (
              <div key={q.key} className="grid gap-2 sm:grid-cols-[1fr_auto] sm:items-center">
                <label className="text-xs text-slate-700" htmlFor={`q-${q.key}`}>{q.questionText}</label>
                <select
                  id={`q-${q.key}`}
                  value={scores[q.key] ?? 3}
                  onChange={(e) => setScores((prev) => ({ ...prev, [q.key]: Number(e.target.value) }))}
                  className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs"
                >
                  {scoreOptions.map((opt) => (
                    <option key={opt.score} value={opt.score}>{opt.score} â€” {opt.label}</option>
                  ))}
                </select>
              </div>
            ))}
          </div>
        </div>
      ))}

      <label className="block space-y-1 text-xs font-bold text-slate-700">
        <span className="block">Ù†Ø¸Ø± Ù…ØªÙ†ÛŒ (Ø§Ø®ØªÛŒØ§Ø±ÛŒ)</span>
        <textarea
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          maxLength={2000}
          rows={3}
          className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs"
          placeholder="Ù†Ø¸Ø± Ø®ÙˆØ¯ Ø±Ø§ Ø¨Ù†ÙˆÛŒØ³ÛŒØ¯..."
        />
      </label>

      <div className="flex items-center gap-2">
        <button type="submit" className="rounded-lg bg-indigo-800 px-4 py-2 text-xs font-bold text-white hover:bg-indigo-900">
          Ø«Ø¨Øª Ø§Ø±Ø²Ø´ÛŒØ§Ø¨ÛŒ
        </button>
        <span className="text-2xs text-slate-500">Ø«Ø¨Øª ØªÚ©Ø±Ø§Ø±ÛŒ Ø¨Ø±Ø§ÛŒ Ù‡Ù…Ø§Ù† Ø¯ÙˆØ±Ù‡/Ø§Ø±Ø§Ø¦Ù‡/Ù…Ù†Ø¨Ø¹ Ù…Ø¬Ø§Ø² Ù†ÛŒØ³Øª.</span>
      </div>
    </form>
  );
}

