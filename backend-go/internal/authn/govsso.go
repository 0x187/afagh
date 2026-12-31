// ═══ Gov SSO (پنجرهٔ واحد خدمات دولت) — port of lib/gov-sso{,-core}.ts ═══
//
// Config-driven and fail-closed: unless all AFAGH_GOV_SSO_* env vars are
// present and well-formed, the login button stays hidden and the endpoints
// are inert (redirect to /login), exactly like Next. No secret, code, or
// national code is ever logged.
package authn

import (
	"backend-go/internal/pii"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"
)

// GovChoiceCookie carries the account-choice token from callback to login.
const GovChoiceCookie = "gov_sso_choice"

const govStateTTLSec = 5 * 60

type govSsoConfig struct {
	authURL, tokenURL, clientID, clientSecret, redirectURI, scope string
}

func isHTTPURL(v string) bool {
	u, err := url.Parse(v)
	return err == nil && (u.Scheme == "https" || u.Scheme == "http") && u.Host != ""
}

// govSsoConfigFromEnv mirrors govSsoConfigFrom: presence/shape only,
// secret length ≥ 16, scope defaults to openid.
func govSsoConfigFromEnv(get func(string) string) *govSsoConfig {
	cfg := &govSsoConfig{
		authURL:      strings.TrimSpace(get("AFAGH_GOV_SSO_AUTH_URL")),
		tokenURL:     strings.TrimSpace(get("AFAGH_GOV_SSO_TOKEN_URL")),
		clientID:     strings.TrimSpace(get("AFAGH_GOV_SSO_CLIENT_ID")),
		clientSecret: strings.TrimSpace(get("AFAGH_GOV_SSO_CLIENT_SECRET")),
		redirectURI:  strings.TrimSpace(get("AFAGH_GOV_SSO_REDIRECT_URI")),
		scope:        strings.TrimSpace(get("AFAGH_GOV_SSO_SCOPE")),
	}
	if cfg.scope == "" {
		cfg.scope = "openid"
	}
	if !isHTTPURL(cfg.authURL) || !isHTTPURL(cfg.tokenURL) || !isHTTPURL(cfg.redirectURI) {
		return nil
	}
	if cfg.clientID == "" || len(cfg.clientSecret) < 16 {
		return nil
	}
	return cfg
}

func loadGovSsoConfig() *govSsoConfig { return govSsoConfigFromEnv(os.Getenv) }

// GovSsoEnabled reports whether the login button should render.
func (s *Service) GovSsoEnabled() bool { return loadGovSsoConfig() != nil }

// safeNextPath: internal paths only (open-redirect guard), port of core.
func safeNextPath(raw string) string {
	s := strings.TrimSpace(raw)
	if !strings.HasPrefix(s, "/") || strings.HasPrefix(s, "//") || strings.HasPrefix(s, "/\\") {
		return "/"
	}
	if strings.ContainsAny(s, "\r\n") {
		return "/"
	}
	return s
}

// normalizeGovNationalCode: Persian/Arabic digits → ASCII, exact 10 digits.
func normalizeGovNationalCode(raw any) (string, bool) {
	s := strings.TrimSpace(fmt.Sprint(raw))
	if raw == nil {
		return "", false
	}
	s = ToEnDigits(s)
	if len(s) != 10 {
		return "", false
	}
	for _, ch := range s {
		if ch < '0' || ch > '9' {
			return "", false
		}
	}
	return s, true
}

var govNCClaimKeys = []string{
	"national_code", "nationalCode", "national_id", "nationalId",
	"national_number", "nationalNumber", "id_number", "idNumber",
	"person_national_code",
}

func extractGovNationalCode(claims map[string]any) (string, bool) {
	for _, k := range govNCClaimKeys {
		if nc, ok := normalizeGovNationalCode(claims[k]); ok {
			return nc, true
		}
	}
	return "", false
}

