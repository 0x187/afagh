// ═══ Password hashing — scrypt port from afagh-next/src/lib/auth.ts ═══
//
// Storage format (phase zero): «salt:hash» hex — 16-byte random salt, keyLen 32,
// r=8, p=1 — parameters compatible with Node crypto.scrypt. Constant-time comparison and
// a dummy "000…:000…" hash for constant-time padding on the "user not found" path.
package authn

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"math"
	"os"
	"strconv"
	"strings"
	"sync"
)

// scryptParams holds the current parameters — resolved once from ENV with sync.OnceValue.
var scryptParams = sync.OnceValues(func() (n int, err error) {
	return resolveScryptN(os.Getenv("AFAGH_SCRYPT_N"), ConfigFromEnv().Production)
})

// scryptNFloor is the allowed N floor — below it means a weaker hash = faster cracking.
const scryptNFloor = 131072
const scryptNMax = 1 << 20
const legacyScryptN = 16384

// resolveScryptN is a port of the SCRYPT_N_RAW logic in auth.ts:
//   - an invalid value (non-numeric/non-integer/below floor) in production ⇒ fail-closed error
//     ("the system does not start") — in TS this error is thrown at module load and
//     the service does not come up; in Go, where a package cannot kill the process, the error
//     is returned on the first hash/verify use and auth paths stay closed.
//   - the same invalid value in non-production ⇒ warning and fallback to the floor 16384.
func resolveScryptN(raw string, production bool) (int, error) {
	if strings.TrimSpace(raw) == "" {
		return scryptNFloor, nil
	}
	f, err := strconv.ParseFloat(strings.TrimSpace(raw), 64)
	if err != nil || f != math.Trunc(f) || f < scryptNFloor || f > scryptNMax {
		if production {
			return 0, errors.New("[auth] AFAGH_SCRYPT_N زیر کف مجاز 16384 در production است — سامانه بالا نمی‌آید (fail-closed).")
		}
		loggerFor().Error("scrypt_n_invalid", map[string]any{"raw": raw})
		return scryptNFloor, nil
	}
	return int(f), nil
}

// scryptKey derives with the shared parameters — salt is consumed as a "hex string"
// (not decoded bytes) to be equivalent to Node scryptSync.
//
// Derivation goes through scryptDerive (scrypt_fast.go): identical output to
// x/crypto/scrypt and Node, with bounded
// concurrency so concurrent logins cannot thrash the heap.
func scryptKey(password, saltHex string) ([]byte, error) {
	n, err := scryptParams()
	if err != nil {
		return nil, err
	}
	return scryptDerive([]byte(password), []byte(saltHex), n, 8, 1, scryptKeyLen)
}

func scryptKeyParams(password, saltHex string, n, r, p int) ([]byte, error) {
	return scryptDerive([]byte(password), []byte(saltHex), n, r, p, scryptKeyLen)
}

// scryptKeyLen is the output key length — 32 bytes (64 hex characters).
const scryptKeyLen = 32

// DUMMY_PASSWORD_HASH is a dummy hash with a valid format (32 zeros : 64 zeros) — only for
// constant-time padding on the "user not found" path; we never build a real hash with it.
const DUMMY_PASSWORD_HASH = "v2:131072:8:1:00000000000000000000000000000000:0000000000000000000000000000000000000000000000000000000000000000"

// VerifyPassword is a line-by-line port of verifyPassword:
//   - bad format (missing salt/hash) ⇒ false without error
//   - invalid hex hash ⇒ false without error (equivalent to Node's half-open Buffer whose length
//     does not match the 32-byte derivation)
//   - length comparison + timing-safe
func VerifyPassword(password, stored string) (bool, error) {
	if strings.HasPrefix(stored, "v2:") {
		parts := strings.Split(stored, ":")
		if len(parts) != 6 {
			return false, nil
		}
		n, err1 := strconv.Atoi(parts[1])
		r, err2 := strconv.Atoi(parts[2])
		pp, err3 := strconv.Atoi(parts[3])
		if err1 != nil || err2 != nil || err3 != nil || n <= 1 || n&(n-1) != 0 || n > scryptNMax || r < 1 || r > 32 || pp < 1 || pp > 16 {
			return false, nil
		}
		known, err := hex.DecodeString(parts[5])
		if err != nil || len(parts[4]) != 32 {
			return false, nil
		}
		calc, err := scryptKeyParams(password, parts[4], n, r, pp)
		if err != nil {
			return false, err
		}
		return len(calc) == len(known) && subtle.ConstantTimeCompare(calc, known) == 1, nil
	}
	salt, hash, ok := strings.Cut(stored, ":")
	if !ok || salt == "" || hash == "" {
		return false, nil
	}
	known, err := hex.DecodeString(hash)
	if err != nil {
		return false, nil
	}
	calc, err := scryptKeyParams(password, salt, legacyScryptN, 8, 1)
	if err != nil {
		return false, err
	}
	if len(calc) == len(known) && subtle.ConstantTimeCompare(calc, known) == 1 {
		return true, nil
	}
	// second try with current N (hashes made with a raised AFAGH_SCRYPT_N)
	calc2, err := scryptKey(password, salt)
	if err != nil {
		return false, err
	}
	return len(calc2) == len(known) && subtle.ConstantTimeCompare(calc2, known) == 1, nil
}

// PasswordHashNeedsRehash mirrors passwordHashNeedsRehash.
func PasswordHashNeedsRehash(stored string) bool {
	if !strings.HasPrefix(stored, "v2:") {
		return strings.Contains(stored, ":")
	}
	parts := strings.Split(stored, ":")
	if len(parts) != 6 {
		return false
	}
	n, err := strconv.Atoi(parts[1])
	if err != nil {
		return false
	}
	cur, err := scryptParams()
	if err != nil {
		return false
	}
	return n < cur || parts[2] != "8" || parts[3] != "1"
}

// VerifyPasswordIgnoreErr is for constant-time padding paths that in TS are called with
// .catch(() => false) — a configuration error also counts as a failure.
func VerifyPasswordIgnoreErr(password, stored string) bool {
	ok, err := VerifyPassword(password, stored)
	return err == nil && ok
}

// HashPassword is a port of hashPassword — output is «salt:hash» hex with a 16-byte random salt.
func HashPassword(password string) (string, error) {
	salt := make([]byte, 16)
	if _, err := rand.Read(salt); err != nil {
		return "", err
	}
	saltHex := hex.EncodeToString(salt)
	buf, err := scryptKey(password, saltHex)
	if err != nil {
		return "", err
	}
	n, err := scryptParams()
	if err != nil {
		return "", err
	}
	return "v2:" + strconv.Itoa(n) + ":8:1:" + saltHex + ":" + hex.EncodeToString(buf), nil
}
