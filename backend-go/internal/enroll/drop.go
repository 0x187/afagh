// ═══ Drop course / emergency drop / waitlist promotion ═══
// Port of afagh-next src/app/student/actions.ts (dropCourseAction,
// emergencyDropAction, promoteFromWaitlist) + lib/enrollment-window.ts
// (DROP gate) + lib/add-drop-limit.ts + lib/enrollment-count.ts recount.
package enroll

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"backend-go/internal/finance"
	"backend-go/internal/jalali"
)

// seatCountSQL canonical enrolledCount definition (enrollment-count.ts):
// REGISTERED enrollments + reserved bypass seats still pending.
const seatCountSQL = `(
  (select count(*) from enrollments e
    where e."offeringId" = o.id and e.status = 'REGISTERED')
  + (select count(*) from enroll_bypass_requests b
    where b."offeringId" = o.id and b."seatReserved" = 1
      and b.status in ('PENDING_MANAGER', 'ESCALATED_EXPERT'))
)::int`

// recountOffering rewrites enrolledCount from the canonical definition.
func (s *Service) recountOffering(ctx context.Context, offeringID int64) {
	_, _ = s.DB.Pool.Exec(ctx, `
		update course_offerings as o set "enrolledCount" = `+seatCountSQL+`
		 where o.id = $1`, offeringID)
}

// faJalaliDateTime «۱۴۰۵/۰۹/۱۵ - ۱۴:۳۵» Tehran time (formatJalaliDateTime).
func faJalaliDateTime(t time.Time) string {
	loc, err := time.LoadLocation("Asia/Tehran")
	if err != nil {
		loc = time.FixedZone("IRST", 3*3600+30*60)
	}
	lt := t.In(loc)
	j := jalali.ToJalali(lt.Year(), int(lt.Month()), lt.Day())
	return faDigits(fmt.Sprintf("%04d/%02d/%02d - %02d:%02d", j.Y, j.M, j.D, lt.Hour(), lt.Minute()))
}

func faDigits(s string) string {
	r := strings.NewReplacer("0", "۰", "1", "۱", "2", "۲", "3", "۳", "4", "۴",
		"5", "۵", "6", "۶", "7", "۷", "8", "۸", "9", "۹")
	return r.Replace(s)
}

// assertDropWindow port of assertEnrollmentWrite(termId,'DROP'): only the
// [addDropStartDate, addDropEndDate] bounds; null bound = unrestricted;
// unreadable term fails closed.
func (s *Service) assertDropWindow(ctx context.Context, termID int64) error {
	var start, end *time.Time
	err := s.DB.Pool.QueryRow(ctx, `
		select "addDropStartDate", "addDropEndDate" from academic_terms where id = $1`,
		termID).Scan(&start, &end)
	if err != nil {
		return actionErr("نیمسال جاری فعال نیست.")
	}
	now := time.Now()
	if start != nil && now.Before(*start) {
		return actionErr(fmt.Sprintf("حذف و اضافه از %s آغاز می‌شود.", faJalaliDateTime(*start)))
	}
	if end != nil && now.After(*end) {
		return actionErr(fmt.Sprintf("مهلت حذف و اضافه در %s پایان یافت.", faJalaliDateTime(*end)))
	}
	return nil
}

