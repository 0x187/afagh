// ═══ Online exams service — DB layer (port of online-exam-access.ts and
// the server actions/engines). Tables: migrations 0160–0165. ═══
package onlineexam

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"backend-go/internal/archive"
	"backend-go/internal/scope"
	"backend-go/internal/session"
	"backend-go/internal/settings"
)

var PrivilegedRoles = []string{"ADMIN", "EDU_EXPERT", "VICE_EDU"}
var AllowedRoles = []string{"ADMIN", "EDU_EXPERT", "VICE_EDU", "PROFESSOR"}

func IsPrivileged(user *session.User) bool {
	for _, r := range user.Roles {
		if inList(PrivilegedRoles, r) {
			return true
		}
	}
	return false
}

func HasRole(user *session.User, roles []string) bool {
	for _, r := range user.Roles {
		if inList(roles, r) {
			return true
		}
	}
	return false
}

type Service struct {
	Pool     *pgxpool.Pool
	Scope    *scope.Service
	Settings *settings.Store
	Archive  *archive.Store
}

func New(pool *pgxpool.Pool, scopeSvc *scope.Service, settingsStore *settings.Store, archiveStore *archive.Store) *Service {
	return &Service{Pool: pool, Scope: scopeSvc, Settings: settingsStore, Archive: archiveStore}
}

// CurrentUniversityID mirrors admin.UniversityID (cookie-scoped, fail-closed nil).
func (s *Service) CurrentUniversityID(ctx context.Context, user *session.User, cookie string) *int64 {
	if s.Scope == nil {
		return user.UniversityID
	}
	uni, err := s.Scope.CurrentUniversity(ctx, user, cookie)
	if err != nil || uni.ID <= 0 || uni.Kind == "NONE" {
		return nil
	}
	id := uni.ID
	return &id
}

func (s *Service) canActOnUniversity(ctx context.Context, user *session.User, universityID *int64) bool {
	if universityID == nil {
		return true
	}
	if s.Scope == nil {
		return true
	}
	return s.Scope.CanActOnUniversity(ctx, user, universityID)
}

type Student struct {
	ID           int64
	UserID       int64
	StudentCode  string
	UniversityID *int64
}

func (s *Service) StudentByUser(ctx context.Context, userID int64) (*Student, error) {
	var st Student
	err := s.Pool.QueryRow(ctx, `
		select id, "userId", coalesce("studentCode",''), "universityId"
		  from students where "userId" = $1 limit 1`, userID).
		Scan(&st.ID, &st.UserID, &st.StudentCode, &st.UniversityID)
	if err != nil {
		return nil, errors.New("پروندهٔ دانشجو پیدا نشد.")
	}
	return &st, nil
}

type Staff struct {
	ID           int64
	UserID       int64
	UniversityID *int64
	DepartmentID *int64
}

func (s *Service) StaffByUser(ctx context.Context, userID int64) *Staff {
	var st Staff
	err := s.Pool.QueryRow(ctx, `
		select id, "userId", "universityId", "departmentId"
		  from staff where "userId" = $1 limit 1`, userID).
		Scan(&st.ID, &st.UserID, &st.UniversityID, &st.DepartmentID)
	if err != nil {
		return nil
	}
	return &st
}

// audit writes a hash-chain audit_logs row (best effort, same shape as other modules).
func auditTx(ctx context.Context, tx pgx.Tx, userID *int64, action, entityType string, entityID int64, details any) {
	raw, _ := json.Marshal(details)
	iso := time.Now().UTC().Format("2006-01-02T15:04:05.000Z")
	h := sha256.Sum256([]byte("|" + action + "|" + strconv.FormatInt(entityID, 10) + "|" + iso))
	var prev string
	_ = tx.QueryRow(ctx, `select coalesce(hash,'') from audit_logs order by id desc limit 1`).Scan(&prev)
	_, _ = tx.Exec(ctx, `insert into audit_logs ("actorUserId", action, "entityType", "entityId", details, "prevHash", hash)
		values ($1,$2,$3,$4,$5,$6,$7)`, userID, action, entityType, entityID, string(raw), prev, hex.EncodeToString(h[:]))
}

