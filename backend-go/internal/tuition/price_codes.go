// ═══ Tuition price codes (migration 0136) — port of tuition-price-codes.ts ═══
package tuition

import (
	"context"
	"regexp"
	"sort"
	"strconv"
	"strings"
)

type PriceCodeTemplate struct {
	FixedPriceCode           *string `json:"fixedPriceCode"`
	InitialFixedPriceCode    *string `json:"initialFixedPriceCode"`
	InitialVariablePriceCode *string `json:"initialVariablePriceCode"`
}

type TermPriceCodes struct {
	PriceCodeTemplate
	VariablePriceCode *string `json:"variablePriceCode"`
}

type ResolvedPriceCodes struct {
	Template PriceCodeTemplate        `json:"template"`
	ByTerm   map[int64]TermPriceCodes `json:"byTerm"`
}

func cleanCode(v *string) *string {
	if v == nil {
		return nil
	}
	s := strings.TrimSpace(*v)
	if s == "" {
		return nil
	}
	return &s
}

func yearOfTermCode(termCode *string) *int {
	if termCode == nil {
		return nil
	}
	s := strings.TrimSpace(*termCode)
	if len(s) > 4 {
		s = s[:4]
	}
	y, err := strconv.Atoi(s)
	if err != nil || y <= 0 {
		return nil
	}
	return &y
}

var priceCodeRe = regexp.MustCompile(`^\d{5,8}$`)

// ShiftPriceCodeYear ports shiftPriceCodeYear (tuition-tariff-core.ts).
func ShiftPriceCodeYear(code *string, fromYear, toYear int) *string {
	c := ""
	if code != nil {
		c = strings.TrimSpace(*code)
	}
	if !priceCodeRe.MatchString(c) {
		if c == "" {
			return nil
		}
		return &c
	}
	idx := len(c) - 4
	if c[idx] != byte('0'+((fromYear%10+10)%10)) {
		return &c
	}
	out := c[:idx] + strconv.Itoa(((toYear%10)+10)%10) + c[idx+1:]
	return &out
}

// TemplateRow is one tuition_price_code_templates row.
type TemplateRow struct {
	ID                       int64
	UniversityID             *int64
	MajorID                  *int64
	DegreeLevelID            *int64
	EntryYear                int
	EntryTerm                int
	FixedPriceCode           *string
	InitialFixedPriceCode    *string
	InitialVariablePriceCode *string
}

func templateScore(r TemplateRow) int {
	score := 0
	if r.UniversityID != nil {
		score += 8
	}
	if r.MajorID != nil {
		score += 4
	}
	if r.DegreeLevelID != nil {
		score += 2
	}
	if r.EntryYear != 0 {
		score += 2
	}
	if r.EntryTerm != 0 {
		score++
	}
	return score
}

// PickTemplate: most specific row wins; ties break by lowest id
// (deterministic where Next depended on DB order).
func PickTemplate(rows []TemplateRow) PriceCodeTemplate {
	if len(rows) == 0 {
		return PriceCodeTemplate{}
	}
	sorted := append([]TemplateRow{}, rows...)
	sort.SliceStable(sorted, func(i, j int) bool {
		si, sj := templateScore(sorted[i]), templateScore(sorted[j])
		if si != sj {
			return si > sj
		}
		return sorted[i].ID < sorted[j].ID
	})
	best := sorted[0]
	return PriceCodeTemplate{
		FixedPriceCode:           cleanCode(best.FixedPriceCode),
		InitialFixedPriceCode:    cleanCode(best.InitialFixedPriceCode),
		InitialVariablePriceCode: cleanCode(best.InitialVariablePriceCode),
	}
}

// TariffCodeRow is one tuition_term_tariff code row.
type TariffCodeRow struct {
	TermYear   *int
	TermCode   *string
	UPriceCode *string
	FPriceCode *string
}

type codeVotes map[int]map[string]int

func buildVotes(rows []TariffCodeRow) (variable, fixed codeVotes) {
	variable, fixed = codeVotes{}, codeVotes{}
	add := func(votes codeVotes, year int, code *string) {
		c := cleanCode(code)
		if c == nil {
			return
		}
		m := votes[year]
		if m == nil {
			m = map[string]int{}
			votes[year] = m
		}
		m[*c]++
	}
	for _, r := range rows {
		year := r.TermYear
		if year == nil {
			year = yearOfTermCode(r.TermCode)
		}
		if year == nil || *year <= 0 {
			continue
		}
		add(variable, *year, r.UPriceCode)
		add(fixed, *year, r.FPriceCode)
	}
	return variable, fixed
}

func bestCode(votes codeVotes, year *int) *string {
	if year == nil {
		return nil
	}
	m := votes[*year]
	if len(m) == 0 {
		return nil
	}
	// Most votes wins; ties break lexicographically (deterministic).
	codes := make([]string, 0, len(m))
	for c := range m {
		codes = append(codes, c)
	}
	sort.Strings(codes)
	best, n := "", 0
	for _, c := range codes {
		if m[c] > n {
			best, n = c, m[c]
		}
	}
	if best == "" {
		return nil
	}
	return &best
}

