package logger

import (
	"strings"
	"testing"
)

func TestMaskSecretsAndString(t *testing.T) {
	out := MaskSecrets(Fields{
		"password":     "hunter2",
		"nationalCode": "0012345678",
		"note":         "تماس 09123456789 یا a@b.example.com",
		"nested":       map[string]any{"token": "abc", "count": 3},
		"dsn":          "postgres://afagh:s3cret@db:5432/afagh_db",
	}).(map[string]any)
	if out["password"] != opsMask || out["nationalCode"] != opsMask {
		t.Fatalf("secret keys not masked: %v", out)
	}
	note := out["note"].(string)
	if strings.Contains(note, "09123456789") || strings.Contains(note, "a@b.example.com") {
		t.Fatalf("PII leaked in note: %s", note)
	}
	if out["nested"].(map[string]any)["token"] != opsMask {
		t.Fatal("nested token not masked")
	}
	if strings.Contains(out["dsn"].(string), "s3cret") {
		t.Fatalf("DSN password leaked: %s", out["dsn"])
	}
}

func TestSignAlertBody(t *testing.T) {
	if SignAlertBody("short", "2027-01-01T00:00:00Z", []byte("{}")) != "" {
		t.Fatal("weak secret produced a signature")
	}
	sig := SignAlertBody(strings.Repeat("k", 32), "2027-01-01T00:00:00Z", []byte("{}"))
	if !strings.HasPrefix(sig, "sha256=") || len(sig) != len("sha256=")+64 {
		t.Fatalf("bad signature shape: %s", sig)
	}
	if sig == SignAlertBody(strings.Repeat("k", 32), "2027-01-01T00:00:01Z", []byte("{}")) {
		t.Fatal("timestamp not bound into signature")
	}
}

func TestAlertDisabledByDefault(t *testing.T) {
	ConfigureAlert(AlertConfig{})
	if AlertEnabled() {
		t.Fatal("alert enabled without webhook")
	}
	AlertError("boom", Fields{"password": "x"}) // must not panic/block
}
