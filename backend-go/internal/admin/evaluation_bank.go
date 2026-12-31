// ═══ Evaluation form bank + form assignments (cluster B) ═══
//
// Port of upstream admin/evaluations/actions.ts (bank part) and the pure
// validation core in lib/evaluation-bank-core.ts. Period CRUD already lives
// in evaluations.go; this file adds forms, questions, options and
// form_assignments.
//
// Safety deviation from upstream: upstream lets an ADMIN mutate/delete
// global forms (universityId IS NULL) from any university. Here global
// forms/questions are read-only; only the owning university may mutate
// them, so one tenant cannot destroy another tenant's (or the shared)
// catalog. Assignments may still reference a global form.
package admin

import (
	"context"
	"errors"
	"fmt"
	"math"
	"strconv"
	"strings"

	"github.com/jackc/pgx/v5"

	"backend-go/internal/session"
)

// ── pure validation core (evaluation-bank-core.ts) ──

var evalTargetTypes = map[string]bool{"PROFESSOR": true, "CLASSROOM": true}
var evalQuestionTypes = map[string]bool{"SINGLE_CHOICE": true, "TEXT": true, "SCALE": true}

const (
	evalFormMaxQuestions = 50
	evalOptionMinCount   = 2
	evalOptionMaxCount   = 10
)

// EvalOptionInput is one question option.
type EvalOptionInput struct {
	Label      string  `json:"label"`
	ScoreValue float64 `json:"scoreValue"`
}

// EvalQuestionInput is the create/update payload for a bank question.
type EvalQuestionInput struct {
	FormID       int64             `json:"formId"`
	QuestionText string            `json:"questionText"`
	QuestionType string            `json:"questionType"`
	Weight       float64           `json:"weight"`
	OrderIndex   *int              `json:"orderIndex"`
	Options      []EvalOptionInput `json:"options"`
	// OptionsText is the upstream textarea format: one "label|score" per line.
	// When non-empty it takes precedence over Options.
	OptionsText string `json:"optionsText"`
}

func normalizeEvalText(v string) string {
	return strings.Join(strings.Fields(strings.TrimSpace(v)), " ")
}

// ParseEvalOptionsText ports parseOptions: "label|score", "label=score" or
// "label:score" per line; a line without a separator yields a NaN score,
// which validation then rejects.
func ParseEvalOptionsText(raw string) []EvalOptionInput {
	out := []EvalOptionInput{}
	for _, line := range strings.Split(strings.ReplaceAll(raw, "\r\n", "\n"), "\n") {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		sep := ""
		for _, cand := range []string{"|", "=", ":"} {
			if strings.Contains(line, cand) {
				sep = cand
				break
			}
		}
		if sep == "" {
			out = append(out, EvalOptionInput{Label: line, ScoreValue: math.NaN()})
			continue
		}
		idx := strings.LastIndex(line, sep)
		score, err := strconv.ParseFloat(strings.TrimSpace(line[idx+1:]), 64)
		if err != nil {
			score = math.NaN()
		}
		out = append(out, EvalOptionInput{Label: strings.TrimSpace(line[:idx]), ScoreValue: score})
	}
	return out
}

