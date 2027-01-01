// ═══ Moodle XML question import (parity cluster 6) ═══
//
// Port of lib/moodle-xml-import.ts into the same ImportedQuestion shape the
// tabular import produces, so preview/commit behave identically.
//
// Embedded files: upstream FINAL@0345388a ignores Moodle's <file> elements
// (base64 payloads next to <text>) and @@PLUGINFILE@@ references —
// moodle-xml-import.ts never reads a `file` node (textOf/cleanText only
// consume #text/text/#cdata, lines 33-67, and the question mapping reads
// questiontext/generalfeedback/answer text only, lines 141-156), and the
// <img> tag carrying the reference is stripped by cleanText. This port is
// equivalent by construction: the decode struct has no file field, and
// cleanMoodleText strips the img tag. Pinned by
// TestParseMoodleXMLEmbeddedFilesIgnored.
//
// Security: the file is untrusted professor input.
//   - hard size cap (MaxMoodleXMLBytes) and row cap (MaxImportRows);
//   - DOCTYPE/ENTITY declarations are rejected outright — no XXE, no
//     billion-laughs entity expansion (Go's decoder never fetches external
//     entities, and custom entities cannot be defined without a DOCTYPE);
//   - only UTF-8 / UTF-16-with-BOM encodings; anything else is an explicit
//     error instead of silent mojibake.
package onlineexam

import (
	"bytes"
	"encoding/xml"
	"fmt"
	"html"
	"math"
	"regexp"
	"strconv"
	"strings"
	"unicode/utf16"
	"unicode/utf8"
)

// MaxMoodleXMLBytes caps one Moodle XML upload (same 8MB as the import route).
const MaxMoodleXMLBytes = 8 * 1024 * 1024

var (
	moodleDoctypeRe  = regexp.MustCompile(`(?i)<!\s*(DOCTYPE|ENTITY)`)
	moodleQuizHeadRe = regexp.MustCompile(`(?is)^(?:<\?xml.{0,256}?\?>)?\s*<quiz[\s>]`)
	moodleEncodingRe = regexp.MustCompile(`(?i)<\?xml[^>]*encoding\s*=\s*["']([^"']+)["']`)
)

// IsMoodleXML mirrors isMoodleXml: .xml name + <quiz> root near the head.
func IsMoodleXML(fileName string, buf []byte) bool {
	if !strings.HasSuffix(strings.ToLower(fileName), ".xml") {
		return false
	}
	head := buf
	if len(head) > 8192 {
		head = head[:8192]
	}
	text, err := decodeMoodleXML(head, true)
	if err != nil {
		return false
	}
	return moodleQuizHeadRe.MatchString(strings.TrimSpace(strings.TrimPrefix(text, "\ufeff")))
}

// decodeMoodleXML decodes UTF-8 / UTF-16-BOM buffers. In head mode a
// truncated multi-byte tail is tolerated (detection only).
func decodeMoodleXML(buf []byte, head bool) (string, error) {
	if len(buf) >= 2 && buf[0] == 0xFF && buf[1] == 0xFE {
		return decodeUTF16(buf[2:], false), nil
	}
	if len(buf) >= 2 && buf[0] == 0xFE && buf[1] == 0xFF {
		return decodeUTF16(buf[2:], true), nil
	}
	body := bytes.TrimPrefix(buf, []byte{0xEF, 0xBB, 0xBF})
	decl := ""
	if m := moodleEncodingRe.FindSubmatch(body[:min(len(body), 256)]); m != nil {
		decl = strings.ToLower(string(m[1]))
	}
	if decl != "" && !regexp.MustCompile(`^utf-?8$`).MatchString(decl) && !regexp.MustCompile(`utf-?16`).MatchString(decl) {
		return "", fmt.Errorf("رمزگذاری فایل XML مودل UTF-8 نیست؛ لطفاً فایل را با رمزگذاری UTF-8 ذخیره و دوباره وارد کنید.")
	}
	text := string(body)
	if !head && !utf8.ValidString(text) {
		return "", fmt.Errorf("رمزگذاری فایل XML مودل UTF-8 نیست؛ لطفاً فایل را با رمزگذاری UTF-8 ذخیره و دوباره وارد کنید.")
	}
	return text, nil
}

