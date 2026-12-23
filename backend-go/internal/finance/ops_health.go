// ═══ Finance ops-health detectors — pure port of lib/finance-reports/ops-health.ts ═══
//
// Suspicious cheque/payment detection + tuition-rule health. Every finding
// carries its explicit Persian criteria. Dates are bucketed by Asia/Tehran
// calendar day. Duplicate detection is per-student (except shared
// ledgerTxnId, which itself violates ledger reference uniqueness).
package finance

import (
	"math"
	"sort"
	"strconv"
	"strings"
	"time"
	_ "time/tzdata"
	"unicode"

	"backend-go/internal/tuition"
)

// OpsValue is a raw DB scalar (numeric columns arrive as text) with the
// Next parseNumber/isPresent semantics preserved.
type OpsValue struct {
	Present bool
	Raw     string
}

func OpsVal(raw *string) OpsValue {
	if raw == nil {
		return OpsValue{}
	}
	return OpsValue{Present: strings.TrimSpace(*raw) != "", Raw: *raw}
}

func OpsValText(s string) OpsValue {
	return OpsValue{Present: strings.TrimSpace(s) != "", Raw: s}
}

// Num is parseNumber: Persian/Arabic digits → Latin, trim, finite number.
func (v OpsValue) Num() *float64 {
	raw := strings.TrimSpace(normalizeOpsDigits(v.Raw))
	if raw == "" || strings.Contains(raw, "_") {
		return nil
	}
	n, err := strconv.ParseFloat(raw, 64)
	if err != nil || math.IsNaN(n) || math.IsInf(n, 0) {
		return nil
	}
	return &n
}

func (v OpsValue) rawOrDash() string {
	if !v.Present && v.Raw == "" {
		return "—"
	}
	return v.Raw
}

func normalizeOpsDigits(s string) string {
	return strings.Map(func(r rune) rune {
		switch {
		case r >= '۰' && r <= '۹':
			return '0' + (r - '۰')
		case r >= '٠' && r <= '٩':
			return '0' + (r - '٠')
		}
		return r
	}, s)
}

// NormalizeOpsReference: Latin digits, strip whitespace/ZWNJ/LRM/RLM and
// -_./\ then lowercase.
func NormalizeOpsReference(s string) string {
	s = normalizeOpsDigits(s)
	var b strings.Builder
	for _, r := range s {
		if unicode.IsSpace(r) || r == '‌' || r == '‎' || r == '‏' ||
			r == '-' || r == '_' || r == '.' || r == '/' || r == '\\' {
			continue
		}
		b.WriteRune(r)
	}
	return strings.ToLower(b.String())
}

func normalizeOpsText(s string) string {
	return strings.ToLower(strings.TrimSpace(normalizeOpsDigits(s)))
}

var tehranLoc, _ = time.LoadLocation("Asia/Tehran")

// CalendarDayTehran returns YYYY-MM-DD in Asia/Tehran, "" for nil.
func CalendarDayTehran(t *time.Time) string {
	if t == nil {
		return ""
	}
	loc := tehranLoc
	if loc == nil {
		loc = time.UTC
	}
	return t.In(loc).Format("2006-01-02")
}

// jsNum formats like JS String(number) for the magnitudes we emit.
func jsNum(v float64) string {
	if v == math.Trunc(v) && math.Abs(v) < 1e21 {
		return strconv.FormatFloat(v, 'f', 0, 64)
	}
	return strconv.FormatFloat(v, 'g', -1, 64)
}

type OpsDetailRow struct {
	Entity     string   `json:"entity"`
	ID         int64    `json:"id"`
	Status     *string  `json:"status"`
	Amount     *float64 `json:"amount"`
	OccurredOn *string  `json:"occurredOn"`
	Reference  *string  `json:"reference"`
	Note       *string  `json:"note"`
}

type OpsFinding struct {
	ID          string         `json:"id"`
	Category    string         `json:"category"`
	Code        string         `json:"code"`
	Severity    string         `json:"severity"`
	Title       string         `json:"title"`
	Criteria    string         `json:"criteria"`
	Subject     *string        `json:"subject"`
	StudentID   *int64         `json:"studentId"`
	StudentCode *string        `json:"studentCode"`
	StudentName *string        `json:"studentName"`
	Amount      *float64       `json:"amount"`
	OccurredOn  *string        `json:"occurredOn"`
	EntityIDs   []int64        `json:"entityIds"`
	Details     []OpsDetailRow `json:"details"`
}

type OpsHealthSummary struct {
	Total      int `json:"total"`
	Cheque     int `json:"cheque"`
	Payment    int `json:"payment"`
	Formula    int `json:"formula"`
	BySeverity struct {
		High   int `json:"high"`
		Medium int `json:"medium"`
		Low    int `json:"low"`
	} `json:"bySeverity"`
	Scanned struct {
		Cheques             int `json:"cheques"`
		PaymentTransactions int `json:"paymentTransactions"`
		LedgerPayments      int `json:"ledgerPayments"`
		TuitionRules        int `json:"tuitionRules"`
		ActiveTuitionRules  int `json:"activeTuitionRules"`
	} `json:"scanned"`
	ScanLimited bool `json:"scanLimited"`
}

type OpsHealthReport struct {
	GeneratedAt string `json:"generatedAt"`
	Scope       struct {
		UniversityID *int64 `json:"universityId"`
		StudentID    *int64 `json:"studentId"`
	} `json:"scope"`
	Summary  OpsHealthSummary `json:"summary"`
	Findings []OpsFinding     `json:"findings"`
}

const opsDefaultMaxFindings = 2000

func opsCap(maxFindings int) int {
	if maxFindings < 1 {
		return opsDefaultMaxFindings
	}
	return maxFindings
}

func pushFinding(list *[]OpsFinding, f OpsFinding, cap int) {
	if len(*list) < cap {
		*list = append(*list, f)
	}
}

func opsStrPtr(s string) *string { return &s }

func detailRow(entity string, id int64, status *string, amount *float64, day string, reference, note *string) OpsDetailRow {
	var occurred *string
	if day != "" {
		occurred = &day
	}
	return OpsDetailRow{Entity: entity, ID: id, Status: status, Amount: amount,
		OccurredOn: occurred, Reference: reference, Note: note}
}

func joinNote(parts ...*string) *string {
	var kept []string
	for _, p := range parts {
		if p != nil && *p != "" {
			kept = append(kept, *p)
		}
	}
	if len(kept) == 0 {
		return nil
	}
	return opsStrPtr(strings.Join(kept, " / "))
}

func sumAmounts(vals []*float64) *float64 {
	var sum float64
	any := false
	for _, v := range vals {
		if v != nil {
			sum += *v
			any = true
		}
	}
	if !any {
		return nil
	}
	return &sum
}

func lastDay(days []string) *string {
	var kept []string
	for _, d := range days {
		if d != "" {
			kept = append(kept, d)
		}
	}
	if len(kept) == 0 {
		return nil
	}
	sort.Strings(kept)
	return &kept[len(kept)-1]
}

// groupOrdered groups preserving first-seen key order (JS Map order).
func groupOrdered[T any](rows []T, keyOf func(T) (string, bool)) [][]T {
	index := map[string]int{}
	var groups [][]T
	for _, r := range rows {
		k, ok := keyOf(r)
		if !ok {
			continue
		}
		if i, seen := index[k]; seen {
			groups[i] = append(groups[i], r)
		} else {
			index[k] = len(groups)
			groups = append(groups, []T{r})
		}
	}
	return groups
}

// ── ۱) چک‌های مشکوک/تکراری (payment_cheques) ──

