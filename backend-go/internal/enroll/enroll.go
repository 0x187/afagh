// ═══ Course enrollment engine (phase 3) — port of src/lib/enroll-engine and the enroll page ═══
//
// The validation pipeline is exactly the five filters from document §1008:
//
//  1. Financial + student status
//  2. Atomic capacity (Redis with DB fallback) + duplicate course
//  3. Unit cap per regulations
//  4. Prerequisite/corequisite (soft error)
//  5. Class conflict (soft) and exam conflict (HARD/SOFT)
package enroll

import (
	"strings"
)

// MaxUnits default cap when the regulations engine is unavailable.
const MaxUnits = 20

// EquivSemesterUnits every 20 equivalent units = one semester deducted from study years.
const EquivSemesterUnits = 20

// Targeting offering targeting (level/major/entry-semester range).
type Targeting struct {
	TargetDegreeLevelID *int64
	TargetMajorID       *int64
	EntryYearStart      *int
	EntryYearEnd        *int
	// EntryTermStart/End bound the entry semester (1=مهر 2=بهمن 3=تابستان);
	// nil start = مهر (year start), nil end = تابستان (year end).
	EntryTermStart *int
	EntryTermEnd   *int
}

// StudentScope student scope for targeting matching.
type StudentScope struct {
	DegreeLevelID *int64
	MajorID       *int64
	EntryYear     int
	EntryTerm     *int
}

// entrySemesterKey ports entrySemesterKey: comparable entry-semester key
// (1402 + term 2 → 14022); invalid term → fallback; invalid year → 0.
func entrySemesterKey(year, term *int, fallback int) int {
	if year == nil || *year <= 0 {
		return 0
	}
	t := fallback
	if term != nil && (*term == 2 || *term == 3) {
		t = *term
	}
	return *year*10 + t
}

// OfferingVisible port of offeringVisible: NULL means "no restriction";
// the entry range compares entry semesters (year+term), so legacy
// year-only bounds behave exactly as before.
func OfferingVisible(o Targeting, s StudentScope) bool {
	if o.TargetDegreeLevelID != nil && (s.DegreeLevelID == nil || *o.TargetDegreeLevelID != *s.DegreeLevelID) {
		return false
	}
	if o.TargetMajorID != nil && (s.MajorID == nil || *o.TargetMajorID != *s.MajorID) {
		return false
	}
	student := entrySemesterKey(&s.EntryYear, s.EntryTerm, 1)
	if student == 0 {
		return true
	}
	if from := entrySemesterKey(o.EntryYearStart, o.EntryTermStart, 1); from != 0 && student < from {
		return false
	}
	if to := entrySemesterKey(o.EntryYearEnd, o.EntryTermEnd, 3); to != 0 && student > to {
		return false
	}
	return true
}

// clock5 port of slice(0,5) on the time.
func clock5(v string) string {
	if len(v) >= 5 {
		return v[:5]
	}
	return v
}

// timeOverlap port of timeOverlap (string comparison of HH:MM).
func timeOverlap(s1, e1, s2, e2 string) bool {
	return clock5(s1) < clock5(e2) && clock5(s2) < clock5(e1)
}

// ParseTermTypeOf port of termTypeOf — the 00EQ prefix takes precedence over the termType column.
func TermTypeOf(termCode string, termType *string, isSummer bool) string {
	if strings.HasPrefix(strings.ToLower(strings.TrimSpace(termCode)), "00eq") {
		return "EQUIVALENCE"
	}
	if termType != nil {
		switch *termType {
		case "EQUIVALENCE", "SUMMER", "NORMAL":
			return *termType
		}
	}
	if isSummer {
		return "SUMMER"
	}
	return "NORMAL"
}
