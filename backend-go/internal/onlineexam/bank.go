// ═══ Question bank (port of app/admin/question-bank/actions.ts + page
// queries + api/admin/question-bank/import) ═══
package onlineexam

import (
	"context"
	"encoding/json"
	"errors"
	"math"
	"strings"

	"github.com/jackc/pgx/v5"

	"backend-go/internal/session"
)

type BankQuestion struct {
	ID            int64               `json:"id"`
	UniversityID  *int64              `json:"universityId"`
	CourseID      *int64              `json:"courseId"`
	CourseTitle   string              `json:"courseTitle,omitempty"`
	BankID        *int64              `json:"bankId"`
	BankName      string              `json:"bankName,omitempty"`
	OwnerStaffID  *int64              `json:"ownerStaffId,omitempty"`
	Type          string              `json:"type"`
	Stem          string              `json:"stem"`
	Difficulty    *int                `json:"difficulty"`
	TopicTags     *string             `json:"topicTags"`
	DefaultScore  float64             `json:"defaultScore"`
	NegativeScore float64             `json:"negativeScore"`
	AnswerKey     json.RawMessage     `json:"answerKey,omitempty"`
	MediaJSON     []QuestionMediaItem `json:"mediaJson"`
	Explanation   *string             `json:"explanation,omitempty"`
	Status        string              `json:"status"`
	Version       int                 `json:"version"`
	UsageCount    int                 `json:"usageCount"`
	Options       []BankOptionView    `json:"options"`
}

type BankOptionView struct {
	Label     string  `json:"label"`
	Body      string  `json:"body"`
	IsCorrect bool    `json:"isCorrect"`
	MatchKey  *string `json:"matchKey"`
}

type bankInsert struct {
	UniversityID      *int64
	CourseID          *int64
	BankID            *int64
	OwnerStaffID      *int64
	Normalized        *NormalizedBankQuestion
	Stem              string
	Difficulty        *int
	TopicTags         *string
	Score             float64
	NegativeScore     float64
	Explanation       *string
	Media             []QuestionMediaItem
	PartialCreditMode string
	Status            string
	CreatedByUserID   int64
}

func insertBankItem(ctx context.Context, tx pgx.Tx, in bankInsert) (int64, error) {
	var keyJSON any
	if in.Normalized.Key != nil {
		raw, _ := json.Marshal(in.Normalized.Key)
		keyJSON = string(raw)
	}
	var mediaJSON any
	if len(in.Media) > 0 {
		raw, _ := json.Marshal(in.Media)
		mediaJSON = string(raw)
	}
	partial := in.PartialCreditMode
	if partial != "ALL_OR_NOTHING" {
		partial = "PROPORTIONAL"
	}
	var id int64
	err := tx.QueryRow(ctx, `
		insert into question_bank_items
		  ("universityId","courseId","bankId","ownerStaffId",type,stem,"stemFormat",difficulty,"topicTags",
		   "defaultScore","negativeScore","partialCreditMode","answerKeyJson",explanation,status,"createdByUserID","mediaJson")
		values ($1,$2,$16,$3,$4,$5,'MARKDOWN',$6,$7,$8,$9,$14,$10::jsonb,$11,$12,$13,$15::jsonb)
		returning id`,
		in.UniversityID, in.CourseID, in.OwnerStaffID, in.Normalized.Type, in.Stem,
		in.Difficulty, in.TopicTags, in.Score, in.NegativeScore, keyJSON,
		in.Explanation, in.Status, in.CreatedByUserID, partial, mediaJSON, in.BankID).Scan(&id)
	if err != nil {
		return 0, err
	}
	for i, o := range in.Normalized.Options {
		if _, err := tx.Exec(ctx, `insert into question_bank_options
			("questionId","order",label,body,"isCorrect","matchKey") values ($1,$2,$3,$4,$5,$6)`,
			id, i, o.Label, o.Body, boolInt(o.IsCorrect), o.MatchKey); err != nil {
			return 0, err
		}
	}
	return id, nil
}

func (s *Service) assertCourse(ctx context.Context, courseID, universityID *int64) error {
	if courseID == nil {
		return nil
	}
	var ok bool
	_ = s.Pool.QueryRow(ctx, `select exists(select 1 from courses where id=$1
		and ($2::int is null or "universityId"=$2 or "universityId" is null))`, *courseID, universityID).Scan(&ok)
	if !ok {
		return errors.New("درس انتخاب‌شده در این دانشگاه تعریف نشده است.")
	}
	return nil
}

