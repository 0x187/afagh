package comms

// DB-backed enforcement gates ported from request-policy.ts,
// org-posts-gate.ts, term-windows.ts and the 0184 notification pref check.

import (
	"context"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

// AssertRequestPolicy mirrors assertRequestPolicyForSubmit.
// Returns "" when allowed (including no/inactive policy), else the Persian error.
func AssertRequestPolicy(ctx context.Context, pool *pgxpool.Pool, universityID *int64, processID, studentID int64, form map[string]any, now time.Time) string {
	if pool == nil || universityID == nil {
		return ""
	}
	var (
		windowStart, windowEnd     *time.Time
		maxCount, maxUnits         *int
		maxSemesters, smsMaxLength *int
		preventDup, isActive       int
		prereqCode                 *string
	)
	err := pool.QueryRow(ctx, `
		select "windowStartAt","windowEndAt","maxCountPerTerm","maxUnits","maxSemesters",
		       "smsMaxLength","preventDuplicateOpen","prereqProcessCode","isActive"
		  from request_policies where "universityId" = $1 and "processId" = $2 limit 1`,
		*universityID, processID).Scan(&windowStart, &windowEnd, &maxCount, &maxUnits,
		&maxSemesters, &smsMaxLength, &preventDup, &prereqCode, &isActive)
	if err != nil || isActive != 1 {
		return "" // no policy / inactive => allow (Next resolveRequestPolicy)
	}
	if windowStart != nil && now.Before(*windowStart) {
		return "بازۀ زمانی ثبت این درخواست هنوز شروع نشده است."
	}
	if windowEnd != nil && now.After(*windowEnd) {
		return "بازۀ زمانی ثبت این درخواست پایان یافته است."
	}
	var currentTermNo *int
	_ = pool.QueryRow(ctx, `select "currentTermNo" from students where id = $1`, studentID).Scan(&currentTermNo)
	if maxSemesters != nil && currentTermNo != nil && *currentTermNo > 0 && *currentTermNo > *maxSemesters {
		return fmt.Sprintf("ثبت این درخواست برای نیمسال %d مجاز نیست (حداکثر نیمسال مجاز: %d).", *currentTermNo, *maxSemesters)
	}
	if maxUnits != nil {
		if units := ExtractRequestedUnits(form); units != nil && *units > float64(*maxUnits) {
			return fmt.Sprintf("تعداد واحد درخواستی (%v) بیش از سقف مجاز (%d) است.", trimFloat(*units), *maxUnits)
		}
	}
	if smsMaxLength != nil {
		if n := ExtractMessageLength(form); n != nil && *n > *smsMaxLength {
			return fmt.Sprintf("طول پیام (%d) بیش از سقف مجاز (%d کاراکتر) است.", *n, *smsMaxLength)
		}
	}
	if preventDup == 1 {
		var dup int64
		if err := pool.QueryRow(ctx, `
			select id from student_requests
			 where "studentId" = $1 and "processId" = $2
			   and status in ('SUBMITTED','IN_REVIEW','RETURNED') limit 1`,
			studentID, processID).Scan(&dup); err == nil {
			return "شما یک درخواست باز (در جریان) برای این فرآیند دارید. پس از تعیین تکلیف آن می‌توانید درخواست جدید ثبت کنید."
		}
	}
	if maxCount != nil {
		var startDate, endDate *time.Time
		var termID int64
		if err := pool.QueryRow(ctx, `
			select id, "startDate", "endDate" from academic_terms
			 where "isCurrent" = 1 and "universityId" = $1 limit 1`,
			*universityID).Scan(&termID, &startDate, &endDate); err == nil {
			var n int
			_ = pool.QueryRow(ctx, `
				select count(*) from student_requests
				 where "studentId" = $1 and "processId" = $2
				   and status in ('SUBMITTED','IN_REVIEW','RETURNED','APPROVED','READY_TO_PRINT')
				   and ($3::timestamp is null or "createdAt" >= $3)
				   and ($4::timestamp is null or "createdAt" <= $4)`,
				studentID, processID, startDate, endDate).Scan(&n)
			if n >= *maxCount {
				return fmt.Sprintf("سقف تعداد درخواست این فرآیند در ترم جاری (%d) تکمیل شده است.", *maxCount)
			}
		}
	}
	if prereqCode != nil && *prereqCode != "" {
		var prereqID int64
		var prereqTitle string
		if err := pool.QueryRow(ctx, `select id, title from process_definitions where code = $1 limit 1`,
			*prereqCode).Scan(&prereqID, &prereqTitle); err != nil {
			return fmt.Sprintf("فرآیند پیش‌نیاز (%s) در سامانه تعریف نشده است.", *prereqCode)
		}
		var okID int64
		if err := pool.QueryRow(ctx, `
			select id from student_requests
			 where "studentId" = $1 and "processId" = $2 and status = 'APPROVED' limit 1`,
			studentID, prereqID).Scan(&okID); err != nil {
			return fmt.Sprintf("برای ثبت این درخواست باید ابتدا فرآیند «%s» با وضعیت تأیید نهایی داشته باشید.", prereqTitle)
		}
	}
	return ""
}

func trimFloat(f float64) string {
	s := fmt.Sprintf("%v", f)
	return s
}

// HasActivePost mirrors org-posts-gate.hasActivePost.
func HasActivePost(ctx context.Context, pool *pgxpool.Pool, userID, universityID, postID int64, now time.Time) bool {
	if pool == nil || userID <= 0 || universityID <= 0 || postID <= 0 {
		return false
	}
	rows, err := pool.Query(ctx, `
		select a."startsAt", a."endsAt", a."isActive"
		  from org_post_assignments a
		  join org_posts p on p.id = a."postId"
		 where a."userId" = $1 and a."universityId" = $2 and a."postId" = $3
		   and a."isActive" = 1 and p."universityId" = $2 and p."isActive" = 1`,
		userID, universityID, postID)
	if err != nil {
		return false
	}
	defer rows.Close()
	for rows.Next() {
		var starts time.Time
		var ends *time.Time
		var active int
		if rows.Scan(&starts, &ends, &active) == nil && IsAssignmentActiveAt(active, starts, ends, now) {
			return true
		}
	}
	return false
}

// AssertTermWindowOpen mirrors term-windows.assertWindowOpen.
// Missing scope => open (NO_WINDOW), admin override honoured when allowed.
func AssertTermWindowOpen(ctx context.Context, pool *pgxpool.Pool, universityID, termID *int64, kind, audience string, actorIsAdmin bool, now time.Time) (bool, string) {
	if pool == nil || universityID == nil || termID == nil {
		return true, "پنجره‌ای برای این بازه تعریف نشده است؛ دسترسی مطابق رفتار پیشین باز است."
	}
	rows, err := pool.Query(ctx, `
		select id, kind, audience, "startsAt", "endsAt", "allowAdminOverride", "isActive"
		  from term_windows
		 where "universityId" = $1 and "termId" = $2 and kind = $3 and "isActive" = 1
		 order by kind, "startsAt", id`, *universityID, *termID, kind)
	if err != nil {
		return true, ""
	}
	defer rows.Close()
	var windows []TermWindow
	for rows.Next() {
		var w TermWindow
		if rows.Scan(&w.ID, &w.Kind, &w.Audience, &w.StartsAt, &w.EndsAt, &w.AllowAdminOverride, &w.IsActive) == nil {
			windows = append(windows, w)
		}
	}
	res := EvaluateTermWindowGate(windows, kind, audience, now)
	if res.Open {
		return true, res.Message
	}
	if actorIsAdmin && res.AllowAdminOverride {
		return true, fmt.Sprintf("عبور ادمین با مجوز override (پنجرهٔ «%s» خارج از بازه بود).", kind)
	}
	return false, res.Message
}

// ExamEventsEnabled mirrors the 0184 pref check (default: enabled).
func ExamEventsEnabled(ctx context.Context, pool *pgxpool.Pool, userID int64) bool {
	if pool == nil {
		return true
	}
	var v int
	if err := pool.QueryRow(ctx, `select "examEvents" from user_notification_prefs where "userId" = $1`, userID).Scan(&v); err != nil {
		return true
	}
	return v != 0
}
