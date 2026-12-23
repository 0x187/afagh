// ═══ Curriculum version resolution — port of curriculum-resolution.ts (Pure section) ═══
package enroll

import (
	"context"
	"regexp"
	"sort"
	"strconv"
	"strings"

	"github.com/jackc/pgx/v5/pgxpool"
)

// ResolvableVersion minimal curriculum version shape for Resolution.
type ResolvableVersion struct {
	ID               int64
	MajorID          int64
	DegreeLevelID    int64
	TrackID          *int64
	VersionCode      string
	Status           string
	EntryYearFrom    int
	EntryYearTo      *int
	EntryTermID      *int64
	TotalRequiredUID int
	// CatalogKind is 'NORMAL' | 'COMPENSATORY' (0137); empty = NORMAL
	// (pre-0137 rows / queries that do not select the column).
	CatalogKind string
}

var resolutionStatuses = map[string]bool{"PUBLISHED": true, "ARCHIVED": true}

var statusRank = map[string]int{
	"PUBLISHED": 0, "ARCHIVED": 1, "APPROVED": 2, "REVIEW": 3, "DRAFT": 4,
}

type ParsedVersionCode struct {
	Base     string
	Revision int
}

var versionCodeRe = regexp.MustCompile(`^(.+)-R(\d+)$`)

// ParseVersionCode port of parseVersionCode.
func ParseVersionCode(code string) ParsedVersionCode {
	trimmed := strings.TrimSpace(code)
	if m := versionCodeRe.FindStringSubmatch(trimmed); m != nil {
		rev, _ := strconv.Atoi(m[2])
		return ParsedVersionCode{Base: strings.TrimSpace(m[1]), Revision: rev}
	}
	return ParsedVersionCode{Base: trimmed, Revision: 0}
}

var digitsRe = regexp.MustCompile(`^\d+$`)

// CompareVersionCodes port of compareVersionCodes (negative = a is older).
func CompareVersionCodes(a, b string) int {
	pa, pb := ParseVersionCode(a), ParseVersionCode(b)
	var baseCmp int
	if digitsRe.MatchString(pa.Base) && digitsRe.MatchString(pb.Base) {
		na, _ := strconv.Atoi(pa.Base)
		nb, _ := strconv.Atoi(pb.Base)
		baseCmp = na - nb
	} else {
		baseCmp = strings.Compare(pa.Base, pb.Base)
	}
	if baseCmp != 0 {
		return baseCmp
	}
	return pa.Revision - pb.Revision
}

// CurriculumContext version resolution context.
type CurriculumContext struct {
	MajorID       int64
	DegreeLevelID int64
	TrackID       *int64
	EntryYear     int
	EntryTerm     *int
	// CatalogKind is the wanted catalog model; empty defaults to NORMAL.
	// A compensatory student gets both models as separate versions; the
	// two must never be mixed (0137).
	CatalogKind string
}

// ResolutionOutcome resolution result.
type ResolutionOutcome struct {
	Version    *ResolvableVersion
	Reason     string
	Candidates []int64
}

// RankVersions port of rankVersions.
func RankVersions(a, b ResolvableVersion) int {
	if st := statusRank[a.Status] - statusRank[b.Status]; st != 0 {
		return st
	}
	if vc := CompareVersionCodes(b.VersionCode, a.VersionCode); vc != 0 {
		return vc
	}
	if a.EntryYearFrom != b.EntryYearFrom {
		return b.EntryYearFrom - a.EntryYearFrom
	}
	if a.ID > b.ID {
		return -1
	}
	if a.ID < b.ID {
		return 1
	}
	return 0
}

