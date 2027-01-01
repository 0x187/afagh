// ═══ Exam builder pure logic (port of online-exam-builder.ts,
// question-bank-core.ts, online-exam-copy-core.ts) ═══
package onlineexam

import (
	"encoding/json"
	"fmt"
	"math"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"backend-go/internal/jalali"
)

// ── Jalali datetime (Tehran UTC+03:30) ──

var jalaliDTRe = regexp.MustCompile(`^(\d{4})/(\d{1,2})/(\d{1,2})(?:[ T](\d{1,2}):(\d{2}))?$`)

func ParseJalaliDateTime(input string) *time.Time {
	if strings.TrimSpace(input) == "" {
		return nil
	}
	var b strings.Builder
	for _, r := range input {
		if d, ok := digitValue(r); ok {
			b.WriteRune(d)
			continue
		}
		if r == '.' || r == '\\' || r == '-' {
			b.WriteRune('/')
			continue
		}
		b.WriteRune(r)
	}
	s := strings.TrimSpace(spaceRe.ReplaceAllString(b.String(), " "))
	m := jalaliDTRe.FindStringSubmatch(s)
	if m == nil {
		return nil
	}
	jy, _ := strconv.Atoi(m[1])
	jm, _ := strconv.Atoi(m[2])
	jd, _ := strconv.Atoi(m[3])
	hh, mm := 0, 0
	if m[4] != "" {
		hh, _ = strconv.Atoi(m[4])
		mm, _ = strconv.Atoi(m[5])
	}
	if jy < 1300 || jy > 1500 || jm < 1 || jm > 12 || jd < 1 || jd > 31 || hh > 23 || mm > 59 {
		return nil
	}
	g := jalali.ToGregorian(jy, jm, jd)
	t := time.Date(g.Y, time.Month(g.M), g.D, hh-3, mm-30, 0, 0, time.UTC)
	return &t
}

func FormatJalaliInput(t *time.Time) string {
	if t == nil {
		return ""
	}
	tehran := t.UTC().Add(3*time.Hour + 30*time.Minute)
	j := jalali.ToJalali(tehran.Year(), int(tehran.Month()), tehran.Day())
	return fmt.Sprintf("%d/%02d/%02d %02d:%02d", j.Y, j.M, j.D, tehran.Hour(), tehran.Minute())
}

// ── Settings validation ──

type ExamSettingsInput struct {
	Title                   string          `json:"title"`
	ExamType                string          `json:"examType"`
	DeliveryMode            string          `json:"deliveryMode"`
	StructureMode           string          `json:"structureMode"`
	GradingMode             string          `json:"gradingMode"`
	QuestionBehaviour       string          `json:"questionBehaviour"`
	GradingMethod           string          `json:"gradingMethod"`
	StartAtText             string          `json:"startAtText"`
	EndAtText               string          `json:"endAtText"`
	DurationMinutes         float64         `json:"durationMinutes"`
	GraceSeconds            float64         `json:"graceSeconds"`
	AttemptsAllowed         float64         `json:"attemptsAllowed"`
	PassScore               *float64        `json:"passScore"`
	ShuffleQuestions        bool            `json:"shuffleQuestions"`
	ShuffleOptions          bool            `json:"shuffleOptions"`
	QuestionsPerPage        float64         `json:"questionsPerPage"`
	AllowBackwardNav        bool            `json:"allowBackwardNav"`
	AllowReviewBeforeSubmit bool            `json:"allowReviewBeforeSubmit"`
	LockdownLevel           string          `json:"lockdownLevel"`
	WebcamRequired          bool            `json:"webcamRequired"`
	WebcamIntervalSeconds   *int            `json:"webcamIntervalSeconds"`
	ResultPolicy            string          `json:"resultPolicy"`
	ReviewPolicy            string          `json:"reviewPolicy"`
	Description             string          `json:"description"`
	GradeComponent          string          `json:"gradeComponent"`
	GradeSyncMode           string          `json:"gradeSyncMode"`
	RequireEduApproval      bool            `json:"requireEduApproval"`
	ReviewMatrix            json.RawMessage `json:"reviewMatrix"`
	LevelCuts               json.RawMessage `json:"levelCuts"`
}

type ExamSettingsResult struct {
	OK        bool
	Errors    []string
	StartAt   *time.Time
	EndAt     *time.Time
	LevelCuts []LevelCut
}

