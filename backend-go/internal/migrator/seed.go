package migrator

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/jackc/pgx/v5"

	"backend-go/internal/pii"
	"backend-go/migrations"
)

var seedRoles = [][2]string{
	{"STUDENT", "دانشجو"}, {"PROFESSOR", "استاد"}, {"DEP_HEAD", "مدیر گروه"},
	{"EDU_EXPERT", "کارشناس آموزش"}, {"VICE_EDU", "معاون آموزشی"},
	{"FINANCE_EXPERT", "کارشناس مالی"}, {"ADMIN", "مدیر سامانه"},
	{"ARCHIVE_EXPERT", "کارشناس بایگانی"}, {"MILITARY_OFFICER", "کارشناس نظام وظیفه"},
	{"PROCTOR", "مراقب امتحان"}, {"VAULT_MANAGER", "مسئول مخزن مدارک"},
	{"ATTENDANCE_CONTROLLER", "کنترل‌کنندهٔ حضور و غیاب کلاس‌ها"},
}

type degreeSeed struct {
	title, code, passing, gpa string
	maxUnits, termCount       int
	isGraduate                int
}

var seedDegrees = []degreeSeed{
	{"کارشناسی پیوسته", "BS", "10.00", "12.00", 20, 8, 0},
	{"کارشناسی ارشد", "MS", "12.00", "14.00", 12, 4, 1},
	{"کاردانی پیوسته", "AD", "10.00", "12.00", 18, 4, 0},
	{"دکتری حرفه‌ای", "PHD", "14.00", "16.00", 12, 4, 1},
}

type structureSeed struct {
	facName, facCode, depName, depCode string
	majors                             [][3]string
}

var seedStructure = []structureSeed{
	{"دانشکده فنی و مهندسی", "20", "گروه مهندسی کامپیوتر", "1", [][3]string{
		{"مهندسی نرم‌افزار", "412", "BS"},
		{"مهندسی نرم‌افزار — انتقالی (تکمیل دوره)", "413", "BS"},
		{"مهندسی کامپیوتر — هوش مصنوعی", "414", "BS"},
		{"مهندسی کامپیوتر — ارشد", "113", "MS"},
	}},
	{"دانشکده فنی و مهندسی", "20", "گروه مهندسی برق", "2", [][3]string{
		{"مهندسی برق — مخابرات", "310", "BS"},
	}},
	{"دانشکده فنی و مهندسی", "20", "گروه علوم کامپیوتر", "3", [][3]string{
		{"علوم کامپیوتر", "201", "BS"},
	}},
	{"دانشکده اقتصاد و علوم انسانی", "30", "گروه مدیریت", "4", [][3]string{
		{"مدیریت کسب و کار (MBA)", "601", "MS"},
	}},
}

// SeedPermissions ports scripts/seed-permissions.mjs against the embedded
// permissions catalog (formerly afagh-next/src/lib/permissions-catalog.json).
func SeedPermissions(ctx context.Context, c *pgx.Conn, resetDefaults bool) error {
	raw, err := migrations.FS.ReadFile("permissions-catalog.json")
	if err != nil {
		return err
	}
	var catalog struct {
		Permissions []struct {
			Code        string `json:"code"`
			Title       string `json:"title"`
			Category    string `json:"category"`
			Description string `json:"description"`
		} `json:"permissions"`
		RoleDefaults map[string]json.RawMessage `json:"roleDefaults"`
	}
	if err := json.Unmarshal(raw, &catalog); err != nil {
		return err
	}
	permID := map[string]int64{}
	for _, p := range catalog.Permissions {
		var id int64
		err := c.QueryRow(ctx, `INSERT INTO permissions (code, title, category, description) VALUES ($1,$2,$3,$4)
			ON CONFLICT (code) DO UPDATE SET title = EXCLUDED.title, category = EXCLUDED.category, description = EXCLUDED.description
			RETURNING id`, p.Code, p.Title, p.Category, p.Description).Scan(&id)
		if err != nil {
			return err
		}
		permID[p.Code] = id
	}
	mapped, skipped := 0, 0
	// Stable role order for deterministic logs.
	for _, role := range seedRoles {
		rawCodes, ok := catalog.RoleDefaults[role[0]]
		if !ok {
			continue
		}
		var roleID int64
		if err := c.QueryRow(ctx, "SELECT id FROM roles WHERE code = $1", role[0]).Scan(&roleID); err != nil {
			continue
		}
		var existing int
		if err := c.QueryRow(ctx, `SELECT count(*)::int FROM role_permissions WHERE "roleId" = $1`, roleID).Scan(&existing); err != nil {
			return err
		}
		if existing > 0 {
			if !resetDefaults {
				skipped++
				continue
			}
			if _, err := c.Exec(ctx, `DELETE FROM role_permissions WHERE "roleId" = $1`, roleID); err != nil {
				return err
			}
		}
		var codes []string
		if string(rawCodes) == `"*"` {
			for _, p := range catalog.Permissions {
				codes = append(codes, p.Code)
			}
		} else if err := json.Unmarshal(rawCodes, &codes); err != nil {
			return err
		}
		for _, code := range codes {
			pid, ok := permID[code]
			if !ok {
				continue
			}
			if _, err := c.Exec(ctx, `INSERT INTO role_permissions ("roleId", "permissionId") VALUES ($1,$2) ON CONFLICT DO NOTHING`, roleID, pid); err != nil {
				return err
			}
			mapped++
		}
	}
	fmt.Printf("  ✓ مجوزها (%d) · تخصیص پیش‌فرض جدید: %d · نقش دست‌نخورده (سفارشی): %d\n", len(catalog.Permissions), mapped, skipped)
	return nil
}