// ResolveApplicableCurriculum port of resolveApplicableCurriculum.
func ResolveApplicableCurriculum(versions []ResolvableVersion, ctx CurriculumContext) ResolutionOutcome {
	if len(versions) == 0 {
		return ResolutionOutcome{Reason: "NO_VERSIONS"}
	}
	byStatus := []ResolvableVersion{}
	for _, v := range versions {
		if resolutionStatuses[v.Status] {
			byStatus = append(byStatus, v)
		}
	}
	if len(byStatus) == 0 {
		return ResolutionOutcome{Reason: "NO_ACTIVE_STATUS"}
	}
	byMajor := []ResolvableVersion{}
	for _, v := range byStatus {
		if v.MajorID == ctx.MajorID && v.DegreeLevelID == ctx.DegreeLevelID {
			byMajor = append(byMajor, v)
		}
	}
	if len(byMajor) == 0 {
		return ResolutionOutcome{Reason: "NO_MAJOR_OR_DEGREE"}
	}
	// Catalog kind filter (0137): without it a COMPENSATORY catalog could
	// take the normal catalog's place and a regular student would see other
	// students' compensatory courses in their chart.
	wantKind := ctx.CatalogKind
	if wantKind == "" {
		wantKind = CatalogNormal
	}
	byKind := []ResolvableVersion{}
	for _, v := range byMajor {
		kind := v.CatalogKind
		if kind == "" {
			kind = CatalogNormal
		}
		if kind == wantKind {
			byKind = append(byKind, v)
		}
	}
	if len(byKind) == 0 {
		reason := "NO_MAJOR_OR_DEGREE"
		if wantKind == CatalogCompensatory {
			reason = "NO_COMPENSATORY_CATALOG"
		}
		return ResolutionOutcome{Reason: reason}
	}
	exactTrack := []ResolvableVersion{}
	genericTrack := []ResolvableVersion{}
	for _, v := range byKind {
		if v.TrackID == nil {
			genericTrack = append(genericTrack, v)
		} else if ctx.TrackID != nil && *v.TrackID == *ctx.TrackID {
			exactTrack = append(exactTrack, v)
		}
	}
	byTrack := exactTrack
	if len(byTrack) == 0 {
		byTrack = genericTrack
	}
	if len(byTrack) == 0 {
		return ResolutionOutcome{Reason: "NO_TRACK"}
	}
	inWindow := []ResolvableVersion{}
	for _, v := range byTrack {
		if v.EntryYearFrom <= ctx.EntryYear && (v.EntryYearTo == nil || *v.EntryYearTo >= ctx.EntryYear) {
			inWindow = append(inWindow, v)
		}
	}
	if len(inWindow) == 0 {
		return ResolutionOutcome{Reason: "NO_ENTRY_WINDOW"}
	}
	byTerm := []ResolvableVersion{}
	for _, v := range inWindow {
		if v.EntryTermID == nil || (ctx.EntryTerm != nil && *v.EntryTermID == int64(*ctx.EntryTerm)) {
			byTerm = append(byTerm, v)
		}
	}
	if len(byTerm) == 0 {
		return ResolutionOutcome{Reason: "NO_ENTRY_WINDOW"}
	}
	// Rank on the term-filtered set, not inWindow (curriculum-resolution.ts).
	sorted := make([]ResolvableVersion, len(byTerm))
	copy(sorted, byTerm)
	sort.SliceStable(sorted, func(i, j int) bool { return RankVersions(sorted[i], sorted[j]) < 0 })
	best := sorted[0]
	candidates := make([]int64, len(sorted))
	for i, v := range sorted {
		candidates[i] = v.ID
	}
	return ResolutionOutcome{Version: &best, Reason: "RESOLVED", Candidates: candidates}
}

// ── DB layer: student curriculum resolution (port of curriculum-apply.ts) ──

// ResolveStudentCurriculum determines the applicable curriculum for a student from the DB.
// Only versions of the same major are fetched; the remaining filters live in the pure Resolver.
func ResolveStudentCurriculum(ctx context.Context, pool *pgxpool.Pool, studentID int64) (*ResolvableVersion, error) {
	var (
		majorID, degreeLevelID *int64
		entryYear              int
		entryTerm              *int
	)
	err := pool.QueryRow(ctx, `
		select "majorId", "degreeLevelId", "entryYear", "entryTerm"
		  from students where id = $1`, studentID).Scan(&majorID, &degreeLevelID, &entryYear, &entryTerm)
	if err != nil {
		return nil, err
	}
	if majorID == nil || degreeLevelID == nil {
		return nil, nil
	}
	versions, err := loadMajorVersions(ctx, pool, *majorID)
	if err != nil {
		return nil, err
	}
	outcome := ResolveApplicableCurriculum(versions, CurriculumContext{
		MajorID: *majorID, DegreeLevelID: *degreeLevelID, TrackID: nil,
		EntryYear: entryYear, EntryTerm: entryTerm, CatalogKind: CatalogNormal,
	})
	return outcome.Version, nil
}