func decodeUTF16(buf []byte, bigEndian bool) string {
	u16 := make([]uint16, 0, len(buf)/2)
	for i := 0; i+1 < len(buf); i += 2 {
		if bigEndian {
			u16 = append(u16, uint16(buf[i])<<8|uint16(buf[i+1]))
		} else {
			u16 = append(u16, uint16(buf[i])|uint16(buf[i+1])<<8)
		}
	}
	return string(utf16.Decode(u16))
}

type moodleText struct {
	Inner string `xml:",innerxml"`
}

type moodleAnswer struct {
	Fraction  string     `xml:"fraction,attr"`
	Text      moodleText `xml:"text"`
	Tolerance string     `xml:"tolerance"`
}

type moodleSubQuestion struct {
	Text   moodleText `xml:"text"`
	Answer struct {
		Text moodleText `xml:"text"`
	} `xml:"answer"`
}

type moodleQuestion struct {
	Type            string              `xml:"type,attr"`
	QuestionText    moodleText          `xml:"questiontext>text"`
	GeneralFeedback moodleText          `xml:"generalfeedback>text"`
	DefaultGrade    string              `xml:"defaultgrade"`
	Single          string              `xml:"single"`
	ShuffleAnswers  string              `xml:"shuffleanswers"`
	Answers         []moodleAnswer      `xml:"answer"`
	SubQuestions    []moodleSubQuestion `xml:"subquestion"`
}

type moodleQuizDoc struct {
	XMLName   xml.Name         `xml:"quiz"`
	Questions []moodleQuestion `xml:"question"`
}

var (
	moodleBrRe    = regexp.MustCompile(`(?i)<br\s*/?>`)
	moodleBlockRe = regexp.MustCompile(`(?i)</(p|div|li)>`)
	moodleTagRe   = regexp.MustCompile(`<[^>]+>`)
	moodleSpaceRe = regexp.MustCompile(`[ \t]+`)
	moodleNLRe    = regexp.MustCompile(`\n{3,}`)
)

// cleanMoodleText strips Moodle's light HTML. Entities are decoded before
// tag stripping so an escaped &lt;script&gt; cannot slip past as markup;
// only standard entities exist here (DOCTYPE was rejected).
func cleanMoodleText(inner string) string {
	s := inner
	// CDATA sections arrive raw in innerxml.
	s = strings.ReplaceAll(s, "<![CDATA[", "")
	s = strings.ReplaceAll(s, "]]>", "")
	s = html.UnescapeString(s)
	s = moodleBrRe.ReplaceAllString(s, "\n")
	s = moodleBlockRe.ReplaceAllString(s, "\n")
	s = moodleTagRe.ReplaceAllString(s, "")
	s = moodleSpaceRe.ReplaceAllString(s, " ")
	s = moodleNLRe.ReplaceAllString(s, "\n\n")
	lines := strings.Split(s, "\n")
	for i := range lines {
		lines[i] = strings.TrimSpace(lines[i])
	}
	return strings.TrimSpace(strings.Join(lines, "\n"))
}

func moodleNum(raw string, fallback float64) float64 {
	n, err := strconv.ParseFloat(strings.ReplaceAll(strings.TrimSpace(raw), ",", "."), 64)
	if err != nil || math.IsNaN(n) || math.IsInf(n, 0) {
		return fallback
	}
	return n
}

func moodleFraction(a moodleAnswer) float64 { return moodleNum(a.Fraction, 0) }

// negativeFromFractions: worst (most negative) fraction × score, 2dp.
func negativeFromFractions(answers []moodleAnswer, score float64) float64 {
	worst := 0.0
	for _, a := range answers {
		if f := moodleFraction(a); f < worst {
			worst = f
		}
	}
	if worst >= 0 {
		return 0
	}
	// Moodle fractions are percents (100 = full mark, -25 = −25%); some
	// builders emit ratios instead (1 / -0.25). Normalise both to a ratio so
	// the negative score can never exceed the question score.
	ratio := math.Abs(worst)
	if ratio > 1 {
		ratio /= 100
	}
	return math.Round(ratio*score*100) / 100
}

