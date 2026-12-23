// ═══ Forgot-password OTP reset — port of lib/password-reset.ts ═══
//
// Step 1 always answers with the generic message (no account
// enumeration); the code goes only to channels already registered on
// the account (an entered mobile is a matching gate, never a
// destination). Step 2 verifies the HMAC-hashed code, applies the
// password policy, invalidates every session and audits both steps.
package authn

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"fmt"
	"math/big"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"backend-go/internal/messaging"
)

const (
	resetOTPTargetType = "PASSWORD_RESET"
	resetOTPTTLMinutes = 10
	resetGenericMsg    = "اگر این شناسه در سامانه فعال باشد و راه ارتباطی (موبایل یا پیام‌رسان) برای آن ثبت شده باشد، کد تأیید برای شما ارسال می‌شود."
	resetOTPError      = "کد تأیید نادرست یا منقضی شده است."
)

func resetOTPSecret() string {
	if v := strings.TrimSpace(os.Getenv("AFAGH_OTP_SECRET")); v != "" {
		return v
	}
	if v := strings.TrimSpace(os.Getenv("TICKET_TOKEN_SECRET")); v != "" {
		return v
	}
	return "afagh:password-reset-otp:v1"
}

// HashResetOTP HMAC-SHA256 of "userId:otp" — the raw code is never stored.
func HashResetOTP(userID int64, otp string) string {
	mac := hmac.New(sha256.New, []byte(resetOTPSecret()))
	mac.Write([]byte(fmt.Sprintf("%d:%s", userID, otp)))
	return hex.EncodeToString(mac.Sum(nil))
}

func generateResetOTP() string {
	n, err := rand.Int(rand.Reader, big.NewInt(1_000_000))
	if err != nil {
		return "000000"
	}
	return fmt.Sprintf("%06d", n.Int64())
}

// NormalizeMobile port of normalizeMobile (digits only, English digits).
func NormalizeMobile(v string) string {
	s := ToEnDigits(v)
	var b strings.Builder
	for _, r := range s {
		if r >= '0' && r <= '9' {
			b.WriteRune(r)
		}
	}
	return b.String()
}

type resetCandidate struct {
	ID           int64
	NationalCode string
	Mobile       string
	IsActive     int
}

// resolveResetCandidates port of resolveCandidates: staff codes (with
// same-person expansion) first, student code only when no staff match;
// active accounts only.
func (s *Service) resolveResetCandidates(ctx context.Context, clean string) ([]resetCandidate, error) {
	if clean == "" {
		return nil, nil
	}
	linked := map[string]bool{clean: true}
	if nc, ok := staffNCMap[clean]; ok {
		for _, c := range ncToCodes[nc] {
			linked[c] = true
		}
	}
	for _, c := range ncToCodes[clean] {
		linked[c] = true
	}
	codes := make([]string, 0, len(linked))
	for c := range linked {
		codes = append(codes, c)
	}

	collect := func(query string, arg any) ([]resetCandidate, error) {
		rows, err := s.Pool.Query(ctx, query, arg)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		seen := map[int64]bool{}
		out := []resetCandidate{}
		for rows.Next() {
			var c resetCandidate
			var nc, mobile *string
			if err := rows.Scan(&c.ID, &nc, &mobile, &c.IsActive); err != nil {
				return nil, err
			}
			if nc != nil {
				c.NationalCode = *nc
			}
			if mobile != nil {
				c.Mobile = *mobile
			}
			if c.IsActive != 0 && !seen[c.ID] {
				seen[c.ID] = true
				out = append(out, c)
			}
		}
		return out, rows.Err()
	}

	cands, err := collect(`
		select u.id, u."nationalCode", u.mobile, coalesce(u."isActive",0)
		  from staff st join users u on u.id = st."userId"
		 where st."staffCode" = any($1) order by u.id`, codes)
	if err != nil {
		return nil, err
	}
	if len(cands) == 0 {
		cands, err = collect(`
			select u.id, u."nationalCode", u.mobile, coalesce(u."isActive",0)
			  from students stu join users u on u.id = stu."userId"
			 where stu."studentCode" = $1 order by u.id`, clean)
		if err != nil {
			return nil, err
		}
	}
	return cands, nil
}

