package onlineexam

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestNormalizeQuestionMedia(t *testing.T) {
	raw := json.RawMessage(`[
		{"key":"exam-media/7/abc.png","name":"شکل ۱"},
		{"key":"exam-media/8/def.jpg","name":"همکار"},
		{"key":"https://evil.example/x.png"},
		{"key":"exam-media/7/abc.png","name":"تکراری"},
		{"key":"exam-media/7/evil.svg"}
	]`)
	all := NormalizeQuestionMedia(raw, nil)
	if len(all) != 2 {
		t.Fatalf("all = %+v", all)
	}
	own := int64(7)
	mine := NormalizeQuestionMedia(raw, &own)
	if len(mine) != 1 || mine[0].Key != "exam-media/7/abc.png" {
		t.Fatalf("mine = %+v", mine)
	}
	wrapped := NormalizeQuestionMedia(json.RawMessage(`{"items":[{"key":"exam-media/7/a.webp"}]}`), nil)
	if len(wrapped) != 1 {
		t.Fatalf("wrapped = %+v", wrapped)
	}
	if got := NormalizeQuestionMedia(json.RawMessage(`"nope"`), nil); len(got) != 0 {
		t.Fatalf("garbage = %+v", got)
	}
}

func TestValidateQuestionImage(t *testing.T) {
	png := append([]byte{0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A}, make([]byte, 32)...)
	if ext, mime, err := ValidateQuestionImage("شکل.PNG", png); err != nil || ext != "png" || mime != "image/png" {
		t.Fatalf("png = %q %q %v", ext, mime, err)
	}
	jpg := []byte{0xFF, 0xD8, 0xFF, 0xE0, 0, 0}
	if _, _, err := ValidateQuestionImage("a.jpeg", jpg); err != nil {
		t.Fatalf("jpg: %v", err)
	}
	webp := append([]byte("RIFF\x00\x00\x00\x00WEBP"), make([]byte, 8)...)
	if _, _, err := ValidateQuestionImage("a.webp", webp); err != nil {
		t.Fatalf("webp: %v", err)
	}
	// Script disguised as an image, and SVG, are refused.
	if _, _, err := ValidateQuestionImage("a.png", []byte("<script>alert(1)</script>")); err == nil {
		t.Fatal("script-as-png must fail")
	}
	if _, _, err := ValidateQuestionImage("a.svg", []byte("<svg onload=alert(1)>")); err == nil {
		t.Fatal("svg must fail")
	}
	if _, _, err := ValidateQuestionImage("a.png", png[:4]); err == nil {
		t.Fatal("truncated png must fail")
	}
	big := make([]byte, MaxQuestionMediaBytes+1)
	copy(big, png)
	if _, _, err := ValidateQuestionImage("a.png", big); err == nil {
		t.Fatal("oversize must fail")
	}
}

func TestParseQuestionMediaColumn(t *testing.T) {
	items, errMsg := ParseQuestionMediaColumn("exam-media/7/a.png, exam-media/7/b.jpg")
	if errMsg != "" || len(items) != 2 {
		t.Fatalf("csv keys = %+v %q", items, errMsg)
	}
	items, errMsg = ParseQuestionMediaColumn(`[{"key":"exam-media/7/a.png","name":"شکل"}]`)
	if errMsg != "" || len(items) != 1 || items[0].Name != "شکل" {
		t.Fatalf("json keys = %+v %q", items, errMsg)
	}
	if _, errMsg := ParseQuestionMediaColumn("https://evil.example/x.png"); !strings.Contains(errMsg, "نامعتبر") {
		t.Fatalf("external key err = %q", errMsg)
	}
	if _, errMsg := ParseQuestionMediaColumn("[not json"); errMsg == "" {
		t.Fatal("bad json must error")
	}
	if items, errMsg := ParseQuestionMediaColumn(""); items != nil || errMsg != "" {
		t.Fatalf("empty = %+v %q", items, errMsg)
	}
}
