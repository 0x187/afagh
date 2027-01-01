package httpapi

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
)

func demoRouter(t *testing.T) *gin.Engine {
	t.Helper()
	gin.SetMode(gin.TestMode)
	r := gin.New()
	(&OpsParityAPI{}).RegisterOpsParity(r)
	return r
}

func demoGET(t *testing.T, r *gin.Engine, path string) (int, map[string]any) {
	t.Helper()
	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, path, nil))
	var body map[string]any
	if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil {
		t.Fatalf("%s: bad json %v: %s", path, err, w.Body.String())
	}
	return w.Code, body
}

func TestDemoPagesGateFailClosed(t *testing.T) {
	r := demoRouter(t)
	// Off by default, in production, and under the build-time lock:
	// every demo surface is an indistinguishable 404.
	for _, env := range []map[string]string{
		{},
		{"AFAGH_DEMO_MODE": "1", "NODE_ENV": "production"},
		{"AFAGH_DEMO_MODE": "1", "AFAGH_DEMO_LOCK": "1"},
		{"AFAGH_DEMO_MODE": "1", "NEXT_PUBLIC_AFAGH_DEMO_LOCK": "1"},
	} {
		t.Setenv("AFAGH_DEMO_MODE", env["AFAGH_DEMO_MODE"])
		t.Setenv("NODE_ENV", env["NODE_ENV"])
		t.Setenv("AFAGH_DEMO_LOCK", env["AFAGH_DEMO_LOCK"])
		t.Setenv("NEXT_PUBLIC_AFAGH_DEMO_LOCK", env["NEXT_PUBLIC_AFAGH_DEMO_LOCK"])
		for _, path := range []string{"/ops/demo", "/ops/demo/pages/student/dashboard",
			"/ops/demo/pages/professor/grades"} {
			if code, _ := demoGET(t, r, path); code != http.StatusNotFound {
				t.Fatalf("env %v %s: got %d, want 404", env, path, code)
			}
		}
	}
}

func TestDemoPagesAllUpstreamPages(t *testing.T) {
	t.Setenv("AFAGH_DEMO_MODE", "1")
	t.Setenv("NODE_ENV", "development")
	t.Setenv("AFAGH_DEMO_LOCK", "")
	t.Setenv("NEXT_PUBLIC_AFAGH_DEMO_LOCK", "")
	r := demoRouter(t)

	code, body := demoGET(t, r, "/ops/demo")
	if code != http.StatusOK {
		t.Fatalf("/ops/demo: %d", code)
	}
	pages, _ := body["data"].(map[string]any)["pages"].([]any)
	if len(pages) != len(demoPageIndex()) || len(pages) != 14 {
		t.Fatalf("page index: %v", pages)
	}

	for _, p := range demoPageIndex() {
		code, body := demoGET(t, r, "/ops/demo/pages/"+p)
		if code != http.StatusOK {
			t.Fatalf("%s: %d", p, code)
		}
		data := body["data"].(map[string]any)
		if data["demo"] != true || data["notice"] != demoNotice {
			t.Fatalf("%s: missing demo flag/notice: %v", p, data)
		}
		if _, ok := data["data"].(map[string]any); !ok {
			t.Fatalf("%s: data not an object", p)
		}
		if s, ok := data["summary"].([]any); !ok || len(s) == 0 {
			t.Fatalf("%s: empty summary", p)
		}
		raw, _ := json.Marshal(body)
		// No full synthetic national code / bank account ever leaves.
		for _, secret := range []string{"1010101010", "0011111111", "010123456789"} {
			if strings.Contains(string(raw), secret) {
				t.Fatalf("%s leaks full identifier %s", p, secret)
			}
		}
	}

	if code, _ := demoGET(t, r, "/ops/demo/pages/student/nope"); code != http.StatusNotFound {
		t.Fatalf("unknown page: %d", code)
	}
	if code, _ := demoGET(t, r, "/ops/demo/pages/admin/dashboard"); code != http.StatusNotFound {
		t.Fatalf("unknown role: %d", code)
	}
}

