// ═══ Cluster 10 parity: demo mode (accounts + gate) ═══
//
// Port of isDemoMode / DEMO_ACCOUNTS / ensureDemoUser / demo-accounts.ts
// (upstream/FINAL@0345388a src/lib/auth.ts + src/lib/demo-accounts.ts).
// Security contract, identical to upstream and fail-closed:
//   - opt-in only (AFAGH_DEMO_MODE=1|true), never in production, build-time
//     lock (NEXT_PUBLIC_AFAGH_DEMO_LOCK=1 / AFAGH_DEMO_LOCK=1) wins;
//   - demo password only from explicit AFAGH_DEMO_PASSWORD — never generated,
//     never logged; missing password ⇒ provisioning fails, nothing created;
//   - a manually deactivated account is never auto-reactivated unless
//     AFAGH_DEMO_REACTIVATE=1|true;
//   - demo identities are the fixed synthetic national codes below; real
//     users are never matched, mutated or exposed by this layer.
//
// Wiring (reported): call EnsureDemoUser from the login path when the
// presented national code is a demo code, before password verification
// (exactly where upstream does), and gate demo UI sections on
// DemoKindForUser. Not wired here — central login file untouched.
package authn

import (
	"context"
	"errors"
	"os"
	"strings"

	"github.com/jackc/pgx/v5"

	"backend-go/internal/pii"
)

// DemoMode ports isDemoMode.
func DemoMode() bool {
	if os.Getenv("NEXT_PUBLIC_AFAGH_DEMO_LOCK") == "1" || os.Getenv("AFAGH_DEMO_LOCK") == "1" {
		return false
	}
	env := strings.ToLower(strings.TrimSpace(os.Getenv("AFAGH_DEMO_MODE")))
	if env == "" {
		env = strings.ToLower(strings.TrimSpace(os.Getenv("DEMO_MODE")))
	}
	if env != "1" && env != "true" {
		return false
	}
	if strings.TrimSpace(os.Getenv("NODE_ENV")) == "production" {
		return false
	}
	return true
}

// DemoAccount mirrors one DEMO_ACCOUNTS entry.
type DemoAccount struct {
	FirstName      string
	LastName       string
	Role           string
	StaffCode      string
	DepartmentCode string
	IsStudent      bool
}

// DemoAccounts mirrors DEMO_ACCOUNTS verbatim (synthetic codes only).
var DemoAccounts = map[string]DemoAccount{
	"0000000001": {FirstName: "مدیر", LastName: "سامانه", Role: "ADMIN"},
	"0011111111": {FirstName: "محمد", LastName: "رضایی", Role: "PROFESSOR", StaffCode: "F-101"},
	"0022222222": {FirstName: "زهرا", LastName: "احمدی", Role: "PROFESSOR", StaffCode: "F-102"},
	"0033333333": {FirstName: "حسین", LastName: "کاظمی", Role: "PROFESSOR", StaffCode: "F-103"},
	"0044444444": {FirstName: "سیدامیر", LastName: "موسوی", Role: "DEP_HEAD", StaffCode: "F-201", DepartmentCode: "3"},
	"0041111111": {FirstName: "احمدرضا", LastName: "توکلی", Role: "DEP_HEAD", StaffCode: "F-202", DepartmentCode: "1"},
	"0042222222": {FirstName: "لیلا", LastName: "فرهادی", Role: "DEP_HEAD", StaffCode: "F-203", DepartmentCode: "2"},
	"0055555555": {FirstName: "فاطمه", LastName: "محمدی", Role: "EDU_EXPERT", StaffCode: "S-301"},
	"0066666666": {FirstName: "علی", LastName: "نیک‌پور", Role: "VICE_EDU", StaffCode: "S-401"},
	"0077777777": {FirstName: "مریم", LastName: "صادقی", Role: "FINANCE_EXPERT", StaffCode: "S-501"},
	"0088888888": {FirstName: "ناصر", LastName: "کریمی", Role: "MILITARY_OFFICER", StaffCode: "S-601"},
	"0099999999": {FirstName: "لیلا", LastName: "آقایی", Role: "ARCHIVE_EXPERT", StaffCode: "S-701"},
	"0012121212": {FirstName: "علیرضا", LastName: "مراقب‌زاده", Role: "PROCTOR", StaffCode: "P-801"},
	"0034343434": {FirstName: "سعید", LastName: "مخزنی", Role: "VAULT_MANAGER", StaffCode: "V-901"},
	"1010101010": {FirstName: "علی", LastName: "رضایی اصل", Role: "STUDENT", IsStudent: true},
	"31412001":   {FirstName: "علی", LastName: "رضایی اصل", Role: "STUDENT", IsStudent: true},
	"0012345678": {FirstName: "علی", LastName: "رضایی اصل", Role: "STUDENT", IsStudent: true},
}