// ValidateEvalQuestion ports validateQuestion (single row, index 0 wording
// kept generic). Returns Persian error strings; empty means valid.
func ValidateEvalQuestion(in EvalQuestionInput) []string {
	errs := []string{}
	text := normalizeEvalText(in.QuestionText)
	if text == "" {
		errs = append(errs, "متن سؤال خالی است.")
	}
	if len([]rune(text)) > 500 {
		errs = append(errs, "متن سؤال بیش از حد مجاز است.")
	}
	if !evalQuestionTypes[in.QuestionType] {
		errs = append(errs, "نوع سؤال نامعتبر است.")
	}
	if math.IsNaN(in.Weight) || math.IsInf(in.Weight, 0) || in.Weight <= 0 {
		errs = append(errs, "وزن سؤال باید عددی مثبت باشد.")
	} else if in.Weight > 9.99 {
		// Column is numeric(3,2); upstream validation allowed 100 and then
		// failed at the DB. Reject here with a clear message instead.
		errs = append(errs, "وزن سؤال حداکثر ۹٫۹۹ است.")
	}
	if in.OrderIndex != nil && *in.OrderIndex < 0 {
		errs = append(errs, "ترتیب سؤال نامعتبر است.")
	}
	needsOptions := in.QuestionType == "SINGLE_CHOICE" || in.QuestionType == "SCALE"
	if needsOptions {
		if len(in.Options) < evalOptionMinCount {
			errs = append(errs, fmt.Sprintf("سؤال باید حداقل %d گزینه داشته باشد.", evalOptionMinCount))
		}
		if len(in.Options) > evalOptionMaxCount {
			errs = append(errs, fmt.Sprintf("سؤال حداکثر %d گزینه می‌تواند داشته باشد.", evalOptionMaxCount))
		}
		seenLabels := map[string]bool{}
		seenScores := map[float64]bool{}
		for _, opt := range in.Options {
			label := normalizeEvalText(opt.Label)
			if label == "" {
				errs = append(errs, "برچسب گزینه خالی است.")
				continue
			}
			if len([]rune(label)) > 100 {
				errs = append(errs, "برچسب گزینه بیش از حد مجاز است.")
			}
			key := strings.ToLower(label)
			if seenLabels[key] {
				errs = append(errs, "گزینه تکراری در سؤال وجود دارد.")
			}
			seenLabels[key] = true
			if math.IsNaN(opt.ScoreValue) || math.IsInf(opt.ScoreValue, 0) || math.Abs(opt.ScoreValue) > 99.99 {
				// scoreValue column is numeric(4,2).
				errs = append(errs, "امتیاز گزینه نامعتبر است.")
			} else {
				if seenScores[opt.ScoreValue] {
					errs = append(errs, "امتیاز تکراری در گزینه‌های سؤال وجود دارد.")
				}
				seenScores[opt.ScoreValue] = true
			}
		}
	} else if in.QuestionType == "TEXT" && len(in.Options) > 0 {
		errs = append(errs, "سؤال متنی نباید گزینه داشته باشد.")
	}
	return errs
}

// ValidateEvalFormHead ports the title/target part of validateForm.
func ValidateEvalFormHead(title, targetType string) []string {
	errs := []string{}
	t := normalizeEvalText(title)
	if t == "" {
		errs = append(errs, "عنوان فرم الزامی است.")
	}
	if len([]rune(t)) > 150 {
		errs = append(errs, "عنوان فرم بیش از حد مجاز است.")
	}
	if !evalTargetTypes[targetType] {
		errs = append(errs, "هدف فرم نامعتبر است.")
	}
	return errs
}

// ValidateEvalAssignment ports validateAssignment.
func ValidateEvalAssignment(formID int64, targetType string, departmentID *int64, courseType string) []string {
	errs := []string{}
	if formID <= 0 {
		errs = append(errs, "شناسه فرم نامعتبر است.")
	}
	if !evalTargetTypes[targetType] {
		errs = append(errs, "هدف تخصیص نامعتبر است.")
	}
	if departmentID != nil && *departmentID <= 0 {
		errs = append(errs, "شناسه گروه آموزشی نامعتبر است.")
	}
	if len([]rune(normalizeEvalText(courseType))) > 50 {
		errs = append(errs, "نوع درس بیش از حد مجاز است.")
	}
	return errs
}

// ComputeEvalFormStatus ports computeFormStatus: no status column exists,
// so status is inferred from assignments.
func ComputeEvalFormStatus(assignmentCount int) string {
	if assignmentCount > 0 {
		return "PUBLISHED"
	}
	return "DRAFT"
}

