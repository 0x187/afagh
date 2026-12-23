package messaging

import (
	"context"
	"encoding/json"
	"strings"
)

// NotifyExternalForced is the forceExternal variant of
// notifyUserMultichannel: external delivery runs even when
// NOTIFY_ENABLED is off (security flows such as password reset), on
// exactly the channels given. OTP event bodies are stored redacted.
// Returns the number of SENT deliveries.
func (s *Service) NotifyExternalForced(ctx context.Context, userID int64, eventCode, text string, channels []string) int {
	if s == nil || userID <= 0 {
		return 0
	}
	signature := s.setting(ctx, "NOTIFY_SIGNATURE")
	body := text
	if signature != "" {
		body = text + "\n" + signature
	}
	storedText := text
	if IsOtpEvent(eventCode) {
		storedText = "[REDACTED]"
	}
	payload, _ := json.Marshal(map[string]any{"text": storedText})
	var notificationID *int64
	var id int64
	if err := s.Pool.QueryRow(ctx, `
		insert into notifications ("userId","eventCode",payload)
		values ($1,$2,$3) returning id`, userID, eventCode, string(payload)).Scan(&id); err == nil {
		notificationID = &id
	}

	storedBody := truncate(body, 1000)
	if IsOtpEvent(eventCode) {
		storedBody = "[REDACTED]"
	}
	sent := 0
	seen := map[string]bool{}
	for _, ch := range channels {
		ch = strings.ToUpper(strings.TrimSpace(ch))
		if ch == "INAPP" || !validChannels[ch] || seen[ch] {
			continue
		}
		seen[ch] = true
		target := s.addressFor(ctx, userID, ch)
		var r DeliveryResult
		if target == nil {
			r = DeliveryResult{Channel: ch, Status: "SKIPPED", Error: ptr("نشانی کاربر در این کانال ثبت نشده است.")}
		} else if ch == "SMS" {
			r = s.SendSMS(ctx, *target, body)
		} else {
			r = s.SendMessenger(ctx, ch, *target, body)
		}
		if r.Status == "SENT" {
			sent++
		}
		_, _ = s.Pool.Exec(ctx, `
			insert into notification_deliveries ("userId","notificationId","eventCode",channel,target,status,"providerRef",error,body,"durationMs")
			values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
			userID, notificationID, eventCode, r.Channel, r.Target, r.Status,
			r.ProviderRef, r.Error, storedBody, r.DurationMs)
	}
	return sent
}

// NotifyExternalForcedDefault runs NotifyExternalForced on the global service.
func NotifyExternalForcedDefault(ctx context.Context, userID int64, eventCode, text string, channels []string) int {
	if Default == nil || userID <= 0 {
		return 0
	}
	return Default.NotifyExternalForced(ctx, userID, eventCode, text, channels)
}
