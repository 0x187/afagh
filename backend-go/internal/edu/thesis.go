// ═══ Thesis supervision quotas (0148) — port of lib/thesis/quota-engine.ts,
// team-engine.ts, cohort-engine.ts and admin/thesis-quotas/actions.ts ═══
package edu

import (
	"context"
	"errors"
	"fmt"
	"math"
	"regexp"
	"sort"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"backend-go/internal/session"
)

// ── Pure capacity logic (lib/thesis/types.ts) ──

// QuotaRemaining: unapproved quota (approvedCapacity == null) → 0.
func QuotaRemaining(approved *int, reserved, confirmed, legacy int) int {
	if approved == nil {
		return 0
	}
	r := *approved - reserved - confirmed - legacy
	if r < 0 {
		return 0
	}
	return r
}

// QuotaUsed is reserved + confirmed + legacy.
func QuotaUsed(reserved, confirmed, legacy int) int { return reserved + confirmed + legacy }

// ValidateContributionPercents ports validateContributionPercents.
func ValidateContributionPercents(items []TeamItem) error {
	if len(items) == 0 {
		return nil
	}
	anyPositive := false
	sum := 0.0
	for _, i := range items {
		if math.IsNaN(i.ContributionPercent) || math.IsInf(i.ContributionPercent, 0) ||
			i.ContributionPercent < 0 || i.ContributionPercent > 100 {
			return fmt.Errorf("درصد مشارکت «%s» باید بین ۰ تا ۱۰۰ باشد.", memberRoleLabel(i.Role))
		}
		p := math.Round(i.ContributionPercent*100) / 100
		if p > 0 {
			anyPositive = true
		}
		sum += p
	}
	if !anyPositive {
		return nil
	}
	if math.Abs(sum-100) > 0.01+1e-9 {
		return fmt.Errorf("جمع درصدهای مشارکت باید ۱۰۰ باشد (جمع فعلی: %v).", math.Round(sum*100)/100)
	}
	return nil
}

func memberRoleLabel(role string) string {
	switch role {
	case "SUPERVISOR":
		return "استاد راهنمای اول"
	case "CO_SUPERVISOR":
		return "استاد راهنمای دوم"
	case "ADVISOR_1":
		return "استاد مشاور اول"
	case "ADVISOR_2":
		return "استاد مشاور دوم"
	}
	return role
}

var supervisionMemberRoles = []string{"SUPERVISOR", "CO_SUPERVISOR", "ADVISOR_1", "ADVISOR_2"}

// ── Quota rows ──

type QuotaRow struct {
	ID                   int64   `json:"id"`
	UniversityID         int64   `json:"universityId"`
	AcademicYear         int     `json:"academicYear"`
	MajorID              int64   `json:"majorId"`
	MajorName            *string `json:"majorName"`
	SupervisorStaffID    int64   `json:"supervisorStaffId"`
	SupervisorName       *string `json:"supervisorName"`
	SupervisorUserID     *int64  `json:"supervisorUserId"`
	ProposedCapacity     int     `json:"proposedCapacity"`
	ApprovedCapacity     *int    `json:"approvedCapacity"`
	ReservedCount        int     `json:"reservedCount"`
	ConfirmedCount       int     `json:"confirmedCount"`
	LegacyConfirmedCount int     `json:"legacyConfirmedCount"`
	Remaining            int     `json:"remaining"`
	Used                 int     `json:"used"`
	Status               string  `json:"status"`
	IsLegacy             bool    `json:"isLegacy"`
	ProposedAt           *string `json:"proposedAt"`
	ReviewedAt           *string `json:"reviewedAt"`
	ReviewNote           *string `json:"reviewNote"`
	SupervisedCount      int     `json:"supervisedCount"`
}

const quotaSelect = `
	select q.id, q."universityId", q."academicYear", q."majorId", m.name,
	       q."supervisorStaffId",
	       nullif(trim(coalesce(u."firstName",'') || ' ' || coalesce(u."lastName",'')),''),
	       st."userId", q."proposedCapacity", q."approvedCapacity",
	       q."reservedCount", q."confirmedCount", q."legacyConfirmedCount",
	       q.status, q."isLegacy", q."proposedAt", q."reviewedAt", q."reviewNote",
	       (select count(distinct tr.id)::int
	          from thesis_supervision_requests tr
	          join thesis_supervision_members mem
	            on mem."requestId" = tr.id and mem."isActive" = 1
	         where mem."staffId" = q."supervisorStaffId"
	           and tr."majorId" = q."majorId"
	           and tr."academicYear" = q."academicYear"
	           and tr.status = 'CONFIRMED')
	  from thesis_supervisor_quotas q
	  left join majors m on m.id = q."majorId"
	  join staff st on st.id = q."supervisorStaffId"
	  left join users u on u.id = st."userId"`