func ValidateExamSettings(in ExamSettingsInput) ExamSettingsResult {
	var errs []string
	title := strings.TrimSpace(in.Title)
	if utf8.RuneCountInString(title) < 3 {
		errs = append(errs, "عنوان آزمون باید حداقل ۳ نویسه باشد.")
	}
	if utf8.RuneCountInString(title) > 200 {
		errs = append(errs, "عنوان آزمون بیش از ۲۰۰ نویسه است.")
	}
	if math.IsNaN(in.DurationMinutes) || in.DurationMinutes < 1 || in.DurationMinutes > 600 {
		errs = append(errs, "مدت آزمون باید بین ۱ تا ۶۰۰ دقیقه باشد.")
	}
	if math.IsNaN(in.GraceSeconds) || in.GraceSeconds < 0 || in.GraceSeconds > 600 {
		errs = append(errs, "مهلت تحمل شبکه باید بین ۰ تا ۶۰۰ ثانیه باشد.")
	}
	if math.IsNaN(in.AttemptsAllowed) || in.AttemptsAllowed < 1 || in.AttemptsAllowed > 20 {
		errs = append(errs, "تعداد تلاش باید بین ۱ تا ۲۰ باشد.")
	}
	if math.IsNaN(in.QuestionsPerPage) || in.QuestionsPerPage < 1 || in.QuestionsPerPage > 50 {
		errs = append(errs, "تعداد سؤال در هر صفحه باید بین ۱ تا ۵۰ باشد.")
	}
	if in.PassScore != nil && (*in.PassScore < 0 || *in.PassScore > 20) {
		errs = append(errs, "نمرهٔ قبولی باید بین ۰ تا ۲۰ باشد.")
	}
	startAt := ParseJalaliDateTime(in.StartAtText)
	endAt := ParseJalaliDateTime(in.EndAtText)
	if strings.TrimSpace(in.StartAtText) != "" && startAt == nil {
		errs = append(errs, "زمان شروع نامعتبر است (نمونه: 1405/10/20 09:00).")
	}
	if strings.TrimSpace(in.EndAtText) != "" && endAt == nil {
		errs = append(errs, "زمان پایان نامعتبر است (نمونه: 1405/10/20 11:00).")
	}
	if startAt != nil && endAt != nil {
		if !startAt.Before(*endAt) {
			errs = append(errs, "زمان پایان باید بعد از شروع باشد.")
		}
		if in.DurationMinutes > endAt.Sub(*startAt).Minutes() {
			errs = append(errs, "مدت آزمون از پنجرهٔ زمانی بزرگ‌تر است.")
		}
	}
	if in.DeliveryMode == "SCHEDULED" && (startAt == nil || endAt == nil) {
		errs = append(errs, "برای آزمون هم‌زمان، شروع و پایان الزامی است.")
	}
	if in.LockdownLevel == "STRICT" && !in.WebcamRequired {
		errs = append(errs, "در حالت نظارت سخت، وب‌کم باید فعال باشد.")
	}
	if len(in.ReviewMatrix) > 0 && string(in.ReviewMatrix) != "null" {
		var matrix map[string][]string
		if err := json.Unmarshal(in.ReviewMatrix, &matrix); err == nil {
			items := []string{"MARKS", "CORRECTNESS", "CORRECT_ANSWER", "OWN_ANSWER", "FEEDBACK", "GENERAL_FEEDBACK", "OVERALL_FEEDBACK"}
			for _, phase := range []string{"during", "immediate", "open", "closed"} {
				for _, item := range matrix[phase] {
					if !inList(items, item) {
						errs = append(errs, fmt.Sprintf("قلم بازخورد نامعتبر در مرحلهٔ %s.", phase))
						break
					}
				}
			}
		}
	}
	cuts, invalid := ParseLevelCuts(in.LevelCuts)
	if invalid > 0 {
		errs = append(errs, "برش تعیین سطح نامعتبر است (برچسب ۱ تا ۲۴ نویسه و درصد ۰ تا ۱۰۰).")
	}
	return ExamSettingsResult{OK: len(errs) == 0, Errors: errs, StartAt: startAt, EndAt: endAt, LevelCuts: cuts}
}

// ── Snapshot ──

type BankItemLike struct {
	ID                int64
	Type              string
	Stem              string
	StemFormat        string
	AnswerKeyJSON     json.RawMessage
	Explanation       *string
	PartialCreditMode string
	NegativeScore     float64
	MediaJSON         json.RawMessage
}

