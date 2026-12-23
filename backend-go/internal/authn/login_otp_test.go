package authn

import (
	"context"
	"testing"
)

func TestLoginOTPCore(t *testing.T) {
	if HashLoginOTP(1, "123456") == HashLoginOTP(2, "123456") {
		t.Fatal("hash must be bound to the user id")
	}
	if HashLoginOTP(1, "123456") == HashResetOTP(1, "123456") {
		t.Fatal("login OTP hash must differ from password-reset hash")
	}
	if !loginOTPHashEquals(HashLoginOTP(1, "123456"), HashLoginOTP(1, "123456")) {
		t.Fatal("hash equality failed")
	}
	if loginOTPHashEquals(HashLoginOTP(1, "123456"), HashLoginOTP(1, "654321")) {
		t.Fatal("different codes must not match")
	}
	if !IsLoginOTPFormat("۱۲۳۴۵۶") || IsLoginOTPFormat("12345") || IsLoginOTPFormat("12345a") {
		t.Fatal("format check drifted")
	}
	got := LoginOTPChannels([]string{"SMS", "INAPP", "bale", "BALE", "telegram", ""})
	if len(got) != 2 || got[0] != "BALE" || got[1] != "TELEGRAM" {
		t.Fatalf("channels: %v", got)
	}
}

type otpSettings struct{ v string }

func (o otpSettings) GetNumber(context.Context, string, float64) float64 { return 30 }
func (o otpSettings) Get(context.Context, string) (string, error)        { return o.v, nil }

func TestLoginOTPEnabledSetting(t *testing.T) {
	if !(&Service{}).LoginOTPEnabled(context.Background()) {
		t.Fatal("no settings ⇒ enabled (Next default)")
	}
	if (&Service{Settings: otpSettings{v: "false"}}).LoginOTPEnabled(context.Background()) {
		t.Fatal("setting off ⇒ disabled")
	}
	if !(&Service{Settings: otpSettings{v: "true"}}).LoginOTPEnabled(context.Background()) {
		t.Fatal("setting on ⇒ enabled")
	}
}
