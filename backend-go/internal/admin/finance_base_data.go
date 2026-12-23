// ═══ Finance base data — port of lib/finance-base + api/admin/finance/base-data
// (migrations 0138 + course_modes 0150). Declarative entity registry drives
// validation and generic CRUD; table/column names come only from this
// whitelist, never from the client.
package admin

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"regexp"
	"strconv"
	"strings"
	"time"

	"backend-go/internal/money"
	"backend-go/internal/session"
)

type baseField struct {
	Name      string
	Label     string
	Kind      string // text|textarea|money|number|date|select|ref|term|termCode
	Required  bool
	Options   []string
	Ref       string
	MaxLength int
}

type baseEntity struct {
	Key       string
	Table     string
	OrderBy   string
	Fields    []baseField
	BlockedBy []struct{ Table, Column, Label string }
}

var (
	baseDirections     = []string{"EXPENSE", "REVENUE"}
	baseContractStatus = []string{"DRAFT", "ACTIVE", "SETTLED", "TERMINATED"}
	baseLegalStatus    = []string{"OPEN", "IN_PROGRESS", "CLOSED", "SUSPENDED"}
	baseVatSource      = []string{"INVOICE", "CONTRACT", "EXPENSE"}
	baseMoveDirection  = []string{"IN", "OUT"}
)

