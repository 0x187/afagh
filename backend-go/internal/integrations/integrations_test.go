package integrations

import (
	"context"
	"testing"
)

type fakeSettings map[string]string

func (f fakeSettings) Get(_ context.Context, key string) (string, error) { return f[key], nil }

func TestBuiltinConfiguredFlags(t *testing.T) {
	defs := Builtin(context.Background(), fakeSettings{
		"KYC_BASE_URL": "https://kyc.example.ir",
	})
	byName := map[string]ServiceDef{}
	for _, d := range defs {
		byName[d.ServiceName] = d
	}
	kyc := byName["CIVIL_REGISTRY_KYC"]
	if !kyc.Configured || kyc.SettingKey != "KYC_BASE_URL" || kyc.SampleEndpoint != "/verify-national-id" {
		t.Fatalf("kyc=%+v", kyc)
	}
	sh := byName["SHAPARAK_PAYMENT"]
	if sh.Configured || sh.SettingKey != "SHAPARAK_BASE_URL" {
		t.Fatalf("shaparak must report missing config: %+v", sh)
	}
	if len(defs) != 4 {
		t.Fatalf("defs=%d", len(defs))
	}
}