// SeedBase ports scripts/seed-base.mjs (idempotent reference data + cron
// secrets). Regulations are intentionally not seeded.
func SeedBase(ctx context.Context) error {
	c, err := connect(ctx)
	if err != nil {
		return err
	}
	defer c.Close(ctx)
	fmt.Println("🌱 ساخت دادهٔ پایه…")

	for _, r := range seedRoles {
		if _, err := c.Exec(ctx, `INSERT INTO roles (code, title, "isSystem") VALUES ($1,$2,1) ON CONFLICT (code) DO NOTHING`, r[0], r[1]); err != nil {
			return err
		}
	}
	fmt.Printf("  ✓ نقش‌ها (%d)\n", len(seedRoles))

	if err := SeedPermissions(ctx, c, false); err != nil {
		return err
	}

	degreeIDs := map[string]int64{}
	for _, d := range seedDegrees {
		var id int64
		err := c.QueryRow(ctx, `INSERT INTO degree_level_configs (title, code, "defaultPassingGrade", "conditionalGpaThreshold", "maxUnitsPerTerm", "termCount", "isGraduate")
			VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (code) DO UPDATE SET title = EXCLUDED.title,
			"termCount" = COALESCE(degree_level_configs."termCount", EXCLUDED."termCount"),
			"isGraduate" = COALESCE(degree_level_configs."isGraduate", EXCLUDED."isGraduate") RETURNING id`,
			d.title, d.code, d.passing, d.gpa, d.maxUnits, d.termCount, d.isGraduate).Scan(&id)
		if err != nil {
			return err
		}
		degreeIDs[d.code] = id
	}
	fmt.Printf("  ✓ مقاطع (%d)\n", len(seedDegrees))
	fmt.Println("  … آیین‌نامه‌ها seed نمی‌شوند (فقط اسناد تجمیعی)")

	afaghID := int64(1)
	_ = c.QueryRow(ctx, "SELECT id FROM universities WHERE code = 'AFAGH'").Scan(&afaghID)

	queryID := func(sql string, args ...any) (int64, bool) {
		var id int64
		if err := c.QueryRow(ctx, sql, args...).Scan(&id); err != nil {
			return 0, false
		}
		return id, true
	}

	for _, s := range seedStructure {
		if _, err := c.Exec(ctx, `UPDATE faculties SET "universityId" = $1
			WHERE "universityId" IS NULL AND "facultyCode" = $2
				AND NOT EXISTS (SELECT 1 FROM faculties f2 WHERE f2."universityId" = $1 AND f2."facultyCode" = $2)`,
			afaghID, s.facCode); err != nil {
			return err
		}
		facID, ok := queryID(`SELECT id FROM faculties WHERE "facultyCode" = $1 LIMIT 1`, s.facCode)
		if !ok {
			facID, ok = queryID(`INSERT INTO faculties (name, "facultyCode", "universityId") VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id`, s.facName, s.facCode, afaghID)
			if !ok {
				facID, ok = queryID(`SELECT id FROM faculties WHERE "facultyCode" = $1 LIMIT 1`, s.facCode)
			}
			if !ok {
				facID, ok = queryID(`SELECT id FROM faculties WHERE name = $1 LIMIT 1`, s.facName)
			}
		}
		if !ok {
			return fmt.Errorf("ساخت دانشکده «%s» ممکن نشد", s.facName)
		}

		if _, err := c.Exec(ctx, `UPDATE departments SET "universityId" = $1
			WHERE "universityId" IS NULL AND "facultyId" = $2 AND "departmentCode" = $3
				AND NOT EXISTS (SELECT 1 FROM departments d2 WHERE d2."universityId" = $1 AND d2."departmentCode" = $3)`,
			afaghID, facID, s.depCode); err != nil {
			return err
		}
		depID, ok := queryID(`SELECT id FROM departments WHERE "facultyId" = $1 AND "departmentCode" = $2 LIMIT 1`, facID, s.depCode)
		if !ok {
			depID, ok = queryID(`SELECT id FROM departments WHERE "facultyId" = $1 AND name = $2 LIMIT 1`, facID, s.depName)
		}
		if !ok {
			if _, owner := queryID(`SELECT id FROM departments WHERE "departmentCode" = $1 LIMIT 1`, s.depCode); owner {
				fmt.Printf("  ⚠ کد گروه «%s» از قبل متعلق به گروه دیگری است — «%s» بدون کد ساخته شد؛ در /admin/codes کد بدهید.\n", s.depCode, s.depName)
				depID, ok = queryID(`INSERT INTO departments (name, "facultyId", "universityId") VALUES ($1,$2,$3) RETURNING id`, s.depName, facID, afaghID)
			} else {
				depID, ok = queryID(`INSERT INTO departments (name, "facultyId", "departmentCode", "universityId") VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id`, s.depName, facID, s.depCode, afaghID)
				if !ok {
					depID, ok = queryID(`SELECT id FROM departments WHERE "departmentCode" = $1 LIMIT 1`, s.depCode)
				}
			}
		}
		if !ok {
			return fmt.Errorf("ساخت گروه «%s» ممکن نشد", s.depName)
		}

		for _, m := range s.majors {
			levelID, ok := degreeIDs[m[2]]
			if !ok {
				continue
			}
			if _, err := c.Exec(ctx, `UPDATE majors SET "universityId" = $1
				WHERE "universityId" IS NULL AND "majorCode" = $2 AND "name" = $3
					AND NOT EXISTS (SELECT 1 FROM majors m2 WHERE m2."universityId" = $1 AND m2."majorCode" = $2)`,
				afaghID, m[1], m[0]); err != nil {
				return err
			}
			if _, err := c.Exec(ctx, `INSERT INTO majors (name, "degreeLevelId", "departmentId", "facultyId", "majorCode", "isActive", "universityId")
				VALUES ($1,$2,$3,$4,$5,1,$6) ON CONFLICT ("universityId", "majorCode") DO UPDATE SET
					"departmentId" = COALESCE(majors."departmentId", EXCLUDED."departmentId"),
					"facultyId" = COALESCE(majors."facultyId", EXCLUDED."facultyId"),
					name = CASE WHEN majors.name LIKE '%سما%' OR majors.name IS NULL OR majors.name = '' THEN EXCLUDED.name ELSE majors.name END`,
				m[0], levelID, depID, facID, m[1], afaghID); err != nil {
				return err
			}
		}
	}
	fmt.Printf("  ✓ دانشکده/گروه/رشته (%d دانشکده)\n", len(seedStructure))

	if err := seedCronSecrets(ctx, c); err != nil {
		// Secret failures warn but never stop the install (same as seed-base.mjs).
		fmt.Printf("⚠️  هشدار (ساخت کلیدهای پویش): %s\n", err)
	}

	fmt.Println("\n🎉 دادهٔ پایه آماده است — حساب دمو ساخته/فعال نمی‌شود (پروداکشن).")
	fmt.Println("   برای ورود اولیه، حساب مدیر بسازید:  afagh-migrator create-admin --show")
	fmt.Println("   (یا روی سرور:  make admin) — رمز تصادفی است و در اولین ورود باید عوض شود.")
	return nil
}