// ParseMoodleXMLImport parses a Moodle quiz export. Header errors mean the
// file itself is unusable; row errors keep the preview/commit contract
// (any bad row blocks the whole commit).
func ParseMoodleXMLImport(buf []byte) ImportParseResult {
	fail := func(msg string) ImportParseResult {
		return ImportParseResult{Sheet: "Moodle XML", Rows: []ImportRowResult{}, HeaderErrors: []string{msg}}
	}
	if len(buf) == 0 {
		return fail("فایل خالی است.")
	}
	if len(buf) > MaxMoodleXMLBytes {
		return fail("حجم فایل بیش از ۸ مگابایت است.")
	}
	text, err := decodeMoodleXML(buf, false)
	if err != nil {
		return fail(err.Error())
	}
	if moodleDoctypeRe.MatchString(text) {
		return fail("فایل XML مودل حاوی تعریف موجودیت (DOCTYPE/ENTITY) است و برای امنیت پذیرفته نمی‌شود.")
	}
	var doc moodleQuizDoc
	dec := xml.NewDecoder(strings.NewReader(text))
	dec.Strict = true
	if err := dec.Decode(&doc); err != nil {
		if !strings.Contains(text, "<quiz") {
			return fail("ریشهٔ <quiz> در فایل XML مودل پیدا نشد.")
		}
		return fail("فایل XML مودل خوانده نشد؛ ساختار نامعتبر است.")
	}
	if len(doc.Questions) == 0 {
		return fail("هیچ سؤالی در فایل XML مودل پیدا نشد.")
	}

	rows := []ImportRowResult{}
	for i, q := range doc.Questions {
		line := i + 2 // reference: 1-based question index + header row
		moodleType := strings.ToLower(strings.TrimSpace(q.Type))
		if moodleType == "" || moodleType == "category" {
			continue
		}
		if len(rows) >= MaxImportRows {
			return ImportParseResult{
				Sheet: "Moodle XML", Total: len(rows) + 1, Rows: rows,
				HeaderErrors: []string{fmt.Sprintf("حداکثر %d سؤال در هر فایل مجاز است.", MaxImportRows)},
			}
		}
		stem := cleanMoodleText(q.QuestionText.Inner)
		explanation := cleanMoodleText(q.GeneralFeedback.Inner)
		score := math.Max(0, moodleNum(q.DefaultGrade, 1))
		var errs []string
		if stem == "" {
			errs = append(errs, "صورت سؤال خالی است.")
		}

		var qType string
		var options []ImportedOption
		var answerKey *AnswerKey
		negative := 0.0
		partial := "PROPORTIONAL"

		switch moodleType {
		case "multichoice":
			qType = "MCQ_SINGLE"
			if strings.EqualFold(strings.TrimSpace(q.Single), "false") {
				qType = "MCQ_MULTI"
			}
			negative = negativeFromFractions(q.Answers, score)
			shuffle := !inList([]string{"false", "0", "no"},
				strings.ToLower(strings.TrimSpace(q.ShuffleAnswers)))
			if qType == "MCQ_MULTI" && !shuffle {
				partial = "ALL_OR_NOTHING"
			}
			var bodies []string
			var correctIdx []int
			for ai, a := range q.Answers {
				bodies = append(bodies, cleanMoodleText(a.Text.Inner))
				if moodleFraction(a) > 0 {
					correctIdx = append(correctIdx, ai)
				}
			}
			if len(bodies) < 2 {
				errs = append(errs, "حداقل دو گزینه لازم است.")
			}
			if len(bodies) > len(OptionLetters) {
				errs = append(errs, fmt.Sprintf("تعداد گزینه‌ها (%d) بیش از حداکثر %d گزینه مجاز است.", len(bodies), len(OptionLetters)))
			}
			if len(correctIdx) == 0 {
				errs = append(errs, "هیچ گزینهٔ درستی (fraction > 0) یافت نشد.")
			}
			if qType == "MCQ_SINGLE" && len(correctIdx) > 1 {
				errs = append(errs, "سؤال تک‌پاسخ فقط یک کلید دارد.")
			}
			var labels []string
			for _, ci := range correctIdx {
				if ci < len(OptionLetters) {
					labels = append(labels, OptionLetters[ci])
				}
			}
			for oi, body := range bodies {
				if oi >= len(OptionLetters) {
					break
				}
				options = append(options, ImportedOption{
					Label: OptionLetters[oi], Body: body,
					IsCorrect: inList(labels, OptionLetters[oi]),
				})
			}
			answerKey = &AnswerKey{Kind: "CHOICE", CorrectLabels: labels}

		case "truefalse":
			qType = "TRUE_FALSE"
			negative = negativeFromFractions(q.Answers, score)
			raw := ""
			for _, a := range q.Answers {
				if moodleFraction(a) > 0 {
					raw = strings.ToLower(cleanMoodleText(a.Text.Inner))
					break
				}
			}
			if raw != "true" && raw != "false" {
				errs = append(errs, "پاسخ درست/غلط نامعتبر است.")
			}
			options = []ImportedOption{
				{Label: "TRUE", Body: "درست", IsCorrect: raw == "true"},
				{Label: "FALSE", Body: "غلط", IsCorrect: raw == "false"},
			}
			label := "TRUE"
			if raw == "false" {
				label = "FALSE"
			}
			answerKey = &AnswerKey{Kind: "CHOICE", CorrectLabels: []string{label}}

		case "shortanswer":
			qType = "SHORT_ANSWER"
			var accepted []string
			for _, a := range q.Answers {
				if moodleFraction(a) > 0 {
					if v := cleanMoodleText(a.Text.Inner); v != "" {
						accepted = append(accepted, v)
					}
				}
			}
			if len(accepted) == 0 {
				errs = append(errs, "هیچ پاسخ پذیرفته‌شده‌ای یافت نشد.")
			}
			answerKey = &AnswerKey{Kind: "TEXT", AcceptedText: accepted}

		case "numerical":
			qType = "NUMERICAL"
			var accepted []float64
			tolerance := math.Inf(1)
			for _, a := range q.Answers {
				if moodleFraction(a) <= 0 {
					continue
				}
				if v, err := strconv.ParseFloat(strings.ReplaceAll(cleanMoodleText(a.Text.Inner), ",", "."), 64); err == nil && !math.IsNaN(v) && !math.IsInf(v, 0) {
					accepted = append(accepted, v)
				}
				// Strictest tolerance wins when several answers carry one.
				if t := math.Max(0, moodleNum(a.Tolerance, 0)); t < tolerance {
					tolerance = t
				}
			}
			if len(accepted) == 0 {
				errs = append(errs, "پاسخ عددی نامعتبر است.")
			}
			if math.IsInf(tolerance, 1) {
				tolerance = 0
			}
			answerKey = &AnswerKey{Kind: "NUMERIC", AcceptedNums: accepted, Tolerance: tolerance}

		case "matching":
			qType = "MATCHING"
			pairs := map[string]string{}
			for si, sub := range q.SubQuestions {
				if si >= len(OptionLetters) {
					break
				}
				left := cleanMoodleText(sub.Text.Inner)
				right := cleanMoodleText(sub.Answer.Text.Inner)
				label := OptionLetters[si]
				var matchKey *string
				if right != "" {
					matchKey = &right
				}
				options = append(options, ImportedOption{Label: label, Body: left, MatchKey: matchKey})
				if left != "" && right != "" {
					pairs[label] = right
				}
			}
			if len(q.SubQuestions) > len(OptionLetters) {
				errs = append(errs, fmt.Sprintf("تعداد جفت‌های جورکردن (%d) بیش از حداکثر %d مجاز است.", len(q.SubQuestions), len(OptionLetters)))
			}
			if len(pairs) < 2 {
				errs = append(errs, "برای جورکردن حداقل دو جفت لازم است.")
			}
			answerKey = &AnswerKey{Kind: "MATCH", Pairs: pairs}

		case "essay":
			qType = "ESSAY"
			answerKey = &AnswerKey{Kind: "MANUAL"}

		case "description":
			qType = "DESCRIPTION"
			answerKey = nil

		default:
			errs = append(errs, fmt.Sprintf("نوع مودل «%s» در واردسازی انبوه آفاق پشتیبانی نمی‌شود.", moodleType))
		}

		var question *ImportedQuestion
		if qType != "" && stem != "" && len(errs) == 0 {
			var explanationPtr *string
			if explanation != "" {
				explanationPtr = &explanation
			}
			question = &ImportedQuestion{
				Type: qType, Stem: stem, Score: score, NegativeScore: negative,
				Explanation: explanationPtr, Status: "DRAFT",
				PartialCreditMode: partial, Options: options, AnswerKey: answerKey,
			}
		}
		row := ImportRowResult{Line: line, OK: len(errs) == 0 && question != nil, Errors: errs, Question: question}
		if qType != "" {
			row.Preview.Type = &qType
		}
		row.Preview.Stem = truncateRunes(stem, 140)
		for _, o := range options {
			if len(row.Preview.Options) >= 6 {
				break
			}
			row.Preview.Options = append(row.Preview.Options, o.Body)
		}
		rows = append(rows, row)
	}
	return ImportParseResult{Sheet: "Moodle XML", Total: len(rows), Rows: rows}
}
