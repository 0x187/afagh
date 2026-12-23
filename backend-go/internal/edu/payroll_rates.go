// ═══ Professor term rates/profiles (0154/0155) — port of rate-match.ts and
// api/admin/payroll/term-rates + term-profiles routes. Rate policy: hourly,
// per term, rank+base only (no degree dimension); yearly table is only the
// default (hourly = baseRatePerUnit / 16).
package edu

import (
	"context"
	"errors"
	"math"
	"regexp"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"backend-go/internal/session"
)

const UnitToHours = 16

var (
	rateKeyStripRe = regexp.MustCompile(`[\x{200b}-\x{200f}\x{202a}-\x{202e}\x{feff}-]`)
	rateKeyPunctRe = regexp.MustCompile(`[()\[\].,\-_/\\]`)
	rateKeySpaceRe = regexp.MustCompile(`\s+`)
)

// NormalizeRateKey makes rank matching resilient to Arabic/Persian spelling.
func NormalizeRateKey(v *string) string {
	if v == nil {
		return ""
	}
	s := *v
	s = strings.NewReplacer(
		"ي", "ی", "ى", "ی", "ك", "ک", "أ", "ا", "إ", "ا", "آ", "ا",
		"ة", "ه", "ؤ", "و", "ئ", "ی",
	).Replace(s)
	s = rateKeyStripRe.ReplaceAllString(s, "")
	s = strings.ToLower(s)
	s = rateKeyPunctRe.ReplaceAllString(s, "")
	s = rateKeySpaceRe.ReplaceAllString(s, "")
	return strings.TrimSpace(s)
}

type TermRateLike struct {
	ID           int64
	StaffID      *int64
	AcademicRank *string
	AcademicBase *string
	HourlyRate   float64
}

type YearlyRateLike struct {
	ID              int64
	AcademicRank    *string
	AcademicBase    *string
	BaseRatePerUnit float64
	EffectiveYear   *int
}

func YearlyUnitRateToHourly(unitRate float64) float64 {
	return math.Round(unitRate / UnitToHours)
}

// PickTeachingHourlyRate: term staff override → term rank+base → term rank
// (no base) → yearly default. Returns hourly rate + source, or ok=false.
func PickTeachingHourlyRate(termRows []TermRateLike, yearlyRows []YearlyRateLike, staffID *int64, rank, base *string, fiscalYear int) (float64, string, bool) {
	baseOk := func(rowBase, staffBase *string) bool {
		return rowBase == nil || (staffBase != nil && *rowBase == *staffBase)
	}
	rankOk := func(rowRank, staffRank *string) bool {
		return NormalizeRateKey(staffRank) != "" && NormalizeRateKey(rowRank) == NormalizeRateKey(staffRank)
	}

	var staffRows []TermRateLike
	for _, r := range termRows {
		if r.StaffID != nil && staffID != nil && *r.StaffID == *staffID && baseOk(r.AcademicBase, base) {
			staffRows = append(staffRows, r)
		}
	}
	sort.SliceStable(staffRows, func(i, j int) bool {
		spec := func(r TermRateLike) int {
			n := 0
			if r.AcademicRank != nil {
				n++
			}
			if r.AcademicBase != nil {
				n++
			}
			return n
		}
		if spec(staffRows[i]) != spec(staffRows[j]) {
			return spec(staffRows[i]) > spec(staffRows[j])
		}
		return staffRows[i].ID < staffRows[j].ID
	})
	if len(staffRows) > 0 {
		return staffRows[0].HourlyRate, "TERM_STAFF", true
	}

	var exactBase, genericRank []TermRateLike
	for _, r := range termRows {
		if r.StaffID != nil || !rankOk(r.AcademicRank, rank) {
			continue
		}
		if r.AcademicBase != nil && base != nil && *r.AcademicBase == *base {
			exactBase = append(exactBase, r)
		}
		if r.AcademicBase == nil {
			genericRank = append(genericRank, r)
		}
	}
	sort.SliceStable(exactBase, func(i, j int) bool { return exactBase[i].ID < exactBase[j].ID })
	if len(exactBase) > 0 {
		return exactBase[0].HourlyRate, "TERM_RANK", true
	}
	sort.SliceStable(genericRank, func(i, j int) bool { return genericRank[i].ID < genericRank[j].ID })
	if len(genericRank) > 0 {
		return genericRank[0].HourlyRate, "TERM_RANK", true
	}

	var yearly []YearlyRateLike
	for _, r := range yearlyRows {
		year := 0
		if r.EffectiveYear != nil {
			year = *r.EffectiveYear
		}
		if year > fiscalYear {
			continue
		}
		if rankOk(r.AcademicRank, rank) && baseOk(r.AcademicBase, base) {
			yearly = append(yearly, r)
		}
	}
	sort.SliceStable(yearly, func(i, j int) bool {
		bi, bj := yearly[i].AcademicBase != nil, yearly[j].AcademicBase != nil
		if bi != bj {
			return bi
		}
		yi, yj := 0, 0
		if yearly[i].EffectiveYear != nil {
			yi = *yearly[i].EffectiveYear
		}
		if yearly[j].EffectiveYear != nil {
			yj = *yearly[j].EffectiveYear
		}
		if yi != yj {
			return yi > yj
		}
		return yearly[i].ID < yearly[j].ID
	})
	if len(yearly) > 0 {
		return YearlyUnitRateToHourly(yearly[0].BaseRatePerUnit), "YEARLY", true
	}
	return 0, "", false
}

