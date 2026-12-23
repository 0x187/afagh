// ═══ Channel broadcast posting (*_CHANNEL settings) ═══
// Next only stored BALE_CHANNEL / EITAA_CHANNEL / SOROUSH_CHANNEL /
// TELEGRAM_CHANNEL in the templates panel and never posted to them. This is
// the consumer: an admin-authored announcement is posted to each configured
// public channel through the same bot send path as user messages
// (sendMessage with chat_id = channel id), and every attempt is recorded in
// notification_deliveries under the acting admin (userId is NOT NULL there).
// Unconfigured channels report SKIPPED with the missing setting named.
package messaging

import (
	"context"
	"strings"
)

// BroadcastChannels are the messengers with a public-channel setting.
var BroadcastChannels = []string{"BALE", "EITAA", "SOROUSH", "TELEGRAM"}

// channelSettingKey maps a messenger to its channel-id setting.
func channelSettingKey(channel string) string {
	switch channel {
	case "BALE":
		return "BALE_CHANNEL"
	case "EITAA":
		return "EITAA_CHANNEL"
	case "SOROUSH":
		return "SOROUSH_CHANNEL"
	case "TELEGRAM":
		return "TELEGRAM_CHANNEL"
	}
	return ""
}

// ChannelTarget returns the configured channel id for a messenger ("" = unset).
func (s *Service) ChannelTarget(ctx context.Context, channel string) string {
	key := channelSettingKey(channel)
	if key == "" {
		return ""
	}
	return s.setting(ctx, key)
}

// Broadcast posts text to the requested channels (all broadcast channels when
// channels is empty) and records each attempt. actorID is the admin posting.
func (s *Service) Broadcast(ctx context.Context, actorID int64, text string, channels []string) []DeliveryResult {
	want := map[string]bool{}
	for _, c := range channels {
		want[strings.ToUpper(strings.TrimSpace(c))] = true
	}
	signature := s.setting(ctx, "NOTIFY_SIGNATURE")
	body := text
	if signature != "" {
		body = text + "\n" + signature
	}
	results := []DeliveryResult{}
	for _, ch := range BroadcastChannels {
		if len(want) > 0 && !want[ch] {
			continue
		}
		target := s.ChannelTarget(ctx, ch)
		var r DeliveryResult
		if target == "" {
			r = DeliveryResult{Channel: ch, Status: "SKIPPED",
				Error: ptr("شناسهٔ کانال " + channelLabels[ch] + " تنظیم نشده است (" + channelSettingKey(ch) + ").")}
		} else {
			r = s.SendMessenger(ctx, ch, target, body)
		}
		results = append(results, r)
		if s.Pool != nil && actorID > 0 {
			_, _ = s.Pool.Exec(ctx, `
				insert into notification_deliveries ("userId","eventCode",channel,target,status,"providerRef",error,body,"durationMs")
				values ($1,'CHANNEL_BROADCAST',$2,$3,$4,$5,$6,$7,$8)`,
				actorID, r.Channel, r.Target, r.Status, r.ProviderRef, r.Error,
				truncate(body, 1000), r.DurationMs)
		}
	}
	return results
}
