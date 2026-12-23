// ═══ Online payment gateway adapters — port of lib/payment-gateway.ts ═══
//
// MOCK + ZARINPAL, config from the active payment_gateways row or system
// settings (PAY_*). Amounts are rials everywhere. Merchant/terminal/key
// values never appear in client-facing errors (redacted like Next).
package payment

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

const MaxRials = 999_999_999_999

const (
	zarinpalAPI     = "https://api.zarinpal.com"
	zarinpalSandbox = "https://sandbox.zarinpal.com"
	gatewayTimeout  = 15 * time.Second
	maxDescription  = 255
)

// GatewayConfig mirrors GatewayConfig; empty string = unset (fall through
// to settings), pointers distinguish explicit sandbox=false.
type GatewayConfig struct {
	MerchantID string
	// MerchantKey is PAY_MERCHANT_KEY (settings) / merchantKey (gateway row):
	// the operator key for key-based gateways; never sent to the browser and
	// always redacted from gateway error messages.
	MerchantKey string
	TerminalID  string
	CallbackURL string
	APIKey      string
	Pin         string
	IsSandbox   *bool
}

type StartRequest struct {
	Amount      int64
	Description string
	OrderID     string
	CallbackURL string
	Mobile      string
	Email       string
}

type StartResult struct {
	OK          bool
	RedirectURL string
	Authority   string
	Error       string
}

type VerifyResult struct {
	OK      bool
	Status  string
	Message string
	RefID   string
	CardPan string
	Error   string
}

// Adapter is the shared gateway contract.
type Adapter interface {
	Code() string
	IsConfigured(ctx context.Context) bool
	Start(ctx context.Context, req StartRequest) StartResult
	Verify(ctx context.Context, authority string, amount int64, status string) VerifyResult
}

func normalizeAmount(amount int64) (int64, string) {
	if amount <= 0 {
		return 0, "مبلغ پرداخت باید بزرگ‌تر از صفر باشد."
	}
	if amount > MaxRials {
		return 0, fmt.Sprintf("مبلغ پرداخت بیشتر از حد مجاز سامانه (%d ریال) است.", MaxRials)
	}
	return amount, ""
}

func redact(text string, secrets ...string) string {
	out := text
	for _, s := range secrets {
		if v := strings.TrimSpace(s); len(v) >= 4 {
			out = strings.ReplaceAll(out, v, "***")
		}
	}
	return out
}

func gatewayMessage(jsonBody map[string]any) string {
	get := func(path ...string) any {
		cur := any(jsonBody)
		for _, p := range path {
			m, ok := cur.(map[string]any)
			if !ok {
				return nil
			}
			cur = m[p]
		}
		return cur
	}
	candidates := []any{
		get("data", "errors", "message"),
		get("data", "message"),
		get("errors", "message"),
	}
	if arr, ok := get("data", "errors").([]any); ok && len(arr) > 0 {
		if m, ok := arr[0].(map[string]any); ok {
			candidates = append(candidates, m["message"])
		}
	}
	if arr, ok := get("errors").([]any); ok && len(arr) > 0 {
		if m, ok := arr[0].(map[string]any); ok {
			candidates = append(candidates, m["message"])
		}
	}
	for _, c := range candidates {
		if s, ok := c.(string); ok && strings.TrimSpace(s) != "" {
			return strings.TrimSpace(s)
		}
	}
	return ""
}

func gatewayCode(jsonBody map[string]any) string {
	data, _ := jsonBody["data"].(map[string]any)
	switch code := data["code"].(type) {
	case float64:
		return fmt.Sprintf("%d", int64(code))
	case string:
		return code
	}
	return ""
}

func dataCode(jsonBody map[string]any) float64 {
	data, _ := jsonBody["data"].(map[string]any)
	code, _ := data["code"].(float64)
	return code
}

// ── MOCK ──

type mockAdapter struct{}

