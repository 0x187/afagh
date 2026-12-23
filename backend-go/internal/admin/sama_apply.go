// ═══ Sama sync snapshot + apply + run — port of snapshot.ts/apply.ts
// and admin/sama-sync/actions.ts (plan is always rebuilt server-side;
// the browser never supplies a plan). ═══
package admin

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"strconv"
	"strings"

	"backend-go/internal/session"
)

// SamaSyncResult mirrors SamaSyncResult in actions.ts.
type SamaSyncResult struct {
	OK           bool           `json:"ok"`
	Error        string         `json:"error,omitempty"`
	Mode         string         `json:"mode,omitempty"`
	Markdown     string         `json:"markdown,omitempty"`
	Summary      string         `json:"summary,omitempty"`
	Stats        *SamaSyncStats `json:"stats,omitempty"`
	Inserted     int            `json:"inserted,omitempty"`
	GradesFilled int            `json:"gradesFilled,omitempty"`
}

func (s *Service) loadSamaSnapshot(ctx context.Context, universityID int64, termCode string) (*afaghSnapshot, error) {
	var termID int64
	err := s.DB.Pool.QueryRow(ctx,
		`select id from academic_terms where "universityId"=$1 and "termCode"=$2 limit 1`,
		universityID, termCode).Scan(&termID)
	if err != nil {
		return nil, nil // term not registered for this university
	}
	snap := &afaghSnapshot{UniversityID: universityID, TermCode: termCode, TermID: termID}

	rows, err := s.DB.Pool.Query(ctx,
		`select id, "studentCode", status from students where "universityId"=$1`, universityID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var st struct {
			ID          int64
			StudentCode string
			Status      string
		}
		var code, status *string
		if err := rows.Scan(&st.ID, &code, &status); err != nil {
			rows.Close()
			return nil, err
		}
		if code != nil {
			st.StudentCode = *code
		}
		if status != nil {
			st.Status = *status
		}
		snap.Students = append(snap.Students, st)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}

	rows, err = s.DB.Pool.Query(ctx, `
		select o.id, t."termCode", c.code, o."groupNumber", o."isActive", o."enrolledCount"
		  from course_offerings o
		  join courses c on c.id = o."courseId"
		  join academic_terms t on t.id = o."termId"
		 where o."termId" = $1 and (o."universityId" = $2 or o."universityId" is null)`,
		termID, universityID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var o afaghOfferingRow
		var termCode, courseCode *string
		var group, active, enrolled *int
		if err := rows.Scan(&o.ID, &termCode, &courseCode, &group, &active, &enrolled); err != nil {
			rows.Close()
			return nil, err
		}
		if termCode != nil {
			o.TermCode = *termCode
		}
		if courseCode != nil {
			o.CourseCode = *courseCode
		}
		if group != nil {
			o.GroupNumber = *group
		}
		if active != nil {
			o.IsActive = *active
		}
		if enrolled != nil {
			o.EnrolledCount = *enrolled
		}
		snap.Offerings = append(snap.Offerings, o)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}

	rows, err = s.DB.Pool.Query(ctx, `
		select e.id, e."studentId", e."offeringId", e.status, e."gradeValue"::text
		  from enrollments e
		  join course_offerings o on o.id = e."offeringId"
		 where o."termId" = $1 and (e."universityId" = $2 or e."universityId" is null)`,
		termID, universityID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var e afaghEnrollRow
		var status *string
		if err := rows.Scan(&e.ID, &e.StudentID, &e.OfferingID, &status, &e.GradeValue); err != nil {
			rows.Close()
			return nil, err
		}
		if status != nil {
			e.Status = *status
		}
		snap.Enrollments = append(snap.Enrollments, e)
	}
	rows.Close()
	return snap, rows.Err()
}

func samaGradeStatus(grade *float64) string {
	if grade == nil {
		return "PENDING"
	}
	return "FINALIZED"
}

