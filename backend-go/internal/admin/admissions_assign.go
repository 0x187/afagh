// ═══ Admissions: staging decision, student-number assignment, final
// registration (cluster B) ═══
//
// Port of upstream admin/admissions/actions.ts (setStagingDecisionAction,
// assignStudentNumbersAction, finalRegisterStudentsAction,
// listExistingForStagingAction), lib/admissions-engine.ts
// (assignStudentNumbers, finalRegisterStudents, assignCodeAtSeq,
// checkFormulaUniqueness, findExistingRecordsForStaging),
// lib/student-id-formula.ts, lib/entry-methods.ts and
// lib/admissions-dedupe.ts.
//
// The flow is two-step, unlike the legacy ImportStaged shortcut:
// RESOLVED --assign--> NUMBER_ASSIGNED (user + student created, code
// issued) --final--> IMPORTED. Each staging row is its own transaction;
// one row's failure never rolls back the rest of the batch.
package admin

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strconv"
	"strings"

	"github.com/jackc/pgx/v5"

	"backend-go/internal/authn"
	"backend-go/internal/fa"
	"backend-go/internal/jalali"
	"backend-go/internal/pii"
)

// ── entry methods (entry-methods.ts) ──

// EntryMethods are the accepted acceptanceType values, in UI order.
var EntryMethods = []string{
	"قبولی کنکور سراسری",
	"کنکور سراسری",
	"بدون آزمون - سوابق تحصیلی",
	"انتقالی",
	"اتباع خارجی",
	"دوره آزاد",
}

// IsEntryMethod reports whether v is a known entry method.
func IsEntryMethod(v string) bool {
	for _, m := range EntryMethods {
		if m == v {
			return true
		}
	}
	return false
}

// ── student-id formula engine (student-id-formula.ts) ──

var formulaTokenKeys = map[string]bool{
	"Year": true, "DegreeCode": true, "MajorCode": true, "Seq": true,
	"QuotaCode": true, "UniversityCode": true, "Gender": true,
	"Province": true, "Settlement": true, "DiplomaCode": true, "TermCode": true,
}

var formulaTokenLabels = map[string]string{
	"Year": "سال ورود", "DegreeCode": "کد مقطع", "MajorCode": "کد رشته",
	"Seq": "شماره سریال", "QuotaCode": "کد سهمیه", "UniversityCode": "کد دانشگاه",
	"Gender": "جنسیت", "Province": "کد استان", "Settlement": "بومی/غیربومی",
	"DiplomaCode": "کد دیپلم", "TermCode": "ترم ورود",
}

var formulaTokenRe = regexp.MustCompile(`\{([A-Za-z]+):(\d+)\}`)
var formulaBlockRe = regexp.MustCompile(`\{([^{}]*)\}`)
var formulaInnerRe = regexp.MustCompile(`^([A-Za-z]+):(\d+)$`)

// DegreeCodeFor maps a degree-level code (BS/MS/PHD) to its digit.
func DegreeCodeFor(code string) string {
	switch strings.ToUpper(strings.TrimSpace(code)) {
	case "MS":
		return "2"
	case "PHD":
		return "3"
	}
	return "1"
}

// ValidateStudentIDFormula ports validateFormula (syntax only).
func ValidateStudentIDFormula(formula string) []string {
	errs := []string{}
	for _, b := range formulaBlockRe.FindAllString(formula, -1) {
		inner := b[1 : len(b)-1]
		m := formulaInnerRe.FindStringSubmatch(inner)
		if m == nil {
			errs = append(errs, fmt.Sprintf("قالب نامعتبر: %s (باید {نام:عرض} باشد)", b))
			continue
		}
		if !formulaTokenKeys[m[1]] {
			errs = append(errs, fmt.Sprintf("متغیر ناشناخته: {%s:%s}", m[1], m[2]))
		}
		if w, _ := strconv.Atoi(m[2]); w <= 0 {
			errs = append(errs, fmt.Sprintf("عرض باید عددی مثبت باشد: {%s:%s}", m[1], m[2]))
		}
	}
	if strings.Count(formula, "{") != strings.Count(formula, "}") {
		errs = append(errs, "براکت‌های { و } نامتعادل هستند")
	}
	return errs
}

// ApplyStudentIDFormula ports applyFormula. Only {Year} may truncate from
// the left; a missing value or an over-wide value is an explicit error,
// never silently fabricated/shortened.
func ApplyStudentIDFormula(formula string, vars map[string]string) (string, []string) {
	errs := []string{}
	result := formulaTokenRe.ReplaceAllStringFunc(formula, func(m string) string {
		sub := formulaTokenRe.FindStringSubmatch(m)
		key, wStr := sub[1], sub[2]
		width, _ := strconv.Atoi(wStr)
		if !formulaTokenKeys[key] {
			errs = append(errs, fmt.Sprintf("متغیر ناشناخته: {%s:%s}", key, wStr))
			return m
		}
		raw := vars[key]
		if raw == "" {
			errs = append(errs, fmt.Sprintf(
				"مقدار «%s» برای این ردیف در دسترس نیست — یا فرمول را عوض کنید یا دادهٔ منبع را کامل کنید.",
				formulaTokenLabels[key]))
			return strings.Repeat("?", width)
		}
		if len(raw) > width {
			if key == "Year" {
				return raw[len(raw)-width:]
			}
			errs = append(errs, fmt.Sprintf(
				"مقدار {%s:%d} از عرض %d رقم بلندتر است («%s») — عرض را در فرمول زیاد کنید.",
				key, width, width, raw))
			return raw
		}
		return strings.Repeat("0", width-len(raw)) + raw
	})
	// Leftover malformed braces that the token regex did not match.
	leftoverRe := regexp.MustCompile(`\{[^{}]*\}?|\}[^{}]*\}`)
	for _, piece := range leftoverRe.FindAllString(result, -1) {
		if !regexp.MustCompile(`^\{[A-Za-z]+:\d+\}$`).MatchString(piece) {
			errs = append(errs, fmt.Sprintf("قالب نامعتبر: %q (باید {نام:عرض} باشد)", piece))
		}
	}
	return result, errs
}

