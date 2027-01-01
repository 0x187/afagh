package migrator

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
)

// afaghDumpRe matches pre-deploy backup dump file names.
var afaghDumpRe = regexp.MustCompile(`^afagh-.*\.dump$`)

// pgConnArgs splits DATABASE_URL into pg_dump/pg_restore arguments; the
// password travels only via PGPASSWORD, never argv or logs.
func pgConnArgs(rawURL string) (args []string, env []string, err error) {
	u, err := url.Parse(rawURL)
	if err != nil {
		return nil, nil, err
	}
	host := u.Hostname()
	if host == "" {
		host = "localhost"
	}
	port := u.Port()
	if port == "" {
		port = "5432"
	}
	user := "postgres"
	pass := ""
	if u.User != nil {
		user = u.User.Username()
		pass, _ = u.User.Password()
	}
	db := strings.TrimPrefix(u.Path, "/")
	if db == "" {
		db = "postgres"
	}
	args = []string{"-h", host, "-p", port, "-U", user, "-d", db}
	env = append(os.Environ(), "PGPASSWORD="+pass)
	return args, env, nil
}

func backupOutDir() (string, error) {
	candidates := []string{os.Getenv("AFAGH_BACKUP_DIR"), "/backups", filepath.Join(mustCwd(), "backups")}
	for _, dir := range candidates {
		if dir == "" {
			continue
		}
		if err := os.MkdirAll(dir, 0o755); err != nil {
			continue
		}
		probe := filepath.Join(dir, ".afagh-write-probe")
		if err := os.WriteFile(probe, []byte("x"), 0o600); err != nil {
			continue
		}
		_ = os.Remove(probe)
		return dir, nil
	}
	return "", errors.New("هیچ پوشهٔ نوشتنی برای پشتیبان پیدا نشد (AFAGH_BACKUP_DIR / /backups / ./backups)")
}

func mustCwd() string {
	wd, err := os.Getwd()
	if err != nil {
		return "."
	}
	return wd
}

func pgDumpMajor() (int, bool) {
	out, err := exec.Command("pg_dump", "--version").Output()
	if err != nil {
		return 0, false
	}
	m := regexp.MustCompile(`(\d+)\.\d+`).FindSubmatch(out)
	if m == nil {
		m = regexp.MustCompile(`\)\s*(\d+)`).FindSubmatch(out)
	}
	if m == nil {
		return 0, false
	}
	n, err := strconv.Atoi(string(m[1]))
	return n, err == nil
}

func serverMajor(ctx context.Context) (int, bool) {
	c, err := connect(ctx)
	if err != nil {
		return 0, false
	}
	defer c.Close(ctx)
	var v string
	if err := c.QueryRow(ctx, "SHOW server_version").Scan(&v); err != nil {
		return 0, false
	}
	n, err := strconv.Atoi(strings.SplitN(v, ".", 2)[0])
	return n, err == nil
}

func countPublicTables(ctx context.Context) int {
	c, err := connect(ctx)
	if err != nil {
		return -1
	}
	defer c.Close(ctx)
	var n int
	err = c.QueryRow(ctx, "SELECT count(*)::int FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'").Scan(&n)
	if err != nil {
		return -1
	}
	return n
}

