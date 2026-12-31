// ═══ Extra columns + multi-term runs ═══
//
// Port of report-extra-columns.ts / report-extra-sql.ts (roster kinds:
// tuition, tuition-statement, total-payments, student-payments here;
// edu roster kinds keep their existing behavior) and of
// runReport/runReportMultiTerm + parseTermSelection (actions.ts /
// term-selection.ts).
package reports

import (
	"context"
	"fmt"
	"regexp"
	"sort"
	"strconv"
	"strings"

	"backend-go/internal/fa"
	"backend-go/internal/session"
)

type extraColDef struct {
	key, title, format, label, expr string
}

var extraCatalog = map[string]extraColDef{}

func regExtra(key, title, format, label, expr string) {
	extraCatalog[key] = extraColDef{key, title, format, label, expr}
}

func init() {
	regExtra("nc", "کد ملی", "", "", `u."nationalCodeEnc"`)
	regExtra("fatherName", "نام پدر", "", "", `u."fatherName"`)
	regExtra("gender", "جنسیت", "", "gender", `u.gender`)
	regExtra("mobile", "موبایل", "", "", `u.mobile`)
	regExtra("email", "ایمیل", "", "", `u.email`)
	regExtra("birthDate", "تاریخ تولد", "DATE", "", `u."birthDate"`)
	regExtra("birthCertNo", "شماره شناسنامه", "", "", `u."birthCertNo"`)
	regExtra("placeOfBirth", "محل تولد", "", "", `u."placeOfBirth"`)
	regExtra("address", "نشانی", "", "", `u.address`)
	regExtra("postalCode", "کد پستی", "", "", `u."postalCode"`)
	regExtra("st", "وضعیت تحصیلی", "", "status", `s.status`)
	regExtra("y", "سال ورود", "YEAR", "", `s."entryYear"`)
	regExtra("entryTerm", "نیمسال ورود", "", "", `s."entryTerm"`)
	regExtra("entryDate", "تاریخ ورود", "DATE", "", `s."entryDate"`)
	regExtra("currentTermNo", "شمارهٔ ترم جاری", "NUMBER", "", `s."currentTermNo"`)
	regExtra("totalAverage", "معدل کل", "NUMBER", "", `s."totalAverage"`)
	regExtra("totalTakenUnits", "واحد اخذشده", "NUMBER", "", `s."totalTakenUnits"`)
	regExtra("totalPassedUnits", "واحد گذرانده", "NUMBER", "", `s."totalPassedUnits"`)
	regExtra("totalFailedUnits", "واحد مردودی", "NUMBER", "", `s."totalFailedUnits"`)
	regExtra("studyingMode", "نحوهٔ تحصیل", "", "", `s."studyingMode"`)
	regExtra("militaryStatus", "وضعیت نظام وظیفه", "", "", `s."militaryStatus"`)
	regExtra("quotaType", "سهمیه", "", "quota", `s."quotaType"`)
	regExtra("scholarshipType", "نوع بورس", "", "", `s."scholarshipType"`)
	regExtra("admissionSource", "منبع پذیرش", "", "", `s."admissionSource"`)
	regExtra("sanjeshFileNumber", "شمارهٔ پروندهٔ سنجش", "", "", `s."sanjeshFileNumber"`)
	regExtra("nativeType", "بومی / غیربومی", "", "", `s."nativeType"`)
	regExtra("faculty", "دانشکده", "", "", `fc.name`)
	regExtra("department", "گروه آموزشی", "", "", `dp.name`)
	regExtra("majorCode", "کد رشته", "", "", `m."majorCode"`)
	regExtra("degreeCode", "کد مقطع", "", "", `d.code`)
	regExtra("graduateDate", "تاریخ دانش‌آموختگی", "", "", `s."graduateDate"`)
	regExtra("eduEndYear", "سال پایان تحصیل", "YEAR", "", `s."eduEndYear"`)
	regExtra("eduEndSemester", "نیمسال پایان تحصیل", "", "", `s."eduEndSemester"`)
}