type OpsChequeRow struct {
	ID          int64
	StudentID   int64
	StudentCode *string
	StudentName *string
	ChequeNo    *string
	BankName    *string
	BranchCode  *string
	Amount      OpsValue
	DueDate     *time.Time
	Status      *string
}

const (
	chequeCriteriaDupRef    = "همان دانشجو + شمارهٔ چک یکسان (پس از تبدیل ارقام فارسی/عربی به لاتین و حذف فاصله/خط‌تیره) در بیش از یک چک غیرباطل‌شده (status ≠ CANCELLED)"
	chequeCriteriaDupAmount = "همان دانشجو + مبلغ یکسان و بزرگ‌تر از صفر + تاریخ سررسید در همان روز تقویمی تهران در بیش از یک چک غیرباطل‌شده، بدون شمارهٔ چک مشترک"
	chequeCriteriaInvalid   = "چک غیرباطل‌شده (status ≠ CANCELLED) با مبلغ تهی، غیرعددی، صفر یا منفی"
)

func chequeDetail(m OpsChequeRow) OpsDetailRow {
	return detailRow("PAYMENT_CHEQUE", m.ID, m.Status, m.Amount.Num(),
		CalendarDayTehran(m.DueDate), m.ChequeNo, joinNote(m.BankName, m.BranchCode))
}

// DetectSuspiciousCheques ports detectSuspiciousCheques (CANCELLED ignored).
func DetectSuspiciousCheques(rows []OpsChequeRow, maxFindings int) []OpsFinding {
	capN := opsCap(maxFindings)
	findings := []OpsFinding{}
	all := append([]OpsChequeRow{}, rows...)
	sort.SliceStable(all, func(i, j int) bool { return all[i].ID < all[j].ID })
	var active []OpsChequeRow
	for _, r := range all {
		st := ""
		if r.Status != nil {
			st = *r.Status
		}
		if normalizeOpsText(st) != "cancelled" {
			active = append(active, r)
		}
	}

	refGroups := groupOrdered(active, func(r OpsChequeRow) (string, bool) {
		ref := ""
		if r.ChequeNo != nil {
			ref = NormalizeOpsReference(*r.ChequeNo)
		}
		if ref == "" {
			return "", false
		}
		return strconv.FormatInt(r.StudentID, 10) + "|" + ref, true
	})
	coveredByRef := map[int64]bool{}
	for _, members := range refGroups {
		if len(members) < 2 {
			continue
		}
		for _, m := range members {
			coveredByRef[m.ID] = true
		}
		first := members[0]
		ref := NormalizeOpsReference(*first.ChequeNo)
		var amounts []*float64
		var days []string
		ids := []int64{}
		details := []OpsDetailRow{}
		for _, m := range members {
			amounts = append(amounts, m.Amount.Num())
			days = append(days, CalendarDayTehran(m.DueDate))
			ids = append(ids, m.ID)
			details = append(details, chequeDetail(m))
		}
		sid := first.StudentID
		pushFinding(&findings, OpsFinding{
			ID:       "CHEQUE:DUPLICATE_CHEQUE_REFERENCE:" + strconv.FormatInt(sid, 10) + ":" + ref,
			Category: "CHEQUE", Code: "DUPLICATE_CHEQUE_REFERENCE", Severity: "high",
			Title: "شمارهٔ چک تکراری برای یک دانشجو", Criteria: chequeCriteriaDupRef,
			Subject: opsStrPtr("شماره چک " + ref), StudentID: &sid,
			StudentCode: first.StudentCode, StudentName: first.StudentName,
			Amount: sumAmounts(amounts), OccurredOn: lastDay(days),
			EntityIDs: ids, Details: details,
		}, capN)
	}

	dueGroups := groupOrdered(active, func(r OpsChequeRow) (string, bool) {
		amount := r.Amount.Num()
		day := CalendarDayTehran(r.DueDate)
		if amount == nil || *amount <= 0 || day == "" {
			return "", false
		}
		return strconv.FormatInt(r.StudentID, 10) + "|" + jsNum(*amount) + "|" + day, true
	})
	for _, members := range dueGroups {
		if len(members) < 2 {
			continue
		}
		allCovered := true
		for _, m := range members {
			if !coveredByRef[m.ID] {
				allCovered = false
			}
		}
		if allCovered {
			continue
		}
		first := members[0]
		amount := *first.Amount.Num()
		day := CalendarDayTehran(first.DueDate)
		var total float64
		ids := []int64{}
		details := []OpsDetailRow{}
		for _, m := range members {
			if n := m.Amount.Num(); n != nil {
				total += *n
			}
			ids = append(ids, m.ID)
			details = append(details, chequeDetail(m))
		}
		sid := first.StudentID
		pushFinding(&findings, OpsFinding{
			ID:       "CHEQUE:DUPLICATE_CHEQUE_AMOUNT_DUE:" + strconv.FormatInt(sid, 10) + ":" + jsNum(amount) + ":" + day,
			Category: "CHEQUE", Code: "DUPLICATE_CHEQUE_AMOUNT_DUE", Severity: "medium",
			Title: "چک‌های هم‌مبلغ با سررسید یکسان برای یک دانشجو", Criteria: chequeCriteriaDupAmount,
			Subject: opsStrPtr("مبلغ " + jsNum(amount) + " ریال — سررسید " + day), StudentID: &sid,
			StudentCode: first.StudentCode, StudentName: first.StudentName,
			Amount: &total, OccurredOn: &day, EntityIDs: ids, Details: details,
		}, capN)
	}

	for _, r := range active {
		amount := r.Amount.Num()
		if amount != nil && *amount > 0 {
			continue
		}
		subject := "چک #" + strconv.FormatInt(r.ID, 10)
		if r.ChequeNo != nil && *r.ChequeNo != "" {
			subject = "شماره چک " + *r.ChequeNo
		}
		sid := r.StudentID
		day := CalendarDayTehran(r.DueDate)
		var occurred *string
		if day != "" {
			occurred = &day
		}
		pushFinding(&findings, OpsFinding{
			ID:       "CHEQUE:INVALID_CHEQUE_AMOUNT:" + strconv.FormatInt(r.ID, 10),
			Category: "CHEQUE", Code: "INVALID_CHEQUE_AMOUNT", Severity: "medium",
			Title: "مبلغ چک نامعتبر است", Criteria: chequeCriteriaInvalid,
			Subject: &subject, StudentID: &sid,
			StudentCode: r.StudentCode, StudentName: r.StudentName,
			OccurredOn: occurred, EntityIDs: []int64{r.ID},
			Details: []OpsDetailRow{detailRow("PAYMENT_CHEQUE", r.ID, r.Status, nil, day,
				r.ChequeNo, opsStrPtr("مبلغ خام: "+r.Amount.rawOrDash()))},
		}, capN)
	}
	return findings
}

// ── ۲) پرداخت‌های مشکوک/تکراری ──

type OpsPaymentTxnRow struct {
	ID           int64
	StudentID    int64
	StudentCode  *string
	StudentName  *string
	Amount       OpsValue
	Status       *string
	Authority    *string
	BankRefID    *string
	GatewayTitle *string
	LedgerTxnID  *int64
	CreatedAt    *time.Time
	VerifiedAt   *time.Time
}

type OpsLedgerPaymentRow struct {
	ID              int64
	StudentID       int64
	StudentCode     *string
	StudentName     *string
	Amount          OpsValue
	TransactionType *string
	Description     *string
	DepositType     *string
	DepositDate     *time.Time
	ReceiptNo       *string
	VoucherNo       *string
	BankName        *string
	CreatedAt       *time.Time
}

