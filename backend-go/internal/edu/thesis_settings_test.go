package edu

import (
	"testing"
	"time"
)

func TestParseRequiredDocumentCodes(t *testing.T) {
	got := ParseRequiredDocumentCodes("proposal, SUPPORT_LETTER،proposal UNKNOWN  similarity")
	want := []string{"PROPOSAL", "SUPPORT_LETTER", "SIMILARITY"}
	if len(got) != len(want) {
		t.Fatalf("%v", got)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("%v", got)
		}
	}
	if len(ParseRequiredDocumentCodes("")) != 0 {
		t.Fatal("empty must mean no requirement")
	}
}

func TestThesisSLAFor(t *testing.T) {
	now := time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)
	at := func(days float64) *time.Time {
		t := now.Add(-time.Duration(days * float64(24*time.Hour)))
		return &t
	}
	if got := thesisSLAFor("SUBMITTED", at(3), now, 7, 14); got.SLAStatus != "WITHIN_SLA" || got.WaitingDays != 3 {
		t.Fatalf("%+v", got)
	}
	if got := thesisSLAFor("SUBMITTED", at(7), now, 7, 14); got.SLAStatus != "WITHIN_SLA" {
		t.Fatalf("exactly at SLA must not breach: %+v", got)
	}
	if got := thesisSLAFor("SUBMITTED", at(8), now, 7, 14); got.SLAStatus != "SLA_BREACHED" {
		t.Fatalf("%+v", got)
	}
	if got := thesisSLAFor("SUBMITTED", at(15), now, 7, 14); got.SLAStatus != "ESCALATED" || got.WaitingDays != 15 {
		t.Fatalf("%+v", got)
	}
	if got := thesisSLAFor("CONFIRMED", at(30), now, 7, 14); got.SLAStatus != "NOT_WAITING" {
		t.Fatalf("%+v", got)
	}
}
