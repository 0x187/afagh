// ═══ Sanjesh conversion entry page — port of admin/sanjesh/page.tsx ═══
//
// Ports the list/upload/delete entry of the six-step flow (the drill-down
// steps already live in sanjesh_drilldown.go):
//
//   - lib/sanjesh/decode.ts  — encoding detection (UTF-16LE / UTF-8 /
//     Windows-1256), digit/Persian normalization, national-code validation
//     and leading-zero repair, birth-date / multi-year / raw-int parsing.
//   - lib/sanjesh/parse.ts   — column split, template mapping, extra/missing
//     columns, warnings, row fingerprint. The parser never fails on a
//     column-count mismatch: extra columns are stored unmapped.
//   - lib/sanjesh/ingest.ts  — ingestSanjeshFile (template auto-detection,
//     duplicate-file hash guard, one transaction: file + field mapping +
//     every row with rawLine and the full {fields, columns, meta} payload)
//     and countersForFiles.
//
// Multi-university: the file list is scoped to the active university (plus
// global NULL rows) and upload/delete are ownership-checked, exactly like
// the reference universityScope / ownedFile guards. Fail-closed when no
// university is active (the drill-down idiom).
package admin

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"unicode/utf16"
	"unicode/utf8"

	"backend-go/internal/pii"
	"backend-go/internal/session"
)

// ─────────────────────────── decode.ts port ───────────────────────────

var sanjeshDigitMap = map[rune]rune{
	'۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4',
	'۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9',
	'٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
	'٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
}

var sanjeshLetterMap = map[rune]rune{
	'ي': 'ی', 'ك': 'ک', 'ۀ': 'ه', 'ة': 'ه', 'أ': 'ا',
	'إ': 'ا', 'ؤ': 'و', 'ئ': 'ی', '\u200c': ' ',
}

var sanjeshAbsentMarkers = map[string]bool{
	"------": true, "-----": true, "----": true, "---": true,
	"--": true, "-": true, "NULL": true, "null": true, "N/A": true,
}

func sanjeshNormalizeDigits(input string) string {
	return strings.Map(func(r rune) rune {
		if d, ok := sanjeshDigitMap[r]; ok {
			return d
		}
		return r
	}, input)
}

var sanjeshSpaceRun = regexp.MustCompile(`\s+`)
var sanjeshDiacritics = regexp.MustCompile("[\u064b-\u0652]")

// sanjeshNormalizePersian port of normalizePersian (comparison only).
func sanjeshNormalizePersian(input string) string {
	out := strings.Map(func(r rune) rune {
		if d, ok := sanjeshLetterMap[r]; ok {
			return d
		}
		return r
	}, input)
	out = sanjeshSpaceRun.ReplaceAllString(out, " ")
	out = sanjeshDiacritics.ReplaceAllString(out, "")
	return strings.TrimSpace(out)
}

func sanjeshDigitsOnly(input string) string {
	var b strings.Builder
	for _, r := range sanjeshNormalizeDigits(input) {
		if r >= '0' && r <= '9' {
			b.WriteRune(r)
		}
	}
	return b.String()
}

func sanjeshIsAbsent(raw string) bool {
	v := strings.TrimSpace(raw)
	return v == "" || sanjeshAbsentMarkers[v]
}

// sanjeshCP1256 maps Windows-1256 bytes 0x80–0xFF to Unicode (WHATWG index).
var sanjeshCP1256 = [128]rune{
	0x20ac, 0x067e, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021,
	0x02c6, 0x2030, 0x0679, 0x2039, 0x0152, 0x0686, 0x0698, 0x0688,
	0x06af, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014,
	0x06a9, 0x2122, 0x0691, 0x203a, 0x0153, 0x200c, 0x200d, 0x06ba,
	0x00a0, 0x060c, 0x00a2, 0x00a3, 0x00a4, 0x00a5, 0x00a6, 0x00a7,
	0x00a8, 0x00a9, 0x06be, 0x00ab, 0x00ac, 0x00ad, 0x00ae, 0x00af,
	0x00b0, 0x00b1, 0x00b2, 0x00b3, 0x00b4, 0x00b5, 0x00b6, 0x00b7,
	0x00b8, 0x00b9, 0x061b, 0x00bb, 0x00bc, 0x00bd, 0x00be, 0x061f,
	0x06c1, 0x0621, 0x0622, 0x0623, 0x0624, 0x0625, 0x0626, 0x0627,
	0x0628, 0x0629, 0x062a, 0x062b, 0x062c, 0x062d, 0x062e, 0x062f,
	0x0630, 0x0631, 0x0632, 0x0633, 0x0634, 0x0635, 0x0636, 0x00d7,
	0x0637, 0x0638, 0x0639, 0x063a, 0x0640, 0x0641, 0x0642, 0x0643,
	0x00e0, 0x0644, 0x00e2, 0x0645, 0x0646, 0x0647, 0x0648, 0x00e7,
	0x00e8, 0x00e9, 0x00ea, 0x00eb, 0x0649, 0x064a, 0x00ee, 0x00ef,
	0x064b, 0x064c, 0x064d, 0x064e, 0x00f4, 0x064f, 0x0650, 0x00f7,
	0x0651, 0x00f9, 0x0652, 0x00fb, 0x00fc, 0x200e, 0x200f, 0x06d2,
}