type BankOptionLike struct {
	Label     string
	Body      string
	IsCorrect bool
	MatchKey  *string
}

func BuildQuestionSnapshot(item BankItemLike, options []BankOptionLike) QuestionSnapshot {
	opts := make([]QuestionOption, 0, len(options))
	for _, o := range options {
		opts = append(opts, QuestionOption{Label: o.Label, Body: o.Body, IsCorrect: o.IsCorrect, MatchKey: o.MatchKey})
	}
	var key *AnswerKey
	if len(item.AnswerKeyJSON) > 0 && string(item.AnswerKeyJSON) != "null" {
		var k AnswerKey
		if err := json.Unmarshal(item.AnswerKeyJSON, &k); err == nil {
			key = &k
		}
	}
	stemFormat := item.StemFormat
	if stemFormat == "" {
		stemFormat = "MARKDOWN"
	}
	pcm := item.PartialCreditMode
	if pcm == "" {
		pcm = "PROPORTIONAL"
	}
	// Lock only valid archive media keys into the snapshot (no external URLs).
	var media json.RawMessage
	if items := NormalizeQuestionMedia(item.MediaJSON, nil); len(items) > 0 {
		media, _ = json.Marshal(items)
	}
	return QuestionSnapshot{
		Type: item.Type, Stem: item.Stem, StemFormat: stemFormat, Options: opts,
		AnswerKey: key, Explanation: item.Explanation, PartialCreditMode: pcm,
		NegativeScore: item.NegativeScore, Media: media,
	}
}

// ── Pool ──

type PoolCandidate struct {
	ID         int64
	Type       string
	Difficulty *int
	TopicTags  *string
	CourseID   *int64
}

type PoolRuleInput struct {
	TagFilter     *string
	TypeFilter    *string
	DifficultyMin *int
	DifficultyMax *int
	DrawCount     int
}

func tagsOf(s *string) []string {
	if s == nil {
		return nil
	}
	parts := strings.FieldsFunc(*s, func(r rune) bool { return r == ',' || r == '،' })
	var out []string
	for _, p := range parts {
		if t := strings.ToLower(strings.TrimSpace(p)); t != "" {
			out = append(out, t)
		}
	}
	return out
}

func PoolEligible(candidates []PoolCandidate, rule PoolRuleInput, exclude map[int64]bool) []PoolCandidate {
	tags := tagsOf(rule.TagFilter)
	var types []string
	if rule.TypeFilter != nil {
		for _, t := range strings.Split(*rule.TypeFilter, ",") {
			if t = strings.TrimSpace(t); t != "" {
				types = append(types, t)
			}
		}
	}
	var out []PoolCandidate
	for _, c := range candidates {
		if exclude[c.ID] {
			continue
		}
		if len(types) > 0 && !inList(types, c.Type) {
			continue
		}
		if len(tags) > 0 {
			ct := tagsOf(c.TopicTags)
			hit := false
			for _, t := range tags {
				if inList(ct, t) {
					hit = true
				}
			}
			if !hit {
				continue
			}
		}
		diff := 0
		if c.Difficulty != nil {
			diff = *c.Difficulty
		}
		if rule.DifficultyMin != nil && diff < *rule.DifficultyMin {
			continue
		}
		if rule.DifficultyMax != nil && diff > *rule.DifficultyMax {
			continue
		}
		out = append(out, c)
	}
	return out
}

func PickPoolCandidates(candidates []PoolCandidate, rule PoolRuleInput, seed string, exclude map[int64]bool) []PoolCandidate {
	eligible := PoolEligible(candidates, rule, exclude)
	shuffled := ShuffleWithSeed(eligible, seed)
	n := rule.DrawCount
	if n > len(shuffled) {
		n = len(shuffled)
	}
	if n < 0 {
		n = 0
	}
	return shuffled[:n]
}

func PublishReadiness(questionsCount int, totalScore float64, startAt, endAt *time.Time, durationMinutes int) []string {
	var errs []string
	if questionsCount == 0 {
		errs = append(errs, "هیچ سؤالی انتخاب نشده است.")
	}
	if totalScore <= 0 && questionsCount > 0 {
		errs = append(errs, "مجموع بارم سؤال‌ها باید بیشتر از صفر باشد.")
	}
	if startAt != nil && endAt != nil {
		if !startAt.Before(*endAt) {
			errs = append(errs, "پنجرهٔ زمانی نامعتبر است.")
		}
		if float64(durationMinutes) > endAt.Sub(*startAt).Minutes() {
			errs = append(errs, "مدت آزمون از پنجرهٔ زمانی بزرگ‌تر است.")
		}
	}
	return errs
}

