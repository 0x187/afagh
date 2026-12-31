// ═══ Question-bank bulk import (port of online-exam-import.ts) +
// minimal XLSX reader/writer (shared/inline strings, first sheet). ═══
package onlineexam

import (
	"archive/zip"
	"bytes"
	"encoding/csv"
	"encoding/xml"
	"fmt"
	"io"
	"math"
	"regexp"
	"strconv"
	"strings"
)

const MaxImportRows = 500

var OptionLetters = []string{"A", "B", "C", "D", "E", "F", "G", "H"}

type ImportedQuestion struct {
	Type          string
	Stem          string
	Score         float64
	NegativeScore float64
	Difficulty    *int
	TopicTags     *string
	Explanation   *string
	CourseRef     *string
	GroupRef      *string
	MediaRef      *string
	Status        string
	Options       []ImportedOption
	AnswerKey     *AnswerKey
}

type ImportedOption struct {
	Label     string
	Body      string
	IsCorrect bool
	MatchKey  *string
}

type ImportRowResult struct {
	Line     int
	OK       bool
	Errors   []string
	Question *ImportedQuestion
	Preview  struct {
		Type    *string
		Stem    string
		Options []string
	}
}

type ImportParseResult struct {
	Sheet        string
	Headers      []string
	Total        int
	Rows         []ImportRowResult
	HeaderErrors []string
}

// normFa mirrors migration/normalize.ts norm().
func normFa(s string) string {
	var b strings.Builder
	for _, r := range s {
		switch r {
		case '\u064a', '\u0649', '\u06cd', '\u06d2':
			r = 'ی'
		case '\u0643', '\u06aa', '\u06ab':
			r = 'ک'
		case '\u0629':
			r = 'ه'
		case '\u0624':
			r = 'و'
		case '\u200c', '\u200f':
			r = ' '
		case '\u066b':
			r = '.'
		default:
			if r >= '\u064b' && r <= '\u0652' || r == '\u0670' ||
				r == '\u200d' || (r >= '\u2066' && r <= '\u2069') || (r >= '\u202a' && r <= '\u202e') {
				continue
			}
			if d, ok := digitValue(r); ok {
				r = d
			}
		}
		b.WriteRune(r)
	}
	return strings.TrimSpace(spaceRe.ReplaceAllString(b.String(), " "))
}

func numFa(s string) (float64, bool) {
	s = strings.ReplaceAll(normFa(s), " ", "")
	s = strings.ReplaceAll(s, ",", "")
	if s == "" {
		return 0, false
	}
	n, err := strconv.ParseFloat(s, 64)
	if err != nil || math.IsNaN(n) || math.IsInf(n, 0) {
		return 0, false
	}
	return n, true
}

var headerStripRe = regexp.MustCompile(`[\s_\-./\\()\[\]:،,]+`)

func headerKey(x string) string {
	s := strings.ToLower(normFa(x))
	s = strings.NewReplacer("آ", "ا", "أ", "ا", "إ", "ا", "ٲ", "ا", "ٳ", "ا").Replace(s)
	return headerStripRe.ReplaceAllString(s, "")
}

