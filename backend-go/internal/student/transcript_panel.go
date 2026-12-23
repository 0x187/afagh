// ═══ Transcript approval / supervision team / grade-objection panel data —
// port of the TranscriptView.tsx server block (VALID_TRANSCRIPT requests,
// thesis supervision print lines, GradeObjectionPanel terms+existing). ═══
package student

import (
	"context"
	"sort"
	"strings"
	"time"

	"backend-go/internal/onlineexam"
)

// TranscriptApproval is the VALID_TRANSCRIPT request state: QR is issued
// only after expert approval; pending keeps its tracking code.
type TranscriptApproval struct {
	Approved            bool    `json:"approved"`
	ApprovedRequestID   *int64  `json:"approvedRequestId"`
	PendingTrackingCode *string `json:"pendingTrackingCode"`
}

// SupervisionLine is one thesis supervision print line.
type SupervisionLine struct {
	Role  string `json:"role"`
	Label string `json:"label"`
	Name  string `json:"name"`
}

var supervisionRoleLabels = map[string]string{
	"SUPERVISOR":    "استاد راهنمای اول",
	"CO_SUPERVISOR": "استاد راهنمای دوم",
	"ADVISOR_1":     "استاد مشاور اول",
	"ADVISOR_2":     "استاد مشاور دوم",
}

var supervisionRoleOrder = map[string]int{
	"SUPERVISOR": 0, "CO_SUPERVISOR": 1, "ADVISOR_1": 2, "ADVISOR_2": 3,
}

// transcriptApproval loads VALID_TRANSCRIPT requests (newest first):
// first APPROVED wins; first non-approved/non-rejected is pending.
func (s *Service) transcriptApproval(ctx context.Context, studentID int64) TranscriptApproval {
	out := TranscriptApproval{}
	rows, err := s.Pool.Query(ctx, `
		select sr.id, sr.status, sr."trackingCode"
		  from student_requests sr
		  join process_definitions pd on pd.id = sr."processId"
		 where pd.code = 'VALID_TRANSCRIPT' and sr."studentId" = $1
		 order by sr.id desc`, studentID)
	if err != nil {
		return out
	}
	defer rows.Close()
	for rows.Next() {
		var id int64
		var status string
		var tracking *string
		if err := rows.Scan(&id, &status, &tracking); err != nil {
			continue
		}
		if status == "APPROVED" && !out.Approved {
			out.Approved = true
			rid := id
			out.ApprovedRequestID = &rid
		}
		if status != "APPROVED" && status != "REJECTED" && out.PendingTrackingCode == nil {
			out.PendingTrackingCode = tracking
		}
	}
	return out
}

// issuerUserIDOfRequest ports issuerUserIdOfRequest (latest APPROVE actor).
func (s *Service) issuerUserIDOfRequest(ctx context.Context, requestID int64) *int64 {
	var uid *int64
	_ = s.Pool.QueryRow(ctx, `
		select st."userId"
		  from request_step_logs l
		  join staff st on st.id = l."actorStaffId"
		 where l."requestId" = $1 and l.action = 'APPROVE'
		 order by l."completedAt" desc limit 1`, requestID).Scan(&uid)
	return uid
}