// EvalPublishCheck ports canPublishForm over already-loaded questions.
func EvalPublishCheck(title, targetType string, questions []EvalQuestionInput) []string {
	errs := ValidateEvalFormHead(title, targetType)
	if len(questions) < 1 {
		errs = append(errs, "فرم باید حداقل 1 سؤال داشته باشد.")
	}
	if len(questions) > evalFormMaxQuestions {
		errs = append(errs, fmt.Sprintf("فرم حداکثر %d سؤال می‌تواند داشته باشد.", evalFormMaxQuestions))
	}
	seen := map[string]bool{}
	answerable := false
	for _, q := range questions {
		errs = append(errs, ValidateEvalQuestion(q)...)
		key := strings.ToLower(normalizeEvalText(q.QuestionText))
		if key != "" {
			if seen[key] {
				errs = append(errs, fmt.Sprintf("متن سؤال تکراری است: «%s».", normalizeEvalText(q.QuestionText)))
			}
			seen[key] = true
		}
		if evalQuestionTypes[q.QuestionType] {
			answerable = true
		}
	}
	if len(errs) == 0 && !answerable {
		errs = append(errs, "برای انتشار فرم، حداقل یک سؤال معتبر لازم است.")
	}
	return errs
}

// ── bank read model ──

// EvalBankOption is a stored option.
type EvalBankOption struct {
	ID         int64   `json:"id"`
	QuestionID int64   `json:"questionId"`
	Label      string  `json:"optionLabel"`
	ScoreValue float64 `json:"scoreValue"`
}

// EvalBankQuestion is a stored question with its options.
type EvalBankQuestion struct {
	ID           int64            `json:"id"`
	FormID       int64            `json:"formId"`
	QuestionText string           `json:"questionText"`
	QuestionType string           `json:"questionType"`
	Weight       float64          `json:"weight"`
	OrderIndex   *int             `json:"orderIndex"`
	Options      []EvalBankOption `json:"options"`
}

// EvalBankAssignment is a form_assignments row.
type EvalBankAssignment struct {
	ID             int64   `json:"id"`
	FormID         int64   `json:"formId"`
	DepartmentID   *int64  `json:"departmentId"`
	DepartmentName *string `json:"departmentName"`
	CourseType     *string `json:"courseType"`
	PracticalOnly  int     `json:"practicalOnly"`
}

// EvalBankForm is a form with questions, assignments and publish state.
type EvalBankForm struct {
	ID            int64                `json:"id"`
	Title         string               `json:"title"`
	TargetType    *string              `json:"targetType"`
	UniversityID  *int64               `json:"universityId"`
	Editable      bool                 `json:"editable"`
	Questions     []EvalBankQuestion   `json:"questions"`
	Assignments   []EvalBankAssignment `json:"assignments"`
	Status        string               `json:"status"`
	PublishErrors []string             `json:"publishErrors"`
}

// EvalBankDepartment is a department picker row.
type EvalBankDepartment struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
}

// EvalBankData is the bank page payload (listEvaluationBankData port).
type EvalBankData struct {
	Forms       []EvalBankForm       `json:"forms"`
	Departments []EvalBankDepartment `json:"departments"`
}

func (s *Service) evalUniID(ctx context.Context, user *session.User, uniCookie string) (int64, error) {
	uniID := s.UniversityID(ctx, user, uniCookie)
	if uniID == nil {
		return 0, errors.New("دانشگاه فعال مشخص نیست.")
	}
	return *uniID, nil
}