// ── Question banks (course-scoped folders; upstream 5fbdcee3) ──

// QuestionBank is one professor-owned bank, optionally tied to a course.
type QuestionBank struct {
	ID            int64   `json:"id"`
	Name          string  `json:"name"`
	CourseID      *int64  `json:"courseId"`
	CourseTitle   *string `json:"courseTitle"`
	CourseCode    *string `json:"courseCode"`
	Description   *string `json:"description"`
	IsActive      int     `json:"isActive"`
	QuestionCount int     `json:"questionCount"`
}

type QuestionBankInput struct {
	Name        string  `json:"name"`
	CourseID    *int64  `json:"courseId"`
	Description *string `json:"description"`
}

// ValidateBankName mirrors createBankAction/updateBankAction name rules
// (trimmed, 2..200 runes — varchar(200) in the schema).
func ValidateBankName(name string) (string, string) {
	name = strings.TrimSpace(name)
	if len([]rune(name)) < 2 {
		return "", "نام بانک سؤال حداقل ۲ نویسه باشد."
	}
	if len([]rune(name)) > 200 {
		return "", "نام بانک سؤال خیلی طولانی است."
	}
	return name, ""
}

// BankCourseOverride: when a question sits in a bank, the bank's course is
// authoritative (upstream saveQuestionAction: «درس بانک مرجع است»).
func BankCourseOverride(bankCourseID, inputCourseID *int64, hasBank bool) *int64 {
	if hasBank {
		return bankCourseID
	}
	return inputCourseID
}

// assertBank resolves an owned, active bank in university scope and returns
// its course. A bank owned by another professor is indistinguishable from a
// missing one (upstream assertBank).
func (s *Service) assertBank(ctx context.Context, bankID, ownerStaffID, universityID *int64) (*int64, error) {
	if bankID == nil || *bankID <= 0 {
		return nil, nil
	}
	if ownerStaffID == nil {
		return nil, errors.New("بانک سؤال انتخاب‌شده پیدا نشد یا متعلق به شما نیست.")
	}
	var courseID *int64
	err := s.Pool.QueryRow(ctx, `select "courseId" from question_banks
		where id=$1 and "ownerStaffId"=$2 and "isActive"=1
		  and ($3::int is null or "universityId"=$3 or "universityId" is null)`,
		*bankID, *ownerStaffID, universityID).Scan(&courseID)
	if err != nil {
		return nil, errors.New("بانک سؤال انتخاب‌شده پیدا نشد یا متعلق به شما نیست.")
	}
	return courseID, nil
}