func (s *Service) audit(ctx context.Context, userID *int64, action, entityType string, entityID int64, details any) {
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return
	}
	defer tx.Rollback(ctx)
	auditTx(ctx, tx, userID, action, entityType, entityID, details)
	_ = tx.Commit(ctx)
}

func i64p(v int64) *int64 { return &v }

// ── Exam row ──

type Exam struct {
	ID                      int64           `json:"id"`
	UniversityID            *int64          `json:"universityId"`
	TermID                  int64           `json:"termId"`
	OfferingID              int64           `json:"offeringId"`
	ComprehensiveExamID     *int64          `json:"comprehensiveExamId,omitempty"`
	Title                   string          `json:"title"`
	Description             *string         `json:"description,omitempty"`
	ExamType                string          `json:"examType"`
	DeliveryMode            string          `json:"deliveryMode"`
	StructureMode           string          `json:"structureMode"`
	GradingMode             string          `json:"gradingMode"`
	QuestionBehaviour       string          `json:"questionBehaviour"`
	GradingMethod           string          `json:"gradingMethod"`
	StartAt                 *time.Time      `json:"startAt"`
	EndAt                   *time.Time      `json:"endAt"`
	StartAtText             string          `json:"startAtText"`
	EndAtText               string          `json:"endAtText"`
	DurationMinutes         int             `json:"durationMinutes"`
	GraceSeconds            int             `json:"graceSeconds"`
	AttemptsAllowed         int             `json:"attemptsAllowed"`
	PassScore               *float64        `json:"passScore"`
	DecimalPlaces           int             `json:"decimalPlaces"`
	ShuffleQuestions        bool            `json:"shuffleQuestions"`
	ShuffleOptions          bool            `json:"shuffleOptions"`
	QuestionsPerPage        int             `json:"questionsPerPage"`
	AllowBackwardNav        bool            `json:"allowBackwardNav"`
	AllowReviewBeforeSubmit bool            `json:"allowReviewBeforeSubmit"`
	RequireProctor          bool            `json:"requireProctor"`
	LockdownLevel           string          `json:"lockdownLevel"`
	WebcamRequired          bool            `json:"webcamRequired"`
	WebcamIntervalSeconds   int             `json:"webcamIntervalSeconds"`
	ResultPolicy            string          `json:"resultPolicy"`
	ReviewPolicy            string          `json:"reviewPolicy"`
	ReviewMatrix            json.RawMessage `json:"reviewMatrix,omitempty"`
	GradeComponent          string          `json:"gradeComponent"`
	GradeSyncMode           string          `json:"gradeSyncMode"`
	RequireEduApproval      bool            `json:"requireEduApproval"`
	LevelCuts               json.RawMessage `json:"levelCuts,omitempty"`
	Status                  string          `json:"status"`
	PublishedAt             *time.Time      `json:"publishedAt,omitempty"`
	ClosedAt                *time.Time      `json:"closedAt,omitempty"`
	CreatedByUserID         *int64          `json:"createdByUserId,omitempty"`
	CreatedAt               time.Time       `json:"createdAt"`
	UpdatedAt               time.Time       `json:"updatedAt"`
	// joined display fields
	CourseTitle   string  `json:"courseTitle,omitempty"`
	CourseCode    string  `json:"courseCode,omitempty"`
	GroupNumber   int     `json:"groupNumber,omitempty"`
	TermTitle     string  `json:"termTitle,omitempty"`
	QuestionCount int     `json:"questionCount,omitempty"`
	AttemptCount  int     `json:"attemptCount,omitempty"`
	TotalScore    float64 `json:"totalScore,omitempty"`

	sebConfigKeyHash *string
	sebExamKeyHash   *string
	sebQuitHash      *string
}