var baseEntities = []baseEntity{
	{Key: "budgets", Table: "financial_budgets", OrderBy: "id", Fields: []baseField{
		{Name: "termCode", Label: "نیمسال", Kind: "termCode"},
		{Name: "category", Label: "گروه بودجه", Kind: "text", Required: true, MaxLength: 80},
		{Name: "lineItem", Label: "عنوان قلم", Kind: "text", Required: true, MaxLength: 160},
		{Name: "direction", Label: "جهت", Kind: "select", Required: true, Options: baseDirections},
		{Name: "amount", Label: "مبلغ مصوب (ریال)", Kind: "money", Required: true},
		{Name: "description", Label: "توضیح", Kind: "textarea", MaxLength: 2000},
	}},
	{Key: "contractors", Table: "financial_contractors", OrderBy: "id", Fields: []baseField{
		{Name: "name", Label: "نام", Kind: "text", Required: true, MaxLength: 160},
		{Name: "identifier", Label: "شناسهٔ ملی / اقتصادی", Kind: "text", MaxLength: 40},
		{Name: "category", Label: "نوع", Kind: "text", MaxLength: 60},
		{Name: "phone", Label: "تلفن", Kind: "text", MaxLength: 40},
		{Name: "email", Label: "ایمیل", Kind: "text", MaxLength: 120},
		{Name: "address", Label: "نشانی", Kind: "textarea", MaxLength: 1000},
		{Name: "notes", Label: "یادداشت", Kind: "textarea", MaxLength: 2000},
	}, BlockedBy: []struct{ Table, Column, Label string }{
		{"financial_contracts", "contractorId", "قرارداد"},
	}},
	{Key: "contracts", Table: "financial_contracts", OrderBy: "id", Fields: []baseField{
		{Name: "contractorId", Label: "پیمانکار", Kind: "ref", Ref: "contractors", Required: true},
		{Name: "contractNo", Label: "شمارهٔ قرارداد", Kind: "text", MaxLength: 60},
		{Name: "subject", Label: "موضوع", Kind: "text", MaxLength: 240},
		{Name: "termId", Label: "نیمسال", Kind: "term"},
		{Name: "signedAt", Label: "تاریخ انعقاد", Kind: "date"},
		{Name: "amount", Label: "مبلغ قرارداد (ریال)", Kind: "money", Required: true},
		{Name: "paidAmount", Label: "پرداخت‌شده (ریال)", Kind: "money"},
		{Name: "status", Label: "وضعیت", Kind: "select", Required: true, Options: baseContractStatus},
		{Name: "notes", Label: "یادداشت", Kind: "textarea", MaxLength: 2000},
	}, BlockedBy: []struct{ Table, Column, Label string }{
		{"financial_contract_invoices", "contractId", "صورت‌حساب"},
	}},
	{Key: "contract-invoices", Table: "financial_contract_invoices", OrderBy: "id", Fields: []baseField{
		{Name: "contractId", Label: "قرارداد", Kind: "ref", Ref: "contracts", Required: true},
		{Name: "invoiceNo", Label: "شمارهٔ صورت‌حساب", Kind: "text", MaxLength: 60},
		{Name: "invoiceDate", Label: "تاریخ", Kind: "date"},
		{Name: "description", Label: "شرح", Kind: "textarea", MaxLength: 2000},
		{Name: "grossAmount", Label: "مبلغ بدون مالیات (ریال)", Kind: "money", Required: true},
		{Name: "vatAmount", Label: "مالیات ارزش افزوده (ریال)", Kind: "money"},
		{Name: "paidAmount", Label: "پرداخت‌شده (ریال)", Kind: "money"},
	}},
	{Key: "expenses", Table: "financial_expenses", OrderBy: "id", Fields: []baseField{
		{Name: "category", Label: "گروه هزینه", Kind: "text", Required: true, MaxLength: 80},
		{Name: "title", Label: "شرح هزینه", Kind: "text", Required: true, MaxLength: 240},
		{Name: "termId", Label: "نیمسال", Kind: "term"},
		{Name: "expenseDate", Label: "تاریخ", Kind: "date"},
		{Name: "documentNo", Label: "شمارهٔ سند/فاکتور", Kind: "text", MaxLength: 60},
		{Name: "netAmount", Label: "مبلغ بدون مالیات (ریال)", Kind: "money", Required: true},
		{Name: "vatAmount", Label: "مالیات ارزش افزوده (ریال)", Kind: "money"},
		{Name: "paidAmount", Label: "پرداخت‌شده (ریال)", Kind: "money"},
		{Name: "description", Label: "توضیح", Kind: "textarea", MaxLength: 2000},
	}},
	{Key: "vat", Table: "financial_vat_entries", OrderBy: "id", Fields: []baseField{
		{Name: "source", Label: "منبع سند", Kind: "select", Required: true, Options: baseVatSource},
		{Name: "documentNo", Label: "شمارهٔ سند", Kind: "text", MaxLength: 60},
		{Name: "entryDate", Label: "تاریخ", Kind: "date"},
		{Name: "termId", Label: "نیمسال", Kind: "term"},
		{Name: "netAmount", Label: "مبلغ مشمول (ریال)", Kind: "money", Required: true},
		{Name: "rate", Label: "نرخ (درصد)", Kind: "number"},
		{Name: "vatAmount", Label: "مبلغ مالیات (ریال)", Kind: "money"},
	}},
	{Key: "inventory-items", Table: "inventory_items", OrderBy: "id", Fields: []baseField{
		{Name: "code", Label: "کد کالا", Kind: "text", MaxLength: 40},
		{Name: "name", Label: "نام کالا", Kind: "text", Required: true, MaxLength: 160},
		{Name: "category", Label: "گروه", Kind: "text", MaxLength: 80},
		{Name: "unitName", Label: "واحد شمارش", Kind: "text", MaxLength: 30},
		{Name: "unitPrice", Label: "بهای واحد (ریال)", Kind: "money"},
		{Name: "notes", Label: "یادداشت", Kind: "textarea", MaxLength: 2000},
	}, BlockedBy: []struct{ Table, Column, Label string }{
		{"inventory_movements", "itemId", "گردش کالا"},
	}},
	{Key: "inventory-movements", Table: "inventory_movements", OrderBy: "id", Fields: []baseField{
		{Name: "itemId", Label: "کالا", Kind: "ref", Ref: "inventory-items", Required: true},
		{Name: "direction", Label: "جهت", Kind: "select", Required: true, Options: baseMoveDirection},
		{Name: "quantity", Label: "مقدار", Kind: "number", Required: true},
		{Name: "unitPrice", Label: "بهای واحد (ریال)", Kind: "money"},
		{Name: "movementDate", Label: "تاریخ", Kind: "date"},
		{Name: "documentNo", Label: "شمارهٔ سند", Kind: "text", MaxLength: 60},
		{Name: "description", Label: "توضیح", Kind: "textarea", MaxLength: 2000},
	}},
	{Key: "course-modes", Table: "course_modes", OrderBy: "code", Fields: []baseField{
		{Name: "code", Label: "کد دوره", Kind: "text", Required: true, MaxLength: 20},
		{Name: "title", Label: "عنوان دوره", Kind: "text", Required: true, MaxLength: 60},
		{Name: "appliesTuition", Label: "شهریهپرداز", Kind: "select", Required: true, Options: []string{"1", "0"}},
		{Name: "note", Label: "یادداشت", Kind: "textarea", MaxLength: 400},
	}},
	{Key: "legal-cases", Table: "legal_cases", OrderBy: "id", Fields: []baseField{
		{Name: "caseNo", Label: "شمارهٔ پرونده", Kind: "text", MaxLength: 60},
		{Name: "subject", Label: "موضوع", Kind: "text", Required: true, MaxLength: 240},
		{Name: "caseType", Label: "نوع پرونده", Kind: "text", MaxLength: 60},
		{Name: "partyName", Label: "طرف پرونده", Kind: "text", MaxLength: 160},
		{Name: "status", Label: "وضعیت", Kind: "select", Required: true, Options: baseLegalStatus},
		{Name: "amount", Label: "مبلغ مورد دعوا (ریال)", Kind: "money"},
		{Name: "openedAt", Label: "تاریخ گشایش", Kind: "date"},
		{Name: "closedAt", Label: "تاریخ اختتام", Kind: "date"},
		{Name: "description", Label: "توضیح", Kind: "textarea", MaxLength: 2000},
	}},
}

