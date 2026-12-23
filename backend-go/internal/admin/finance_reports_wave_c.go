// ═══ Wave C: legacy faculty/semester financial reports ═══
// Port of admin/finance/reports/{faculty,semester}-financial +
// legacy-financial.ts loader. Population: legacy_moshgel_enrollments when
// the term has Sama data, else ACTIVE students with ledger rows that term.
package admin

import (
	"context"
	"fmt"
	"strings"

	"backend-go/internal/finance"
	"backend-go/internal/session"
)

func ledgerInTypes(types []string) string {
	quoted := make([]string, len(types))
	for i, t := range types {
		quoted[i] = "'" + t + "'"
	}
	return strings.Join(quoted, ",")
}

// loadLegacyFinancial mirrors loadLegacyFinancial. facultyCode filters the
// moshgel faculty code (or fallback faculty code).
func (s *Service) loadLegacyFinancial(ctx context.Context, termCode string, universityID int64, facultyCode string) ([]finance.LegacyCommonRow, bool, error) {
	var mosCount int
	err := s.DB.Pool.QueryRow(ctx, `
		select count(*)::int from legacy_moshgel_enrollments where "termCode" = $1`,
		termCode).Scan(&mosCount)
	fromMoshgel := err == nil && mosCount > 0

	termIDSub := `(select id from academic_terms
		where "termCode" = $1 and "universityId" = $2
		order by id desc limit 1)`
	var popCTE string
	if fromMoshgel {
		popCTE = `pop as (
			select s.id as student_id,
			       mo."facultyCode"::text as mos_fac_code,
			       mo."majorCode"::text as major_code_text,
			       mo."entryCode"::text as entry_code
			  from legacy_moshgel_enrollments mo
			  join students s
			    on s."studentCode" = mo.stno
			   and s."universityId" = $2
			   and s.status = 'ACTIVE'
			 where mo."termCode" = $1
			   and ($3 = '' or mo."facultyCode"::text = $3)
		)`
	} else {
		popCTE = fmt.Sprintf(`pop as (
			select s.id as student_id,
			       coalesce(fc."facultyCode", '') as mos_fac_code,
			       m."majorCode" as major_code_text,
			       (s."entryYear" * 10 + coalesce(s."entryTerm", 1))::text as entry_code
			  from students s
			  join student_ledger sl
			    on sl."studentId" = s.id
			   and sl."termId" = %s
			   and sl."universityId" = $2
			  join majors m on m.id = s."majorId"
			  left join faculties fc on fc.id = m."facultyId"
			 where s."universityId" = $2
			   and s.status = 'ACTIVE'
			   and ($3 = '' or coalesce(fc."facultyCode", '') = $3)
			 group by 1, 2, 3, 4
		)`, termIDSub)
	}
	filter := func(types []string) string {
		return fmt.Sprintf(`coalesce(sum(sl.amount) filter (where sl."transactionType" in (%s)), 0)::bigint`,
			ledgerInTypes(types))
	}
	ledCTE := fmt.Sprintf(`led as (
		select sl."studentId" as student_id,
		  %s as variable,
		  %s as fixed,
		  %s as disc_var,
		  %s as disc_fixed,
		  %s as disc_amount,
		  %s as paid,
		  %s as loan,
		  %s as subject_add,
		  %s as subject_dec,
		  %s as debit,
		  %s as credit
		  from student_ledger sl
		 where sl."termId" = %s
		   and sl."universityId" = $2
		 group by 1
	)`,
		filter([]string{"TUITION_VARIABLE"}),
		filter([]string{"TUITION_FIXED", "TUITION_CHARGE"}),
		filter([]string{"DISCOUNT_VARIABLE", "TUITION_BATES_VARIABLE"}),
		filter([]string{"DISCOUNT_FIXED", "TUITION_BATES_FIXED"}),
		filter([]string{"TUITION_BATES", "TUITION_BATES_AMOUNT", "TUITION_ADJUST_INC"}),
		filter([]string{"PAYMENT", "POS_PAYMENT", "SPONSORSHIP", "CREDIT"}),
		filter([]string{"LOAN"}),
		filter([]string{"SUBJECT_ADDITIVE"}),
		filter([]string{"SUBJECT_DEDUCTIVE"}),
		filter(finance.DebtLedgerTypes),
		filter(finance.CreditLedgerTypes),
		termIDSub)

	query := fmt.Sprintf(`
		with %s, %s
		select
		  pop.mos_fac_code,
		  coalesce(mfac.name, 'نامشخص'),
		  coalesce(mfc.id, 0),
		  coalesce(mfc."facultyCode", ''),
		  coalesce(mfc.name, 'نامشخص'),
		  coalesce(m."majorCode", pop.major_code_text, ''),
		  coalesce(m.name, 'نامشخص'),
		  pop.entry_code,
		  count(distinct pop.student_id)::int,
		  coalesce(sum(l.variable), 0)::bigint,
		  coalesce(sum(l.fixed), 0)::bigint,
		  coalesce(sum(l.disc_var), 0)::bigint,
		  coalesce(sum(l.disc_fixed), 0)::bigint,
		  coalesce(sum(l.disc_amount), 0)::bigint,
		  coalesce(sum(l.paid), 0)::bigint,
		  coalesce(sum(l.loan), 0)::bigint,
		  (coalesce(sum(l.subject_add), 0) - coalesce(sum(l.subject_dec), 0))::bigint,
		  coalesce(sum(l.debit), 0)::bigint,
		  coalesce(sum(l.credit), 0)::bigint
		  from pop
		  left join led l on l.student_id = pop.student_id
		  left join lateral (
		    select mj.id, mj."majorCode", mj.name, mj."facultyId"
		      from majors mj
		     where mj."majorCode" = pop.major_code_text
		       and mj."universityId" = $2
		     order by mj.id
		     limit 1
		  ) m on true
		  left join faculties mfc on mfc.id = m."facultyId"
		  left join lateral (
		    select fc.name
		      from faculties fc
		     where fc."facultyCode" = pop.mos_fac_code
		       and (fc."universityId" = $2 or fc."universityId" is null)
		     order by fc.id
		     limit 1
		  ) mfac on true
		 group by 1, 2, 3, 4, 5, 6, 7, 8
		 order by case when pop.mos_fac_code ~ '^[0-9]+$'
		               then pop.mos_fac_code::bigint end nulls last, 6, 8`,
		popCTE, ledCTE)

	rows, err := s.DB.Pool.Query(ctx, query, termCode, universityID, facultyCode)
	if err != nil {
		return nil, fromMoshgel, err
	}
	defer rows.Close()
	out := []finance.LegacyCommonRow{}
	for rows.Next() {
		var r finance.LegacyCommonRow
		var mosCode, entryCode *string
		if err := rows.Scan(&mosCode, &r.MosFaculty, &r.MajorFacultyID,
			&r.MajorFacultyCode, &r.MajorFaculty, &r.MajorCode, &r.Major,
			&entryCode, &r.Students, &r.Variable, &r.Fixed, &r.DiscVar,
			&r.DiscFixed, &r.DiscAmount, &r.Paid, &r.Loan, &r.Subject,
			&r.Debit, &r.Credit); err != nil {
			return nil, fromMoshgel, err
		}
		r.MosFacultyCode = strVal(mosCode)
		r.EntryCode = strVal(entryCode)
		out = append(out, r)
	}
	return out, fromMoshgel, rows.Err()
}

