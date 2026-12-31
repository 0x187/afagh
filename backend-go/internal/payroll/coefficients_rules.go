// ═══ teaching coefficients + calculation rules CRUD ═══
//
// Port of upstream admin/payroll actions (getTeachingCoefficientsAction,
// update/upsertTeachingCoefficientAction, get/create/update/delete
// PayrollCalculationRuleAction) and the api/admin/payroll/{coefficients,
// calculation-rules} routes: reads are ADMIN/EDU_EXPERT, writes ADMIN-only
// (enforced in httpapi), everything is scoped to the active university plus
// global rows (universityId IS NULL), and a write without an active
// university fails closed.
package payroll

import (
	"context"
	"errors"
	"math"
	"strconv"
	"strings"
)

// ─────────────────── teaching coefficients ───────────────────

// TeachingCoefficient is one teaching_coefficients row.
type TeachingCoefficient struct {
	ID            int64    `json:"id"`
	RuleName      string   `json:"ruleName"`
	Multiplier    float64  `json:"multiplier"`
	VersionID     *int64   `json:"versionId"`
	MinStudents   *int     `json:"minStudents"`
	StepSize      *int     `json:"stepSize"`
	StepIncrement *float64 `json:"stepIncrement"`
	CapUnits      *float64 `json:"capUnits"`
	UniversityID  *int64   `json:"universityId"`
}

// ValidateCoefficientInput mirrors the upstream zod schema
// (ruleName 1..100 trimmed, multiplier 0..9.99).
func ValidateCoefficientInput(ruleName string, multiplier float64) (string, error) {
	name := strings.TrimSpace(ruleName)
	if l := len([]rune(name)); l < 1 || l > 100 {
		return "", errors.New("نام ضریب باید ۱ تا ۱۰۰ نویسه باشد.")
	}
	if math.IsNaN(multiplier) || math.IsInf(multiplier, 0) || multiplier < 0 || multiplier > 9.99 {
		return "", errors.New("ضریب باید عددی بین ۰ تا ۹٫۹۹ باشد.")
	}
	return name, nil
}

// ListTeachingCoefficients lists global + active-university coefficients.
// A nil university lists everything (upstream GET without a university).
func (e *Engine) ListTeachingCoefficients(ctx context.Context, universityID *int64) ([]TeachingCoefficient, error) {
	where := ""
	args := []any{}
	if universityID != nil {
		where = ` where ("universityId" = $1 or "universityId" is null)`
		args = append(args, *universityID)
	}
	rows, err := e.Pool.Query(ctx, `
		select id, "ruleName", "multiplier"::float8, "versionId", "minStudents",
		       "stepSize", "stepIncrement"::float8, "capUnits"::float8, "universityId"
		  from teaching_coefficients`+where+` order by "ruleName", id`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []TeachingCoefficient{}
	for rows.Next() {
		var r TeachingCoefficient
		if err := rows.Scan(&r.ID, &r.RuleName, &r.Multiplier, &r.VersionID, &r.MinStudents,
			&r.StepSize, &r.StepIncrement, &r.CapUnits, &r.UniversityID); err == nil {
			out = append(out, r)
		}
	}
	return out, rows.Err()
}

// UpsertTeachingCoefficient ports upsertTeachingCoefficientAction: update the
// scoped row with this ruleName when present, otherwise insert it for the
// active university. Fails closed without an active university.
func (e *Engine) UpsertTeachingCoefficient(ctx context.Context, universityID *int64, ruleName string, multiplier float64) error {
	name, err := ValidateCoefficientInput(ruleName, multiplier)
	if err != nil {
		return err
	}
	if universityID == nil {
		return errors.New("دانشگاه فعال نامشخص است.")
	}
	tag, err := e.Pool.Exec(ctx, `
		update teaching_coefficients set multiplier = $3
		 where "ruleName" = $1 and ("universityId" = $2 or "universityId" is null)`,
		name, *universityID, strconv.FormatFloat(multiplier, 'f', -1, 64))
	if err != nil {
		return err
	}
	if tag.RowsAffected() > 0 {
		return nil
	}
	_, err = e.Pool.Exec(ctx, `
		insert into teaching_coefficients ("universityId", "ruleName", multiplier)
		values ($1, $2, $3)`,
		*universityID, name, strconv.FormatFloat(multiplier, 'f', -1, 64))
	return err
}

// UpdateTeachingCoefficient ports updateTeachingCoefficientAction: the row
// must already exist inside the university scope.
func (e *Engine) UpdateTeachingCoefficient(ctx context.Context, universityID *int64, ruleName string, multiplier float64) error {
	name, err := ValidateCoefficientInput(ruleName, multiplier)
	if err != nil {
		return err
	}
	if universityID == nil {
		return errors.New("دانشگاه فعال نامشخص است.")
	}
	tag, err := e.Pool.Exec(ctx, `
		update teaching_coefficients set multiplier = $3
		 where "ruleName" = $1 and ("universityId" = $2 or "universityId" is null)`,
		name, *universityID, strconv.FormatFloat(multiplier, 'f', -1, 64))
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return errors.New("ضریب یافت نشد یا متعلق به دانشگاه دیگری است.")
	}
	return nil
}

