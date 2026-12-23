// ═══ Staff code ↔ national code mapping (cutover: DB-backed) ═══
//
// Historically this mapping lived in generated code (staffncmap_gen.go) —
// personal data in the repository. It now lives in the
// staff_national_codes table (migration 0187), populated only through the
// admin import endpoint (values are never committed).
//
// Resolution rule: the DB is authoritative for any staff code / national
// code it knows. The legacy generated map is consulted ONLY for identifiers
// absent from the DB and only while AFAGH_STAFF_NC_LEGACY_FALLBACK is on
// (default on, so login keeps working before the import). After the owner
// imports + verifies the data: set the flag to 0, then delete
// staffncmap_gen.go — that is the exact final step, intentionally not done
// here because the data migration needs the owner's real values.
package authn

import (
	"context"
	"os"
	"strings"
)

// staffNCLegacyFallbackEnabled parses AFAGH_STAFF_NC_LEGACY_FALLBACK:
// anything except 0/false/no/off (including unset) keeps the fallback.
func staffNCLegacyFallbackEnabled() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv("AFAGH_STAFF_NC_LEGACY_FALLBACK"))) {
	case "0", "false", "no", "off":
		return false
	}
	return true
}

// legacyLinkedCodes is the pre-DB expansion (generated maps only).
func legacyLinkedCodes(clean string) map[string]bool {
	linked := map[string]bool{}
	if nc, ok := staffNCMap[clean]; ok {
		for _, c := range ncToCodes[nc] {
			linked[c] = true
		}
	}
	for _, c := range ncToCodes[clean] {
		linked[c] = true
	}
	return linked
}

// linkedStaffCodes returns every staff code belonging to the same person as
// the login identifier (a staff code or a national code).
func (s *Service) linkedStaffCodes(ctx context.Context, clean string) map[string]bool {
	if s.Pool != nil {
		rows, err := s.Pool.Query(ctx, `
			select "staffCode" from staff_national_codes
			 where "nationalCode" = $1
			    or "nationalCode" in (select "nationalCode" from staff_national_codes where "staffCode" = $1)`,
			clean)
		if err == nil {
			linked := map[string]bool{}
			for rows.Next() {
				var c string
				if rows.Scan(&c) == nil && strings.TrimSpace(c) != "" {
					linked[strings.TrimSpace(c)] = true
				}
			}
			rows.Close()
			if rows.Err() == nil && len(linked) > 0 {
				return linked // DB authoritative for this identifier
			}
		}
		// Table missing (pre-migration) or identifier unknown in DB:
		// fall through to the legacy map while the fallback is enabled.
	}
	if staffNCLegacyFallbackEnabled() {
		return legacyLinkedCodes(clean)
	}
	return map[string]bool{}
}

// staffNationalCodes returns DB national codes for the given staff codes,
// plus the set of codes the DB knows (so callers can apply legacy fallback
// only to unknown codes).
func (s *Service) staffNationalCodes(ctx context.Context, codes []string) (ncs map[string]bool, known map[string]bool) {
	ncs, known = map[string]bool{}, map[string]bool{}
	if s.Pool == nil || len(codes) == 0 {
		return ncs, known
	}
	rows, err := s.Pool.Query(ctx,
		`select "staffCode", "nationalCode" from staff_national_codes where "staffCode" = any($1)`, codes)
	if err != nil {
		return ncs, known
	}
	defer rows.Close()
	for rows.Next() {
		var code, nc string
		if rows.Scan(&code, &nc) == nil {
			known[strings.TrimSpace(code)] = true
			if strings.TrimSpace(nc) != "" {
				ncs[strings.TrimSpace(nc)] = true
			}
		}
	}
	return ncs, known
}

// codesForNationalCodes returns DB staff codes for the given national
// codes, plus which national codes the DB knows at all.
func (s *Service) codesForNationalCodes(ctx context.Context, ncs []string) (codes map[string]bool, known map[string]bool) {
	codes, known = map[string]bool{}, map[string]bool{}
	if s.Pool == nil || len(ncs) == 0 {
		return codes, known
	}
	rows, err := s.Pool.Query(ctx,
		`select "staffCode", "nationalCode" from staff_national_codes where "nationalCode" = any($1)`, ncs)
	if err != nil {
		return codes, known
	}
	defer rows.Close()
	for rows.Next() {
		var c, nc string
		if rows.Scan(&c, &nc) == nil {
			known[strings.TrimSpace(nc)] = true
			if strings.TrimSpace(c) != "" {
				codes[strings.TrimSpace(c)] = true
			}
		}
	}
	return codes, known
}
