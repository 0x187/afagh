package httpapi

import (
	"encoding/base64"
	"strings"
	"testing"
)

func TestDoorSignQRURL(t *testing.T) {
	if got := doorSignQRURL("https://uni.example.ac.ir/", 203); got != "https://uni.example.ac.ir/p/room-203" {
		t.Fatalf("qr url = %q", got)
	}
	if got := doorSignQRURL("https://uni.example.ac.ir", 1); got != "https://uni.example.ac.ir/p/room-1" {
		t.Fatalf("qr url = %q", got)
	}
}

func TestDoorSignBaseURL(t *testing.T) {
	cases := []struct {
		setting, env, proto, host, want string
	}{
		{"https://a.example.ac.ir/", "", "http", "localhost:8095", "https://a.example.ac.ir"},
		{"", "https://b.example.ac.ir", "http", "localhost:8095", "https://b.example.ac.ir"},
		// Settings default placeholder counts as unset → request origin.
		{"http://localhost:8080", "", "https", "uni.example.ac.ir", "https://uni.example.ac.ir"},
		{"", "", "", "uni.example.ac.ir", "http://uni.example.ac.ir"},
	}
	for _, tc := range cases {
		if got := doorSignBaseURL(tc.setting, tc.env, tc.proto, tc.host); got != tc.want {
			t.Errorf("base(%q,%q,%q,%q) = %q, want %q", tc.setting, tc.env, tc.proto, tc.host, got, tc.want)
		}
	}
}

func TestDoorSignQRDataURL(t *testing.T) {
	url := doorSignQRURL("https://uni.example.ac.ir", 203)
	dataURL, err := doorSignQRDataURL(url)
	if err != nil {
		t.Fatalf("qr data url: %v", err)
	}
	const prefix = "data:image/svg+xml;base64,"
	if !strings.HasPrefix(dataURL, prefix) {
		t.Fatalf("data url prefix = %.40q", dataURL)
	}
	raw, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(dataURL, prefix))
	if err != nil {
		t.Fatalf("decode qr svg: %v", err)
	}
	svg := string(raw)
	if !strings.HasPrefix(svg, "<svg") || !strings.Contains(svg, `width="240"`) {
		t.Fatalf("qr svg shape = %.80q", svg)
	}
	// Different rooms must mint different codes.
	other, err := doorSignQRDataURL(doorSignQRURL("https://uni.example.ac.ir", 204))
	if err != nil || other == dataURL {
		t.Fatalf("room 204 qr must differ (err=%v)", err)
	}
}
