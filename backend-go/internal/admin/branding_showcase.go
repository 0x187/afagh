// ═══ University branding / logo / Samin connection + login showcase edit ═══
//
// Port of the remaining cluster-7 gaps vs upstream FINAL@0345388a:
//   - admin/universities/actions.ts: saveUniversityBrandAction,
//     uploadUniversityLogoAction, deleteUniversityLogoAction,
//     saveSaminConnection (the CRUD core already lives in
//     universities_admin.go; its header comment said these stayed behind).
//   - admin/login-showcase/actions.ts: saveNoticeAction / saveSlideAction
//     (full edit: title/body/kind/university/sort/active), delete actions,
//     uploadSlideImageAction, upload/deleteShowcaseLogoAction.
//   - lib/university-theme.ts + university-theme-db.ts: UNI_THEMES,
//     uniTheme (hash fallback), uniDot, mergeBrand.
//
// Security (deliberately stricter than Next where Next was loose):
//   - ADMIN role AND university scope (scope.CanActOnUniversity) for every
//     per-university mutation; global (universityId=null) showcase rows are
//     platform-admin only (ADMIN with no home university), because a scoped
//     admin must not edit what every university's login page shows.
//   - Brand values are Tailwind class strings rendered into className; Next
//     stored them verbatim. Here each value must match a class-token
//     allow-list, so a stored brand can never break out of the attribute.
//   - Uploads: PNG/JPG/WebP only, ≤2MB, magic-byte check (safeinput), file
//     name is server-generated (never the client name), written 0644 under
//     AFAGH_UPLOADS_DIST (same dir UploadLogo uses) — no path traversal.
//   - Samin URLs go through the existing saminGuardURL host allow-list and
//     secrets are stored only via SaminEncryptSecret; empty secret = keep.
//   - Slide linkUrl/imageUrl: safeurl.IsSafeLinkURL (relative or https);
//     an unsafe link is dropped to ” exactly like Next, an unsafe image
//     URL is rejected (Next stored it verbatim — an <img src> injection /
//     tracking-pixel surface on the public login page).
package admin

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"backend-go/internal/safeinput"
	"backend-go/internal/safeurl"
	"backend-go/internal/session"
)

// ─────────────────────────── university theme ───────────────────────────

// UniTheme is one university brand theme (10 Tailwind class slots).
type UniTheme struct {
	Header    string `json:"header"`
	Badge     string `json:"badge"`
	Ring      string `json:"ring"`
	Soft      string `json:"soft"`
	NavPanel  string `json:"navPanel"`
	NavBorder string `json:"navBorder"`
	NavHover  string `json:"navHover"`
	NavActive string `json:"navActive"`
	NavMuted  string `json:"navMuted"`
	NavInput  string `json:"navInput"`
}

// BrandKeys is the canonical slot order (BRAND_FIELDS in UniversitiesClient).
var BrandKeys = []string{"header", "badge", "ring", "soft", "navPanel", "navBorder", "navHover", "navActive", "navMuted", "navInput"}

func (t UniTheme) asMap() map[string]string {
	return map[string]string{
		"header": t.Header, "badge": t.Badge, "ring": t.Ring, "soft": t.Soft,
		"navPanel": t.NavPanel, "navBorder": t.NavBorder, "navHover": t.NavHover,
		"navActive": t.NavActive, "navMuted": t.NavMuted, "navInput": t.NavInput,
	}
}

func themeFromMap(m map[string]string) UniTheme {
	return UniTheme{
		Header: m["header"], Badge: m["badge"], Ring: m["ring"], Soft: m["soft"],
		NavPanel: m["navPanel"], NavBorder: m["navBorder"], NavHover: m["navHover"],
		NavActive: m["navActive"], NavMuted: m["navMuted"], NavInput: m["navInput"],
	}
}

