// ═══ Outbound Moodle web-service client (MOODLE_URL + MOODLE_TOKEN) ═══
// Next only stored these two settings in the templates panel; the consumer
// here is a real, config-driven connection check against Moodle's REST
// web service (core_webservice_get_site_info). Missing config is reported,
// never faked. The token is sent in the POST body only and never logged
// or returned.
package lmsapi

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"backend-go/internal/settings"
)

// MoodleSiteInfo is the subset of core_webservice_get_site_info we surface.
type MoodleSiteInfo struct {
	SiteName  string `json:"siteName"`
	SiteURL   string `json:"siteUrl"`
	Release   string `json:"release"`
	Version   string `json:"version"`
	Functions int    `json:"functions"`
}

// MoodleStatus reports configuration + (optionally) live reachability.
type MoodleStatus struct {
	Configured bool            `json:"configured"`
	URL        string          `json:"url"`
	HasToken   bool            `json:"hasToken"`
	Site       *MoodleSiteInfo `json:"site,omitempty"`
	Error      string          `json:"error,omitempty"`
}

// MoodleConfig reads MOODLE_URL / MOODLE_TOKEN from settings.
func (s *Service) MoodleConfig(ctx context.Context) (baseURL, token string) {
	if s.Settings == nil {
		return "", ""
	}
	u, _ := s.Settings.Get(ctx, "MOODLE_URL")
	t, _ := s.Settings.Get(ctx, "MOODLE_TOKEN")
	return strings.TrimRight(strings.TrimSpace(u), "/"), strings.TrimSpace(t)
}

// TestMoodleConnection calls core_webservice_get_site_info on the configured
// Moodle. The URL passes the same SSRF guard as save-time validation.
func (s *Service) TestMoodleConnection(ctx context.Context) MoodleStatus {
	base, token := s.MoodleConfig(ctx)
	st := MoodleStatus{URL: base, HasToken: token != ""}
	if base == "" || token == "" {
		st.Error = "مودل پیکربندی نشده است: MOODLE_URL و MOODLE_TOKEN را در تنظیمات وارد کنید."
		return st
	}
	st.Configured = true
	if err := settings.AssertSafeURL(ctx, base, "MOODLE_URL", true); err != nil {
		st.Error = "نشانی مودل ناامن است: " + err.Error()
		return st
	}
	form := url.Values{
		"wstoken":            {token},
		"wsfunction":         {"core_webservice_get_site_info"},
		"moodlewsrestformat": {"json"},
	}
	reqCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(reqCtx, http.MethodPost,
		base+"/webservice/rest/server.php", strings.NewReader(form.Encode()))
	if err != nil {
		st.Error = "ساخت درخواست مودل ناموفق بود."
		return st
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		st.Error = "ارتباط با سامانهٔ مودل برقرار نشد."
		return st
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		st.Error = fmt.Sprintf("مودل پاسخ HTTP %d برگرداند.", resp.StatusCode)
		return st
	}
	var data struct {
		SiteName  string `json:"sitename"`
		SiteURL   string `json:"siteurl"`
		Release   string `json:"release"`
		Version   string `json:"version"`
		Functions []any  `json:"functions"`
		Exception string `json:"exception"`
		ErrorCode string `json:"errorcode"`
		Message   string `json:"message"`
	}
	if err := json.Unmarshal(body, &data); err != nil {
		st.Error = "پاسخ مودل قابل خواندن نیست (JSON نامعتبر)."
		return st
	}
	if data.Exception != "" || data.ErrorCode != "" {
		msg := strings.TrimSpace(data.Message)
		if msg == "" {
			msg = data.ErrorCode
		}
		// Never echo the token back even if Moodle reflected it.
		msg = strings.ReplaceAll(msg, token, "***")
		st.Error = "مودل درخواست را نپذیرفت: " + msg
		return st
	}
	st.Site = &MoodleSiteInfo{
		SiteName: data.SiteName, SiteURL: data.SiteURL,
		Release: data.Release, Version: data.Version,
		Functions: len(data.Functions),
	}
	return st
}
