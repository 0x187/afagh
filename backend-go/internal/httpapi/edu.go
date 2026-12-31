// ═══ Wave E endpoints: thesis quotas/requests/research areas, curriculum
// planning/coverage, course modes, document templates, evaluation staff,
// remaining admin/student/professor pages ═══
package httpapi

import (
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"

	"backend-go/internal/admin"
	"backend-go/internal/archive"
	"backend-go/internal/edu"
	"backend-go/internal/scope"
	"backend-go/internal/session"
)

// EduAPI is the Wave E handlers.
type EduAPI struct {
	Svc     *edu.Service
	Store   *session.Store
	Admin   *admin.Service
	Archive *archive.Store
}

func (a *EduAPI) Register(r gin.IRouter) {
	// ── Wave E: thesis quotas/supervision (0148) ──
	r.GET("/admin/thesis-quotas", a.eduThesisBoard)
	r.POST("/admin/thesis-quotas/propose", a.eduThesisPropose)
	r.POST("/admin/thesis-quotas/review", a.eduThesisReview)
	r.POST("/admin/thesis-quotas/adjust", a.eduThesisAdjust)
	r.POST("/admin/thesis-quotas/confirm", a.eduThesisConfirm)
	r.GET("/admin/thesis-quotas/cohort-students", a.eduThesisCohortStudents)
	r.GET("/admin/thesis-quotas/team", a.eduThesisTeam)
	r.POST("/admin/thesis-quotas/team", a.eduThesisTeamSave)
	r.GET("/student/thesis-supervisor", a.eduStudentThesisSupervisor)
	r.POST("/student/thesis-supervisor/submit", a.eduStudentThesisSubmit)
	r.POST("/student/thesis-supervisor/revise", a.eduStudentThesisRevise)
	r.POST("/student/thesis-supervisor/cancel", a.eduStudentThesisCancel)
	r.POST("/student/thesis-supervisor/attachment-category", a.eduStudentThesisAttachmentCategory)
	r.POST("/student/thesis-supervisor/attachment-upload", a.eduStudentThesisAttachmentUpload)
	r.GET("/professor/thesis", a.eduProfessorThesis)
	r.POST("/professor/thesis/defense-decision", a.eduProfessorThesisDefenseDecision)
	r.GET("/professor/thesis-requests", a.eduProfessorThesisRequests)
	r.POST("/professor/thesis-requests/decide", a.eduProfessorThesisDecide)
	r.POST("/professor/thesis-requests/return", a.eduProfessorThesisReturn)
	r.POST("/professor/thesis-requests/edit-title", a.eduProfessorThesisEditTitle)
	r.GET("/professor/thesis-research-areas", a.eduProfessorResearchAreas)
	r.POST("/professor/thesis-research-areas", a.eduProfessorResearchAreaCreate)
	r.POST("/professor/thesis-research-areas/update", a.eduProfessorResearchAreaUpdate)
	r.POST("/professor/thesis-research-areas/deactivate", a.eduProfessorResearchAreaDeactivate)

	// ── Wave E: curriculum planning mode/coverage + course modes ──
	r.GET("/admin/curriculum/coverage", a.eduCurriculumCoverage)
	r.GET("/admin/curriculum/planning-mode", a.eduCurriculumPlanningModeGet)
	r.POST("/admin/curriculum/planning-mode", a.eduCurriculumPlanningModeSet)
	r.GET("/admin/course-modes", a.eduCourseModes)
	r.POST("/admin/course-modes", a.eduCourseModeSave)
	r.POST("/admin/course-modes/delete", a.eduCourseModeDelete)

	// ── Wave E: document templates + docx print (0151) ──
	r.GET("/admin/documents/templates", a.eduDocTemplates)
	r.POST("/admin/documents/templates/save", a.eduDocTemplateSave)
	r.POST("/admin/documents/templates/reset", a.eduDocTemplateReset)
	r.POST("/admin/documents/templates/toggle", a.eduDocTemplateToggle)
	r.GET("/admin/documents/doc-template", a.eduDocTemplateDocxGet)
	r.POST("/admin/documents/doc-template", a.eduDocTemplateDocxUpload)
	r.GET("/admin/documents/print/:kind", a.eduDocPrint)
	r.GET("/admin/documents/print/:kind/docx", a.eduDocPrintDocx)

	// ── Wave E: evaluation sources/staff (0177) + term rates/profiles ──
	r.GET("/admin/evaluation-staff", a.eduEvaluationStaff)
	r.POST("/admin/evaluation-staff/submit", a.eduEvaluationStaffSubmit)
	r.GET("/admin/payroll/term-rates", a.eduTermRates)
	r.POST("/admin/payroll/term-rates", a.eduTermRateSave)
	r.POST("/admin/payroll/term-rates/delete", a.eduTermRateDelete)
	r.GET("/admin/payroll/term-profiles", a.eduTermProfiles)
	r.POST("/admin/payroll/term-profiles", a.eduTermProfileSave)
	r.POST("/admin/payroll/term-profiles/delete", a.eduTermProfileDelete)

	// ── Wave E: remaining admin pages (ministry status, audit, degree print) ──
	r.GET("/admin/ministry-status", a.eduMinistryStatus)
	r.GET("/admin/audit", a.eduAudit)
	r.GET("/admin/graduation/degree-print/:id", a.eduDegreePrint)
	r.GET("/admin/graduation/degree-print/:id/docx", a.eduDegreePrintDocx)

	// ── Wave E: student access rules + rank ──
	r.GET("/student/access", a.eduStudentAccess)
	r.GET("/student/rank", a.eduStudentRank)

	// ── Wave E: student print forms ──
	r.GET("/admin/students/print-forms", a.eduStudentPrintForm)

	// ── Wave E: enrollment KPI report ──
	r.GET("/admin/reports/enrollment-kpi", a.eduEnrollmentKPI)

	// ── Wave E: exam day board ──
	r.GET("/admin/exam-day", a.eduExamDay)
	r.POST("/admin/exam-day/remove-absentees", a.eduExamDayRemoveAbsentees)

	// ── Wave E: enrollment integrity ──
	r.GET("/admin/enrollment-integrity", a.eduEnrollmentIntegrity)
	r.POST("/admin/enrollment-integrity/preview-duplicates", a.eduIntegrityPreviewDuplicates)
	r.POST("/admin/enrollment-integrity/apply-duplicates", a.eduIntegrityApplyDuplicates)
	r.POST("/admin/enrollment-integrity/fix-drift", a.eduIntegrityFixDrift)
	r.POST("/admin/enrollment-integrity/fix-term", a.eduIntegrityFixTerm)

	// ── Wave E: attendance list ──
	r.GET("/admin/attendance-list", a.eduAttendanceList)

	// ── Wave E: advanced search ──
	r.GET("/admin/search", a.eduAdvancedSearch)
	r.POST("/admin/search/national-id", a.eduAdvancedSearchNationalID)

	// ── Term-plan templates (0146) ──
	r.GET("/admin/curriculum/term-plan/candidates", a.eduTermPlanCandidates)
	r.GET("/admin/curriculum/term-plan/proposal", a.eduTermPlanProposal)
	r.POST("/admin/curriculum/term-plan/templates", a.eduTermPlanTemplateSave)
	r.GET("/admin/curriculum/term-plan/templates", a.eduTermPlanTemplates)
	r.GET("/admin/curriculum/term-plan/equivalence-gaps", a.eduTermPlanEquivalenceGaps)
	r.POST("/admin/curriculum/term-plan/offerings", a.eduTermPlanOfferingCreate)
	r.POST("/admin/curriculum/term-plan/offerings/update", a.eduTermPlanOfferingUpdate)
	r.GET("/admin/curriculum/term-plan/board", a.eduTermPlanBoard)

	// ── Wave E: student-card designs ──
	r.GET("/admin/student-cards/design", a.eduCardDesignPage)
	r.POST("/admin/student-cards/design/save", a.eduCardDesignSave)
	r.POST("/admin/student-cards/design/delete", a.eduCardDesignDelete)
	r.POST("/admin/student-cards/design/default", a.eduCardDesignDefault)
	r.POST("/admin/student-cards/design/upload", a.eduCardDesignUpload)
	r.GET("/card-design/asset", a.eduCardDesignAsset)
}

