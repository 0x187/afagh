package migrator

import (
	"crypto/rand"
	"fmt"
	"os"
	"regexp"
	"strings"
)

// Secret policy — port of afagh-next/scripts/lib/secret-policy.mjs (the single
// source of truth for production secrets). Keep the thresholds identical.
const (
	MinLenDB     = 24 // database passwords (owner and restricted role)
	MinLenObject = 16 // MinIO root password
	MinHardLen   = 12 // absolute floor
	GeneratedLen = 32 // length of secrets we generate
)

var placeholderRe = regexp.MustCompile(`(?i)^(change_?me|replace_?me|set_?me|fill_?me|todo|your_?password|xxx+|yyy+)`)

var exactWeak = map[string]bool{"password123": true, "admin": true, "root": true, "pass": true}

var knownWeak = map[string]bool{
	"afagh": true, "afagh_app": true, "afagh-app-pass": true, "afagh-app-password": true,
	"afagh-secret": true, "postgres": true, "password": true, "123456": true,
	"secret": true, "minioadmin": true, "admin123": true, "test": true,
}

type secretCheck struct {
	OK     bool
	Weak   bool
	Short  bool
	Reason string
}

// checkSecret mirrors checkSecret in secret-policy.mjs.
func checkSecret(name, value string, minLen int, allowWeak, failOnShort bool) secretCheck {
	v := value
	if strings.TrimSpace(v) == "" {
		return secretCheck{Reason: fmt.Sprintf("%s خالی است — در .env مقدار تصادفی قوی بگذارید (make env)", name)}
	}
	if placeholderRe.MatchString(strings.TrimSpace(v)) {
		if allowWeak {
			return secretCheck{OK: true, Weak: true, Reason: fmt.Sprintf("%s مقدار نمونه است — فقط برای توسعهٔ محلی قابل قبول", name)}
		}
		return secretCheck{Reason: fmt.Sprintf("%s هنوز مقدار نمونه است — باید عوض شود", name)}
	}
	low := strings.ToLower(strings.TrimSpace(v))
	if knownWeak[low] || exactWeak[low] {
		if allowWeak {
			return secretCheck{OK: true, Weak: true, Reason: fmt.Sprintf("%s پیش‌فرض ضعیف توسعه است (ALLOW_WEAK_SECRETS=1)", name)}
		}
		return secretCheck{Reason: fmt.Sprintf("%s یکی از پیش‌فرض‌های ضعیف شناخته‌شده است — در پروداکشن پذیرفته نمی‌شود", name)}
	}
	if len(v) < MinHardLen {
		return secretCheck{Reason: fmt.Sprintf("%s بیش از حد کوتاه است (%d کاراکتر؛ کف مطلق %d)", name, len(v), MinHardLen)}
	}
	if len(v) < minLen {
		if allowWeak {
			return secretCheck{OK: true, Short: true, Reason: fmt.Sprintf("%s کوتاه‌تر از توصیهٔ سیاست است (%d<%d) — فقط با ALLOW_WEAK_SECRETS=1", name, len(v), minLen)}
		}
		where := "لایهٔ اجرایی"
		if failOnShort {
			where = "دروازهٔ پروداکشن"
		}
		return secretCheck{Reason: fmt.Sprintf("%s کوتاه است (%d کاراکتر؛ حداقل %d) — %s", name, len(v), minLen, where)}
	}
	run := 1
	for i := 1; i < len(v); i++ {
		if v[i] == v[i-1] {
			run++
			if run >= 4 {
				return secretCheck{Reason: fmt.Sprintf("%s تکرار چهارتایی کاراکتر دارد — ضعیف است", name)}
			}
		} else {
			run = 1
		}
	}
	return secretCheck{OK: true}
}

// GenerateSecret mirrors generateSecret: readable alphabet without x/X/y/Y so
// a generated secret can never trip the placeholder prefixes.
func GenerateSecret(length int) string {
	if length <= 0 {
		length = GeneratedLen
	}
	const alphabet = "abcdefghijkmnopqrstuvwzABCDEFGHJKLMNPQRSTUVWZ23456789"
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

// CheckProdEnv mirrors checkProdEnv for the operator gate (make check-env).
func CheckProdEnv(getenv func(string) string, allowWeak bool) []string {
	var errs []string
	one := func(name string, minLen int) {
		if r := checkSecret(name, getenv(name), minLen, allowWeak, true); !r.OK {
			errs = append(errs, r.Reason)
		}
	}
	one("POSTGRES_PASSWORD", MinLenDB)
	one("AFAGH_APP_DB_PASSWORD", MinLenDB)
	one("MINIO_ROOT_PASSWORD", MinLenObject)
	return errs
}

// CheckEnvCmd is the operator production-secret gate (make check-env).
func CheckEnvCmd() error {
	allowWeak := os.Getenv("ALLOW_WEAK_SECRETS") == "1"
	errs := CheckProdEnv(os.Getenv, allowWeak)
	if len(errs) > 0 {
		for _, e := range errs {
			fmt.Println("✖ " + e)
		}
		return fmt.Errorf("%d سکرت پروداکشن رد شد", len(errs))
	}
	fmt.Println("✓ سکرت‌های پروداکشن با سیاست سازگارند.")
	return nil
}
