package edu

import (
	"bytes"
	"strings"
	"testing"
)

func TestRenderDocTemplate(t *testing.T) {
	vars := map[string]string{"fullName": "<b>علی</b>", "qr": "<svg/>", "empty": ""}
	got := RenderDocTemplate("{{fullName}} {{ qr }} {{unknown}} {{empty}}", vars)
	want := "&lt;b&gt;علی&lt;/b&gt; <svg/> {{unknown}} "
	if got != want {
		t.Fatalf("got %q want %q", got, want)
	}
}

func TestMissingPlaceholders(t *testing.T) {
	got := MissingPlaceholders("{{fullName}} {{zzz}} {{aaa}} {{zzz}}", SampleDocVars("GRAD_DIPLOMA"))
	if len(got) != 2 || got[0] != "aaa" || got[1] != "zzz" {
		t.Fatalf("got %v", got)
	}
}

func TestValidateDocTemplate(t *testing.T) {
	active := true
	_, _, _, _, _, err := validateDocTemplate(SaveDocTemplateInput{
		Kind: "GRAD_DIPLOMA", Title: "دانشنامه", TemplateHTML: "<p>{{nope}}</p>", IsActive: &active,
	})
	if err == nil || !strings.Contains(err.Error(), "nope") {
		t.Fatalf("expected unknown placeholder error, got %v", err)
	}
	_, _, _, _, _, err = validateDocTemplate(SaveDocTemplateInput{
		Kind: "ENROLLMENT_CERT", Title: "گواهی", TemplateHTML: "<p>{{fullName}}</p>",
		QrSource: "CUSTOM", QrURLTemplate: "/x/{{bogus}}", IsActive: &active,
	})
	if err == nil || !strings.Contains(err.Error(), "bogus") {
		t.Fatalf("expected unknown QR placeholder error, got %v", err)
	}
	if _, _, _, _, _, err = validateDocTemplate(SaveDocTemplateInput{
		Kind: "ENROLLMENT_CERT", Title: "گواهی اشتغال", TemplateHTML: DefaultDocTemplate("ENROLLMENT_CERT"),
		IsActive: &active,
	}); err != nil {
		t.Fatalf("default template should validate: %v", err)
	}
}

func TestDefaultTemplatesHaveQr(t *testing.T) {
	for _, meta := range DocKinds {
		tpl := DefaultDocTemplate(meta.Code)
		if !strings.Contains(tpl, "{{qr}}") || !strings.Contains(tpl, "{{fullName}}") {
			t.Fatalf("%s default template missing placeholders", meta.Code)
		}
		if missing := MissingPlaceholders(tpl, SampleDocVars(meta.Code)); len(missing) > 0 {
			t.Fatalf("%s default template unknown placeholders %v", meta.Code, missing)
		}
	}
}

func TestResolveMergeField(t *testing.T) {
	cases := map[string]string{
		"نام": "fullName", "نام و نام خانوادگی": "fullName", "fullName": "fullName",
		"کد ملی": "nationalCodeMasked", "شماره دانشجویی": "studentCode",
		"امضاکننده ۱": "signer1", "ناشناخته": "",
	}
	for in, want := range cases {
		if got := ResolveMergeField(in); got != want {
			t.Fatalf("ResolveMergeField(%q)=%q want %q", in, got, want)
		}
	}
}

func TestReplaceMergeFieldsWithTags(t *testing.T) {
	xml := `<w:p><w:fldSimple w:instr=" MERGEFIELD نام "><w:r><w:t>«نام»</w:t></w:r></w:fldSimple>` +
		`<w:r><w:t>«رشته تحصیلی» {{ معدل }} {{%qr}}</w:t></w:r></w:p>`
	got := ReplaceMergeFieldsWithTags(xml)
	for _, want := range []string{"{{fullName}}", "{{major}}", "{{gpa}}", "{{%qr}}"} {
		if !strings.Contains(got, want) {
			t.Fatalf("missing %s in %s", want, got)
		}
	}
}

func TestSampleDocxScanAndRender(t *testing.T) {
	sample, err := BuildSampleDocx("GRAD_DIPLOMA")
	if err != nil {
		t.Fatal(err)
	}
	if len(sample) < 2 || sample[0] != 'P' || sample[1] != 'K' {
		t.Fatal("sample is not a zip")
	}
	keys, err := ScanDocxPlaceholders(sample)
	if err != nil {
		t.Fatal(err)
	}
	joined := strings.Join(keys, ",")
	for _, want := range []string{"fullName", "qr", "serialNo", "signer1"} {
		if !strings.Contains(joined, want) {
			t.Fatalf("scan missing %s: %v", want, keys)
		}
	}
	vars := SampleDocVars("GRAD_DIPLOMA")
	vars["fullName"] = "زهرا <محمدی>"
	out, err := RenderDocxTemplate(sample, vars, QrPNG("https://example.ac.ir/verify-degree/ABC"))
	if err != nil {
		t.Fatal(err)
	}
	parts, err := readDocxParts(out)
	if err != nil {
		t.Fatal(err)
	}
	var docXML string
	hasMedia := false
	for _, p := range parts {
		if p.name == "word/document.xml" {
			docXML = string(p.data)
		}
		if p.name == "word/media/qr-edu.png" && bytes.HasPrefix(p.data, []byte{0x89, 'P', 'N', 'G'}) {
			hasMedia = true
		}
	}
	if !hasMedia {
		t.Fatal("QR media not embedded")
	}
	if !strings.Contains(docXML, "زهرا &lt;محمدی&gt;") {
		t.Fatal("filled value missing/escaped wrong")
	}
	// The sample guide paragraph itself contains the literal instructional
	// text {{نام فیلد}}; every real field tag must be filled.
	for _, tag := range []string{"{{fullName}}", "{{studentCode}}", "{{%qr}}", "{{signer1}}"} {
		if strings.Contains(docXML, tag) {
			t.Fatalf("unfilled tag %s remains", tag)
		}
	}
	if !strings.HasPrefix(docXML, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document`) {
		t.Fatalf("namespace injection broke XML declaration: %.120s", docXML)
	}
	if !strings.Contains(docXML, "r:embed=") {
		t.Fatal("drawing embed missing")
	}
	// Without PNG the image tag is stripped, not left raw.
	out2, err := RenderDocxTemplate(sample, vars, nil)
	if err != nil {
		t.Fatal(err)
	}
	parts2, _ := readDocxParts(out2)
	for _, p := range parts2 {
		if p.name == "word/document.xml" && strings.Contains(string(p.data), "{{%qr}}") {
			t.Fatal("image tag remains without QR png")
		}
	}
}

func TestRenderDocxInvalid(t *testing.T) {
	if _, err := RenderDocxTemplate([]byte("not a zip"), nil, nil); err == nil {
		t.Fatal("expected error for invalid docx")
	}
}