// assertAddDropBudget port of add-drop-limit.ts: ADD_DROP_MAX_CHANGES
// (default 2, 0 = unlimited); drops + adds inside the add/drop window.
func (s *Service) assertAddDropBudget(ctx context.Context, studentID, termID int64) error {
	max := 2.0
	if s.Settings != nil {
		if raw, err := s.Settings.Get(ctx, "ADD_DROP_MAX_CHANGES"); err == nil && strings.TrimSpace(raw) != "" {
			if v, perr := strconv.ParseFloat(strings.TrimSpace(raw), 64); perr == nil {
				max = v
			} else {
				max = 0 // Number(raw) || 0 in Next: NaN → 0 → unlimited
			}
		}
	}
	if max < 0 {
		max = 0
	}
	if max == 0 {
		return nil
	}
	var start, end *time.Time
	err := s.DB.Pool.QueryRow(ctx, `
		select "addDropStartDate", "addDropEndDate" from academic_terms where id = $1`,
		termID).Scan(&start, &end)
	if err != nil || start == nil || end == nil {
		return nil
	}
	var drops, adds int
	_ = s.DB.Pool.QueryRow(ctx, `
		select count(*)::int from enrollments e
		  join course_offerings o on o.id = e."offeringId"
		 where e."studentId" = $1 and o."termId" = $2 and e.status = 'DROPPED'`,
		studentID, termID).Scan(&drops)
	_ = s.DB.Pool.QueryRow(ctx, `
		select count(*)::int from enrollments e
		  join course_offerings o on o.id = e."offeringId"
		 where e."studentId" = $1 and o."termId" = $2
		   and e.status in ('REGISTERED','PENDING_COUNCIL')
		   and e."registeredAt" >= $3 and e."registeredAt" <= $4`,
		studentID, termID, *start, *end).Scan(&adds)
	used := drops + adds
	if float64(used) >= max {
		return actionErr(fmt.Sprintf(
			"سقف حذف و اضافه (%s درس) تکمیل است — تاکنون %s تغییر ثبت شده است.",
			faNum(max), faNum(float64(used))))
	}
	return nil
}

// coreqNode logic-tree node: {"operator":"AND"|"OR","conditions":[{course:"code"},...]}
type coreqNode struct {
	Course     string      `json:"course"`
	Operator   string      `json:"operator"`
	Conditions []coreqNode `json:"conditions"`
}

// coreqStillSatisfied: is the dependent course's COREQ tree still satisfied
// without the dropped course? Non-course leaves are assumed satisfied.
func coreqStillSatisfied(node *coreqNode, droppedCode string, registeredCodes map[string]bool) bool {
	if node == nil {
		return true
	}
	op := strings.ToUpper(node.Operator)
	if op == "" {
		op = "AND"
	}
	results := make([]bool, 0, len(node.Conditions))
	for i := range node.Conditions {
		c := &node.Conditions[i]
		switch {
		case c.Operator != "":
			results = append(results, coreqStillSatisfied(c, droppedCode, registeredCodes))
		case c.Course != "":
			results = append(results, c.Course != droppedCode && registeredCodes[c.Course])
		default:
			results = append(results, true)
		}
	}
	if op == "OR" {
		for _, r := range results {
			if r {
				return true
			}
		}
		return false
	}
	for _, r := range results {
		if !r {
			return false
		}
	}
	return true
}

// appendEnrollAudit hash-chained audit_logs row inside tx (appendAudit parity).
func appendEnrollAudit(ctx context.Context, tx pgx.Tx, actorUserID int64, action string, entityID int64, details any) error {
	raw, _ := json.Marshal(details)
	iso := time.Now().UTC().Format("2006-01-02T15:04:05.000Z")
	h := sha256.Sum256([]byte("|" + action + "|" + strconv.FormatInt(entityID, 10) + "|" + iso))
	var prev string
	_ = tx.QueryRow(ctx, `select coalesce(hash,'') from audit_logs order by id desc limit 1`).Scan(&prev)
	_, err := tx.Exec(ctx, `
		insert into audit_logs ("actorUserId", action, "entityType", "entityId", details, "prevHash", hash)
		values ($1,$2,'enrollments',$3,$4,$5,$6)`,
		actorUserID, action, entityID, string(raw), prev, hex.EncodeToString(h[:]))
	return err
}

func (s *Service) notify(ctx context.Context, userID int64, eventCode string, payload map[string]any) {
	raw, _ := json.Marshal(payload)
	_, _ = s.DB.Pool.Exec(ctx, `
		insert into notifications ("userId","eventCode",payload) values ($1,$2,$3)`,
		userID, eventCode, string(raw))
}

