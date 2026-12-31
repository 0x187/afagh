// ═══ Wave E: student-card designs (admin/student-cards/design) ═══
// Port of lib/student-card-designs.ts + components/StudentCardView.tsx
// normalization and design/actions.ts. Designs live in system_settings JSON
// (STUDENT_CARD_DESIGNS / STUDENT_CARD_DEFAULT_DESIGN_ID); no new table.
package edu

import (
	"backend-go/internal/pii"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"math"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf16"

	"github.com/jackc/pgx/v5"

	"backend-go/internal/jalali"
	"backend-go/internal/qr"
	"backend-go/internal/session"
)

const (
	CardDesignsKey       = "STUDENT_CARD_DESIGNS"
	CardDefaultDesignKey = "STUDENT_CARD_DEFAULT_DESIGN_ID"
	CardAssetPrefix      = "card-design/"
	MaxCardDesigns       = 20
)

var cardDesignIDRe = regexp.MustCompile(`^[A-Za-z0-9_-]{4,40}$`)
var cardHexRe = regexp.MustCompile(`(?i)^#[0-9a-f]{6}$`)
var cardAssetKeyRe = regexp.MustCompile(`(?i)^card-design/[A-Za-z0-9._-]+\.(jpg|jpeg|png|webp|gif|bmp)$`)

var CardFieldKeys = []string{"studentCode", "nationalCode", "major", "degree", "entryYear", "status", "validUntil"}

type CardSignature struct {
	Show     bool    `json:"show"`
	Title    string  `json:"title"`
	ImageURL string  `json:"imageUrl"`
	MM       float64 `json:"mm"`
}

type CardFrontDesign struct {
	Template  string        `json:"template"`
	Accent    string        `json:"accent"`
	Header    string        `json:"header"`
	Footer    string        `json:"footer"`
	Fields    []string      `json:"fields"`
	ShowPhoto bool          `json:"showPhoto"`
	ShowQR    bool          `json:"showQr"`
	ShowLogo  bool          `json:"showLogo"`
	LogoPos   string        `json:"logoPos"`
	LogoMM    float64       `json:"logoMm"`
	WidthMM   float64       `json:"widthMm"`
	HeightMM  float64       `json:"heightMm"`
	BGURL     string        `json:"bgUrl"`
	BGOverlay float64       `json:"bgOverlay"`
	Signature CardSignature `json:"signature"`
}

type CardBackDesign struct {
	Enabled   bool          `json:"enabled"`
	Header    string        `json:"header"`
	Body      string        `json:"body"`
	Accent    string        `json:"accent"`
	BGURL     string        `json:"bgUrl"`
	BGOverlay float64       `json:"bgOverlay"`
	ShowQR    bool          `json:"showQr"`
	Signature CardSignature `json:"signature"`
}

type SavedCardDesign struct {
	ID        string          `json:"id"`
	Title     string          `json:"title"`
	Front     CardFrontDesign `json:"front"`
	Back      CardBackDesign  `json:"back"`
	UpdatedAt string          `json:"updatedAt"`
}

func DefaultCardSignature() CardSignature {
	return CardSignature{Show: false, Title: "مهر و امضای دانشگاه", ImageURL: "", MM: 14}
}

func DefaultCardFrontDesign() CardFrontDesign {
	return CardFrontDesign{
		Template: "CLASSIC", Accent: "#1e3a8a", Header: "کارت شناسایی دانشجویی",
		Footer:    "این کارت امانت است و در صورت درخواست مأموران باید ارائه شود.",
		Fields:    append([]string{}, CardFieldKeys...),
		ShowPhoto: true, ShowQR: true, ShowLogo: true, LogoPos: "start",
		LogoMM: 10, WidthMM: 85.6, HeightMM: 53.98, BGURL: "", BGOverlay: 65,
		Signature: DefaultCardSignature(),
	}
}

func DefaultCardBackDesign() CardBackDesign {
	sig := DefaultCardSignature()
	sig.Show = true
	return CardBackDesign{
		Enabled: false, Header: "پشت کارت دانشجویی",
		Body:   "این کارت مخصوص شناسایی دانشجو در دانشگاه است و قابل انتقال به غیر نیست.\nدر صورت مفقودی، موضوع را فوراً به ادارهٔ آموزش اطلاع دهید.\nاستعلام برخط هویت از پایگاه دادهٔ مرکزی دانشگاه انجام می‌شود.",
		Accent: "#1e3a8a", BGURL: "", BGOverlay: 80, ShowQR: true, Signature: sig,
	}
}

// ── JS value semantics (JSON-decoded inputs) ──