func baseEntityByKey(key string) *baseEntity {
	for i := range baseEntities {
		if baseEntities[i].Key == key {
			return &baseEntities[i]
		}
	}
	return nil
}

func baseEntityKeys() []string {
	keys := make([]string, 0, len(baseEntities))
	for _, e := range baseEntities {
		keys = append(keys, e.Key)
	}
	return keys
}

// ── validation (port of finance-base/validate.ts) ──

var (
	baseDateRe     = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)
	baseTermCodeRe = regexp.MustCompile(`^\d{4,6}$`)
)

// rawScalar decodes one JSON value into nil | string | float64 | bool.
func rawScalar(raw json.RawMessage) any {
	if len(raw) == 0 || string(raw) == "null" {
		return nil
	}
	var s string
	if err := json.Unmarshal(raw, &s); err == nil {
		return s
	}
	var n float64
	if err := json.Unmarshal(raw, &n); err == nil {
		return n
	}
	var b bool
	if err := json.Unmarshal(raw, &b); err == nil {
		return b
	}
	return string(raw)
}

func jsString(v any) string {
	switch t := v.(type) {
	case nil:
		return "null"
	case string:
		return t
	case float64:
		return strconv.FormatFloat(t, 'f', -1, 64)
	case bool:
		if t {
			return "true"
		}
		return "false"
	}
	return fmt.Sprint(v)
}