// ListEvaluationBank ports listEvaluationBankData, scoped to the active
// university plus global forms. Departments are likewise scoped (upstream
// listed every department; that leaks other tenants' structure).
func (s *Service) ListEvaluationBank(ctx context.Context, user *session.User, uniCookie string) (*EvalBankData, error) {
	uniID, err := s.evalUniID(ctx, user, uniCookie)
	if err != nil {
		return nil, err
	}
	out := &EvalBankData{Forms: []EvalBankForm{}, Departments: []EvalBankDepartment{}}

	rows, err := s.DB.Pool.Query(ctx, `
		select id, title, "targetType", "universityId" from evaluation_forms
		 where "universityId" = $1 or "universityId" is null order by id`, uniID)
	if err != nil {
		return nil, err
	}
	formIdx := map[int64]int{}
	for rows.Next() {
		var f EvalBankForm
		if err := rows.Scan(&f.ID, &f.Title, &f.TargetType, &f.UniversityID); err != nil {
			continue
		}
		f.Editable = f.UniversityID != nil && *f.UniversityID == uniID
		f.Questions = []EvalBankQuestion{}
		f.Assignments = []EvalBankAssignment{}
		formIdx[f.ID] = len(out.Forms)
		out.Forms = append(out.Forms, f)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}

	if len(out.Forms) > 0 {
		ids := make([]int64, 0, len(out.Forms))
		for _, f := range out.Forms {
			ids = append(ids, f.ID)
		}
		qrows, err := s.DB.Pool.Query(ctx, `
			select id, "formId", "questionText", coalesce("questionType",'SINGLE_CHOICE'),
			       coalesce(weight,1)::float8, "orderIndex"
			  from evaluation_questions where "formId" = any($1)
			 order by "orderIndex" nulls last, id`, ids)
		if err != nil {
			return nil, err
		}
		qIdx := map[int64][2]int{} // questionID -> {formIdx, questionIdx}
		var qIDs []int64
		for qrows.Next() {
			var q EvalBankQuestion
			if err := qrows.Scan(&q.ID, &q.FormID, &q.QuestionText, &q.QuestionType, &q.Weight, &q.OrderIndex); err != nil {
				continue
			}
			fi, ok := formIdx[q.FormID]
			if !ok {
				continue
			}
			q.Options = []EvalBankOption{}
			qIdx[q.ID] = [2]int{fi, len(out.Forms[fi].Questions)}
			out.Forms[fi].Questions = append(out.Forms[fi].Questions, q)
			qIDs = append(qIDs, q.ID)
		}
		qrows.Close()
		if len(qIDs) > 0 {
			orows, err := s.DB.Pool.Query(ctx, `
				select id, "questionId", "optionLabel", coalesce("scoreValue",0)::float8
				  from question_options where "questionId" = any($1) order by id`, qIDs)
			if err == nil {
				for orows.Next() {
					var o EvalBankOption
					if err := orows.Scan(&o.ID, &o.QuestionID, &o.Label, &o.ScoreValue); err != nil {
						continue
					}
					if pos, ok := qIdx[o.QuestionID]; ok {
						out.Forms[pos[0]].Questions[pos[1]].Options =
							append(out.Forms[pos[0]].Questions[pos[1]].Options, o)
					}
				}
				orows.Close()
			}
		}
		arows, err := s.DB.Pool.Query(ctx, `
			select a.id, a."formId", a."departmentId", d.name, a."courseType", coalesce(a."practicalOnly",0)
			  from form_assignments a left join departments d on d.id = a."departmentId"
			 where a."formId" = any($1) order by a.id`, ids)
		if err == nil {
			for arows.Next() {
				var a EvalBankAssignment
				if err := arows.Scan(&a.ID, &a.FormID, &a.DepartmentID, &a.DepartmentName, &a.CourseType, &a.PracticalOnly); err != nil {
					continue
				}
				if fi, ok := formIdx[a.FormID]; ok {
					out.Forms[fi].Assignments = append(out.Forms[fi].Assignments, a)
				}
			}
			arows.Close()
		}
	}

	for i := range out.Forms {
		f := &out.Forms[i]
		f.Status = ComputeEvalFormStatus(len(f.Assignments))
		inputs := make([]EvalQuestionInput, 0, len(f.Questions))
		for _, q := range f.Questions {
			in := EvalQuestionInput{
				FormID: f.ID, QuestionText: q.QuestionText, QuestionType: q.QuestionType,
				Weight: q.Weight, OrderIndex: q.OrderIndex,
			}
			for _, o := range q.Options {
				in.Options = append(in.Options, EvalOptionInput{Label: o.Label, ScoreValue: o.ScoreValue})
			}
			inputs = append(inputs, in)
		}
		target := ""
		if f.TargetType != nil {
			target = *f.TargetType
		}
		f.PublishErrors = EvalPublishCheck(f.Title, target, inputs)
		if f.PublishErrors == nil {
			f.PublishErrors = []string{}
		}
	}

	drows, err := s.DB.Pool.Query(ctx, `
		select id, name from departments
		 where "universityId" = $1 or "universityId" is null order by name`, uniID)
	if err == nil {
		for drows.Next() {
			var d EvalBankDepartment
			if err := drows.Scan(&d.ID, &d.Name); err == nil {
				out.Departments = append(out.Departments, d)
			}
		}
		drows.Close()
	}
	return out, nil
}