func TestDemoPagesUpstreamValues(t *testing.T) {
	// Spot-check transcribed upstream constants per page.
	checks := map[string][]string{
		"student/dashboard":         {"۱۸.۴۰", "31412001", "AFAGH-ROOM-MATH101"},
		"student/chart":             {"1112201", "ساختمان داده", "۱۴۰ واحد"},
		"student/exam-card":         {"سالن امتحانات مرکزی", "1112103"},
		"student/finance":           {"حساب شما تسویه است"},
		"student/transcript":        {"آیین‌نامه آموزشی دوره کارشناسی مصوب ۱۴۰۳"},
		"student/virtual-classes":   {"AFAGH-ROOM-DATA201"},
		"professor/dashboard":       {"CON-1405-CE-082", "CE-302"},
		"professor/schedule":        {"CE-410", "مجتمع آزمایشگاه‌های مرکزی"},
		"professor/attendance":      {"APPROVED_MAKEUP", "۱۴۰۵/۰۹/۰۸"},
		"professor/grades":          {"401123403", "TEMPORARY", "DRAFT"},
		"professor/availability":    {"REQ-AVL-140501"},
		"professor/contract":        {"AF-CON-1405", "DIGITAL-SIG-UNIV-1405"},
		"professor/virtual-classes": {"afagh-demo-ce302-1405"},
	}
	for p, wants := range checks {
		parts := strings.SplitN(p, "/", 2)
		payload, ok := opsDemoPagePayload(parts[0], parts[1], "")
		if !ok {
			t.Fatalf("%s not found", p)
		}
		raw, _ := json.Marshal(payload)
		for _, want := range wants {
			if !strings.Contains(string(raw), want) {
				t.Errorf("%s missing %q", p, want)
			}
		}
	}

	// Attendance session counts mirror upstream seeds (8/3/4).
	payload, _ := opsDemoPagePayload("professor", "attendance", "")
	offerings := payload["data"].(demoObj)["offerings"].([]demoObj)
	wantSessions := []int{8, 3, 4}
	for i, o := range offerings {
		if got := len(o["sessions"].([]demoObj)); got != wantSessions[i] {
			t.Errorf("offering %v sessions=%d want %d", o["code"], got, wantSessions[i])
		}
	}
	// Contract arithmetic mirrors upstream.
	payload, _ = opsDemoPagePayload("professor", "contract", "")
	contract := payload["data"].(demoObj)["contract"].(demoObj)
	if contract["grossAmount"] != 190400000 || contract["netAmount"] != 158032000 ||
		contract["totalTermHours"] != 224 || contract["totalUnits"] != 14 {
		t.Errorf("contract totals: %v", contract)
	}
}

func TestDemoPagesTermFilterMirrorsUpstream(t *testing.T) {
	// Student: foreign term ⇒ notice only, no data invented for it.
	payload, ok := opsDemoPagePayload("student", "dashboard", "نیمسال دوم ۱۴۰۵")
	if !ok {
		t.Fatal("dashboard not found")
	}
	notice, _ := payload["termFilterNotice"].(string)
	if !strings.Contains(notice, demoStudentTermTitle) ||
		!strings.Contains(notice, "نیمسال دوم ۱۴۰۵") {
		t.Fatalf("student notice: %q", notice)
	}
	if len(payload["data"].(demoObj)) != 0 || len(payload["tables"].([]demoObj)) != 0 {
		t.Fatal("student foreign term must not carry demo data")
	}

	// Professor: foreign term ⇒ notice alongside fixed demo-term data.
	payload, _ = opsDemoPagePayload("professor", "grades", "نیمسال دوم ۱۴۰۵")
	notice, _ = payload["termFilterNotice"].(string)
	if !strings.Contains(notice, demoProfessorTermTitle) {
		t.Fatalf("professor notice: %q", notice)
	}
	if len(payload["data"].(demoObj)) == 0 {
		t.Fatal("professor foreign term keeps demo-term data upstream")
	}

	// The demo term itself (title or code) is not a foreign filter.
	for _, term := range []string{"", demoTermCode, demoStudentTermTitle} {
		payload, _ = opsDemoPagePayload("student", "chart", term)
		if _, has := payload["termFilterNotice"]; has {
			t.Fatalf("term %q wrongly flagged foreign", term)
		}
		if len(payload["data"].(demoObj)) == 0 {
			t.Fatalf("term %q lost data", term)
		}
	}

	// Transcript: upstream has no demo term notice — none invented.
	payload, _ = opsDemoPagePayload("student", "transcript", "نیمسال دوم ۱۴۰۵")
	if _, has := payload["termFilterNotice"]; has {
		t.Fatal("transcript must not invent a term notice")
	}
}
