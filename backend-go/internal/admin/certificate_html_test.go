package admin

import (
	"strings"
	"testing"
)

func TestBuildCertificateHTML(t *testing.T) {
	base := certificateData{
		CertCode: "AFQ-CERT-2026-1001", LearnerName: "<b>فراگیر</b>",
		NationalIDMasked: maskNationalID("0012345678"), CourseName: "دوره",
		DurationHours: 40, InstructorName: "مدرس", Grade: 18.5,
		IssueDate: "2026/12/23", VerificationHash: "0123456789abcdef0123456789",
		UniversityName: "دانشگاه آفاق", VerifyURL: "https://example.test/verify-certificate/AFQ-CERT-2026-1001",
	}
	html := buildCertificateHTML(base)
	if strings.Contains(html, "Continuing Education Center") {
		t.Fatal("EN block must be hidden when UNIVERSITY_NAME_EN is empty")
	}
	if strings.Contains(html, "<b>فراگیر</b>") || !strings.Contains(html, "&lt;b&gt;") {
		t.Fatal("learner name must be escaped")
	}
	if !strings.Contains(html, "001****8") || strings.Contains(html, "0012345678") {
		t.Fatal("national ID must be masked")
	}
	base.UniversityNameEn = "Afagh University"
	html = buildCertificateHTML(base)
	if !strings.Contains(html, "Afagh University") || !strings.Contains(html, "Continuing Education Center") {
		t.Fatal("EN block must show when UNIVERSITY_NAME_EN is set")
	}
}