// ── Bank question normalization (question-bank-core.ts) ──

var BankLetters = []string{"A", "B", "C", "D", "E", "F", "G", "H"}
var BankTypes = []string{"MCQ_SINGLE", "MCQ_MULTI", "TRUE_FALSE", "SHORT_ANSWER", "NUMERICAL", "MATCHING", "ORDERING", "ESSAY", "DESCRIPTION"}

type BankOptionInput struct {
	Body      string  `json:"body"`
	IsCorrect bool    `json:"isCorrect"`
	MatchKey  *string `json:"matchKey"`
}

type BankQuestionInput struct {
	ID            *int64            `json:"id"`
	CourseID      *int64            `json:"courseId"`
	BankID        *int64            `json:"bankId"`
	Type          string            `json:"type"`
	Stem          string            `json:"stem"`
	Score         float64           `json:"score"`
	NegativeScore float64           `json:"negativeScore"`
	Difficulty    *float64          `json:"difficulty"`
	TopicTags     *string           `json:"topicTags"`
	Explanation   *string           `json:"explanation"`
	Status        string            `json:"status"`
	Options       []BankOptionInput `json:"options"`
	AnswerKey     *AnswerKey        `json:"answerKey"`
	// MediaJSON absent (nil) = keep existing images on update; [] = clear.
	MediaJSON json.RawMessage `json:"mediaJson"`
}

type NormalizedBankQuestion struct {
	Type    string
	Options []struct {
		Label     string
		Body      string
		IsCorrect bool
		MatchKey  *string
	}
	Key *AnswerKey
}