func jsNumberString(f float64) string {
	if math.IsNaN(f) {
		return "NaN"
	}
	if math.IsInf(f, 1) {
		return "Infinity"
	}
	if math.IsInf(f, -1) {
		return "-Infinity"
	}
	if f == 0 {
		return "0"
	}
	abs := math.Abs(f)
	if abs >= 1e-6 && abs < 1e21 {
		return strconv.FormatFloat(f, 'f', -1, 64)
	}
	s := strconv.FormatFloat(f, 'e', -1, 64)
	parts := strings.Split(s, "e")
	exp, _ := strconv.Atoi(parts[1])
	sign := "+"
	if exp < 0 {
		sign = "-"
		exp = -exp
	}
	return fmt.Sprintf("%se%s%d", parts[0], sign, exp)
}

// jsStringStrict mirrors String(v) for JSON values (null → "null").
func jsStringStrict(v any) string {
	switch x := v.(type) {
	case nil:
		return "null"
	case string:
		return x
	case bool:
		if x {
			return "true"
		}
		return "false"
	case float64:
		return jsNumberString(x)
	case json.Number:
		f, _ := x.Float64()
		return jsNumberString(f)
	case []any:
		parts := make([]string, len(x))
		for i, e := range x {
			if e == nil {
				parts[i] = ""
			} else {
				parts[i] = jsStringStrict(e)
			}
		}
		return strings.Join(parts, ",")
	default:
		return "[object Object]"
	}
}

// jsString mirrors String(v ?? ”).
func jsString(v any) string {
	if v == nil {
		return ""
	}
	return jsStringStrict(v)
}

func jsTruthy(v any) bool {
	switch x := v.(type) {
	case nil:
		return false
	case bool:
		return x
	case string:
		return x != ""
	case float64:
		return x != 0 && !math.IsNaN(x)
	default:
		return true
	}
}

// jsSlice mirrors String.prototype.slice(0, max) in UTF-16 code units.
func jsSlice(s string, max int) string {
	if max < 0 {
		max = 0
	}
	units := utf16.Encode([]rune(s))
	if len(units) <= max {
		return s
	}
	return string(utf16.Decode(units[:max]))
}

func cardStr(v any, max int, fallback string) string {
	s := strings.TrimSpace(jsString(v))
	if s == "" {
		s = fallback
	}
	return jsSlice(s, max)
}

func CardParseBool(v any, fallback bool) bool {
	if v == nil {
		return fallback
	}
	if s, ok := v.(string); ok && s == "" {
		return fallback
	}
	switch strings.ToLower(jsStringStrict(v)) {
	case "1", "true", "yes", "on":
		return true
	}
	return false
}

func CardSafeHex(v any, fallback string) string {
	s := strings.TrimSpace(jsString(v))
	if cardHexRe.MatchString(s) {
		return s
	}
	return fallback
}

func CardSafeBGURL(v any) string {
	s := strings.TrimSpace(jsString(v))
	if s == "" {
		return ""
	}
	if len(s) >= 2 && s[0] == '/' && s[1] != '/' {
		return s
	}
	lower := strings.ToLower(s)
	if strings.HasPrefix(lower, "http://") || strings.HasPrefix(lower, "https://") {
		return s
	}
	return ""
}

var jsDecimalRe = regexp.MustCompile(`^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$`)

func parseJSNumber(s string) float64 {
	if s == "" {
		return 0
	}
	switch s {
	case "Infinity", "+Infinity":
		return math.Inf(1)
	case "-Infinity":
		return math.Inf(-1)
	}
	lower := strings.ToLower(s)
	for _, p := range []struct {
		prefix string
		base   int
	}{{"0x", 16}, {"0b", 2}, {"0o", 8}} {
		if strings.HasPrefix(lower, p.prefix) {
			n, err := strconv.ParseInt(s[2:], p.base, 64)
			if err != nil {
				return math.NaN()
			}
			return float64(n)
		}
	}
	if !jsDecimalRe.MatchString(s) {
		return math.NaN()
	}
	n, err := strconv.ParseFloat(s, 64)
	if err != nil {
		return math.NaN()
	}
	return n
}

// CardClampNum mirrors clampNum: Persian/Arabic digits and decimal separators,
// JS Number() parsing (empty → 0, so a missing value clamps to min), clamp,
// then round to 2 decimals.
func CardClampNum(v any, fallback, min, max float64) float64 {
	s := jsString(v)
	var b strings.Builder
	for _, r := range s {
		switch {
		case r >= '۰' && r <= '۹':
			b.WriteRune('0' + (r - '۰'))
		case r >= '٠' && r <= '٩':
			b.WriteRune('0' + (r - '٠'))
		case r == '٫' || r == '،' || r == ',':
			b.WriteByte('.')
		default:
			b.WriteRune(r)
		}
	}
	n := parseJSNumber(strings.TrimSpace(b.String()))
	if math.IsNaN(n) || math.IsInf(n, 0) {
		return fallback
	}
	n = math.Min(max, math.Max(min, n))
	return math.Floor(n*100+0.5) / 100
}