// evalFormScope loads a form and enforces tenant scope. mutate=true also
// requires ownership (global forms are read-only, see file header).
func (s *Service) evalFormScope(ctx context.Context, uniID, formID int64, mutate bool) (title string, targetType *string, err error) {
	var formUni *int64
	err = s.DB.Pool.QueryRow(ctx, `
		select title, "targetType", "universityId" from evaluation_forms where id = $1`, formID).
		Scan(&title, &targetType, &formUni)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", nil, errors.New("فرم یافت نشد.")
	}
	if err != nil {
		return "", nil, err
	}
	if formUni != nil && *formUni != uniID {
		return "", nil, errors.New("این فرم متعلق به دانشگاه شما نیست.")
	}
	if mutate && formUni == nil {
		return "", nil, errors.New("فرم سراسری قابل ویرایش یا حذف نیست.")
	}
	return title, targetType, nil
}

// CreateEvaluationForm ports createEvaluationFormAction.
func (s *Service) CreateEvaluationForm(ctx context.Context, user *session.User, uniCookie, title, targetType string) (int64, error) {
	uniID, err := s.evalUniID(ctx, user, uniCookie)
	if err != nil {
		return 0, err
	}
	if errs := ValidateEvalFormHead(title, targetType); len(errs) > 0 {
		return 0, errors.New(errs[0])
	}
	var id int64
	err = s.DB.Pool.QueryRow(ctx, `
		insert into evaluation_forms (title, "targetType", "universityId")
		values ($1,$2,$3) returning id`, normalizeEvalText(title), targetType, uniID).Scan(&id)
	return id, err
}

// UpdateEvaluationForm edits title/target. Changing the target is blocked
// once the form has assignments or responses, because both were recorded
// against the old target's meaning.
func (s *Service) UpdateEvaluationForm(ctx context.Context, user *session.User, uniCookie string, formID int64, title, targetType string) error {
	uniID, err := s.evalUniID(ctx, user, uniCookie)
	if err != nil {
		return err
	}
	if formID <= 0 {
		return errors.New("فرم معتبر نیست.")
	}
	if errs := ValidateEvalFormHead(title, targetType); len(errs) > 0 {
		return errors.New(errs[0])
	}
	_, curTarget, err := s.evalFormScope(ctx, uniID, formID, true)
	if err != nil {
		return err
	}
	if curTarget == nil || *curTarget != targetType {
		var used int
		_ = s.DB.Pool.QueryRow(ctx, `
			select (select count(*) from form_assignments where "formId" = $1)
			     + (select count(*) from evaluation_responses r
			          join evaluation_questions q on q.id = r."questionId" where q."formId" = $1)`,
			formID).Scan(&used)
		if used > 0 {
			return errors.New("این فرم تخصیص یا پاسخ دارد و هدف آن قابل تغییر نیست.")
		}
	}
	_, err = s.DB.Pool.Exec(ctx, `
		update evaluation_forms set title = $2, "targetType" = $3
		 where id = $1 and "universityId" = $4`,
		formID, normalizeEvalText(title), targetType, uniID)
	return err
}

