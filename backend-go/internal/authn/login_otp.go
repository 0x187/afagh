package authn

// ═══ OTP login — port of afagh-next/src/lib/login-otp.ts + login-otp-core.ts ═══
//
// Messenger-only (no SMS, no in-app): the code goes to channels already
// registered on the account; an entered mobile is a matching gate, never a
// destination. Request answers are always the generic public message (no
// account enumeration). One code covers all accounts of the same person;
// multiple matched accounts reuse the password-login account-choice flow
// (signed 5-minute token, remember-device passed through choose-account).
// OTP never changes the password; it only issues a session (mustChange
// enforcement included, via IssueSessionFor).

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"fmt"
	"net/http"
	"os"
	"strings"
	"time"

	"backend-go/internal/messaging"
)

const (
	loginOTPTargetType  = "LOGIN_OTP"
	loginOTPEvent       = "LOGIN_OTP"
	loginOTPTTLMinutes  = 5
	loginOTPMaxAttempts = 5
	loginOTPPublicMsg   = "اگر این شناسه در سامانه فعال باشد و راه ارتباطی (پیام‌رسان) برای آن ثبت شده باشد، کد تأیید برای شما ارسال می‌شود."
	loginOTPInvalidMsg  = "کد تأیید نادرست یا منقضی شده است."
	loginOTPRateMsg     = "تعداد تلاش‌ها بیش از حد مجاز است. چند دقیقهٔ دیگر دوباره تلاش کنید."
	loginOTPDisabledMsg = "ورود با کد یکبارمصرف در حال حاضر فعال نیست."
	loginOTPSignFailMsg = "خطای داخلی در آماده‌سازی انتخاب حساب. لطفاً با رمز عبور وارد شوید."
)

// loginOTPKey ports otpKey(): shared secret with a dedicated context suffix
// so a login code is never interchangeable with a password-reset code.
func loginOTPKey() string {
	base := strings.TrimSpace(os.Getenv("AFAGH_OTP_SECRET"))
	if base == "" {
		base = strings.TrimSpace(os.Getenv("TICKET_TOKEN_SECRET"))
	}
	if base == "" {
		if ConfigFromEnv().Production {
			return ""
		}
		base = "afagh"
	}
	return base + ":login-otp:v1"
}

// HashLoginOTP is HMAC-SHA256 of "userId:otp" — the raw code is never stored.
func HashLoginOTP(userID int64, otp string) string {
	mac := hmac.New(sha256.New, []byte(loginOTPKey()))
	mac.Write([]byte(fmt.Sprintf("%d:%s", userID, otp)))
	return hex.EncodeToString(mac.Sum(nil))
}

func loginOTPHashEquals(a, b string) bool {
	ba, errA := hex.DecodeString(a)
	bb, errB := hex.DecodeString(b)
	return errA == nil && errB == nil && len(ba) > 0 && len(ba) == len(bb) &&
		subtle.ConstantTimeCompare(ba, bb) == 1
}

// IsLoginOTPFormat ports isLoginOtpFormat (Persian/Arabic digits normalized).
func IsLoginOTPFormat(v string) bool {
	s := strings.TrimSpace(ToEnDigits(v))
	if len(s) != 6 {
		return false
	}
	for _, r := range s {
		if r < '0' || r > '9' {
			return false
		}
	}
	return true
}

// LoginOTPChannels ports loginOtpChannels: messengers only — SMS and INAPP
// are dropped, duplicates removed, case normalized.
func LoginOTPChannels(channels []string) []string {
	out := []string{}
	for _, raw := range channels {
		ch := strings.ToUpper(strings.TrimSpace(raw))
		if ch == "" || ch == "SMS" || ch == "INAPP" {
			continue
		}
		found := false
		for _, o := range out {
			if o == ch {
				found = true
			}
		}
		if !found {
			out = append(out, ch)
		}
	}
	return out
}

// LoginOTPEnabled reads LOGIN_OTP_ENABLED (default/error ⇒ true, like
// getBool('LOGIN_OTP_ENABLED').catch(() => true) in Next).
func (s *Service) LoginOTPEnabled(ctx context.Context) bool {
	getter, ok := s.Settings.(interface {
		Get(ctx context.Context, key string) (string, error)
	})
	if !ok || getter == nil {
		return true
	}
	raw, err := getter.Get(ctx, "LOGIN_OTP_ENABLED")
	if err != nil {
		return true
	}
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "1", "true", "yes", "on":
		return true
	}
	return false
}

// hit/reset are optional limiter capabilities (ratelimit.Limiter).
type otpRateExtra interface {
	Hit(ctx context.Context, key string, windowSec int) error
	Reset(ctx context.Context, key string) error
}

