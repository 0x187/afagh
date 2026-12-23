// Audited save — port of saveSettingsWithAudit (settings-audit.ts):
// settings write + hash-chained audit_logs row in one transaction.
// Deviation from Next: secret-typed from/to values are masked in the audit
// details instead of stored raw, so rotating a secret does not copy it
// into audit_logs.
package settings

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

// SaveAudited saves entries (already validated by the caller) and audits
// the keys whose effective value actually changed. Unknown/envOnly keys
// are skipped, as in Next. Returns the number of keys written.
func (s *Store) SaveAudited(ctx context.Context, actorID int64, entries map[string]string) (int, error) {
	type write struct{ key, value string }
	var writes []write
	type change struct{ key, from, to string }
	var changes []change
	for key, raw := range entries {
		def, ok := s.defs[key]
		if !ok || def.EnvOnly {
			continue
		}
		value := NormalizeValue(def, raw)
		from, _ := s.Get(ctx, key)
		writes = append(writes, write{key, value})
		if value != from {
			f, t := from, value
			if def.Type == "secret" {
				if f != "" {
					f = SecretMask
				}
				if t != "" {
					t = SecretMask
				}
			}
			changes = append(changes, change{key, f, t})
		}
	}
	if len(writes) == 0 {
		return 0, nil
	}
	pool := s.pool()
	if pool == nil {
		return 0, errors.New("اتصال دیتابیس در دسترس نیست.")
	}
	tx, err := pool.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback(ctx)
	for _, w := range writes {
		if _, err := tx.Exec(ctx, `
			insert into system_settings ("key", value) values ($1, $2)
			on conflict ("key") do update set value = excluded.value`, w.key, w.value); err != nil {
			return 0, err
		}
	}
	for _, ch := range changes {
		if err := appendSettingAuditTx(ctx, tx, actorID, ch.key, ch.from, ch.to); err != nil {
			return 0, err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return 0, err
	}
	s.Invalidate()
	return len(writes), nil
}

func appendSettingAuditTx(ctx context.Context, tx pgx.Tx, actorID int64, key, from, to string) error {
	details := jsJSON(struct {
		Key  string `json:"key"`
		From string `json:"from"`
		To   string `json:"to"`
	}{Key: key, From: from, To: to})
	envelope := jsJSON(struct {
		AuditFormat string `json:"auditFormat"`
		Data        string `json:"data"`
	}{AuditFormat: "afagh-audit-v2", Data: details})
	if _, err := tx.Exec(ctx, `select pg_advisory_xact_lock(1801675111, 2)`); err != nil {
		return err
	}
	var prevHash *string
	_ = tx.QueryRow(ctx, `select hash from audit_logs order by id desc limit 1`).Scan(&prevHash)
	prev := ""
	if prevHash != nil {
		prev = *prevHash
	}
	createdAt := time.Now().UTC()
	hashInput := jsJSON([]any{
		"afagh-audit-v2", actorID, "setting_update", "settings",
		nil, envelope, nil, createdAt.Format("2006-01-02T15:04:05.000Z"), prev,
	})
	sum := sha256.Sum256([]byte(hashInput))
	_, err := tx.Exec(ctx, `
		insert into audit_logs ("actorUserId", action, "entityType", "entityId", details, "ipAddress", "createdAt", "prevHash", hash)
		values ($1,'setting_update','settings',null,$2,null,$3,$4,$5)`,
		actorID, envelope, createdAt, prev, hex.EncodeToString(sum[:]))
	return err
}

// jsJSON is JSON.stringify-compatible encoding (no HTML escaping),
// matching the audit hash-chain format written by Next and edu.
func jsJSON(v any) string {
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	_ = enc.Encode(v)
	return strings.TrimSuffix(buf.String(), "\n")
}