func sanjeshDecodeCP1256(buf []byte) string {
	var b strings.Builder
	b.Grow(len(buf) * 2)
	for _, c := range buf {
		if c < 0x80 {
			b.WriteByte(c)
		} else {
			b.WriteRune(sanjeshCP1256[c-0x80])
		}
	}
	return b.String()
}

// sanjeshDecodeWithEncoding port of decodeWithEncoding — a forced encoding
// that does not fit the bytes (too many U+FFFD) returns ok=false so the
// caller falls back to auto-detection instead of producing garbled text.
func sanjeshDecodeWithEncoding(buf []byte, encoding string) (text string, ok bool) {
	switch encoding {
	case "utf-16le":
		text = sanjeshUTF16Decode(buf)
	case "utf-8":
		text = string(buf)
	case "windows-1256":
		text = sanjeshDecodeCP1256(buf)
	default:
		return "", false
	}
	text = strings.TrimPrefix(text, "\ufeff")
	bad := strings.Count(text, "\ufffd")
	if encoding == "utf-8" && !utf8.Valid(buf) {
		// Go keeps invalid bytes verbatim instead of U+FFFD; count them the
		// way TextDecoder would surface them.
		bad = 0
		for i := 0; i < len(buf); {
			r, size := utf8.DecodeRune(buf[i:])
			if r == utf8.RuneError && size == 1 {
				bad++
			}
			i += size
		}
	}
	if float64(bad) > max(3, float64(len([]rune(text)))*0.01) {
		return "", false
	}
	return text, true
}

// sanjeshDecodeFull port of decodeSanjeshBuffer with the real Windows-1256
// table (the lite survey decoder in sanjesh_drilldown.go stays as-is).
func sanjeshDecodeFull(buf []byte) (text, encoding string) {
	switch {
	case len(buf) >= 2 && buf[0] == 0xff && buf[1] == 0xfe:
		return strings.TrimPrefix(sanjeshUTF16Decode(buf), "\ufeff"), "utf-16le"
	case len(buf) >= 3 && buf[0] == 0xef && buf[1] == 0xbb && buf[2] == 0xbf:
		return string(buf[3:]), "utf-8"
	}
	oddZeros := 0
	probe := min(len(buf), 2048)
	for i := 1; i < probe; i += 2 {
		if buf[i] == 0 {
			oddZeros++
		}
	}
	if probe > 20 && oddZeros > probe/4 {
		return strings.TrimPrefix(sanjeshUTF16Decode(buf), "\ufeff"), "utf-16le"
	}
	return sanjeshDecodeCP1256(buf), "windows-1256"
}

// SanjeshValidNationalCode port of isValidNationalCode.
func SanjeshValidNationalCode(raw string) bool {
	code := sanjeshDigitsOnly(raw)
	if len(code) != 10 {
		return false
	}
	same := true
	for i := 1; i < 10; i++ {
		if code[i] != code[0] {
			same = false
			break
		}
	}
	if same {
		return false
	}
	check := int(code[9] - '0')
	sum := 0
	for i := 0; i < 9; i++ {
		sum += int(code[i]-'0') * (10 - i)
	}
	rem := sum % 11
	if rem < 2 {
		return check == rem
	}
	return check == 11-rem
}

// sanjeshRepairNationalCode port of repairNationalCode — a dropped leading
// zero is restored only when the check digit confirms the padded code.
func sanjeshRepairNationalCode(raw string) (value string, repaired bool) {
	d := sanjeshDigitsOnly(raw)
	if len(d) == 10 {
		return d, false
	}
	if len(d) > 0 && len(d) < 10 {
		padded := strings.Repeat("0", 10-len(d)) + d
		if SanjeshValidNationalCode(padded) {
			return padded, true
		}
	}
	return d, false
}

// sanjeshParseBirthDate port of parseSanjeshBirthDate (Jalali label).
func sanjeshParseBirthDate(raw string) *string {
	if sanjeshIsAbsent(raw) {
		return nil
	}
	d := sanjeshDigitsOnly(raw)
	var y, m, day int
	switch len(d) {
	case 6:
		y, _ = strconv.Atoi(d[0:2])
		y += 1300
		m, _ = strconv.Atoi(d[2:4])
		day, _ = strconv.Atoi(d[4:6])
	case 8:
		y, _ = strconv.Atoi(d[0:4])
		m, _ = strconv.Atoi(d[4:6])
		day, _ = strconv.Atoi(d[6:8])
	default:
		return nil
	}
	if y < 1300 || y > 1500 || m < 1 || m > 12 || day < 1 || day > 31 {
		return nil
	}
	v := fmt.Sprintf("%d-%02d-%02d", y, m, day)
	return &v
}