// supervisionLines ports listSupervisionTeam + teamPrintLines; by default
// only the first supervisor prints (THESIS_TRANSCRIPT_PRINT_TEAM opts in
// to the full team).
func (s *Service) supervisionLines(ctx context.Context, studentID int64) []SupervisionLine {
	rows, err := s.Pool.Query(ctx, `
		select mem.role, coalesce(u."firstName" || ' ' || u."lastName", '')
		  from thesis_supervision_members mem
		  join thesis_progress tp on tp.id = mem."thesisProgressId"
		  join staff st on st.id = mem."staffId"
		  join users u on u.id = st."userId"
		 where tp."studentId" = $1 and mem."isActive" = 1`, studentID)
	if err != nil {
		return []SupervisionLine{}
	}
	defer rows.Close()
	lines := []SupervisionLine{}
	for rows.Next() {
		var role, name string
		if err := rows.Scan(&role, &name); err != nil {
			continue
		}
		name = strings.TrimSpace(name)
		if name == "" {
			continue
		}
		label := supervisionRoleLabels[role]
		if label == "" {
			label = role
		}
		lines = append(lines, SupervisionLine{Role: role, Label: label, Name: name})
	}
	sort.SliceStable(lines, func(i, j int) bool {
		return supervisionRoleOrder[lines[i].Role] < supervisionRoleOrder[lines[j].Role]
	})
	printFull := s.Settings != nil && s.Settings.GetBool(ctx, "THESIS_TRANSCRIPT_PRINT_TEAM")
	if !printFull {
		filtered := []SupervisionLine{}
		for _, l := range lines {
			if l.Role == "SUPERVISOR" {
				filtered = append(filtered, l)
			}
		}
		lines = filtered
	}
	if lines == nil {
		lines = []SupervisionLine{}
	}
	return lines
}

// ── Grade-objection / sheet-review panel ──

type ObjectionRequestState struct {
	ID              int64    `json:"id"`
	Kind            string   `json:"kind"`
	Status          string   `json:"status"`
	ReasonText      string   `json:"reasonText"`
	ProfessorReply  *string  `json:"professorReply"`
	ProposedTotal   *float64 `json:"proposedTotal"`
	RegradeNote     *string  `json:"regradeNote"`
	CouncilDecision *string  `json:"councilDecision"`
	CouncilNote     *string  `json:"councilNote"`
	CreatedAt       string   `json:"createdAt"`
}

type ObjectionExisting struct {
	Objection *ObjectionRequestState `json:"objection,omitempty"`
	Review    *ObjectionRequestState `json:"review,omitempty"`
}

type ReviewWindowState struct {
	OK          bool    `json:"ok"`
	Granted     bool    `json:"granted"`
	GrantUntil  *string `json:"grantUntil"`
	WindowTerms int     `json:"windowTerms"`
}

type ObjectionRow struct {
	EnrollmentID int64              `json:"enrollmentId"`
	Code         string             `json:"code"`
	Title        string             `json:"title"`
	Grade        *float64           `json:"grade"`
	GradeStatus  *string            `json:"gradeStatus"`
	HasGrade     bool               `json:"hasGrade"`
	IsFinalized  bool               `json:"isFinalized"`
	IsEquivRow   bool               `json:"isEquivRow"`
	ReviewWindow *ReviewWindowState `json:"reviewWindow"`
}

type ObjectionTerm struct {
	TermTitle string         `json:"termTitle"`
	TermCode  string         `json:"termCode"`
	IsCurrent bool           `json:"isCurrent"`
	Rows      []ObjectionRow `json:"rows"`
}

type GradeObjectionPanelData struct {
	Terms    []ObjectionTerm              `json:"terms"`
	Existing map[int64]*ObjectionExisting `json:"existing"`
}

