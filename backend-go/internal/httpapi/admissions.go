// ═══ Admission endpoints (assessment, bulk import, manual registration) ═══
package httpapi

import (
	"net/http"

	"github.com/gin-gonic/gin"

	"backend-go/internal/admin"
	"backend-go/internal/integrations"
)

var admissionsRoles = []string{"ADMIN", "EDU_EXPERT"}

func (a *AdminAPI) admissionsBundle(c *gin.Context) {
	user := a.requireRoles(c, admissionsRoles)
	if user == nil {
		return
	}
	// Next admissions page: ensureDefaultIntegrations() (KYC/Shaparak/… registry).
	_ = integrations.EnsureDefaults(c.Request.Context(), a.Pool, a.Svc.Store)
	uniID := a.Svc.UniversityID(c.Request.Context(), user, a.uniCookie(c))
	if uniID == nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "دانشگاه فعال نامشخص است."})
		return
	}
	data, err := a.Svc.AdmissionsList(c.Request.Context(), *uniID)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"ok": false, "error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": data})
}

func (a *AdminAPI) admissionsStage(c *gin.Context) {
	user := a.requireRoles(c, admissionsRoles)
	if user == nil {
		return
	}
	uniID := a.Svc.UniversityID(c.Request.Context(), user, a.uniCookie(c))
	if uniID == nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "دانشگاه فعال نامشخص است."})
		return
	}
	var in struct {
		RawText   string `json:"rawText"`
		EntryYear int    `json:"entryYear"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "خطا در پردازش فایل سنجش."})
		return
	}
	items, err := a.Svc.ParseAndStageSanjesh(c.Request.Context(), *uniID, in.RawText, in.EntryYear)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": gin.H{"count": len(items), "items": items}})
}

func (a *AdminAPI) admissionsImport(c *gin.Context) {
	user := a.requireRoles(c, admissionsRoles)
	if user == nil {
		return
	}
	uniID := a.Svc.UniversityID(c.Request.Context(), user, a.uniCookie(c))
	if uniID == nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "دانشگاه فعال نامشخص است."})
		return
	}
	var in struct {
		IDs []int64 `json:"ids"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "خطا در ثبت نهایی دانشجویان."})
		return
	}
	res, err := a.Svc.ImportStaged(c.Request.Context(), *uniID, in.IDs)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": res})
}

func (a *AdminAPI) admissionsMapping(c *gin.Context) {
	user := a.requireRoles(c, []string{"ADMIN"})
	if user == nil {
		return
	}
	uniID := a.Svc.UniversityID(c.Request.Context(), user, a.uniCookie(c))
	if uniID == nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "دانشگاه فعال نامشخص است."})
		return
	}
	var in struct {
		SanjeshCode     string `json:"sanjeshCode"`
		InternalMajorID int64  `json:"internalMajorId"`
		Quota           string `json:"quota"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "خطا در ذخیره نگاشت."})
		return
	}
	if err := a.Svc.SaveSanjeshMapping(c.Request.Context(), *uniID, in.SanjeshCode, in.InternalMajorID, in.Quota); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func (a *AdminAPI) admissionsFormula(c *gin.Context) {
	user := a.requireRoles(c, []string{"ADMIN"})
	if user == nil {
		return
	}
	uniID := a.Svc.UniversityID(c.Request.Context(), user, a.uniCookie(c))
	if uniID == nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "دانشگاه فعال نامشخص است."})
		return
	}
	var in struct {
		DegreeLevelID int64  `json:"degreeLevelId"`
		Formula       string `json:"formula"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "خطا در ذخیره فرمول شماره دانشجویی."})
		return
	}
	if err := a.Svc.SaveStudentIDFormula(c.Request.Context(), *uniID, in.DegreeLevelID, in.Formula); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func (a *AdminAPI) admissionsManual(c *gin.Context) {
	user := a.requireRoles(c, admissionsRoles)
	if user == nil {
		return
	}
	uniID := a.Svc.UniversityID(c.Request.Context(), user, a.uniCookie(c))
	if uniID == nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "دانشگاه فعال نامشخص است."})
		return
	}
	var in admin.ManualStudentInput
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "خطا در ثبت‌نام دستی دانشجو."})
		return
	}
	res, err := a.Svc.RegisterManualStudent(c.Request.Context(), *uniID, in)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": gin.H{"student": res}})
}