// waitlistGateCheck: ACTIVE student + financial clearance + effective unit
// cap (fallback 20 on regulation-engine error). Returns "" when allowed.
func (s *Service) waitlistGateCheck(ctx context.Context, studentID, termID int64, courseUnits float64) string {
	var status string
	var universityID *int64
	err := s.DB.Pool.QueryRow(ctx, `
		select status, "universityId" from students where id = $1`, studentID).
		Scan(&status, &universityID)
	if err != nil {
		return "پروندهٔ دانشجویی یافت نشد."
	}
	if status != "ACTIVE" {
		return "وضعیت پروندهٔ دانشجویی شما فعال نیست؛ ارتقا از لیست انتظار انجام نشد."
	}
	if finErr := finance.NewPolicyEvaluator(s.DB.Pool, s.Settings).
		AssertFinancialClearance(ctx, studentID, termID, universityID); finErr != "" {
		return finErr
	}
	cap := 20.0
	if summary, err := EvaluateStudentRegulationStatus(ctx, s.DB.Pool, studentID, &termID); err == nil && summary != nil {
		cap = summary.EffectiveMaxUnits
	}
	var current float64
	_ = s.DB.Pool.QueryRow(ctx, `
		select coalesce(sum(c.units),0)::float8
		  from enrollments e
		  join course_offerings o on o.id = e."offeringId"
		  join courses c on c.id = o."courseId"
		 where e."studentId" = $1 and o."termId" = $2 and e.status = 'REGISTERED'`,
		studentID, termID).Scan(&current)
	if current+courseUnits > cap {
		return fmt.Sprintf("با افزودن این درس، سقف مجاز انتخاب واحد (%s واحد) در این ترم رد می‌شود.", faNum(cap))
	}
	return ""
}

const waitlistMaxCandidates = 5

// promoteFromWaitlist examines up to 5 waitlisted candidates in order; the
// first passing all gates is REGISTERED inside a capacity-locked tx.
// Blocked candidates stay waitlisted, get audit + notification.
// Returns the promoted student's first name (nil when nobody promoted).
func (s *Service) promoteFromWaitlist(ctx context.Context, actingUserID, offeringID, termID int64, courseTitle string) *string {
	rows, err := s.DB.Pool.Query(ctx, `
		select id, "studentId" from enrollments
		 where "offeringId" = $1 and status = 'WAITLISTED'
		 order by "waitlistPosition" asc nulls last, id asc
		 limit $2`, offeringID, waitlistMaxCandidates)
	if err != nil {
		return nil
	}
	type cand struct{ id, studentID int64 }
	candidates := []cand{}
	for rows.Next() {
		var c cand
		if err := rows.Scan(&c.id, &c.studentID); err == nil {
			candidates = append(candidates, c)
		}
	}
	rows.Close()
	if len(candidates) == 0 {
		return nil
	}
	var units float64
	_ = s.DB.Pool.QueryRow(ctx, `
		select c.units::float8 from course_offerings o
		  join courses c on c.id = o."courseId" where o.id = $1`, offeringID).Scan(&units)

	for _, c := range candidates {
		if reason := s.waitlistGateCheck(ctx, c.studentID, termID, units); reason != "" {
			tx, err := s.DB.Pool.Begin(ctx)
			if err == nil {
				_ = appendEnrollAudit(ctx, tx, actingUserID, "waitlist_promotion_blocked", c.id,
					map[string]any{"offeringId": offeringID, "termId": termID,
						"studentId": c.studentID, "reason": reason})
				var blockedUserID *int64
				_ = tx.QueryRow(ctx, `select "userId" from students where id = $1`,
					c.studentID).Scan(&blockedUserID)
				if blockedUserID != nil {
					payload, _ := json.Marshal(map[string]any{
						"course": courseTitle, "offeringId": offeringID, "reason": reason})
					_, _ = tx.Exec(ctx, `
						insert into notifications ("userId","eventCode",payload)
						values ($1,'WAITLIST_PROMOTION_BLOCKED',$2)`,
						*blockedUserID, string(payload))
				}
				_ = tx.Commit(ctx)
			}
			continue
		}

		promotedUserID, promotedName, ok := s.promoteCandidateTx(ctx, actingUserID, offeringID, termID, c.id, c.studentID)
		if !ok {
			continue // capacity filled meanwhile → next candidate
		}
		if s.WR != nil {
			s.WR.TakeSeat(ctx, offeringID)
		}
		s.recountOffering(ctx, offeringID)
		s.notify(ctx, promotedUserID, "WAITLIST_PROMOTED",
			map[string]any{"course": courseTitle, "offeringId": offeringID})
		return promotedName
	}
	return nil
}