type LegacyReportMeta struct {
	TermCodes       []string `json:"termCodes"`
	Term            string   `json:"term"`
	FromMoshgel     bool     `json:"fromMoshgel"`
	UniversityTitle string   `json:"universityTitle"`
	UniversityLogo  string   `json:"universityLogoUrl"`
	IssuerName      string   `json:"issuerName"`
	IssuerRole      string   `json:"issuerRole"`
}

func (s *Service) legacyReportMeta(ctx context.Context, user *session.User, cookie, term string) LegacyReportMeta {
	meta := LegacyReportMeta{TermCodes: []string{}, IssuerName: user.Name}
	if len(user.Roles) > 0 {
		meta.IssuerRole = user.Roles[0]
	}
	meta.UniversityTitle = strings.TrimSpace(s.settingValue(ctx, "UNIVERSITY_NAME"))
	if meta.UniversityTitle == "" {
		meta.UniversityTitle = "دانشگاه آفاق"
	}
	meta.UniversityLogo = strings.TrimSpace(s.settingValue(ctx, "UNIVERSITY_LOGO"))
	if rows, err := s.DB.Pool.Query(ctx, `
		select "termCode" from academic_terms
		 group by "termCode" order by "termCode" desc limit 40`); err == nil {
		for rows.Next() {
			var code *string
			if rows.Scan(&code) == nil && code != nil && *code != "" {
				meta.TermCodes = append(meta.TermCodes, *code)
			}
		}
		rows.Close()
	}
	meta.Term = ""
	for _, code := range meta.TermCodes {
		if code == term {
			meta.Term = term
			break
		}
	}
	if meta.Term == "" && len(meta.TermCodes) > 0 {
		meta.Term = meta.TermCodes[0]
	}
	return meta
}

