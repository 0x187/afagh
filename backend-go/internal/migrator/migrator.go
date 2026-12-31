// Package migrator is the Go replacement for the afagh-next migrator image:
// the same six fail-closed steps, in the same order, against the same
// drizzle.__drizzle_migrations journal, so a database created by the Next
// migrator upgrades in place and a fresh database installs from zero.
//
//	1 backup (fail-closed) → 2 versioned migrations → 3 schema patches →
//	4 base seed → 5 saham codes → 6 hardening/RLS → 7 verify backup
//
// (Step 1 runs inside step 2's entry point exactly as migrate-db.mjs did;
// the numbering in logs matches the old image.)
package migrator

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"backend-go/migrations"
)

const migrateLockKey = 918273645

func envOr(key, def string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return def
}

func databaseURL() (string, error) {
	u := strings.TrimSpace(os.Getenv("DATABASE_URL"))
	if u == "" {
		return "", errors.New("DATABASE_URL الزامی است")
	}
	return u, nil
}

func isProd() bool { return os.Getenv("NODE_ENV") == "production" }

func connect(ctx context.Context) (*pgx.Conn, error) {
	u, err := databaseURL()
	if err != nil {
		return nil, err
	}
	return pgx.Connect(ctx, u)
}

func connectURL(ctx context.Context, rawURL string) (*pgx.Conn, error) {
	return pgx.Connect(ctx, rawURL)
}

func nonNegativeIntEnv(key string, fallback int) int {
	n, err := strconv.Atoi(strings.TrimSpace(os.Getenv(key)))
	if err != nil || n < 0 {
		return fallback
	}
	return n
}

// journalEntry mirrors meta/_journal.json entries.
type journalEntry struct {
	Idx  int    `json:"idx"`
	When int64  `json:"when"`
	Tag  string `json:"tag"`
}

type migrationFile struct {
	Tag  string
	SQL  string
	When int64
	Hash string
}

func loadMigrations() ([]migrationFile, error) {
	raw, err := migrations.FS.ReadFile("meta/_journal.json")
	if err != nil {
		return nil, err
	}
	var journal struct {
		Entries []journalEntry `json:"entries"`
	}
	if err := json.Unmarshal(raw, &journal); err != nil {
		return nil, fmt.Errorf("خواندن _journal.json: %w", err)
	}
	sort.Slice(journal.Entries, func(i, j int) bool { return journal.Entries[i].Idx < journal.Entries[j].Idx })
	files := make([]migrationFile, 0, len(journal.Entries))
	for _, e := range journal.Entries {
		sqlBytes, err := migrations.FS.ReadFile(e.Tag + ".sql")
		if err != nil {
			return nil, fmt.Errorf("مایگریشن %s: %w", e.Tag, err)
		}
		sum := sha256.Sum256(sqlBytes)
		files = append(files, migrationFile{
			Tag: e.Tag, SQL: string(sqlBytes), When: e.When, Hash: hex.EncodeToString(sum[:]),
		})
	}
	return files, nil
}

// RunAll executes the full migrator pipeline (the old image CMD).
func RunAll(ctx context.Context) error {
	steps := []struct {
		name string
		fn   func(context.Context) error
	}{
		{"گام ۱/۶: پشتیبان + مهاجرت نسخه‌دار", func(ctx context.Context) error { return Migrate(ctx, false) }},
		{"گام ۲/۶: پچ‌های اسکیما", ApplyPatches},
		{"گام ۳/۶: دادهٔ پایه", SeedBase},
		{"گام ۴/۶: کدهای سهام", SeedSaham},
		{"گام ۵/۶: سخت‌سازی و RLS", Hardening},
		{"گام ۶/۶: راستی‌آزمایی پشتیبان", func(ctx context.Context) error { return VerifyBackup(ctx, VerifyOptions{}) }},
	}
	for _, s := range steps {
		fmt.Printf("=== %s ===\n", s.name)
		if err := s.fn(ctx); err != nil {
			return fmt.Errorf("%s: %w", s.name, err)
		}
	}
	return nil
}

