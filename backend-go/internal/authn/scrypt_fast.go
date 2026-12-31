package authn

// Bounded-concurrency scrypt derivation.
//
// Root cause of the slow Go login (benchmark 2026-12-31: p95 7.6s vs Next
// 1.1s at identical OWASP parameters N=131072,r=8,p=1): every derivation
// needs a ~128MiB ROMix buffer, Go ran derivations with unbounded
// concurrency, and the backend container was capped at 512MiB — a couple of
// concurrent logins pinned the heap at the limit (measured 512MiB/512MiB on
// staging) and GC thrashing did the rest. Next avoids this by accident:
// async scrypt runs on Node's libuv threadpool (default 4) and its container
// had 3GiB.
//
// Fix, with parameters and security level unchanged:
//   - bound concurrent derivations with a semaphore (default 4, like the
//     libuv threadpool; AFAGH_SCRYPT_CONCURRENCY, clamped 1..16), so login
//     bursts queue instead of exhausting memory;
//   - raise the backend container mem_limit to 2g and set a Go soft memory
//     limit below it (docker-compose.yml).
//
// The derivation itself stays golang.org/x/crypto/scrypt: a hand-rolled
// pooled-buffer variant measured ~2x slower than its assembly Salsa core.

import (
	"os"
	"strconv"
	"strings"
	"sync"

	"golang.org/x/crypto/scrypt"
)

var scryptSem = sync.OnceValue(func() chan struct{} {
	n := 4
	if raw := strings.TrimSpace(os.Getenv("AFAGH_SCRYPT_CONCURRENCY")); raw != "" {
		if v, err := strconv.Atoi(raw); err == nil {
			n = v
		}
	}
	if n < 1 {
		n = 1
	}
	if n > 16 {
		n = 16
	}
	return make(chan struct{}, n)
})

// scryptDerive runs one scrypt derivation under the concurrency bound.
func scryptDerive(password, salt []byte, n, r, p, keyLen int) ([]byte, error) {
	sem := scryptSem()
	sem <- struct{}{}
	defer func() { <-sem }()
	return scrypt.Key(password, salt, n, r, p, keyLen)
}
