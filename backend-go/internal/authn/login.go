// ═══ Login / account selection / logout — line-by-line port of src/lib/auth.ts ═══
package authn

import (
	"backend-go/internal/pii"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"backend-go/internal/ratelimit"
	"backend-go/internal/session"
)

// userRow is the user row for auth paths — fields needed by login/change/switch.
type userRow struct {
	ID                 int64
	FirstName          string
	LastName           string
	NationalCode       string
	PasswordHash       string
	IsActive           int
	MustChangePassword int
	UniversityID       *int64
}

const userSelectColumns = `id, "firstName", "lastName", "nationalCodeEnc", "passwordHash", "isActive", "mustChangePassword", "universityId"`

func scanUserRow(row pgx.Row) (*userRow, error) {
	var u userRow
	err := row.Scan(&u.ID, &u.FirstName, &u.LastName, pii.ScanCode(&u.NationalCode), &u.PasswordHash,
		&u.IsActive, &u.MustChangePassword, &u.UniversityID)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &u, nil
}

// sha256Hex is the same sha256() as in auth.ts — hashes the token before storing/comparing.
func sha256Hex(t string) string {
	sum := sha256.Sum256([]byte(t))
	return hex.EncodeToString(sum[:])
}

// IssueSessionFor is the only place sessions are created — port of issueSessionFor:
//  1. read mustChangePassword
//  2. 32-byte random token (64 hex)
//  3. delete expired sessions + previous ordinary sessions of this user
//     (anti-fixation; remembered sessions survive — see remember.go)
//  4. insert a fresh session with the token hash; a remembered device gets
//     the SESSION_REMEMBER_DAYS TTL + rememberDevice=1
//  5. DUAL-WRITE the cookie (MaxAge = session TTL) + clear the idle lock
func (s *Service) IssueSessionFor(ctx context.Context, w http.ResponseWriter, userID int64, remember bool) (bool, error) {
	u, err := scanUserRow(s.Pool.QueryRow(ctx, `select `+userSelectColumns+` from users where id = $1`, userID))
	if err != nil {
		return false, err
	}
	if u == nil {
		return false, errors.New(msgUserNotFound)
	}

	raw := make([]byte, 32)
	if _, err := rand.Read(raw); err != nil {
		return false, err
	}
	token := hex.EncodeToString(raw)

	// «این دستگاه را به خاطر بسپار» — only when the setting allows it
	// (SESSION_REMEMBER_DAYS > 0) and the user asked for it.
	rememberDays := 0
	if remember {
		rememberDays = s.RememberDeviceDays(ctx)
	}
	ttlSec, rememberEffective := sessionTTL(remember, rememberDays, s.Cfg.SessionMaxHours)

	now := time.Now()
	if _, err := s.Pool.Exec(ctx, `delete from sessions where "expiresAt" < $1`, now); err != nil {
		return false, err
	}
	if _, err := s.Pool.Exec(ctx, deleteOtherSessionsSQL, userID); err != nil {
		return false, err
	}
	rememberFlag := 0
	if rememberEffective {
		rememberFlag = 1
	}
	expiresAt := now.Add(time.Duration(ttlSec) * time.Second)
	if _, err := s.Pool.Exec(ctx,
		`insert into sessions (token, "userId", "rememberDevice", "expiresAt") values ($1, $2, $3, $4)`,
		sha256Hex(token), userID, rememberFlag, expiresAt); err != nil {
		return false, err
	}

	s.writeSessionCookie(w, token, ttlSec)
	s.clearLock(ctx, userID)
	// Freshly admitted account with the initial password ⇒ forced change
	// (pure students follow STUDENT_FORCE_PASSWORD_CHANGE; staff always).
	// Next issueSessionFor evaluates ALL of the user's roles here.
	if u.MustChangePassword != 1 {
		return false, nil
	}
	roles := []string{}
	if rows, err := s.Pool.Query(ctx, `
		select r.code from user_roles ur join roles r on r.id = ur."roleId"
		 where ur."userId" = $1`, userID); err == nil {
		for rows.Next() {
			var code *string
			if rows.Scan(&code) == nil && code != nil && *code != "" {
				roles = append(roles, *code)
			}
		}
		rows.Close()
	}
	return session.MustChangeEnforced(roles, s.studentForcePasswordChange(ctx)), nil
}