// Backup is the port of scripts/backup-db.mjs (pre-deploy, fail-closed in
// the migrator image where AFAGH_REQUIRE_BACKUP=1).
func Backup(ctx context.Context) error {
	rawURL, err := databaseURL()
	if err != nil {
		return err
	}
	if os.Getenv("AFAGH_SKIP_BACKUP") == "1" {
		fmt.Println("⚠ AFAGH_SKIP_BACKUP=1 — پشتیبان‌گیری عمداً رد شد. مسئولیت با شماست.")
		return nil
	}
	dumpV, ok := pgDumpMajor()
	if !ok {
		if os.Getenv("AFAGH_REQUIRE_BACKUP") == "1" {
			return errors.New("pg_dump در ایمیج migrator یافت نشد — بدون ابزار پشتیبان، استقرار متوقف شد")
		}
		fmt.Println("⚠ pg_dump یافت نشد — پشتیبان‌گیری رد شد (در ایمیج migrator موجود است؛ فقط توسعه).")
		return nil
	}
	if srvV, ok := serverMajor(ctx); ok && dumpV < srvV {
		return fmt.Errorf("ناسازگاری نسخه: pg_dump نسخهٔ %d است ولی سرور PostgreSQL نسخهٔ %d — ایمیج migrator را دوباره بسازید", dumpV, srvV)
	}
	outDir, err := backupOutDir()
	if err != nil {
		return err
	}
	stamp := time.Now().UTC().Format("2006-01-02T15-04-05")
	file := filepath.Join(outDir, "afagh-"+stamp+".dump")
	args, env, err := pgConnArgs(rawURL)
	if err != nil {
		return err
	}
	cmd := exec.CommandContext(ctx, "pg_dump", append(args, "-Fc", "-f", file)...)
	cmd.Env = env
	cmd.Stdout, cmd.Stderr = os.Stdout, os.Stderr
	if err := cmd.Run(); err != nil {
		return fmt.Errorf("پشتیبان‌گیری ناموفق — استقرار متوقف شد: %s", redactURL(err.Error()))
	}

	publicTables := countPublicTables(ctx)
	listing, err := exec.CommandContext(ctx, "pg_restore", "--list", file).Output()
	if err != nil {
		_ = os.Remove(file)
		return fmt.Errorf("پشتیبان ساخته شد ولی راستی‌آزمایی نشد: %s", redactURL(err.Error()))
	}
	info, err := os.Stat(file)
	if err != nil {
		return err
	}
	bytes := info.Size()
	if publicTables > 0 && bytes < 4096 {
		_ = os.Remove(file)
		return fmt.Errorf("حجم غیرمنتظرهٔ کم برای %d جدول: %d بایت", publicTables, bytes)
	}
	if publicTables > 0 && len(listing) < 64 {
		_ = os.Remove(file)
		return errors.New("pg_restore --list خروجی ندارد (آرشیو خراب است)")
	}
	data, err := os.ReadFile(file)
	if err != nil {
		return err
	}
	sum := sha256.Sum256(data)
	sha := hex.EncodeToString(sum[:])
	if err := os.WriteFile(file+".sha256", []byte(fmt.Sprintf("%s  %s\n", sha, filepath.Base(file))), 0o600); err != nil {
		return err
	}
	if err := os.WriteFile(filepath.Join(outDir, "LATEST"), []byte(filepath.Base(file)+"\n"), 0o644); err != nil {
		return err
	}
	extra := ""
	if publicTables == 0 {
		extra = " · دیتابیس خالی بود — اندازهٔ کوچک طبیعی است"
	}
	fmt.Printf("✅ پشتیبان پیش از استقرار: %s (%.2fMB، sha256 %s…)%s\n", file, float64(bytes)/1048576, sha[:12], extra)

	keep, _ := strconv.Atoi(envOr("AFAGH_BACKUP_KEEP", "14"))
	if keep > 0 {
		entries, _ := os.ReadDir(outDir)
		var dumps []string
		for _, e := range entries {
			if afaghDumpRe.MatchString(e.Name()) {
				dumps = append(dumps, e.Name())
			}
		}
		sort.Sort(sort.Reverse(sort.StringSlice(dumps)))
		if len(dumps) > keep {
			for _, old := range dumps[keep:] {
				_ = os.Remove(filepath.Join(outDir, old))
				_ = os.Remove(filepath.Join(outDir, old+".sha256"))
			}
			fmt.Printf("   (retention) %d پشتیبان کهنه حذف شد — %d آخر نگه داشته شد\n", len(dumps)-keep, keep)
		}
	}
	return nil
}

// VerifyOptions mirrors verify-backup.mjs flags.
type VerifyOptions struct {
	File       string
	RestoreURL string
	RestoreDB  string
}

var verifyNeeds = []string{"users", "students", "staff", "enrollments", "financial_records", "electronic_documents"}

func findBackup(explicit string) string {
	if explicit != "" {
		return explicit
	}
	for _, dir := range []string{os.Getenv("AFAGH_BACKUP_DIR"), "/backups", filepath.Join(mustCwd(), "backups")} {
		if dir == "" {
			continue
		}
		if name, err := os.ReadFile(filepath.Join(dir, "LATEST")); err == nil {
			candidate := filepath.Join(dir, strings.TrimSpace(string(name)))
			if _, err := os.Stat(candidate); err == nil {
				return candidate
			}
		}
		entries, err := os.ReadDir(dir)
		if err != nil {
			continue
		}
		var dumps []string
		for _, e := range entries {
			if afaghDumpRe.MatchString(e.Name()) {
				dumps = append(dumps, e.Name())
			}
		}
		sort.Sort(sort.Reverse(sort.StringSlice(dumps)))
		if len(dumps) > 0 {
			return filepath.Join(dir, dumps[0])
		}
	}
	return ""
}

