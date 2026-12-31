// ═══ centralized system configuration — faithful port from src/lib/settings.ts ═══
//
// priority order for each value: 1) system_settings table  2) environment variable  3) default.
// 15-second in-process cache (same as CACHE_TTL_MS) + Invalidate() for the admin panel.
// envOnly keys are read only from ENV (needed before the DB is connected).
package settings

import (
	"context"
	"errors"
	"fmt"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"backend-go/internal/pii"
)

const cacheTTL = 15 * time.Second

// SecretMask is shown instead of secret values (SECRET_MASK in
// settings-shared.ts); secret values are never sent to the browser.
const SecretMask = "••••••••"

// Option is one allowed value of a select setting.
type Option struct {
	Value string
	Label string
}

// Def is one setting definition — equivalent to SettingDef in settings.ts.
type Def struct {
	Key     string
	Env     string
	Group   string
	Label   string
	Type    string // text|textarea|url|number|boolean|secret|image|select
	Default string
	Help    string
	EnvOnly bool
	Hidden  bool
	Options []Option
}

// DBReader reads one setting from DB — replaceable for tests without a database.
type DBReader interface {
	// ReadAll returns all system_settings rows (key→value).
	ReadAll(ctx context.Context) (map[string]string, error)
}

// pgReader implements DBReader on the pgx pool.
type pgReader struct{ pool *pgxpool.Pool }