const (
	payCriteriaDupBankRef    = "همان دانشجو + همان مرجع بانکی (bankRefId) پس از هنجارسازی، در بیش از یک تراکنش با وضعیت VERIFIED"
	payCriteriaDupSameDay    = "همان دانشجو + همان مبلغ بزرگ‌تر از صفر + همان روز تقویمی تهران (verifiedAt یا createdAt) در بیش از یک تراکنش VERIFIED بدون مرجع بانکی مشترک"
	payCriteriaNoLedger      = "تراکنش با وضعیت VERIFIED که ledgerTxnId ندارد (پرداخت تأییدشده در دفتر مالی ثبت نشده است)"
	payCriteriaSharedLedger  = "ledgerTxnId غیرخالی و مثبت در بیش از یک تراکنش پرداخت (نقض یکتایی مرجع دفتر مالی)"
	payCriteriaInvalidAmount = "تراکنش پرداخت غیرپایان‌یافته (status ∉ FAILED/CANCELLED/EXPIRED) با مبلغ تهی، غیرعددی، صفر یا منفی"
	payCriteriaDupReceipt    = "همان دانشجو + همان شمارهٔ فیش (receiptNo) پس از هنجارسازی در بیش از یک ردیف PAYMENT/POS_PAYMENT دفتر مالی"
	payCriteriaDupLedgerDay  = "همان دانشجو + همان مبلغ بزرگ‌تر از صفر + همان روز تقویمی تهران (depositDate یا createdAt) + همان نوع واریز (depositType) در بیش از یک ردیف PAYMENT/POS_PAYMENT بدون شمارهٔ فیش مشترک"
	payCriteriaInvalidLedger = "ردیف PAYMENT/POS_PAYMENT دفتر مالی با مبلغ تهی، غیرعددی، صفر یا منفی"
)

func txnDay(r OpsPaymentTxnRow) string {
	if r.VerifiedAt != nil {
		return CalendarDayTehran(r.VerifiedAt)
	}
	return CalendarDayTehran(r.CreatedAt)
}

func txnReference(r OpsPaymentTxnRow) *string {
	if r.BankRefID != nil {
		return r.BankRefID
	}
	return r.Authority
}

func txnDetail(m OpsPaymentTxnRow, note *string) OpsDetailRow {
	return detailRow("PAYMENT_TRANSACTION", m.ID, m.Status, m.Amount.Num(), txnDay(m),
		txnReference(m), note)
}

// DetectSuspiciousPaymentTransactions ports the gateway-transaction detector.
func DetectSuspiciousPaymentTransactions(rows []OpsPaymentTxnRow, maxFindings int) []OpsFinding {
	capN := opsCap(maxFindings)
	findings := []OpsFinding{}
	all := append([]OpsPaymentTxnRow{}, rows...)
	sort.SliceStable(all, func(i, j int) bool { return all[i].ID < all[j].ID })
	var verified []OpsPaymentTxnRow
	for _, r := range all {
		st := ""
		if r.Status != nil {
			st = *r.Status
		}
		if normalizeOpsText(st) == "verified" {
			verified = append(verified, r)
		}
	}

	refGroups := groupOrdered(verified, func(r OpsPaymentTxnRow) (string, bool) {
		ref := ""
		if r.BankRefID != nil {
			ref = NormalizeOpsReference(*r.BankRefID)
		}
		if ref == "" {
			return "", false
		}
		return strconv.FormatInt(r.StudentID, 10) + "|" + ref, true
	})
	coveredByRef := map[int64]bool{}
	for _, members := range refGroups {
		if len(members) < 2 {
			continue
		}
		for _, m := range members {
			coveredByRef[m.ID] = true
		}
		first := members[0]
		ref := NormalizeOpsReference(*first.BankRefID)
		var amounts []*float64
		var days []string
		ids := []int64{}
		details := []OpsDetailRow{}
		for _, m := range members {
			amounts = append(amounts, m.Amount.Num())
			days = append(days, txnDay(m))
			ids = append(ids, m.ID)
			details = append(details, txnDetail(m, m.GatewayTitle))
		}
		sid := first.StudentID
		pushFinding(&findings, OpsFinding{
			ID:       "PAYMENT:DUPLICATE_PAYMENT_BANK_REF:" + strconv.FormatInt(sid, 10) + ":" + ref,
			Category: "PAYMENT", Code: "DUPLICATE_PAYMENT_BANK_REF", Severity: "high",
			Title: "مرجع بانکی تکراری در چند تراکنش تأییدشده", Criteria: payCriteriaDupBankRef,
			Subject: opsStrPtr("مرجع بانکی " + ref), StudentID: &sid,
			StudentCode: first.StudentCode, StudentName: first.StudentName,
			Amount: sumAmounts(amounts), OccurredOn: lastDay(days),
			EntityIDs: ids, Details: details,
		}, capN)
	}

	dayGroups := groupOrdered(verified, func(r OpsPaymentTxnRow) (string, bool) {
		amount := r.Amount.Num()
		day := txnDay(r)
		if amount == nil || *amount <= 0 || day == "" {
			return "", false
		}
		return strconv.FormatInt(r.StudentID, 10) + "|" + jsNum(*amount) + "|" + day, true
	})
	for _, members := range dayGroups {
		if len(members) < 2 {
			continue
		}
		allCovered := true
		for _, m := range members {
			if !coveredByRef[m.ID] {
				allCovered = false
			}
		}
		if allCovered {
			continue
		}
		first := members[0]
		amount := *first.Amount.Num()
		day := txnDay(first)
		var total float64
		ids := []int64{}
		details := []OpsDetailRow{}
		for _, m := range members {
			if n := m.Amount.Num(); n != nil {
				total += *n
			}
			ids = append(ids, m.ID)
			details = append(details, txnDetail(m, m.GatewayTitle))
		}
		sid := first.StudentID
		pushFinding(&findings, OpsFinding{
			ID:       "PAYMENT:DUPLICATE_PAYMENT_SAME_DAY:" + strconv.FormatInt(sid, 10) + ":" + jsNum(amount) + ":" + day,
			Category: "PAYMENT", Code: "DUPLICATE_PAYMENT_SAME_DAY", Severity: "medium",
			Title: "چند پرداخت تأییدشده هم‌مبلغ در یک روز", Criteria: payCriteriaDupSameDay,
			Subject: opsStrPtr("مبلغ " + jsNum(amount) + " ریال — روز " + day), StudentID: &sid,
			StudentCode: first.StudentCode, StudentName: first.StudentName,
			Amount: &total, OccurredOn: &day, EntityIDs: ids, Details: details,
		}, capN)
	}

	for _, r := range verified {
		if r.LedgerTxnID != nil && *r.LedgerTxnID > 0 {
			continue
		}
		subject := "تراکنش #" + strconv.FormatInt(r.ID, 10)
		if r.Authority != nil && *r.Authority != "" {
			subject = "شناسه پرداخت " + *r.Authority
		}
		sid := r.StudentID
		day := txnDay(r)
		var occurred *string
		if day != "" {
			occurred = &day
		}
		pushFinding(&findings, OpsFinding{
			ID:       "PAYMENT:VERIFIED_WITHOUT_LEDGER:" + strconv.FormatInt(r.ID, 10),
			Category: "PAYMENT", Code: "VERIFIED_WITHOUT_LEDGER", Severity: "high",
			Title: "پرداخت تأییدشده بدون ثبت در دفتر مالی", Criteria: payCriteriaNoLedger,
			Subject: &subject, StudentID: &sid,
			StudentCode: r.StudentCode, StudentName: r.StudentName,
			Amount: r.Amount.Num(), OccurredOn: occurred, EntityIDs: []int64{r.ID},
			Details: []OpsDetailRow{txnDetail(r, r.GatewayTitle)},
		}, capN)
	}

	ledgerGroups := groupOrdered(all, func(r OpsPaymentTxnRow) (string, bool) {
		if r.LedgerTxnID == nil || *r.LedgerTxnID <= 0 {
			return "", false
		}
		return strconv.FormatInt(*r.LedgerTxnID, 10), true
	})
	for _, members := range ledgerGroups {
		if len(members) < 2 {
			continue
		}
		first := members[0]
		sameStudent := true
		for _, m := range members {
			if m.StudentID != first.StudentID {
				sameStudent = false
			}
		}
		var amounts []*float64
		var days []string
		ids := []int64{}
		details := []OpsDetailRow{}
		for _, m := range members {
			amounts = append(amounts, m.Amount.Num())
			days = append(days, txnDay(m))
			ids = append(ids, m.ID)
			note := "دانشجو " + strconv.FormatInt(m.StudentID, 10)
			if m.GatewayTitle != nil && *m.GatewayTitle != "" {
				note += " — " + *m.GatewayTitle
			}
			details = append(details, txnDetail(m, &note))
		}
		f := OpsFinding{
			ID:       "PAYMENT:SHARED_PAYMENT_LEDGER_TXN:" + strconv.FormatInt(*first.LedgerTxnID, 10),
			Category: "PAYMENT", Code: "SHARED_PAYMENT_LEDGER_TXN", Severity: "high",
			Title: "چند تراکنش پرداخت به یک ردیف دفتر مالی اشاره می‌کنند", Criteria: payCriteriaSharedLedger,
			Subject: opsStrPtr("ledgerTxnId=" + strconv.FormatInt(*first.LedgerTxnID, 10)),
			Amount:  sumAmounts(amounts), OccurredOn: lastDay(days),
			EntityIDs: ids, Details: details,
		}
		if sameStudent {
			sid := first.StudentID
			f.StudentID = &sid
			f.StudentCode = first.StudentCode
			f.StudentName = first.StudentName
		}
		pushFinding(&findings, f, capN)
	}

	for _, r := range all {
		st := ""
		if r.Status != nil {
			st = *r.Status
		}
		switch strings.ToUpper(normalizeOpsText(st)) {
		case "FAILED", "CANCELLED", "EXPIRED":
			continue
		}
		amount := r.Amount.Num()
		if amount != nil && *amount > 0 {
			continue
		}
		subject := "تراکنش #" + strconv.FormatInt(r.ID, 10)
		if r.Authority != nil && *r.Authority != "" {
			subject = "شناسه پرداخت " + *r.Authority
		}
		sid := r.StudentID
		day := CalendarDayTehran(r.CreatedAt)
		var occurred *string
		if day != "" {
			occurred = &day
		}
		pushFinding(&findings, OpsFinding{
			ID:       "PAYMENT:INVALID_PAYMENT_AMOUNT:" + strconv.FormatInt(r.ID, 10),
			Category: "PAYMENT", Code: "INVALID_PAYMENT_AMOUNT", Severity: "medium",
			Title: "مبلغ تراکنش پرداخت نامعتبر است", Criteria: payCriteriaInvalidAmount,
			Subject: &subject, StudentID: &sid,
			StudentCode: r.StudentCode, StudentName: r.StudentName,
			OccurredOn: occurred, EntityIDs: []int64{r.ID},
			Details: []OpsDetailRow{detailRow("PAYMENT_TRANSACTION", r.ID, r.Status, nil, day,
				r.Authority, opsStrPtr("مبلغ خام: "+r.Amount.rawOrDash()))},
		}, capN)
	}
	return findings
}