func (a *EduAPI) requireRoles(c *gin.Context, roles []string) *session.User {
	token := session.ReadToken(parseCookies(c.Request))
	if token == "" {
		c.JSON(http.StatusUnauthorized, gin.H{"ok": false, "error": "ابتدا وارد شوید."})
		return nil
	}
	user, _ := a.Store.Get(c.Request.Context(), token, false)
	if user == nil {
		c.JSON(http.StatusUnauthorized, gin.H{"ok": false, "error": "ابتدا وارد شوید."})
		return nil
	}
	for _, r := range user.Roles {
		for _, want := range roles {
			if r == want {
				return user
			}
		}
	}
	c.JSON(http.StatusForbidden, gin.H{"ok": false, "error": "دسترسی غیرمجاز"})
	return nil
}

func (a *EduAPI) uniCookie(c *gin.Context) string {
	if v, err := c.Cookie(scope.UniversityCookie); err == nil {
		return v
	}
	return ""
}

func (a *EduAPI) termCookie(c *gin.Context) string {
	if v, err := c.Cookie(scope.TermCookie); err == nil {
		return v
	}
	return ""
}

func (a *EduAPI) fail(c *gin.Context, err error) {
	c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": err.Error()})
}

func eduBadRequest(c *gin.Context) {
	c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "درخواست نامعتبر است."})
}

var eduThesisAdminRoles = []string{"ADMIN", "DEP_HEAD", "VICE_EDU", "EDU_EXPERT"}

func (a *EduAPI) eduThesisBoard(c *gin.Context) {
	user := a.requireRoles(c, eduThesisAdminRoles)
	if user == nil {
		return
	}
	year, _ := strconv.Atoi(c.Query("academicYear"))
	board, err := a.Svc.ThesisBoardData(c.Request.Context(), user, a.uniCookie(c), a.termCookie(c), year)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": board})
}

func (a *EduAPI) eduThesisPropose(c *gin.Context) {
	user := a.requireRoles(c, eduThesisAdminRoles)
	if user == nil {
		return
	}
	var in struct {
		MajorID           int64   `json:"majorId"`
		SupervisorStaffID int64   `json:"supervisorStaffId"`
		ProposedCapacity  int     `json:"proposedCapacity"`
		Note              *string `json:"note"`
		AcademicYear      int     `json:"academicYear"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		eduBadRequest(c)
		return
	}
	id, err := a.Svc.ThesisProposeQuota(c.Request.Context(), user, a.uniCookie(c), a.termCookie(c),
		in.MajorID, in.SupervisorStaffID, in.ProposedCapacity, in.AcademicYear, in.Note)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "quotaId": id})
}

func (a *EduAPI) eduThesisReview(c *gin.Context) {
	user := a.requireRoles(c, eduThesisAdminRoles)
	if user == nil {
		return
	}
	var in struct {
		QuotaID          int64   `json:"quotaId"`
		Decision         string  `json:"decision"`
		ApprovedCapacity *int    `json:"approvedCapacity"`
		Note             *string `json:"note"`
	}
	if err := c.ShouldBindJSON(&in); err != nil || (in.Decision != "APPROVE" && in.Decision != "REJECT") {
		eduBadRequest(c)
		return
	}
	if err := a.Svc.ThesisReviewQuota(c.Request.Context(), user, a.uniCookie(c), a.termCookie(c),
		in.QuotaID, in.Decision, in.ApprovedCapacity, in.Note); err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "quotaId": in.QuotaID})
}

func (a *EduAPI) eduThesisAdjust(c *gin.Context) {
	user := a.requireRoles(c, eduThesisAdminRoles)
	if user == nil {
		return
	}
	var in struct {
		QuotaID          int64  `json:"quotaId"`
		ApprovedCapacity int    `json:"approvedCapacity"`
		Note             string `json:"note"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		eduBadRequest(c)
		return
	}
	if err := a.Svc.ThesisAdjustQuota(c.Request.Context(), user, a.uniCookie(c), a.termCookie(c),
		in.QuotaID, in.ApprovedCapacity, in.Note); err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "quotaId": in.QuotaID})
}

func (a *EduAPI) eduThesisConfirm(c *gin.Context) {
	user := a.requireRoles(c, eduThesisAdminRoles)
	if user == nil {
		return
	}
	var in struct {
		RequestID int64   `json:"requestId"`
		Note      *string `json:"note"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		eduBadRequest(c)
		return
	}
	if err := a.Svc.ThesisConfirmRequest(c.Request.Context(), user, a.uniCookie(c), a.termCookie(c),
		in.RequestID, in.Note); err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func (a *EduAPI) eduThesisCohortStudents(c *gin.Context) {
	user := a.requireRoles(c, eduThesisAdminRoles)
	if user == nil {
		return
	}
	majorID, _ := strconv.ParseInt(c.Query("majorId"), 10, 64)
	entryYear, _ := strconv.Atoi(c.Query("entryYear"))
	students, err := a.Svc.ThesisCohortStudents(c.Request.Context(), user, a.uniCookie(c), a.termCookie(c), majorID, entryYear)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "students": students})
}

func (a *EduAPI) eduThesisTeam(c *gin.Context) {
	user := a.requireRoles(c, eduThesisAdminRoles)
	if user == nil {
		return
	}
	studentID, _ := strconv.ParseInt(c.Query("studentId"), 10, 64)
	data, err := a.Svc.ThesisTeamData(c.Request.Context(), user, a.uniCookie(c), studentID)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": data})
}

func (a *EduAPI) eduThesisTeamSave(c *gin.Context) {
	user := a.requireRoles(c, eduThesisAdminRoles)
	if user == nil {
		return
	}
	var in struct {
		StudentID int64          `json:"studentId"`
		Items     []edu.TeamItem `json:"items"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		eduBadRequest(c)
		return
	}
	team, err := a.Svc.ThesisTeamSave(c.Request.Context(), user, a.uniCookie(c), in.StudentID, in.Items)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "team": team})
}