func (s *Service) promoteCandidateTx(ctx context.Context, actingUserID, offeringID, termID, enrollmentID, studentID int64) (int64, *string, bool) {
	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return 0, nil, false
	}
	defer tx.Rollback(ctx)
	var capacity, enrolled int
	err = tx.QueryRow(ctx, `
		select capacity, "enrolledCount" from course_offerings where id = $1 for update`,
		offeringID).Scan(&capacity, &enrolled)
	if err != nil || enrolled >= capacity {
		return 0, nil, false
	}
	// Re-check the candidate is still waitlisted (concurrent promotion/drop).
	tag, err := tx.Exec(ctx, `
		update enrollments set status = 'REGISTERED', "waitlistPosition" = null
		 where id = $1 and status = 'WAITLISTED'`, enrollmentID)
	if err != nil || tag.RowsAffected() == 0 {
		return 0, nil, false
	}
	if _, err := tx.Exec(ctx, `
		update enrollments set "waitlistPosition" = "waitlistPosition" - 1
		 where "offeringId" = $1 and status = 'WAITLISTED'`, offeringID); err != nil {
		return 0, nil, false
	}
	if _, err := tx.Exec(ctx, `
		update course_offerings set "enrolledCount" = "enrolledCount" + 1 where id = $1`,
		offeringID); err != nil {
		return 0, nil, false
	}
	var userID int64
	var firstName *string
	err = tx.QueryRow(ctx, `
		select st."userId", u."firstName" from students st
		  join users u on u.id = st."userId" where st.id = $1`, studentID).
		Scan(&userID, &firstName)
	if err != nil {
		return 0, nil, false
	}
	if err := appendEnrollAudit(ctx, tx, actingUserID, "waitlist_promotion", enrollmentID,
		map[string]any{"offeringId": offeringID, "termId": termID, "studentId": studentID}); err != nil {
		return 0, nil, false
	}
	if err := tx.Commit(ctx); err != nil {
		return 0, nil, false
	}
	return userID, firstName, true
}

type dropRow struct {
	id         int64
	offeringID int64
	status     string
	title      string
	code       *string
	termID     int64
	emergency  int
	addDropEnd *time.Time
}

func (s *Service) loadOwnEnrollment(ctx context.Context, studentID, enrollmentID int64) (*dropRow, error) {
	var r dropRow
	err := s.DB.Pool.QueryRow(ctx, `
		select e.id, e."offeringId", e.status, c.title, c.code, o."termId",
		       coalesce(c."emergencyWithdrawal",0), t."addDropEndDate"
		  from enrollments e
		  join course_offerings o on o.id = e."offeringId"
		  join courses c on c.id = o."courseId"
		  join academic_terms t on t.id = o."termId"
		 where e.id = $1 and e."studentId" = $2`, enrollmentID, studentID).
		Scan(&r.id, &r.offeringID, &r.status, &r.title, &r.code, &r.termID,
			&r.emergency, &r.addDropEnd)
	if err != nil {
		return nil, actionErr("ثبت‌نام یافت نشد.")
	}
	return &r, nil
}

// DropResult mirrors Next {ok, promotedTo}.
type DropResult struct {
	PromotedTo *string `json:"promotedTo"`
}