func ledgerDay(r OpsLedgerPaymentRow) string {
	if r.DepositDate != nil {
		return CalendarDayTehran(r.DepositDate)
	}
	return CalendarDayTehran(r.CreatedAt)
}

// DetectSuspiciousLedgerPayments ports the ledger-payment detector.
func DetectSuspiciousLedgerPayments(rows []OpsLedgerPaymentRow, maxFindings int) []OpsFinding {
	capN := opsCap(maxFindings)
	findings := []OpsFinding{}
	sorted := append([]OpsLedgerPaymentRow{}, rows...)
	sort.SliceStable(sorted, func(i, j int) bool { return sorted[i].ID < sorted[j].ID })
	var all []OpsLedgerPaymentRow
	for _, r := range sorted {
		tt := "PAYMENT"
		if r.TransactionType != nil {
			tt = *r.TransactionType
		}
		up := strings.ToUpper(normalizeOpsText(tt))
		if up == "PAYMENT" || up == "POS_PAYMENT" {
			all = append(all, r)
		}
	}

	receiptGroups := groupOrdered(all, func(r OpsLedgerPaymentRow) (string, bool) {
		ref := ""
		if r.ReceiptNo != nil {
			ref = NormalizeOpsReference(*r.ReceiptNo)
		}
		if ref == "" {
			return "", false
		}
		return strconv.FormatInt(r.StudentID, 10) + "|" + ref, true
	})
	coveredByReceipt := map[int64]bool{}
	for _, members := range receiptGroups {
		if len(members) < 2 {
			continue
		}
		for _, m := range members {
			coveredByReceipt[m.ID] = true
		}
		first := members[0]
		ref := NormalizeOpsReference(*first.ReceiptNo)
		var amounts []*float64
		var days []string
		ids := []int64{}
		details := []OpsDetailRow{}
		for _, m := range members {
			amounts = append(amounts, m.Amount.Num())
			days = append(days, ledgerDay(m))
			ids = append(ids, m.ID)
			note := joinNote(m.DepositType, m.BankName)
			if note == nil {
				note = m.Description
			}
			details = append(details, detailRow("LEDGER_PAYMENT", m.ID, m.TransactionType,
				m.Amount.Num(), ledgerDay(m), m.ReceiptNo, note))
		}
		sid := first.StudentID
		pushFinding(&findings, OpsFinding{
			ID:       "PAYMENT:DUPLICATE_LEDGER_RECEIPT:" + strconv.FormatInt(sid, 10) + ":" + ref,
			Category: "PAYMENT", Code: "DUPLICATE_LEDGER_RECEIPT", Severity: "high",
			Title: "شمارهٔ فیش پرداخت تکراری برای یک دانشجو", Criteria: payCriteriaDupReceipt,
			Subject: opsStrPtr("شماره فیش " + ref), StudentID: &sid,
			StudentCode: first.StudentCode, StudentName: first.StudentName,
			Amount: sumAmounts(amounts), OccurredOn: lastDay(days),
			EntityIDs: ids, Details: details,
		}, capN)
	}

	dayGroups := groupOrdered(all, func(r OpsLedgerPaymentRow) (string, bool) {
		amount := r.Amount.Num()
		day := ledgerDay(r)
		if amount == nil || *amount <= 0 || day == "" {
			return "", false
		}
		dep := ""
		if r.DepositType != nil {
			dep = normalizeOpsText(*r.DepositType)
		}
		return strconv.FormatInt(r.StudentID, 10) + "|" + jsNum(*amount) + "|" + day + "|" + dep, true
	})
	for _, members := range dayGroups {
		if len(members) < 2 {
			continue
		}
		allCovered := true
		for _, m := range members {
			if !coveredByReceipt[m.ID] {
				allCovered = false
			}
		}
		if allCovered {
			continue
		}
		first := members[0]
		amount := *first.Amount.Num()
		day := ledgerDay(first)
		depNorm := ""
		if first.DepositType != nil {
			depNorm = normalizeOpsText(*first.DepositType)
		}
		depLabel := depNorm
		if depLabel == "" {
			depLabel = "نامشخص"
		}
		var total float64
		ids := []int64{}
		details := []OpsDetailRow{}
		for _, m := range members {
			if n := m.Amount.Num(); n != nil {
				total += *n
			}
			ids = append(ids, m.ID)
			ref := m.ReceiptNo
			if ref == nil {
				ref = m.VoucherNo
			}
			details = append(details, detailRow("LEDGER_PAYMENT", m.ID, m.TransactionType,
				m.Amount.Num(), ledgerDay(m), ref, joinNote(m.DepositType, m.Description)))
		}
		sid := first.StudentID
		pushFinding(&findings, OpsFinding{
			ID:       "PAYMENT:DUPLICATE_LEDGER_PAYMENT_SAME_DAY:" + strconv.FormatInt(sid, 10) + ":" + jsNum(amount) + ":" + day + ":" + depNorm,
			Category: "PAYMENT", Code: "DUPLICATE_LEDGER_PAYMENT_SAME_DAY", Severity: "medium",
			Title: "چند ردیف پرداخت هم‌مبلغ در یک روز با یک نوع واریز", Criteria: payCriteriaDupLedgerDay,
			Subject:   opsStrPtr("مبلغ " + jsNum(amount) + " ریال — روز " + day + " — نوع " + depLabel),
			StudentID: &sid, StudentCode: first.StudentCode, StudentName: first.StudentName,
			Amount: &total, OccurredOn: &day, EntityIDs: ids, Details: details,
		}, capN)
	}

	for _, r := range all {
		amount := r.Amount.Num()
		if amount != nil && *amount > 0 {
			continue
		}
		subject := "ردیف #" + strconv.FormatInt(r.ID, 10)
		if r.ReceiptNo != nil && *r.ReceiptNo != "" {
			subject = "شماره فیش " + *r.ReceiptNo
		}
		sid := r.StudentID
		day := ledgerDay(r)
		var occurred *string
		if day != "" {
			occurred = &day
		}
		pushFinding(&findings, OpsFinding{
			ID:       "PAYMENT:INVALID_LEDGER_PAYMENT_AMOUNT:" + strconv.FormatInt(r.ID, 10),
			Category: "PAYMENT", Code: "INVALID_LEDGER_PAYMENT_AMOUNT", Severity: "medium",
			Title: "مبلغ ردیف پرداخت دفتر مالی نامعتبر است", Criteria: payCriteriaInvalidLedger,
			Subject: &subject, StudentID: &sid,
			StudentCode: r.StudentCode, StudentName: r.StudentName,
			OccurredOn: occurred, EntityIDs: []int64{r.ID},
			Details: []OpsDetailRow{detailRow("LEDGER_PAYMENT", r.ID, r.TransactionType, nil, day,
				r.ReceiptNo, opsStrPtr("مبلغ خام: "+r.Amount.rawOrDash()))},
		}, capN)
	}
	return findings
}