type FacultyFinancialReport struct {
	LegacyReportMeta
	Faculties []struct {
		Code string `json:"code"`
		Name string `json:"name"`
	} `json:"faculties"`
	FacultyCode string                             `json:"facultyCode"`
	Rows        []finance.FacultyFinancialRow      `json:"rows"`
	Subtotals   []finance.FacultyFinancialSubtotal `json:"subtotals"`
}

func (s *Service) GetFacultyFinancial(ctx context.Context, user *session.User, cookie, term, facultyCode string, run bool) (*FacultyFinancialReport, error) {
	meta := s.legacyReportMeta(ctx, user, cookie, term)
	report := &FacultyFinancialReport{
		LegacyReportMeta: meta, FacultyCode: facultyCode,
		Rows: []finance.FacultyFinancialRow{}, Subtotals: []finance.FacultyFinancialSubtotal{},
	}
	uniID := s.UniversityID(ctx, user, cookie)
	var uniArg *int64
	if uniID != nil {
		uniArg = uniID
	}
	if rows, err := s.DB.Pool.Query(ctx, `
		select coalesce(nullif("facultyCode",''), id::text), name from faculties
		 where ($1::bigint is null or "universityId" = $1 or "universityId" is null)
		 order by case when coalesce(nullif("facultyCode",''), id::text) ~ '^[0-9]+$'
		               then coalesce(nullif("facultyCode",''), id::text)::bigint end nulls last,
		          name`, uniArg); err == nil {
		for rows.Next() {
			var f struct {
				Code string `json:"code"`
				Name string `json:"name"`
			}
			if rows.Scan(&f.Code, &f.Name) == nil {
				report.Faculties = append(report.Faculties, f)
			}
		}
		rows.Close()
	}
	if report.Faculties == nil {
		report.Faculties = []struct {
			Code string `json:"code"`
			Name string `json:"name"`
		}{}
	}
	if !run || meta.Term == "" {
		return report, nil
	}
	uid := int64(0)
	if uniID != nil {
		uid = *uniID
	}
	raw, fromMoshgel, err := s.loadLegacyFinancial(ctx, meta.Term, uid, facultyCode)
	if err != nil {
		return nil, err
	}
	report.FromMoshgel = fromMoshgel
	report.Rows, report.Subtotals = finance.GroupFacultyFinancial(raw)
	return report, nil
}

type SemesterFinancialReport struct {
	LegacyReportMeta
	Rows  []finance.SemesterFinancialRow `json:"rows"`
	Grand finance.LegacyTotals           `json:"grand"`
}

func (s *Service) GetSemesterFinancial(ctx context.Context, user *session.User, cookie, term string, run bool) (*SemesterFinancialReport, error) {
	meta := s.legacyReportMeta(ctx, user, cookie, term)
	report := &SemesterFinancialReport{
		LegacyReportMeta: meta, Rows: []finance.SemesterFinancialRow{},
	}
	if !run || meta.Term == "" {
		return report, nil
	}
	uniID := s.UniversityID(ctx, user, cookie)
	uid := int64(0)
	if uniID != nil {
		uid = *uniID
	}
	raw, fromMoshgel, err := s.loadLegacyFinancial(ctx, meta.Term, uid, "")
	if err != nil {
		return nil, err
	}
	report.FromMoshgel = fromMoshgel
	report.Rows, report.Grand = finance.GroupSemesterFinancial(raw)
	return report, nil
}

// LoadLegacyFinancial is the exported loader for the reports center
// (semester-major-detail / semester-financial engines).
func (s *Service) LoadLegacyFinancial(ctx context.Context, termCode string, universityID int64) ([]finance.LegacyCommonRow, bool, error) {
	return s.loadLegacyFinancial(ctx, termCode, universityID, "")
}