// ── Student thesis-supervisor ──

func (a *EduAPI) eduStudentThesisSupervisor(c *gin.Context) {
	user := a.requireRoles(c, []string{"STUDENT"})
	if user == nil {
		return
	}
	year, _ := strconv.Atoi(c.Query("year"))
	data, err := a.Svc.StudentThesisSupervisor(c.Request.Context(), user, a.uniCookie(c), a.termCookie(c), year)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": data})
}

func (a *EduAPI) eduStudentThesisSubmit(c *gin.Context) {
	user := a.requireRoles(c, []string{"STUDENT"})
	if user == nil {
		return
	}
	var in edu.SupervisionRequestInput
	if err := c.ShouldBindJSON(&in); err != nil {
		eduBadRequest(c)
		return
	}
	out, err := a.Svc.StudentThesisSubmit(c.Request.Context(), user, a.uniCookie(c), a.termCookie(c), in)
	if err != nil {
		a.fail(c, err)
		return
	}
	resp := gin.H{"ok": true, "requestId": out["requestId"]}
	if w, ok := out["warning"]; ok {
		resp["warning"] = w
	}
	c.JSON(http.StatusOK, resp)
}

func (a *EduAPI) eduStudentThesisRevise(c *gin.Context) {
	user := a.requireRoles(c, []string{"STUDENT"})
	if user == nil {
		return
	}
	var in struct {
		RequestID int64 `json:"requestId"`
		edu.SupervisionRequestInput
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		eduBadRequest(c)
		return
	}
	if err := a.Svc.StudentThesisRevise(c.Request.Context(), user, a.uniCookie(c), a.termCookie(c),
		in.RequestID, in.SupervisionRequestInput); err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "status": "SUBMITTED"})
}

func (a *EduAPI) eduStudentThesisCancel(c *gin.Context) {
	user := a.requireRoles(c, []string{"STUDENT"})
	if user == nil {
		return
	}
	var in struct {
		RequestID int64 `json:"requestId"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		eduBadRequest(c)
		return
	}
	if err := a.Svc.StudentThesisCancel(c.Request.Context(), user, a.uniCookie(c), a.termCookie(c), in.RequestID); err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func (a *EduAPI) eduStudentThesisAttachmentCategory(c *gin.Context) {
	user := a.requireRoles(c, []string{"STUDENT"})
	if user == nil {
		return
	}
	id, err := a.Svc.StudentThesisAttachmentCategory(c.Request.Context(), user, a.uniCookie(c), a.termCookie(c))
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "categoryId": id})
}

// ── Professor thesis / thesis-requests / research areas ──

func (a *EduAPI) eduProfessorThesis(c *gin.Context) {
	user := a.requireRoles(c, []string{"PROFESSOR", "DEP_HEAD"})
	if user == nil {
		return
	}
	data, err := a.Svc.ProfessorThesisInbox(c.Request.Context(), user)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": data})
}

func (a *EduAPI) eduProfessorThesisDefenseDecision(c *gin.Context) {
	user := a.requireRoles(c, []string{"PROFESSOR", "DEP_HEAD"})
	if user == nil {
		return
	}
	var in struct {
		AuditID  int64  `json:"auditId"`
		Approved bool   `json:"approved"`
		Reason   string `json:"reason"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		eduBadRequest(c)
		return
	}
	msg, err := a.Svc.ProfessorThesisDefenseDecide(c.Request.Context(), user, in.AuditID, in.Approved, in.Reason)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "message": msg})
}

func (a *EduAPI) eduProfessorThesisRequests(c *gin.Context) {
	user := a.requireRoles(c, []string{"PROFESSOR", "DEP_HEAD", "ADMIN"})
	if user == nil {
		return
	}
	data, err := a.Svc.ProfessorThesisRequests(c.Request.Context(), user, a.uniCookie(c), a.termCookie(c))
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": data})
}

func (a *EduAPI) eduProfessorThesisDecide(c *gin.Context) {
	user := a.requireRoles(c, []string{"PROFESSOR", "DEP_HEAD", "ADMIN"})
	if user == nil {
		return
	}
	var in struct {
		RequestID int64   `json:"requestId"`
		Decision  string  `json:"decision"`
		Note      *string `json:"note"`
	}
	if err := c.ShouldBindJSON(&in); err != nil || (in.Decision != "APPROVE" && in.Decision != "REJECT") {
		eduBadRequest(c)
		return
	}
	status, err := a.Svc.ProfessorThesisDecide(c.Request.Context(), user, a.uniCookie(c), in.RequestID, in.Decision, in.Note)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "status": status})
}

func (a *EduAPI) eduProfessorThesisReturn(c *gin.Context) {
	user := a.requireRoles(c, []string{"PROFESSOR", "DEP_HEAD", "ADMIN"})
	if user == nil {
		return
	}
	var in struct {
		RequestID int64  `json:"requestId"`
		Note      string `json:"note"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		eduBadRequest(c)
		return
	}
	if err := a.Svc.ProfessorThesisReturn(c.Request.Context(), user, a.uniCookie(c), in.RequestID, in.Note); err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "status": "RETURNED"})
}

func (a *EduAPI) eduProfessorThesisEditTitle(c *gin.Context) {
	user := a.requireRoles(c, []string{"PROFESSOR", "DEP_HEAD", "ADMIN"})
	if user == nil {
		return
	}
	var in struct {
		RequestID int64  `json:"requestId"`
		TitleFa   string `json:"titleFa"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		eduBadRequest(c)
		return
	}
	if err := a.Svc.ProfessorThesisEditTitle(c.Request.Context(), user, a.uniCookie(c), in.RequestID, in.TitleFa); err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "titleFa": in.TitleFa})
}