// objectionExisting loads the student's review requests for the given
// enrollments; newest per kind wins (reference).
func (s *Service) objectionExisting(ctx context.Context, studentID int64, enrollmentIDs []int64) map[int64]*ObjectionExisting {
	out := map[int64]*ObjectionExisting{}
	if len(enrollmentIDs) == 0 {
		return out
	}
	rows, err := s.Pool.Query(ctx, `
		select id, "enrollmentId", kind, status, "reasonText", "professorReply",
		       "proposedTotal"::float8, "regradeNote", "councilDecision", "councilNote", "createdAt"
		  from online_exam_review_requests
		 where "studentId" = $1 and "enrollmentId" = any($2)
		 order by id desc`, studentID, enrollmentIDs)
	if err != nil {
		return out
	}
	defer rows.Close()
	for rows.Next() {
		var st ObjectionRequestState
		var enrollmentID int64
		var createdAt time.Time
		if err := rows.Scan(&st.ID, &enrollmentID, &st.Kind, &st.Status, &st.ReasonText,
			&st.ProfessorReply, &st.ProposedTotal, &st.RegradeNote,
			&st.CouncilDecision, &st.CouncilNote, &createdAt); err != nil {
			continue
		}
		if st.Kind != "OBJECTION" {
			st.Kind = "REVIEW"
		}
		st.CreatedAt = createdAt.UTC().Format(time.RFC3339)
		cur := out[enrollmentID]
		if cur == nil {
			cur = &ObjectionExisting{}
			out[enrollmentID] = cur
		}
		cp := st
		if st.Kind == "OBJECTION" && cur.Objection == nil {
			cur.Objection = &cp
		}
		if st.Kind == "REVIEW" && cur.Review == nil {
			cur.Review = &cp
		}
	}
	return out
}

// sheetReviewWindowState wraps onlineexam.SheetReviewWindow for one term.
func (s *Service) sheetReviewWindowState(ctx context.Context, studentID, termID int64) *ReviewWindowState {
	info := onlineexam.SheetReviewWindow(ctx, s.Pool, s.Settings, studentID, termID)
	state := &ReviewWindowState{OK: info.OK, Granted: info.Granted, WindowTerms: info.WindowTerms}
	if info.GrantUntil != nil {
		v := info.GrantUntil.UTC().Format(time.RFC3339)
		state.GrantUntil = &v
	}
	return state
}

// panelExtra carries per-enrollment panel inputs from the transcript query.
type panelExtra struct {
	samaCode          *string
	offeringFinalized bool
}

var equivSamaCodes = map[string]bool{"3": true, "16": true, "17": true, "32": true}

// buildObjectionPanel assembles objectionTerms + existing (reference):
// terms follow the transcript's academic-year order; review window is
// resolved once per term.
func (s *Service) buildObjectionPanel(ctx context.Context, studentID int64, years []AcademicYearBlock, extras map[int64]panelExtra) GradeObjectionPanelData {
	terms := []ObjectionTerm{}
	enrollmentIDs := []int64{}
	windowByTerm := map[int64]*ReviewWindowState{}
	for _, year := range years {
		for _, term := range year.Terms {
			window, ok := windowByTerm[term.TermID]
			if !ok {
				window = s.sheetReviewWindowState(ctx, studentID, term.TermID)
				windowByTerm[term.TermID] = window
			}
			rows := []ObjectionRow{}
			for _, r := range term.Rows {
				extra := extras[r.EnrollmentID]
				isFinalized := (r.GradeStatus != nil && *r.GradeStatus == "FINALIZED") || extra.offeringFinalized
				isEquiv := r.Status == "EQUIV_PASSED" ||
					(extra.samaCode != nil && equivSamaCodes[*extra.samaCode])
				rows = append(rows, ObjectionRow{
					EnrollmentID: r.EnrollmentID,
					Code:         r.Code,
					Title:        r.Title,
					Grade:        r.Grade,
					GradeStatus:  r.GradeStatus,
					HasGrade:     r.Grade != nil,
					IsFinalized:  isFinalized,
					IsEquivRow:   isEquiv,
					ReviewWindow: window,
				})
				enrollmentIDs = append(enrollmentIDs, r.EnrollmentID)
			}
			title := term.Title
			if title == "" {
				title = term.DisplayTitle
			}
			terms = append(terms, ObjectionTerm{
				TermTitle: title,
				TermCode:  term.DisplayYear + "/" + term.Semester,
				IsCurrent: term.IsCurrent,
				Rows:      rows,
			})
		}
	}
	return GradeObjectionPanelData{
		Terms:    terms,
		Existing: s.objectionExisting(ctx, studentID, enrollmentIDs),
	}
}
