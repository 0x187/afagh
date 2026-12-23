// ═══ Staff national-code mapping import (cutover) ═══
//
// The staffCode ↔ nationalCode mapping used to live in generated Go code
// (personal data in the repo). It now lives in staff_national_codes
// (migration 0187). This is the only write path: an ADMIN posts rows from
// an untracked source file; values are validated, upserted, and never
// logged or echoed back (only counts). See authn/staffnc.go for reads.
package admin

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"backend-go/internal/session"
)

// StaffNCRow is one import row. Values are personal data: never log them.
type StaffNCRow struct {
	StaffCode    string `json:"staffCode"`
	NationalCode string `json:"nationalCode"`
}

// StaffNCImportResult reports counts only — never the imported values.
type StaffNCImportResult struct {
	Received int `json:"received"`
	Upserted int `json:"upserted"`
	Rejected int `json:"rejected"`
	Total    int `json:"total"` // rows in the table after import
}

// normalizeStaffNCRow validates one row with fake-data-safe rules:
// staff code non-empty (≤64), national code exactly 10 ASCII digits
// (Persian/Arabic digits normalized first).
func normalizeStaffNCRow(r StaffNCRow) (StaffNCRow, bool) {
	code := strings.TrimSpace(r.StaffCode)
	nc := strings.TrimSpace(r.NationalCode)
	nc = strings.Map(func(ch rune) rune {
		switch {
		case ch >= '۰' && ch <= '۹':
			return '0' + (ch - '۰')
		case ch >= '٠' && ch <= '٩':
			return '0' + (ch - '٠')
		}
		return ch
	}, nc)
	if code == "" || len(code) > 64 || len(nc) != 10 {
		return StaffNCRow{}, false
	}
	for _, ch := range nc {
		if ch < '0' || ch > '9' {
			return StaffNCRow{}, false
		}
	}
	return StaffNCRow{StaffCode: code, NationalCode: nc}, true
}

// ImportStaffNationalCodes upserts mapping rows (ADMIN only — enforced by
// the HTTP layer). Duplicate staff codes in one payload: last wins.
func (s *Service) ImportStaffNationalCodes(ctx context.Context, user *session.User, rows []StaffNCRow) (*StaffNCImportResult, error) {
	if len(rows) == 0 {
		return nil, errors.New("هیچ ردیفی برای درون‌ریزی ارسال نشده است.")
	}
	if len(rows) > 10000 {
		return nil, errors.New("تعداد ردیف‌ها بیش از سقف مجاز (۱۰۰۰۰) است.")
	}
	res := &StaffNCImportResult{Received: len(rows)}
	valid := map[string]string{}
	for _, r := range rows {
		n, ok := normalizeStaffNCRow(r)
		if !ok {
			res.Rejected++
			continue
		}
		valid[n.StaffCode] = n.NationalCode
	}
	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	for code, nc := range valid {
		if _, err := tx.Exec(ctx, `
			insert into staff_national_codes ("staffCode", "nationalCode", source, "updatedAt")
			values ($1, $2, 'admin-import', now())
			on conflict ("staffCode") do update
			   set "nationalCode" = excluded."nationalCode",
			       source = excluded.source, "updatedAt" = now()`, code, nc); err != nil {
			return nil, fmt.Errorf("ثبت نگاشت ناموفق بود: %w", err)
		}
		res.Upserted++
	}
	if err := tx.QueryRow(ctx, `select count(*) from staff_national_codes`).Scan(&res.Total); err != nil {
		return nil, err
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	// Audit counts only — the values themselves must never enter the log.
	s.AuditAction(ctx, user.ID, "STAFF_NC_IMPORT", "staff_national_codes", 0,
		fmt.Sprintf(`{"received":%d,"upserted":%d,"rejected":%d,"total":%d}`,
			res.Received, res.Upserted, res.Rejected, res.Total))
	return res, nil
}

// StaffNationalCodesStatus reports how many mappings the DB holds (for the
// cutover checklist: import → verify count → fallback off → delete gen file).
func (s *Service) StaffNationalCodesStatus(ctx context.Context) (int, error) {
	var total int
	err := s.DB.Pool.QueryRow(ctx, `select count(*) from staff_national_codes`).Scan(&total)
	return total, err
}