// studentForcePasswordChange reads STUDENT_FORCE_PASSWORD_CHANGE
// (default/error ⇒ true, like getBool(...).catch(() => true)).
func (s *Service) studentForcePasswordChange(ctx context.Context) bool {
	getter, ok := s.Settings.(interface {
		Get(ctx context.Context, key string) (string, error)
	})
	if !ok || getter == nil {
		return true
	}
	raw, err := getter.Get(ctx, "STUDENT_FORCE_PASSWORD_CHANGE")
	if err != nil {
		return true
	}
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "1", "true", "yes", "on":
		return true
	}
	return false
}

// candidateSummaries holds display summaries for the "account selection" page.
func (s *Service) candidateSummaries(ctx context.Context, ids []int64) ([]LoginCandidate, error) {
	out := make([]LoginCandidate, 0, len(ids))
	for _, id := range ids {
		var firstName, lastName string
		var universityID *int64
		err := s.Pool.QueryRow(ctx,
			`select "firstName", "lastName", "universityId" from users where id = $1`, id).
			Scan(&firstName, &lastName, &universityID)
		if errors.Is(err, pgx.ErrNoRows) {
			continue
		}
		if err != nil {
			return nil, err
		}

		staffCodes := []string{}
		rows, err := s.Pool.Query(ctx, `select "staffCode" from staff where "userId" = $1`, id)
		if err != nil {
			return nil, err
		}
		for rows.Next() {
			var c string
			if err := rows.Scan(&c); err != nil {
				rows.Close()
				return nil, err
			}
			staffCodes = append(staffCodes, c)
		}
		rows.Close()

		roles := []string{}
		rows, err = s.Pool.Query(ctx,
			`select r.code from user_roles ur join roles r on r.id = ur."roleId" where ur."userId" = $1`, id)
		if err != nil {
			return nil, err
		}
		for rows.Next() {
			var c *string
			if err := rows.Scan(&c); err != nil {
				rows.Close()
				return nil, err
			}
			if c != nil && *c != "" {
				roles = append(roles, *c)
			}
		}
		rows.Close()

		var uniTitle *string
		if universityID != nil {
			var t string
			if err := s.Pool.QueryRow(ctx, `select title from universities where id = $1`, *universityID).Scan(&t); err == nil {
				uniTitle = &t
			}
		}

		name := strings.TrimSpace(firstName + " " + lastName)
		if name == "" {
			name = "—"
		}
		out = append(out, LoginCandidate{
			ID:              id,
			Name:            name,
			StaffCodes:      staffCodes,
			UniversityTitle: uniTitle,
			Roles:           roles,
		})
	}
	return out, nil
}

// loginUserIDs returns login candidates in the same order as auth.ts:
// staff.staffCode → students.studentCode → same-person expansion (linked codes).
func (s *Service) loginUserIDs(ctx context.Context, clean string) ([]*userRow, error) {
	var cands []*userRow
	seen := map[int64]bool{}

	appendRows := func(rows pgx.Rows) error {
		defer rows.Close()
		for rows.Next() {
			var u userRow
			if err := rows.Scan(&u.ID, &u.FirstName, &u.LastName, pii.ScanCode(&u.NationalCode), &u.PasswordHash,
				&u.IsActive, &u.MustChangePassword, &u.UniversityID); err != nil {
				return err
			}
			if !seen[u.ID] {
				seen[u.ID] = true
				cp := u
				cands = append(cands, &cp)
			}
		}
		return rows.Err()
	}

	rows, err := s.Pool.Query(ctx,
		`select `+userSelectColumnsSuffix()+`
		   from staff st join users u on u.id = st."userId"
		  where st."staffCode" = $1 order by u.id`, clean)
	if err != nil {
		return nil, err
	}
	if err := appendRows(rows); err != nil {
		return nil, err
	}

	if len(cands) == 0 {
		rows, err = s.Pool.Query(ctx,
			`select `+userSelectColumnsSuffix()+`
			   from students stu join users u on u.id = stu."userId"
			  where stu."studentCode" = $1 order by u.id`, clean)
		if err != nil {
			return nil, err
		}
		if err := appendRows(rows); err != nil {
			return nil, err
		}
	}

	// ── Same-person expansion: linked codes of the same national ID also become candidates;
	//    login to each account works only with that account's password.
	//    Mapping source: staff_national_codes DB table (legacy generated map
	//    only as pre-import fallback — see staffnc.go).
	linked := s.linkedStaffCodes(ctx, clean)
	if len(linked) > 0 {
		codes := make([]string, 0, len(linked))
		for c := range linked {
			codes = append(codes, c)
		}
		rows, err = s.Pool.Query(ctx,
			`select `+userSelectColumnsSuffix()+`
			   from staff st join users u on u.id = st."userId"
			  where st."staffCode" = any($1) order by u.id`, codes)
		if err != nil {
			return nil, err
		}
		if err := appendRows(rows); err != nil {
			return nil, err
		}
	}
	return cands, nil
}