func cardObj(v any) map[string]any {
	if m, ok := v.(map[string]any); ok {
		return m
	}
	return map[string]any{}
}

func normalizeCardSignature(raw any, fallback CardSignature) CardSignature {
	o := cardObj(raw)
	return CardSignature{
		Show:     CardParseBool(o["show"], fallback.Show),
		Title:    cardStr(o["title"], 40, fallback.Title),
		ImageURL: CardSafeBGURL(o["imageUrl"]),
		MM:       CardClampNum(o["mm"], fallback.MM, 6, 30),
	}
}

func NormalizeCardFront(raw any) CardFrontDesign {
	o := cardObj(raw)
	def := DefaultCardFrontDesign()
	template := "CLASSIC"
	if jsTruthy(o["template"]) {
		if t := strings.ToUpper(jsStringStrict(o["template"])); t == "MODERN" || t == "MINIMAL" || t == "CLASSIC" {
			template = t
		}
	}
	logoPos := "start"
	if jsTruthy(o["logoPos"]) {
		if lp := jsStringStrict(o["logoPos"]); lp == "center" || lp == "end" {
			logoPos = lp
		}
	}
	fields := append([]string{}, def.Fields...)
	if arr, ok := o["fields"].([]any); ok {
		known := map[string]bool{}
		for _, k := range CardFieldKeys {
			known[k] = true
		}
		seen := map[string]bool{}
		fields = []string{}
		for _, f := range arr {
			k := jsStringStrict(f)
			if known[k] && !seen[k] {
				seen[k] = true
				fields = append(fields, k)
			}
		}
		if len(fields) == 0 {
			fields = append([]string{}, def.Fields...)
		}
	}
	return CardFrontDesign{
		Template:  template,
		Accent:    CardSafeHex(o["accent"], def.Accent),
		Header:    cardStr(o["header"], 80, def.Header),
		Footer:    cardStr(o["footer"], 200, ""),
		Fields:    fields,
		ShowPhoto: CardParseBool(o["showPhoto"], true),
		ShowQR:    CardParseBool(o["showQr"], true),
		ShowLogo:  CardParseBool(o["showLogo"], true),
		LogoPos:   logoPos,
		LogoMM:    CardClampNum(o["logoMm"], 10, 6, 18),
		WidthMM:   CardClampNum(o["widthMm"], 85.6, 50, 120),
		HeightMM:  CardClampNum(o["heightMm"], 53.98, 30, 100),
		BGURL:     CardSafeBGURL(o["bgUrl"]),
		BGOverlay: CardClampNum(o["bgOverlay"], 65, 0, 100),
		Signature: normalizeCardSignature(o["signature"], DefaultCardSignature()),
	}
}

func NormalizeCardBack(raw any) CardBackDesign {
	o := cardObj(raw)
	def := DefaultCardBackDesign()
	body := def.Body
	if v, ok := o["body"]; ok && v != nil {
		body = jsStringStrict(v)
	}
	return CardBackDesign{
		Enabled:   CardParseBool(o["enabled"], false),
		Header:    cardStr(o["header"], 80, def.Header),
		Body:      jsSlice(body, 800),
		Accent:    CardSafeHex(o["accent"], def.Accent),
		BGURL:     CardSafeBGURL(o["bgUrl"]),
		BGOverlay: CardClampNum(o["bgOverlay"], 80, 0, 100),
		ShowQR:    CardParseBool(o["showQr"], true),
		Signature: normalizeCardSignature(o["signature"], def.Signature),
	}
}

func IsValidCardDesignID(v any) bool {
	s, ok := v.(string)
	return ok && cardDesignIDRe.MatchString(s)
}

func NormalizeCardDesign(raw any) *SavedCardDesign {
	o, ok := raw.(map[string]any)
	if !ok || !IsValidCardDesignID(o["id"]) {
		return nil
	}
	updatedAt := ""
	if s, ok := o["updatedAt"].(string); ok {
		updatedAt = jsSlice(s, 40)
	}
	return &SavedCardDesign{
		ID:        o["id"].(string),
		Title:     cardStr(o["title"], 60, "بدون عنوان"),
		Front:     NormalizeCardFront(o["front"]),
		Back:      NormalizeCardBack(o["back"]),
		UpdatedAt: updatedAt,
	}
}

func ParseCardDesignsJSON(raw string) []SavedCardDesign {
	out := []SavedCardDesign{}
	if raw == "" {
		return out
	}
	var arr []any
	if err := json.Unmarshal([]byte(raw), &arr); err != nil {
		return out
	}
	seen := map[string]bool{}
	for _, item := range arr {
		d := NormalizeCardDesign(item)
		if d == nil || seen[d.ID] {
			continue
		}
		seen[d.ID] = true
		out = append(out, *d)
		if len(out) >= MaxCardDesigns {
			break
		}
	}
	return out
}

