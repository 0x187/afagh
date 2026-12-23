// ═══ Sheet-review window — port of lib/review-window.ts
// (isSheetReviewWindowOpen / allowedReviewTermIds). ═══
package onlineexam

import (
	"context"
	"math"
	"sort"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"backend-go/internal/scope"
)

// SheetReviewWindowInfo mirrors ReviewWindowInfo.
type SheetReviewWindowInfo struct {
	OK          bool       `json:"ok"`
	Granted     bool       `json:"granted"`
	GrantUntil  *time.Time `json:"grantUntil"`
	WindowTerms int        `json:"windowTerms"`
	Distance    *int       `json:"distance"`
	Reason      *string    `json:"reason"`
}

type numberSettings interface {
	GetNumber(ctx context.Context, key string, fallback float64) float64
}

func isRealSemesterCode(termCode string) bool {
	code := scope.TermCodeNumber(termCode)
	if math.IsInf(code, -1) {
		return false
	}
	s := strconv.FormatFloat(code, 'f', -1, 64)
	last := s[len(s)-1]
	return last == '1' || last == '2'
}

func isSummerCode(termCode string) bool {
	code := scope.TermCodeNumber(termCode)
	if math.IsInf(code, -1) {
		return false
	}
	s := strconv.FormatFloat(code, 'f', -1, 64)
	return s[len(s)-1] == '3'
}

type reviewTermLite struct {
	id        int64
	termCode  string
	isCurrent *int
	startDate *time.Time
	endDate   *time.Time
}

func reviewEndsDesc(list []reviewTermLite) {
	sort.SliceStable(list, func(i, j int) bool {
		ea, eb := math.Inf(-1), math.Inf(-1)
		if list[i].endDate != nil {
			ea = float64(list[i].endDate.Unix())
		}
		if list[j].endDate != nil {
			eb = float64(list[j].endDate.Unix())
		}
		if ea != eb {
			return eb < ea
		}
		sa, sb := math.Inf(-1), math.Inf(-1)
		if list[i].startDate != nil {
			sa = float64(list[i].startDate.Unix())
		}
		if list[j].startDate != nil {
			sb = float64(list[j].startDate.Unix())
		}
		return sb < sa
	})
}

func reviewContainsToday(t reviewTermLite, now time.Time) bool {
	okS := t.startDate == nil || !now.Before(*t.startDate)
	okE := t.endDate == nil || !now.After(*t.endDate)
	return okS && okE
}

// allowedReviewTermIDs ports allowedReviewTermIds.
func allowedReviewTermIDs(ctx context.Context, pool *pgxpool.Pool, universityID *int64, windowTerms int) map[int64]bool {
	rows, err := pool.Query(ctx, `
		select id, "termCode", "isCurrent", "startDate", "endDate"
		  from academic_terms
		 where ($1::int is null or "universityId" = $1)`, universityID)
	if err != nil {
		return nil
	}
	defer rows.Close()
	all := []reviewTermLite{}
	for rows.Next() {
		var t reviewTermLite
		var code *string
		if err := rows.Scan(&t.id, &code, &t.isCurrent, &t.startDate, &t.endDate); err == nil {
			if code != nil {
				t.termCode = *code
			}
			all = append(all, t)
		}
	}
	real := []reviewTermLite{}
	for _, r := range all {
		if isRealSemesterCode(r.termCode) {
			real = append(real, r)
		}
	}
	reviewEndsDesc(real)
	now := time.Now()
	var currentSummer *reviewTermLite
	summers := []reviewTermLite{}
	for _, r := range all {
		if r.isCurrent != nil && *r.isCurrent == 1 && isSummerCode(r.termCode) && reviewContainsToday(r, now) {
			summers = append(summers, r)
		}
	}
	reviewEndsDesc(summers)
	if len(summers) > 0 {
		currentSummer = &summers[0]
	}
	list := real
	if currentSummer != nil {
		list = append([]reviewTermLite{*currentSummer}, real...)
	}
	if len(list) == 0 {
		return map[int64]bool{}
	}
	var current *reviewTermLite
	for i := range list {
		if list[i].isCurrent != nil && *list[i].isCurrent == 1 && reviewContainsToday(list[i], now) {
			current = &list[i]
			break
		}
	}
	if current == nil {
		for i := range list {
			if list[i].isCurrent != nil && *list[i].isCurrent == 1 {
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
		if list[i].id == current.id {
			startIdx = i
			break
		}
	}
	take := windowTerms
	if take < 0 {
		take = 0
	}
	take++
	out := map[int64]bool{}
	if startIdx < 0 {
		out[current.id] = true
		n := windowTerms
		if n < 0 {
			n = 0
		}
		for i := 0; i < n && i < len(list); i++ {
			out[list[i].id] = true
		}
		return out
	}
	for i := startIdx; i < startIdx+take && i < len(list); i++ {
		out[list[i].id] = true
	}
	return out
}

const sheetReviewWindowReason = "طبق آیین‌نامهٔ آموزشی، استاد موظف به نگهداری برگه تا یک نیمسال است و برگهٔ دروسِ نیمسال‌های قبل از مهلت نگهداری دیگر در دسترس نیست. در موارد خاص، آموزش می‌تواند برای شما پنجرهٔ بازبینی برگه باز کند."

// SheetReviewWindow ports isSheetReviewWindowOpen (fail-open on unknown).
func SheetReviewWindow(ctx context.Context, pool *pgxpool.Pool, settings numberSettings, studentID, termID int64) SheetReviewWindowInfo {
	windowTerms := 1
	if settings != nil {
		windowTerms = int(settings.GetNumber(ctx, "REVIEW_SHEET_WINDOW_TERMS", 1))
	}
	out := SheetReviewWindowInfo{WindowTerms: windowTerms}
	var grantUntil *time.Time
	err := pool.QueryRow(ctx, `
		select "validUntil" from review_window_grants
		 where "studentId" = $1 and "validUntil" > now()
		 order by "validUntil" desc limit 1`, studentID).Scan(&grantUntil)
	if err == nil && grantUntil != nil {
		out.OK = true
		out.Granted = true
		out.GrantUntil = grantUntil
		return out
	}
	var termUni *int64
	var found bool
	if err := pool.QueryRow(ctx, `select "universityId", true from academic_terms where id = $1 limit 1`, termID).Scan(&termUni, &found); err != nil {
		out.OK = true // unknown term → fail-open
		return out
	}
	allowed := allowedReviewTermIDs(ctx, pool, termUni, windowTerms)
	if len(allowed) == 0 {
		out.OK = true
		return out
	}
	if allowed[termID] {
		out.OK = true
		return out
	}
	reason := sheetReviewWindowReason
	out.Reason = &reason
	return out
}
