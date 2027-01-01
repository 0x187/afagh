package authn

import "testing"

func TestCheckNewPassword(t *testing.T) {
	if msg := CheckNewPassword("short", 10, nil); msg == "" {
		t.Fatal("short password accepted")
	}
	if msg := CheckNewPassword("1234567890", 10, nil); msg != "این رمز خیلی رایج یا قابل حدس است؛ رمز دیگری انتخاب کنید." {
		t.Fatalf("common: %q", msg)
	}
	if msg := CheckNewPassword("abcdefghij", 10, nil); msg == "" {
		t.Fatal("common alpha accepted")
	}
	if msg := CheckNewPassword("Xy9!kQ2#mZ8p", 12, []string{"0012345678"}); msg != "" {
		t.Fatalf("strong rejected: %q", msg)
	}
	if msg := CheckNewPassword("pass0012345678x", 10, []string{"0012345678"}); msg != "رمز نباید شامل کد ملی یا شناسهٔ کاربری شما باشد." {
		t.Fatalf("identifier: %q", msg)
	}
}

func TestNormalizeMobileAndHashResetOTP(t *testing.T) {
	if got := NormalizeMobile("۰۹۱۲ 345-6789"); got != "09123456789" {
		t.Fatalf("mobile %q", got)
	}
	if HashResetOTP(7, "123456") == HashResetOTP(8, "123456") {
		t.Fatal("otp hash must bind user id")
	}
	first := HashResetOTP(7, "123456")
	second := HashResetOTP(7, "123456")
	if first != second {
		t.Fatal("otp hash must be deterministic")
	}
}