// ListBanks returns the caller's own active banks with question counts
// (upstream question-bank page bankRows + bankCounts). Callers without a
// staff profile get an empty list.
func (s *Service) ListBanks(ctx context.Context, user *session.User, cookie string) ([]QuestionBank, error) {
	uniID := s.CurrentUniversityID(ctx, user, cookie)
	staff := s.StaffByUser(ctx, user.ID)
	if staff == nil {
		return []QuestionBank{}, nil
	}
	rows, err := s.Pool.Query(ctx, `
		select b.id, b.name, b."courseId", c.title, c.code, b.description, b."isActive",
		       (select count(*)::int from question_bank_items i
		         where i."bankId" = b.id and i."ownerStaffId" = $2)
		  from question_banks b
		  left join courses c on c.id = b."courseId"
		 where b."ownerStaffId" = $2 and b."isActive" = 1
		   and ($1::int is null or b."universityId" = $1 or b."universityId" is null)
		 order by b."updatedAt" desc, b.id desc`, uniID, staff.ID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []QuestionBank{}
	for rows.Next() {
		var b QuestionBank
		if rows.Scan(&b.ID, &b.Name, &b.CourseID, &b.CourseTitle, &b.CourseCode,
			&b.Description, &b.IsActive, &b.QuestionCount) == nil {
			out = append(out, b)
		}
	}
	return out, rows.Err()
}

// requireBankOwner mirrors upstream requireProfessorStaff for bank CRUD:
// only a user with a staff profile owns banks.
func (s *Service) requireBankOwner(ctx context.Context, user *session.User) (int64, error) {
	staff := s.StaffByUser(ctx, user.ID)
	if staff == nil {
		return 0, errors.New("پروندهٔ استاد پیدا نشد.")
	}
	return staff.ID, nil
}

func (s *Service) CreateBank(ctx context.Context, user *session.User, cookie string, in QuestionBankInput) (int64, error) {
	ownerID, err := s.requireBankOwner(ctx, user)
	if err != nil {
		return 0, err
	}
	name, errMsg := ValidateBankName(in.Name)
	if errMsg != "" {
		return 0, errors.New(errMsg)
	}
	uniID := s.CurrentUniversityID(ctx, user, cookie)
	if err := s.assertCourse(ctx, in.CourseID, uniID); err != nil {
		return 0, err
	}
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback(ctx)
	var id int64
	if err := tx.QueryRow(ctx, `insert into question_banks
		("universityId","courseId","ownerStaffId",name,description,"createdByUserId")
		values ($1,$2,$3,$4,$5,$6) returning id`,
		uniID, in.CourseID, ownerID, name, trimPtr(in.Description), user.ID).Scan(&id); err != nil {
		return 0, err
	}
	auditTx(ctx, tx, &user.ID, "ONLINE_EXAM_BANK_CREATE", "question_banks", id,
		map[string]any{"name": name, "courseId": in.CourseID})
	return id, tx.Commit(ctx)
}

func (s *Service) UpdateBank(ctx context.Context, user *session.User, cookie string, id int64, in QuestionBankInput) error {
	ownerID, err := s.requireBankOwner(ctx, user)
	if err != nil {
		return err
	}
	name, errMsg := ValidateBankName(in.Name)
	if errMsg != "" {
		return errors.New(errMsg)
	}
	uniID := s.CurrentUniversityID(ctx, user, cookie)
	if err := s.assertCourse(ctx, in.CourseID, uniID); err != nil {
		return err
	}
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	tag, err := tx.Exec(ctx, `update question_banks
		set name=$3, "courseId"=$4, description=$5, "updatedAt"=now()
		where id=$1 and "ownerStaffId"=$2
		  and ($6::int is null or "universityId"=$6 or "universityId" is null)`,
		id, ownerID, name, in.CourseID, trimPtr(in.Description), uniID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return errors.New("بانک سؤال پیدا نشد.")
	}
	// هم‌ترازی درس سؤال‌های داخل بانک با درس بانک (upstream updateBankAction)
	if _, err := tx.Exec(ctx, `update question_bank_items
		set "courseId"=$2, "updatedAt"=now() where "bankId"=$1`, id, in.CourseID); err != nil {
		return err
	}
	auditTx(ctx, tx, &user.ID, "ONLINE_EXAM_BANK_UPDATE", "question_banks", id,
		map[string]any{"name": name, "courseId": in.CourseID})
	return tx.Commit(ctx)
}

func (s *Service) DeleteBank(ctx context.Context, user *session.User, cookie string, id int64) error {
	ownerID, err := s.requireBankOwner(ctx, user)
	if err != nil {
		return err
	}
	uniID := s.CurrentUniversityID(ctx, user, cookie)
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	var exists bool
	_ = tx.QueryRow(ctx, `select exists(select 1 from question_banks
		where id=$1 and "ownerStaffId"=$2
		  and ($3::int is null or "universityId"=$3 or "universityId" is null))`,
		id, ownerID, uniID).Scan(&exists)
	if !exists {
		return errors.New("بانک سؤال پیدا نشد.")
	}
	// سؤال‌ها حذف نمی‌شوند؛ فقط ارتباط بانک‌شان جدا می‌شود.
	if _, err := tx.Exec(ctx, `update question_bank_items
		set "bankId"=null, "updatedAt"=now() where "bankId"=$1`, id); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `delete from question_banks where id=$1`, id); err != nil {
		return err
	}
	auditTx(ctx, tx, &user.ID, "ONLINE_EXAM_BANK_DELETE", "question_banks", id, map[string]any{})
	return tx.Commit(ctx)
}