func (mockAdapter) Code() string                      { return "MOCK" }
func (mockAdapter) IsConfigured(context.Context) bool { return true }
func (mockAdapter) Start(_ context.Context, req StartRequest) StartResult {
	if _, errStr := normalizeAmount(req.Amount); errStr != "" {
		return StartResult{Error: errStr}
	}
	if strings.TrimSpace(req.CallbackURL) == "" {
		return StartResult{Error: "نشانی بازگشت از درگاه پرداخت مشخص نشده است."}
	}
	if strings.TrimSpace(req.OrderID) == "" {
		return StartResult{Error: "شناسهٔ تراکنش پرداخت مشخص نشده است."}
	}
	authority := "MOCK-" + strings.TrimSpace(req.OrderID)
	sep := "?"
	if strings.Contains(req.CallbackURL, "?") {
		sep = "&"
	}
	q := url.Values{"Authority": {authority}, "Status": {"OK"}}
	return StartResult{OK: true, Authority: authority, RedirectURL: req.CallbackURL + sep + q.Encode()}
}
func (mockAdapter) Verify(_ context.Context, authority string, amount int64, _ string) VerifyResult {
	if _, errStr := normalizeAmount(amount); errStr != "" {
		return VerifyResult{Status: "FAILED", Error: errStr}
	}
	if strings.TrimSpace(authority) == "" {
		return VerifyResult{Status: "FAILED", Error: "شناسهٔ پرداخت (Authority) از درگاه دریافت نشد."}
	}
	return VerifyResult{OK: true, Status: "OK", Message: "پرداخت آزمایشی با موفقیت تأیید شد.", RefID: authority}
}

// ── ZARINPAL ──

type zarinpalAdapter struct {
	svc *Service
	cfg GatewayConfig
	// baseOverride is for tests (httptest server); empty = real hosts.
	baseOverride string
}

func (a *zarinpalAdapter) Code() string { return "ZARINPAL" }

func (a *zarinpalAdapter) effective(ctx context.Context) GatewayConfig {
	cfg := a.cfg
	merchant, _ := a.svc.Settings.Get(ctx, "PAY_MERCHANT_ID")
	terminal, _ := a.svc.Settings.Get(ctx, "PAY_TERMINAL_ID")
	if cfg.MerchantKey == "" {
		key, _ := a.svc.Settings.Get(ctx, "PAY_MERCHANT_KEY")
		cfg.MerchantKey = strings.TrimSpace(key)
	}
	if cfg.MerchantID == "" {
		cfg.MerchantID = strings.TrimSpace(terminal)
		if cfg.MerchantID == "" {
			cfg.MerchantID = strings.TrimSpace(merchant)
		}
	}
	if cfg.TerminalID == "" {
		cfg.TerminalID = terminal
	}
	if cfg.CallbackURL == "" {
		cfg.CallbackURL = a.svc.paymentCallbackURL(ctx)
	}
	if cfg.IsSandbox == nil {
		sandbox := true
		if v, err := a.svc.Settings.Get(ctx, "PAY_SANDBOX"); err == nil && strings.TrimSpace(v) != "" {
			sandbox = a.svc.Settings.GetBool(ctx, "PAY_SANDBOX")
		}
		cfg.IsSandbox = &sandbox
	}
	return cfg
}

func (a *zarinpalAdapter) sandbox(cfg GatewayConfig) bool {
	return cfg.IsSandbox != nil && *cfg.IsSandbox
}

func (a *zarinpalAdapter) base(cfg GatewayConfig) string {
	if a.baseOverride != "" {
		return a.baseOverride
	}
	if a.sandbox(cfg) {
		return zarinpalSandbox
	}
	return zarinpalAPI
}

func (a *zarinpalAdapter) IsConfigured(ctx context.Context) bool {
	return strings.TrimSpace(a.effective(ctx).MerchantID) != ""
}

