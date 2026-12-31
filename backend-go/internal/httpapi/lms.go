// ═══ LMS (Moodle) pull API routes — port of app/api/lms/* ═══
// Public guide at GET /api/lms; resources at GET /api/lms/:resource with
// header-token auth locked to one university (see internal/lmsapi).
package httpapi

import (
	"net/http"

	"github.com/gin-gonic/gin"

	"backend-go/internal/lmsapi"
)

// LmsAPI carries the LMS pull handlers.
type LmsAPI struct {
	Svc *lmsapi.Service
}

// Register mounts /api/lms and /api/lms/:resource.
func (a *LmsAPI) Register(r gin.IRouter) {
	r.GET("/api/lms", a.guide)
	r.GET("/api/lms/:resource", a.resource)
}

func (a *LmsAPI) guide(c *gin.Context) {
	c.JSON(http.StatusOK, gin.H{
		"ok":      true,
		"name":    "Afagh LMS pull API",
		"version": 2,
		"auth":    "header Authorization: Bearer <token> or x-lms-token: <token>",
		"tenant": gin.H{
			"model":    "هر توکن به یک دانشگاه قفل است؛ همهٔ پاسخ‌ها فقط دادهٔ همان دانشگاه را دارند.",
			"tokenMap": `MOODLE_PULL_TOKENS="token:UNI_CODE,..." یا MOODLE_PULL_TOKEN + MOODLE_PULL_UNIVERSITY`,
			"uniParam": "?uni= فقط برای سازگاری؛ ناهماهنگ با دانشگاه توکن ⇒ 403 uni_mismatch",
		},
		"resources": gin.H{
			"terms": gin.H{
				"url":  "/api/lms/terms?current=1",
				"desc": "ترم‌های همان دانشگاه: id, termCode, title, isCurrent, universityCode",
			},
			"courses": gin.H{
				"url":    "/api/lms/courses?term=14051",
				"desc":   "ارائه‌های یک ترم (term=کد ترم یا current): هر ارائه یک درس مودل است. idnumber یکتاست.",
				"fields": []string{"idnumber", "shortname", "fullname", "termCode", "courseCode", "groupNumber", "units", "teacherUsername", "teacherName", "universityCode"},
			},
			"users": gin.H{
				"url":           "/api/lms/users?role=student&term=14051&limit=500&offset=0",
				"desc":          "کاربران همان دانشگاه: role=student|staff (پیش‌فرض هر دو). با term فقط کسانی که در آن ترم درگیرند.",
				"defaultFields": []string{"username", "firstname", "lastname", "role", "active", "major", "entryYear", "department", "universityCode"},
				"optIn": gin.H{
					"withNationalCode": "1 → idnumber (کد ملی)",
					"withEmail":        "1 → email",
					"withPhone":        "1 → phone (همراه)",
				},
			},
			"enrollments": gin.H{
				"url":  "/api/lms/enrollments?term=14051",
				"desc": "ثبت‌نامی‌های همان دانشگاه: course=idnumber درس، username، role=student|editingteacher",
			},
			"schedule": gin.H{
				"url":  "/api/lms/schedule?term=14051",
				"desc": "برنامهٔ هفتگی کلاس‌ها: course، dayOfWeek (۰=شنبه..۶=جمعه)، startTime، endTime، room، building",
			},
		},
		"notes": []string{
			"username دانشجو = شمارهٔ دانشجویی؛ username استاد = کد پرسنلی.",
			"حریم خصوصی: idnumber (کد ملی)، email و phone به‌صورت پیش‌فرض برنمی‌گردند؛ فقط با withNationalCode=1 / withEmail=1 / withPhone=1.",
			"هر توکن فقط دادهٔ یک دانشگاه را می‌بیند؛ برای چند دانشگاه، چند توکن در MOODLE_PULL_TOKENS تعریف کنید.",
		},
	})
}

func lmsDeny(c *gin.Context, d *lmsapi.Deny) {
	body := gin.H{"ok": false, "error": d.Error}
	if d.Hint != "" {
		body["hint"] = d.Hint
	}
	c.JSON(d.Status, body)
}

func (a *LmsAPI) resource(c *gin.Context) {
	ctx := c.Request.Context()
	scope, deny := a.Svc.Authenticate(ctx, c.Request.Header, OpsClientIP(c))
	if deny != nil {
		lmsDeny(c, deny)
		return
	}
	q := map[string]string{}
	for k, vs := range c.Request.URL.Query() {
		if len(vs) > 0 {
			q[k] = vs[0]
		}
	}
	if d := lmsapi.UniMismatch(q["uni"], scope); d != nil {
		lmsDeny(c, d)
		return
	}
	limit, offset := lmsapi.Paging(q["limit"], q["offset"])
	ok := func(rows []map[string]any) {
		if rows == nil {
			rows = []map[string]any{}
		}
		c.JSON(http.StatusOK, gin.H{
			"ok": true, "data": rows,
			"paging": gin.H{"limit": limit, "offset": offset, "count": len(rows)},
		})
	}
	switch c.Param("resource") {
	case "terms":
		ok(a.Svc.Terms(ctx, scope, q, limit, offset))
	case "courses":
		ok(a.Svc.Courses(ctx, scope, q, limit, offset))
	case "users":
		ok(a.Svc.Users(ctx, scope, q, limit, offset))
	case "enrollments":
		rows, termRequired := a.Svc.Enrollments(ctx, scope, q, limit, offset)
		if termRequired {
			lmsDeny(c, &lmsapi.Deny{Status: 400, Error: "term_required", Hint: "?term=14051 یا ?current=1"})
			return
		}
		ok(rows)
	case "schedule":
		rows, termRequired := a.Svc.Schedule(ctx, scope, q, limit, offset)
		if termRequired {
			lmsDeny(c, &lmsapi.Deny{Status: 400, Error: "term_required", Hint: "?term=14051 یا ?current=1"})
			return
		}
		ok(rows)
	default:
		lmsDeny(c, &lmsapi.Deny{Status: 404, Error: "unknown_resource",
			Hint: "terms| courses | users | enrollments | schedule — راهنما: GET /api/lms"})
	}
}
