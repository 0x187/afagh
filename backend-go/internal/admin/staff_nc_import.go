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

// ImportStaffNationalCodes is retired: upstream keeps the legacy mapping in
// a server-side file (AFAGH_STAFF_NC_MAP_PATH), never in the DB or repo.
func (s *Service) ImportStaffNationalCodes(ctx context.Context, user *session.User, rows []StaffNCRow) (*StaffNCImportResult, error) {
	return nil, errors.New("درون‌ریزی نگاشت بازنشسته شده است؛ فایل نگاشت را روی سرور با AFAGH_STAFF_NC_MAP_PATH معرفی کنید.")
}

// StaffNationalCodesStatus reports how many mappings the DB holds (for the
// cutover checklist: import → verify count → fallback off → delete gen file).
func (s *Service) StaffNationalCodesStatus(ctx context.Context) (int, error) {
	// Count of users carrying a blind index (DB same-person expansion base).
	var total int
	err := s.DB.Pool.QueryRow(ctx, `select count(*) from users where "nationalCodeBlindIndex" is not null`).Scan(&total)
	return total, err
}
