// ═══ Wave E — education/thesis + remaining admin/student pages ═══
// Port of the Next.js reference (afagh-next) modules that had no Go/React
// counterpart yet: thesis supervision quotas/requests/research areas,
// curriculum planning mode + coverage, schedule week pattern, course modes,
// document templates + docx print, evaluation sources/staff, professor
// rates/term profiles, midterm deadline, and the remaining admin/student/
// professor pages. Same tables/columns, roles and Persian messages.
package edu

import (
	"context"
	"errors"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"backend-go/internal/scope"
	"backend-go/internal/session"
)

// Service is the Wave E service (owner pool, shared PG schema).
type Service struct {
	Pool  *pgxpool.Pool
	Scope *scope.Service
}

func New(pool *pgxpool.Pool, scopeSvc *scope.Service) *Service {
	return &Service{Pool: pool, Scope: scopeSvc}
}

func hasRole(user *session.User, roles ...string) bool {
	for _, r := range user.Roles {
		for _, want := range roles {
			if r == want {
				return true
			}
		}
	}
	return false
}

// UniversityID resolves the active university (cookie selection + access),
// mirroring getCurrentUniversity/isRealUniversityId in the reference.
func (s *Service) UniversityID(ctx context.Context, user *session.User, uniCookie string) (int64, error) {
	uni, err := s.Scope.CurrentUniversity(ctx, user, uniCookie)
	if err != nil || uni.ID <= 0 || uni.Kind == "NONE" {
		return 0, errors.New("دانشگاه فعال نامشخص است.")
	}
	return uni.ID, nil
}

// selectedTerm mirrors getSelectedTerm: cookie term if valid, else the
// effective-current term of the university.
func (s *Service) selectedTerm(ctx context.Context, uniID int64, termCookie string) *scope.TermScope {
	var wanted *int64
	if id, err := strconv.ParseInt(strings.TrimSpace(termCookie), 10, 64); err == nil && id > 0 {
		wanted = &id
	}
	sel := s.Scope.GetTermScope(ctx, &uniID, wanted)
	pick := sel.SelectedID
	if pick == nil {
		pick = sel.EffectiveID
	}
	if pick == nil {
		return nil
	}
	for i := range sel.Terms {
		if sel.Terms[i].ID == *pick {
			return &sel.Terms[i]
		}
	}
	// Selected term beyond the switcher cap is appended by GetTermScope;
	// fall back to a direct read so academicYear is never lost.
	var t scope.TermScope
	var isCurrent *int
	err := s.Pool.QueryRow(ctx, `
		select id, "termCode", title, "startDate", "endDate", "isCurrent", "termType", "academicYear", "sortOrder"
		  from academic_terms where id = $1 and "universityId" = $2`, *pick, uniID).
		Scan(&t.ID, &t.TermCode, &t.Title, &t.StartDate, &t.EndDate, &isCurrent, &t.TermType, &t.AcademicYear, &t.SortOrder)
	if err != nil {
		return nil
	}
	t.IsCurrent = isCurrent != nil && *isCurrent != 0
	return &t
}

// setting reads system_settings → env → default, same order as settings.ts.
// The THESIS_* keys are not in the Go settings registry yet, so they are read
// directly here with the reference defaults.
func (s *Service) setting(ctx context.Context, key, def string) string {
	var v *string
	if err := s.Pool.QueryRow(ctx, `select value from system_settings where "key" = $1`, key).Scan(&v); err == nil && v != nil && *v != "" {
		return *v
	}
	if env := os.Getenv(key); env != "" {
		return env
	}
	return def
}

func (s *Service) settingBool(ctx context.Context, key string, def bool) bool {
	raw := s.setting(ctx, key, "")
	if raw == "" {
		return def
	}
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "1", "true", "yes", "on":
		return true
	}
	return false
}

func (s *Service) settingNumber(ctx context.Context, key string, def float64) float64 {
	raw := s.setting(ctx, key, "")
	if raw == "" {
		return def
	}
	n, err := strconv.ParseFloat(strings.TrimSpace(raw), 64)
	if err != nil {
		return def
	}
	return n
}

// staffOfUser mirrors getStaffByUser.
type staffRow struct {
	ID           int64
	UniversityID *int64
	DepartmentID *int64
}

func (s *Service) staffOfUser(ctx context.Context, userID int64) (*staffRow, error) {
	var st staffRow
	err := s.Pool.QueryRow(ctx, `
		select id, "universityId", "departmentId" from staff where "userId" = $1 limit 1`, userID).
		Scan(&st.ID, &st.UniversityID, &st.DepartmentID)
	if err != nil {
		return nil, err
	}
	return &st, nil
}

// studentOfUser mirrors getStudentByUser (fields the Wave E pages need).
type studentRow struct {
	ID           int64
	UserID       int64
	UniversityID *int64
	MajorID      *int64
	EntryYear    *int
	StudentCode  string
	Status       *string
}

func (s *Service) studentOfUser(ctx context.Context, userID int64) (*studentRow, error) {
	var st studentRow
	err := s.Pool.QueryRow(ctx, `
		select id, "userId", "universityId", "majorId", "entryYear", coalesce("studentCode",''), status
		  from students where "userId" = $1 limit 1`, userID).
		Scan(&st.ID, &st.UserID, &st.UniversityID, &st.MajorID, &st.EntryYear, &st.StudentCode, &st.Status)
	if err != nil {
		return nil, err
	}
	return &st, nil
}

func timeISO(t *time.Time) *string {
	if t == nil {
		return nil
	}
	v := t.UTC().Format(time.RFC3339)
	return &v
}

func strPtr(s string) *string {
	if strings.TrimSpace(s) == "" {
		return nil
	}
	v := strings.TrimSpace(s)
	return &v
}

func intPtrOrNil(v int64) *int64 {
	if v <= 0 {
		return nil
	}
	return &v
}