func (s *Service) otpHit(ctx context.Context, key string, windowSec int) {
	if extra, ok := s.Rate.(otpRateExtra); ok {
		_ = extra.Hit(ctx, key, windowSec)
	}
}

func (s *Service) otpReset(ctx context.Context, key string) {
	if extra, ok := s.Rate.(otpRateExtra); ok {
		_ = extra.Reset(ctx, key)
	}
}

// RequestLoginOTP ports requestLoginOtp: 5/15min per identifier, 30/15min
// per IP; always the generic public message on success.
func (s *Service) RequestLoginOTP(ctx context.Context, identifier, mobile, clientIP string) (*ResetRequestResult, error) {
	if clientIP == "" {
		clientIP = UNKNOWN_CLIENT_IP
	}
	clean := ToEnDigits(strings.TrimSpace(identifier))
	if clean == "" {
		return &ResetRequestResult{Error: "کد پرسنلی یا شماره دانشجویی را وارد کنید."}, nil
	}
	if !s.LoginOTPEnabled(ctx) || loginOTPKey() == "" {
		return &ResetRequestResult{Error: loginOTPDisabledMsg}, nil
	}
	if !s.resetRateOK(ctx, "loginotp:ip:"+sha256Hex(clientIP)[:24], 30, 15*60) {
		return &ResetRequestResult{Error: loginOTPRateMsg}, nil
	}
	if !s.resetRateOK(ctx, "loginotp:id:"+sha256Hex(clean)[:24], 5, 15*60) {
		return &ResetRequestResult{Error: loginOTPRateMsg}, nil
	}

	cands, err := s.resolveResetCandidates(ctx, clean)
	if err != nil {
		return nil, err
	}
	wantMobile := NormalizeMobile(mobile)
	targets := cands
	if wantMobile != "" {
		targets = []resetCandidate{}
		for _, c := range cands {
			if NormalizeMobile(c.Mobile) == wantMobile {
				targets = append(targets, c)
			}
		}
	}

	// One code for every account of the same person.
	otp := generateResetOTP()
	expiresAt := time.Now().Add(loginOTPTTLMinutes * time.Minute)
	issued := 0
	for _, cand := range targets {
		channels := LoginOTPChannels(s.externalChannelsFor(ctx, cand.ID, cand.Mobile))
		if len(channels) == 0 {
			continue
		}
		tx, err := s.Pool.Begin(ctx)
		if err != nil {
			return nil, err
		}
		_, err = tx.Exec(ctx, `
			update verification_otps set "isUsed" = 1
			 where "targetId" = $1 and "targetType" = $2 and "isUsed" = 0`,
			cand.ID, loginOTPTargetType)
		if err == nil {
			_, err = tx.Exec(ctx, `
				insert into verification_otps ("targetId","targetType","otpHash","expiresAt","isUsed")
				values ($1,$2,$3,$4,0)`,
				cand.ID, loginOTPTargetType, HashLoginOTP(cand.ID, otp), expiresAt)
		}
		if err != nil {
			_ = tx.Rollback(ctx)
			return nil, err
		}
		resetAuditTx(ctx, tx, cand.ID, "LOGIN_OTP_REQUESTED",
			"channels="+strings.Join(channels, ","))
		if err := tx.Commit(ctx); err != nil {
			return nil, err
		}
		issued++
		text := fmt.Sprintf("کد ورود آفاق: %s\nاین کد تا %d دقیقه معتبر است. اگر شما درخواست نداده‌اید، این پیام را نادیده بگیرید.",
			otp, loginOTPTTLMinutes)
		messaging.NotifyExternalForcedDefault(ctx, cand.ID, loginOTPEvent, text, channels)
	}

	// A fresh code means a fresh wrong-code attempt budget.
	if issued > 0 {
		s.otpReset(ctx, "loginotp:try:"+sha256Hex(clean)[:24])
	}
	return &ResetRequestResult{OK: true, Message: loginOTPPublicMsg}, nil
}

