import json
import re
import hashlib
from pathlib import Path

BASE = Path('C:/git/afagh/docs/.arch-deep-research')
DOCS = Path('C:/git/afagh/docs')
CH_DIR = BASE / 'chapters'

fw = json.loads((BASE / 'phase4-framework.json').read_text(encoding='utf-8'))
ol = json.loads((BASE / 'phase2-outline.json').read_text(encoding='utf-8'))

# Snapshot hashes of input chapters to prove they are untouched
input_hashes_before = {
    p.name: hashlib.sha256(p.read_bytes()).hexdigest()
    for p in CH_DIR.glob('*.md')
}

log = []


def apply_exact(text: str, old: str, new: str, label: str, expected: int | None = None) -> str:
    cnt = text.count(old)
    if cnt == 0:
        raise AssertionError(f'Missing expected pattern ({label}): {old!r}')
    if expected is not None and cnt != expected:
        raise AssertionError(f'Unexpected count for {label}: expected {expected}, got {cnt}')
    log.append(f'{label}: {cnt}x')
    return text.replace(old, new)


def clean_typography(text: str, is_chapter: bool = False) -> str:
    # Chinese semicolon -> Persian semicolon
    n_semi = text.count('\uff1b')
    if n_semi:
        text = text.replace('\uff1b', '\u061b')
        log.append(f'Chinese semicolon -> Persian: {n_semi}x')
    for a, b, name in [
        ('\u06a9\u0647\u062a\u0645\u0627\u0645\u06cc', '\u06a9\u0647 \u062a\u0645\u0627\u0645\u06cc', 'کهتمامی->که تمامی'),
        ('\u0628\u0647\u062a\u0645\u0627\u0645\u06cc', '\u0628\u0647 \u062a\u0645\u0627\u0645\u06cc', 'بهتمامی->به تمامی'),
        ('\u062f\u0631\u062a\u0645\u0627\u0645\u06cc', '\u062f\u0631 \u062a\u0645\u0627\u0645\u06cc', 'درتمامی->در تمامی'),
        ('\u0628\u0627\u0632\u0627\u0646\u062f', '\u0628\u0627\u0632 \u0627\u0646\u062f', 'بازاند->باز اند'),
        ('`e847a074»', '`e847a074`', 'backtick/gaumelle mismatch on e847a074'),
    ]:
        c = text.count(a)
        if c:
            text = text.replace(a, b)
            log.append(f'{name}: {c}x')
    # Escape unescaped shell OR pipes inside table rows so Markdown columns do not break
    out_lines = []
    fixed_pipes = 0
    for line in text.split('\n'):
        if line.lstrip().startswith('|') and '`|| echo`' in line:
            line = line.replace('`|| echo`', '`\\|\\| echo`')
            fixed_pipes += 1
        out_lines.append(line)
    if fixed_pipes:
        log.append(f'Escaped unescaped || inside table code span: {fixed_pipes}x')
    return '\n'.join(out_lines)


def load_chapter(side: str, n: int) -> str:
    raw = (CH_DIR / f'{side}-{n}.md').read_text(encoding='utf-8')
    lines = raw.split('\n')
    assert lines[0].startswith(f'# \u0641\u0635\u0644 '), f'Unexpected first line in {side}-{n}: {lines[0]}'
    body = '\n'.join(lines[1:]).lstrip('\n').rstrip()
    return body