func (a *EduAPI) eduProfessorResearchAreas(c *gin.Context) {
	user := a.requireRoles(c, []string{"PROFESSOR", "DEP_HEAD"})
	if user == nil {
		return
	}
	data, err := a.Svc.ProfessorResearchAreas(c.Request.Context(), user, a.uniCookie(c), a.termCookie(c))
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": data})
}

func (a *EduAPI) eduProfessorResearchAreaCreate(c *gin.Context) {
	user := a.requireRoles(c, []string{"PROFESSOR", "DEP_HEAD"})
	if user == nil {
		return
	}
	var in edu.ResearchAreaInput
	if err := c.ShouldBindJSON(&in); err != nil {
		eduBadRequest(c)
		return
	}
	id, err := a.Svc.ProfessorResearchAreaCreate(c.Request.Context(), user, a.uniCookie(c), in)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "id": id})
}

func (a *EduAPI) eduProfessorResearchAreaUpdate(c *gin.Context) {
	user := a.requireRoles(c, []string{"PROFESSOR", "DEP_HEAD"})
	if user == nil {
		return
	}
	var in edu.ResearchAreaInput
	if err := c.ShouldBindJSON(&in); err != nil {
		eduBadRequest(c)
		return
	}
	if err := a.Svc.ProfessorResearchAreaUpdate(c.Request.Context(), user, a.uniCookie(c), in); err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func (a *EduAPI) eduProfessorResearchAreaDeactivate(c *gin.Context) {
	user := a.requireRoles(c, []string{"PROFESSOR", "DEP_HEAD"})
	if user == nil {
		return
	}
	var in struct {
		ID int64 `json:"id"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		eduBadRequest(c)
		return
	}
	if err := a.Svc.ProfessorResearchAreaDeactivate(c.Request.Context(), user, a.uniCookie(c), in.ID); err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// eduStudentThesisAttachmentUpload mirrors the Next archive/upload route for
// a student uploading their own thesis-request attachment (the Go admin
// archive handler is admin-gated; UploadArchiveDocument itself already
// enforces "student only for self").
func (a *EduAPI) eduStudentThesisAttachmentUpload(c *gin.Context) {
	user := a.requireRoles(c, []string{"STUDENT"})
	if user == nil {
		return
	}
	file, err := c.FormFile("file")
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "فایل ارسال نشد"})
		return
	}
	if file.Size > 10*1024*1024 {
		c.JSON(http.StatusRequestEntityTooLarge, gin.H{"ok": false, "error": "حجم بیش از ۱۰MB"})
		return
	}
	categoryID, _ := strconv.ParseInt(c.PostForm("categoryId"), 10, 64)
	if categoryID <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "پارامتر ناقص"})
		return
	}
	f, err := file.Open()
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "فایل نامعتبر است"})
		return
	}
	defer f.Close()
	data, err := io.ReadAll(f)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "خواندن فایل ناموفق بود"})
		return
	}
	id, err := a.Admin.UploadArchiveDocument(c.Request.Context(), user, a.uniCookie(c), a.Archive, admin.ArchiveUploadInput{
		FileName: file.Filename, ClaimedType: file.Header.Get("Content-Type"), Data: data,
		StudentUserID: user.ID, CategoryID: categoryID,
	})
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "docId": id})
}

// ── Curriculum coverage / planning mode / course modes ──

func (a *EduAPI) eduCurriculumCoverage(c *gin.Context) {
	user := a.requireRoles(c, []string{"ADMIN", "EDU_EXPERT"})
	if user == nil {
		return
	}
	data, err := a.Svc.CurriculumCoverage(c.Request.Context(), user, a.uniCookie(c))
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": data})
}

func (a *EduAPI) eduCurriculumPlanningModeGet(c *gin.Context) {
	user := a.requireRoles(c, []string{"ADMIN", "EDU_EXPERT"})
	if user == nil {
		return
	}
	versionID, _ := strconv.ParseInt(c.Query("versionId"), 10, 64)
	data, err := a.Svc.CurriculumPlanningModeGet(c.Request.Context(), versionID)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": data})
}

func (a *EduAPI) eduCurriculumPlanningModeSet(c *gin.Context) {
	user := a.requireRoles(c, []string{"ADMIN", "EDU_EXPERT"})
	if user == nil {
		return
	}
	var in struct {
		VersionID    int64  `json:"versionId"`
		PlanningMode string `json:"planningMode"`
	}
	if err := c.ShouldBindJSON(&in); err != nil || in.VersionID <= 0 {
		eduBadRequest(c)
		return
	}
	msg, err := a.Svc.CurriculumPlanningModeSet(c.Request.Context(), in.VersionID, in.PlanningMode)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "message": msg})
}

var eduCourseModeRoles = []string{"ADMIN", "FINANCE_EXPERT", "FINANCE"}

func (a *EduAPI) eduCourseModes(c *gin.Context) {
	user := a.requireRoles(c, eduCourseModeRoles)
	if user == nil {
		return
	}
	rows, err := a.Svc.CourseModesList(c.Request.Context(), user, a.uniCookie(c))
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": gin.H{"rows": rows}})
}

func (a *EduAPI) eduCourseModeSave(c *gin.Context) {
	user := a.requireRoles(c, eduCourseModeRoles)
	if user == nil {
		return
	}
	var in edu.CourseMode
	if err := c.ShouldBindJSON(&in); err != nil {
		eduBadRequest(c)
		return
	}
	id, err := a.Svc.CourseModeSave(c.Request.Context(), user, a.uniCookie(c), in)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "id": id})
}

func (a *EduAPI) eduCourseModeDelete(c *gin.Context) {
	user := a.requireRoles(c, []string{"ADMIN"})
	if user == nil {
		return
	}
	var in struct {
		ID int64 `json:"id"`
	}
	if err := c.ShouldBindJSON(&in); err != nil || in.ID <= 0 {
		eduBadRequest(c)
		return
	}
	if err := a.Svc.CourseModeDelete(c.Request.Context(), user, a.uniCookie(c), in.ID); err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// ── Document templates + docx print (0151) ──

var eduDocTemplateRoles = []string{"ADMIN", "GRADUATEAFFAIRS"}

const eduDocxMime = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"

func eduDocxResponse(c *gin.Context, buf []byte, fileName string) {
	c.Header("Content-Disposition", fmt.Sprintf("attachment; filename*=UTF-8''%s", url.PathEscape(fileName)))
	c.Header("Cache-Control", "no-store")
	c.Data(http.StatusOK, eduDocxMime, buf)
}

func (a *EduAPI) eduDocTemplates(c *gin.Context) {
	user := a.requireRoles(c, eduDocTemplateRoles)
	if user == nil {
		return
	}
	data, err := a.Svc.DocTemplateViews(c.Request.Context(), user, a.uniCookie(c))
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": data})
}

func (a *EduAPI) eduDocTemplateSave(c *gin.Context) {
	user := a.requireRoles(c, eduDocTemplateRoles)
	if user == nil {
		return
	}
	var in edu.SaveDocTemplateInput
	if err := c.ShouldBindJSON(&in); err != nil {
		eduBadRequest(c)
		return
	}
	data, err := a.Svc.SaveDocTemplate(c.Request.Context(), user, a.uniCookie(c), in)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": data})
}

func (a *EduAPI) eduDocTemplateReset(c *gin.Context) {
	user := a.requireRoles(c, eduDocTemplateRoles)
	if user == nil {
		return
	}
	var in struct {
		Kind string `json:"kind"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		eduBadRequest(c)
		return
	}
	data, err := a.Svc.ResetDocTemplate(c.Request.Context(), user, a.uniCookie(c), in.Kind)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": data})
}

func (a *EduAPI) eduDocTemplateToggle(c *gin.Context) {
	user := a.requireRoles(c, eduDocTemplateRoles)
	if user == nil {
		return
	}
	var in struct {
		Kind     string `json:"kind"`
		IsActive bool   `json:"isActive"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		eduBadRequest(c)
		return
	}
	data, err := a.Svc.ToggleDocTemplate(c.Request.Context(), user, a.uniCookie(c), in.Kind, in.IsActive)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": data})
}

func (a *EduAPI) eduDocTemplateDocxGet(c *gin.Context) {
	user := a.requireRoles(c, eduDocTemplateRoles)
	if user == nil {
		return
	}
	kind := c.Query("kind")
	mode := "sample"
	if c.Query("mode") == "current" {
		mode = "current"
	}
	if !edu.IsDocKind(kind) {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "نوع سند نامعتبر است."})
		return
	}
	if mode == "sample" {
		buf, err := edu.BuildSampleDocx(kind)
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"ok": false, "error": "خطای نامشخص"})
			return
		}
		eduDocxResponse(c, buf, "sample-"+kind+".docx")
		return
	}
	current, err := a.Svc.LoadDocxTemplate(c.Request.Context(), user, a.uniCookie(c), kind)
	if err != nil {
		a.fail(c, err)
		return
	}
	if current == nil {
		c.JSON(http.StatusNotFound, gin.H{"ok": false, "error": "برای این نوع سند قالب وردی آپلود نشده است."})
		return
	}
	eduDocxResponse(c, current.Buffer, current.FileName)
}

func (a *EduAPI) eduDocTemplateDocxUpload(c *gin.Context) {
	user := a.requireRoles(c, eduDocTemplateRoles)
	if user == nil {
		return
	}
	kind := c.PostForm("kind")
	if !edu.IsDocKind(kind) {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "نوع سند نامعتبر است."})
		return
	}
	file, err := c.FormFile("file")
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "فایلی ارسال نشده است."})
		return
	}
	if !strings.HasSuffix(strings.ToLower(file.Filename), ".docx") {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "فقط فایل .docx پذیرفته می‌شود (فایل .doc قدیمی را در Word با «Save As» تبدیل کنید)."})
		return
	}
	const maxDocx = 5 * 1024 * 1024
	if file.Size <= 0 || file.Size > maxDocx {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "حجم فایل باید بین ۱ بایت و ۵ مگابایت باشد."})
		return
	}
	f, err := file.Open()
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "فایلی ارسال نشده است."})
		return
	}
	defer f.Close()
	buf, err := io.ReadAll(io.LimitReader(f, maxDocx+1))
	if err != nil || len(buf) > maxDocx {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "حجم فایل باید بین ۱ بایت و ۵ مگابایت باشد."})
		return
	}
	if len(buf) < 2 || buf[0] != 0x50 || buf[1] != 0x4b {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "فایل، یک بستهٔ ورد معتبر نیست."})
		return
	}
	placeholders, err := edu.ScanDocxPlaceholders(buf)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "فایل ورد باز نشد؛ احتمالاً خراب یا رمزدار است."})
		return
	}
	if len(placeholders) == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "در فایل هیچ فیلدی پیدا نشد. فیلد‌ها را {{fullName}} بنویسید یا از Insert → Field → MergeField استفاده کنید."})
		return
	}
	if err := a.Svc.SaveDocxTemplate(c.Request.Context(), user, a.uniCookie(c), kind, buf, file.Filename); err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "placeholders": placeholders, "fileName": file.Filename, "size": len(buf)})
}

func (a *EduAPI) eduDocPrint(c *gin.Context) {
	user := a.requireRoles(c, eduDocTemplateRoles)
	if user == nil {
		return
	}
	kind := c.Param("kind")
	if !edu.IsDocKind(kind) {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "نوع سند نامعتبر است."})
		return
	}
	studentID, _ := strconv.ParseInt(c.Query("studentId"), 10, 64)
	data, err := a.Svc.StudentDocPrintData(c.Request.Context(), user, a.uniCookie(c), kind, studentID, c.Query("studentCode"))
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": data})
}

func (a *EduAPI) eduDocPrintDocx(c *gin.Context) {
	user := a.requireRoles(c, eduDocTemplateRoles)
	if user == nil {
		return
	}
	kind := c.Param("kind")
	if !edu.IsDocKind(kind) {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "نوع سند نامعتبر است."})
		return
	}
	meta := edu.DocKindByCode(kind)
	if meta.DataSource != "STUDENT" {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "این نوع سند از مسیر مدرک چاپ می‌شود."})
		return
	}
	studentID, _ := strconv.ParseInt(c.Query("studentId"), 10, 64)
	if studentID <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "شناسهٔ دانشجو نامعتبر است."})
		return
	}
	docx, err := a.Svc.LoadDocxTemplate(c.Request.Context(), user, a.uniCookie(c), kind)
	if err != nil {
		a.fail(c, err)
		return
	}
	if docx == nil {
		c.JSON(http.StatusNotFound, gin.H{"ok": false, "error": "برای این نوع سند قالب وردی تعریف نشده است؛ از صفحهٔ «قالب اسناد» آپلود کنید."})
		return
	}
	useSample := c.Query("sample") == "1"
	var vars map[string]string
	var qrURL string
	if useSample {
		vars = edu.SampleDocVars(kind)
		qrURL = vars["qrUrl"]
	} else {
		built, err := a.Svc.BuildDocVarsForStudent(c.Request.Context(), user, a.uniCookie(c), kind, studentID)
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"ok": false, "error": err.Error()})
			return
		}
		vars, qrURL = built.Vars, built.QrURL
	}
	filled, err := edu.RenderDocxTemplate(docx.Buffer, vars, edu.QrPNG(qrURL))
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"ok": false, "error": err.Error()})
		return
	}
	fileName := fmt.Sprintf("%s-%d.docx", kind, studentID)
	if useSample {
		fileName = fmt.Sprintf("%s-%d-sample.docx", kind, studentID)
	}
	eduDocxResponse(c, filled, fileName)
}

// ── Evaluation sources/staff (0177) ──

var eduStaffEvalRoles = []string{"ADMIN", "VICE_EDU", "DEP_HEAD", "EDU_EXPERT"}

func (a *EduAPI) eduEvaluationStaff(c *gin.Context) {
	user := a.requireRoles(c, eduStaffEvalRoles)
	if user == nil {
		return
	}
	periodID, _ := strconv.ParseInt(c.Query("periodId"), 10, 64)
	offeringID, _ := strconv.ParseInt(c.Query("offeringId"), 10, 64)
	data, err := a.Svc.StaffEvaluationPage(c.Request.Context(), user, a.uniCookie(c), periodID, offeringID, c.Query("source"))
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": data})
}

func (a *EduAPI) eduEvaluationStaffSubmit(c *gin.Context) {
	user := a.requireRoles(c, eduStaffEvalRoles)
	if user == nil {
		return
	}
	var in struct {
		PeriodID   int64          `json:"periodId"`
		OfferingID int64          `json:"offeringId"`
		Source     string         `json:"source"`
		Payload    map[string]any `json:"payload"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "داده فرم نامعتبر است."})
		return
	}
	if in.Payload == nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "ساختار پاسخ نامعتبر است."})
		return
	}
	if err := a.Svc.SubmitStaffEvaluation(c.Request.Context(), user, a.uniCookie(c), in.PeriodID, in.OfferingID, in.Source, in.Payload); err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "message": "ارزشیابی با موفقیت ثبت شد."})
}