var rawTypeMap = map[string]string{
	"mcq": "MCQ_SINGLE", "mcqsingle": "MCQ_SINGLE", "single": "MCQ_SINGLE",
	"چندگزینه": "MCQ_SINGLE", "چندگزینه‌ای": "MCQ_SINGLE", "تک‌پاسخ": "MCQ_SINGLE",
	"mcqmulti": "MCQ_MULTI", "multi": "MCQ_MULTI", "multiple": "MCQ_MULTI",
	"چندپاسخ": "MCQ_MULTI", "چندگزینه‌ای چندپاسخ": "MCQ_MULTI",
	"tf": "TRUE_FALSE", "truefalse": "TRUE_FALSE", "درست غلط": "TRUE_FALSE", "صحیح غلط": "TRUE_FALSE",
	"short": "SHORT_ANSWER", "shortanswer": "SHORT_ANSWER", "پاسخ کوتاه": "SHORT_ANSWER", "کوتاه": "SHORT_ANSWER",
	"numeric": "NUMERICAL", "numerical": "NUMERICAL", "عددی": "NUMERICAL",
	"matching": "MATCHING", "match": "MATCHING", "جورکردن": "MATCHING", "تطبیق": "MATCHING",
	"ordering": "ORDERING", "order": "ORDERING", "مرتب‌سازی": "ORDERING", "ترتیب": "ORDERING",
	"essay": "ESSAY", "تشریحی": "ESSAY",
	"description": "DESCRIPTION", "توضیح": "DESCRIPTION", "راهنما": "DESCRIPTION",
	// canonical codes pass through too
	"MCQ_SINGLE": "MCQ_SINGLE", "MCQ_MULTI": "MCQ_MULTI", "TRUE_FALSE": "TRUE_FALSE",
	"SHORT_ANSWER": "SHORT_ANSWER", "NUMERICAL": "NUMERICAL", "MATCHING": "MATCHING",
	"ORDERING": "ORDERING", "ESSAY": "ESSAY", "DESCRIPTION": "DESCRIPTION",
}

func ParseQuestionType(raw string) string {
	key := headerKey(raw)
	for k, v := range rawTypeMap {
		if headerKey(k) == key {
			return v
		}
	}
	return ""
}

func QuestionDedupeKey(qType, stem string) string {
	return qType + "|" + NormalizeAnswerText(stem)
}

var importCols = map[string][]string{
	"type":        {"نوع سؤال", "نوع", "type", "question type"},
	"stem":        {"صورت سؤال", "صورت", "متن سؤال", "stem", "question"},
	"option1":     {"گزینه 1", "گزینه1", "option 1", "option1"},
	"option2":     {"گزینه 2", "گزینه2", "option 2", "option2"},
	"option3":     {"گزینه 3", "گزینه3", "option 3", "option3"},
	"option4":     {"گزینه 4", "گزینه4", "option 4", "option4"},
	"option5":     {"گزینه 5", "گزینه5", "option 5", "option5"},
	"option6":     {"گزینه 6", "گزینه6", "option 6", "option6"},
	"option7":     {"گزینه 7", "گزینه7", "option 7", "option7"},
	"option8":     {"گزینه 8", "گزینه8", "option 8", "option8"},
	"group":       {"کد گروه", "گروه", "group", "group code"},
	"media":       {"رسانه", "تصویر", "media", "image"},
	"correct":     {"پاسخ صحیح", "کلید", "correct", "answer key"},
	"answer":      {"پاسخ", "answer", "پاسخ کوتاه", "مقدار"},
	"tolerance":   {"تلورانس", "خطا", "tolerance"},
	"pairs":       {"جفت ها", "جفتها", "pairs", "تطبیق"},
	"order":       {"ترتیب صحیح", "ترتیب", "order"},
	"score":       {"بارم", "نمره", "score"},
	"negative":    {"نمره منفی", "negative"},
	"difficulty":  {"سختی", "difficulty"},
	"tags":        {"برچسب ها", "برچسبها", "موضوع", "tags"},
	"explanation": {"توضیح", "پاسخ تشریحی", "explanation"},
	"course":      {"کد درس", "درس", "course"},
	"status":      {"وضعیت", "status"},
}

func findCol(headers []string, aliases []string) int {
	keys := make([]string, len(headers))
	for i, h := range headers {
		keys[i] = headerKey(h)
	}
	for _, a := range aliases {
		k := headerKey(a)
		for i, h := range keys {
			if h == k {
				return i
			}
		}
	}
	for _, a := range aliases {
		k := headerKey(a)
		if len([]rune(k)) < 5 {
			continue
		}
		var hits []int
		for i, h := range keys {
			if strings.Contains(h, k) {
				hits = append(hits, i)
			}
		}
		if len(hits) == 1 {
			return hits[0]
		}
	}
	return -1
}

