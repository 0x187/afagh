// ═══ Wave C finance/accounting — shared helpers ═══
// Port of the input helpers repeated across the Next finance actions
// (accounting/actions.ts, finance/desk, payments, course-tuition):
// Persian/Arabic digit normalization, safe-rial amounts, ISO dates.
package admin

import (
	"context"
	"encoding/json"
	"errors"
	"math"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"backend-go/internal/fa"
	"backend-go/internal/money"
	"backend-go/internal/session"
)

// FinanceWaveCRoles are the strict finance roles of the Next pages
// (ADMIN | FINANCE_EXPERT | FINANCE). requireAdmin is broader; Wave C
// handlers enforce these inside the endpoint, like requireRole in Next.
var FinanceWaveCRoles = []string{"ADMIN", "FINANCE_EXPERT", "FINANCE"}

func hasAnyRole(user *session.User, roles []string) bool {
	if user == nil {
		return false
	}
	for _, r := range user.Roles {
		for _, want := range roles {
			if r == want {
				return true
			}
		}
	}
	return false
}

// financeUni resolves the active real university or fails closed with the
// Next accounting message. Callers that render a locked page instead use
// UniversityID directly.
func (s *Service) financeUni(ctx context.Context, user *session.User, cookie string) (int64, error) {
	uniID := s.UniversityID(ctx, user, cookie)
	if uniID == nil {
		return 0, errors.New("دانشگاه فعال مشخص نیست؛ عملیات حسابداری مسدود شد.")
	}
	return *uniID, nil
}

var multiSpaceRe = regexp.MustCompile(`\s+`)

// cleanText: one-line trimmed text (digits untouched) — accounting/actions.ts.
func cleanText(v string) string {
	return strings.TrimSpace(multiSpaceRe.ReplaceAllString(v, " "))
}

var accountCodeRe = regexp.MustCompile(`^\d{1,20}$`)

// accountCodeInput: digits only, 1–20 (gl_accounts.code length).
func accountCodeInput(v string) (string, bool) {
	s := fa.ToEnDigits(v)
	s = strings.NewReplacer(" ", "", ",", "", "٬", "", "،", "", "\t", "").Replace(s)
	if !accountCodeRe.MatchString(s) {
		return "", false
	}
	return s, true
}

// isoDateInput validates YYYY-MM-DD with a round-trip check.
func isoDateInput(v string) (string, bool) {
	s := strings.TrimSpace(fa.ToEnDigits(v))
	if len(s) != 10 {
		return "", false
	}
	t, err := time.Parse("2006-01-02", s)
	if err != nil || t.Format("2006-01-02") != s {
		return "", false
	}
	return s, true
}

// monthRangeOf returns title/start/end of the Gregorian month of an ISO date.
func monthRangeOf(iso string) (title, start, end string) {
	y, _ := strconv.Atoi(iso[0:4])
	m, _ := strconv.Atoi(iso[5:7])
	last := time.Date(y, time.Month(m)+1, 0, 0, 0, 0, 0, time.UTC).Day()
	mm := iso[5:7]
	return iso[0:4] + "-" + mm, iso[0:4] + "-" + mm + "-01",
		iso[0:4] + "-" + mm + "-" + strconv.Itoa(last)
}

// RialInput is a JSON rial amount: number (integer, safeRials range) or
// string with Persian/Arabic digits and separators. Empty/null → 0, matching
// rialAmount in accounting/actions.ts. Invalid is flagged, never guessed.
type RialInput struct {
	Value   int64
	Invalid bool
	Set     bool
}

func (r *RialInput) UnmarshalJSON(data []byte) error {
	r.Set = true
	s := strings.TrimSpace(string(data))
	if s == "null" || s == `""` {
		r.Value = 0
		return nil
	}
	if strings.HasPrefix(s, `"`) {
		var str string
		if err := json.Unmarshal(data, &str); err != nil {
			r.Invalid = true
			return nil
		}
		v, ok := parseRialString(str)
		if !ok {
			r.Invalid = true
			return nil
		}
		r.Value = v
		return nil
	}
	var num float64
	if err := json.Unmarshal(data, &num); err != nil || math.IsNaN(num) || math.IsInf(num, 0) ||
		num != math.Trunc(num) || num < 0 || num > money.MaxRials {
		r.Invalid = true
		return nil
	}
	r.Value = int64(num)
	return nil
}

// parseRialString: «۱۲٬۰۰۰» and «12000» both accepted; empty → 0.
func parseRialString(v string) (int64, bool) {
	s := fa.ToEnDigits(v)
	s = strings.NewReplacer(" ", "", ",", "", "٬", "", "،", "", "\t", "", "\u00a0", "").Replace(s)
	if s == "" {
		return 0, true
	}
	n := money.SafeRials(s)
	if n == nil {
		return 0, false
	}
	return *n, true
}

func runeLen(s string) int { return utf8.RuneCountInString(s) }

func truncateStr(s string, max int) string {
	r := []rune(s)
	if len(r) > max {
		return string(r[:max])
	}
	return s
}

// auditJSON marshals audit details; failure yields "{}" (audit never blocks).
func auditJSON(v any) string {
	b, err := json.Marshal(v)
	if err != nil {
		return "{}"
	}
	return string(b)
}