// ── Professor term rates/profiles (0154/0155) ──

var eduTermRateReadRoles = []string{"ADMIN", "EDU_EXPERT", "VICE_EDU", "FINANCE_EXPERT", "FINANCE"}
var eduTermRateWriteRoles = []string{"ADMIN", "EDU_EXPERT", "FINANCE_EXPERT", "FINANCE"}

func (a *EduAPI) eduTermRates(c *gin.Context) {
	user := a.requireRoles(c, eduTermRateReadRoles)
	if user == nil {
		return
	}
	data, err := a.Svc.TermRatesList(c.Request.Context(), user, a.uniCookie(c))
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": data})
}

func (a *EduAPI) eduTermRateSave(c *gin.Context) {
	user := a.requireRoles(c, eduTermRateWriteRoles)
	if user == nil {
		return
	}
	var in edu.TermRateInput
	if err := c.ShouldBindJSON(&in); err != nil {
		eduBadRequest(c)
		return
	}
	id, err := a.Svc.TermRateSave(c.Request.Context(), user, a.uniCookie(c), in)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "id": id})
}

func (a *EduAPI) eduTermRateDelete(c *gin.Context) {
	user := a.requireRoles(c, eduTermRateWriteRoles)
	if user == nil {
		return
	}
	var in struct {
		ID int64 `json:"id"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		eduBadRequest(c)
		return
	}
	if err := a.Svc.TermRateDelete(c.Request.Context(), user, a.uniCookie(c), in.ID); err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func (a *EduAPI) eduTermProfiles(c *gin.Context) {
	user := a.requireRoles(c, eduTermRateReadRoles)
	if user == nil {
		return
	}
	data, err := a.Svc.TermProfilesList(c.Request.Context(), user, a.uniCookie(c))
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": data})
}

func (a *EduAPI) eduTermProfileSave(c *gin.Context) {
	user := a.requireRoles(c, eduTermRateWriteRoles)
	if user == nil {
		return
	}
	var in edu.TermProfileInput
	if err := c.ShouldBindJSON(&in); err != nil {
		eduBadRequest(c)
		return
	}
	id, err := a.Svc.TermProfileSave(c.Request.Context(), user, a.uniCookie(c), in)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "id": id})
}

func (a *EduAPI) eduTermProfileDelete(c *gin.Context) {
	user := a.requireRoles(c, eduTermRateWriteRoles)
	if user == nil {
		return
	}
	var in struct {
		ID int64 `json:"id"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		eduBadRequest(c)
		return
	}
	if err := a.Svc.TermProfileDelete(c.Request.Context(), user, a.uniCookie(c), in.ID); err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// ── Remaining admin pages: ministry status, audit, degree print ──

func (a *EduAPI) eduMinistryStatus(c *gin.Context) {
	user := a.requireRoles(c, []string{"ADMIN"})
	if user == nil {
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": edu.MinistryAdapterStatus()})
}

func (a *EduAPI) eduAudit(c *gin.Context) {
	user := a.requireRoles(c, []string{"ADMIN"})
	if user == nil {
		return
	}
	data, err := a.Svc.AuditHistory(c.Request.Context(), edu.AuditFilters{
		Action: c.Query("action"), Actor: c.Query("actor"),
		EntityType: c.Query("entityType"), EntityID: c.Query("entityId"),
		From: c.Query("from"), To: c.Query("to"),
		Page: c.Query("page"), Limit: c.Query("limit"),
	})
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": data})
}

func (a *EduAPI) eduDegreePrint(c *gin.Context) {
	user := a.requireRoles(c, eduDocTemplateRoles)
	if user == nil {
		return
	}
	id, _ := strconv.ParseInt(c.Param("id"), 10, 64)
	data, err := a.Svc.DegreePrintData(c.Request.Context(), user, a.uniCookie(c), id)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"ok": false, "error": err.Error()})
		return
	}
	if data == nil {
		c.JSON(http.StatusNotFound, gin.H{"ok": false, "error": "مدرک یافت نشد."})
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": data})
}