// ── CRUD (current term, active university) ──

type TermRate struct {
	ID           int64   `json:"id"`
	TermID       int64   `json:"termId"`
	StaffID      *int64  `json:"staffId"`
	AcademicRank *string `json:"academicRank"`
	AcademicBase *string `json:"academicBase"`
	HourlyRate   float64 `json:"hourlyRate"`
	UniversityID *int64  `json:"universityId"`
	UpdatedAt    *string `json:"updatedAt"`
}

type TermProfile struct {
	ID           int64   `json:"id"`
	TermID       int64   `json:"termId"`
	StaffID      int64   `json:"staffId"`
	AcademicRank *string `json:"academicRank"`
	AcademicBase *string `json:"academicBase"`
	UniversityID *int64  `json:"universityId"`
	UpdatedAt    *string `json:"updatedAt"`
}

type TermStaffOption struct {
	StaffID      int64   `json:"staffId"`
	StaffCode    *string `json:"staffCode"`
	AcademicRank *string `json:"academicRank"`
	AcademicBase *string `json:"academicBase"`
	Name         string  `json:"name"`
}

func (s *Service) currentTermID(ctx context.Context) *int64 {
	var id int64
	if err := s.Pool.QueryRow(ctx, `select id from academic_terms where "isCurrent" = 1 limit 1`).Scan(&id); err != nil {
		return nil
	}
	return &id
}

func (s *Service) termStaffOptions(ctx context.Context) []TermStaffOption {
	rows, err := s.Pool.Query(ctx, `
		select distinct s.id, s."staffCode", s."academicRank", s."academicBase",
		       trim(concat(u."firstName", ' ', u."lastName"))
		  from staff s join users u on u.id = s."userId"
		 where exists (
		         select 1 from course_offerings o join academic_terms t on t.id = o."termId"
		          where t."isCurrent" = 1 and o."isActive" = 1 and o."professorId" = s.id)
		    or exists (
		         select 1 from offering_professors op
		           join course_offerings o2 on o2.id = op."offeringId"
		           join academic_terms t2 on t2.id = o2."termId"
		          where t2."isCurrent" = 1 and o2."isActive" = 1 and op."staffId" = s.id)
		 order by 5`)
	if err != nil {
		return []TermStaffOption{}
	}
	defer rows.Close()
	out := []TermStaffOption{}
	for rows.Next() {
		var o TermStaffOption
		if err := rows.Scan(&o.StaffID, &o.StaffCode, &o.AcademicRank, &o.AcademicBase, &o.Name); err == nil {
			out = append(out, o)
		}
	}
	return out
}

type TermRatesData struct {
	TermID       *int64            `json:"termId"`
	TermRates    []TermRate        `json:"termRates"`
	StaffOptions []TermStaffOption `json:"staffOptions"`
}