// UniThemes ports UNI_THEMES verbatim (hard-coded defaults per known code).
var UniThemes = map[string]UniTheme{
	"AFAGH": {
		Header: "bg-indigo-950", Badge: "bg-indigo-700 hover:bg-indigo-600 border-indigo-500",
		Ring: "border-indigo-700/60", Soft: "bg-indigo-900/80 text-indigo-200",
		NavPanel:  "bg-indigo-600 text-white border-indigo-500 dark:bg-indigo-950 dark:border-indigo-700/50",
		NavBorder: "border-indigo-200", NavHover: "hover:bg-indigo-500 dark:hover:bg-indigo-900/70",
		NavActive: "bg-indigo-700 font-bold", NavMuted: "text-indigo-200 dark:text-indigo-400",
		NavInput: "bg-white border-indigo-200 dark:bg-indigo-900/70 dark:border-indigo-700/60 placeholder:text-indigo-400 focus:border-indigo-500 dark:focus:border-indigo-400",
	},
	"ZARINE": {
		Header: "bg-orange-950", Badge: "bg-orange-700 hover:bg-orange-600 border-orange-500",
		Ring: "border-orange-700/60", Soft: "bg-orange-900/80 text-orange-200",
		NavPanel:  "bg-orange-600 text-white border-orange-500 dark:bg-orange-950 dark:border-orange-700/50",
		NavBorder: "border-orange-200", NavHover: "hover:bg-orange-500 dark:hover:bg-orange-900/70",
		NavActive: "bg-orange-700 font-bold", NavMuted: "text-orange-200 dark:text-orange-400",
		NavInput: "bg-white border-orange-200 dark:bg-orange-900/70 dark:border-orange-700/60 placeholder:text-orange-400 focus:border-orange-500 dark:focus:border-orange-400",
	},
	"ALLAME": {
		Header: "bg-emerald-950", Badge: "bg-emerald-700 hover:bg-emerald-600 border-emerald-500",
		Ring: "border-emerald-700/60", Soft: "bg-emerald-900/80 text-emerald-200",
		NavPanel:  "bg-emerald-600 text-white border-emerald-500 dark:bg-emerald-950 dark:border-emerald-700/50",
		NavBorder: "border-emerald-200", NavHover: "hover:bg-emerald-500 dark:hover:bg-emerald-900/70",
		NavActive: "bg-emerald-700 font-bold", NavMuted: "text-emerald-200 dark:text-emerald-400",
		NavInput: "bg-white border-emerald-200 dark:bg-emerald-900/70 dark:border-emerald-700/60 placeholder:text-emerald-400 focus:border-emerald-500 dark:focus:border-emerald-400",
	},
	"SHAMS": {
		Header: "bg-rose-950", Badge: "bg-rose-700 hover:bg-rose-600 border-rose-500",
		Ring: "border-rose-700/60", Soft: "bg-rose-900/80 text-rose-200",
		NavPanel:  "bg-rose-600 text-white border-rose-500 dark:bg-rose-950 dark:border-rose-700/50",
		NavBorder: "border-rose-200", NavHover: "hover:bg-rose-500 dark:hover:bg-rose-900/70",
		NavActive: "bg-rose-700 font-bold", NavMuted: "text-rose-200 dark:text-rose-400",
		NavInput: "bg-white border-rose-200 dark:bg-rose-900/70 dark:border-rose-700/60 placeholder:text-rose-400 focus:border-rose-500 dark:focus:border-rose-400",
	},
	"NAZHAND": {
		Header: "bg-cyan-950", Badge: "bg-cyan-700 hover:bg-cyan-600 border-cyan-500",
		Ring: "border-cyan-700/60", Soft: "bg-cyan-900/80 text-cyan-200",
		NavPanel:  "bg-cyan-600 text-white border-cyan-500 dark:bg-cyan-950 dark:border-cyan-700/50",
		NavBorder: "border-cyan-200", NavHover: "hover:bg-cyan-500 dark:hover:bg-cyan-900/70",
		NavActive: "bg-cyan-700 font-bold", NavMuted: "text-cyan-200 dark:text-cyan-400",
		NavInput: "bg-white border-cyan-200 dark:bg-cyan-900/70 dark:border-cyan-700/60 placeholder:text-cyan-400 focus:border-cyan-500 dark:focus:border-cyan-400",
	},
}

// themePaletteOrder fixes the hash-fallback order (JS Object.values order =
// insertion order AFAGH, ZARINE, ALLAME, SHAMS, NAZHAND).
var themePaletteOrder = []string{"AFAGH", "ZARINE", "ALLAME", "SHAMS", "NAZHAND"}

// UniThemeFor ports uniTheme: known code → its theme, else deterministic
// hash pick from the palette.
func UniThemeFor(code string) UniTheme {
	if t, ok := UniThemes[strings.ToUpper(strings.TrimSpace(code))]; ok {
		return t
	}
	s := code
	if s == "" {
		s = "?"
	}
	var h uint32
	for _, r := range s {
		h = h*31 + uint32(r)
	}
	return UniThemes[themePaletteOrder[int(h)%len(themePaletteOrder)]]
}

var uniDots = map[string]string{
	"AFAGH": "bg-indigo-400", "ZARINE": "bg-orange-400", "ALLAME": "bg-emerald-400",
	"SHAMS": "bg-rose-400", "NAZHAND": "bg-cyan-400",
}