func letterIndex(token string) int {
	t := strings.ToLower(strings.NewReplacer(".", "", " ", "").Replace(normFa(token)))
	m := map[string]int{
		"a": 0, "b": 1, "c": 2, "d": 3, "e": 4, "f": 5, "g": 6, "h": 7,
		"الف": 0, "ا": 0, "ب": 1, "ج": 2, "د": 3, "ه": 4, "و": 5, "ز": 6, "ح": 7,
		"1": 0, "2": 1, "3": 2, "4": 3, "5": 4, "6": 5, "7": 6, "8": 7,
	}
	if v, ok := m[t]; ok {
		return v
	}
	return -1
}

var tokenSplitRe = regexp.MustCompile(`[,|،;/]+`)

func splitTokens(s string) []string {
	var out []string
	for _, p := range tokenSplitRe.Split(normFa(s), -1) {
		if p = strings.TrimSpace(p); p != "" {
			out = append(out, p)
		}
	}
	return out
}

func truthyFa(s string) *bool {
	t := strings.ReplaceAll(strings.ToLower(normFa(s)), " ", "")
	if t == "" {
		return nil
	}
	if inList([]string{"true", "1", "درست", "صحیح", "بله", "t", "y"}, t) {
		return boolp(true)
	}
	if inList([]string{"false", "0", "غلط", "نادرست", "خیر", "f", "n"}, t) {
		return boolp(false)
	}
	return nil
}