// ParseLegacyCardFront mirrors parseCardDesign(values) over flat settings.
func ParseLegacyCardFront(values map[string]string) CardFrontDesign {
	def := DefaultCardFrontDesign()
	template := "CLASSIC"
	if t := strings.ToUpper(values["STUDENT_CARD_TEMPLATE"]); t == "MODERN" || t == "MINIMAL" {
		template = t
	} else if values["STUDENT_CARD_TEMPLATE"] == "" {
		template = "CLASSIC"
	}
	rawFields, ok := values["STUDENT_CARD_FIELDS"]
	if !ok {
		rawFields = strings.Join(def.Fields, ",")
	}
	known := map[string]bool{}
	for _, k := range CardFieldKeys {
		known[k] = true
	}
	fields := []string{}
	for _, part := range strings.Split(rawFields, ",") {
		if k := strings.TrimSpace(part); known[k] {
			fields = append(fields, k)
		}
	}
	if len(fields) == 0 {
		fields = append([]string{}, def.Fields...)
	}
	logoPos := "start"
	if lp := values["STUDENT_CARD_LOGO_POS"]; lp == "center" || lp == "end" {
		logoPos = lp
	}
	header := strings.TrimSpace(values["STUDENT_CARD_HEADER"])
	if _, ok := values["STUDENT_CARD_HEADER"]; !ok {
		header = def.Header
	}
	if header == "" {
		header = def.Header
	}
	footer := def.Footer
	if v, ok := values["STUDENT_CARD_FOOTER"]; ok {
		footer = v
	}
	return CardFrontDesign{
		Template:  template,
		Accent:    CardSafeHex(values["STUDENT_CARD_ACCENT"], def.Accent),
		Header:    header,
		Footer:    strings.TrimSpace(footer),
		Fields:    fields,
		ShowPhoto: CardParseBool(values["STUDENT_CARD_SHOW_PHOTO"], true),
		ShowQR:    CardParseBool(values["STUDENT_CARD_SHOW_QR"], true),
		ShowLogo:  CardParseBool(values["STUDENT_CARD_SHOW_LOGO"], true),
		LogoPos:   logoPos,
		LogoMM:    CardClampNum(values["STUDENT_CARD_LOGO_MM"], 10, 6, 18),
		WidthMM:   CardClampNum(values["STUDENT_CARD_WIDTH_MM"], 85.6, 50, 120),
		HeightMM:  CardClampNum(values["STUDENT_CARD_HEIGHT_MM"], 53.98, 30, 100),
		BGURL:     CardSafeBGURL(values["STUDENT_CARD_BG_URL"]),
		BGOverlay: CardClampNum(values["STUDENT_CARD_BG_OVERLAY"], 65, 0, 100),
		Signature: DefaultCardSignature(),
	}
}

var legacyCardDefaults = map[string]string{
	"STUDENT_CARD_TEMPLATE":   "CLASSIC",
	"STUDENT_CARD_ACCENT":     "#1e3a8a",
	"STUDENT_CARD_HEADER":     "کارت شناسایی دانشجویی",
	"STUDENT_CARD_FOOTER":     "این کارت امانت است و در صورت درخواست مأموران باید ارائه شود.",
	"STUDENT_CARD_FIELDS":     "studentCode,nationalCode,major,degree,entryYear,status,validUntil",
	"STUDENT_CARD_SHOW_PHOTO": "true",
	"STUDENT_CARD_SHOW_QR":    "true",
	"STUDENT_CARD_SHOW_LOGO":  "true",
	"STUDENT_CARD_LOGO_POS":   "start",
	"STUDENT_CARD_LOGO_MM":    "10",
	"STUDENT_CARD_WIDTH_MM":   "85.6",
	"STUDENT_CARD_HEIGHT_MM":  "53.98",
	"STUDENT_CARD_BG_OVERLAY": "65",
}

// CardDesignsState mirrors getCardDesigns: always at least one design.
func (s *Service) CardDesignsState(ctx context.Context) ([]SavedCardDesign, string) {
	designs := ParseCardDesignsJSON(s.setting(ctx, CardDesignsKey, ""))
	if len(designs) == 0 {
		values := map[string]string{}
		for k, def := range legacyCardDefaults {
			values[k] = s.setting(ctx, k, def)
		}
		back := DefaultCardBackDesign()
		back.Accent = CardSafeHex(values["STUDENT_CARD_ACCENT"], back.Accent)
		designs = []SavedCardDesign{{
			ID: "default", Title: "طراحی پیش‌فرض",
			Front: ParseLegacyCardFront(values), Back: back, UpdatedAt: "",
		}}
	}
	wanted := strings.TrimSpace(s.setting(ctx, CardDefaultDesignKey, ""))
	for _, d := range designs {
		if d.ID == wanted {
			return designs, wanted
		}
	}
	return designs, designs[0].ID
}