// VerifyBackup is the port of scripts/verify-backup.mjs (structural level,
// plus optional real restore drill).
func VerifyBackup(ctx context.Context, opts VerifyOptions) error {
	file := findBackup(opts.File)
	if file == "" {
		if os.Getenv("AFAGH_SKIP_BACKUP") == "1" || os.Getenv("AFAGH_MIGRATE_NO_BACKUP") == "1" {
			fmt.Println("⚠ پشتیبان‌گیری در این اجرا عمداً رد شده بود — راستی‌آزمایی معنا ندارد.")
			return nil
		}
		return errors.New("هیچ فایل پشتیبانی پیدا نشد (AFAGH_BACKUP_DIR / /backups / ./backups)")
	}
	info, err := os.Stat(file)
	if err != nil {
		return err
	}
	fmt.Printf("🔎 بررسی پشتیبان: %s (%.2fMB)\n", file, float64(info.Size())/1048576)

	if side, err := os.ReadFile(file + ".sha256"); err == nil {
		want := strings.Fields(string(side))
		data, err := os.ReadFile(file)
		if err != nil {
			return err
		}
		sum := sha256.Sum256(data)
		got := hex.EncodeToString(sum[:])
		if len(want) == 0 || want[0] != got {
			return errors.New("sha256 نمی‌خواند — فایل damaged است")
		}
		fmt.Printf("✓ sha256 مطابق فایل کنارآمد (%s…)\n", got[:12])
	} else {
		fmt.Println("⚠ فایل .sha256 کنار پشتیبان نیست — امضا بررسی نشد.")
	}

	listingBytes, err := exec.CommandContext(ctx, "pg_restore", "--list", file).Output()
	if err != nil {
		return fmt.Errorf("pg_restore نتوانست آرشیو را بخواند — این فایل قابل بازگردانی نیست: %s", redactURL(err.Error()))
	}
	tocRe := regexp.MustCompile(`^\d+;\s+\d+\s+\d+\s+`)
	var toc []string
	for _, line := range strings.Split(string(listingBytes), "\n") {
		if tocRe.MatchString(line) {
			toc = append(toc, tocRe.ReplaceAllString(line, ""))
		}
	}
	count := func(re string) int {
		n := 0
		r := regexp.MustCompile(re)
		for _, t := range toc {
			if r.MatchString(t) {
				n++
			}
		}
		return n
	}
	tables := count(`^TABLE\s`) - count(`^TABLE DATA\s`)
	tableData := count(`^TABLE DATA\s`)
	constraints := count(`^(FK |CHECK )?CONSTRAINT\s`)
	bytes := info.Size()
	if tables == 0 || tableData == 0 {
		if len(toc) == 0 && bytes <= 4096 {
			fmt.Println("⚠ پشتیبان از دیتابیس خالی است (نصب تازه) — قلم TOC ندارد و طبیعی است.")
		} else if len(toc) == 0 {
			return errors.New("خروجی pg_restore --list هیچ قلم قابل‌تحلیلی ندارد — فرمت آرشیو ناسازگار یا فایل خراب است")
		} else if bytes > 4096 {
			return fmt.Errorf("آرشیو %dKB حجم دارد ولی هیچ جدولی در آن نیست — قابل بازگردانی نیست", bytes/1024)
		} else if countPublicTables(ctx) <= 0 {
			return errors.New("آرشیو هیچ جدول یا داده‌ای ندارد — پشتیبان بی‌محتواست")
		} else {
			fmt.Println("⚠ پشتیبان بی‌محتواست (قبل از مهاجرت ساخته شد) ولی DB فعلی جدول دارد — طبیعی در نصب تازه.")
		}
	}
	fmt.Printf("✓ آرشیو سالم است: %d جدول · %d بخش داده · %d قید\n", tables, tableData, constraints)

	restoreURL := opts.RestoreURL
	if opts.RestoreDB != "" && restoreURL == "" {
		base, err := databaseURL()
		if err != nil {
			return err
		}
		u, err := url.Parse(base)
		if err != nil {
			return errors.New("DATABASE_URL قابل‌تحلیل نیست — از --restore-url استفاده کنید")
		}
		u.Path = "/" + strings.TrimPrefix(opts.RestoreDB, "/")
		restoreURL = u.String()
	}
	if restoreURL == "" {
		fmt.Println("ℹ برای اثبات کامل، --restore-url بدهید تا بازگردانی روی دیتابیس جدا هم آزموده شود.")
		fmt.Println("🏁 پشتیبان از نظر ساختاری قابل‌اتکا است.")
		return nil
	}
	return restoreDrill(ctx, file, restoreURL, opts.RestoreDB)
}

