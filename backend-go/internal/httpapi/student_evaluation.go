// ═══ Student course evaluation submit (cluster B) ═══
// Port of upstream student/exam-card/actions.ts submitCourseEvaluationAction.
package httpapi

import (
	"net/http"

	"github.com/gin-gonic/gin"

	"backend-go/internal/student"
)

func (a *StudentAPI) submitCourseEvaluation(c *gin.Context) {
	user := a.requireStudent(c)
	if user == nil {
		return
	}
	var body struct {
		EnrollmentID int64                           `json:"enrollmentId"`
		Payload      student.CourseEvaluationPayload `json:"payload"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "داده‌های ارزشیابی نامعتبر است."})
		return
	}
	responseID, err := a.Svc.SubmitCourseEvaluation(c.Request.Context(), user.ID, body.EnrollmentID, body.Payload)
	if err != nil {
		// User-facing Persian errors (window closed, already evaluated, …)
		// are returned verbatim, like upstream's {ok:false,error} result.
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": gin.H{"responseId": responseID}})
}