var uniDotFallback = []string{"bg-indigo-400", "bg-orange-400", "bg-emerald-400", "bg-rose-400", "bg-cyan-400", "bg-amber-400", "bg-teal-400", "bg-fuchsia-400"}

// UniDot ports uniDot.
func UniDot(code string) string {
	c := strings.ToUpper(strings.TrimSpace(code))
	if d, ok := uniDots[c]; ok {
		return d
	}
	var h uint32
	for _, r := range c {
		h = h*31 + uint32(r)
	}
	return uniDotFallback[int(h)%len(uniDotFallback)]
}

// MergeBrand ports mergeBrand: only known string keys override the base;
// anything malformed falls back to the base theme (fail-safe). Values that
// fail the class-token allow-list are ignored too, so a legacy/hand-edited
// brand_json can never inject markup through className.
func MergeBrand(base UniTheme, brandJSON []byte) UniTheme {
	if len(brandJSON) == 0 {
		return base
	}
	var m map[string]any
	if err := json.Unmarshal(brandJSON, &m); err != nil {
		return base
	}
	out := base.asMap()
	for _, k := range BrandKeys {
		if v, ok := m[k].(string); ok && validBrandValue(v) {
			out[k] = strings.TrimSpace(v)
		}
	}
	return themeFromMap(out)
}

// brandValueRe: Tailwind class tokens only — letters/digits and the
// punctuation Tailwind uses (- _ / : . [ ] % ( ) , # !). No quotes, angle
// brackets, braces, semicolons or backslashes.
var brandValueRe = regexp.MustCompile(`^[A-Za-z0-9 _\-/:\.\[\]%(),#!]+$`)

func validBrandValue(v string) bool {
	v = strings.TrimSpace(v)
	return v != "" && len(v) <= 300 && brandValueRe.MatchString(v)
}

// ValidateBrand ports saveUniversityBrandAction's non-empty rule plus the
// class-token allow-list. Returns the cleaned map to persist.
func ValidateBrand(in map[string]string) (map[string]string, error) {
	out := make(map[string]string, len(BrandKeys))
	for _, k := range BrandKeys {
		v := strings.TrimSpace(in[k])
		if v == "" {
			return nil, fmt.Errorf("فیلد %s نمی‌تواند خالی باشد", k)
		}
		if !validBrandValue(v) {
			return nil, fmt.Errorf("مقدار فیلد %s معتبر نیست (فقط کلاس‌های Tailwind مجازند).", k)
		}
		out[k] = v
	}
	return out, nil
}

// ─────────────────────────── scope guard ───────────────────────────

// requireBrandAdmin: ADMIN role + scope over the target university.
// universityID nil means a global row → platform admin only (ADMIN with no
// home university), mirroring scope.authorizedUniversityIDs' nil=unlimited.
func (s *Service) requireBrandAdmin(ctx context.Context, user *session.User, universityID *int64) error {
	if user == nil || !isPlatformAdmin(user) {
		return errors.New("فقط مدیر سامانه.")
	}
	if universityID == nil {
		if user.UniversityID != nil {
			return errors.New("ردیف سراسری فقط برای مدیر ارشد سامانه قابل ویرایش است.")
		}
		return nil
	}
	if *universityID <= 0 {
		return errors.New("دانشگاه نامشخص است.")
	}
	if s.Scope == nil || !s.Scope.CanActOnUniversity(ctx, user, universityID) {
		return errors.New("دسترسی به این دانشگاه مجاز نیست.")
	}
	return nil
}

// ─────────────────────────── branding / logo / samin ───────────────────────────

// UniversityBranding is the per-university branding payload for the editor.
type UniversityBranding struct {
	ID        int64    `json:"id"`
	Code      string   `json:"code"`
	Title     string   `json:"title"`
	LogoURL   *string  `json:"logoUrl"`
	Brand     UniTheme `json:"brand"`
	HasBrand  bool     `json:"hasBrand"`
	SaminConn *struct {
		APIBaseURL  string  `json:"apiBaseUrl"`
		AuthBaseURL string  `json:"authBaseUrl"`
		ClientID    *string `json:"clientId"`
		Username    *string `json:"username"`
		IsEnabled   bool    `json:"isEnabled"`
		LastSyncAt  *string `json:"lastSyncAt"`
		HasSecret   bool    `json:"hasSecret"`
	} `json:"saminConnection"`
}