func (a *EduAPI) eduDegreePrintDocx(c *gin.Context) {
	user := a.requireRoles(c, eduDocTemplateRoles)
	if user == nil {
		return
	}
	id, _ := strconv.ParseInt(c.Param("id"), 10, 64)
	buf, fileName, err := a.Svc.DegreeDocx(c.Request.Context(), user, a.uniCookie(c), id, c.Query("sample") == "1")
	if err != nil {
		status := http.StatusInternalServerError
		switch err {
		case edu.ErrDegreeIDInvalid, edu.ErrDegreeKindInvalid:
			status = http.StatusBadRequest
		case edu.ErrDegreeNotFound, edu.ErrDegreeDocxMissing:
			status = http.StatusNotFound
		}
		msg := err.Error()
		if msg == "" {
			msg = "خطای نامشخص"
		}
		c.JSON(status, gin.H{"ok": false, "error": msg})
		return
	}
	eduDocxResponse(c, buf, fileName)
}

// ── Student access + rank ──

func (a *EduAPI) eduStudentAccess(c *gin.Context) {
	user := a.requireRoles(c, []string{"STUDENT"})
	if user == nil {
		return
	}
	data, err := a.Svc.StudentAccess(c.Request.Context(), user)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": data})
}

func (a *EduAPI) eduStudentRank(c *gin.Context) {
	user := a.requireRoles(c, []string{"STUDENT"})
	if user == nil {
		return
	}
	data, err := a.Svc.StudentRank(c.Request.Context(), user)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": data})
}

