// ═══ LMS (Moodle) pull API — port of src/lib/lms-api.ts + app/api/lms/* ═══
//
// Tenant model: every university is an independent tenant; one LMS token is
// locked to exactly one university and every query is scoped by
// universityId = scope.UniversityID. Auth is header-only
// (Authorization: Bearer <token> or x-lms-token); ?token= is never accepted.
//
// Token → university mapping (no schema change):
//   - MOODLE_PULL_TOKENS env: "tokA:AFAGH,tokB:ZARINE" (token:code or id)
//   - legacy single MOODLE_PULL_TOKEN setting + MOODLE_PULL_UNIVERSITY env
//   - no mapping + exactly one active university → that university
//   - multi-university without mapping → fail-closed (tenant_scope_required)
package lmsapi

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"net/http"
	"os"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

// Settings is the subset of the settings store this package needs.
type Settings interface {
	Get(ctx context.Context, key string) (string, error)
}

// Service is the LMS pull service.
type Service struct {
	Pool     *pgxpool.Pool
	Settings Settings

	mu   sync.Mutex
	hits map[string][]time.Time
}

// Scope is the tenant a token is locked to (always > 0).
type Scope struct {
	UniversityID   int64
	UniversityCode string
}

// Deny is an auth failure with the exact Next status/error/hint contract.
type Deny struct {
	Status int
	Error  string
	Hint   string
}

func sha256hex(s string) string {
	h := sha256.Sum256([]byte(s))
	return hex.EncodeToString(h[:])
}

func timingEq(aHex, bHex string) bool {
	a, err1 := hex.DecodeString(aHex)
	b, err2 := hex.DecodeString(bHex)
	if err1 != nil || err2 != nil || len(a) != len(b) {
		return false
	}
	return subtle.ConstantTimeCompare(a, b) == 1
}

// ProvidedToken reads the token from headers only. A present Authorization
// header must be Bearer, otherwise the token is empty (no fallback) — same
// as providedToken in lms-api.ts.
func ProvidedToken(h http.Header) string {
	auth := strings.TrimSpace(h.Get("Authorization"))
	if auth != "" {
		m := regexp.MustCompile(`(?i)^Bearer\s+(.+)$`).FindStringSubmatch(auth)
		if m == nil {
			return ""
		}
		return strings.TrimSpace(m[1])
	}
	return strings.TrimSpace(h.Get("x-lms-token"))
}

type binding struct{ token, ref string }

// TokenBindings parses MOODLE_PULL_TOKENS ("token:UNI_CODE,..."). The last
// ':' separates, so a token may itself contain ':'.
func TokenBindings(raw string) []binding {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return nil
	}
	var out []binding
	for _, part := range regexp.MustCompile(`[\n,;]+`).Split(raw, -1) {
		line := strings.TrimSpace(part)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		i := strings.LastIndex(line, ":")
		if i <= 0 {
			continue
		}
		token := strings.TrimSpace(line[:i])
		ref := strings.TrimSpace(line[i+1:])
		if token != "" && ref != "" {
			out = append(out, binding{token, ref})
		}
	}
	return out
}

// rateOK mirrors rateLimit(`lms:${ip}`, 600, 60).
func (s *Service) rateOK(ip string) bool {
	now := time.Now()
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.hits == nil {
		s.hits = map[string][]time.Time{}
	}
	cut := now.Add(-time.Minute)
	kept := s.hits[ip][:0]
	for _, t := range s.hits[ip] {
		if t.After(cut) {
			kept = append(kept, t)
		}
	}
	if len(kept) >= 600 {
		s.hits[ip] = kept
		return false
	}
	s.hits[ip] = append(kept, now)
	return true
}

func (s *Service) resolveUniversity(ctx context.Context, ref string) *Scope {
	v := strings.TrimSpace(ref)
	if v == "" || s.Pool == nil {
		return nil
	}
	var sc Scope
	var err error
	if regexp.MustCompile(`^\d+$`).MatchString(v) {
		id, _ := strconv.ParseInt(v, 10, 64)
		err = s.Pool.QueryRow(ctx, `select id, code from universities where id = $1`, id).
			Scan(&sc.UniversityID, &sc.UniversityCode)
	} else {
		err = s.Pool.QueryRow(ctx, `select id, code from universities where upper(code) = upper($1)`, v).
			Scan(&sc.UniversityID, &sc.UniversityCode)
	}
	if err != nil {
		return nil
	}
	return &sc
}