// DeleteEvaluationForm ports deleteEvaluationFormAction (own-university
// only; blocked by responses or assignments), atomically.
func (s *Service) DeleteEvaluationForm(ctx context.Context, user *session.User, uniCookie string, formID int64) error {
	uniID, err := s.evalUniID(ctx, user, uniCookie)
	if err != nil {
		return err
	}
	if formID <= 0 {
		return errors.New("فرم معتبر نیست.")
	}
	if _, _, err := s.evalFormScope(ctx, uniID, formID, true); err != nil {
		return err
	}
	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	var used int
	if err := tx.QueryRow(ctx, `
		select count(*) from evaluation_responses r
		  join evaluation_questions q on q.id = r."questionId" where q."formId" = $1`, formID).Scan(&used); err != nil {
		return err
	}
	if used > 0 {
		return errors.New("این فرم پاسخ دارد و قابل حذف نیست.")
	}
	var assigned int
	if err := tx.QueryRow(ctx, `select count(*) from form_assignments where "formId" = $1`, formID).Scan(&assigned); err != nil {
		return err
	}
	if assigned > 0 {
		return errors.New("ابتدا تخصیص‌های این فرم را حذف کنید.")
	}
	if _, err := tx.Exec(ctx, `
		delete from question_options where "questionId" in
		  (select id from evaluation_questions where "formId" = $1)`, formID); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `delete from evaluation_questions where "formId" = $1`, formID); err != nil {
		return err
	}
	tag, err := tx.Exec(ctx, `delete from evaluation_forms where id = $1 and "universityId" = $2`, formID, uniID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return errors.New("فرم یافت نشد.")
	}
	return tx.Commit(ctx)
}

func normalizeEvalQuestionInput(in EvalQuestionInput) EvalQuestionInput {
	if strings.TrimSpace(in.OptionsText) != "" {
		in.Options = ParseEvalOptionsText(in.OptionsText)
	}
	if in.QuestionType == "TEXT" {
		in.Options = nil
	}
	in.QuestionText = normalizeEvalText(in.QuestionText)
	for i := range in.Options {
		in.Options[i].Label = normalizeEvalText(in.Options[i].Label)
	}
	return in
}

// AddEvaluationQuestion ports addEvaluationQuestionAction, atomically
// (upstream inserted the question and options in separate statements).
func (s *Service) AddEvaluationQuestion(ctx context.Context, user *session.User, uniCookie string, in EvalQuestionInput) (int64, error) {
	uniID, err := s.evalUniID(ctx, user, uniCookie)
	if err != nil {
		return 0, err
	}
	if in.FormID <= 0 {
		return 0, errors.New("فرم معتبر نیست.")
	}
	if _, _, err := s.evalFormScope(ctx, uniID, in.FormID, true); err != nil {
		return 0, err
	}
	in = normalizeEvalQuestionInput(in)
	if errs := ValidateEvalQuestion(in); len(errs) > 0 {
		return 0, errors.New(errs[0])
	}
	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	// Serialize bank edits per form so the duplicate/max checks hold.
	if _, err := tx.Exec(ctx, `select pg_advisory_xact_lock(hashtext('eval-bank'), $1)`, int32(in.FormID)); err != nil {
		return 0, err
	}
	var count int
	if err := tx.QueryRow(ctx, `select count(*) from evaluation_questions where "formId" = $1`, in.FormID).Scan(&count); err != nil {
		return 0, err
	}
	if count >= evalFormMaxQuestions {
		return 0, fmt.Errorf("فرم حداکثر %d سؤال می‌تواند داشته باشد.", evalFormMaxQuestions)
	}
	rows, err := tx.Query(ctx, `select "questionText" from evaluation_questions where "formId" = $1`, in.FormID)
	if err != nil {
		return 0, err
	}
	dup := false
	for rows.Next() {
		var text string
		if err := rows.Scan(&text); err == nil &&
			strings.EqualFold(normalizeEvalText(text), in.QuestionText) {
			dup = true
		}
	}
	rows.Close()
	if dup {
		return 0, errors.New("سؤال تکراری در این فرم وجود دارد.")
	}
	var qID int64
	if err := tx.QueryRow(ctx, `
		insert into evaluation_questions ("formId", "questionText", "questionType", weight, "orderIndex", "axisLabel")
		values ($1,$2,$3,$4,$5,null) returning id`,
		in.FormID, in.QuestionText, in.QuestionType,
		strconv.FormatFloat(in.Weight, 'f', -1, 64), in.OrderIndex).Scan(&qID); err != nil {
		return 0, err
	}
	for _, opt := range in.Options {
		if _, err := tx.Exec(ctx, `
			insert into question_options ("questionId", "optionLabel", "scoreValue") values ($1,$2,$3)`,
			qID, opt.Label, strconv.FormatFloat(opt.ScoreValue, 'f', -1, 64)); err != nil {
			return 0, err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return 0, err
	}
	return qID, nil
}

// evalQuestionScope resolves a question to its form and enforces scope.
func (s *Service) evalQuestionScope(ctx context.Context, uniID, questionID int64) (formID int64, err error) {
	var formUni *int64
	err = s.DB.Pool.QueryRow(ctx, `
		select q."formId", f."universityId"
		  from evaluation_questions q left join evaluation_forms f on f.id = q."formId"
		 where q.id = $1`, questionID).Scan(&formID, &formUni)
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, errors.New("سؤال یافت نشد.")
	}
	if err != nil {
		return 0, err
	}
	if formUni != nil && *formUni != uniID {
		return 0, errors.New("این سؤال متعلق به دانشگاه شما نیست.")
	}
	if formUni == nil {
		return 0, errors.New("سؤال فرم سراسری قابل ویرایش یا حذف نیست.")
	}
	return formID, nil
}

