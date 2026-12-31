// ═══ user-role temporal validity (admin/permissions) ═══
//
// Port of listUserRoleAssignmentsAction + updateUserRoleValidityAction:
// ADMIN-only (enforced in httpapi), Jalali date inputs (empty = no limit),
// validFrom = start of day, validUntil = end of day (Asia/Tehran), the
// update is transactional with a USER_ROLE_VALIDITY_UPDATED audit row.
// Session enforcement already lives in session.IsRoleActive.
package admin

import (
	"context"
	"encoding/json"
	"errors"
	"regexp"
	"strconv"
	"strings"
	"time"

	"backend-go/internal/fa"
	"backend-go/internal/jalali"
	"backend-go/internal/pii"
	"backend-go/internal/session"
)

var tehranLoc = func() *time.Location {
	loc, err := time.LoadLocation("Asia/Tehran")
	if err != nil {
		return time.FixedZone("Asia/Tehran", 3*3600+1800)
	}
	return loc
}()

var roleValidityDateRe = regexp.MustCompile(`^(\d{4})[/-](\d{1,2})[/-](\d{1,2})`)

// parseJalaliDateInput ports parseJalaliDateInput/normalizeExamDate: empty or
// nil means "no limit"; a Jalali YYYY/MM/DD (Persian digits ok) or a
// Gregorian date (year >= 1600) is accepted. Returns the Gregorian date at
// Tehran midnight.
func parseJalaliDateInput(value *string) (*time.Time, error) {
	if value == nil {
		return nil, nil
	}
	raw := strings.TrimSpace(*value)
	if raw == "" {
		return nil, nil
	}
	s := fa.ToEnDigits(raw)
	m := roleValidityDateRe.FindStringSubmatch(s)
	if m == nil {
		return nil, errors.New("تاریخ نامعتبر است. نمونهٔ درست: ۱۴۰۵/۰۱/۱۵")
	}
	y, _ := strconv.Atoi(m[1])
	mo, _ := strconv.Atoi(m[2])
	d, _ := strconv.Atoi(m[3])
	if mo < 1 || mo > 12 || d < 1 || d > 31 {
		return nil, errors.New("تاریخ نامعتبر است. نمونهٔ درست: ۱۴۰۵/۰۱/۱۵")
	}
	if y >= 1600 {
		// Gregorian input → normalize through Jalali like upstream, which is
		// the identity on the calendar date.
		t := time.Date(y, time.Month(mo), d, 0, 0, 0, 0, tehranLoc)
		if t.Year() != y || int(t.Month()) != mo || t.Day() != d {
			return nil, errors.New("تاریخ نامعتبر است.")
		}
		return &t, nil
	}
	if d > jalali.MonthLength(y, mo) {
		return nil, errors.New("تاریخ نامعتبر است. نمونهٔ درست: ۱۴۰۵/۰۱/۱۵")
	}
	g := jalali.ToGregorian(y, mo, d)
	if g.Y == 0 {
		return nil, errors.New("تاریخ نامعتبر است.")
	}
	t := time.Date(g.Y, time.Month(g.M), g.D, 0, 0, 0, 0, tehranLoc)
	return &t, nil
}

// validityWindow turns the two Jalali inputs into the stored window:
// validFrom at start of day, validUntil at end of day.
func validityWindow(fromIn, untilIn *string) (from, until *time.Time, err error) {
	parsedFrom, err := parseJalaliDateInput(fromIn)
	if err != nil {
		return nil, nil, err
	}
	parsedUntil, err := parseJalaliDateInput(untilIn)
	if err != nil {
		return nil, nil, err
	}
	if parsedFrom != nil {
		t := time.Date(parsedFrom.Year(), parsedFrom.Month(), parsedFrom.Day(), 0, 0, 0, 0, tehranLoc)
		from = &t
	}
	if parsedUntil != nil {
		t := time.Date(parsedUntil.Year(), parsedUntil.Month(), parsedUntil.Day(), 23, 59, 59, 999000000, tehranLoc)
		until = &t
	}
	if from != nil && until != nil && !until.After(*from) {
		return nil, nil, errors.New("بازهٔ اعتبار نادرست است: تاریخ پایان باید بعد از تاریخ شروع باشد.")
	}
	return from, until, nil
}

// UserRoleValidityRole is one role assignment with its validity window.
type UserRoleValidityRole struct {
	RoleID           int64   `json:"roleId"`
	RoleCode         string  `json:"roleCode"`
	RoleTitle        string  `json:"roleTitle"`
	ValidFrom        *string `json:"validFrom"`
	ValidUntil       *string `json:"validUntil"`
	ValidFromJalali  string  `json:"validFromJalali"`
	ValidUntilJalali string  `json:"validUntilJalali"`
	Active           bool    `json:"active"`
	StatusLabel      string  `json:"statusLabel"`
}

// UserRoleValidityUser groups one user's role assignments.
type UserRoleValidityUser struct {
	UserID       int64                  `json:"userId"`
	Name         string                 `json:"name"`
	NationalCode string                 `json:"nationalCode"`
	Roles        []UserRoleValidityRole `json:"roles"`
}

func isoPtr(t *time.Time) *string {
	if t == nil {
		return nil
	}
	s := t.UTC().Format("2006-01-02T15:04:05.000Z")
	return &s
}

