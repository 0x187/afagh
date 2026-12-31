// ═══ Student finance — port of student/finance + finance-engine/student-detail ═══
package student

import (
	"context"
	"encoding/json"
	"math"
	"sort"
	"strings"
	"time"

	"backend-go/internal/finance"
	"backend-go/internal/jalali"
	"backend-go/internal/qr"
	"backend-go/internal/tuition"
)

// FinanceStudent is the student identity in the finance document — header
// fields mirror the legacy Sama transcript (codes included).
type FinanceStudent struct {
	StudentID    int64   `json:"studentId"`
	UserID       int64   `json:"userId"`
	StudentCode  string  `json:"studentCode"`
	FullName     string  `json:"fullName"`
	NationalCode *string `json:"nationalCode"`
	MajorTitle   *string `json:"majorTitle"`
	MajorCode    *string `json:"majorCode,omitempty"`
	DegreeTitle  *string `json:"degreeTitle"`
	DegreeCode   *string `json:"degreeCode,omitempty"`
	EntryYear    int     `json:"entryYear"`
	Status       string  `json:"status"`
	StatusCode   *string `json:"statusCode,omitempty"`
	EntryTerm    *int    `json:"entryTerm"`
	FacultyTitle *string `json:"facultyTitle,omitempty"`
	QuotaType    *string `json:"quotaType,omitempty"`
	QuotaCode    *string `json:"quotaCode,omitempty"`
	ParvandehNo  *string `json:"parvandehNo,omitempty"`
	// CourseType/CourseTypeCode are students.studyingMode (Sama COURSTYPE),
	// exactly like Next student-detail; TuitionType is kept separately.
	CourseType      *string `json:"courseType,omitempty"`
	CourseTypeCode  *string `json:"courseTypeCode,omitempty"`
	TuitionType     *string `json:"tuitionType,omitempty"`
	AdmissionMethod *string `json:"admissionMethod,omitempty"`
	EntryDate       *string `json:"entryDate,omitempty"`
	SettlementDate  *string `json:"settlementDate,omitempty"`
	PhotoURL        *string `json:"photoUrl,omitempty"`
	BirthCertNo     *string `json:"birthCertNo,omitempty"`
	BirthDate       *string `json:"birthDate,omitempty"`
}

// FinanceEvent is a term financial event.
type FinanceEvent struct {
	Kind   string  `json:"kind"`
	Label  string  `json:"label"`
	Amount float64 `json:"amount"`
	DateMs *int64  `json:"dateMs"`
	Sign   int     `json:"sign"`
	// Deposit metadata (migrations 0119/0121) — real bank deposit info.
	DepositType       *string `json:"depositType,omitempty"`
	DatedByDeposit    bool    `json:"datedByDeposit,omitempty"`
	PayerName         *string `json:"payerName,omitempty"`
	PayerNationalCode *string `json:"payerNationalCode,omitempty"`
	ReceiptNo         *string `json:"receiptNo,omitempty"`
	VoucherNo         *string `json:"voucherNo,omitempty"`
	PayTypeCode       *int64  `json:"payTypeCode,omitempty"`
	AccountNo         *string `json:"accountNo,omitempty"`
	CardNo            *string `json:"cardNo,omitempty"`
	BankName          *string `json:"bankName,omitempty"`
	BranchName        *string `json:"branchName,omitempty"`
	RecorderCode      *int64  `json:"recorderCode,omitempty"`
	RecorderName      *string `json:"recorderName,omitempty"`
	LegacyRem         *string `json:"legacyRem,omitempty"`
}

// FinanceTerm is one term's statement — enriched with the legacy transcript
// columns (status code, term average, passed units, discount split by scope,
// subject fees and assistance).
type FinanceTerm struct {
	TermID                   int64                           `json:"termId"`
	TermTitle                string                          `json:"termTitle"`
	TermCode                 *string                         `json:"termCode"`
	StatusTitle              *string                         `json:"statusTitle"`
	StatusCode               *string                         `json:"statusCode,omitempty"`
	TermAvg                  *float64                        `json:"termAvg,omitempty"`
	PassedUnits              *float64                        `json:"passedUnits,omitempty"`
	Charges                  float64                         `json:"charges"`
	TuitionFixed             float64                         `json:"tuitionFixed"`
	TuitionVariable          float64                         `json:"tuitionVariable"`
	Discounts                float64                         `json:"discounts"`
	DiscountBreakdown        []finance.DiscountBreakdownItem `json:"discountBreakdown"`
	DiscountsFixed           float64                         `json:"discountsFixed"`
	DiscountsVariable        float64                         `json:"discountsVariable"`
	DiscountsAmount          float64                         `json:"discountsAmount"`
	SubjectFees              float64                         `json:"subjectFees"`
	Assistance               float64                         `json:"assistance"`
	Sponsorships             float64                         `json:"sponsorships"`
	SponsorshipsFromDeposits float64                         `json:"sponsorshipsFromDeposits"`
	CharityCoverage          float64                         `json:"charityCoverage"`
	Payments                 float64                         `json:"payments"`
	ChequesCleared           float64                         `json:"chequesCleared"`
	ChequesPending           float64                         `json:"chequesPending"`
	ChequesBounced           float64                         `json:"chequesBounced"`
	Loans                    float64                         `json:"loans"`
	NetPayable               float64                         `json:"netPayable"`
	Balance                  float64                         `json:"balance"`
	Events                   []FinanceEvent                  `json:"events"`
	Courses                  []FinanceCourse                 `json:"courses,omitempty"`
	CoursesBasis             string                          `json:"coursesBasis,omitempty"`
	TariffGroupCode          *string                         `json:"tariffGroupCode"`
	FixedPriceCode           *string                         `json:"fixedPriceCode"`
	InitialFixedPriceCode    *string                         `json:"initialFixedPriceCode"`
	VariablePriceCode        *string                         `json:"variablePriceCode"`
	InitialVariablePriceCode *string                         `json:"initialVariablePriceCode"`
}

