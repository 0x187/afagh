// ═══ Student-id formula model library (cluster B) ═══
//
// CRUD for student_id_formula_models — port of upstream
// saveFormulaModelAction / deleteFormulaModelAction plus the page list.
// A model is only a template; the active per-degree formula stays in
// student_id_formulas.
//
// Safety deviation: upstream delete also matched global models
// (universityId IS NULL), so any university's ADMIN could delete the
// shared seeded library for everyone. Here global models are read-only;
// update/delete apply to the owning university's models only.
package admin

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5"
)

// FormulaModelItem is one library model.
type FormulaModelItem struct {
	ID           int64   `json:"id"`
	UniversityID *int64  `json:"universityId"`
	Title        string  `json:"title"`
	Formula      string  `json:"formula"`
	Note         *string `json:"note"`
	IsActive     bool    `json:"isActive"`
	Editable     bool    `json:"editable"`
}

// ListFormulaModels returns global + own-university models.
func (s *Service) ListFormulaModels(ctx context.Context, uniID int64) ([]FormulaModelItem, error) {
	rows, err := s.DB.Pool.Query(ctx, `
		select id, "universityId", title, formula, note, coalesce("isActive",true)
		  from student_id_formula_models
		 where "universityId" = $1 or "universityId" is null
		 order by "universityId" nulls first, id`, uniID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []FormulaModelItem{}
	for rows.Next() {
		var m FormulaModelItem
		if err := rows.Scan(&m.ID, &m.UniversityID, &m.Title, &m.Formula, &m.Note, &m.IsActive); err != nil {
			continue
		}
		m.Editable = m.UniversityID != nil && *m.UniversityID == uniID
		out = append(out, m)
	}
	return out, rows.Err()
}

func validateFormulaModelInput(title, formula, note string) (string, string, *string, error) {
	t := strings.TrimSpace(title)
	f := strings.TrimSpace(formula)
	if t == "" {
		return "", "", nil, errors.New("عنوان مدل الزامی است.")
	}
	if len([]rune(t)) > 150 {
		return "", "", nil, errors.New("عنوان مدل بیش از حد مجاز است.")
	}
	if f == "" {
		return "", "", nil, errors.New("فرمول الزامی است.")
	}
	if len(f) > 255 {
		return "", "", nil, errors.New("فرمول بیش از حد مجاز است.")
	}
	if errs := ValidateStudentIDFormula(f); len(errs) > 0 {
		return "", "", nil, errors.New(strings.Join(errs, " ؛ "))
	}
	var notePtr *string
	if n := strings.TrimSpace(note); n != "" {
		if r := []rune(n); len(r) > 200 {
			n = string(r[:200])
		}
		notePtr = &n
	}
	return t, f, notePtr, nil
}

func (s *Service) formulaModelTitleTaken(ctx context.Context, uniID int64, title string, excludeID int64) (bool, error) {
	var n int
	err := s.DB.Pool.QueryRow(ctx, `
		select count(*) from student_id_formula_models
		 where title = $2 and ("universityId" = $1 or "universityId" is null) and id <> $3`,
		uniID, title, excludeID).Scan(&n)
	return n > 0, err
}

// CreateFormulaModel ports saveFormulaModelAction.
func (s *Service) CreateFormulaModel(ctx context.Context, uniID int64, title, formula, note string) (int64, error) {
	t, f, notePtr, err := validateFormulaModelInput(title, formula, note)
	if err != nil {
		return 0, err
	}
	taken, err := s.formulaModelTitleTaken(ctx, uniID, t, 0)
	if err != nil {
		return 0, err
	}
	if taken {
		return 0, fmt.Errorf("مدلی با عنوان «%s» از قبل وجود دارد.", t)
	}
	var id int64
	err = s.DB.Pool.QueryRow(ctx, `
		insert into student_id_formula_models ("universityId", title, formula, note)
		values ($1,$2,$3,$4) returning id`, uniID, t, f, notePtr).Scan(&id)
	return id, err
}

// UpdateFormulaModel edits an own-university model.
func (s *Service) UpdateFormulaModel(ctx context.Context, uniID, id int64, title, formula, note string) error {
	if id <= 0 {
		return errors.New("مدل معتبر نیست.")
	}
	t, f, notePtr, err := validateFormulaModelInput(title, formula, note)
	if err != nil {
		return err
	}
	taken, err := s.formulaModelTitleTaken(ctx, uniID, t, id)
	if err != nil {
		return err
	}
	if taken {
		return fmt.Errorf("مدلی با عنوان «%s» از قبل وجود دارد.", t)
	}
	tag, err := s.DB.Pool.Exec(ctx, `
		update student_id_formula_models set title = $3, formula = $4, note = $5
		 where id = $1 and "universityId" = $2`, id, uniID, t, f, notePtr)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return errors.New("مدل یافت نشد یا سراسری و غیرقابل ویرایش است.")
	}
	return nil
}

// DeleteFormulaModel ports deleteFormulaModelAction (own-university only).
func (s *Service) DeleteFormulaModel(ctx context.Context, uniID, id int64) error {
	if id <= 0 {
		return errors.New("مدل معتبر نیست.")
	}
	// Distinguish "global, read-only" from "not found" for a clear message.
	var modelUni *int64
	err := s.DB.Pool.QueryRow(ctx,
		`select "universityId" from student_id_formula_models where id = $1`, id).Scan(&modelUni)
	if errors.Is(err, pgx.ErrNoRows) {
		return errors.New("مدل یافت نشد.")
	}
	if err != nil {
		return err
	}
	if modelUni == nil {
		return errors.New("مدل سراسری قابل حذف نیست.")
	}
	if *modelUni != uniID {
		return errors.New("این مدل متعلق به دانشگاه دیگری است.")
	}
	_, err = s.DB.Pool.Exec(ctx,
		`delete from student_id_formula_models where id = $1 and "universityId" = $2`, id, uniID)
	return err
}