func (a *AdminAPI) admissionsIrandoc(c *gin.Context) {
	if a.requireRoles(c, admissionsRoles) == nil {
		return
	}
	var in struct {
		NationalCode        string  `json:"nationalCode"`
		TrackingCode        string  `json:"trackingCode"`
		ThesisTitle         string  `json:"thesisTitle"`
		MaxAllowedThreshold float64 `json:"maxAllowedThreshold"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "خطا در استعلام ایرانداک."})
		return
	}
	res := a.Svc.TestIrandoc(c.Request.Context(), in.NationalCode, in.TrackingCode, in.ThesisTitle, in.MaxAllowedThreshold)
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": gin.H{"result": res}})
}

// ── Cluster B: decision, numbering, final registration, formula models,
// reverts. Roles mirror upstream requireRole calls per action. ──

func (a *AdminAPI) admissionsUni(c *gin.Context, roles []string) (int64, bool) {
	user := a.requireRoles(c, roles)
	if user == nil {
		return 0, false
	}
	uniID := a.Svc.UniversityID(c.Request.Context(), user, a.uniCookie(c))
	if uniID == nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "دانشگاه فعال نامشخص است."})
		return 0, false
	}
	return *uniID, true
}

func admissionsBadRequest(c *gin.Context, err error) {
	c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": err.Error()})
}

func (a *AdminAPI) admissionsExisting(c *gin.Context) {
	uniID, ok := a.admissionsUni(c, admissionsRoles)
	if !ok {
		return
	}
	items, err := a.Svc.ListExistingForStaging(c.Request.Context(), uniID)
	if err != nil {
		admissionsBadRequest(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": gin.H{"items": items}})
}

func (a *AdminAPI) admissionsDecision(c *gin.Context) {
	uniID, ok := a.admissionsUni(c, admissionsRoles)
	if !ok {
		return
	}
	var in struct {
		StagingID int64  `json:"stagingId"`
		Decision  string `json:"decision"`
	}
	if err := c.ShouldBindJSON(&in); err != nil || in.StagingID <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "درخواست نامعتبر است."})
		return
	}
	if err := a.Svc.SetStagingDecision(c.Request.Context(), uniID, in.StagingID, in.Decision); err != nil {
		admissionsBadRequest(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func (a *AdminAPI) admissionsAssignNumbers(c *gin.Context) {
	uniID, ok := a.admissionsUni(c, admissionsRoles)
	if !ok {
		return
	}
	var in struct {
		IDs         []int64       `json:"ids"`
		EntryMethod string        `json:"entryMethod"`
		Starts      map[int64]int `json:"starts"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "خطا در صدور شماره دانشجویی."})
		return
	}
	res, err := a.Svc.AssignStudentNumbers(c.Request.Context(), uniID, in.IDs, in.EntryMethod, in.Starts)
	if err != nil {
		admissionsBadRequest(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": gin.H{
		"count": len(res.Imported), "items": res.Imported, "failures": res.Failures,
	}})
}