// nationalCodeFromTokenResponse: flat claims, else id_token payload
// (decode only — signature/JWKS verification is the provider contract
// caveat documented in Next; the code exchange itself is authenticated
// with client_secret over the token endpoint).
func nationalCodeFromTokenResponse(resp map[string]any) (string, bool) {
	if nc, ok := extractGovNationalCode(resp); ok {
		return nc, true
	}
	idToken, _ := resp["id_token"].(string)
	parts := strings.Split(idToken, ".")
	if len(parts) != 3 {
		return "", false
	}
	payload, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		// tolerate padded encoding
		payload, err = base64.URLEncoding.DecodeString(parts[1])
		if err != nil {
			return "", false
		}
	}
	var claims map[string]any
	if json.Unmarshal(payload, &claims) != nil {
		return "", false
	}
	return extractGovNationalCode(claims)
}

func (cfg *govSsoConfig) authorizeURL(state string) string {
	u, _ := url.Parse(cfg.authURL)
	q := u.Query()
	q.Set("response_type", "code")
	q.Set("client_id", cfg.clientID)
	q.Set("redirect_uri", cfg.redirectURI)
	q.Set("scope", cfg.scope)
	q.Set("state", state)
	u.RawQuery = q.Encode()
	return u.String()
}

// BeginGovSso returns the provider authorize URL, or "" when unconfigured.
func (s *Service) BeginGovSso(ctx context.Context, next string) (string, error) {
	cfg := loadGovSsoConfig()
	if cfg == nil {
		return "", nil
	}
	state, err := s.Signer.Sign(ctx, map[string]any{"k": "govsso", "n": safeNextPath(next)}, govStateTTLSec)
	if err != nil {
		return "", err
	}
	return cfg.authorizeURL(state), nil
}

// GovSsoOutcome is the callback decision for the HTTP layer.
type GovSsoOutcome struct {
	Status string // unconfigured|bad_state|rate_limited|exchange_failed|no_account|single|choice
	Next   string
	Token  string // choice token (cookie), never in URL
}

// auditGovSso appends a hash-chained audit row; failure never breaks login.
func (s *Service) auditGovSso(ctx context.Context, actorID *int64, action, details string) {
	if s.Pool == nil {
		return
	}
	var prev string
	_ = s.Pool.QueryRow(ctx, `select coalesce(hash,'') from audit_logs order by id desc limit 1`).Scan(&prev)
	entityID := int64(0)
	if actorID != nil {
		entityID = *actorID
	}
	h := sha256.Sum256([]byte(prev + "|" + action + "|user|" + strconv.FormatInt(entityID, 10) + "|" + details))
	_, _ = s.Pool.Exec(ctx, `
		insert into audit_logs ("actorUserId", action, "entityType", "entityId", details, "prevHash", hash)
		values ($1,$2,'user',$3,$4,$5,$6)`,
		actorID, action, entityID, details, prev, hex.EncodeToString(h[:]))
}

