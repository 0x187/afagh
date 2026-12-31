// Complete curriculum-version editing endpoints (parity cluster 4).
//
// RegisterCurriculumEdit is intentionally not called from the central route
// file in this change; the parent wiring is:
//
//	a.adminAPI.RegisterCurriculumEdit(g)
package httpapi

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"

	"backend-go/internal/admin"
)

var curriculumEditRoles = []string{"ADMIN", "EDU_EXPERT"}

func curriculumEditVersionID(c *gin.Context) int64 {
	id, _ := strconv.ParseInt(c.Param("id"), 10, 64)
	return id
}

func curriculumEditDecode(c *gin.Context, dst any) bool {
	body, err := io.ReadAll(c.Request.Body)
	if err != nil || len(bytes.TrimSpace(body)) == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "اطلاعات درخواست نامعتبر است."})
		return false
	}
	decoder := json.NewDecoder(bytes.NewReader(body))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(dst); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "اطلاعات درخواست نامعتبر است."})
		return false
	}
	if err := decoder.Decode(&struct{}{}); err != io.EOF {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "اطلاعات درخواست نامعتبر است."})
		return false
	}
	return true
}

// RegisterCurriculumEdit registers cluster-4 endpoints under the existing
// /admin/curriculum/versions/:id prefix.
func (a *AdminAPI) RegisterCurriculumEdit(r gin.IRouter) {
	r.GET("/admin/curriculum/versions/:id/edit", a.curriculumEditGet)
	r.POST("/admin/curriculum/versions/:id/edit/meta", a.curriculumEditMeta)
	r.DELETE("/admin/curriculum/versions/:id/edit", a.curriculumEditDelete)
	r.POST("/admin/curriculum/versions/:id/edit/courses/add", a.curriculumEditAddCourse)
	r.POST("/admin/curriculum/versions/:id/edit/courses/bulk", a.curriculumEditBulkAddCourses)
	r.POST("/admin/curriculum/versions/:id/edit/rules", a.curriculumEditRules)
	r.POST("/admin/curriculum/versions/:id/edit/rules/sync", a.curriculumEditSyncRules)
}

func (a *AdminAPI) curriculumEditGet(c *gin.Context) {
	user := a.requireRoles(c, curriculumEditRoles)
	if user == nil {
		return
	}
	res, err := a.Svc.GetCurriculumEditData(c.Request.Context(), user, a.uniCookie(c), curriculumEditVersionID(c))
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": res})
}

func (a *AdminAPI) curriculumEditMeta(c *gin.Context) {
	user := a.requireRoles(c, curriculumEditRoles)
	if user == nil {
		return
	}
	// Presence matters: absent, explicit null and a new value are distinct.
	var patch map[string]json.RawMessage
	if !curriculumEditDecode(c, &patch) {
		return
	}
	if patch == nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "اطلاعات درخواست نامعتبر است."})
		return
	}
	res, err := a.Svc.UpdateCurriculumEditMeta(c.Request.Context(), user, a.uniCookie(c), curriculumEditVersionID(c), patch)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": res})
}

func (a *AdminAPI) curriculumEditDelete(c *gin.Context) {
	user := a.requireRoles(c, curriculumEditRoles)
	if user == nil {
		return
	}
	res, err := a.Svc.DeleteCurriculumEditVersion(c.Request.Context(), user, a.uniCookie(c), curriculumEditVersionID(c))
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": res})
}

func (a *AdminAPI) curriculumEditAddCourse(c *gin.Context) {
	user := a.requireRoles(c, curriculumEditRoles)
	if user == nil {
		return
	}
	var in admin.CurriculumAddCourse
	if !curriculumEditDecode(c, &in) {
		return
	}
	res, err := a.Svc.AddCurriculumEditCourse(c.Request.Context(), user, a.uniCookie(c), curriculumEditVersionID(c), in)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": res})
}

func (a *AdminAPI) curriculumEditBulkAddCourses(c *gin.Context) {
	user := a.requireRoles(c, curriculumEditRoles)
	if user == nil {
		return
	}
	var in struct {
		Items []admin.CurriculumAddCourse `json:"items"`
	}
	if !curriculumEditDecode(c, &in) {
		return
	}
	res, err := a.Svc.BulkAddCurriculumEditCourses(c.Request.Context(), user, a.uniCookie(c), curriculumEditVersionID(c), in.Items)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": res})
}

func (a *AdminAPI) curriculumEditRules(c *gin.Context) {
	user := a.requireRoles(c, curriculumEditRoles)
	if user == nil {
		return
	}
	body, err := io.ReadAll(c.Request.Body)
	if err != nil || len(bytes.TrimSpace(body)) == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "اطلاعات درخواست نامعتبر است."})
		return
	}
	var raw map[string]json.RawMessage
	if err := json.Unmarshal(body, &raw); err != nil || raw == nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "اطلاعات درخواست نامعتبر است."})
		return
	}
	allowed := map[string]bool{
		"courseId": true, "prereq": true, "coreq": true, "minGrade": true,
		"passGradeStatusCode": true, "failGradeStatusCode": true,
	}
	for key := range raw {
		if !allowed[key] {
			c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "فیلد ناشناخته در درخواست قواعد وجود دارد."})
			return
		}
	}
	var in admin.CurriculumEditRulesInput
	decoder := json.NewDecoder(bytes.NewReader(body))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "اطلاعات درخواست نامعتبر است."})
		return
	}
	_, in.HasPrereq = raw["prereq"]
	_, in.HasCoreq = raw["coreq"]
	_, in.HasMinGrade = raw["minGrade"]
	_, in.HasPassCode = raw["passGradeStatusCode"]
	_, in.HasFailCode = raw["failGradeStatusCode"]
	res, err := a.Svc.SaveCurriculumEditRules(c.Request.Context(), user, a.uniCookie(c), curriculumEditVersionID(c), in)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": res})
}

func (a *AdminAPI) curriculumEditSyncRules(c *gin.Context) {
	user := a.requireRoles(c, curriculumEditRoles)
	if user == nil {
		return
	}
	var in struct {
		Overwrite bool `json:"overwrite"`
	}
	// An empty body means the safe default: do not overwrite manual rules.
	if c.Request.ContentLength > 0 && !curriculumEditDecode(c, &in) {
		return
	}
	res, err := a.Svc.SyncCurriculumEditRequisites(c.Request.Context(), user, a.uniCookie(c), curriculumEditVersionID(c), in.Overwrite)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": res})
}