// ListBankQuestions — AllowedRoles (page guard), current-university scoped.
// Professors see only their own questions; privileged users their own plus
// ownerless ones (pre-existing Go scoping). bankID/noBank mirror the
// upstream bank filter (?bank=<id>|none).
func (s *Service) ListBankQuestions(ctx context.Context, user *session.User, cookie, q, qType, status string, courseID, bankID *int64, noBank bool) ([]BankQuestion, []CourseOption, []QuestionBank, error) {
	uniID := s.CurrentUniversityID(ctx, user, cookie)
	var ownerID *int64
	if staff := s.StaffByUser(ctx, user.ID); staff != nil {
		ownerID = &staff.ID
	}
	privileged := IsPrivileged(user)
	rows, err := s.Pool.Query(ctx, `
		select b.id, b."universityId", b."courseId", coalesce(c.title,''), b."bankId",
		       coalesce(qb.name,''), b."ownerStaffId",
		       b.type, b.stem, b.difficulty, b."topicTags", b."defaultScore"::float8,
		       b."negativeScore"::float8, b."answerKeyJson", b."mediaJson", b.explanation, b.status,
		       b.version, b."usageCount"
		  from question_bank_items b
		  left join courses c on c.id = b."courseId"
		  left join question_banks qb on qb.id = b."bankId"
		 where ($1::int is null or b."universityId" = $1 or b."universityId" is null)
		   and (($6 and (b."ownerStaffId" is null or b."ownerStaffId" = $7)) or (not $6 and b."ownerStaffId" = $7))
		   and ($2 = '' or b.stem ilike '%' || $2 || '%' or coalesce(b."topicTags",'') ilike '%' || $2 || '%')
		   and ($3 = '' or b.type = $3)
		   and ($4 = '' or b.status = $4)
		   and ($5::int is null or b."courseId" = $5)
		   and (not $9 or b."bankId" is null)
		   and ($8::int is null or b."bankId" = $8)
		 order by b."updatedAt" desc, b.id desc
		 limit 500`, uniID, strings.TrimSpace(q), qType, status, courseID, privileged, ownerID, bankID, noBank)
	if err != nil {
		return nil, nil, nil, err
	}
	defer rows.Close()
	out := []BankQuestion{}
	var ids []int64
	for rows.Next() {
		var b BankQuestion
		var mediaRaw json.RawMessage
		if rows.Scan(&b.ID, &b.UniversityID, &b.CourseID, &b.CourseTitle, &b.BankID, &b.BankName, &b.OwnerStaffID,
			&b.Type, &b.Stem, &b.Difficulty, &b.TopicTags, &b.DefaultScore,
			&b.NegativeScore, &b.AnswerKey, &mediaRaw, &b.Explanation, &b.Status,
			&b.Version, &b.UsageCount) == nil {
			b.MediaJSON = NormalizeQuestionMedia(mediaRaw, nil)
			b.Options = []BankOptionView{}
			out = append(out, b)
			ids = append(ids, b.ID)
		}
	}
	if err := rows.Err(); err != nil {
		return nil, nil, nil, err
	}
	if len(ids) > 0 {
		orows, err := s.Pool.Query(ctx, `select "questionId", coalesce(label,''), body, "isCorrect", "matchKey"
			from question_bank_options where "questionId" = any($1) order by "questionId", "order"`, ids)
		if err == nil {
			byID := map[int64]int{}
			for i := range out {
				byID[out[i].ID] = i
			}
			for orows.Next() {
				var qid int64
				var o BankOptionView
				var isCorrect int16
				if orows.Scan(&qid, &o.Label, &o.Body, &isCorrect, &o.MatchKey) == nil {
					o.IsCorrect = isCorrect == 1
					if i, ok := byID[qid]; ok {
						out[i].Options = append(out[i].Options, o)
					}
				}
			}
			orows.Close()
		}
	}
	courses, _ := s.ListCourses(ctx, uniID)
	banks, _ := s.ListBanks(ctx, user, cookie)
	return out, courses, banks, nil
}

type CourseOption struct {
	ID    int64  `json:"id"`
	Code  string `json:"code"`
	Title string `json:"title"`
}