// RenderStudentCode ports renderStudentCode.
func RenderStudentCode(formula string, entryYear int, degreeCode, majorCode string, seq, quotaCode int, extra map[string]string) (string, []string) {
	if strings.TrimSpace(majorCode) == "" {
		majorCode = "412"
	}
	if quotaCode <= 0 {
		quotaCode = 1
	}
	vars := map[string]string{
		"Year":           strconv.Itoa(entryYear),
		"DegreeCode":     DegreeCodeFor(degreeCode),
		"MajorCode":      majorCode,
		"Seq":            strconv.Itoa(seq),
		"QuotaCode":      strconv.Itoa(quotaCode),
		"UniversityCode": "",
	}
	for k, v := range extra {
		vars[k] = v
	}
	return ApplyStudentIDFormula(formula, vars)
}

var seqTokenRe = regexp.MustCompile(`\{Seq:(\d+)\}`)

// SeqWidth returns the {Seq:n} width, or 0 when absent.
func SeqWidth(formula string) int {
	m := seqTokenRe.FindStringSubmatch(formula)
	if m == nil {
		return 0
	}
	w, _ := strconv.Atoi(m[1])
	return w
}

// ── dedupe (admissions-dedupe.ts) ──

// ExistingProfileCandidate is an ACTIVE student profile of the same user.
type ExistingProfileCandidate struct {
	ID          int64
	StudentCode string
	MajorID     *int64
	MajorName   *string
}

// PickExistingProfile ports pickExistingProfile: exact major id first,
// then normalized major name. Nil means a genuinely new admission.
func PickExistingProfile(candidates []ExistingProfileCandidate, majorID *int64, majorName string) (*ExistingProfileCandidate, string) {
	if majorID != nil {
		for i := range candidates {
			if candidates[i].MajorID != nil && *candidates[i].MajorID == *majorID {
				return &candidates[i], "same-major-id"
			}
		}
	}
	wanted := fa.NormalizeFa(majorName)
	if wanted == "" {
		return nil, ""
	}
	for i := range candidates {
		if candidates[i].MajorName != nil && fa.NormalizeFa(*candidates[i].MajorName) == wanted {
			return &candidates[i], "same-major-name"
		}
	}
	return nil, ""
}

// ── staging scope guard (assertStagingScope) ──

func cleanStagingIDs(ids []int64) []int64 {
	seen := map[int64]bool{}
	out := []int64{}
	for _, id := range ids {
		if id > 0 && !seen[id] {
			seen[id] = true
			out = append(out, id)
		}
	}
	return out
}