// ── ۳) سلامت قواعد شهریه ──

type OpsTuitionRuleRow struct {
	ID               int64
	Code             *string
	Title            *string
	DegreeLevelID    *int64
	MajorID          *int64
	FacultyID        *int64
	TermType         *string
	OfferingType     *string
	EntryYearFrom    *int
	EntryYearTo      *int
	TermFrom         *string
	TermTo           *string
	EntryTermID      *int64
	CurrentTermID    *int64
	ClinicalPhase    *string
	FixedAmount      OpsValue
	PerUnitTheory    OpsValue
	PerUnitPractical OpsValue
	PerUnitGeneral   OpsValue
	MinSummerUnits   OpsValue
	PercentUnderMin  OpsValue
	Priority         OpsValue
	IsActive         *int
	UniversityID     *int64
}

type OpsTuitionContext struct {
	Label         string
	DegreeLevelID *int64
	MajorID       *int64
	FacultyID     *int64
	EntryYear     *int
	TermType      *string
	OfferingType  *string
	ClinicalPhase *string
	EntryTermID   *int64
	CurrentTermID *int64
	TermCode      *string
}

const (
	formulaCriteriaNoActive    = "هیچ ردیف فعالی (isActive = 1 یا تهی) در قواعد شهریه یافت نشد"
	formulaCriteriaYearRange   = "entryYearFrom و entryYearTo هر دو مقدار دارند ولی entryYearFrom > entryYearTo"
	formulaCriteriaTermRange   = "termFrom/termTo باید عدد نیمسال باشند و termFrom ≤ termTo"
	formulaCriteriaInvalidRate = "نرخ ثابت/نظری/عملی/عمومی (یا درصد/حداقل واحد تابستان) غیرعددی یا منفی است"
	formulaCriteriaMissingRate = "هر چهار نرخ fixedAmount/perUnitTheory/perUnitPractical/perUnitGeneral صفر یا خالی‌اند"
	formulaCriteriaSummer      = "تنها یکی از دو پارامتر تابستان (minSummerUnits و percentUnderMin) تعریف شده و جفتش خالی است"
	formulaCriteriaSummerPct   = "percentUnderMin باید عددی بین ۰ تا ۱۰۰ باشد"
	formulaCriteriaSummerUnits = "minSummerUnits باید عدد صحیح نامنفی باشد"
	formulaCriteriaDupCode     = "بیش از یک قاعدهٔ فعال کد یکسان (پس از هنجارسازی) دارند"
	formulaCriteriaIdentical   = "بیش از یک قاعدهٔ فعال همهٔ کلیدهای دامنه (مقطع/رشته/دانشکده/نوع ترم/نوع درس/فاز بالینی/نیمسال ورود و جاری/بازهٔ سال و نیمسال) را یکسان دارند"
	formulaCriteriaOverlap     = "دو قاعدهٔ فعال دامنهٔ ساختاری یکسان دارند، دامنهٔ کاملشان یکسان نیست، و بازهٔ سال ورود و بازهٔ نیمسال آن‌ها همپوشانی دارد"
	formulaCriteriaMissingCtx  = "برای بافت دانشجو (مقطع/رشته/دانشکده/ورودی/…) هیچ قاعدهٔ فعالی مطابق resolver شهریه پیدا نشد"
)

func ruleLabel(r OpsTuitionRuleRow) string {
	code, title := "", ""
	if r.Code != nil {
		code = strings.TrimSpace(*r.Code)
	}
	if r.Title != nil {
		title = strings.TrimSpace(*r.Title)
	}
	if code != "" && title != "" {
		return code + " — " + title
	}
	if code != "" {
		return code
	}
	if title != "" {
		return title
	}
	return "قاعده #" + strconv.FormatInt(r.ID, 10)
}

func ruleDetail(r OpsTuitionRuleRow, note *string) OpsDetailRow {
	if note == nil {
		note = r.Title
	}
	return OpsDetailRow{Entity: "TUITION_RULE", ID: r.ID, Status: opsStrPtr("ACTIVE"),
		Reference: r.Code, Note: note}
}

func idKey(v *int64) string {
	if v == nil {
		return ""
	}
	return strconv.FormatInt(*v, 10)
}

func intKey(v *int) string {
	if v == nil {
		return ""
	}
	return strconv.Itoa(*v)
}

func textKey(v *string) string {
	if v == nil {
		return ""
	}
	return normalizeOpsText(*v)
}

func baseScopeKey(r OpsTuitionRuleRow) string {
	return strings.Join([]string{
		idKey(r.DegreeLevelID), idKey(r.MajorID), idKey(r.FacultyID),
		textKey(r.TermType), textKey(r.OfferingType), textKey(r.ClinicalPhase),
		idKey(r.EntryTermID), idKey(r.CurrentTermID),
	}, "|")
}

func fullScopeKey(r OpsTuitionRuleRow) string {
	return strings.Join([]string{
		baseScopeKey(r), intKey(r.EntryYearFrom), intKey(r.EntryYearTo),
		textKey(r.TermFrom), textKey(r.TermTo),
	}, "|")
}