// GetUniversityBranding loads one university's merged brand + logo + Samin
// connection summary (never the secrets themselves).
func (s *Service) GetUniversityBranding(ctx context.Context, user *session.User, universityID int64) (*UniversityBranding, error) {
	if err := s.requireBrandAdmin(ctx, user, &universityID); err != nil {
		return nil, err
	}
	var out UniversityBranding
	var brandJSON []byte
	err := s.DB.Pool.QueryRow(ctx, `
		select id, code, title, "logoUrl", brand_json from universities where id = $1`, universityID).
		Scan(&out.ID, &out.Code, &out.Title, &out.LogoURL, &brandJSON)
	if err != nil {
		return nil, errors.New("دانشگاه یافت نشد.")
	}
	out.HasBrand = len(brandJSON) > 0 && string(brandJSON) != "null"
	out.Brand = MergeBrand(UniThemeFor(out.Code), brandJSON)

	var apiBase, authBase string
	var clientID, username, lastSync *string
	var enabled int
	var hasSecret bool
	err = s.DB.Pool.QueryRow(ctx, `
		select coalesce("apiBaseUrl",'https://apim.saorg.ir'),
		       coalesce("authBaseUrl",'https://apiauth.saorg.ir/oauth2/token'),
		       "clientId", "username", coalesce("isEnabled",0), "lastSyncAt"::text,
		       ("clientSecretEnc" is not null and "clientSecretEnc" <> '')
		  from samin_connections where "universityId" = $1`, universityID).
		Scan(&apiBase, &authBase, &clientID, &username, &enabled, &lastSync, &hasSecret)
	if err == nil {
		conn := &struct {
			APIBaseURL  string  `json:"apiBaseUrl"`
			AuthBaseURL string  `json:"authBaseUrl"`
			ClientID    *string `json:"clientId"`
			Username    *string `json:"username"`
			IsEnabled   bool    `json:"isEnabled"`
			LastSyncAt  *string `json:"lastSyncAt"`
			HasSecret   bool    `json:"hasSecret"`
		}{APIBaseURL: apiBase, AuthBaseURL: authBase, ClientID: clientID, Username: username,
			IsEnabled: enabled != 0, LastSyncAt: lastSync, HasSecret: hasSecret}
		out.SaminConn = conn
	}
	return &out, nil
}

// SaveUniversityBrand ports saveUniversityBrandAction.
func (s *Service) SaveUniversityBrand(ctx context.Context, user *session.User, universityID int64, brand map[string]string) error {
	if err := s.requireBrandAdmin(ctx, user, &universityID); err != nil {
		return err
	}
	clean, err := ValidateBrand(brand)
	if err != nil {
		return err
	}
	raw, err := json.Marshal(clean)
	if err != nil {
		return err
	}
	tag, err := s.DB.Pool.Exec(ctx, `update universities set brand_json = $2::jsonb where id = $1`, universityID, string(raw))
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return errors.New("دانشگاه یافت نشد.")
	}
	return nil
}

// ResetUniversityBrand clears brand_json (back to the hard-coded theme).
// Next had no reset button — the editor text said "empty = default" but the
// action rejected empty fields, so this is the honest completion of that
// documented behavior, not a new feature surface.
func (s *Service) ResetUniversityBrand(ctx context.Context, user *session.User, universityID int64) error {
	if err := s.requireBrandAdmin(ctx, user, &universityID); err != nil {
		return err
	}
	tag, err := s.DB.Pool.Exec(ctx, `update universities set brand_json = null where id = $1`, universityID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return errors.New("دانشگاه یافت نشد.")
	}
	return nil
}

// uploadsDir is the shared /uploads directory (same resolution as UploadLogo).
func uploadsDir() string {
	if dir := os.Getenv("AFAGH_UPLOADS_DIST"); dir != "" {
		return dir
	}
	return filepath.Join("public", "uploads")
}

var showcaseImageExt = map[string]string{"image/png": "png", "image/jpeg": "jpg", "image/webp": "webp"}

// ValidateShowcaseImage checks MIME allow-list + 2MB cap + magic bytes and
// returns the server-side extension. Pure — unit-tested.
func ValidateShowcaseImage(mime string, buf []byte) (string, error) {
	ext, ok := showcaseImageExt[strings.ToLower(strings.TrimSpace(mime))]
	if !ok {
		return "", errors.New("فقط PNG/JPG/WebP مجاز است.")
	}
	if len(buf) == 0 {
		return "", errors.New("فایلی انتخاب نشده است.")
	}
	if len(buf) > 2*1024*1024 {
		return "", errors.New("حجم فایل بیش از ۲ مگابایت است.")
	}
	if !safeinput.MagicMatches(strings.ToLower(strings.TrimSpace(mime)), buf) {
		return "", errors.New("محتوای فایل با نوع ادعاشده مطابقت ندارد.")
	}
	return ext, nil
}