// validateBaseField returns (value, errorMessage). Value is nil|string|int64|float64.
func validateBaseField(f baseField, raw any) (any, string) {
	blank := raw == nil || (func() bool {
		s, ok := raw.(string)
		return ok && strings.TrimSpace(s) == ""
	})()
	if blank {
		if f.Required {
			return nil, fmt.Sprintf("«%s» الزامی است.", f.Label)
		}
		if f.Kind == "money" || f.Kind == "number" {
			return int64(0), ""
		}
		return nil, ""
	}
	switch f.Kind {
	case "text", "textarea":
		s := strings.TrimSpace(jsString(raw))
		if f.MaxLength > 0 && runeLen(s) > f.MaxLength {
			return nil, fmt.Sprintf("«%s» بیش از %d نویسه است.", f.Label, f.MaxLength)
		}
		return s, ""
	case "money":
		// safeRials: number must be a safe integer in range; string digits only.
		switch t := raw.(type) {
		case float64:
			if t != math.Trunc(t) || t < 0 || t > money.MaxRials {
				return nil, fmt.Sprintf("«%s» باید عدد صحیح ریال (بدون اعشار) باشد.", f.Label)
			}
			return int64(t), ""
		case string:
			n := money.SafeRials(strings.TrimSpace(t))
			if n == nil {
				return nil, fmt.Sprintf("«%s» باید عدد صحیح ریال (بدون اعشار) باشد.", f.Label)
			}
			return *n, ""
		default:
			return nil, fmt.Sprintf("«%s» باید عدد صحیح ریال (بدون اعشار) باشد.", f.Label)
		}
	case "number":
		s := strings.NewReplacer(",", "", "٬", "", " ", "", "\t", "").Replace(jsString(raw))
		n, err := strconv.ParseFloat(s, 64)
		if err != nil || math.IsNaN(n) || math.IsInf(n, 0) {
			return nil, fmt.Sprintf("«%s» عدد معتبر نیست.", f.Label)
		}
		if n < 0 {
			return nil, fmt.Sprintf("«%s» نمی‌تواند منفی باشد.", f.Label)
		}
		return n, ""
	case "date":
		s := strings.TrimSpace(jsString(raw))
		if !baseDateRe.MatchString(s) {
			return nil, fmt.Sprintf("«%s» باید تاریخِ YYYY-MM-DD باشد.", f.Label)
		}
		// Next only checks JS Date parseability (Feb 31 rolls over there);
		// Go is stricter and rejects impossible dates instead of storing a
		// rolled-over one. Deliberate, reported deviation.
		if _, err := time.Parse("2006-01-02", s); err != nil {
			return nil, fmt.Sprintf("«%s» تاریخِ معتبری نیست.", f.Label)
		}
		return s, ""
	case "select":
		s := strings.TrimSpace(jsString(raw))
		for _, o := range f.Options {
			if o == s {
				return s, ""
			}
		}
		return nil, fmt.Sprintf("مقدارِ «%s» مجاز نیست.", f.Label)
	case "ref", "term":
		n, err := strconv.ParseFloat(strings.TrimSpace(jsString(raw)), 64)
		if err != nil || n != math.Trunc(n) || n <= 0 || n > 9007199254740991 {
			if f.Kind == "ref" {
				return nil, fmt.Sprintf("«%s» انتخاب نشده است.", f.Label)
			}
			return nil, fmt.Sprintf("«%s» معتبر نیست.", f.Label)
		}
		return int64(n), ""
	case "termCode":
		s := strings.TrimSpace(jsString(raw))
		if !baseTermCodeRe.MatchString(s) {
			return nil, fmt.Sprintf("«%s» باید کدِ نیمسال (۴ تا ۶ رقم) باشد.", f.Label)
		}
		return s, ""
	default:
		return nil, fmt.Sprintf("نوعِ فیلدِ «%s» پشتیبانی نمی‌شود.", f.Label)
	}
}

// validateBaseRow ports validateRow: whitelist fields only; partial validates
// only present keys.
func validateBaseRow(spec *baseEntity, raw map[string]json.RawMessage, partial bool) (map[string]any, []string) {
	values := map[string]any{}
	var errs []string
	for _, f := range spec.Fields {
		rawVal, present := raw[f.Name]
		if partial && !present {
			continue
		}
		v, errMsg := validateBaseField(f, rawScalar(rawVal))
		if errMsg != "" {
			errs = append(errs, errMsg)
		} else {
			values[f.Name] = v
		}
	}
	if len(errs) > 0 {
		return nil, errs
	}
	if partial && len(values) == 0 {
		return nil, []string{"هیچ تغییری ارسال نشده است."}
	}
	return values, nil
}

// ── API ──

type BaseDataRef struct {
	Value int64  `json:"value"`
	Label string `json:"label"`
}

type BaseDataTerm struct {
	Value string `json:"value"`
	Label string `json:"label"`
}

type BaseDataList struct {
	Rows     []json.RawMessage        `json:"rows"`
	Total    int64                    `json:"total"`
	Page     int                      `json:"page"`
	PageSize int                      `json:"pageSize"`
	Refs     map[string][]BaseDataRef `json:"refs"`
	Terms    []BaseDataTerm           `json:"terms"`
}

const basePageSize = 50

// universityEq fail-closed: no real university → no rows (Next universityEq).
func (s *Service) baseUni(ctx context.Context, user *session.User, cookie string) *int64 {
	return s.UniversityID(ctx, user, cookie)
}