func (a *zarinpalAdapter) postJSON(ctx context.Context, url string, body map[string]any) (map[string]any, int, error) {
	raw, _ := json.Marshal(body)
	reqCtx, cancel := context.WithTimeout(ctx, gatewayTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(reqCtx, http.MethodPost, url, bytes.NewReader(raw))
	if err != nil {
		return nil, 0, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, 0, err
	}
	defer resp.Body.Close()
	data, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	var out map[string]any
	_ = json.Unmarshal(data, &out)
	return out, resp.StatusCode, nil
}

const errNotConfigured = "درگاه پرداخت پیکربندی نشده است — شناسهٔ پذیرنده یا ترمینال برای درگاه ثبت نشده است."

func (a *zarinpalAdapter) Start(ctx context.Context, req StartRequest) StartResult {
	amount, errStr := normalizeAmount(req.Amount)
	if errStr != "" {
		return StartResult{Error: errStr}
	}
	cfg := a.effective(ctx)
	merchantID := strings.TrimSpace(cfg.MerchantID)
	if merchantID == "" {
		return StartResult{Error: errNotConfigured}
	}
	callbackURL := strings.TrimSpace(req.CallbackURL)
	if callbackURL == "" {
		callbackURL = strings.TrimSpace(cfg.CallbackURL)
	}
	if callbackURL == "" {
		return StartResult{Error: "نشانی بازگشت از درگاه پرداخت مشخص نشده است."}
	}
	desc := req.Description
	if len([]rune(desc)) > maxDescription {
		desc = string([]rune(desc)[:maxDescription])
	}
	body := map[string]any{
		"merchant_id": merchantID, "amount": amount,
		"callback_url": callbackURL, "description": desc,
	}
	meta := map[string]any{}
	if strings.TrimSpace(req.Email) != "" {
		meta["email"] = strings.TrimSpace(req.Email)
	}
	if strings.TrimSpace(req.Mobile) != "" {
		meta["mobile"] = strings.TrimSpace(req.Mobile)
	}
	if len(meta) > 0 {
		body["metadata"] = meta
	}
	jsonBody, status, err := a.postJSON(ctx, a.base(cfg)+"/pg/v4/payment/request.json", body)
	if err != nil {
		return StartResult{Error: "ارتباط با درگاه پرداخت برقرار نشد. لطفاً اتصال اینترنت را بررسی کنید و دوباره تلاش کنید."}
	}
	if status < 200 || status >= 300 {
		return StartResult{Error: "درگاه پرداخت پاسخ مناسبی برنگرداند. لطفاً چند دقیقه بعد دوباره تلاش کنید."}
	}
	if dataCode(jsonBody) == 100 {
		data, _ := jsonBody["data"].(map[string]any)
		authority := strings.TrimSpace(fmt.Sprint(data["authority"]))
		if data["authority"] == nil || authority == "" {
			return StartResult{Error: "درگاه پرداخت شناسهٔ تراکنش برنگرداند. لطفاً دوباره تلاش کنید."}
		}
		redirect, _ := data["redirect_url"].(string)
		if strings.TrimSpace(redirect) == "" {
			base := "https://www.zarinpal.com"
			if a.sandbox(cfg) {
				base = zarinpalSandbox
			}
			redirect = base + "/pg/StartPay/" + authority
		}
		return StartResult{OK: true, Authority: authority, RedirectURL: strings.TrimSpace(redirect)}
	}
	if msg := gatewayMessage(jsonBody); msg != "" {
		return StartResult{Error: "درگاه پرداخت درخواست را نپذیرفت: " + redact(msg, merchantID, cfg.TerminalID, cfg.MerchantKey, cfg.APIKey, cfg.Pin)}
	}
	return StartResult{Error: "درگاه پرداخت درخواست را نپذیرفت. لطفاً کمی بعد دوباره تلاش کنید."}
}

func (a *zarinpalAdapter) Verify(ctx context.Context, authority string, amount int64, status string) VerifyResult {
	amt, errStr := normalizeAmount(amount)
	if errStr != "" {
		return VerifyResult{Status: "FAILED", Error: errStr}
	}
	authority = strings.TrimSpace(authority)
	if authority == "" {
		return VerifyResult{Status: "FAILED", Error: "شناسهٔ پرداخت (Authority) از درگاه دریافت نشد."}
	}
	if returned := strings.ToUpper(strings.TrimSpace(status)); returned != "" && returned != "OK" {
		return VerifyResult{Status: returned, Error: "پرداخت توسط کاربر لغو شد یا در درگاه پرداخت ناموفق بود."}
	}
	cfg := a.effective(ctx)
	merchantID := strings.TrimSpace(cfg.MerchantID)
	if merchantID == "" {
		return VerifyResult{Status: "FAILED", Error: errNotConfigured}
	}
	jsonBody, httpStatus, err := a.postJSON(ctx, a.base(cfg)+"/pg/v4/payment/verify.json",
		map[string]any{"merchant_id": merchantID, "amount": amt, "authority": authority})
	if err != nil {
		return VerifyResult{Status: "FAILED", Error: "ارتباط با درگاه پرداخت برقرار نشد. لطفاً اتصال اینترنت را بررسی کنید و دوباره تلاش کنید."}
	}
	if httpStatus < 200 || httpStatus >= 300 {
		return VerifyResult{Status: "FAILED", Error: "درگاه پرداخت پاسخ مناسبی برنگرداند. لطفاً چند دقیقه بعد دوباره تلاش کنید."}
	}
	if dataCode(jsonBody) == 100 {
		data, _ := jsonBody["data"].(map[string]any)
		res := VerifyResult{OK: true, Status: "OK", Message: "پرداخت با موفقیت تأیید شد."}
		if data["ref_id"] != nil {
			res.RefID = fmt.Sprint(data["ref_id"])
			if f, ok := data["ref_id"].(float64); ok {
				res.RefID = fmt.Sprintf("%d", int64(f))
			}
		}
		if pan, ok := data["card_pan"].(string); ok {
			res.CardPan = pan
		}
		return res
	}
	code := gatewayCode(jsonBody)
	if code == "" {
		code = "FAILED"
	}
	if msg := gatewayMessage(jsonBody); msg != "" {
		return VerifyResult{Status: code, Error: "تأیید پرداخت در درگاه انجام نشد: " + redact(msg, merchantID, cfg.TerminalID, cfg.MerchantKey, cfg.APIKey, cfg.Pin)}
	}
	return VerifyResult{Status: code, Error: "تأیید پرداخت در درگاه انجام نشد. اگر مبلغ از حساب شما کسر شده است، با امور مالی دانشگاه تماس بگیرید."}
}

// adapterForCode builds an adapter; nil for unsupported codes.
func (s *Service) adapterForCode(code string, cfg GatewayConfig) Adapter {
	switch strings.ToUpper(strings.TrimSpace(code)) {
	case "MOCK":
		return mockAdapter{}
	case "ZARINPAL":
		return &zarinpalAdapter{svc: s, cfg: cfg}
	}
	return nil
}

// parseGatewayConfig picks known keys from payment_gateways.config JSON.
func parseGatewayConfig(raw []byte) GatewayConfig {
	var m map[string]any
	if len(raw) > 0 {
		_ = json.Unmarshal(raw, &m)
	}
	pick := func(keys ...string) string {
		for _, k := range keys {
			if v, ok := m[k].(string); ok && strings.TrimSpace(v) != "" {
				return strings.TrimSpace(v)
			}
		}
		return ""
	}
	cfg := GatewayConfig{
		MerchantID:  pick("merchantId", "merchant_id", "mid", "MID", "merchant"),
		MerchantKey: pick("merchantKey", "merchant_key", "key"),
		TerminalID:  pick("terminalId", "terminal_id", "tid", "TID", "terminal"),
		CallbackURL: pick("callbackUrl", "callback_url", "callback", "returnUrl", "return_url"),
		APIKey:      pick("apiKey", "api_key", "key", "secret"),
		Pin:         pick("pin", "Pin", "PIN"),
	}
	for _, k := range []string{"isSandbox", "is_sandbox", "sandbox", "sandboxMode"} {
		switch v := m[k].(type) {
		case bool:
			cfg.IsSandbox = &v
		case float64:
			b := v == 1
			cfg.IsSandbox = &b
		case string:
			switch strings.ToLower(strings.TrimSpace(v)) {
			case "1", "true", "yes", "on":
				b := true
				cfg.IsSandbox = &b
			case "0", "false", "no", "off":
				b := false
				cfg.IsSandbox = &b
			}
		}
		if cfg.IsSandbox != nil {
			break
		}
	}
	return cfg
}