func scanQuota(rows pgx.Rows) (QuotaRow, error) {
	var q QuotaRow
	var isLegacy int
	var proposedAt, reviewedAt *time.Time
	err := rows.Scan(&q.ID, &q.UniversityID, &q.AcademicYear, &q.MajorID, &q.MajorName,
		&q.SupervisorStaffID, &q.SupervisorName, &q.SupervisorUserID,
		&q.ProposedCapacity, &q.ApprovedCapacity, &q.ReservedCount, &q.ConfirmedCount,
		&q.LegacyConfirmedCount, &q.Status, &isLegacy, &proposedAt, &reviewedAt,
		&q.ReviewNote, &q.SupervisedCount)
	q.IsLegacy = isLegacy == 1
	q.ProposedAt = timeISO(proposedAt)
	q.ReviewedAt = timeISO(reviewedAt)
	q.Remaining = QuotaRemaining(q.ApprovedCapacity, q.ReservedCount, q.ConfirmedCount, q.LegacyConfirmedCount)
	q.Used = QuotaUsed(q.ReservedCount, q.ConfirmedCount, q.LegacyConfirmedCount)
	return q, err
}

// listQuotas ports listQuotas (major/supervisor/status filters optional).
func (s *Service) listQuotas(ctx context.Context, uniID int64, academicYear int, majorID, supervisorStaffID *int64, statuses []string) ([]QuotaRow, error) {
	rows, err := s.Pool.Query(ctx, quotaSelect+`
	 where q."universityId" = $1 and q."academicYear" = $2
	   and ($3::int is null or q."majorId" = $3)
	   and ($4::int is null or q."supervisorStaffId" = $4)
	   and ($5::text[] is null or q.status = any($5))
	 order by q."academicYear" desc, m.name asc, u."lastName" asc`,
		uniID, academicYear, majorID, supervisorStaffID, statuses)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []QuotaRow{}
	for rows.Next() {
		q, err := scanQuota(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, q)
	}
	return out, rows.Err()
}

func logQuotaEvent(ctx context.Context, tx pgx.Tx, uniID, quotaID int64, fromStatus *string, toStatus string, actorUserID int64, note *string) error {
	_, err := tx.Exec(ctx, `
		insert into thesis_quota_events ("universityId","quotaId","fromStatus","toStatus","actorUserId",note)
		values ($1,$2,$3,$4,$5,$6)`, uniID, quotaID, fromStatus, toStatus, actorUserID, note)
	return err
}

// proposeQuota ports proposeQuota.
func (s *Service) proposeQuota(ctx context.Context, uniID int64, academicYear int, majorID, supervisorStaffID int64, proposedCapacity int, requireApproval bool, actorUserID int64, note *string) (int64, error) {
	if proposedCapacity < 0 {
		return 0, errors.New("ظرفیت پیشنهادی باید عددی صفر یا بزرگ‌تر باشد.")
	}
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck

	var existingID int64
	var existingStatus string
	var reserved, confirmed, legacy int
	err = tx.QueryRow(ctx, `
		select id, status, "reservedCount", "confirmedCount", "legacyConfirmedCount"
		  from thesis_supervisor_quotas
		 where "universityId" = $1 and "academicYear" = $2 and "majorId" = $3 and "supervisorStaffId" = $4
		 for update`, uniID, academicYear, majorID, supervisorStaffID).
		Scan(&existingID, &existingStatus, &reserved, &confirmed, &legacy)
	nextStatus := "APPROVED"
	if requireApproval {
		nextStatus = "PROPOSED"
	}
	var approvedCap *int
	var reviewedBy *int64
	if !requireApproval {
		approvedCap = &proposedCapacity
		reviewedBy = &actorUserID
	}
	if err == nil {
		used := QuotaUsed(reserved, confirmed, legacy)
		if proposedCapacity < used {
			return 0, fmt.Errorf("ظرفیت پیشنهادی (%d) کمتر از مصرف فعلی (%d) است. ابتدا تکلیف درخواست‌های فعال را روشن کنید.", proposedCapacity, used)
		}
		if _, err := tx.Exec(ctx, `
			update thesis_supervisor_quotas set
			  "proposedCapacity" = $2, "approvedCapacity" = $3, status = $4,
			  "proposedByUserId" = $5, "proposedAt" = now(),
			  "reviewedByUserId" = $6,
			  "reviewedAt" = case when $6::int is null then null else now() end,
			  "reviewNote" = $7, "updatedAt" = now()
			where id = $1`, existingID, proposedCapacity, approvedCap, nextStatus, actorUserID, reviewedBy, note); err != nil {
			return 0, err
		}
		if existingStatus != nextStatus {
			if err := logQuotaEvent(ctx, tx, uniID, existingID, &existingStatus, nextStatus, actorUserID, note); err != nil {
				return 0, err
			}
		}
		return existingID, tx.Commit(ctx)
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return 0, err
	}
	var createdID int64
	if err := tx.QueryRow(ctx, `
		insert into thesis_supervisor_quotas
		  ("universityId","academicYear","majorId","supervisorStaffId","proposedCapacity",
		   "approvedCapacity",status,"proposedByUserId","proposedAt","reviewedByUserId","reviewedAt","reviewNote")
		values ($1,$2,$3,$4,$5,$6,$7,$8,now(),$9,case when $9::int is null then null else now() end,$10)
		returning id`, uniID, academicYear, majorID, supervisorStaffID, proposedCapacity,
		approvedCap, nextStatus, actorUserID, reviewedBy, note).Scan(&createdID); err != nil {
		return 0, err
	}
	if err := logQuotaEvent(ctx, tx, uniID, createdID, nil, nextStatus, actorUserID, note); err != nil {
		return 0, err
	}
	return createdID, tx.Commit(ctx)
}

