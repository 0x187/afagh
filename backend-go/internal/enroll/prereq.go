// ═══ Prerequisite/corequisite — port of enroll-engine/prereqs.ts + equivalence-expand.ts ═══
package enroll

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5/pgxpool"
)

// LogicCondition one condition in the logic tree. Non-course leaves:
// {unitsPassed: 47} / {minSemester: 7} (legacy جدول دروس).
type LogicCondition struct {
	Course      *string          `json:"course,omitempty"`
	MinGrade    *float64         `json:"minGrade,omitempty"`
	UnitsPassed *float64         `json:"unitsPassed,omitempty"`
	MinSemester *float64         `json:"minSemester,omitempty"`
	Operator    string           `json:"operator,omitempty"`
	Conditions  []LogicCondition `json:"conditions,omitempty"`
}

// EvalContext is the context for non-course leaves.
type EvalContext struct {
	UnitsPassed float64
	SemesterNo  int
}

// EvaluateLogicTree port of evaluateLogicTree — nested AND/OR.
func EvaluateLogicTree(node *LogicCondition, passed map[string]float64) (bool, []string) {
	return EvaluateLogicTreeCtx(node, passed, EvalContext{})
}

// EvaluateLogicTreeCtx is evaluateLogicTree with the units/semester context.
func EvaluateLogicTreeCtx(node *LogicCondition, passed map[string]float64, ctx EvalContext) (bool, []string) {
	if node == nil {
		return true, nil
	}
	type res struct {
		ok      bool
		missing []string
	}
	results := make([]res, 0, len(node.Conditions))
	for i := range node.Conditions {
		c := &node.Conditions[i]
		if c.Course != nil {
			grade, ok := passed[*c.Course]
			pass := ok && (c.MinGrade == nil || grade >= *c.MinGrade)
			r := res{ok: pass}
			if !pass {
				r.missing = []string{*c.Course}
			}
			results = append(results, r)
			continue
		}
		if c.Operator != "" {
			ok, missing := EvaluateLogicTreeCtx(c, passed, ctx)
			results = append(results, res{ok: ok, missing: missing})
			continue
		}
		if c.UnitsPassed != nil {
			ok := ctx.UnitsPassed >= *c.UnitsPassed
			r := res{ok: ok}
			if !ok {
				r.missing = []string{fmt.Sprintf("حداقل %s واحد پاس‌کرده", faNum(*c.UnitsPassed))}
			}
			results = append(results, r)
			continue
		}
		if c.MinSemester != nil {
			sem := ctx.SemesterNo
			if sem == 0 {
				sem = 1
			}
			ok := float64(sem) >= *c.MinSemester
			r := res{ok: ok}
			if !ok {
				r.missing = []string{fmt.Sprintf("حداقل ترم %s", faNum(*c.MinSemester))}
			}
			results = append(results, r)
			continue
		}
		results = append(results, res{ok: true})
	}
	op := node.Operator
	if op == "" {
		op = "AND"
	}
	if op == "OR" {
		any := false
		allMissing := true
		missing := []string{}
		for _, r := range results {
			if r.ok {
				any = true
			}
			if r.ok {
				allMissing = false
			}
			missing = append(missing, r.missing...)
		}
		if any {
			return true, nil
		}
		if allMissing {
			return false, missing
		}
		return false, nil
	}
	all := true
	missing := []string{}
	for _, r := range results {
		if !r.ok {
			all = false
			missing = append(missing, r.missing...)
		}
	}
	return all, missing
}

// FormatPrereq port of formatPrereq — human-readable label for the UI.
func FormatPrereq(node *LogicCondition, titles map[string]string) string {
	if node == nil || len(node.Conditions) == 0 {
		return ""
	}
	joiner := " و "
	if node.Operator == "OR" {
		joiner = " یا "
	}
	parts := []string{}
	for i := range node.Conditions {
		c := &node.Conditions[i]
		if c.Course != nil {
			if t, ok := titles[*c.Course]; ok && t != "" {
				parts = append(parts, t)
			} else {
				parts = append(parts, *c.Course)
			}
			continue
		}
		if c.Operator != "" {
			if inner := FormatPrereq(c, titles); inner != "" {
				parts = append(parts, "("+inner+")")
			}
			continue
		}
		if c.UnitsPassed != nil {
			parts = append(parts, fmt.Sprintf("گذراندن %s واحد", faNum(*c.UnitsPassed)))
			continue
		}
		if c.MinSemester != nil {
			parts = append(parts, fmt.Sprintf("حداقل ترم %s", faNum(*c.MinSemester)))
		}
	}
	out := ""
	for i, p := range parts {
		if i > 0 {
			out += joiner
		}
		out += p
	}
	return out
}

// PrereqContext student prerequisite context.
type PrereqContext struct {
	Passed            map[string]float64
	RuleByCourse      map[int64]*LogicCondition
	CoreqRuleByCourse map[int64]*LogicCondition
	// Attempted: course codes with a failed attempt (FINALIZED
	// non-passing/no grade, or DROPPED) — PREREQ_FAIL_POLICY input.
	Attempted      map[string]bool
	Titles         map[string]string
	DefaultPassing float64
	UnitsPassed    float64
	SemesterNo     int
}