func yearRangeValid(r OpsTuitionRuleRow) bool {
	return !(r.EntryYearFrom != nil && r.EntryYearTo != nil && *r.EntryYearFrom > *r.EntryYearTo)
}

func termNum(v *string) *float64 {
	if v == nil {
		return nil
	}
	return OpsValText(*v).Num()
}

func termPresent(v *string) bool {
	return v != nil && strings.TrimSpace(*v) != ""
}

func termRangeValid(r OpsTuitionRuleRow) bool {
	if termPresent(r.TermFrom) && termNum(r.TermFrom) == nil {
		return false
	}
	if termPresent(r.TermTo) && termNum(r.TermTo) == nil {
		return false
	}
	from, to := termNum(r.TermFrom), termNum(r.TermTo)
	return !(from != nil && to != nil && *from > *to)
}

func rangesOverlap(aFrom, aTo, bFrom, bTo *float64) bool {
	aLo, aHi, bLo, bHi := math.Inf(-1), math.Inf(1), math.Inf(-1), math.Inf(1)
	if aFrom != nil {
		aLo = *aFrom
	}
	if aTo != nil {
		aHi = *aTo
	}
	if bFrom != nil {
		bLo = *bFrom
	}
	if bTo != nil {
		bHi = *bTo
	}
	return aLo <= bHi && bLo <= aHi
}

func yearPtr(v *int) *float64 {
	if v == nil {
		return nil
	}
	f := float64(*v)
	return &f
}

func ruleCoversTermCode(r OpsTuitionRuleRow, termCode *string) bool {
	if termCode == nil || *termCode == "" {
		return true
	}
	code := OpsValText(*termCode).Num()
	if code == nil {
		return true
	}
	var from, to *float64
	if termPresent(r.TermFrom) {
		from = termNum(r.TermFrom)
	}
	if termPresent(r.TermTo) {
		to = termNum(r.TermTo)
	}
	if from != nil && *code < *from {
		return false
	}
	if to != nil && *code > *to {
		return false
	}
	return true
}

func isActiveOpsRule(r OpsTuitionRuleRow) bool {
	return r.IsActive == nil || *r.IsActive == 1
}