// extraKinds are the finance roster kinds wired for extra columns.
var extraKinds = map[string]bool{
	"tuition": true, "tuition-statement": true,
	"total-payments": true, "student-payments": true,
}

// resolveExtraColumns mirrors resolveExtraColumns: unknown/duplicate/
// already-present keys are dropped (no injection surface).
func resolveExtraColumns(kind, extraCols string, existing []Column) []extraColDef {
	if !extraKinds[kind] {
		return nil
	}
	seen := map[string]bool{}
	for _, c := range existing {
		seen[c.Key] = true
	}
	out := []extraColDef{}
	for _, raw := range strings.Split(extraCols, ",") {
		key := strings.TrimSpace(raw)
		if key == "" || seen[key] {
			continue
		}
		def, ok := extraCatalog[key]
		if !ok {
			continue
		}
		seen[key] = true
		out = append(out, def)
	}
	return out
}

func extraOrgJoins(extras []extraColDef) string {
	needFaculty, needDept := false, false
	for _, e := range extras {
		if e.key == "faculty" {
			needFaculty = true
		}
		if e.key == "department" {
			needDept = true
		}
	}
	joins := ""
	if needFaculty {
		joins += ` LEFT JOIN faculties fc ON fc.id = m."facultyId"`
	}
	if needDept {
		joins += ` LEFT JOIN departments dp ON dp.id = m."departmentId"`
	}
	return joins
}

func extraSelectSuffix(extras []extraColDef) string {
	if len(extras) == 0 {
		return ""
	}
	parts := make([]string, len(extras))
	for i, e := range extras {
		parts[i] = e.expr + ` AS "` + e.key + `"`
	}
	return ", " + strings.Join(parts, ", ")
}

func extraGroupSuffix(extras []extraColDef) string {
	if len(extras) == 0 {
		return ""
	}
	parts := make([]string, len(extras))
	for i, e := range extras {
		parts[i] = e.expr
	}
	return ", " + strings.Join(parts, ", ")
}

func extraColumnDefs(extras []extraColDef) []Column {
	out := make([]Column, len(extras))
	for i, e := range extras {
		out[i] = Column{Key: e.key, Title: e.title, Format: e.format}
	}
	return out
}

var quotaFaMap = map[string]string{
	"NORMAL": "عادی", "SHAHED": "شاهد / ایثارگر",
	"STAFF": "کارکنان", "TOP_TALENT": "استعداد درخشان",
}

func applyExtraLabels(rows []map[string]any, extras []extraColDef) {
	for _, e := range extras {
		if e.label == "" {
			continue
		}
		for _, row := range rows {
			v := row[e.key]
			switch e.label {
			case "status":
				if faLabel, ok := studentStatusFa[strOf(v)]; ok {
					row[e.key] = faLabel
				} else if v == nil {
					row[e.key] = "—"
				}
			case "gender":
				switch strOf(v) {
				case "MALE":
					row[e.key] = "مرد"
				case "FEMALE":
					row[e.key] = "زن"
				default:
					row[e.key] = "—"
				}
			case "quota":
				if strOf(v) == "" {
					row[e.key] = "عادی"
				} else if faLabel, ok := quotaFaMap[strOf(v)]; ok {
					row[e.key] = faLabel
				}
			}
		}
	}
}

// ── multi-term ──

const (
	maxTermCodes = 60
	multiTermCap = 3000
)

var (
	termRangeRe = regexp.MustCompile(`(?i)(\d{5,6})\s*(?:-|–|—|تا|to)\s*(\d{5,6})`)
	termCodeRe  = regexp.MustCompile(`^\d{5,6}$`)
)