func (s *Service) onlyActiveUniversity(ctx context.Context) *Scope {
	if s.Pool == nil {
		return nil
	}
	rows, err := s.Pool.Query(ctx, `
		select id, code from universities
		 where "isActive" = 1 and status = 'ACTIVE' limit 2`)
	if err != nil {
		return nil
	}
	defer rows.Close()
	var out []Scope
	for rows.Next() {
		var sc Scope
		if rows.Scan(&sc.UniversityID, &sc.UniversityCode) == nil {
			out = append(out, sc)
		}
	}
	if len(out) != 1 {
		return nil
	}
	return &out[0]
}

// Authenticate ports authenticateLms. Exactly one of scope/deny is non-nil.
func (s *Service) Authenticate(ctx context.Context, h http.Header, clientIP string) (*Scope, *Deny) {
	if !s.rateOK(clientIP) {
		return nil, &Deny{Status: 429, Error: "rate_limited"}
	}
	provided := ProvidedToken(h)
	if provided == "" {
		return nil, &Deny{Status: 401, Error: "unauthorized",
			Hint: "هدر Authorization: Bearer <token> یا x-lms-token لازم است. پارامتر ?token= پذیرفته نمی‌شود."}
	}
	bindings := TokenBindings(os.Getenv("MOODLE_PULL_TOKENS"))
	legacy := ""
	if s.Settings != nil {
		if v, err := s.Settings.Get(ctx, "MOODLE_PULL_TOKEN"); err == nil {
			legacy = strings.TrimSpace(v)
		}
	}
	if len(bindings) == 0 && legacy == "" {
		return nil, &Deny{Status: 503, Error: "disabled",
			Hint: "MOODLE_PULL_TOKEN یا MOODLE_PULL_TOKENS تنظیم نشده است."}
	}
	ref := ""
	for _, b := range bindings {
		if timingEq(sha256hex(provided), sha256hex(b.token)) {
			ref = b.ref
			break
		}
	}
	if ref == "" {
		if legacy == "" || !timingEq(sha256hex(provided), sha256hex(legacy)) {
			return nil, &Deny{Status: 401, Error: "unauthorized"}
		}
		ref = strings.TrimSpace(os.Getenv("MOODLE_PULL_UNIVERSITY"))
	}
	if ref != "" {
		scope := s.resolveUniversity(ctx, ref)
		if scope == nil {
			return nil, &Deny{Status: 503, Error: "tenant_scope_invalid",
				Hint: "دانشگاهی که در MOODLE_PULL_TOKENS / MOODLE_PULL_UNIVERSITY تعیین شده پیدا نشد."}
		}
		return scope, nil
	}
	only := s.onlyActiveUniversity(ctx)
	if only == nil {
		return nil, &Deny{Status: 503, Error: "tenant_scope_required",
			Hint: `چند دانشگاه فعال وجود دارد؛ برای هر توکن یک دانشگاه تعیین کنید: MOODLE_PULL_TOKENS="token:UNI_CODE,..." یا MOODLE_PULL_UNIVERSITY=UNI_CODE`}
	}
	return only, nil
}

// Paging ports lmsPaging: limit clamped to [1,500] (default 500), offset >= 0.
func Paging(limitRaw, offsetRaw string) (limit, offset int) {
	limit = 500
	if n, err := strconv.Atoi(strings.TrimSpace(limitRaw)); err == nil {
		limit = n
	}
	if limit < 1 {
		limit = 1
	}
	if limit > 500 {
		limit = 500
	}
	if n, err := strconv.Atoi(strings.TrimSpace(offsetRaw)); err == nil && n > 0 {
		offset = n
	}
	return limit, offset
}

// UniMismatch ports uniMismatch: legacy ?uni= is only confirmed, never widens scope.
func UniMismatch(uniParam string, scope *Scope) *Deny {
	raw := strings.ToUpper(strings.TrimSpace(uniParam))
	if raw == "" {
		return nil
	}
	if raw == strings.ToUpper(scope.UniversityCode) || raw == strconv.FormatInt(scope.UniversityID, 10) {
		return nil
	}
	return &Deny{Status: 403, Error: "uni_mismatch",
		Hint: "این توکن فقط به دانشگاه " + scope.UniversityCode + " دسترسی دارد."}
}
