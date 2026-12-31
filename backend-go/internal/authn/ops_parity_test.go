package authn

import "testing"

func TestDemoGateFailClosed(t *testing.T) {
	t.Setenv("AFAGH_DEMO_MODE", "1")
	t.Setenv("NODE_ENV", "production")
	if DemoMode() || IsDemoNationalCode("0000000001") {
		t.Fatal("demo enabled in production")
	}
	t.Setenv("NODE_ENV", "development")
	if !DemoMode() || !IsDemoNationalCode("0000000001") {
		t.Fatal("demo opt-in rejected")
	}
	if IsDemoNationalCode("1234567890") {
		t.Fatal("real-looking code treated as demo")
	}
	t.Setenv("AFAGH_DEMO_LOCK", "1")
	if DemoMode() {
		t.Fatal("demo lock ignored")
	}
}

func TestDemoAccountKind(t *testing.T) {
	cases := map[string]string{
		"0000000001": "ADMIN",
		"0011111111": "PROFESSOR",
		"1010101010": "STUDENT",
		"0055555555": "STAFF",
		"9999999999": "",
	}
	for nc, want := range cases {
		if got := DemoAccountKind(nc); got != want {
			t.Errorf("%s kind %q, want %q", nc, got, want)
		}
	}
}