// DemoAccountKind ports demoAccountKind: PROFESSOR|STUDENT|STAFF|ADMIN|OTHER.
func DemoAccountKind(nationalCode string) string {
	hit, ok := DemoAccounts[strings.TrimSpace(nationalCode)]
	if !ok {
		return ""
	}
	switch {
	case hit.IsStudent:
		return "STUDENT"
	case hit.Role == "PROFESSOR":
		return "PROFESSOR"
	case hit.Role == "ADMIN":
		return "ADMIN"
	case hit.Role != "":
		return "STAFF"
	default:
		return "OTHER"
	}
}

// IsDemoNationalCode ports isDemoNationalCode (gate + known synthetic code).
func IsDemoNationalCode(nationalCode string) bool {
	return DemoMode() && DemoAccountKind(nationalCode) != ""
}

func demoPassword() (string, error) {
	if pw := strings.TrimSpace(os.Getenv("AFAGH_DEMO_PASSWORD")); pw != "" {
		return pw, nil
	}
	return "", errors.New("[demo] حالت دمو فعال است ولی AFAGH_DEMO_PASSWORD ست نشده است — برای ساخت حساب‌های دمو باید رمز صریح در ENV بدهید.")
}

// DemoKindForUser ports demoKindForUser: kind only while demo is on; the
// national code is decrypted in-process and never returned/logged.
func (s *Service) DemoKindForUser(ctx context.Context, userID int64) string {
	if !DemoMode() || s.Pool == nil {
		return ""
	}
	var nc *string
	if err := s.Pool.QueryRow(ctx,
		`select "nationalCodeEnc" from users where id = $1`, userID).
		Scan(pii.ScanCode(&nc)); err != nil || nc == nil {
		return ""
	}
	return DemoAccountKind(*nc)
}

