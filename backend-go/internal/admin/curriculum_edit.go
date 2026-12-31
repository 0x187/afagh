// ═══ Curriculum full editing — parity cluster 4 ═══
//
// New, tenant-strict endpoints for the gaps left by the older curriculum
// subset: complete metadata (including entry-range-only editing after DRAFT),
// deleting an unpublished version, adding bank courses with a real role, and
// atomically saving the complete prerequisite/corequisite rule set.  The
// older routes are intentionally left alone; the HTTP layer wires these
// handlers from curriculum_edit.go in internal/httpapi.
package admin

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"backend-go/internal/gradestatus"
	"backend-go/internal/jalali"
	"backend-go/internal/session"
)

var curriculumEditRoles = []string{"ADMIN", "EDU_EXPERT"}

var curriculumEditValidRoles = map[string]bool{
	"CORE": true, "MAJOR": true, "SPECIALIZED": true, "ELECTIVE": true,
	"GENERAL": true, "THESIS": true, "INTERNSHIP": true, "WORKSHOP": true,
	"COMPENSATORY": true,
}

// CurriculumEditMeta is the complete, presence-safe metadata view.
type CurriculumEditMeta struct {
	ID                 int64              `json:"id"`
	MajorID            int64              `json:"majorId"`
	MajorName          string             `json:"majorName"`
	DegreeLevelID      int64              `json:"degreeLevelId"`
	TrackID            *int64             `json:"trackId"`
	VersionCode        string             `json:"versionCode"`
	Title              string             `json:"title"`
	Status             string             `json:"status"`
	CatalogKind        string             `json:"catalogKind"`
	EntryYearFrom      int                `json:"entryYearFrom"`
	EntryYearTo        *int               `json:"entryYearTo"`
	EffectiveFrom      *string            `json:"effectiveFrom"`
	EffectiveTo        *string            `json:"effectiveTo"`
	TotalRequiredUnits float64            `json:"totalRequiredUnits"`
	MaxUnitsPerTerm    *int               `json:"maxUnitsPerTerm"`
	MinRoleUnits       map[string]float64 `json:"minRoleUnits"`
	CourseCount        int                `json:"courseCount"`
	RuleCount          int                `json:"ruleCount"`
	ApprovalCount      int                `json:"approvalCount"`
	StudentGrantCount  int                `json:"studentGrantCount"`
	CanDelete          bool               `json:"canDelete"`
	DeleteBlockReason  string             `json:"deleteBlockReason,omitempty"`
}

// CurriculumEditCourse is one course in the version, including bank type.
type CurriculumEditCourse struct {
	CourseID               int64    `json:"courseId"`
	Code                   string   `json:"code"`
	Title                  string   `json:"title"`
	CourseType             *string  `json:"courseType"`
	Units                  float64  `json:"units"`
	RoleType               string   `json:"roleType"`
	IsRequired             int      `json:"isRequired"`
	IsElective             int      `json:"isElective"`
	IsGraduationRequired   int      `json:"isGraduationRequired"`
	RecommendedSemester    *int     `json:"recommendedSemester"`
	MinGrade               *float64 `json:"minGrade"`
	AutoCorequisiteAllowed int      `json:"autoCorequisiteAllowed"`
	PassGradeStatusCode    *string  `json:"passGradeStatusCode"`
	FailGradeStatusCode    *string  `json:"failGradeStatusCode"`
}

// CurriculumEditLogicNode preserves minSemester and nested groups, unlike the
// older NormalizeLogicNode used by the legacy detail/rule endpoints.
type CurriculumEditLogicNode struct {
	Course      string                    `json:"course,omitempty"`
	MinGrade    *float64                  `json:"minGrade,omitempty"`
	UnitsPassed *float64                  `json:"unitsPassed,omitempty"`
	MinSemester *int                      `json:"minSemester,omitempty"`
	Operator    string                    `json:"operator,omitempty"`
	Conditions  []CurriculumEditLogicNode `json:"conditions,omitempty"`
}

// CurriculumEditRule is a stored rule.  Error is set instead of failing the
// whole panel when one legacy logicTree is malformed.
type CurriculumEditRule struct {
	CourseID  int64                    `json:"courseId"`
	RuleType  string                   `json:"ruleType"`
	LogicTree *CurriculumEditLogicNode `json:"logicTree"`
	Error     string                   `json:"error,omitempty"`
}

// CurriculumEditTrack is a selectable track of the version's major.
type CurriculumEditTrack struct {
	ID    int64   `json:"id"`
	Title string  `json:"title"`
	Code  *string `json:"code"`
}

// CurriculumEditData is the GET /versions/:id/edit payload.
type CurriculumEditData struct {
	Version    CurriculumEditMeta     `json:"version"`
	Courses    []CurriculumEditCourse `json:"courses"`
	Rules      []CurriculumEditRule   `json:"rules"`
	Tracks     []CurriculumEditTrack  `json:"tracks"`
	GradeCodes []GradeStatusCodeItem  `json:"gradeCodes"`
}

type curriculumEditQuerier interface {
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
	Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error)
}

type curriculumEditVersion struct {
	CurriculumEditMeta
	ownerUniversityID *int64
}

func curriculumEditRequire(user *session.User) error {
	if user == nil || !hasRole(user, curriculumEditRoles...) {
		return errors.New("دسترسی به ویرایش برنامهٔ درسی مجاز نیست.")
	}
	return nil
}

func (s *Service) curriculumEditUniversity(ctx context.Context, user *session.User, cookie string) (int64, error) {
	if err := curriculumEditRequire(user); err != nil {
		return 0, err
	}
	uniID := s.UniversityID(ctx, user, cookie)
	if uniID == nil || *uniID <= 0 {
		return 0, errors.New("دانشگاه فعال مشخص نیست؛ ویرایش برنامهٔ درسی انجام نشد.")
	}
	return *uniID, nil
}

// loadCurriculumEditVersion applies the upstream owner rule, fail-closed:
// version university first, then the major's university; unknown or foreign
// owners are never accepted.
func loadCurriculumEditVersion(ctx context.Context, q curriculumEditQuerier, uniID, versionID int64, forUpdate bool) (*curriculumEditVersion, error) {
	if versionID <= 0 {
		return nil, errors.New("شناسهٔ نسخهٔ برنامهٔ درسی نامعتبر است.")
	}
	lock := ""
	if forUpdate {
		lock = " for update of cv"
	}
	var v curriculumEditVersion
	var total string
	var minRoleRaw *string
	err := q.QueryRow(ctx, `
		select cv.id, cv."majorId", coalesce(m.name,''), cv."degreeLevelId", cv."trackId",
		       cv."versionCode", cv.title, cv.status, coalesce(cv."catalogKind",'NORMAL'),
		       cv."entryYearFrom", cv."entryYearTo", cv."effectiveFrom", cv."effectiveTo",
		       coalesce(cv."totalRequiredUnits",0)::text, cv."maxUnitsPerTerm", cv."minRoleUnits",
		       coalesce(cv."universityId", m."universityId")
		  from curriculum_versions cv
		  join majors m on m.id = cv."majorId"
		 where cv.id = $1`+lock, versionID).Scan(
		&v.ID, &v.MajorID, &v.MajorName, &v.DegreeLevelID, &v.TrackID,
		&v.VersionCode, &v.Title, &v.Status, &v.CatalogKind,
		&v.EntryYearFrom, &v.EntryYearTo, &v.EffectiveFrom, &v.EffectiveTo,
		&total, &v.MaxUnitsPerTerm, &minRoleRaw, &v.ownerUniversityID)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, errors.New("نسخهٔ برنامهٔ درسی یافت نشد.")
	}
	if err != nil {
		return nil, err
	}
	if v.ownerUniversityID == nil || *v.ownerUniversityID <= 0 {
		return nil, errors.New("دانشگاه مالک این نسخهٔ چارت مشخص نیست؛ عملیات متوقف شد.")
	}
	if *v.ownerUniversityID != uniID {
		return nil, errors.New("این نسخهٔ چارت متعلق به دانشگاه دیگری است.")
	}
	v.TotalRequiredUnits, _ = strconv.ParseFloat(total, 64)
	v.MinRoleUnits = map[string]float64{}
	if minRoleRaw != nil && strings.TrimSpace(*minRoleRaw) != "" {
		var parsed map[string]float64
		if json.Unmarshal([]byte(*minRoleRaw), &parsed) == nil {
			for k, value := range parsed {
				key := strings.ToUpper(strings.TrimSpace(k))
				if curriculumEditValidRoles[key] && value >= 0 && !math.IsNaN(value) && !math.IsInf(value, 0) {
					v.MinRoleUnits[key] = value
				}
			}
		}
	}
	return &v, nil
}

