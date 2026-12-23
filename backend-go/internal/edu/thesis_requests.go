// ═══ Thesis supervision requests + research areas + professor thesis inbox
// Port of lib/thesis/request-engine.ts, research-areas.ts,
// student/thesis-supervisor, professor/thesis-requests,
// professor/thesis-research-areas and professor/thesis pages/actions. ═══
package edu

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"

	"backend-go/internal/session"
)

type RequestAttachment struct {
	DocumentID int64   `json:"documentId"`
	Label      *string `json:"label"`
	FileName   string  `json:"fileName"`
}

func (s *Service) listRequestAttachments(ctx context.Context, requestIDs []int64) map[int64][]RequestAttachment {
	out := map[int64][]RequestAttachment{}
	ids := []int64{}
	for _, id := range requestIDs {
		if id > 0 {
			ids = append(ids, id)
		}
	}
	if len(ids) == 0 {
		return out
	}
	rows, err := s.Pool.Query(ctx, `
		select a."requestId", a."documentId", a.label, coalesce(d."fileName",'فایل')
		  from thesis_request_attachments a
		  join student_documents d on d.id = a."documentId"
		 where a."requestId" = any($1) order by a.id asc`, ids)
	if err != nil {
		return out
	}
	defer rows.Close()
	for rows.Next() {
		var reqID int64
		var att RequestAttachment
		if err := rows.Scan(&reqID, &att.DocumentID, &att.Label, &att.FileName); err == nil {
			out[reqID] = append(out[reqID], att)
		}
	}
	return out
}

func logRequestEvent(ctx context.Context, tx pgx.Tx, uniID, requestID int64, fromStatus *string, toStatus string, actorUserID int64, note *string) error {
	_, err := tx.Exec(ctx, `
		insert into thesis_supervision_request_events
		  ("universityId","requestId","fromStatus","toStatus","actorUserId",note)
		values ($1,$2,$3,$4,$5,$6)`, uniID, requestID, fromStatus, toStatus, actorUserID, note)
	return err
}

// ── Eligibility (evaluateThesisEligibility) ──

type Eligibility struct {
	OK                  bool           `json:"ok"`
	Mode                string         `json:"mode"`
	HasThesisEnrollment bool           `json:"hasThesisEnrollment"`
	Warning             *string        `json:"warning,omitempty"`
	Reason              *string        `json:"reason,omitempty"`
	TermID              *int64         `json:"termId"`
	MajorID             *int64         `json:"majorId"`
	Snapshot            map[string]any `json:"snapshot"`
}

func (s *Service) evaluateThesisEligibility(ctx context.Context, studentID int64, termID *int64) Eligibility {
	mode := strings.ToUpper(strings.TrimSpace(s.setting(ctx, "THESIS_ENROLLMENT_GATE_MODE", "STRICT")))
	if mode != "WARN" && mode != "OFF" {
		mode = "STRICT"
	}
	var majorID *int64
	found := s.Pool.QueryRow(ctx, `select "majorId" from students where id = $1`, studentID).Scan(&majorID) == nil
	base := Eligibility{
		OK: mode != "STRICT", Mode: mode, TermID: termID, MajorID: majorID,
		Snapshot: map[string]any{"mode": mode, "checkedAt": time.Now().UTC().Format(time.RFC3339)},
	}
	if !found {
		base.OK = false
		reason := "پروندهٔ دانشجو یافت نشد."
		base.Reason = &reason
		return base
	}
	if termID == nil {
		if mode == "STRICT" {
			reason := "ترم جاری مشخص نیست؛ امکان کنترل اخذ درس پایان‌نامه وجود ندارد."
			base.Reason = &reason
		} else {
			warn := "ترم جاری مشخص نیست؛ کنترل اخذ درس پایان‌نامه انجام نشد."
			base.Warning = &warn
		}
		return base
	}
	var hit int64
	has := s.Pool.QueryRow(ctx, `
		select e.id from enrollments e
		  join course_offerings o on o.id = e."offeringId"
		  join courses c on c.id = o."courseId"
		 where e."studentId" = $1 and o."termId" = $2
		   and e.status in ('REGISTERED','PENDING_COUNCIL')
		   and (c."courseType" = 'THESIS' or exists (
		     select 1 from curriculum_courses cc
		      where cc."courseId" = c.id and cc."roleType" = 'THESIS'))
		 limit 1`, studentID, *termID).Scan(&hit) == nil
	base.HasThesisEnrollment = has
	base.Snapshot = map[string]any{
		"mode": mode, "termId": *termID, "majorId": majorID,
		"hasThesisEnrollment": has, "checkedAt": time.Now().UTC().Format(time.RFC3339),
	}
	base.OK = true
	if !has && mode != "OFF" {
		warn := "درس پایان‌نامه/رساله در ترم جاری اخذ نشده است. انتخاب استاد راهنما ممکن است، اما طبق آیین‌نامه باید قبل از شروع نیمسال سوم استاد راهنما و موضوع/پروپوزال تصویب شود."
		base.Warning = &warn
	}
	return base
}

// ── Request lifecycle ──

type SupervisionRequestInput struct {
	QuotaID                 int64               `json:"quotaId"`
	RequestedResearchAreaID *int64              `json:"requestedResearchAreaId"`
	TitleFa                 string              `json:"titleFa"`
	TitleEn                 string              `json:"titleEn"`
	AbstractText            string              `json:"abstractText"`
	Keywords                string              `json:"keywords"`
	Attachments             []RequestAttachment `json:"attachments"`
}