// FinanceCourse is one course row of the legacy transcript (ریز دروس).
type FinanceCourse struct {
	CourseCode         string   `json:"courseCode"`
	CourseTitle        string   `json:"courseTitle"`
	Units              float64  `json:"units"`
	PerUnit            float64  `json:"perUnit"`
	Amount             float64  `json:"amount"`
	Grade              *float64 `json:"grade,omitempty"`
	CourseNature       *string  `json:"courseNature,omitempty"`
	MaliType           *int     `json:"maliType,omitempty"`
	OfferingType       *string  `json:"offeringType,omitempty"`
	TheoreticalUnits   *float64 `json:"theoreticalUnits,omitempty"`
	PracticalUnits     *float64 `json:"practicalUnits,omitempty"`
	SelectionType      *string  `json:"selectionType,omitempty"`
	GradeStatusCode    *string  `json:"gradeStatusCode,omitempty"`
	TuitionCoefficient *float64 `json:"tuitionCoefficient,omitempty"`
}

// FinanceCheque is a cheque.
type FinanceCheque struct {
	ID       int64   `json:"id"`
	TermID   *int64  `json:"termId"`
	ChequeNo *string `json:"chequeNo"`
	BankName *string `json:"bankName"`
	Amount   float64 `json:"amount"`
	DueDate  *string `json:"dueDate"`
	Status   *string `json:"status"`
}

// FinanceLoan is a loan.
type FinanceLoan struct {
	ID           int64   `json:"id"`
	TermID       *int64  `json:"termId"`
	ProductTitle *string `json:"productTitle"`
	Lender       *string `json:"lender"`
	Amount       float64 `json:"amount"`
	Installments *int    `json:"installments"`
	Status       *string `json:"status"`
}

// FinanceNotification is a financial message.
type FinanceNotification struct {
	ID     int64   `json:"id"`
	Text   string  `json:"text"`
	DateMs *int64  `json:"dateMs"`
	Event  *string `json:"event"`
}

// DueCheque is a cheque nearing its due date.
type DueCheque struct {
	ID       int64   `json:"id"`
	ChequeNo *string `json:"chequeNo"`
	BankName *string `json:"bankName"`
	Amount   float64 `json:"amount"`
	DaysLeft *int    `json:"daysLeft"`
	Overdue  bool    `json:"overdue"`
}

// FinanceTotals are the totals.
type FinanceTotals struct {
	Charges                  float64                         `json:"charges"`
	Discounts                float64                         `json:"discounts"`
	DiscountBreakdown        []finance.DiscountBreakdownItem `json:"discountBreakdown"`
	Sponsorships             float64                         `json:"sponsorships"`
	SponsorshipsFromDeposits float64                         `json:"sponsorshipsFromDeposits"`
	CharityCoverage          float64                         `json:"charityCoverage"`
	Payments                 float64                         `json:"payments"`
	ChequesCleared           float64                         `json:"chequesCleared"`
	ChequesPending           float64                         `json:"chequesPending"`
	ChequesBounced           float64                         `json:"chequesBounced"`
	Loans                    float64                         `json:"loans"`
	Balance                  float64                         `json:"balance"`
}

// FinancePaymentState is the student payment-panel policy state (Next
// PaymentPanel state view). Amounts are integer rials.
type FinancePaymentState struct {
	Allowed             bool    `json:"allowed"`
	Error               *string `json:"error"`
	PreviousDebt        int64   `json:"previousDebt"`
	CurrentFixedTuition int64   `json:"currentFixedTuition"`
	AdvanceRequired     int64   `json:"advanceRequired"`
	AdvancePaid         int64   `json:"advancePaid"`
	FixedPaid           int64   `json:"fixedPaid"`
	RequiredAmount      int64   `json:"requiredAmount"`
}

// FinancePaymentRow is one own online-payment transaction (PaymentHistory).
type FinancePaymentRow struct {
	ID            int64   `json:"id"`
	CreatedAt     string  `json:"createdAt"`
	Amount        float64 `json:"amount"`
	Status        *string `json:"status"`
	GatewayStatus *string `json:"gatewayStatus"`
	BankRefID     *string `json:"bankRefId"`
	Authority     *string `json:"authority"`
	Description   *string `json:"description"`
}

// FinanceApproval is the approved FINANCE_STATEMENT request, if any.
type FinanceApproval struct {
	RequestID    int64   `json:"requestId"`
	TrackingCode *string `json:"trackingCode"`
	ApprovedAt   *string `json:"approvedAt"`
}

// FinanceQR is the verification block.
type FinanceQR struct {
	URL       string `json:"url"`
	SVG       string `json:"svg"`
	ExpiresAt string `json:"expiresAt"`
}

// FinanceResponse is the finance page response.
type FinanceResponse struct {
	Student           FinanceStudent        `json:"student"`
	Records           []RecordOption        `json:"records"`
	ActiveRecordID    int64                 `json:"activeRecordId"`
	Terms             []FinanceTerm         `json:"terms"`
	Totals            FinanceTotals         `json:"totals"`
	Cheques           []FinanceCheque       `json:"cheques"`
	Loans             []FinanceLoan         `json:"loans"`
	Notifications     []FinanceNotification `json:"notifications"`
	DueSoon           []DueCheque           `json:"dueSoon"`
	SelectedTermTitle *string               `json:"selectedTermTitle"`
	PaymentState      *FinancePaymentState  `json:"paymentState"`
	PaymentTermID     *int64                `json:"paymentTermId"`
	PaymentTermTitle  string                `json:"paymentTermTitle"`
	PaymentHistory    []FinancePaymentRow   `json:"paymentHistory"`
	Approval          *FinanceApproval      `json:"approval"`
	University        UniversityInfo        `json:"university"`
	IssuedAt          string                `json:"issuedAt"`
	QR                *FinanceQR            `json:"qr"`
}

