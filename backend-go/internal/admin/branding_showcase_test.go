package admin

import (
	"strings"
	"testing"
)

func TestUniThemeForKnownAndHashFallback(t *testing.T) {
	if got := UniThemeFor("afagh"); got.Header != "bg-indigo-950" {
		t.Fatalf("AFAGH header = %q", got.Header)
	}
	// Deterministic fallback, always one of the palette themes.
	a, b := UniThemeFor("NEWUNI"), UniThemeFor("NEWUNI")
	if a != b || a.Header == "" {
		t.Fatalf("hash fallback not deterministic: %+v vs %+v", a, b)
	}
	if UniDot("ZARINE") != "bg-orange-400" || UniDot("NEWUNI") == "" {
		t.Fatalf("uniDot mismatch")
	}
}

func TestMergeBrandOnlyValidKnownKeys(t *testing.T) {
	base := UniThemeFor("AFAGH")
	merged := MergeBrand(base, []byte(`{"header":"bg-teal-950","badge":123,"evil":"x","soft":"bg-red-500\" onmouseover=\"alert(1)"}`))
	if merged.Header != "bg-teal-950" {
		t.Fatalf("valid override lost: %q", merged.Header)
	}
	if merged.Badge != base.Badge || merged.Soft != base.Soft {
		t.Fatalf("invalid/non-string override applied: %+v", merged)
	}
	if MergeBrand(base, []byte(`not json`)) != base || MergeBrand(base, nil) != base {
		t.Fatalf("malformed brand must fall back to base")
	}
}

func TestValidateBrand(t *testing.T) {
	good := UniThemeFor("SHAMS").asMap()
	if _, err := ValidateBrand(good); err != nil {
		t.Fatalf("stock theme rejected: %v", err)
	}
	bad := UniThemeFor("SHAMS").asMap()
	bad["header"] = ""
	if _, err := ValidateBrand(bad); err == nil {
		t.Fatal("empty brand field accepted")
	}
	bad["header"] = `bg-x" onclick="evil`
	if _, err := ValidateBrand(bad); err == nil {
		t.Fatal("attribute-breaking brand value accepted")
	}
	bad["header"] = strings.Repeat("a", 301)
	if _, err := ValidateBrand(bad); err == nil {
		t.Fatal("oversized brand value accepted")
	}
}

func TestValidateShowcaseImage(t *testing.T) {
	png := []byte{0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A}
	if ext, err := ValidateShowcaseImage("image/png", png); err != nil || ext != "png" {
		t.Fatalf("png rejected: %q %v", ext, err)
	}
	if _, err := ValidateShowcaseImage("image/png", []byte("<svg onload=alert(1)>")); err == nil {
		t.Fatal("spoofed png accepted")
	}
	if _, err := ValidateShowcaseImage("image/svg+xml", png); err == nil {
		t.Fatal("svg accepted")
	}
	big := make([]byte, 2*1024*1024+1)
	copy(big, png)
	if _, err := ValidateShowcaseImage("image/png", big); err == nil {
		t.Fatal("oversized image accepted")
	}
}

func TestValidateShowcaseNoticeSlide(t *testing.T) {
	n, err := ValidateShowcaseNotice(ShowcaseNoticeInput{Title: "  خبر  ", Kind: "bogus"})
	if err != nil || n.Title != "خبر" || n.Kind != "info" {
		t.Fatalf("notice clean failed: %+v %v", n, err)
	}
	if _, err := ValidateShowcaseNotice(ShowcaseNoticeInput{}); err == nil {
		t.Fatal("title-less notice accepted")
	}
	s, err := ValidateShowcaseSlide(ShowcaseSlideInput{
		Title: "اسلاید", ImageURL: "/uploads/slide-1.png", LinkURL: "javascript:alert(1)",
	})
	if err != nil || s.LinkURL != "" {
		t.Fatalf("unsafe link not dropped: %+v %v", s, err)
	}
	if _, err := ValidateShowcaseSlide(ShowcaseSlideInput{
		Title: "اسلاید", ImageURL: "javascript:alert(1)",
	}); err == nil {
		t.Fatal("unsafe imageUrl accepted")
	}
	// Empty imageUrl is the gradient-placeholder case in Next — allowed.
	if _, err := ValidateShowcaseSlide(ShowcaseSlideInput{Title: "اسلاید"}); err != nil {
		t.Fatalf("empty imageUrl rejected: %v", err)
	}
}