const examCols = `id, "universityId", "termId", "offeringId", "comprehensiveExamId",
	title, description, "examType", "deliveryMode", "structureMode", "gradingMode",
	"questionBehaviour", "gradingMethod", "startAt", "endAt", "durationMinutes",
	"graceSeconds", "attemptsAllowed", "passScore", "decimalPlaces", "shuffleQuestions",
	"shuffleOptions", "questionsPerPage", "allowBackwardNav", "allowReviewBeforeSubmit",
	"requireProctor", "lockdownLevel", "sebConfigKeyHash", "sebExamKeyHash", "sebQuitPasswordHash",
	"webcamRequired", coalesce("webcamIntervalSeconds",90), "resultPolicy", "reviewPolicy",
	"reviewMatrix", "gradeComponent", "gradeSyncMode", "requireEduApproval", "levelCuts",
	status, "publishedAt", "closedAt", "createdByUserId", "createdAt", "updatedAt"`

func scanExam(scan func(dest ...any) error) (*Exam, error) {
	var e Exam
	var shuffleQ, shuffleO, backward, review, proctor, webcam, eduApproval int16
	err := scan(&e.ID, &e.UniversityID, &e.TermID, &e.OfferingID, &e.ComprehensiveExamID,
		&e.Title, &e.Description, &e.ExamType, &e.DeliveryMode, &e.StructureMode, &e.GradingMode,
		&e.QuestionBehaviour, &e.GradingMethod, &e.StartAt, &e.EndAt, &e.DurationMinutes,
		&e.GraceSeconds, &e.AttemptsAllowed, &e.PassScore, &e.DecimalPlaces, &shuffleQ,
		&shuffleO, &e.QuestionsPerPage, &backward, &review,
		&proctor, &e.LockdownLevel, &e.sebConfigKeyHash, &e.sebExamKeyHash, &e.sebQuitHash,
		&webcam, &e.WebcamIntervalSeconds, &e.ResultPolicy, &e.ReviewPolicy,
		&e.ReviewMatrix, &e.GradeComponent, &e.GradeSyncMode, &eduApproval, &e.LevelCuts,
		&e.Status, &e.PublishedAt, &e.ClosedAt, &e.CreatedByUserID, &e.CreatedAt, &e.UpdatedAt)
	if err != nil {
		return nil, err
	}
	e.ShuffleQuestions = shuffleQ == 1
	e.ShuffleOptions = shuffleO == 1
	e.AllowBackwardNav = backward == 1
	e.AllowReviewBeforeSubmit = review == 1
	e.RequireProctor = proctor == 1
	e.WebcamRequired = webcam == 1
	e.RequireEduApproval = eduApproval == 1
	e.StartAtText = FormatJalaliInput(e.StartAt)
	e.EndAtText = FormatJalaliInput(e.EndAt)
	return &e, nil
}

func (s *Service) loadExam(ctx context.Context, examID int64) (*Exam, error) {
	row := s.Pool.QueryRow(ctx, `select `+examCols+` from online_exam_defs where id = $1`, examID)
	e, err := scanExam(row.Scan)
	if err != nil {
		return nil, errors.New("آزمون پیدا نشد.")
	}
	return e, nil
}

// resolveExamUniversityID: exam.universityId, else offering's (fail-closed for legacy rows).
func (s *Service) resolveExamUniversityID(ctx context.Context, e *Exam) *int64 {
	if e.UniversityID != nil {
		return e.UniversityID
	}
	var uni *int64
	_ = s.Pool.QueryRow(ctx, `select "universityId" from course_offerings where id = $1`, e.OfferingID).Scan(&uni)
	return uni
}

func (s *Service) professorOfExam(ctx context.Context, staffID, examID int64) bool {
	var ok bool
	_ = s.Pool.QueryRow(ctx, `
		select exists(
		  select 1 from online_exam_offerings eo
		  join course_offerings o on o.id = eo."offeringId"
		  where eo."examId" = $1
		    and (o."professorId" = $2
		         or exists (select 1 from offering_professors op
		                    where op."offeringId" = o.id and op."staffId" = $2))
		)`, examID, staffID).Scan(&ok)
	return ok
}