// GetFinance ports the student-side getStudentFinance + the finance page.
func (s *Service) GetFinance(ctx context.Context, userID int64, recordID *int64, termCookie *int64, publicBaseURL string) (*FinanceResponse, error) {
	picked, err := s.Resolve(ctx, userID)
	if err != nil {
		return nil, err
	}
	if picked == nil {
		return nil, errNoStudent
	}
	me, err := s.resolveRecord(ctx, userID, picked, recordID)
	if err != nil {
		return nil, err
	}
	return s.buildFinance(ctx, userID, me, termCookie, publicBaseURL)
}

// GetFinanceByStudentID is the admin version of the same engine (port of admin/finance/student/[id],
// which itself calls getStudentFinance) — the cartable number and the finance statement
// cannot diverge because both go through one path.
func (s *Service) GetFinanceByStudentID(ctx context.Context, studentID int64, termCookie *int64) (*FinanceResponse, error) {
	var rec Record
	err := s.Pool.QueryRow(ctx, `
		select id, "userId", "studentCode", "universityId", "majorId", "degreeLevelId",
		       "regulationId", "entryYear", "entryTerm", "currentTermNo", status,
		       "studyType"
		  from students where id = $1`, studentID).
		Scan(&rec.ID, &rec.UserID, &rec.StudentCode, &rec.UniversityID, &rec.MajorID, &rec.DegreeLevelID,
			&rec.RegulationID, &rec.EntryYear, &rec.EntryTerm, &rec.CurrentTermNo, &rec.Status,
			&rec.StudyType)
	if err != nil {
		return nil, errNoStudent
	}
	return s.buildFinance(ctx, rec.UserID, &rec, termCookie, "")
}