func (s *Service) TermRatesList(ctx context.Context, user *session.User, uniCookie string) (*TermRatesData, error) {
	uniID := s.optionalUniversityID(ctx, user, uniCookie)
	termID := s.currentTermID(ctx)
	data := &TermRatesData{TermID: termID, TermRates: []TermRate{}, StaffOptions: []TermStaffOption{}}
	if termID == nil {
		return data, nil
	}
	rows, err := s.Pool.Query(ctx, `
		select id, "termId", "staffId", "academicRank", "academicBase",
		       "hourlyRate"::float8, "universityId", "updatedAt"
		  from teaching_term_rates
		 where "termId" = $1 and ($2::bigint is null or "universityId" = $2 or "universityId" is null)
		 order by id`, *termID, uniID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var r TermRate
		var updated *time.Time
		if err := rows.Scan(&r.ID, &r.TermID, &r.StaffID, &r.AcademicRank, &r.AcademicBase,
			&r.HourlyRate, &r.UniversityID, &updated); err == nil {
			r.UpdatedAt = timeISO(updated)
			data.TermRates = append(data.TermRates, r)
		}
	}
	data.StaffOptions = s.termStaffOptions(ctx)
	return data, nil
}

type TermRateInput struct {
	ID           *int64  `json:"id"`
	AcademicRank string  `json:"academicRank"`
	AcademicBase string  `json:"academicBase"`
	HourlyRate   float64 `json:"hourlyRate"`
}

func (s *Service) TermRateSave(ctx context.Context, user *session.User, uniCookie string, in TermRateInput) (int64, error) {
	uniID, err := s.UniversityID(ctx, user, uniCookie)
	if err != nil {
		return 0, errors.New("دانشگاه فعال نامشخص است.")
	}
	termID := s.currentTermID(ctx)
	if termID == nil {
		return 0, errors.New("ترم جاری مشخص نیست.")
	}
	rank := strings.TrimSpace(in.AcademicRank)
	base := strings.TrimSpace(in.AcademicBase)
	if utf8.RuneCountInString(rank) < 1 || utf8.RuneCountInString(rank) > 50 ||
		utf8.RuneCountInString(base) < 1 || utf8.RuneCountInString(base) > 20 ||
		in.HourlyRate < 1 || in.HourlyRate > 999999999999 {
		return 0, errors.New("داده نامعتبر است.")
	}
	hourly := math.Round(in.HourlyRate)
	if in.ID != nil && *in.ID > 0 {
		var ownUni *int64
		if err := s.Pool.QueryRow(ctx, `select "universityId" from teaching_term_rates where id = $1`, *in.ID).Scan(&ownUni); err != nil {
			return 0, errors.New("نرخ ترمی یافت نشد.")
		}
		if ownUni != nil && *ownUni != uniID {
			return 0, errors.New("نرخ ترمی متعلق به دانشگاه دیگری است.")
		}
		_, err := s.Pool.Exec(ctx, `
			update teaching_term_rates set "academicRank" = $2, "academicBase" = $3,
			  "hourlyRate" = $4, "updatedAt" = now()
			 where id = $1 and ("universityId" = $5 or "universityId" is null)`,
			*in.ID, rank, base, hourly, uniID)
		return *in.ID, err
	}
	var id int64
	err = s.Pool.QueryRow(ctx, `
		insert into teaching_term_rates ("termId", "staffId", "academicRank", "academicBase", "hourlyRate", "universityId")
		values ($1, null, $2, $3, $4, $5) returning id`,
		*termID, rank, base, hourly, uniID).Scan(&id)
	return id, err
}

func (s *Service) TermRateDelete(ctx context.Context, user *session.User, uniCookie string, id int64) error {
	uniID, err := s.UniversityID(ctx, user, uniCookie)
	if err != nil {
		return errors.New("دانشگاه فعال نامشخص است.")
	}
	if id <= 0 {
		return errors.New("invalid_id")
	}
	var ownUni *int64
	if err := s.Pool.QueryRow(ctx, `select "universityId" from teaching_term_rates where id = $1`, id).Scan(&ownUni); err != nil {
		return errors.New("نرخ ترمی یافت نشد.")
	}
	if ownUni != nil && *ownUni != uniID {
		return errors.New("نرخ ترمی متعلق به دانشگاه دیگری است.")
	}
	_, err = s.Pool.Exec(ctx, `
		delete from teaching_term_rates
		 where id = $1 and ("universityId" = $2 or "universityId" is null)`, id, uniID)
	return err
}

