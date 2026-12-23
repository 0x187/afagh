package authn

import (
	"fmt"
	"strings"
)

// ═══ Password policy — port of lib/password-policy.ts ═══

const (
	PasswordMaxLength        = 128
	PasswordMinLengthStudent = 10
	PasswordMinLengthStaff   = 12
)

var commonPasswords = map[string]bool{
	"1234567890": true, "0123456789": true, "9876543210": true, "1234567891": true,
	"12345678901": true, "123456789012": true, "1111111111": true, "0000000000": true,
	"2222222222": true, "1212121212": true, "1122334455": true, "1234512345": true,
	"password": true, "password1": true, "password12": true, "password123": true,
	"passw0rd": true, "p@ssword": true, "p@ssw0rd": true, "qwertyuiop": true,
	"qwerty1234": true, "qwerty123456": true, "asdfghjkl": true, "abcdefghij": true,
	"abc123456789": true, "iloveyou": true, "letmein123": true, "welcome123": true,
	"changeme": true, "changeme1": true, "administrator": true, "afagh1234": true,
	"afagh12345": true, "afagh123456": true, "afagh@1234": true, "afagh@123456": true,
	"afaghafagh": true, "sanjesh1404": true, "sanjesh1405": true, "tehran1234": true,
	"iran123456": true, "iran1234567": true,
}

func isSequentialOrRepeated(s string) bool {
	runes := []rune(s)
	if len(runes) == 0 {
		return false
	}
	allSame := true
	for _, r := range runes[1:] {
		if r != runes[0] {
			allSame = false
		}
	}
	if allSame {
		return true
	}
	digits := make([]int, 0, len(s))
	for _, r := range s {
		if r < '0' || r > '9' {
			return false
		}
		digits = append(digits, int(r-'0'))
	}
	if len(digits) < 2 {
		return false
	}
	step := digits[1] - digits[0]
	if step != 1 && step != -1 {
		return false
	}
	for i := 1; i < len(digits); i++ {
		if digits[i]-digits[i-1] != step {
			return false
		}
	}
	return true
}

func faNumber(n int) string {
	s := fmt.Sprint(n)
	var b strings.Builder
	for _, r := range s {
		b.WriteRune('۰' + (r - '0'))
	}
	return b.String()
}

// CheckNewPassword returns the policy error message, or "" when acceptable.
func CheckNewPassword(rawPassword string, minLength int, identifiers []string) string {
	pw := strings.TrimSpace(rawPassword)
	if len([]rune(pw)) < minLength {
		return fmt.Sprintf("رمز جدید باید حداقل %s کاراکتر باشد.", faNumber(minLength))
	}
	if len([]rune(pw)) > PasswordMaxLength {
		return fmt.Sprintf("رمز جدید باید حداکثر %s کاراکتر باشد.", faNumber(PasswordMaxLength))
	}
	lower := strings.ToLower(pw)
	if commonPasswords[lower] || isSequentialOrRepeated(pw) {
		return "این رمز خیلی رایج یا قابل حدس است؛ رمز دیگری انتخاب کنید."
	}
	for _, id := range identifiers {
		idv := strings.ToLower(strings.TrimSpace(id))
		if idv != "" && strings.Contains(lower, idv) {
			return "رمز نباید شامل کد ملی یا شناسهٔ کاربری شما باشد."
		}
	}
	return ""
}
