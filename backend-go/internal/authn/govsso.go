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
	"crypto"
	"crypto/hmac"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"math/big"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"
)

// GovChoiceCookie carries the account-choice token from callback to login.
const GovChoiceCookie = "gov_sso_choice"

const govStateTTLSec = 5 * 60

type govSsoConfig struct {
	authURL, tokenURL, clientID, clientSecret, redirectURI, scope string
	jwksURL, issuer                                               string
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
		jwksURL:      strings.TrimSpace(get("AFAGH_GOV_SSO_JWKS_URL")),
		issuer:       strings.TrimSpace(get("AFAGH_GOV_SSO_ISSUER")),
	}
	if cfg.jwksURL != "" && !isHTTPURL(cfg.jwksURL) {
		return nil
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

// identityFromTokenResponse ports identityFromTokenResponse: flat claim, or
// id_token only with a valid signature (RS256 via JWKS / HS256 via client
// secret; alg=none and others rejected), exp/nbf (±60s), iss (if configured)
// and aud containing clientId. Flat/id_token mismatch rejects everything.
func identityFromTokenResponse(ctx context.Context, cfg *govSsoConfig, resp map[string]any) (string, bool) {
	flat, hasFlat := extractGovNationalCode(resp)
	idToken, _ := resp["id_token"].(string)
	if strings.TrimSpace(idToken) == "" {
		return flat, hasFlat
	}
	claims, ok := verifyGovIDToken(ctx, cfg, idToken)
	if !ok {
		if hasFlat {
			return flat, true
		}
		return "", false
	}
	nested, hasNested := extractGovNationalCode(claims)
	if hasFlat && hasNested && flat != nested {
		return "", false
	}
	if hasNested {
		return nested, true
	}
	return flat, hasFlat
}

var govJWKSCache struct {
	sync.Mutex
	url  string
	at   time.Time
	keys []map[string]any
}

func fetchGovJWKS(ctx context.Context, cfg *govSsoConfig) []map[string]any {
	if cfg.jwksURL == "" {
		return nil
	}
	govJWKSCache.Lock()
	defer govJWKSCache.Unlock()
	if govJWKSCache.url == cfg.jwksURL && time.Since(govJWKSCache.at) < 5*time.Minute {
		return govJWKSCache.keys
	}
	reqCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, cfg.jwksURL, nil)
	if err != nil {
		return nil
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return nil
	}
	var doc struct {
		Keys []map[string]any `json:"keys"`
	}
	if json.Unmarshal(body, &doc) != nil {
		return nil
	}
	govJWKSCache.url, govJWKSCache.at, govJWKSCache.keys = cfg.jwksURL, time.Now(), doc.Keys
	return doc.Keys
}

func verifyGovIDToken(ctx context.Context, cfg *govSsoConfig, token string) (map[string]any, bool) {
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		return nil, false
	}
	decode := func(s string) ([]byte, error) {
		if b, err := base64.RawURLEncoding.DecodeString(s); err == nil {
			return b, nil
		}
		return base64.URLEncoding.DecodeString(s)
	}
	headerRaw, err := decode(parts[0])
	if err != nil {
		return nil, false
	}
	var header map[string]any
	if json.Unmarshal(headerRaw, &header) != nil {
		return nil, false
	}
	payloadRaw, err := decode(parts[1])
	if err != nil {
		return nil, false
	}
	var claims map[string]any
	if json.Unmarshal(payloadRaw, &claims) != nil {
		return nil, false
	}
	sig, err := decode(parts[2])
	if err != nil {
		return nil, false
	}
	signingInput := parts[0] + "." + parts[1]
	switch header["alg"] {
	case "HS256":
		mac := hmac.New(sha256.New, []byte(cfg.clientSecret))
		mac.Write([]byte(signingInput))
		if subtle.ConstantTimeCompare(mac.Sum(nil), sig) != 1 {
			return nil, false
		}
	case "RS256":
		kid, _ := header["kid"].(string)
		keys := fetchGovJWKS(ctx, cfg)
		var chosen map[string]any
		for _, k := range keys {
			if kid == "" || k["kid"] == kid {
				chosen = k
				break
			}
		}
		if chosen == nil && len(keys) == 1 {
			chosen = keys[0]
		}
		if chosen == nil {
			return nil, false
		}
		nStr, _ := chosen["n"].(string)
		eStr, _ := chosen["e"].(string)
		nBytes, err1 := decode(nStr)
		eBytes, err2 := decode(eStr)
		if err1 != nil || err2 != nil || len(eBytes) == 0 || len(eBytes) > 4 {
			return nil, false
		}
		e := 0
		for _, b := range eBytes {
			e = e<<8 | int(b)
		}
		pub := &rsa.PublicKey{N: new(big.Int).SetBytes(nBytes), E: e}
		sum := sha256.Sum256([]byte(signingInput))
		if rsa.VerifyPKCS1v15(pub, crypto.SHA256, sum[:], sig) != nil {
			return nil, false
		}
	default:
		return nil, false
	}
	now := time.Now().Unix()
	if exp, ok := claims["exp"].(float64); ok && now > int64(exp)+60 {
		return nil, false
	}
	if nbf, ok := claims["nbf"].(float64); ok && now+60 < int64(nbf) {
		return nil, false
	}
	if cfg.issuer != "" && claims["iss"] != cfg.issuer {
		return nil, false
	}
	switch aud := claims["aud"].(type) {
	case string:
		if aud != "" && aud != cfg.clientID {
			return nil, false
		}
	case []any:
		found := false
		for _, a := range aud {
			if a == cfg.clientID {
				found = true
			}
		}
		if !found {
			return nil, false
		}
	}
	return claims, true
}

func (cfg *govSsoConfig) authorizeURL(state, challenge string) string {
	u, _ := url.Parse(cfg.authURL)
	q := u.Query()
	q.Set("response_type", "code")
	q.Set("client_id", cfg.clientID)
	q.Set("redirect_uri", cfg.redirectURI)
	q.Set("scope", cfg.scope)
	q.Set("state", state)
	if challenge != "" {
		q.Set("code_challenge", challenge)
		q.Set("code_challenge_method", "S256")
	}
	u.RawQuery = q.Encode()
	return u.String()
}

// BeginGovSso returns the provider authorize URL, or "" when unconfigured.
func (s *Service) BeginGovSso(ctx context.Context, next string) (string, error) {
	cfg := loadGovSsoConfig()
	if cfg == nil {
		return "", nil
	}
	verifierBytes := make([]byte, 32)
	if _, err := rand.Read(verifierBytes); err != nil {
		return "", err
	}
	verifier := base64.RawURLEncoding.EncodeToString(verifierBytes)
	challengeSum := sha256.Sum256([]byte(verifier))
	challenge := base64.RawURLEncoding.EncodeToString(challengeSum[:])
	// Verifier rides inside the signed, short-lived state token (never logged).
	state, err := s.Signer.Sign(ctx, map[string]any{"k": "govsso", "n": safeNextPath(next), "v": verifier}, govStateTTLSec)
	if err != nil {
		return "", err
	}
	return cfg.authorizeURL(state, challenge), nil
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
	if verifier, _ := payload["v"].(string); verifier != "" {
		form.Set("code_verifier", verifier)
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
	nc, found := identityFromTokenResponse(ctx, cfg, tokenResp)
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