// createSupervisionRequest ports createSupervisionRequest (quota row locked
// FOR UPDATE in the same transaction as the counter increment).
func (s *Service) createSupervisionRequest(ctx context.Context, studentID, uniID int64, in SupervisionRequestInput, termID *int64, actorUserID int64, eligibility Eligibility) (int64, error) {
	if !eligibility.OK {
		if eligibility.Reason != nil {
			return 0, errors.New(*eligibility.Reason)
		}
		return 0, errors.New("صلاحیت ثبت درخواست تأیید نشد.")
	}
	var majorID *int64
	if err := s.Pool.QueryRow(ctx, `select "majorId" from students where id = $1`, studentID).Scan(&majorID); err != nil {
		return 0, errors.New("پروندهٔ دانشجو یافت نشد.")
	}
	if majorID == nil {
		return 0, errors.New("رشتهٔ دانشجو در پرونده ثبت نشده است.")
	}
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck

	var qUni, qMajor, qSupervisor int64
	var qYear, reserved, confirmed, legacy int
	var qStatus string
	var approvedCap *int
	err = tx.QueryRow(ctx, `
		select "universityId","academicYear","majorId","supervisorStaffId",status,
		       "approvedCapacity","reservedCount","confirmedCount","legacyConfirmedCount"
		  from thesis_supervisor_quotas where id = $1 for update`, in.QuotaID).
		Scan(&qUni, &qYear, &qMajor, &qSupervisor, &qStatus, &approvedCap, &reserved, &confirmed, &legacy)
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, errors.New("سهمیهٔ استاد یافت نشد.")
	}
	if err != nil {
		return 0, err
	}
	if qStatus != "APPROVED" {
		return 0, errors.New("سهمیهٔ این استاد برای سال تحصیلی جاری تأیید نشده است.")
	}
	if approvedCap == nil {
		return 0, errors.New("سقف ظرفیت این استاد تعیین نشده است.")
	}
	if QuotaRemaining(approvedCap, reserved, confirmed, legacy) <= 0 {
		return 0, errors.New("ظرفیت راهنمایی این استاد در این رشته تکمیل شده است.")
	}
	if qUni != uniID {
		return 0, errors.New("سهمیه متعلق به دانشگاه دیگری است.")
	}
	if qMajor != *majorID {
		return 0, errors.New("سهمیهٔ انتخابی مربوط به رشتهٔ شما نیست.")
	}
	var activeID int64
	var activeStatus string
	err = tx.QueryRow(ctx, `
		select id, status from thesis_supervision_requests
		 where "studentId" = $1 and "academicYear" = $2
		   and status in ('SUBMITTED','SUPERVISOR_APPROVED','CONFIRMED','RETURNED') limit 1`,
		studentID, qYear).Scan(&activeID, &activeStatus)
	if err == nil {
		switch activeStatus {
		case "CONFIRMED":
			return 0, errors.New("شما در این سال تحصیلی استاد راهنما دارید؛ برای تغییر استاد با کارشناس آموزش تماس بگیرید.")
		case "RETURNED":
			return 0, errors.New("درخواست فعلی شما توسط استاد برای اصلاح ارجاع شده است؛ از بخش «درخواست‌های فعال» آن را اصلاح و ارسال کنید.")
		default:
			return 0, errors.New("شما در این سال تحصیلی یک درخواست فعال دارید؛ ابتدا تکلیف آن را مشخص کنید.")
		}
	}
	snapshot, _ := json.Marshal(eligibility.Snapshot)
	var requestID int64
	if err := tx.QueryRow(ctx, `
		insert into thesis_supervision_requests
		  ("universityId","studentId","quotaId","academicYear","termId","majorId",
		   "requestedSupervisorStaffId","requestedResearchAreaId","titleFa","titleEn",
		   "abstractText",keywords,status,"eligibilitySnapshotJson")
		values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'SUBMITTED',$13::jsonb)
		returning id`, uniID, studentID, in.QuotaID, qYear, termID, qMajor, qSupervisor,
		in.RequestedResearchAreaID, strPtr(in.TitleFa), strPtr(in.TitleEn),
		strPtr(in.AbstractText), strPtr(in.Keywords), string(snapshot)).Scan(&requestID); err != nil {
		return 0, err
	}
	if _, err := tx.Exec(ctx, `
		update thesis_supervisor_quotas set "reservedCount" = "reservedCount" + 1, "updatedAt" = now()
		 where id = $1`, in.QuotaID); err != nil {
		return 0, err
	}
	if err := logRequestEvent(ctx, tx, uniID, requestID, nil, "SUBMITTED", actorUserID, nil); err != nil {
		return 0, err
	}
	return requestID, tx.Commit(ctx)
}

// setRequestAttachments ports setRequestAttachments (own documents only, ≤10).
func (s *Service) setRequestAttachments(ctx context.Context, requestID, studentID, uniID int64, items []RequestAttachment) error {
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	var reqStudent, reqUni, studentUserID int64
	err = tx.QueryRow(ctx, `
		select r."studentId", r."universityId", s."userId"
		  from thesis_supervision_requests r join students s on s.id = r."studentId"
		 where r.id = $1 for update of r`, requestID).Scan(&reqStudent, &reqUni, &studentUserID)
	if errors.Is(err, pgx.ErrNoRows) {
		return errors.New("درخواست یافت نشد.")
	}
	if err != nil {
		return err
	}
	if reqStudent != studentID {
		return errors.New("این درخواست متعلق به شما نیست.")
	}
	if reqUni != uniID {
		return errors.New("درخواست متعلق به دانشگاه دیگری است.")
	}
	filtered := []RequestAttachment{}
	for _, i := range items {
		if i.DocumentID > 0 {
			filtered = append(filtered, i)
		}
	}
	items = filtered
	if len(items) > 10 {
		return errors.New("حداکثر ۱۰ فایل پیوست مجاز است.")
	}
	if len(items) > 0 {
		docIDs := make([]int64, 0, len(items))
		for _, i := range items {
			docIDs = append(docIDs, i.DocumentID)
		}
		rows, err := tx.Query(ctx, `select id, "personUserId" from student_documents where id = any($1)`, docIDs)
		if err != nil {
			return err
		}
		found := 0
		for rows.Next() {
			var id int64
			var owner *int64
			if err := rows.Scan(&id, &owner); err != nil {
				rows.Close()
				return err
			}
			found++
			if owner == nil || *owner != studentUserID {
				rows.Close()
				return errors.New("فقط فایل‌های بارگذاری‌شدهٔ خودتان قابل پیوست‌اند.")
			}
		}
		rows.Close()
		if found != len(items) {
			return errors.New("یکی از فایل‌های انتخابی یافت نشد.")
		}
	}
	if _, err := tx.Exec(ctx, `delete from thesis_request_attachments where "requestId" = $1`, requestID); err != nil {
		return err
	}
	for _, i := range items {
		label := i.Label
		if label != nil && strings.TrimSpace(*label) == "" {
			label = nil
		}
		if _, err := tx.Exec(ctx, `
			insert into thesis_request_attachments ("universityId","requestId","documentId",label)
			values ($1,$2,$3,$4) on conflict ("requestId","documentId") do nothing`,
			uniID, requestID, i.DocumentID, label); err != nil {
			return err
		}
	}
	return tx.Commit(ctx)
}

// lockedRequest is the shared FOR UPDATE fetch for request transitions.
type lockedRequest struct {
	UniID, StudentID, QuotaID, SupervisorStaffID int64
	Status                                       string
	TitleFa                                      *string
	ThesisProgressID                             *int64
}

func lockRequest(ctx context.Context, tx pgx.Tx, requestID int64) (*lockedRequest, error) {
	var r lockedRequest
	err := tx.QueryRow(ctx, `
		select "universityId","studentId","quotaId","requestedSupervisorStaffId",status,"titleFa","thesisProgressId"
		  from thesis_supervision_requests where id = $1 for update`, requestID).
		Scan(&r.UniID, &r.StudentID, &r.QuotaID, &r.SupervisorStaffID, &r.Status, &r.TitleFa, &r.ThesisProgressID)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, errors.New("درخواست یافت نشد.")
	}
	if err != nil {
		return nil, err
	}
	return &r, nil
}

func (s *Service) decideSupervisionRequest(ctx context.Context, requestID, uniID, supervisorStaffID int64, decision string, actorUserID int64, note *string) (string, error) {
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return "", err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	req, err := lockRequest(ctx, tx, requestID)
	if err != nil {
		return "", err
	}
	if req.UniID != uniID {
		return "", errors.New("درخواست متعلق به دانشگاه دیگری است.")
	}
	if req.SupervisorStaffID != supervisorStaffID {
		return "", errors.New("این درخواست برای شما ثبت نشده است.")
	}
	if req.Status != "SUBMITTED" {
		return "", errors.New("این درخواست قبلاً بررسی شده است.")
	}
	next := "SUPERVISOR_APPROVED"
	if decision == "REJECT" {
		next = "SUPERVISOR_REJECTED"
	}
	if _, err := tx.Exec(ctx, `
		update thesis_supervision_requests set status=$2, "supervisorDecisionByUserId"=$3,
		  "supervisorDecisionAt"=now(), "supervisorDecisionNote"=$4, "updatedAt"=now()
		where id=$1`, requestID, next, actorUserID, note); err != nil {
		return "", err
	}
	if next == "SUPERVISOR_REJECTED" {
		if _, err := tx.Exec(ctx, `
			update thesis_supervisor_quotas
			   set "reservedCount" = greatest(0, "reservedCount" - 1), "updatedAt" = now()
			 where id = $1`, req.QuotaID); err != nil {
			return "", err
		}
	}
	if err := logRequestEvent(ctx, tx, req.UniID, requestID, &req.Status, next, actorUserID, note); err != nil {
		return "", err
	}
	return next, tx.Commit(ctx)
}