func (s *Service) ListBaseData(ctx context.Context, user *session.User, cookie, key string, page int) (*BaseDataList, error) {
	spec := baseEntityByKey(key)
	if spec == nil {
		return nil, &BaseDataError{Status: 400, Code: "unknown_entity", Allowed: baseEntityKeys()}
	}
	if page < 1 {
		page = 1
	}
	uni := s.baseUni(ctx, user, cookie)
	out := &BaseDataList{
		Rows: []json.RawMessage{}, Page: page, PageSize: basePageSize,
		Refs: map[string][]BaseDataRef{}, Terms: []BaseDataTerm{},
	}
	where := "1=0"
	var args []any
	if uni != nil {
		where = `"universityId" = $1`
		args = append(args, *uni)
	}
	_ = s.DB.Pool.QueryRow(ctx,
		fmt.Sprintf(`select count(*)::bigint from %s where %s`, spec.Table, where), args...).Scan(&out.Total)

	orderCol := "id"
	if spec.OrderBy != "" {
		orderCol = `"` + spec.OrderBy + `"`
	}
	rows, err := s.DB.Pool.Query(ctx, fmt.Sprintf(
		`select to_jsonb(t) from (select * from %s where %s order by %s desc limit %d offset %d) t`,
		spec.Table, where, orderCol, basePageSize, (page-1)*basePageSize), args...)
	if err == nil {
		for rows.Next() {
			var raw []byte
			if err := rows.Scan(&raw); err == nil {
				out.Rows = append(out.Rows, json.RawMessage(raw))
			}
		}
		rows.Close()
	}

	// Reference options.
	wants := map[string]bool{}
	needsTerms := false
	for _, f := range spec.Fields {
		if f.Kind == "ref" {
			wants[f.Ref] = true
		}
		if f.Kind == "term" || f.Kind == "termCode" {
			needsTerms = true
		}
	}
	if wants["contractors"] {
		out.Refs["contractors"] = s.baseRefs(ctx, uni, `
			select id, name from financial_contractors where %s order by name asc limit 500`)
	}
	if wants["contracts"] {
		out.Refs["contracts"] = s.baseContractRefs(ctx, uni)
	}
	if wants["inventory-items"] {
		out.Refs["inventory-items"] = s.baseRefs(ctx, uni, `
			select id, trim(coalesce(code,'') || case when code is not null and code <> '' then ' — ' else '' end || name)
			  from inventory_items where %s order by name asc limit 500`)
	}
	if needsTerms {
		termWhere := "1=0"
		var targs []any
		if uni != nil {
			termWhere = `"universityId" = $1`
			targs = append(targs, *uni)
		}
		trows, err := s.DB.Pool.Query(ctx, fmt.Sprintf(`
			select id, "termCode" from academic_terms where %s order by "termCode" desc limit 200`, termWhere), targs...)
		if err == nil {
			termIDs := []BaseDataRef{}
			for trows.Next() {
				var id int64
				var code *string
				if err := trows.Scan(&id, &code); err == nil {
					c := ""
					if code != nil {
						c = *code
					}
					out.Terms = append(out.Terms, BaseDataTerm{Value: c, Label: c})
					termIDs = append(termIDs, BaseDataRef{Value: id, Label: c})
				}
			}
			trows.Close()
			out.Refs["__termIds"] = termIDs
		}
	}
	return out, nil
}

func (s *Service) baseRefs(ctx context.Context, uni *int64, queryFmt string) []BaseDataRef {
	where := "1=0"
	var args []any
	if uni != nil {
		where = `"universityId" = $1`
		args = append(args, *uni)
	}
	out := []BaseDataRef{}
	rows, err := s.DB.Pool.Query(ctx, fmt.Sprintf(queryFmt, where), args...)
	if err != nil {
		return out
	}
	defer rows.Close()
	for rows.Next() {
		var r BaseDataRef
		var label *string
		if err := rows.Scan(&r.Value, &label); err == nil {
			if label != nil {
				r.Label = *label
			}
			out = append(out, r)
		}
	}
	return out
}