// FinishGovSso verifies state, exchanges the code, matches the national
// code to active users, and issues the session (single) or a choice token.
func (s *Service) FinishGovSso(ctx context.Context, w http.ResponseWriter, code, state, clientIP string) (*GovSsoOutcome, error) {
	cfg := loadGovSsoConfig()
	if cfg == nil {
		return &GovSsoOutcome{Status: "unconfigured"}, nil
	}
	payload, ok, err := s.Signer.Verify(ctx, state)
	if err != nil || !ok || payload["k"] != "govsso" {
		return &GovSsoOutcome{Status: "bad_state"}, nil
	}
	nextRaw, _ := payload["n"].(string)
	next := safeNextPath(nextRaw)

	if s.Rate != nil {
		if clientIP == "" {
			clientIP = UNKNOWN_CLIENT_IP
		}
		allowed, _, rerr := s.Rate.Allow(ctx, "govsso:cb:"+sha256Hex(clientIP)[:24], 20, 10*60)
		if rerr == nil && !allowed {
			return &GovSsoOutcome{Status: "rate_limited"}, nil
		}
	}

	form := url.Values{
		"grant_type":    {"authorization_code"},
		"code":          {code},
		"redirect_uri":  {cfg.redirectURI},
		"client_id":     {cfg.clientID},
		"client_secret": {cfg.clientSecret},
		"scope":         {cfg.scope},
	}
	reqCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(reqCtx, http.MethodPost, cfg.tokenURL,
		strings.NewReader(form.Encode()))
	if err != nil {
		return &GovSsoOutcome{Status: "exchange_failed"}, nil
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return &GovSsoOutcome{Status: "exchange_failed"}, nil
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return &GovSsoOutcome{Status: "exchange_failed"}, nil
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return &GovSsoOutcome{Status: "exchange_failed"}, nil
	}
	var tokenResp map[string]any
	if json.Unmarshal(body, &tokenResp) != nil {
		return &GovSsoOutcome{Status: "exchange_failed"}, nil
	}
	nc, found := nationalCodeFromTokenResponse(tokenResp)
	if !found {
		s.auditGovSso(ctx, nil, "GOV_SSO_NO_IDENTITY", "token response has no valid national code")
		return &GovSsoOutcome{Status: "no_account"}, nil
	}

	rows, err := s.Pool.Query(ctx,
		`select id, "isActive" from users where "nationalCodeBlindIndex" = $1 order by id`, pii.BlindOrEmpty(nc, "users.nationalCode"))
	if err != nil {
		return nil, err
	}
	var active []int64
	matched := 0
	for rows.Next() {
		var id int64
		var isActive int
		if err := rows.Scan(&id, &isActive); err != nil {
			rows.Close()
			return nil, err
		}
		matched++
		if isActive == 1 {
			active = append(active, id)
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}

	switch {
	case len(active) == 0:
		s.auditGovSso(ctx, nil, "GOV_SSO_NO_ACCOUNT", fmt.Sprintf("matched=%d", matched))
		return &GovSsoOutcome{Status: "no_account"}, nil
	case len(active) == 1:
		s.auditGovSso(ctx, &active[0], "GOV_SSO_LOGIN", "accounts=1")
		mustChange, err := s.IssueSessionFor(ctx, w, active[0], false)
		if err != nil {
			return nil, err
		}
		if mustChange {
			next = "/change-password"
		}
		return &GovSsoOutcome{Status: "single", Next: next}, nil
	default:
		ids := make([]string, len(active))
		for i, id := range active {
			ids[i] = strconv.FormatInt(id, 10)
		}
		token, err := s.Signer.Sign(ctx,
			map[string]any{"uids": strings.Join(ids, ","), "ident": nc}, govStateTTLSec)
		if err != nil {
			return nil, err
		}
		s.auditGovSso(ctx, nil, "GOV_SSO_CHOICE", fmt.Sprintf("accounts=%d", len(active)))
		return &GovSsoOutcome{Status: "choice", Next: next, Token: token}, nil
	}
}

// GovChoiceCandidates resolves the choice cookie token to display
// candidates (login page initial choice, like Next login/page.tsx).
func (s *Service) GovChoiceCandidates(ctx context.Context, token string) ([]LoginCandidate, bool) {
	if token == "" || !s.GovSsoEnabled() {
		return nil, false
	}
	payload, ok, err := s.Signer.Verify(ctx, token)
	if err != nil || !ok {
		return nil, false
	}
	raw, _ := payload["uids"].(string)
	var ids []int64
	for _, part := range strings.Split(raw, ",") {
		if n, err := strconv.ParseInt(strings.TrimSpace(part), 10, 64); err == nil && n > 0 {
			ids = append(ids, n)
		}
	}
	if len(ids) == 0 {
		return nil, false
	}
	cands, err := s.candidateSummaries(ctx, ids)
	if err != nil || len(cands) == 0 {
		return nil, false
	}
	return cands, true
}