// CheckTuitionFormulaHealth ports checkTuitionFormulaHealth.
func CheckTuitionFormulaHealth(rules []OpsTuitionRuleRow, contexts []OpsTuitionContext, universityID *int64, maxFindings int) []OpsFinding {
	capN := opsCap(maxFindings)
	findings := []OpsFinding{}
	all := append([]OpsTuitionRuleRow{}, rules...)
	sort.SliceStable(all, func(i, j int) bool { return all[i].ID < all[j].ID })
	var active []OpsTuitionRuleRow
	for _, r := range all {
		if isActiveOpsRule(r) {
			active = append(active, r)
		}
	}
	push := func(f OpsFinding) { pushFinding(&findings, f, capN) }

	if len(active) == 0 {
		push(OpsFinding{
			ID: "FORMULA:NO_ACTIVE_RULES", Category: "FORMULA", Code: "NO_ACTIVE_RULES",
			Severity: "high", Title: "هیچ قاعدهٔ شهریهٔ فعالی وجود ندارد",
			Criteria: formulaCriteriaNoActive, EntityIDs: []int64{}, Details: []OpsDetailRow{},
		})
		return findings
	}

	for _, r := range active {
		label := ruleLabel(r)
		if !yearRangeValid(r) {
			note := "entryYearFrom=" + intKey(r.EntryYearFrom) + " > entryYearTo=" + intKey(r.EntryYearTo)
			push(OpsFinding{
				ID:       "FORMULA:INVALID_YEAR_RANGE:" + strconv.FormatInt(r.ID, 10),
				Category: "FORMULA", Code: "INVALID_YEAR_RANGE", Severity: "high",
				Title: "بازهٔ سال ورود قاعده نامعتبر است", Criteria: formulaCriteriaYearRange,
				Subject: &label, EntityIDs: []int64{r.ID},
				Details: []OpsDetailRow{ruleDetail(r, &note)},
			})
		}
		if !termRangeValid(r) {
			from, to := "—", "—"
			if r.TermFrom != nil {
				from = *r.TermFrom
			}
			if r.TermTo != nil {
				to = *r.TermTo
			}
			note := "termFrom=" + from + " — termTo=" + to
			push(OpsFinding{
				ID:       "FORMULA:INVALID_TERM_RANGE:" + strconv.FormatInt(r.ID, 10),
				Category: "FORMULA", Code: "INVALID_TERM_RANGE", Severity: "high",
				Title: "بازهٔ نیمسال قاعده نامعتبر است", Criteria: formulaCriteriaTermRange,
				Subject: &label, EntityIDs: []int64{r.ID},
				Details: []OpsDetailRow{ruleDetail(r, &note)},
			})
		}
		rawRates := []OpsValue{r.FixedAmount, r.PerUnitTheory, r.PerUnitPractical, r.PerUnitGeneral}
		badRate := false
		allZero := true
		for _, raw := range rawRates {
			n := raw.Num()
			if raw.Present && (n == nil || *n < 0) {
				badRate = true
			}
			if n != nil && *n != 0 {
				allZero = false
			}
		}
		if badRate {
			note := "ثابت=" + r.FixedAmount.rawOrDash() + "، نظری=" + r.PerUnitTheory.rawOrDash() +
				"، عملی=" + r.PerUnitPractical.rawOrDash() + "، عمومی=" + r.PerUnitGeneral.rawOrDash()
			push(OpsFinding{
				ID:       "FORMULA:INVALID_RULE_RATE:" + strconv.FormatInt(r.ID, 10),
				Category: "FORMULA", Code: "INVALID_RULE_RATE", Severity: "high",
				Title: "نرخ شهریهٔ قاعده نامعتبر یا منفی است", Criteria: formulaCriteriaInvalidRate,
				Subject: &label, EntityIDs: []int64{r.ID},
				Details: []OpsDetailRow{ruleDetail(r, &note)},
			})
		} else if allZero {
			note := "هر چهار نرخ صفر یا خالی است"
			push(OpsFinding{
				ID:       "FORMULA:MISSING_RULE_RATES:" + strconv.FormatInt(r.ID, 10),
				Category: "FORMULA", Code: "MISSING_RULE_RATES", Severity: "medium",
				Title: "قاعدهٔ فعال هیچ نرخی ندارد", Criteria: formulaCriteriaMissingRate,
				Subject: &label, EntityIDs: []int64{r.ID},
				Details: []OpsDetailRow{ruleDetail(r, &note)},
			})
		}
		hasMin := r.MinSummerUnits.Present
		hasPct := r.PercentUnderMin.Present
		if hasMin != hasPct {
			note := "minSummerUnits=" + r.MinSummerUnits.rawOrDash() + " — percentUnderMin=" + r.PercentUnderMin.rawOrDash()
			push(OpsFinding{
				ID:       "FORMULA:INCOMPLETE_SUMMER_PARAMS:" + strconv.FormatInt(r.ID, 10),
				Category: "FORMULA", Code: "INCOMPLETE_SUMMER_PARAMS", Severity: "medium",
				Title: "پارامترهای تابستان قاعده ناقص است", Criteria: formulaCriteriaSummer,
				Subject: &label, EntityIDs: []int64{r.ID},
				Details: []OpsDetailRow{ruleDetail(r, &note)},
			})
		}
		if hasPct {
			pct := r.PercentUnderMin.Num()
			if pct == nil || *pct < 0 || *pct > 100 {
				note := "percentUnderMin=" + r.PercentUnderMin.rawOrDash()
				push(OpsFinding{
					ID:       "FORMULA:INVALID_SUMMER_PERCENT:" + strconv.FormatInt(r.ID, 10),
					Category: "FORMULA", Code: "INVALID_SUMMER_PERCENT", Severity: "medium",
					Title: "درصد تابستان قاعده نامعتبر است", Criteria: formulaCriteriaSummerPct,
					Subject: &label, EntityIDs: []int64{r.ID},
					Details: []OpsDetailRow{ruleDetail(r, &note)},
				})
			}
		}
		if hasMin {
			minUnits := r.MinSummerUnits.Num()
			if minUnits == nil || *minUnits < 0 || *minUnits != math.Trunc(*minUnits) {
				note := "minSummerUnits=" + r.MinSummerUnits.rawOrDash()
				push(OpsFinding{
					ID:       "FORMULA:INVALID_SUMMER_UNITS:" + strconv.FormatInt(r.ID, 10),
					Category: "FORMULA", Code: "INVALID_SUMMER_UNITS", Severity: "medium",
					Title: "حداقل واحد تابستان قاعده نامعتبر است", Criteria: formulaCriteriaSummerUnits,
					Subject: &label, EntityIDs: []int64{r.ID},
					Details: []OpsDetailRow{ruleDetail(r, &note)},
				})
			}
		}
	}

	codeGroups := groupOrdered(active, func(r OpsTuitionRuleRow) (string, bool) {
		code := textKey(r.Code)
		return code, code != ""
	})
	for _, members := range codeGroups {
		if len(members) < 2 {
			continue
		}
		code := textKey(members[0].Code)
		ids := []int64{}
		details := []OpsDetailRow{}
		for _, m := range members {
			ids = append(ids, m.ID)
			details = append(details, ruleDetail(m, nil))
		}
		push(OpsFinding{
			ID:       "FORMULA:DUPLICATE_RULE_CODE:" + code,
			Category: "FORMULA", Code: "DUPLICATE_RULE_CODE", Severity: "medium",
			Title: "کد قاعدهٔ شهریه تکراری است", Criteria: formulaCriteriaDupCode,
			Subject: &code, EntityIDs: ids, Details: details,
		})
	}

	scopeGroups := groupOrdered(active, func(r OpsTuitionRuleRow) (string, bool) {
		return fullScopeKey(r), true
	})
	for _, members := range scopeGroups {
		if len(members) < 2 {
			continue
		}
		labels := []string{}
		ids := []int64{}
		details := []OpsDetailRow{}
		for _, m := range members {
			labels = append(labels, ruleLabel(m))
			ids = append(ids, m.ID)
			note := "priority=" + m.Priority.rawOrDash()
			details = append(details, ruleDetail(m, &note))
		}
		subject := strings.Join(labels, " ↔ ")
		push(OpsFinding{
			ID:       "FORMULA:IDENTICAL_RULE_SCOPE:" + fullScopeKey(members[0]),
			Category: "FORMULA", Code: "IDENTICAL_RULE_SCOPE", Severity: "medium",
			Title: "چند قاعدهٔ فعال دامنهٔ کاملاً یکسان دارند", Criteria: formulaCriteriaIdentical,
			Subject: &subject, EntityIDs: ids, Details: details,
		})
	}

	baseGroups := groupOrdered(active, func(r OpsTuitionRuleRow) (string, bool) {
		return baseScopeKey(r), true
	})
	pairChecks := 0
outer:
	for _, members := range baseGroups {
		if len(members) < 2 {
			continue
		}
		for i := 0; i < len(members); i++ {
			for j := i + 1; j < len(members); j++ {
				if pairChecks >= 10000 {
					break outer
				}
				pairChecks++
				a, b := members[i], members[j]
				if fullScopeKey(a) == fullScopeKey(b) {
					continue
				}
				if !yearRangeValid(a) || !yearRangeValid(b) || !termRangeValid(a) || !termRangeValid(b) {
					continue
				}
				if !rangesOverlap(yearPtr(a.EntryYearFrom), yearPtr(a.EntryYearTo),
					yearPtr(b.EntryYearFrom), yearPtr(b.EntryYearTo)) {
					continue
				}
				var aFrom, aTo, bFrom, bTo *float64
				if termPresent(a.TermFrom) {
					aFrom = termNum(a.TermFrom)
				}
				if termPresent(a.TermTo) {
					aTo = termNum(a.TermTo)
				}
				if termPresent(b.TermFrom) {
					bFrom = termNum(b.TermFrom)
				}
				if termPresent(b.TermTo) {
					bTo = termNum(b.TermTo)
				}
				if !rangesOverlap(aFrom, aTo, bFrom, bTo) {
					continue
				}
				lo, hi := a.ID, b.ID
				if hi < lo {
					lo, hi = hi, lo
				}
				subject := ruleLabel(a) + " ↔ " + ruleLabel(b)
				push(OpsFinding{
					ID:       "FORMULA:OVERLAPPING_RULE_RANGE:" + strconv.FormatInt(lo, 10) + ":" + strconv.FormatInt(hi, 10),
					Category: "FORMULA", Code: "OVERLAPPING_RULE_RANGE", Severity: "medium",
					Title: "همپوشانی بازهٔ دو قاعدهٔ فعال", Criteria: formulaCriteriaOverlap,
					Subject: &subject, EntityIDs: []int64{lo, hi},
					Details: []OpsDetailRow{ruleDetail(a, nil), ruleDetail(b, nil)},
				})
			}
		}
	}

	for i, ctx := range contexts {
		label := strings.TrimSpace(ctx.Label)
		if label == "" {
			label = "بافت #" + strconv.Itoa(i+1)
		}
		var canonical []tuition.RuleLike
		for _, r := range active {
			if !ruleCoversTermCode(r, ctx.TermCode) {
				continue
			}
			var priority *int
			if p := r.Priority.Num(); p != nil {
				pi := int(*p)
				priority = &pi
			}
			canonical = append(canonical, tuition.RuleLike{
				ID: r.ID, DegreeLevelID: r.DegreeLevelID, MajorID: r.MajorID,
				FacultyID: r.FacultyID, TermType: r.TermType, OfferingType: r.OfferingType,
				ClinicalPhase: r.ClinicalPhase, EntryYearFrom: r.EntryYearFrom,
				EntryYearTo: r.EntryYearTo, EntryTermID: r.EntryTermID,
				CurrentTermID: r.CurrentTermID, Priority: priority,
				IsActive: r.IsActive, UniversityID: r.UniversityID,
			})
		}
		ruleCtx := tuition.Context{
			DegreeLevelID: ctx.DegreeLevelID, MajorID: ctx.MajorID, FacultyID: ctx.FacultyID,
			EntryYear: ctx.EntryYear, TermType: ctx.TermType, OfferingType: ctx.OfferingType,
			ClinicalPhase: ctx.ClinicalPhase, EntryTermID: ctx.EntryTermID,
			CurrentTermID: ctx.CurrentTermID, UniversityID: universityID,
		}
		if tuition.Resolve(canonical, ruleCtx) != nil {
			continue
		}
		push(OpsFinding{
			ID:       "FORMULA:MISSING_RULE_FOR_CONTEXT:" + strconv.Itoa(i) + ":" + label,
			Category: "FORMULA", Code: "MISSING_RULE_FOR_CONTEXT", Severity: "high",
			Title: "قاعدهٔ شهریه‌ای برای این بافت دانشجو یافت نشد", Criteria: formulaCriteriaMissingCtx,
			Subject: &label, EntityIDs: []int64{}, Details: []OpsDetailRow{},
		})
	}
	return findings
}

// ── ۴) گزارش یکپارچه + CSV ──