// writeUploadAtomic writes buf to dir/name via a temp file + rename so a
// half-written logo is never served.
func writeUploadAtomic(dir, name string, buf []byte) error {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, ".tmp-*")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	defer os.Remove(tmpName)
	if _, err := tmp.Write(buf); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Chmod(0o644); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	return os.Rename(tmpName, filepath.Join(dir, name))
}

// UploadUniversityLogo ports uploadUniversityLogoAction
// (public/uploads/logo-uni-<id>.<ext>, other extensions removed).
func (s *Service) UploadUniversityLogo(ctx context.Context, user *session.User, universityID int64, mime string, buf []byte) (string, error) {
	if err := s.requireBrandAdmin(ctx, user, &universityID); err != nil {
		return "", err
	}
	ext, err := ValidateShowcaseImage(mime, buf)
	if err != nil {
		return "", err
	}
	var exists bool
	if err := s.DB.Pool.QueryRow(ctx, `select exists(select 1 from universities where id = $1)`, universityID).Scan(&exists); err != nil || !exists {
		return "", errors.New("دانشگاه یافت نشد.")
	}
	dir := uploadsDir()
	name := fmt.Sprintf("logo-uni-%d.%s", universityID, ext)
	if err := writeUploadAtomic(dir, name, buf); err != nil {
		return "", err
	}
	for _, e := range []string{"png", "jpg", "webp"} {
		if e != ext {
			_ = os.Remove(filepath.Join(dir, fmt.Sprintf("logo-uni-%d.%s", universityID, e)))
		}
	}
	url := "/uploads/" + name
	if _, err := s.DB.Pool.Exec(ctx, `update universities set "logoUrl" = $2 where id = $1`, universityID, url); err != nil {
		return "", err
	}
	return url, nil
}

// DeleteUniversityLogo ports deleteUniversityLogoAction.
func (s *Service) DeleteUniversityLogo(ctx context.Context, user *session.User, universityID int64) error {
	if err := s.requireBrandAdmin(ctx, user, &universityID); err != nil {
		return err
	}
	dir := uploadsDir()
	for _, e := range []string{"png", "jpg", "webp"} {
		_ = os.Remove(filepath.Join(dir, fmt.Sprintf("logo-uni-%d.%s", universityID, e)))
	}
	tag, err := s.DB.Pool.Exec(ctx, `update universities set "logoUrl" = null where id = $1`, universityID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return errors.New("دانشگاه یافت نشد.")
	}
	return nil
}

// SaminConnectionInput is saveSaminConnection's form payload.
type SaminConnectionInput struct {
	UniversityID int64  `json:"universityId"`
	ClientID     string `json:"clientId"`
	ClientSecret string `json:"clientSecret"`
	Username     string `json:"username"`
	Password     string `json:"password"`
	APIBaseURL   string `json:"apiBaseUrl"`
	AuthBaseURL  string `json:"authBaseUrl"`
}

// SaveSaminConnection ports saveSaminConnection: SSRF host allow-list via
// saminGuardURL, secrets encrypted, empty secret keeps the stored one.
func (s *Service) SaveSaminConnection(ctx context.Context, user *session.User, in SaminConnectionInput) error {
	if err := s.requireBrandAdmin(ctx, user, &in.UniversityID); err != nil {
		return err
	}
	apiBase := strings.TrimSpace(in.APIBaseURL)
	if apiBase == "" {
		apiBase = "https://apim.saorg.ir"
	}
	authBase := strings.TrimSpace(in.AuthBaseURL)
	if authBase == "" {
		authBase = "https://apiauth.saorg.ir/oauth2/token"
	}
	var err error
	if apiBase, err = saminGuardURL(apiBase); err != nil {
		return fmt.Errorf("نشانی اتصال ثمین ناامن است: %w", err)
	}
	if authBase, err = saminGuardURL(authBase); err != nil {
		return fmt.Errorf("نشانی اتصال ثمین ناامن است: %w", err)
	}
	var clientID, username *string
	if v := strings.TrimSpace(in.ClientID); v != "" {
		if utf8.RuneCountInString(v) > 200 {
			return errors.New("client_id بیش از حد طولانی است.")
		}
		clientID = &v
	}
	if v := strings.TrimSpace(in.Username); v != "" {
		if utf8.RuneCountInString(v) > 150 {
			return errors.New("نام کاربری بیش از حد طولانی است.")
		}
		username = &v
	}
	var secretEnc, passwordEnc *string
	if v := strings.TrimSpace(in.ClientSecret); v != "" {
		enc, err := SaminEncryptSecret(v)
		if err != nil {
			return err
		}
		secretEnc = &enc
	}
	if v := strings.TrimSpace(in.Password); v != "" {
		enc, err := SaminEncryptSecret(v)
		if err != nil {
			return err
		}
		passwordEnc = &enc
	}
	_, err = s.DB.Pool.Exec(ctx, `
		insert into samin_connections
		  ("universityId","apiBaseUrl","authBaseUrl","clientId","clientSecretEnc","username","passwordEnc","isEnabled","updatedAt")
		values ($1,$2,$3,$4,$5,$6,$7,1,now())
		on conflict ("universityId") do update set
		  "apiBaseUrl" = excluded."apiBaseUrl",
		  "authBaseUrl" = excluded."authBaseUrl",
		  "clientId" = excluded."clientId",
		  "username" = excluded."username",
		  "clientSecretEnc" = coalesce(excluded."clientSecretEnc", samin_connections."clientSecretEnc"),
		  "passwordEnc" = coalesce(excluded."passwordEnc", samin_connections."passwordEnc"),
		  "isEnabled" = 1,
		  "updatedAt" = now()`,
		in.UniversityID, apiBase, authBase, clientID, secretEnc, username, passwordEnc)
	return err
}