func curriculumEditAssertDraft(v *curriculumEditVersion) error {
	if v.Status != "DRAFT" {
		return fmt.Errorf("ویرایش نسخه در وضعیت «%s» مجاز نیست؛ فقط نسخهٔ DRAFT قابل ویرایش است.", v.Status)
	}
	return nil
}

func (s *Service) curriculumEditCounts(ctx context.Context, q curriculumEditQuerier, v *curriculumEditVersion) error {
	return q.QueryRow(ctx, `
		select
		  (select count(*)::int from curriculum_courses where "curriculumVersionId" = $1),
		  (select count(*)::int from course_rules where "syllabusId" = $1),
		  (select count(*)::int from curriculum_approvals where "curriculumVersionId" = $1),
		  (select count(*)::int from student_course_grants where "curriculumVersionId" = $1)`, v.ID).
		Scan(&v.CourseCount, &v.RuleCount, &v.ApprovalCount, &v.StudentGrantCount)
}

func curriculumEditDeleteState(v *curriculumEditVersion) {
	v.CanDelete = false
	v.DeleteBlockReason = ""
	switch v.Status {
	case "DRAFT", "REVIEW", "APPROVED":
	default:
		v.DeleteBlockReason = "نسخهٔ منتشرشده یا بایگانی‌شده حذف نمی‌شود."
		return
	}
	if v.StudentGrantCount > 0 {
		v.DeleteBlockReason = fmt.Sprintf("این نسخه به %d تخصیص دانشجویی وصل است و حذف نمی‌شود.", v.StudentGrantCount)
		return
	}
	v.CanDelete = true
}

// GetCurriculumEditData returns complete metadata, courses, raw-complete
// rules, tracks and grade-status codes for the editor panel.
func (s *Service) GetCurriculumEditData(ctx context.Context, user *session.User, cookie string, versionID int64) (*CurriculumEditData, error) {
	uniID, err := s.curriculumEditUniversity(ctx, user, cookie)
	if err != nil {
		return nil, err
	}
	v, err := loadCurriculumEditVersion(ctx, s.DB.Pool, uniID, versionID, false)
	if err != nil {
		return nil, err
	}
	if err := s.curriculumEditCounts(ctx, s.DB.Pool, v); err != nil {
		return nil, err
	}
	curriculumEditDeleteState(v)

	out := &CurriculumEditData{
		Version: v.CurriculumEditMeta, Courses: []CurriculumEditCourse{},
		Rules: []CurriculumEditRule{}, Tracks: []CurriculumEditTrack{},
		GradeCodes: GradeStatusCodes(),
	}
	rows, err := s.DB.Pool.Query(ctx, `
		select cc."courseId", c.code, c.title, c."courseType",
		       coalesce(cc.units, c.units, 0)::float8, coalesce(cc."roleType",'CORE'),
		       coalesce(cc."isRequired",1), coalesce(cc."isElective",0),
		       coalesce(cc."isGraduationRequired",0), cc."recommendedSemester",
		       cc."minGrade"::float8, coalesce(cc."autoCorequisiteAllowed",0),
		       cc."passGradeStatusCode", cc."failGradeStatusCode"
		  from curriculum_courses cc
		  join courses c on c.id = cc."courseId" and c."universityId" = $2
		 where cc."curriculumVersionId" = $1
		 order by cc."recommendedSemester" asc nulls last, c.code, cc."courseId"`, versionID, uniID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var r CurriculumEditCourse
		if err := rows.Scan(&r.CourseID, &r.Code, &r.Title, &r.CourseType, &r.Units,
			&r.RoleType, &r.IsRequired, &r.IsElective, &r.IsGraduationRequired,
			&r.RecommendedSemester, &r.MinGrade, &r.AutoCorequisiteAllowed,
			&r.PassGradeStatusCode, &r.FailGradeStatusCode); err != nil {
			rows.Close()
			return nil, err
		}
		out.Courses = append(out.Courses, r)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, err
	}
	rows.Close()

	rrows, err := s.DB.Pool.Query(ctx, `
		select "courseId", "ruleType", "logicTree"
		  from course_rules
		 where "syllabusId" = $1 and "universityId" = $2
		 order by "courseId", "ruleType", id`, versionID, uniID)
	if err != nil {
		return nil, err
	}
	for rrows.Next() {
		var r CurriculumEditRule
		var raw string
		if err := rrows.Scan(&r.CourseID, &r.RuleType, &raw); err != nil {
			rrows.Close()
			return nil, err
		}
		node, nerr := curriculumEditParseStoredTree(raw)
		if nerr != nil {
			r.Error = "درخت ذخیره‌شدهٔ این قاعده خوانا نیست؛ ثبت ویرایش آن را با انتخاب‌های جدید جایگزین می‌کند."
		} else {
			r.LogicTree = node
		}
		out.Rules = append(out.Rules, r)
	}
	if err := rrows.Err(); err != nil {
		rrows.Close()
		return nil, err
	}
	rrows.Close()

	trows, err := s.DB.Pool.Query(ctx, `
		select id, title, code from curriculum_tracks
		 where "majorId" = $1 and "universityId" = $2 and coalesce("isActive",1) = 1
		 order by title, id`, v.MajorID, uniID)
	if err != nil {
		return nil, err
	}
	for trows.Next() {
		var r CurriculumEditTrack
		if err := trows.Scan(&r.ID, &r.Title, &r.Code); err != nil {
			trows.Close()
			return nil, err
		}
		out.Tracks = append(out.Tracks, r)
	}
	if err := trows.Err(); err != nil {
		trows.Close()
		return nil, err
	}
	trows.Close()
	return out, nil
}

var curriculumEditMetaFields = map[string]bool{
	"title": true, "versionCode": true, "trackId": true,
	"entryYearFrom": true, "entryYearTo": true,
	"effectiveFrom": true, "effectiveTo": true,
	"totalRequiredUnits": true, "maxUnitsPerTerm": true, "minRoleUnits": true,
}

func curriculumEditPatchString(patch map[string]json.RawMessage, key string) (*string, bool, error) {
	raw, ok := patch[key]
	if !ok {
		return nil, false, nil
	}
	if string(raw) == "null" {
		return nil, true, nil
	}
	var v string
	if err := json.Unmarshal(raw, &v); err != nil {
		return nil, true, fmt.Errorf("مقدار «%s» باید متن باشد.", key)
	}
	v = strings.TrimSpace(v)
	return &v, true, nil
}

func curriculumEditPatchInt(patch map[string]json.RawMessage, key string) (*int, bool, error) {
	raw, ok := patch[key]
	if !ok {
		return nil, false, nil
	}
	if string(raw) == "null" {
		return nil, true, nil
	}
	var v float64
	if err := json.Unmarshal(raw, &v); err != nil || v != math.Trunc(v) || math.IsNaN(v) || math.IsInf(v, 0) {
		return nil, true, fmt.Errorf("مقدار «%s» باید عدد صحیح باشد.", key)
	}
	n := int(v)
	return &n, true, nil
}

func curriculumEditPatchID(patch map[string]json.RawMessage, key string) (*int64, bool, error) {
	raw, ok := patch[key]
	if !ok {
		return nil, false, nil
	}
	if string(raw) == "null" {
		return nil, true, nil
	}
	var v float64
	if err := json.Unmarshal(raw, &v); err != nil || v <= 0 || v != math.Trunc(v) {
		return nil, true, fmt.Errorf("شناسهٔ «%s» نامعتبر است.", key)
	}
	id := int64(v)
	return &id, true, nil
}

func curriculumEditPatchFloat(patch map[string]json.RawMessage, key string) (*float64, bool, error) {
	raw, ok := patch[key]
	if !ok {
		return nil, false, nil
	}
	if string(raw) == "null" {
		return nil, true, nil
	}
	var v float64
	if err := json.Unmarshal(raw, &v); err != nil || math.IsNaN(v) || math.IsInf(v, 0) {
		return nil, true, fmt.Errorf("مقدار «%s» باید عدد باشد.", key)
	}
	return &v, true, nil
}

func curriculumEditNormalizeDigits(s string) string {
	return strings.Map(func(r rune) rune {
		switch {
		case r >= '۰' && r <= '۹':
			return '0' + (r - '۰')
		case r >= '٠' && r <= '٩':
			return '0' + (r - '٠')
		default:
			return r
		}
	}, s)
}

