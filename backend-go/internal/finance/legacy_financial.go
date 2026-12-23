// ═══ Legacy Sama financial reports — pure aggregation ═══
// Port of admin/finance/reports/legacy-financial.ts amount model.
// Subtotal/grand balances are the SUM OF ROW BALANCES, never recomputed
// from subtotal debit/credit (matches the real Sama PDF).
package finance

import (
	"sort"
	"strconv"
)

// LegacyCommonRow is the finest common grain:
// (moshgel faculty × major faculty × major × entry code).
type LegacyCommonRow struct {
	MosFacultyCode   string `json:"mosFacultyCode"`
	MosFaculty       string `json:"mosFaculty"`
	MajorFacultyID   int64  `json:"majorFacultyId"`
	MajorFacultyCode string `json:"majorFacultyCode"`
	MajorFaculty     string `json:"majorFaculty"`
	MajorCode        string `json:"majorCode"`
	Major            string `json:"major"`
	EntryCode        string `json:"entryCode"`
	LegacyAmounts
}

type LegacyAmounts struct {
	Students   int64 `json:"students"`
	Variable   int64 `json:"variable"`
	Fixed      int64 `json:"fixed"`
	DiscVar    int64 `json:"discVar"`
	DiscFixed  int64 `json:"discFixed"`
	DiscAmount int64 `json:"discAmount"`
	Paid       int64 `json:"paid"`
	Loan       int64 `json:"loan"`
	Subject    int64 `json:"subject"`
	Debit      int64 `json:"debit"`
	Credit     int64 `json:"credit"`
}

type LegacyTotals struct {
	LegacyAmounts
	DebtBalance   int64 `json:"debtBalance"`
	CreditBalance int64 `json:"creditBalance"`
}

func (a *LegacyAmounts) Add(r LegacyAmounts) {
	a.Students += r.Students
	a.Variable += r.Variable
	a.Fixed += r.Fixed
	a.DiscVar += r.DiscVar
	a.DiscFixed += r.DiscFixed
	a.DiscAmount += r.DiscAmount
	a.Paid += r.Paid
	a.Loan += r.Loan
	a.Subject += r.Subject
	a.Debit += r.Debit
	a.Credit += r.Credit
}

func SumAmounts(rows []LegacyAmounts) LegacyAmounts {
	var out LegacyAmounts
	for _, r := range rows {
		out.Add(r)
	}
	return out
}

// WithBalance: balance of one final group row.
func WithBalance(a LegacyAmounts) LegacyTotals {
	t := LegacyTotals{LegacyAmounts: a}
	if a.Debit > a.Credit {
		t.DebtBalance = a.Debit - a.Credit
	}
	if a.Credit > a.Debit {
		t.CreditBalance = a.Credit - a.Debit
	}
	return t
}

// SumTotals sums every field including balances (sum of row balances).
func SumTotals(list []LegacyTotals) LegacyTotals {
	var out LegacyTotals
	for _, t := range list {
		out.Add(t.LegacyAmounts)
		out.DebtBalance += t.DebtBalance
		out.CreditBalance += t.CreditBalance
	}
	return out
}

type FacultyFinancialRow struct {
	FacultyCode string `json:"facultyCode"`
	Faculty     string `json:"faculty"`
	EntryCode   string `json:"entryCode"`
	LegacyTotals
}

type FacultyFinancialSubtotal struct {
	FacultyCode string `json:"facultyCode"`
	Faculty     string `json:"faculty"`
	LegacyTotals
}

// GroupFacultyFinancial aggregates (moshgel faculty × entry) with a
// subtotal per faculty, sorted numeric faculty/entry.
func GroupFacultyFinancial(raw []LegacyCommonRow) ([]FacultyFinancialRow, []FacultyFinancialSubtotal) {
	byKey := map[string]*FacultyFinancialRow{}
	order := []string{}
	for _, r := range raw {
		key := r.MosFacultyCode + "\x00" + r.EntryCode
		g, ok := byKey[key]
		if !ok {
			g = &FacultyFinancialRow{
				FacultyCode: r.MosFacultyCode, Faculty: r.MosFaculty, EntryCode: r.EntryCode,
			}
			byKey[key] = g
			order = append(order, key)
		}
		g.Add(r.LegacyAmounts)
	}
	rows := make([]FacultyFinancialRow, 0, len(order))
	for _, key := range order {
		g := byKey[key]
		g.LegacyTotals = WithBalance(g.LegacyAmounts)
		rows = append(rows, *g)
	}
	num := func(s string) int64 {
		n, _ := strconv.ParseInt(s, 10, 64)
		return n
	}
	sort.SliceStable(rows, func(i, j int) bool {
		if num(rows[i].FacultyCode) != num(rows[j].FacultyCode) {
			return num(rows[i].FacultyCode) < num(rows[j].FacultyCode)
		}
		return num(rows[i].EntryCode) < num(rows[j].EntryCode)
	})
	subs := []FacultyFinancialSubtotal{}
	for i := 0; i < len(rows); {
		j := i
		bucket := []LegacyTotals{}
		for j < len(rows) && rows[j].FacultyCode == rows[i].FacultyCode {
			bucket = append(bucket, rows[j].LegacyTotals)
			j++
		}
		subs = append(subs, FacultyFinancialSubtotal{
			FacultyCode: rows[i].FacultyCode, Faculty: rows[i].Faculty,
			LegacyTotals: SumTotals(bucket),
		})
		i = j
	}
	return rows, subs
}

type SemesterFinancialRow struct {
	EntryCode string `json:"entryCode"`
	LegacyTotals
}

// GroupSemesterFinancial aggregates by entry code with grand total
// (sum of row balances).
func GroupSemesterFinancial(raw []LegacyCommonRow) ([]SemesterFinancialRow, LegacyTotals) {
	byKey := map[string]*SemesterFinancialRow{}
	order := []string{}
	for _, r := range raw {
		g, ok := byKey[r.EntryCode]
		if !ok {
			g = &SemesterFinancialRow{EntryCode: r.EntryCode}
			byKey[r.EntryCode] = g
			order = append(order, r.EntryCode)
		}
		g.Add(r.LegacyAmounts)
	}
	rows := make([]SemesterFinancialRow, 0, len(order))
	for _, key := range order {
		g := byKey[key]
		g.LegacyTotals = WithBalance(g.LegacyAmounts)
		rows = append(rows, *g)
	}
	sort.SliceStable(rows, func(i, j int) bool {
		a, _ := strconv.ParseInt(rows[i].EntryCode, 10, 64)
		b, _ := strconv.ParseInt(rows[j].EntryCode, 10, 64)
		return a < b
	})
	totals := make([]LegacyTotals, len(rows))
	for i, r := range rows {
		totals[i] = r.LegacyTotals
	}
	return rows, SumTotals(totals)
}