func ParseQuestionImport(fileName string, buf []byte) ImportParseResult {
	if strings.HasSuffix(strings.ToLower(fileName), ".xml") || bytes.Contains(buf[:min(len(buf), 512)], []byte("<quiz")) {
		if r, ok := parseMoodleXML(buf); ok {
			return r
		}
	}
	table, err := parseTabular(fileName, buf)
	if err != nil {
		return ImportParseResult{HeaderErrors: []string{"فایل قابل خواندن نیست؛ فقط xlsx یا CSV معتبر بفرستید."}}
	}
	if len(table.rows) == 0 && len(table.headers) == 0 {
		return ImportParseResult{HeaderErrors: []string{"فایل خالی است."}}
	}
	headers := table.headers
	idx := map[string]int{}
	for name, aliases := range importCols {
		idx[name] = findCol(headers, aliases)
	}
	var headerErrors []string
	if idx["type"] < 0 {
		headerErrors = append(headerErrors, "ستون «نوع سؤال» پیدا نشد.")
	}
	if idx["stem"] < 0 {
		headerErrors = append(headerErrors, "ستون «صورت سؤال» پیدا نشد.")
	}
	if len(headerErrors) > 0 {
		return ImportParseResult{Sheet: table.sheet, Headers: headers, HeaderErrors: headerErrors}
	}
	dataRows := table.rows
	if len(dataRows) > MaxImportRows {
		headerErrors = append(headerErrors,
			fmt.Sprintf("حداکثر %d سؤال در هر فایل مجاز است؛ فایل %d سطر دارد.", MaxImportRows, len(dataRows)))
	}
	if len(dataRows) > MaxImportRows {
		dataRows = dataRows[:MaxImportRows]
	}
	var rows []ImportRowResult
	for i, cells := range dataRows {
		line := i + 2
		at := func(col string) string {
			c := idx[col]
			if c < 0 || c >= len(cells) {
				return ""
			}
			return strings.TrimSpace(cells[c])
		}
		var errs []string
		qType := ParseQuestionType(at("type"))
		stem := at("stem")
		if qType == "" {
			errs = append(errs, "نوع سؤال ناشناخته است.")
		}
		if stem == "" {
			errs = append(errs, "صورت سؤال خالی است.")
		}
		score := 1.0
		if v, ok := numFa(at("score")); ok {
			score = v
		}
		if score < 0 {
			errs = append(errs, "بارم نمی‌تواند منفی باشد.")
		}
		negative := 0.0
		if v, ok := numFa(at("negative")); ok {
			negative = math.Max(0, v)
		}
		var difficulty *int
		if v, ok := numFa(at("difficulty")); ok && v >= 1 && v <= 5 {
			d := int(math.Round(v))
			difficulty = &d
		}
		status := "DRAFT"
		if sr := strings.ToUpper(normFa(at("status"))); sr == "APPROVED" || sr == "تایید" || sr == "تأیید" {
			status = "APPROVED"
		}
		var optionBodies []string
		gap := false
		for oi := 1; oi <= 8; oi++ {
			body := at(fmt.Sprintf("option%d", oi))
			if body != "" {
				if len(optionBodies) != oi-1 {
					gap = true
				}
				optionBodies = append(optionBodies, body)
			}
		}
		if gap {
			errs = append(errs, "گزینه‌ها باید از گزینه ۱ پیوسته پر شوند.")
		}
		var options []ImportedOption
		var answerKey *AnswerKey
		switch qType {
		case "MCQ_SINGLE", "MCQ_MULTI":
			if len(optionBodies) < 2 {
				errs = append(errs, "حداقل دو گزینه لازم است.")
			}
			var correctIdx []int
			for _, tok := range splitTokens(at("correct")) {
				if li := letterIndex(tok); li >= 0 {
					correctIdx = append(correctIdx, li)
				}
			}
			if len(correctIdx) == 0 {
				errs = append(errs, "ستون «پاسخ صحیح» خالی یا نامعتبر است (مثلاً B یا A,C).")
			}
			if qType == "MCQ_SINGLE" && len(correctIdx) > 1 {
				errs = append(errs, "سؤال تک‌پاسخ فقط یک کلید دارد.")
			}
			var labels []string
			for _, ci := range correctIdx {
				if ci >= len(optionBodies) {
					errs = append(errs, "کلید به گزینه‌ای اشاره می‌کند که وجود ندارد.")
				} else {
					labels = append(labels, OptionLetters[ci])
				}
			}
			for oi, body := range optionBodies {
				options = append(options, ImportedOption{OptionLetters[oi], body, inList(labels, OptionLetters[oi]), nil})
			}
			answerKey = &AnswerKey{Kind: "CHOICE", CorrectLabels: labels}
		case "TRUE_FALSE":
			t := truthyFa(at("correct"))
			if t == nil {
				errs = append(errs, "پاسخ درست/غلط را در ستون «پاسخ صحیح» بنویسید (درست یا غلط).")
			}
			truth := t != nil && *t
			options = []ImportedOption{
				{"TRUE", "درست", truth, nil},
				{"FALSE", "غلط", !truth, nil},
			}
			label := "FALSE"
			if truth {
				label = "TRUE"
			}
			answerKey = &AnswerKey{Kind: "CHOICE", CorrectLabels: []string{label}}
		case "SHORT_ANSWER":
			var accepted []string
			for _, p := range strings.Split(at("answer"), "|") {
				if p = strings.TrimSpace(p); p != "" {
					accepted = append(accepted, p)
				}
			}
			if len(accepted) == 0 {
				errs = append(errs, "برای پاسخ کوتاه، ستون «پاسخ» را پر کنید (چند پاسخ با | جدا شود).")
			}
			answerKey = &AnswerKey{Kind: "TEXT", AcceptedText: accepted}
		case "NUMERICAL":
			var accepted []float64
			for _, p := range regexp.MustCompile(`[|,،]`).Split(at("answer"), -1) {
				if v, ok := numFa(p); ok {
					accepted = append(accepted, v)
				}
			}
			if len(accepted) == 0 {
				errs = append(errs, "برای سؤال عددی، ستون «پاسخ» باید عدد باشد.")
			}
			tolerance := 0.0
			if v, ok := numFa(at("tolerance")); ok {
				tolerance = math.Max(0, v)
			}
			answerKey = &AnswerKey{Kind: "NUMERIC", AcceptedNums: accepted, Tolerance: tolerance}
		case "MATCHING":
			pairsRaw := at("pairs")
			if pairsRaw == "" {
				pairsRaw = at("answer")
			}
			var lefts []string
			pairMap := map[string]string{}
			for _, pair := range strings.Split(pairsRaw, ";") {
				parts := regexp.MustCompile(`=|→|->`).Split(strings.TrimSpace(pair), 2)
				if len(parts) == 2 {
					left, right := strings.TrimSpace(parts[0]), strings.TrimSpace(parts[1])
					if left != "" && right != "" {
						lefts = append(lefts, left)
						pairMap[left] = right
					}
				}
			}
			if len(lefts) < 2 {
				errs = append(errs, "برای جورکردن، ستون «جفت‌ها» را به شکل «چپ=راست;چپ۲=راست۲» پر کنید (حداقل دو جفت).")
			}
			keyed := map[string]string{}
			for oi, left := range lefts {
				if oi >= len(OptionLetters) {
					break
				}
				right := pairMap[left]
				options = append(options, ImportedOption{OptionLetters[oi], left, false, &right})
				keyed[OptionLetters[oi]] = right
			}
			answerKey = &AnswerKey{Kind: "MATCH", Pairs: keyed}
		case "ORDERING":
			var items []string
			for _, p := range strings.Split(at("order"), "|") {
				if p = strings.TrimSpace(p); p != "" {
					items = append(items, p)
				}
			}
			if len(items) < 2 {
				errs = append(errs, "برای مرتب‌سازی، ستون «ترتیب صحیح» را با | جدا کنید (حداقل دو مورد).")
			}
			var order []string
			for oi, body := range items {
				if oi >= len(OptionLetters) {
					break
				}
				options = append(options, ImportedOption{OptionLetters[oi], body, false, nil})
				order = append(order, OptionLetters[oi])
			}
			answerKey = &AnswerKey{Kind: "ORDER", Order: order}
		case "ESSAY":
			answerKey = &AnswerKey{Kind: "MANUAL"}
		case "DESCRIPTION":
			answerKey = nil
		}
		var question *ImportedQuestion
		if qType != "" && stem != "" && len(errs) == 0 {
			var tags, explanation, courseRef, groupRef, mediaRef *string
			if parts := splitTokens(at("tags")); len(parts) > 0 {
				v := strings.Join(parts, ", ")
				tags = &v
			}
			if v := at("explanation"); v != "" {
				explanation = &v
			}
			if v := at("course"); v != "" {
				courseRef = &v
			}
			if v := at("group"); v != "" {
				groupRef = &v
			}
			if v := at("media"); v != "" {
				mediaRef = &v
			}
			question = &ImportedQuestion{
				Type: qType, Stem: stem, Score: score, NegativeScore: negative,
				Difficulty: difficulty, TopicTags: tags, Explanation: explanation,
				CourseRef: courseRef, GroupRef: groupRef, MediaRef: mediaRef, Status: status, Options: options, AnswerKey: answerKey,
			}
		}
		row := ImportRowResult{Line: line, OK: len(errs) == 0 && question != nil, Errors: errs, Question: question}
		if qType != "" {
			row.Preview.Type = &qType
		}
		stemRunes := []rune(stem)
		if len(stemRunes) > 140 {
			stemRunes = stemRunes[:140]
		}
		row.Preview.Stem = string(stemRunes)
		row.Preview.Options = optionBodies
		if len(row.Preview.Options) > 6 {
			row.Preview.Options = row.Preview.Options[:6]
		}
		rows = append(rows, row)
	}
	return ImportParseResult{Sheet: table.sheet, Headers: headers, Total: len(rows), Rows: rows, HeaderErrors: headerErrors}
}