// curriculumEditEffectiveDate validates the varchar(10) effective-date
// contract without inventing a new one: Jalali dates are normalized to
// YYYY/MM/DD and Gregorian dates stay YYYY-MM-DD.  The returned Julian day is
// only for ordering the pair.
func curriculumEditEffectiveDate(raw *string) (*string, int, error) {
	if raw == nil || strings.TrimSpace(*raw) == "" {
		return nil, 0, nil
	}
	s := curriculumEditNormalizeDigits(strings.TrimSpace(*raw))
	s = strings.ReplaceAll(s, "-", "/")
	parts := strings.Split(s, "/")
	if len(parts) != 3 {
		return nil, 0, errors.New("تاریخ اثرگذاری باید به شکل YYYY/MM/DD باشد.")
	}
	nums := make([]int, 3)
	for i, p := range parts {
		n, err := strconv.Atoi(p)
		if err != nil {
			return nil, 0, errors.New("تاریخ اثرگذاری نامعتبر است.")
		}
		nums[i] = n
	}
	y, m, d := nums[0], nums[1], nums[2]
	if y < 1600 {
		if y < 1000 || m < 1 || m > 12 || d < 1 || d > jalali.MonthLength(y, m) {
			return nil, 0, errors.New("تاریخ شمسی اثرگذاری نامعتبر است.")
		}
		normalized := fmt.Sprintf("%04d/%02d/%02d", y, m, d)
		jdn, err := jalali.J2D(y, m, d)
		if err != nil {
			return nil, 0, errors.New("تاریخ شمسی اثرگذاری نامعتبر است.")
		}
		return &normalized, jdn, nil
	}
	normalized := fmt.Sprintf("%04d-%02d-%02d", y, m, d)
	if _, err := time.Parse("2006-01-02", normalized); err != nil {
		return nil, 0, errors.New("تاریخ میلادی اثرگذاری نامعتبر است.")
	}
	return &normalized, jalali.G2D(y, m, d), nil
}

func curriculumEditPatchMinRoleUnits(patch map[string]json.RawMessage) (map[string]float64, bool, error) {
	raw, ok := patch["minRoleUnits"]
	if !ok {
		return nil, false, nil
	}
	if string(raw) == "null" {
		return map[string]float64{}, true, nil
	}
	var obj map[string]json.RawMessage
	if err := json.Unmarshal(raw, &obj); err != nil {
		return nil, true, errors.New("حداقل واحد نقش‌ها باید یک شیء JSON باشد.")
	}
	out := map[string]float64{}
	for k, rawValue := range obj {
		key := strings.ToUpper(strings.TrimSpace(k))
		if !curriculumEditValidRoles[key] {
			return nil, true, fmt.Errorf("نقش «%s» در حداقل واحدها معتبر نیست.", k)
		}
		var value float64
		if err := json.Unmarshal(rawValue, &value); err != nil || value < 0 || value > 1000 ||
			math.IsNaN(value) || math.IsInf(value, 0) {
			return nil, true, fmt.Errorf("حداقل واحد نقش «%s» نامعتبر است.", key)
		}
		out[key] = value
	}
	return out, true, nil
}

// UpdateCurriculumEditMeta is presence-aware: absent, null and a new value
// are distinct.  Outside DRAFT only the entry-year window may change, exactly
// like upstream; sending any other field is an error rather than a silent
// partial update.
func (s *Service) UpdateCurriculumEditMeta(ctx context.Context, user *session.User, cookie string, versionID int64, patch map[string]json.RawMessage) (*CurriculumEditMeta, error) {
	uniID, err := s.curriculumEditUniversity(ctx, user, cookie)
	if err != nil {
		return nil, err
	}
	if len(patch) == 0 {
		return nil, errors.New("تغییری برای ذخیره ارسال نشده است.")
	}
	for key := range patch {
		if !curriculumEditMetaFields[key] {
			return nil, fmt.Errorf("فیلد «%s» در ویرایش متادیتای برنامهٔ درسی مجاز نیست.", key)
		}
	}

	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	v, err := loadCurriculumEditVersion(ctx, tx, uniID, versionID, true)
	if err != nil {
		return nil, err
	}
	entryOnly := true
	for key := range patch {
		if key != "entryYearFrom" && key != "entryYearTo" {
			entryOnly = false
			break
		}
	}
	if v.Status != "DRAFT" && !entryOnly {
		return nil, errors.New("در وضعیت غیر DRAFT فقط بازهٔ سال ورودی قابل ویرایش است.")
	}

	title, hasTitle, err := curriculumEditPatchString(patch, "title")
	if err != nil {
		return nil, err
	}
	if hasTitle {
		if title == nil || *title == "" || utf8.RuneCountInString(*title) > 150 {
			return nil, errors.New("عنوان نسخه الزامی و حداکثر ۱۵۰ نویسه است.")
		}
		v.Title = *title
	}
	code, hasCode, err := curriculumEditPatchString(patch, "versionCode")
	if err != nil {
		return nil, err
	}
	if hasCode {
		if code == nil || *code == "" || utf8.RuneCountInString(*code) > 20 {
			return nil, errors.New("کد نسخه الزامی و حداکثر ۲۰ نویسه است.")
		}
		v.VersionCode = *code
	}
	trackID, hasTrack, err := curriculumEditPatchID(patch, "trackId")
	if err != nil {
		return nil, err
	}
	if hasTrack {
		v.TrackID = trackID
		if trackID != nil {
			var ok bool
			if err := tx.QueryRow(ctx, `
				select exists(
				  select 1 from curriculum_tracks
				   where id = $1 and "majorId" = $2 and "universityId" = $3
				     and coalesce("isActive",1) = 1)`, *trackID, v.MajorID, uniID).Scan(&ok); err != nil {
				return nil, err
			}
			if !ok {
				return nil, errors.New("گرایش انتخابی متعلق به این رشته/دانشگاه نیست یا فعال نیست.")
			}
		}
	}
	entryFrom, hasEntryFrom, err := curriculumEditPatchInt(patch, "entryYearFrom")
	if err != nil {
		return nil, err
	}
	if hasEntryFrom {
		if entryFrom == nil || *entryFrom < 1200 || *entryFrom > 1600 {
			return nil, errors.New("سال شروع ورودی نامعتبر است.")
		}
		v.EntryYearFrom = *entryFrom
	}
	entryTo, hasEntryTo, err := curriculumEditPatchInt(patch, "entryYearTo")
	if err != nil {
		return nil, err
	}
	if hasEntryTo {
		if entryTo != nil && (*entryTo < 1200 || *entryTo > 1600) {
			return nil, errors.New("سال پایان ورودی نامعتبر است.")
		}
		v.EntryYearTo = entryTo
	}
	if v.EntryYearTo != nil && *v.EntryYearTo < v.EntryYearFrom {
		return nil, errors.New("سال پایان ورودی نمی‌تواند قبل از سال شروع باشد.")
	}
	effectiveFrom, hasEffectiveFrom, err := curriculumEditPatchString(patch, "effectiveFrom")
	if err != nil {
		return nil, err
	}
	if hasEffectiveFrom {
		v.EffectiveFrom = effectiveFrom
	}
	effectiveTo, hasEffectiveTo, err := curriculumEditPatchString(patch, "effectiveTo")
	if err != nil {
		return nil, err
	}
	if hasEffectiveTo {
		v.EffectiveTo = effectiveTo
	}
	normalizedFrom, fromJDN, err := curriculumEditEffectiveDate(v.EffectiveFrom)
	if err != nil {
		return nil, err
	}
	normalizedTo, toJDN, err := curriculumEditEffectiveDate(v.EffectiveTo)
	if err != nil {
		return nil, err
	}
	if normalizedFrom != nil && normalizedTo != nil && toJDN < fromJDN {
		return nil, errors.New("پایان بازهٔ اثرگذاری قبل از شروع آن است.")
	}
	v.EffectiveFrom, v.EffectiveTo = normalizedFrom, normalizedTo

	total, hasTotal, err := curriculumEditPatchFloat(patch, "totalRequiredUnits")
	if err != nil {
		return nil, err
	}
	if hasTotal {
		if total == nil || *total < 0 || *total > 9999.9 {
			return nil, errors.New("کل واحدهای لازم نامعتبر است.")
		}
		v.TotalRequiredUnits = *total
	}
	maxUnits, hasMaxUnits, err := curriculumEditPatchInt(patch, "maxUnitsPerTerm")
	if err != nil {
		return nil, err
	}
	if hasMaxUnits {
		if maxUnits != nil && (*maxUnits < 1 || *maxUnits > 60) {
			return nil, errors.New("سقف واحد ترم باید بین ۱ تا ۶۰ باشد.")
		}
		v.MaxUnitsPerTerm = maxUnits
	}
	minRoleUnits, hasMinRoleUnits, err := curriculumEditPatchMinRoleUnits(patch)
	if err != nil {
		return nil, err
	}
	if hasMinRoleUnits {
		v.MinRoleUnits = minRoleUnits
	}

	// Check the final identity tuple, including catalogKind.  Upstream only
	// checked a changed code against the old track; that hole is not copied.
	var duplicate bool
	if err := tx.QueryRow(ctx, `
		select exists(
		  select 1 from curriculum_versions
		   where "majorId" = $1 and "degreeLevelId" = $2
		     and coalesce("trackId",0) = coalesce($3,0)
		     and coalesce("catalogKind",'NORMAL') = $4
		     and "versionCode" = $5 and id <> $6)`,
		v.MajorID, v.DegreeLevelID, v.TrackID, v.CatalogKind, v.VersionCode, v.ID).Scan(&duplicate); err != nil {
		return nil, err
	}
	if duplicate {
		return nil, fmt.Errorf("نسخهٔ «%s» برای این رشته/مقطع/گرایش/کاتالوگ از قبل ثبت شده است.", v.VersionCode)
	}

	var minRoleArg any
	if len(v.MinRoleUnits) > 0 {
		raw, _ := json.Marshal(v.MinRoleUnits)
		minRoleArg = string(raw)
	}
	if entryOnly {
		_, err = tx.Exec(ctx, `
			update curriculum_versions
			   set "entryYearFrom" = $2, "entryYearTo" = $3, "updatedAt" = now()
			 where id = $1`, v.ID, v.EntryYearFrom, v.EntryYearTo)
	} else {
		_, err = tx.Exec(ctx, `
			update curriculum_versions
			   set title = $2, "versionCode" = $3, "trackId" = $4,
			       "entryYearFrom" = $5, "entryYearTo" = $6,
			       "effectiveFrom" = $7, "effectiveTo" = $8,
			       "totalRequiredUnits" = $9, "maxUnitsPerTerm" = $10,
			       "minRoleUnits" = $11, "updatedAt" = now()
			 where id = $1`, v.ID, v.Title, v.VersionCode, v.TrackID,
			v.EntryYearFrom, v.EntryYearTo, v.EffectiveFrom, v.EffectiveTo,
			strconv.FormatFloat(v.TotalRequiredUnits, 'f', -1, 64),
			v.MaxUnitsPerTerm, minRoleArg)
	}
	if err != nil {
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23505" {
			return nil, fmt.Errorf("نسخهٔ «%s» برای این رشته/مقطع/گرایش/کاتالوگ از قبل ثبت شده است.", v.VersionCode)
		}
		return nil, err
	}
	action := "CURRICULUM_VERSION_META_UPDATED"
	if entryOnly {
		action = "CURRICULUM_ENTRY_RANGE_UPDATED"
	}
	keys := make([]string, 0, len(patch))
	for key := range patch {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	curriculumAuditTx(ctx, tx, user.ID, action, v.ID, map[string]any{
		"fields": keys, "status": v.Status, "versionCode": v.VersionCode,
	})
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	if err := s.curriculumEditCounts(ctx, s.DB.Pool, v); err != nil {
		return nil, err
	}
	curriculumEditDeleteState(v)
	return &v.CurriculumEditMeta, nil
}

