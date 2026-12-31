package authn

import (
	"strings"
	"testing"
)

// Known-answer: argon2.IDKey("password","somesalt",t=1,m=65536,p=4,32)
// = 716733ba... (x/crypto/argon2), encoded as a PHC string.
func TestArgon2PHCKnownVector(t *testing.T) {
	stored := "$argon2id$v=19$m=65536,t=1,p=4$c29tZXNhbHQ$cWczuhdHfhDA6sh4imHnld+cUIbXhbfejilbkQ/p/Uo"
	if !VerifyPasswordIgnoreErr("password", stored) {
		t.Fatal("بردار شناخته‌شده‌ی Argon2id باید تأیید شود")
	}
	if VerifyPasswordIgnoreErr("passwore", stored) {
		t.Fatal("رمز نادرست نباید تأیید شود")
	}
	// t=1 is below current parameters ⇒ rehash on login.
	if !PasswordHashNeedsRehash(stored) {
		t.Fatal("هش Argon2id با پارامتر قدیمی باید نیازمند rehash باشد")
	}
}

func TestHashPasswordIsArgon2PHC(t *testing.T) {
	h, err := HashPassword("Secret12345")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(h, "$argon2id$v=19$m=65536,t=3,p=1$") {
		t.Fatalf("هش تازه باید Argon2id PHC با پارامتر فعلی باشد: %s", h[:min(40, len(h))])
	}
	if !VerifyPasswordIgnoreErr("Secret12345", h) {
		t.Fatal("هش تازه باید تأیید شود")
	}
	if VerifyPasswordIgnoreErr("secret12345", h) {
		t.Fatal("رمز با حروف متفاوت نباید تأیید شود")
	}
	if PasswordHashNeedsRehash(h) {
		t.Fatal("هش فعلی نباید نیازمند rehash باشد")
	}
	// Random salt: two hashes of one password differ.
	h2, err := HashPassword("Secret12345")
	if err != nil {
		t.Fatal(err)
	}
	if h == h2 {
		t.Fatal("نمک تصادفی باید هش‌ها را متفاوت کند")
	}
}

// Legacy scrypt hashes (legacy «salt:hash» and v2) still verify and are
// flagged for rehash to Argon2id.
func TestLegacyScryptStillVerifiesAndRehashes(t *testing.T) {
	legacy := "73512fe1f252c406c5ad0a5989074761:7164a70cf14d283f6cbeceedb7038608a7aca5305c7b90cc119d8fc88620f996"
	if !VerifyPasswordIgnoreErr("TestPass123", legacy) {
		t.Fatal("هش legacy scrypt باید همچنان تأیید شود")
	}
	if !PasswordHashNeedsRehash(legacy) {
		t.Fatal("هش legacy باید نیازمند rehash باشد")
	}
	v2 := "v2:131072:8:1:00000000000000000000000000000000:0000000000000000000000000000000000000000000000000000000000000000"
	if VerifyPasswordIgnoreErr("x", v2) {
		t.Fatal("هش ساختگی v2 هرگز نباید تأیید شود")
	}
	if !PasswordHashNeedsRehash(v2) {
		t.Fatal("هش v2 scrypt باید نیازمند rehash باشد")
	}
}

// Malformed / hostile PHC strings fail closed without huge allocations.
func TestArgon2MalformedFailsClosed(t *testing.T) {
	for _, stored := range []string{
		"$argon2id$v=19$m=65536,t=3,p=1$!!!$AAAA",
		"$argon2id$v=19$m=999999999,t=3,p=1$c29tZXNhbHQ$cWczuhdHfhDA6sh4imHnld+cUIbXhbfejilbkQ/p/Uo",
		"$argon2id$v=19$m=65536,t=99,p=1$c29tZXNhbHQ$cWczuhdHfhDA6sh4imHnld+cUIbXhbfejilbkQ/p/Uo",
		"$argon2id$v=16$m=65536,t=3,p=1$c29tZXNhbHQ$cWczuhdHfhDA6sh4imHnld+cUIbXhbfejilbkQ/p/Uo",
		"$argon2i$v=19$m=65536,t=3,p=1$c29tZXNhbHQ$cWczuhdHfhDA6sh4imHnld+cUIbXhbfejilbkQ/p/Uo",
		"$argon2id$v=19$m=65536,t=3$c29tZXNhbHQ$cWczuhdHfhDA6sh4imHnld+cUIbXhbfejilbkQ/p/Uo",
		"$argon2id$garbage",
		"garbage",
		"",
	} {
		if VerifyPasswordIgnoreErr("password", stored) {
			t.Fatalf("قالب خراب نباید تأیید شود: %q", stored)
		}
	}
	if PasswordHashNeedsRehash("$argon2id$garbage") {
		t.Fatal("هش خراب نباید نیازمند rehash اعلام شود")
	}
}

func TestDummyHashNeverMatches(t *testing.T) {
	d := dummyPasswordHash()
	if !strings.HasPrefix(d, "$argon2id$v=19$m=65536,t=3,p=1$") {
		t.Fatal("هش ساختگی باید هم‌پارامتر هش فعلی باشد تا پدینگ زمانی هم‌سطح بماند")
	}
	if VerifyPasswordIgnoreErr("x", d) || VerifyPasswordIgnoreErr("", d) {
		t.Fatal("هش ساختگی هرگز نباید تأیید شود")
	}
}

func TestResolveArgon2ParamsFloor(t *testing.T) {
	if _, err := resolveArgon2Params("8192", "3", "1", true); err == nil {
		t.Fatal("حافظه زیر کف OWASP در production باید fail-closed باشد")
	}
	if _, err := resolveArgon2Params("65536", "1", "1", true); err == nil {
		t.Fatal("t زیر کف OWASP در production باید fail-closed باشد")
	}
	p, err := resolveArgon2Params("8192", "3", "1", false)
	if err != nil || p.memoryKiB != argon2DefaultMemoryKiB {
		t.Fatal("در غیر production باید به پیش‌فرض برگردد")
	}
	p, err = resolveArgon2Params("131072", "4", "2", true)
	if err != nil || p.memoryKiB != 131072 || p.time != 4 || p.parallelism != 2 {
		t.Fatal("پارامتر بالاتر از کف باید پذیرفته شود")
	}
}