// DeleteTeachingCoefficient removes one coefficient inside the university
// scope (the CRUD delete upstream never exposed).
func (e *Engine) DeleteTeachingCoefficient(ctx context.Context, universityID *int64, id int64) error {
	if id <= 0 {
		return errors.New("شناسهٔ ضریب نامعتبر است.")
	}
	if universityID == nil {
		return errors.New("دانشگاه فعال نامشخص است.")
	}
	tag, err := e.Pool.Exec(ctx, `
		delete from teaching_coefficients
		 where id = $1 and ("universityId" = $2 or "universityId" is null)`, id, *universityID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return errors.New("ضریب یافت نشد یا متعلق به دانشگاه دیگری است.")
	}
	return nil
}

// ─────────────────── calculation rules ───────────────────

// CalculationRule is one payroll_calculation_rules row (editable columns).
type CalculationRule struct {
	ID              int64    `json:"id"`
	OfferingType    *string  `json:"offeringType"`
	ProfessorRole   *string  `json:"professorRole"`
	AcademicRank    *string  `json:"academicRank"`
	Expression      *string  `json:"expression"`
	DepartmentID    *int64   `json:"departmentId"`
	CourseType      *string  `json:"courseType"`
	RepeatNumber    *int     `json:"repeatNumber"`
	FlatBase        *float64 `json:"flatBase"`
	ClassMode       string   `json:"classMode"`
	MinStudents     *int     `json:"minStudents"`
	MaxStudents     *int     `json:"maxStudents"`
	PerStudentHours *float64 `json:"perStudentHours"`
	Title           *string  `json:"title"`
	IsActive        int      `json:"isActive"`
	UniversityID    *int64   `json:"universityId"`
}

// CalculationRuleInput mirrors calculationRuleSchema / PayrollRuleInput.
type CalculationRuleInput struct {
	OfferingType    *string  `json:"offeringType"`
	ProfessorRole   *string  `json:"professorRole"`
	AcademicRank    *string  `json:"academicRank"`
	Expression      *string  `json:"expression"`
	DepartmentID    *int64   `json:"departmentId"`
	CourseType      *string  `json:"courseType"`
	RepeatNumber    *int     `json:"repeatNumber"`
	FlatBase        *float64 `json:"flatBase"`
	ClassMode       *string  `json:"classMode"`
	MinStudents     *int     `json:"minStudents"`
	MaxStudents     *int     `json:"maxStudents"`
	PerStudentHours *float64 `json:"perStudentHours"`
	Title           string   `json:"title"`
	IsActive        *int     `json:"isActive"`
}

func trimPtr(s *string, max int) (*string, error) {
	if s == nil {
		return nil, nil
	}
	v := strings.TrimSpace(*s)
	if v == "" {
		return nil, nil
	}
	if len([]rune(v)) > max {
		return nil, errors.New("داده ورودی معتبر نیست.")
	}
	return &v, nil
}