func (s *Service) returnSupervisionRequest(ctx context.Context, requestID, uniID, supervisorStaffID, actorUserID int64, note string) error {
	note = strings.TrimSpace(note)
	if utf8.RuneCountInString(note) < 3 {
		return errors.New("دلیلِ ارجاع را بنویسید (برای دانشجو نمایش داده می‌شود).")
	}
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	req, err := lockRequest(ctx, tx, requestID)
	if err != nil {
		return err
	}
	if req.UniID != uniID {
		return errors.New("درخواست متعلق به دانشگاه دیگری است.")
	}
	if req.SupervisorStaffID != supervisorStaffID {
		return errors.New("این درخواست برای شما ثبت نشده است.")
	}
	if req.Status != "SUBMITTED" {
		return errors.New("فقط درخواستِ «در انتظار بررسی» قابل ارجاع است.")
	}
	if _, err := tx.Exec(ctx, `
		update thesis_supervision_requests set status='RETURNED', "supervisorDecisionByUserId"=$2,
		  "supervisorDecisionAt"=now(), "supervisorDecisionNote"=$3, "updatedAt"=now()
		where id=$1`, requestID, actorUserID, note); err != nil {
		return err
	}
	if err := logRequestEvent(ctx, tx, req.UniID, requestID, &req.Status, "RETURNED", actorUserID, &note); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (s *Service) editRequestTitleBySupervisor(ctx context.Context, requestID, uniID, supervisorStaffID, actorUserID int64, titleFa string) error {
	title := strings.TrimSpace(titleFa)
	if utf8.RuneCountInString(title) < 5 {
		return errors.New("عنوان فارسی حداقل ۵ نویسه باشد.")
	}
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	req, err := lockRequest(ctx, tx, requestID)
	if err != nil {
		return err
	}
	if req.UniID != uniID {
		return errors.New("درخواست متعلق به دانشگاه دیگری است.")
	}
	if req.SupervisorStaffID != supervisorStaffID {
		return errors.New("این درخواست برای شما ثبت نشده است.")
	}
	if req.Status != "SUBMITTED" && req.Status != "SUPERVISOR_APPROVED" && req.Status != "RETURNED" {
		return errors.New("عنوانِ درخواستِ قطعی‌شده/پایانیافته فقط توسط کارشناس آموزش قابل تغییر است.")
	}
	if req.TitleFa != nil && *req.TitleFa == title {
		return tx.Commit(ctx)
	}
	if _, err := tx.Exec(ctx, `
		update thesis_supervision_requests set "titleFa"=$2, "updatedAt"=now() where id=$1`,
		requestID, title); err != nil {
		return err
	}
	old := "—"
	if req.TitleFa != nil {
		old = *req.TitleFa
	}
	note := fmt.Sprintf("ویرایش عنوان توسط استاد: «%s» ← «%s»", old, title)
	if err := logRequestEvent(ctx, tx, req.UniID, requestID, &req.Status, req.Status, actorUserID, &note); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (s *Service) reviseReturnedRequest(ctx context.Context, requestID, uniID, studentID, actorUserID int64, in SupervisionRequestInput) error {
	if t := strings.TrimSpace(in.TitleFa); t != "" && utf8.RuneCountInString(t) < 5 {
		return errors.New("عنوان فارسی حداقل ۵ نویسه باشد.")
	}
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	req, err := lockRequest(ctx, tx, requestID)
	if err != nil {
		return err
	}
	if req.StudentID != studentID {
		return errors.New("این درخواست متعلق به شما نیست.")
	}
	if req.UniID != uniID {
		return errors.New("درخواست متعلق به دانشگاه دیگری است.")
	}
	if req.Status != "RETURNED" {
		return errors.New("فقط درخواستِ ارجاع‌شده قابل اصلاح و ارسال مجدد است.")
	}
	if _, err := tx.Exec(ctx, `
		update thesis_supervision_requests set
		  status='SUBMITTED',
		  "titleFa" = coalesce($2, "titleFa"),
		  "titleEn" = coalesce($3, "titleEn"),
		  "abstractText" = coalesce($4, "abstractText"),
		  keywords = coalesce($5, keywords),
		  "updatedAt" = now()
		where id=$1`, requestID, strPtr(in.TitleFa), strPtr(in.TitleEn),
		strPtr(in.AbstractText), strPtr(in.Keywords)); err != nil {
		return err
	}
	note := "اصلاح دانشجو و ارسال مجدد به استاد"
	from := "RETURNED"
	if err := logRequestEvent(ctx, tx, req.UniID, requestID, &from, "SUBMITTED", actorUserID, &note); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// confirmSupervisionRequest ports confirmSupervisionRequest.
func (s *Service) confirmSupervisionRequest(ctx context.Context, requestID, uniID, actorUserID int64, note *string) error {
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	req, err := lockRequest(ctx, tx, requestID)
	if err != nil {
		return err
	}
	if req.UniID != uniID {
		return errors.New("درخواست متعلق به دانشگاه دیگری است.")
	}
	if req.Status != "SUPERVISOR_APPROVED" && req.Status != "SUBMITTED" {
		return errors.New("این درخواست در وضعیتی نیست که بتوان آن را نهایی/تأیید کرد.")
	}
	var quotaID int64
	if err := tx.QueryRow(ctx, `select id from thesis_supervisor_quotas where id = $1 for update`, req.QuotaID).Scan(&quotaID); err != nil {
		return errors.New("سهمیهٔ استاد یافت نشد.")
	}
	if _, err := tx.Exec(ctx, `
		update thesis_supervision_requests set status='CONFIRMED', "reviewedByUserId"=$2,
		  "reviewedAt"=now(), "reviewNote"=$3, "updatedAt"=now() where id=$1`,
		requestID, actorUserID, note); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `
		update thesis_supervisor_quotas set
		  "reservedCount" = greatest(0, "reservedCount" - 1),
		  "confirmedCount" = "confirmedCount" + 1, "updatedAt" = now()
		where id = $1`, quotaID); err != nil {
		return err
	}
	progressID := req.ThesisProgressID
	if progressID == nil {
		var pid int64
		if err := tx.QueryRow(ctx, `select id from thesis_progress where "studentId" = $1 limit 1`, req.StudentID).Scan(&pid); err == nil {
			progressID = &pid
		}
	}
	if progressID != nil {
		if _, err := tx.Exec(ctx, `
			insert into thesis_supervision_members
			  ("universityId","thesisProgressId","requestId","staffId",role,"contributionPercent","isActive")
			values ($1,$2,$3,$4,'SUPERVISOR',100,1)
			on conflict ("thesisProgressId","staffId",role) do update
			  set "isActive" = 1, "requestId" = excluded."requestId"`,
			req.UniID, *progressID, requestID, req.SupervisorStaffID); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `
			update thesis_progress set "supervisorId" = $2, "updatedAt" = now() where id = $1`,
			*progressID, req.SupervisorStaffID); err != nil {
			return err
		}
		if req.ThesisProgressID == nil {
			if _, err := tx.Exec(ctx, `
				update thesis_supervision_requests set "thesisProgressId" = $2 where id = $1`,
				requestID, *progressID); err != nil {
				return err
			}
		}
	}
	if err := logRequestEvent(ctx, tx, req.UniID, requestID, &req.Status, "CONFIRMED", actorUserID, note); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (s *Service) cancelSupervisionRequest(ctx context.Context, requestID, uniID, studentID, actorUserID int64) error {
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	req, err := lockRequest(ctx, tx, requestID)
	if err != nil {
		return err
	}
	if req.StudentID != studentID {
		return errors.New("این درخواست متعلق به شما نیست.")
	}
	if req.UniID != uniID {
		return errors.New("درخواست متعلق به دانشگاه دیگری است.")
	}
	if req.Status == "CONFIRMED" {
		return errors.New("درخواست قطعی‌شده را فقط کارشناس آموزش می‌تواند تغییر دهد.")
	}
	if req.Status != "SUBMITTED" {
		return errors.New("این درخواست توسط استاد تأیید شده و قابل لغو نیست؛ برای تغییر استاد با کارشناس آموزش تماس بگیرید.")
	}
	if _, err := tx.Exec(ctx, `
		update thesis_supervision_requests set status='CANCELLED', "updatedAt"=now() where id=$1`, requestID); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `
		update thesis_supervisor_quotas
		   set "reservedCount" = greatest(0, "reservedCount" - 1), "updatedAt" = now()
		 where id = $1`, req.QuotaID); err != nil {
		return err
	}
	if err := logRequestEvent(ctx, tx, req.UniID, requestID, &req.Status, "CANCELLED", actorUserID, nil); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// ── Lists ──

type StudentRequestRow struct {
	ID                     int64               `json:"id"`
	Status                 string              `json:"status"`
	AcademicYear           int                 `json:"academicYear"`
	TitleFa                *string             `json:"titleFa"`
	SupervisorName         *string             `json:"supervisorName"`
	ResearchAreaTitle      *string             `json:"researchAreaTitle"`
	CreatedAt              *string             `json:"createdAt"`
	SupervisorDecisionNote *string             `json:"supervisorDecisionNote"`
	Attachments            []RequestAttachment `json:"attachments"`
	ThesisSLA
}

func (s *Service) listStudentRequests(ctx context.Context, studentID int64, academicYear *int) ([]StudentRequestRow, error) {
	rows, err := s.Pool.Query(ctx, `
		select r.id, r.status, r."academicYear", r."titleFa",
		       nullif(trim(coalesce(u."firstName",'') || ' ' || coalesce(u."lastName",'')),''),
		       (select title from thesis_supervisor_research_areas ra where ra.id = r."requestedResearchAreaId"),
		       r."createdAt", r."supervisorDecisionNote"
		  from thesis_supervision_requests r
		  left join staff st on st.id = r."requestedSupervisorStaffId"
		  left join users u on u.id = st."userId"
		 where r."studentId" = $1 and ($2::int is null or r."academicYear" = $2)
		 order by r."createdAt" desc`, studentID, academicYear)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	slaDays, escalationDays := s.thesisSLADays(ctx)
	out := []StudentRequestRow{}
	ids := []int64{}
	for rows.Next() {
		var r StudentRequestRow
		var created *time.Time
		if err := rows.Scan(&r.ID, &r.Status, &r.AcademicYear, &r.TitleFa, &r.SupervisorName,
			&r.ResearchAreaTitle, &created, &r.SupervisorDecisionNote); err != nil {
			return nil, err
		}
		r.CreatedAt = timeISO(created)
		r.ThesisSLA = thesisSLAFor(r.Status, created, time.Now(), slaDays, escalationDays)
		r.Attachments = []RequestAttachment{}
		out = append(out, r)
		ids = append(ids, r.ID)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	atts := s.listRequestAttachments(ctx, ids)
	for i := range out {
		if a, ok := atts[out[i].ID]; ok {
			out[i].Attachments = a
		}
	}
	return out, nil
}

type SupervisorInboxRow struct {
	ID                     int64               `json:"id"`
	Status                 string              `json:"status"`
	StudentName            string              `json:"studentName"`
	StudentCode            string              `json:"studentCode"`
	MajorName              *string             `json:"majorName"`
	TitleFa                *string             `json:"titleFa"`
	AcademicYear           int                 `json:"academicYear"`
	CreatedAt              *string             `json:"createdAt"`
	SupervisorDecisionNote *string             `json:"supervisorDecisionNote"`
	Attachments            []RequestAttachment `json:"attachments"`
	ThesisSLA
}

func (s *Service) listSupervisorInbox(ctx context.Context, supervisorStaffID int64, statuses []string) ([]SupervisorInboxRow, error) {
	if len(statuses) == 0 {
		statuses = []string{"SUBMITTED"}
	}
	rows, err := s.Pool.Query(ctx, `
		select r.id, r.status,
		       trim(coalesce(u."firstName",'') || ' ' || coalesce(u."lastName",'')),
		       coalesce(s."studentCode",''), m.name, r."titleFa", r."academicYear",
		       r."createdAt", r."supervisorDecisionNote"
		  from thesis_supervision_requests r
		  join students s on s.id = r."studentId"
		  join users u on u.id = s."userId"
		  left join majors m on m.id = r."majorId"
		 where r."requestedSupervisorStaffId" = $1 and r.status = any($2)
		 order by r."createdAt" asc`, supervisorStaffID, statuses)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	slaDays, escalationDays := s.thesisSLADays(ctx)
	out := []SupervisorInboxRow{}
	ids := []int64{}
	for rows.Next() {
		var r SupervisorInboxRow
		var created *time.Time
		if err := rows.Scan(&r.ID, &r.Status, &r.StudentName, &r.StudentCode, &r.MajorName,
			&r.TitleFa, &r.AcademicYear, &created, &r.SupervisorDecisionNote); err != nil {
			return nil, err
		}
		r.CreatedAt = timeISO(created)
		r.ThesisSLA = thesisSLAFor(r.Status, created, time.Now(), slaDays, escalationDays)
		r.Attachments = []RequestAttachment{}
		out = append(out, r)
		ids = append(ids, r.ID)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	atts := s.listRequestAttachments(ctx, ids)
	for i := range out {
		if a, ok := atts[out[i].ID]; ok {
			out[i].Attachments = a
		}
	}
	return out, nil
}

type AdminRequestRow struct {
	ID             int64   `json:"id"`
	Status         string  `json:"status"`
	StudentID      int64   `json:"studentId"`
	StudentName    string  `json:"studentName"`
	StudentCode    string  `json:"studentCode"`
	MajorName      *string `json:"majorName"`
	SupervisorName *string `json:"supervisorName"`
	TitleFa        *string `json:"titleFa"`
	AcademicYear   int     `json:"academicYear"`
	CreatedAt      *string `json:"createdAt"`
	ThesisSLA
}

func (s *Service) listAdminRequests(ctx context.Context, uniID int64, statuses []string, majorID *int64) ([]AdminRequestRow, error) {
	rows, err := s.Pool.Query(ctx, `
		select r.id, r.status, r."studentId",
		       trim(coalesce(su."firstName",'') || ' ' || coalesce(su."lastName",'')),
		       coalesce(s."studentCode",''), m.name,
		       nullif(trim(coalesce(pu."firstName",'') || ' ' || coalesce(pu."lastName",'')),''),
		       r."titleFa", r."academicYear", r."createdAt"
		  from thesis_supervision_requests r
		  join students s on s.id = r."studentId"
		  join users su on su.id = s."userId"
		  join staff st on st.id = r."requestedSupervisorStaffId"
		  join users pu on pu.id = st."userId"
		  left join majors m on m.id = r."majorId"
		 where r."universityId" = $1
		   and ($2::text[] is null or r.status = any($2))
		   and ($3::int is null or r."majorId" = $3)
		 order by r.status asc, r."createdAt" desc`, uniID, statuses, majorID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	slaDays, escalationDays := s.thesisSLADays(ctx)
	out := []AdminRequestRow{}
	for rows.Next() {
		var r AdminRequestRow
		var created *time.Time
		if err := rows.Scan(&r.ID, &r.Status, &r.StudentID, &r.StudentName, &r.StudentCode,
			&r.MajorName, &r.SupervisorName, &r.TitleFa, &r.AcademicYear, &created); err != nil {
			return nil, err
		}
		r.CreatedAt = timeISO(created)
		r.ThesisSLA = thesisSLAFor(r.Status, created, time.Now(), slaDays, escalationDays)
		out = append(out, r)
	}
	return out, rows.Err()
}

// ── Student supervisor page (student/thesis-supervisor) ──

type SupervisorOption struct {
	ID             int64            `json:"id"`
	SupervisorName *string          `json:"supervisorName"`
	MajorName      *string          `json:"majorName"`
	Remaining      int              `json:"remaining"`
	Areas          []map[string]any `json:"areas"`
}

type StudentSupervisorData struct {
	StudentUserID        int64               `json:"studentUserId"`
	QuotaEnabled         bool                `json:"quotaEnabled"`
	Eligibility          Eligibility         `json:"eligibility"`
	Supervisors          []SupervisorOption  `json:"supervisors"`
	Requests             []StudentRequestRow `json:"requests"`
	BasisYear            int                 `json:"basisYear"`
	Basis                string              `json:"basis"`
	AllowOtherEntryYears bool                `json:"allowOtherEntryYears"`
	DefaultBasisYear     int                 `json:"defaultBasisYear"`
	RequiredDocuments    []RequiredDocument  `json:"requiredDocuments"`
}

func (s *Service) studentCtx(ctx context.Context, user *session.User, uniCookie, termCookie string) (*studentRow, int64, int64, error) {
	me, err := s.studentOfUser(ctx, user.ID)
	if err != nil {
		return nil, 0, 0, errors.New("پروندهٔ دانشجویی شما پیدا نشد. لطفاً دوباره وارد شوید یا با آموزش تماس بگیرید.")
	}
	uniID, err := s.UniversityID(ctx, user, uniCookie)
	if err != nil {
		return nil, 0, 0, errors.New("دانشگاه فعال مشخص نیست. لطفاً دوباره وارد شوید و دانشگاه خود را انتخاب کنید.")
	}
	term := s.selectedTerm(ctx, uniID, termCookie)
	var termID int64
	if term != nil {
		termID = term.ID
	}
	return me, uniID, termID, nil
}

func (s *Service) StudentThesisSupervisor(ctx context.Context, user *session.User, uniCookie, termCookie string, requestedYear int) (*StudentSupervisorData, error) {
	me, err := s.studentOfUser(ctx, user.ID)
	if err != nil {
		return nil, errors.New("پروندهٔ دانشجویی یافت نشد.")
	}
	uniID, err := s.UniversityID(ctx, user, uniCookie)
	if err != nil {
		return nil, err
	}
	term := s.selectedTerm(ctx, uniID, termCookie)
	if term == nil || term.AcademicYear == nil {
		return nil, errors.New("ترم انتخاب‌شده یا سال تحصیلی آن مشخص نیست.")
	}
	quotaEnabled := s.settingBool(ctx, "THESIS_QUOTA_ENABLED", false)
	areasEnabled := s.settingBool(ctx, "THESIS_RESEARCH_AREAS_ENABLED", true)
	basis := "ACADEMIC_YEAR"
	if s.setting(ctx, "THESIS_QUOTA_YEAR_BASIS", "ACADEMIC_YEAR") == "STUDENT_ENTRY_YEAR" {
		basis = "STUDENT_ENTRY_YEAR"
	}
	allowOther := s.settingBool(ctx, "THESIS_QUOTA_ALLOW_OTHER_ENTRY_YEARS", false)
	defaultBasisYear := *term.AcademicYear
	if basis == "STUDENT_ENTRY_YEAR" && me.EntryYear != nil {
		defaultBasisYear = *me.EntryYear
	}
	basisYear := defaultBasisYear
	if allowOther && requestedYear > 1300 {
		basisYear = requestedYear
	}
	eligibility := s.evaluateThesisEligibility(ctx, me.ID, &term.ID)
	requests, err := s.listStudentRequests(ctx, me.ID, &basisYear)
	if err != nil {
		return nil, err
	}
	data := &StudentSupervisorData{
		StudentUserID: user.ID, QuotaEnabled: quotaEnabled, Eligibility: eligibility,
		Supervisors: []SupervisorOption{}, Requests: requests, BasisYear: basisYear,
		Basis: basis, AllowOtherEntryYears: allowOther, DefaultBasisYear: defaultBasisYear,
		RequiredDocuments: s.requiredDocuments(ctx),
	}
	if quotaEnabled && eligibility.OK && me.MajorID != nil {
		quotas, err := s.listQuotas(ctx, uniID, basisYear, me.MajorID, nil, []string{"APPROVED"})
		if err != nil {
			return nil, err
		}
		for _, q := range quotas {
			if q.Remaining <= 0 {
				continue
			}
			opt := SupervisorOption{ID: q.ID, SupervisorName: q.SupervisorName, MajorName: q.MajorName,
				Remaining: q.Remaining, Areas: []map[string]any{}}
			if areasEnabled {
				areas, _ := s.listActiveAreasForQuota(ctx, q.ID)
				for _, a := range areas {
					opt.Areas = append(opt.Areas, map[string]any{"id": a.ID, "title": a.Title})
				}
			}
			data.Supervisors = append(data.Supervisors, opt)
		}
	}
	return data, nil
}

func (s *Service) StudentThesisSubmit(ctx context.Context, user *session.User, uniCookie, termCookie string, in SupervisionRequestInput) (map[string]any, error) {
	me, uniID, termID, err := s.studentCtx(ctx, user, uniCookie, termCookie)
	if err != nil {
		return nil, err
	}
	if termID <= 0 {
		return nil, errors.New("ترم انتخاب‌شده نامشخص است.")
	}
	if err := s.validateRequiredDocuments(ctx, in.Attachments); err != nil {
		return nil, err
	}
	eligibility := s.evaluateThesisEligibility(ctx, me.ID, &termID)
	requestID, err := s.createSupervisionRequest(ctx, me.ID, uniID, in, &termID, user.ID, eligibility)
	if err != nil {
		return nil, err
	}
	out := map[string]any{"requestId": requestID}
	if len(in.Attachments) > 0 {
		if err := s.setRequestAttachments(ctx, requestID, me.ID, uniID, in.Attachments); err != nil {
			out["warning"] = err.Error()
		}
	}
	return out, nil
}

func (s *Service) StudentThesisRevise(ctx context.Context, user *session.User, uniCookie, termCookie string, requestID int64, in SupervisionRequestInput) error {
	me, uniID, _, err := s.studentCtx(ctx, user, uniCookie, termCookie)
	if err != nil {
		return err
	}
	// Required documents are checked against the final attachment set:
	// the revised list when provided, otherwise the existing attachments.
	finalAttachments := in.Attachments
	if finalAttachments == nil {
		finalAttachments = s.listRequestAttachments(ctx, []int64{requestID})[requestID]
	}
	if err := s.validateRequiredDocuments(ctx, finalAttachments); err != nil {
		return err
	}
	if err := s.reviseReturnedRequest(ctx, requestID, uniID, me.ID, user.ID, in); err != nil {
		return err
	}
	if in.Attachments != nil {
		_ = s.setRequestAttachments(ctx, requestID, me.ID, uniID, in.Attachments)
	}
	return nil
}

func (s *Service) StudentThesisCancel(ctx context.Context, user *session.User, uniCookie, termCookie string, requestID int64) error {
	me, uniID, _, err := s.studentCtx(ctx, user, uniCookie, termCookie)
	if err != nil {
		return err
	}
	return s.cancelSupervisionRequest(ctx, requestID, uniID, me.ID, user.ID)
}

// StudentThesisAttachmentCategory ports attachmentCategoryAction.
func (s *Service) StudentThesisAttachmentCategory(ctx context.Context, user *session.User, uniCookie, termCookie string) (int64, error) {
	if _, _, _, err := s.studentCtx(ctx, user, uniCookie, termCookie); err != nil {
		return 0, err
	}
	const title = "پیوست درخواست راهنمایی"
	var id int64
	if err := s.Pool.QueryRow(ctx, `select id from document_categories where title = $1 limit 1`, title).Scan(&id); err == nil {
		return id, nil
	}
	err := s.Pool.QueryRow(ctx, `
		insert into document_categories (title, scope) values ($1,'STUDENT') returning id`, title).Scan(&id)
	return id, err
}

// ── Professor thesis-requests ──

func (s *Service) professorCtx(ctx context.Context, user *session.User, uniCookie string) (*staffRow, int64, error) {
	uniID, err := s.UniversityID(ctx, user, uniCookie)
	if err != nil {
		return nil, 0, errors.New("دانشگاه فعال نامعتبر است.")
	}
	staff, err := s.staffOfUser(ctx, user.ID)
	if err != nil {
		return nil, 0, errors.New("رکورد استاد/کارمند برای این کاربر پیدا نشد.")
	}
	return staff, uniID, nil
}

func (s *Service) ProfessorThesisRequests(ctx context.Context, user *session.User, uniCookie, termCookie string) (map[string]any, error) {
	staff, uniID, err := s.professorCtx(ctx, user, uniCookie)
	if err != nil {
		return nil, err
	}
	term := s.selectedTerm(ctx, uniID, termCookie)
	var academicYear *int
	if term != nil {
		academicYear = term.AcademicYear
	}
	rows, err := s.listSupervisorInbox(ctx, staff.ID,
		[]string{"SUBMITTED", "SUPERVISOR_APPROVED", "SUPERVISOR_REJECTED", "CONFIRMED", "RETURNED"})
	if err != nil {
		return nil, err
	}
	quotas := []QuotaRow{}
	if academicYear != nil {
		if q, err := s.listQuotas(ctx, uniID, *academicYear, nil, &staff.ID, nil); err == nil {
			quotas = q
		}
	}
	return map[string]any{"rows": rows, "quotas": quotas, "academicYear": academicYear}, nil
}

func (s *Service) ProfessorThesisDecide(ctx context.Context, user *session.User, uniCookie string, requestID int64, decision string, note *string) (string, error) {
	staff, uniID, err := s.professorCtx(ctx, user, uniCookie)
	if err != nil {
		return "", err
	}
	return s.decideSupervisionRequest(ctx, requestID, uniID, staff.ID, decision, user.ID, note)
}

func (s *Service) ProfessorThesisReturn(ctx context.Context, user *session.User, uniCookie string, requestID int64, note string) error {
	staff, uniID, err := s.professorCtx(ctx, user, uniCookie)
	if err != nil {
		return err
	}
	return s.returnSupervisionRequest(ctx, requestID, uniID, staff.ID, user.ID, note)
}

func (s *Service) ProfessorThesisEditTitle(ctx context.Context, user *session.User, uniCookie string, requestID int64, titleFa string) error {
	staff, uniID, err := s.professorCtx(ctx, user, uniCookie)
	if err != nil {
		return err
	}
	return s.editRequestTitleBySupervisor(ctx, requestID, uniID, staff.ID, user.ID, titleFa)
}

// ── Research areas (research-areas.ts) ──

type ResearchAreaRow struct {
	ID                int64   `json:"id"`
	QuotaID           *int64  `json:"quotaId"`
	SupervisorStaffID int64   `json:"supervisorStaffId"`
	AcademicYear      int     `json:"academicYear"`
	MajorID           int64   `json:"majorId"`
	Title             string  `json:"title"`
	Description       *string `json:"description"`
	Keywords          *string `json:"keywords"`
	IsActive          bool    `json:"isActive"`
	SortOrder         int     `json:"sortOrder"`
}

const researchAreaSelect = `
	select id, "quotaId", "supervisorStaffId", "academicYear", "majorId",
	       title, description, keywords, "isActive", "sortOrder"
	  from thesis_supervisor_research_areas`

func scanResearchArea(rows pgx.Rows) (ResearchAreaRow, error) {
	var a ResearchAreaRow
	var isActive int
	err := rows.Scan(&a.ID, &a.QuotaID, &a.SupervisorStaffID, &a.AcademicYear, &a.MajorID,
		&a.Title, &a.Description, &a.Keywords, &isActive, &a.SortOrder)
	a.IsActive = isActive == 1
	return a, err
}

func (s *Service) listActiveAreasForQuota(ctx context.Context, quotaID int64) ([]ResearchAreaRow, error) {
	rows, err := s.Pool.Query(ctx, researchAreaSelect+`
	 where "quotaId" = $1 and "isActive" = 1 order by "sortOrder" asc, title asc`, quotaID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []ResearchAreaRow{}
	for rows.Next() {
		a, err := scanResearchArea(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

func validateResearchArea(title *string, description *string) error {
	if title != nil {
		t := strings.TrimSpace(*title)
		if n := utf8.RuneCountInString(t); n < 3 || n > 200 {
			return errors.New("عنوان حوزه باید بین ۳ تا ۲۰۰ نویسه باشد.")
		}
	}
	if description != nil && utf8.RuneCountInString(*description) > 2000 {
		return errors.New("توضیحات حداکثر ۲۰۰۰ نویسه است.")
	}
	return nil
}

// ProfessorResearchAreas ports professor/thesis-research-areas page data.
func (s *Service) ProfessorResearchAreas(ctx context.Context, user *session.User, uniCookie, termCookie string) (map[string]any, error) {
	me, err := s.staffOfUser(ctx, user.ID)
	if err != nil {
		return nil, errors.New("پروندهٔ هیئت علمی یافت نشد.")
	}
	uniID, err := s.UniversityID(ctx, user, uniCookie)
	if err != nil {
		return nil, err
	}
	term := s.selectedTerm(ctx, uniID, termCookie)
	if term == nil || term.AcademicYear == nil {
		return nil, errors.New("سال تحصیلی ترم انتخاب‌شده مشخص نیست.")
	}
	quotas, err := s.listQuotas(ctx, uniID, *term.AcademicYear, nil, &me.ID, nil)
	if err != nil {
		return nil, err
	}
	quotaOpts := []map[string]any{}
	for _, q := range quotas {
		quotaOpts = append(quotaOpts, map[string]any{
			"id": q.ID, "majorName": q.MajorName, "academicYear": q.AcademicYear, "status": q.Status,
		})
	}
	rows, err := s.Pool.Query(ctx, researchAreaSelect+`
	 where "universityId" = $1 and "supervisorStaffId" = $2 and "academicYear" = $3
	 order by "sortOrder" asc, title asc`, uniID, me.ID, *term.AcademicYear)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	areas := []ResearchAreaRow{}
	for rows.Next() {
		a, err := scanResearchArea(rows)
		if err != nil {
			return nil, err
		}
		areas = append(areas, a)
	}
	return map[string]any{"quotas": quotaOpts, "areas": areas}, rows.Err()
}

type ResearchAreaInput struct {
	ID          int64   `json:"id"`
	QuotaID     int64   `json:"quotaId"`
	Title       *string `json:"title"`
	Description *string `json:"description"`
	Keywords    *string `json:"keywords"`
	IsActive    *bool   `json:"isActive"`
	SortOrder   *int    `json:"sortOrder"`
}

func (s *Service) researchAreaCtx(ctx context.Context, user *session.User, uniCookie string) (*staffRow, int64, error) {
	me, err := s.staffOfUser(ctx, user.ID)
	if err != nil {
		return nil, 0, errors.New("پروندهٔ هیئت علمی یافت نشد.")
	}
	uniID, err := s.UniversityID(ctx, user, uniCookie)
	if err != nil {
		return nil, 0, err
	}
	return me, uniID, nil
}

func (s *Service) ProfessorResearchAreaCreate(ctx context.Context, user *session.User, uniCookie string, in ResearchAreaInput) (int64, error) {
	if err := validateResearchArea(in.Title, in.Description); err != nil {
		return 0, err
	}
	me, uniID, err := s.researchAreaCtx(ctx, user, uniCookie)
	if err != nil {
		return 0, err
	}
	if !s.settingBool(ctx, "THESIS_RESEARCH_AREAS_ENABLED", true) {
		return 0, errors.New("مدیریت حوزه‌های پژوهشی در تنظیمات سامانه غیرفعال است.")
	}
	title := ""
	if in.Title != nil {
		title = strings.TrimSpace(*in.Title)
	}
	if title == "" {
		return 0, errors.New("عنوان حوزهٔ پژوهشی الزامی است.")
	}
	if utf8.RuneCountInString(title) > 200 {
		return 0, errors.New("عنوان حوزهٔ پژوهشی حداکثر ۲۰۰ نویسه است.")
	}
	var qYear int
	var qMajor int64
	var qStatus string
	err = s.Pool.QueryRow(ctx, `
		select "academicYear", "majorId", status from thesis_supervisor_quotas
		 where id = $1 and "universityId" = $2 and "supervisorStaffId" = $3`,
		in.QuotaID, uniID, me.ID).Scan(&qYear, &qMajor, &qStatus)
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, errors.New("سهمیهٔ انتخابی برای شما یافت نشد.")
	}
	if err != nil {
		return 0, err
	}
	if qStatus != "APPROVED" {
		return 0, errors.New("فقط پس از تأیید سهمیه می‌توانید حوزهٔ پژوهشی ثبت کنید.")
	}
	sortOrder := 0
	if in.SortOrder != nil {
		sortOrder = *in.SortOrder
	}
	var id int64
	err = s.Pool.QueryRow(ctx, `
		insert into thesis_supervisor_research_areas
		  ("universityId","quotaId","supervisorStaffId","academicYear","majorId",
		   title,description,keywords,"isActive","sortOrder")
		values ($1,$2,$3,$4,$5,$6,$7,$8,1,$9) returning id`,
		uniID, in.QuotaID, me.ID, qYear, qMajor, title,
		strPtr(deref(in.Description)), strPtr(deref(in.Keywords)), sortOrder).Scan(&id)
	return id, err
}

func deref(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}

func (s *Service) ProfessorResearchAreaUpdate(ctx context.Context, user *session.User, uniCookie string, in ResearchAreaInput) error {
	if err := validateResearchArea(in.Title, in.Description); err != nil {
		return err
	}
	me, uniID, err := s.researchAreaCtx(ctx, user, uniCookie)
	if err != nil {
		return err
	}
	var title string
	var description, keywords *string
	var isActive, sortOrder int
	err = s.Pool.QueryRow(ctx, `
		select title, description, keywords, "isActive", "sortOrder"
		  from thesis_supervisor_research_areas
		 where id = $1 and "universityId" = $2 and "supervisorStaffId" = $3`,
		in.ID, uniID, me.ID).Scan(&title, &description, &keywords, &isActive, &sortOrder)
	if errors.Is(err, pgx.ErrNoRows) {
		return errors.New("حوزهٔ پژوهشی یافت نشد.")
	}
	if err != nil {
		return err
	}
	if in.Title != nil {
		title = strings.TrimSpace(*in.Title)
	}
	if title == "" {
		return errors.New("عنوان حوزهٔ پژوهشی الزامی است.")
	}
	if utf8.RuneCountInString(title) > 200 {
		return errors.New("عنوان حوزهٔ پژوهشی حداکثر ۲۰۰ نویسه است.")
	}
	if in.Description != nil {
		description = strPtr(*in.Description)
	}
	if in.Keywords != nil {
		keywords = strPtr(*in.Keywords)
	}
	if in.IsActive != nil {
		isActive = 0
		if *in.IsActive {
			isActive = 1
		}
	}
	if in.SortOrder != nil {
		sortOrder = *in.SortOrder
	}
	_, err = s.Pool.Exec(ctx, `
		update thesis_supervisor_research_areas set title=$2, description=$3, keywords=$4,
		  "isActive"=$5, "sortOrder"=$6, "updatedAt"=now() where id=$1`,
		in.ID, title, description, keywords, isActive, sortOrder)
	return err
}

func (s *Service) ProfessorResearchAreaDeactivate(ctx context.Context, user *session.User, uniCookie string, id int64) error {
	inactive := false
	return s.ProfessorResearchAreaUpdate(ctx, user, uniCookie, ResearchAreaInput{ID: id, IsActive: &inactive})
}

// ── Professor thesis inbox (professor/thesis) ──

type ProfessorThesisData struct {
	Pending                   []map[string]any `json:"pending"`
	Upcoming                  []map[string]any `json:"upcoming"`
	PendingGrades             []map[string]any `json:"pendingGrades"`
	Archive                   []map[string]any `json:"archive"`
	PendingSupervisorRequests int              `json:"pendingSupervisorRequests"`
}

func thesisTitle(v *string) string {
	if v == nil || strings.TrimSpace(*v) == "" {
		return "عنوان ثبت نشده"
	}
	return strings.TrimSpace(*v)
}

func (s *Service) ProfessorThesisInbox(ctx context.Context, user *session.User) (*ProfessorThesisData, error) {
	me, err := s.staffOfUser(ctx, user.ID)
	if err != nil {
		return nil, errors.New("پروندهٔ هیئت علمی یافت نشد.")
	}
	uniID := me.UniversityID
	if uniID == nil {
		uniID = user.UniversityID
	}
	data := &ProfessorThesisData{
		Pending: []map[string]any{}, Upcoming: []map[string]any{},
		PendingGrades: []map[string]any{}, Archive: []map[string]any{},
	}
	// (الف) در انتظار تأیید من
	rows, err := s.Pool.Query(ctx, `
		select tp."auditId", tp."supervisorId", tp."titleFa", tp."proposalSimilarity"::float8,
		       tp."defenseRequestedAt", coalesce(s."studentCode",''),
		       trim(coalesce(u."firstName",'') || ' ' || coalesce(u."lastName",''))
		  from thesis_progress tp
		  join students s on s.id = tp."studentId"
		  join users u on u.id = s."userId"
		 where (tp."supervisorId" = $1 or tp."advisorId" = $1)
		   and ($2::int is null or s."universityId" = $2 or s."universityId" is null)
		   and tp."defenseRequestStatus" = 'SUPERVISOR_REVIEW'
		 order by tp."defenseRequestedAt" asc`, me.ID, uniID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var auditID int64
		var supervisorID *int64
		var title *string
		var similarity *float64
		var requestedAt *time.Time
		var code, name string
		if err := rows.Scan(&auditID, &supervisorID, &title, &similarity, &requestedAt, &code, &name); err != nil {
			rows.Close()
			return nil, err
		}
		if name == "" {
			name = "دانشجو"
		}
		data.Pending = append(data.Pending, map[string]any{
			"auditId": auditID, "studentName": name, "studentCode": code,
			"title": thesisTitle(title), "similarity": similarity,
			"requestedAt": timeISO(requestedAt),
			"canDecide":   supervisorID != nil && *supervisorID == me.ID,
		})
	}
	rows.Close()

	// (ب) دفاع‌های پیش‌رو
	rows, err = s.Pool.Query(ctx, `
		select ds.id, tp."auditId", ds."scheduledAt", c.name, tp."titleFa",
		       tp."supervisorId", tp."advisorId", coalesce(s."studentCode",''),
		       trim(coalesce(u."firstName",'') || ' ' || coalesce(u."lastName",''))
		  from defense_sessions ds
		  join thesis_progress tp on tp.id = ds."thesisProgressId"
		  join students s on s.id = ds."studentId"
		  join users u on u.id = s."userId"
		  left join classrooms c on c.id = ds."roomId"
		 where (tp."supervisorId" = $1 or tp."advisorId" = $1)
		   and ($2::int is null or s."universityId" = $2 or s."universityId" is null)
		   and ds.status = 'SCHEDULED' and ds."scheduledAt" >= now()
		 order by ds."scheduledAt" asc`, me.ID, uniID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var sessionID, auditID int64
		var scheduledAt *time.Time
		var roomName, title *string
		var supervisorID, advisorID *int64
		var code, name string
		if err := rows.Scan(&sessionID, &auditID, &scheduledAt, &roomName, &title,
			&supervisorID, &advisorID, &code, &name); err != nil {
			rows.Close()
			return nil, err
		}
		if name == "" {
			name = "دانشجو"
		}
		room := "تعیین نشده"
		if roomName != nil && strings.TrimSpace(*roomName) != "" {
			room = strings.TrimSpace(*roomName)
		}
		roleLabel := "داور"
		if supervisorID != nil && *supervisorID == me.ID {
			roleLabel = "استاد راهنما"
		} else if advisorID != nil && *advisorID == me.ID {
			roleLabel = "استاد مشاور"
		}
		data.Upcoming = append(data.Upcoming, map[string]any{
			"sessionId": sessionID, "auditId": auditID, "studentName": name,
			"studentCode": code, "title": thesisTitle(title),
			"scheduledAt": timeISO(scheduledAt), "roomName": room, "roleLabel": roleLabel,
		})
	}
	rows.Close()

	// (ج) نمرهٔ در انتظار + (د) بایگانی — shared shape
	collect := func(query string, limit int) ([]map[string]any, error) {
		rows, err := s.Pool.Query(ctx, query, me.ID, uniID)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		out := []map[string]any{}
		for rows.Next() {
			var auditID int64
			var title, status, defenseResult, sessionResult *string
			var conductedAt, sessionDate, sessionScheduled, updatedAt *time.Time
			var code, name string
			if err := rows.Scan(&auditID, &title, &status, &defenseResult, &conductedAt,
				&sessionResult, &sessionDate, &sessionScheduled, &updatedAt, &code, &name); err != nil {
				return nil, err
			}
			if name == "" {
				name = "دانشجو"
			}
			at := sessionDate
			if at == nil {
				at = conductedAt
			}
			if at == nil {
				at = sessionScheduled
			}
			if at == nil {
				at = updatedAt
			}
			out = append(out, map[string]any{
				"auditId": auditID, "studentName": name, "studentCode": code,
				"title": thesisTitle(title), "status": status,
				"defenseResult": defenseResult, "sessionResult": sessionResult,
				"at": timeISO(at),
			})
			if limit > 0 && len(out) >= limit {
				break
			}
		}
		return out, rows.Err()
	}
	pendingGrades, err := collect(`
		select tp."auditId", tp."titleFa", tp."defenseRequestStatus", tp."defenseResult",
		       tp."defenseConductedAt", ds.result, ds."defenseDate", ds."scheduledAt", tp."updatedAt",
		       coalesce(s."studentCode",''),
		       trim(coalesce(u."firstName",'') || ' ' || coalesce(u."lastName",''))
		  from thesis_progress tp
		  join students s on s.id = tp."studentId"
		  join users u on u.id = s."userId"
		  left join defense_sessions ds on ds."thesisProgressId" = tp.id
		 where (tp."supervisorId" = $1 or tp."advisorId" = $1)
		   and ($2::int is null or s."universityId" = $2 or s."universityId" is null)
		   and tp."defenseRequestStatus" = 'PASSED' and ds."qualitativeGrade" is null
		 order by tp."defenseConductedAt" desc`, 0)
	if err != nil {
		return nil, err
	}
	data.PendingGrades = pendingGrades
	archive, err := collect(`
		select tp."auditId", tp."titleFa", tp."defenseRequestStatus", tp."defenseResult",
		       tp."defenseConductedAt", ds.result, ds."defenseDate", ds."scheduledAt", tp."updatedAt",
		       coalesce(s."studentCode",''),
		       trim(coalesce(u."firstName",'') || ' ' || coalesce(u."lastName",''))
		  from thesis_progress tp
		  join students s on s.id = tp."studentId"
		  join users u on u.id = s."userId"
		  left join defense_sessions ds on ds."thesisProgressId" = tp.id
		 where (tp."supervisorId" = $1 or tp."advisorId" = $1)
		   and ($2::int is null or s."universityId" = $2 or s."universityId" is null)
		   and tp."defenseRequestStatus" in ('PASSED','FAILED','SUPERVISOR_REJECTED')
		 order by tp."updatedAt" desc limit 20`, 20)
	if err != nil {
		return nil, err
	}
	data.Archive = archive

	_ = s.Pool.QueryRow(ctx, `
		select count(*)::int from thesis_supervision_requests
		 where "requestedSupervisorStaffId" = $1 and status = 'SUBMITTED'`, me.ID).
		Scan(&data.PendingSupervisorRequests)
	return data, nil
}

// ProfessorThesisDefenseDecide ports approveDefenseRequestAction validation;
// the write itself mirrors supervisorApproveDefense (same status transition
// as the existing admin defense desk).
func (s *Service) ProfessorThesisDefenseDecide(ctx context.Context, user *session.User, auditID int64, approved bool, reason string) (string, error) {
	if auditID <= 0 {
		return "", errors.New("شناسهٔ پرونده نامعتبر است.")
	}
	reason = strings.TrimSpace(reason)
	if !approved && utf8.RuneCountInString(reason) < 3 {
		return "", errors.New("برای رد درخواست دفاع، ثبت دلیل الزامی است.")
	}
	if utf8.RuneCountInString(reason) > 500 {
		return "", errors.New("دلیل واردشده بیش از حد بلند است (حداکثر ۵۰۰ نویسه).")
	}
	me, err := s.staffOfUser(ctx, user.ID)
	if err != nil {
		return "", errors.New("پروندهٔ هیئت علمی برای این حساب یافت نشد؛ تأیید دفاع فقط از سوی استاد راهنما ممکن است.")
	}
	var supervisorID *int64
	var status *string
	err = s.Pool.QueryRow(ctx, `
		select "supervisorId", "defenseRequestStatus" from thesis_progress where "auditId" = $1 limit 1`,
		auditID).Scan(&supervisorID, &status)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", errors.New("پروندهٔ پایان‌نامه‌ای برای این شناسه یافت نشد.")
	}
	if err != nil {
		return "", err
	}
	if supervisorID == nil || *supervisorID != me.ID {
		return "", errors.New("شما استاد راهنمای این پایان‌نامه نیستید.")
	}
	if status == nil || *status != "SUPERVISOR_REVIEW" {
		return "", errors.New("این درخواست دیگر در انتظار تأیید شما نیست.")
	}
	next := "SUPERVISOR_REJECTED"
	if approved {
		next = "EXPERT_REVIEW"
	}
	if _, err := s.Pool.Exec(ctx, `
		update thesis_progress set "defenseRequestStatus" = $2, "updatedAt" = now() where "auditId" = $1`,
		auditID, next); err != nil {
		return "", err
	}
	if approved {
		return "درخواست دفاع تأیید شد و برای تعیین وقت و هیأت داوران به کارشناس آموزش ارجاع شد.", nil
	}
	msg := "درخواست دفاع رد شد"
	if reason != "" {
		msg += " — دلیل: " + reason
	}
	return msg, nil
}