// ── Tabular parsing (CSV / XLSX first sheet) ──

type tabular struct {
	sheet   string
	headers []string
	rows    [][]string
}

func parseTabular(fileName string, buf []byte) (tabular, error) {
	lower := strings.ToLower(fileName)
	if strings.HasSuffix(lower, ".xlsx") || (len(buf) > 2 && buf[0] == 'P' && buf[1] == 'K') {
		return parseXLSX(buf)
	}
	// CSV (strip BOM)
	text := strings.TrimPrefix(string(buf), "\ufeff")
	r := csv.NewReader(strings.NewReader(text))
	r.FieldsPerRecord = -1
	r.LazyQuotes = true
	records, err := r.ReadAll()
	if err != nil {
		return tabular{}, err
	}
	// drop fully-empty rows
	var clean [][]string
	for _, rec := range records {
		empty := true
		for _, c := range rec {
			if strings.TrimSpace(c) != "" {
				empty = false
			}
		}
		if !empty {
			clean = append(clean, rec)
		}
	}
	if len(clean) == 0 {
		return tabular{}, nil
	}
	return tabular{sheet: "CSV", headers: clean[0], rows: clean[1:]}, nil
}

type xlsxSharedStrings struct {
	Items []struct {
		Texts []string `xml:"t"`
		Runs  []struct {
			Text string `xml:"t"`
		} `xml:"r"`
	} `xml:"si"`
}