// externalChannelsFor port of externalChannelsFor.
func (s *Service) externalChannelsFor(ctx context.Context, userID int64, mobile string) []string {
	out := []string{}
	if strings.TrimSpace(mobile) != "" {
		out = append(out, "SMS")
	}
	rows, err := s.Pool.Query(ctx, `
		select channel, coalesce(address,''), coalesce("isActive",0)
		  from notification_channels where "userId" = $1`, userID)
	if err != nil {
		return out
	}
	defer rows.Close()
	hasSMSChannel := false
	for rows.Next() {
		var ch, address string
		var active int
		if rows.Scan(&ch, &address, &active) != nil {
			continue
		}
		if active != 1 || address == "" {
			continue
		}
		if ch == "SMS" {
			hasSMSChannel = true
			continue
		}
		if ch == "INAPP" {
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
	if hasSMSChannel {
		found := false
		for _, o := range out {
			if o == "SMS" {
				found = true
			}
		}
		if !found {
			out = append([]string{"SMS"}, out...)
		}
	}
	return out
}

func (s *Service) resetRateOK(ctx context.Context, key string, limit, windowSec int) bool {
	if s.Rate == nil {
		return true
	}
	ok, _, err := s.Rate.Allow(ctx, key, limit, windowSec)
	if err != nil {
		return true // fail-open like the reference limiter path
	}
	return ok
}

func resetAuditTx(ctx context.Context, tx pgx.Tx, userID int64, action, details string) {
	iso := time.Now().UTC().Format("2006-01-02T15:04:05.000Z")
	h := sha256.Sum256([]byte("|" + action + "|" + strconv.FormatInt(userID, 10) + "|" + iso))
	var prev string
	_ = tx.QueryRow(ctx, `select coalesce(hash,'') from audit_logs order by id desc limit 1`).Scan(&prev)
	_, _ = tx.Exec(ctx, `
		insert into audit_logs ("actorUserId", action, "entityType", "entityId", details, "prevHash", hash)
		values ($1,$2,'user',$3,$4,$5,$6)`,
		userID, action, userID, details, prev, hex.EncodeToString(h[:]))
}

// ResetRequestResult step-1 outcome.
type ResetRequestResult struct {
	OK      bool
	Error   string
	Message string
}

// RequestPasswordReset port of requestPasswordReset.
func (s *Service) RequestPasswordReset(ctx context.Context, identifier, mobile, clientIP string) (*ResetRequestResult, error) {
	if clientIP == "" {
		clientIP = UNKNOWN_CLIENT_IP
	}
	clean := ToEnDigits(strings.TrimSpace(identifier))
	if clean == "" {
		return &ResetRequestResult{Error: "کد پرسنلی یا شماره دانشجویی را وارد کنید."}, nil
	}
	if !s.resetRateOK(ctx, "pwreset:ip:"+sha256Hex(clientIP)[:24], 30, 15*60) {
		return &ResetRequestResult{Error: "تعداد درخواست‌ها بیش از حد مجاز است. چند دقیقهٔ دیگر دوباره تلاش کنید."}, nil
	}
	if !s.resetRateOK(ctx, "pwreset:id:"+sha256Hex(clean)[:24], 5, 15*60) {
		return &ResetRequestResult{Error: "تعداد درخواست‌ها بیش از حد مجاز است. چند دقیقهٔ دیگر دوباره تلاش کنید."}, nil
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

	for _, cand := range targets {
		channels := s.externalChannelsFor(ctx, cand.ID, cand.Mobile)
		if len(channels) == 0 {
			continue
		}
		otp := generateResetOTP()
		expiresAt := time.Now().Add(resetOTPTTLMinutes * time.Minute)
		tx, err := s.Pool.Begin(ctx)
		if err != nil {
			return nil, err
		}
		_, err = tx.Exec(ctx, `
			update verification_otps set "isUsed" = 1
			 where "targetId" = $1 and "targetType" = $2 and "isUsed" = 0`,
			cand.ID, resetOTPTargetType)
		if err == nil {
			_, err = tx.Exec(ctx, `
				insert into verification_otps ("targetId","targetType","otpHash","expiresAt","isUsed")
				values ($1,$2,$3,$4,0)`,
				cand.ID, resetOTPTargetType, HashResetOTP(cand.ID, otp), expiresAt)
		}
		if err != nil {
			_ = tx.Rollback(ctx)
			return nil, err
		}
		resetAuditTx(ctx, tx, cand.ID, "PASSWORD_RESET_REQUESTED",
			"channels="+strings.Join(channels, ","))
		if err := tx.Commit(ctx); err != nil {
			return nil, err
		}

		text := fmt.Sprintf("کد بازیابی رمز عبور آفاق: %s\nاین کد تا %d دقیقه معتبر است. اگر شما درخواست نداده‌اید، این پیام را نادیده بگیرید.",
			otp, resetOTPTTLMinutes)
		messaging.NotifyExternalForcedDefault(ctx, cand.ID, "PASSWORD_RESET_OTP", text, channels)
	}

	return &ResetRequestResult{OK: true, Message: resetGenericMsg}, nil
}

// ConfirmPasswordReset port of confirmPasswordReset.
func (s *Service) ConfirmPasswordReset(ctx context.Context, identifier, otp, newPassword, clientIP string) (*SimpleResult, error) {
	if clientIP == "" {
		clientIP = UNKNOWN_CLIENT_IP
	}
	clean := ToEnDigits(strings.TrimSpace(identifier))
	cleanOTP := strings.TrimSpace(ToEnDigits(otp))
	if clean == "" {
		return &SimpleResult{Error: "شناسهٔ کاربری نامعتبر است."}, nil
	}
	if len(cleanOTP) != 6 {
		return &SimpleResult{Error: "کد تأیید باید ۶ رقم باشد."}, nil
	}
	for _, r := range cleanOTP {
		if r < '0' || r > '9' {
			return &SimpleResult{Error: "کد تأیید باید ۶ رقم باشد."}, nil
		}
	}
	if !s.resetRateOK(ctx, "pwreset-verify:ip:"+sha256Hex(clientIP)[:24], 40, 15*60) {
		return &SimpleResult{Error: "تعداد تلاش‌ها بیش از حد مجاز است. چند دقیقهٔ دیگر دوباره تلاش کنید."}, nil
	}
	if !s.resetRateOK(ctx, "pwreset-verify:id:"+sha256Hex(clean)[:24], 10, 15*60) {
		return &SimpleResult{Error: "تعداد تلاش‌ها بیش از حد مجاز است. چند دقیقهٔ دیگر دوباره تلاش کنید."}, nil
	}

	cands, err := s.resolveResetCandidates(ctx, clean)
	if err != nil {
		return nil, err
	}
	if len(cands) == 0 {
		return &SimpleResult{Error: resetOTPError}, nil
	}
	ids := make([]int64, 0, len(cands))
	byID := map[int64]resetCandidate{}
	for _, c := range cands {
		ids = append(ids, c.ID)
		byID[c.ID] = c
	}
	rows, err := s.Pool.Query(ctx, `
		select "targetId", "otpHash" from verification_otps
		 where "targetId" = any($1::int[]) and "targetType" = $2
		   and "isUsed" = 0 and "expiresAt" > now()
		 order by id desc`, ids, resetOTPTargetType)
	if err != nil {
		return nil, err
	}
	var matched *resetCandidate
	for rows.Next() {
		var targetID int64
		var otpHash string
		if rows.Scan(&targetID, &otpHash) != nil {
			continue
		}
		expected := HashResetOTP(targetID, cleanOTP)
		a, errA := hex.DecodeString(otpHash)
		b, errB := hex.DecodeString(expected)
		if errA == nil && errB == nil && len(a) == len(b) &&
			subtle.ConstantTimeCompare(a, b) == 1 {
			c := byID[targetID]
			matched = &c
			break
		}
	}
	rows.Close()
	if matched == nil {
		return &SimpleResult{Error: resetOTPError}, nil
	}

	roleRows, err := s.Pool.Query(ctx, `
		select r.code from user_roles ur join roles r on r.id = ur."roleId"
		 where ur."userId" = $1`, matched.ID)
	if err != nil {
		return nil, err
	}
	roles := []string{}
	for roleRows.Next() {
		var code string
		if roleRows.Scan(&code) == nil && code != "" {
			roles = append(roles, code)
		}
	}
	roleRows.Close()

	isEndUser := len(roles) > 0
	for _, r := range roles {
		if r != "STUDENT" && r != "PROFESSOR" {
			isEndUser = false
		}
	}
	minLength := PasswordMinLengthStaff
	if isEndUser {
		minLength = PasswordMinLengthStudent
	}
	trimmed := strings.TrimSpace(newPassword)
	if policyErr := CheckNewPassword(trimmed, minLength,
		[]string{matched.NationalCode, clean, matched.Mobile}); policyErr != "" {
		return &SimpleResult{Error: policyErr}, nil
	}

	hash, err := HashPassword(trimmed)
	if err != nil {
		return nil, err
	}
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, `
		update users set "passwordHash" = $1, "mustChangePassword" = 0 where id = $2`,
		hash, matched.ID); err != nil {
		return nil, err
	}
	if _, err := tx.Exec(ctx, `
		update verification_otps set "isUsed" = 1
		 where "targetId" = $1 and "targetType" = $2 and "isUsed" = 0`,
		matched.ID, resetOTPTargetType); err != nil {
		return nil, err
	}
	if _, err := tx.Exec(ctx, `delete from sessions where "userId" = $1`, matched.ID); err != nil {
		return nil, err
	}
	resetAuditTx(ctx, tx, matched.ID, "PASSWORD_RESET_COMPLETED",
		"forgot-password OTP verified; sessions invalidated")
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	if s.Locks != nil {
		_ = s.Locks.ClearLock(ctx, matched.ID)
	}
	return &SimpleResult{OK: true}, nil
}