func (s *Service) evalQuestionUsed(ctx context.Context, questionID int64) (bool, error) {
	var n int
	err := s.DB.Pool.QueryRow(ctx,
		`select count(*) from evaluation_responses where "questionId" = $1`, questionID).Scan(&n)
	return n > 0, err
}

// UpdateEvaluationQuestion replaces a question and its options. Blocked
// once responses reference it: replacing options would orphan the
// selectedOptionId of recorded answers (same guard as delete).
func (s *Service) UpdateEvaluationQuestion(ctx context.Context, user *session.User, uniCookie string, questionID int64, in EvalQuestionInput) error {
	uniID, err := s.evalUniID(ctx, user, uniCookie)
	if err != nil {
		return err
	}
	if questionID <= 0 {
		return errors.New("سؤال معتبر نیست.")
	}
	formID, err := s.evalQuestionScope(ctx, uniID, questionID)
	if err != nil {
		return err
	}
	in = normalizeEvalQuestionInput(in)
	if errs := ValidateEvalQuestion(in); len(errs) > 0 {
		return errors.New(errs[0])
	}
	used, err := s.evalQuestionUsed(ctx, questionID)
	if err != nil {
		return err
	}
	if used {
		return errors.New("این سؤال قبلاً در پاسخ‌ها استفاده شده و قابل ویرایش نیست.")
	}
	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	if _, err := tx.Exec(ctx, `select pg_advisory_xact_lock(hashtext('eval-bank'), $1)`, int32(formID)); err != nil {
		return err
	}
	rows, err := tx.Query(ctx, `
		select "questionText" from evaluation_questions where "formId" = $1 and id <> $2`, formID, questionID)
	if err != nil {
		return err
	}
	dup := false
	for rows.Next() {
		var text string
		if err := rows.Scan(&text); err == nil && strings.EqualFold(normalizeEvalText(text), in.QuestionText) {
			dup = true
		}
	}
	rows.Close()
	if dup {
		return errors.New("سؤال تکراری در این فرم وجود دارد.")
	}
	if _, err := tx.Exec(ctx, `
		update evaluation_questions
		   set "questionText" = $2, "questionType" = $3, weight = $4, "orderIndex" = $5
		 where id = $1`, questionID, in.QuestionText, in.QuestionType,
		strconv.FormatFloat(in.Weight, 'f', -1, 64), in.OrderIndex); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `delete from question_options where "questionId" = $1`, questionID); err != nil {
		return err
	}
	for _, opt := range in.Options {
		if _, err := tx.Exec(ctx, `
			insert into question_options ("questionId", "optionLabel", "scoreValue") values ($1,$2,$3)`,
			questionID, opt.Label, strconv.FormatFloat(opt.ScoreValue, 'f', -1, 64)); err != nil {
			return err
		}
	}
	return tx.Commit(ctx)
}