type TermProfilesData struct {
	TermID       *int64            `json:"termId"`
	Profiles     []TermProfile     `json:"profiles"`
	StaffOptions []TermStaffOption `json:"staffOptions"`
}

func (s *Service) TermProfilesList(ctx context.Context, user *session.User, uniCookie string) (*TermProfilesData, error) {
	uniID := s.optionalUniversityID(ctx, user, uniCookie)
	termID := s.currentTermID(ctx)
	data := &TermProfilesData{TermID: termID, Profiles: []TermProfile{}, StaffOptions: []TermStaffOption{}}
	if termID == nil {
		return data, nil
	}
	rows, err := s.Pool.Query(ctx, `
		select id, "termId", "staffId", "academicRank", "academicBase", "universityId", "updatedAt"
		  from professor_term_profiles
		 where "termId" = $1 and ($2::bigint is null or "universityId" = $2 or "universityId" is null)
		 order by id`, *termID, uniID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var p TermProfile
		var updated *time.Time
		if err := rows.Scan(&p.ID, &p.TermID, &p.StaffID, &p.AcademicRank, &p.AcademicBase,
			&p.UniversityID, &updated); err == nil {
			p.UpdatedAt = timeISO(updated)
			data.Profiles = append(data.Profiles, p)
		}
	}
	data.StaffOptions = s.termStaffOptions(ctx)
	return data, nil
}

type TermProfileInput struct {
	StaffID      int64   `json:"staffId"`
	AcademicRank *string `json:"academicRank"`
	AcademicBase *string `json:"academicBase"`
}

func (s *Service) TermProfileSave(ctx context.Context, user *session.User, uniCookie string, in TermProfileInput) (int64, error) {
	uniID, err := s.UniversityID(ctx, user, uniCookie)
	if err != nil {
		return 0, errors.New("دانشگاه فعال نامشخص است.")
	}
	termID := s.currentTermID(ctx)
	if termID == nil {
		return 0, errors.New("ترم جاری مشخص نیست.")
	}
	if in.StaffID <= 0 {
		return 0, errors.New("داده نامعتبر است.")
	}
	rank := strPtr(strVal(in.AcademicRank))
	base := strPtr(strVal(in.AcademicBase))
	if (rank != nil && utf8.RuneCountInString(*rank) > 50) ||
		(base != nil && utf8.RuneCountInString(*base) > 20) {
		return 0, errors.New("داده نامعتبر است.")
	}
	if rank == nil && base == nil {
		return 0, errors.New("دست‌کم رتبه یا پایه باید پر شود؛ در غیر این صورت سطری ثبت نکنید.")
	}
	var existing int64
	err = s.Pool.QueryRow(ctx, `
		select id from professor_term_profiles where "termId" = $1 and "staffId" = $2 limit 1`,
		*termID, in.StaffID).Scan(&existing)
	if err == nil {
		_, err = s.Pool.Exec(ctx, `
			update professor_term_profiles set "academicRank" = $2, "academicBase" = $3, "updatedAt" = now()
			 where id = $1`, existing, rank, base)
		return existing, err
	}
	var id int64
	err = s.Pool.QueryRow(ctx, `
		insert into professor_term_profiles ("termId", "staffId", "academicRank", "academicBase", "universityId")
		values ($1,$2,$3,$4,$5) returning id`,
		*termID, in.StaffID, rank, base, uniID).Scan(&id)
	return id, err
}

func (s *Service) TermProfileDelete(ctx context.Context, user *session.User, uniCookie string, id int64) error {
	uniID, err := s.UniversityID(ctx, user, uniCookie)
	if err != nil {
		return errors.New("دانشگاه فعال نامشخص است.")
	}
	if id <= 0 {
		return errors.New("invalid_id")
	}
	var ownUni *int64
	if err := s.Pool.QueryRow(ctx, `select "universityId" from professor_term_profiles where id = $1`, id).Scan(&ownUni); err != nil {
		return errors.New("سطر یافت نشد.")
	}
	if ownUni != nil && *ownUni != uniID {
		return errors.New("سطر متعلق به دانشگاه دیگری است.")
	}
	_, err = s.Pool.Exec(ctx, `
		delete from professor_term_profiles
		 where id = $1 and ("universityId" = $2 or "universityId" is null)`, id, uniID)
	return err
}