func restoreDrill(ctx context.Context, file, restoreURL, restoreDB string) error {
	srcURL, err := databaseURL()
	if err != nil {
		return err
	}
	scratch := restoreDB
	if scratch == "" {
		scratch = fmt.Sprintf("afagh_drill_%d", time.Now().Unix())
	}
	scratch = strings.TrimPrefix(scratch, "/")
	if !regexp.MustCompile(`^[A-Za-z0-9_]+$`).MatchString(scratch) {
		return errors.New("نام دیتابیس موقت نامعتبر است")
	}
	adminURL := restoreURL
	if u, err := url.Parse(restoreURL); err == nil {
		if src, err := url.Parse(srcURL); err == nil {
			u.Path = src.Path
		} else {
			u.Path = "/postgres"
		}
		adminURL = u.String()
	}
	admin, err := connectURL(ctx, adminURL)
	if err != nil {
		return err
	}
	defer admin.Close(ctx)
	_, _ = admin.Exec(ctx, "DROP DATABASE IF EXISTS "+scratch)
	if _, err := admin.Exec(ctx, "CREATE DATABASE "+scratch); err != nil {
		// may already exist with open connections; restore into it anyway
		fmt.Println("⚠ دیتابیس موقت ساخته نشد (شاید موجود است) — همان دوباره پر می‌شود.")
	}
	defer func() { _, _ = admin.Exec(ctx, "DROP DATABASE IF EXISTS "+scratch) }()

	targetURL := regexp.MustCompile(`/[^/?]+(\?.*)?$`).ReplaceAllString(restoreURL, "/"+scratch+"$1")
	args, env, err := pgConnArgs(targetURL)
	if err != nil {
		return err
	}
	fmt.Printf("… بازگردانی در %s\n", scratch)
	cmd := exec.CommandContext(ctx, "pg_restore", append([]string{"--no-owner", "--no-privileges"}, append(args, file)...)...)
	cmd.Env = env
	cmd.Stdout, cmd.Stderr = os.Stdout, os.Stderr
	if err := cmd.Run(); err != nil {
		return fmt.Errorf("بازگردانی ناموفق: %s", redactURL(err.Error()))
	}

	src, err := connectURL(ctx, srcURL)
	if err != nil {
		return err
	}
	defer src.Close(ctx)
	target, err := connectURL(ctx, targetURL)
	if err != nil {
		return err
	}
	defer target.Close(ctx)

	bad := 0
	for _, t := range verifyNeeds {
		var srcExists, tgtExists bool
		_ = src.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name=$1)", t).Scan(&srcExists)
		if !srcExists {
			continue
		}
		_ = target.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name=$1)", t).Scan(&tgtExists)
		if !tgtExists {
			fmt.Printf("❌ جدول «%s» در بازگردانی وجود ندارد\n", t)
			bad++
			continue
		}
		var a, b int64
		if err := src.QueryRow(ctx, fmt.Sprintf(`SELECT count(*)::bigint FROM "%s"`, t)).Scan(&a); err != nil {
			return err
		}
		if err := target.QueryRow(ctx, fmt.Sprintf(`SELECT count(*)::bigint FROM "%s"`, t)).Scan(&b); err != nil {
			return err
		}
		mark := "✓"
		if a != b {
			mark = "✗"
			bad++
		}
		fmt.Printf("%s %s: مبدأ %d · بازگردانی %d\n", mark, t, a, b)
	}
	rows, err := target.Query(ctx, `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
		WHERE n.nspname='public' AND c.relrowsecurity=true AND c.relname = ANY($1::text[])`, verifyNeeds)
	if err != nil {
		return err
	}
	var rlsTables []string
	for rows.Next() {
		var name string
		if err := rows.Scan(&name); err == nil {
			rlsTables = append(rlsTables, name)
		}
	}
	rows.Close()
	fmt.Printf("✓ RLS پس از بازگردانی فعال است روی: %s\n", strings.Join(rlsTables, ", "))
	if len(rlsTables) == 0 {
		fmt.Println("❌ هیچ‌یک از جدول‌های حساس پس از بازگردانی RLS ندارند")
		bad++
	}
	if bad > 0 {
		return fmt.Errorf("%d اختلاف در بازگردانی — پشتیبان قابل اتکا نیست", bad)
	}
	fmt.Println("🏁 DR drill موفق: داده و RLS پس از بازگردانی یکسان است.")
	return nil
}
