import json
import re
import sys
import io
from pathlib import Path
from urllib.parse import urlparse

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8')

BASE = Path('C:/git/afagh/docs/.arch-deep-research')
DOCS = Path('C:/git/afagh/docs')
ol = json.loads((BASE / 'phase2-outline.json').read_text(encoding='utf-8'))

files = {
    'backend': DOCS / 'afagh-backend-architecture-research-report.md',
    'frontend': DOCS / 'afagh-frontend-architecture-research-report.md',
}

LOCAL_HOSTS = {'app', 'localhost', '127.0.0.1', '0.0.0.0', 'db', 'postgres', 'redis', 'minio'}

all_pass = True


def strip_code(text: str) -> str:
    # remove fenced code blocks and inline code spans so literal examples inside backticks are not parsed as HTML/links
    text = re.sub(r'```.*?```', '', text, flags=re.S)
    text = re.sub(r'`[^`\n]*`', '', text)
    return text


for side, p in files.items():
    print(f'================ {side.upper()}: {p} ================')
    checks = []

    def check(name: str, cond: bool, detail: str = ''):
        global all_pass
        status = 'PASS' if cond else 'FAIL'
        if not cond:
            all_pass = False
        checks.append((status, name, detail))
        print(f'[{status}] {name}' + (f' — {detail}' if detail else ''))

    exists = p.exists()
    check('1a. File exists', exists, str(p))
    raw_bytes = p.read_bytes()
    kb = len(raw_bytes) / 1024
    text = raw_bytes.decode('utf-8')
    lines = text.splitlines()
    check('1b. Size > 100 KB', kb > 100, f'{kb:.1f} KB ({len(raw_bytes)} bytes), {len(lines)} lines, {len(text.split())} words')

    clean = strip_code(text)

    ids = re.findall(r'<a id="([^"]+)"></a>', clean)
    raw_ids = re.findall(r'<a id="([^"]+)"></a>', text)
    check('2a. All <a id> anchors unique (outside code spans)', len(ids) == len(set(ids)), f'{len(ids)} unique anchors (raw regex incl. code spans: {len(raw_ids)})')

    links = re.findall(r'\]\((#[^)]+)\)', clean)
    broken = sorted({l for l in links if l[1:] not in set(ids)})
    check('2b. All internal links ](#...) resolve to existing <a id>', not broken,
          f'{len(links)} internal links checked; broken={broken}')

    # Also verify standard expected anchors exist (ignoring ZWNJ equivalence differences, and exact)
    def norm_z(s):
        return s.replace('\u200c', '')
    norm_ids = {norm_z(i) for i in ids}
    expected_anchors = ['فصل-۱', 'فصل-۲', 'فصل-۳', 'فصل-۴', 'نتیجه‌گیری', 'منابع', 'یادداشت-انتشار']
    if side == 'backend':
        expected_anchors.append('مقدمه')
    else:
        expected_anchors.extend(['چکیده', 'روش'])
    missing_expected = [a for a in expected_anchors if norm_z(a) not in norm_ids]
    check('2c. All required stable anchors present', not missing_expected, f'missing={missing_expected}')

    # Chapter headings
    ch_heads = re.findall(r'^## <a id="فصل-[^"]+"></a>(.+)$', text, flags=re.M)
    check('3a. Exactly 4 chapter H2 headings (## <a id="فصل-...)', len(ch_heads) == 4, f'count={len(ch_heads)}')
    parsed_titles = [re.sub(r'^[0-9۰-۹]+\.\s+', '', h) for h in ch_heads]
    check('3b. Chapter titles match phase2-outline.json sections exactly', parsed_titles == ol[side]['sections'],
          f'titles={parsed_titles}')

    # Chapter bodies and H3 subsections
    ch_matches = list(re.finditer(r'^## <a id="فصل-([^"]+)"></a>.+$', text, flags=re.M))
    ch_body_ok = True
    ch_h3_details = []
    summary_ok = True
    for idx, m in enumerate(ch_matches, 1):
        start = m.end()
        # chapter ends at next `\n---\n\n## <a id="` (conclusion for ch4, next chapter otherwise)
        nxt = re.search(r'\n---\n\n## <a id="', text[start:])
        end = start + nxt.start() if nxt else len(text)
        body = text[start:end]
        h3 = [l[4:] for l in body.splitlines() if l.startswith('### ')]
        exp = ol[side]['subsections'][str(idx)]
        if h3 != exp or len(h3) != len(exp):
            ch_body_ok = False
        expected_last = exp[-1]
        last_h3_ok = bool(h3) and h3[-1] == expected_last and expected_last.startswith('یافته‌های کلیدی و چکیدهٔ داده‌های فصل ')
        # check summary table present after last ###
        last_pos = body.rfind('### ' + expected_last) if last_h3_ok else -1
        tail = body[last_pos:] if last_pos >= 0 else ''
        has_table = bool(re.search(r'^\|.*\|\n\|[-:\s|]+\|$', tail, flags=re.M))
        if not (last_h3_ok and has_table):
            summary_ok = False
        ch_h3_details.append(f'ch{idx}: {len(h3)} (expected {len(exp)})')
    check('4a. H3 subsection counts and exact titles match subsections JSON (7/7/7/6 etc.)', ch_body_ok, '; '.join(ch_h3_details))
    check('4b. Last H3 is summary block with data summary table in all 4 chapters', summary_ok)

    check('5a. No «۸۳۳» anywhere in raw text', '۸۳۳' not in text, f'count(۸۳۳)={text.count("۸۳۳")}')

    urls_raw = re.findall(r'https?://[^\s)\]<>"`\u00ab\u00bb]+', text)
    urls = re.findall(r'https?://[^\s)\]<>"`\u00ab\u00bb]+', clean)
    ext_urls = []
    local_urls = []
    for u in urls_raw:
        host = urlparse(u.rstrip('`')).hostname or ''
        if host in LOCAL_HOSTS:
            local_urls.append(u)
        else:
            ext_urls.append(u)
    check('5b. Zero external http(s) URLs (incl. inside code spans)', len(ext_urls) == 0, f'external={ext_urls}, internal-local(in backticks)={sorted(set(local_urls))}')

    bad_tokens = [t for t in ('TODO', 'PLACEHOLDER') if t in text]
    check('5c. No TODO / PLACEHOLDER tokens', not bad_tokens, f'found={bad_tokens}')

    h1_ch = [l for l in lines if l.startswith('# فصل')]
    check('6. No leftover «# فصل» lines', len(h1_ch) == 0, f'count={len(h1_ch)}')

    # Extra QA: H1 count, table integrity (unescaped pipes), blank lines, separators, required phrases
    h1s = [l for l in lines if re.match(r'^# ', l)]
    check('Extra-1. Exactly one top-level H1 title', len(h1s) == 1, f'{len(h1s)}: {h1s}')

    # Table check on clean text: unescaped pipes
    in_t = False
    exp_cols = 0
    table_errs = []
    for i, l in enumerate(lines):
        s = l.strip()
        if s.startswith('|'):
            pipes = len(re.findall(r'(?<!\\)\|', l))
            if not in_t:
                in_t = True
                nxt = lines[i + 1] if i + 1 < len(lines) else ''
                sep_ok = bool(re.match(r'^\s*\|?[\s:\-|]+\|?\s*$', nxt)) and '-' in nxt
                if not sep_ok:
                    table_errs.append(f'line {i+1} missing separator row')
                exp_cols = pipes
            else:
                if pipes != exp_cols:
                    table_errs.append(f'line {i+1}: {pipes} pipes vs {exp_cols}')
        else:
            in_t = False
    check('Extra-2. Markdown tables well-formed (separator + aligned columns)', not table_errs, f'errors={table_errs[:5]}')

    check('Extra-3. No >2 consecutive blank lines', '\n\n\n\n' not in text)
    check('Extra-4. «منابع بیرونی نیازمند تأیید جداگانه» qualifier present', 'منابع بیرونی نیازمند تأیید جداگانه' in text)
    check('Extra-5. Closing disclaimer present', 'این گزارش توسط تیم پژوهش عمیق آفاق تهیه شده است' in lines[-2] or 'این گزارش توسط تیم پژوهش عمیق آفاق تهیه شده است' in lines[-1])

    # Unclosed inline link syntax check: ]( with no closing ) on same line
    bad_md_links = []
    for i, l in enumerate(lines, 1):
        for m in re.finditer(r'\]\(', l):
            if ')' not in l[m.end():]:
                bad_md_links.append(i)
    check('Extra-6. No malformed/unclosed markdown links', not bad_md_links, f'lines={bad_md_links}')

print('================ OVERALL RESULT ================')
print('ALL CHECKS PASSED' if all_pass else 'SOME CHECKS FAILED')
sys.exit(0 if all_pass else 1)