// userSelectColumnsSuffix lists users columns with the u. prefix — for joins that
// have same-named columns (universityId/id/…) and would be ambiguous without qualification.
func userSelectColumnsSuffix() string {
	return `u.id, u."firstName", u."lastName", u."nationalCodeEnc", u."passwordHash", u."isActive", u."mustChangePassword", u."universityId"`
}

// Login is a port of login(): digit normalization, two-layer limiting (IP/account with reservation before
// password hashing), exponential backoff, constant-time padding, a normalized password variant, and
// a multi-account mode with a signed 5-minute token.
func (s *Service) Login(ctx context.Context, w http.ResponseWriter, identifier, password, clientIP string, remember bool) (*LoginResult, error) {
	clean := ToEnDigits(strings.TrimSpace(identifier))
	if clientIP == "" {
		clientIP = UNKNOWN_CLIENT_IP
	}
	// The IP key is hashed because the IP may come from a proxy header.
	ipKey := "login:ip:" + sha256Hex(clientIP)[:24]
	accKey := "login:acc:" + sha256Hex(clean)[:24]

	ipAllowed := true
	retryAfter := 0
	if s.Rate != nil {
		var err error
		ipAllowed, retryAfter, err = s.Rate.Allow(ctx, ipKey, 100, 10*60)
		if err != nil {
			loggerFor().Error("login_ip_rate_error", map[string]any{"error": err.Error()})
			ipAllowed = true
		}
	}
	if !ipAllowed {
		return nil, &LoginRateLimitError{RetryAfterSec: retryAfter}
	}

	priorFails := s.countRate(ctx, accKey)
	if priorFails > 0 {
		ratelimit.ProgressiveDelay(ctx, priorFails)
	}
	accAllowed := true
	if s.Rate != nil {
		var err error
		accAllowed, _, err = s.Rate.Allow(ctx, accKey, 5, 10*60)
		if err != nil {
			loggerFor().Error("login_acc_rate_error", map[string]any{"error": err.Error()})
			accAllowed = true
		}
	}
	if !accAllowed {
		// Constant-time padding: the "rate-limited" path also pays the hashing cost.
		VerifyPasswordIgnoreErr(password, dummyPasswordHash())
		return &LoginResult{OK: false, Error: msgLoginFailed}, nil
	}

	if IsDemoNationalCode(clean) {
		if _, derr := s.EnsureDemoUser(ctx, clean); derr != nil {
			loggerFor().Error("demo_ensure_failed", map[string]any{"error": derr.Error()})
		}
	}
	cands, err := s.loginUserIDs(ctx, clean)
	if err != nil {
		return nil, err
	}

	// Password variant: exact + normalized digits (only more acceptance, no hash changes).
	variants := []string{password}
	if norm := ToEnDigits(password); norm != password {
		variants = append(variants, norm)
	}

	// Constant-time padding when there is no active candidate.
	hasActive := false
	for _, c := range cands {
		if c.IsActive == 1 {
			hasActive = true
			break
		}
	}
	if !hasActive {
		VerifyPasswordIgnoreErr(password, dummyPasswordHash())
	}

	matched := make([]*userRow, 0, len(cands))
	matchedPassword := password
	for _, cand := range cands {
		if cand.IsActive != 1 {
			continue
		}
		for _, pw := range variants {
			if VerifyPasswordIgnoreErr(pw, cand.PasswordHash) {
				matched = append(matched, cand)
				matchedPassword = pw
				break
			}
		}
	}
	if len(matched) == 0 {
		return &LoginResult{OK: false, Error: msgLoginFailed}, nil
	}

	s.releaseRate(ctx, ipKey, accKey)

	if len(matched) == 1 {
		// rehash-on-login: silent upgrade to current Argon2id parameters
		// (from scrypt or older Argon2id), best-effort, never fails login.
		// Uses the variant that actually matched so digit normalization
		// cannot change the stored credential.
		if PasswordHashNeedsRehash(matched[0].PasswordHash) && s.Pool != nil {
			if nh, herr := HashPassword(matchedPassword); herr == nil {
				_, _ = s.Pool.Exec(ctx, `update users set "passwordHash" = $1 where id = $2`, nh, matched[0].ID)
			}
		}
		mustChange, err := s.IssueSessionFor(ctx, w, matched[0].ID, remember)
		if err != nil {
			return nil, err
		}
		return &LoginResult{OK: true, MustChange: mustChange}, nil
	}

	// One identifier, multiple accounts with the same password → the user chooses the account.
	uids := make([]string, 0, len(matched))
	for _, m := range matched {
		uids = append(uids, fmt.Sprintf("%d", m.ID))
	}
	token, err := s.Signer.Sign(ctx, map[string]any{"uids": strings.Join(uids, ","), "ident": clean}, 5*60)
	if err != nil {
		loggerFor().Error("login_choice_sign_failed", map[string]any{"error": err.Error()})
		return &LoginResult{OK: false, Error: msgSignFailed}, nil
	}
	ids := make([]int64, 0, len(matched))
	for _, m := range matched {
		ids = append(ids, m.ID)
	}
	candidates, err := s.candidateSummaries(ctx, ids)
	if err != nil {
		return nil, err
	}
	return &LoginResult{OK: false, NeedChoice: true, Token: token, Candidates: candidates}, nil
}