func (s *Service) ListCourses(ctx context.Context, uniID *int64) ([]CourseOption, error) {
	rows, err := s.Pool.Query(ctx, `select id, coalesce(code,''), title from courses
		where ($1::int is null or "universityId" = $1 or "universityId" is null)
		order by title limit 1000`, uniID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []CourseOption{}
	for rows.Next() {
		var c CourseOption
		if rows.Scan(&c.ID, &c.Code, &c.Title) == nil {
			out = append(out, c)
		}
	}
	return out, rows.Err()
}

func (s *Service) SaveBankQuestion(ctx context.Context, user *session.User, cookie string, in BankQuestionInput) (int64, error) {
	uniID := s.CurrentUniversityID(ctx, user, cookie)
	var ownerID *int64
	if staff := s.StaffByUser(ctx, user.ID); staff != nil {
		ownerID = &staff.ID
	}
	if !IsPrivileged(user) && ownerID == nil {
		return 0, errors.New("پروندهٔ استاد پیدا نشد.")
	}
	normalized, errMsg := NormalizeBankQuestion(in)
	if errMsg != "" {
		return 0, errors.New(errMsg)
	}
	// بانک اختیاری است؛ اگر باشد مالکیت/فعال‌بودن چک و درس بانک مرجع می‌شود.
	bankCourseID, err := s.assertBank(ctx, in.BankID, ownerID, uniID)
	if err != nil {
		return 0, err
	}
	courseID := BankCourseOverride(bankCourseID, in.CourseID, in.BankID != nil && *in.BankID > 0)
	if err := s.assertCourse(ctx, courseID, uniID); err != nil {
		return 0, err
	}
	var difficulty *int
	if in.Difficulty != nil && *in.Difficulty >= 1 && *in.Difficulty <= 5 {
		d := int(math.Round(*in.Difficulty))
		difficulty = &d
	}
	status := "DRAFT"
	if in.Status == "APPROVED" {
		status = "APPROVED"
	}
	// Only images this professor uploaded may attach (guessed colleague keys
	// are dropped). An absent mediaJson field preserves existing images on
	// update; an explicit empty list clears them.
	mediaProvided := len(in.MediaJSON) > 0
	media := NormalizeQuestionMedia(in.MediaJSON, ownerID)
	if ownerID == nil {
		media = []QuestionMediaItem{}
	}
	var mediaJSON any
	if len(media) > 0 {
		raw, _ := json.Marshal(media)
		mediaJSON = string(raw)
	}
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback(ctx)

	if in.ID != nil && *in.ID > 0 {
		var exists bool
		_ = tx.QueryRow(ctx, `select exists(select 1 from question_bank_items where id=$1
			and ($2::int is null or "universityId"=$2 or "universityId" is null)
			and (($3 and ("ownerStaffId" is null or "ownerStaffId"=$4)) or (not $3 and "ownerStaffId"=$4)))`, *in.ID, uniID, IsPrivileged(user), ownerID).Scan(&exists)
		if !exists {
			return 0, errors.New("سؤال پیدا نشد یا به این دانشگاه تعلق ندارد.")
		}
		var keyJSON any
		if normalized.Key != nil {
			raw, _ := json.Marshal(normalized.Key)
			keyJSON = string(raw)
		}
		if _, err := tx.Exec(ctx, `update question_bank_items set
			"universityId"=$2, "courseId"=$3, "bankId"=$15, type=$4, stem=$5, "stemFormat"='MARKDOWN',
			difficulty=$6, "topicTags"=$7, "defaultScore"=$8, "negativeScore"=$9,
			"partialCreditMode"='PROPORTIONAL', "answerKeyJson"=$10::jsonb, explanation=$11,
			status=$12, version = version + 1, "updatedAt"=now(),
			"mediaJson"=case when $13 then $14::jsonb else "mediaJson" end
			where id=$1`,
			*in.ID, uniID, courseID, normalized.Type, strings.TrimSpace(in.Stem),
			difficulty, trimPtr(in.TopicTags), in.Score, math.Max(0, in.NegativeScore),
			keyJSON, trimPtr(in.Explanation), status, mediaProvided, mediaJSON, in.BankID); err != nil {
			return 0, err
		}
		if _, err := tx.Exec(ctx, `delete from question_bank_options where "questionId"=$1`, *in.ID); err != nil {
			return 0, err
		}
		for i, o := range normalized.Options {
			if _, err := tx.Exec(ctx, `insert into question_bank_options
				("questionId","order",label,body,"isCorrect","matchKey") values ($1,$2,$3,$4,$5,$6)`,
				*in.ID, i, o.Label, o.Body, boolInt(o.IsCorrect), o.MatchKey); err != nil {
				return 0, err
			}
		}
		auditTx(ctx, tx, &user.ID, "ONLINE_EXAM_BANK_UPDATE", "question_bank_items", *in.ID,
			map[string]any{"type": normalized.Type, "bankId": in.BankID})
		return *in.ID, tx.Commit(ctx)
	}

	id, err := insertBankItem(ctx, tx, bankInsert{
		UniversityID: uniID, CourseID: courseID, BankID: in.BankID, OwnerStaffID: ownerID, Normalized: normalized,
		Stem: strings.TrimSpace(in.Stem), Difficulty: difficulty,
		TopicTags: trimPtr(in.TopicTags), Score: in.Score,
		NegativeScore: math.Max(0, in.NegativeScore), Explanation: trimPtr(in.Explanation),
		Media: media, Status: status, CreatedByUserID: user.ID,
	})
	if err != nil {
		return 0, err
	}
	auditTx(ctx, tx, &user.ID, "ONLINE_EXAM_BANK_CREATE", "question_bank_items", id,
		map[string]any{"type": normalized.Type, "bankId": in.BankID})
	return id, tx.Commit(ctx)
}

func (s *Service) bankItemInScope(ctx context.Context, user *session.User, id int64, uniID *int64) (usage int, ok bool) {
	var ownerID *int64
	if staff := s.StaffByUser(ctx, user.ID); staff != nil {
		ownerID = &staff.ID
	}
	err := s.Pool.QueryRow(ctx, `select "usageCount" from question_bank_items where id=$1
		and ($2::int is null or "universityId"=$2 or "universityId" is null)
		and (($3 and ("ownerStaffId" is null or "ownerStaffId"=$4)) or (not $3 and "ownerStaffId"=$4))`, id, uniID, IsPrivileged(user), ownerID).Scan(&usage)
	return usage, err == nil
}

func (s *Service) SetBankQuestionStatus(ctx context.Context, user *session.User, cookie string, id int64, status string) error {
	if !inList([]string{"DRAFT", "APPROVED", "RETIRED"}, status) {
		return errors.New("وضعیت نامعتبر است.")
	}
	uniID := s.CurrentUniversityID(ctx, user, cookie)
	if _, ok := s.bankItemInScope(ctx, user, id, uniID); !ok {
		return errors.New("سؤال پیدا نشد.")
	}
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, `update question_bank_items set status=$2, "updatedAt"=now() where id=$1`, id, status); err != nil {
		return err
	}
	auditTx(ctx, tx, &user.ID, "ONLINE_EXAM_BANK_STATUS", "question_bank_items", id, map[string]any{"status": status})
	return tx.Commit(ctx)
}

