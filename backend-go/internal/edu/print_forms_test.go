package edu

import (
	"strings"
	"testing"
	"time"
)

func TestPrintFormMaskAndRows(t *testing.T) {
	nc := "0012345678"
	major := "مهندسی کامپیوتر"
	st := &PrintFormStudent{
		FirstName: "الف", LastName: "ب", NationalCode: &nc,
		StudentCode: "401234567", Major: &major,
	}
	rows := BuildPrintFormRows("CONFIRMATION", "UNOFFICIAL", st)
	for _, r := range rows {
		if r.Key == "nationalCode" && r.Value != "******5678" {
			t.Fatalf("masked national code: %s", r.Value)
		}
		if strings.Contains(r.Value, nc) {
			t.Fatalf("unofficial leaked national code in %s", r.Key)
		}
	}
	rows = BuildPrintFormRows("CONFIRMATION", "OFFICIAL", st)
	found := false
	for _, r := range rows {
		if r.Key == "nationalCode" && r.Value == nc {
			found = true
		}
	}
	if !found {
		t.Fatal("official must show full national code")
	}
	if MaskPrintFormValue("address", "خیابان نمونه") != "********" {
		t.Fatal("address mask")
	}
}

func TestValidatePrintForm(t *testing.T) {
	_, _, errs := ValidatePrintForm("BAD", "X", nil)
	if len(errs) != 3 {
		t.Fatalf("errs: %v", errs)
	}
	major := "رشته"
	st := &PrintFormStudent{FirstName: "الف", StudentCode: "1", Major: &major}
	_, _, errs = ValidatePrintForm("REGISTRATION", "", st)
	if len(errs) != 1 || !strings.Contains(errs[0], "کد ملی") {
		t.Fatalf("official national code required: %v", errs)
	}
	kind, copy, errs := ValidatePrintForm("REGISTRATION", "UNOFFICIAL", st)
	if kind != "REGISTRATION" || copy != "UNOFFICIAL" || len(errs) != 0 {
		t.Fatalf("unofficial ok: %s %s %v", kind, copy, errs)
	}
}

func TestBuildPrintFormMeta(t *testing.T) {
	meta := BuildPrintFormMeta("COMMITMENT", "UNOFFICIAL", time.Date(2026, 12, 23, 10, 0, 0, 0, time.UTC))
	if meta.Title != "فرم تعهد دانشجو" || meta.CopyLabel != "نسخهٔ غیررسمی (ماسک‌شده)" {
		t.Fatalf("meta: %+v", meta)
	}
	if !strings.HasPrefix(meta.Filename, "commitment-unofficial_") {
		t.Fatalf("filename: %s", meta.Filename)
	}
	if meta.UniversityTitle != "دانشگاه" {
		t.Fatalf("university title default: %s", meta.UniversityTitle)
	}
}
