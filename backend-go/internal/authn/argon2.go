package authn

// Argon2id password hashing (Go-only era; Next was removed 2026-12-31, so
// hash compatibility with Node scrypt is no longer required for NEW hashes).
//
// Storage format: standard PHC string
//
//	$argon2id$v=19$m=65536,t=3,p=1$<b64 salt>$<b64 hash>
//
// with a 16-byte crypto/rand salt, 32-byte key and unpadded standard base64,
// exactly as RFC 9106 / the PHC spec define.
//
// Parameters (chosen by measurement on the staging server 2026-12-31, not by
// guess): m=64MiB, t=3, p=1 measured ~355ms per derivation single-threaded
// on staging (8 cores) vs ~850ms for the previous OWASP scrypt
// (N=131072,r=8,p=1), at half the memory (64MiB vs ~128MiB ROMix). That is
// well above the OWASP floor for Argon2id (m=19MiB, t=2, p=1) and matches
// the RFC 9106 memory/time class, trading a still-substantial per-guess cost
// for roughly 2.4x faster logins. p stays 1 so the derivation-concurrency
// bound (default 4) maps cleanly to cores and memory: 4 x 64MiB = 256MiB
// worst case, comfortably inside the backend container's 2g limit even while
// legacy scrypt hashes (4 x ~128MiB) are still being verified during the
// migration window.
//
// Overrides: AFAGH_ARGON2_MEMORY_KIB / AFAGH_ARGON2_TIME /
// AFAGH_ARGON2_PARALLELISM, floored at the OWASP minimum (m>=19456, t>=2,
// p>=1) — below the floor production fails closed, non-production warns and
// falls back to the defaults, mirroring the old AFAGH_SCRYPT_N contract.
//
// Existing scrypt hashes (legacy «salt:hash» and v2) keep verifying in
// password.go and are transparently rehashed to Argon2id on successful login
// (PasswordHashNeedsRehash). AFAGH_SCRYPT_N now only affects verification of
// legacy hashes that were created with a raised N; it no longer creates
// hashes.

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"fmt"
	"os"
	"strconv"
	"strings"
	"sync"

	"golang.org/x/crypto/argon2"
)

type argon2Params struct {
	memoryKiB   uint32
	time        uint32
	parallelism uint8
	keyLen      uint32
}

const (
	argon2DefaultMemoryKiB   = 65536 // 64 MiB
	argon2DefaultTime        = 3
	argon2DefaultParallelism = 1
	argon2KeyLen             = 32
	argon2SaltLen            = 16

	// OWASP floor for Argon2id; env overrides may only raise parameters.
	argon2FloorMemoryKiB = 19456 // 19 MiB
	argon2FloorTime      = 2

	// Sanity caps when PARSING a stored hash, so a corrupted/hostile row
	// cannot make verify allocate unbounded memory (fail closed instead).
	argon2MaxMemoryKiB   = 1048576 // 1 GiB
	argon2MaxTime        = 10
	argon2MaxParallelism = 16
)

var currentArgon2Params = sync.OnceValues(func() (argon2Params, error) {
	return resolveArgon2Params(
		os.Getenv("AFAGH_ARGON2_MEMORY_KIB"),
		os.Getenv("AFAGH_ARGON2_TIME"),
		os.Getenv("AFAGH_ARGON2_PARALLELISM"),
		ConfigFromEnv().Production,
	)
})

func resolveArgon2Params(rawM, rawT, rawP string, production bool) (argon2Params, error) {
	p := argon2Params{
		memoryKiB:   argon2DefaultMemoryKiB,
		time:        argon2DefaultTime,
		parallelism: argon2DefaultParallelism,
		keyLen:      argon2KeyLen,
	}
	parse := func(raw string, dst *uint64) bool {
		if strings.TrimSpace(raw) == "" {
			return true
		}
		v, err := strconv.ParseUint(strings.TrimSpace(raw), 10, 64)
		if err != nil {
			return false
		}
		*dst = v
		return true
	}
	var m, t, par uint64 = uint64(p.memoryKiB), uint64(p.time), uint64(p.parallelism)
	ok := parse(rawM, &m) && parse(rawT, &t) && parse(rawP, &par)
	if ok {
		ok = m >= argon2FloorMemoryKiB && m <= argon2MaxMemoryKiB &&
			t >= argon2FloorTime && t <= argon2MaxTime &&
			par >= 1 && par <= argon2MaxParallelism
	}
	if !ok {
		if production {
			return p, errors.New("[auth] پارامترهای Argon2id زیر کف OWASP یا نامعتبرند — سامانه بالا نمی‌آید (fail-closed).")
		}
		loggerFor().Error("argon2_params_invalid", map[string]any{"m": rawM, "t": rawT, "p": rawP})
		return p, nil
	}
	p.memoryKiB, p.time, p.parallelism = uint32(m), uint32(t), uint8(par)
	return p, nil
}

