// ═══ Student course evaluation submit (cluster B) ═══
//
// Port of upstream student/exam-card/actions.ts
// (submitCourseEvaluationAction) + lib/evaluation-response-server.ts
// (persistStructuredEvaluation) + lib/evaluation-window.ts.
//
// Answers land in the structured columns of evaluation_responses
// (periodId/questionId/selectedOptionId/universityId, source='STUDENT')
// so BI and the professor panel see them, and enrollments.hasEvaluated is
// claimed atomically (0 -> 1) in the same transaction: a duplicate or
// concurrent submit writes nothing. The respondent is deliberately NOT
// stored (respondentUserId stays NULL) — upstream student responses are
// anonymous; only staff evaluations record the respondent.
package student

import (
	"context"
	"errors"
	"fmt"
	"math"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

// CourseEvaluationPayload is the 8-dimension payload of the exam-card form.
// Pointers distinguish "absent" (clamps to the neutral 3, upstream
// clampEvaluationScore) from an explicit 0 (clamps to 1).
type CourseEvaluationPayload struct {
	ProfMastery       *float64 `json:"profMastery"`
	ProfTeachingSkill *float64 `json:"profTeachingSkill"`
	ProfDiscipline    *float64 `json:"profDiscipline"`
	ProfRespect       *float64 `json:"profRespect"`
	RoomProjector     *float64 `json:"roomProjector"`
	RoomAirCondition  *float64 `json:"roomAirCondition"`
	RoomLighting      *float64 `json:"roomLighting"`
	RoomCleanliness   *float64 `json:"roomCleanliness"`
	Comment           string   `json:"comment"`
}

type evalDimensionDef struct {
	key, target, axisLabel, questionText string
	weight                               float64
	orderIndex                           int
	value                                func(CourseEvaluationPayload) *float64
}

// evalDimensions mirrors EVALUATION_DIMENSIONS (evaluation-response-core).
var evalDimensions = []evalDimensionDef{
	{"profMastery", "PROFESSOR", "profMastery", "تسلط علمی و تسلط بر محتوای درس", 1.2, 1, func(p CourseEvaluationPayload) *float64 { return p.ProfMastery }},
	{"profTeachingSkill", "PROFESSOR", "profTeachingSkill", "مهارت تدریس و انتقال مطالب", 1.2, 2, func(p CourseEvaluationPayload) *float64 { return p.ProfTeachingSkill }},
	{"profDiscipline", "PROFESSOR", "profDiscipline", "نظم و پایبندی به برنامهٔ کلاس", 1.0, 3, func(p CourseEvaluationPayload) *float64 { return p.ProfDiscipline }},
	{"profRespect", "PROFESSOR", "profRespect", "احترام و رفتار مناسب با دانشجویان", 1.0, 4, func(p CourseEvaluationPayload) *float64 { return p.ProfRespect }},
	{"roomProjector", "CLASSROOM", "roomProjector", "کیفیت ویدئوپروژکتور و تجهیزات سمعی‌بصری", 1.0, 1, func(p CourseEvaluationPayload) *float64 { return p.RoomProjector }},
	{"roomAirCondition", "CLASSROOM", "roomAirCondition", "وضعیت تهویه و سیستم سرمایش/گرمایش", 1.0, 2, func(p CourseEvaluationPayload) *float64 { return p.RoomAirCondition }},
	{"roomLighting", "CLASSROOM", "roomLighting", "کیفیت روشنایی و دید کلاس", 1.0, 3, func(p CourseEvaluationPayload) *float64 { return p.RoomLighting }},
	{"roomCleanliness", "CLASSROOM", "roomCleanliness", "نظافت و وضعیت صندلی‌ها و کلاس", 1.0, 4, func(p CourseEvaluationPayload) *float64 { return p.RoomCleanliness }},
}

var evalOptionLabels = map[int]string{1: "خیلی کم", 2: "کم", 3: "متوسط", 4: "زیاد", 5: "خیلی زیاد"}

// ClampCourseEvaluationScore ports clampEvaluationScore: round, clamp 1..5,
// absent/non-finite becomes the neutral 3.
func ClampCourseEvaluationScore(v *float64) int {
	if v == nil || math.IsNaN(*v) || math.IsInf(*v, 0) {
		return 3
	}
	n := int(math.Round(*v))
	if n < 1 {
		return 1
	}
	if n > 5 {
		return 5
	}
	return n
}

// NormalizeCourseEvaluation ports normalizeEvaluationPayload.
func NormalizeCourseEvaluation(p CourseEvaluationPayload) (scores map[string]int, comment string) {
	scores = map[string]int{}
	for _, d := range evalDimensions {
		scores[d.key] = ClampCourseEvaluationScore(d.value(p))
	}
	comment = strings.TrimSpace(p.Comment)
	if r := []rune(comment); len(r) > 2000 {
		comment = string(r[:2000])
	}
	return scores, comment
}

type evalWindowResult struct {
	periodID *int64
	open     bool
	message  string
}

// evaluationWindowFor ports getEvaluationWindow including the period id
// (the exam-card display helper in examcard.go does not expose it).
// Fail-closed: no active period or outside its range means closed.
func (s *Service) evaluationWindowFor(ctx context.Context, universityID, termID *int64) evalWindowResult {
	rows, err := s.Pool.Query(ctx, `
		select id, title, "startDate", "endDate" from evaluation_periods
		 where "isActive" = 1
		   and ($1::bigint is null or "termId" = $1 or "termId" is null)
		   and ($2::bigint is null or "universityId" = $2 or "universityId" is null)
		 order by id desc limit 5`, termID, universityID)
	if err != nil {
		return evalWindowResult{message: "پنجرهٔ ارزشیابی برای این ترم تعیین نشده است — ارزشیابی در حال حاضر بسته است."}
	}
	defer rows.Close()
	type period struct {
		id         int64
		title      string
		start, end *time.Time
	}
	var periods []period
	for rows.Next() {
		var p period
		if err := rows.Scan(&p.id, &p.title, &p.start, &p.end); err == nil {
			periods = append(periods, p)
		}
	}
	if len(periods) == 0 {
		return evalWindowResult{message: "پنجرهٔ ارزشیابی برای این ترم تعیین نشده است — ارزشیابی در حال حاضر بسته است."}
	}
	now := time.Now()
	for i := range periods {
		p := &periods[i]
		if p.start != nil && p.end != nil && !now.Before(*p.start) && !now.After(*p.end) {
			return evalWindowResult{
				periodID: &p.id, open: true,
				message: fmt.Sprintf("پنجرهٔ ارزشیابی باز است (%s تا %s).", faDateTime(p.start), faDateTime(p.end)),
			}
		}
	}
	p := periods[0]
	msg := fmt.Sprintf("پنجرهٔ ارزشیابی از %s باز می‌شود.", faDateTime(p.start))
	if p.end != nil && now.After(*p.end) {
		msg = fmt.Sprintf("پنجرهٔ ارزشیابی در %s بسته شده است.", faDateTime(p.end))
	}
	return evalWindowResult{periodID: &p.id, message: msg + " تا آن زمان ثبت ارزشیابی ممکن نیست."}
}

type evalCatalogQuestion struct {
	questionID     int64
	optionsByScore map[int]int64
}

// ensureEvalCatalog ports ensureEvaluationCatalog: idempotently find or
// create the standard PROFESSOR/CLASSROOM forms, their axis questions and
// the 1..5 options, under a transactional advisory lock.
func ensureEvalCatalog(ctx context.Context, tx pgx.Tx, universityID *int64) (map[string]evalCatalogQuestion, *int64, error) {
	var lockKey int64
	if universityID != nil {
		lockKey = *universityID
	}
	if _, err := tx.Exec(ctx, `select pg_advisory_xact_lock(hashtext('eval-catalog'), $1)`, int32(lockKey)); err != nil {
		return nil, nil, err
	}
	questions := map[string]evalCatalogQuestion{}
	var commentQuestionID *int64
	for _, form := range []struct{ target, title string }{
		{"PROFESSOR", "ارزشیابی استاد"}, {"CLASSROOM", "ارزشیابی امکانات کلاس"},
	} {
		var formID int64
		err := tx.QueryRow(ctx, `
			select id from evaluation_forms
			 where "targetType" = $1
			   and (("universityId" is null and $2::bigint is null) or "universityId" = $2)
			 order by id limit 1`, form.target, universityID).Scan(&formID)
		if err != nil {
			err = tx.QueryRow(ctx, `
				insert into evaluation_forms (title, "targetType", "universityId")
				values ($1,$2,$3) returning id`, form.title, form.target, universityID).Scan(&formID)
			if err != nil {
				return nil, nil, errors.New("ایجاد فرم ارزشیابی ناموفق بود.")
			}
		}
		for _, dim := range evalDimensions {
			if dim.target != form.target {
				continue
			}
			var questionID int64
			err := tx.QueryRow(ctx, `
				select id from evaluation_questions
				 where "formId" = $1 and "axisLabel" = $2 order by id limit 1`,
				formID, dim.axisLabel).Scan(&questionID)
			if err != nil {
				err = tx.QueryRow(ctx, `
					insert into evaluation_questions ("formId", "questionText", "questionType", weight, "orderIndex", "axisLabel")
					values ($1,$2,'SINGLE_CHOICE',$3,$4,$5) returning id`,
					formID, dim.questionText, fmt.Sprint(dim.weight), dim.orderIndex, dim.axisLabel).Scan(&questionID)
				if err != nil {
					return nil, nil, errors.New("ایجاد سؤال ارزشیابی ناموفق بود.")
				}
			}
			optionsByScore := map[int]int64{}
			orows, err := tx.Query(ctx, `
				select id, "scoreValue"::float8 from question_options
				 where "questionId" = $1 order by id`, questionID)
			if err == nil {
				for orows.Next() {
					var id int64
					var score float64
					if err := orows.Scan(&id, &score); err == nil {
						s := ClampCourseEvaluationScore(&score)
						if _, ok := optionsByScore[s]; !ok {
							optionsByScore[s] = id
						}
					}
				}
				orows.Close()
			}
			for score := 1; score <= 5; score++ {
				if _, ok := optionsByScore[score]; ok {
					continue
				}
				var id int64
				if err := tx.QueryRow(ctx, `
					insert into question_options ("questionId", "optionLabel", "scoreValue")
					values ($1,$2,$3) returning id`,
					questionID, evalOptionLabels[score], fmt.Sprint(score)).Scan(&id); err == nil {
					optionsByScore[score] = id
				}
			}
			questions[form.target+":"+dim.axisLabel] = evalCatalogQuestion{questionID, optionsByScore}
		}
		if form.target == "PROFESSOR" {
			var id int64
			err := tx.QueryRow(ctx, `
				select id from evaluation_questions
				 where "formId" = $1 and "questionType" = 'TEXT' and "axisLabel" = 'comment'
				 order by id limit 1`, formID).Scan(&id)
			if err != nil {
				err = tx.QueryRow(ctx, `
					insert into evaluation_questions ("formId", "questionText", "questionType", weight, "orderIndex", "axisLabel")
					values ($1,'نظر آزاد دربارهٔ استاد و کلاس','TEXT','1.0',99,'comment') returning id`, formID).Scan(&id)
			}
			if err == nil {
				commentQuestionID = &id
			}
		}
	}
	return questions, commentQuestionID, nil
}

// SubmitCourseEvaluation ports submitCourseEvaluationAction. It returns
// the first inserted response id. All user-facing failures are Persian
// errors, matching upstream messages.
func (s *Service) SubmitCourseEvaluation(ctx context.Context, userID, enrollmentID int64, payload CourseEvaluationPayload) (int64, error) {
	if enrollmentID <= 0 {
		return 0, errors.New("این درس در فهرست ثبت‌نام شما نیست.")
	}
	me, err := s.Resolve(ctx, userID)
	if err != nil {
		return 0, err
	}
	if me == nil {
		return 0, errors.New("رکورد دانشجویی یافت نشد.")
	}
	var offeringID int64
	var hasEvaluated int
	err = s.Pool.QueryRow(ctx, `
		select "offeringId", coalesce("hasEvaluated",0) from enrollments
		 where id = $1 and "studentId" = $2`, enrollmentID, me.ID).Scan(&offeringID, &hasEvaluated)
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, errors.New("این درس در فهرست ثبت‌نام شما نیست.")
	}
	if err != nil {
		return 0, err
	}
	if hasEvaluated != 0 {
		return 0, errors.New("برای این درس پیش‌تر ارزشیابی ثبت کرده‌اید.")
	}
	var termID, offeringUni *int64
	err = s.Pool.QueryRow(ctx, `
		select "termId", "universityId" from course_offerings where id = $1`, offeringID).
		Scan(&termID, &offeringUni)
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, errors.New("ارائهٔ درس یافت نشد.")
	}
	if err != nil {
		return 0, err
	}

	// 🔒 Evaluation window: only inside the admin-defined active period.
	win := s.evaluationWindowFor(ctx, offeringUni, termID)
	if !win.open {
		return 0, errors.New(win.message)
	}
	if win.periodID == nil {
		return 0, errors.New("دورهٔ ارزشیابی فعال مشخص نیست.")
	}

	scores, comment := NormalizeCourseEvaluation(payload)

	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck

	// Atomic one-time claim before any write, so a duplicate/concurrent
	// submit leaves no rows behind.
	tag, err := tx.Exec(ctx, `
		update enrollments set "hasEvaluated" = 1
		 where id = $1 and "studentId" = $2 and coalesce("hasEvaluated",0) = 0`,
		enrollmentID, me.ID)
	if err != nil {
		return 0, err
	}
	if tag.RowsAffected() == 0 {
		return 0, errors.New("برای این درس پیش‌تر ارزشیابی ثبت کرده‌اید.")
	}

	catalog, commentQuestionID, err := ensureEvalCatalog(ctx, tx, offeringUni)
	if err != nil {
		return 0, err
	}

	var firstResponseID int64
	for _, dim := range evalDimensions {
		q, ok := catalog[dim.target+":"+dim.axisLabel]
		if !ok {
			continue
		}
		var optionID *int64
		if id, ok := q.optionsByScore[scores[dim.key]]; ok {
			optionID = &id
		}
		var respID int64
		if err := tx.QueryRow(ctx, `
			insert into evaluation_responses
			  ("offeringId", "periodId", "questionId", "selectedOptionId", "universityId", source)
			values ($1,$2,$3,$4,$5,'STUDENT') returning id`,
			offeringID, *win.periodID, q.questionID, optionID, offeringUni).Scan(&respID); err != nil {
			return 0, err
		}
		if firstResponseID == 0 {
			firstResponseID = respID
		}
	}
	if comment != "" && commentQuestionID != nil {
		var respID int64
		if err := tx.QueryRow(ctx, `
			insert into evaluation_responses
			  ("offeringId", "periodId", "questionId", "textAnswer", "universityId", source)
			values ($1,$2,$3,$4,$5,'STUDENT') returning id`,
			offeringID, *win.periodID, *commentQuestionID, comment, offeringUni).Scan(&respID); err != nil {
			return 0, err
		}
		if firstResponseID == 0 {
			firstResponseID = respID
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return 0, err
	}
	return firstResponseID, nil
}