func (s *Service) DeleteBankQuestion(ctx context.Context, user *session.User, cookie string, id int64) error {
	uniID := s.CurrentUniversityID(ctx, user, cookie)
	usage, ok := s.bankItemInScope(ctx, user, id, uniID)
	if !ok {
		return errors.New("سؤال پیدا نشد.")
	}
	if usage > 0 {
		return errors.New("این سؤال در آزمون‌ها استفاده شده؛ فقط می‌توان بازنشسته‌اش کرد.")
	}
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, `delete from question_bank_items where id=$1`, id); err != nil {
		return err
	}
	auditTx(ctx, tx, &user.ID, "ONLINE_EXAM_BANK_DELETE", "question_bank_items", id, map[string]any{})
	return tx.Commit(ctx)
}

// ── Import (preview/commit) ──

type ImportCommitResult struct {
	Inserted        int `json:"inserted"`
	DuplicateInFile int `json:"duplicateInFile"`
	DuplicateInDb   int `json:"duplicateInDb"`
	AddedToExam     int `json:"addedToExam"`
	Unresolved      []struct {
		Line    int    `json:"line"`
		Message string `json:"message"`
	} `json:"unresolved"`
}

// ImportQuestions mirrors api/admin/question-bank/import: preview is handled by
// the caller via ParseQuestionImport; this commits (all-or-nothing on row errors).
func (s *Service) ImportQuestions(ctx context.Context, user *session.User, cookie string,
	examID *int64, courseID *int64, bankID *int64, statusOverride string, parsed ImportParseResult) (*ImportCommitResult, error) {

	var exam *Exam
	var ownerStaffID *int64
	if examID != nil && *examID > 0 {
		e, err := s.LoadExamForUser(ctx, user, *examID)
		if err != nil {
			return nil, err
		}
		if !IsExamEditable(e.Status) {
			return nil, errors.New("آزمون منتشرشده قابل ویرایش نیست.")
		}
		exam = e
	}
	staff := s.StaffByUser(ctx, user.ID)
	if staff == nil {
		return nil, errors.New("ورود سؤال فقط برای استاد مجاز است.")
	}
	ownerStaffID = &staff.ID

	bad := 0
	for _, r := range parsed.Rows {
		if !r.OK {
			bad++
		}
	}
	if bad > 0 {
		return nil, errors.New(strings.TrimSpace(strings.Join([]string{
			itoa(bad), "سطر خطا دارد؛ ابتدا اصلاح کنید."}, " ")))
	}

	var universityID *int64
	if exam != nil {
		universityID = s.resolveExamUniversityID(ctx, exam)
		var oc *int64
		_ = s.Pool.QueryRow(ctx, `select "courseId" from course_offerings where id=$1`, exam.OfferingID).Scan(&oc)
		courseID = oc
	} else {
		universityID = s.CurrentUniversityID(ctx, user, cookie)
	}
	var statusPtr *string
	if statusOverride == "APPROVED" || statusOverride == "DRAFT" {
		statusPtr = &statusOverride
	}
	// بانک اختیاری ایمپورت: مالکیت چک می‌شود و درس بانک (اگر دارد) مرجع
	// درس پیش‌فرض می‌شود؛ درس صریح هر سطر همچنان برنده است (upstream).
	if bankID != nil && *bankID > 0 {
		bankCourseID, err := s.assertBank(ctx, bankID, ownerStaffID, universityID)
		if err != nil {
			return nil, errors.New("بانک سؤال انتخاب‌شده پیدا نشد.")
		}
		if bankCourseID != nil {
			courseID = bankCourseID
		}
	} else {
		bankID = nil
	}

	courses, _ := s.ListCourses(ctx, universityID)
	byCode := map[string]int64{}
	byTitle := map[string]int64{}
	for _, c := range courses {
		byCode[normFa(c.Code)] = c.ID
		byTitle[normFa(c.Title)] = c.ID
	}

	type validRow struct {
		line int
		q    *ImportedQuestion
	}
	var valid []validRow
	for _, r := range parsed.Rows {
		if r.OK && r.Question != nil {
			valid = append(valid, validRow{r.Line, r.Question})
		}
	}
	seen := map[string]bool{}
	var deduped []validRow
	for _, v := range valid {
		k := QuestionDedupeKey(v.q.Type, v.q.Stem)
		if seen[k] {
			continue
		}
		seen[k] = true
		deduped = append(deduped, v)
	}
	result := &ImportCommitResult{DuplicateInFile: len(valid) - len(deduped)}
	result.Unresolved = []struct {
		Line    int    `json:"line"`
		Message string `json:"message"`
	}{}

	// existing in DB (same scope rules as reference)
	var stems []string
	for _, v := range deduped {
		stems = append(stems, v.q.Stem)
	}
	existingKeys := map[string]int64{}
	if len(stems) > 0 {
		var rows pgx.Rows
		var err error
		rows, err = s.Pool.Query(ctx, `select id, stem, type from question_bank_items
			where stem = any($1) and "ownerStaffId" = $2`, stems, ownerStaffID)
		if err == nil {
			for rows.Next() {
				var id int64
				var stem, qType string
				if rows.Scan(&id, &stem, &qType) == nil {
					existingKeys[QuestionDedupeKey(qType, stem)] = id
				}
			}
			rows.Close()
		}
	}
	var toInsert []validRow
	var existingIDs []int64
	for _, v := range deduped {
		if id, dup := existingKeys[QuestionDedupeKey(v.q.Type, v.q.Stem)]; dup {
			existingIDs = append(existingIDs, id)
			continue
		}
		toInsert = append(toInsert, v)
	}
	result.DuplicateInDb = len(deduped) - len(toInsert)
	if len(toInsert) > MaxImportRows {
		return nil, errors.New("حداکثر ۵۰۰ سؤال در هر فایل.")
	}

	for _, v := range toInsert {
		if v.q.CourseRef != nil {
			if _, ok := byCode[normFa(*v.q.CourseRef)]; !ok {
				if _, ok := byTitle[normFa(*v.q.CourseRef)]; !ok {
					return nil, errors.New("درس «" + *v.q.CourseRef + "» پیدا نشد؛ هیچ سؤالی وارد نشد.")
				}
			}
		}
	}
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	var insertedIDs []int64
	for _, v := range toInsert {
		q := v.q
		cid := courseID
		if q.CourseRef != nil {
			if id, ok := byCode[normFa(*q.CourseRef)]; ok {
				cid = &id
			} else if id, ok := byTitle[normFa(*q.CourseRef)]; ok {
				cid = &id
			} else {
				result.Unresolved = append(result.Unresolved, struct {
					Line    int    `json:"line"`
					Message string `json:"message"`
				}{v.line, "درس «" + *q.CourseRef + "» پیدا نشد."})
				continue
			}
		}
		normalized := &NormalizedBankQuestion{Type: q.Type, Key: q.AnswerKey}
		for _, o := range q.Options {
			normalized.Options = append(normalized.Options, struct {
				Label     string
				Body      string
				IsCorrect bool
				MatchKey  *string
			}{o.Label, o.Body, o.IsCorrect, o.MatchKey})
		}
		status := q.Status
		if statusPtr != nil {
			status = *statusPtr
		}
		id, err := insertBankItem(ctx, tx, bankInsert{
			UniversityID: universityID, CourseID: cid, BankID: bankID, OwnerStaffID: ownerStaffID,
			Normalized: normalized, Stem: q.Stem, Difficulty: q.Difficulty,
			TopicTags: q.TopicTags, Score: q.Score, NegativeScore: q.NegativeScore,
			Explanation: q.Explanation, Status: status, CreatedByUserID: user.ID,
			Media: ownQuestionMedia(q.Media, ownerStaffID), PartialCreditMode: q.PartialCreditMode,
		})
		if err != nil {
			return nil, err
		}
		insertedIDs = append(insertedIDs, id)
	}
	result.Inserted = len(insertedIDs)

	// When importing into an exam, attach inserted + already-existing questions.
	if exam != nil {
		attach := append(append([]int64{}, insertedIDs...), existingIDs...)
		if len(attach) > 0 {
			var order int
			_ = tx.QueryRow(ctx, `select coalesce(max("order"),-1) from online_exam_questions where "examId"=$1`, exam.ID).Scan(&order)
			for _, qid := range attach {
				var exists bool
				_ = tx.QueryRow(ctx, `select exists(select 1 from online_exam_questions
					where "examId"=$1 and "questionId"=$2)`, exam.ID, qid).Scan(&exists)
				if exists {
					continue
				}
				var score float64
				_ = tx.QueryRow(ctx, `select "defaultScore"::float8 from question_bank_items where id=$1`, qid).Scan(&score)
				order++
				if _, err := tx.Exec(ctx, `insert into online_exam_questions ("examId","questionId","order",score)
					values ($1,$2,$3,$4)`, exam.ID, qid, order, score); err != nil {
					return nil, err
				}
				result.AddedToExam++
			}
		}
	}
	auditTx(ctx, tx, &user.ID, "ONLINE_EXAM_BANK_IMPORT", "question_bank_items", 0,
		map[string]any{"inserted": result.Inserted, "duplicateInFile": result.DuplicateInFile,
			"duplicateInDb": result.DuplicateInDb, "addedToExam": result.AddedToExam})
	return result, tx.Commit(ctx)
}