// ── Student print forms ──

func (a *EduAPI) eduStudentPrintForm(c *gin.Context) {
	user := a.requireRoles(c, []string{"ADMIN", "EDU_EXPERT", "GRADUATEAFFAIRS"})
	if user == nil {
		return
	}
	studentID, _ := strconv.ParseInt(c.Query("studentId"), 10, 64)
	kind := c.Query("kind")
	if kind == "" {
		kind = "REGISTRATION"
	}
	data, err := a.Svc.GenerateStudentPrintForm(c.Request.Context(), user, a.uniCookie(c), studentID, kind, c.Query("copy"))
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": data})
}

// ── Enrollment KPI report ──

func (a *EduAPI) eduEnrollmentKPI(c *gin.Context) {
	user := a.requireRoles(c, []string{"ADMIN", "EDU_EXPERT"})
	if user == nil {
		return
	}
	term, termPresent := c.GetQuery("term")
	termPresent = termPresent && strings.TrimSpace(term) != ""
	data, err := a.Svc.EnrollmentKPI(c.Request.Context(), user, a.uniCookie(c),
		term, c.Query("faculty"), c.Query("major"), c.Query("degree"), c.Query("status"), termPresent)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": data})
}

// ── Exam day board ──

func (a *EduAPI) eduExamDay(c *gin.Context) {
	user := a.requireRoles(c, []string{"ADMIN", "EDU_EXPERT", "VICE_EDU"})
	if user == nil {
		return
	}
	data, err := a.Svc.ExamDayBoard(c.Request.Context(), user,
		c.Query("date"), c.Query("q"), c.Query("slot"), c.Query("only"), c.Query("load"))
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": data})
}

func (a *EduAPI) eduExamDayRemoveAbsentees(c *gin.Context) {
	user := a.requireRoles(c, []string{"ADMIN"})
	if user == nil {
		return
	}
	var in struct {
		ExamID     int64  `json:"examId"`
		Resolution string `json:"resolution"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		eduBadRequest(c)
		return
	}
	msg, err := a.Svc.RemoveExamAbsentees(c.Request.Context(), user, in.ExamID, in.Resolution, OpsClientIP(c))
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": gin.H{"message": msg}})
}

// ── Enrollment integrity ──

var eduIntegrityRoles = []string{"ADMIN", "EDU_EXPERT"}

func (a *EduAPI) eduEnrollmentIntegrity(c *gin.Context) {
	user := a.requireRoles(c, eduIntegrityRoles)
	if user == nil {
		return
	}
	data, err := a.Svc.EnrollmentIntegrityBoard(c.Request.Context(), user, a.uniCookie(c))
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": data})
}

func (a *EduAPI) eduIntegrityPreviewDuplicates(c *gin.Context) {
	user := a.requireRoles(c, eduIntegrityRoles)
	if user == nil {
		return
	}
	data, err := a.Svc.PreviewDuplicateCleanup(c.Request.Context(), user, a.uniCookie(c))
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": data})
}

func (a *EduAPI) eduIntegrityApplyDuplicates(c *gin.Context) {
	user := a.requireRoles(c, eduIntegrityRoles)
	if user == nil {
		return
	}
	var in struct {
		Confirm bool `json:"confirm"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		eduBadRequest(c)
		return
	}
	data, err := a.Svc.ApplyDuplicateCleanup(c.Request.Context(), user, a.uniCookie(c), in.Confirm)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": data})
}

func (a *EduAPI) eduIntegrityFixDrift(c *gin.Context) {
	user := a.requireRoles(c, eduIntegrityRoles)
	if user == nil {
		return
	}
	offerings, driftBefore, err := a.Svc.FixOfferingDrift(c.Request.Context(), user, a.uniCookie(c))
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": gin.H{
		"offerings": offerings, "driftBefore": driftBefore,
	}})
}

func (a *EduAPI) eduIntegrityFixTerm(c *gin.Context) {
	user := a.requireRoles(c, eduIntegrityRoles)
	if user == nil {
		return
	}
	var in struct {
		TermID int64 `json:"termId"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		eduBadRequest(c)
		return
	}
	updated, err := a.Svc.FixTermDrift(c.Request.Context(), user, a.uniCookie(c), in.TermID)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": gin.H{
		"termId": in.TermID, "updated": updated,
	}})
}

// ── Attendance list ──

func (a *EduAPI) eduAttendanceList(c *gin.Context) {
	user := a.requireRolesOrPermission(c, []string{"ADMIN", "EDU_EXPERT", "ATTENDANCE_CONTROLLER"}, permAttendanceControl)
	if user == nil {
		return
	}
	var termRaw, cidRaw *string
	if v, ok := c.GetQuery("term"); ok {
		termRaw = &v
	}
	if v, ok := c.GetQuery("cid"); ok {
		cidRaw = &v
	}
	data, err := a.Svc.AttendanceList(c.Request.Context(), user, a.uniCookie(c),
		termRaw, cidRaw, c.Query("photos"), c.Query("sort"))
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": data})
}

// ── Advanced search ──

var eduSearchRoles = []string{
	"ADMIN", "EDU_EXPERT", "ARCHIVE_EXPERT", "MILITARY_OFFICER",
	"VICE_EDU", "DEP_HEAD", "GRADUATEAFFAIRS",
}

func (a *EduAPI) eduAdvancedSearch(c *gin.Context) {
	user := a.requireRolesOrPermission(c, eduSearchRoles, permViewDossier)
	if user == nil {
		return
	}
	nationalID, _ := c.Cookie(edu.SearchNIDCookie)
	if len([]rune(nationalID)) > 10 {
		nationalID = string([]rune(nationalID)[:10])
	}
	data, err := a.Svc.AdvancedSearch(c.Request.Context(), user, a.uniCookie(c), edu.AdvancedSearchInput{
		Entity: c.Query("entity"), Q: c.Query("q"), Name: c.Query("name"),
		Code: c.Query("code"), Faculty: c.Query("faculty"), Major: c.Query("major"),
		Degree: c.Query("degree"), Status: c.Query("status"), Term: c.Query("term"),
		Page: c.Query("page"), NationalID: nationalID,
	})
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": data})
}

func (a *EduAPI) eduAdvancedSearchNationalID(c *gin.Context) {
	user := a.requireRolesOrPermission(c, eduSearchRoles, permViewDossier)
	if user == nil {
		return
	}
	var in struct {
		NationalID string `json:"nationalId"`
		Clear      bool   `json:"clear"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		eduBadRequest(c)
		return
	}
	clean := ""
	if !in.Clear {
		clean = edu.NormalizeNationalIDInput(in.NationalID)
	}
	secure := c.Request.TLS != nil || strings.EqualFold(c.GetHeader("X-Forwarded-Proto"), "https")
	maxAge := 15 * 60
	if clean == "" {
		maxAge = 0
	}
	// The SPA calls the API under /api/v2, so the cookie path is scoped there
	// instead of the reference page path; the raw value still never enters a URL.
	c.SetSameSite(http.SameSiteLaxMode)
	c.SetCookie(edu.SearchNIDCookie, clean, maxAge, "/api/v2/admin/search", "", secure, true)
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": gin.H{
		"activeNidMasked": edu.MaskNationalCode(clean),
	}})
}