func (s *Service) offeringOfProfessor(ctx context.Context, staffID, offeringID int64) bool {
	var ok bool
	_ = s.Pool.QueryRow(ctx, `
		select exists(
		  select 1 from course_offerings o
		  where o.id = $1 and (o."professorId" = $2
		    or exists (select 1 from offering_professors op
		               where op."offeringId" = o.id and op."staffId" = $2))
		)`, offeringID, staffID).Scan(&ok)
	return ok
}

// LoadExamForUser mirrors loadExamForUser: university scope + professor ownership.
func (s *Service) LoadExamForUser(ctx context.Context, user *session.User, examID int64) (*Exam, error) {
	e, err := s.loadExam(ctx, examID)
	if err != nil {
		return nil, err
	}
	if uni := s.resolveExamUniversityID(ctx, e); uni != nil {
		if !s.canActOnUniversity(ctx, user, uni) {
			return nil, errors.New("این آزمون به دانشگاه دیگری تعلق دارد.")
		}
	}
	if !IsPrivileged(user) {
		staff := s.StaffByUser(ctx, user.ID)
		if staff == nil {
			return nil, errors.New("پروندهٔ استاد پیدا نشد.")
		}
		if !s.professorOfExam(ctx, staff.ID, e.ID) {
			return nil, errors.New("این آزمون مربوط به درس شما نیست.")
		}
	}
	return e, nil
}

func assertEditable(e *Exam) error {
	if !IsExamEditable(e.Status) {
		return errors.New("آزمون منتشرشده قابل ویرایش نیست؛ ابتدا انتشار را لغو کنید.")
	}
	return nil
}

func (s *Service) examOfferingIDs(ctx context.Context, examID int64) []int64 {
	rows, err := s.Pool.Query(ctx, `select "offeringId" from online_exam_offerings where "examId" = $1 order by "offeringId"`, examID)
	if err != nil {
		return nil
	}
	defer rows.Close()
	var out []int64
	for rows.Next() {
		var id int64
		if rows.Scan(&id) == nil {
			out = append(out, id)
		}
	}
	return out
}

func settingOr(ctx context.Context, store *settings.Store, key, fallback string) string {
	if store == nil {
		return fallback
	}
	v, err := store.Get(ctx, key)
	if err != nil || strings.TrimSpace(v) == "" {
		return fallback
	}
	return v
}

var errNotFound = fmt.Errorf("پیدا نشد")

func (s *Service) strictSebRequired(ctx context.Context) bool {
	if s.Settings == nil {
		return true
	}
	v, err := s.Settings.Get(ctx, "ONLINE_EXAM_STRICT_SEB_REQUIRED")
	if err != nil {
		return true
	}
	return strings.TrimSpace(v) != "0"
}
func (s *Service) webcamRetentionDays(ctx context.Context) int {
	if s.Settings == nil {
		return 30
	}
	n := int(s.Settings.GetNumber(ctx, "ONLINE_EXAM_WEBCAM_RETENTION_DAYS", 30))
	if n < 1 {
		n = 1
	}
	if n > 365 {
		n = 365
	}
	return n
}

// pickExamBankOwnerStaffID: creator if professor on an exam offering, else main offering professor.
func (s *Service) pickExamBankOwnerStaffID(ctx context.Context, e *Exam) *int64 {
	if e.CreatedByUserID != nil {
		if staff := s.StaffByUser(ctx, *e.CreatedByUserID); staff != nil && s.professorOfExam(ctx, staff.ID, e.ID) {
			return &staff.ID
		}
	}
	var prof *int64
	_ = s.Pool.QueryRow(ctx, `select "professorId" from course_offerings where id=$1`, e.OfferingID).Scan(&prof)
	return prof
}
func clampExtraTimePercent(v int) int {
	if v < 0 || v > 100 {
		return 0
	}
	return v
}
