// Package comms ports the pure rules of the FINAL communications modules
// (announcements 0170, message center 0171, polls 0176, org posts 0178,
// term windows 0179, supervisor reviews 0180, welfare 0181, request
// policies 0169) from afagh-next/src/lib/*-core.ts. No DB/HTTP here except
// the gate helpers in gates.go.
package comms

import (
	"fmt"
	"math"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

// FaDigits renders an integer with Persian digits (faDigits in Next).
func FaDigits(n int) string {
	s := strconv.Itoa(n)
	var b strings.Builder
	for _, r := range s {
		if r >= '0' && r <= '9' {
			b.WriteRune('۰' + (r - '0'))
		} else {
			b.WriteRune(r)
		}
	}
	return b.String()
}

func runeLen(s string) int { return utf8.RuneCountInString(s) }

// ParseTime accepts RFC3339 / datetime-local values; nil when invalid/empty.
func ParseTime(v string) *time.Time {
	v = strings.TrimSpace(v)
	if v == "" {
		return nil
	}
	for _, layout := range []string{time.RFC3339Nano, time.RFC3339, "2006-01-02T15:04:05", "2006-01-02T15:04", "2006-01-02 15:04:05", "2006-01-02"} {
		if t, err := time.Parse(layout, v); err == nil {
			return &t
		}
	}
	return nil
}

// BoolInt mirrors the Next toBoolInt helpers (false/0/'0'/'false' => 0).
func BoolInt(v any, fallback int) int {
	switch x := v.(type) {
	case bool:
		if x {
			return 1
		}
		return 0
	case float64:
		if x == 0 {
			return 0
		}
		return 1
	case string:
		s := strings.ToLower(strings.TrimSpace(x))
		if s == "0" || s == "false" {
			return 0
		}
		if s == "1" || s == "true" {
			return 1
		}
	}
	return fallback
}

// ── Announcements (0170) ────────────────────────────────────────────────────

type AnnouncementInput struct {
	Title    string `json:"title"`
	Body     string `json:"body"`
	Audience string `json:"audience"`
	StartsAt string `json:"startsAt"`
	EndsAt   string `json:"endsAt"`
	IsActive *bool  `json:"isActive"`
}

type AnnouncementValue struct {
	Title, Body, Audience string
	StartsAt, EndsAt      time.Time
	IsActive              int
}

func ValidateAnnouncement(in AnnouncementInput) (AnnouncementValue, []string) {
	var errs []string
	title := strings.TrimSpace(in.Title)
	body := strings.TrimSpace(in.Body)
	if title == "" {
		errs = append(errs, "عنوان اعلان الزامی است.")
	} else if runeLen(title) > 200 {
		errs = append(errs, "عنوان نباید بیش از 200 کاراکتر باشد.")
	}
	if body == "" {
		errs = append(errs, "متن اعلان الزامی است.")
	} else if runeLen(body) > 5000 {
		errs = append(errs, "متن اعلان نباید بیش از 5000 کاراکتر باشد.")
	}
	aud := strings.ToUpper(strings.TrimSpace(in.Audience))
	if aud == "" {
		aud = "ALL"
	}
	if aud != "ALL" && aud != "STUDENT" && aud != "PROFESSOR" {
		errs = append(errs, "مخاطب اعلان نامعتبر است.")
	}
	start, end := ParseTime(in.StartsAt), ParseTime(in.EndsAt)
	if start == nil {
		errs = append(errs, "زمان شروع نامعتبر است.")
	}
	if end == nil {
		errs = append(errs, "زمان پایان نامعتبر است.")
	}
	if start != nil && end != nil && !start.Before(*end) {
		errs = append(errs, "زمان پایان باید بعد از زمان شروع باشد.")
	}
	if len(errs) > 0 {
		return AnnouncementValue{}, errs
	}
	active := 1
	if in.IsActive != nil && !*in.IsActive {
		active = 0
	}
	return AnnouncementValue{title, body, aud, *start, *end, active}, nil
}

// IsAnnouncementVisible mirrors isAnnouncementVisible.
func IsAnnouncementVisible(isActive int, audience string, startsAt, endsAt *time.Time, want string, now time.Time) bool {
	if isActive != 1 || startsAt == nil || endsAt == nil {
		return false
	}
	aud := strings.ToUpper(strings.TrimSpace(audience))
	if aud == "" {
		aud = "ALL"
	}
	if aud != "ALL" && aud != want {
		return false
	}
	return !now.Before(*startsAt) && !now.After(*endsAt)
}

// ── Message center (0171) ───────────────────────────────────────────────────

type MessageInput struct {
	Title        string `json:"title"`
	Body         string `json:"body"`
	Audience     string `json:"audience"`
	TargetUserID *int64 `json:"targetUserId"`
}

func ValidateMessage(in MessageInput) (MessageInput, []string) {
	var errs []string
	in.Title = strings.TrimSpace(in.Title)
	in.Body = strings.TrimSpace(in.Body)
	if in.Title == "" {
		errs = append(errs, "عنوان پیام الزامی است.")
	} else if runeLen(in.Title) > 200 {
		errs = append(errs, "عنوان پیام نباید بیش از 200 کاراکتر باشد.")
	}
	if in.Body == "" {
		errs = append(errs, "متن پیام الزامی است.")
	} else if runeLen(in.Body) > 5000 {
		errs = append(errs, "متن پیام نباید بیش از 5000 کاراکتر باشد.")
	}
	aud := strings.ToUpper(strings.TrimSpace(in.Audience))
	if aud == "" {
		aud = "ALL"
	}
	if aud != "ALL" && aud != "STUDENT" && aud != "PROFESSOR" && aud != "USER" {
		errs = append(errs, "مخاطب پیام نامعتبر است.")
	}
	in.Audience = aud
	if aud == "USER" {
		if in.TargetUserID == nil || *in.TargetUserID <= 0 {
			errs = append(errs, "برای ارسال به کاربر مشخص، شناسهٔ کاربر معتبر الزامی است.")
		}
	} else {
		in.TargetUserID = nil
	}
	return in, errs
}

type DeliveryStatus struct {
	Total       int    `json:"total"`
	Read        int    `json:"read"`
	Unread      int    `json:"unread"`
	ReadPercent int    `json:"readPercent"`
	Status      string `json:"status"`
	Label       string `json:"label"`
}

// DeriveMessageStatus mirrors deriveMessageStatus.
func DeriveMessageStatus(total, read int) DeliveryStatus {
	if total < 0 {
		total = 0
	}
	if read < 0 {
		read = 0
	}
	if read > total {
		read = total
	}
	st, label := "SENT", "ارسال‌شده (خوانده‌نشده)"
	switch {
	case total == 0:
		st, label = "EMPTY", "بدون گیرنده"
	case read == total:
		st, label = "ALL_READ", "خوانده‌شده توسط همه"
	case read > 0:
		st, label = "PARTIALLY_READ", "بخشی خوانده‌شده"
	}
	pct := 0
	if total > 0 {
		pct = int(math.Round(float64(read) * 100 / float64(total)))
	}
	return DeliveryStatus{total, read, total - read, pct, st, label}
}

func NormalizePage(v int) int {
	if v < 1 {
		return 1
	}
	return v
}

func NormalizePageSize(v int) int {
	if v <= 0 {
		return 20
	}
	if v > 50 {
		return 50
	}
	return v
}

func TotalPages(total, pageSize int) int {
	if pageSize <= 0 {
		pageSize = 20
	}
	p := (total + pageSize - 1) / pageSize
	if p < 1 {
		return 1
	}
	return p
}

// ── Polls (0176) ────────────────────────────────────────────────────────────

type PollInput struct {
	Title       string   `json:"title"`
	Description string   `json:"description"`
	Kind        string   `json:"kind"`
	Audience    string   `json:"audience"`
	Status      string   `json:"status"`
	MaxChoices  int      `json:"maxChoices"`
	ShowResults string   `json:"showResults"`
	StartsAt    string   `json:"startsAt"`
	EndsAt      string   `json:"endsAt"`
	Options     []string `json:"options"`
}

type PollValue struct {
	Title, Description, Kind, Audience, Status, ShowResults string
	MaxChoices                                              int
	StartsAt, EndsAt                                        time.Time
	Options                                                 []string
}

func oneOf(v string, allowed ...string) string {
	v = strings.ToUpper(strings.TrimSpace(v))
	for _, a := range allowed {
		if v == a {
			return v
		}
	}
	return ""
}

func ValidatePoll(in PollInput) (PollValue, []string) {
	var errs []string
	title := strings.TrimSpace(in.Title)
	if title == "" {
		errs = append(errs, "عنوان رأی‌گیری الزامی است.")
	} else if runeLen(title) > 200 {
		errs = append(errs, fmt.Sprintf("عنوان نباید بیش از %s کاراکتر باشد.", FaDigits(200)))
	}
	desc := strings.TrimSpace(in.Description)
	if runeLen(desc) > 2000 {
		errs = append(errs, fmt.Sprintf("توضیح نباید بیش از %s کاراکتر باشد.", FaDigits(2000)))
	}
	kind := oneOf(in.Kind, "POLL", "ELECTION")
	if kind == "" {
		kind = "POLL" // Next: normalizePollKind(...) ?? 'POLL'
	}
	audience := oneOf(in.Audience, "STUDENT", "PROFESSOR", "ALL")
	if in.Audience == "" {
		audience = "STUDENT"
	} else if audience == "" {
		errs = append(errs, "مخاطب رأی‌گیری نامعتبر است.")
	}
	status := oneOf(in.Status, "DRAFT", "OPEN", "CLOSED")
	if in.Status == "" {
		status = "DRAFT"
	} else if status == "" {
		errs = append(errs, "وضعیت رأی‌گیری نامعتبر است.")
	}
	show := oneOf(in.ShowResults, "LIVE", "AFTER_CLOSE", "NEVER")
	if in.ShowResults == "" {
		show = "AFTER_CLOSE"
	} else if show == "" {
		errs = append(errs, "نحوهٔ نمایش نتایج نامعتبر است.")
	}
	var options []string
	seen := map[string]bool{}
	for _, raw := range in.Options {
		t := strings.TrimSpace(raw)
		if t == "" {
			continue
		}
		options = append(options, t)
		if runeLen(t) > 200 {
			errs = append(errs, fmt.Sprintf("متن گزینه نباید بیش از %s کاراکتر باشد.", FaDigits(200)))
		}
		if seen[t] {
			errs = append(errs, fmt.Sprintf("گزینهٔ «%s» تکراری است.", t))
		}
		seen[t] = true
	}
	if len(options) < 2 {
		errs = append(errs, fmt.Sprintf("دست‌کم %s گزینه لازم است.", FaDigits(2)))
	} else if len(options) > 20 {
		errs = append(errs, fmt.Sprintf("بیش از %s گزینه مجاز نیست.", FaDigits(20)))
	}
	maxChoices := in.MaxChoices
	if maxChoices == 0 {
		maxChoices = 1
	}
	if maxChoices < 1 || maxChoices > 10 {
		errs = append(errs, fmt.Sprintf("سقف انتخاب باید عددی بین %s و %s باشد.", FaDigits(1), FaDigits(10)))
	} else if len(options) > 0 && maxChoices > len(options) {
		errs = append(errs, "سقف انتخاب نمی‌تواند بیش از تعداد گزینه‌ها باشد.")
	}
	start, end := ParseTime(in.StartsAt), ParseTime(in.EndsAt)
	if start == nil {
		errs = append(errs, "زمان شروع نامعتبر است.")
	}
	if end == nil {
		errs = append(errs, "زمان پایان نامعتبر است.")
	}
	if start != nil && end != nil && !start.Before(*end) {
		errs = append(errs, "زمان پایان باید بعد از زمان شروع باشد.")
	}
	if len(errs) > 0 {
		return PollValue{}, errs
	}
	return PollValue{title, desc, kind, audience, status, show, maxChoices, *start, *end, options}, nil
}

func PollAudienceEligible(audience string, roles []string) bool {
	has := func(r string) bool {
		for _, x := range roles {
			if x == r {
				return true
			}
		}
		return false
	}
	if has("ADMIN") {
		return true
	}
	switch audience {
	case "ALL":
		return len(roles) > 0
	case "PROFESSOR":
		return has("PROFESSOR")
	default:
		return has("STUDENT")
	}
}

func CanTransitionPoll(from, to string) bool {
	if from == to || to == "DRAFT" {
		return false
	}
	if from == "DRAFT" {
		return to == "OPEN"
	}
	return to == "CLOSED" || to == "OPEN"
}

func PollPhase(status string, startsAt, endsAt *time.Time, now time.Time) string {
	if status != "OPEN" {
		return status
	}
	if startsAt != nil && now.Before(*startsAt) {
		return "SCHEDULED"
	}
	if endsAt != nil && now.After(*endsAt) {
		return "ENDED"
	}
	if startsAt == nil || endsAt == nil {
		return "ENDED"
	}
	return "OPEN"
}

func CanViewPollResults(status, showResults string, endsAt *time.Time, now time.Time) bool {
	switch showResults {
	case "NEVER":
		return false
	case "LIVE":
		return status != "DRAFT"
	default: // AFTER_CLOSE
		if status == "CLOSED" {
			return true
		}
		return status == "OPEN" && endsAt != nil && now.After(*endsAt)
	}
}

// EvaluateVote mirrors evaluateVote (order is part of the contract).
// Returns "" when the vote may proceed, else the Persian denial message.
func EvaluateVote(status, audience string, maxChoices int, startsAt, endsAt *time.Time, roles []string, now time.Time, optionIDs, knownOptionIDs []int64, castCount int) string {
	if status == "DRAFT" {
		return "این رأی‌گیری هنوز منتشر نشده است."
	}
	if status == "CLOSED" {
		return "رأی‌گیری بسته شده است."
	}
	if startsAt == nil || endsAt == nil {
		return "بازهٔ زمانی این رأی‌گیری تعریف نشده است."
	}
	if now.Before(*startsAt) {
		return "رأی‌گیری هنوز آغاز نشده است."
	}
	if now.After(*endsAt) {
		return "مهلت رأی‌گیری پایان یافته است."
	}
	if !PollAudienceEligible(audience, roles) {
		return "شما در مخاطبان این رأی‌گیری نیستید."
	}
	if castCount > 0 {
		return "شما قبلاً در این رأی‌گیری شرکت کرده‌اید."
	}
	ids := DedupeIDs(optionIDs)
	if len(ids) == 0 {
		return "دست‌کم یک گزینه را انتخاب کنید."
	}
	known := map[int64]bool{}
	for _, id := range knownOptionIDs {
		known[id] = true
	}
	for _, id := range ids {
		if !known[id] {
			return "گزینهٔ انتخاب‌شده معتبر نیست."
		}
	}
	if maxChoices < 1 {
		maxChoices = 1
	}
	if len(ids) > maxChoices {
		return fmt.Sprintf("حداکثر %s گزینه قابل انتخاب است.", FaDigits(maxChoices))
	}
	return ""
}

func DedupeIDs(ids []int64) []int64 {
	seen := map[int64]bool{}
	out := []int64{}
	for _, id := range ids {
		if id > 0 && !seen[id] {
			seen[id] = true
			out = append(out, id)
		}
	}
	return out
}

// SummarizeVotes: percent of total votes (summarizeVotes).
func VotePercent(votes, total int) int {
	if total <= 0 {
		return 0
	}
	return int(math.Round(float64(votes) * 100 / float64(total)))
}

var codeRe = regexp.MustCompile(`^[A-Z0-9_-]+$`)
