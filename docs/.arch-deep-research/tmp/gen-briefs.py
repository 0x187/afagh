#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""Generate 8 self-contained chapter briefs from phase2-outline.json."""
import json
import io
import os

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
d = json.load(io.open(os.path.join(BASE, 'phase2-outline.json'), encoding='utf-8'))

COMMON = """
## قواعد اجباری (همهٔ فصل‌ها)
- **فارسی روان و حرفه‌ای** بنویس؛ اعداد را فارسی بنویس مگر در مسیر/کد/شناسه/نسخه/شمارهٔ خط.
- هر ادعا یا **(واقعیت)** با ارجاع دقیق `مسیر/فایل:خط` (خوانده‌شده در همین نشست) یا نام سند+بخش، یا **(استنتاج)** به‌عنوان داوری تحلیلی. عدد و آمار بدون منبع ننویس.
- **مبنای قطعی HEAD `e847a074`** است؛ اگر به فایلِ تغییریافتهٔ درخت کار استناد می‌کنی صریحاً «درخت کار» قید کن.
- **عمیق تحلیل کن، فهرست‌برداری نکن:** علت، پیامد، ریسک، نقطهٔ قوت، فاصله با الگوهای جهانی و بند اصلاح بده.
- **بدون هیچ URL بیرونی** (دسترسی به وب در این نشست میسر نشد)؛ هیچ منبعی نساز. Чтобы فصل ۴ مقایسه جهانی را پوشش دهد، بر مبنای اصول معماری شناخته‌شده (با برچسب «استنتاج» و تصریح «منابع بیرونی نیازمند تأیید جداگانه») بنویس و **هیچ لینک ساختگی نیاور**.
- **عدم هم‌پوشانی دو報告:** تحلیل اختصاصی همین報告 را بنویس؛ موارد مشترک فقط ارجاع کوتاه («همان در گزارش {other}، فصل …»).
- **ساختار فایل:** خط عنوان `# فصل N — <عنوان فصل>`، سپس `### <عنوان زیرفصل>` دقیقاً به ترتیب و با عناوین مندرج در این راهنما، و در انتها `### یافته‌های کلیدی و چکیدهٔ داده‌های فصل N` (جدول «شاخص | مقدار | منبع/روش»).
- **هیچ فایلی در `afagh-next/src`، `tests`، `scripts` یا کد را ویرایش نکن.** فقط فایل خروجی مشخص‌شده را بنویس.
- **تدریجی بنویس** (Write سپس Edit) تا در صورت قطع شبکه پیشرفت حفظ شود.
- **پایان کار:** با `SendMessage` به `"team-lead"` پیام بده: مسیر فایل، تعداد زیرفصل‌ها، و خلاصهٔ ۵ خطی یافته‌ها.

## ورودی‌ها (بخوان)
1. `C:/git/afagh/docs/.arch-deep-research/research-card.md` (قواعد، شمارش‌ها، لنگرها)
2. `C:/git/afagh/docs/.arch-deep-research/phase1-scouting.md` (جدول د-۱: ۴۷ مسیر `مسیر:خط`، ۱۰ سند، ۱۰ یافتهٔ کلیدی)
3. `C:/git/afagh/docs/.arch-deep-research/phase2-outline.json` (چارچوب قفل‌شده)
4. کد واقعی `C:/git/afagh/afagh-next/` و اسناد `C:/git/afagh/docs/` — هر `مسیر:خط` را خودت باز و تأیید کن.
5. فقط برای گزارش فرانت‌اند: `C:/git/afagh/docs/.ux-audit-round3/metrics-summary.md` و `EVIDENCE-NOTES.md` (بخش ۵ و ۶)، با ذکر صریح حالت ضبط (`desktop-light`/`desktop-dark`/`mobile-light`/`mobile-dark`) و عرض.
"""

for rep, other in [('backend', 'فرانت‌اند'), ('frontend', 'بک‌اند')]:
    title = d[rep]['title']
    for ch in '1234':
        n = int(ch)
        subs = d[rep]['subsections'][ch]
        lines = [
            '# راهنمای نگارش فصل %d گزارش %s' % (n, rep),
            '',
            '## هدف',
            'این فصل، فصل %d از報告 «%s» است. متن فارسی، عمیق، مستند و آمادهٔ درج باشد.' % (n, title),
            '',
            '## عنوان فصل (سطح ## با id پایدار)',
            '`## فصل %d — %s`' % (n, d[rep]['sections'][n - 1]),
            '',
            '## زیرفصل‌های الزامی (عناوین و ترتیب را دقیقاً حفظ کن؛ %d عدد):' % len(subs),
        ]
        for s in subs:
            lines.append('  - ' + s)
        lines.append('')
        lines.append('## فایل خروجی')
        lines.append('`C:/git/afagh/docs/.arch-deep-research/chapters/%s-%d.md`' % (rep, n))
        lines.append('')
        lines.append(COMMON.replace('{other}', other))
        out = os.path.join(BASE, 'briefs', '%s-%d.md' % (rep, n))
        with io.open(out, 'w', encoding='utf-8') as f:
            f.write('\n'.join(lines))
        print('wrote', out, len(subs), 'subs')