// buildFinance is the shared body of the finance statement (student and admin).
func (s *Service) buildFinance(ctx context.Context, userID int64, me *Record, termCookie *int64, publicBaseURL string) (*FinanceResponse, error) {
	var (
		fullName, nationalCode, majorTitle, degreeTitle *string
		majorCode, degreeCode, facultyTitle             *string
		quotaType, tuitionType, studyingMode            *string
		admissionMethod, entryDate                      *string
		parvandehNo, birthCertNo, birthDate, photoKey   *string
	)
	_ = s.Pool.QueryRow(ctx, `
		select (u."firstName" || ' ' || u."lastName"), u."nationalCodeEnc", m.name, d.title,
		       m."majorCode", d."code", f.name,
		       st."quotaType", st."tuitionType", st."studyingMode",
		       st."admissionMethod", st."entryDate"::text,
		       st."parvandehNo", u."birthCertNo", u."birthDate"::text, u."photoKey"
		  from students st
		  join users u on u.id = st."userId"
		  left join majors m on m.id = st."majorId"
		  left join faculties f on f.id = m."facultyId"
		  left join degree_level_configs d on d.id = st."degreeLevelId"
		 where st.id = $1`, me.ID).
		Scan(&fullName, &nationalCode, &majorTitle, &degreeTitle,
			&majorCode, &degreeCode, &facultyTitle,
			&quotaType, &tuitionType, &studyingMode,
			&admissionMethod, &entryDate,
			&parvandehNo, &birthCertNo, &birthDate, &photoKey)

	// Legacy quota code — reverse lookup in legacy_code_maps (QUOTA domain).
	var quotaCode *string
	if quotaType != nil && *quotaType != "" {
		_ = s.Pool.QueryRow(ctx, `
			select "legacyCode" from legacy_code_maps
			 where domain = 'QUOTA' and "targetCode" = $1 limit 1`, *quotaType).Scan(&quotaCode)
	}

	records, err := s.Records(ctx, userID)
	if err != nil {
		return nil, err
	}
	resp := &FinanceResponse{
		Student: FinanceStudent{
			StudentID: me.ID, UserID: userID, StudentCode: me.StudentCode,
			NationalCode: nationalCode, MajorTitle: majorTitle, DegreeTitle: degreeTitle,
			MajorCode: majorCode, DegreeCode: degreeCode, FacultyTitle: facultyTitle,
			QuotaType: quotaType, QuotaCode: quotaCode, ParvandehNo: parvandehNo,
			CourseType: studyingMode, CourseTypeCode: studyingMode, TuitionType: tuitionType,
			AdmissionMethod: admissionMethod, EntryDate: entryDate,
			BirthCertNo: birthCertNo, BirthDate: birthDate,
			EntryYear: me.EntryYear, Status: me.Status, EntryTerm: me.EntryTerm,
		},
		Records: records, ActiveRecordID: me.ID,
		Terms: []FinanceTerm{}, Cheques: []FinanceCheque{}, Loans: []FinanceLoan{},
		Notifications: []FinanceNotification{}, DueSoon: []DueCheque{},
		PaymentHistory: []FinancePaymentRow{},
		University:     s.universityInfo(ctx, me.UniversityID),
		IssuedAt:       jalali.ToShamsi(time.Now().Format("2006-01-02")),
	}
	if fullName != nil {
		resp.Student.FullName = strings.TrimSpace(*fullName)
	}
	if photoKey != nil && strings.TrimSpace(*photoKey) != "" {
		photoURL := "/api/photo/" + itoa64(userID)
		resp.Student.PhotoURL = &photoURL
	}
	// Latest cleared financial term (student-detail settlementDate).
	var settlementDate *string
	_ = s.Pool.QueryRow(ctx, `
		select "clearedAt"::text from financial_clearances
		 where "studentId" = $1 and "isCleared" = 1
		 order by "clearedAt" desc nulls last, id desc limit 1`, me.ID).Scan(&settlementDate)
	resp.Student.SettlementDate = settlementDate
	// Approved finance-statement request gates the official QR for students.
	var approval FinanceApproval
	if err := s.Pool.QueryRow(ctx, `
		select r.id, r."trackingCode", r."updatedAt"::text
		  from student_requests r
		  join process_definitions p on p.id = r."processId"
		 where r."studentId" = $1 and p.code = 'FINANCE_STATEMENT' and r.status = 'APPROVED'
		 order by r.id desc limit 1`, me.ID).Scan(&approval.RequestID, &approval.TrackingCode, &approval.ApprovedAt); err == nil {
		resp.Approval = &approval
	}

	// Term titles.
	termTitles := map[string]string{}
	termCodes := map[string]string{}
	trows, err := s.Pool.Query(ctx, `select id, coalesce("termCode",''), title from academic_terms`)
	if err == nil {
		for trows.Next() {
			var id int64
			var code, title string
			if err := trows.Scan(&id, &code, &title); err == nil {
				key := itoa64(id)
				termTitles[key] = title
				termCodes[key] = code
			}
		}
		trows.Close()
	}

	// Finance ledger — chronological by the real deposit date when present,
	// falling back to createdAt (migrated rows share one import day).
	ledger := []finance.LedgerTxn{}
	lrows, err := s.Pool.Query(ctx, `
		select id, "termId", "transactionType", amount::float8, description, "createdAt",
		       "depositDate", "depositType", "payerName", "payerNationalCode",
		       "receiptNo", "voucherNo", "payTypeCode", "accountNo", "cardNo",
		       "bankName", "branchName", "recorderCode", "recorderName", "legacyRem"
		  from student_ledger where "studentId" = $1
		 order by coalesce("depositDate", "createdAt"), id`, me.ID)
	if err != nil {
		return nil, err
	}
	for lrows.Next() {
		var t finance.LedgerTxn
		if err := lrows.Scan(&t.ID, &t.TermID, &t.TransactionType, &t.Amount, &t.Description, &t.CreatedAt,
			&t.DepositDate, &t.DepositType, &t.PayerName, &t.PayerNationalCode,
			&t.ReceiptNo, &t.VoucherNo, &t.PayTypeCode, &t.AccountNo, &t.CardNo,
			&t.BankName, &t.BranchName, &t.RecorderCode, &t.RecorderName, &t.LegacyRem); err != nil {
			lrows.Close()
			return nil, err
		}
		ledger = append(ledger, t)
	}
	lrows.Close()

	// Student's term states (from student_term_states) — shown per term in the
	// finance transcript. Priority: statusTitle → normalized → source title,
	// plus the legacy status code, term average and passed units.
	termStatuses := map[string]string{}
	termStatusCodes := map[string]string{}
	termAvgs := map[string]float64{}
	termPassedUnits := map[string]float64{}
	latestStatusCode := ""
	latestStatusTerm := int64(-1)
	tsrows, err := s.Pool.Query(ctx, `
		select "termId",
		       coalesce(nullif("statusTitle",''), nullif("normalizedStatusTitle",''), nullif("sourceStatusTitle",'')),
		       coalesce(nullif("statusCode",''), nullif("sourceStatusCode",'')),
		       coalesce("termAvg", "sourceTermAvg"),
		       "sourcePassedUnits"
		  from student_term_states where "studentId" = $1 and "termId" is not null`, me.ID)
	if err == nil {
		for tsrows.Next() {
			var termID int64
			var title, code *string
			var avg, units *float64
			if err := tsrows.Scan(&termID, &title, &code, &avg, &units); err == nil {
				key := itoa64(termID)
				if title != nil && *title != "" {
					termStatuses[key] = *title
				}
				if code != nil && *code != "" {
					termStatusCodes[key] = *code
					if termID > latestStatusTerm {
						latestStatusTerm = termID
						latestStatusCode = *code
					}
				}
				if avg != nil {
					termAvgs[key] = finance.ToNum(*avg)
				}
				if units != nil {
					termPassedUnits[key] = finance.ToNum(*units)
				}
			}
		}
		tsrows.Close()
	}
	if latestStatusCode != "" {
		v := latestStatusCode
		resp.Student.StatusCode = &v
	}

	// Discounts/coverages → term adjustments.
	termCharges := map[int64]float64{}
	for _, t := range ledger {
		key := int64(0)
		if t.TermID != nil {
			key = *t.TermID
		}
		typ := ""
		if t.TransactionType != nil {
			typ = *t.TransactionType
		}
		if finance.IsChargeType(typ) {
			termCharges[key] += finance.ToNum(t.Amount)
		}
	}
	charges := make([]finance.TermCharge, 0, len(termCharges))
	for id, amount := range termCharges {
		charges = append(charges, finance.TermCharge{TermID: id, Charges: amount})
	}
	sort.Slice(charges, func(i, j int) bool { return charges[i].TermID < charges[j].TermID })

	discounts := []finance.DiscountRowLike{}
	drows, err := s.Pool.Query(ctx, `
		select d.id, d."termId", coalesce(d.kind,''), d.percent, d.amount::float8, dt.title,
		       d."appliesTo", dt."maxPercent"
		  from student_discounts d
		  left join tuition_discount_types dt on dt.id = d."discountTypeId"
		 where d."studentId" = $1 and d.status = 'APPROVED'`, me.ID)
	if err == nil {
		for drows.Next() {
			var d finance.DiscountRowLike
			if err := drows.Scan(&d.ID, &d.TermID, &d.Kind, &d.Percent, &d.Amount, &d.Title,
				&d.AppliesTo, &d.MaxPercent); err == nil {
				discounts = append(discounts, d)
			}
		}
		drows.Close()
	}

	// Subject fees (active) — a legacy transcript column, summed per term.
	subjectFees := map[int64]float64{}
	sfrows, err := s.Pool.Query(ctx, `
		select coalesce("termId", 0), amount::float8
		  from student_subject_fees where "studentId" = $1 and "isActive" = 1`, me.ID)
	if err == nil {
		for sfrows.Next() {
			var termID int64
			var amount float64
			if err := sfrows.Scan(&termID, &amount); err == nil {
				subjectFees[termID] += amount
			}
		}
		sfrows.Close()
	}

	// Per-term discount split by scope (FIXED / VARIABLE / amount) — computed
	// from the raw approved rows exactly like the reference student-detail.
	// Filled after the transcript is built (needs per-term tuition split).
	sponsorships := []finance.SponsorRowLike{}
	srows, err := s.Pool.Query(ctx, `
		select sp.id, sp."termId", coalesce(sp."coverageKind",''),
		       coalesce(greatest(coalesce(sp."fixed_percent",0), coalesce(sp."variable_percent",0)), sp.percent),
		       sp.amount::float8, ts.title
		  from student_sponsorships sp
		  left join tuition_sponsors ts on ts.id = sp."sponsorId"
		 where sp."studentId" = $1 and sp.status in ('CONFIRMED','PAID')`, me.ID)
	if err == nil {
		for srows.Next() {
			var sp finance.SponsorRowLike
			if err := srows.Scan(&sp.ID, &sp.TermID, &sp.CoverageKind, &sp.Percent, &sp.Amount, &sp.Title); err == nil {
				sponsorships = append(sponsorships, sp)
			}
		}
		srows.Close()
	}
	adjustments := finance.ComputeTermAdjustments(charges, discounts, sponsorships)
	discountApplied := []finance.AppliedAmount{}
	sponsorApplied := []finance.AppliedAmount{}
	for _, a := range adjustments {
		tid := a.TermID
		for _, l := range a.DiscountLines {
			l.TermID = &tid
			discountApplied = append(discountApplied, l)
		}
		for _, l := range a.SponsorLines {
			l.TermID = &tid
			sponsorApplied = append(sponsorApplied, l)
		}
	}

	// Cheques.
	cheques := []finance.ChequeRow{}
	crows, err := s.Pool.Query(ctx, `
		select id, "termId", "chequeNo", "bankName", amount::float8, "dueDate", status, "remindedAt"
		  from payment_cheques where "studentId" = $1 order by "dueDate" desc nulls last`, me.ID)
	if err == nil {
		dueRows := []FinanceCheque{}
		for crows.Next() {
			var c finance.ChequeRow
			var dueDate *time.Time
			if err := crows.Scan(&c.ID, &c.TermID, &c.ChequeNo, &c.BankName, &c.Amount, &dueDate, &c.Status, &c.RemindedAt); err != nil {
				continue
			}
			if dueDate != nil {
				c.DueDate = *dueDate
			}
			cheques = append(cheques, c)
			var dueStr *string
			if dueDate != nil {
				v := dueDate.Format(time.RFC3339)
				dueStr = &v
			}
			dueRows = append(dueRows, FinanceCheque{
				ID: c.ID, TermID: c.TermID, ChequeNo: c.ChequeNo, BankName: c.BankName,
				Amount: finance.ToNum(c.Amount), DueDate: dueStr, Status: c.Status,
			})
		}
		crows.Close()
		resp.Cheques = dueRows
	}

	// Loans.
	loans := []finance.LoanRow{}
	loanOut := []FinanceLoan{}
	wrows, err := s.Pool.Query(ctx, `
		select l.id, l."termId", lp.title, l.lender, l.amount::float8, l.installments, l.status, l."createdAt"
		  from student_loans l left join loan_products lp on lp.id = l."loanProductId"
		 where l."studentId" = $1 order by l.id desc`, me.ID)
	if err == nil {
		for wrows.Next() {
			var l finance.LoanRow
			var productTitle *string
			var installments *int
			if err := wrows.Scan(&l.ID, &l.TermID, &productTitle, &l.Lender, &l.Amount, &installments, &l.Status, &l.CreatedAt); err != nil {
				continue
			}
			loans = append(loans, l)
			loanOut = append(loanOut, FinanceLoan{
				ID: l.ID, TermID: l.TermID, ProductTitle: productTitle, Lender: l.Lender,
				Amount: finance.ToNum(l.Amount), Installments: installments, Status: l.Status,
			})
		}
		wrows.Close()
		resp.Loans = loanOut
	}

	// Build the statement.
	statements := finance.BuildTranscript(finance.TranscriptInput{
		Ledger: ledger, Discounts: discountApplied, Sponsorships: sponsorApplied,
		Cheques: cheques, Loans: loans, TermTitles: termTitles, TermCodes: termCodes,
		TermStatuses: termStatuses,
	})

	// Per-term discount split by scope (FIXED / VARIABLE / amount) — computed
	// from the raw approved rows against each term's tuition split.
	discountsFixedByTerm := map[int64]float64{}
	discountsVariableByTerm := map[int64]float64{}
	discountsAmountByTerm := map[int64]float64{}
	for _, d := range discounts {
		key := int64(0)
		if d.TermID != nil {
			key = *d.TermID
		}
		var fixed, variable float64
		for _, t := range statements {
			if t.TermID == key {
				fixed = t.TuitionFixed
				variable = t.TuitionVariable
				break
			}
		}
		applied := finance.DiscountAmount(finance.DiscountLike{
			ID: d.ID, Kind: d.Kind, Percent: d.Percent, Amount: d.Amount,
			AppliesTo: d.AppliesTo, MaxPercent: d.MaxPercent, Title: d.Title,
		}, fixed, variable)
		if d.AppliesTo != nil && *d.AppliesTo == "FIXED" {
			discountsFixedByTerm[key] += applied
		} else if d.AppliesTo != nil && *d.AppliesTo == "VARIABLE" {
			discountsVariableByTerm[key] += applied
		} else {
			discountsAmountByTerm[key] += applied
		}
	}

	// Per-term course rows (ریز دروس) — buildTranscriptCourses parity:
	// tariff weights when the term year is covered (even if the covered term
	// has no course rows), otherwise unified-engine weights; amounts are
	// allocated against ledger TUITION_VARIABLE. Price codes, tariff group,
	// educational metadata and tuition coefficient come from the same bundle.
	courseRows := map[int64][]FinanceCourse{}
	courseBasis := map[int64]string{}
	tariffGroupCodes := map[int64]*string{}
	priceCodesByTerm := map[int64]tuition.TermPriceCodes{}
	{
		termIDs := make([]int64, 0, len(statements))
		for _, st := range statements {
			if st.TermID > 0 {
				termIDs = append(termIDs, st.TermID)
			}
		}
		engine := s.Tuition
		if engine == nil {
			engine = tuition.New(s.Pool, s.Settings)
		}
		tariffMap, groupCodes := engine.ComputeTariffCourseLinesForTermsWithMeta(ctx, me.ID, termIDs)
		tariffGroupCodes = groupCodes
		engineMap := engine.ComputeCourseTuitionForTerms(ctx, me.ID, termIDs)
		resolved := engine.ResolveTuitionPriceCodes(ctx, me.ID, termIDs)
		priceCodesByTerm = resolved.ByTerm

		type eduMeta struct {
			Grade              *float64
			CourseNature       *string
			LegacyMali         *int
			TheoreticalUnits   *float64
			PracticalUnits     *float64
			GradeStatusCode    *string
			OriginalSamaCode   *string
			SourceUniversityID *int64
			IsDirectedReading  *int
		}
		eduMap := map[string]eduMeta{}
		if len(termIDs) > 0 {
			erows, eerr := s.Pool.Query(ctx, `
				select o."termId", c.code, e."gradeValue", c."courseNature", c."legacyMaliType",
				       c."theoreticalUnits"::float8, c."practicalUnits"::float8,
				       e."samaGradeStatusCode", e."originalSamaCode",
				       e."sourceUniversityId", e."isDirectedReading"
				  from enrollments e
				  join course_offerings o on o.id = e."offeringId"
				  join courses c on c.id = o."courseId"
				 where e."studentId" = $1 and o."termId" = any($2)`, me.ID, termIDs)
			if eerr == nil {
				for erows.Next() {
					var termID int64
					var code string
					var meta eduMeta
					if err := erows.Scan(&termID, &code, &meta.Grade, &meta.CourseNature, &meta.LegacyMali,
						&meta.TheoreticalUnits, &meta.PracticalUnits, &meta.GradeStatusCode,
						&meta.OriginalSamaCode, &meta.SourceUniversityID, &meta.IsDirectedReading); err == nil {
						// Later rows overwrite earlier ones, like Next's Map.set.
						eduMap[itoa64(termID)+"|"+strings.TrimSpace(code)] = meta
					}
				}
				erows.Close()
			}
		}

		coeffByTerm := map[int64]float64{}
		if len(termIDs) > 0 {
			// First row per term wins (Next); id order makes that deterministic.
			crows, cerr := s.Pool.Query(ctx, `
				select "termId", "variable_coefficient"::float8
				  from tuition_coefficients where "termId" = any($1) order by id`, termIDs)
			if cerr == nil {
				for crows.Next() {
					var termID int64
					var coefficient *float64
					if err := crows.Scan(&termID, &coefficient); err != nil {
						continue
					}
					if _, exists := coeffByTerm[termID]; exists {
						continue
					}
					if coefficient != nil && !math.IsNaN(*coefficient) && !math.IsInf(*coefficient, 0) && *coefficient > 0 {
						coeffByTerm[termID] = *coefficient
					}
				}
				crows.Close()
			}
		}

		ledgerVar := map[int64]float64{}
		for _, t := range ledger {
			if t.TransactionType == nil || *t.TransactionType != "TUITION_VARIABLE" {
				continue
			}
			key := int64(0)
			if t.TermID != nil {
				key = *t.TermID
			}
			ledgerVar[key] += finance.ToNum(t.Amount)
		}

		for _, st := range statements {
			if st.TermID <= 0 {
				continue
			}
			tariffLines, tariffCovered := tariffMap[st.TermID]
			basis := "LEDGER"
			if tariffCovered {
				basis = "TARIFF"
			}
			type lineRef struct {
				code, title   string
				units, amount float64
				mali          *int
				offType       *string
			}
			refs := []lineRef{}
			if tariffCovered {
				for _, l := range tariffLines {
					refs = append(refs, lineRef{code: l.CourseCode, title: l.CourseTitle, units: l.Units, amount: l.Amount, mali: l.MaliType})
				}
			} else {
				for _, l := range engineMap[st.TermID] {
					ot := l.OfferingType
					refs = append(refs, lineRef{code: l.CourseCode, title: l.CourseTitle, units: l.Units, amount: l.Amount, offType: &ot})
				}
			}
			weights := make([]float64, len(refs))
			anyPos := false
			for i, r := range refs {
				weights[i] = r.amount
				if r.amount > 0 {
					anyPos = true
				}
			}
			target := ledgerVar[st.TermID]
			var shares []float64
			if target > 0 {
				w := weights
				if !anyPos {
					w = make([]float64, len(refs))
					for i, r := range refs {
						w[i] = r.units
					}
				}
				shares = finance.AllocateWeightedShares(w, target)
			} else {
				shares = make([]float64, len(refs))
				for i, r := range refs {
					shares[i] = math.Floor(r.amount + 0.5)
				}
			}
			coefficient := coeffByTerm[st.TermID]
			if coefficient <= 0 {
				coefficient = 1
			}
			rows := make([]FinanceCourse, 0, len(refs))
			for i, r := range refs {
				perUnit := 0.0
				if r.units > 0 {
					perUnit = math.Floor(shares[i]/r.units + 0.5)
				}
				coeff := coefficient
				row := FinanceCourse{
					CourseCode: r.code, CourseTitle: r.title, Units: r.units,
					PerUnit: perUnit, Amount: shares[i], MaliType: r.mali,
					OfferingType: r.offType, TuitionCoefficient: &coeff,
				}
				selectionType := "انتخاب واحد"
				if e, ok := eduMap[itoa64(st.TermID)+"|"+strings.TrimSpace(r.code)]; ok {
					row.Grade = e.Grade
					row.CourseNature = e.CourseNature
					if r.mali == nil && e.LegacyMali != nil {
						row.MaliType = e.LegacyMali
					}
					// Next uses edu units for both tariff and engine lines;
					// missing edu leaves them undefined rather than tariff units.
					if e.TheoreticalUnits != nil {
						v := *e.TheoreticalUnits
						row.TheoreticalUnits = &v
					} else {
						v := 0.0
						row.TheoreticalUnits = &v
					}
					if e.PracticalUnits != nil {
						v := *e.PracticalUnits
						row.PracticalUnits = &v
					} else {
						v := 0.0
						row.PracticalUnits = &v
					}
					row.GradeStatusCode = e.GradeStatusCode
					if row.GradeStatusCode == nil {
						row.GradeStatusCode = e.OriginalSamaCode
					}
					if e.SourceUniversityID != nil {
						selectionType = "درس انتقالی"
					} else if e.IsDirectedReading != nil && *e.IsDirectedReading == 1 {
						selectionType = "درس مستقل"
					}
				}
				row.SelectionType = &selectionType
				rows = append(rows, row)
			}
			courseRows[st.TermID] = rows
			courseBasis[st.TermID] = basis
		}
	}

	// Filter by the selected term (cookie).
	selection := s.Scope.GetTermScope(ctx, me.UniversityID, termCookie)
	var selected *int64
	if selection.SelectedID != nil {
		selected = selection.SelectedID
		var title string
		if err := s.Pool.QueryRow(ctx, `select title from academic_terms where id = $1`, *selected).Scan(&title); err == nil {
			resp.SelectedTermTitle = &title
		}
	}
	for _, st := range statements {
		if selected != nil && st.TermID != *selected {
			continue
		}
		term := FinanceTerm{
			TermID: st.TermID, TermTitle: st.TermTitle, TermCode: st.TermCode,
			StatusTitle: st.StatusTitle,
			Charges:     st.Charges, TuitionFixed: st.TuitionFixed, TuitionVariable: st.TuitionVariable,
			Discounts: st.Discounts, DiscountBreakdown: st.DiscountBreakdown,
			Sponsorships:             st.Sponsorships,
			SponsorshipsFromDeposits: st.SponsorshipsFromDeposits, CharityCoverage: st.CharityCoverage,
			Payments: st.Payments, ChequesCleared: st.ChequesCleared,
			ChequesPending: st.ChequesPending, ChequesBounced: st.ChequesBounced,
			Loans: st.Loans, NetPayable: st.NetPayable, Balance: st.Balance,
			Events: []FinanceEvent{},
		}
		if v, ok := termStatusCodes[itoa64(st.TermID)]; ok {
			vv := v
			term.StatusCode = &vv
		}
		if v, ok := termAvgs[itoa64(st.TermID)]; ok {
			vv := v
			term.TermAvg = &vv
		}
		if v, ok := termPassedUnits[itoa64(st.TermID)]; ok {
			vv := v
			term.PassedUnits = &vv
		}
		term.DiscountsFixed = discountsFixedByTerm[st.TermID]
		term.DiscountsVariable = discountsVariableByTerm[st.TermID]
		term.DiscountsAmount = discountsAmountByTerm[st.TermID]
		term.SubjectFees = subjectFees[st.TermID]
		if rows, ok := courseRows[st.TermID]; ok {
			term.Courses = rows
			term.CoursesBasis = courseBasis[st.TermID]
		}
		term.TariffGroupCode = tariffGroupCodes[st.TermID]
		if pc, ok := priceCodesByTerm[st.TermID]; ok {
			term.FixedPriceCode = pc.FixedPriceCode
			term.InitialFixedPriceCode = pc.InitialFixedPriceCode
			term.VariablePriceCode = pc.VariablePriceCode
			term.InitialVariablePriceCode = pc.InitialVariablePriceCode
		}
		if term.VariablePriceCode == nil {
			term.VariablePriceCode = term.TariffGroupCode
		}
		for _, e := range st.Events {
			term.Events = append(term.Events, FinanceEvent{
				Kind: e.Kind, Label: e.Label, Amount: e.Amount, DateMs: e.DateMs, Sign: e.Sign,
				DepositType: e.DepositType, DatedByDeposit: e.DatedByDeposit,
				PayerName: e.PayerName, PayerNationalCode: e.PayerNationalCode,
				ReceiptNo: e.ReceiptNo, VoucherNo: e.VoucherNo, PayTypeCode: e.PayTypeCode,
				AccountNo: e.AccountNo, CardNo: e.CardNo, BankName: e.BankName,
				BranchName: e.BranchName, RecorderCode: e.RecorderCode,
				RecorderName: e.RecorderName, LegacyRem: e.LegacyRem,
			})
		}
		resp.Terms = append(resp.Terms, term)
	}
	totals := finance.TranscriptTotalsOf(statements)
	if selected != nil {
		totals = finance.TranscriptTotals{}
		for _, st := range statements {
			if st.TermID == *selected {
				totals = finance.TranscriptTotalsOf([]finance.TermStatement{st})
				break
			}
		}
	}
	resp.Totals = FinanceTotals{
		Charges: totals.Charges, Discounts: totals.Discounts, DiscountBreakdown: totals.DiscountBreakdown,
		Sponsorships: totals.Sponsorships, SponsorshipsFromDeposits: totals.SponsorshipsFromDeposits,
		CharityCoverage: totals.CharityCoverage,
		Payments:        totals.Payments, ChequesCleared: totals.ChequesCleared,
		ChequesPending: totals.ChequesPending, ChequesBounced: totals.ChequesBounced,
		Loans: totals.Loans, Balance: totals.Balance,
	}
	if selected != nil {
		filteredCheques := []FinanceCheque{}
		for _, c := range resp.Cheques {
			if c.TermID != nil && *c.TermID == *selected {
				filteredCheques = append(filteredCheques, c)
			}
		}
		resp.Cheques = filteredCheques
		filteredLoans := []FinanceLoan{}
		for _, l := range resp.Loans {
			if l.TermID != nil && *l.TermID == *selected {
				filteredLoans = append(filteredLoans, l)
			}
		}
		resp.Loans = filteredLoans
	}

	// Reminder for cheques near their due date.
	remindDays := 7.0
	if s.Settings != nil {
		remindDays = s.Settings.GetNumber(ctx, "CHEQUE_REMIND_DAYS", 7)
	}
	now := time.Now()
	for _, c := range cheques {
		reminder := finance.ChequeReminderRow{
			ID: c.ID, ChequeNo: c.ChequeNo, Amount: c.Amount, DueDate: c.DueDate,
			Status: c.Status, RemindedAt: c.RemindedAt,
		}
		decision := finance.ChequeNeedsReminder(reminder, now.UnixMilli(), remindDays)
		if !decision.Remind || decision.DaysLeft == nil {
			continue
		}
		resp.DueSoon = append(resp.DueSoon, DueCheque{
			ID: c.ID, ChequeNo: c.ChequeNo, BankName: c.BankName,
			Amount: finance.ToNum(c.Amount), DaysLeft: decision.DaysLeft, Overdue: decision.Overdue,
		})
	}
	sort.Slice(resp.DueSoon, func(i, j int) bool {
		return derefInt(resp.DueSoon[i].DaysLeft) < derefInt(resp.DueSoon[j].DaysLeft)
	})

	// Financial messages (only FINANCE_CHEQUE_DUE).
	nrows, err := s.Pool.Query(ctx, `
		select id, coalesce("eventCode",''), payload, "createdAt"
		  from notifications where "userId" = $1 and "eventCode" = 'FINANCE_CHEQUE_DUE'
		 order by id desc limit 30`, userID)
	if err == nil {
		for nrows.Next() {
			var n FinanceNotification
			var event, payload string
			var created time.Time
			if err := nrows.Scan(&n.ID, &event, &payload, &created); err != nil {
				continue
			}
			n.Event = &event
			ms := created.UnixMilli()
			n.DateMs = &ms
			var parsed struct {
				Text string `json:"text"`
			}
			if jsonUnmarshal(payload, &parsed) == nil {
				n.Text = parsed.Text
			}
			resp.Notifications = append(resp.Notifications, n)
		}
		nrows.Close()
	}

	// Student payment panel/history (Next student/finance): selected term,
	// else current term; policy evaluation and history fail soft.
	{
		evaluator := finance.NewPolicyEvaluator(s.Pool, s.Settings)
		paymentTermID := selected
		if paymentTermID == nil {
			paymentTermID = evaluator.ResolveCurrentTermID(ctx, me.UniversityID)
		}
		resp.PaymentTermID = paymentTermID
		if paymentTermID != nil {
			if title, ok := termTitles[itoa64(*paymentTermID)]; ok {
				resp.PaymentTermTitle = title
			} else {
				_ = s.Pool.QueryRow(ctx, `select title from academic_terms where id = $1`, *paymentTermID).Scan(&resp.PaymentTermTitle)
			}
			if state, err := evaluator.Evaluate(ctx, me.ID, *paymentTermID, me.UniversityID); err == nil {
				resp.PaymentState = &FinancePaymentState{
					Allowed: state.Allowed, Error: state.Error, PreviousDebt: state.PreviousDebt,
					CurrentFixedTuition: state.CurrentFixedTuition, AdvanceRequired: state.AdvanceRequired,
					AdvancePaid: state.AdvancePaid, FixedPaid: state.FixedPaid,
					RequiredAmount: state.RequiredAmount,
				}
			}
		}
		prows, perr := s.Pool.Query(ctx, `
			select id, "createdAt", amount::float8, status, gateway_status,
			       bank_ref_id, authority, description
			  from payment_transactions where "studentId" = $1
			 order by id desc limit 20`, me.ID)
		if perr == nil {
			for prows.Next() {
				var row FinancePaymentRow
				var created time.Time
				if err := prows.Scan(&row.ID, &created, &row.Amount, &row.Status,
					&row.GatewayStatus, &row.BankRefID, &row.Authority, &row.Description); err == nil {
					row.CreatedAt = created.Format(time.RFC3339)
					resp.PaymentHistory = append(resp.PaymentHistory, row)
				}
			}
			prows.Close()
		}
	}

	// QR for finance-statement verification. For the student document it is
	// official only after FINANCE_STATEMENT approval (Next); admin detail
	// calls buildFinance with no public base URL and therefore gets no QR.
	if resp.Approval != nil {
		resp.QR = s.issueFinanceQR(ctx, userID, me, publicBaseURL)
	}
	return resp, nil
}

