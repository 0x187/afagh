package edu

import (
	"strings"
	"testing"

	"backend-go/internal/session"
)

func TestNormalizeCardDesignDefaultsAndClamps(t *testing.T) {
	d := NormalizeCardDesign(map[string]any{
		"id": "design-1", "title": "  کارت من  ",
		"front": map[string]any{
			"template": "modern", "accent": "red", "header": "", "footer": "  پانویس  ",
			"fields":    []any{"major", "bogus", "major", "studentCode"},
			"showPhoto": "yes", "showQr": float64(0), "logoPos": "end",
			"logoMm": "۱۲٫۵", "widthMm": float64(500), "heightMm": "abc",
			"bgUrl": "//evil.example/x.png", "bgOverlay": float64(-5),
			"signature": map[string]any{"show": true, "title": "", "imageUrl": "/api/card-design/asset?k=x", "mm": float64(99)},
		},
		"back":      map[string]any{"enabled": "on", "body": nil, "bgOverlay": nil},
		"updatedAt": "2026-12-23T00:00:00.000Z-extra",
	})
	if d == nil {
		t.Fatal("design nil")
	}
	if d.Title != "کارت من" || d.Front.Template != "MODERN" || d.Front.Accent != "#1e3a8a" {
		t.Fatalf("title/template/accent = %+v", d)
	}
	if d.Front.Header != "کارت شناسایی دانشجویی" || d.Front.Footer != "پانویس" {
		t.Fatalf("header/footer = %q %q", d.Front.Header, d.Front.Footer)
	}
	if strings.Join(d.Front.Fields, ",") != "major,studentCode" {
		t.Fatalf("fields = %v", d.Front.Fields)
	}
	if !d.Front.ShowPhoto || d.Front.ShowQR || d.Front.LogoPos != "end" {
		t.Fatalf("toggles/logoPos = %+v", d.Front)
	}
	if d.Front.LogoMM != 12.5 || d.Front.WidthMM != 120 || d.Front.HeightMM != 53.98 || d.Front.BGOverlay != 0 {
		t.Fatalf("dims = %+v", d.Front)
	}
	if d.Front.BGURL != "" || d.Front.Signature.MM != 30 || d.Front.Signature.Title != "مهر و امضای دانشگاه" {
		t.Fatalf("bg/signature = %+v", d.Front)
	}
	if !d.Back.Enabled || d.Back.Body != DefaultCardBackDesign().Body {
		t.Fatalf("back = %+v", d.Back)
	}
	// JS clampNum: missing/null → Number('') = 0 → clamped to min.
	if d.Back.BGOverlay != 0 {
		t.Fatalf("back overlay = %v, want 0 (JS empty-number semantics)", d.Back.BGOverlay)
	}
	if NormalizeCardDesign(map[string]any{"id": "bad id!"}) != nil {
		t.Fatal("invalid id accepted")
	}
	empty := NormalizeCardFront(map[string]any{})
	if empty.LogoMM != 6 || empty.WidthMM != 50 || empty.HeightMM != 30 || empty.BGOverlay != 0 {
		t.Fatalf("empty front dims = %+v", empty)
	}
}

func TestParseCardDesignsJSONAndLegacy(t *testing.T) {
	raw := `[{"id":"aaaa","title":"الف"},{"id":"aaaa","title":"تکراری"},{"id":"x"},{"id":"bbbb"}]`
	designs := ParseCardDesignsJSON(raw)
	if len(designs) != 2 || designs[0].ID != "aaaa" || designs[1].ID != "bbbb" {
		t.Fatalf("designs = %+v", designs)
	}
	if got := ParseCardDesignsJSON("{nope"); len(got) != 0 {
		t.Fatalf("invalid json = %+v", got)
	}
	front := ParseLegacyCardFront(map[string]string{
		"STUDENT_CARD_TEMPLATE": "MINIMAL", "STUDENT_CARD_ACCENT": "#AABBCC",
		"STUDENT_CARD_HEADER": "  عنوان  ", "STUDENT_CARD_FOOTER": "",
		"STUDENT_CARD_FIELDS": "major, bogus, degree", "STUDENT_CARD_SHOW_PHOTO": "false",
		"STUDENT_CARD_LOGO_POS": "center", "STUDENT_CARD_WIDTH_MM": "90",
	})
	if front.Template != "MINIMAL" || front.Accent != "#AABBCC" || front.Header != "عنوان" || front.Footer != "" {
		t.Fatalf("legacy front = %+v", front)
	}
	if strings.Join(front.Fields, ",") != "major,degree" || front.ShowPhoto || front.LogoPos != "center" || front.WidthMM != 90 {
		t.Fatalf("legacy fields/toggles = %+v", front)
	}
}

func TestCardAssetValidationAndKey(t *testing.T) {
	png := []byte{0x89, 0x50, 0x4E, 0x47, 0, 0, 0, 0}
	mime, ext, msg := CheckCardAssetUpload("bg.PNG", "image/png", png)
	if mime != "image/png" || ext != "png" || msg != "" {
		t.Fatalf("png check = %q %q %q", mime, ext, msg)
	}
	if _, _, msg := CheckCardAssetUpload("bg.png", "image/png", []byte("%PDF-1")); msg != "محتوای فایل با نوع ادعاشده مطابقت ندارد." {
		t.Fatalf("magic msg = %q", msg)
	}
	if _, _, msg := CheckCardAssetUpload("bg.jpg", "image/png", png); msg != "پسوند فایل با نوع محتوا مطابقت ندارد." {
		t.Fatalf("ext msg = %q", msg)
	}
	if _, _, msg := CheckCardAssetUpload("bg.svg", "image/svg+xml", png); msg != "نوع فایل مجاز نیست (فقط تصویر یا PDF)." {
		t.Fatalf("mime msg = %q", msg)
	}
	key := CardAssetKeyFor("front-bg", "png")
	if !strings.HasPrefix(key, "card-design/frontbg-") || !strings.HasSuffix(key, ".png") {
		t.Fatalf("key = %q", key)
	}
	url := CardAssetURL(key)
	enc := strings.TrimPrefix(url, "/api/card-design/asset?k=")
	parsed, ok := ParseCardAssetKey(enc)
	if !ok || parsed != key {
		t.Fatalf("parse asset key = %q %v", parsed, ok)
	}
	if _, ok := ParseCardAssetKey(CardAssetURL("student-documents/1/x.png")[len("/api/card-design/asset?k="):]); ok {
		t.Fatal("non card-design key accepted")
	}
	if CardAssetMime(key) != "image/png" {
		t.Fatalf("asset mime = %q", CardAssetMime(key))
	}
}

func TestIsPlatformAdmin(t *testing.T) {
	uni := int64(3)
	if !IsPlatformAdmin(&session.User{Roles: []string{"ADMIN"}}) {
		t.Fatal("platform admin rejected")
	}
	if IsPlatformAdmin(&session.User{Roles: []string{"ADMIN"}, UniversityID: &uni}) {
		t.Fatal("university admin accepted")
	}
	if IsPlatformAdmin(&session.User{Roles: []string{"EDU_EXPERT"}}) {
		t.Fatal("non-admin accepted")
	}
	if IsPlatformAdmin(nil) {
		t.Fatal("nil accepted")
	}
}
