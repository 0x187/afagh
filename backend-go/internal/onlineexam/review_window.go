package onlineexam

// Review-window term-distance math — faithful port of
// afagh-next/src/lib/review-window.ts (allowedReviewTermIds).
//
// The previous Go gate ordered terms by id desc and took `windowTerms`
// rows: migrated term ids have no chronological order, junk Sama codes
// (last digit 0/4/5/6) and summer terms (3) polluted the count, and
// windowTerms=0 was clamped to 1. Reference semantics:
//   - only real semesters (termCode last digit 1/2, Persian/Arabic digits
//     normalized) count toward the retention window;
//   - ordering is by endDate desc, then startDate desc (not id/code);
//   - a current summer term containing today is itself allowed but does
//     not count as an intervening semester;
//   - current term = isCurrent=1 containing today, else any isCurrent=1,
//     else the newest real term;
//   - allowed = current + windowTerms real terms before it (windowTerms
//     may be 0); unknown term / no real terms ⇒ fail-open at the caller.

import (
	"sort"
	"strconv"
	"strings"
	"time"
)

// ReviewTermLite is one academic_terms row for the window computation.
type ReviewTermLite struct {
	ID        int64
	TermCode  string
	IsCurrent bool
	StartDate *time.Time
	EndDate   *time.Time
}

// termCodeNumber ports term-scope.ts: Persian/Arabic digits → Latin, then
// Number(); non-numeric ⇒ not finite.
func termCodeNumber(code string) (float64, bool) {
	var b strings.Builder
	for _, r := range strings.TrimSpace(code) {
		switch {
		case r >= '۰' && r <= '۹':
			b.WriteRune('0' + (r - '۰'))
		case r >= '٠' && r <= '٩':
			b.WriteRune('0' + (r - '٠'))
		default:
			b.WriteRune(r)
		}
	}
	n, err := strconv.ParseFloat(b.String(), 64)
	if err != nil {
		return 0, false
	}
	return n, true
}

func termCodeLastDigit(code string) (byte, bool) {
	n, ok := termCodeNumber(code)
	if !ok {
		return 0, false
	}
	s := strconv.FormatFloat(n, 'f', -1, 64)
	if s == "" {
		return 0, false
	}
	return s[len(s)-1], true
}

func isRealSemesterCode(code string) bool {
	d, ok := termCodeLastDigit(code)
	return ok && (d == '1' || d == '2')
}

func isSummerCode(code string) bool {
	d, ok := termCodeLastDigit(code)
	return ok && d == '3'
}

func termEndsDesc(terms []ReviewTermLite) {
	sort.SliceStable(terms, func(i, j int) bool {
		a, b := terms[i], terms[j]
		ea, eb := time.Time{}, time.Time{}
		if a.EndDate != nil {
			ea = *a.EndDate
		}
		if b.EndDate != nil {
			eb = *b.EndDate
		}
		if !ea.Equal(eb) {
			return ea.After(eb)
		}
		sa, sb := time.Time{}, time.Time{}
		if a.StartDate != nil {
			sa = *a.StartDate
		}
		if b.StartDate != nil {
			sb = *b.StartDate
		}
		return sa.After(sb)
	})
}

func termContainsToday(t ReviewTermLite, now time.Time) bool {
	if t.StartDate != nil && now.Before(*t.StartDate) {
		return false
	}
	if t.EndDate != nil && now.After(*t.EndDate) {
		return false
	}
	return true
}

// AllowedReviewTermIDs ports allowedReviewTermIds. Empty result means the
// caller must fail open (reference behaviour for incomplete term data).
func AllowedReviewTermIDs(terms []ReviewTermLite, windowTerms int, now time.Time) map[int64]bool {
	real := []ReviewTermLite{}
	var currentSummer *ReviewTermLite
	summers := []ReviewTermLite{}
	for _, t := range terms {
		if isRealSemesterCode(t.TermCode) {
			real = append(real, t)
		}
		if t.IsCurrent && isSummerCode(t.TermCode) && termContainsToday(t, now) {
			summers = append(summers, t)
		}
	}
	termEndsDesc(real)
	if len(summers) > 0 {
		termEndsDesc(summers)
		currentSummer = &summers[0]
	}
	list := real
	if currentSummer != nil {
		list = append([]ReviewTermLite{*currentSummer}, real...)
	}
	if len(list) == 0 {
		return map[int64]bool{}
	}
	var current *ReviewTermLite
	for i := range list {
		if list[i].IsCurrent && termContainsToday(list[i], now) {
			current = &list[i]
			break
		}
	}
	if current == nil {
		for i := range list {
			if list[i].IsCurrent {
				current = &list[i]
				break
			}
		}
	}
	if current == nil {
		current = &list[0]
	}
	startIdx := -1
	for i := range list {
		if list[i].ID == current.ID {
			startIdx = i
			break
		}
	}
	take := max(0, windowTerms) + 1
	out := map[int64]bool{}
	if startIdx < 0 {
		out[current.ID] = true
		for i := 0; i < max(0, windowTerms) && i < len(list); i++ {
			out[list[i].ID] = true
		}
		return out
	}
	for i := startIdx; i < startIdx+take && i < len(list); i++ {
		out[list[i].ID] = true
	}
	return out
}
