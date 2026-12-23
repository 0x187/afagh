// ═══ Compensatory catalog (0137) — port of compensatory-catalog.ts
// needsCompensatory + curriculum-apply.ts resolveStudentCurricula ═══
//
// students.needsCompensatory is the queryable mirror of
// "compensatoryUnits > 0" (kept in sync by a DB trigger, never written by
// hand). The source of truth is compensatoryUnits; the flag is accepted as
// an equivalent signal so a missing one of the two paths changes nothing.
package enroll

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Catalog kinds — curriculum_versions.catalogKind.
const (
	CatalogNormal       = "NORMAL"
	CatalogCompensatory = "COMPENSATORY"
)

// NeedsCompensatory mirrors needsCompensatory() in compensatory-catalog.ts:
// units > 0 OR the needsCompensatory flag set.
func NeedsCompensatory(compensatoryUnits *float64, needsFlag *bool) bool {
	if compensatoryUnits != nil && *compensatoryUnits > 0 {
		return true
	}
	return needsFlag != nil && *needsFlag
}

// CompensatorySource mirrors CompensatorySource in curriculum-apply.ts.
type CompensatorySource string

const (
	CompensatoryDedicated CompensatorySource = "DEDICATED" // standalone COMPENSATORY version
	CompensatoryEmbedded  CompensatorySource = "EMBEDDED"  // normal version still carries COMPENSATORY rows
	CompensatoryNone      CompensatorySource = "NONE"      // not needed, or no compensatory courses defined
)

// StudentCurricula mirrors StudentCurricula: both catalog models for a student.
type StudentCurricula struct {
	NeedsCompensatory  bool
	Normal             ResolutionOutcome
	Compensatory       *ResolutionOutcome
	CompensatorySource CompensatorySource
}

// resolveStudentCurriculumKind is ResolveStudentCurriculum for one catalog
// kind, returning the full outcome (reason + candidates) like Next.
func resolveStudentCurriculumKind(ctx context.Context, pool *pgxpool.Pool, studentID int64, catalogKind string) (ResolutionOutcome, error) {
	var (
		majorID, degreeLevelID *int64
		entryYear              int
		entryTerm              *int
	)
	err := pool.QueryRow(ctx, `
		select "majorId", "degreeLevelId", "entryYear", "entryTerm"
		  from students where id = $1`, studentID).Scan(&majorID, &degreeLevelID, &entryYear, &entryTerm)
	if errors.Is(err, pgx.ErrNoRows) {
		return ResolutionOutcome{Reason: "NO_VERSIONS"}, nil
	}
	if err != nil {
		return ResolutionOutcome{}, err
	}
	if majorID == nil || degreeLevelID == nil {
		return ResolutionOutcome{Reason: "NO_MAJOR_OR_DEGREE"}, nil
	}
	versions, err := loadMajorVersions(ctx, pool, *majorID)
	if err != nil {
		return ResolutionOutcome{}, err
	}
	return ResolveApplicableCurriculum(versions, CurriculumContext{
		MajorID: *majorID, DegreeLevelID: *degreeLevelID, TrackID: nil,
		EntryYear: entryYear, EntryTerm: entryTerm, CatalogKind: catalogKind,
	}), nil
}

