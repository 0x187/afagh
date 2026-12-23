import { demoProfessorTermFilterNotice } from '@/lib/professor-term-filter';
import type { TermScope } from '@/lib/term-scope';

/** وضعیت غیرتعاملی محدودهٔ ترم (سوئیچر هدر تنها کنترل تغییر ترم است). */
export default function ProfessorTermFilterBanner({
  selectedTerm,
  demo,
}: {
  selectedTerm: TermScope | null;
  /** حفظ سازگاری امضا؛ در این نمایش تعاملی استفاده نمی‌شود. */
  universityId?: number | null;
  demo?: boolean;
}) {
  if (!selectedTerm) return null;

  return (
    <div className="space-y-2 print:hidden">
      <p className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-2xs text-slate-700">
        نمایش: <b className="font-bold text-slate-900">{selectedTerm.title}</b>
      </p>
      {demo && (
        <p className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-2xs text-slate-600">
          {demoProfessorTermFilterNotice(selectedTerm.title)}
        </p>
      )}
    </div>
  );
}