func (s *Service) baseContractRefs(ctx context.Context, uni *int64) []BaseDataRef {
	where := "1=0"
	var args []any
	if uni != nil {
		where = `c."universityId" = $1`
		args = append(args, *uni)
	}
	out := []BaseDataRef{}
	rows, err := s.DB.Pool.Query(ctx, fmt.Sprintf(`
		select c.id, c."contractNo", c.subject, fc.name
		  from financial_contracts c
		  left join financial_contractors fc on fc.id = c."contractorId"
		 where %s order by c.id desc limit 500`, where), args...)
	if err != nil {
		return out
	}
	defer rows.Close()
	for rows.Next() {
		var id int64
		var contractNo, subject, contractorName *string
		if err := rows.Scan(&id, &contractNo, &subject, &contractorName); err != nil {
			continue
		}
		parts := []string{}
		for _, p := range []*string{contractNo, contractorName, subject} {
			if p != nil && *p != "" {
				parts = append(parts, *p)
			}
		}
		label := strings.Join(parts, " — ")
		if label == "" {
			label = fmt.Sprintf("قرارداد #%d", id)
		}
		out = append(out, BaseDataRef{Value: id, Label: label})
	}
	return out
}

// BaseDataError carries an HTTP status + Next-style error code.
type BaseDataError struct {
	Status  int
	Code    string
	Message string
	Errors  []string
	Allowed []string
}

func (e *BaseDataError) Error() string {
	if e.Message != "" {
		return e.Message
	}
	if len(e.Errors) > 0 {
		return strings.Join(e.Errors, " · ")
	}
	return e.Code
}

func baseAuditAction(key, suffix string) string {
	return "FIN_BASE_" + strings.ToUpper(strings.ReplaceAll(key, "-", "_")) + "_" + suffix
}

// orderedBaseValues returns column names in registry order for stable SQL.
func orderedBaseValues(spec *baseEntity, values map[string]any) ([]string, []any) {
	cols := []string{}
	args := []any{}
	for _, f := range spec.Fields {
		v, ok := values[f.Name]
		if !ok {
			continue
		}
		// course_modes.appliesTuition is an integer column; the select value
		// arrives as '1'/'0' (Next relies on the PG cast).
		if spec.Key == "course-modes" && f.Name == "appliesTuition" {
			if s, ok := v.(string); ok {
				if n, err := strconv.Atoi(s); err == nil {
					v = n
				}
			}
		}
		cols = append(cols, `"`+f.Name+`"`)
		args = append(args, v)
	}
	return cols, args
}

func (s *Service) CreateBaseData(ctx context.Context, user *session.User, cookie, key string, raw map[string]json.RawMessage) (int64, error) {
	spec := baseEntityByKey(key)
	if spec == nil {
		return 0, &BaseDataError{Status: 400, Code: "unknown_entity", Allowed: baseEntityKeys()}
	}
	uni := s.baseUni(ctx, user, cookie)
	if uni == nil {
		return 0, &BaseDataError{Status: 403, Code: "no_university", Message: "دانشگاه فعال مشخص نیست."}
	}
	values, errs := validateBaseRow(spec, raw, false)
	if errs != nil {
		return 0, &BaseDataError{Status: 400, Code: "invalid_body", Errors: errs}
	}
	cols, args := orderedBaseValues(spec, values)
	cols = append(cols, `"universityId"`)
	args = append(args, *uni)
	placeholders := make([]string, len(args))
	for i := range args {
		placeholders[i] = fmt.Sprintf("$%d", i+1)
	}
	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return 0, errors.New("ثبت ردیف ناموفق بود.")
	}
	defer tx.Rollback(ctx)
	var id int64
	err = tx.QueryRow(ctx, fmt.Sprintf(
		`insert into %s (%s) values (%s) returning id`,
		spec.Table, strings.Join(cols, ", "), strings.Join(placeholders, ", ")), args...).Scan(&id)
	if err != nil {
		return 0, errors.New("ثبت ردیف ناموفق بود.")
	}
	_ = s.writeAdminAuditTx(ctx, tx, user.ID, baseAuditAction(key, "CREATED"), spec.Table, id, auditJSON(values))
	if err := tx.Commit(ctx); err != nil {
		return 0, errors.New("ثبت ردیف ناموفق بود.")
	}
	return id, nil
}

