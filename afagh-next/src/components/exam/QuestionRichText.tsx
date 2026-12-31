'use client';

/**
 * رندر امن متن سؤال/گزینه: قالب‌بندی سبک Markdown + فرمول‌های LaTeX ($...$ / $$...$$)
 * + تصاویر پیوستِ snapshot (`media`).
 *
 * امنیت: HTML خام کاربر هرگز اجرا نمی‌شود؛ تنها خروجی KaTeX (با trust:false)
 * از طریق dangerouslySetInnerHTML رندر می‌شود.
 */
import { Fragment, type ReactNode } from 'react';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import { examFileUrl } from '@/lib/exam-file-url';

export interface QuestionMedia {
  key: string;
  name?: string;
}

const MATH_RE = /(\$\$[\s\S]+?\$\$|\$(?![$\s])[^$\n]+?\$)/g;

function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const out: ReactNode[] = [];
  const parts = text.split(/(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g);
  parts.forEach((p, i) => {
    const k = `${keyPrefix}-${i}`;
    if (p.startsWith('**') && p.endsWith('**') && p.length > 4) out.push(<strong key={k}>{p.slice(2, -2)}</strong>);
    else if (p.startsWith('*') && p.endsWith('*') && p.length > 2) out.push(<em key={k}>{p.slice(1, -1)}</em>);
    else if (p.startsWith('`') && p.endsWith('`') && p.length > 2) out.push(<code key={k} className="rounded bg-slate-100 px-1">{p.slice(1, -1)}</code>);
    else out.push(<Fragment key={k}>{p}</Fragment>);
  });
  return out;
}

export function QuestionRichText({
  text,
  media,
  className = '',
}: {
  text: string;
  media?: readonly QuestionMedia[];
  className?: string;
}) {
  const segments = (text ?? '').split(MATH_RE);
  return (
    <div className={`space-y-2 ${className}`}>
      <div className="whitespace-pre-wrap leading-7">
        {segments.map((seg, i) => {
          const display = seg.startsWith('$$') && seg.endsWith('$$');
          const inline = seg.startsWith('$') && seg.endsWith('$') && !display;
          if (display || inline) {
            const expr = display ? seg.slice(2, -2) : seg.slice(1, -1);
            try {
              const html = katex.renderToString(expr, {
                displayMode: display,
                throwOnError: false,
                trust: false,
                strict: 'ignore',
              });
              return <span key={i} className={display ? 'block overflow-x-auto py-1' : 'inline-block align-middle'}
                dangerouslySetInnerHTML={{ __html: html }} />;
            } catch {
              return <code key={i} className="rounded bg-slate-100 px-1">{expr}</code>;
            }
          }
          return <Fragment key={i}>{renderInline(seg, `t${i}`)}</Fragment>;
        })}
      </div>
      {media && media.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {media.map(m => (
            <img key={m.key} src={examFileUrl(m.key)} alt={m.name ?? 'تصویر سؤال'}
              loading="lazy" className="max-h-72 max-w-full rounded-lg border border-slate-200 object-contain" />
          ))}
        </div>
      )}
    </div>
  );
}

export default QuestionRichText;