// ChooseLoginAccount is a port of chooseLoginAccount — signed 5-minute token.
func (s *Service) ChooseLoginAccount(ctx context.Context, w http.ResponseWriter, token string, userID int64, clientIP string, remember bool) (*SimpleResult, error) {
	if clientIP == "" {
		clientIP = UNKNOWN_CLIENT_IP
	}
	allowed, _, err := s.Rate.Allow(ctx, "choose:"+clientIP, 10, 10*60)
	if err != nil {
		loggerFor().Error("choose_rate_error", map[string]any{"error": err.Error()})
	}
	if !allowed {
		return &SimpleResult{OK: false, Error: msgRateLimitGeneric}, nil
	}

	payload, ok, verr := s.Signer.Verify(ctx, token)
	if !ok || verr != nil {
		// Any signature/expiry error = "account selection session expired" (same TS behavior)
		return &SimpleResult{OK: false, Error: msgChooseSignedOut}, nil
	}
	uids := map[int64]bool{}
	if raw, ok := payload["uids"].(string); ok {
		for _, part := range strings.Split(raw, ",") {
			var n int64
			if _, err := fmt.Sscanf(strings.TrimSpace(part), "%d", &n); err == nil && n > 0 {
				uids[n] = true
			}
		}
	}
	if !uids[userID] {
		return &SimpleResult{OK: false, Error: msgChooseInvalidAcc}, nil
	}

	u, err := scanUserRow(s.Pool.QueryRow(ctx, `select `+userSelectColumns+` from users where id = $1`, userID))
	if err != nil {
		return nil, err
	}
	if u == nil || u.IsActive != 1 {
		return &SimpleResult{OK: false, Error: msgChooseInactive}, nil
	}
	mustChange, err := s.IssueSessionFor(ctx, w, userID, remember)
	if err != nil {
		return nil, err
	}
	return &SimpleResult{OK: true, MustChange: mustChange}, nil
}

// ErrMalformedSentinel keeps the errors import — a signature error in Verify is returned as an error
// (MALFORMED/BAD_SIGNATURE/EXPIRED) and all become one UI message.
var ErrMalformedSentinel = errors.New("verify")

var _ = ErrMalformedSentinel

// Logout is a port of logout(): delete all user sessions (log out everywhere), delete
// the token fallback, clear the idle lock, and remove both cookie names.
func (s *Service) Logout(ctx context.Context, w http.ResponseWriter, token string) error {
	var me *session.User
	if token != "" {
		me, _ = s.Store.Get(ctx, token, true)
	}
	if me != nil {
		if _, err := s.Pool.Exec(ctx, `delete from sessions where "userId" = $1`, me.ID); err != nil {
			return err
		}
	}
	if token != "" {
		if _, err := s.Pool.Exec(ctx, `delete from sessions where token = $1`, sha256Hex(token)); err != nil {
			return err
		}
	}
	if me != nil {
		s.clearLock(ctx, me.ID)
	}
	s.clearSessionCookies(w)
	return nil
}