// ─────────────────────────── login showcase edit ───────────────────────────

func cleanShowcaseStr(v string, max int) string {
	v = strings.TrimSpace(v)
	if utf8.RuneCountInString(v) > max {
		v = string([]rune(v)[:max])
	}
	return v
}

// ShowcaseNoticeInput is saveNoticeAction's payload (id=0 → insert).
type ShowcaseNoticeInput struct {
	ID           int64  `json:"id"`
	UniversityID *int64 `json:"universityId"`
	Title        string `json:"title"`
	Body         string `json:"body"`
	Kind         string `json:"kind"`
	IsActive     bool   `json:"isActive"`
	SortOrder    int    `json:"sortOrder"`
}

// ShowcaseSlideInput is saveSlideAction's payload (id=0 → insert).
type ShowcaseSlideInput struct {
	ID           int64  `json:"id"`
	UniversityID *int64 `json:"universityId"`
	Title        string `json:"title"`
	Subtitle     string `json:"subtitle"`
	ImageURL     string `json:"imageUrl"`
	LinkURL      string `json:"linkUrl"`
	IsActive     bool   `json:"isActive"`
	SortOrder    int    `json:"sortOrder"`
}

// ValidateShowcaseNotice cleans/validates a notice (pure — unit-tested).
func ValidateShowcaseNotice(in ShowcaseNoticeInput) (ShowcaseNoticeInput, error) {
	in.Title = cleanShowcaseStr(in.Title, 150)
	if in.Title == "" {
		return in, errors.New("عنوان اطلاعیه الزامی است.")
	}
	in.Body = cleanShowcaseStr(in.Body, 2000)
	switch in.Kind {
	case "info", "warning", "important":
	default:
		in.Kind = "info"
	}
	return in, nil
}

// ValidateShowcaseSlide cleans/validates a slide (pure — unit-tested).
// Unsafe linkUrl is dropped (Next behavior); unsafe imageUrl is rejected.
func ValidateShowcaseSlide(in ShowcaseSlideInput) (ShowcaseSlideInput, error) {
	in.Title = cleanShowcaseStr(in.Title, 150)
	if in.Title == "" {
		return in, errors.New("عنوان اسلاید الزامی است.")
	}
	in.Subtitle = cleanShowcaseStr(in.Subtitle, 255)
	in.ImageURL = cleanShowcaseStr(in.ImageURL, 500)
	if in.ImageURL != "" && !safeurl.IsSafeLinkURL(in.ImageURL) {
		return in, errors.New("نشانی تصویر اسلاید معتبر نیست (فقط مسیر داخلی یا https).")
	}
	in.LinkURL = cleanShowcaseStr(in.LinkURL, 500)
	if !safeurl.IsSafeLinkURL(in.LinkURL) {
		in.LinkURL = ""
	}
	return in, nil
}

// showcaseRowScope resolves the effective scope of an existing row so a
// scoped admin cannot move/edit another university's (or a global) row by
// guessing its id — Next updated by id alone.
func (s *Service) showcaseRowScope(ctx context.Context, table string, id int64) (*int64, bool) {
	var uniID *int64
	err := s.DB.Pool.QueryRow(ctx, fmt.Sprintf(`select "universityId" from %s where id = $1`, table), id).Scan(&uniID)
	if err != nil {
		return nil, false
	}
	return uniID, true
}

func boolToInt(b bool) int {
	if b {
		return 1
	}
	return 0
}