// EvalCtx is the EvalContext view of this context.
func (p *PrereqContext) EvalCtx() EvalContext {
	return EvalContext{UnitsPassed: p.UnitsPassed, SemesterNo: p.SemesterNo}
}

// EvaluateCoreqTree ports evaluateCoreqTree: a course leaf is satisfied
// when its code is present this term; non-course leaves always pass.
// Returns ok + missing groups (each group = alternatives).
func EvaluateCoreqTree(node *LogicCondition, presentCodes map[string]bool) (bool, [][]string) {
	if node == nil {
		return true, nil
	}
	type res struct {
		ok     bool
		groups [][]string
	}
	results := []res{}
	for i := range node.Conditions {
		c := &node.Conditions[i]
		if c.Course != nil {
			if presentCodes[*c.Course] {
				results = append(results, res{ok: true})
			} else {
				results = append(results, res{ok: false, groups: [][]string{{*c.Course}}})
			}
			continue
		}
		if c.Operator != "" {
			ok, groups := EvaluateCoreqTree(c, presentCodes)
			results = append(results, res{ok: ok, groups: groups})
			continue
		}
		results = append(results, res{ok: true})
	}
	op := strings.ToUpper(node.Operator)
	if op == "" {
		op = "AND"
	}
	if op == "AND" {
		all := true
		groups := [][]string{}
		for _, r := range results {
			if !r.ok {
				all = false
			}
			groups = append(groups, r.groups...)
		}
		return all, groups
	}
	for _, r := range results {
		if r.ok {
			return true, nil
		}
	}
	flat := []string{}
	for _, r := range results {
		for _, g := range r.groups {
			flat = append(flat, g...)
		}
	}
	return false, [][]string{flat}
}