var sanjeshMultiYearSplit = regexp.MustCompile(`[,،;|/]+`)

// sanjeshParseMultiYear port of parseMultiYear ("1404,0000,0000" → 1404).
func sanjeshParseMultiYear(raw string) *int {
	if sanjeshIsAbsent(raw) {
		return nil
	}
	for _, p := range sanjeshMultiYearSplit.Split(sanjeshNormalizeDigits(raw), -1) {
		d := sanjeshDigitsOnly(p)
		if len(d) == 4 {
			n, _ := strconv.Atoi(d)
			if n >= 1300 && n <= 1500 {
				return &n
			}
		}
	}
	return nil
}

// sanjeshParseRawInt port of parseRawInt.
func sanjeshParseRawInt(raw string) *int {
	if sanjeshIsAbsent(raw) {
		return nil
	}
	var b strings.Builder
	for _, r := range sanjeshNormalizeDigits(raw) {
		if (r >= '0' && r <= '9') || r == '-' {
			b.WriteRune(r)
		}
	}
	v := b.String()
	if v == "" || v == "-" {
		return nil
	}
	n, err := strconv.Atoi(v)
	if err != nil {
		return nil
	}
	return &n
}

// sanjeshCleanText port of cleanText.
func sanjeshCleanText(raw string) *string {
	v := sanjeshSpaceRun.ReplaceAllString(strings.TrimSpace(raw), " ")
	if v == "" || sanjeshAbsentMarkers[v] {
		return nil
	}
	return &v
}

// ─────────────────────────── parse.ts port ───────────────────────────

// SanjeshLengthIssue one value longer than the template declares.
type SanjeshLengthIssue struct {
	ColIndex int `json:"colIndex"`
	Declared int `json:"declared"`
	Actual   int `json:"actual"`
}

// SanjeshParsedRow one parsed candidate line.
type SanjeshParsedRow struct {
	RowNo                int
	RawLine              string
	Columns              map[string]string
	Fields               map[string]string
	LengthIssues         []SanjeshLengthIssue
	NationalCode         *string
	NationalCodeValid    bool
	NationalCodeRepaired bool
	FullName             *string
	ApplicantNo          *string
	UniqueID             *string
}

// SanjeshParseResult the whole-file parse outcome.
type SanjeshParseResult struct {
	Encoding        string
	ColCount        int
	Rows            []SanjeshParsedRow
	ExtraColumns    []int
	MissingColumns  []int
	Warnings        []string
	ObservedLengths map[string]int
	Samples         map[string]string
}

func sanjeshSplitLine(line, separator string) []string {
	parts := strings.Split(line, separator)
	if len(parts) > 1 && strings.TrimSpace(parts[len(parts)-1]) == "" {
		parts = parts[:len(parts)-1]
	}
	for i := range parts {
		parts[i] = strings.TrimSuffix(parts[i], "\r")
	}
	return parts
}

// sanjeshNormalizedString is the string form of normalizeField for the
// identity fields the ingest extracts (nationalCode/applicantNo/uniqueId).
func sanjeshNormalizedString(field, raw string) *string {
	if sanjeshIsAbsent(raw) {
		return nil
	}
	switch field {
	case "nationalCode":
		v, _ := sanjeshRepairNationalCode(raw)
		if v == "" {
			return nil
		}
		return &v
	case "idNumber", "applicantNo", "fileNo", "uniqueId", "foreignerRef",
		"academicRecordRef", "phone", "mobile", "postalCode":
		v := sanjeshDigitsOnly(raw)
		if v == "" {
			return nil
		}
		return &v
	case "birthDate":
		return sanjeshParseBirthDate(raw)
	default:
		return sanjeshCleanText(raw)
	}
}

