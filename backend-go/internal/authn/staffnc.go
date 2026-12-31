// ═══ Staff code ↔ national code same-person expansion (upstream pattern) ═══
//
// The raw mapping is NOT in the repository. Expansion comes from:
//  1. the database blind index (users."nationalCodeBlindIndex" via staff), and
//  2. an optional server-side legacy JSON file named by
//     AFAGH_STAFF_NC_MAP_PATH ({"staffCode":"nationalCode"}), generated on the
//     server and mounted read-only. Absent file ⇒ database expansion only.
package authn

import (
	"context"
	"encoding/json"
	"os"
	"regexp"
	"strings"
	"sync"

	"backend-go/internal/pii"
)

var (
	legacyOnce    sync.Once
	legacyMap     map[string]string
	legacyReverse map[string][]string
	reDigitsOnly  = regexp.MustCompile(`^\d+$`)
	reNC10        = regexp.MustCompile(`^\d{10}$`)
)

func loadLegacyStaffNC() map[string]string {
	legacyOnce.Do(func() {
		legacyMap = map[string]string{}
		legacyReverse = map[string][]string{}
		path := strings.TrimSpace(os.Getenv("AFAGH_STAFF_NC_MAP_PATH"))
		if path == "" {
			return
		}
		raw, err := os.ReadFile(path)
		if err != nil {
			loggerFor().Error("staff_nc_legacy_read_failed", map[string]any{"error": err.Error()})
			return
		}
		var obj map[string]any
		if err := json.Unmarshal(raw, &obj); err != nil {
			loggerFor().Error("staff_nc_legacy_parse_failed", map[string]any{"error": err.Error()})
			return
		}
		for code, v := range obj {
			nc, ok := v.(string)
			nc = strings.TrimSpace(nc)
			if ok && reDigitsOnly.MatchString(code) && reNC10.MatchString(nc) {
				legacyMap[code] = nc
				legacyReverse[nc] = append(legacyReverse[nc], code)
			}
		}
	})
	return legacyMap
}

func legacyNcForCode(code string) (string, bool) {
	nc, ok := loadLegacyStaffNC()[strings.TrimSpace(code)]
	return nc, ok
}

func legacyCodesForNc(nc string) []string {
	loadLegacyStaffNC()
	return legacyReverse[strings.TrimSpace(nc)]
}

func legacyLinkedCodes(clean string) map[string]bool {
	linked := map[string]bool{}
	if nc, ok := legacyNcForCode(clean); ok {
		for _, c := range legacyCodesForNc(nc) {
			linked[c] = true
		}
	}
	for _, c := range legacyCodesForNc(clean) {
		linked[c] = true
	}
	return linked
}

// linkedStaffCodes ports linkedStaffCodesAsync: legacy file + DB blind index.
func (s *Service) linkedStaffCodes(ctx context.Context, clean string) map[string]bool {
	out := legacyLinkedCodes(clean)
	if s.Pool == nil || clean == "" {
		return out
	}
	blinds := map[string]bool{}
	if reNC10.MatchString(clean) {
		blinds[pii.BlindOrEmpty(clean, "users.nationalCode")] = true
	}
	if nc, ok := legacyNcForCode(clean); ok {
		blinds[pii.BlindOrEmpty(nc, "users.nationalCode")] = true
	}
	if rows, err := s.Pool.Query(ctx, `
		select u."nationalCodeBlindIndex" from staff st
		  join users u on u.id = st."userId" where st."staffCode" = $1`, clean); err == nil {
		for rows.Next() {
			var b *string
			if rows.Scan(&b) == nil && b != nil && *b != "" {
				blinds[*b] = true
			}
		}
		rows.Close()
	}
	if len(blinds) == 0 {
		return out
	}
	list := make([]string, 0, len(blinds))
	for b := range blinds {
		list = append(list, b)
	}
	if rows, err := s.Pool.Query(ctx, `
		select st."staffCode" from staff st
		  join users u on u.id = st."userId"
		 where u."nationalCodeBlindIndex" = any($1)`, list); err == nil {
		for rows.Next() {
			var c *string
			if rows.Scan(&c) == nil && c != nil && strings.TrimSpace(*c) != "" {
				out[strings.TrimSpace(*c)] = true
			}
		}
		rows.Close()
	}
	return out
}

// staffNationalCodes returns decrypted national codes for staff codes.
func (s *Service) staffNationalCodes(ctx context.Context, codes []string) (ncs map[string]bool, known map[string]bool) {
	ncs, known = map[string]bool{}, map[string]bool{}
	if s.Pool == nil || len(codes) == 0 {
		return ncs, known
	}
	rows, err := s.Pool.Query(ctx, `
		select st."staffCode", u."nationalCodeEnc" from staff st
		  join users u on u.id = st."userId" where st."staffCode" = any($1)`, codes)
	if err != nil {
		return ncs, known
	}
	defer rows.Close()
	for rows.Next() {
		var code string
		var nc *string
		if rows.Scan(&code, pii.ScanCode(&nc)) == nil {
			known[strings.TrimSpace(code)] = true
			if nc != nil && strings.TrimSpace(*nc) != "" {
				ncs[strings.TrimSpace(*nc)] = true
			}
		}
	}
	return ncs, known
}

// codesForNationalCodes returns staff codes via blind index.
func (s *Service) codesForNationalCodes(ctx context.Context, ncs []string) (codes map[string]bool, known map[string]bool) {
	codes, known = map[string]bool{}, map[string]bool{}
	if s.Pool == nil || len(ncs) == 0 {
		return codes, known
	}
	blindToNC := map[string]string{}
	blinds := make([]string, 0, len(ncs))
	for _, nc := range ncs {
		b := pii.BlindOrEmpty(nc, "users.nationalCode")
		blindToNC[b] = nc
		blinds = append(blinds, b)
	}
	rows, err := s.Pool.Query(ctx, `
		select st."staffCode", u."nationalCodeBlindIndex" from staff st
		  join users u on u.id = st."userId"
		 where u."nationalCodeBlindIndex" = any($1)`, blinds)
	if err != nil {
		return codes, known
	}
	defer rows.Close()
	for rows.Next() {
		var c, b *string
		if rows.Scan(&c, &b) == nil {
			if b != nil {
				if nc, ok := blindToNC[*b]; ok {
					known[nc] = true
				}
			}
			if c != nil && strings.TrimSpace(*c) != "" {
				codes[strings.TrimSpace(*c)] = true
			}
		}
	}
	return codes, known
}
