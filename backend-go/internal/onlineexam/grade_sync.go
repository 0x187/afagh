package onlineexam

import (
	"context"
	"errors"
	"fmt"
	"math"
	"strings"

	"github.com/jackc/pgx/v5"

	"backend-go/internal/session"
)

var componentField = map[string]string{
	"MIDTERM": "midtermScore", "FINAL": "finalExamScore", "HOMEWORK": "homeworkScore",
	"PARTICIPATION": "participationScore", "PRACTICAL": "practicalScore",
}
var componentMax = map[string]float64{
	"midtermScore": 5, "finalExamScore": 10, "homeworkScore": 3, "participationScore": 2, "practicalScore": 0,
}

func normalizeGradeSyncMode(m string) string {
	m = strings.ToUpper(strings.TrimSpace(m))
	if m == "MANUAL_APPLY" || m == "AUTO" {
		return m
	}
	return "REPORT_ONLY"
}

// applySyncRowToTranscript writes one component and recomputes gradeValue as DRAFT.
func applySyncRowToTranscript(ctx context.Context, tx pgx.Tx, enrollmentID int64, component string, score20 *float64, actorID int64, reason string) (*float64, error) {
	field, ok := componentField[strings.ToUpper(component)]
	if !ok {
		return nil, errors.New("جزء کارنامه برای این آزمون تعیین نشده است (gradeComponent=NONE).")
	}
	if score20 == nil || math.IsNaN(*score20) || *score20 < 0 || *score20 > 20 {
		return nil, errors.New("نمرهٔ آزمون خارج از بازهٔ ۰ تا ۲۰ است.")
	}
	max := componentMax[field]
	if max <= 0 {
		return nil, errors.New("بارم این جزء صفر است؛ اعمال نمره ممکن نیست.")
	}
	var studentID, offeringID int64
	var gradeValue, mid, fin, hw, part, prac *float64
	var gradeStatus string
	err := tx.QueryRow(ctx, `select "studentId","offeringId","gradeValue"::float8,"gradeStatus",
		"midtermScore"::float8,"finalExamScore"::float8,"homeworkScore"::float8,
		"participationScore"::float8,"practicalScore"::float8
		from enrollments where id=$1 for update`, enrollmentID).
		Scan(&studentID, &offeringID, &gradeValue, &gradeStatus, &mid, &fin, &hw, &part, &prac)
	if err != nil {
		return nil, errors.New("ردیف ثبت‌نام پیدا نشد.")
	}
	if strings.ToUpper(gradeStatus) == "FINALIZED" {
		return nil, errors.New("نمرهٔ این دانشجو قطعی شده است؛ تغییر خودکار مجاز نیست.")
	}
	fieldValue := round2(*score20 / 20 * max)
	vals := map[string]*float64{"midtermScore": mid, "finalExamScore": fin, "homeworkScore": hw, "participationScore": part, "practicalScore": prac}
	vals[field] = &fieldValue
	total := 0.0
	for f, v := range vals {
		if v != nil {
			total += math.Min(*v, componentMax[f])
		}
	}
	newGrade := round2(total)
	if _, err := tx.Exec(ctx, fmt.Sprintf(`update enrollments set %q=$2, "gradeValue"=$3, "gradeStatus"='DRAFT' where id=$1`, field),
		enrollmentID, fieldValue, newGrade); err != nil {
		return nil, err
	}
	var oldGradeText *string
	if gradeValue != nil {
		t := fmt.Sprintf("%.2f", *gradeValue)
		oldGradeText = &t
	}
	newGradeText := fmt.Sprintf("%.2f", newGrade)
	if _, err := tx.Exec(ctx, `insert into grade_change_log
		("enrollmentId","studentId","offeringId",action,"oldGradeValue","newGradeValue","oldGradeStatus","newGradeStatus",reason,"actorUserId","actorRole")
		values ($1,$2,$3,'ADMIN_OVERRIDE',$4,$5,$6,'DRAFT',$7,$8,'ADMIN')`,
		enrollmentID, studentID, offeringID, oldGradeText, newGradeText, gradeStatus, reason, actorID); err != nil {
		return nil, err
	}
	return gradeValue, nil
}

