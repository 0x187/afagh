package payment

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"backend-go/internal/settings"
)

func TestMockAdapter(t *testing.T) {
	a := mockAdapter{}
	res := a.Start(context.Background(), StartRequest{
		Amount: 1000, OrderID: "42", CallbackURL: "https://x.example/api/payment/callback"})
	if !res.OK || res.Authority != "MOCK-42" || !strings.Contains(res.RedirectURL, "Authority=MOCK-42") {
		t.Fatalf("mock start: %+v", res)
	}
	if v := a.Verify(context.Background(), "MOCK-42", 1000, "OK"); !v.OK {
		t.Fatalf("mock verify: %+v", v)
	}
	if res := a.Start(context.Background(), StartRequest{Amount: 0, OrderID: "1", CallbackURL: "https://x"}); res.OK {
		t.Fatal("zero amount must fail")
	}
}

func TestZarinpalAdapterAgainstFakeGateway(t *testing.T) {
	var gotBody map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewDecoder(r.Body).Decode(&gotBody)
		w.Header().Set("Content-Type", "application/json")
		switch {
		case strings.HasSuffix(r.URL.Path, "/request.json"):
			_, _ = w.Write([]byte(`{"data":{"code":100,"authority":"AUTH-1"}}`))
		case strings.HasSuffix(r.URL.Path, "/verify.json"):
			_, _ = w.Write([]byte(`{"data":{"code":100,"ref_id":98765,"card_pan":"6037991234567890"}}`))
		default:
			w.WriteHeader(404)
		}
	}))
	defer srv.Close()

	svc := &Service{Settings: settings.New(nil, settings.PhaseOneDefs)}
	sandbox := true
	a := &zarinpalAdapter{svc: svc, baseOverride: srv.URL,
		cfg: GatewayConfig{MerchantID: "fake-merchant-id", IsSandbox: &sandbox}}
	res := a.Start(context.Background(), StartRequest{
		Amount: 50000, Description: "شهریه", OrderID: "7",
		CallbackURL: "https://afagh.example.ir/api/payment/callback"})
	if !res.OK || res.Authority != "AUTH-1" || !strings.Contains(res.RedirectURL, "/pg/StartPay/AUTH-1") {
		t.Fatalf("zarinpal start: %+v", res)
	}
	if gotBody["merchant_id"] != "fake-merchant-id" || gotBody["amount"] != float64(50000) {
		t.Fatalf("request body wrong: %v", gotBody)
	}
	v := a.Verify(context.Background(), "AUTH-1", 50000, "OK")
	if !v.OK || v.RefID != "98765" || v.CardPan == "" {
		t.Fatalf("zarinpal verify: %+v", v)
	}
	if v := a.Verify(context.Background(), "AUTH-1", 50000, "NOK"); v.OK || v.Status != "NOK" {
		t.Fatalf("NOK must short-circuit: %+v", v)
	}
}

func TestZarinpalUnconfiguredAndRedaction(t *testing.T) {
	svc := &Service{Settings: settings.New(nil, settings.PhaseOneDefs)}
	a := &zarinpalAdapter{svc: svc}
	if a.IsConfigured(context.Background()) {
		t.Fatal("no merchant → unconfigured")
	}
	if res := a.Start(context.Background(), StartRequest{Amount: 1, CallbackURL: "https://x"}); res.OK {
		t.Fatal("unconfigured start must fail closed")
	}
	if got := redact("merchant fake-merchant-id rejected", "fake-merchant-id"); strings.Contains(got, "fake-merchant") {
		t.Fatalf("redact failed: %s", got)
	}
}

func TestParseGatewayConfig(t *testing.T) {
	cfg := parseGatewayConfig([]byte(`{"terminal_id":"T1","sandbox":"true","api_key":"K"}`))
	if cfg.TerminalID != "T1" || cfg.APIKey != "K" || cfg.IsSandbox == nil || !*cfg.IsSandbox {
		t.Fatalf("parse: %+v", cfg)
	}
	if cfg := parseGatewayConfig([]byte(`not json`)); cfg.MerchantID != "" {
		t.Fatal("bad json → empty config")
	}
}

func TestMaskPan(t *testing.T) {
	if got := maskPan("6037991234567890"); got == nil || *got != "603799******7890" {
		t.Fatalf("mask: %v", got)
	}
	if maskPan("") != nil {
		t.Fatal("empty pan → nil")
	}
}
