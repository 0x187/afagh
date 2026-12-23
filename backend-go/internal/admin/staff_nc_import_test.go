package admin

import "testing"

// Fake data only.
func TestNormalizeStaffNCRow(t *testing.T) {
	ok := []StaffNCRow{
		{StaffCode: "FAKE1", NationalCode: "0012345678"},
		{StaffCode: " FAKE2 ", NationalCode: "۰۰۱۲۳۴۵۶۷۸"}, // Persian digits
	}
	for _, r := range ok {
		n, valid := normalizeStaffNCRow(r)
		if !valid || n.NationalCode != "0012345678" {
			t.Fatalf("row %+v → %+v valid=%v", r, n, valid)
		}
	}
	bad := []StaffNCRow{
		{StaffCode: "", NationalCode: "0012345678"},
		{StaffCode: "FAKE", NationalCode: "123"},
		{StaffCode: "FAKE", NationalCode: "00123456789"},
		{StaffCode: "FAKE", NationalCode: "001234567a"},
	}
	for _, r := range bad {
		if _, valid := normalizeStaffNCRow(r); valid {
			t.Fatalf("row %+v must be rejected", r)
		}
	}
}
