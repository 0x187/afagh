import { useRef, useState } from 'react';
import { ImagePlus, X } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { faDigits } from '@/lib/fa';
import {
  MAX_QUESTION_MEDIA_ITEMS,
  questionMediaUrl,
  uploadQuestionImage,
  type QuestionMediaItem,
} from '@/lib/question-media-api';

// ═══ تصاویر صورت سؤال (بانک سؤال / سؤال مستقیم آزمون) ═══
// آپلود فقط برای استاد است؛ مدیر/کارشناس پیام خطای سرور را می‌بیند.

export function QuestionMediaField({
  media,
  onChange,
}: {
  media: QuestionMediaItem[];
  onChange: (media: QuestionMediaItem[]) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const upload = async (file: File | undefined) => {
    if (!file || busy) return;
    if (media.length >= MAX_QUESTION_MEDIA_ITEMS) {
      setError(`حداکثر ${faDigits(MAX_QUESTION_MEDIA_ITEMS)} تصویر برای هر سؤال مجاز است.`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const item = await uploadQuestionImage(file);
      onChange([...media, item].slice(0, MAX_QUESTION_MEDIA_ITEMS));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'بارگذاری تصویر ناموفق بود.');
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-black">تصاویر سؤال</span>
        <span className="text-[10px] text-muted-foreground">
          JPG/PNG/WebP تا ۲ مگابایت، حداکثر {faDigits(MAX_QUESTION_MEDIA_ITEMS)} تصویر
        </span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy || media.length >= MAX_QUESTION_MEDIA_ITEMS}
          onClick={() => inputRef.current?.click()}
        >
          <ImagePlus className="size-4" aria-hidden />
          {busy ? 'در حال بارگذاری…' : 'افزودن تصویر'}
        </Button>
        <input
          ref={inputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="hidden"
          onChange={(e) => void upload(e.target.files?.[0])}
        />
      </div>
      {error ? <p className="text-[11px] font-bold text-rose-600 dark:text-rose-400">{error}</p> : null}
      {media.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {media.map((m) => (
            <span key={m.key} className="relative inline-block overflow-hidden rounded-lg border border-border">
              <img src={questionMediaUrl(m.key)} alt={m.name ?? 'تصویر سؤال'} className="h-24 w-32 object-cover" />
              <button
                type="button"
                aria-label="حذف تصویر"
                className="absolute end-1 top-1 rounded-full bg-black/60 p-1 text-white hover:bg-black/80"
                onClick={() => onChange(media.filter((x) => x.key !== m.key))}
              >
                <X className="size-3.5" aria-hidden />
              </button>
              {m.name ? (
                <span className="absolute inset-x-0 bottom-0 truncate bg-black/55 px-1.5 py-0.5 text-[9px] text-white">
                  {m.name}
                </span>
              ) : null}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}