// BuildPrereqContext port of buildPrereqContext.
func BuildPrereqContext(ctx context.Context, pool *pgxpool.Pool, studentID int64) (*PrereqContext, error) {
	var degreeLevelID *int64
	var currentTermNo *int
	_ = pool.QueryRow(ctx, `select "degreeLevelId", "currentTermNo" from students where id = $1`, studentID).Scan(&degreeLevelID, &currentTermNo)
	defaultPassing := 10.0
	if degreeLevelID != nil {
		var v float64
		if err := pool.QueryRow(ctx, `select coalesce("defaultPassingGrade",10) from degree_level_configs where id = $1`, *degreeLevelID).Scan(&v); err == nil && v > 0 {
			defaultPassing = v
		}
	}

	// Rules: passing-grade override + logic tree.
	rows, err := pool.Query(ctx, `
		select "courseId", "syllabusId", "ruleType", coalesce("logicTree",''),
		       "customPassingGrade"
		  from course_rules`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	type rule struct {
		courseID   int64
		syllabusID *int64
		ruleType   string
		tree       string
		custom     *float64
	}
	allRules := []rule{}
	for rows.Next() {
		var r rule
		if err := rows.Scan(&r.courseID, &r.syllabusID, &r.ruleType, &r.tree, &r.custom); err != nil {
			return nil, err
		}
		allRules = append(allRules, r)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	overrides := map[int64]float64{}
	for _, r := range allRules {
		if r.custom != nil {
			if _, ok := overrides[r.courseID]; !ok {
				overrides[r.courseID] = *r.custom
			}
		}
	}

	resolvedVersion, err := ResolveStudentCurriculum(ctx, pool, studentID)
	if err != nil {
		return nil, err
	}
	var versionID *int64
	if resolvedVersion != nil {
		versionID = &resolvedVersion.ID
	}

	globalRule := map[int64]*LogicCondition{}
	scopedRule := map[int64]*LogicCondition{}
	for _, r := range allRules {
		if r.ruleType != "PREREQ" || r.tree == "" {
			continue
		}
		var node LogicCondition
		if err := json.Unmarshal([]byte(r.tree), &node); err != nil {
			continue
		}
		if r.syllabusID == nil {
			if _, ok := globalRule[r.courseID]; !ok {
				cp := node
				globalRule[r.courseID] = &cp
			}
		} else if versionID != nil && *r.syllabusID == *versionID {
			if _, ok := scopedRule[r.courseID]; !ok {
				cp := node
				scopedRule[r.courseID] = &cp
			}
		}
	}
	ruleByCourse := map[int64]*LogicCondition{}
	for k, v := range globalRule {
		ruleByCourse[k] = v
	}
	for k, v := range scopedRule {
		ruleByCourse[k] = v
	}

	// Corequisite (COREQ) rules: same effective-rule selection, separate map
	// so the soft prereq error and hard coreq error stay distinguishable.
	globalCoreq := map[int64]*LogicCondition{}
	scopedCoreq := map[int64]*LogicCondition{}
	for _, r := range allRules {
		if r.ruleType != "COREQ" || r.tree == "" {
			continue
		}
		var node LogicCondition
		if err := json.Unmarshal([]byte(r.tree), &node); err != nil {
			continue
		}
		if r.syllabusID == nil {
			if _, ok := globalCoreq[r.courseID]; !ok {
				cp := node
				globalCoreq[r.courseID] = &cp
			}
		} else if versionID != nil && *r.syllabusID == *versionID {
			cp := node
			scopedCoreq[r.courseID] = &cp
		}
	}
	coreqRuleByCourse := map[int64]*LogicCondition{}
	for k, v := range globalCoreq {
		coreqRuleByCourse[k] = v
	}
	for k, v := range scopedCoreq {
		coreqRuleByCourse[k] = v
	}

	// Passed courses.
	prows, err := pool.Query(ctx, `
		select c.code, c.id, e.status, e."gradeValue", e."gradeStatus", c."gradingType", c.units
		  from enrollments e
		  join course_offerings o on o.id = e."offeringId"
		  join courses c on c.id = o."courseId"
		 where e."studentId" = $1`, studentID)
	if err != nil {
		return nil, err
	}
	defer prows.Close()
	passed := map[string]float64{}
	attempted := map[string]bool{}
	unitsOf := map[string]float64{}
	for prows.Next() {
		var code string
		var courseID int64
		var enrollStatus string
		var grade *float64
		var gradeStatus, gradingType *string
		var units *float64
		if err := prows.Scan(&code, &courseID, &enrollStatus, &grade, &gradeStatus, &gradingType, &units); err != nil {
			return nil, err
		}
		if _, seen := unitsOf[code]; !seen && units != nil {
			unitsOf[code] = *units
		}
		passing := defaultPassing
		if v, ok := overrides[courseID]; ok {
			passing = v
		}
		isPass := func(g float64) bool {
			if gradingType != nil && *gradingType == "DESCRIPTIVE" {
				return g == 1
			}
			return g >= passing
		}
		if gradeStatus != nil && *gradeStatus == "FINALIZED" && grade != nil && isPass(*grade) {
			if !hasKey(passed, code) || passed[code] < *grade {
				passed[code] = *grade
			}
		}
		// Attempt history for PREREQ_FAIL_POLICY: DROPPED, or FINALIZED
		// with a non-passing/absent grade.
		switch {
		case enrollStatus == "DROPPED":
			attempted[code] = true
		case gradeStatus != nil && *gradeStatus == "FINALIZED" && (grade == nil || !isPass(*grade)):
			attempted[code] = true
		}
	}
	if err := prows.Err(); err != nil {
		return nil, err
	}
	// Passed units are summed before equivalence expansion so an
	// equivalent course is never double-counted.
	unitsPassed := 0.0
	for code := range passed {
		unitsPassed += unitsOf[code]
	}
	semesterNo := 1
	if currentTermNo != nil && *currentTermNo > 0 {
		semesterNo = *currentTermNo
	}

	// Titles + equivalent-cluster members.
	crows, err := pool.Query(ctx, `select coalesce(code,''), coalesce(title,''), "clusterId" from courses`)
	if err != nil {
		return nil, err
	}
	defer crows.Close()
	titles := map[string]string{}
	members := []equivalenceMember{}
	for crows.Next() {
		var code, title string
		var clusterID *int64
		if err := crows.Scan(&code, &title, &clusterID); err != nil {
			return nil, err
		}
		titles[code] = title
		if clusterID != nil {
			members = append(members, equivalenceMember{clusterCode: *clusterID, code: code})
		}
	}
	if err := crows.Err(); err != nil {
		return nil, err
	}

	return &PrereqContext{
		Passed:            expandPassedWithEquivalents(passed, members),
		RuleByCourse:      ruleByCourse,
		CoreqRuleByCourse: coreqRuleByCourse,
		Attempted:         attempted,
		Titles:            titles,
		DefaultPassing:    defaultPassing,
		UnitsPassed:       unitsPassed,
		SemesterNo:        semesterNo,
	}, nil
}

func hasKey(m map[string]float64, k string) bool {
	_, ok := m[k]
	return ok
}

// expandPassedWithEquivalents port of equivalence-expand.ts.
type equivalenceMember struct {
	clusterCode int64
	code        string
}

func expandPassedWithEquivalents(passed map[string]float64, members []equivalenceMember) map[string]float64 {
	groups := map[int64][]string{}
	for _, m := range members {
		groups[m.clusterCode] = append(groups[m.clusterCode], m.code)
	}
	out := map[string]float64{}
	for k, v := range passed {
		out[k] = v
	}
	for _, codes := range groups {
		if len(codes) < 2 {
			continue
		}
		var best *float64
		for _, code := range codes {
			if g, ok := out[code]; ok && (best == nil || g > *best) {
				v := g
				best = &v
			}
		}
		if best == nil {
			continue
		}
		for _, code := range codes {
			if g, ok := out[code]; ok && g >= *best {
				continue
			}
			out[code] = *best
		}
	}
	return out
}