// argon2Derive runs one Argon2id derivation under the shared
// derivation-concurrency bound (scrypt_fast.go), so password hashing of any
// algorithm queues instead of exhausting memory.
func argon2Derive(password, salt []byte, p argon2Params) []byte {
	sem := deriveSem()
	sem <- struct{}{}
	defer func() { <-sem }()
	return argon2.IDKey(password, salt, p.time, p.memoryKiB, p.parallelism, p.keyLen)
}

var phcB64 = base64.RawStdEncoding

func encodeArgon2PHC(p argon2Params, salt, key []byte) string {
	return fmt.Sprintf("$argon2id$v=19$m=%d,t=%d,p=%d$%s$%s",
		p.memoryKiB, p.time, p.parallelism,
		phcB64.EncodeToString(salt), phcB64.EncodeToString(key))
}

// parseArgon2PHC strictly parses a PHC Argon2id string. Anything malformed
// or outside the sanity caps returns ok=false (verify fails closed).
func parseArgon2PHC(stored string) (p argon2Params, salt, key []byte, ok bool) {
	parts := strings.Split(stored, "$")
	// ["", "argon2id", "v=19", "m=..,t=..,p=..", salt, hash]
	if len(parts) != 6 || parts[0] != "" || parts[1] != "argon2id" || parts[2] != "v=19" {
		return p, nil, nil, false
	}
	var m, t, par uint64
	seen := map[string]bool{}
	for _, kv := range strings.Split(parts[3], ",") {
		k, v, found := strings.Cut(kv, "=")
		if !found || seen[k] {
			return p, nil, nil, false
		}
		seen[k] = true
		n, err := strconv.ParseUint(v, 10, 64)
		if err != nil {
			return p, nil, nil, false
		}
		switch k {
		case "m":
			m = n
		case "t":
			t = n
		case "p":
			par = n
		default:
			return p, nil, nil, false
		}
	}
	if !seen["m"] || !seen["t"] || !seen["p"] ||
		m < 8 || m > argon2MaxMemoryKiB ||
		t < 1 || t > argon2MaxTime ||
		par < 1 || par > argon2MaxParallelism {
		return p, nil, nil, false
	}
	salt, err := phcB64.DecodeString(parts[4])
	if err != nil || len(salt) < 8 || len(salt) > 64 {
		return p, nil, nil, false
	}
	key, err = phcB64.DecodeString(parts[5])
	if err != nil || len(key) < 16 || len(key) > 64 {
		return p, nil, nil, false
	}
	p = argon2Params{memoryKiB: uint32(m), time: uint32(t), parallelism: uint8(par), keyLen: uint32(len(key))}
	return p, salt, key, true
}

func isArgon2Hash(stored string) bool {
	return strings.HasPrefix(stored, "$argon2id$")
}

func verifyArgon2(password, stored string) bool {
	p, salt, key, ok := parseArgon2PHC(stored)
	if !ok {
		return false
	}
	calc := argon2Derive([]byte(password), salt, p)
	return subtle.ConstantTimeCompare(calc, key) == 1
}

// hashPasswordArgon2 creates a new Argon2id PHC hash at current parameters.
func hashPasswordArgon2(password string) (string, error) {
	p, err := currentArgon2Params()
	if err != nil {
		return "", err
	}
	salt := make([]byte, argon2SaltLen)
	if _, err := rand.Read(salt); err != nil {
		return "", err
	}
	key := argon2Derive([]byte(password), salt, p)
	return encodeArgon2PHC(p, salt, key), nil
}

// dummyPasswordHash is a well-formed Argon2id PHC string at CURRENT
// parameters with zero salt/key, used only for constant-time padding on the
// user-not-found / rate-limited paths: verifying against it pays the same
// derivation cost as a real current hash and never matches.
func dummyPasswordHash() string {
	p, err := currentArgon2Params()
	if err != nil {
		p = argon2Params{memoryKiB: argon2DefaultMemoryKiB, time: argon2DefaultTime, parallelism: argon2DefaultParallelism, keyLen: argon2KeyLen}
	}
	return encodeArgon2PHC(p, make([]byte, argon2SaltLen), make([]byte, argon2KeyLen))
}