// decryptStoredSecret mirrors lib/cron-secrets.mjs: envelope → plaintext via
// AFAGH_PII_KEY(/PREVIOUS); legacy plaintext passes through.
func decryptStoredSecret(stored string) (plain string, wasEncrypted bool, err error) {
	raw := strings.TrimSpace(stored)
	if raw == "" {
		return "", false, nil
	}
	if !pii.IsPiiCiphertext(raw) {
		return raw, false, nil
	}
	if strings.TrimSpace(os.Getenv(pii.KeyEnv)) == "" && strings.TrimSpace(os.Getenv(pii.KeyPreviousEnv)) == "" {
		return "", true, errors.New(pii.KeyEnv + " تنظیم نشده — پاکت رمزشده قابل بازکردن نیست")
	}
	plain, err = pii.DecryptPii(raw)
	if err != nil {
		return "", true, errors.New("رمزگشایی ناموفق بود — کلید AFAGH_PII_KEY اشتباه است یا داده دستکاری شده")
	}
	return plain, true, nil
}

// encryptStoredSecret mirrors lib/cron-secrets.mjs: no PII key → plaintext
// (dev), otherwise the v1 envelope the app decrypts on read.
func encryptStoredSecret(plain string) string {
	if plain == "" || pii.IsPiiCiphertext(plain) {
		return plain
	}
	if strings.TrimSpace(os.Getenv(pii.KeyEnv)) == "" {
		return plain
	}
	enc, err := pii.EncryptPii(plain)
	if err != nil {
		return plain
	}
	return enc
}

