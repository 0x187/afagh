// ═══ Safe Exam Browser contract (port of online-exam-seb.ts) ═══
package onlineexam

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"regexp"
	"strconv"
	"strings"
)

const (
	SebHeaderConfigKey      = "X-SafeExamBrowser-ConfigKeyHash"
	SebHeaderRequestHash    = "X-SafeExamBrowser-RequestHash"
	SebHeaderBrowserExamKey = "X-SafeExamBrowser-Browser-Exam-Key"
)

// SebSecret: AFAGH_SEB_SECRET; fail-closed in production (NODE_ENV=production
// in TS; here AFAGH_ENV/APP_ENV=production or AFAGH_PRODUCTION=1).
func SebSecret() (string, error) {
	if s := strings.TrimSpace(os.Getenv("AFAGH_SEB_SECRET")); s != "" {
		return s, nil
	}
	if os.Getenv("AFAGH_ENV") == "production" || os.Getenv("APP_ENV") == "production" ||
		os.Getenv("NODE_ENV") == "production" || os.Getenv("AFAGH_PRODUCTION") == "1" {
		return "", errors.New("AFAGH_SEB_SECRET تنظیم نشده است؛ قفل مرورگر در حالت STRICT بدون آن قابل صدور نیست.")
	}
	return "afagh-dev-seb-secret-not-for-production", nil
}

func hmacHex(secret, label string) string {
	h := hmac.New(sha256.New, []byte(secret))
	h.Write([]byte(label))
	return hex.EncodeToString(h.Sum(nil))
}

func DeriveExamKeys(examID int64) (configKey, examKey string, err error) {
	if examID <= 0 {
		return "", "", errors.New("شناسهٔ آزمون برای مشتق‌سازی کلید نامعتبر است.")
	}
	secret, err := SebSecret()
	if err != nil {
		return "", "", err
	}
	return hmacHex(secret, fmt.Sprintf("seb:config:%d", examID)),
		hmacHex(secret, fmt.Sprintf("seb:exam:%d", examID)), nil
}

func HashKey(key string) string {
	h := sha256.Sum256([]byte(key))
	return hex.EncodeToString(h[:])
}

func SafeEqualHex(a, b string) bool {
	if a == "" || b == "" || len(a) != len(b) {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(strings.ToLower(a)), []byte(strings.ToLower(b))) == 1
}

func GenerateQuitPassword() string {
	buf := make([]byte, 16)
	_, _ = rand.Read(buf)
	var digits []byte
	for _, b := range buf {
		digits = append(digits, byte('0'+b%10))
	}
	var groups []string
	for i := 0; i < 16; i += 4 {
		groups = append(groups, string(digits[i:i+4]))
	}
	return strings.Join(groups, "-")
}

func QuitPasswordHash(password string) string { return HashKey(password) }

func ComputeRequestHash(examKey, url string, body []byte) string {
	h := hmac.New(sha256.New, []byte(examKey))
	h.Write([]byte(url))
	if len(body) > 0 {
		h.Write(body)
	}
	return base64.StdEncoding.EncodeToString(h.Sum(nil))
}

var sebUARe = regexp.MustCompile(`(?i)SafeExamBrowser`)

func LooksLikeSeb(ua string) bool { return sebUARe.MatchString(ua) }

type SebVerifyResult struct {
	OK       bool
	Reason   string // OK | NOT_STRICT | MISSING_HEADERS | CONFIG_MISMATCH | REQUEST_MISMATCH
	Severity string
	Detail   string
}

func VerifySebRequest(providedConfig, providedRequest string, examID int64, url string, body []byte,
	storedConfigKeyHash, storedExamKeyHash, lockdownLevel string) (SebVerifyResult, error) {
	if lockdownLevel != "STRICT" {
		return SebVerifyResult{OK: true, Reason: "NOT_STRICT", Severity: "INFO"}, nil
	}
	if providedConfig == "" || providedRequest == "" {
		return SebVerifyResult{Reason: "MISSING_HEADERS", Severity: "WARN",
			Detail: "درخواست از مرورگر عادی (بدون هدرهای SEB) در آزمون با قفل سخت."}, nil
	}
	configKey, examKey, err := DeriveExamKeys(examID)
	if err != nil {
		return SebVerifyResult{}, err
	}
	expectedConfig := storedConfigKeyHash
	if expectedConfig == "" {
		expectedConfig = HashKey(configKey)
	}
	if !SafeEqualHex(providedConfig, expectedConfig) {
		return SebVerifyResult{Reason: "CONFIG_MISMATCH", Severity: "HIGH",
			Detail: "هش کلید کانفیگ با کانفیگ صادرشدهٔ این آزمون نمی‌خواند."}, nil
	}
	expectedExamKeyHash := storedExamKeyHash
	if expectedExamKeyHash == "" {
		expectedExamKeyHash = HashKey(examKey)
	}
	if !SafeEqualHex(HashKey(examKey), expectedExamKeyHash) {
		return SebVerifyResult{Reason: "CONFIG_MISMATCH", Severity: "HIGH",
			Detail: "کلید آزمون با هش ثبت‌شده نمی‌خواند (چرخش راز یا کانفیگ منقضی)."}, nil
	}
	candidates := []string{url, strings.SplitN(url, "?", 2)[0]}
	bodies := [][]byte{{}}
	if len(body) > 0 {
		bodies = [][]byte{body}
	}
	for _, c := range candidates {
		for _, b := range bodies {
			expected := ComputeRequestHash(examKey, c, b)
			eb, e1 := base64.StdEncoding.DecodeString(expected)
			pb, e2 := base64.StdEncoding.DecodeString(providedRequest)
			if e1 == nil && e2 == nil && len(eb) > 0 && len(eb) == len(pb) &&
				subtle.ConstantTimeCompare(eb, pb) == 1 {
				return SebVerifyResult{OK: true, Reason: "OK", Severity: "INFO"}, nil
			}
		}
	}
	return SebVerifyResult{Reason: "REQUEST_MISMATCH", Severity: "HIGH",
		Detail: "هش درخواست با URL/بدنهٔ همین درخواست نمی‌خواند."}, nil
}