// CurriculumEditDeleteResult reports exactly what was removed.
type CurriculumEditDeleteResult struct {
	ID            int64  `json:"id"`
	VersionCode   string `json:"versionCode"`
	Title         string `json:"title"`
	Status        string `json:"status"`
	Courses       int    `json:"courses"`
	Rules         int    `json:"rules"`
	Approvals     int    `json:"approvals"`
	StudentGrants int    `json:"studentGrants"`
	Message       string `json:"message"`
}

// DeleteCurriculumEditVersion deletes only DRAFT/REVIEW/APPROVED versions
// with no student-course grants.  Status, tenant, dependency and counts are
// rechecked under the version row lock in the deleting transaction.
func (s *Service) DeleteCurriculumEditVersion(ctx context.Context, user *session.User, cookie string, versionID int64) (*CurriculumEditDeleteResult, error) {
	uniID, err := s.curriculumEditUniversity(ctx, user, cookie)
	if err != nil {
		return nil, err
	}
	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	v, err := loadCurriculumEditVersion(ctx, tx, uniID, versionID, true)
	if err != nil {
		return nil, err
	}
	if err := s.curriculumEditCounts(ctx, tx, v); err != nil {
		return nil, err
	}
	curriculumEditDeleteState(v)
	if !v.CanDelete {
		return nil, errors.New(v.DeleteBlockReason)
	}
	if _, err := tx.Exec(ctx, `update curriculum_versions set "approvalId" = null where id = $1`, v.ID); err != nil {
		return nil, err
	}
	if _, err := tx.Exec(ctx, `delete from curriculum_approvals where "curriculumVersionId" = $1`, v.ID); err != nil {
		return nil, err
	}
	if _, err := tx.Exec(ctx, `delete from course_rules where "syllabusId" = $1`, v.ID); err != nil {
		return nil, err
	}
	if _, err := tx.Exec(ctx, `delete from curriculum_courses where "curriculumVersionId" = $1`, v.ID); err != nil {
		return nil, err
	}
	tag, err := tx.Exec(ctx, `delete from curriculum_versions where id = $1`, v.ID)
	if err != nil {
		return nil, err
	}
	if tag.RowsAffected() != 1 {
		return nil, errors.New("حذف نسخه انجام نشد؛ نسخه هم‌زمان تغییر کرده است.")
	}
	result := &CurriculumEditDeleteResult{
		ID: v.ID, VersionCode: v.VersionCode, Title: v.Title, Status: v.Status,
		Courses: v.CourseCount, Rules: v.RuleCount, Approvals: v.ApprovalCount,
		StudentGrants: v.StudentGrantCount,
		Message:       fmt.Sprintf("نسخهٔ منتشرنشدهٔ «%s» حذف شد.", v.VersionCode),
	}
	curriculumAuditTx(ctx, tx, user.ID, "CURRICULUM_VERSION_DELETED", v.ID, result)
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return result, nil
}

// curriculumEditRoleFromBankType is the complete bank-roles.ts mapping.  The
// older roleFromBankType only knew four Persian labels and silently turned
// SPECIALIZED/COMPENSATORY into CORE.
func curriculumEditRoleFromBankType(courseType *string) string {
	if courseType == nil {
		return "CORE"
	}
	t := strings.TrimSpace(*courseType)
	t = strings.NewReplacer("ي", "ی", "ك", "ک", "ة", "ه", "\u200c", " ").Replace(t)
	compact := strings.Join(strings.Fields(t), "")
	upper := strings.ToUpper(compact)
	if curriculumEditValidRoles[upper] {
		return upper
	}
	switch compact {
	case "عمومی", "درسعمومی":
		return "GENERAL"
	case "پایه", "درسپایه":
		return "CORE"
	case "تخصصی", "درستخصصی":
		return "SPECIALIZED"
	case "اصلی", "درساصلی":
		return "MAJOR"
	case "اختیاری", "درساختیاری":
		return "ELECTIVE"
	case "جبرانی", "درسجبرانی":
		return "COMPENSATORY"
	case "کارآموزی":
		return "INTERNSHIP"
	case "کارگاه":
		return "WORKSHOP"
	case "PROJECT", "پروژه", "پایاننامه", "پایان‌نامه":
		return "THESIS"
	}
	if strings.Contains(compact, "پایاننامه") || strings.Contains(compact, "پروژه") {
		return "THESIS"
	}
	if strings.Contains(compact, "کارآموزی") {
		return "INTERNSHIP"
	}
	if strings.Contains(compact, "کارگاه") {
		return "WORKSHOP"
	}
	return "CORE"
}

func curriculumEditFlag(v *int, fallback int, label string) (int, error) {
	if v == nil {
		return fallback, nil
	}
	if *v != 0 && *v != 1 {
		return 0, fmt.Errorf("مقدار «%s» باید ۰ یا ۱ باشد.", label)
	}
	return *v, nil
}

func curriculumEditGradeCode(v *string, wantPassed bool, label string) (*string, error) {
	if v == nil || strings.TrimSpace(*v) == "" {
		return nil, nil
	}
	code := strings.TrimSpace(*v)
	if gradestatus.TitleOf(code) == nil {
		return nil, fmt.Errorf("کد وضعیت %s «%s» معتبر نیست.", label, code)
	}
	if gradestatus.IsPassed(code) != wantPassed {
		if wantPassed {
			return nil, fmt.Errorf("کد وضعیت قبولی «%s» از کدهای قبولی نیست.", code)
		}
		return nil, fmt.Errorf("کد وضعیت مردودی «%s» از کدهای مردودی نیست.", code)
	}
	return &code, nil
}