func jalaliPtr(t *time.Time) string {
	if t == nil {
		return "—"
	}
	j := jalali.ToJalaliFromTime(t.In(tehranLoc))
	return jalali.FaDigits(strconv.Itoa(j.Y) + "/" + pad2(j.M) + "/" + pad2(j.D))
}

func pad2(n int) string {
	if n < 10 {
		return "0" + strconv.Itoa(n)
	}
	return strconv.Itoa(n)
}

// ListUserRoleAssignments ports listUserRoleAssignmentsAction: search by
// first/last name or exact national code (blind index), at most 500 rows
// scanned and `limit` users returned.
func (s *Service) ListUserRoleAssignments(ctx context.Context, search string, limit int) ([]UserRoleValidityUser, error) {
	if limit < 1 {
		limit = 50
	}
	if limit > 200 {
		limit = 200
	}
	search = strings.TrimSpace(search)
	where := ""
	args := []any{}
	if search != "" {
		like := "%" + fa.EscapeLikeChars(search) + "%"
		blind := pii.BlindOrEmpty(fa.ToEnDigits(search), "users.nationalCode")
		where = ` where (u."firstName" ilike $1 escape '\' or u."lastName" ilike $1 escape '\'
		              or u."nationalCodeBlindIndex" = $2)`
		args = append(args, like, blind)
	}
	rows, err := s.DB.Pool.Query(ctx, `
		select u.id, u."firstName", u."lastName", u."nationalCodeEnc",
		       r.id, r.code, r.title, ur."validFrom", ur."validUntil"
		  from user_roles ur
		  join users u on u.id = ur."userId"
		  join roles r on r.id = ur."roleId"`+where+`
		 order by u."lastName", u."firstName", r.id
		 limit 500`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	now := time.Now()
	byUser := map[int64]*UserRoleValidityUser{}
	order := []int64{}
	for rows.Next() {
		var userID, roleID int64
		var first, last, ncEnc, code, title string
		var validFrom, validUntil *time.Time
		if err := rows.Scan(&userID, &first, &last, &ncEnc, &roleID, &code, &title, &validFrom, &validUntil); err != nil {
			continue
		}
		u, ok := byUser[userID]
		if !ok {
			nc := pii.DecryptMaybe(ncEnc)
			name := strings.TrimSpace(first + " " + last)
			if name == "" {
				name = nc
			}
			u = &UserRoleValidityUser{UserID: userID, Name: name, NationalCode: nc, Roles: []UserRoleValidityRole{}}
			byUser[userID] = u
			order = append(order, userID)
		}
		u.Roles = append(u.Roles, UserRoleValidityRole{
			RoleID: roleID, RoleCode: code, RoleTitle: title,
			ValidFrom: isoPtr(validFrom), ValidUntil: isoPtr(validUntil),
			ValidFromJalali: jalaliPtr(validFrom), ValidUntilJalali: jalaliPtr(validUntil),
			Active:      session.IsRoleActive(validFrom, validUntil, now),
			StatusLabel: session.RoleExpiryStatus(validFrom, validUntil, now),
		})
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	out := []UserRoleValidityUser{}
	for _, id := range order {
		if len(out) >= limit {
			break
		}
		out = append(out, *byUser[id])
	}
	return out, nil
}

// UpdateUserRoleValidity ports updateUserRoleValidityAction. Inputs are
// Jalali date strings; nil/empty clears that bound.
func (s *Service) UpdateUserRoleValidity(ctx context.Context, actor *session.User, userID, roleID int64, fromIn, untilIn *string) (from, until *time.Time, err error) {
	if userID <= 0 {
		return nil, nil, errors.New("شناسهٔ کاربر نامعتبر است.")
	}
	if roleID <= 0 {
		return nil, nil, errors.New("شناسهٔ نقش نامعتبر است.")
	}
	from, until, err = validityWindow(fromIn, untilIn)
	if err != nil {
		return nil, nil, err
	}
	var beforeFrom, beforeUntil *time.Time
	err = s.DB.Pool.QueryRow(ctx, `
		select "validFrom", "validUntil" from user_roles
		 where "userId" = $1 and "roleId" = $2`, userID, roleID).Scan(&beforeFrom, &beforeUntil)
	if err != nil {
		return nil, nil, errors.New("این نقش برای کاربر یافت نشد.")
	}
	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return nil, nil, errors.New("ذخیرهٔ بازهٔ اعتبار ناموفق بود.")
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, `
		update user_roles set "validFrom" = $3, "validUntil" = $4
		 where "userId" = $1 and "roleId" = $2`, userID, roleID, from, until); err != nil {
		return nil, nil, errors.New("ذخیرهٔ بازهٔ اعتبار ناموفق بود.")
	}
	details, _ := json.Marshal(map[string]any{
		"roleId": roleID,
		"before": map[string]any{"validFrom": isoPtr(beforeFrom), "validUntil": isoPtr(beforeUntil)},
		"after":  map[string]any{"validFrom": isoPtr(from), "validUntil": isoPtr(until)},
	})
	if err := s.writeAdminAuditTx(ctx, tx, actor.ID, "USER_ROLE_VALIDITY_UPDATED", "user_roles", userID, string(details)); err != nil {
		return nil, nil, errors.New("ذخیرهٔ بازهٔ اعتبار ناموفق بود.")
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, nil, errors.New("ذخیرهٔ بازهٔ اعتبار ناموفق بود.")
	}
	return from, until, nil
}