// DropCourse port of dropCourseAction.
func (s *Service) DropCourse(ctx context.Context, userID, studentID, enrollmentID int64) (*DropResult, error) {
	row, err := s.loadOwnEnrollment(ctx, studentID, enrollmentID)
	if err != nil {
		return nil, err
	}
	if row.status != "REGISTERED" {
		return nil, actionErr("فقط دروس ثبت‌شده قابل حذف‌اند.")
	}
	if err := s.assertDropWindow(ctx, row.termID); err != nil {
		return nil, err
	}
	if err := s.assertAddDropBudget(ctx, studentID, row.termID); err != nil {
		return nil, err
	}
	// Corequisite ordering: dropping a course another registered course
	// depends on (COREQ tree) requires dropping the dependent first.
	if row.code != nil && *row.code != "" {
		if err := s.assertCoreqOrdering(ctx, studentID, row); err != nil {
			return nil, err
		}
	}
	tag, err := s.DB.Pool.Exec(ctx, `
		update enrollments set status = 'DROPPED'
		 where id = $1 and "studentId" = $2 and status = 'REGISTERED'`,
		row.id, studentID)
	if err != nil || tag.RowsAffected() == 0 {
		return nil, actionErr("فقط دروس ثبت‌شده قابل حذف‌اند.")
	}
	s.recountOffering(ctx, row.offeringID)
	if s.WR != nil {
		s.WR.ReleaseSeat(ctx, row.offeringID)
	}
	promoted := s.promoteFromWaitlist(ctx, userID, row.offeringID, row.termID, row.title)
	s.notify(ctx, userID, "COURSE_DROPPED",
		map[string]any{"course": row.title, "promoted": promoted})
	return &DropResult{PromotedTo: promoted}, nil
}

func (s *Service) assertCoreqOrdering(ctx context.Context, studentID int64, row *dropRow) error {
	rows, err := s.DB.Pool.Query(ctx, `
		select c.id, c.code, c.title
		  from enrollments e
		  join course_offerings o on o.id = e."offeringId"
		  join courses c on c.id = o."courseId"
		 where e."studentId" = $1 and o."termId" = $2
		   and e.status in ('REGISTERED','PENDING_COUNCIL')`, studentID, row.termID)
	if err != nil {
		return nil
	}
	registeredCodes := map[string]bool{}
	otherIDs := []int64{}
	for rows.Next() {
		var id int64
		var code, title *string
		if err := rows.Scan(&id, &code, &title); err != nil {
			continue
		}
		if code != nil && *code == *row.code {
			continue
		}
		if code != nil {
			registeredCodes[*code] = true
		}
		otherIDs = append(otherIDs, id)
	}
	rows.Close()
	if len(otherIDs) == 0 {
		return nil
	}
	rrows, err := s.DB.Pool.Query(ctx, `
		select r."logicTree", c.title
		  from course_rules r
		  join courses c on c.id = r."courseId"
		 where r."ruleType" = 'COREQ' and r."courseId" = any($1)
		   and r."logicTree" ilike '%' || $2 || '%'`, otherIDs, *row.code)
	if err != nil {
		return nil
	}
	defer rrows.Close()
	for rrows.Next() {
		var treeText, title *string
		if err := rrows.Scan(&treeText, &title); err != nil || treeText == nil {
			continue
		}
		var tree coreqNode
		if err := json.Unmarshal([]byte(*treeText), &tree); err != nil {
			continue // invalid tree ignored, as in Next
		}
		if !coreqStillSatisfied(&tree, *row.code, registeredCodes) {
			depTitle := ""
			if title != nil {
				depTitle = *title
			}
			return actionErr(fmt.Sprintf(
				"ابتدا درس وابسته «%s» را حذف کنید؛ حذف «%s» بدون آن مجاز نیست.",
				depTitle, row.title))
		}
	}
	return nil
}