// DeleteEvaluationQuestion ports deleteEvaluationQuestionAction.
func (s *Service) DeleteEvaluationQuestion(ctx context.Context, user *session.User, uniCookie string, questionID int64) error {
	uniID, err := s.evalUniID(ctx, user, uniCookie)
	if err != nil {
		return err
	}
	if questionID <= 0 {
		return errors.New("سؤال معتبر نیست.")
	}
	if _, err := s.evalQuestionScope(ctx, uniID, questionID); err != nil {
		return err
	}
	used, err := s.evalQuestionUsed(ctx, questionID)
	if err != nil {
		return err
	}
	if used {
		return errors.New("این سؤال قبلاً در پاسخ‌ها استفاده شده و قابل حذف نیست.")
	}
	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	if _, err := tx.Exec(ctx, `delete from question_options where "questionId" = $1`, questionID); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `delete from evaluation_questions where id = $1`, questionID); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// CreateFormAssignment ports createFormAssignmentAction. The department,
// when given, must exist in the active university (or be global) —
// upstream did not check, which allowed cross-tenant department ids.
func (s *Service) CreateFormAssignment(ctx context.Context, user *session.User, uniCookie string, formID int64, departmentID *int64, courseType string, practicalOnly bool) (int64, error) {
	uniID, err := s.evalUniID(ctx, user, uniCookie)
	if err != nil {
		return 0, err
	}
	if formID <= 0 {
		return 0, errors.New("فرم را انتخاب کنید.")
	}
	_, target, err := s.evalFormScope(ctx, uniID, formID, false)
	if err != nil {
		return 0, err
	}
	targetStr := ""
	if target != nil {
		targetStr = *target
	}
	courseType = normalizeEvalText(courseType)
	if errs := ValidateEvalAssignment(formID, targetStr, departmentID, courseType); len(errs) > 0 {
		return 0, errors.New(errs[0])
	}
	if departmentID != nil {
		var deptUni *int64
		err := s.DB.Pool.QueryRow(ctx, `select "universityId" from departments where id = $1`, *departmentID).Scan(&deptUni)
		if errors.Is(err, pgx.ErrNoRows) {
			return 0, errors.New("گروه آموزشی یافت نشد.")
		}
		if err != nil {
			return 0, err
		}
		if deptUni != nil && *deptUni != uniID {
			return 0, errors.New("گروه آموزشی متعلق به دانشگاه دیگری است.")
		}
	}
	practical := 0
	if practicalOnly {
		practical = 1
	}
	var courseArg *string
	if courseType != "" {
		courseArg = &courseType
	}
	var id int64
	err = s.DB.Pool.QueryRow(ctx, `
		insert into form_assignments ("formId", "departmentId", "courseType", "practicalOnly")
		values ($1,$2,$3,$4) returning id`, formID, departmentID, courseArg, practical).Scan(&id)
	return id, err
}

// DeleteFormAssignment ports deleteFormAssignmentAction.
func (s *Service) DeleteFormAssignment(ctx context.Context, user *session.User, uniCookie string, assignmentID int64) error {
	uniID, err := s.evalUniID(ctx, user, uniCookie)
	if err != nil {
		return err
	}
	if assignmentID <= 0 {
		return errors.New("تخصیص معتبر نیست.")
	}
	var formUni *int64
	err = s.DB.Pool.QueryRow(ctx, `
		select f."universityId" from form_assignments a
		  left join evaluation_forms f on f.id = a."formId" where a.id = $1`, assignmentID).Scan(&formUni)
	if errors.Is(err, pgx.ErrNoRows) {
		return errors.New("تخصیص یافت نشد.")
	}
	if err != nil {
		return err
	}
	if formUni != nil && *formUni != uniID {
		return errors.New("این تخصیص متعلق به دانشگاه شما نیست.")
	}
	_, err = s.DB.Pool.Exec(ctx, `delete from form_assignments where id = $1`, assignmentID)
	return err
}
