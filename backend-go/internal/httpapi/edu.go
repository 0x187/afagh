// ═══ Wave E endpoints: thesis quotas/requests/research areas, curriculum
// planning/coverage, course modes, document templates, evaluation staff,
// remaining admin/student/professor pages ═══
package httpapi

import (
	"io"
	"net/http"
	"strconv"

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