// EmergencyDrop port of emergencyDropAction. Returns promoted first name.
func (s *Service) EmergencyDrop(ctx context.Context, userID, studentID, enrollmentID int64) (*DropResult, error) {
	if s.Settings == nil || !s.Settings.GetBool(ctx, "EMERGENCY_WITHDRAW_OPEN") {
		return nil, actionErr("حذف اضطراری در حال حاضر غیرفعال است؛ با ادارهٔ آموزش هماهنگ کنید.")
	}
	row, err := s.loadOwnEnrollment(ctx, studentID, enrollmentID)
	if err != nil {
		return nil, err
	}
	if row.status != "REGISTERED" {
		return nil, actionErr("فقط دروس ثبت‌شده قابل حذف اضطراری‌اند.")
	}
	if row.emergency == 0 {
		return nil, actionErr("این درس مجوز حذف اضطراری ندارد.")
	}
	if row.addDropEnd != nil && !time.Now().After(*row.addDropEnd) {
		return nil, actionErr("هنوز در مهلت حذف و اضافه هستید؛ از حذف معمولی استفاده کنید.")
	}
	tag, err := s.DB.Pool.Exec(ctx, `
		update enrollments set status = 'DROPPED', "emergencyWithdrawal" = 1
		 where id = $1 and "studentId" = $2 and status = 'REGISTERED'`,
		row.id, studentID)
	if err != nil || tag.RowsAffected() == 0 {
		return nil, actionErr("فقط دروس ثبت‌شده قابل حذف اضطراری‌اند.")
	}
	_, _ = s.DB.Pool.Exec(ctx, `
		update course_offerings set "enrolledCount" = greatest("enrolledCount" - 1, 0)
		 where id = $1`, row.offeringID)
	if s.WR != nil {
		s.WR.ReleaseSeat(ctx, row.offeringID)
	}
	s.recountOffering(ctx, row.offeringID)
	promoted := s.promoteFromWaitlist(ctx, userID, row.offeringID, row.termID, row.title)
	s.notify(ctx, userID, "EMERGENCY_DROP",
		map[string]any{"course": row.title, "promoted": promoted})
	return &DropResult{PromotedTo: promoted}, nil
}

// RegisteredEnrollment is one row of the student's current-term enrollments
// for the drop / emergency-drop UI.
type RegisteredEnrollment struct {
	EnrollmentID        int64   `json:"enrollmentId"`
	OfferingID          int64   `json:"offeringId"`
	Code                string  `json:"code"`
	Title               string  `json:"title"`
	Units               float64 `json:"units"`
	Group               int     `json:"group"`
	Status              string  `json:"status"`
	WaitlistPosition    *int    `json:"waitlistPosition"`
	EmergencyWithdrawal bool    `json:"emergencyWithdrawal"`
}

// loadRegisteredEnrollments current-term REGISTERED/WAITLISTED/PENDING_COUNCIL rows.
func (s *Service) loadRegisteredEnrollments(ctx context.Context, studentID, termID int64) []RegisteredEnrollment {
	rows, err := s.DB.Pool.Query(ctx, `
		select e.id, e."offeringId", coalesce(c.code,''), c.title, c.units::float8,
		       coalesce(o."groupNumber",0), e.status, e."waitlistPosition",
		       coalesce(c."emergencyWithdrawal",0)
		  from enrollments e
		  join course_offerings o on o.id = e."offeringId"
		  join courses c on c.id = o."courseId"
		 where e."studentId" = $1 and o."termId" = $2
		   and e.status in ('REGISTERED','WAITLISTED','PENDING_COUNCIL')
		 order by c.title, e.id`, studentID, termID)
	if err != nil {
		return []RegisteredEnrollment{}
	}
	defer rows.Close()
	out := []RegisteredEnrollment{}
	for rows.Next() {
		var r RegisteredEnrollment
		var emergency int
		if err := rows.Scan(&r.EnrollmentID, &r.OfferingID, &r.Code, &r.Title, &r.Units,
			&r.Group, &r.Status, &r.WaitlistPosition, &emergency); err == nil {
			r.EmergencyWithdrawal = emergency != 0
			out = append(out, r)
		}
	}
	return out
}
