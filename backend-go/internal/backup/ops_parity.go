// ═══ Cluster 10 parity: DATABASE_URL_BACKUP dedicated backup pool ═══
//
// Port of the dedicated backup-pool policy in
// afagh-next/src/app/admin/settings/backup-actions.ts:
//   - DATABASE_URL_BACKUP set ⇒ backup/restore runs on that least-privilege
//     role (afagh_backup, max 2 conns); if it errors there is NO fallback to
//     the owner pool ("all or nothing" — the fallback is exactly the risk
//     the dedicated role removes);
//   - unset ⇒ owner pool, with a one-time warning (current Go behaviour).
//
// Wiring (reported): construct the backup Service with
// NewWithBackupPool(owner, dir) or call AttachBackupPoolFromEnv at startup;
// dump/restore paths should read Pool via BackupPool() instead of s.Pool.
package backup

import (
	"context"
	"os"
	"strings"
	"sync"

	"github.com/jackc/pgx/v5/pgxpool"

	"backend-go/internal/logger"
)

var opsBackupLog = logger.For("admin.backup")

// BackupPoolState describes which pool backup work will use.
type BackupPoolState struct {
	Dedicated bool // DATABASE_URL_BACKUP configured and attached
	Pool      *pgxpool.Pool
}

var (
	opsWarnOwnerOnce sync.Once
	opsBackupMu      sync.Mutex
	opsBackupPool    *pgxpool.Pool
)

// DedicatedBackupConfigured reports whether DATABASE_URL_BACKUP is set
// (value itself is never returned or logged).
func DedicatedBackupConfigured() bool {
	return strings.TrimSpace(os.Getenv("DATABASE_URL_BACKUP")) != ""
}

// AttachBackupPoolFromEnv creates the dedicated pool when configured.
// Returns (state, error): when configured but unreachable/invalid the error
// is returned and the caller must NOT fall back to the owner pool.
func AttachBackupPoolFromEnv(ctx context.Context) (BackupPoolState, error) {
	raw := strings.TrimSpace(os.Getenv("DATABASE_URL_BACKUP"))
	if raw == "" {
		opsWarnOwnerOnce.Do(func() {
			opsBackupLog.Warn("backup_owner_pool_fallback", logger.Fields{
				"detail": "DATABASE_URL_BACKUP تنظیم نشده؛ پشتیبان/بازیابی با نقش مالک اجرا می‌شود (DDL + عبور از RLS).",
			})
		})
		return BackupPoolState{Dedicated: false}, nil
	}
	opsBackupMu.Lock()
	defer opsBackupMu.Unlock()
	if opsBackupPool != nil {
		return BackupPoolState{Dedicated: true, Pool: opsBackupPool}, nil
	}
	cfg, err := pgxpool.ParseConfig(raw)
	if err != nil {
		// Never echo the DSN (it carries the backup role password).
		return BackupPoolState{Dedicated: true}, errDedicatedBackupInvalid
	}
	cfg.MaxConns = 2
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		return BackupPoolState{Dedicated: true}, err
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		return BackupPoolState{Dedicated: true}, err
	}
	opsBackupPool = pool
	return BackupPoolState{Dedicated: true, Pool: pool}, nil
}

type opsBackupError string

func (e opsBackupError) Error() string { return string(e) }

const errDedicatedBackupInvalid = opsBackupError(
	"[backup] DATABASE_URL_BACKUP نامعتبر است؛ سقوط به استخر مالک مجاز نیست (fail-closed)")

// BackupPool returns the pool backup/restore must use: the dedicated pool
// when attached, otherwise the service (owner) pool. When DATABASE_URL_BACKUP
// is configured but not attached it returns nil so callers fail closed
// instead of silently using owner privileges.
func (s *Service) BackupPool() *pgxpool.Pool {
	if DedicatedBackupConfigured() {
		opsBackupMu.Lock()
		defer opsBackupMu.Unlock()
		return opsBackupPool // may be nil ⇒ fail-closed
	}
	opsWarnOwnerOnce.Do(func() {
		opsBackupLog.Warn("backup_owner_pool_fallback", logger.Fields{
			"detail": "DATABASE_URL_BACKUP تنظیم نشده؛ پشتیبان/بازیابی با نقش مالک اجرا می‌شود (DDL + عبور از RLS).",
		})
	})
	return s.Pool
}

// UsesDedicatedBackupRole mirrors usesDedicatedBackupRole.
func UsesDedicatedBackupRole() bool { return DedicatedBackupConfigured() }