func (a *AdminAPI) admissionsFinalRegister(c *gin.Context) {
	uniID, ok := a.admissionsUni(c, admissionsRoles)
	if !ok {
		return
	}
	var in struct {
		IDs []int64 `json:"ids"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "خطا در ثبت قطعی."})
		return
	}
	res, err := a.Svc.FinalRegisterStudents(c.Request.Context(), uniID, in.IDs)
	if err != nil {
		admissionsBadRequest(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": gin.H{
		"count": len(res.Imported), "items": res.Imported, "failures": res.Failures,
	}})
}

func (a *AdminAPI) admissionsFormulaModelCreate(c *gin.Context) {
	uniID, ok := a.admissionsUni(c, []string{"ADMIN"})
	if !ok {
		return
	}
	var in struct {
		Title   string `json:"title"`
		Formula string `json:"formula"`
		Note    string `json:"note"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "خطا در ذخیرهٔ مدل فرمول."})
		return
	}
	id, err := a.Svc.CreateFormulaModel(c.Request.Context(), uniID, in.Title, in.Formula, in.Note)
	if err != nil {
		admissionsBadRequest(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": gin.H{"id": id}})
}

func (a *AdminAPI) admissionsFormulaModelUpdate(c *gin.Context) {
	uniID, ok := a.admissionsUni(c, []string{"ADMIN"})
	if !ok {
		return
	}
	var in struct {
		ID      int64  `json:"id"`
		Title   string `json:"title"`
		Formula string `json:"formula"`
		Note    string `json:"note"`
	}
	if err := c.ShouldBindJSON(&in); err != nil || in.ID <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "خطا در ذخیرهٔ مدل فرمول."})
		return
	}
	if err := a.Svc.UpdateFormulaModel(c.Request.Context(), uniID, in.ID, in.Title, in.Formula, in.Note); err != nil {
		admissionsBadRequest(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func (a *AdminAPI) admissionsFormulaModelDelete(c *gin.Context) {
	uniID, ok := a.admissionsUni(c, []string{"ADMIN"})
	if !ok {
		return
	}
	var in struct {
		ID int64 `json:"id"`
	}
	if err := c.ShouldBindJSON(&in); err != nil || in.ID <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "خطا در حذف مدل فرمول."})
		return
	}
	if err := a.Svc.DeleteFormulaModel(c.Request.Context(), uniID, in.ID); err != nil {
		admissionsBadRequest(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// admissionsRevertIDs is the shared shape of the bulk revert endpoints.
func (a *AdminAPI) admissionsRevertIDs(c *gin.Context, roles []string,
	fn func(uniID int64, ids []int64) (*admin.RevertResult, error)) {
	uniID, ok := a.admissionsUni(c, roles)
	if !ok {
		return
	}
	var in struct {
		IDs []int64 `json:"ids"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "درخواست نامعتبر است."})
		return
	}
	res, err := fn(uniID, in.IDs)
	if err != nil {
		admissionsBadRequest(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": res})
}

func (a *AdminAPI) admissionsRevertNumberAssigned(c *gin.Context) {
	a.admissionsRevertIDs(c, admissionsRoles, func(uniID int64, ids []int64) (*admin.RevertResult, error) {
		return a.Svc.RevertNumberAssignedToResolved(c.Request.Context(), uniID, ids)
	})
}

func (a *AdminAPI) admissionsRevertImported(c *gin.Context) {
	a.admissionsRevertIDs(c, admissionsRoles, func(uniID int64, ids []int64) (*admin.RevertResult, error) {
		return a.Svc.RevertImportedToResolved(c.Request.Context(), uniID, ids)
	})
}

func (a *AdminAPI) admissionsRevertResolved(c *gin.Context) {
	a.admissionsRevertIDs(c, admissionsRoles, func(uniID int64, ids []int64) (*admin.RevertResult, error) {
		return a.Svc.RevertResolvedToPending(c.Request.Context(), uniID, ids)
	})
}

func (a *AdminAPI) admissionsRevertStagedFile(c *gin.Context) {
	uniID, ok := a.admissionsUni(c, admissionsRoles)
	if !ok {
		return
	}
	var in struct {
		FileID int64 `json:"fileId"`
	}
	if err := c.ShouldBindJSON(&in); err != nil || in.FileID <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "درخواست نامعتبر است."})
		return
	}
	res, err := a.Svc.RevertStagedToFieldsReady(c.Request.Context(), uniID, in.FileID)
	if err != nil {
		admissionsBadRequest(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": res})
}

func (a *AdminAPI) admissionsDeleteSanjeshFile(c *gin.Context) {
	uniID, ok := a.admissionsUni(c, []string{"ADMIN"})
	if !ok {
		return
	}
	var in struct {
		FileID int64 `json:"fileId"`
	}
	if err := c.ShouldBindJSON(&in); err != nil || in.FileID <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "درخواست نامعتبر است."})
		return
	}
	res, err := a.Svc.DeleteSanjeshFile(c.Request.Context(), uniID, in.FileID)
	if err != nil {
		admissionsBadRequest(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": res})
}

func (a *AdminAPI) admissionsCancel(c *gin.Context) {
	var in struct {
		IDs  []int64 `json:"ids"`
		Mode string  `json:"mode"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "درخواست نامعتبر است."})
		return
	}
	// Upstream: purge is ADMIN-only, cancel allows EDU_EXPERT too.
	roles := admissionsRoles
	if in.Mode == "purge" {
		roles = []string{"ADMIN"}
	}
	uniID, ok := a.admissionsUni(c, roles)
	if !ok {
		return
	}
	res, err := a.Svc.CancelAdmission(c.Request.Context(), uniID, in.IDs, in.Mode)
	if err != nil {
		admissionsBadRequest(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": res})
}

func (a *AdminAPI) admissionsRevokeNumbers(c *gin.Context) {
	a.admissionsRevertIDs(c, []string{"ADMIN"}, func(uniID int64, ids []int64) (*admin.RevertResult, error) {
		return a.Svc.RevokeAssignedNumbers(c.Request.Context(), uniID, ids)
	})
}
