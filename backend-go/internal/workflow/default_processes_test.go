package workflow

import (
	"encoding/json"
	"testing"
)

// The builtin templates must stay verbatim with Next BUILTIN_PROCESSES.
func TestBuiltinProcessesShape(t *testing.T) {
	procs := BuiltinProcesses()
	wantCodes := []string{
		"ENROLLMENT_CERT", "VALID_TRANSCRIPT", "FINANCE_STATEMENT",
		"COURSE_TRANSFER", "THESIS_DEFENSE", "GRADUATION_CHECKOUT",
		"EMERGENCY_DROP",
	}
	if len(procs) != len(wantCodes) {
		t.Fatalf("got %d builtin processes, want %d", len(procs), len(wantCodes))
	}
	for i, code := range wantCodes {
		p := procs[i]
		if p.Code != code {
			t.Fatalf("process %d code=%s want %s", i, p.Code, code)
		}
		if p.Title == "" || len(p.Steps) == 0 {
			t.Fatalf("%s: title/steps missing", code)
		}
		var schema []map[string]any
		if err := json.Unmarshal([]byte(p.FormSchema), &schema); err != nil {
			t.Fatalf("%s: formSchema is not JSON: %v", code, err)
		}
		for j, st := range p.Steps {
			if st.StepOrder != j+1 || st.Title == "" || st.RoleCode == "" {
				t.Fatalf("%s step %d malformed: %+v", code, j, st)
			}
		}
	}
}

func syncedExisting() map[string]existingDef {
	out := map[string]existingDef{}
	for i, p := range BuiltinProcesses() {
		fee := float64(p.FeeAmount)
		schema := p.FormSchema
		out[p.Code] = existingDef{ID: int64(i + 1), Title: p.Title, FeeAmount: &fee, FormSchema: &schema}
	}
	return out
}

// needsSync: in-sync DB is a no-op; missing/drifted rows trigger a write.
func TestNeedsSync(t *testing.T) {
	if needsSync(syncedExisting()) {
		t.Fatal("fully synced definitions must not rewrite")
	}
	if !needsSync(map[string]existingDef{}) {
		t.Fatal("empty DB must seed")
	}
	missing := syncedExisting()
	delete(missing, "ENROLLMENT_CERT")
	if !needsSync(missing) {
		t.Fatal("missing builtin must sync")
	}
	drifted := syncedExisting()
	d := drifted["COURSE_TRANSFER"]
	fee := 1.0
	d.FeeAmount = &fee
	drifted["COURSE_TRANSFER"] = d
	if !needsSync(drifted) {
		t.Fatal("fee drift must sync (Next needWrite check)")
	}
	drifted = syncedExisting()
	d = drifted["EMERGENCY_DROP"]
	schema := "[]"
	d.FormSchema = &schema
	drifted["EMERGENCY_DROP"] = d
	if !needsSync(drifted) {
		t.Fatal("formSchema drift must sync")
	}
	// Extra admin-defined processes do not force a rewrite.
	extra := syncedExisting()
	extra["CUSTOM"] = existingDef{ID: 99, Title: "سفارشی"}
	if needsSync(extra) {
		t.Fatal("custom processes must not trigger sync")
	}
}