type xlsxSheet struct {
	Rows []struct {
		Cells []struct {
			Ref    string `xml:"r,attr"`
			Type   string `xml:"t,attr"`
			Value  string `xml:"v"`
			Inline *struct {
				Texts []string `xml:"t"`
				Runs  []struct {
					Text string `xml:"t"`
				} `xml:"r"`
			} `xml:"is"`
		} `xml:"c"`
	} `xml:"sheetData>row"`
}

func colIndex(ref string) int {
	n := 0
	for _, r := range ref {
		if r >= 'A' && r <= 'Z' {
			n = n*26 + int(r-'A'+1)
		} else if r >= 'a' && r <= 'z' {
			n = n*26 + int(r-'a'+1)
		} else {
			break
		}
	}
	return n - 1
}

func parseXLSX(buf []byte) (tabular, error) {
	zr, err := zip.NewReader(bytes.NewReader(buf), int64(len(buf)))
	if err != nil {
		return tabular{}, err
	}
	files := map[string]*zip.File{}
	for _, f := range zr.File {
		files[f.Name] = f
	}
	read := func(name string) ([]byte, error) {
		f, ok := files[name]
		if !ok {
			return nil, fmt.Errorf("missing %s", name)
		}
		rc, err := f.Open()
		if err != nil {
			return nil, err
		}
		defer rc.Close()
		return io.ReadAll(rc)
	}
	var shared []string
	if data, err := read("xl/sharedStrings.xml"); err == nil {
		var ss xlsxSharedStrings
		if err := xml.Unmarshal(data, &ss); err == nil {
			for _, item := range ss.Items {
				var sb strings.Builder
				for _, t := range item.Texts {
					sb.WriteString(t)
				}
				for _, run := range item.Runs {
					sb.WriteString(run.Text)
				}
				shared = append(shared, sb.String())
			}
		}
	}
	var sheetNames []string
	for name := range files {
		if strings.HasPrefix(name, "xl/worksheets/sheet") && strings.HasSuffix(name, ".xml") {
			sheetNames = append(sheetNames, name)
		}
	}
	if len(sheetNames) == 0 {
		return tabular{}, fmt.Errorf("no worksheet")
	}
	// numeric sheet order
	for i := 0; i < len(sheetNames); i++ {
		for j := i + 1; j < len(sheetNames); j++ {
			if sheetNames[j] < sheetNames[i] {
				sheetNames[i], sheetNames[j] = sheetNames[j], sheetNames[i]
			}
		}
	}
	var records [][]string
	var headers []string
	for _, sheetName := range sheetNames {
		data, err := read(sheetName)
		if err != nil {
			continue
		}
		var sheet xlsxSheet
		if err := xml.Unmarshal(data, &sheet); err != nil {
			continue
		}
		var sheetRecords [][]string
		for _, row := range sheet.Rows {
			maxCol := -1
			values := map[int]string{}
			for _, cell := range row.Cells {
				ci := colIndex(cell.Ref)
				if ci < 0 {
					ci = len(values)
				}
				var v string
				switch cell.Type {
				case "s":
					if n, err := strconv.Atoi(strings.TrimSpace(cell.Value)); err == nil && n >= 0 && n < len(shared) {
						v = shared[n]
					}
				case "inlineStr":
					if cell.Inline != nil {
						var sb strings.Builder
						for _, t := range cell.Inline.Texts {
							sb.WriteString(t)
						}
						for _, run := range cell.Inline.Runs {
							sb.WriteString(run.Text)
						}
						v = sb.String()
					}
				case "b":
					if cell.Value == "1" {
						v = "TRUE"
					} else {
						v = "FALSE"
					}
				default:
					v = cell.Value
					// trim trailing .0 from numeric cells (Excel floats)
					if strings.HasSuffix(v, ".0") {
						if _, err := strconv.ParseFloat(v, 64); err == nil {
							v = strings.TrimSuffix(v, ".0")
						}
					}
				}
				values[ci] = v
				if ci > maxCol {
					maxCol = ci
				}
			}
			rec := make([]string, maxCol+1)
			for i := 0; i <= maxCol; i++ {
				rec[i] = values[i]
			}
			empty := true
			for _, c := range rec {
				if strings.TrimSpace(c) != "" {
					empty = false
				}
			}
			if !empty {
				sheetRecords = append(sheetRecords, rec)
			}
		}
		if len(sheetRecords) == 0 {
			continue
		}
		if headers == nil {
			headers = sheetRecords[0]
			records = append(records, sheetRecords[1:]...)
		} else {
			// later sheets: skip their header row, keep data (type from sheet if blank handled by row type col)
			records = append(records, sheetRecords[1:]...)
		}
	}
	if headers == nil {
		return tabular{}, nil
	}
	return tabular{sheet: "سوالات", headers: headers, rows: records}, nil
}