// CardDesignByID mirrors getCardDesign (missing/deleted → default).
func (s *Service) CardDesignByID(ctx context.Context, id *string) (SavedCardDesign, string, bool) {
	designs, defaultID := s.CardDesignsState(ctx)
	if id != nil && *id != "" {
		for _, d := range designs {
			if d.ID == *id {
				return d, defaultID, true
			}
		}
	}
	for _, d := range designs {
		if d.ID == defaultID {
			return d, defaultID, false
		}
	}
	return designs[0], defaultID, false
}

// IsPlatformAdmin mirrors requirePlatformAdmin: ADMIN with no home university
// (authorizedUniversityIds() === null is decided before student/staff
// fallbacks, so this is exactly ADMIN + UniversityID nil).
func IsPlatformAdmin(user *session.User) bool {
	return user != nil && user.UniversityID == nil && hasRole(user, "ADMIN")
}

func newCardDesignID() string {
	const chars = "0123456789abcdefghijklmnopqrstuvwxyz"
	buf := make([]byte, 6)
	if _, err := rand.Read(buf); err != nil {
		for i := range buf {
			buf[i] = byte(time.Now().UnixNano() >> (i * 5))
		}
	}
	var b strings.Builder
	b.WriteByte('d')
	b.WriteString(strconv.FormatInt(time.Now().UnixMilli(), 36))
	for _, c := range buf {
		b.WriteByte(chars[int(c)%len(chars)])
	}
	return b.String()
}

// ── persistence with settings audit (saveSettingsWithAudit) ──

func (s *Service) persistCardDesigns(ctx context.Context, designs []SavedCardDesign, defaultID string, actorID int64, ipAddress string) error {
	entries := []struct{ key, value string }{
		{CardDesignsKey, strings.TrimSpace(jsJSON(designs))},
		{CardDefaultDesignKey, strings.TrimSpace(defaultID)},
	}
	type change struct{ key, from, to string }
	changes := []change{}
	for _, e := range entries {
		from := s.setting(ctx, e.key, "")
		if e.value != from {
			changes = append(changes, change{e.key, from, e.value})
		}
	}
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	for _, e := range entries {
		if _, err := tx.Exec(ctx, `
			insert into system_settings ("key", value) values ($1, $2)
			on conflict ("key") do update set value = excluded.value`, e.key, e.value); err != nil {
			return err
		}
	}
	for _, ch := range changes {
		if err := appendSettingAuditTx(ctx, tx, actorID, ch.key, ch.from, ch.to, ipAddress); err != nil {
			return err
		}
	}
	return tx.Commit(ctx)
}

func appendSettingAuditTx(ctx context.Context, tx pgx.Tx, actorID int64, key, from, to, ipAddress string) error {
	details := jsJSON(struct {
		Key  string `json:"key"`
		From string `json:"from"`
		To   string `json:"to"`
	}{Key: key, From: from, To: to})
	envelope := jsJSON(struct {
		AuditFormat string `json:"auditFormat"`
		Data        string `json:"data"`
	}{AuditFormat: "afagh-audit-v2", Data: details})
	if _, err := tx.Exec(ctx, `select pg_advisory_xact_lock(1801675111, 2)`); err != nil {
		return err
	}
	var prevHash *string
	_ = tx.QueryRow(ctx, `select hash from audit_logs order by id desc limit 1`).Scan(&prevHash)
	prev := ""
	if prevHash != nil {
		prev = *prevHash
	}
	var ip any
	if strings.TrimSpace(ipAddress) != "" {
		ip = jsSlice(ipAddress, 50)
	}
	createdAt := time.Now().UTC()
	hashInput := jsJSON([]any{
		"afagh-audit-v2", actorID, "setting_update", "settings",
		nil, envelope, ip, createdAt.Format("2006-01-02T15:04:05.000Z"), prev,
	})
	sum := sha256.Sum256([]byte(hashInput))
	_, err := tx.Exec(ctx, `
		insert into audit_logs ("actorUserId", action, "entityType", "entityId", details, "ipAddress", "createdAt", "prevHash", hash)
		values ($1,'setting_update','settings',null,$2,$3,$4,$5,$6)`,
		actorID, envelope, ip, createdAt, prev, hex.EncodeToString(sum[:]))
	return err
}

type CardDesignActionResult struct {
	OK      bool             `json:"ok"`
	Message string           `json:"message"`
	ID      string           `json:"id,omitempty"`
	Design  *SavedCardDesign `json:"design,omitempty"`
}