func NormalizeBankQuestion(in BankQuestionInput) (*NormalizedBankQuestion, string) {
	if !inList(BankTypes, in.Type) {
		return nil, "نوع سؤال پشتیبانی نمی‌شود."
	}
	stem := strings.TrimSpace(in.Stem)
	if utf8.RuneCountInString(stem) < 3 {
		return nil, "صورت سؤال باید حداقل ۳ نویسه باشد."
	}
	if utf8.RuneCountInString(stem) > 5000 {
		return nil, "صورت سؤال بیش از ۵۰۰۰ نویسه است."
	}
	if math.IsNaN(in.Score) || in.Score < 0 || in.Score > 1000 {
		return nil, "بارم نامعتبر است."
	}
	type rawOpt struct {
		body      string
		isCorrect bool
		matchKey  *string
	}
	var raw []rawOpt
	for _, o := range in.Options {
		body := strings.TrimSpace(o.Body)
		if body == "" {
			continue
		}
		var mk *string
		if o.MatchKey != nil && strings.TrimSpace(*o.MatchKey) != "" {
			v := strings.TrimSpace(*o.MatchKey)
			mk = &v
		}
		raw = append(raw, rawOpt{body, o.IsCorrect, mk})
	}
	if len(raw) > 8 {
		return nil, "حداکثر ۸ گزینه مجاز است."
	}
	out := &NormalizedBankQuestion{Type: in.Type}
	addOpt := func(label, body string, isCorrect bool, matchKey *string) {
		out.Options = append(out.Options, struct {
			Label     string
			Body      string
			IsCorrect bool
			MatchKey  *string
		}{label, body, isCorrect, matchKey})
	}
	switch in.Type {
	case "MCQ_SINGLE", "MCQ_MULTI":
		if len(raw) < 2 {
			return nil, "حداقل دو گزینه لازم است."
		}
		correct := 0
		for _, o := range raw {
			if o.isCorrect {
				correct++
			}
		}
		if correct == 0 {
			return nil, "حداقل یک گزینه باید درست باشد."
		}
		if in.Type == "MCQ_SINGLE" && correct != 1 {
			return nil, "سؤال تکپاسخ فقط یک گزینهٔ درست دارد."
		}
		var labels []string
		for i, o := range raw {
			addOpt(BankLetters[i], o.body, o.isCorrect, nil)
			if o.isCorrect {
				labels = append(labels, BankLetters[i])
			}
		}
		out.Key = &AnswerKey{Kind: "CHOICE", CorrectLabels: labels}
	case "TRUE_FALSE":
		truth := in.AnswerKey != nil && in.AnswerKey.Kind == "CHOICE" && inList(in.AnswerKey.CorrectLabels, "TRUE")
		addOpt("TRUE", "درست", truth, nil)
		addOpt("FALSE", "غلط", !truth, nil)
		label := "FALSE"
		if truth {
			label = "TRUE"
		}
		out.Key = &AnswerKey{Kind: "CHOICE", CorrectLabels: []string{label}}
	case "SHORT_ANSWER":
		var accepted []string
		if in.AnswerKey != nil && in.AnswerKey.Kind == "TEXT" {
			for _, a := range in.AnswerKey.AcceptedText {
				if strings.TrimSpace(a) != "" {
					accepted = append(accepted, strings.TrimSpace(a))
				}
			}
		}
		if len(accepted) == 0 {
			return nil, "حداقل یک پاسخ قابلقبول وارد کنید."
		}
		out.Key = &AnswerKey{Kind: "TEXT", AcceptedText: accepted}
	case "NUMERICAL":
		var accepted []float64
		tolerance := 0.0
		if in.AnswerKey != nil && in.AnswerKey.Kind == "NUMERIC" {
			for _, n := range in.AnswerKey.AcceptedNums {
				if !math.IsNaN(n) && !math.IsInf(n, 0) {
					accepted = append(accepted, n)
				}
			}
			tolerance = math.Max(0, in.AnswerKey.Tolerance)
		}
		if len(accepted) == 0 {
			return nil, "حداقل یک مقدار عددی درست وارد کنید."
		}
		out.Key = &AnswerKey{Kind: "NUMERIC", AcceptedNums: accepted, Tolerance: tolerance}
	case "MATCHING":
		if len(raw) < 2 {
			return nil, "حداقل دو جفت لازم است."
		}
		pairs := map[string]string{}
		for i, o := range raw {
			if o.matchKey == nil {
				return nil, "برای هر مورد، پاسخ متناظر را وارد کنید."
			}
			addOpt(BankLetters[i], o.body, false, o.matchKey)
			pairs[BankLetters[i]] = *o.matchKey
		}
		out.Key = &AnswerKey{Kind: "MATCH", Pairs: pairs}
	case "ORDERING":
		if len(raw) < 2 {
			return nil, "حداقل دو مورد برای مرتبسازی لازم است."
		}
		var order []string
		for i, o := range raw {
			addOpt(BankLetters[i], o.body, false, nil)
			order = append(order, BankLetters[i])
		}
		out.Key = &AnswerKey{Kind: "ORDER", Order: order}
	case "ESSAY":
		out.Key = &AnswerKey{Kind: "MANUAL"}
	default: // DESCRIPTION
		out.Key = nil
	}
	return out, ""
}

// ── Copy/link target rules ──

func CopyTargetError(sourceOfferingID, sourceTermID int64, sourceUni *int64,
	targetOfferingID, targetTermID int64, targetUni *int64, targetActive int) string {
	if targetOfferingID <= 0 {
		return "ارائهٔ مقصد پیدا نشد."
	}
	if targetOfferingID == sourceOfferingID {
		return "مقصدِ کپی همان ارائهٔ مبدأ است؛ گروهِ دیگری را انتخاب کنید."
	}
	if targetActive != 1 {
		return "ارائهٔ مقصد غیرفعال است."
	}
	if targetTermID != sourceTermID {
		return "کپی فقط به ارائه‌های همان ترم مجاز است."
	}
	if (sourceUni == nil) != (targetUni == nil) || (sourceUni != nil && targetUni != nil && *sourceUni != *targetUni) {
		return "ارائهٔ مقصد به دانشگاه دیگری تعلق دارد."
	}
	return ""
}

var poolGroupRe = regexp.MustCompile(`^pool:(\d+)$`)

func RemapPoolGroupID(poolGroupID *string, ruleIDMap map[int64]int64) *string {
	if poolGroupID == nil {
		return nil
	}
	m := poolGroupRe.FindStringSubmatch(strings.TrimSpace(*poolGroupID))
	if m == nil {
		return nil
	}
	oldID, _ := strconv.ParseInt(m[1], 10, 64)
	if newID, ok := ruleIDMap[oldID]; ok {
		v := fmt.Sprintf("pool:%d", newID)
		return &v
	}
	return nil
}