// SaveShowcaseNotice ports saveNoticeAction with scope checks on both the
// existing row and the target university.
func (s *Service) SaveShowcaseNotice(ctx context.Context, user *session.User, in ShowcaseNoticeInput) (int64, error) {
	in, err := ValidateShowcaseNotice(in)
	if err != nil {
		return 0, err
	}
	if err := s.requireBrandAdmin(ctx, user, in.UniversityID); err != nil {
		return 0, err
	}
	if in.ID > 0 {
		existing, ok := s.showcaseRowScope(ctx, "login_notices", in.ID)
		if !ok {
			return 0, errors.New("اطلاعیه یافت نشد.")
		}
		if err := s.requireBrandAdmin(ctx, user, existing); err != nil {
			return 0, err
		}
		tag, err := s.DB.Pool.Exec(ctx, `
			update login_notices set "universityId"=$2, title=$3, body=$4, kind=$5,
			  "isActive"=$6, "sortOrder"=$7, "updatedAt"=now() where id=$1`,
			in.ID, in.UniversityID, in.Title, in.Body, in.Kind, boolToInt(in.IsActive), in.SortOrder)
		if err != nil {
			return 0, err
		}
		if tag.RowsAffected() == 0 {
			return 0, errors.New("اطلاعیه یافت نشد.")
		}
		return in.ID, nil
	}
	var id int64
	err = s.DB.Pool.QueryRow(ctx, `
		insert into login_notices ("universityId", title, body, kind, "isActive", "sortOrder")
		values ($1,$2,$3,$4,$5,$6) returning id`,
		in.UniversityID, in.Title, in.Body, in.Kind, boolToInt(in.IsActive), in.SortOrder).Scan(&id)
	return id, err
}

// DeleteShowcaseNotice ports deleteNoticeAction with scope check.
func (s *Service) DeleteShowcaseNotice(ctx context.Context, user *session.User, id int64) error {
	if id <= 0 {
		return errors.New("شناسه نامعتبر است.")
	}
	existing, ok := s.showcaseRowScope(ctx, "login_notices", id)
	if !ok {
		return errors.New("اطلاعیه یافت نشد.")
	}
	if err := s.requireBrandAdmin(ctx, user, existing); err != nil {
		return err
	}
	_, err := s.DB.Pool.Exec(ctx, `delete from login_notices where id = $1`, id)
	return err
}

// SaveShowcaseSlide ports saveSlideAction with scope checks.
func (s *Service) SaveShowcaseSlide(ctx context.Context, user *session.User, in ShowcaseSlideInput) (int64, error) {
	in, err := ValidateShowcaseSlide(in)
	if err != nil {
		return 0, err
	}
	if err := s.requireBrandAdmin(ctx, user, in.UniversityID); err != nil {
		return 0, err
	}
	if in.ID > 0 {
		existing, ok := s.showcaseRowScope(ctx, "login_slides", in.ID)
		if !ok {
			return 0, errors.New("اسلاید یافت نشد.")
		}
		if err := s.requireBrandAdmin(ctx, user, existing); err != nil {
			return 0, err
		}
		tag, err := s.DB.Pool.Exec(ctx, `
			update login_slides set "universityId"=$2, title=$3, subtitle=$4,
			  "imageUrl"=$5, "linkUrl"=$6, "isActive"=$7, "sortOrder"=$8, "updatedAt"=now()
			 where id=$1`,
			in.ID, in.UniversityID, in.Title, in.Subtitle, in.ImageURL, in.LinkURL, boolToInt(in.IsActive), in.SortOrder)
		if err != nil {
			return 0, err
		}
		if tag.RowsAffected() == 0 {
			return 0, errors.New("اسلاید یافت نشد.")
		}
		return in.ID, nil
	}
	var id int64
	err = s.DB.Pool.QueryRow(ctx, `
		insert into login_slides ("universityId", title, subtitle, "imageUrl", "linkUrl", "isActive", "sortOrder")
		values ($1,$2,$3,$4,$5,$6,$7) returning id`,
		in.UniversityID, in.Title, in.Subtitle, in.ImageURL, in.LinkURL, boolToInt(in.IsActive), in.SortOrder).Scan(&id)
	return id, err
}

// DeleteShowcaseSlide ports deleteSlideAction with scope check.
func (s *Service) DeleteShowcaseSlide(ctx context.Context, user *session.User, id int64) error {
	if id <= 0 {
		return errors.New("شناسه نامعتبر است.")
	}
	existing, ok := s.showcaseRowScope(ctx, "login_slides", id)
	if !ok {
		return errors.New("اسلاید یافت نشد.")
	}
	if err := s.requireBrandAdmin(ctx, user, existing); err != nil {
		return err
	}
	_, err := s.DB.Pool.Exec(ctx, `delete from login_slides where id = $1`, id)
	return err
}