// reviewQuota ports reviewQuota (only PROPOSED quotas are reviewable).
func (s *Service) reviewQuota(ctx context.Context, quotaID, uniID int64, decision string, approvedCapacity *int, actorUserID int64, note *string) error {
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	var qUni int64
	var status string
	var proposed, reserved, confirmed, legacy int
	err = tx.QueryRow(ctx, `
		select "universityId", status, "proposedCapacity", "reservedCount", "confirmedCount", "legacyConfirmedCount"
		  from thesis_supervisor_quotas where id = $1 for update`, quotaID).
		Scan(&qUni, &status, &proposed, &reserved, &confirmed, &legacy)
	if errors.Is(err, pgx.ErrNoRows) {
		return errors.New("سهمیه یافت نشد.")
	}
	if err != nil {
		return err
	}
	if qUni != uniID {
		return errors.New("سهمیه متعلق به دانشگاه دیگری است.")
	}
	if status != "PROPOSED" {
		return errors.New("فقط سهمیهٔ «در انتظار تأیید» قابل بررسی است.")
	}
	if decision == "REJECT" {
		if _, err := tx.Exec(ctx, `
			update thesis_supervisor_quotas set status='REJECTED', "approvedCapacity"=null,
			  "reviewedByUserId"=$2, "reviewedAt"=now(), "reviewNote"=$3, "updatedAt"=now()
			where id=$1`, quotaID, actorUserID, note); err != nil {
			return err
		}
		if err := logQuotaEvent(ctx, tx, qUni, quotaID, &status, "REJECTED", actorUserID, note); err != nil {
			return err
		}
		return tx.Commit(ctx)
	}
	approved := proposed
	if approvedCapacity != nil {
		approved = *approvedCapacity
	}
	if approved < 0 {
		return errors.New("ظرفیت تأییدشده باید عددی صفر یا بزرگ‌تر باشد.")
	}
	if used := QuotaUsed(reserved, confirmed, legacy); approved < used {
		return fmt.Errorf("ظرفیت تأییدشده (%d) کمتر از مصرف فعلی (%d) است.", approved, used)
	}
	if _, err := tx.Exec(ctx, `
		update thesis_supervisor_quotas set "approvedCapacity"=$2, status='APPROVED',
		  "reviewedByUserId"=$3, "reviewedAt"=now(), "reviewNote"=$4, "updatedAt"=now()
		where id=$1`, quotaID, approved, actorUserID, note); err != nil {
		return err
	}
	if err := logQuotaEvent(ctx, tx, qUni, quotaID, &status, "APPROVED", actorUserID, note); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// adjustQuotaCapacity ports adjustQuotaCapacity (note mandatory).
func (s *Service) adjustQuotaCapacity(ctx context.Context, quotaID, uniID int64, approvedCapacity int, actorUserID int64, note string) error {
	note = strings.TrimSpace(note)
	if note == "" {
		return errors.New("ثبت یادداشت/علت تغییر ظرفیت الزامی است.")
	}
	if approvedCapacity < 0 {
		return errors.New("ظرفیت تأییدشده نامعتبر است.")
	}
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	var qUni int64
	var status string
	var prevApproved *int
	var reserved, confirmed, legacy int
	err = tx.QueryRow(ctx, `
		select "universityId", status, "approvedCapacity", "reservedCount", "confirmedCount", "legacyConfirmedCount"
		  from thesis_supervisor_quotas where id = $1 for update`, quotaID).
		Scan(&qUni, &status, &prevApproved, &reserved, &confirmed, &legacy)
	if errors.Is(err, pgx.ErrNoRows) {
		return errors.New("سهمیه یافت نشد.")
	}
	if err != nil {
		return err
	}
	if qUni != uniID {
		return errors.New("سهمیه متعلق به دانشگاه دیگری است.")
	}
	if status != "APPROVED" {
		return errors.New("فقط سهمیهٔ تأییدشده قابل اصلاح ظرفیت است.")
	}
	if used := QuotaUsed(reserved, confirmed, legacy); approvedCapacity < used {
		return fmt.Errorf("ظرفیت جدید (%d) نمی‌تواند کمتر از میزان مصرف‌شده (%d) باشد.", approvedCapacity, used)
	}
	if _, err := tx.Exec(ctx, `
		update thesis_supervisor_quotas set "approvedCapacity"=$2, "reviewedByUserId"=$3,
		  "reviewedAt"=now(), "reviewNote"=$4, "updatedAt"=now() where id=$1`,
		quotaID, approvedCapacity, actorUserID, note); err != nil {
		return err
	}
	prev := "null"
	if prevApproved != nil {
		prev = fmt.Sprintf("%d", *prevApproved)
	}
	eventNote := fmt.Sprintf("[ADJUST_CAPACITY %s→%d] %s", prev, approvedCapacity, note)
	if err := logQuotaEvent(ctx, tx, qUni, quotaID, &status, status, actorUserID, &eventNote); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// ── Admin board (admin/thesis-quotas loadBoardAction) ──

type ThesisMajor struct {
	ID              int64  `json:"id"`
	Name            string `json:"name"`
	MajorCode       string `json:"majorCode"`
	DepartmentID    *int64 `json:"departmentId"`
	DepartmentName  string `json:"departmentName"`
	DegreeLevelCode string `json:"degreeLevelCode"`
	IsPostgraduate  bool   `json:"isPostgraduate"`
}

type ThesisProfessor struct {
	ID           int64  `json:"id"`
	Name         string `json:"name"`
	DepartmentID *int64 `json:"departmentId"`
	StaffCode    string `json:"staffCode"`
	AcademicRank string `json:"academicRank"`
}

type CohortSummary struct {
	MajorID        int64 `json:"majorId"`
	EntryYear      int   `json:"entryYear"`
	ActiveCount    int   `json:"activeCount"`
	RequestedCount int   `json:"requestedCount"`
	AssignedCount  int   `json:"assignedCount"`
	PendingCount   int   `json:"pendingCount"`
	NoActionCount  int   `json:"noActionCount"`
}

type ThesisBoard struct {
	AcademicYear        int               `json:"academicYear"`
	CurrentAcademicYear int               `json:"currentAcademicYear"`
	QuotaYearBasis      string            `json:"quotaYearBasis"`
	Role                string            `json:"role"`
	DefaultCapacity     int               `json:"defaultCapacity"`
	RequireApproval     bool              `json:"requireApproval"`
	Departments         []map[string]any  `json:"departments"`
	Majors              []ThesisMajor     `json:"majors"`
	Professors          []ThesisProfessor `json:"professors"`
	Quotas              []QuotaRow        `json:"quotas"`
	Requests            []AdminRequestRow `json:"requests"`
	Cohorts             []CohortSummary   `json:"cohorts"`
}

var degreePrefixRe = regexp.MustCompile(`(?i)^[A-Za-z]+-`)

// isPostgraduateDegree ports maghtaGroup(...) in {MS, PHD}.
func isPostgraduateDegree(code string) bool {
	m := strings.ToUpper(degreePrefixRe.ReplaceAllString(strings.TrimSpace(code), ""))
	switch m {
	case "3", "MS", "4", "6", "7", "8", "PHD":
		return true
	}
	return false
}

var thesisAdminRoles = []string{"ADMIN", "DEP_HEAD", "VICE_EDU", "EDU_EXPERT"}

// ThesisBoardData ports loadBoardAction. DEP_HEAD is scoped to own department.
func (s *Service) ThesisBoardData(ctx context.Context, user *session.User, uniCookie, termCookie string, academicYearIn int) (*ThesisBoard, error) {
	uniID, err := s.UniversityID(ctx, user, uniCookie)
	if err != nil {
		return nil, err
	}
	term := s.selectedTerm(ctx, uniID, termCookie)
	if term == nil || term.AcademicYear == nil {
		return nil, errors.New("سال تحصیلی ترم انتخاب‌شده مشخص نیست.")
	}
	currentYear := *term.AcademicYear
	academicYear := currentYear
	if academicYearIn > 1300 {
		academicYear = academicYearIn
	}
	role := ""
	for _, r := range []string{"ADMIN", "VICE_EDU", "DEP_HEAD", "EDU_EXPERT"} {
		if hasRole(user, r) {
			role = r
			break
		}
	}
	if role == "" && len(user.Roles) > 0 {
		role = user.Roles[0]
	}
	var depID *int64
	if role == "DEP_HEAD" {
		if me, err := s.staffOfUser(ctx, user.ID); err == nil {
			depID = me.DepartmentID
		}
	}

	board := &ThesisBoard{
		AcademicYear: academicYear, CurrentAcademicYear: currentYear, Role: role,
		Departments: []map[string]any{}, Majors: []ThesisMajor{}, Professors: []ThesisProfessor{},
		Quotas: []QuotaRow{}, Requests: []AdminRequestRow{}, Cohorts: []CohortSummary{},
	}
	mrows, err := s.Pool.Query(ctx, `
		select m.id, m.name, coalesce(m."majorCode",''), m."departmentId",
		       coalesce(d.name,''), coalesce(dlc.code,'')
		  from majors m
		  left join departments d on d.id = m."departmentId"
		  join degree_level_configs dlc on dlc.id = m."degreeLevelId"
		 where m."universityId" = $1 and ($2::int is null or m."departmentId" = $2)`, uniID, depID)
	if err != nil {
		return nil, err
	}
	depSeen := map[int64]string{}
	majorIDs := []int64{}
	for mrows.Next() {
		var m ThesisMajor
		if err := mrows.Scan(&m.ID, &m.Name, &m.MajorCode, &m.DepartmentID, &m.DepartmentName, &m.DegreeLevelCode); err != nil {
			mrows.Close()
			return nil, err
		}
		m.IsPostgraduate = isPostgraduateDegree(m.DegreeLevelCode)
		board.Majors = append(board.Majors, m)
		majorIDs = append(majorIDs, m.ID)
		if m.DepartmentID != nil && m.DepartmentName != "" {
			depSeen[*m.DepartmentID] = m.DepartmentName
		}
	}
	mrows.Close()
	for id, name := range depSeen {
		board.Departments = append(board.Departments, map[string]any{"id": id, "name": name})
	}
	sort.Slice(board.Departments, func(i, j int) bool {
		return board.Departments[i]["name"].(string) < board.Departments[j]["name"].(string)
	})

	srows, err := s.Pool.Query(ctx, `
		select st.id, trim(coalesce(u."firstName",'') || ' ' || coalesce(u."lastName",'')),
		       st."departmentId", coalesce(st."staffCode",''), coalesce(st."academicRank",'')
		  from staff st join users u on u.id = st."userId"
		 where st."universityId" = $1 and st."isActive" = 1
		   and ($2::int is null or st."departmentId" = $2)`, uniID, depID)
	if err != nil {
		return nil, err
	}
	for srows.Next() {
		var p ThesisProfessor
		if err := srows.Scan(&p.ID, &p.Name, &p.DepartmentID, &p.StaffCode, &p.AcademicRank); err != nil {
			srows.Close()
			return nil, err
		}
		board.Professors = append(board.Professors, p)
	}
	srows.Close()

	if quotas, err := s.listQuotas(ctx, uniID, academicYear, nil, nil, nil); err == nil {
		board.Quotas = quotas
	}
	if reqs, err := s.listAdminRequests(ctx, uniID, nil, nil); err == nil {
		for _, r := range reqs {
			if r.AcademicYear == academicYear {
				board.Requests = append(board.Requests, r)
			}
		}
	}
	board.DefaultCapacity = int(s.settingNumber(ctx, "THESIS_DEFAULT_SUPERVISOR_CAPACITY", 5))
	board.RequireApproval = s.settingBool(ctx, "THESIS_QUOTA_REQUIRE_APPROVAL", true)
	if s.setting(ctx, "THESIS_QUOTA_YEAR_BASIS", "ACADEMIC_YEAR") == "STUDENT_ENTRY_YEAR" {
		board.QuotaYearBasis = "STUDENT_ENTRY_YEAR"
	} else {
		board.QuotaYearBasis = "ACADEMIC_YEAR"
	}
	if cohorts, err := s.listCohortSummaries(ctx, uniID, majorIDs); err == nil {
		board.Cohorts = cohorts
	}
	return board, nil
}

// listCohortSummaries ports cohort-engine listCohortSummaries.
func (s *Service) listCohortSummaries(ctx context.Context, uniID int64, majorIDs []int64) ([]CohortSummary, error) {
	rows, err := s.Pool.Query(ctx, `
		select s."majorId", coalesce(s."entryYear",0), count(*)::int,
		  count(*) filter (where exists (
		    select 1 from thesis_supervision_requests r
		     where r."studentId" = s.id and r.status in ('SUBMITTED','SUPERVISOR_APPROVED','CONFIRMED')))::int,
		  count(*) filter (where exists (
		    select 1 from thesis_supervision_requests r
		     where r."studentId" = s.id and r.status = 'CONFIRMED')
		    or exists (
		    select 1 from thesis_progress tp
		     where tp."studentId" = s.id and tp."supervisorId" is not null))::int
		  from students s
		 where s."universityId" = $1 and s.status = 'ACTIVE' and s."majorId" is not null
		   and ($2::int[] is null or s."majorId" = any($2))
		 group by s."majorId", s."entryYear"`, uniID, majorIDs)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []CohortSummary{}
	for rows.Next() {
		var c CohortSummary
		if err := rows.Scan(&c.MajorID, &c.EntryYear, &c.ActiveCount, &c.RequestedCount, &c.AssignedCount); err != nil {
			return nil, err
		}
		c.PendingCount = c.RequestedCount - c.AssignedCount
		if c.PendingCount < 0 {
			c.PendingCount = 0
		}
		c.NoActionCount = c.ActiveCount - c.RequestedCount
		if c.NoActionCount < 0 {
			c.NoActionCount = 0
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

type CohortStudent struct {
	StudentID      int64   `json:"studentId"`
	StudentCode    string  `json:"studentCode"`
	StudentName    string  `json:"studentName"`
	MajorID        int64   `json:"majorId"`
	EntryYear      int     `json:"entryYear"`
	RequestStatus  *string `json:"requestStatus"`
	SupervisorName *string `json:"supervisorName"`
	State          string  `json:"state"`
}

// CohortState ports cohort-stats cohortState.
func CohortState(activeReqCount, confirmedReqCount int, hasAssignedSupervisor bool) string {
	if confirmedReqCount > 0 || hasAssignedSupervisor {
		return "ASSIGNED"
	}
	if activeReqCount > 0 {
		return "PENDING"
	}
	return "NONE"
}

// ThesisCohortStudents ports loadCohortStudentsAction.
func (s *Service) ThesisCohortStudents(ctx context.Context, user *session.User, uniCookie, termCookie string, majorID int64, entryYear int) ([]CohortStudent, error) {
	uniID, err := s.UniversityID(ctx, user, uniCookie)
	if err != nil {
		return nil, err
	}
	if majorID <= 0 {
		return nil, errors.New("شناسهٔ رشته نامعتبر است.")
	}
	if entryYear < 1300 || entryYear > 1600 {
		return nil, errors.New("سال ورودی نامعتبر است.")
	}
	rows, err := s.Pool.Query(ctx, `
		select s.id, coalesce(s."studentCode",''),
		       trim(coalesce(u."firstName",'') || ' ' || coalesce(u."lastName",'')),
		       s."majorId", coalesce(s."entryYear",0),
		       rq."activeReqCount", rq."confirmedReqCount", rq."latestStatus",
		       (tp."supervisorId" is not null),
		       nullif(trim(coalesce(su."firstName",'') || ' ' || coalesce(su."lastName",'')),'')
		  from students s
		  join users u on u.id = s."userId"
		  left join lateral (
		    select
		      count(*) filter (where r.status in ('SUBMITTED','SUPERVISOR_APPROVED','CONFIRMED'))::int as "activeReqCount",
		      count(*) filter (where r.status = 'CONFIRMED')::int as "confirmedReqCount",
		      (array_agg(r.status order by r."createdAt" desc nulls last, r.id desc))[1] as "latestStatus"
		    from thesis_supervision_requests r where r."studentId" = s.id
		  ) rq on true
		  left join lateral (
		    select tp."supervisorId" from thesis_progress tp
		     where tp."studentId" = s.id and tp."supervisorId" is not null
		     order by tp."updatedAt" desc nulls last limit 1
		  ) tp on true
		  left join staff sf on sf.id = coalesce(
		    (select r2."requestedSupervisorStaffId" from thesis_supervision_requests r2
		      where r2."studentId" = s.id and r2.status = 'CONFIRMED'
		      order by r2."createdAt" desc nulls last, r2.id desc limit 1),
		    (select r3."requestedSupervisorStaffId" from thesis_supervision_requests r3
		      where r3."studentId" = s.id and r3.status in ('SUBMITTED','SUPERVISOR_APPROVED')
		      order by r3."createdAt" desc nulls last, r3.id desc limit 1),
		    tp."supervisorId")
		  left join users su on su.id = sf."userId"
		 where s."universityId" = $1 and s.status = 'ACTIVE'
		   and s."majorId" = $2 and s."entryYear" = $3
		 order by trim(coalesce(u."firstName",'') || ' ' || coalesce(u."lastName",''))`,
		uniID, majorID, entryYear)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []CohortStudent{}
	for rows.Next() {
		var c CohortStudent
		var active, confirmed int
		var hasSup bool
		if err := rows.Scan(&c.StudentID, &c.StudentCode, &c.StudentName, &c.MajorID, &c.EntryYear,
			&active, &confirmed, &c.RequestStatus, &hasSup, &c.SupervisorName); err != nil {
			return nil, err
		}
		c.State = CohortState(active, confirmed, hasSup)
		out = append(out, c)
	}
	return out, rows.Err()
}

// ── Supervision team (team-engine.ts) ──

type TeamItem struct {
	StaffID             int64   `json:"staffId"`
	Role                string  `json:"role"`
	ContributionPercent float64 `json:"contributionPercent"`
	Name                *string `json:"name,omitempty"`
}

func (s *Service) listSupervisionTeam(ctx context.Context, studentID, uniID int64) ([]TeamItem, error) {
	rows, err := s.Pool.Query(ctx, `
		select mem."staffId", mem.role, mem."contributionPercent"::float8,
		       nullif(trim(coalesce(u."firstName",'') || ' ' || coalesce(u."lastName",'')),'')
		  from thesis_supervision_members mem
		  join thesis_progress tp on tp.id = mem."thesisProgressId"
		  join staff st on st.id = mem."staffId"
		  join users u on u.id = st."userId"
		 where tp."studentId" = $1 and mem."isActive" = 1 and mem."universityId" = $2`,
		studentID, uniID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []TeamItem{}
	for rows.Next() {
		var t TeamItem
		if err := rows.Scan(&t.StaffID, &t.Role, &t.ContributionPercent, &t.Name); err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

// ThesisTeamData ports loadSupervisionTeamAction.
func (s *Service) ThesisTeamData(ctx context.Context, user *session.User, uniCookie string, studentID int64) (map[string]any, error) {
	uniID, err := s.UniversityID(ctx, user, uniCookie)
	if err != nil {
		return nil, err
	}
	if studentID <= 0 {
		return nil, errors.New("شناسهٔ دانشجو نامعتبر است.")
	}
	team, err := s.listSupervisionTeam(ctx, studentID, uniID)
	if err != nil {
		team = []TeamItem{}
	}
	return map[string]any{
		"team":              team,
		"remunerationRials": s.settingNumber(ctx, "THESIS_SUPERVISION_REMUNERATION_RIALS", 0),
		"roles":             supervisionMemberRoles,
	}, nil
}

// ThesisTeamSave ports setSupervisionTeamAction + setSupervisionTeam.
func (s *Service) ThesisTeamSave(ctx context.Context, user *session.User, uniCookie string, studentID int64, items []TeamItem) ([]TeamItem, error) {
	if !hasRole(user, "ADMIN", "VICE_EDU", "EDU_EXPERT") {
		return nil, errors.New("فقط کارشناس/معاون آموزش یا مدیر سامانه می‌تواند تیمِ راهنمایی را تعیین کند.")
	}
	uniID, err := s.UniversityID(ctx, user, uniCookie)
	if err != nil {
		return nil, err
	}
	if studentID <= 0 {
		return nil, errors.New("شناسهٔ دانشجو نامعتبر است.")
	}
	filtered := []TeamItem{}
	for _, i := range items {
		if i.StaffID > 0 {
			filtered = append(filtered, i)
		}
	}
	items = filtered
	if len(items) == 0 {
		return nil, errors.New("تیمِ راهنمایی نمی‌تواند خالی باشد.")
	}
	if len(items) > len(supervisionMemberRoles) {
		return nil, errors.New("تعدادِ اعضای تیمِ راهنمایی بیش از حد مجاز است.")
	}
	supervisors := 0
	seenRoles := map[string]bool{}
	for _, i := range items {
		validRole := false
		for _, r := range supervisionMemberRoles {
			if i.Role == r {
				validRole = true
			}
		}
		if !validRole {
			return nil, errors.New("نقشِ عضوِ تیم نامعتبر است.")
		}
		if math.IsNaN(i.ContributionPercent) || i.ContributionPercent < 0 || i.ContributionPercent > 100 {
			return nil, errors.New("درصدِ مشارکت باید بین ۰ تا ۱۰۰ باشد.")
		}
		if i.Role == "SUPERVISOR" {
			supervisors++
		}
		if seenRoles[i.Role] {
			return nil, errors.New("هر نقش فقط یک بار در تیم قابل‌استفاده است.")
		}
		seenRoles[i.Role] = true
	}
	if supervisors != 1 {
		return nil, errors.New("تیمِ راهنمایی باید دقیقاً یک «استاد راهنما» داشته باشد.")
	}
	// hasFullContributions: sum must be 100 (team-engine rejects otherwise).
	sum := 0.0
	for _, i := range items {
		sum += i.ContributionPercent
	}
	if math.Abs(sum-100) > 0.01+1e-9 {
		return nil, fmt.Errorf("مجموعِ درصدهای مشارکت باید ۱۰۰ باشد (اکنون %v).", math.Round(sum*100)/100)
	}

	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck

	var progressID *int64
	_ = tx.QueryRow(ctx, `select id from thesis_progress where "studentId" = $1 limit 1`, studentID).Scan(&progressID)
	if progressID == nil {
		var auditID *int64
		_ = tx.QueryRow(ctx, `select id from graduation_audits where "studentId" = $1 limit 1`, studentID).Scan(&auditID)
		if auditID == nil {
			_ = tx.QueryRow(ctx, `
				insert into graduation_audits ("studentId","universityId","workflowStatus","thesisRequired")
				values ($1,$2,'CATALOG_REVIEW',1)
				on conflict do nothing returning id`, studentID, uniID).Scan(&auditID)
			if auditID == nil {
				_ = tx.QueryRow(ctx, `select id from graduation_audits where "studentId" = $1 limit 1`, studentID).Scan(&auditID)
			}
		}
		if auditID == nil {
			return nil, errors.New("پروندهٔ پایان‌نامه برای این دانشجو ایجاد نشد.")
		}
		_ = tx.QueryRow(ctx, `
			insert into thesis_progress ("auditId","studentId","universityId") values ($1,$2,$3)
			on conflict do nothing returning id`, *auditID, studentID, uniID).Scan(&progressID)
		if progressID == nil {
			_ = tx.QueryRow(ctx, `select id from thesis_progress where "studentId" = $1 limit 1`, studentID).Scan(&progressID)
		}
		if progressID == nil {
			return nil, errors.New("پروندهٔ پایان‌نامه برای این دانشجو ایجاد نشد.")
		}
	}

	staffIDs := make([]int64, 0, len(items))
	for _, i := range items {
		staffIDs = append(staffIDs, i.StaffID)
	}
	krows, err := tx.Query(ctx, `select id, "universityId", coalesce("isActive",0) from staff where id = any($1)`, staffIDs)
	if err != nil {
		return nil, err
	}
	known := 0
	for krows.Next() {
		var id int64
		var sUni *int64
		var isActive int
		if err := krows.Scan(&id, &sUni, &isActive); err != nil {
			krows.Close()
			return nil, err
		}
		known++
		if isActive != 1 {
			krows.Close()
			return nil, errors.New("یکی از اساتیدِ انتخاب‌شده غیرفعال است.")
		}
		if sUni != nil && *sUni != uniID {
			krows.Close()
			return nil, errors.New("یکی از اساتیدِ انتخاب‌شده مربوط به دانشگاهِ دیگری است.")
		}
	}
	krows.Close()
	if known != len(staffIDs) {
		return nil, errors.New("یکی از اساتیدِ انتخاب‌شده یافت نشد.")
	}

	erows, err := tx.Query(ctx, `
		select id, "staffId", role from thesis_supervision_members
		 where "thesisProgressId" = $1 and "isActive" = 1`, *progressID)
	if err != nil {
		return nil, err
	}
	type existingMember struct {
		id, staffID int64
		role        string
	}
	existing := []existingMember{}
	for erows.Next() {
		var e existingMember
		if err := erows.Scan(&e.id, &e.staffID, &e.role); err != nil {
			erows.Close()
			return nil, err
		}
		existing = append(existing, e)
	}
	erows.Close()
	keep := map[string]bool{}
	for _, i := range items {
		keep[fmt.Sprintf("%d:%s", i.StaffID, i.Role)] = true
	}
	for _, e := range existing {
		if !keep[fmt.Sprintf("%d:%s", e.staffID, e.role)] {
			if _, err := tx.Exec(ctx, `update thesis_supervision_members set "isActive" = 0 where id = $1`, e.id); err != nil {
				return nil, err
			}
		}
	}
	for _, i := range items {
		if _, err := tx.Exec(ctx, `
			insert into thesis_supervision_members
			  ("universityId","thesisProgressId","staffId",role,"contributionPercent","isActive")
			values ($1,$2,$3,$4,$5,1)
			on conflict ("thesisProgressId","staffId",role) do update
			  set "contributionPercent" = excluded."contributionPercent",
			      "isActive" = 1, "universityId" = excluded."universityId"`,
			uniID, *progressID, i.StaffID, i.Role, i.ContributionPercent); err != nil {
			return nil, err
		}
		if i.Role == "SUPERVISOR" {
			if _, err := tx.Exec(ctx, `
				update thesis_progress set "supervisorId" = $2, "updatedAt" = now() where id = $1`,
				*progressID, i.StaffID); err != nil {
				return nil, err
			}
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return s.listSupervisionTeam(ctx, studentID, uniID)
}

// ── Admin actions with role gates (actions.ts) ──

func (s *Service) thesisAdminScope(ctx context.Context, user *session.User, uniCookie, termCookie string) (int64, int, error) {
	uniID, err := s.UniversityID(ctx, user, uniCookie)
	if err != nil {
		return 0, 0, err
	}
	term := s.selectedTerm(ctx, uniID, termCookie)
	if term == nil || term.AcademicYear == nil {
		return 0, 0, errors.New("سال تحصیلی ترم انتخاب‌شده مشخص نیست.")
	}
	return uniID, *term.AcademicYear, nil
}

func (s *Service) ThesisProposeQuota(ctx context.Context, user *session.User, uniCookie, termCookie string, majorID, supervisorStaffID int64, proposedCapacity, academicYearIn int, note *string) (int64, error) {
	uniID, currentYear, err := s.thesisAdminScope(ctx, user, uniCookie, termCookie)
	if err != nil {
		return 0, err
	}
	academicYear := currentYear
	if academicYearIn > 1300 {
		academicYear = academicYearIn
	}
	if !hasRole(user, "ADMIN", "DEP_HEAD") {
		return 0, errors.New("فقط مدیر گروه یا مدیر سامانه می‌تواند سهمیه پیشنهاد دهد.")
	}
	requireApproval := s.settingBool(ctx, "THESIS_QUOTA_REQUIRE_APPROVAL", true)
	return s.proposeQuota(ctx, uniID, academicYear, majorID, supervisorStaffID, proposedCapacity, requireApproval, user.ID, note)
}

func (s *Service) ThesisReviewQuota(ctx context.Context, user *session.User, uniCookie, termCookie string, quotaID int64, decision string, approvedCapacity *int, note *string) error {
	uniID, _, err := s.thesisAdminScope(ctx, user, uniCookie, termCookie)
	if err != nil {
		return err
	}
	if !hasRole(user, "ADMIN", "VICE_EDU") {
		return errors.New("فقط معاون آموزش یا مدیر سامانه می‌تواند سهمیه را بررسی کند.")
	}
	return s.reviewQuota(ctx, quotaID, uniID, decision, approvedCapacity, user.ID, note)
}

func (s *Service) ThesisAdjustQuota(ctx context.Context, user *session.User, uniCookie, termCookie string, quotaID int64, approvedCapacity int, note string) error {
	uniID, _, err := s.thesisAdminScope(ctx, user, uniCookie, termCookie)
	if err != nil {
		return err
	}
	if !hasRole(user, "ADMIN", "VICE_EDU") {
		return errors.New("فقط معاون آموزش یا مدیر سامانه می‌تواند ظرفیت را اصلاح کند.")
	}
	return s.adjustQuotaCapacity(ctx, quotaID, uniID, approvedCapacity, user.ID, note)
}

func (s *Service) ThesisConfirmRequest(ctx context.Context, user *session.User, uniCookie, termCookie string, requestID int64, note *string) error {
	uniID, _, err := s.thesisAdminScope(ctx, user, uniCookie, termCookie)
	if err != nil {
		return err
	}
	if !hasRole(user, "ADMIN", "EDU_EXPERT", "VICE_EDU") {
		return errors.New("فقط کارشناس/معاون آموزش می‌تواند درخواست را نهایی کند.")
	}
	return s.confirmSupervisionRequest(ctx, requestID, uniID, user.ID, note)
}