// parseTermSelection mirrors term-selection.ts (no known-list filter).
func parseTermSelection(raw string) []string {
	text := fa.ToEnDigits(raw)
	text = strings.NewReplacer("؛", ",", ";", ",", "،", ",").Replace(text)
	collected := []string{}
	rest := termRangeRe.ReplaceAllStringFunc(text, func(m string) string {
		parts := termRangeRe.FindStringSubmatch(m)
		a, _ := strconv.Atoi(parts[1])
		b, _ := strconv.Atoi(parts[2])
		lo, hi := a, b
		if lo > hi {
			lo, hi = hi, lo
		}
		if hi-lo > 400 {
			return " "
		}
		for n := lo; n <= hi; n++ {
			collected = append(collected, strconv.Itoa(n))
		}
		return " "
	})
	for _, token := range regexp.MustCompile(`[,\s]+`).Split(rest, -1) {
		if token != "" && termCodeRe.MatchString(token) {
			collected = append(collected, token)
		}
	}
	uniq := dedupe(collected)
	sort.Slice(uniq, func(i, j int) bool {
		a, _ := strconv.Atoi(uniq[i])
		b, _ := strconv.Atoi(uniq[j])
		return a < b
	})
	if len(uniq) > maxTermCodes {
		uniq = uniq[:maxTermCodes]
	}
	return uniq
}

// runMultiTerm mirrors runReportMultiTerm: run per term, prepend __term,
// merge, re-paginate; per-term cap 3000 with honest truncation flags.
// Caller (Run) has already asserted permission + university.
func (s *Service) runMultiTerm(ctx context.Context, user *session.User, uniCookie, kind string, f Filters, terms []string) (*Result, error) {
	merged := []map[string]any{}
	var columns []Column
	cappedTerms := []string{}
	expectedTotal := 0
	for _, t := range terms {
		base := f
		base.Terms = ""
		base.Term = t
		base.Page = 1
		first, err := s.Run(ctx, user, uniCookie, kind, base)
		if err != nil {
			return nil, err
		}
		if len(columns) == 0 && len(first.Columns) > 0 {
			hasTerm := false
			for _, c := range first.Columns {
				if c.Key == "__term" {
					hasTerm = true
				}
			}
			if hasTerm {
				columns = first.Columns
			} else {
				columns = append([]Column{{Key: "__term", Title: "ترم"}}, first.Columns...)
			}
		}
		rows := append([]map[string]any{}, first.Rows...)
		for p := 2; p <= first.TotalPages && len(rows) < multiTermCap; p++ {
			bp := base
			bp.Page = p
			r, err := s.Run(ctx, user, uniCookie, kind, bp)
			if err != nil {
				return nil, err
			}
			rows = append(rows, r.Rows...)
		}
		expected := first.Total
		if expected == 0 {
			expected = len(rows)
		}
		expectedTotal += expected
		if len(rows) < expected {
			cappedTerms = append(cappedTerms, t)
		}
		for _, row := range rows {
			cp := map[string]any{"__term": t}
			for k, v := range row {
				cp[k] = v
			}
			merged = append(merged, cp)
		}
	}
	total := len(merged)
	totalPages := (total + Per - 1) / Per
	if totalPages < 1 {
		totalPages = 1
	}
	page := clampPage(f.Page, totalPages)
	start, end := (page-1)*Per, page*Per
	if start > total {
		start = total
	}
	if end > total {
		end = total
	}
	if len(columns) == 0 {
		columns = []Column{{Key: "__term", Title: "ترم"}}
	}
	capNote := ""
	if len(cappedTerms) > 0 {
		capNote = fmt.Sprintf(" — ⚠ ناقص: سقف %s ردیف در ترم %s",
			faAmount(multiTermCap), strings.Join(cappedTerms, "، "))
	}
	if expectedTotal < total {
		expectedTotal = total
	}
	return &Result{
		Columns: columns, Rows: merged[start:end], Total: total,
		ExpectedTotal: expectedTotal, Truncated: len(cappedTerms) > 0,
		Page: page, Per: Per, TotalPages: totalPages,
		Summary: fmt.Sprintf("%s ترم (%s) — %s ردیف%s",
			faAmount(float64(len(terms))), strings.Join(terms, "، "),
			faAmount(float64(total)), capNote),
	}, nil
}