// Migrate is the port of scripts/migrate-db.mjs: pre-deploy backup
// (fail-closed), advisory lock, auto-baseline for pre-journal databases,
// afagh_app role pre-creation, then pending migrations in journal order.
//
// Pending semantics match drizzle-orm's migrator: a migration is pending
// when its journal `when` is greater than the greatest created_at already
// in drizzle.__drizzle_migrations. Applied migrations are never re-run,
// even if their file was edited later (hash is recorded, not compared).
func Migrate(ctx context.Context, baseline bool) error {
	if err := Backup(ctx); err != nil {
		if os.Getenv("AFAGH_MIGRATE_NO_BACKUP") == "1" {
			fmt.Println("⚠ AFAGH_MIGRATE_NO_BACKUP=1 — پشتیبان رد شد (فقط توسعهٔ محلی).")
		} else {
			return fmt.Errorf("پشتیبان‌گیری ناموفق — مهاجرت متوقف شد: %w", err)
		}
	}

	files, err := loadMigrations()
	if err != nil {
		return err
	}

	c, err := connect(ctx)
	if err != nil {
		return err
	}
	defer c.Close(ctx)
	started := time.Now()

	lockTimeout := nonNegativeIntEnv("AFAGH_MIGRATE_LOCK_TIMEOUT_MS", 5000)
	stmtTimeout := nonNegativeIntEnv("AFAGH_MIGRATE_STATEMENT_TIMEOUT_MS", 30*60*1000)
	for _, q := range []string{
		"SET application_name = 'afagh-migrator'",
		fmt.Sprintf("SET lock_timeout = '%dms'", lockTimeout),
		fmt.Sprintf("SET statement_timeout = '%dms'", stmtTimeout),
	} {
		if _, err := c.Exec(ctx, q); err != nil {
			return err
		}
	}

	var acquired bool
	if err := c.QueryRow(ctx, "SELECT pg_try_advisory_lock($1)", migrateLockKey).Scan(&acquired); err != nil {
		return err
	}
	if !acquired {
		return errors.New("migrator دیگری در حال اجراست (advisory lock آزاد نشد) — این اجرا متوقف شد")
	}
	defer func() { _, _ = c.Exec(ctx, "SELECT pg_advisory_unlock($1)", migrateLockKey) }()
	fmt.Printf("🔐 قفل migrator گرفته شد؛ lock_timeout=%dms statement_timeout=%dms\n", lockTimeout, stmtTimeout)

	var invalidCount int
	err = c.QueryRow(ctx, `
		SELECT count(*)::int FROM pg_index i
		JOIN pg_class idx ON idx.oid = i.indexrelid
		JOIN pg_namespace ns ON ns.oid = idx.relnamespace
		WHERE NOT i.indisvalid AND ns.nspname NOT IN ('pg_catalog','information_schema','pg_toast')`).Scan(&invalidCount)
	if err != nil {
		return err
	}
	if invalidCount > 0 {
		fmt.Printf("⚠ %d ایندکس INVALID در پایگاه‌داده وجود دارد؛ پیش از استقرار بعدی بررسی شود.\n", invalidCount)
		if os.Getenv("AFAGH_MIGRATE_FAIL_ON_INVALID_INDEX") == "1" {
			return errors.New("AFAGH_MIGRATE_FAIL_ON_INVALID_INDEX=1 — مهاجرت به‌دلیل وجود ایندکس INVALID متوقف شد")
		}
	}

	if _, err := c.Exec(ctx, "CREATE SCHEMA IF NOT EXISTS drizzle"); err != nil {
		return err
	}
	if _, err := c.Exec(ctx, "CREATE TABLE IF NOT EXISTS drizzle.__drizzle_migrations (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at bigint)"); err != nil {
		return err
	}

	markAll := func() (int, error) {
		marked := 0
		for _, f := range files {
			var has bool
			if err := c.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM drizzle.__drizzle_migrations WHERE hash=$1)", f.Hash).Scan(&has); err != nil {
				return marked, err
			}
			if !has {
				if _, err := c.Exec(ctx, "INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ($1,$2)", f.Hash, f.When); err != nil {
					return marked, err
				}
				marked++
			}
		}
		return marked, nil
	}

	if baseline {
		marked, err := markAll()
		if err != nil {
			return err
		}
		fmt.Printf("✅ baseline: %d مهاجرت به‌عنوان اعمال‌شده ثبت شد (%d مهاجرت موجود).\n", marked, len(files))
		fmt.Printf("⏱ مدت اجرا: %.1f ثانیه\n", time.Since(started).Seconds())
		return nil
	}

	// Auto-baseline: schema exists (users table) but journal is empty.
	var journalCount int
	if err := c.QueryRow(ctx, "SELECT count(*)::int FROM drizzle.__drizzle_migrations").Scan(&journalCount); err != nil {
		return err
	}
	if journalCount == 0 {
		var hasUsers bool
		if err := c.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='users')").Scan(&hasUsers); err != nil {
			return err
		}
		if hasUsers {
			if os.Getenv("AFAGH_MIGRATE_NO_AUTO_BASELINE") == "1" {
				return errors.New("جدول‌ها موجودند ولی دفتر مهاجرت خالی است — یا --baseline بزنید یا AFAGH_MIGRATE_NO_AUTO_BASELINE را بردارید")
			}
			marked, err := markAll()
			if err != nil {
				return err
			}
			fmt.Printf("⚠ دیتابیس از پیش موجود بود و دفتر مهاجرت نداشت → %d مهاجرت پیشین به‌عنوان اعمال‌شده ثبت شد (baseline خودکار).\n", marked)
		}
	}

	// afagh_app must exist before RLS migrations reference it (fresh install);
	// hardening later sets LOGIN + password.
	if _, err := c.Exec(ctx, `
		DO $$ BEGIN
			IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'afagh_app') THEN
				CREATE ROLE afagh_app NOLOGIN NOSUPERUSER NOBYPASSRLS;
			END IF;
		END $$`); err != nil {
		return err
	}

	// Pending = journal `when` greater than the greatest applied created_at
	// (drizzle-orm migrator semantics).
	var lastApplied *int64
	if err := c.QueryRow(ctx, "SELECT max(created_at) FROM drizzle.__drizzle_migrations").Scan(&lastApplied); err != nil {
		return err
	}
	appliedNow := 0
	for _, f := range files {
		if lastApplied != nil && f.When <= *lastApplied {
			continue
		}
		if err := applyMigration(ctx, c, f); err != nil {
			return fmt.Errorf("مایگریشن %s: %w", f.Tag, err)
		}
		appliedNow++
	}
	if appliedNow > 0 {
		fmt.Printf("✅ %d مهاجرت تازه اعمال شد.\n", appliedNow)
	}

	var applied int
	if err := c.QueryRow(ctx, "SELECT count(*)::int FROM drizzle.__drizzle_migrations").Scan(&applied); err != nil {
		return err
	}
	fmt.Printf("✅ مهاجرت انجام شد: %d/%d مهاجرت در دفتر ثبت است.\n", applied, len(files))
	if applied < len(files) {
		return fmt.Errorf("ناهماهنگی: %d مهاجرت ثبت نشده — بررسی کنید", len(files)-applied)
	}
	fmt.Println("🏁 اسکیما در وضعیت مورد انتظار است.")
	fmt.Printf("⏱ مدت اجرا: %.1f ثانیه\n", time.Since(started).Seconds())
	return nil
}

// applyMigration runs one migration file and records it, in one transaction
// (drizzle splits on --> statement-breakpoint and runs the batch in a tx).
func applyMigration(ctx context.Context, c *pgx.Conn, f migrationFile) error {
	tx, err := c.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	for _, stmt := range strings.Split(f.SQL, "--> statement-breakpoint") {
		if strings.TrimSpace(stmt) == "" {
			continue
		}
		if _, err := tx.Exec(ctx, stmt); err != nil {
			return err
		}
	}
	if _, err := tx.Exec(ctx, "INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ($1,$2)", f.Hash, f.When); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

var redactRe = regexp.MustCompile(`(postgres(?:ql)?://[^:\s/@]+:)[^@\s]+@`)

func redactURL(text string) string { return redactRe.ReplaceAllString(text, "$1***@") }