// loadMajorVersions fetches every version of a major (filters live in the
// pure resolver, same as curriculum-apply.ts).
func loadMajorVersions(ctx context.Context, pool *pgxpool.Pool, majorID int64) ([]ResolvableVersion, error) {
	rows, err := pool.Query(ctx, `
		select id, "majorId", "degreeLevelId", "trackId", "versionCode", status,
		       "entryYearFrom", "entryYearTo", "entryTermId", coalesce("totalRequiredUnits",0)::int,
		       coalesce("catalogKind",'NORMAL')
		  from curriculum_versions where "majorId" = $1`, majorID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	versions := []ResolvableVersion{}
	for rows.Next() {
		var v ResolvableVersion
		if err := rows.Scan(&v.ID, &v.MajorID, &v.DegreeLevelID, &v.TrackID, &v.VersionCode,
			&v.Status, &v.EntryYearFrom, &v.EntryYearTo, &v.EntryTermID, &v.TotalRequiredUID,
			&v.CatalogKind); err != nil {
			return nil, err
		}
		versions = append(versions, v)
	}
	return versions, rows.Err()
}

// ResolveStudentCurricula mirrors resolveStudentCurricula: a student who
// needs compensatory courses gets BOTH models; when no dedicated
// COMPENSATORY version is published but the normal version still carries
// embedded COMPENSATORY rows (pre-0137 data), the normal version is
// returned as EMBEDDED so current behavior does not change.
func ResolveStudentCurricula(ctx context.Context, pool *pgxpool.Pool, studentID int64) (*StudentCurricula, error) {
	var units *float64
	var flag *bool
	err := pool.QueryRow(ctx, `
		select "compensatoryUnits"::float8, "needsCompensatory"
		  from students where id = $1`, studentID).Scan(&units, &flag)
	if errors.Is(err, pgx.ErrNoRows) {
		normal, nerr := resolveStudentCurriculumKind(ctx, pool, studentID, CatalogNormal)
		if nerr != nil {
			return nil, nerr
		}
		return &StudentCurricula{Normal: normal, CompensatorySource: CompensatoryNone}, nil
	}
	if err != nil {
		return nil, err
	}

	normal, err := resolveStudentCurriculumKind(ctx, pool, studentID, CatalogNormal)
	if err != nil {
		return nil, err
	}
	if !NeedsCompensatory(units, flag) {
		return &StudentCurricula{Normal: normal, CompensatorySource: CompensatoryNone}, nil
	}

	dedicated, err := resolveStudentCurriculumKind(ctx, pool, studentID, CatalogCompensatory)
	if err != nil {
		return nil, err
	}
	if dedicated.Version != nil {
		return &StudentCurricula{
			NeedsCompensatory: true, Normal: normal,
			Compensatory: &dedicated, CompensatorySource: CompensatoryDedicated,
		}, nil
	}

	if normal.Version != nil {
		var embeddedID int64
		err := pool.QueryRow(ctx, `
			select id from curriculum_courses
			 where "curriculumVersionId" = $1 and "roleType" = 'COMPENSATORY' limit 1`,
			normal.Version.ID).Scan(&embeddedID)
		if err == nil {
			comp := normal
			comp.Reason = "RESOLVED"
			return &StudentCurricula{
				NeedsCompensatory: true, Normal: normal,
				Compensatory: &comp, CompensatorySource: CompensatoryEmbedded,
			}, nil
		}
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return nil, err
		}
	}

	return &StudentCurricula{
		NeedsCompensatory: true, Normal: normal, CompensatorySource: CompensatoryNone,
	}, nil
}

// ResolutionReasonMessage mirrors resolutionReasonMessage (Persian, verbatim).
func ResolutionReasonMessage(reason string) string {
	switch reason {
	case "NO_VERSIONS":
		return "برای این رشته هیچ نسخهٔ برنامهٔ درسی ثبت نشده است."
	case "NO_ACTIVE_STATUS":
		return "نسخه‌ها ثبت شده‌اند ولی هیچ‌کدام منتشر نشده‌اند (وضعیت PUBLISHED/ARCHIVED ندارند)."
	case "NO_MAJOR_OR_DEGREE":
		return "نسخهٔ برنامه‌ای برای این رشته/مقطع ثبت نشده است."
	case "NO_ENTRY_WINDOW":
		return "سال ورود دانشجو خارج از پنجرهٔ ورودی همهٔ نسخه‌های این رشته است."
	case "NO_TRACK":
		return "نسخهٔ گرایش‌آزاد و نسخهٔ اختصاصی این گرایش ثبت نشده است."
	case "NO_COMPENSATORY_CATALOG":
		return "کاتالوگ جبرانی برای این رشته/مقطع/سال ورود منتشر نشده است."
	default: // RESOLVED
		return ""
	}
}
