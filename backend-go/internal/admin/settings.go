// ═══ System settings (admin) — port of admin/settings + settings-actions ═══
package admin

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"backend-go/internal/session"
	"backend-go/internal/settings"
)

// SettingView is one setting as sent to the panel (SettingView in
// settings-shared.ts). Secret values are masked — never sent to the browser.
type SettingView struct {
	Key      string           `json:"key"`
	Env      string           `json:"env"`
	Group    string           `json:"group"`
	Label    string           `json:"label"`
	Type     string           `json:"type"`
	Help     string           `json:"help,omitempty"`
	EnvOnly  bool             `json:"envOnly,omitempty"`
	Value    string           `json:"value"`
	Source   string           `json:"source"` // db | env | default
	HasEnv   bool             `json:"hasEnv"`
	Default  string           `json:"default"`
	Options  []SettingsOption `json:"options,omitempty"`
	IsSecret bool             `json:"isSecret"`
}

// SettingsListResponse is the panel payload: settings + group tab order.
type SettingsListResponse struct {
	Settings []SettingView `json:"settings"`
	Groups   []string      `json:"groups"`
}

// GetSettings lists all non-hidden settings with secret values masked,
// mirroring admin/settings/page.tsx. Groups are SETTING_GROUPS first, then
// any extra def groups in definition order (Next renders no tab for those,
// leaving e.g. آزمون آنلاین unreachable; here every setting stays editable).
func (s *Service) GetSettings(ctx context.Context, user *session.User) (*SettingsListResponse, error) {
	if s.Store == nil {
		return nil, errors.New("مخزن تنظیمات در دسترس نیست.")
	}
	resp := &SettingsListResponse{Settings: []SettingView{}, Groups: append([]string{}, settings.Groups...)}
	seen := map[string]bool{}
	for _, g := range resp.Groups {
		seen[g] = true
	}
	for _, r := range s.Store.ResolveAll(ctx) {
		if !seen[r.Group] {
			seen[r.Group] = true
			resp.Groups = append(resp.Groups, r.Group)
		}
		view := SettingView{
			Key: r.Key, Env: r.Env, Group: r.Group, Label: r.Label, Type: r.Type,
			Help: r.Help, EnvOnly: r.EnvOnly, Value: r.Value, Source: r.Source,
			HasEnv: r.HasEnv, Default: r.Default, Options: r.Options,
			IsSecret: r.Type == "secret",
		}
		if view.IsSecret {
			if r.Value != "" {
				view.Value = settings.SecretMask
			} else {
				view.Value = ""
			}
		}
		resp.Settings = append(resp.Settings, view)
	}
	return resp, nil
}

// SaveSettingsBatch mirrors saveSettingsAction: validate every entry first,
// skip unknown/envOnly keys and untouched secret masks, save with audit,
// and notify professors when AVAILABILITY_TERM_MODE transitions to NEXT.
func (s *Service) SaveSettingsBatch(ctx context.Context, user *session.User, values map[string]string) (string, error) {
	if s.Store == nil {
		return "", errors.New("مخزن تنظیمات در دسترس نیست.")
	}
	defs := map[string]SettingsDef{}
	for _, d := range s.Store.AllDefs() {
		defs[d.Key] = d
	}
	clean := map[string]string{}
	for key, raw := range values {
		def, ok := defs[key]
		if !ok || def.EnvOnly {
			continue
		}
		if def.Type == "secret" && raw == settings.SecretMask {
			continue // بدون تغییر
		}
		sdef := settings.Def{
			Key: def.Key, Env: def.Env, Group: def.Group, Label: def.Label,
			Type: def.Type, Default: def.Default, Help: def.Help,
			EnvOnly: def.EnvOnly, Hidden: def.Hidden,
		}
		for _, o := range def.Options {
			sdef.Options = append(sdef.Options, settings.Option{Value: o.Value, Label: o.Label})
		}
		if err := settings.ValidateForSave(ctx, sdef, raw); err != nil {
			return "", err
		}
		clean[key] = raw
	}

	oldAvMode := "ACTIVE"
	if v, err := s.Store.Get(ctx, "AVAILABILITY_TERM_MODE"); err == nil && strings.TrimSpace(v) != "" {
		oldAvMode = strings.TrimSpace(v)
	}

	n, err := s.Store.SaveAudited(ctx, user.ID, clean)
	if err != nil {
		return "", err
	}
	message := fmt.Sprintf("%d تنظیم ذخیره شد.", n)
	if clean["AVAILABILITY_TERM_MODE"] == "NEXT" && oldAvMode != "NEXT" {
		// شکست اطلاعیهٔ جانبی، ذخیرهٔ تنظیمات را نمی‌بندد (همانند Next).
		if sent := s.notifyAvailabilityNextTerm(ctx); sent > 0 {
			message = fmt.Sprintf("%s اطلاعیهٔ «درخواست اعلام حضور ترم آینده» برای %d استاد ارسال شد.", message, sent)
		}
	}
	return message, nil
}

// SaveSetting saves one setting (single-key form of SaveSettingsBatch).
func (s *Service) SaveSetting(ctx context.Context, user *session.User, key, value string) (string, error) {
	return s.SaveSettingsBatch(ctx, user, map[string]string{strings.TrimSpace(key): value})
}