type ApplyGradeSyncsResult struct {
	Total   int `json:"total"`
	Applied int `json:"applied"`
	Failed  int `json:"failed"`
	Errors  []struct {
		EnrollmentID int64  `json:"enrollmentId"`
		Error        string `json:"error"`
	} `json:"errors"`
}

func (s *Service) ApplyPendingGradeSyncs(ctx context.Context, user *session.User, examID int64) (*ApplyGradeSyncsResult, error) {
	if !IsPrivileged(user) {
		return nil, errors.New("اعمال نمره در کارنامه فقط برای مدیر/کارشناس آموزش مجاز است.")
	}
	e, err := s.LoadExamForUser(ctx, user, examID)
	if err != nil {
		return nil, err
	}
	if e.Status != "PUBLISHED" && e.Status != "CLOSED" {
		return nil, errors.New("آزمون باید منتشر یا بسته باشد.")
	}
	if _, ok := componentField[strings.ToUpper(e.GradeComponent)]; !ok {
		return nil, errors.New("جزء کارنامه برای این آزمون تعیین نشده است (gradeComponent=NONE).")
	}
	if normalizeGradeSyncMode(e.GradeSyncMode) == "REPORT_ONLY" {
		return nil, errors.New("حالت این آزمون «فقط گزارش» است.")
	}
	rows, err := s.Pool.Query(ctx, `select id,"enrollmentId",score::float8 from online_exam_grade_syncs
		where "examId"=$1 and component=$2 and status in ('PENDING','FAILED')`, examID, e.GradeComponent)
	if err != nil {
		return nil, err
	}
	type row struct {
		id, enrollmentID int64
		score            *float64
	}
	var list []row
	for rows.Next() {
		var r row
		if rows.Scan(&r.id, &r.enrollmentID, &r.score) == nil {
			list = append(list, r)
		}
	}
	rows.Close()
	res := &ApplyGradeSyncsResult{Total: len(list)}
	for _, r := range list {
		tx, err := s.Pool.Begin(ctx)
		if err != nil {
			res.Failed++
			continue
		}
		prev, aerr := applySyncRowToTranscript(ctx, tx, r.enrollmentID, e.GradeComponent, r.score, user.ID,
			fmt.Sprintf("اعمال دستی نمرهٔ آزمون «%s» در کارنامه", e.Title))
		if aerr == nil {
			_, aerr = tx.Exec(ctx, `update online_exam_grade_syncs set status='APPLIED',"previousValue"=$2,
				"appliedByUserId"=$3,"appliedAt"=now(),note=$4 where id=$1`, r.id, prev, user.ID,
				"اعمال دستی در کارنامه — جزء "+e.GradeComponent)
		}
		if aerr != nil {
			tx.Rollback(ctx)
			_, _ = s.Pool.Exec(ctx, `update online_exam_grade_syncs set status='FAILED',note=$2 where id=$1`,
				r.id, "اعمال دستی ناموفق: "+aerr.Error())
			res.Failed++
			res.Errors = append(res.Errors, struct {
				EnrollmentID int64  `json:"enrollmentId"`
				Error        string `json:"error"`
			}{r.enrollmentID, aerr.Error()})
			continue
		}
		if err := tx.Commit(ctx); err != nil {
			res.Failed++
			continue
		}
		res.Applied++
	}
	if len(list) > 0 {
		s.audit(ctx, &user.ID, "ONLINE_EXAM_GRADE_SYNC_APPLY", "online_exam_defs", examID,
			map[string]any{"component": e.GradeComponent, "total": res.Total, "applied": res.Applied, "failed": res.Failed})
	}
	return res, nil
}
