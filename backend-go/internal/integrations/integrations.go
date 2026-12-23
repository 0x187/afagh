// ═══ External integration registry — port of lib/api-integrations.ts ═══
// (builtinIntegrations / ensureDefaultIntegrations / getApiAuditTrail)
//
// Base URLs come from settings only (KYC_BASE_URL, SHAPARAK_BASE_URL,
// IRANDOC_BASE_URL, SAJJAD_BASE_URL); empty = service disabled. Next has no
// executor for KYC/Shaparak beyond this registry seeding (only Irandoc has
// one, already ported in internal/irandoc), so this package ports exactly
// that: seeding integrations_config + the API audit trail read.
package integrations

import (
	"context"
	"strconv"
	"strings"

	"github.com/jackc/pgx/v5/pgxpool"
)

// Settings is the subset of the settings store this package needs.
type Settings interface {
	Get(ctx context.Context, key string) (string, error)
}

// ServiceDef mirrors IntegrationServiceDef.
type ServiceDef struct {
	ServiceName    string `json:"serviceName"`
	TitleFa        string `json:"titleFa"`
	BaseURL        string `json:"baseUrl"`
	AuthType       string `json:"authType"`
	Description    string `json:"description"`
	SampleEndpoint string `json:"sampleEndpoint"`
	// Configured is derived for the admin UI: base URL present in settings.
	Configured bool `json:"configured"`
	// SettingKey names the setting that feeds BaseURL (admin guidance).
	SettingKey string `json:"settingKey"`
}

func setting(ctx context.Context, st Settings, key string) string {
	if st == nil {
		return ""
	}
	v, err := st.Get(ctx, key)
	if err != nil {
		return ""
	}
	return strings.TrimSpace(v)
}

// Builtin ports builtinIntegrations.
func Builtin(ctx context.Context, st Settings) []ServiceDef {
	defs := []ServiceDef{
		{
			ServiceName: "IRANDOC_SIMILARITY", SettingKey: "IRANDOC_BASE_URL",
			TitleFa: "سامانه همانندجویی ایرانداک (پایان‌نامه و مقالات)",
			BaseURL: setting(ctx, st, "IRANDOC_BASE_URL"), AuthType: "Bearer_Token",
			Description:    "استعلام خودکار درصد مشابهت متون دانشگاهی و دریافت گواهی دیجیتال اصالت پایان‌نامه.",
			SampleEndpoint: "/similarity-check",
		},
		{
			ServiceName: "CIVIL_REGISTRY_KYC", SettingKey: "KYC_BASE_URL",
			TitleFa: "سامانه احراز هویت ثبت احوال و شاهکار",
			BaseURL: setting(ctx, st, "KYC_BASE_URL"), AuthType: "API_Key",
			Description:    "تطبیق برخط کدملی با شماره همراه و دریافت اطلاعات شناسنامه‌ای.",
			SampleEndpoint: "/verify-national-id",
		},
		{
			ServiceName: "SHAPARAK_PAYMENT", SettingKey: "SHAPARAK_BASE_URL",
			TitleFa: "درگاه یکپارچه پرداخت شاپرک",
			BaseURL: setting(ctx, st, "SHAPARAK_BASE_URL"), AuthType: "OAuth2",
			Description:    "تسویه الکترونیک شهریه، بدهی صندوق رفاه و کارمزد صدور دانشنامه.",
			SampleEndpoint: "/verify-transaction",
		},
		{
			ServiceName: "MINISTRY_CERT_INQUIRY", SettingKey: "SAJJAD_BASE_URL",
			TitleFa: "سامانه استعلام اصالت مدارک وزارت علوم (سجاد)",
			BaseURL: setting(ctx, st, "SAJJAD_BASE_URL"), AuthType: "Bearer_Token",
			Description:    "استعلام دانشنامه و ریزنمرات مقاطع قبلی دانشجو جهت تطبیق واحد و پذیرش.",
			SampleEndpoint: "/degree-inquiry",
		},
	}
	for i := range defs {
		defs[i].Configured = defs[i].BaseURL != ""
	}
	return defs
}

// EnsureDefaults ports ensureDefaultIntegrations: insert missing rows only,
// never overwrite an operator-edited row. Best-effort like Next (errors are
// swallowed by the caller surface; here returned for logging/tests).
func EnsureDefaults(ctx context.Context, pool *pgxpool.Pool, st Settings) error {
	if pool == nil {
		return nil
	}
	timeout := 10
	if raw := setting(ctx, st, "API_TIMEOUT_SECONDS"); raw != "" {
		if n, err := strconv.Atoi(raw); err == nil && n > 0 {
			timeout = n
		}
	}
	for _, s := range Builtin(ctx, st) {
		var exists bool
		err := pool.QueryRow(ctx,
			`select exists(select 1 from integrations_config where "serviceName" = $1)`,
			s.ServiceName).Scan(&exists)
		if err != nil {
			return err
		}
		if exists {
			continue
		}
		if _, err := pool.Exec(ctx, `
			insert into integrations_config ("serviceName","baseUrl","authType","authCredentials","timeoutSeconds","isActive")
			values ($1,$2,$3,'',$4,1)`,
			s.ServiceName, s.BaseURL, s.AuthType, timeout); err != nil {
			return err
		}
	}
	return nil
}

// AuditRow is one api_audit_logs row (getApiAuditTrail, latest 30).
type AuditRow struct {
	ID             int64   `json:"id"`
	ServiceName    string  `json:"serviceName"`
	RequestURL     string  `json:"requestUrl"`
	ResponseStatus *int    `json:"responseStatus"`
	DurationMs     *int    `json:"durationMs"`
	IsSuccess      *int    `json:"isSuccess"`
	ExecutedAt     *string `json:"executedAt"`
}

// AuditTrail ports getApiAuditTrail (ensure + latest 30). Payload/response
// bodies are intentionally not exposed to the browser.
func AuditTrail(ctx context.Context, pool *pgxpool.Pool, st Settings) []AuditRow {
	_ = EnsureDefaults(ctx, pool, st)
	out := []AuditRow{}
	if pool == nil {
		return out
	}
	rows, err := pool.Query(ctx, `
		select id, "serviceName", "requestUrl", "responseStatus", "durationMs", "isSuccess", "executedAt"::text
		  from api_audit_logs order by id desc limit 30`)
	if err != nil {
		return out
	}
	defer rows.Close()
	for rows.Next() {
		var r AuditRow
		if rows.Scan(&r.ID, &r.ServiceName, &r.RequestURL, &r.ResponseStatus,
			&r.DurationMs, &r.IsSuccess, &r.ExecutedAt) == nil {
			out = append(out, r)
		}
	}
	return out
}
