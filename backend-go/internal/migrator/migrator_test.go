package migrator

import (
	"strings"
	"testing"
)

func TestJournalCompleteAndMonotonic(t *testing.T) {
	files, err := loadMigrations()
	if err != nil {
		t.Fatal(err)
	}
	if len(files) != 205 {
		t.Fatalf("expected 205 migrations, got %d", len(files))
	}
	for i := 1; i < len(files); i++ {
		if files[i].When <= files[i-1].When {
			t.Fatalf("journal when not increasing at %s", files[i].Tag)
		}
	}
	if files[0].Tag != "0000_natural_mandroid" || files[len(files)-1].Tag != "0198_offering_cohort_merge" {
		t.Fatalf("unexpected first/last: %s … %s", files[0].Tag, files[len(files)-1].Tag)
	}
	for _, f := range files {
		if len(f.Hash) != 64 || strings.TrimSpace(f.SQL) == "" {
			t.Fatalf("bad migration %s", f.Tag)
		}
	}
}

func TestSecretPolicy(t *testing.T) {
	if r := checkSecret("X", "", MinLenDB, false, true); r.OK {
		t.Fatal("empty secret accepted")
	}
	if r := checkSecret("X", "change_me_please_123456789", MinLenDB, false, true); r.OK {
		t.Fatal("placeholder accepted")
	}
	if r := checkSecret("X", "afagh", MinLenDB, false, true); r.OK {
		t.Fatal("known weak accepted")
	}
	if r := checkSecret("X", GenerateSecret(32), MinLenDB, false, true); !r.OK {
		t.Fatalf("generated secret rejected: %s", r.Reason)
	}
	for i := 0; i < 200; i++ {
		s := GenerateSecret(32)
		if strings.ContainsAny(s, "xXyY") {
			t.Fatalf("generated secret contains placeholder letter: %s", s)
		}
	}
}

func TestRedactURL(t *testing.T) {
	got := redactURL("connect postgres://afagh:s3cret@db:5432/afagh_db failed")
	if strings.Contains(got, "s3cret") {
		t.Fatalf("password leaked: %s", got)
	}
}