// SanjeshParseFile port of parseSanjeshFile. template may be nil (columns
// are then stored by number as extra_<n>).
func SanjeshParseFile(buf []byte, template *SanjeshTemplate, separator, encoding string) *SanjeshParseResult {
	var text, enc string
	if encoding != "" {
		if t, ok := sanjeshDecodeWithEncoding(buf, encoding); ok {
			text, enc = t, encoding
		}
	}
	if enc == "" {
		text, enc = sanjeshDecodeFull(buf)
	}
	sep := separator
	if sep == "" {
		sep = "$"
	}

	rawLines := []string{}
	for _, l := range regexp.MustCompile(`\r?\n`).Split(text, -1) {
		if strings.TrimSpace(l) != "" {
			rawLines = append(rawLines, l)
		}
	}

	byCol := map[int]SanjeshTemplateColumn{}
	if template != nil {
		for _, c := range template.Columns {
			byCol[c.ColIndex] = c
		}
	}

	splitCache := make([][]string, len(rawLines))
	colCount := 0
	for i, l := range rawLines {
		parts := sanjeshSplitLine(l, sep)
		splitCache[i] = parts
		if len(parts) > colCount {
			colCount = len(parts)
		}
	}

	res := &SanjeshParseResult{
		Encoding: enc, ColCount: colCount,
		ExtraColumns: []int{}, MissingColumns: []int{}, Warnings: []string{},
		ObservedLengths: map[string]int{}, Samples: map[string]string{},
	}
	if template != nil {
		for c := 1; c <= colCount; c++ {
			if _, ok := byCol[c]; !ok {
				res.ExtraColumns = append(res.ExtraColumns, c)
			}
		}
		for c := 1; c <= template.ColumnCount; c++ {
			if c > colCount {
				res.MissingColumns = append(res.MissingColumns, c)
			}
		}
	}

	lengthIssuesGlobal := 0
	for i, line := range rawLines {
		parts := splitCache[i]
		row := SanjeshParsedRow{
			RowNo: i + 1, RawLine: line,
			Columns: map[string]string{}, Fields: map[string]string{},
			LengthIssues: []SanjeshLengthIssue{},
		}
		for c := 1; c <= colCount; c++ {
			raw := ""
			if c-1 < len(parts) {
				raw = parts[c-1]
			}
			trimmed := strings.TrimSpace(raw)
			key := strconv.Itoa(c)
			row.Columns[key] = trimmed

			l := len([]rune(strings.TrimRight(raw, " \t\r\n\f\v")))
			if l > res.ObservedLengths[key] {
				res.ObservedLengths[key] = l
			}
			if trimmed != "" {
				if _, ok := res.Samples[key]; !ok {
					res.Samples[key] = trimmed
				}
			}

			def, hasDef := byCol[c]
			fieldName := fmt.Sprintf("extra_%d", c)
			if hasDef && def.TargetField != nil && *def.TargetField != "" {
				fieldName = *def.TargetField
			}
			row.Fields[fieldName] = trimmed

			if hasDef && len([]rune(raw)) > def.CharCount {
				row.LengthIssues = append(row.LengthIssues, SanjeshLengthIssue{
					ColIndex: c, Declared: def.CharCount, Actual: len([]rune(raw)),
				})
			}
		}
		if template != nil {
			for _, c := range res.MissingColumns {
				if def, ok := byCol[c]; ok && def.TargetField != nil && *def.TargetField != "" {
					row.Fields[*def.TargetField] = ""
				}
			}
		}

		_, repaired := sanjeshRepairNationalCode(row.Fields["nationalCode"])
		row.NationalCodeRepaired = repaired
		row.NationalCode = sanjeshNormalizedString("nationalCode", row.Fields["nationalCode"])
		if row.NationalCode != nil {
			row.NationalCodeValid = SanjeshValidNationalCode(*row.NationalCode)
		}
		first := sanjeshCleanText(row.Fields["firstName"])
		last := sanjeshCleanText(row.Fields["lastName"])
		names := []string{}
		if first != nil {
			names = append(names, *first)
		}
		if last != nil {
			names = append(names, *last)
		}
		if len(names) > 0 {
			fn := strings.Join(names, " ")
			row.FullName = &fn
		}
		row.ApplicantNo = sanjeshNormalizedString("applicantNo", row.Fields["applicantNo"])
		row.UniqueID = sanjeshNormalizedString("uniqueId", row.Fields["uniqueId"])

		lengthIssuesGlobal += len(row.LengthIssues)
		res.Rows = append(res.Rows, row)
	}

	if template != nil && colCount != template.ColumnCount {
		w := fmt.Sprintf("تعداد ستون فایل (%d) با قالب «%s» (%d) یکسان نیست.", colCount, template.Key, template.ColumnCount)
		if len(res.ExtraColumns) > 0 {
			w += fmt.Sprintf(" %d ستون نگاشت‌نشده دارد.", len(res.ExtraColumns))
		}
		if len(res.MissingColumns) > 0 {
			w += fmt.Sprintf(" %d ستون قالب در فایل غایب است.", len(res.MissingColumns))
		}
		res.Warnings = append(res.Warnings, w)
	}
	if lengthIssuesGlobal > 0 {
		res.Warnings = append(res.Warnings,
			fmt.Sprintf("%d مقدار از طول اعلامی قالب بلندتر است (مقادیر حفظ شدند).", lengthIssuesGlobal))
	}
	invalidNc := 0
	for _, r := range res.Rows {
		if r.NationalCode != nil && !r.NationalCodeValid {
			invalidNc++
		}
	}
	if invalidNc > 0 {
		res.Warnings = append(res.Warnings,
			fmt.Sprintf("%d کد ملی از نظر رقم کنترلی نامعتبر است.", invalidNc))
	}
	return res
}