func seedCronSecrets(ctx context.Context, c *pgx.Conn) error {
	type cronSecret struct {
		key    string
		legacy bool
	}
	secrets := []cronSecret{
		{"FINANCE_CRON_SECRET", false},
		{"GRADUATION_SCAN_CRON_SECRET", true},
		{"WORKFLOW_EVENTS_CRON_SECRET", true},
		{"BI_CRON_SECRET", true},
		{"GREETINGS_CRON_SECRET", false},
		{"MSG_LINK_CRON_SECRET", false},
		{"SCHED_WARN_CRON_SECRET", false},
		{"EXAM_WEBCAM_CRON_SECRET", false},
		{"ONLINE_EXAM_FINALIZE_CRON_SECRET", false},
		{"BYPASS_CRON_SECRET", false},
	}
	var legacyRaw *string
	_ = c.QueryRow(ctx, "SELECT value FROM system_settings WHERE key = $1", "GRAD_CRON_SECRET").Scan(&legacyRaw)
	legacyGrad := strings.TrimSpace(os.Getenv("GRAD_CRON_SECRET"))
	if legacyRaw != nil && strings.TrimSpace(*legacyRaw) != "" {
		legacyGrad = strings.TrimSpace(*legacyRaw)
	}

	secretsFile := ""
	if _, err := os.Stat("/secrets"); err == nil {
		secretsFile = filepath.Join("/secrets", "cron.env")
	}
	var outLines []string
	for _, s := range secrets {
		var stored *string
		_ = c.QueryRow(ctx, "SELECT value FROM system_settings WHERE key = $1", s.key).Scan(&stored)
		storedRaw := ""
		if stored != nil {
			storedRaw = strings.TrimSpace(*stored)
		}
		envVal := strings.TrimSpace(os.Getenv(s.key))
		var plain, from string
		if storedRaw != "" {
			dec, wasEncrypted, err := decryptStoredSecret(storedRaw)
			if err != nil {
				fmt.Printf("  ✖ %s: %s — این کلید در cron.env نوشته نشد (fail-closed)\n", s.key, err)
				continue
			}
			plain = dec
			if wasEncrypted {
				from = "از DB (رمزگشایی‌شده)"
			} else {
				from = "از DB (متن ساده)"
				if enc := encryptStoredSecret(plain); enc != plain {
					if _, err := c.Exec(ctx, "UPDATE system_settings SET value = $2 WHERE key = $1", s.key, enc); err != nil {
						return err
					}
				}
			}
		} else {
			switch {
			case envVal != "":
				plain, from = envVal, "از ENV"
			default:
				if s.legacy && legacyGrad != "" {
					if dec, _, err := decryptStoredSecret(legacyGrad); err == nil && dec != "" {
						plain, from = dec, "ارثی از GRAD_CRON_SECRET"
					}
				}
				if plain == "" {
					b := make([]byte, 24)
					if _, err := rand.Read(b); err != nil {
						return err
					}
					plain, from = hex.EncodeToString(b), "تصادفی جدید"
				}
			}
			if _, err := c.Exec(ctx, `INSERT INTO system_settings (key, value) VALUES ($1,$2)
				ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, s.key, encryptStoredSecret(plain)); err != nil {
				return err
			}
		}
		if secretsFile != "" {
			outLines = append(outLines, s.key+"="+plain)
		}
		where := "تنظیمات"
		if secretsFile != "" {
			where = "فایل secrets"
		}
		fmt.Printf("  ✓ %s (%s — در DB و %s ثبت شد)\n", s.key, from, where)
	}
	if secretsFile != "" {
		if err := os.WriteFile(secretsFile, []byte(strings.Join(outLines, "\n")+"\n"), 0o600); err != nil {
			return err
		}
		_ = os.Chmod(secretsFile, 0o600)
		fmt.Printf("  ✓ فایل کلیدها برای scheduler: %s\n", secretsFile)
	}
	return nil
}

type sahamCode struct {
	uniCode, facultyCode, title, code, province, city string
	isDefault                                         int
}

var sahamCodes = []sahamCode{
	{"AFAGH", "", "حوزه ستادی", "060500519999", "12", "11", 1},
	{"AFAGH", "30", "دانشکده اقتصاد و علوم انسانی", "060500510010", "12", "11", 0},
	{"AFAGH", "20", "دانشکده فنی و مهندسی", "060500510020", "12", "11", 0},
	{"AFAGH", "", "دانشکده کشاورزی و منابع طبیعی", "060500510030", "12", "11", 0},
	{"ZARINE", "", "موسسه آموزش عالی زرینه", "060501540000", "12", "15", 1},
	{"ALLAME", "", "موسسه آموزش عالی علامه", "060500519999", "12", "11", 1},
	{"SHAMS", "", "موسسه آموزش عالی شمس", "060501820000", "12", "15", 1},
	{"NAZHAND", "", "موسسه آموزش عالی نژند", "060503070000", "12", "15", 1},
}

// SeedSaham ports scripts/seed-saham-codes.mjs.
func SeedSaham(ctx context.Context) error {
	c, err := connect(ctx)
	if err != nil {
		return err
	}
	defer c.Close(ctx)
	var exists bool
	if err := c.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM information_schema.tables
		WHERE table_schema='public' AND table_name='saham_institute_codes')`).Scan(&exists); err != nil {
		return err
	}
	if !exists {
		return errors.New("جدول saham_institute_codes وجود ندارد — اول مهاجرت را اجرا کنید")
	}
	inserted, updated, skipped := 0, 0, 0
	for _, row := range sahamCodes {
		var uniID int64
		if err := c.QueryRow(ctx, "SELECT id FROM universities WHERE code = $1 LIMIT 1", row.uniCode).Scan(&uniID); err != nil {
			fmt.Printf("⚠ دانشگاه «%s» یافت نشد — ردیف «%s» رد شد.\n", row.uniCode, row.title)
			skipped++
			continue
		}
		var facultyID *int64
		if row.facultyCode != "" {
			var id int64
			if err := c.QueryRow(ctx, `SELECT id FROM faculties WHERE "universityId" = $1 AND "facultyCode" = $2 ORDER BY id LIMIT 1`,
				uniID, row.facultyCode).Scan(&id); err != nil {
				fmt.Printf("⚠ دانشکدهٔ «%s» در دانشگاه %s نیست — «%s» با facultyId=NULL (کل مؤسسه) درج می‌شود.\n", row.facultyCode, row.uniCode, row.title)
			} else {
				facultyID = &id
			}
		}
		var wasInserted bool
		err := c.QueryRow(ctx, `INSERT INTO saham_institute_codes
			("universityId","facultyId","title","code","provinceCode","cityCode","isDefault","isActive")
			VALUES ($1,$2,$3,$4,$5,$6,$7,1)
			ON CONFLICT ("universityId","code") DO UPDATE
				SET "title" = EXCLUDED."title",
					"facultyId" = EXCLUDED."facultyId",
					"provinceCode" = EXCLUDED."provinceCode",
					"cityCode" = EXCLUDED."cityCode",
					"isDefault" = EXCLUDED."isDefault",
					"isActive" = 1
			RETURNING (xmax = 0) AS inserted`,
			uniID, facultyID, row.title, row.code, row.province, row.city, row.isDefault).Scan(&wasInserted)
		if err != nil {
			return err
		}
		if wasInserted {
			inserted++
		} else {
			updated++
		}
		fac := row.facultyCode
		if fac == "" {
			fac = "—"
		}
		fmt.Printf("  ✓ %s/%s → %s (%s)\n", row.uniCode, fac, row.code, row.title)
	}
	fmt.Printf("✅ کدهای سهام: %d درج، %d به‌روزرسانی، %d رد‌شده.\n", inserted, updated, skipped)
	return nil
}

// SeedPermissionsCmd is the standalone seed-permissions entry point.
func SeedPermissionsCmd(ctx context.Context, resetDefaults bool) error {
	c, err := connect(ctx)
	if err != nil {
		return err
	}
	defer c.Close(ctx)
	fmt.Println("🛡️  هم‌ترازسازی کاتالوگ مجوزها…")
	if err := SeedPermissions(ctx, c, resetDefaults); err != nil {
		return err
	}
	fmt.Println("🎉 انجام شد — صفحهٔ «ماتریس دسترسی‌ها» اکنون داده دارد.")
	return nil
}
