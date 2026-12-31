package migrator

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"backend-go/internal/authn"
	"backend-go/internal/pii"
)

// AdminOptions mirrors create-admin.mjs flags.
type AdminOptions struct {
	NationalCode  string
	Name          string
	Role          string
	Password      string
	Show          bool
	Reset         bool
	NoForceChange bool
	AllowWeak     bool
	CredFile      string
}

func randomAdminPassword(length int) string {
	const alphabet = "abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!@#$%"
	b := make([]byte, length)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	out := make([]byte, length)
	for i := range b {
		out[i] = alphabet[int(b[i])%len(alphabet)]
	}
	return string(out)
}

// CreateAdmin ports scripts/create-admin.mjs: random strong password,
// mustChangePassword, credential file 0600, PII envelope + blind index.
// The password hash uses the Go v2 format (OWASP scrypt parameters).
func CreateAdmin(ctx context.Context, opts AdminOptions) error {
	if opts.NationalCode == "" {
		opts.NationalCode = "1000000001"
	}
	if opts.Name == "" {
		opts.Name = "مدیر سامانه"
	}
	if opts.Role == "" {
		opts.Role = "ADMIN"
	}
	if opts.CredFile == "" {
		opts.CredFile = os.Getenv("AFAGH_CREDENTIAL_FILE")
	}
	if opts.CredFile == "" {
		opts.CredFile = filepath.Join(mustCwd(), ".afagh-admin-credential")
	}
	password := opts.Password
	if password == "" {
		password = randomAdminPassword(24)
	}
	if len(password) < 12 && !opts.AllowWeak {
		return errors.New("رمز داده‌شده کوتاه است (حداقل ۱۲). برای تست از --allow-weak استفاده کنید")
	}
	forceChange := !opts.NoForceChange

	c, err := connect(ctx)
	if err != nil {
		return err
	}
	defer c.Close(ctx)

	var roleID int64
	if err := c.QueryRow(ctx, "SELECT id FROM roles WHERE code=$1", opts.Role).Scan(&roleID); err != nil {
		return fmt.Errorf("نقش «%s» در جدول roles نیست — اول seed-base را اجرا کنید", opts.Role)
	}
	parts := strings.Fields(opts.Name)
	firstName := parts[0]
	lastName := "—"
	if len(parts) > 1 {
		lastName = strings.Join(parts[1:], " ")
	}

	enc, err := pii.EncryptPii(opts.NationalCode)
	if err != nil {
		return err
	}
	blind, err := pii.BlindIndex(opts.NationalCode, "users.nationalCode")
	if err != nil {
		return err
	}
	hash, err := authn.HashPassword(password)
	if err != nil {
		return err
	}
	force := 0
	if forceChange {
		force = 1
	}

	var userID int64
	existing := c.QueryRow(ctx, `SELECT id FROM users WHERE "nationalCodeBlindIndex"=$1`, blind).Scan(&userID) == nil
	if existing {
		if !opts.Reset {
			return fmt.Errorf("کاربری با کد ملی %s از قبل هست. برای چرخش رمز: --reset", opts.NationalCode)
		}
		if _, err := c.Exec(ctx, `UPDATE users SET "passwordHash"=$1, "mustChangePassword"=$2, "isActive"=1 WHERE id=$3`, hash, force, userID); err != nil {
			return err
		}
	} else {
		if err := c.QueryRow(ctx, `INSERT INTO users ("nationalCodeEnc","nationalCodeBlindIndex","firstName","lastName","passwordHash","isActive","mustChangePassword")
			VALUES ($1,$2,$3,$4,$5,1,$6) RETURNING id`, enc, blind, firstName, lastName, hash, force).Scan(&userID); err != nil {
			return err
		}
	}
	if _, err := c.Exec(ctx, `INSERT INTO user_roles ("userId","roleId") VALUES ($1,$2) ON CONFLICT DO NOTHING`, userID, roleID); err != nil {
		return err
	}
	if _, err := c.Exec(ctx, `DELETE FROM sessions WHERE "userId"=$1`, userID); err != nil {
		return err
	}
	if _, err := c.Exec(ctx, `INSERT INTO staff ("userId","staffCode","staffType","isActive") VALUES ($1,$2,'اداری',1)
		ON CONFLICT ("userId") DO NOTHING`, userID, fmt.Sprintf("ADMIN-%d", userID)); err != nil {
		return err
	}

	body := fmt.Sprintf("# ساخته‌شده: %s\n# یک‌بار بخوانید و این فایل را پاک کنید:  rm %s\nNATIONAL_CODE=%s\nPASSWORD=%s\nROLE=%s\nFORCE_PASSWORD_CHANGE=%d\n",
		time.Now().UTC().Format(time.RFC3339), opts.CredFile, opts.NationalCode, password, opts.Role, force)
	if err := os.WriteFile(opts.CredFile, []byte(body), 0o600); err != nil {
		return err
	}
	_ = os.Chmod(opts.CredFile, 0o600)

	fmt.Printf("✅ حساب «%s» (کد ملی %s) با نقش %s آماده شد · userId=%d\n", opts.Name, opts.NationalCode, opts.Role, userID)
	fmt.Printf("   رمز در %s (chmod 600) — بعد از اولین ورود این فایل را پاک کنید.\n", opts.CredFile)
	if forceChange {
		fmt.Println("   اولین ورود، تغییر رمز اجباری است (صفحهٔ «تغییر رمز»).")
	}
	if opts.Show {
		fmt.Println("\n⚠ فقط برای اپراتور — در لاگ/CI نگهش ندارید:")
		fmt.Printf("   کد ملی: %s\n", opts.NationalCode)
		fmt.Printf("   رمز   : %s\n", password)
	}
	if len(password) < MinLenDB {
		fmt.Printf("⚠ رمز کوتاه‌تر از سیاست پروداکشن (%d) است — تغییر اجباری آن را در اولین ورود حل می‌کند.\n", MinLenDB)
	}
	return nil
}
