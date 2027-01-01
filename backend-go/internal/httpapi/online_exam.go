// ═══ Online exams HTTP API (wave B port of FINAL online exams/proctoring) ═══
// Admin builder/bank/grading/monitor/report, student attempt engine with the
// SEB contract guard, review requests, and the webcam-retention cron.
package httpapi

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"backend-go/internal/cron"
	"backend-go/internal/onlineexam"
	"backend-go/internal/ratelimit"
	"backend-go/internal/scope"
	"backend-go/internal/session"
	"backend-go/internal/settings"
)

type OnlineExamAPI struct {
	Svc      *onlineexam.Service
	Store    *session.Store
	Settings *settings.Store
	Limiter  *ratelimit.Limiter
}

func (a *OnlineExamAPI) requireRoles(c *gin.Context, roles []string) *session.User {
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

func (a *OnlineExamAPI) uniCookie(c *gin.Context) string {
	return parseCookies(c.Request)[scope.UniversityCookie]
}

func examFail(c *gin.Context, err error) {
	c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": err.Error()})
}

func examOK(c *gin.Context, data any) {
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": data})
}

func paramID(c *gin.Context, name string) int64 {
	id, _ := strconv.ParseInt(c.Param(name), 10, 64)
	return id
}

func (a *OnlineExamAPI) Register(r gin.IRouter) {
	allowed := onlineexam.AllowedRoles
	privileged := onlineexam.PrivilegedRoles
	student := []string{"STUDENT"}
	_ = privileged
	_ = student

	// ── Admin: exams ──
	r.GET("/admin/online-exams", a.listExams)
	r.POST("/admin/online-exams", a.createExam)
	r.GET("/admin/online-exam-reports", a.monitorReports)
	r.GET("/admin/online-exams/:id", a.examDetail)
	r.POST("/admin/online-exams/:id/settings", a.saveSettings)
	r.POST("/admin/online-exams/:id/sections", a.saveSection)
	r.DELETE("/admin/online-exam-sections/:id", a.deleteSection)
	r.POST("/admin/online-exams/:id/questions", a.addQuestions)
	r.POST("/admin/online-exams/:id/questions/create", a.createExamQuestion)
	r.PATCH("/admin/online-exam-questions/:id", a.updateExamQuestion)
	r.DELETE("/admin/online-exam-questions/:id", a.removeExamQuestion)
	r.POST("/admin/online-exams/:id/pools", a.savePool)
	r.DELETE("/admin/online-exam-pools/:id", a.deletePool)
	r.POST("/admin/online-exams/:id/publish", a.publishExam)
	r.POST("/admin/online-exams/:id/unpublish", a.unpublishExam)
	r.POST("/admin/online-exams/:id/approve", a.approveExam)
	r.POST("/admin/online-exams/:id/close", a.closeExam)
	r.POST("/admin/online-exams/:id/copy", a.copyExam)
	r.POST("/admin/online-exams/:id/link", a.linkOffering)
	r.POST("/admin/online-exams/:id/unlink", a.unlinkOffering)
	r.GET("/admin/online-exams/:id/grading", a.gradingQueue)
	r.GET("/admin/online-exams/:id/grading/:attemptId", a.gradingAttempt)
	r.POST("/admin/online-exams/:id/grading/:attemptId", a.manualGrade)
	r.POST("/admin/online-exams/:id/publish-results", a.publishResults)
	r.POST("/admin/online-exams/:id/apply-grade-syncs", a.applyGradeSyncs)
	r.GET("/admin/online-exams/:id/analysis", a.analysis)
	r.GET("/admin/online-exams/:id/results-csv", a.resultsCSV)
	r.GET("/admin/online-exams/:id/report", a.examReport)
	r.GET("/admin/online-exams/:id/monitor", a.monitor)
	r.POST("/admin/online-exams/:id/monitor", a.proctorAction)
	r.GET("/admin/online-exams/:id/monitor/webcam", a.webcamShots)

	// ── Admin: question bank ──
	r.GET("/admin/question-bank", a.listBank)
	r.POST("/admin/question-bank", a.saveBank)
	r.POST("/admin/question-banks", a.createBank)
	r.PATCH("/admin/question-banks/:id", a.updateBank)
	r.DELETE("/admin/question-banks/:id", a.deleteQuestionBank)
	r.POST("/admin/question-bank/import", a.importBank)
	r.GET("/admin/question-bank/template", a.bankTemplate)
	r.POST("/admin/question-bank/:id/status", a.bankStatus)
	r.DELETE("/admin/question-bank/:id", a.deleteBank)

	// ── Admin: exam reviews ──
	r.GET("/admin/exam-reviews", a.reviewQueue)
	r.GET("/admin/exam-review-professors", a.reviewProfessors)
	r.GET("/admin/exam-review-window-grants", a.windowGrants)
	r.POST("/admin/exam-review-window-grants", a.openWindowGrant)
	r.DELETE("/admin/exam-review-window-grants/:id", a.revokeWindowGrant)
	r.GET("/admin/exam-reviews/:id", a.reviewCase)
	r.POST("/admin/exam-reviews/:id/answer", a.answerObjection)
	r.POST("/admin/exam-reviews/:id/assign", a.assignReview)
	r.POST("/admin/exam-reviews/:id/reject", a.rejectReview)
	r.POST("/admin/exam-reviews/:id/regrade", a.regradeReview)
	r.POST("/admin/exam-reviews/:id/council", a.councilDecision)

	// ── Student ──
	r.GET("/student/online-exams", a.studentExams)
	r.GET("/student/online-exams/:id/check", a.examCheck)
	r.POST("/student/online-exams/review-requests", a.createReviewRequest)

	// ── Exam run (SEB-guarded) ──
	r.POST("/exam/start", a.examStart)
	r.GET("/exam/attempt/:id", a.attemptState)
	r.GET("/exam/attempt/:id/review-sheet", a.reviewSheet)
	r.PATCH("/exam/attempt/:id/answer", a.saveAnswer)
	r.POST("/exam/attempt/:id/heartbeat", a.heartbeat)
	r.POST("/exam/attempt/:id/events", a.logEvents)
	r.POST("/exam/attempt/:id/submit", a.submitAttempt)
	r.POST("/exam/attempt/:id/consent", a.webcamConsent)
	r.POST("/exam/attempt/:id/webcam", a.webcamShot)
	r.POST("/exam/attempt/:id/upload", a.uploadAnswer)
	r.GET("/exam/seb-config", a.sebConfig)
	r.GET("/exam/file", a.examFile)

	// Cron exam-webcam-purge is registered by CronExtraAPI (cron engine,
	// scheduler-driven); registering it here too would panic on duplicate
	// routes. The service-level purge below remains for reuse/tests.

	_ = allowed
}

// ── Admin handlers ──

func (a *OnlineExamAPI) listExams(c *gin.Context) {
	user := a.requireRoles(c, onlineexam.AllowedRoles)
	if user == nil {
		return
	}
	ctx := c.Request.Context()
	exams, err := a.Svc.ListExams(ctx, user, a.uniCookie(c))
	if err != nil {
		examFail(c, err)
		return
	}
	offerings, _ := a.Svc.ListOfferingsForExam(ctx, user, a.uniCookie(c))
	examOK(c, gin.H{
		"exams": exams, "offerings": offerings,
		"dashboardShow": a.Svc.DashboardShow(ctx),
		"privileged":    onlineexam.IsPrivileged(user),
	})
}

func (a *OnlineExamAPI) createExam(c *gin.Context) {
	user := a.requireRoles(c, onlineexam.AllowedRoles)
	if user == nil {
		return
	}
	var in struct {
		OfferingID int64  `json:"offeringId"`
		Title      string `json:"title"`
		ExamType   string `json:"examType"`
	}
	if c.ShouldBindJSON(&in) != nil {
		examFail(c, fmt.Errorf("ورودی نامعتبر است."))
		return
	}
	id, err := a.Svc.CreateExam(c.Request.Context(), user, in.OfferingID, in.Title, in.ExamType)
	if err != nil {
		examFail(c, err)
		return
	}
	examOK(c, gin.H{"id": id})
}

func (a *OnlineExamAPI) examDetail(c *gin.Context) {
	user := a.requireRoles(c, onlineexam.AllowedRoles)
	if user == nil {
		return
	}
	d, err := a.Svc.ExamDetail(c.Request.Context(), user, paramID(c, "id"))
	if err != nil {
		examFail(c, err)
		return
	}
	examOK(c, d)
}

func (a *OnlineExamAPI) saveSettings(c *gin.Context) {
	user := a.requireRoles(c, onlineexam.AllowedRoles)
	if user == nil {
		return
	}
	var in onlineexam.ExamSettingsInput
	if c.ShouldBindJSON(&in) != nil {
		examFail(c, fmt.Errorf("ورودی نامعتبر است."))
		return
	}
	if err := a.Svc.SaveExamSettings(c.Request.Context(), user, paramID(c, "id"), in); err != nil {
		examFail(c, err)
		return
	}
	examOK(c, gin.H{"saved": true})
}

func (a *OnlineExamAPI) saveSection(c *gin.Context) {
	user := a.requireRoles(c, onlineexam.AllowedRoles)
	if user == nil {
		return
	}
	var in struct {
		ID               *int64 `json:"id"`
		Title            string `json:"title"`
		TimeLimitMinutes *int   `json:"timeLimitMinutes"`
	}
	if c.ShouldBindJSON(&in) != nil {
		examFail(c, fmt.Errorf("ورودی نامعتبر است."))
		return
	}
	id, err := a.Svc.SaveSection(c.Request.Context(), user, paramID(c, "id"), in.ID, in.Title, in.TimeLimitMinutes)
	if err != nil {
		examFail(c, err)
		return
	}
	examOK(c, gin.H{"id": id})
}

func (a *OnlineExamAPI) deleteSection(c *gin.Context) {
	user := a.requireRoles(c, onlineexam.AllowedRoles)
	if user == nil {
		return
	}
	if err := a.Svc.DeleteSection(c.Request.Context(), user, paramID(c, "id")); err != nil {
		examFail(c, err)
		return
	}
	examOK(c, gin.H{"deleted": true})
}

func (a *OnlineExamAPI) addQuestions(c *gin.Context) {
	user := a.requireRoles(c, onlineexam.AllowedRoles)
	if user == nil {
		return
	}
	var in struct {
		QuestionIDs []int64 `json:"questionIds"`
	}
	if c.ShouldBindJSON(&in) != nil {
		examFail(c, fmt.Errorf("ورودی نامعتبر است."))
		return
	}
	added, err := a.Svc.AddExamQuestions(c.Request.Context(), user, paramID(c, "id"), in.QuestionIDs)
	if err != nil {
		examFail(c, err)
		return
	}
	examOK(c, gin.H{"added": added})
}

func (a *OnlineExamAPI) createExamQuestion(c *gin.Context) {
	user := a.requireRoles(c, onlineexam.AllowedRoles)
	if user == nil {
		return
	}
	var in onlineexam.BankQuestionInput
	if c.ShouldBindJSON(&in) != nil {
		examFail(c, fmt.Errorf("ورودی نامعتبر است."))
		return
	}
	id, err := a.Svc.CreateExamQuestion(c.Request.Context(), user, paramID(c, "id"), in)
	if err != nil {
		examFail(c, err)
		return
	}
	examOK(c, gin.H{"id": id})
}

func (a *OnlineExamAPI) updateExamQuestion(c *gin.Context) {
	user := a.requireRoles(c, onlineexam.AllowedRoles)
	if user == nil {
		return
	}
	var in struct {
		Score      *float64 `json:"score"`
		SectionID  *int64   `json:"sectionId"`
		HasSection bool     `json:"hasSection"`
		Order      *int     `json:"order"`
	}
	if c.ShouldBindJSON(&in) != nil {
		examFail(c, fmt.Errorf("ورودی نامعتبر است."))
		return
	}
	var sectionID **int64
	if in.HasSection {
		sectionID = &in.SectionID
	}
	if err := a.Svc.UpdateExamQuestion(c.Request.Context(), user, paramID(c, "id"), in.Score, sectionID, in.Order); err != nil {
		examFail(c, err)
		return
	}
	examOK(c, gin.H{"saved": true})
}

func (a *OnlineExamAPI) removeExamQuestion(c *gin.Context) {
	user := a.requireRoles(c, onlineexam.AllowedRoles)
	if user == nil {
		return
	}
	if err := a.Svc.RemoveExamQuestion(c.Request.Context(), user, paramID(c, "id")); err != nil {
		examFail(c, err)
		return
	}
	examOK(c, gin.H{"deleted": true})
}

func (a *OnlineExamAPI) savePool(c *gin.Context) {
	user := a.requireRoles(c, onlineexam.AllowedRoles)
	if user == nil {
		return
	}
	var in onlineexam.PoolRuleInputDTO
	if c.ShouldBindJSON(&in) != nil {
		examFail(c, fmt.Errorf("ورودی نامعتبر است."))
		return
	}
	id, err := a.Svc.SavePoolRule(c.Request.Context(), user, paramID(c, "id"), in)
	if err != nil {
		examFail(c, err)
		return
	}
	examOK(c, gin.H{"id": id})
}

func (a *OnlineExamAPI) deletePool(c *gin.Context) {
	user := a.requireRoles(c, onlineexam.AllowedRoles)
	if user == nil {
		return
	}
	if err := a.Svc.DeletePoolRule(c.Request.Context(), user, paramID(c, "id")); err != nil {
		examFail(c, err)
		return
	}
	examOK(c, gin.H{"deleted": true})
}

func (a *OnlineExamAPI) publishExam(c *gin.Context) {
	user := a.requireRoles(c, onlineexam.AllowedRoles)
	if user == nil {
		return
	}
	questions, total, status, err := a.Svc.PublishExam(c.Request.Context(), user, paramID(c, "id"))
	if err != nil {
		examFail(c, err)
		return
	}
	examOK(c, gin.H{"questions": questions, "totalScore": total, "status": status})
}

func (a *OnlineExamAPI) unpublishExam(c *gin.Context) {
	user := a.requireRoles(c, onlineexam.AllowedRoles)
	if user == nil {
		return
	}
	if err := a.Svc.UnpublishExam(c.Request.Context(), user, paramID(c, "id")); err != nil {
		examFail(c, err)
		return
	}
	examOK(c, gin.H{"status": "DRAFT"})
}

func (a *OnlineExamAPI) approveExam(c *gin.Context) {
	user := a.requireRoles(c, onlineexam.AllowedRoles)
	if user == nil {
		return
	}
	if err := a.Svc.ApproveExam(c.Request.Context(), user, paramID(c, "id")); err != nil {
		examFail(c, err)
		return
	}
	examOK(c, gin.H{"status": "PUBLISHED"})
}

func (a *OnlineExamAPI) closeExam(c *gin.Context) {
	user := a.requireRoles(c, onlineexam.AllowedRoles)
	if user == nil {
		return
	}
	if err := a.Svc.CloseExam(c.Request.Context(), user, paramID(c, "id")); err != nil {
		examFail(c, err)
		return
	}
	examOK(c, gin.H{"status": "CLOSED"})
}

func (a *OnlineExamAPI) copyExam(c *gin.Context) {
	user := a.requireRoles(c, onlineexam.AllowedRoles)
	if user == nil {
		return
	}
	var in struct {
		TargetOfferingID int64  `json:"targetOfferingId"`
		Title            string `json:"title"`
	}
	if c.ShouldBindJSON(&in) != nil {
		examFail(c, fmt.Errorf("ورودی نامعتبر است."))
		return
	}
	id, err := a.Svc.CopyExam(c.Request.Context(), user, paramID(c, "id"), in.TargetOfferingID, in.Title)
	if err != nil {
		examFail(c, err)
		return
	}
	examOK(c, gin.H{"id": id})
}

func (a *OnlineExamAPI) linkOffering(c *gin.Context) {
	user := a.requireRoles(c, onlineexam.AllowedRoles)
	if user == nil {
		return
	}
	var in struct {
		OfferingID int64 `json:"offeringId"`
	}
	if c.ShouldBindJSON(&in) != nil {
		examFail(c, fmt.Errorf("ورودی نامعتبر است."))
		return
	}
	if err := a.Svc.LinkOffering(c.Request.Context(), user, paramID(c, "id"), in.OfferingID); err != nil {
		examFail(c, err)
		return
	}
	examOK(c, gin.H{"linked": true})
}

func (a *OnlineExamAPI) unlinkOffering(c *gin.Context) {
	user := a.requireRoles(c, onlineexam.AllowedRoles)
	if user == nil {
		return
	}
	var in struct {
		OfferingID int64 `json:"offeringId"`
	}
	if c.ShouldBindJSON(&in) != nil {
		examFail(c, fmt.Errorf("ورودی نامعتبر است."))
		return
	}
	if err := a.Svc.UnlinkOffering(c.Request.Context(), user, paramID(c, "id"), in.OfferingID); err != nil {
		examFail(c, err)
		return
	}
	examOK(c, gin.H{"unlinked": true})
}

func (a *OnlineExamAPI) gradingQueue(c *gin.Context) {
	user := a.requireRoles(c, onlineexam.AllowedRoles)
	if user == nil {
		return
	}
	e, rows, err := a.Svc.GradingQueue(c.Request.Context(), user, paramID(c, "id"))
	if err != nil {
		examFail(c, err)
		return
	}
	examOK(c, gin.H{"exam": e, "rows": rows})
}

func (a *OnlineExamAPI) gradingAttempt(c *gin.Context) {
	user := a.requireRoles(c, onlineexam.AllowedRoles)
	if user == nil {
		return
	}
	view, err := a.Svc.GradingAttemptView(c.Request.Context(), user, paramID(c, "id"), paramID(c, "attemptId"))
	if err != nil {
		examFail(c, err)
		return
	}
	examOK(c, view)
}

func (a *OnlineExamAPI) manualGrade(c *gin.Context) {
	user := a.requireRoles(c, onlineexam.AllowedRoles)
	if user == nil {
		return
	}
	var in struct {
		AttemptQuestionID int64   `json:"attemptQuestionId"`
		Score             float64 `json:"score"`
		Note              *string `json:"note"`
	}
	if c.ShouldBindJSON(&in) != nil {
		examFail(c, fmt.Errorf("ورودی نامعتبر است."))
		return
	}
	res, err := a.Svc.ManualGrade(c.Request.Context(), user, paramID(c, "id"),
		paramID(c, "attemptId"), in.AttemptQuestionID, in.Score, in.Note)
	if err != nil {
		examFail(c, err)
		return
	}
	examOK(c, res)
}

func (a *OnlineExamAPI) publishResults(c *gin.Context) {
	user := a.requireRoles(c, onlineexam.AllowedRoles)
	if user == nil {
		return
	}
	res, err := a.Svc.PublishResults(c.Request.Context(), user, paramID(c, "id"))
	if err != nil {
		examFail(c, err)
		return
	}
	examOK(c, res)
}

func (a *OnlineExamAPI) analysis(c *gin.Context) {
	user := a.requireRoles(c, onlineexam.AllowedRoles)
	if user == nil {
		return
	}
	res, err := a.Svc.ExamAnalysis(c.Request.Context(), user, paramID(c, "id"))
	if err != nil {
		examFail(c, err)
		return
	}
	examOK(c, res)
}

func (a *OnlineExamAPI) resultsCSV(c *gin.Context) {
	user := a.requireRoles(c, onlineexam.AllowedRoles)
	if user == nil {
		return
	}
	csv, err := a.Svc.ResultsCSV(c.Request.Context(), user, paramID(c, "id"))
	if err != nil {
		examFail(c, err)
		return
	}
	c.Header("Content-Disposition", fmt.Sprintf(`attachment; filename="exam-%d-results.csv"`, paramID(c, "id")))
	c.Data(http.StatusOK, "text/csv; charset=utf-8", []byte(csv))
}

func (a *OnlineExamAPI) examReport(c *gin.Context) {
	user := a.requireRoles(c, onlineexam.AllowedRoles)
	if user == nil {
		return
	}
	rep, err := a.Svc.ExamReport(c.Request.Context(), user, paramID(c, "id"))
	if err != nil {
		examFail(c, err)
		return
	}
	examOK(c, rep)
}

func (a *OnlineExamAPI) monitorReports(c *gin.Context) {
	user := a.requireRoles(c, onlineexam.AllowedRoles)
	if user == nil {
		return
	}
	// Term/course/professor filters (listMonitorReportExams): invalid or
	// non-positive ids normalize to "no filter" (parsePositiveFilterId).
	parseFilter := func(name string) *int64 {
		n, err := strconv.ParseInt(c.Query(name), 10, 64)
		if err != nil || n <= 0 {
			return nil
		}
		return &n
	}
	res, err := a.Svc.ListMonitorReportExamsFiltered(c.Request.Context(), user, a.uniCookie(c),
		onlineexam.MonitorExamFilter{
			TermID: parseFilter("termId"), CourseID: parseFilter("courseId"),
			ProfessorID: parseFilter("professorId"),
		})
	if err != nil {
		examFail(c, err)
		return
	}
	examOK(c, gin.H{
		"rows": res.Rows, "filterOptions": res.FilterOptions,
		"university": res.University, "filters": res.Filters,
	})
}

func (a *OnlineExamAPI) monitor(c *gin.Context) {
	user := a.requireRoles(c, onlineexam.AllowedRoles)
	if user == nil {
		return
	}
	p, err := a.Svc.MonitorData(c.Request.Context(), user, paramID(c, "id"))
	if err != nil {
		examFail(c, err)
		return
	}
	examOK(c, p)
}

func (a *OnlineExamAPI) proctorAction(c *gin.Context) {
	user := a.requireRoles(c, onlineexam.AllowedRoles)
	if user == nil {
		return
	}
	var in onlineexam.ProctorAction
	if c.ShouldBindJSON(&in) != nil {
		examFail(c, fmt.Errorf("ورودی نامعتبر است."))
		return
	}
	res, err := a.Svc.ProctorAction(c.Request.Context(), user, paramID(c, "id"), in)
	if err != nil {
		examFail(c, err)
		return
	}
	examOK(c, res)
}

func (a *OnlineExamAPI) webcamShots(c *gin.Context) {
	user := a.requireRoles(c, onlineexam.AllowedRoles)
	if user == nil {
		return
	}
	attemptID, _ := strconv.ParseInt(c.Query("attemptId"), 10, 64)
	shots, err := a.Svc.WebcamShots(c.Request.Context(), user, paramID(c, "id"), attemptID)
	if err != nil {
		examFail(c, err)
		return
	}
	examOK(c, gin.H{"shots": shots})
}

// ── Question bank handlers ──

func (a *OnlineExamAPI) listBank(c *gin.Context) {
	user := a.requireRoles(c, onlineexam.AllowedRoles)
	if user == nil {
		return
	}
	var courseID, bankID *int64
	if v, err := strconv.ParseInt(c.Query("courseId"), 10, 64); err == nil && v > 0 {
		courseID = &v
	}
	noBank := c.Query("bank") == "none"
	if v, err := strconv.ParseInt(c.Query("bank"), 10, 64); err == nil && v > 0 {
		bankID = &v
	}
	questions, courses, banks, err := a.Svc.ListBankQuestions(c.Request.Context(), user, a.uniCookie(c),
		c.Query("q"), c.Query("type"), c.Query("status"), courseID, bankID, noBank)
	if err != nil {
		examFail(c, err)
		return
	}
	examOK(c, gin.H{"questions": questions, "courses": courses, "banks": banks})
}

func (a *OnlineExamAPI) saveBank(c *gin.Context) {
	user := a.requireRoles(c, onlineexam.AllowedRoles)
	if user == nil {
		return
	}
	var in onlineexam.BankQuestionInput
	if c.ShouldBindJSON(&in) != nil {
		examFail(c, fmt.Errorf("ورودی نامعتبر است."))
		return
	}
	id, err := a.Svc.SaveBankQuestion(c.Request.Context(), user, a.uniCookie(c), in)
	if err != nil {
		examFail(c, err)
		return
	}
	examOK(c, gin.H{"id": id})
}

func (a *OnlineExamAPI) bankStatus(c *gin.Context) {
	user := a.requireRoles(c, onlineexam.AllowedRoles)
	if user == nil {
		return
	}
	var in struct {
		Status string `json:"status"`
	}
	if c.ShouldBindJSON(&in) != nil {
		examFail(c, fmt.Errorf("ورودی نامعتبر است."))
		return
	}
	if err := a.Svc.SetBankQuestionStatus(c.Request.Context(), user, a.uniCookie(c), paramID(c, "id"), in.Status); err != nil {
		examFail(c, err)
		return
	}
	examOK(c, gin.H{"saved": true})
}

func (a *OnlineExamAPI) deleteBank(c *gin.Context) {
	user := a.requireRoles(c, onlineexam.AllowedRoles)
	if user == nil {
		return
	}
	if err := a.Svc.DeleteBankQuestion(c.Request.Context(), user, a.uniCookie(c), paramID(c, "id")); err != nil {
		examFail(c, err)
		return
	}
	examOK(c, gin.H{"deleted": true})
}

func (a *OnlineExamAPI) createBank(c *gin.Context) {
	user := a.requireRoles(c, onlineexam.AllowedRoles)
	if user == nil {
		return
	}
	var in onlineexam.QuestionBankInput
	if c.ShouldBindJSON(&in) != nil {
		examFail(c, fmt.Errorf("ورودی نامعتبر است."))
		return
	}
	id, err := a.Svc.CreateBank(c.Request.Context(), user, a.uniCookie(c), in)
	if err != nil {
		examFail(c, err)
		return
	}
	examOK(c, gin.H{"id": id})
}

func (a *OnlineExamAPI) updateBank(c *gin.Context) {
	user := a.requireRoles(c, onlineexam.AllowedRoles)
	if user == nil {
		return
	}
	var in onlineexam.QuestionBankInput
	if c.ShouldBindJSON(&in) != nil {
		examFail(c, fmt.Errorf("ورودی نامعتبر است."))
		return
	}
	if err := a.Svc.UpdateBank(c.Request.Context(), user, a.uniCookie(c), paramID(c, "id"), in); err != nil {
		examFail(c, err)
		return
	}
	examOK(c, gin.H{"saved": true})
}

func (a *OnlineExamAPI) deleteQuestionBank(c *gin.Context) {
	user := a.requireRoles(c, onlineexam.AllowedRoles)
	if user == nil {
		return
	}
	if err := a.Svc.DeleteBank(c.Request.Context(), user, a.uniCookie(c), paramID(c, "id")); err != nil {
		examFail(c, err)
		return
	}
	examOK(c, gin.H{"deleted": true})
}

func (a *OnlineExamAPI) bankTemplate(c *gin.Context) {
	user := a.requireRoles(c, onlineexam.AllowedRoles)
	if user == nil {
		return
	}
	data, err := onlineexam.WriteXLSX(onlineexam.TemplateRows())
	if err != nil {
		examFail(c, err)
		return
	}
	c.Header("Content-Disposition", `attachment; filename="question-bank-template.xlsx"`)
	c.Data(http.StatusOK, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", data)
}

func (a *OnlineExamAPI) importBank(c *gin.Context) {
	user := a.requireRoles(c, onlineexam.AllowedRoles)
	if user == nil {
		return
	}
	// Question-security policy (reference): import is professor-only; the
	// created questions belong to that professor.
	if onlineexam.IsPrivileged(user) {
		c.JSON(http.StatusForbidden, gin.H{"ok": false, "error": "واردسازی سؤال فقط برای استاد در دسترس است (سیاست امنیتی سؤال‌ها)."})
		return
	}
	if a.Limiter != nil {
		allowed, _, err := a.Limiter.Allow(c.Request.Context(), fmt.Sprintf("exam:import:u%d", user.ID), 30, 60)
		if err == nil && !allowed {
			c.JSON(http.StatusTooManyRequests, gin.H{"ok": false, "error": "تعداد واردسازی‌ها بیش از حد مجاز است؛ لحظاتی بعد دوباره تلاش کنید."})
			return
		}
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, (8<<20)+(512<<10))
	file, header, err := c.Request.FormFile("file")
	if err != nil {
		examFail(c, fmt.Errorf("فایل انتخاب نشده یا بیش از ۸ مگابایت است."))
		return
	}
	defer file.Close()
	data, err := io.ReadAll(io.LimitReader(file, (8<<20)+1))
	if err != nil || len(data) == 0 {
		examFail(c, fmt.Errorf("خواندن فایل ناموفق بود."))
		return
	}
	if len(data) > 8<<20 {
		examFail(c, fmt.Errorf("حجم فایل بیش از ۸ مگابایت است."))
		return
	}
	parsed := onlineexam.ParseQuestionImport(header.Filename, data)
	if len(parsed.HeaderErrors) > 0 {
		c.JSON(http.StatusBadRequest, gin.H{
			"ok": false, "error": strings.Join(parsed.HeaderErrors, " "),
			"headerErrors": parsed.HeaderErrors, "data": gin.H{"preview": parsed},
		})
		return
	}
	if parsed.Total > onlineexam.MaxImportRows {
		examFail(c, fmt.Errorf("فایل %d سطر دارد؛ حداکثر %d سؤال در هر فایل مجاز است.", parsed.Total, onlineexam.MaxImportRows))
		return
	}
	mode := c.PostForm("mode")
	if mode != "commit" {
		examOK(c, gin.H{"preview": parsed})
		return
	}
	var examID, courseID, bankID *int64
	if v, err := strconv.ParseInt(c.PostForm("examId"), 10, 64); err == nil && v > 0 {
		examID = &v
	}
	if v, err := strconv.ParseInt(c.PostForm("courseId"), 10, 64); err == nil && v > 0 {
		courseID = &v
	}
	if v, err := strconv.ParseInt(c.PostForm("bankId"), 10, 64); err == nil && v > 0 {
		bankID = &v
	}
	res, err := a.Svc.ImportQuestions(c.Request.Context(), user, a.uniCookie(c),
		examID, courseID, bankID, c.PostForm("status"), parsed)
	if err != nil {
		examFail(c, err)
		return
	}
	examOK(c, res)
}

// ── Review handlers ──

func (a *OnlineExamAPI) reviewQueue(c *gin.Context) {
	user := a.requireRoles(c, onlineexam.AllowedRoles)
	if user == nil {
		return
	}
	rows, err := a.Svc.ReviewQueue(c.Request.Context(), user)
	if err != nil {
		examFail(c, err)
		return
	}
	examOK(c, gin.H{"rows": rows, "privileged": onlineexam.IsPrivileged(user)})
}

func (a *OnlineExamAPI) reviewCase(c *gin.Context) {
	user := a.requireRoles(c, onlineexam.AllowedRoles)
	if user == nil {
		return
	}
	res, err := a.Svc.ReviewCase(c.Request.Context(), user, paramID(c, "id"))
	if err != nil {
		examFail(c, err)
		return
	}
	examOK(c, res)
}

func (a *OnlineExamAPI) reviewProfessors(c *gin.Context) {
	user := a.requireRoles(c, onlineexam.AllowedRoles)
	if user == nil {
		return
	}
	rows, err := a.Svc.ListProfessors(c.Request.Context(), user, a.uniCookie(c))
	if err != nil {
		examFail(c, err)
		return
	}
	examOK(c, gin.H{"professors": rows})
}

func (a *OnlineExamAPI) answerObjection(c *gin.Context) {
	user := a.requireRoles(c, onlineexam.AllowedRoles)
	if user == nil {
		return
	}
	var in struct {
		Reply string `json:"reply"`
	}
	_ = c.ShouldBindJSON(&in)
	if err := a.Svc.AnswerObjection(c.Request.Context(), user, paramID(c, "id"), in.Reply); err != nil {
		examFail(c, err)
		return
	}
	examOK(c, gin.H{"saved": true})
}

func (a *OnlineExamAPI) assignReview(c *gin.Context) {
	user := a.requireRoles(c, onlineexam.AllowedRoles)
	if user == nil {
		return
	}
	var in struct {
		StaffID int64 `json:"staffId"`
	}
	_ = c.ShouldBindJSON(&in)
	if err := a.Svc.AssignReview(c.Request.Context(), user, paramID(c, "id"), in.StaffID); err != nil {
		examFail(c, err)
		return
	}
	examOK(c, gin.H{"saved": true})
}

func (a *OnlineExamAPI) rejectReview(c *gin.Context) {
	user := a.requireRoles(c, onlineexam.AllowedRoles)
	if user == nil {
		return
	}
	var in struct {
		Note string `json:"note"`
	}
	_ = c.ShouldBindJSON(&in)
	if err := a.Svc.RejectReview(c.Request.Context(), user, paramID(c, "id"), in.Note); err != nil {
		examFail(c, err)
		return
	}
	examOK(c, gin.H{"saved": true})
}

func (a *OnlineExamAPI) regradeReview(c *gin.Context) {
	user := a.requireRoles(c, onlineexam.AllowedRoles)
	if user == nil {
		return
	}
	var in struct {
		ProposedScore float64 `json:"proposedScore"`
		Note          string  `json:"note"`
	}
	_ = c.ShouldBindJSON(&in)
	if err := a.Svc.RegradeReview(c.Request.Context(), user, paramID(c, "id"), in.ProposedScore, in.Note); err != nil {
		examFail(c, err)
		return
	}
	examOK(c, gin.H{"saved": true})
}

func (a *OnlineExamAPI) councilDecision(c *gin.Context) {
	user := a.requireRoles(c, onlineexam.AllowedRoles)
	if user == nil {
		return
	}
	var in struct {
		Decision string `json:"decision"`
		Note     string `json:"note"`
	}
	_ = c.ShouldBindJSON(&in)
	if err := a.Svc.CouncilDecision(c.Request.Context(), user, paramID(c, "id"), in.Decision, in.Note); err != nil {
		examFail(c, err)
		return
	}
	examOK(c, gin.H{"saved": true})
}

func (a *OnlineExamAPI) windowGrants(c *gin.Context) {
	user := a.requireRoles(c, onlineexam.PrivilegedRoles)
	if user == nil {
		return
	}
	rows, err := a.Svc.ListWindowGrants(c.Request.Context(), user, a.uniCookie(c))
	if err != nil {
		examFail(c, err)
		return
	}
	examOK(c, gin.H{"grants": rows})
}

func (a *OnlineExamAPI) openWindowGrant(c *gin.Context) {
	user := a.requireRoles(c, onlineexam.PrivilegedRoles)
	if user == nil {
		return
	}
	var in struct {
		StudentCode string `json:"studentCode"`
		Days        int    `json:"days"`
		Note        string `json:"note"`
	}
	_ = c.ShouldBindJSON(&in)
	id, err := a.Svc.OpenWindowGrant(c.Request.Context(), user, a.uniCookie(c), in.StudentCode, in.Days, in.Note)
	if err != nil {
		examFail(c, err)
		return
	}
	examOK(c, gin.H{"id": id})
}

func (a *OnlineExamAPI) revokeWindowGrant(c *gin.Context) {
	user := a.requireRoles(c, onlineexam.PrivilegedRoles)
	if user == nil {
		return
	}
	if err := a.Svc.RevokeWindowGrant(c.Request.Context(), user, paramID(c, "id")); err != nil {
		examFail(c, err)
		return
	}
	examOK(c, gin.H{"revoked": true})
}

// ── Student handlers ──

func (a *OnlineExamAPI) studentExams(c *gin.Context) {
	user := a.requireRoles(c, []string{"STUDENT"})
	if user == nil {
		return
	}
	rows, err := a.Svc.ListStudentExams(c.Request.Context(), user)
	if err != nil {
		examFail(c, err)
		return
	}
	examOK(c, gin.H{"exams": rows, "dashboardShow": a.Svc.DashboardShow(c.Request.Context())})
}

func (a *OnlineExamAPI) examCheck(c *gin.Context) {
	user := a.requireRoles(c, []string{"STUDENT"})
	if user == nil {
		return
	}
	info, err := a.Svc.ExamCheck(c.Request.Context(), user, paramID(c, "id"))
	if err != nil {
		examFail(c, err)
		return
	}
	examOK(c, info)
}

func (a *OnlineExamAPI) createReviewRequest(c *gin.Context) {
	user := a.requireRoles(c, []string{"STUDENT"})
	if user == nil {
		return
	}
	var in struct {
		Kind         string `json:"kind"`
		AttemptID    int64  `json:"attemptId"`
		EnrollmentID int64  `json:"enrollmentId"`
		Reason       string `json:"reason"`
	}
	if c.ShouldBindJSON(&in) != nil {
		examFail(c, fmt.Errorf("ورودی نامعتبر است."))
		return
	}
	var id int64
	var err error
	if in.AttemptID > 0 {
		id, err = a.Svc.CreateReviewRequest(c.Request.Context(), user, in.Kind, in.AttemptID, in.Reason)
	} else if in.EnrollmentID > 0 {
		id, err = a.Svc.CreateOfflineReviewRequest(c.Request.Context(), user, in.Kind, in.EnrollmentID, in.Reason)
	} else {
		err = fmt.Errorf("شناسهٔ تلاش یا ثبت‌نام لازم است.")
	}
	if err != nil {
		examFail(c, err)
		return
	}
	examOK(c, gin.H{"id": id})
}

// ── Exam run (SEB guard) ──

func (a *OnlineExamAPI) requestURL(c *gin.Context) string {
	scheme := "http"
	if c.Request.TLS != nil {
		scheme = "https"
	}
	if proto := c.GetHeader("X-Forwarded-Proto"); proto != "" {
		scheme = proto
	}
	host := c.Request.Host
	if fwd := c.GetHeader("X-Forwarded-Host"); fwd != "" {
		host = fwd
	}
	return scheme + "://" + host + c.Request.URL.RequestURI()
}

func (a *OnlineExamAPI) readBody(c *gin.Context, maxBytes int64) []byte {
	body, _ := io.ReadAll(io.LimitReader(c.Request.Body, maxBytes))
	return body
}

// guardRun applies the SEB contract; returns false when the request is blocked.
func (a *OnlineExamAPI) guardRun(c *gin.Context, user *session.User, attemptID int64, body []byte) bool {
	access := a.Svc.CheckRunAccess(c.Request.Context(), user, attemptID,
		c.GetHeader(onlineexam.SebHeaderConfigKey), c.GetHeader(onlineexam.SebHeaderRequestHash),
		a.requestURL(c), body)
	if access.OK {
		return true
	}
	c.JSON(access.Status, gin.H{"ok": false, "error": access.Error, "reason": access.Reason})
	return false
}

func (a *OnlineExamAPI) examStart(c *gin.Context) {
	user := a.requireRoles(c, []string{"STUDENT"})
	if user == nil {
		return
	}
	body := a.readBody(c, 1<<20)
	var in struct {
		ExamID int64 `json:"examId"`
	}
	if json.Unmarshal(body, &in) != nil || in.ExamID <= 0 {
		examFail(c, fmt.Errorf("شناسهٔ آزمون لازم است."))
		return
	}
	access := a.Svc.CheckStartAccess(c.Request.Context(), in.ExamID,
		c.GetHeader(onlineexam.SebHeaderConfigKey), c.GetHeader(onlineexam.SebHeaderRequestHash),
		a.requestURL(c), body)
	if !access.OK {
		c.JSON(access.Status, gin.H{"ok": false, "error": access.Error, "reason": access.Reason})
		return
	}
	attemptID, err := a.Svc.StartAttempt(c.Request.Context(), user, in.ExamID,
		OpsClientIP(c), c.GetHeader("User-Agent"))
	if err != nil {
		examFail(c, err)
		return
	}
	examOK(c, gin.H{"attemptId": attemptID})
}

func (a *OnlineExamAPI) attemptState(c *gin.Context) {
	user := a.requireRoles(c, []string{"STUDENT"})
	if user == nil {
		return
	}
	state, err := a.Svc.GetAttemptState(c.Request.Context(), user, paramID(c, "id"), c.GetHeader("User-Agent"))
	if err != nil {
		examFail(c, err)
		return
	}
	examOK(c, state)
}

func (a *OnlineExamAPI) saveAnswer(c *gin.Context) {
	user := a.requireRoles(c, []string{"STUDENT"})
	if user == nil {
		return
	}
	body := a.readBody(c, 256<<10)
	attemptID := paramID(c, "id")
	if !a.guardRun(c, user, attemptID, body) {
		return
	}
	var in struct {
		AttemptQuestionID int64           `json:"attemptQuestionId"`
		Answer            json.RawMessage `json:"answer"`
		Seq               *int64          `json:"seq"`
		ActionAt          *time.Time      `json:"actionAt"`
	}
	if json.Unmarshal(body, &in) != nil {
		examFail(c, fmt.Errorf("ورودی نامعتبر است."))
		return
	}
	res, code, err := a.Svc.SaveAnswer(c.Request.Context(), user, attemptID,
		in.AttemptQuestionID, in.Answer, in.Seq, in.ActionAt)
	if err != nil {
		status := http.StatusBadRequest
		if code == "STALE_ANSWER" {
			status = http.StatusConflict
		}
		c.JSON(status, gin.H{"ok": false, "error": err.Error(), "reason": code})
		return
	}
	examOK(c, res)
}

func (a *OnlineExamAPI) heartbeat(c *gin.Context) {
	user := a.requireRoles(c, []string{"STUDENT"})
	if user == nil {
		return
	}
	body := a.readBody(c, 1<<20)
	attemptID := paramID(c, "id")
	if !a.guardRun(c, user, attemptID, body) {
		return
	}
	if err := a.Svc.TouchHeartbeat(c.Request.Context(), user, attemptID); err != nil {
		examFail(c, err)
		return
	}
	examOK(c, gin.H{"at": time.Now(), "serverNow": time.Now()})
}

func (a *OnlineExamAPI) logEvents(c *gin.Context) {
	user := a.requireRoles(c, []string{"STUDENT"})
	if user == nil {
		return
	}
	body := a.readBody(c, 128<<10)
	attemptID := paramID(c, "id")
	if !a.guardRun(c, user, attemptID, body) {
		return
	}
	var in struct {
		Events []onlineexam.ClientEvent `json:"events"`
	}
	if json.Unmarshal(body, &in) != nil {
		examFail(c, fmt.Errorf("ورودی نامعتبر است."))
		return
	}
	if err := a.Svc.LogEvents(c.Request.Context(), user, attemptID, in.Events); err != nil {
		examFail(c, err)
		return
	}
	examOK(c, gin.H{"logged": len(in.Events)})
}

func (a *OnlineExamAPI) submitAttempt(c *gin.Context) {
	user := a.requireRoles(c, []string{"STUDENT"})
	if user == nil {
		return
	}
	body := a.readBody(c, 1<<20)
	attemptID := paramID(c, "id")
	if !a.guardRun(c, user, attemptID, body) {
		return
	}
	var in struct {
		Reason string `json:"reason"`
	}
	_ = json.Unmarshal(body, &in)
	res, err := a.Svc.SubmitAttempt(c.Request.Context(), user, attemptID, in.Reason)
	if err != nil {
		examFail(c, err)
		return
	}
	examOK(c, res)
}

func (a *OnlineExamAPI) webcamConsent(c *gin.Context) {
	user := a.requireRoles(c, []string{"STUDENT"})
	if user == nil {
		return
	}
	body := a.readBody(c, 1<<20)
	attemptID := paramID(c, "id")
	if !a.guardRun(c, user, attemptID, body) {
		return
	}
	var in struct {
		DeviceHash string `json:"deviceHash"`
	}
	_ = json.Unmarshal(body, &in)
	if err := a.Svc.RecordWebcamConsent(c.Request.Context(), user, attemptID, in.DeviceHash, OpsClientIP(c)); err != nil {
		examFail(c, err)
		return
	}
	examOK(c, gin.H{"consented": true})
}

func (a *OnlineExamAPI) webcamShot(c *gin.Context) {
	user := a.requireRoles(c, []string{"STUDENT"})
	if user == nil {
		return
	}
	attemptID := paramID(c, "id")
	// SEB guard on the raw multipart body (reference behavior).
	raw := a.readBody(c, 2<<20)
	if !a.guardRun(c, user, attemptID, raw) {
		return
	}
	c.Request.Body = io.NopCloser(strings.NewReader(string(raw)))
	file, header, err := c.Request.FormFile("file")
	if err != nil {
		examFail(c, fmt.Errorf("تصویر انتخاب نشده است."))
		return
	}
	defer file.Close()
	data, _ := io.ReadAll(file)
	mime := header.Header.Get("Content-Type")
	id, skipped, err := a.Svc.SaveWebcamShot(c.Request.Context(), user, attemptID, data, mime, c.PostForm("trigger"))
	if err != nil {
		examFail(c, err)
		return
	}
	examOK(c, gin.H{"id": id, "skipped": skipped})
}

func (a *OnlineExamAPI) uploadAnswer(c *gin.Context) {
	user := a.requireRoles(c, []string{"STUDENT"})
	if user == nil {
		return
	}
	attemptID := paramID(c, "id")
	raw := a.readBody(c, (4<<20)+(512<<10))
	if !a.guardRun(c, user, attemptID, raw) {
		return
	}
	c.Request.Body = io.NopCloser(strings.NewReader(string(raw)))
	file, header, err := c.Request.FormFile("file")
	if err != nil {
		examFail(c, fmt.Errorf("فایل انتخاب نشده است."))
		return
	}
	defer file.Close()
	data, _ := io.ReadAll(file)
	aqID, _ := strconv.ParseInt(c.PostForm("attemptQuestionId"), 10, 64)
	fileID, url, err := a.Svc.UploadAnswerFile(c.Request.Context(), user, attemptID, aqID, data,
		header.Header.Get("Content-Type"))
	if err != nil {
		examFail(c, err)
		return
	}
	examOK(c, gin.H{"fileId": fileID, "url": url, "name": header.Filename})
}

func (a *OnlineExamAPI) sebConfig(c *gin.Context) {
	user := a.requireRoles(c, []string{"STUDENT"})
	if user == nil {
		return
	}
	examID, _ := strconv.ParseInt(c.Query("exam"), 10, 64)
	attemptID, _ := strconv.ParseInt(c.Query("attempt"), 10, 64)
	origin := a.requestURL(c)
	if idx := strings.Index(origin[8:], "/"); idx >= 0 {
		origin = origin[:8+idx]
	}
	xml, filename, err := a.Svc.IssueSebConfig(c.Request.Context(), user, origin, examID, attemptID)
	if err != nil {
		examFail(c, err)
		return
	}
	c.Header("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, filename))
	c.Header("Cache-Control", "no-store")
	c.Header("X-Content-Type-Options", "nosniff")
	c.Data(http.StatusOK, "application/octet-stream", []byte(xml))
}

// examFile streams an answer/webcam file through the app (api/exam/file):
// session auth, key↔record validation and owner/professor/admin authz in
// the service; errors keep the Next {error} shape and status codes.
func (a *OnlineExamAPI) examFile(c *gin.Context) {
	token := session.ReadToken(parseCookies(c.Request))
	user, _ := a.Store.Get(c.Request.Context(), token, false)
	if token == "" || user == nil {
		c.Header("Cache-Control", "no-store")
		c.JSON(http.StatusUnauthorized, gin.H{"error": "برای دسترسی به این فایل باید وارد سامانه شوید."})
		return
	}
	f, err := a.Svc.ExamFileByKey(c.Request.Context(), user, c.Query("key"))
	if err != nil {
		status := http.StatusServiceUnavailable
		if fe, ok := err.(*onlineexam.ExamFileError); ok {
			status = fe.Status
		}
		c.Header("Cache-Control", "no-store")
		c.JSON(status, gin.H{"error": err.Error()})
		return
	}
	disposition := "attachment"
	if f.Inline {
		disposition = "inline"
	}
	c.Header("Content-Disposition", disposition+"; filename*=UTF-8''"+url.PathEscape(f.FileName))
	c.Header("X-Content-Type-Options", "nosniff")
	c.Header("Cache-Control", "no-store")
	c.Data(http.StatusOK, f.ContentType, f.Data)
}

// ── Webcam purge cron ──

func (a *OnlineExamAPI) webcamPurgeStatus(c *gin.Context) {
	c.JSON(http.StatusOK, gin.H{"ok": true, "hint": "اجرای واقعی پاکسازی فقط با POST انجام می‌شود."})
}

func (a *OnlineExamAPI) webcamPurge(c *gin.Context) {
	ctx := c.Request.Context()
	if a.Limiter != nil {
		allowed, _, err := a.Limiter.Allow(ctx, "cron:exam-webcam-purge:"+OpsClientIP(c), 20, 60)
		if err == nil && !allowed {
			c.JSON(http.StatusTooManyRequests, gin.H{"ok": false, "error": "تعداد درخواست‌ها بیش از حد مجاز است."})
			return
		}
	}
	expected := ""
	if a.Settings != nil {
		expected, _ = a.Settings.Get(ctx, "EXAM_WEBCAM_CRON_SECRET")
	}
	if expected == "" || !cron.SecretMatches(c.GetHeader("x-cron-secret"), expected) {
		c.JSON(http.StatusForbidden, gin.H{"ok": false, "error": "دسترسی غیرمجاز"})
		return
	}
	scanned, removed, failed, err := a.Svc.PurgeExpiredWebcamShots(ctx, 200)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"ok": false, "error": "پاکسازی تصاویر وب‌کم ناموفق بود."})
		return
	}
	examOK(c, gin.H{"scanned": scanned, "removed": removed, "failed": failed})
}

func (a *OnlineExamAPI) applyGradeSyncs(c *gin.Context) {
	user := a.requireRoles(c, onlineexam.PrivilegedRoles)
	if user == nil {
		return
	}
	res, err := a.Svc.ApplyPendingGradeSyncs(c.Request.Context(), user, paramID(c, "id"))
	if err != nil {
		examFail(c, err)
		return
	}
	examOK(c, res)
}
func (a *OnlineExamAPI) reviewSheet(c *gin.Context) {
	user := a.requireRoles(c, []string{"STUDENT"})
	if user == nil {
		return
	}
	sheet, err := a.Svc.StudentReviewSheet(c.Request.Context(), user, paramID(c, "id"))
	if err != nil {
		examFail(c, err)
		return
	}
	examOK(c, sheet)
}