// ── Student-card designs (platform admin only) ──

// eduSessionUser authenticates without a role gate: the reference page and
// actions show/return the platform-admin message for any signed-in user who
// is not the platform admin, instead of a generic 403.
func (a *EduAPI) eduSessionUser(c *gin.Context) *session.User {
	token := session.ReadToken(parseCookies(c.Request))
	if token == "" {
		c.JSON(http.StatusUnauthorized, gin.H{"ok": false, "error": "ابتدا وارد شوید."})
		return nil
	}
	user, _ := a.Store.Get(c.Request.Context(), token, false)
	if user == nil {
		c.JSON(http.StatusUnauthorized, gin.H{"ok": false, "error": "ابتدا وارد شوید."})
		return nil
	}
	return user
}

func (a *EduAPI) eduCardDesignPage(c *gin.Context) {
	user := a.eduSessionUser(c)
	if user == nil {
		return
	}
	data := a.Svc.CardDesignPage(c.Request.Context(), user, a.uniCookie(c))
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": data})
}

func (a *EduAPI) eduCardDesignSave(c *gin.Context) {
	user := a.eduSessionUser(c)
	if user == nil {
		return
	}
	var in map[string]any
	if err := c.ShouldBindJSON(&in); err != nil {
		eduBadRequest(c)
		return
	}
	res, err := a.Svc.SaveCardDesign(c.Request.Context(), user, OpsClientIP(c), in)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": res.OK, "data": res})
}

func (a *EduAPI) eduCardDesignDelete(c *gin.Context) {
	user := a.eduSessionUser(c)
	if user == nil {
		return
	}
	var in struct {
		ID string `json:"id"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		eduBadRequest(c)
		return
	}
	res, err := a.Svc.DeleteCardDesign(c.Request.Context(), user, OpsClientIP(c), in.ID)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": res.OK, "data": res})
}

func (a *EduAPI) eduCardDesignDefault(c *gin.Context) {
	user := a.eduSessionUser(c)
	if user == nil {
		return
	}
	var in struct {
		ID string `json:"id"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		eduBadRequest(c)
		return
	}
	res, err := a.Svc.SetDefaultCardDesign(c.Request.Context(), user, OpsClientIP(c), in.ID)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": res.OK, "data": res})
}

func (a *EduAPI) eduCardDesignUpload(c *gin.Context) {
	user := a.eduSessionUser(c)
	if user == nil {
		return
	}
	fail := func(message string) {
		c.JSON(http.StatusOK, gin.H{"ok": false, "data": gin.H{"ok": false, "message": message}})
	}
	if !edu.IsPlatformAdmin(user) {
		fail("برای بارگذاری تصویر، دسترسی مدیر کل سامانه لازم است.")
		return
	}
	file, err := c.FormFile("file")
	if err != nil || file.Size == 0 {
		fail("فایلی انتخاب نشده است.")
		return
	}
	if file.Size > 5*1024*1024 {
		fail("حجم تصویر باید کمتر از ۵ مگابایت باشد.")
		return
	}
	claimed := file.Header.Get("Content-Type")
	if !strings.HasPrefix(claimed, "image/") {
		fail("فقط فایل تصویری مجاز است.")
		return
	}
	f, err := file.Open()
	if err != nil {
		fail("فایلی انتخاب نشده است.")
		return
	}
	defer f.Close()
	buf, err := io.ReadAll(io.LimitReader(f, 5*1024*1024+1))
	if err != nil || len(buf) > 5*1024*1024 {
		fail("حجم تصویر باید کمتر از ۵ مگابایت باشد.")
		return
	}
	mime, ext, msg := edu.CheckCardAssetUpload(file.Filename, claimed, buf)
	if msg != "" {
		fail(msg)
		return
	}
	if !strings.HasPrefix(mime, "image/") {
		fail("فقط فایل تصویری مجاز است.")
		return
	}
	key := edu.CardAssetKeyFor(c.PostForm("kind"), ext)
	if a.Archive == nil {
		fail("فضای ذخیره‌سازی تصاویر در دسترس نیست؛ با مدیر زیرساخت تماس بگیرید.")
		return
	}
	if err := a.Archive.Put(c.Request.Context(), key, mime, buf); err != nil {
		if strings.Contains(err.Error(), "پیکربندی نشده") || strings.Contains(strings.ToLower(err.Error()), "bucket") {
			fail("فضای ذخیره‌سازی تصاویر در دسترس نیست؛ با مدیر زیرساخت تماس بگیرید.")
		} else {
			fail("بارگذاری تصویر ناموفق بود؛ دوباره تلاش کنید.")
		}
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": gin.H{
		"ok": true, "message": "تصویر بارگذاری شد.", "url": edu.CardAssetURL(key),
	}})
}

// eduCardDesignAsset serves design images. Only card-design/ keys are
// accepted (ParseCardAssetKey), so student documents can never leak here.
// Public like the reference route; the unique key URL is cached for a year.
func (a *EduAPI) eduCardDesignAsset(c *gin.Context) {
	key, ok := edu.ParseCardAssetKey(c.Query("k"))
	if !ok || a.Archive == nil {
		c.String(http.StatusNotFound, "not found")
		return
	}
	data, _, err := a.Archive.Get(c.Request.Context(), key)
	if err != nil {
		c.String(http.StatusNotFound, "not found")
		return
	}
	c.Header("Cache-Control", "public, max-age=31536000, immutable")
	c.Header("X-Content-Type-Options", "nosniff")
	c.Data(http.StatusOK, edu.CardAssetMime(key), data)
}