func (s *Service) SaveCardDesign(ctx context.Context, user *session.User, ipAddress string, input map[string]any) (CardDesignActionResult, error) {
	if !IsPlatformAdmin(user) {
		return CardDesignActionResult{Message: "برای ذخیرهٔ طراحیِ سراسری، دسترسی مدیر کل سامانه لازم است."}, nil
	}
	designs, defaultID := s.CardDesignsState(ctx)
	id := newCardDesignID()
	if IsValidCardDesignID(input["id"]) {
		id = input["id"].(string)
	}
	design := NormalizeCardDesign(map[string]any{
		"id": id, "title": input["title"], "front": input["front"], "back": input["back"],
		"updatedAt": time.Now().UTC().Format("2006-01-02T15:04:05.000Z"),
	})
	if design == nil {
		return CardDesignActionResult{Message: "طراحی نامعتبر است."}, nil
	}
	idx := -1
	for i, d := range designs {
		if d.ID == id {
			idx = i
			break
		}
	}
	var next []SavedCardDesign
	if idx >= 0 {
		next = append([]SavedCardDesign{}, designs...)
		next[idx] = *design
	} else {
		if len(designs) >= MaxCardDesigns {
			return CardDesignActionResult{Message: fmt.Sprintf("حداکثر %d طراحی ذخیره می‌شود؛ یکی را حذف کنید.", MaxCardDesigns)}, nil
		}
		next = append(append([]SavedCardDesign{}, designs...), *design)
	}
	nextDefault := defaultID
	if jsTruthy(input["makeDefault"]) {
		nextDefault = id
	}
	if err := s.persistCardDesigns(ctx, next, nextDefault, user.ID, ipAddress); err != nil {
		return CardDesignActionResult{}, err
	}
	return CardDesignActionResult{OK: true, Message: "طراحی ذخیره شد.", ID: id, Design: design}, nil
}

func (s *Service) DeleteCardDesign(ctx context.Context, user *session.User, ipAddress, id string) (CardDesignActionResult, error) {
	if !IsPlatformAdmin(user) {
		return CardDesignActionResult{Message: "برای حذف طراحی، دسترسی مدیر کل سامانه لازم است."}, nil
	}
	designs, defaultID := s.CardDesignsState(ctx)
	if len(designs) <= 1 {
		return CardDesignActionResult{Message: "حداقل یک طراحی باید باقی بماند."}, nil
	}
	next := []SavedCardDesign{}
	for _, d := range designs {
		if d.ID != id {
			next = append(next, d)
		}
	}
	if len(next) == len(designs) {
		return CardDesignActionResult{Message: "طراحی یافت نشد."}, nil
	}
	nextDefault := defaultID
	if defaultID == id {
		nextDefault = next[0].ID
	}
	if err := s.persistCardDesigns(ctx, next, nextDefault, user.ID, ipAddress); err != nil {
		return CardDesignActionResult{}, err
	}
	return CardDesignActionResult{OK: true, Message: "طراحی حذف شد."}, nil
}

func (s *Service) SetDefaultCardDesign(ctx context.Context, user *session.User, ipAddress, id string) (CardDesignActionResult, error) {
	if !IsPlatformAdmin(user) {
		return CardDesignActionResult{Message: "برای تغییر پیش‌فرض، دسترسی مدیر کل سامانه لازم است."}, nil
	}
	designs, _ := s.CardDesignsState(ctx)
	found := false
	for _, d := range designs {
		if d.ID == id {
			found = true
			break
		}
	}
	if !found {
		return CardDesignActionResult{Message: "طراحی یافت نشد."}, nil
	}
	if err := s.persistCardDesigns(ctx, designs, id, user.ID, ipAddress); err != nil {
		return CardDesignActionResult{}, err
	}
	return CardDesignActionResult{OK: true, Message: "طراحی پیش‌فرض تغییر کرد."}, nil
}

// ── designer page data + sample ──

type CardSampleData struct {
	FirstName    *string `json:"firstName"`
	LastName     *string `json:"lastName"`
	StudentCode  *string `json:"studentCode"`
	NationalCode *string `json:"nationalCode"`
	MajorName    *string `json:"majorName"`
	DegreeTitle  *string `json:"degreeTitle"`
	EntryYear    *int    `json:"entryYear"`
	Status       *string `json:"status"`
	ValidUntil   *string `json:"validUntil"`
	UniTitle     *string `json:"uniTitle"`
	LogoURL      *string `json:"logoUrl"`
	PhotoUserID  *int64  `json:"photoUserId"`
	HasPhoto     bool    `json:"hasPhoto"`
	QRSVG        *string `json:"qrSvg"`
}