// ValidateCalculationRule mirrors the upstream zod schema + superRefine
// (student window order, formula syntax). It normalizes in place: trims,
// empty strings become NULL, classMode defaults to ANY, isActive to 1.
func ValidateCalculationRule(in *CalculationRuleInput) error {
	var err error
	if in.OfferingType, err = trimPtr(in.OfferingType, 50); err != nil {
		return err
	}
	if in.ProfessorRole, err = trimPtr(in.ProfessorRole, 50); err != nil {
		return err
	}
	if in.AcademicRank, err = trimPtr(in.AcademicRank, 50); err != nil {
		return err
	}
	if in.CourseType, err = trimPtr(in.CourseType, 50); err != nil {
		return err
	}
	if in.Expression, err = trimPtr(in.Expression, 500); err != nil {
		return err
	}
	in.Title = strings.TrimSpace(in.Title)
	if l := len([]rune(in.Title)); l < 1 || l > 150 {
		return errors.New("عنوان قانون باید ۱ تا ۱۵۰ نویسه باشد.")
	}
	if in.DepartmentID != nil && *in.DepartmentID <= 0 {
		return errors.New("داده ورودی معتبر نیست.")
	}
	if in.RepeatNumber != nil && (*in.RepeatNumber < 1 || *in.RepeatNumber > 20) {
		return errors.New("داده ورودی معتبر نیست.")
	}
	if in.FlatBase != nil && (math.IsNaN(*in.FlatBase) || *in.FlatBase < 0 || *in.FlatBase > 999999999999) {
		return errors.New("داده ورودی معتبر نیست.")
	}
	if in.PerStudentHours != nil && (math.IsNaN(*in.PerStudentHours) || *in.PerStudentHours < 0 || *in.PerStudentHours > 999) {
		return errors.New("داده ورودی معتبر نیست.")
	}
	for _, n := range []*int{in.MinStudents, in.MaxStudents} {
		if n != nil && (*n < 0 || *n > 100000) {
			return errors.New("داده ورودی معتبر نیست.")
		}
	}
	if in.MinStudents != nil && in.MaxStudents != nil && *in.MinStudents > *in.MaxStudents {
		return errors.New("حداکثر تعداد دانشجو باید ≥ حداقل باشد.")
	}
	mode := "ANY"
	if in.ClassMode != nil && strings.TrimSpace(*in.ClassMode) != "" {
		mode = strings.TrimSpace(*in.ClassMode)
	}
	switch mode {
	case "ANY", "WITH_CLASS", "NO_CLASS":
	default:
		return errors.New("داده ورودی معتبر نیست.")
	}
	in.ClassMode = &mode
	if in.IsActive == nil {
		one := 1
		in.IsActive = &one
	} else if *in.IsActive != 0 && *in.IsActive != 1 {
		return errors.New("داده ورودی معتبر نیست.")
	}
	if in.Expression != nil {
		if bad := ValidateFormula(*in.Expression); bad != "" {
			return errors.New(bad)
		}
	}
	return nil
}