// WriteXLSX builds a minimal workbook with inline strings (template download).
func WriteXLSX(rows [][]string) ([]byte, error) {
	var sheet strings.Builder
	sheet.WriteString(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` + "\n")
	sheet.WriteString(`<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>`)
	for ri, row := range rows {
		fmt.Fprintf(&sheet, `<row r="%d">`, ri+1)
		for ci, cell := range row {
			ref := colLetters(ci) + strconv.Itoa(ri+1)
			fmt.Fprintf(&sheet, `<c r="%s" t="inlineStr"><is><t xml:space="preserve">%s</t></is></c>`, ref, xmlEscape(cell))
		}
		sheet.WriteString(`</row>`)
	}
	sheet.WriteString(`</sheetData></worksheet>`)

	parts := []struct{ name, body string }{
		{"[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`},
		{"_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`},
		{"xl/workbook.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="سوالات" sheetId="1" r:id="rId1"/></sheets></workbook>`},
		{"xl/_rels/workbook.xml.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`},
		{"xl/worksheets/sheet1.xml", sheet.String()},
	}
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for _, p := range parts {
		w, err := zw.Create(p.name)
		if err != nil {
			return nil, err
		}
		if _, err := w.Write([]byte(p.body)); err != nil {
			return nil, err
		}
	}
	if err := zw.Close(); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

func colLetters(ci int) string {
	s := ""
	ci++
	for ci > 0 {
		ci--
		s = string(rune('A'+ci%26)) + s
		ci /= 26
	}
	return s
}

type moodleQuiz struct {
	Questions []struct {
		Type string `xml:"type,attr"`
		Name struct {
			Text string `xml:"text"`
		} `xml:"name"`
		QuestionText struct {
			Text string `xml:"text"`
		} `xml:"questiontext"`
		Answers []struct {
			Fraction string `xml:"fraction,attr"`
			Text     string `xml:"text"`
		} `xml:"answer"`
	} `xml:"question"`
}

func stripTags(x string) string {
	return strings.TrimSpace(regexp.MustCompile(`<[^>]+>`).ReplaceAllString(x, " "))
}
func parseMoodleXML(buf []byte) (ImportParseResult, bool) {
	var q moodleQuiz
	if xml.Unmarshal(buf, &q) != nil || len(q.Questions) == 0 {
		return ImportParseResult{}, false
	}
	var rows []ImportRowResult
	for i, mq := range q.Questions {
		stem := stripTags(mq.QuestionText.Text)
		if stem == "" {
			stem = stripTags(mq.Name.Text)
		}
		if mq.Type == "category" || stem == "" {
			continue
		}
		typ := "ESSAY"
		var opts []ImportedOption
		var labels []string
		switch mq.Type {
		case "multichoice":
			typ = "MCQ_SINGLE"
			correct := 0
			for _, a := range mq.Answers {
				if a.Fraction != "0" && a.Fraction != "" {
					correct++
				}
			}
			if correct > 1 {
				typ = "MCQ_MULTI"
			}
			for oi, a := range mq.Answers {
				if oi >= 8 {
					break
				}
				isC := a.Fraction != "0" && a.Fraction != ""
				opts = append(opts, ImportedOption{OptionLetters[oi], stripTags(a.Text), isC, nil})
				if isC {
					labels = append(labels, OptionLetters[oi])
				}
			}
		case "truefalse":
			typ = "TRUE_FALSE"
			truth := false
			for _, a := range mq.Answers {
				if strings.EqualFold(stripTags(a.Text), "true") && a.Fraction != "0" {
					truth = true
				}
			}
			opts = []ImportedOption{{"TRUE", "درست", truth, nil}, {"FALSE", "غلط", !truth, nil}}
			if truth {
				labels = []string{"TRUE"}
			} else {
				labels = []string{"FALSE"}
			}
		case "shortanswer":
			typ = "SHORT_ANSWER"
		case "numerical":
			typ = "NUMERICAL"
		}
		var key *AnswerKey
		switch typ {
		case "MCQ_SINGLE", "MCQ_MULTI", "TRUE_FALSE":
			key = &AnswerKey{Kind: "CHOICE", CorrectLabels: labels}
		case "SHORT_ANSWER":
			var acc []string
			for _, a := range mq.Answers {
				acc = append(acc, stripTags(a.Text))
			}
			key = &AnswerKey{Kind: "TEXT", AcceptedText: acc}
		case "NUMERICAL":
			var nums []float64
			for _, a := range mq.Answers {
				if v, ok := numFa(stripTags(a.Text)); ok {
					nums = append(nums, v)
				}
			}
			key = &AnswerKey{Kind: "NUMERIC", AcceptedNums: nums}
		default:
			key = &AnswerKey{Kind: "MANUAL"}
		}
		question := &ImportedQuestion{Type: typ, Stem: stem, Score: 1, Status: "DRAFT", Options: opts, AnswerKey: key}
		row := ImportRowResult{Line: i + 2, OK: true, Question: question}
		row.Preview.Type = &typ
		row.Preview.Stem = stem
		rows = append(rows, row)
		if len(rows) >= MaxImportRows {
			break
		}
	}
	return ImportParseResult{Sheet: "Moodle XML", Total: len(rows), Rows: rows}, true
}