type CardDesignPageData struct {
	NotPlatformAdmin bool              `json:"notPlatformAdmin"`
	Designs          []SavedCardDesign `json:"designs"`
	DefaultID        string            `json:"defaultId"`
	Sample           *CardSampleData   `json:"sample"`
}

func cardStrPtr(s string) *string { return &s }

func (s *Service) CardDesignPage(ctx context.Context, user *session.User, uniCookie string) CardDesignPageData {
	if !IsPlatformAdmin(user) {
		return CardDesignPageData{NotPlatformAdmin: true, Designs: []SavedCardDesign{}}
	}
	designs, defaultID := s.CardDesignsState(ctx)
	uniTitle := "دانشگاه آفاق"
	var uniID int64
	if uni, err := s.Scope.CurrentUniversity(ctx, user, uniCookie); err == nil && uni.ID > 0 && uni.Kind != "NONE" {
		uniID = uni.ID
		uniTitle = uni.Title
	}
	validUntil := jalali.ToShamsi(time.Now().Add(365 * 24 * time.Hour).UTC().Format(time.RFC3339))
	entryYear := 1404
	sample := &CardSampleData{
		FirstName: cardStrPtr("نام"), LastName: cardStrPtr("دانشجو"),
		StudentCode: cardStrPtr("401234567"), NationalCode: cardStrPtr("0012345678"),
		MajorName: cardStrPtr("مهندسی کامپیوتر — نرم‌افزار"), DegreeTitle: cardStrPtr("کارشناسی"),
		EntryYear: &entryYear, Status: cardStrPtr("PENDING"), ValidUntil: &validUntil,
		UniTitle: &uniTitle, HasPhoto: false,
	}
	if uniID > 0 {
		var first, last, code, national, major, degree, status, photoKey, rowUni, logo *string
		var entry *int
		var photoUserID *int64
		err := s.Pool.QueryRow(ctx, `
			select u."firstName", u."lastName", st."studentCode", u."nationalCodeEnc",
			       m.name, d.title, st."entryYear", st.status, st."userId",
			       to_jsonb(u)->>'photoKey', uni.title, uni."logoUrl"
			  from students st
			  join users u on u.id = st."userId"
			  left join majors m on m.id = st."majorId"
			  left join degree_level_configs d on d.id = st."degreeLevelId"
			  left join universities uni on uni.id = st."universityId"
			 where st."universityId" = $1 and st.status = 'ACTIVE'
			 order by st.id desc limit 1`, uniID).
			Scan(&first, &last, &code, pii.ScanCode(&national), &major, &degree, &entry, &status,
				&photoUserID, &photoKey, &rowUni, &logo)
		if err == nil {
			sample.FirstName, sample.LastName, sample.StudentCode = first, last, code
			sample.NationalCode, sample.MajorName, sample.DegreeTitle = national, major, degree
			sample.EntryYear, sample.Status, sample.PhotoUserID = entry, status, photoUserID
			sample.HasPhoto = photoKey != nil && *photoKey != ""
			sample.UniTitle, sample.LogoURL = rowUni, logo
			sample.ValidUntil = &validUntil
		}
	}
	if svg, err := qr.SVG(s.publicBaseURL(ctx)+"/id/sample-preview", qr.Options{Level: "Q", Size: 128, Margin: 4}); err == nil {
		sample.QRSVG = &svg
	}
	return CardDesignPageData{Designs: designs, DefaultID: defaultID, Sample: sample}
}

// ── asset upload validation / key (safe-input checkUpload + actions) ──

var cardAssetExtMime = map[string]string{
	"jpg": "image/jpeg", "jpeg": "image/jpeg", "png": "image/png",
	"webp": "image/webp", "gif": "image/gif", "bmp": "image/bmp",
	"pdf": "application/pdf",
}

func cardMagicMatches(mime string, b []byte) bool {
	if len(b) < 4 {
		return false
	}
	switch mime {
	case "image/jpeg":
		return b[0] == 0xFF && b[1] == 0xD8
	case "image/png":
		return b[0] == 0x89 && b[1] == 0x50 && b[2] == 0x4E && b[3] == 0x47
	case "image/gif":
		return b[0] == 0x47 && b[1] == 0x49 && b[2] == 0x46
	case "application/pdf":
		return b[0] == 0x25 && b[1] == 0x50 && b[2] == 0x44 && b[3] == 0x46
	case "image/bmp":
		return b[0] == 0x42 && b[1] == 0x4D
	case "image/webp":
		return len(b) >= 12 && b[0] == 0x52 && b[1] == 0x49 && b[2] == 0x46 && b[3] == 0x46 &&
			b[8] == 0x57 && b[9] == 0x45 && b[10] == 0x42 && b[11] == 0x50
	}
	return false
}