type OpsHealthInput struct {
	UniversityID        *int64
	StudentID           *int64
	Cheques             []OpsChequeRow // nil = section not scanned
	PaymentTransactions []OpsPaymentTxnRow
	LedgerPayments      []OpsLedgerPaymentRow
	TuitionRules        []OpsTuitionRuleRow
	Contexts            []OpsTuitionContext
	ScanLimited         bool
	GeneratedAt         string
	MaxFindings         int
}

func sortOpsFindings(findings []OpsFinding) {
	sevRank := map[string]int{"high": 0, "medium": 1, "low": 2}
	catRank := map[string]int{"CHEQUE": 0, "PAYMENT": 1, "FORMULA": 2}
	sort.SliceStable(findings, func(i, j int) bool {
		a, b := findings[i], findings[j]
		if sevRank[a.Severity] != sevRank[b.Severity] {
			return sevRank[a.Severity] < sevRank[b.Severity]
		}
		if catRank[a.Category] != catRank[b.Category] {
			return catRank[a.Category] < catRank[b.Category]
		}
		sa, sb := int64(math.MaxInt64), int64(math.MaxInt64)
		if a.StudentID != nil {
			sa = *a.StudentID
		}
		if b.StudentID != nil {
			sb = *b.StudentID
		}
		if sa != sb {
			return sa < sb
		}
		return a.ID < b.ID
	})
}

// BuildOpsHealthReport ports buildOpsHealthReport.
func BuildOpsHealthReport(input OpsHealthInput) OpsHealthReport {
	maxFindings := input.MaxFindings
	findings := []OpsFinding{}
	if input.Cheques != nil {
		findings = append(findings, DetectSuspiciousCheques(input.Cheques, maxFindings)...)
	}
	if input.PaymentTransactions != nil || input.LedgerPayments != nil {
		findings = append(findings, DetectSuspiciousPaymentTransactions(input.PaymentTransactions, maxFindings)...)
		findings = append(findings, DetectSuspiciousLedgerPayments(input.LedgerPayments, maxFindings)...)
	}
	if input.TuitionRules != nil {
		findings = append(findings, CheckTuitionFormulaHealth(input.TuitionRules, input.Contexts, input.UniversityID, maxFindings)...)
	}
	if input.StudentID != nil {
		filtered := []OpsFinding{}
		for _, f := range findings {
			if f.Category == "FORMULA" || (f.StudentID != nil && *f.StudentID == *input.StudentID) {
				filtered = append(filtered, f)
			}
		}
		findings = filtered
	}
	sortOpsFindings(findings)

	report := OpsHealthReport{GeneratedAt: input.GeneratedAt, Findings: findings}
	if report.GeneratedAt == "" {
		report.GeneratedAt = time.Now().UTC().Format("2006-01-02T15:04:05.000Z")
	}
	report.Scope.UniversityID = input.UniversityID
	report.Scope.StudentID = input.StudentID
	s := &report.Summary
	s.Total = len(findings)
	for _, f := range findings {
		switch f.Category {
		case "CHEQUE":
			s.Cheque++
		case "PAYMENT":
			s.Payment++
		case "FORMULA":
			s.Formula++
		}
		switch f.Severity {
		case "high":
			s.BySeverity.High++
		case "medium":
			s.BySeverity.Medium++
		case "low":
			s.BySeverity.Low++
		}
	}
	if input.Cheques != nil {
		s.Scanned.Cheques = len(input.Cheques)
	}
	if input.PaymentTransactions != nil {
		s.Scanned.PaymentTransactions = len(input.PaymentTransactions)
	}
	if input.LedgerPayments != nil {
		s.Scanned.LedgerPayments = len(input.LedgerPayments)
	}
	if input.TuitionRules != nil {
		s.Scanned.TuitionRules = len(input.TuitionRules)
		for _, r := range input.TuitionRules {
			if isActiveOpsRule(r) {
				s.Scanned.ActiveTuitionRules++
			}
		}
	}
	s.ScanLimited = input.ScanLimited
	return report
}

var opsCategoryFA = map[string]string{"CHEQUE": "چک", "PAYMENT": "پرداخت", "FORMULA": "قاعدهٔ شهریه"}
var opsSeverityFA = map[string]string{"high": "زیاد", "medium": "متوسط", "low": "کم"}
var opsEntityFA = map[string]string{
	"PAYMENT_CHEQUE": "چک", "PAYMENT_TRANSACTION": "تراکنش پرداخت",
	"LEDGER_PAYMENT": "ردیف پرداخت دفتر کل", "TUITION_RULE": "قاعدهٔ شهریه",
}

func opsCSVCell(v string) string {
	clean := strings.TrimSpace(strings.NewReplacer("\r", " ", "\n", " ").Replace(v))
	// OWASP formula-injection guard (csv-injection.ts), then quote.
	trimmed := strings.TrimLeft(clean, " \t")
	if trimmed != "" && strings.ContainsRune("=+-@|\t\r", rune(trimmed[0])) {
		clean = "'" + clean
	}
	return `"` + strings.ReplaceAll(clean, `"`, `""`) + `"`
}

func opsDetailLine(d OpsDetailRow) string {
	bits := []string{opsEntityFA[d.Entity] + "#" + strconv.FormatInt(d.ID, 10)}
	if d.Status != nil && *d.Status != "" {
		bits = append(bits, "وضعیت="+*d.Status)
	}
	if d.Amount != nil {
		bits = append(bits, "مبلغ="+jsNum(*d.Amount))
	}
	if d.OccurredOn != nil && *d.OccurredOn != "" {
		bits = append(bits, "تاریخ="+*d.OccurredOn)
	}
	if d.Reference != nil && *d.Reference != "" {
		bits = append(bits, "مرجع="+*d.Reference)
	}
	if d.Note != nil && *d.Note != "" {
		bits = append(bits, *d.Note)
	}
	return strings.Join(bits, " | ")
}

// BuildOpsHealthCSV ports buildOpsHealthCsv (no BOM; route adds it).
func BuildOpsHealthCSV(report OpsHealthReport) string {
	headers := []string{"دسته", "شدت", "کد یافته", "عنوان", "معیار تشخیص", "موضوع",
		"شناسه دانشجو", "شماره دانشجویی", "نام دانشجو", "مبلغ (ریال)", "تاریخ",
		"شناسه‌های ردیف", "جزئیات"}
	cells := make([]string, len(headers))
	for i, h := range headers {
		cells[i] = opsCSVCell(h)
	}
	lines := []string{strings.Join(cells, ",")}
	for _, f := range report.Findings {
		subject, studentID, studentCode, studentName, amount, occurred := "", "", "", "", "", ""
		if f.Subject != nil {
			subject = *f.Subject
		}
		if f.StudentID != nil {
			studentID = strconv.FormatInt(*f.StudentID, 10)
		}
		if f.StudentCode != nil {
			studentCode = *f.StudentCode
		}
		if f.StudentName != nil {
			studentName = *f.StudentName
		}
		if f.Amount != nil {
			amount = jsNum(*f.Amount)
		}
		if f.OccurredOn != nil {
			occurred = *f.OccurredOn
		}
		ids := make([]string, len(f.EntityIDs))
		for i, id := range f.EntityIDs {
			ids[i] = strconv.FormatInt(id, 10)
		}
		details := make([]string, len(f.Details))
		for i, d := range f.Details {
			details[i] = opsDetailLine(d)
		}
		row := []string{
			opsCategoryFA[f.Category], opsSeverityFA[f.Severity], f.Code, f.Title,
			f.Criteria, subject, studentID, studentCode, studentName, amount,
			occurred, strings.Join(ids, " | "), strings.Join(details, " ; "),
		}
		for i := range row {
			row[i] = opsCSVCell(row[i])
		}
		lines = append(lines, strings.Join(row, ","))
	}
	return strings.Join(lines, "\r\n")
}