// sanjeshRowFingerprint port of rowFingerprint (FNV-1a over UTF-16 units).
func sanjeshRowFingerprint(row *SanjeshParsedRow) string {
	nc, app := "", ""
	if row.NationalCode != nil {
		nc = *row.NationalCode
	}
	if row.ApplicantNo != nil {
		app = *row.ApplicantNo
	}
	basis := strings.Join([]string{
		nc, app,
		sanjeshNormalizePersian(row.Fields["lastName"]),
		sanjeshNormalizePersian(row.Fields["firstName"]),
		row.Fields["birthDate"],
	}, "|")
	h := uint32(0x811c9dc5)
	for _, u := range utf16.Encode([]rune(basis)) {
		h ^= uint32(u)
		h *= 0x01000193
	}
	return fmt.Sprintf("%08x", h)
}

// ─────────────────────────── ingest.ts port ───────────────────────────

const sanjeshNCContext = "sanjesh_file_rows.nationalCode"

// SanjeshUploadInput the upload form (uploadSanjeshFileAction fields).
type SanjeshUploadInput struct {
	Buffer      []byte
	FileName    string
	Title       string
	TemplateKey string
	ExamKind    string
	ExamYear    *int
	TermID      *int64
	Separator   string // "" = auto ($)
	Encoding    string // "" = auto
}

// SanjeshIngestResult port of IngestResult.
type SanjeshIngestResult struct {
	FileID                int64    `json:"fileId"`
	TemplateKey           *string  `json:"templateKey"`
	Encoding              string   `json:"encoding"`
	ColumnCount           int      `json:"columnCount"`
	RowCount              int      `json:"rowCount"`
	ExtraColumns          []int    `json:"extraColumns"`
	MissingColumns        []int    `json:"missingColumns"`
	Warnings              []string `json:"warnings"`
	MappedFields          int      `json:"mappedFields"`
	UnmappedFields        int      `json:"unmappedFields"`
	InvalidNationalCodes  int      `json:"invalidNationalCodes"`
	RepairedNationalCodes int      `json:"repairedNationalCodes"`
	DuplicatesInFile      int      `json:"duplicatesInFile"`
}

// sanjeshDetectTemplateFuzzy port of detectTemplateFuzzy over the builtin
// templates (exact column count first, then nearest within 5 columns,
// preferring a template that covers the file).
func sanjeshDetectTemplateFuzzy(colCount int) (*SanjeshTemplate, bool) {
	if colCount <= 0 {
		return nil, false
	}
	type cand struct {
		tpl    SanjeshTemplate
		diff   int
		covers bool
	}
	cands := []cand{}
	for _, b := range sanjeshBuiltinTemplates() {
		t := sanjeshBuiltinToTemplate(b)
		if t.ColumnCount == colCount {
			return &t, true
		}
		diff := t.ColumnCount - colCount
		if diff < 0 {
			diff = -diff
		}
		if diff <= 5 {
			cands = append(cands, cand{t, diff, t.ColumnCount >= colCount})
		}
	}
	sort.SliceStable(cands, func(i, j int) bool {
		if cands[i].covers != cands[j].covers {
			return cands[i].covers
		}
		if cands[i].diff != cands[j].diff {
			return cands[i].diff < cands[j].diff
		}
		return cands[i].tpl.ColumnCount < cands[j].tpl.ColumnCount
	})
	if len(cands) == 0 {
		return nil, false
	}
	return &cands[0].tpl, false
}

// sanjeshDetectTemplateKeyByColumnCount port of the template-store helper:
// active DB templates, exact match first, then nearest within 5 columns,
// preferring the own-university row, then the global one.
func (s *Service) sanjeshDetectTemplateKeyByColumnCount(ctx context.Context, colCount int, uniID int64) (key string, exact bool, found bool) {
	if colCount <= 0 {
		return "", false, false
	}
	rows, err := s.DB.Pool.Query(ctx, `
		select "key", "columnCount", "universityId", "isActive" from "sanjesh_templates"`)
	if err != nil {
		return "", false, false
	}
	defer rows.Close()
	type tplRow struct {
		key    string
		cols   int
		uniID  *int64
		active *bool
	}
	active := []tplRow{}
	for rows.Next() {
		var r tplRow
		if err := rows.Scan(&r.key, &r.cols, &r.uniID, &r.active); err != nil {
			return "", false, false
		}
		if r.active == nil || *r.active {
			active = append(active, r)
		}
	}
	if len(active) == 0 {
		return "", false, false
	}
	preferOwn := func(list []tplRow) tplRow {
		for _, r := range list {
			if r.uniID != nil && *r.uniID == uniID {
				return r
			}
		}
		for _, r := range list {
			if r.uniID == nil {
				return r
			}
		}
		return list[0]
	}
	exacts := []tplRow{}
	for _, r := range active {
		if r.cols == colCount {
			exacts = append(exacts, r)
		}
	}
	if len(exacts) > 0 {
		return preferOwn(exacts).key, true, true
	}
	type near struct {
		r      tplRow
		diff   int
		covers bool
	}
	nears := []near{}
	for _, r := range active {
		diff := r.cols - colCount
		if diff < 0 {
			diff = -diff
		}
		if diff <= 5 {
			nears = append(nears, near{r, diff, r.cols >= colCount})
		}
	}
	sort.SliceStable(nears, func(i, j int) bool {
		if nears[i].covers != nears[j].covers {
			return nears[i].covers
		}
		return nears[i].diff < nears[j].diff
	})
	if len(nears) == 0 {
		return "", false, false
	}
	// The reference returns the first near row (no own-university preference
	// on the fuzzy path).
	return nears[0].r.key, false, true
}

