// ═══ Cluster 10 parity: ops environment surface ═══
//
// Env names exactly as upstream/FINAL@0345388a so existing deployments keep
// working: DATABASE_URL_BACKUP (backup-actions.ts), AFAGH_TRUST_PROXY /
// TRUSTED_PROXY + AFAGH_PROXY_SECRET (request-context.ts), LOG_ALERT_*
// (logger.ts), AFAGH_DEMO_* (auth.ts). Values that are secrets are only
// ever reported as configured/not — never echoed.
//
// Wiring (reported): Load() should fold OpsEnvFromEnv() into Config and the
// app graph should pass DatabaseURLBackup to backup.AttachBackupPoolFromEnv.
package config

import (
	"os"
	"strings"
)

// OpsEnv is the cluster-10 operational configuration.
type OpsEnv struct {
	DatabaseURLBackup string // DATABASE_URL_BACKUP (least-privilege backup role)
	TrustProxy        bool   // AFAGH_TRUST_PROXY | TRUSTED_PROXY
	ProxySecretSet    bool   // AFAGH_PROXY_SECRET present and ≥32 chars
	LogAlertSet       bool   // LOG_ALERT_WEBHOOK present (http/https)
	DemoMode          bool   // resolved demo gate (never true in production)
}

func opsFlag(names ...string) bool {
	for _, n := range names {
		switch strings.ToLower(strings.TrimSpace(os.Getenv(n))) {
		case "1", "true", "yes", "on":
			return true
		}
	}
	return false
}

// OpsEnvFromEnv reads the ops env surface without leaking secret values.
func OpsEnvFromEnv() OpsEnv {
	production := strings.TrimSpace(os.Getenv("NODE_ENV")) == "production"
	demo := opsFlag("AFAGH_DEMO_MODE", "DEMO_MODE") && !production &&
		os.Getenv("NEXT_PUBLIC_AFAGH_DEMO_LOCK") != "1" &&
		os.Getenv("AFAGH_DEMO_LOCK") != "1"
	alert := strings.TrimSpace(os.Getenv("LOG_ALERT_WEBHOOK"))
	return OpsEnv{
		DatabaseURLBackup: strings.TrimSpace(os.Getenv("DATABASE_URL_BACKUP")),
		TrustProxy:        opsFlag("AFAGH_TRUST_PROXY", "TRUSTED_PROXY"),
		ProxySecretSet:    len(os.Getenv("AFAGH_PROXY_SECRET")) >= 32,
		LogAlertSet: strings.HasPrefix(strings.ToLower(alert), "https://") ||
			strings.HasPrefix(strings.ToLower(alert), "http://"),
		DemoMode: demo,
	}
}