// applySamaPlan ports applyPlan: insert-only + fill-empty, idempotent,
// one transaction, audit row with inserted IDs (no backup table).
func (s *Service) applySamaPlan(ctx context.Context, plan *samaPlan, actorUserID int64) (inserted, gradesFilled int, err error) {
	var inserts, fills []SamaSyncAction
	for _, a := range plan.Actions {
		switch {
		case a.Kind == "INSERT_ENROLLMENT":
			inserts = append(inserts, a)
		case a.Kind == "FILL_GRADE" && a.EnrollmentID > 0 && a.Grade != nil:
			fills = append(fills, a)
		}
	}
	if len(inserts) == 0 && len(fills) == 0 {
		return 0, 0, nil
	}
	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return 0, 0, err
	}
	defer tx.Rollback(ctx)

	var insertedIDs []int64
	touched := map[int64]bool{}
	for _, a := range inserts {
		var id int64
		err := tx.QueryRow(ctx, `
			insert into enrollments
			  ("studentId","offeringId",status,"gradeStatus","gradeValue",
			   "originalSamaCode","universityId","registeredAt")
			values ($1,$2,'REGISTERED',$3,$4,$5,$6,now())
			on conflict ("studentId","offeringId") do nothing
			returning id`,
			a.StudentID, a.OfferingID, samaGradeStatus(a.Grade), a.Grade,
			firstNonEmptyStr(a.OriginalSamaCode, a.CourseCode), plan.UniversityID).Scan(&id)
		if err == nil {
			inserted++
			insertedIDs = append(insertedIDs, id)
			touched[a.OfferingID] = true
		}
	}
	for _, a := range fills {
		var id int64
		err := tx.QueryRow(ctx, `
			update enrollments set "gradeValue"=$2, "gradeStatus"=$3
			 where id=$1 and "gradeValue" is null returning id`,
			a.EnrollmentID, *a.Grade, samaGradeStatus(a.Grade)).Scan(&id)
		if err == nil {
			gradesFilled++
			touched[a.OfferingID] = true
		}
	}
	if len(touched) > 0 {
		ids := make([]int64, 0, len(touched))
		for id := range touched {
			ids = append(ids, id)
		}
		// recountOfferings definition: REGISTERED + valid bypass reservations.
		if _, err := tx.Exec(ctx, `
			update course_offerings o set "enrolledCount" = sub.n
			  from (select x.id as id, (
			          (select count(*) from enrollments e2
			            where e2."offeringId"=x.id and e2.status='REGISTERED')
			        + (select count(*) from enroll_bypass_requests b
			            where b."offeringId"=x.id and b."seatReserved"=1
			              and b.status in ('PENDING_MANAGER','ESCALATED_EXPERT'))
			        )::int as n
			        from course_offerings x where x.id = any($1)) sub
			 where o.id = sub.id and o."enrolledCount" is distinct from sub.n`, ids); err != nil {
			return 0, 0, err
		}
	}

	if len(insertedIDs) > 2000 {
		insertedIDs = insertedIDs[:2000]
	}
	detailsMap := map[string]any{
		"termCode": plan.TermCode, "universityId": plan.UniversityID,
		"inserted": inserted, "gradesFilled": gradesFilled,
		"planActions": len(plan.Actions), "issues": len(plan.Issues),
		"insertedEnrollmentIds": insertedIDs,
	}
	detailsRaw, _ := json.Marshal(detailsMap)
	details := string(detailsRaw)
	var prev string
	_ = tx.QueryRow(ctx, `select coalesce(hash,'') from audit_logs order by id desc limit 1 for update`).Scan(&prev)
	h := sha256.Sum256([]byte(prev + "|SAMA_SYNC_APPLY|enrollments|0|" + details))
	if _, err := tx.Exec(ctx, `
		insert into audit_logs ("actorUserId",action,"entityType","entityId",details,"prevHash",hash)
		values ($1,'SAMA_SYNC_APPLY','enrollments',null,$2,$3,$4)`,
		actorUserID, details, prev, hex.EncodeToString(h[:])); err != nil {
		return 0, 0, err
	}
	if err := tx.Commit(ctx); err != nil {
		return 0, 0, err
	}
	return inserted, gradesFilled, nil
}

func firstNonEmptyStr(vals ...string) string {
	for _, v := range vals {
		if strings.TrimSpace(v) != "" {
			return v
		}
	}
	return ""
}

// RunSamaSync ports samaSyncAction: preview builds the plan + markdown;
// apply rebuilds the plan server-side from the same files and applies it.
func (s *Service) RunSamaSync(ctx context.Context, user *session.User, cookie string,
	mode, enc, termCode string, enrollFile, studentsFile []byte) (*SamaSyncResult, error) {
	uniID := s.UniversityID(ctx, user, cookie)
	if uniID == nil {
		return &SamaSyncResult{OK: false, Error: "دانشگاه فعال مشخص نیست."}, nil
	}
	if len(enrollFile) == 0 {
		return &SamaSyncResult{OK: false, Error: "فایل انتخاب واحد (TSV) انتخاب نشده است."}, nil
	}
	termCode = strings.TrimSpace(termCode)
	enrollText := samaDecodeBuffer(enrollFile, enc)
	rows, parsedTerm, warnings := parseSamaEnrollments(enrollText, termCode)
	if len(rows) == 0 {
		return &SamaSyncResult{OK: false, Error: "فایل انتخاب واحد هیچ ردیف معتبری نداشت."}, nil
	}
	term := termCode
	if term == "" {
		term = parsedTerm
	}
	if term == "" {
		return &SamaSyncResult{OK: false, Error: "کد ترم مشخص نیست (نه در فایل بود و نه انتخاب شد)."}, nil
	}
	var studentRows []SamaStudentRow
	if len(studentsFile) > 0 {
		var sw []string
		studentRows, sw = parseSamaStudents(samaDecodeBuffer(studentsFile, enc))
		warnings = append(warnings, sw...)
	}
	snapshot, err := s.loadSamaSnapshot(ctx, *uniID, term)
	if err != nil {
		return nil, err
	}
	if snapshot == nil {
		return &SamaSyncResult{OK: false,
			Error: fmt.Sprintf("ترم %s برای این دانشگاه در آفاق ثبت نشده است.", term)}, nil
	}
	plan := buildSamaPlan(samaSnapshot{
		TermCode: term, Enrollments: rows, Students: studentRows, Warnings: warnings,
	}, *snapshot)
	stats := plan.Stats

	if mode != "apply" {
		return &SamaSyncResult{OK: true, Mode: "preview",
			Markdown: samaPlanMarkdown(plan, "آپلود از صفحهٔ همگام‌سازی"),
			Summary:  samaPlanSummary(plan), Stats: &stats}, nil
	}
	if len(plan.Actions) == 0 {
		return &SamaSyncResult{OK: true, Mode: "apply", Stats: &stats,
			Summary: "هیچ عمل قابل اجرایی وجود نداشت — همه‌چیز از قبل همگام بود."}, nil
	}
	inserted, gradesFilled, err := s.applySamaPlan(ctx, plan, user.ID)
	if err != nil {
		return &SamaSyncResult{OK: false, Stats: &stats,
			Error: "اجرا شکست خورد و برگشت داده شد: " + err.Error()}, nil
	}
	return &SamaSyncResult{OK: true, Mode: "apply", Stats: &stats,
		Inserted: inserted, GradesFilled: gradesFilled,
		Summary: fmt.Sprintf("%s ثبت‌نام افزوده و %s نمره پر شد.",
			strconv.Itoa(inserted), strconv.Itoa(gradesFilled))}, nil
}
