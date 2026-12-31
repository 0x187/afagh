package authn

import (
	"bytes"
	"encoding/hex"
	"sync"
	"testing"

	"golang.org/x/crypto/scrypt"
)

// scryptDerive must be byte-identical to x/crypto/scrypt (and therefore to
// Node crypto.scrypt) for legacy, current OWASP and raised parameters.
func TestScryptDeriveParity(t *testing.T) {
	cases := []struct{ n, r, p int }{
		{16384, 8, 1},  // legacy
		{131072, 8, 1}, // current OWASP floor
		{32768, 8, 2},
		{1024, 8, 16},
	}
	for _, tc := range cases {
		want, err := scrypt.Key([]byte("TestPass123"), []byte("73512fe1f252c406c5ad0a5989074761"), tc.n, tc.r, tc.p, 32)
		if err != nil {
			t.Fatal(err)
		}
		got, err := scryptDerive([]byte("TestPass123"), []byte("73512fe1f252c406c5ad0a5989074761"), tc.n, tc.r, tc.p, 32)
		if err != nil {
			t.Fatal(err)
		}
		if !bytes.Equal(got, want) {
			t.Fatalf("N=%d r=%d p=%d: got %x want %x", tc.n, tc.r, tc.p, got, want)
		}
	}
}

// RFC 7914 test vector: scrypt("", "", N=16, r=1, p=1, 64).
func TestScryptDeriveRFC7914(t *testing.T) {
	got, err := scryptDerive(nil, nil, 16, 1, 1, 64)
	if err != nil {
		t.Fatal(err)
	}
	want, _ := hex.DecodeString("77d6576238657b203b19ca42c18a0497f16b4844e3074ae8dfdffa3fede21442" +
		"fcd0069ded0948f8326a753a0fc81f17e8d3e0fb2e0d3628cf35e20c38d18906")
	if !bytes.Equal(got, want) {
		t.Fatalf("got %x want %x", got, want)
	}
}

// Concurrent verifies (the login-burst shape) all succeed and stay correct
// with pooled buffers.
func TestVerifyPasswordConcurrent(t *testing.T) {
	h, err := HashPassword("Secret12345")
	if err != nil {
		t.Fatal(err)
	}
	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if !VerifyPasswordIgnoreErr("Secret12345", h) {
				t.Error("verify هم‌زمان باید موفق باشد")
			}
			if VerifyPasswordIgnoreErr("WrongPass", h) {
				t.Error("رمز نادرست نباید تأیید شود")
			}
		}()
	}
	wg.Wait()
}