// UploadShowcaseSlideImage ports uploadSlideImageAction
// (uploads/slide-<ts>.<ext>). The timestamp name is server-generated; a
// nanosecond suffix avoids same-millisecond collisions overwriting a slide.
func (s *Service) UploadShowcaseSlideImage(ctx context.Context, user *session.User, mime string, buf []byte) (string, error) {
	if user == nil || !isPlatformAdmin(user) {
		return "", errors.New("فقط مدیر سامانه.")
	}
	ext, err := ValidateShowcaseImage(mime, buf)
	if err != nil {
		return "", err
	}
	name := fmt.Sprintf("slide-%d.%s", time.Now().UnixNano(), ext)
	if err := writeUploadAtomic(uploadsDir(), name, buf); err != nil {
		return "", err
	}
	return "/uploads/" + name, nil
}

// ShowcaseAdminData is the full editor payload (notices/slides/universities
// with universityId + merged brand), scoped to what the admin may edit:
// platform admin sees all; a scoped admin sees global rows (read-only in
// the UI sense — mutations are rejected server-side) plus own-university
// rows. Universities list is limited to the admin's scope.
type ShowcaseAdminData struct {
	Notices      []map[string]any `json:"notices"`
	Slides       []map[string]any `json:"slides"`
	Universities []map[string]any `json:"universities"`
}

// GetShowcaseAdmin loads the editor data.
func (s *Service) GetShowcaseAdmin(ctx context.Context, user *session.User) (*ShowcaseAdminData, error) {
	if user == nil || !isPlatformAdmin(user) {
		return nil, errors.New("فقط مدیر سامانه.")
	}
	out := &ShowcaseAdminData{Notices: []map[string]any{}, Slides: []map[string]any{}, Universities: []map[string]any{}}
	// Universities in scope (platform admin: all).
	urows, err := s.DB.Pool.Query(ctx, `select id, code, title, "logoUrl", brand_json from universities order by code`)
	if err != nil {
		return nil, err
	}
	allowed := map[int64]bool{}
	for urows.Next() {
		var id int64
		var code, title string
		var logo *string
		var brandJSON []byte
		if urows.Scan(&id, &code, &title, &logo, &brandJSON) != nil {
			continue
		}
		uid := id
		if user.UniversityID != nil && !s.Scope.CanActOnUniversity(ctx, user, &uid) {
			continue
		}
		allowed[id] = true
		out.Universities = append(out.Universities, map[string]any{
			"id": id, "code": code, "title": title, "logoUrl": logo,
			"brand": MergeBrand(UniThemeFor(code), brandJSON), "dot": UniDot(code),
			"hasBrand": len(brandJSON) > 0 && string(brandJSON) != "null",
		})
	}
	urows.Close()
	visible := func(uniID *int64) bool {
		return uniID == nil || user.UniversityID == nil || allowed[*uniID]
	}
	nrows, err := s.DB.Pool.Query(ctx, `
		select id, "universityId", title, body, kind, coalesce("isActive",1), coalesce("sortOrder",0)
		  from login_notices order by coalesce("sortOrder",0), id`)
	if err == nil {
		for nrows.Next() {
			var id int64
			var uniID *int64
			var title, body, kind string
			var active, sort int
			if nrows.Scan(&id, &uniID, &title, &body, &kind, &active, &sort) == nil && visible(uniID) {
				out.Notices = append(out.Notices, map[string]any{
					"id": id, "universityId": uniID, "title": title, "body": body, "kind": kind,
					"isActive": active == 1, "sortOrder": sort,
				})
			}
		}
		nrows.Close()
	}
	srows, err := s.DB.Pool.Query(ctx, `
		select id, "universityId", title, coalesce(subtitle,''), coalesce("imageUrl",''),
		       coalesce("linkUrl",''), coalesce("isActive",1), coalesce("sortOrder",0)
		  from login_slides order by coalesce("sortOrder",0), id`)
	if err == nil {
		for srows.Next() {
			var id int64
			var uniID *int64
			var title, subtitle, img, link string
			var active, sort int
			if srows.Scan(&id, &uniID, &title, &subtitle, &img, &link, &active, &sort) == nil && visible(uniID) {
				out.Slides = append(out.Slides, map[string]any{
					"id": id, "universityId": uniID, "title": title, "subtitle": subtitle,
					"imageUrl": img, "linkUrl": link, "isActive": active == 1, "sortOrder": sort,
				})
			}
		}
		srows.Close()
	}
	return out, nil
}