// CheckCardAssetUpload mirrors checkUpload; returns mime/ext or Persian error.
func CheckCardAssetUpload(fileName, claimedType string, buf []byte) (string, string, string) {
	mime := strings.ToLower(claimedType)
	if mime == "" {
		mime = "application/octet-stream"
	}
	safe := map[string]bool{
		"image/jpeg": true, "image/png": true, "image/webp": true,
		"image/gif": true, "image/bmp": true, "application/pdf": true,
	}
	if !safe[mime] {
		return "", "", "نوع فایل مجاز نیست (فقط تصویر یا PDF)."
	}
	if !cardMagicMatches(mime, buf) {
		return "", "", "محتوای فایل با نوع ادعاشده مطابقت ندارد."
	}
	rawExt := fileName
	if i := strings.LastIndex(fileName, "."); i >= 0 {
		rawExt = fileName[i+1:]
	}
	var b strings.Builder
	for _, r := range strings.ToLower(rawExt) {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
		}
	}
	ext := jsSlice(b.String(), 8)
	if cardAssetExtMime[ext] != mime {
		return "", "", "پسوند فایل با نوع محتوا مطابقت ندارد."
	}
	return mime, ext, ""
}

// CardAssetKeyFor builds card-design/{kind}-{millis}-{random8hex}.{ext}.
func CardAssetKeyFor(kind, ext string) string {
	var b strings.Builder
	for _, r := range strings.ToLower(kind) {
		if r >= 'a' && r <= 'z' {
			b.WriteRune(r)
		}
	}
	k := jsSlice(b.String(), 12)
	if k == "" {
		k = "bg"
	}
	rnd := make([]byte, 4)
	if _, err := rand.Read(rnd); err != nil {
		for i := range rnd {
			rnd[i] = byte(time.Now().UnixNano() >> (i * 8))
		}
	}
	return fmt.Sprintf("%s%s-%d-%s.%s", CardAssetPrefix, k, time.Now().UnixMilli(), hex.EncodeToString(rnd), ext)
}

// CardAssetURL mirrors cardAssetUrl (stored value keeps the reference path;
// the React card view rewrites it to the Go /api/v2 asset route for display).
func CardAssetURL(key string) string {
	return "/api/card-design/asset?k=" + base64.RawURLEncoding.EncodeToString([]byte(key))
}

// ParseCardAssetKey mirrors parseCardAssetKey.
func ParseCardAssetKey(encoded string) (string, bool) {
	if encoded == "" {
		return "", false
	}
	raw, err := base64.RawURLEncoding.DecodeString(encoded)
	if err != nil {
		// Buffer.from(..., 'base64url') also tolerates padding.
		raw, err = base64.URLEncoding.DecodeString(encoded)
		if err != nil {
			return "", false
		}
	}
	key := string(raw)
	if !strings.HasPrefix(key, CardAssetPrefix) || strings.Contains(key, "..") || len(key) > 160 {
		return "", false
	}
	if !cardAssetKeyRe.MatchString(key) {
		return "", false
	}
	return key, true
}

func CardAssetMime(key string) string {
	ext := ""
	if i := strings.LastIndex(key, "."); i >= 0 {
		ext = strings.ToLower(key[i+1:])
	}
	if mime, ok := cardAssetExtMime[ext]; ok && ext != "pdf" {
		return mime
	}
	return "application/octet-stream"
}

// VerifyEntry mirrors lib/verify-url.ts verifyEntry: {host}/verify.
func VerifyEntry(rawURL string) string {
	u, err := url.Parse(rawURL)
	if err != nil || u.Host == "" {
		return ""
	}
	return u.Host + "/verify"
}

// RefCodeOf mirrors lib/verify-url.ts refCodeOf: FNV-1a over the last path
// segment (the token), rendered XXXX-XXXX. Not a verification code itself.
func RefCodeOf(rawURL string) string {
	u, err := url.Parse(rawURL)
	if err != nil {
		return ""
	}
	parts := strings.FieldsFunc(u.Path, func(r rune) bool { return r == '/' })
	token := ""
	if len(parts) > 0 {
		token, _ = url.PathUnescape(parts[len(parts)-1])
	}
	var h uint32 = 2166136261
	for _, r := range token {
		// JS iterates UTF-16 code units; tokens are hex, so runes match.
		h ^= uint32(r)
		h *= 16777619
	}
	hexCode := fmt.Sprintf("%08X", h)
	return hexCode[:4] + "-" + hexCode[4:]
}

// CardVerifySuffix is the footer suffix the card print page appends.
func CardVerifySuffix(verifyURL string) string {
	if verifyURL == "" {
		return ""
	}
	return fmt.Sprintf(" — سامانه: %s · کد رهگیری: %s", VerifyEntry(verifyURL), RefCodeOf(verifyURL))
}