func (s *Service) issueFinanceQR(ctx context.Context, userID int64, me *Record, publicBaseURL string) *FinanceQR {
	if s.Signer == nil || publicBaseURL == "" {
		return nil
	}
	ttlMin := 10080.0
	if s.Settings != nil {
		ttlMin = s.Settings.GetNumber(ctx, "FINANCE_STMT_TTL_MINUTES", 10080)
	}
	if !(ttlMin > 0) || ttlMin > 525600 {
		if ttlMin <= 0 {
			return nil
		}
		ttlMin = 525600
	}
	uni := int64(0)
	if me.UniversityID != nil {
		uni = *me.UniversityID
	}
	token, err := s.Signer.Sign(ctx, map[string]any{
		"uid": userID, "sid": me.ID, "sc": me.StudentCode, "uni": uni, "kind": "FINANCE_STMT",
	}, int(ttlMin)*60)
	if err != nil {
		return nil
	}
	url := trimRightSlash(publicBaseURL) + "/verify-finance/" + token
	svg, err := qr.SVG(url, qr.Options{Level: "M", Size: 160, Margin: 4})
	if err != nil {
		return nil
	}
	return &FinanceQR{URL: url, SVG: svg, ExpiresAt: expiresAtISO(int(ttlMin) * 60)}
}

func itoa64(v int64) string {
	if v == 0 {
		return "0"
	}
	neg := v < 0
	if neg {
		v = -v
	}
	buf := [20]byte{}
	i := len(buf)
	for v > 0 {
		i--
		buf[i] = byte('0' + v%10)
		v /= 10
	}
	if neg {
		i--
		buf[i] = '-'
	}
	return string(buf[i:])
}

func trimRightSlash(v string) string {
	for len(v) > 0 && v[len(v)-1] == '/' {
		v = v[:len(v)-1]
	}
	return v
}

func derefInt(p *int) int {
	if p == nil {
		return 1 << 30
	}
	return *p
}

func jsonUnmarshal(raw string, out any) error {
	return json.Unmarshal([]byte(raw), out)
}
