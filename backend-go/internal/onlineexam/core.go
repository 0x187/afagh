// ═══ Online exams — pure core (port of online-exam-{types,core,grading,
// attempt,integrity,status,levels,content-lock}.ts). No DB, no HTTP. ═══
package onlineexam

import (
	"encoding/json"
	"math"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

// ── Enums (online-exam-types.ts) ──

var ExamTypes = []string{"QUIZ", "MIDTERM", "FINAL", "MAKEUP", "PLACEMENT", "PRACTICE", "COMPREHENSIVE", "SKILLS"}
var DeliveryModes = []string{"SCHEDULED", "WINDOWED", "SELF_PACED", "TAKE_HOME"}
var StructureModes = []string{"LINEAR", "SHUFFLED", "POOLED", "SECTIONED", "MULTI_FORM"}
var GradingModes = []string{"AUTO", "MANUAL", "HYBRID"}
var QuestionBehaviours = []string{"DEFERRED", "IMMEDIATE", "ADAPTIVE", "ADAPTIVE_NOPENALTY", "INTERACTIVE", "CBM", "MANUAL"}
var GradingMethods = []string{"HIGHEST", "AVERAGE", "FIRST", "LAST"}
var LockdownLevels = []string{"NONE", "BASIC", "STRICT"}
var ResultPolicies = []string{"IMMEDIATE", "AFTER_SUBMIT", "AFTER_CLOSE", "AFTER_PUBLISH", "NEVER"}
var ReviewPolicies = []string{"NONE", "SCORE_ONLY", "FULL", "AFTER_CLOSE"}
var QuestionTypes = []string{
	"MCQ_SINGLE", "MCQ_MULTI", "TRUE_FALSE", "SHORT_ANSWER", "NUMERICAL", "MATCHING", "ORDERING",
	"ESSAY", "DESCRIPTION", "CALCULATED", "CALC_MULTI", "CALC_SIMPLE", "DD_TEXT", "DD_MARKERS",
	"DD_IMAGE", "CLOZE", "RANDOM_MATCHING", "SELECT_MISSING", "CODE", "FORMULA",
}

func inList(list []string, v string) bool {
	for _, x := range list {
		if x == v {
			return true
		}
	}
	return false
}

// ── Snapshot / answer shapes ──

type QuestionOption struct {
	Label      string   `json:"label"`
	Body       string   `json:"body"`
	IsCorrect  bool     `json:"isCorrect,omitempty"`
	ScoreShare *float64 `json:"scoreShare,omitempty"`
	MatchKey   *string  `json:"matchKey,omitempty"`
	Feedback   *string  `json:"feedback,omitempty"`
}

type AnswerKey struct {
	Kind          string            `json:"kind"`
	CorrectLabels []string          `json:"correctLabels,omitempty"`
	AcceptedNums  []float64         `json:"-"`
	AcceptedText  []string          `json:"-"`
	Tolerance     float64           `json:"tolerance,omitempty"`
	CaseSensitive bool              `json:"caseSensitive,omitempty"`
	Pairs         map[string]string `json:"pairs,omitempty"`
	Order         []string          `json:"order,omitempty"`
}

// MarshalJSON keeps the TS shape: accepted is number[] for NUMERIC, string[] for TEXT.
func (k AnswerKey) MarshalJSON() ([]byte, error) {
	m := map[string]any{"kind": k.Kind}
	if k.CorrectLabels != nil {
		m["correctLabels"] = k.CorrectLabels
	}
	switch k.Kind {
	case "NUMERIC":
		m["accepted"] = k.AcceptedNums
		m["tolerance"] = k.Tolerance
	case "TEXT":
		m["accepted"] = k.AcceptedText
		if k.CaseSensitive {
			m["caseSensitive"] = true
		}
	case "MATCH":
		m["pairs"] = k.Pairs
	case "ORDER":
		m["order"] = k.Order
	}
	return json.Marshal(m)
}

func (k *AnswerKey) UnmarshalJSON(data []byte) error {
	var raw struct {
		Kind          string            `json:"kind"`
		CorrectLabels []string          `json:"correctLabels"`
		Accepted      json.RawMessage   `json:"accepted"`
		Tolerance     float64           `json:"tolerance"`
		CaseSensitive bool              `json:"caseSensitive"`
		Pairs         map[string]string `json:"pairs"`
		Order         []string          `json:"order"`
	}
	if err := json.Unmarshal(data, &raw); err != nil {
		return err
	}
	*k = AnswerKey{Kind: raw.Kind, CorrectLabels: raw.CorrectLabels, Tolerance: raw.Tolerance,
		CaseSensitive: raw.CaseSensitive, Pairs: raw.Pairs, Order: raw.Order}
	if len(raw.Accepted) > 0 {
		if raw.Kind == "NUMERIC" {
			_ = json.Unmarshal(raw.Accepted, &k.AcceptedNums)
		} else {
			_ = json.Unmarshal(raw.Accepted, &k.AcceptedText)
		}
	}
	return nil
}

type QuestionSnapshot struct {
	Type              string           `json:"type"`
	Stem              string           `json:"stem"`
	StemFormat        string           `json:"stemFormat,omitempty"`
	Options           []QuestionOption `json:"options,omitempty"`
	AnswerKey         *AnswerKey       `json:"answerKey,omitempty"`
	Explanation       *string          `json:"explanation,omitempty"`
	PartialCreditMode string           `json:"partialCreditMode,omitempty"`
	NegativeScore     float64          `json:"negativeScore,omitempty"`
	Media             json.RawMessage  `json:"media,omitempty"`
	Settings          json.RawMessage  `json:"settings,omitempty"`
}

type AnswerFile struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

type StudentAnswer struct {
	Kind     string            `json:"kind"`
	Selected []string          `json:"selected,omitempty"`
	Text     string            `json:"text,omitempty"`
	Value    string            `json:"value,omitempty"`
	Pairs    map[string]string `json:"pairs,omitempty"`
	Order    []string          `json:"order,omitempty"`
	FileID   string            `json:"fileId,omitempty"`
	Files    []AnswerFile      `json:"files,omitempty"`
}

// ── Time window ──

type ExamWindow struct {
	ExpiresAt   time.Time
	GraceEndsAt time.Time
	HardEndAt   *time.Time
}

func ComputeExamWindow(startedAt time.Time, durationMinutes int, endAt *time.Time, extraTimePercent, graceSeconds int) ExamWindow {
	extra := math.Max(0, float64(extraTimePercent))
	durationMs := math.Max(0, float64(durationMinutes)) * 60000 * (1 + extra/100)
	softEnd := startedAt.Add(time.Duration(durationMs) * time.Millisecond)
	expires := softEnd
	if endAt != nil && endAt.Before(softEnd) {
		expires = *endAt
	}
	grace := math.Max(0, float64(graceSeconds))
	return ExamWindow{ExpiresAt: expires, GraceEndsAt: expires.Add(time.Duration(grace) * time.Second), HardEndAt: endAt}
}

func RemainingMs(now, expiresAt time.Time) int64 {
	d := expiresAt.Sub(now).Milliseconds()
	if d < 0 {
		return 0
	}
	return d
}

// ── Deterministic shuffle (FNV-1a + mulberry32, identical to TS) ──

func hashSeed(seed string) uint32 {
	var h uint32 = 2166136261
	for _, c := range seed {
		h ^= uint32(c)
		h *= 16777619
	}
	return h
}

func mulberry32(seed uint32) func() float64 {
	a := seed
	return func() float64 {
		a += 0x6d2b79f5
		t := (a ^ (a >> 15)) * (1 | a)
		t = (t + ((t ^ (t >> 7)) * (61 | t))) ^ t
		return float64(t^(t>>14)) / 4294967296
	}
}

func ShuffleWithSeed[T any](items []T, seed string) []T {
	rnd := mulberry32(hashSeed(seed))
	out := append([]T(nil), items...)
	for i := len(out) - 1; i > 0; i-- {
		j := int(math.Floor(rnd() * float64(i+1)))
		out[i], out[j] = out[j], out[i]
	}
	return out
}

// ── Persian answer normalization ──

const faDigits = "۰۱۲۳۴۵۶۷۸۹"
const arDigits = "٠١٢٣٤٥٦٧٨٩"

func digitValue(r rune) (rune, bool) {
	if i := strings.IndexRune(faDigits, r); i >= 0 {
		return rune('0' + utf8.RuneCountInString(faDigits[:i])), true
	}
	if i := strings.IndexRune(arDigits, r); i >= 0 {
		return rune('0' + utf8.RuneCountInString(arDigits[:i])), true
	}
	return r, false
}

var (
	diacriticsRe = regexp.MustCompile("[\u064b-\u0652\u0670\u0640]")
	bidiRe       = regexp.MustCompile("[\u200c\u200e\u200f\u202a-\u202e\ufeff]")
	punctRe      = regexp.MustCompile(`[.,،؛;:!?؟"'«»()\[\]{}]`)
	spaceRe      = regexp.MustCompile(`\s+`)
)

func NormalizeAnswerText(input string) string {
	if input == "" {
		return ""
	}
	var b strings.Builder
	for _, r := range input {
		switch r {
		case 'ي', 'ى', 'ئ':
			r = 'ی'
		case 'ك':
			r = 'ک'
		case 'ۀ', 'ة':
			r = 'ه'
		case 'أ', 'إ', 'آ':
			r = 'ا'
		case 'ؤ':
			r = 'و'
		default:
			if d, ok := digitValue(r); ok {
				r = d
			}
		}
		b.WriteRune(r)
	}
	s := b.String()
	s = diacriticsRe.ReplaceAllString(s, "")
	s = bidiRe.ReplaceAllString(s, " ")
	s = punctRe.ReplaceAllString(s, " ")
	s = strings.ReplaceAll(s, "\u00a0", " ")
	s = spaceRe.ReplaceAllString(s, " ")
	return strings.ToLower(strings.TrimSpace(s))
}

func ParseNumericAnswer(raw string) (float64, bool) {
	var b strings.Builder
	for _, r := range raw {
		if d, ok := digitValue(r); ok {
			b.WriteRune(d)
			continue
		}
		switch r {
		case '٬', ',':
		case '٫':
			b.WriteRune('.')
		default:
			if r != ' ' && r != '\t' {
				b.WriteRune(r)
			}
		}
	}
	s := strings.TrimSpace(b.String())
	if s == "" {
		return 0, false
	}
	n, err := strconv.ParseFloat(s, 64)
	if err != nil || math.IsNaN(n) || math.IsInf(n, 0) {
		return 0, false
	}
	return n, true
}

// ── Scoring primitives ──

func round2(n float64) float64  { return math.Round((n+math.Nextafter(0, 1))*100) / 100 }
func clamp01(n float64) float64 { return math.Min(1, math.Max(0, n)) }

type scoreResult struct {
	Score   float64
	Correct *bool
}

func boolp(b bool) *bool { return &b }

func scoreChoice(multiple bool, correctLabels, selectedIn []string, score, negative float64, mode string) scoreResult {
	score = math.Max(0, score)
	negative = math.Max(0, negative)
	seen := map[string]bool{}
	var selected []string
	for _, s := range selectedIn {
		if !seen[s] {
			seen[s] = true
			selected = append(selected, s)
		}
	}
	if len(selected) == 0 {
		return scoreResult{0, nil}
	}
	if !multiple {
		ok := len(selected) == 1 && inList(correctLabels, selected[0])
		if ok {
			return scoreResult{round2(score), boolp(true)}
		}
		return scoreResult{round2(-negative), boolp(false)}
	}
	correct := map[string]bool{}
	for _, c := range correctLabels {
		correct[c] = true
	}
	correctPicked := 0
	for _, s := range selected {
		if correct[s] {
			correctPicked++
		}
	}
	wrongPicked := len(selected) - correctPicked
	total := len(correct)
	if total == 0 {
		return scoreResult{0, nil}
	}
	if mode == "" {
		mode = "PROPORTIONAL"
	}
	var ratio float64
	switch mode {
	case "ALL_OR_NOTHING":
		a := append([]string(nil), selected...)
		b := append([]string(nil), correctLabels...)
		sort.Strings(a)
		sort.Strings(b)
		if strings.Join(a, ",") == strings.Join(b, ",") {
			ratio = 1
		}
	case "PER_CORRECT":
		ratio = float64(correctPicked) / float64(total)
	default:
		ratio = clamp01(float64(correctPicked-wrongPicked) / float64(total))
	}
	if ratio == 1 {
		return scoreResult{round2(score), boolp(true)}
	}
	if ratio == 0 && negative > 0 {
		return scoreResult{round2(-negative), boolp(false)}
	}
	return scoreResult{round2(score * ratio), boolp(false)}
}

func scoreTrueFalse(correct bool, answer string, score, negative float64) scoreResult {
	if answer == "" {
		return scoreResult{0, nil}
	}
	n := NormalizeAnswerText(answer)
	answered := inList([]string{"true", "1", "درست", "صحیح", "بله"}, n)
	ok := answered == correct
	score = math.Max(0, score)
	negative = math.Max(0, negative)
	if ok {
		return scoreResult{round2(score), boolp(true)}
	}
	return scoreResult{round2(-negative), boolp(false)}
}

func scoreNumeric(accepted []float64, tolerance float64, answer string, score, negative float64) scoreResult {
	v, ok := ParseNumericAnswer(answer)
	if !ok {
		return scoreResult{0, nil}
	}
	tol := math.Max(0, tolerance)
	hit := false
	for _, a := range accepted {
		if math.Abs(a-v) <= tol+1e-9 {
			hit = true
		}
	}
	score = math.Max(0, score)
	negative = math.Max(0, negative)
	if hit {
		return scoreResult{round2(score), boolp(true)}
	}
	return scoreResult{round2(-negative), boolp(false)}
}

func scoreShortAnswer(accepted []string, answer string, score, negative float64, caseSensitive bool) scoreResult {
	prep := func(s string) string {
		if caseSensitive {
			return strings.TrimSpace(s)
		}
		return NormalizeAnswerText(s)
	}
	given := prep(answer)
	if given == "" {
		return scoreResult{0, nil}
	}
	hit := false
	for _, a := range accepted {
		pat := regexp.QuoteMeta(prep(a))
		pat = strings.ReplaceAll(pat, `\*`, ".*")
		if re, err := regexp.Compile("^" + pat + "$"); err == nil && re.MatchString(given) {
			hit = true
		}
	}
	score = math.Max(0, score)
	negative = math.Max(0, negative)
	if hit {
		return scoreResult{round2(score), boolp(true)}
	}
	return scoreResult{round2(-negative), boolp(false)}
}

func scoreMatching(pairs, answer map[string]string, score, negative float64) scoreResult {
	if len(pairs) == 0 {
		return scoreResult{0, nil}
	}
	answered, hits := 0, 0
	for k, v := range pairs {
		if answer[k] != "" {
			answered++
		}
		if NormalizeAnswerText(answer[k]) == NormalizeAnswerText(v) {
			hits++
		}
	}
	if answered == 0 {
		return scoreResult{0, nil}
	}
	ratio := float64(hits) / float64(len(pairs))
	wrong := answered - hits
	val := math.Max(0, score)*ratio - math.Max(0, negative)*float64(wrong)/float64(len(pairs))
	if val < -math.Max(0, negative) {
		val = -math.Max(0, negative)
	}
	return scoreResult{round2(val), boolp(ratio == 1)}
}

func scoreOrdering(order, answer []string, score, negative float64) scoreResult {
	if len(order) == 0 || len(answer) == 0 {
		return scoreResult{0, nil}
	}
	hits := 0
	for i := range order {
		if i < len(answer) && answer[i] == order[i] {
			hits++
		}
	}
	ratio := float64(hits) / float64(len(order))
	val := math.Max(0, score)*ratio - math.Max(0, negative)*(1-ratio)
	if val < -math.Max(0, negative) {
		val = -math.Max(0, negative)
	}
	return scoreResult{round2(val), boolp(ratio == 1)}
}

// ── Question grading (online-exam-grading.ts) ──

type GradeResult struct {
	Score       *float64
	NeedsManual bool
	Correct     *bool
}

func manualGrade() GradeResult { return GradeResult{NeedsManual: true} }
func zeroGrade() GradeResult   { z := 0.0; return GradeResult{Score: &z} }
func ofScore(r scoreResult) GradeResult {
	s := r.Score
	return GradeResult{Score: &s, Correct: r.Correct}
}

func choiceLabels(a *StudentAnswer) []string {
	if a == nil {
		return nil
	}
	if a.Kind == "CHOICE" {
		return a.Selected
	}
	if a.Kind == "TEXT" && strings.TrimSpace(a.Text) != "" {
		return []string{strings.TrimSpace(a.Text)}
	}
	return nil
}

func textOf(a *StudentAnswer) string {
	if a == nil {
		return ""
	}
	if a.Kind == "TEXT" {
		return a.Text
	}
	if a.Kind == "NUMERIC" {
		return a.Value
	}
	return ""
}

func GradeQuestion(snap QuestionSnapshot, answer *StudentAnswer, maxScore float64) GradeResult {
	key := snap.AnswerKey
	switch snap.Type {
	case "MCQ_SINGLE", "MCQ_MULTI":
		if key == nil || key.Kind != "CHOICE" {
			return manualGrade()
		}
		sel := choiceLabels(answer)
		if len(sel) == 0 {
			return zeroGrade()
		}
		mode := snap.PartialCreditMode
		if mode == "" {
			mode = "PROPORTIONAL"
		}
		return ofScore(scoreChoice(snap.Type == "MCQ_MULTI", key.CorrectLabels, sel, maxScore, snap.NegativeScore, mode))
	case "TRUE_FALSE":
		if key == nil || key.Kind != "CHOICE" {
			return manualGrade()
		}
		sel := choiceLabels(answer)
		if len(sel) == 0 {
			return zeroGrade()
		}
		return ofScore(scoreTrueFalse(inList(key.CorrectLabels, "TRUE"), sel[0], maxScore, snap.NegativeScore))
	case "SHORT_ANSWER", "RANDOM_MATCHING":
		if key == nil || key.Kind != "TEXT" {
			return manualGrade()
		}
		v := textOf(answer)
		if strings.TrimSpace(v) == "" {
			return zeroGrade()
		}
		return ofScore(scoreShortAnswer(key.AcceptedText, v, maxScore, snap.NegativeScore, key.CaseSensitive))
	case "NUMERICAL":
		if key == nil || key.Kind != "NUMERIC" {
			return manualGrade()
		}
		v := textOf(answer)
		if strings.TrimSpace(v) == "" {
			return zeroGrade()
		}
		return ofScore(scoreNumeric(key.AcceptedNums, key.Tolerance, v, maxScore, snap.NegativeScore))
	case "MATCHING":
		if key == nil || key.Kind != "MATCH" {
			return manualGrade()
		}
		if answer == nil || answer.Kind != "MATCH" {
			return zeroGrade()
		}
		return ofScore(scoreMatching(key.Pairs, answer.Pairs, maxScore, snap.NegativeScore))
	case "ORDERING":
		if key == nil || key.Kind != "ORDER" {
			return manualGrade()
		}
		if answer == nil || answer.Kind != "ORDER" {
			return zeroGrade()
		}
		return ofScore(scoreOrdering(key.Order, answer.Order, maxScore, snap.NegativeScore))
	case "DESCRIPTION":
		return zeroGrade()
	default: // ESSAY + phase-2 types: never silently zero
		return manualGrade()
	}
}

// ── Attempt / exam state machines ──

var attemptTransitions = map[string][]string{
	"CREATED":     {"IN_PROGRESS", "VOIDED"},
	"IN_PROGRESS": {"SUBMITTING", "SUBMITTED", "GRADED", "VOIDED"},
	"SUBMITTING":  {"SUBMITTED", "IN_PROGRESS", "VOIDED"},
	"SUBMITTED":   {"GRADING", "GRADED", "VOIDED"},
	"GRADING":     {"GRADED", "VOIDED"},
	"GRADED":      {"PUBLISHED", "VOIDED"},
	"PUBLISHED":   {},
	"VOIDED":      {},
}

func CanTransitionAttempt(from, to string) bool {
	return inList(attemptTransitions[from], to)
}

var examTransitions = map[string][]string{
	"DRAFT":            {"PENDING_APPROVAL", "PUBLISHED", "ARCHIVED"},
	"PENDING_APPROVAL": {"PUBLISHED", "DRAFT"},
	"PUBLISHED":        {"RUNNING", "CLOSED", "DRAFT", "ARCHIVED"},
	"RUNNING":          {"CLOSED"},
	"CLOSED":           {"ARCHIVED"},
	"ARCHIVED":         {},
}

func CanTransitionExam(from, to string) bool {
	_, ok := examTransitions[from]
	return ok && inList(examTransitions[from], to)
}

func IsExamEditable(status string) bool {
	return status == "DRAFT"
}

func IsExamAcceptingAttempts(status string) bool {
	return status == "PUBLISHED" || status == "RUNNING"
}

func ExamWindowEnded(endAt *time.Time, now time.Time) bool {
	return endAt != nil && !now.Before(*endAt)
}

// Content lock for privileged roles (online-exam-content-lock.ts).
func ExamContentLockedForPrivileged(status string, endAt *time.Time, now time.Time) bool {
	return status != "DRAFT" && !ExamWindowEnded(endAt, now)
}

func UniversityMismatch(studentUni, examUni *int64) bool {
	if studentUni == nil || examUni == nil {
		return false
	}
	return *studentUni != *examUni
}

// ── Result visibility ──

func IsResultVisible(policy, examStatus, attemptStatus string, submittedAt *time.Time) bool {
	if submittedAt == nil {
		return false
	}
	switch policy {
	case "IMMEDIATE", "AFTER_SUBMIT":
		return true
	case "AFTER_CLOSE":
		return examStatus == "CLOSED" || attemptStatus == "PUBLISHED"
	case "AFTER_PUBLISH":
		return attemptStatus == "PUBLISHED"
	default:
		return false
	}
}

// ── Levels ──

type LevelCut struct {
	MinPercent float64 `json:"minPercent"`
	Label      string  `json:"label"`
}

type LevelResult struct {
	Label      string  `json:"label"`
	MinPercent float64 `json:"minPercent"`
	Percentage float64 `json:"percentage"`
}

func ParseLevelCuts(raw json.RawMessage) (cuts []LevelCut, invalid int) {
	if len(raw) == 0 || string(raw) == "null" {
		return nil, 0
	}
	var arr []struct {
		MinPercent *float64 `json:"minPercent"`
		Label      string   `json:"label"`
	}
	if err := json.Unmarshal(raw, &arr); err != nil {
		return nil, 1
	}
	seen := map[float64]bool{}
	for _, c := range arr {
		label := strings.TrimSpace(c.Label)
		if c.MinPercent == nil || *c.MinPercent < 0 || *c.MinPercent > 100 ||
			utf8.RuneCountInString(label) < 1 || utf8.RuneCountInString(label) > 24 {
			invalid++
			continue
		}
		if seen[*c.MinPercent] {
			continue
		}
		seen[*c.MinPercent] = true
		cuts = append(cuts, LevelCut{MinPercent: *c.MinPercent, Label: label})
	}
	sort.Slice(cuts, func(i, j int) bool { return cuts[i].MinPercent > cuts[j].MinPercent })
	return cuts, invalid
}

func ResolveLevel(raw json.RawMessage, percentage *float64) *LevelResult {
	if percentage == nil {
		return nil
	}
	cuts, _ := ParseLevelCuts(raw)
	for _, c := range cuts {
		if *percentage >= c.MinPercent {
			return &LevelResult{Label: c.Label, MinPercent: c.MinPercent, Percentage: *percentage}
		}
	}
	return nil
}

func AsLevelResult(raw json.RawMessage) *LevelResult {
	if len(raw) == 0 || string(raw) == "null" {
		return nil
	}
	var lr LevelResult
	if err := json.Unmarshal(raw, &lr); err != nil || lr.Label == "" {
		return nil
	}
	return &lr
}

// ── Integrity (online-exam-integrity.ts) ──

var EventWeights = map[string]int{
	"JOIN": 0, "HEARTBEAT": 0, "SUBMIT": 0, "FORCE_SUBMIT": 0, "RESUME": 0,
	"PROCTOR_NOTE": 0, "TIME_EXTENDED": 0, "SEB_OK": 0, "SEB_QUIT_ROTATED": 0,
	"WEBCAM_CONSENT": 0, "WEBCAM_SHOT": 0, "TAB_FOCUS": 0, "PROCTOR_VOID": 0, "INCIDENT_REPORTED": 0,
	"TAB_BLUR": 2, "WINDOW_BLUR": 2, "COPY_ATTEMPT": 2, "CUT_ATTEMPT": 2,
	"PASTE_ATTEMPT": 3, "CONTEXT_MENU": 1, "PRINT_ATTEMPT": 4, "DRAG_ATTEMPT": 1,
	"SELECT_ATTEMPT": 1, "FULLSCREEN_EXIT": 4, "NETWORK_LOSS": 1, "WEBCAM_OFF": 6,
	"WEBCAM_DENIED": 8, "FACE_ABSENT": 5, "EXTENDED_DISPLAY": 6, "DEVTOOLS_HINT": 8,
	"DEVICE_CHANGE": 10, "MULTI_SESSION": 12, "SEB_MISMATCH": 15, "SEB_QUIT_ATTEMPT": 10,
	"IDENTITY_DOUBT": 6, "OTHER": 2,
}

var eventSeverity = map[string]string{
	"JOIN": "INFO", "HEARTBEAT": "INFO", "SUBMIT": "INFO", "FORCE_SUBMIT": "INFO", "RESUME": "INFO",
	"PROCTOR_NOTE": "INFO", "TIME_EXTENDED": "INFO", "SEB_OK": "INFO", "SEB_QUIT_ROTATED": "INFO",
	"WEBCAM_CONSENT": "INFO", "WEBCAM_SHOT": "INFO", "TAB_FOCUS": "INFO",
	"TAB_BLUR": "WARN", "WINDOW_BLUR": "WARN", "COPY_ATTEMPT": "WARN", "CUT_ATTEMPT": "WARN",
	"PASTE_ATTEMPT": "WARN", "CONTEXT_MENU": "WARN", "PRINT_ATTEMPT": "WARN", "DRAG_ATTEMPT": "WARN",
	"SELECT_ATTEMPT": "WARN", "FULLSCREEN_EXIT": "WARN", "NETWORK_LOSS": "WARN", "WEBCAM_OFF": "WARN",
	"FACE_ABSENT": "WARN", "EXTENDED_DISPLAY": "WARN", "IDENTITY_DOUBT": "WARN", "OTHER": "WARN",
	"SEB_MISMATCH": "HIGH", "MULTI_SESSION": "HIGH", "DEVICE_CHANGE": "HIGH", "DEVTOOLS_HINT": "HIGH",
	"WEBCAM_DENIED": "HIGH", "SEB_QUIT_ATTEMPT": "HIGH",
}

const PerTypeCap = 3

func SeverityFor(eventType string) string {
	if s, ok := eventSeverity[eventType]; ok {
		return s
	}
	w, ok := EventWeights[eventType]
	if !ok {
		w = 3
	}
	if w >= 10 {
		return "HIGH"
	}
	if w >= 3 {
		return "WARN"
	}
	return "INFO"
}

func NormalizeEventType(t string) string {
	t = strings.ToUpper(strings.TrimSpace(t))
	if len(t) > 40 {
		t = t[:40]
	}
	if _, ok := EventWeights[t]; ok {
		return t
	}
	return "OTHER"
}

func IntegrityScore(eventTypes []string) int {
	seen := map[string]int{}
	penalty := 0
	for _, e := range eventTypes {
		t := NormalizeEventType(e)
		seen[t]++
		if seen[t] > PerTypeCap {
			continue
		}
		penalty += EventWeights[t]
	}
	score := 100 - penalty
	if score < 0 {
		score = 0
	}
	if score > 100 {
		score = 100
	}
	return score
}

type RunPolicy struct {
	Level             string `json:"level"`
	RequireSeb        bool   `json:"requireSeb"`
	BlockInput        bool   `json:"blockInput"`
	Webcam            bool   `json:"webcam"`
	CaptureIntervalMs int    `json:"captureIntervalMs"`
	FullscreenStrict  bool   `json:"fullscreenStrict"`
	Note              string `json:"note"`
}

func ResolveRunPolicy(lockdownLevel string, webcamRequired bool, webcamIntervalSeconds int) RunPolicy {
	level := "NONE"
	if lockdownLevel == "STRICT" || lockdownLevel == "BASIC" {
		level = lockdownLevel
	}
	base := webcamIntervalSeconds
	if base == 0 {
		base = 90
	}
	if base < 30 {
		base = 30
	}
	if base > 600 {
		base = 600
	}
	switch level {
	case "STRICT":
		return RunPolicy{level, true, true, webcamRequired, base * 1000, true,
			"قفل سخت: آزمون فقط داخل Safe Exam Browser اجرا می‌شود. اگر این صفحه را در مرورگر عادی می‌بینید، آزمون باز نمی‌شود."}
	case "BASIC":
		return RunPolicy{level, false, true, webcamRequired, base * 1000, false,
			"قفل پایه: کپی/چسباندن و راست‌کلیک بسته است و ترک صفحه ثبت می‌شود. این بازدارنده است، نه قفل سیستمی."}
	default:
		return RunPolicy{level, false, false, false, base * 1000, false,
			"بدون قفل: فقط زمان و ذخیرهٔ خودکار فعال است."}
	}
}

// ── Render map / sanitization (online-exam-attempt.ts) ──

type StudentTarget struct {
	ID   string `json:"id"`
	Body string `json:"body"`
}

type RenderMap struct {
	OptionOrder []string          `json:"optionOrder,omitempty"`
	Targets     []StudentTarget   `json:"targets,omitempty"`
	TargetKey   map[string]string `json:"targetKey,omitempty"`
}

func BuildRenderMap(snap QuestionSnapshot, shuffleOptions bool, seed string) RenderMap {
	var labels []string
	for _, o := range snap.Options {
		labels = append(labels, o.Label)
	}
	switch snap.Type {
	case "MATCHING":
		seen := map[string]bool{}
		var rights []string
		for _, o := range snap.Options {
			if o.MatchKey != nil && *o.MatchKey != "" && !seen[*o.MatchKey] {
				seen[*o.MatchKey] = true
				rights = append(rights, *o.MatchKey)
			}
		}
		shuffled := ShuffleWithSeed(rights, seed+":targets")
		targets := make([]StudentTarget, len(shuffled))
		targetKey := map[string]string{}
		for i, body := range shuffled {
			id := "T" + strconv.Itoa(i+1)
			targets[i] = StudentTarget{id, body}
			targetKey[id] = body
		}
		order := labels
		if shuffleOptions {
			order = ShuffleWithSeed(labels, seed+":opts")
		}
		return RenderMap{OptionOrder: order, Targets: targets, TargetKey: targetKey}
	case "ORDERING":
		return RenderMap{OptionOrder: ShuffleWithSeed(labels, seed+":order")}
	case "MCQ_SINGLE", "MCQ_MULTI", "TRUE_FALSE":
		if shuffleOptions {
			return RenderMap{OptionOrder: ShuffleWithSeed(labels, seed+":opts")}
		}
		return RenderMap{OptionOrder: labels}
	default:
		return RenderMap{}
	}
}

type StudentOption struct {
	Label string `json:"label"`
	Body  string `json:"body"`
}

type StudentQuestion struct {
	ID         int64               `json:"id"`
	Order      int                 `json:"order"`
	Type       string              `json:"type"`
	Stem       string              `json:"stem"`
	StemFormat string              `json:"stemFormat,omitempty"`
	Score      float64             `json:"score"`
	Options    []StudentOption     `json:"options"`
	Targets    []StudentTarget     `json:"targets,omitempty"`
	Media      []QuestionMediaItem `json:"media,omitempty"`
}

// SanitizeQuestion — never leaks isCorrect/matchKey/answerKey/explanation.
func SanitizeQuestion(snap QuestionSnapshot, render RenderMap) StudentQuestion {
	byLabel := map[string]string{}
	for _, o := range snap.Options {
		byLabel[o.Label] = o.Body
	}
	order := render.OptionOrder
	if order == nil {
		for _, o := range snap.Options {
			order = append(order, o.Label)
		}
	}
	opts := []StudentOption{}
	for _, label := range order {
		if body := byLabel[label]; body != "" {
			opts = append(opts, StudentOption{label, body})
		}
	}
	q := StudentQuestion{Type: snap.Type, Stem: snap.Stem, StemFormat: snap.StemFormat, Options: opts,
		Media: NormalizeQuestionMedia(snap.Media, nil)}
	if snap.Type == "MATCHING" && render.Targets != nil {
		q.Targets = render.Targets
	}
	return q
}

func IsAnswerEmpty(a *StudentAnswer) bool {
	if a == nil {
		return true
	}
	switch a.Kind {
	case "CHOICE":
		return len(a.Selected) == 0
	case "TEXT":
		return strings.TrimSpace(a.Text) == ""
	case "NUMERIC":
		return strings.TrimSpace(a.Value) == ""
	case "MATCH":
		for _, v := range a.Pairs {
			if v != "" {
				return false
			}
		}
		return true
	case "ORDER":
		return len(a.Order) == 0
	case "FILE":
		return len(a.Files) == 0 && a.FileID == "" && strings.TrimSpace(a.Text) == ""
	default:
		return true
	}
}

const maxAnswerText = 20000

func IsValidAnswerShape(raw json.RawMessage) bool {
	var a map[string]json.RawMessage
	if err := json.Unmarshal(raw, &a); err != nil {
		return false
	}
	var kind string
	if err := json.Unmarshal(a["kind"], &kind); err != nil {
		return false
	}
	strLen := func(key string) (int, bool) {
		var s string
		if err := json.Unmarshal(a[key], &s); err != nil {
			return 0, false
		}
		return utf8.RuneCountInString(s), true
	}
	switch kind {
	case "CHOICE":
		var sel []string
		if err := json.Unmarshal(a["selected"], &sel); err != nil || len(sel) > 20 {
			return false
		}
		for _, s := range sel {
			if utf8.RuneCountInString(s) > 20 {
				return false
			}
		}
		return true
	case "TEXT":
		n, ok := strLen("text")
		return ok && n <= maxAnswerText
	case "NUMERIC":
		n, ok := strLen("value")
		return ok && n <= 64
	case "MATCH":
		var pairs map[string]string
		if err := json.Unmarshal(a["pairs"], &pairs); err != nil || len(pairs) > 50 {
			return false
		}
		for k, v := range pairs {
			if utf8.RuneCountInString(k) > 20 || utf8.RuneCountInString(v) > 200 {
				return false
			}
		}
		return true
	case "ORDER":
		var ord []string
		if err := json.Unmarshal(a["order"], &ord); err != nil || len(ord) > 100 {
			return false
		}
		for _, s := range ord {
			if utf8.RuneCountInString(s) > 20 {
				return false
			}
		}
		return true
	case "FILE":
		if n, ok := strLen("text"); ok && n > maxAnswerText {
			return false
		}
		if n, ok := strLen("fileId"); ok {
			return n <= 200
		}
		var files []AnswerFile
		if err := json.Unmarshal(a["files"], &files); err == nil {
			if len(files) > 5 {
				return false
			}
			for _, f := range files {
				if utf8.RuneCountInString(f.ID) > 200 || utf8.RuneCountInString(f.Name) > 200 {
					return false
				}
			}
			return true
		}
		_, ok := strLen("text")
		return ok
	case "NONE":
		return true
	default:
		return false
	}
}

func ResolveMatchAnswer(a *StudentAnswer, render RenderMap) *StudentAnswer {
	if a == nil || a.Kind != "MATCH" {
		return a
	}
	pairs := map[string]string{}
	for left, targetID := range a.Pairs {
		if body, ok := render.TargetKey[targetID]; ok {
			pairs[left] = body
		} else {
			pairs[left] = targetID
		}
	}
	out := *a
	out.Pairs = pairs
	return &out
}