func itoa(n int) string {
	if n == 0 {
		return "۰"
	}
	digits := []rune("۰۱۲۳۴۵۶۷۸۹")
	var out []rune
	for n > 0 {
		out = append([]rune{digits[n%10]}, out...)
		n /= 10
	}
	return string(out)
}

// TemplateRows mirrors api/admin/question-bank/template.
func TemplateRows() [][]string {
	return [][]string{
		{"نوع سؤال", "صورت سؤال", "گزینه 1", "گزینه 2", "گزینه 3", "گزینه 4",
			"گزینه 5", "گزینه 6", "گزینه 7", "گزینه 8",
			"پاسخ صحیح", "پاسخ", "تلورانس", "جفت ها", "ترتیب صحیح", "بارم", "نمره منفی",
			"سختی", "برچسب ها", "توضیح", "کد درس", "کد گروه", "رسانه", "وضعیت"},
		{"چندگزینه ای", "پایتخت ایران کدام است؟", "تهران", "اصفهان", "شیراز", "تبریز", "", "", "", "",
			"الف", "", "", "", "", "2", "0", "2", "جغرافیا", "تهران پایتخت ایران است.", "", "", "", "DRAFT"},
		{"پاسخ کوتاه", "واحد اندازه‌گیری نیرو در SI چیست؟", "", "", "", "", "", "", "", "",
			"", "نیوتن|Newton", "", "", "", "1", "0", "1", "فیزیک", "", "", "", "", "DRAFT"},
		{"جورکردن", "هر کشور را به پایتخت آن وصل کنید", "", "", "", "", "", "", "", "",
			"", "", "", "ایران=تهران;فرانسه=پاریس;ژاپن=توکیو", "", "3", "0", "2", "جغرافیا", "", "", "", "", "DRAFT"},
		{"عددی", "حاصل ۱۲ ضربدر ۳ چند است؟", "", "", "", "", "", "", "", "",
			"", "36", "0", "", "", "1", "0", "1", "ریاضی", "", "", "", "", "DRAFT"},
	}
}
