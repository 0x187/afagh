package admin

import (
	"encoding/json"
	"testing"
)

func rawMap(s string) map[string]json.RawMessage {
	var m map[string]json.RawMessage
	if err := json.Unmarshal([]byte(s), &m); err != nil {
		panic(err)
	}
	return m
}

func TestValidateBaseRowBudgets(t *testing.T) {
	spec := baseEntityByKey("budgets")
	values, errs := validateBaseRow(spec, rawMap(
		`{"termCode":"14041","category":"آموزشی","lineItem":"حق‌التدریس","direction":"EXPENSE","amount":"1500000"}`), false)
	if errs != nil {
		t.Fatalf("valid row rejected: %v", errs)
	}
	if values["amount"] != int64(1500000) {
		t.Fatalf("amount = %v", values["amount"])
	}
	if values["description"] != nil {
		t.Fatalf("blank optional text must be null, got %v", values["description"])
	}
	// Missing required + bad select + float money.
	_, errs = validateBaseRow(spec, rawMap(
		`{"direction":"SIDEWAYS","amount":1.5}`), false)
	if len(errs) != 4 { // category, lineItem, direction, amount
		t.Fatalf("expected 4 errors, got %v", errs)
	}
	// Blank optional money → 0 (contracts.paidAmount).
	cspec := baseEntityByKey("contracts")
	values, errs = validateBaseRow(cspec, rawMap(
		`{"contractorId":3,"amount":100,"status":"ACTIVE","paidAmount":""}`), false)
	if errs != nil {
		t.Fatalf("contract row rejected: %v", errs)
	}
	if values["paidAmount"] != int64(0) {
		t.Fatalf("blank money = %v, want 0", values["paidAmount"])
	}
	if values["termId"] != nil {
		t.Fatalf("blank term = %v, want null", values["termId"])
	}
}

func TestValidateBaseRowPartialAndWhitelist(t *testing.T) {
	spec := baseEntityByKey("course-modes")
	values, errs := validateBaseRow(spec, rawMap(
		`{"appliesTuition":"0","universityId":99,"id":5}`), true)
	if errs != nil {
		t.Fatalf("partial rejected: %v", errs)
	}
	if len(values) != 1 || values["appliesTuition"] != "0" {
		t.Fatalf("whitelist violated: %v", values)
	}
	if _, errs := validateBaseRow(spec, rawMap(`{"unknown":1}`), true); errs == nil {
		t.Fatal("empty patch must error")
	}
	// termCode shape.
	bspec := baseEntityByKey("budgets")
	if _, errs := validateBaseRow(bspec, rawMap(
		`{"termCode":"140","category":"x","lineItem":"y","direction":"EXPENSE","amount":1}`), false); errs == nil {
		t.Fatal("3-digit termCode must error")
	}
	// number: separators stripped, negative rejected.
	vspec := baseEntityByKey("vat")
	values, errs = validateBaseRow(vspec, rawMap(
		`{"source":"INVOICE","netAmount":1000,"rate":"1,0"}`), false)
	if errs != nil || values["rate"] != float64(10) {
		t.Fatalf("rate parse = %v %v", values["rate"], errs)
	}
	if _, errs := validateBaseRow(vspec, rawMap(
		`{"source":"INVOICE","netAmount":1000,"rate":-1}`), false); errs == nil {
		t.Fatal("negative rate must error")
	}
}