// ResetSetting mirrors resetSettingAction/resetSettings: delete the DB row
// (back to ENV/default); unknown/envOnly keys are a no-op.
func (s *Service) ResetSetting(ctx context.Context, user *session.User, key string) error {
	if s.Store == nil {
		return errors.New("مخزن تنظیمات در دسترس نیست.")
	}
	key = strings.TrimSpace(key)
	for _, def := range s.Store.AllDefs() {
		if def.Key == key {
			if def.EnvOnly {
				return nil
			}
			if err := s.Store.Delete(ctx, key); err != nil {
				return err
			}
			s.Store.Invalidate()
			return nil
		}
	}
	return nil
}

// notifyAvailabilityNextTerm ports lib/availability-notify.ts: in-app notice
// to every professor naming their university's next term.
func (s *Service) notifyAvailabilityNextTerm(ctx context.Context) int {
	if s.DB == nil || s.DB.Pool == nil {
		return 0
	}
	rows, err := s.DB.Pool.Query(ctx, `
		select id, "universityId", title, "isCurrent" from academic_terms
		order by "sortOrder" asc, id asc`)
	if err != nil {
		return 0
	}
	type term struct {
		title     string
		isCurrent bool
	}
	byUni := map[int64][]term{}
	for rows.Next() {
		var id int64
		var uniID *int64
		var title string
		var isCurrent int
		if err := rows.Scan(&id, &uniID, &title, &isCurrent); err != nil || uniID == nil {
			continue
		}
		byUni[*uniID] = append(byUni[*uniID], term{title, isCurrent == 1})
	}
	rows.Close()
	nextByUni := map[int64]string{}
	for uniID, arr := range byUni {
		for i, t := range arr {
			if t.isCurrent && i+1 < len(arr) {
				nextByUni[uniID] = arr[i+1].title
			}
		}
	}
	if len(nextByUni) == 0 {
		return 0
	}
	profs, err := s.DB.Pool.Query(ctx, `
		select distinct u.id, st."universityId"
		from user_roles ur
		join roles r on r.id = ur."roleId"
		join users u on u.id = ur."userId"
		left join staff st on st."userId" = u.id
		where r.code = 'PROFESSOR'`)
	if err != nil {
		return 0
	}
	type prof struct {
		userID int64
		uniID  *int64
	}
	var list []prof
	for profs.Next() {
		var p prof
		if err := profs.Scan(&p.userID, &p.uniID); err == nil {
			list = append(list, p)
		}
	}
	profs.Close()
	sent := 0
	for _, p := range list {
		termPart := " ترم آینده"
		if p.uniID != nil {
			if title, ok := nextByUni[*p.uniID]; ok {
				termPart = " «" + title + "»"
			}
		}
		text := "📢 درخواست اعلام حضور: لطفاً ماتریس ساعات حضور خود را برای" + termPart +
			" در بخش «اعلام حضور» پنل استاد تکمیل کنید."
		if _, err := s.lpNotifyMultichannel(ctx, p.userID, "AVAILABILITY_REQUEST", text, []string{"INAPP"}); err == nil {
			sent++
		}
	}
	return sent
}

// UploadLogo mirrors uploadLogoAction: PNG/JPG/WebP up to 2MB with magic-byte
// check, written as logo.<ext> in the uploads dir, UNIVERSITY_LOGO updated.
// The uploads dir is AFAGH_UPLOADS_DIST (served at /uploads by the Go edge)
// or public/uploads like Next.
func (s *Service) UploadLogo(ctx context.Context, user *session.User, mime string, buf []byte) (string, error) {
	allowed := map[string]string{"image/png": "png", "image/jpeg": "jpg", "image/webp": "webp"}
	ext, ok := allowed[mime]
	if !ok {
		return "", errors.New("فقط PNG/JPG/WebP مجاز است.")
	}
	if len(buf) > 2*1024*1024 {
		return "", errors.New("حجم فایل بیش از ۲ مگابایت است.")
	}
	if !logoMagicMatches(mime, buf) {
		return "", errors.New("محتوای فایل با نوع ادعاشده مطابقت ندارد.")
	}
	dir := os.Getenv("AFAGH_UPLOADS_DIST")
	if dir == "" {
		dir = filepath.Join("public", "uploads")
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", err
	}
	if err := os.WriteFile(filepath.Join(dir, "logo."+ext), buf, 0o644); err != nil {
		return "", err
	}
	for _, e := range []string{"png", "jpg", "webp"} {
		if e != ext {
			_ = os.Remove(filepath.Join(dir, "logo."+e))
		}
	}
	if _, err := s.SaveSettingsBatch(ctx, user, map[string]string{
		"UNIVERSITY_LOGO": "/uploads/logo." + ext,
	}); err != nil {
		return "", err
	}
	return "ارم دانشگاه بارگذاری شد.", nil
}

// logoMagicMatches ports magicMatches (lib/safe-input.ts) for logo types.
func logoMagicMatches(mime string, b []byte) bool {
	if len(b) < 4 {
		return false
	}
	switch mime {
	case "image/jpeg":
		return b[0] == 0xFF && b[1] == 0xD8
	case "image/png":
		return b[0] == 0x89 && b[1] == 0x50 && b[2] == 0x4E && b[3] == 0x47
	case "image/webp":
		return len(b) >= 12 &&
			b[0] == 0x52 && b[1] == 0x49 && b[2] == 0x46 && b[3] == 0x46 &&
			b[8] == 0x57 && b[9] == 0x45 && b[10] == 0x42 && b[11] == 0x50
	}
	return false
}