func (p pgReader) ReadAll(ctx context.Context) (map[string]string, error) {
	rows, err := p.pool.Query(ctx, `select "key", value from system_settings`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make(map[string]string)
	for rows.Next() {
		var k, v string
		if err := rows.Scan(&k, &v); err != nil {
			return nil, err
		}
		out[k] = v
	}
	return out, rows.Err()
}

type cacheEntry struct {
	at   time.Time
	rows map[string]string
}

// Store is the settings service.
type Store struct {
	reader  DBReader
	defs    map[string]Def
	ordered []Def

	mu    sync.Mutex
	cache *cacheEntry
}

// New is the constructor — pool may be nil (ENV/default only; tests/dev).
func New(pool *pgxpool.Pool, defs []Def) *Store {
	s := &Store{defs: make(map[string]Def, len(defs))}
	for _, d := range defs {
		if _, dup := s.defs[d.Key]; !dup {
			s.ordered = append(s.ordered, d)
		}
		s.defs[d.Key] = d
	}
	if pool != nil {
		s.reader = pgReader{pool: pool}
	}
	return s
}

// NewWithReader is for tests — a fake reader.
func NewWithReader(reader DBReader, defs []Def) *Store {
	s := New(nil, defs)
	s.reader = reader
	return s
}

func (s *Store) dbSettings(ctx context.Context) map[string]string {
	s.mu.Lock()
	if s.cache != nil && time.Since(s.cache.at) < cacheTTL {
		rows := s.cache.rows
		s.mu.Unlock()
		return rows
	}
	s.mu.Unlock()

	rows := map[string]string{}
	if s.reader != nil {
		if got, err := s.reader.ReadAll(ctx); err == nil {
			rows = got
		}
		// Error (table not created yet) → continue with ENV/default (same as TS)
	}
	s.mu.Lock()
	s.cache = &cacheEntry{at: time.Now(), rows: rows}
	s.mu.Unlock()
	return rows
}

// Save stores a value in system_settings (admin panel).
func (s *Store) Save(ctx context.Context, key, value string) error {
	def, ok := s.defs[key]
	if !ok {
		return errors.New("تنظیم ناشناخته: " + key)
	}
	if def.EnvOnly {
		return errors.New("این تنظیم فقط از ENV خوانده می‌شود و در دیتابیس ذخیره نمی‌شود: " + key)
	}
	if s.reader == nil || s.pool() == nil {
		return errors.New("اتصال دیتابیس در دسترس نیست.")
	}
	value = NormalizeValue(def, value)
	if def.Type == "secret" && value != "" && !pii.IsPiiCiphertext(value) {
		enc, err := pii.EncryptPii(value)
		if err != nil {
			return err
		}
		value = enc
	}
	if _, err := s.pool().Exec(ctx, `
		insert into system_settings ("key", value) values ($1,$2)
		on conflict ("key") do update set value = excluded.value`, key, value); err != nil {
		return err
	}
	s.Invalidate()
	return nil
}

// Delete removes a row (back to default).
func (s *Store) Delete(ctx context.Context, key string) error {
	if s.reader == nil || s.pool() == nil {
		return errors.New("اتصال دیتابیس در دسترس نیست.")
	}
	if _, err := s.pool().Exec(ctx, `delete from system_settings where "key" = $1`, key); err != nil {
		return err
	}
	s.Invalidate()
	return nil
}

// AllDefs returns the registered definitions in registration order
// (Next SETTING_DEFS order, for the admin panel).
func (s *Store) AllDefs() []Def {
	out := make([]Def, len(s.ordered))
	copy(out, s.ordered)
	return out
}

// Def returns one definition by key.
func (s *Store) Def(key string) (Def, bool) {
	d, ok := s.defs[key]
	return d, ok
}

// Resolved is one setting with its effective value and source
// (ResolvedSetting in settings.ts).
type Resolved struct {
	Def
	Value  string
	Source string // db | env | default
	HasEnv bool
}

// decryptStored mirrors decryptSettingValue: secret ciphertext is decrypted;
// legacy plaintext passes through; corrupt ciphertext is treated as missing
// (empty) so callers fall back to env/default and ciphertext never leaks.
func decryptStored(def Def, value string) string {
	if def.Type != "secret" || value == "" || !pii.IsPiiCiphertext(value) {
		return value
	}
	plain, err := pii.DecryptPii(value)
	if err != nil {
		return ""
	}
	return plain
}

// ResolveAll mirrors resolveAllSettings: non-hidden defs with source.
// Secret values are NOT masked here; the admin layer masks them before
// anything reaches the browser (same split as Next page.tsx).
func (s *Store) ResolveAll(ctx context.Context) []Resolved {
	rows := s.dbSettings(ctx)
	out := make([]Resolved, 0, len(s.ordered))
	for _, def := range s.ordered {
		if def.Hidden {
			continue
		}
		env := envOf(def)
		dbv, hasDB := rows[def.Key]
		dbv = decryptStored(def, dbv)
		if def.EnvOnly {
			hasDB = false
		}
		r := Resolved{Def: def, HasEnv: env != ""}
		switch {
		case hasDB && dbv != "":
			r.Value, r.Source = dbv, "db"
		case env != "":
			r.Value, r.Source = env, "env"
		default:
			r.Value, r.Source = def.Default, "default"
		}
		out = append(out, r)
	}
	return out
}

// pool is the underlying pool (nil-safe for tests).
func (s *Store) pool() *pgxpool.Pool {
	if p, ok := s.reader.(pgReader); ok {
		return p.pool
	}
	return nil
}

// Invalidate clears the cache (equivalent to invalidateSettingsCache).
func (s *Store) Invalidate() {
	s.mu.Lock()
	s.cache = nil
	s.mu.Unlock()
}

func envOf(d Def) string {
	v := os.Getenv(d.Env)
	if v == "" {
		return ""
	}
	return v
}

// Get returns the setting value with the DB ← ENV ← default order. An unknown setting errors
// (same behavior as getSetting in TS).
func (s *Store) Get(ctx context.Context, key string) (string, error) {
	def, ok := s.defs[key]
	if !ok {
		return "", fmt.Errorf("تنظیم ناشناخته: %s", key)
	}
	if def.EnvOnly {
		if v := envOf(def); v != "" {
			return v, nil
		}
		return def.Default, nil
	}
	rows := s.dbSettings(ctx)
	if v, ok := rows[key]; ok && v != "" {
		if decoded := decryptStored(def, v); decoded != "" {
			return decoded, nil
		}
	}
	if v := envOf(def); v != "" {
		return v, nil
	}
	return def.Default, nil
}

// GetNumber ports getNumber: numeric value; invalid → fallback.
func (s *Store) GetNumber(ctx context.Context, key string, fallback float64) float64 {
	raw, err := s.Get(ctx, key)
	if err != nil {
		return fallback
	}
	n, err := strconv.ParseFloat(strings.TrimSpace(raw), 64)
	if err != nil {
		return fallback
	}
	return n
}

// GetBool ports getBool.
func (s *Store) GetBool(ctx context.Context, key string) bool {
	raw, err := s.Get(ctx, key)
	if err != nil {
		return false
	}
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "1", "true", "yes", "on":
		return true
	}
	return false
}