func xmlEscape(s string) string {
	r := strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;", `"`, "&quot;", "'", "&apos;")
	return r.Replace(s)
}

func BuildSebConfigXML(examID int64, examTitle, startURL, allowedOrigin, hashedQuitPassword string) (string, error) {
	configKey, examKey, err := DeriveExamKeys(examID)
	if err != nil {
		return "", err
	}
	adminBuf := make([]byte, 32)
	_, _ = rand.Read(adminBuf)
	unknownAdminPassword := hex.EncodeToString(adminBuf)

	var lines []string
	str := func(key, value string) {
		lines = append(lines, "  <key>"+xmlEscape(key)+"</key>", "  <string>"+xmlEscape(value)+"</string>")
	}
	boolean := func(key string, value bool) {
		v := "false"
		if value {
			v = "true"
		}
		lines = append(lines, "  <key>"+xmlEscape(key)+"</key>", "  <"+v+"/>")
	}
	integer := func(key string, value int) {
		lines = append(lines, "  <key>"+xmlEscape(key)+"</key>", "  <integer>"+strconv.Itoa(value)+"</integer>")
	}

	lines = append(lines,
		`<?xml version="1.0" encoding="UTF-8"?>`,
		`<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">`,
		`<plist version="1.0">`,
		`<dict>`,
		`  <!-- ═══ آزمون آنلاین افق — کانفیگ قفل مرورگر ═══ -->`,
		fmt.Sprintf("  <!-- exam: %s (#%d) -->", xmlEscape(examTitle), examID),
	)
	str("startURL", startURL)
	str("configKey", configKey)
	boolean("sendBrowserExamKey", true)
	str("browserExamKey", examKey)
	str("hashedAdminPassword", HashKey(unknownAdminPassword))
	boolean("allowQuit", hashedQuitPassword != "")
	if hashedQuitPassword != "" {
		str("hashedQuitPassword", hashedQuitPassword)
		str("quitURLConfirmMessage", "خروج از آزمون فقط با گذرواژهٔ مراقب ممکن است.")
	}
	str("quitURL", "")
	boolean("allowSwitchToApplications", false)
	boolean("allowFlashFullscreen", false)
	boolean("browserWindowAllowReload", false)
	boolean("showTaskBar", false)
	boolean("enableBrowserWindowToolbar", false)
	boolean("allowSpellCheck", false)
	boolean("allowDictionaryLookup", false)
	boolean("allowScreenSharing", false)
	boolean("enablePrintScreen", false)
	boolean("allowPrinting", false)
	boolean("enableJava", false)
	boolean("enablePlugIns", false)
	boolean("enableFind", false)
	boolean("allowDeveloperConsole", false)
	boolean("allowDownloads", false)
	boolean("allowUploads", true)
	boolean("enableZoomText", true)
	boolean("enableZoomPage", true)
	integer("zoomMode", 0)
	boolean("activateURLFiltering", true)
	boolean("filterEmbeddedObjects", true)
	lines = append(lines,
		"  <key>URLFilterRules</key>",
		"  <array>",
		"    <dict>",
		"      <key>action</key>",
		"      <integer>1</integer>",
		"      <key>active</key>",
		"      <true/>",
		"      <key>expression</key>",
		"      <string>"+xmlEscape(allowedOrigin)+"</string>",
		"      <key>regex</key>",
		"      <false/>",
		"    </dict>",
		"  </array>",
		"  <key>permittedProcesses</key>",
		"  <array/>",
		"</dict>",
		"</plist>",
		"",
	)
	return strings.Join(lines, "\n"), nil
}

var sebFilenameRe = regexp.MustCompile(`[\\/:*?"<>|\x00-\x1f]`)
var spaceRunRe = regexp.MustCompile(`\s+`)

func SebConfigFilename(examID int64, examTitle string) string {
	slug := sebFilenameRe.ReplaceAllString(examTitle, " ")
	slug = spaceRunRe.ReplaceAllString(slug, "-")
	runes := []rune(slug)
	if len(runes) > 60 {
		runes = runes[:60]
	}
	slug = strings.TrimSpace(string(runes))
	if slug != "" {
		return fmt.Sprintf("exam-%d-%s.seb", examID, slug)
	}
	return fmt.Sprintf("exam-%d.seb", examID)
}