func (s *Service) UpdateBaseData(ctx context.Context, user *session.User, cookie, key string, id int64, raw map[string]json.RawMessage) error {
	spec := baseEntityByKey(key)
	if spec == nil {
		return &BaseDataError{Status: 400, Code: "unknown_entity", Allowed: baseEntityKeys()}
	}
	if id <= 0 {
		return &BaseDataError{Status: 400, Code: "invalid_id", Message: "شناسهٔ ردیف نامعتبر است."}
	}
	uni := s.baseUni(ctx, user, cookie)
	if uni == nil {
		return &BaseDataError{Status: 403, Code: "no_university", Message: "دانشگاه فعال مشخص نیست."}
	}
	values, errs := validateBaseRow(spec, raw, true)
	if errs != nil {
		return &BaseDataError{Status: 400, Code: "invalid_body", Errors: errs}
	}
	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return errors.New("ویرایش ردیف ناموفق بود.")
	}
	defer tx.Rollback(ctx)
	var rowUni *int64
	err = tx.QueryRow(ctx, fmt.Sprintf(
		`select "universityId" from %s where id = $1 for update`, spec.Table), id).Scan(&rowUni)
	if err != nil {
		return &BaseDataError{Status: 404, Code: "not_found", Message: "ردیف پیدا نشد."}
	}
	// University boundary: another university's row is not editable. A
	// null-university (global) row stays editable, as in Next.
	if rowUni != nil && *rowUni != *uni {
		return &BaseDataError{Status: 403, Code: "forbidden", Message: "این ردیف متعلق به دانشگاه دیگری است."}
	}
	cols, args := orderedBaseValues(spec, values)
	sets := make([]string, len(cols))
	for i, c := range cols {
		sets[i] = fmt.Sprintf("%s = $%d", c, i+1)
	}
	args = append(args, id)
	if _, err := tx.Exec(ctx, fmt.Sprintf(
		`update %s set %s where id = $%d`, spec.Table, strings.Join(sets, ", "), len(args)), args...); err != nil {
		return errors.New("ویرایش ردیف ناموفق بود.")
	}
	_ = s.writeAdminAuditTx(ctx, tx, user.ID, baseAuditAction(key, "UPDATED"), spec.Table, id, auditJSON(values))
	return tx.Commit(ctx)
}

func (s *Service) DeleteBaseData(ctx context.Context, user *session.User, cookie, key string, id int64) error {
	spec := baseEntityByKey(key)
	if spec == nil {
		return &BaseDataError{Status: 400, Code: "unknown_entity", Allowed: baseEntityKeys()}
	}
	if !hasAnyRole(user, []string{"ADMIN"}) {
		return &BaseDataError{Status: 403, Code: "forbidden", Message: "حذف فقط با نقش مدیر سامانه امکان‌پذیر است."}
	}
	if id <= 0 {
		return &BaseDataError{Status: 400, Code: "invalid_id", Message: "شناسهٔ ردیف نامعتبر است."}
	}
	uni := s.baseUni(ctx, user, cookie)
	if uni == nil {
		return &BaseDataError{Status: 403, Code: "no_university", Message: "دانشگاه فعال مشخص نیست."}
	}
	for _, dep := range spec.BlockedBy {
		var n int64
		_ = s.DB.Pool.QueryRow(ctx, fmt.Sprintf(
			`select count(*)::bigint from %s where "%s" = $1`, dep.Table, dep.Column), id).Scan(&n)
		if n > 0 {
			return &BaseDataError{
				Status: 409, Code: "in_use",
				Message: fmt.Sprintf("%d %s به این ردیف وابسته است.", n, dep.Label),
			}
		}
	}
	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return errors.New("حذف ردیف ناموفق بود.")
	}
	defer tx.Rollback(ctx)
	// Delete is university-scoped (a null-university row cannot be deleted
	// here), exactly like the Next route.
	var found int64
	err = tx.QueryRow(ctx, fmt.Sprintf(
		`select id from %s where id = $1 and "universityId" = $2 for update`, spec.Table),
		id, *uni).Scan(&found)
	if err != nil {
		return &BaseDataError{Status: 404, Code: "not_found", Message: "ردیف پیدا نشد."}
	}
	if _, err := tx.Exec(ctx, fmt.Sprintf(`delete from %s where id = $1`, spec.Table), id); err != nil {
		return errors.New("حذف ردیف ناموفق بود.")
	}
	_ = s.writeAdminAuditTx(ctx, tx, user.ID, baseAuditAction(key, "DELETED"), spec.Table, id,
		auditJSON(map[string]any{"id": id}))
	return tx.Commit(ctx)
}