// assertStagingScope verifies every id exists and belongs to uniID (or is
// global). Without it, stagingIds could be tampered with to number/cancel
// another university's rows (multi-tenant IDOR).
func (s *Service) assertStagingScope(ctx context.Context, uniID int64, ids []int64) ([]int64, error) {
	clean := cleanStagingIDs(ids)
	if len(clean) == 0 {
		return nil, errors.New("ردیفی برای پردازش انتخاب نشده است.")
	}
	rows, err := s.DB.Pool.Query(ctx,
		`select id, "universityId" from admissions_staging where id = any($1)`, clean)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	found := 0
	for rows.Next() {
		var id int64
		var rowUni *int64
		if err := rows.Scan(&id, &rowUni); err != nil {
			return nil, err
		}
		found++
		if rowUni != nil && *rowUni != uniID {
			return nil, errors.New("ردیفی متعلق به دانشگاه دیگری است.")
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if found != len(clean) {
		return nil, errors.New("برخی ردیف‌ها یافت نشدند.")
	}
	return clean, nil
}

// ── staging decision ──

// StagingDecisionTarget maps a decision to the resulting status/note.
// Pure, for tests. mappedMajorID decides RESOLVED vs PENDING_MAPPING for
// the non-REJECT decisions (upstream always wrote RESOLVED, which left
// unmapped rows "ready" yet unassignable).
func StagingDecisionTarget(decision string, mappedMajorID *int64) (status string, note *string, err error) {
	resolved := "RESOLVED"
	if mappedMajorID == nil {
		resolved = "PENDING_MAPPING"
	}
	str := func(v string) *string { return &v }
	switch decision {
	case "REJECT":
		return "REJECTED", str("REJECTED_BY_ADMIN"), nil
	case "ALLOW_DUPLICATE":
		return resolved, str("ALLOW_DUPLICATE"), nil
	case "REPLACE":
		return resolved, str("REPLACED"), nil
	case "CLEAR":
		return resolved, nil, nil
	}
	return "", nil, errors.New("تصمیم نامعتبر است.")
}

// SetStagingDecision ports setStagingDecisionAction. Safety deviation:
// upstream applied the decision to a row in ANY status (including
// IMPORTED/NUMBER_ASSIGNED, corrupting a completed admission). Here a
// decision is only accepted before numbering.
func (s *Service) SetStagingDecision(ctx context.Context, uniID, stagingID int64, decision string) error {
	if _, err := s.assertStagingScope(ctx, uniID, []int64{stagingID}); err != nil {
		return err
	}
	var status *string
	var mappedMajorID *int64
	var studentID *int64
	err := s.DB.Pool.QueryRow(ctx, `
		select status, "mappedMajorId", "studentId" from admissions_staging where id = $1`, stagingID).
		Scan(&status, &mappedMajorID, &studentID)
	if err != nil {
		return err
	}
	st := ""
	if status != nil {
		st = *status
	}
	if st == "IMPORTED" || st == "NUMBER_ASSIGNED" || studentID != nil {
		return errors.New("برای ردیفی که شماره صادر یا ثبت قطعی شده، تصمیم پذیرش قابل تغییر نیست؛ ابتدا برگشت مرحله انجام دهید.")
	}
	nextStatus, note, err := StagingDecisionTarget(decision, mappedMajorID)
	if err != nil {
		return err
	}
	_, err = s.DB.Pool.Exec(ctx, `
		update admissions_staging set status = $2, "decisionNote" = $3 where id = $1`,
		stagingID, nextStatus, note)
	return err
}

// ── existing profiles for the decision UI ──

// ExistingStagingProfile is one already-existing student profile.
type ExistingStagingProfile struct {
	StudentCode     string  `json:"studentCode"`
	MajorID         *int64  `json:"majorId"`
	MajorName       *string `json:"majorName"`
	EntryYear       int     `json:"entryYear"`
	EntryTerm       int     `json:"entryTerm"`
	Status          string  `json:"status"`
	AdmissionSource *string `json:"admissionSource"`
	AcceptanceType  *string `json:"acceptanceType"`
}

// ExistingForStagingItem is a staging row that already has a profile in
// the same entry year (findExistingRecordsForStaging port).
type ExistingForStagingItem struct {
	StagingID    int64                    `json:"stagingId"`
	NationalCode string                   `json:"nationalCode"`
	FullName     *string                  `json:"fullName"`
	NewMajorID   *int64                   `json:"newMajorId"`
	NewMajorName *string                  `json:"newMajorName"`
	NewEntryYear int                      `json:"newEntryYear"`
	Decision     *string                  `json:"decision"`
	AutoLink     *ExistingAutoLink        `json:"autoLink"`
	Existing     []ExistingStagingProfile `json:"existing"`
}

// ExistingAutoLink marks a row that will link to the existing profile
// instead of needing an admin decision.
type ExistingAutoLink struct {
	StudentCode string  `json:"studentCode"`
	MajorName   *string `json:"majorName"`
	Reason      string  `json:"reason"`
}

// ListExistingForStaging ports findExistingRecordsForStaging, scoped to
// the active university (upstream filtered users by university only when
// one was resolved; here uniID is always required by the handler).
func (s *Service) ListExistingForStaging(ctx context.Context, uniID int64) ([]ExistingForStagingItem, error) {
	rows, err := s.DB.Pool.Query(ctx, `
		select id, "nationalCodeEnc", "fullName", "mappedMajorId",
		       coalesce("entryYear",1405), "decisionNote", status
		  from admissions_staging
		 where status in ('RESOLVED','REJECTED')
		   and ("universityId" = $1 or "universityId" is null)
		 order by id`, uniID)
	if err != nil {
		return nil, err
	}
	type srow struct {
		id           int64
		nc           string
		fullName     *string
		mappedMajor  *int64
		entryYear    int
		decisionNote *string
		status       string
	}
	var staged []srow
	ncSet := map[string]bool{}
	for rows.Next() {
		var r srow
		var status *string
		if err := rows.Scan(&r.id, pii.ScanCode(&r.nc), &r.fullName, &r.mappedMajor,
			&r.entryYear, &r.decisionNote, &status); err != nil {
			continue
		}
		if status != nil {
			r.status = *status
		}
		staged = append(staged, r)
		if r.nc != "" {
			ncSet[r.nc] = true
		}
	}
	rows.Close()
	if len(ncSet) == 0 {
		return []ExistingForStagingItem{}, nil
	}
	blinds := []string{}
	for nc := range ncSet {
		if b := pii.BlindOrEmpty(nc, "users.nationalCode"); b != "" {
			blinds = append(blinds, b)
		}
	}
	if len(blinds) == 0 {
		return []ExistingForStagingItem{}, nil
	}
	erows, err := s.DB.Pool.Query(ctx, `
		select u."nationalCodeEnc", st."studentCode", st."majorId", m.name,
		       coalesce(st."entryYear",0), coalesce(st."entryTerm",1),
		       coalesce(st.status,''), st."admissionSource", st."acceptanceType"
		  from students st
		  join users u on u.id = st."userId"
		  left join majors m on m.id = st."majorId"
		 where u."nationalCodeBlindIndex" = any($1) and u."universityId" = $2`, blinds, uniID)
	if err != nil {
		return nil, err
	}
	byNC := map[string][]ExistingStagingProfile{}
	for erows.Next() {
		var nc string
		var p ExistingStagingProfile
		if err := erows.Scan(pii.ScanCode(&nc), &p.StudentCode, &p.MajorID, &p.MajorName,
			&p.EntryYear, &p.EntryTerm, &p.Status, &p.AdmissionSource, &p.AcceptanceType); err != nil {
			continue
		}
		byNC[nc] = append(byNC[nc], p)
	}
	erows.Close()

	majorName := map[int64]string{}
	if mrows, err := s.DB.Pool.Query(ctx, `select id, name from majors`); err == nil {
		for mrows.Next() {
			var id int64
			var name string
			if err := mrows.Scan(&id, &name); err == nil {
				majorName[id] = name
			}
		}
		mrows.Close()
	}

	out := []ExistingForStagingItem{}
	for _, r := range staged {
		var existing []ExistingStagingProfile
		for _, p := range byNC[r.nc] {
			if p.EntryYear == r.entryYear {
				existing = append(existing, p)
			}
		}
		if len(existing) == 0 {
			continue
		}
		var candidates []ExistingProfileCandidate
		for _, p := range existing {
			if p.Status == "ACTIVE" {
				candidates = append(candidates, ExistingProfileCandidate{
					StudentCode: p.StudentCode, MajorID: p.MajorID, MajorName: p.MajorName,
				})
			}
		}
		newMajorName := ""
		var newMajorNamePtr *string
		if r.mappedMajor != nil {
			if name, ok := majorName[*r.mappedMajor]; ok {
				newMajorName = name
				newMajorNamePtr = &name
			}
		}
		item := ExistingForStagingItem{
			StagingID: r.id, NationalCode: r.nc, FullName: r.fullName,
			NewMajorID: r.mappedMajor, NewMajorName: newMajorNamePtr,
			NewEntryYear: r.entryYear, Existing: existing,
		}
		switch {
		case r.status == "REJECTED":
			d := "REJECT"
			item.Decision = &d
		case r.decisionNote != nil && *r.decisionNote == "ALLOW_DUPLICATE":
			d := "ALLOW_DUPLICATE"
			item.Decision = &d
		case r.decisionNote != nil && *r.decisionNote == "REPLACED":
			d := "REPLACE"
			item.Decision = &d
		}
		if match, reason := PickExistingProfile(candidates, r.mappedMajor, newMajorName); match != nil {
			item.AutoLink = &ExistingAutoLink{
				StudentCode: match.StudentCode, MajorName: match.MajorName, Reason: reason,
			}
		}
		out = append(out, item)
	}
	return out, nil
}

// ── formula uniqueness (checkFormulaUniqueness) ──

// CheckFormulaUniqueness ports checkFormulaUniqueness: renders codes for
// every major of the degree level, seq fromSeq..999, and reports
// collisions with each other or with existing student codes of this
// university (or global records).
func (s *Service) CheckFormulaUniqueness(ctx context.Context, formula string, degreeLevelID, uniID int64, entryYear, fromSeq int) error {
	if SeqWidth(formula) <= 0 {
		return errors.New("فرمول باید متغیر {Seq} (شماره ترتیب) داشته باشد.")
	}
	if entryYear <= 0 {
		entryYear = 1405
	}
	if fromSeq < 1 {
		fromSeq = 1
	}
	var levelCode *string
	_ = s.DB.Pool.QueryRow(ctx, `select code from degree_level_configs where id = $1`, degreeLevelID).Scan(&levelCode)
	code := ""
	if levelCode != nil {
		code = *levelCode
	}
	majorCodes := []string{}
	seenMajor := map[string]bool{}
	if rows, err := s.DB.Pool.Query(ctx,
		`select coalesce("majorCode",'412') from majors where "degreeLevelId" = $1`, degreeLevelID); err == nil {
		for rows.Next() {
			var mc string
			if err := rows.Scan(&mc); err == nil {
				if strings.TrimSpace(mc) == "" {
					mc = "412"
				}
				if !seenMajor[mc] {
					seenMajor[mc] = true
					majorCodes = append(majorCodes, mc)
				}
			}
		}
		rows.Close()
	}
	if len(majorCodes) == 0 {
		majorCodes = []string{"412"}
	}
	existing := map[string]bool{}
	if rows, err := s.DB.Pool.Query(ctx, `
		select "studentCode" from students
		 where "universityId" = $1 or "universityId" is null`, uniID); err == nil {
		for rows.Next() {
			var c string
			if err := rows.Scan(&c); err == nil {
				existing[c] = true
			}
		}
		rows.Close()
	}
	seen := map[string]string{}
	var collisions []string
	for _, mc := range majorCodes {
		for seq := fromSeq; seq <= 999; seq++ {
			rendered, ferrs := RenderStudentCode(formula, entryYear, code, mc, seq, 1, map[string]string{
				"Gender": "1", "Province": "11", "Settlement": "1",
				"DiplomaCode": "41110", "TermCode": "1", "UniversityCode": "1",
			})
			if len(ferrs) > 0 {
				return errors.New(ferrs[0])
			}
			if len(rendered) > 14 {
				return fmt.Errorf("طول شماره «%s» بیشتر از ۱۴ کاراکتر است.", rendered)
			}
			key := fmt.Sprintf("%s#%d", mc, seq)
			if prev, ok := seen[rendered]; ok && prev != key {
				collisions = append(collisions, fmt.Sprintf("%s (%s و %s)", rendered, prev, key))
			}
			seen[rendered] = key
			if existing[rendered] {
				collisions = append(collisions, fmt.Sprintf("%s (قبلاً برای دانشجوی موجود صادر شده)", rendered))
			}
			if len(collisions) >= 20 {
				break
			}
		}
		if len(collisions) >= 20 {
			break
		}
	}
	if len(collisions) > 0 {
		n := 5
		if len(collisions) < n {
			n = len(collisions)
		}
		return fmt.Errorf("فرمول یکتا نیست. نمونه تداخل‌ها: %s", strings.Join(collisions[:n], "، "))
	}
	return nil
}

// ── assign student numbers ──

// AssignedStudent is one assign/final result row. TempPassword is set
// only when a brand-new user was created; upstream shows it once to the
// operator, and it is never stored or logged.
type AssignedStudent struct {
	StagingID    int64   `json:"stagingId"`
	StudentCode  string  `json:"studentCode"`
	FullName     string  `json:"fullName"`
	NationalCode string  `json:"nationalCode"`
	Linked       bool    `json:"linked"`
	LinkReason   *string `json:"linkReason"`
	TempPassword *string `json:"tempPassword"`
}

// AssignResult is the batch result.
type AssignResult struct {
	Imported []AssignedStudent `json:"imported"`
	Failures []ImportFailure   `json:"failures"`
}

func mapAdmissionsGender(raw string) *string {
	v := strings.ToLower(strings.TrimSpace(raw))
	if v == "" {
		return nil
	}
	if v == "1" || v == "female" || v == "f" || strings.Contains(v, "زن") {
		g := "FEMALE"
		return &g
	}
	if v == "2" || v == "male" || v == "m" || strings.Contains(v, "مرد") {
		g := "MALE"
		return &g
	}
	return nil
}

func mapAdmissionsQuota(raw string) string {
	if strings.Contains(raw, "شاهد") || strings.Contains(raw, "شهید") || strings.Contains(raw, "ایثار") {
		return "SHAHED"
	}
	if strings.Contains(raw, "کارمند") || strings.Contains(raw, "هیئت علمی") || strings.Contains(raw, "هیأت علمی") {
		return "STAFF"
	}
	if strings.Contains(raw, "استعداد") {
		return "TOP_TALENT"
	}
	return "NORMAL"
}

// jalaliDateToISO ports jalaliToIso (YYYY/MM/DD Jalali -> Gregorian ISO).
func jalaliDateToISO(raw string) *string {
	m := regexp.MustCompile(`^(\d{4})[/-](\d{1,2})[/-](\d{1,2})`).FindStringSubmatch(strings.TrimSpace(raw))
	if m == nil {
		return nil
	}
	jy, _ := strconv.Atoi(m[1])
	jm, _ := strconv.Atoi(m[2])
	jd, _ := strconv.Atoi(m[3])
	if jy < 1300 || jy > 1500 || jm < 1 || jm > 12 || jd < 1 || jd > 31 {
		return nil
	}
	g := jalali.ToGregorian(jy, jm, jd)
	iso := fmt.Sprintf("%04d-%02d-%02d", g.Y, g.M, g.D)
	return &iso
}

func profileField(pf map[string]any, key string) string {
	return strings.TrimSpace(strOf(pf[key]))
}

// maxSeqForMajor ports maxSeqForMajor. Note upstream always reads the
// last 3 digits; with a wider {Seq} the prefix sample below is rendered
// with seq 0 and trimmed by the real width, but the max scan still uses
// right(...,3) — kept for parity, clash loop in assignCodeAtSeq covers
// the difference.
func maxSeqForMajor(ctx context.Context, tx pgx.Tx, majorID int64, codePrefix string) (int, error) {
	var m int
	var err error
	if codePrefix != "" {
		err = tx.QueryRow(ctx, `
			select coalesce(max(right("studentCode",3)::int),0) from students
			 where "studentCode" like $1 and "studentCode" ~ '^[0-9]+$'
			   and length("studentCode") >= 3`, codePrefix+"%").Scan(&m)
	} else {
		err = tx.QueryRow(ctx, `
			select coalesce(max(right("studentCode",3)::int),0) from students
			 where "majorId" = $1 and "studentCode" ~ '^[0-9]+$'
			   and length("studentCode") >= 3`, majorID).Scan(&m)
	}
	return m, err
}

// assignCodeAtSeq ports assignCodeAtSeq: render at startSeq, stepping
// past clashes; never rewrites the operator's formula on overflow.
func assignCodeAtSeq(ctx context.Context, tx pgx.Tx, formula string, degreeLevelID int64,
	entryYear int, majorCode string, universityID *int64, startSeq int, extra map[string]string) (string, int, error) {
	var levelCode *string
	_ = tx.QueryRow(ctx, `select code from degree_level_configs where id = $1`, degreeLevelID).Scan(&levelCode)
	code := ""
	if levelCode != nil {
		code = *levelCode
	}
	width := SeqWidth(formula)
	if width <= 0 {
		return "", 0, errors.New("فرمول این مقطع متغیر {Seq} ندارد، پس شمارهٔ یکتا تولید نمی‌شود. در «فرمول‌ساز» یک {Seq:n} به فرمول اضافه کنید.")
	}
	seqMax := 1
	for i := 0; i < width; i++ {
		seqMax *= 10
	}
	seqMax--
	seq := startSeq
	if seq < 0 {
		seq = 0
	}
	for attempt := 0; attempt < 5000; attempt++ {
		if seq > seqMax {
			return "", 0, fmt.Errorf(
				"سریال این مقطع به %d رسید ولی عرض {Seq:%d} حداکثر %d را می‌پذیرد. در «فرمول‌ساز» عرض را به {Seq:%d} تغییر دهید (یا شمارهٔ شروع را کمتر بگیرید).",
				seq, width, seqMax, width+1)
		}
		rendered, ferrs := RenderStudentCode(formula, entryYear, code, majorCode, seq, 1, extra)
		if len(ferrs) > 0 {
			return "", 0, errors.New(ferrs[0])
		}
		var clashID int64
		err := tx.QueryRow(ctx, `
			select id from students
			 where "studentCode" = $1
			   and (($2::bigint is not null and ("universityId" = $2 or "universityId" is null))
			        or ($2::bigint is null and "universityId" is null))
			 limit 1`, rendered, universityID).Scan(&clashID)
		if errors.Is(err, pgx.ErrNoRows) {
			return rendered, seq, nil
		}
		if err != nil {
			return "", 0, err
		}
		seq++
	}
	return "", 0, errors.New("تولید شمارهٔ یکتا برای این رشته ممکن نشد.")
}

type assignStagingRow struct {
	id           int64
	nationalCode string
	fullName     *string
	mappedMajor  *int64
	status       *string
	entryYear    int
	degreeLevel  *int64
	quotaType    string
	mobile       string
	raw          *string
	profileJSON  *string
	decisionNote *string
	universityID *int64
	fileID       *int64
	rowNo        *int
}

// AssignStudentNumbers ports assignStudentNumbersAction +
// assignStudentNumbers. starts maps majorId -> first serial for that
// major in this batch (absent/<=0 = continue after the existing max for
// the same year+major prefix).
func (s *Service) AssignStudentNumbers(ctx context.Context, uniID int64, ids []int64, entryMethod string, starts map[int64]int) (*AssignResult, error) {
	if !IsEntryMethod(entryMethod) {
		return nil, errors.New("روش ورود را انتخاب کنید.")
	}
	clean, err := s.assertStagingScope(ctx, uniID, ids)
	if err != nil {
		return nil, err
	}
	rows, err := s.DB.Pool.Query(ctx, `
		select id, "nationalCodeEnc", "fullName", "mappedMajorId", status,
		       coalesce("entryYear",1405), "degreeLevelId", coalesce("quotaType",'NORMAL'),
		       coalesce("mobileEnc",''), "rawSanjeshData", "profileJson", "decisionNote",
		       "universityId", "fileId", "rowNo"
		  from admissions_staging where id = any($1) order by id`, clean)
	if err != nil {
		return nil, err
	}
	var staged []assignStagingRow
	for rows.Next() {
		var r assignStagingRow
		if err := rows.Scan(&r.id, pii.ScanCode(&r.nationalCode), &r.fullName, &r.mappedMajor,
			&r.status, &r.entryYear, &r.degreeLevel, &r.quotaType, pii.ScanCode(&r.mobile),
			&r.raw, &r.profileJSON, &r.decisionNote, &r.universityID, &r.fileID, &r.rowNo); err == nil {
			staged = append(staged, r)
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}

	// Applicant-portal review gate: a SUBMITTED self-service dossier may
	// only be numbered after education approval.
	type applicantState struct{ status, review string }
	applicantByStaging := map[int64]applicantState{}
	if arows, err := s.DB.Pool.Query(ctx, `
		select "stagingId", coalesce(status,''), coalesce("reviewStatus",'')
		  from applicant_submissions where "stagingId" = any($1) order by id desc`, clean); err == nil {
		for arows.Next() {
			var stagingID *int64
			var st applicantState
			if err := arows.Scan(&stagingID, &st.status, &st.review); err == nil && stagingID != nil {
				if _, ok := applicantByStaging[*stagingID]; !ok {
					applicantByStaging[*stagingID] = st
				}
			}
		}
		arows.Close()
	}

	var defaultReg *int64
	var regID int64
	if err := s.DB.Pool.QueryRow(ctx, `select id from educational_regulations order by id limit 1`).Scan(&regID); err == nil {
		defaultReg = &regID
	}

	res := &AssignResult{Imported: []AssignedStudent{}, Failures: []ImportFailure{}}
	nextSeqByMajor := map[string]int{}
	formulaCache := map[int64]string{}
	degreeCodeCache := map[int64]string{}

	for _, row := range staged {
		if row.mappedMajor == nil || row.status == nil || *row.status != "RESOLVED" {
			continue
		}
		if ap, ok := applicantByStaging[row.id]; ok && ap.status == "SUBMITTED" && ap.review != "APPROVED" {
			msg := "پروندهٔ داوطلب هنوز در بازبینی آموزش تأیید نشده است؛ صدور شمارهٔ دانشجویی مجاز نیست."
			if ap.review == "REJECTED" {
				msg = "پروندهٔ داوطلب در بازبینی آموزش رد شده است؛ صدور شمارهٔ دانشجویی مجاز نیست."
			}
			res.Failures = append(res.Failures, ImportFailure{StagingID: row.id, Error: msg})
			continue
		}
		assigned, failure := s.assignOne(ctx, row, entryMethod, starts,
			nextSeqByMajor, formulaCache, degreeCodeCache, defaultReg)
		if failure != "" {
			res.Failures = append(res.Failures, ImportFailure{StagingID: row.id, Error: maskSecretsText(failure)})
			continue
		}
		res.Imported = append(res.Imported, assigned)
	}
	return res, nil
}

func (s *Service) assignOne(ctx context.Context, row assignStagingRow, entryMethod string,
	starts map[int64]int, nextSeqByMajor map[string]int, formulaCache map[int64]string,
	degreeCodeCache map[int64]string, defaultReg *int64) (AssignedStudent, string) {

	mappedMajorID := *row.mappedMajor
	entryYear := row.entryYear
	if entryYear <= 0 {
		entryYear = 1405
	}
	rowUni := int64(0)
	if row.universityID != nil {
		rowUni = *row.universityID
	}
	parsed := map[string]any{}
	if row.raw != nil {
		_ = json.Unmarshal([]byte(*row.raw), &parsed)
	}
	pf := map[string]any{}
	if row.profileJSON != nil {
		var wrap struct {
			Fields map[string]any `json:"fields"`
		}
		if err := json.Unmarshal([]byte(*row.profileJSON), &wrap); err == nil && wrap.Fields != nil {
			pf = wrap.Fields
		}
	}
	quotaTitle := strOf(parsed["quota"])
	settlement := ""
	if quotaTitle != "" {
		if strings.Contains(quotaTitle, "بومی") || strings.Contains(quotaTitle, "بومي") {
			settlement = "1"
		} else {
			settlement = "2"
		}
	}
	extraVars := map[string]string{
		"Gender":      profileField(pf, "gender"),
		"Province":    profileField(pf, "provinceCurrentCode"),
		"DiplomaCode": profileField(pf, "diplomaCode"),
		"TermCode":    "1",
		"Settlement":  settlement,
	}

	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return AssignedStudent{}, err.Error()
	}
	defer tx.Rollback(ctx) //nolint:errcheck

	// 1. Find or create the unified user (scoped to the row's university).
	var userID int64
	var uFirst, uLast *string
	var userPersonID *int64
	err = tx.QueryRow(ctx, `
		select id, "firstName", "lastName", "personId" from users
		 where "nationalCodeBlindIndex" = $1 and "universityId" = $2 limit 1`,
		pii.BlindOrEmpty(row.nationalCode, "users.nationalCode"), rowUni).
		Scan(&userID, &uFirst, &uLast, &userPersonID)
	var generatedPassword *string
	var personIDForStudent *int64
	if err != nil {
		first := strOf(parsed["firstName"])
		last := strOf(parsed["lastName"])
		if first == "" && row.fullName != nil {
			first = strings.SplitN(*row.fullName, " ", 2)[0]
		}
		if last == "" && row.fullName != nil {
			if parts := strings.SplitN(*row.fullName, " ", 2); len(parts) > 1 {
				last = parts[1]
			}
		}
		if first == "" {
			first = "دانشجو"
		}
		if last == "" {
			last = "پذیرفته‌شده"
		}
		tempPassword := randomPassword()
		hash, herr := authn.HashPassword(tempPassword)
		if herr != nil {
			return AssignedStudent{}, herr.Error()
		}
		generatedPassword = &tempPassword
		mobile := row.mobile
		if mobile == "" {
			mobile = strOf(parsed["mobile"])
		}
		if err := tx.QueryRow(ctx, `
			insert into users ("nationalCodeEnc","nationalCodeBlindIndex","firstName","lastName",
			  mobile,"fatherName","birthCertNo","birthDate",gender,"placeOfBirth",email,address,
			  "postalCode","passwordHash","isActive","mustChangePassword","universityId")
			values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,1,1,$15) returning id`,
			pii.EncryptOrEmpty(row.nationalCode), pii.BlindOrEmpty(row.nationalCode, "users.nationalCode"),
			first, last, nilIfBlankStr(mobile),
			nilIfBlankStr(profileField(pf, "fatherName")), nilIfBlankStr(profileField(pf, "idNumber")),
			jalaliDateToISO(profileField(pf, "birthDate")), mapAdmissionsGender(profileField(pf, "gender")),
			nilIfBlankStr(profileField(pf, "cityBirthTitle")), nilIfBlankStr(profileField(pf, "email")),
			nilIfBlankStr(profileField(pf, "address")), nilIfBlankStr(profileField(pf, "postalCode")),
			hash, rowUni).Scan(&userID); err != nil {
			return AssignedStudent{}, err.Error()
		}
		uFirst, uLast = &first, &last
		// STUDENT role — without it the new student cannot log in.
		var roleID int64
		if err := tx.QueryRow(ctx, `select id from roles where code = 'STUDENT' limit 1`).Scan(&roleID); err == nil {
			if _, err := tx.Exec(ctx, `
				insert into user_roles ("userId","roleId") values ($1,$2)
				on conflict do nothing`, userID, roleID); err != nil {
				return AssignedStudent{}, err.Error()
			}
		}
		// Identity record (persons).
		if row.nationalCode != "" {
			var personID int64
			err := tx.QueryRow(ctx, `
				insert into persons ("canonicalNationalCodeEnc","canonicalNationalCodeBlindIndex",
				  "canonicalFirstName","canonicalLastName","canonicalFatherName","canonicalBirthDate")
				values ($1,$2,$3,$4,$5,$6)
				on conflict ("canonicalNationalCodeBlindIndex")
				  where "canonicalNationalCodeBlindIndex" is not null
				do update set "canonicalFirstName" = excluded."canonicalFirstName",
				              "canonicalLastName" = excluded."canonicalLastName",
				              "updatedAt" = now()
				returning id`,
				pii.EncryptOrEmpty(row.nationalCode),
				pii.BlindOrEmpty(row.nationalCode, "persons.canonicalNationalCode"),
				first, last, nilIfBlankStr(profileField(pf, "fatherName")),
				jalaliDateToISO(profileField(pf, "birthDate"))).Scan(&personID)
			if err == nil {
				personIDForStudent = &personID
				if _, err := tx.Exec(ctx, `update users set "personId" = $2 where id = $1`, userID, personID); err != nil {
					return AssignedStudent{}, err.Error()
				}
			}
		}
	}

	// 2. Duplicate handling: REPLACE deactivates the old ACTIVE profile;
	// otherwise an existing same-major/same-year ACTIVE profile is linked
	// (idempotent re-transfer) unless ALLOW_DUPLICATE was decided.
	decision := ""
	if row.decisionNote != nil {
		decision = *row.decisionNote
	}
	if decision == "REPLACED" {
		if _, err := tx.Exec(ctx, `
			update students set status = 'REPLACED'
			 where "userId" = $1 and "majorId" = $2 and "entryYear" = $3 and status = 'ACTIVE'`,
			userID, mappedMajorID, entryYear); err != nil {
			return AssignedStudent{}, err.Error()
		}
	} else if decision != "ALLOW_DUPLICATE" {
		var stagingMajorName *string
		_ = tx.QueryRow(ctx, `select name from majors where id = $1`, mappedMajorID).Scan(&stagingMajorName)
		crows, err := tx.Query(ctx, `
			select st.id, st."studentCode", st."majorId", m.name
			  from students st left join majors m on m.id = st."majorId"
			 where st."userId" = $1 and st."entryYear" = $2 and st.status = 'ACTIVE'`,
			userID, entryYear)
		if err != nil {
			return AssignedStudent{}, err.Error()
		}
		var candidates []ExistingProfileCandidate
		for crows.Next() {
			var c ExistingProfileCandidate
			if err := crows.Scan(&c.ID, &c.StudentCode, &c.MajorID, &c.MajorName); err == nil {
				candidates = append(candidates, c)
			}
		}
		crows.Close()
		majorName := ""
		if stagingMajorName != nil {
			majorName = *stagingMajorName
		}
		if match, reason := PickExistingProfile(candidates, &mappedMajorID, majorName); match != nil {
			if _, err := tx.Exec(ctx, `
				update admissions_staging
				   set status = 'NUMBER_ASSIGNED', "studentId" = $2, "userId" = $3,
				       "assignedStudentCode" = $4, "onboardingStatus" = 'NUMBER_ASSIGNED'
				 where id = $1`, row.id, match.ID, userID, match.StudentCode); err != nil {
				return AssignedStudent{}, err.Error()
			}
			if err := tx.Commit(ctx); err != nil {
				return AssignedStudent{}, err.Error()
			}
			return AssignedStudent{
				StagingID: row.id, StudentCode: match.StudentCode,
				FullName:     strings.TrimSpace(derefStr(uFirst) + " " + derefStr(uLast)),
				NationalCode: row.nationalCode, Linked: true, LinkReason: &reason,
			}, ""
		}
	}

	// 3. Degree level comes from the major; the formula must already be
	// defined by the operator — no default is substituted (upstream).
	var majorCode *string
	var majorDegree *int64
	if err := tx.QueryRow(ctx, `select "majorCode", "degreeLevelId" from majors where id = $1`,
		mappedMajorID).Scan(&majorCode, &majorDegree); err != nil {
		return AssignedStudent{}, "رشتهٔ نگاشت‌شده یافت نشد."
	}
	degreeLevelID := int64(0)
	if majorDegree != nil {
		degreeLevelID = *majorDegree
	} else if row.degreeLevel != nil {
		degreeLevelID = *row.degreeLevel
	}
	if degreeLevelID <= 0 {
		return AssignedStudent{}, "مقطع این رشته مشخص نیست."
	}
	formula, ok := formulaCache[degreeLevelID]
	if !ok {
		var stored *string
		err := tx.QueryRow(ctx, `
			select formula from student_id_formulas where "degreeLevelId" = $1 limit 1`,
			degreeLevelID).Scan(&stored)
		if err != nil || stored == nil || strings.TrimSpace(*stored) == "" {
			return AssignedStudent{}, fmt.Sprintf(
				"برای مقطع %d فرمول شمارهٔ دانشجویی تعریف نشده است. در تب «فرمول‌ساز» آن را تعریف کنید.", degreeLevelID)
		}
		if ferrs := ValidateStudentIDFormula(*stored); len(ferrs) > 0 {
			return AssignedStudent{}, "فرمول شمارهٔ دانشجویی این مقطع معتبر نیست: " + strings.Join(ferrs, " ؛ ")
		}
		formula = *stored
		formulaCache[degreeLevelID] = formula
	}
	mCode := "412"
	if majorCode != nil && strings.TrimSpace(*majorCode) != "" {
		mCode = *majorCode
	}
	seqKey := fmt.Sprintf("%d#%d", rowUni, mappedMajorID)
	startSeq, ok := nextSeqByMajor[seqKey]
	if !ok {
		if explicit, has := starts[mappedMajorID]; has && explicit > 0 {
			startSeq = explicit
		} else {
			degreeCode, cached := degreeCodeCache[degreeLevelID]
			if !cached {
				var lvl *string
				_ = tx.QueryRow(ctx, `select code from degree_level_configs where id = $1`, degreeLevelID).Scan(&lvl)
				if lvl != nil {
					degreeCode = *lvl
				}
				degreeCodeCache[degreeLevelID] = degreeCode
			}
			width := SeqWidth(formula)
			if width <= 0 {
				width = 3
			}
			sample, ferrs := RenderStudentCode(formula, entryYear, degreeCode, mCode, 0, 1, extraVars)
			if len(ferrs) > 0 {
				return AssignedStudent{}, ferrs[0]
			}
			prefix := sample
			if len(sample) > width {
				prefix = sample[:len(sample)-width]
			}
			maxSeq, err := maxSeqForMajor(ctx, tx, mappedMajorID, prefix)
			if err != nil {
				return AssignedStudent{}, err.Error()
			}
			startSeq = maxSeq + 1
		}
	}
	studentCode, usedSeq, err := assignCodeAtSeq(ctx, tx, formula, degreeLevelID, entryYear, mCode, row.universityID, startSeq, extraVars)
	if err != nil {
		return AssignedStudent{}, err.Error()
	}
	nextSeqByMajor[seqKey] = usedSeq + 1

	// 4. Create the student profile with source + entry method.
	fromSanjesh := row.fileID != nil
	quotaRaw := profileField(pf, "quotaAdmitTitle")
	if quotaRaw == "" {
		quotaRaw = profileField(pf, "quotaFinalTitle")
	}
	if quotaRaw == "" {
		quotaRaw = profileField(pf, "quotaRegTitle")
	}
	if quotaRaw == "" {
		quotaRaw = row.quotaType
	}
	personID := personIDForStudent
	if personID == nil {
		personID = userPersonID
	}
	var regArg any
	if defaultReg != nil {
		regArg = *defaultReg
	}
	admissionSource := "MANUAL"
	var manualReason *string
	if fromSanjesh {
		admissionSource = "SANJESH"
	} else {
		reason := "ثبت از متن دستی (بدون فایل سنجش)"
		manualReason = &reason
	}
	var studentID int64
	if err := tx.QueryRow(ctx, `
		insert into students ("userId","personId","studentCode","universityId","majorId",
		  "degreeLevelId","regulationId","entryYear","entryTerm",status,"quotaType",
		  "diplomaType","diplomaPlace","diplomaYear","diplomaGrade","pishdYear",
		  "residenceProvince","residenceCity","birthProvince","birthCity","nativeType",
		  "militaryStatus","isaarCode","admissionMethod","entranceExamRank","foreignStudentId",
		  "previousMajorCode","previousMajorTitle","teachingMode","studyType","currentTermNo",
		  "acceptanceType","admissionSource","sanjeshFileId","sanjeshRowNo","manualReason")
		values ($1,$2,$3,$4,$5,$6,$7,$8,1,'ACTIVE',$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,
		        $19,$20,$21,$22,$23,$24,$25,$26,$27,$28,1,$29,$30,$31,$32,$33)
		returning id`,
		userID, personID, studentCode, row.universityID, mappedMajorID,
		degreeLevelID, regArg, entryYear, mapAdmissionsQuota(quotaRaw),
		nilIfBlankStr(profileField(pf, "diplomaTypeCode")), nilIfBlankStr(profileField(pf, "provinceDiplomaTitle")),
		nilIfBlankStr(profileField(pf, "diplomaYear")), nilIfBlankStr(profileField(pf, "diplomaGpa")),
		nilIfBlankStr(profileField(pf, "preUniversityYear")),
		nilIfBlankStr(profileField(pf, "provinceResidenceTitle")), nilIfBlankStr(profileField(pf, "cityResidenceTitle")),
		nilIfBlankStr(profileField(pf, "provinceBirthTitle")), nilIfBlankStr(profileField(pf, "cityBirthTitle")),
		nilIfBlankStr(profileField(pf, "nativeFlag")), nilIfBlankStr(profileField(pf, "militaryStatusCode")),
		nilIfBlankStr(profileField(pf, "veteranTypeCode")), nilIfBlankStr(profileField(pf, "admitStatus")),
		nilIfBlankStr(profileField(pf, "totalRank")), nilIfBlankStr(profileField(pf, "foreignerCode")),
		nilIfBlankStr(profileField(pf, "graduatedMajorCode")), nilIfBlankStr(profileField(pf, "graduatedMajorTitle")),
		nilIfBlankStr(profileField(pf, "courseCode")), nilIfBlankStr(profileField(pf, "courseTitle")),
		entryMethod, admissionSource, row.fileID, row.rowNo, manualReason).Scan(&studentID); err != nil {
		return AssignedStudent{}, err.Error()
	}

	// 5. Staging -> NUMBER_ASSIGNED (not yet finally registered).
	if _, err := tx.Exec(ctx, `
		update admissions_staging
		   set status = 'NUMBER_ASSIGNED', "studentId" = $2, "userId" = $3,
		       "assignedStudentCode" = $4, "onboardingStatus" = 'NUMBER_ASSIGNED'
		 where id = $1`, row.id, studentID, userID, studentCode); err != nil {
		return AssignedStudent{}, err.Error()
	}
	if err := tx.Commit(ctx); err != nil {
		return AssignedStudent{}, err.Error()
	}
	return AssignedStudent{
		StagingID: row.id, StudentCode: studentCode,
		FullName:     strings.TrimSpace(derefStr(uFirst) + " " + derefStr(uLast)),
		NationalCode: row.nationalCode, TempPassword: generatedPassword,
	}, ""
}

// FinalRegisterStudents ports finalRegisterStudentsAction: NUMBER_ASSIGNED
// rows become IMPORTED. Rows in any other state are skipped (upstream).
func (s *Service) FinalRegisterStudents(ctx context.Context, uniID int64, ids []int64) (*AssignResult, error) {
	clean, err := s.assertStagingScope(ctx, uniID, ids)
	if err != nil {
		return nil, err
	}
	rows, err := s.DB.Pool.Query(ctx, `
		select id, "nationalCodeEnc", "fullName", status, "studentId", "assignedStudentCode"
		  from admissions_staging where id = any($1) order by id`, clean)
	if err != nil {
		return nil, err
	}
	type frow struct {
		id        int64
		nc        string
		fullName  *string
		status    *string
		studentID *int64
		code      *string
	}
	var staged []frow
	for rows.Next() {
		var r frow
		if err := rows.Scan(&r.id, pii.ScanCode(&r.nc), &r.fullName, &r.status, &r.studentID, &r.code); err == nil {
			staged = append(staged, r)
		}
	}
	rows.Close()
	res := &AssignResult{Imported: []AssignedStudent{}, Failures: []ImportFailure{}}
	for _, r := range staged {
		if r.studentID == nil || r.status == nil || *r.status != "NUMBER_ASSIGNED" {
			continue
		}
		if _, err := s.DB.Pool.Exec(ctx, `
			update admissions_staging set status = 'IMPORTED', "onboardingStatus" = 'COMPLETED'
			 where id = $1 and status = 'NUMBER_ASSIGNED'`, r.id); err != nil {
			res.Failures = append(res.Failures, ImportFailure{StagingID: r.id, Error: maskSecretsText(err.Error())})
			continue
		}
		code := ""
		if r.code != nil {
			code = *r.code
		}
		res.Imported = append(res.Imported, AssignedStudent{
			StagingID: r.id, StudentCode: code,
			FullName: derefStr(r.fullName), NationalCode: r.nc,
		})
	}
	return res, nil
}