// SanjeshUploadFile port of uploadSanjeshFileAction + ingestSanjeshFile.
func (s *Service) SanjeshUploadFile(ctx context.Context, user *session.User, uniCookie string, in SanjeshUploadInput) (*SanjeshIngestResult, error) {
	uniID := s.UniversityID(ctx, user, uniCookie)
	if uniID == nil {
		return nil, errors.New("دانشگاه فعال نامشخص است.")
	}
	if len(in.Buffer) == 0 {
		return nil, errors.New("فایل انتخاب نشده است.")
	}
	title := strings.TrimSpace(in.Title)
	if title == "" {
		title = in.FileName
	}
	// Builtin templates are seeded once so they can be cloned/edited;
	// a seeding failure must not block the upload (reference .catch).
	_, _ = s.SanjeshSeedBuiltinTemplates(ctx)

	var template *SanjeshTemplate
	if key := strings.TrimSpace(in.TemplateKey); key != "" {
		tpl, err := s.SanjeshLoadTemplateByKey(ctx, key, *uniID)
		if err != nil {
			return nil, err
		}
		if tpl == nil {
			return nil, fmt.Errorf("قالب «%s» یافت نشد.", key)
		}
		template = tpl
	}

	parsed := SanjeshParseFile(in.Buffer, template, in.Separator, in.Encoding)
	if template == nil {
		picked, exact := sanjeshDetectTemplateFuzzy(parsed.ColCount)
		if picked == nil {
			if key, ex, found := s.sanjeshDetectTemplateKeyByColumnCount(ctx, parsed.ColCount, *uniID); found {
				if tpl, err := s.SanjeshLoadTemplateByKey(ctx, key, *uniID); err == nil {
					picked, exact = tpl, ex
				}
			}
		}
		if picked != nil {
			template = picked
			parsed = SanjeshParseFile(in.Buffer, picked, in.Separator, in.Encoding)
			if !exact {
				parsed.Warnings = append(parsed.Warnings, fmt.Sprintf(
					"تعداد ستون فایل (%d) دقیقاً با قالب «%s» (%d ستون) برابر نبود؛ نزدیک‌ترین قالب انتخاب شد. اگر نگاشت اشتباه بود، قالب را دستی انتخاب کنید.",
					parsed.ColCount, picked.Key, picked.ColumnCount))
			}
		} else {
			parsed.Warnings = append(parsed.Warnings, fmt.Sprintf(
				"قالب متناسبی برای %d ستون پیدا نشد؛ ستون‌ها فقط با شماره ذخیره شدند و باید دستی نگاشت شوند.",
				parsed.ColCount))
		}
	}
	if len(parsed.Rows) == 0 {
		return nil, errors.New("فایل هیچ ردیف معتبری ندارد.")
	}

	sum := sha256.Sum256(in.Buffer)
	fileHash := hex.EncodeToString(sum[:])
	var dupID int64
	err := s.DB.Pool.QueryRow(ctx, `
		select "id" from "sanjesh_files" where "fileHash" = $1 and "universityId" = $2 limit 1`,
		fileHash, *uniID).Scan(&dupID)
	if err == nil {
		return nil, fmt.Errorf("این فایل قبلاً بارگذاری شده است (شناسهٔ %d). برای بارگذاری مجدد، ابتدا همان فایل را حذف یا فایل جدید بسازید.", dupID)
	}

	var templateID *int64
	var templateKey *string
	examKind := strings.TrimSpace(in.ExamKind)
	examYear := in.ExamYear
	if template != nil {
		templateKey = &template.Key
		if template.ID > 0 {
			id := template.ID
			templateID = &id
		} else if info, err := s.sanjeshTemplateDBInfo(ctx, template.Key, *uniID); err == nil && info != nil {
			templateID = &info.ID
		}
		if examKind == "" {
			examKind = template.ExamKind
		}
		if examYear == nil && template.ExamYear > 0 {
			y := template.ExamYear
			examYear = &y
		}
	}
	var examKindPtr *string
	if examKind != "" {
		examKindPtr = &examKind
	}
	warningsJSON, _ := json.Marshal(parsed.Warnings)

	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)

	var fileID int64
	if err := tx.QueryRow(ctx, `
		insert into "sanjesh_files"
		  ("universityId","termId","templateId","templateKey","title","examKind","examYear",
		   "fileName","fileSize","fileHash","encoding","columnCount","rowCount","status",
		   "warningsJson","uploadedByUserId")
		values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'FIELDS_READY',$14::jsonb,$15)
		returning "id"`,
		*uniID, in.TermID, templateID, templateKey, title, examKindPtr, examYear,
		in.FileName, len(in.Buffer), fileHash, parsed.Encoding, parsed.ColCount,
		len(parsed.Rows), string(warningsJSON), user.ID).Scan(&fileID); err != nil {
		return nil, err
	}

	// Field mapping — one row per file column.
	byCol := map[int]SanjeshTemplateColumn{}
	if template != nil {
		for _, c := range template.Columns {
			byCol[c.ColIndex] = c
		}
	}
	mapped := 0
	for c := 1; c <= parsed.ColCount; c++ {
		def, hasDef := byCol[c]
		key := strconv.Itoa(c)
		sanjeshTitle := fmt.Sprintf("ستون %d", c)
		charCount := parsed.ObservedLengths[key]
		var targetField *string
		isMapped := false
		if hasDef {
			sanjeshTitle = def.SanjeshTitle
			charCount = def.CharCount
			if def.TargetField != nil && !strings.HasPrefix(*def.TargetField, "extra_") {
				targetField = def.TargetField
				isMapped = true
			}
		}
		if isMapped {
			mapped++
		}
		var sample *string
		if v, ok := parsed.Samples[key]; ok {
			sample = &v
		}
		var observed *int
		if v, ok := parsed.ObservedLengths[key]; ok {
			observed = &v
		}
		if _, err := tx.Exec(ctx, `
			insert into "sanjesh_file_fields"
			  ("fileId","universityId","colIndex","sanjeshTitle","charCount","targetField",
			   "sampleValue","observedLength","isMapped")
			values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
			fileID, *uniID, c, sanjeshTitle, charCount, targetField, sample, observed, isMapped); err != nil {
			return nil, err
		}
	}

	// Every row, with the full payload — nothing is discarded.
	seen := map[string]bool{}
	invalidNc, duplicates, repaired := 0, 0, 0
	for i := range parsed.Rows {
		r := &parsed.Rows[i]
		fp := sanjeshRowFingerprint(r)
		dup := seen[fp]
		if dup {
			duplicates++
		} else {
			seen[fp] = true
		}
		if r.NationalCode != nil && !r.NationalCodeValid {
			invalidNc++
		}
		if r.NationalCodeRepaired {
			repaired++
		}
		payload, _ := json.Marshal(map[string]any{
			"fields":  r.Fields,
			"columns": r.Columns,
			"meta": map[string]any{
				"templateKey":       templateKey,
				"colCount":          parsed.ColCount,
				"lengthIssues":      r.LengthIssues,
				"nationalCodeValid": r.NationalCodeValid,
			},
		})
		var ncEnc, ncBlind *string
		if r.NationalCode != nil {
			if enc, err := pii.EncryptPii(*r.NationalCode); err == nil && enc != "" {
				ncEnc = &enc
			}
			if blind, err := pii.BlindIndex(*r.NationalCode, sanjeshNCContext); err == nil && blind != "" {
				ncBlind = &blind
			}
		}
		status := "INVALID"
		var note *string
		switch {
		case dup:
			status = "DUPLICATE"
			n := "ردیف تکراری در همین فایل"
			note = &n
		case r.NationalCode != nil && r.NationalCodeValid:
			status = "PENDING"
		}
		if _, err := tx.Exec(ctx, `
			insert into "sanjesh_file_rows"
			  ("fileId","universityId","rowNo","rawLine","dataJson","nationalCode",
			   "nationalCodeEnc","nationalCodeBlindIndex","nationalCodeValid","applicantNo",
			   "uniqueId","fullName","rowHash","matchStatus","matchNote")
			values ($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
			fileID, *uniID, r.RowNo, r.RawLine, string(payload), r.NationalCode,
			ncEnc, ncBlind, r.NationalCodeValid, r.ApplicantNo, r.UniqueID,
			r.FullName, fp, status, note); err != nil {
			return nil, err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}

	warnings := append([]string{}, parsed.Warnings...)
	if repaired > 0 {
		warnings = append(warnings, fmt.Sprintf(
			"%d کد ملی با صفرِ اولِ افتاده اصلاح شد (رقم کنترلی ۱۰ رقم را تأیید کرد) — خط خام دست‌نخورده در دیتابیس است.", repaired))
	}
	return &SanjeshIngestResult{
		FileID: fileID, TemplateKey: templateKey, Encoding: parsed.Encoding,
		ColumnCount: parsed.ColCount, RowCount: len(parsed.Rows),
		ExtraColumns: parsed.ExtraColumns, MissingColumns: parsed.MissingColumns,
		Warnings: warnings, MappedFields: mapped,
		UnmappedFields:        parsed.ColCount - mapped,
		InvalidNationalCodes:  invalidNc,
		RepairedNationalCodes: repaired,
		DuplicatesInFile:      duplicates,
	}, nil
}

// ─────────────────────────── entry list / delete ───────────────────────────

// SanjeshEntryFile one uploaded file with its match counters.
type SanjeshEntryFile struct {
	SanjeshFile
	Counters SanjeshCounters `json:"counters"`
}

// SanjeshEntryTerm a destination-term option.
type SanjeshEntryTerm struct {
	ID       int64  `json:"id"`
	TermCode string `json:"termCode"`
}

// SanjeshEntryView the entry page bundle (files + templates + terms).
type SanjeshEntryView struct {
	Files     []SanjeshEntryFile `json:"files"`
	Templates []SanjeshTemplate  `json:"templates"`
	Terms     []SanjeshEntryTerm `json:"terms"`
}

// SanjeshEntryList port of the entry page load — own-university files
// (plus global NULL rows), newest first, capped at 100, with counters.
func (s *Service) SanjeshEntryList(ctx context.Context, user *session.User, uniCookie string) (*SanjeshEntryView, error) {
	uniID := s.UniversityID(ctx, user, uniCookie)
	if uniID == nil {
		return nil, errors.New("دانشگاه فعال نامشخص است.")
	}
	view := &SanjeshEntryView{
		Files: []SanjeshEntryFile{}, Templates: []SanjeshTemplate{}, Terms: []SanjeshEntryTerm{},
	}
	rows, err := s.DB.Pool.Query(ctx, `
		select `+sanjeshFileColumns+` from "sanjesh_files"
		 where ("universityId" = $1 or "universityId" is null)
		 order by "id" desc limit 100`, *uniID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		f, err := scanSanjeshFile(rows)
		if err != nil {
			rows.Close()
			return nil, err
		}
		view.Files = append(view.Files, SanjeshEntryFile{SanjeshFile: *f})
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}

	if len(view.Files) > 0 {
		ids := make([]int64, len(view.Files))
		byID := map[int64]*SanjeshEntryFile{}
		for i := range view.Files {
			ids[i] = view.Files[i].ID
			byID[view.Files[i].ID] = &view.Files[i]
		}
		crows, err := s.DB.Pool.Query(ctx, `
			select "fileId", "matchStatus", count(*)::int from "sanjesh_file_rows"
			 where "fileId" = any($1::int[]) group by "fileId", "matchStatus"`, ids)
		if err == nil {
			for crows.Next() {
				var fid int64
				var st string
				var n int
				if crows.Scan(&fid, &st, &n) != nil {
					continue
				}
				f := byID[fid]
				if f == nil {
					continue
				}
				f.Counters.Total += n
				switch st {
				case "PENDING":
					f.Counters.Pending = n
				case "MATCHED":
					f.Counters.Matched = n
				case "DUPLICATE":
					f.Counters.Duplicate = n
				case "INVALID":
					f.Counters.Invalid = n
				case "IGNORED":
					f.Counters.Ignored = n
				}
			}
			crows.Close()
		}
		urows, err := s.DB.Pool.Query(ctx, `
			select "fileId", count(*)::int from "sanjesh_file_fields"
			 where "fileId" = any($1::int[]) and "isMapped" = false group by "fileId"`, ids)
		if err == nil {
			for urows.Next() {
				var fid int64
				var n int
				if urows.Scan(&fid, &n) == nil && byID[fid] != nil {
					byID[fid].Counters.UnmappedFields = n
				}
			}
			urows.Close()
		}
	}

	templates, err := s.SanjeshListTemplates(ctx, user, uniCookie)
	if err != nil {
		return nil, err
	}
	view.Templates = templates

	trows, err := s.DB.Pool.Query(ctx, `
		select "id", coalesce("termCode",'') from "academic_terms"
		 order by "termCode" desc limit 20`)
	if err == nil {
		for trows.Next() {
			var t SanjeshEntryTerm
			if trows.Scan(&t.ID, &t.TermCode) == nil {
				view.Terms = append(view.Terms, t)
			}
		}
		trows.Close()
	}
	return view, nil
}

// SanjeshDeleteFile port of deleteSanjeshFileAction — ownership-checked;
// rows/fields cascade with the file.
func (s *Service) SanjeshDeleteFile(ctx context.Context, user *session.User, uniCookie string, fileID int64) error {
	if _, err := s.SanjeshScopedFile(ctx, user, uniCookie, fileID); err != nil {
		return err
	}
	_, err := s.DB.Pool.Exec(ctx, `delete from "sanjesh_files" where "id" = $1`, fileID)
	return err
}