// ListCalculationRules lists scoped rules. Upstream lists active rules only;
// activeOnly=false also returns inactive rows so the UI can reactivate them.
func (e *Engine) ListCalculationRules(ctx context.Context, universityID *int64, activeOnly bool) ([]CalculationRule, error) {
	conds := []string{}
	args := []any{}
	if activeOnly {
		conds = append(conds, `"isActive" = 1`)
	}
	if universityID != nil {
		args = append(args, *universityID)
		conds = append(conds, `("universityId" = $1 or "universityId" is null)`)
	}
	where := ""
	if len(conds) > 0 {
		where = " where " + strings.Join(conds, " and ")
	}
	rows, err := e.Pool.Query(ctx, `
		select id, "offeringType", "professorRole", "academicRank", expression,
		       "departmentId", "courseType", "repeatNumber", "flatBase"::float8,
		       coalesce("classMode",'ANY'), "minStudents", "maxStudents",
		       "perStudentHours"::float8, title, coalesce("isActive",1), "universityId"
		  from payroll_calculation_rules`+where+` order by id`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []CalculationRule{}
	for rows.Next() {
		var r CalculationRule
		if err := rows.Scan(&r.ID, &r.OfferingType, &r.ProfessorRole, &r.AcademicRank, &r.Expression,
			&r.DepartmentID, &r.CourseType, &r.RepeatNumber, &r.FlatBase, &r.ClassMode,
			&r.MinStudents, &r.MaxStudents, &r.PerStudentHours, &r.Title, &r.IsActive, &r.UniversityID); err == nil {
			out = append(out, r)
		}
	}
	return out, rows.Err()
}

func numText(v *float64) *string {
	if v == nil {
		return nil
	}
	s := strconv.FormatFloat(*v, 'f', -1, 64)
	return &s
}

// CreateCalculationRule ports createPayrollCalculationRuleAction.
func (e *Engine) CreateCalculationRule(ctx context.Context, universityID *int64, in CalculationRuleInput) (int64, error) {
	if err := ValidateCalculationRule(&in); err != nil {
		return 0, err
	}
	if universityID == nil {
		return 0, errors.New("دانشگاه فعال نامشخص است.")
	}
	var id int64
	err := e.Pool.QueryRow(ctx, `
		insert into payroll_calculation_rules
		  ("universityId","offeringType","professorRole","academicRank",expression,
		   "departmentId","courseType","repeatNumber","flatBase","classMode",
		   "minStudents","maxStudents","perStudentHours",title,"isActive")
		values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) returning id`,
		*universityID, in.OfferingType, in.ProfessorRole, in.AcademicRank, in.Expression,
		in.DepartmentID, in.CourseType, in.RepeatNumber, numText(in.FlatBase), *in.ClassMode,
		in.MinStudents, in.MaxStudents, numText(in.PerStudentHours), in.Title, *in.IsActive).Scan(&id)
	return id, err
}

// ownedRuleUniversity mirrors ownedRuleId: the rule must exist and belong to
// the active university or be global.
func (e *Engine) ownedRuleUniversity(ctx context.Context, universityID *int64, id int64) error {
	if universityID == nil {
		return errors.New("دانشگاه فعال نامشخص است.")
	}
	var owner *int64
	err := e.Pool.QueryRow(ctx, `select "universityId" from payroll_calculation_rules where id = $1`, id).Scan(&owner)
	if err != nil {
		return errors.New("رکورد یافت نشد یا متعلق به دانشگاه دیگری است.")
	}
	if owner != nil && *owner != *universityID {
		return errors.New("رکورد یافت نشد یا متعلق به دانشگاه دیگری است.")
	}
	return nil
}

// UpdateCalculationRule ports updatePayrollCalculationRuleAction (full replace
// of the editable columns, like ruleValues upstream).
func (e *Engine) UpdateCalculationRule(ctx context.Context, universityID *int64, id int64, in CalculationRuleInput) error {
	if id <= 0 {
		return errors.New("شناسهٔ نامعتبر است.")
	}
	if err := ValidateCalculationRule(&in); err != nil {
		return err
	}
	if err := e.ownedRuleUniversity(ctx, universityID, id); err != nil {
		return err
	}
	tag, err := e.Pool.Exec(ctx, `
		update payroll_calculation_rules set
		  "offeringType" = $2, "professorRole" = $3, "academicRank" = $4, expression = $5,
		  "departmentId" = $6, "courseType" = $7, "repeatNumber" = $8, "flatBase" = $9,
		  "classMode" = $10, "minStudents" = $11, "maxStudents" = $12,
		  "perStudentHours" = $13, title = $14, "isActive" = $15, "updatedAt" = now()
		 where id = $1 and ("universityId" = $16 or "universityId" is null)`,
		id, in.OfferingType, in.ProfessorRole, in.AcademicRank, in.Expression,
		in.DepartmentID, in.CourseType, in.RepeatNumber, numText(in.FlatBase), *in.ClassMode,
		in.MinStudents, in.MaxStudents, numText(in.PerStudentHours), in.Title, *in.IsActive, *universityID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return errors.New("رکورد یافت نشد یا متعلق به دانشگاه دیگری است.")
	}
	return nil
}

// DeleteCalculationRule ports deletePayrollCalculationRuleAction.
func (e *Engine) DeleteCalculationRule(ctx context.Context, universityID *int64, id int64) error {
	if id <= 0 {
		return errors.New("شناسهٔ نامعتبر است.")
	}
	if err := e.ownedRuleUniversity(ctx, universityID, id); err != nil {
		return err
	}
	tag, err := e.Pool.Exec(ctx, `
		delete from payroll_calculation_rules
		 where id = $1 and ("universityId" = $2 or "universityId" is null)`, id, *universityID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return errors.New("رکورد یافت نشد یا متعلق به دانشگاه دیگری است.")
	}
	return nil
}
