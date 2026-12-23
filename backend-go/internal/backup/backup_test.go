package backup

import "testing"

func TestRequiredEnvKeysNamesOnly(t *testing.T) {
	found := false
	for _, k := range RequiredEnvKeys {
		if k == "APP_PORT" {
			found = true
		}
		if k == "" {
			t.Fatal("empty env name")
		}
	}
	if !found {
		t.Fatal("APP_PORT missing from requiredEnv manifest list")
	}
	if len(RequiredEnvKeys) != 19 {
		t.Fatalf("want 19 names (Next REQUIRED_ENV_KEYS), got %d", len(RequiredEnvKeys))
	}
}