def assemble(side: str) -> str:
    meta = fw[side]
    outline = ol[side]
    fa_digits = ['۱', '۲', '۳', '۴']
    toc = meta['toc']
    # Extract anchor targets in order directly from framework TOC so links and ids match byte-for-byte
    toc_anchors = re.findall(r'\]\(#([^)]+)\)', toc)
    expected_len = 8 if side == 'backend' else 9
    assert len(toc_anchors) == expected_len, f'Unexpected toc anchors: {toc_anchors}'
    anchor_chapters = toc_anchors[1:5] if side == 'backend' else toc_anchors[2:6]
    anchor_end = toc_anchors[-3:]  # conclusion, sources, release note

    parts = []
    parts.append(f"# {meta['title']}\n\n"
                 f"**\u062a\u0627\u0631\u06cc\u062e**: {meta['date']} \u00b7 **\u0645\u0628\u0646\u0627\u06cc \u06a9\u062f**: HEAD e847a074 \u00b7 **\u062d\u0627\u0644\u062a**: \u062d\u0633\u0627\u0628\u0631\u0633\u06cc \u0639\u0645\u06cc\u0642 (Workflow A)\n\n"
                 f"---\n\n"
                 f"## \u0641\u0647\u0631\u0633\u062a \u0645\u0637\u0627\u0644\u0628\n\n{toc}")

    if side == 'backend':
        intro = clean_typography(meta['introduction'])
        parts.append(f"## <a id=\"{toc_anchors[0]}\"></a>\u0645\u0642\u062f\u0645\u0647\n\n{intro}")
    else:
        abstract = clean_typography(meta['abstract'])
        method = clean_typography(meta['method'])
        fe_intro = clean_typography(meta['introduction'])
        fe_intro = apply_exact(
            fe_intro,
            "(شمارش مستقیم `grep -o '!important'` و اصلاح عددی طبق یادداشت‌های QA)",
            "(شمارش مستقیم `grep -o '!important'` در `globals.css`)",
            'FE intro: remove QA process parenthetical, cite direct grep basis',
            expected=1,
        )
        parts.append(f"## <a id=\"{toc_anchors[0]}\"></a>\u0686\u06a9\u06cc\u062f\u0647\u0654 \u0627\u062c\u0631\u0627\u06cc\u06cc\n\n{abstract}")
        parts.append(f"## <a id=\"{toc_anchors[1]}\"></a>\u0631\u0648\u0634\u060c \u062f\u0627\u0645\u0646\u0647 \u0648 \u0645\u062d\u062f\u0648\u062f\u06cc\u062a\u200c\u0647\u0627\n\n{method}\n\n{fe_intro}")

    for i in range(1, 5):
        ch = load_chapter(side, i)
        ch = clean_typography(ch, is_chapter=True)

        if side == 'frontend' and i in (1, 3, 4):
            if i == 3:
                ch = apply_exact(
                    ch,
                    "(فصل ۱-۴ عدد **۸۳۳** را با روش شمارش خود ثبت کرده و این گزارش همان مبنا را حفظ می‌کند)",
                    "(عدد **۸۸۳** با شمارش مستقیم `grep -o '!important'` در `globals.css` به دست آمده است)",
                    f'FE{i} L42 ۸۳۳ basis phrase -> direct grep count',
                    expected=1,
                )
                ch = apply_exact(
                    ch,
                    "(۸۳۳ به مبنای فصل ۱-۴)",
                    "(۸۸۳؛ شمارش مستقیم `grep -o '!important'` در `globals.css`)",
                    f'FE{i} L46 «به مبنای فصل ۱-۴» phrase',
                    expected=1,
                )
                ch = apply_exact(
                    ch,
                    "| ۸۳۳ کل فایل (مبنای فصل ۱-۴)؛ ۶۰ در :۱۲۸–۲۱۷ + ۲۲ در :۲۲۶۹–۲۳۳۱ (بیش از ۴۰) | فصل ۱-۴؛ شمارش مستقیم دو بلوک در این نشست |",
                    "| ۸۸۳ کل فایل؛ ۶۰ در :۱۲۸–۲۱۷ + ۲۲ در :۲۲۶۹–۲۳۳۱ (بیش از ۴۰) | شمارش مستقیم `grep -o '!important'` در `globals.css` و شمارش مستقیم دو بلوک در این نشست |",
                    f'FE{i} summary table ۸۳۳ row basis',
                    expected=1,
                )
            c833 = ch.count('۸۳۳')
            ch = ch.replace('۸۳۳', '۸۸۳')
            log.append(f'{side}-{i}: ۸۳۳ -> ۸۸۳ remaining replacements: {c833}x')

        if side == 'backend' and i == 2:
            ch = apply_exact(ch, '`CHECK_TIMEOUT_MS`، :23', '`CHECK_TIMEOUT_MS`، :24',
                             'B2 2-3 CHECK_TIMEOUT_MS line ref :23 -> :24', expected=1)
            ch = apply_exact(ch, '`withTimeout` (:24-32)', '`withTimeout` (:26-32)',
                             'B2 2-3 withTimeout ref :24-32 -> :26-32', expected=1)
            ch = apply_exact(
                ch,
                'پژوهش خالصِ خواندن کد',
                'ارجاع‌های کد بر مبنای HEAD است و هر وضعیت متعلق به «درخت کار» صریحاً با قید «درخت کار» آمده است. پژوهش خالصِ خواندن کد',
                'B2 intro: add explicit «درخت کار» qualifier sentence',
                expected=1,
            )
            ch = apply_exact(
                ch,
                '۱۲ فرمان `bench:*`/`load:*` و `rum:check`',
                '۱۳ فرمان `bench:*`/`load:*` و `rum:check` (۱۰ bench + ۲ load + ۱ rum)',
                'B2 2-5 bench/load/rum command count ۱۲ -> ۱۳',
                expected=1,
            )

        if side == 'backend' and i == 3:
            ch = apply_exact(ch, 'aesthetic باقی‌ماندن کامنت «۶ ورکر»',
                             'مورد صرفاً ظاهریِ باقی‌ماندن کامنت «۶ ورکر»',
                             'B3 3-1 translate aesthetic -> صرفاً ظاهری', expected=1)
            ch = apply_exact(ch, 'one-by-one کالبدشکافی', 'یک‌به‌یک کالبدشکافی',
                             'B3 3-1 translate one-by-one -> یک‌به‌یک', expected=1)

        if side == 'backend' and i == 4:
            ch = apply_exact(ch, '(یازده‌بر چک‌سوم ساده، ر.ک. فصل ۲-۶)',
                             '(امنیت و توان تشخیص دست‌کاری عمدی بیشتر از چک‌سوم ساده، ر.ک. فصل ۲-۶)',
                             'B4 line 31 replace «یازده‌بر چک‌سوم ساده» with qualitative statement', expected=1)
            ch = apply_exact(ch, '۱۲ فرمان `bench:*`/`load:*`/`rum:check`',
                             '۱۳ فرمان `bench:*`/`load:*`/`rum:check` (۱۰ bench + ۲ load + ۱ rum)',
                             'B4 lines 21/68 bench command count ۱۲ -> ۱۳ with breakdown', expected=2)
            ch = apply_exact(
                ch,
                'و `tests/proxy-trust.test.ts` + `test:rls` در CI سبز باشند؛',
                'و `tests/proxy-trust.test.ts` (که ورود آن به زنجیرهٔ CI نتیجهٔ اجرای بند P1-2 است) + `test:rls` در CI سبز باشند؛',
                'B4 line 76 clarify proxy-trust.test.ts CI inclusion is result of P1-2',
                expected=1,
            )

        if side == 'frontend' and i == 2:
            ch = apply_exact(
                ch,
                'شمارش مستقیم نشان می‌دهد `scope="col"` در HEAD `e847a074` برابر **۱۵۸۲** مورد است',
                'شمارش مستقیم نشان می‌دهد `scope="col"` در HEAD `e847a074` و در دامنهٔ JSX صفحات و مؤلفه‌ها (`src/app` و `src/components`) برابر **۱۵۸۲** مورد است',
                'FE2 2-5 specify domain of ۱۵۸۲ scope="col" in prose',
                expected=1,
            )
            ch = apply_exact(
                ch,
                '(در برابر ۱۵۸۲ `scope="col"`)',
                '(در برابر ۱۵۸۲ `scope="col"` در JSX صفحات و مؤلفه‌ها: `src/app` و `src/components`)',
                'FE2 summary table specify domain of ۱۵۸۲ scope="col"',
                expected=1,
            )

        # Verify ### headings still exactly match locked outline subsections
        h3 = [l[4:] for l in ch.split('\n') if l.startswith('### ')]
        assert h3 == outline['subsections'][str(i)], f'{side}-{i} subsections changed!'

        parts.append(f"## <a id=\"{anchor_chapters[i-1]}\"></a>{fa_digits[i-1]}. {outline['sections'][i-1]}\n\n{ch}")

    conclusion = clean_typography(meta['conclusion'])
    sources_list = meta['sources']
    assert isinstance(sources_list, list) and len(sources_list) >= 5
    sources = '\n'.join(sources_list)
    release_note = clean_typography(meta['release_note'])

    parts.append(f"## <a id=\"{anchor_end[0]}\"></a>\u0646\u062a\u06cc\u062c\u0647\u200c\u06af\u06cc\u0631\u06cc\n\n{conclusion}")
    parts.append(f"## <a id=\"{anchor_end[1]}\"></a>\u0645\u0646\u0627\u0628\u0639\n\n{sources}")
    parts.append(f"## <a id=\"{anchor_end[2]}\"></a>\u06cc\u0627\u062f\u062f\u0627\u0634\u062a \u0627\u0646\u062a\u0634\u0627\u0631\n\n{release_note}")

    disclaimer = "> «این گزارش توسط تیم پژوهش عمیق آفاق تهیه شده است؛ تصمیمات مهم را با متخصصان انسانی راستی‌آزمایی کنید و منابع بیرونی را در موارد حیاتی مجدداً تأیید نمایید.»"
    doc = '\n\n---\n\n'.join(parts) + f"\n\n---\n\n{disclaimer}\n"
    # Collapse >2 consecutive blank lines (outside fenced code blocks)
    out = []
    in_fence = False
    blank_run = 0
    for line in doc.split('\n'):
        if line.lstrip().startswith('```'):
            in_fence = not in_fence
        if not in_fence and line.strip() == '':
            blank_run += 1
            if blank_run > 2:
                continue
        else:
            blank_run = 0
        out.append(line)
    return '\n'.join(out)


out_paths = {
    'backend': DOCS / 'afagh-backend-architecture-research-report.md',
    'frontend': DOCS / 'afagh-frontend-architecture-research-report.md',
}

for side, p in out_paths.items():
    content = assemble(side)
    p.write_text(content, encoding='utf-8', newline='\n')
    b = p.read_bytes()
    print(f'WROTE {p}: {len(b)} bytes ({len(b)/1024:.1f} KB), {len(content.splitlines())} lines, {len(content.split())} words')

input_hashes_after = {
    p.name: hashlib.sha256(p.read_bytes()).hexdigest()
    for p in CH_DIR.glob('*.md')
}
assert input_hashes_before == input_hashes_after, 'Input chapter files were modified!'
print('Input chapter hashes unchanged: OK')

print('\nApplied fixes log:')
for entry in log:
    print(' -', entry)