// ResolvePriceCodesPure is the pure core of resolveTuitionPriceCodes.
func ResolvePriceCodesPure(template PriceCodeTemplate, tariff []TariffCodeRow,
	entryYear *int, termCodes map[int64]*string, termIDs []int64) ResolvedPriceCodes {
	variableVotes, fixedVotes := buildVotes(tariff)
	tariffFixed := bestCode(fixedVotes, entryYear)
	if tariffFixed == nil {
		years := make([]int, 0, len(fixedVotes))
		for y := range fixedVotes {
			years = append(years, y)
		}
		sort.Ints(years)
		for _, y := range years {
			if tariffFixed = bestCode(fixedVotes, &y); tariffFixed != nil {
				break
			}
		}
	}
	fixed := template.FixedPriceCode
	if fixed == nil {
		fixed = tariffFixed
	}
	initialFixed := template.InitialFixedPriceCode
	if initialFixed == nil {
		initialFixed = fixed
	}
	initialVariable := template.InitialVariablePriceCode
	if initialVariable == nil {
		initialVariable = bestCode(variableVotes, entryYear)
	}
	final := PriceCodeTemplate{
		FixedPriceCode:           fixed,
		InitialFixedPriceCode:    initialFixed,
		InitialVariablePriceCode: initialVariable,
	}
	byTerm := map[int64]TermPriceCodes{}
	for _, id := range termIDs {
		year := yearOfTermCode(termCodes[id])
		variable := bestCode(variableVotes, year)
		if variable == nil && year != nil && entryYear != nil {
			variable = ShiftPriceCodeYear(initialVariable, *entryYear, *year)
		}
		byTerm[id] = TermPriceCodes{PriceCodeTemplate: final, VariablePriceCode: variable}
	}
	return ResolvedPriceCodes{Template: final, ByTerm: byTerm}
}

// ResolveTuitionPriceCodes loads student/template/tariff/terms and resolves.
// Errors degrade to empty codes (transcript must still render).
func (e *Engine) ResolveTuitionPriceCodes(ctx context.Context, studentID int64, termIDs []int64) ResolvedPriceCodes {
	empty := ResolvedPriceCodes{ByTerm: map[int64]TermPriceCodes{}}
	seen := map[int64]bool{}
	ids := []int64{}
	for _, id := range termIDs {
		if id > 0 && !seen[id] {
			seen[id] = true
			ids = append(ids, id)
		}
	}
	if len(ids) == 0 {
		return empty
	}
	var uniID, majorID, degreeID *int64
	var entryYear, entryTerm *int
	if err := e.Pool.QueryRow(ctx, `
		select "universityId", "majorId", "degreeLevelId", "entryYear", "entryTerm"
		  from students where id = $1`, studentID).
		Scan(&uniID, &majorID, &degreeID, &entryYear, &entryTerm); err != nil {
		return empty
	}
	termCodes := map[int64]*string{}
	if rows, err := e.Pool.Query(ctx,
		`select id, "termCode" from academic_terms where id = any($1)`, ids); err == nil {
		for rows.Next() {
			var id int64
			var code *string
			if rows.Scan(&id, &code) == nil {
				termCodes[id] = code
			}
		}
		rows.Close()
	}
	var template PriceCodeTemplate
	if rows, err := e.Pool.Query(ctx, `
		select id, "universityId", "majorId", "degreeLevelId", "entryYear", "entryTerm",
		       "fixedPriceCode", "initialFixedPriceCode", "initialVariablePriceCode"
		  from tuition_price_code_templates
		 where "isActive" = 1
		   and ("universityId" is null or "universityId" = $1)
		   and ("majorId" is null or "majorId" = $2)
		   and ("degreeLevelId" is null or "degreeLevelId" = $3)
		   and "entryYear" in (0, coalesce($4, 0))
		   and "entryTerm" in (0, coalesce($5, 0))`,
		uniID, majorID, degreeID, entryYear, entryTerm); err == nil {
		trows := []TemplateRow{}
		for rows.Next() {
			var r TemplateRow
			if rows.Scan(&r.ID, &r.UniversityID, &r.MajorID, &r.DegreeLevelID,
				&r.EntryYear, &r.EntryTerm, &r.FixedPriceCode,
				&r.InitialFixedPriceCode, &r.InitialVariablePriceCode) == nil {
				// When the student value is null, Next only matches null
				// wildcard rows for that dimension.
				if uniID == nil && r.UniversityID != nil {
					continue
				}
				if majorID == nil && r.MajorID != nil {
					continue
				}
				if degreeID == nil && r.DegreeLevelID != nil {
					continue
				}
				trows = append(trows, r)
			}
		}
		rows.Close()
		template = PickTemplate(trows)
	}
	tariff := []TariffCodeRow{}
	if uniID != nil && majorID != nil && entryYear != nil {
		if rows, err := e.Pool.Query(ctx, `
			select "termYear", "termCode", "uPriceCode", "fPriceCode"
			  from tuition_term_tariff
			 where "universityId" = $1 and "majorId" = $2 and "entryYear" = $3`,
			*uniID, *majorID, *entryYear); err == nil {
			for rows.Next() {
				var r TariffCodeRow
				if rows.Scan(&r.TermYear, &r.TermCode, &r.UPriceCode, &r.FPriceCode) == nil {
					tariff = append(tariff, r)
				}
			}
			rows.Close()
		}
	}
	return ResolvePriceCodesPure(template, tariff, entryYear, termCodes, ids)
}