type curriculumEditPreparedCourse struct {
	input      CurriculumAddCourse
	roleType   string
	isRequired int
	isElective int
	isGrad     int
	autoCoreq  int
	passCode   *string
	failCode   *string
	code       string
	title      string
}

func curriculumEditPrepareCourse(it CurriculumAddCourse, courseType *string, code, title string) (*curriculumEditPreparedCourse, error) {
	if it.CourseID <= 0 {
		return nil, errors.New("شناسهٔ درس نامعتبر است.")
	}
	role := strings.ToUpper(strings.TrimSpace(it.RoleType))
	if role == "" {
		role = curriculumEditRoleFromBankType(courseType)
	} else if !curriculumEditValidRoles[role] {
		return nil, fmt.Errorf("نقش درس «%s» معتبر نیست.", it.RoleType)
	}
	if it.RecommendedSemester != nil && (*it.RecommendedSemester < 1 || *it.RecommendedSemester > 9) {
		return nil, errors.New("ترم پیشنهادی باید بین ۱ تا ۹ باشد.")
	}
	if it.MinGrade != nil && (*it.MinGrade < 0 || *it.MinGrade > 20 || math.IsNaN(*it.MinGrade) || math.IsInf(*it.MinGrade, 0)) {
		return nil, errors.New("کف نمرهٔ درس باید بین ۰ تا ۲۰ باشد.")
	}
	isRequired, err := curriculumEditFlag(it.IsRequired, 1, "الزامی")
	if err != nil {
		return nil, err
	}
	isElective, err := curriculumEditFlag(it.IsElective, 0, "اختیاری")
	if err != nil {
		return nil, err
	}
	isGrad, err := curriculumEditFlag(it.IsGraduationRequired, 0, "شرط فارغ‌التحصیلی")
	if err != nil {
		return nil, err
	}
	autoCoreq, err := curriculumEditFlag(it.AutoCorequisiteAllowed, 0, "هم‌نیاز خودکار")
	if err != nil {
		return nil, err
	}
	passCode, err := curriculumEditGradeCode(it.PassGradeStatusCode, true, "قبولی")
	if err != nil {
		return nil, err
	}
	failCode, err := curriculumEditGradeCode(it.FailGradeStatusCode, false, "مردودی")
	if err != nil {
		return nil, err
	}
	return &curriculumEditPreparedCourse{
		input: it, roleType: role, isRequired: isRequired, isElective: isElective,
		isGrad: isGrad, autoCoreq: autoCoreq, passCode: passCode, failCode: failCode,
		code: code, title: title,
	}, nil
}

// CurriculumEditAddResult is shared by single and bulk add.
type CurriculumEditAddResult struct {
	Added   int     `json:"added"`
	Skipped []int64 `json:"skipped"`
	Message string  `json:"message"`
}

