// ═══ Teaching coefficients + calculation rules endpoints ═══
//
// Port of upstream api/admin/payroll/coefficients and calculation-rules:
// reads ADMIN/EDU_EXPERT, writes ADMIN-only, university-scoped in the service.
package httpapi

import (
	"net/http"

	"github.com/gin-gonic/gin"

	"backend-go/internal/payroll"
)

var payrollCoefViewRoles = []string{"ADMIN", "EDU_EXPERT"}

func (a *PayrollAPI) payrollCoefficients(c *gin.Context) {
	user := a.requireRoles(c, payrollCoefViewRoles)
	if user == nil {
		return
	}
	uniID := a.Admin.UniversityID(c.Request.Context(), user, a.uniCookie(c))
	rows, err := a.Engine.ListTeachingCoefficients(c.Request.Context(), uniID)
	if err != nil {
		a.payrollFail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": gin.H{"coefficients": rows}})
}

func (a *PayrollAPI) payrollCoefficientSave(c *gin.Context) {
	user := a.requireRoles(c, []string{"ADMIN"})
	if user == nil {
		return
	}
	var body struct {
		RuleName   string  `json:"ruleName"`
		Multiplier float64 `json:"multiplier"`
		// UpdateOnly mirrors updateTeachingCoefficientAction (row must exist);
		// the default is the upsert action / POST route.
		UpdateOnly bool `json:"updateOnly"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "پارامتر‌های نامعتبر"})
		return
	}
	uniID := a.Admin.UniversityID(c.Request.Context(), user, a.uniCookie(c))
	var err error
	if body.UpdateOnly {
		err = a.Engine.UpdateTeachingCoefficient(c.Request.Context(), uniID, body.RuleName, body.Multiplier)
	} else {
		err = a.Engine.UpsertTeachingCoefficient(c.Request.Context(), uniID, body.RuleName, body.Multiplier)
	}
	if err != nil {
		a.payrollFail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func (a *PayrollAPI) payrollCoefficientDelete(c *gin.Context) {
	user := a.requireRoles(c, []string{"ADMIN"})
	if user == nil {
		return
	}
	var body struct {
		ID int64 `json:"id"`
	}
	if err := c.ShouldBindJSON(&body); err != nil || body.ID <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "شناسهٔ نامعتبر است."})
		return
	}
	uniID := a.Admin.UniversityID(c.Request.Context(), user, a.uniCookie(c))
	if err := a.Engine.DeleteTeachingCoefficient(c.Request.Context(), uniID, body.ID); err != nil {
		a.payrollFail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func (a *PayrollAPI) payrollCalculationRules(c *gin.Context) {
	user := a.requireRoles(c, payrollCoefViewRoles)
	if user == nil {
		return
	}
	uniID := a.Admin.UniversityID(c.Request.Context(), user, a.uniCookie(c))
	// Upstream lists active rules; ?all=1 also returns inactive ones.
	rows, err := a.Engine.ListCalculationRules(c.Request.Context(), uniID, c.Query("all") != "1")
	if err != nil {
		a.payrollFail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": gin.H{"rules": rows}})
}

func (a *PayrollAPI) payrollCalculationRuleCreate(c *gin.Context) {
	user := a.requireRoles(c, []string{"ADMIN"})
	if user == nil {
		return
	}
	var body payroll.CalculationRuleInput
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "داده ورودی معتبر نیست."})
		return
	}
	uniID := a.Admin.UniversityID(c.Request.Context(), user, a.uniCookie(c))
	id, err := a.Engine.CreateCalculationRule(c.Request.Context(), uniID, body)
	if err != nil {
		a.payrollFail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "data": gin.H{"id": id}})
}

func (a *PayrollAPI) payrollCalculationRuleUpdate(c *gin.Context) {
	user := a.requireRoles(c, []string{"ADMIN"})
	if user == nil {
		return
	}
	var body struct {
		ID int64 `json:"id"`
		payroll.CalculationRuleInput
	}
	if err := c.ShouldBindJSON(&body); err != nil || body.ID <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "شناسهٔ نامعتبر است."})
		return
	}
	uniID := a.Admin.UniversityID(c.Request.Context(), user, a.uniCookie(c))
	if err := a.Engine.UpdateCalculationRule(c.Request.Context(), uniID, body.ID, body.CalculationRuleInput); err != nil {
		a.payrollFail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func (a *PayrollAPI) payrollCalculationRuleDelete(c *gin.Context) {
	user := a.requireRoles(c, []string{"ADMIN"})
	if user == nil {
		return
	}
	var body struct {
		ID int64 `json:"id"`
	}
	if err := c.ShouldBindJSON(&body); err != nil || body.ID <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"ok": false, "error": "شناسهٔ نامعتبر است."})
		return
	}
	uniID := a.Admin.UniversityID(c.Request.Context(), user, a.uniCookie(c))
	if err := a.Engine.DeleteCalculationRule(c.Request.Context(), uniID, body.ID); err != nil {
		a.payrollFail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}
