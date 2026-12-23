package enroll

import "testing"

func f64(v float64) *float64 { return &v }
func bp(v bool) *bool        { return &v }

// needsCompensatory: units > 0 OR flag (compensatory-catalog.ts).
func TestNeedsCompensatory(t *testing.T) {
	cases := []struct {
		units *float64
		flag  *bool
		want  bool
	}{
		{nil, nil, false},
		{f64(0), bp(false), false},
		{f64(6), bp(false), true},
		{f64(0), bp(true), true},
		{nil, bp(true), true},
		{f64(-1), nil, false},
	}
	for _, tc := range cases {
		if got := NeedsCompensatory(tc.units, tc.flag); got != tc.want {
			t.Fatalf("NeedsCompensatory(%v,%v)=%v want %v", tc.units, tc.flag, got, tc.want)
		}
	}
}

func ver(id int64, code, kind string) ResolvableVersion {
	return ResolvableVersion{
		ID: id, MajorID: 1, DegreeLevelID: 1, VersionCode: code,
		Status: "PUBLISHED", EntryYearFrom: 1400, CatalogKind: kind,
	}
}

// A COMPENSATORY catalog must never resolve as the normal catalog (0137),
// and vice versa; missing compensatory catalog reports its own reason.
func TestResolveCatalogKindFilter(t *testing.T) {
	versions := []ResolvableVersion{
		ver(1, "1404", CatalogNormal),
		ver(2, "1404-C", CatalogCompensatory),
	}
	ctx := CurriculumContext{MajorID: 1, DegreeLevelID: 1, EntryYear: 1404}

	out := ResolveApplicableCurriculum(versions, ctx)
	if out.Version == nil || out.Version.ID != 1 {
		t.Fatalf("normal resolution picked %+v, want version 1", out.Version)
	}
	ctx.CatalogKind = CatalogCompensatory
	out = ResolveApplicableCurriculum(versions, ctx)
	if out.Version == nil || out.Version.ID != 2 {
		t.Fatalf("compensatory resolution picked %+v, want version 2", out.Version)
	}

	onlyNormal := []ResolvableVersion{ver(1, "1404", "")} // empty kind = NORMAL
	out = ResolveApplicableCurriculum(onlyNormal, ctx)
	if out.Version != nil || out.Reason != "NO_COMPENSATORY_CATALOG" {
		t.Fatalf("want NO_COMPENSATORY_CATALOG, got %+v", out)
	}
	if msg := ResolutionReasonMessage(out.Reason); msg == "" {
		t.Fatal("reason message must be the Persian Next string")
	}
	// Empty-kind rows still resolve as NORMAL.
	ctx.CatalogKind = ""
	out = ResolveApplicableCurriculum(onlyNormal, ctx)
	if out.Version == nil || out.Version.ID != 1 {
		t.Fatalf("empty catalogKind must count as NORMAL, got %+v", out)
	}
}

// Ranking happens on the entry-term-filtered set, not the year window.
func TestResolveRanksTermFilteredSet(t *testing.T) {
	term1 := int64(1)
	newer := ver(2, "1405", CatalogNormal)
	newer.EntryTermID = &term1
	older := ver(1, "1404", CatalogNormal)
	entryTerm := 2
	out := ResolveApplicableCurriculum(
		[]ResolvableVersion{older, newer},
		CurriculumContext{MajorID: 1, DegreeLevelID: 1, EntryYear: 1405, EntryTerm: &entryTerm},
	)
	if out.Version == nil || out.Version.ID != 1 {
		t.Fatalf("term-1-only newer version must not win for term 2, got %+v", out.Version)
	}
}