func (s *Service) addCurriculumEditCourses(ctx context.Context, user *session.User, cookie string, versionID int64, items []CurriculumAddCourse, bulk bool) (*CurriculumEditAddResult, error) {
	uniID, err := s.curriculumEditUniversity(ctx, user, cookie)
	if err != nil {
		return nil, err
	}
	if len(items) == 0 {
		return nil, errors.New("درسی برای افزودن ارسال نشده است.")
	}
	if len(items) > 200 {
		return nil, errors.New("در هر درخواست حداکثر ۲۰۰ درس قابل افزودن است.")
	}
	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	v, err := loadCurriculumEditVersion(ctx, tx, uniID, versionID, true)
	if err != nil {
		return nil, err
	}
	if err := curriculumEditAssertDraft(v); err != nil {
		return nil, err
	}

	ids := make([]int64, 0, len(items))
	seenInput := map[int64]bool{}
	skipped := []int64{}
	uniqueItems := []CurriculumAddCourse{}
	for _, it := range items {
		if it.CourseID <= 0 {
			return nil, errors.New("شناسهٔ درس نامعتبر است.")
		}
		if seenInput[it.CourseID] {
			if !bulk {
				return nil, errors.New("درس تکراری در درخواست وجود دارد.")
			}
			skipped = append(skipped, it.CourseID)
			continue
		}
		seenInput[it.CourseID] = true
		ids = append(ids, it.CourseID)
		uniqueItems = append(uniqueItems, it)
	}

	type bankRow struct {
		code, title string
		courseType  *string
	}
	bank := map[int64]bankRow{}
	rows, err := tx.Query(ctx, `
		select id, code, title, "courseType" from courses
		 where id = any($1::bigint[]) and "universityId" = $2`, ids, uniID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var id int64
		var r bankRow
		if err := rows.Scan(&id, &r.code, &r.title, &r.courseType); err != nil {
			rows.Close()
			return nil, err
		}
		bank[id] = r
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, err
	}
	rows.Close()
	for _, id := range ids {
		if _, ok := bank[id]; !ok {
			return nil, fmt.Errorf("درس %d در بانک دروس این دانشگاه یافت نشد.", id)
		}
	}

	existing := map[int64]bool{}
	erows, err := tx.Query(ctx, `
		select "courseId" from curriculum_courses
		 where "curriculumVersionId" = $1 and "courseId" = any($2::bigint[])`, versionID, ids)
	if err != nil {
		return nil, err
	}
	for erows.Next() {
		var id int64
		if err := erows.Scan(&id); err != nil {
			erows.Close()
			return nil, err
		}
		existing[id] = true
	}
	if err := erows.Err(); err != nil {
		erows.Close()
		return nil, err
	}
	erows.Close()

	prepared := []*curriculumEditPreparedCourse{}
	for _, it := range uniqueItems {
		if existing[it.CourseID] {
			if !bulk {
				return nil, errors.New("این درس از قبل در نسخه وجود دارد.")
			}
			skipped = append(skipped, it.CourseID)
			continue
		}
		b := bank[it.CourseID]
		p, err := curriculumEditPrepareCourse(it, b.courseType, b.code, b.title)
		if err != nil {
			return nil, err
		}
		prepared = append(prepared, p)
	}

	for _, p := range prepared {
		var minGrade any
		if p.input.MinGrade != nil {
			minGrade = strconv.FormatFloat(*p.input.MinGrade, 'f', -1, 64)
		}
		if _, err := tx.Exec(ctx, `
			insert into curriculum_courses (
			  "curriculumVersionId", "courseId", "roleType", "recommendedSemester",
			  "isRequired", "isElective", "isGraduationRequired", "minGrade",
			  "autoCorequisiteAllowed", "passGradeStatusCode", "failGradeStatusCode",
			  "universityId")
			values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
			versionID, p.input.CourseID, p.roleType, p.input.RecommendedSemester,
			p.isRequired, p.isElective, p.isGrad, minGrade, p.autoCoreq,
			p.passCode, p.failCode, uniID); err != nil {
			return nil, err
		}
	}
	addedIDs := make([]int64, 0, len(prepared))
	for _, p := range prepared {
		addedIDs = append(addedIDs, p.input.CourseID)
	}
	curriculumAuditTx(ctx, tx, user.ID, "CURRICULUM_COURSES_ADDED", versionID, map[string]any{
		"courseIds": addedIDs, "skipped": skipped, "bulk": bulk,
	})
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	message := fmt.Sprintf("%d درس به نسخه افزوده شد.", len(prepared))
	if !bulk && len(prepared) == 1 {
		message = fmt.Sprintf("درس «%s» با نقش %s به نسخه افزوده شد.", prepared[0].title, prepared[0].roleType)
	}
	if skipped == nil {
		skipped = []int64{}
	}
	return &CurriculumEditAddResult{Added: len(prepared), Skipped: skipped, Message: message}, nil
}

// AddCurriculumEditCourse adds one bank course with an explicit valid role,
// or a role derived from the bank course type when roleType is omitted.
func (s *Service) AddCurriculumEditCourse(ctx context.Context, user *session.User, cookie string, versionID int64, item CurriculumAddCourse) (*CurriculumEditAddResult, error) {
	return s.addCurriculumEditCourses(ctx, user, cookie, versionID, []CurriculumAddCourse{item}, false)
}

// BulkAddCurriculumEditCourses validates every item before writing, skips
// duplicates already in the version, and inserts the rest atomically.
func (s *Service) BulkAddCurriculumEditCourses(ctx context.Context, user *session.User, cookie string, versionID int64, items []CurriculumAddCourse) (*CurriculumEditAddResult, error) {
	return s.addCurriculumEditCourses(ctx, user, cookie, versionID, items, true)
}

func curriculumEditNumber(v any) (float64, bool) {
	switch n := v.(type) {
	case float64:
		return n, !math.IsNaN(n) && !math.IsInf(n, 0)
	case float32:
		f := float64(n)
		return f, !math.IsNaN(f) && !math.IsInf(f, 0)
	case int:
		return float64(n), true
	case int64:
		return float64(n), true
	case json.Number:
		f, err := n.Float64()
		return f, err == nil && !math.IsNaN(f) && !math.IsInf(f, 0)
	case string:
		f, err := strconv.ParseFloat(strings.TrimSpace(curriculumEditNormalizeDigits(n)), 64)
		return f, err == nil && !math.IsNaN(f) && !math.IsInf(f, 0)
	default:
		return 0, false
	}
}

func curriculumEditNormalizeTree(raw any, allowed map[string]bool, selfCode string) (*CurriculumEditLogicNode, error) {
	if raw == nil {
		return nil, nil
	}
	seen := map[string]bool{}
	leaves := 0
	var walk func(v any, depth int) (*CurriculumEditLogicNode, error)
	walk = func(v any, depth int) (*CurriculumEditLogicNode, error) {
		if depth > 8 {
			return nil, errors.New("عمق درخت قاعده بیش از حد مجاز است.")
		}
		obj, ok := v.(map[string]any)
		if !ok {
			return nil, errors.New("هر شرط درخت قاعده باید یک شیء باشد.")
		}
		for key := range obj {
			switch key {
			case "course", "minGrade", "unitsPassed", "minSemester", "operator", "conditions":
			default:
				return nil, fmt.Errorf("فیلد «%s» در درخت قاعده مجاز نیست.", key)
			}
		}
		_, hasOperator := obj["operator"]
		_, hasConditions := obj["conditions"]
		if hasOperator || hasConditions {
			for _, key := range []string{"course", "minGrade", "unitsPassed", "minSemester"} {
				if _, exists := obj[key]; exists {
					return nil, errors.New("گروه قاعده نمی‌تواند هم‌زمان شرط برگ داشته باشد.")
				}
			}
			op := "AND"
			if rawOp, exists := obj["operator"]; exists && rawOp != nil {
				op = strings.ToUpper(strings.TrimSpace(fmt.Sprint(rawOp)))
			}
			if op != "AND" && op != "OR" {
				return nil, fmt.Errorf("عملگر نامعتبر در درخت قاعده: «%s» (فقط AND/OR مجاز است).", op)
			}
			rawConditions, ok := obj["conditions"].([]any)
			if !ok {
				if obj["conditions"] == nil {
					return nil, nil
				}
				return nil, errors.New("شرایط درخت قاعده باید فهرست باشد.")
			}
			node := &CurriculumEditLogicNode{Operator: op, Conditions: []CurriculumEditLogicNode{}}
			for _, item := range rawConditions {
				child, err := walk(item, depth+1)
				if err != nil {
					return nil, err
				}
				if child != nil {
					node.Conditions = append(node.Conditions, *child)
				}
			}
			if len(node.Conditions) == 0 {
				return nil, nil
			}
			return node, nil
		}

		leaves++
		if leaves > 100 {
			return nil, errors.New("تعداد شرط‌های قاعده بیش از حد مجاز است.")
		}
		node := &CurriculumEditLogicNode{}
		if rawCourse, exists := obj["course"]; exists && rawCourse != nil {
			node.Course = strings.TrimSpace(fmt.Sprint(rawCourse))
		}
		if rawMinGrade, exists := obj["minGrade"]; exists && rawMinGrade != nil {
			f, ok := curriculumEditNumber(rawMinGrade)
			if !ok || f < 0 || f > 20 {
				return nil, errors.New("کف نمرهٔ شرط پیش‌نیاز باید بین ۰ تا ۲۰ باشد.")
			}
			node.MinGrade = &f
		}
		if rawUnits, exists := obj["unitsPassed"]; exists && rawUnits != nil {
			f, ok := curriculumEditNumber(rawUnits)
			if !ok || f <= 0 || f > 1000 {
				return nil, errors.New("شرط واحد گذرانده نامعتبر است.")
			}
			node.UnitsPassed = &f
		}
		if rawSemester, exists := obj["minSemester"]; exists && rawSemester != nil {
			f, ok := curriculumEditNumber(rawSemester)
			if !ok || f != math.Trunc(f) || f < 1 || f > 20 {
				return nil, errors.New("شرط حداقل ترم نامعتبر است.")
			}
			n := int(f)
			node.MinSemester = &n
		}
		if node.Course == "" && node.UnitsPassed == nil && node.MinSemester == nil {
			return nil, errors.New("شرط قاعده باید شامل درس، واحد گذرانده یا حداقل ترم باشد.")
		}
		if node.Course == "" && node.MinGrade != nil {
			return nil, errors.New("کف نمره فقط همراه شرط درس معنا دارد.")
		}
		if node.Course != "" {
			if selfCode != "" && node.Course == selfCode {
				return nil, errors.New("درس نمی‌تواند پیش‌نیاز یا هم‌نیاز خودش باشد.")
			}
			if allowed != nil && !allowed[node.Course] {
				return nil, fmt.Errorf("درس «%s» در این نسخهٔ برنامهٔ درسی نیست.", node.Course)
			}
			if seen[node.Course] {
				return nil, fmt.Errorf("درس «%s» در قاعده تکراری است.", node.Course)
			}
			seen[node.Course] = true
		}
		return node, nil
	}

	node, err := walk(raw, 0)
	if err != nil || node == nil {
		return node, err
	}
	if node.Operator == "" {
		node = &CurriculumEditLogicNode{Operator: "AND", Conditions: []CurriculumEditLogicNode{*node}}
	}
	return node, nil
}

func curriculumEditParseStoredTree(raw string) (*CurriculumEditLogicNode, error) {
	var parsed any
	if err := json.Unmarshal([]byte(raw), &parsed); err != nil {
		return nil, err
	}
	// Stored trees are displayed complete.  Membership/self checks belong to
	// saving, so a legacy reference does not hide the whole rule here.
	return curriculumEditNormalizeTree(parsed, nil, "")
}

func curriculumEditNodeToRaw(node *CurriculumEditLogicNode) (any, error) {
	if node == nil {
		return nil, nil
	}
	raw, err := json.Marshal(node)
	if err != nil {
		return nil, err
	}
	var parsed any
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return nil, err
	}
	return parsed, nil
}

// CurriculumEditRulesInput is the atomic complete-rule save.  Has* fields
// are set by the HTTP decoder from JSON key presence, so an omitted rule is
// left untouched while an explicit null/empty group deletes it.
type CurriculumEditRulesInput struct {
	CourseID            int64                    `json:"courseId"`
	Prereq              *CurriculumEditLogicNode `json:"prereq"`
	Coreq               *CurriculumEditLogicNode `json:"coreq"`
	MinGrade            *float64                 `json:"minGrade"`
	PassGradeStatusCode *string                  `json:"passGradeStatusCode"`
	FailGradeStatusCode *string                  `json:"failGradeStatusCode"`

	HasPrereq   bool `json:"-"`
	HasCoreq    bool `json:"-"`
	HasMinGrade bool `json:"-"`
	HasPassCode bool `json:"-"`
	HasFailCode bool `json:"-"`
}

// CurriculumEditRulesResult returns the normalized trees actually stored.
type CurriculumEditRulesResult struct {
	CourseID int64                    `json:"courseId"`
	Prereq   *CurriculumEditLogicNode `json:"prereq"`
	Coreq    *CurriculumEditLogicNode `json:"coreq"`
	Message  string                   `json:"message"`
}

func curriculumEditUpsertRule(ctx context.Context, tx pgx.Tx, uniID, versionID, courseID int64, ruleType string, node *CurriculumEditLogicNode) error {
	if node == nil {
		_, err := tx.Exec(ctx, `
			delete from course_rules
			 where "syllabusId" = $1 and "courseId" = $2 and "ruleType" = $3`,
			versionID, courseID, ruleType)
		return err
	}
	raw, err := json.Marshal(node)
	if err != nil {
		return err
	}
	var existing int64
	err = tx.QueryRow(ctx, `
		select id from course_rules
		 where "syllabusId" = $1 and "courseId" = $2 and "ruleType" = $3
		 order by id limit 1 for update`, versionID, courseID, ruleType).Scan(&existing)
	if err == nil {
		// customPassingGrade is deliberately preserved.
		_, err = tx.Exec(ctx, `
			update course_rules set "logicTree" = $2, "universityId" = $3 where id = $1`,
			existing, string(raw), uniID)
		return err
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return err
	}
	_, err = tx.Exec(ctx, `
		insert into course_rules ("courseId", "syllabusId", "ruleType", "logicTree", "universityId")
		values ($1,$2,$3,$4,$5)`, courseID, versionID, ruleType, string(raw), uniID)
	return err
}

// SaveCurriculumEditRules saves prereq, coreq, passing grade and grade-status
// codes in one transaction.  Upstream used several non-atomic actions.
func (s *Service) SaveCurriculumEditRules(ctx context.Context, user *session.User, cookie string, versionID int64, in CurriculumEditRulesInput) (*CurriculumEditRulesResult, error) {
	uniID, err := s.curriculumEditUniversity(ctx, user, cookie)
	if err != nil {
		return nil, err
	}
	if in.CourseID <= 0 {
		return nil, errors.New("شناسهٔ درس نامعتبر است.")
	}
	if !in.HasPrereq && !in.HasCoreq && !in.HasMinGrade && !in.HasPassCode && !in.HasFailCode {
		return nil, errors.New("تغییری برای ذخیرهٔ قواعد ارسال نشده است.")
	}
	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	v, err := loadCurriculumEditVersion(ctx, tx, uniID, versionID, true)
	if err != nil {
		return nil, err
	}
	if err := curriculumEditAssertDraft(v); err != nil {
		return nil, err
	}

	var selfCode string
	var currentMinGrade *float64
	var currentPassCode, currentFailCode *string
	err = tx.QueryRow(ctx, `
		select c.code, cc."minGrade"::float8, cc."passGradeStatusCode", cc."failGradeStatusCode"
		  from curriculum_courses cc
		  join courses c on c.id = cc."courseId" and c."universityId" = $3
		 where cc."curriculumVersionId" = $1 and cc."courseId" = $2
		 for update of cc`, versionID, in.CourseID, uniID).
		Scan(&selfCode, &currentMinGrade, &currentPassCode, &currentFailCode)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, errors.New("ابتدا درس را به نسخه اضافه کنید.")
	}
	if err != nil {
		return nil, err
	}

	allowed := map[string]bool{}
	rows, err := tx.Query(ctx, `
		select c.code from curriculum_courses cc
		  join courses c on c.id = cc."courseId" and c."universityId" = $2
		 where cc."curriculumVersionId" = $1`, versionID, uniID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var code string
		if err := rows.Scan(&code); err != nil {
			rows.Close()
			return nil, err
		}
		allowed[code] = true
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, err
	}
	rows.Close()

	var prereq, coreq *CurriculumEditLogicNode
	if in.HasPrereq {
		raw, err := curriculumEditNodeToRaw(in.Prereq)
		if err != nil {
			return nil, err
		}
		prereq, err = curriculumEditNormalizeTree(raw, allowed, selfCode)
		if err != nil {
			return nil, err
		}
	}
	if in.HasCoreq {
		raw, err := curriculumEditNodeToRaw(in.Coreq)
		if err != nil {
			return nil, err
		}
		coreq, err = curriculumEditNormalizeTree(raw, allowed, selfCode)
		if err != nil {
			return nil, err
		}
	}

	minGrade := currentMinGrade
	if in.HasMinGrade {
		if in.MinGrade != nil && (*in.MinGrade < 0 || *in.MinGrade > 20 || math.IsNaN(*in.MinGrade) || math.IsInf(*in.MinGrade, 0)) {
			return nil, errors.New("کف نمرهٔ درس باید بین ۰ تا ۲۰ باشد.")
		}
		minGrade = in.MinGrade
	}
	passCode := currentPassCode
	if in.HasPassCode {
		passCode, err = curriculumEditGradeCode(in.PassGradeStatusCode, true, "قبولی")
		if err != nil {
			return nil, err
		}
	}
	failCode := currentFailCode
	if in.HasFailCode {
		failCode, err = curriculumEditGradeCode(in.FailGradeStatusCode, false, "مردودی")
		if err != nil {
			return nil, err
		}
	}
	var minGradeArg any
	if minGrade != nil {
		minGradeArg = strconv.FormatFloat(*minGrade, 'f', -1, 64)
	}
	if _, err := tx.Exec(ctx, `
		update curriculum_courses
		   set "minGrade" = $3, "passGradeStatusCode" = $4, "failGradeStatusCode" = $5
		 where "curriculumVersionId" = $1 and "courseId" = $2`,
		versionID, in.CourseID, minGradeArg, passCode, failCode); err != nil {
		return nil, err
	}
	if in.HasPrereq {
		if err := curriculumEditUpsertRule(ctx, tx, uniID, versionID, in.CourseID, "PREREQ", prereq); err != nil {
			return nil, err
		}
	}
	if in.HasCoreq {
		if err := curriculumEditUpsertRule(ctx, tx, uniID, versionID, in.CourseID, "COREQ", coreq); err != nil {
			return nil, err
		}
	}
	curriculumAuditTx(ctx, tx, user.ID, "CURRICULUM_RULES_UPDATED", versionID, map[string]any{
		"courseId": in.CourseID, "courseCode": selfCode,
		"hasPrereq": in.HasPrereq, "hasCoreq": in.HasCoreq,
		"prereq": prereq, "coreq": coreq,
	})
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return &CurriculumEditRulesResult{
		CourseID: in.CourseID, Prereq: prereq, Coreq: coreq,
		Message: "قواعد درس به‌صورت کامل ذخیره شد.",
	}, nil
}

type curriculumEditTextToken struct {
	kind string // CODE | AND | OR | LPAREN | RPAREN
	code string
}

func curriculumEditTokenizeRequisiteText(text string) []curriculumEditTextToken {
	s := curriculumEditNormalizeDigits(strings.TrimSpace(text))
	s = strings.NewReplacer("ي", "ی", "ك", "ک", "ة", "ه", "\u200c", " ").Replace(s)
	// Drop a leading cell label such as «پیش‌نیاز:» / «هم‌نیاز:».
	if idx := strings.Index(s, ":"); idx >= 0 && idx <= 40 {
		label := s[:idx]
		if strings.Contains(label, "پیش") || strings.Contains(label, "هم") || strings.Contains(strings.ToLower(label), "prereq") || strings.Contains(strings.ToLower(label), "coreq") {
			s = strings.TrimSpace(s[idx+1:])
		}
	}
	tokens := []curriculumEditTextToken{}
	runes := []rune(s)
	isWord := func(r rune) bool {
		return (r >= '0' && r <= '9') || (r >= 'A' && r <= 'Z') || (r >= 'a' && r <= 'z') ||
			r == '-' || r == '_' || (r >= '\u0600' && r <= '\u06FF')
	}
	for i := 0; i < len(runes); {
		r := runes[i]
		switch {
		case r == '(':
			tokens = append(tokens, curriculumEditTextToken{kind: "LPAREN"})
			i++
		case r == ')':
			tokens = append(tokens, curriculumEditTextToken{kind: "RPAREN"})
			i++
		case r == '|':
			tokens = append(tokens, curriculumEditTextToken{kind: "OR"})
			i++
		case r == '&' || r == ',' || r == '،' || r == ';' || r == '؛' || r == '+':
			tokens = append(tokens, curriculumEditTextToken{kind: "AND"})
			i++
		case isWord(r):
			j := i
			for j < len(runes) && isWord(runes[j]) {
				j++
			}
			word := strings.Trim(string(runes[i:j]), "-_")
			i = j
			if word == "یا" {
				tokens = append(tokens, curriculumEditTextToken{kind: "OR"})
				continue
			}
			if word == "و" {
				tokens = append(tokens, curriculumEditTextToken{kind: "AND"})
				continue
			}
			digits := 0
			latinOrDigit := true
			for _, wr := range word {
				if wr >= '0' && wr <= '9' {
					digits++
				} else if !((wr >= 'A' && wr <= 'Z') || (wr >= 'a' && wr <= 'z') || wr == '-' || wr == '_') {
					latinOrDigit = false
				}
			}
			if latinOrDigit && digits >= 2 && digits <= 6 && len([]rune(word)) <= 20 {
				tokens = append(tokens, curriculumEditTextToken{kind: "CODE", code: word})
			}
		default:
			i++
		}
	}
	return tokens
}

func curriculumEditFlattenRule(node *CurriculumEditLogicNode) *CurriculumEditLogicNode {
	if node == nil || node.Operator == "" {
		return node
	}
	out := &CurriculumEditLogicNode{Operator: node.Operator, Conditions: []CurriculumEditLogicNode{}}
	seenLeaf := map[string]bool{}
	for _, child := range node.Conditions {
		flat := curriculumEditFlattenRule(&child)
		if flat == nil {
			continue
		}
		if flat.Operator == node.Operator {
			for _, grandchild := range flat.Conditions {
				if grandchild.Operator == "" && grandchild.Course != "" {
					if seenLeaf[grandchild.Course] {
						continue
					}
					seenLeaf[grandchild.Course] = true
				}
				out.Conditions = append(out.Conditions, grandchild)
			}
			continue
		}
		if flat.Operator == "" && flat.Course != "" {
			if seenLeaf[flat.Course] {
				continue
			}
			seenLeaf[flat.Course] = true
		}
		out.Conditions = append(out.Conditions, *flat)
	}
	if len(out.Conditions) == 0 {
		return nil
	}
	return out
}

// curriculumEditParseRequisiteText ports prereq-text.ts: |/یا is OR;
// &, comma, semicolon, + and و are AND; parentheses group; adjacency is AND.
func curriculumEditParseRequisiteText(text string) *CurriculumEditLogicNode {
	tokens := curriculumEditTokenizeRequisiteText(text)
	if len(tokens) == 0 {
		return nil
	}
	pos := 0
	var parseOr func() *CurriculumEditLogicNode
	var parseAnd func() *CurriculumEditLogicNode
	var parseFactor func() *CurriculumEditLogicNode
	combine := func(op string, left, right *CurriculumEditLogicNode) *CurriculumEditLogicNode {
		if left == nil {
			return right
		}
		if right == nil {
			return left
		}
		return curriculumEditFlattenRule(&CurriculumEditLogicNode{
			Operator: op, Conditions: []CurriculumEditLogicNode{*left, *right},
		})
	}
	parseFactor = func() *CurriculumEditLogicNode {
		for pos < len(tokens) && (tokens[pos].kind == "AND" || tokens[pos].kind == "OR") {
			pos++
		}
		if pos >= len(tokens) {
			return nil
		}
		tok := tokens[pos]
		pos++
		switch tok.kind {
		case "CODE":
			return &CurriculumEditLogicNode{Course: tok.code}
		case "LPAREN":
			node := parseOr()
			if pos < len(tokens) && tokens[pos].kind == "RPAREN" {
				pos++
			}
			return node
		default:
			return nil
		}
	}
	parseAnd = func() *CurriculumEditLogicNode {
		left := parseFactor()
		for pos < len(tokens) {
			if tokens[pos].kind == "AND" {
				pos++
				left = combine("AND", left, parseFactor())
				continue
			}
			if tokens[pos].kind == "CODE" || tokens[pos].kind == "LPAREN" {
				left = combine("AND", left, parseFactor())
				continue
			}
			break
		}
		return left
	}
	parseOr = func() *CurriculumEditLogicNode {
		left := parseAnd()
		for pos < len(tokens) && tokens[pos].kind == "OR" {
			pos++
			left = combine("OR", left, parseAnd())
		}
		return left
	}
	node := curriculumEditFlattenRule(parseOr())
	if node == nil {
		return nil
	}
	if node.Operator == "" {
		node = &CurriculumEditLogicNode{Operator: "AND", Conditions: []CurriculumEditLogicNode{*node}}
	}
	return node
}

func curriculumEditFilterRuleCodes(node *CurriculumEditLogicNode, allowed map[string]bool, selfCode string, unknown map[string]bool) *CurriculumEditLogicNode {
	if node == nil {
		return nil
	}
	if node.Operator == "" {
		if node.Course != "" && (node.Course == selfCode || !allowed[node.Course]) {
			unknown[node.Course] = true
			return nil
		}
		return node
	}
	out := &CurriculumEditLogicNode{Operator: node.Operator, Conditions: []CurriculumEditLogicNode{}}
	for _, child := range node.Conditions {
		filtered := curriculumEditFilterRuleCodes(&child, allowed, selfCode, unknown)
		if filtered != nil {
			out.Conditions = append(out.Conditions, *filtered)
		}
	}
	if len(out.Conditions) == 0 {
		return nil
	}
	return curriculumEditFlattenRule(out)
}

// CurriculumEditSyncResult reports requisite-sync statistics.
type CurriculumEditSyncResult struct {
	CoursesScanned  int      `json:"coursesScanned"`
	PrereqWritten   int      `json:"prereqWritten"`
	CoreqWritten    int      `json:"coreqWritten"`
	SkippedExisting int      `json:"skippedExisting"`
	UnknownCodes    []string `json:"unknownCodes"`
	Message         string   `json:"message"`
}

// SyncCurriculumEditRequisites ports syncRequisiteRulesAction.  Like
// upstream it deliberately has no DRAFT assertion: it completes migrated
// data, including on a published version.  Tenant ownership is still strict,
// existing manual rules are preserved unless overwrite is set, and writes +
// audit are one transaction.
func (s *Service) SyncCurriculumEditRequisites(ctx context.Context, user *session.User, cookie string, versionID int64, overwrite bool) (*CurriculumEditSyncResult, error) {
	uniID, err := s.curriculumEditUniversity(ctx, user, cookie)
	if err != nil {
		return nil, err
	}
	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	v, err := loadCurriculumEditVersion(ctx, tx, uniID, versionID, true)
	if err != nil {
		return nil, err
	}
	_ = v

	type courseRow struct {
		id         int64
		code       string
		prereqText *string
		coreqText  *string
	}
	courses := []courseRow{}
	allowed := map[string]bool{}
	rows, err := tx.Query(ctx, `
		select c.id, c.code, to_jsonb(c)->>'prereqText', c."coRequisites"
		  from curriculum_courses cc
		  join courses c on c.id = cc."courseId" and c."universityId" = $2
		 where cc."curriculumVersionId" = $1
		 order by c.code, c.id`, versionID, uniID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var r courseRow
		if err := rows.Scan(&r.id, &r.code, &r.prereqText, &r.coreqText); err != nil {
			rows.Close()
			return nil, err
		}
		courses = append(courses, r)
		allowed[r.code] = true
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, err
	}
	rows.Close()

	existing := map[string]bool{}
	erows, err := tx.Query(ctx, `
		select "courseId", "ruleType" from course_rules where "syllabusId" = $1`, versionID)
	if err != nil {
		return nil, err
	}
	for erows.Next() {
		var courseID int64
		var ruleType string
		if err := erows.Scan(&courseID, &ruleType); err != nil {
			erows.Close()
			return nil, err
		}
		existing[fmt.Sprintf("%d:%s", courseID, ruleType)] = true
	}
	if err := erows.Err(); err != nil {
		erows.Close()
		return nil, err
	}
	erows.Close()

	result := &CurriculumEditSyncResult{CoursesScanned: len(courses), UnknownCodes: []string{}}
	unknown := map[string]bool{}
	for _, course := range courses {
		for _, item := range []struct {
			ruleType string
			text     *string
		}{
			{"PREREQ", course.prereqText},
			{"COREQ", course.coreqText},
		} {
			if item.text == nil || strings.TrimSpace(*item.text) == "" {
				continue
			}
			node := curriculumEditParseRequisiteText(*item.text)
			node = curriculumEditFilterRuleCodes(node, allowed, course.code, unknown)
			if node == nil {
				continue
			}
			key := fmt.Sprintf("%d:%s", course.id, item.ruleType)
			if existing[key] && !overwrite {
				result.SkippedExisting++
				continue
			}
			if err := curriculumEditUpsertRule(ctx, tx, uniID, versionID, course.id, item.ruleType, node); err != nil {
				return nil, err
			}
			existing[key] = true
			if item.ruleType == "PREREQ" {
				result.PrereqWritten++
			} else {
				result.CoreqWritten++
			}
		}
	}
	for code := range unknown {
		result.UnknownCodes = append(result.UnknownCodes, code)
	}
	sort.Strings(result.UnknownCodes)
	result.Message = fmt.Sprintf("همگام‌سازی قواعد انجام شد: %d پیش‌نیاز و %d هم‌نیاز نوشته شد، %d قاعدهٔ موجود حفظ شد.",
		result.PrereqWritten, result.CoreqWritten, result.SkippedExisting)
	curriculumAuditTx(ctx, tx, user.ID, "CURRICULUM_REQUISITE_SYNC", versionID, map[string]any{
		"overwrite": overwrite, "coursesScanned": result.CoursesScanned,
		"prereqWritten": result.PrereqWritten, "coreqWritten": result.CoreqWritten,
		"skippedExisting": result.SkippedExisting, "unknownCodes": result.UnknownCodes,
	})
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return result, nil
}