// EnsureDemoUser ports ensureDemoUser: returns the demo user ID, or 0 when
// demo is off / code is not a demo code / account is deactivated without the
// reactivate flag. Provisioning is idempotent; the student record and
// department-head link are healed on every call like upstream.
func (s *Service) EnsureDemoUser(ctx context.Context, nationalCode string) (int64, error) {
	nc := strings.TrimSpace(nationalCode)
	demo, ok := DemoAccounts[nc]
	if !ok || !DemoMode() {
		return 0, nil
	}
	blind := pii.BlindOrEmpty(nc, "users.nationalCode")
	if blind == "" {
		return 0, nil
	}
	var userID int64
	var isActive int
	err := s.Pool.QueryRow(ctx,
		`select id, coalesce("isActive",1) from users where "nationalCodeBlindIndex" = $1 limit 1`,
		blind).Scan(&userID, &isActive)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return 0, err
	}
	if err != nil && demo.IsStudent {
		// Student-code login alias (31412001) may exist without the NC row.
		err = s.Pool.QueryRow(ctx, `
			select u.id, coalesce(u."isActive",1) from students st
			  join users u on u.id = st."userId"
			 where st."studentCode" = $1 limit 1`, nc).Scan(&userID, &isActive)
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return 0, err
		}
	}
	if userID > 0 {
		if isActive != 1 {
			allow := strings.ToLower(strings.TrimSpace(os.Getenv("AFAGH_DEMO_REACTIVATE")))
			if allow != "1" && allow != "true" {
				return 0, nil
			}
			if _, err := s.Pool.Exec(ctx, `update users set "isActive" = 1 where id = $1`, userID); err != nil {
				return 0, err
			}
		}
		if demo.IsStudent {
			if err := s.ensureDemoStudentRecord(ctx, userID, nc); err != nil {
				return 0, err
			}
		}
		if demo.StaffCode != "" && demo.DepartmentCode != "" {
			if err := s.linkDemoDepHead(ctx, userID, demo.DepartmentCode); err != nil {
				return 0, err
			}
		}
		return userID, nil
	}

	// Provision: explicit password only.
	pw, err := demoPassword()
	if err != nil {
		return 0, err
	}
	hash, err := HashPassword(pw)
	if err != nil {
		return 0, err
	}
	enc, err := pii.EncryptPii(nc)
	if err != nil {
		return 0, err
	}
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	if err := tx.QueryRow(ctx, `
		insert into users ("nationalCodeEnc","nationalCodeBlindIndex","firstName","lastName","passwordHash","isActive")
		values ($1,$2,$3,$4,$5,1) returning id`,
		enc, blind, demo.FirstName, demo.LastName, hash).Scan(&userID); err != nil {
		return 0, err
	}
	var roleID int64
	if err := tx.QueryRow(ctx, `select id from roles where code = $1 limit 1`, demo.Role).Scan(&roleID); err != nil {
		if err := tx.QueryRow(ctx,
			`insert into roles (code, title) values ($1,$1) returning id`, demo.Role).Scan(&roleID); err != nil {
			return 0, err
		}
	}
	if _, err := tx.Exec(ctx,
		`insert into user_roles ("userId","roleId") values ($1,$2) on conflict do nothing`,
		userID, roleID); err != nil {
		return 0, err
	}
	if demo.StaffCode != "" {
		staffType := "اداری"
		if demo.Role == "PROFESSOR" {
			staffType = "هیئت علمی"
		}
		var deptID *int64
		if demo.DepartmentCode != "" {
			var id int64
			if err := tx.QueryRow(ctx,
				`select id from departments where "departmentCode" = $1 limit 1`,
				demo.DepartmentCode).Scan(&id); err == nil {
				deptID = &id
			}
		}
		if _, err := tx.Exec(ctx, `
			insert into staff ("userId","staffCode","staffType","departmentId")
			values ($1,$2,$3,$4)`, userID, demo.StaffCode, staffType, deptID); err != nil {
			return 0, err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return 0, err
	}
	if demo.IsStudent {
		if err := s.ensureDemoStudentRecord(ctx, userID, nc); err != nil {
			return 0, err
		}
	}
	if demo.StaffCode != "" && demo.DepartmentCode != "" {
		if err := s.linkDemoDepHead(ctx, userID, demo.DepartmentCode); err != nil {
			return 0, err
		}
	}
	return userID, nil
}

// ensureDemoStudentRecord creates the demo student row when missing, using
// existing reference data only (degree/regulation/major 412-or-first). If
// reference data is absent it is a no-op — demo never seeds real catalogs.
func (s *Service) ensureDemoStudentRecord(ctx context.Context, userID int64, nc string) error {
	var existing int64
	if err := s.Pool.QueryRow(ctx,
		`select id from students where "userId" = $1 limit 1`, userID).Scan(&existing); err == nil {
		return nil
	}
	var degreeID, regulationID int64
	if err := s.Pool.QueryRow(ctx, `select id from degree_level_configs order by id limit 1`).Scan(&degreeID); err != nil {
		return nil
	}
	if err := s.Pool.QueryRow(ctx, `select id from educational_regulations order by id limit 1`).Scan(&regulationID); err != nil {
		return nil
	}
	var majorID *int64
	var mid int64
	if err := s.Pool.QueryRow(ctx,
		`select id from majors where "majorCode" = '412' limit 1`).Scan(&mid); err == nil {
		majorID = &mid
	}
	code := nc
	if nc == "0012345678" {
		code = "31412001"
	}
	_, err := s.Pool.Exec(ctx, `
		insert into students ("userId","studentCode","degreeLevelId","regulationId","majorId",status,"entryYear","currentTermNo")
		values ($1,$2,$3,$4,$5,'ACTIVE',1403,3)
		on conflict ("userId") do nothing`,
		userID, code, degreeID, regulationID, majorID)
	return err
}

// linkDemoDepHead points the demo department head at its department
// (idempotent; missing department is a no-op).
func (s *Service) linkDemoDepHead(ctx context.Context, userID int64, departmentCode string) error {
	_, err := s.Pool.Exec(ctx, `
		update staff set "departmentId" = d.id
		  from departments d
		 where staff."userId" = $1 and d."departmentCode" = $2`, userID, departmentCode)
	return err
}