// LoginWithOTP ports loginWithOtp: 10/15min per identifier, 40/15min per
// IP; 5 wrong codes invalidate the open codes. remember is honored exactly
// like password login (SESSION_REMEMBER_DAYS gate inside IssueSessionFor,
// and through choose-account for the multi-account path).
func (s *Service) LoginWithOTP(ctx context.Context, w http.ResponseWriter, identifier, otp string, remember bool, clientIP string) (*LoginResult, error) {
	if clientIP == "" {
		clientIP = UNKNOWN_CLIENT_IP
	}
	clean := ToEnDigits(strings.TrimSpace(identifier))
	cleanOTP := strings.TrimSpace(ToEnDigits(otp))
	if clean == "" {
		return &LoginResult{Error: "شناسهٔ کاربری نامعتبر است."}, nil
	}
	if !IsLoginOTPFormat(cleanOTP) {
		return &LoginResult{Error: "کد تأیید باید ۶ رقم باشد."}, nil
	}
	if !s.LoginOTPEnabled(ctx) || loginOTPKey() == "" {
		return &LoginResult{Error: loginOTPDisabledMsg}, nil
	}
	if !s.resetRateOK(ctx, "loginotp-v:ip:"+sha256Hex(clientIP)[:24], 40, 15*60) {
		return &LoginResult{Error: loginOTPRateMsg}, nil
	}
	if !s.resetRateOK(ctx, "loginotp-v:id:"+sha256Hex(clean)[:24], 10, 15*60) {
		return &LoginResult{Error: loginOTPRateMsg}, nil
	}

	cands, err := s.resolveResetCandidates(ctx, clean)
	if err != nil {
		return nil, err
	}
	if len(cands) == 0 {
		return &LoginResult{Error: loginOTPInvalidMsg}, nil
	}
	ids := make([]int64, 0, len(cands))
	for _, c := range cands {
		ids = append(ids, c.ID)
	}
	attemptsKey := "loginotp:try:" + sha256Hex(clean)[:24]

	rows, err := s.Pool.Query(ctx, `
		select "targetId", "otpHash" from verification_otps
		 where "targetId" = any($1::int[]) and "targetType" = $2
		   and "isUsed" = 0 and "expiresAt" > now()
		 order by id desc`, ids, loginOTPTargetType)
	if err != nil {
		return nil, err
	}
	matchedIDs := map[int64]bool{}
	for rows.Next() {
		var targetID int64
		var otpHash string
		if rows.Scan(&targetID, &otpHash) != nil {
			continue
		}
		// Each row's hash is recomputed with that row's own user id — another
		// account's code is never accepted for this account.
		if loginOTPHashEquals(otpHash, HashLoginOTP(targetID, cleanOTP)) {
			matchedIDs[targetID] = true
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}

	if len(matchedIDs) == 0 {
		s.otpHit(ctx, attemptsKey, 15*60)
		if s.countRate(ctx, attemptsKey) >= loginOTPMaxAttempts {
			_, _ = s.Pool.Exec(ctx, `
				update verification_otps set "isUsed" = 1
				 where "targetId" = any($1::int[]) and "targetType" = $2 and "isUsed" = 0`,
				ids, loginOTPTargetType)
		}
		return &LoginResult{Error: loginOTPInvalidMsg}, nil
	}

	matched := []resetCandidate{}
	for _, c := range cands {
		if matchedIDs[c.ID] {
			matched = append(matched, c)
		}
	}
	if len(matched) == 0 {
		return &LoginResult{Error: loginOTPInvalidMsg}, nil
	}

	matchedIDList := make([]int64, 0, len(matched))
	for _, m := range matched {
		matchedIDList = append(matchedIDList, m.ID)
	}
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, `
		update verification_otps set "isUsed" = 1
		 where "targetId" = any($1::int[]) and "targetType" = $2 and "isUsed" = 0`,
		matchedIDList, loginOTPTargetType); err != nil {
		return nil, err
	}
	for _, m := range matched {
		resetAuditTx(ctx, tx, m.ID, "LOGIN_OTP_VERIFIED", "login OTP verified")
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	s.otpReset(ctx, attemptsKey)

	if len(matched) == 1 {
		mustChange, err := s.IssueSessionFor(ctx, w, matched[0].ID, remember)
		if err != nil {
			return nil, err
		}
		return &LoginResult{OK: true, MustChange: mustChange}, nil
	}

	uids := make([]string, 0, len(matched))
	for _, m := range matched {
		uids = append(uids, fmt.Sprintf("%d", m.ID))
	}
	token, err := s.Signer.Sign(ctx, map[string]any{"uids": strings.Join(uids, ","), "ident": clean}, 5*60)
	if err != nil {
		loggerFor().Error("login_otp_choice_sign_failed", map[string]any{"error": err.Error()})
		return &LoginResult{Error: loginOTPSignFailMsg}, nil
	}
	candidates, err := s.candidateSummaries(ctx, matchedIDList)
	if err != nil {
		return nil, err
	}
	return &LoginResult{OK: false, NeedChoice: true, Token: token, Candidates: candidates}, nil
}
