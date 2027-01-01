// ═══ Wave D: document requests (0167), request policies (0169/0174),
// notification preferences (0184) ═══
package httpapi

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"backend-go/internal/comms"
	"backend-go/internal/safeinput"
	"backend-go/internal/session"
)

var docRequestRoles = []string{"ADMIN", "ARCHIVE_EXPERT"}

const docRequestSelect = `
	select r.id, r."universityId", r."studentUserId", r."categoryId", r."typeId",
	       r.title, r.note, r."dueDate", r.status, r."documentId",
	       r."qualityStatus", r."qualityScore", r."qualityNotes", r."expertNote",
	       r."reviewedByUserId", r."reviewedAt", r."createdAt", r."updatedAt",
	       s."studentCode",
	       trim(coalesce(u."firstName",'') || ' ' || coalesce(u."lastName",'')) as "studentName",
	       d."fileName", d."verificationStatus" as "documentStatus"
	  from document_requests r
	  join users u on u.id = r."studentUserId"
	  left join students s on s."userId" = r."studentUserId"
	  left join student_documents d on d.id = r."documentId"`

func (a *CommsAPI) docRequestsAdminList(c *gin.Context) {
	user := a.requireRoles(c, docRequestRoles)
	if user == nil {
		return
	}
	uni := a.uniID(c, user)
	var uniArg any
	if uni != nil {
		uniArg = *uni
	}
	items, err := a.queryMaps(c.Request.Context(), docRequestSelect+`
		 where ($1::bigint is null or r."universityId" = $1 or r."universityId" is null)
		 order by r."createdAt" desc, r.id desc limit 200`, uniArg)
	if err != nil {
		commsFail(c, http.StatusInternalServerError, "خواندن درخواست‌های مدرک انجام نشد.")
		return
	}
	// Category/type options for the create form.
	ctx := c.Request.Context()
	categories, _ := a.queryMaps(ctx, `select id, title, scope from document_categories order by id`)
	types, _ := a.queryMaps(ctx, `select id, "categoryId", code, title from document_types order by id`)
	commsOK(c, gin.H{"items": items, "categories": categories, "types": types})
}

func (a *CommsAPI) docRequestsCreate(c *gin.Context) {
	user := a.requireRoles(c, docRequestRoles)
	if user == nil {
		return
	}
	var in struct {
		StudentCode string  `json:"studentCode"`
		Title       string  `json:"title"`
		Note        string  `json:"note"`
		CategoryID  *int64  `json:"categoryId"`
		TypeID      *int64  `json:"typeId"`
		DueDate     *string `json:"dueDate"`
	}
	if !bindJSON(c, &in) {
		return
	}
	studentCode := strings.TrimSpace(in.StudentCode)
	title := strings.TrimSpace(in.Title)
	if studentCode == "" || title == "" {
		commsFail(c, http.StatusBadRequest, "کد دانشجویی و عنوان مدرک الزامی است.")
		return
	}
	if len([]rune(title)) > 200 {
		title = string([]rune(title)[:200])
	}
	note := strings.TrimSpace(in.Note)
	if len([]rune(note)) > 1000 {
		note = string([]rune(note)[:1000])
	}
	var due *time.Time
	if in.DueDate != nil && strings.TrimSpace(*in.DueDate) != "" {
		due = comms.ParseTime(*in.DueDate)
	}
	ctx := c.Request.Context()
	var studentUserID int64
	var studentUni, userUni *int64
	if err := a.Pool.QueryRow(ctx, `
		select s."userId", s."universityId", u."universityId"
		  from students s join users u on u.id = s."userId"
		 where s."studentCode" = $1 limit 1`, studentCode).
		Scan(&studentUserID, &studentUni, &userUni); err != nil {
		commsFail(c, http.StatusNotFound, "دانشجویی با این کد پیدا نشد.")
		return
	}
	uni := a.uniID(c, user)
	effectiveUni := studentUni
	if effectiveUni == nil {
		effectiveUni = userUni
	}
	if uni != nil && effectiveUni != nil && *effectiveUni != *uni {
		commsFail(c, http.StatusForbidden, "این دانشجو متعلق به دانشگاه دیگری است.")
		return
	}
	reqUni := uni
	if reqUni == nil {
		reqUni = effectiveUni
	}
	tx, err := a.Pool.Begin(ctx)
	if err != nil {
		commsFail(c, http.StatusInternalServerError, "ثبت درخواست مدرک انجام نشد.")
		return
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	var noteArg any
	if note != "" {
		noteArg = note
	}
	var id int64
	if err := tx.QueryRow(ctx, `
		insert into document_requests
		  ("universityId","studentUserId","requestedByUserId","categoryId","typeId",title,note,"dueDate",status)
		values ($1,$2,$3,$4,$5,$6,$7,$8,'PENDING') returning id`,
		reqUni, studentUserID, user.ID, in.CategoryID, in.TypeID, title, noteArg, due).Scan(&id); err != nil {
		commsFail(c, http.StatusInternalServerError, "ثبت درخواست مدرک انجام نشد.")
		return
	}
	payload, _ := json.Marshal(map[string]any{"requestId": id, "title": title})
	_, _ = tx.Exec(ctx, `
		insert into notifications ("userId","eventCode",payload,"universityId")
		values ($1,'DOCUMENT_REQUESTED',$2,$3)`, studentUserID, string(payload), reqUni)
	a.auditTx(ctx, tx, int64Ptr(user.ID), "DOCUMENT_REQUESTED", "document_requests", id, map[string]any{
		"studentCode": studentCode, "title": title, "categoryId": in.CategoryID,
		"typeId": in.TypeID, "dueDate": in.DueDate,
	})
	if err := tx.Commit(ctx); err != nil {
		commsFail(c, http.StatusInternalServerError, "ثبت درخواست مدرک انجام نشد.")
		return
	}
	commsOK(c, gin.H{"id": id})
}

func (a *CommsAPI) docRequestsCancel(c *gin.Context) {
	user := a.requireRoles(c, docRequestRoles)
	if user == nil {
		return
	}
	var in struct {
		ID int64 `json:"id"`
	}
	if !bindJSON(c, &in) {
		return
	}
	if in.ID <= 0 {
		commsFail(c, http.StatusBadRequest, "شناسه درخواست نامعتبر است.")
		return
	}
	// Scoped to the active university when one is selected (Next had no
	// scoping on cancel; scoping is the safer faithful-to-intent behavior).
	uni := a.uniID(c, user)
	var uniArg any
	if uni != nil {
		uniArg = *uni
	}
	tag, err := a.Pool.Exec(c.Request.Context(), `
		update document_requests set status='CANCELLED', "updatedAt"=now()
		 where id=$1 and status='PENDING'
		   and ($2::bigint is null or "universityId"=$2 or "universityId" is null)`,
		in.ID, uniArg)
	if err != nil {
		commsFail(c, http.StatusInternalServerError, "لغو درخواست انجام نشد.")
		return
	}
	if tag.RowsAffected() == 0 {
		var exists int
		_ = a.Pool.QueryRow(c.Request.Context(), `select count(*) from document_requests where id=$1`, in.ID).Scan(&exists)
		if exists == 0 {
			commsFail(c, http.StatusNotFound, "درخواست یافت نشد.")
		} else {
			commsFail(c, http.StatusConflict, "فقط درخواست در انتظار بارگذاری قابل لغو است.")
		}
		return
	}
	commsOK(c, nil)
}

// docRequestsVerify approves/rejects the uploaded document and syncs the
// request row (Next archive verify route semantics).
func (a *CommsAPI) docRequestsVerify(c *gin.Context) {
	user := a.requireRoles(c, docRequestRoles)
	if user == nil {
		return
	}
	var in struct {
		DocumentID int64  `json:"documentId"`
		Decision   string `json:"decision"` // APPROVED | REJECTED (VERIFIED also accepted)
		Reason     string `json:"reason"`
	}
	if !bindJSON(c, &in) {
		return
	}
	decision := strings.ToUpper(strings.TrimSpace(in.Decision))
	if decision == "VERIFIED" || decision == "APPROVE" {
		decision = "APPROVED"
	}
	if decision == "REJECT" {
		decision = "REJECTED"
	}
	if in.DocumentID <= 0 || (decision != "APPROVED" && decision != "REJECTED") {
		commsFail(c, http.StatusBadRequest, "ورودی بررسی نامعتبر است.")
		return
	}
	ctx := c.Request.Context()
	tx, err := a.Pool.Begin(ctx)
	if err != nil {
		commsFail(c, http.StatusInternalServerError, "ثبت بررسی انجام نشد.")
		return
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	docStatus := "VERIFIED"
	if decision == "REJECTED" {
		docStatus = "REJECTED"
	}
	var reasonArg any
	if strings.TrimSpace(in.Reason) != "" {
		reasonArg = strings.TrimSpace(in.Reason)
	}
	tag, err := tx.Exec(ctx, `
		update student_documents
		   set "verificationStatus"=$2, "verifiedBy"=$3, "rejectionReason"=$4
		 where id=$1`, in.DocumentID, docStatus, user.ID, reasonArg)
	if err != nil || tag.RowsAffected() == 0 {
		commsFail(c, http.StatusNotFound, "سند یافت نشد.")
		return
	}
	if _, err := tx.Exec(ctx, `
		update document_requests
		   set status=$2, "expertNote"=$3, "reviewedByUserId"=$4, "reviewedAt"=now(), "updatedAt"=now()
		 where "documentId"=$1`, in.DocumentID, decision, reasonArg, user.ID); err != nil {
		commsFail(c, http.StatusInternalServerError, "ثبت بررسی انجام نشد.")
		return
	}
	a.auditTx(ctx, tx, int64Ptr(user.ID), "DOCUMENT_REQUEST_"+decision, "document_requests", in.DocumentID,
		map[string]any{"documentId": in.DocumentID, "decision": decision})
	if err := tx.Commit(ctx); err != nil {
		commsFail(c, http.StatusInternalServerError, "ثبت بررسی انجام نشد.")
		return
	}
	commsOK(c, nil)
}

func (a *CommsAPI) docRequestsStudentList(c *gin.Context) {
	user := a.requireRoles(c, []string{"STUDENT"})
	if user == nil {
		return
	}
	items, err := a.queryMaps(c.Request.Context(), docRequestSelect+`
		 where r."studentUserId"=$1 order by r."createdAt" desc, r.id desc`, user.ID)
	if err != nil {
		commsFail(c, http.StatusInternalServerError, "خواندن درخواست‌های مدرک انجام نشد.")
		return
	}
	commsOK(c, gin.H{"items": items})
}

// sessionUser resolves any logged-in user (Next upload route: any session).
func (a *CommsAPI) sessionUser(c *gin.Context) *session.User {
	token := session.ReadToken(parseCookies(c.Request))
	if token == "" {
		return nil
	}
	user, _ := a.Store.Get(c.Request.Context(), token, false)
	return user
}

func (a *CommsAPI) docRequestsUpload(c *gin.Context) {
	user := a.sessionUser(c)
	if user == nil {
		commsFail(c, http.StatusUnauthorized, "ابتدا وارد شوید.")
		return
	}
	if err := c.Request.ParseMultipartForm(11 << 20); err != nil {
		commsFail(c, http.StatusBadRequest, "فرم بارگذاری نامعتبر است.")
		return
	}
	requestID := int64(atoiDefault(c.PostForm("requestId"), 0))
	if requestID <= 0 {
		commsFail(c, http.StatusBadRequest, "شناسه درخواست نامعتبر است.")
		return
	}
	file, header, err := c.Request.FormFile("file")
	if err != nil {
		commsFail(c, http.StatusBadRequest, "فایل انتخاب نشده است.")
		return
	}
	defer file.Close()
	buf, err := io.ReadAll(io.LimitReader(file, 10<<20+1))
	if err != nil {
		commsFail(c, http.StatusBadRequest, "خواندن فایل انجام نشد.")
		return
	}
	if len(buf) > 10<<20 {
		commsFail(c, http.StatusRequestEntityTooLarge, "حجم بیش از ۱۰MB")
		return
	}
	ctx := c.Request.Context()
	var status string
	var categoryID, typeID *int64
	var title string
	if err := a.Pool.QueryRow(ctx, `
		select status, "categoryId", "typeId", title from document_requests
		 where id=$1 and "studentUserId"=$2`, requestID, user.ID).
		Scan(&status, &categoryID, &typeID, &title); err != nil {
		commsFail(c, http.StatusNotFound, "درخواست یافت نشد.")
		return
	}
	if status != "PENDING" && status != "REJECTED" {
		commsFail(c, http.StatusConflict, "برای این درخواست قبلاً مدرک بارگذاری شده و در حال بررسی است.")
		return
	}
	claimed := header.Header.Get("Content-Type")
	check := safeinput.CheckUpload(header.Filename, claimed, buf)
	if !check.OK {
		st := check.Status
		if st == 0 {
			st = http.StatusBadRequest
		}
		commsFail(c, st, check.Error)
		return
	}
	var client *comms.ClientQuality
	if raw := strings.TrimSpace(c.PostForm("clientQuality")); raw != "" {
		var cq comms.ClientQuality
		if json.Unmarshal([]byte(raw), &cq) == nil {
			client = &cq
		}
	}
	quality := comms.AnalyzeDocumentQuality(buf, check.Mime, client)
	if quality.Status == "FAIL" {
		c.JSON(http.StatusUnprocessableEntity, gin.H{
			"ok": false, "error": "کیفیت فایل برای بایگانی مناسب نیست؛ لطفاً دوباره بارگذاری کنید.",
			"quality": quality,
		})
		return
	}
	if a.Archive == nil {
		commsFail(c, http.StatusServiceUnavailable, "فضای ذخیره‌سازی اسناد آماده نیست؛ با مدیر سامانه تماس بگیرید.")
		return
	}
	// Category: request's, else the shared default (Next ensureDefaultCategory).
	catID := categoryID
	if catID == nil {
		var id int64
		err := a.Pool.QueryRow(ctx, `
			select id from document_categories where title='مدارک درخواستی آموزش' order by id limit 1`).Scan(&id)
		if err != nil {
			err = a.Pool.QueryRow(ctx, `
				insert into document_categories (title, scope) values ('مدارک درخواستی آموزش','STUDENT')
				returning id`).Scan(&id)
		}
		if err != nil {
			commsFail(c, http.StatusInternalServerError, "بارگذاری سند انجام نشد؛ دوباره تلاش کنید.")
			return
		}
		catID = &id
	}
	keyType := int64(0)
	if typeID != nil {
		keyType = *typeID
	} else if catID != nil {
		keyType = *catID
	}
	key := fmt.Sprintf("archive/%d/%d-%d-%s.%s", user.ID, keyType, time.Now().UnixMilli(), randomHex(8), check.Ext)
	if err := a.Archive.Put(ctx, key, check.Mime, buf); err != nil {
		commsFail(c, http.StatusInternalServerError, "بارگذاری سند در فضای ذخیره‌سازی انجام نشد؛ دوباره تلاش کنید.")
		return
	}
	sum := sha256.Sum256(buf)
	fileName := header.Filename
	if len([]rune(fileName)) > 255 {
		fileName = string([]rune(fileName)[:255])
	}
	notes := strings.Join(quality.Issues, "؛ ")
	var notesArg any
	if notes != "" {
		notesArg = notes
	}
	tx, err := a.Pool.Begin(ctx)
	if err != nil {
		commsFail(c, http.StatusInternalServerError, "بارگذاری سند انجام نشد؛ دوباره تلاش کنید.")
		return
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	var docID int64
	if err := tx.QueryRow(ctx, `
		insert into student_documents
		  ("personUserId","categoryId","typeId","fileName","fileUrl","mimeType","contentHash",
		   "verificationStatus","qualityStatus","qualityScore","qualityNotes","requestId")
		values ($1,$2,$3,$4,$5,$6,$7,'PENDING',$8,$9,$10,$11) returning id`,
		user.ID, catID, typeID, fileName, key, check.Mime, hex.EncodeToString(sum[:]),
		quality.Status, quality.Score, notesArg, requestID).Scan(&docID); err != nil {
		commsFail(c, http.StatusInternalServerError, "بارگذاری سند انجام نشد؛ دوباره تلاش کنید.")
		return
	}
	if _, err := tx.Exec(ctx, `
		update document_requests
		   set status='UPLOADED', "documentId"=$2, "qualityStatus"=$3, "qualityScore"=$4,
		       "qualityNotes"=$5, "expertNote"=null, "updatedAt"=now()
		 where id=$1`, requestID, docID, quality.Status, quality.Score, notesArg); err != nil {
		commsFail(c, http.StatusInternalServerError, "بارگذاری سند انجام نشد؛ دوباره تلاش کنید.")
		return
	}
	a.auditTx(ctx, tx, int64Ptr(user.ID), "DOCUMENT_REQUEST_UPLOADED", "document_requests", requestID,
		map[string]any{"requestId": requestID, "documentId": docID, "qualityStatus": quality.Status, "qualityScore": quality.Score})
	if err := tx.Commit(ctx); err != nil {
		commsFail(c, http.StatusInternalServerError, "بارگذاری سند انجام نشد؛ دوباره تلاش کنید.")
		return
	}
	commsOK(c, gin.H{"documentId": docID, "quality": quality})
}

// ── Request policies (0169) + target assignment (0174) ─────────────────────

var policyReadRoles = []string{"ADMIN", "EDU_EXPERT", "FINANCE_EXPERT", "FINANCE"}

func (a *CommsAPI) requestPoliciesList(c *gin.Context) {
	user := a.requireRoles(c, policyReadRoles)
	if user == nil {
		return
	}
	uni := a.uniOrFail(c, user, "دانشگاه فعال نامشخص است.")
	if uni == nil {
		return
	}
	ctx := c.Request.Context()
	policies, err := a.queryMaps(ctx, `
		select p.id, p."universityId", p."processId", pr.code as "processCode", pr.title as "processTitle",
		       p."windowStartAt", p."windowEndAt", p."maxCountPerTerm", p."maxUnits",
		       p."firstTermFee", p."maxSemesters", p."smsMaxLength",
		       (p."preventDuplicateOpen"=1) as "preventDuplicateOpen",
		       p."prereqProcessCode", (p."isActive"=1) as "isActive"
		  from request_policies p
		  join process_definitions pr on pr.id = p."processId"
		 where p."universityId"=$1 order by pr.id`, *uni)
	if err != nil {
		commsFail(c, http.StatusInternalServerError, "خواندن سیاست‌های درخواست انجام نشد.")
		return
	}
	processes, _ := a.queryMaps(ctx, `
		select id, code, title, "universityId" from process_definitions
		 where "isActive"=1 and ("universityId"=$1 or "universityId" is null)
		 order by id`, *uni)
	commsOK(c, gin.H{"policies": policies, "processes": processes})
}

func (a *CommsAPI) requestPoliciesSave(c *gin.Context) {
	user := a.requireRoles(c, []string{"ADMIN"})
	if user == nil {
		return
	}
	uni := a.uniOrFail(c, user, "دانشگاه فعال نامشخص است.")
	if uni == nil {
		return
	}
	var in struct {
		ProcessID int64 `json:"processId"`
		comms.RequestPolicyInput
	}
	if !bindJSON(c, &in) {
		return
	}
	if in.ProcessID <= 0 {
		commsFail(c, http.StatusBadRequest, "فرآیند نامعتبر است.")
		return
	}
	v, errs := comms.ValidateRequestPolicy(in.RequestPolicyInput)
	if len(errs) > 0 {
		commsFail(c, http.StatusBadRequest, strings.Join(errs, " "))
		return
	}
	ctx := c.Request.Context()
	var procCode string
	if err := a.Pool.QueryRow(ctx, `
		select code from process_definitions
		 where id=$1 and ("universityId"=$2 or "universityId" is null)`,
		in.ProcessID, *uni).Scan(&procCode); err != nil {
		commsFail(c, http.StatusNotFound, "فرآیند یافت نشد یا خارج از دامنهٔ دانشگاه شماست.")
		return
	}
	if v.PrereqProcessCode != nil && *v.PrereqProcessCode == procCode {
		commsFail(c, http.StatusBadRequest, "فرآیند نمی‌تواند پیش‌نیاز خودش باشد.")
		return
	}
	tx, err := a.Pool.Begin(ctx)
	if err != nil {
		commsFail(c, http.StatusInternalServerError, "ذخیرهٔ سیاست انجام نشد.")
		return
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	var existingID int64
	isNew := tx.QueryRow(ctx, `
		select id from request_policies where "universityId"=$1 and "processId"=$2`,
		*uni, in.ProcessID).Scan(&existingID) != nil
	var id int64
	if err := tx.QueryRow(ctx, `
		insert into request_policies
		  ("universityId","processId","windowStartAt","windowEndAt","maxCountPerTerm","maxUnits",
		   "firstTermFee","maxSemesters","smsMaxLength","preventDuplicateOpen","prereqProcessCode","isActive")
		values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
		on conflict ("universityId","processId") do update set
		  "windowStartAt"=excluded."windowStartAt", "windowEndAt"=excluded."windowEndAt",
		  "maxCountPerTerm"=excluded."maxCountPerTerm", "maxUnits"=excluded."maxUnits",
		  "firstTermFee"=excluded."firstTermFee", "maxSemesters"=excluded."maxSemesters",
		  "smsMaxLength"=excluded."smsMaxLength",
		  "preventDuplicateOpen"=excluded."preventDuplicateOpen",
		  "prereqProcessCode"=excluded."prereqProcessCode", "isActive"=excluded."isActive",
		  "updatedAt"=now()
		returning id`,
		*uni, in.ProcessID, v.WindowStartAt, v.WindowEndAt, v.MaxCountPerTerm, v.MaxUnits,
		v.FirstTermFee, v.MaxSemesters, v.SmsMaxLength, v.PreventDuplicateOpen,
		v.PrereqProcessCode, v.IsActive).Scan(&id); err != nil {
		commsFail(c, http.StatusInternalServerError, "ذخیرهٔ سیاست انجام نشد.")
		return
	}
	action := "REQUEST_POLICY_UPDATE"
	if isNew {
		action = "REQUEST_POLICY_CREATE"
	}
	a.auditTx(ctx, tx, int64Ptr(user.ID), action, "request_policy", id, map[string]any{
		"universityId": *uni, "processId": in.ProcessID, "processCode": procCode,
		"maxCountPerTerm": v.MaxCountPerTerm, "maxUnits": v.MaxUnits,
		"firstTermFee": v.FirstTermFee, "maxSemesters": v.MaxSemesters,
		"smsMaxLength": v.SmsMaxLength, "preventDuplicateOpen": v.PreventDuplicateOpen,
		"prereqProcessCode": v.PrereqProcessCode, "isActive": v.IsActive,
	})
	if err := tx.Commit(ctx); err != nil {
		commsFail(c, http.StatusInternalServerError, "ذخیرهٔ سیاست انجام نشد.")
		return
	}
	commsOK(c, gin.H{"id": id})
}

func (a *CommsAPI) requestTargetAssign(c *gin.Context) {
	user := a.requireRoles(c, []string{"ADMIN", "EDU_EXPERT"})
	if user == nil {
		return
	}
	var in struct {
		RequestID            int64   `json:"requestId"`
		TargetMajorID        *int64  `json:"targetMajorId"`
		TargetDegreeLevel    *string `json:"targetDegreeLevel"`
		TargetField          *string `json:"targetField"`
		TargetGroup          *string `json:"targetGroup"`
		TargetAcademicStatus *string `json:"targetAcademicStatus"`
	}
	if !bindJSON(c, &in) {
		return
	}
	if in.RequestID <= 0 {
		commsFail(c, http.StatusBadRequest, "شناسه درخواست نامعتبر است.")
		return
	}
	ctx := c.Request.Context()
	// Request must belong to the actor's university (via the student).
	uni := a.uniID(c, user)
	var reqUni *int64
	if err := a.Pool.QueryRow(ctx, `
		select coalesce(s."universityId", u."universityId")
		  from student_requests r
		  join students s on s.id = r."studentId"
		  join users u on u.id = s."userId"
		 where r.id=$1`, in.RequestID).Scan(&reqUni); err != nil {
		commsFail(c, http.StatusNotFound, "درخواست یافت نشد.")
		return
	}
	if uni != nil && reqUni != nil && *reqUni != *uni {
		commsFail(c, http.StatusForbidden, "درخواست متعلق به دانشگاه شما نیست.")
		return
	}
	trim := func(p *string, max int) any {
		if p == nil {
			return nil
		}
		s := strings.TrimSpace(*p)
		if s == "" {
			return nil
		}
		if len([]rune(s)) > max {
			s = string([]rune(s)[:max])
		}
		return s
	}
	if _, err := a.Pool.Exec(ctx, `
		update student_requests
		   set "targetMajorId"=$2, "targetDegreeLevel"=$3, "targetField"=$4,
		       "targetGroup"=$5, "targetAcademicStatus"=$6, "updatedAt"=now()
		 where id=$1`,
		in.RequestID, in.TargetMajorID, trim(in.TargetDegreeLevel, 50),
		trim(in.TargetField, 100), trim(in.TargetGroup, 100), trim(in.TargetAcademicStatus, 50)); err != nil {
		commsFail(c, http.StatusInternalServerError, "تخصیص هدف انجام نشد.")
		return
	}
	commsOK(c, gin.H{"message": "هدف درخواست با موفقیت تخصیص یافت."})
}

// ── Notifications + preferences (0184) ──────────────────────────────────────

func (a *CommsAPI) notificationsList(c *gin.Context) {
	user := a.sessionUser(c)
	if user == nil {
		commsFail(c, http.StatusUnauthorized, "برای مشاهده اعلان‌ها باید وارد سامانه شوید.")
		return
	}
	ctx := c.Request.Context()
	rows, err := a.Pool.Query(ctx, `
		select id, "eventCode", payload, ("isRead"=1) as "isRead", "createdAt"
		  from notifications where "userId"=$1 order by id desc limit 30`, user.ID)
	if err != nil {
		commsFail(c, http.StatusInternalServerError, "خواندن اعلان‌ها انجام نشد.")
		return
	}
	defer rows.Close()
	items := []map[string]any{}
	for rows.Next() {
		var id int64
		var eventCode, payload string
		var isRead bool
		var createdAt time.Time
		if rows.Scan(&id, &eventCode, &payload, &isRead, &createdAt) != nil {
			continue
		}
		text := ""
		var parsed map[string]any
		if json.Unmarshal([]byte(payload), &parsed) == nil {
			if t, ok := parsed["text"].(string); ok {
				text = t
			} else if t, ok := parsed["title"].(string); ok {
				text = t
			}
		}
		items = append(items, map[string]any{
			"id": id, "eventCode": eventCode, "text": text,
			"isRead": isRead, "createdAt": createdAt,
		})
	}
	rows.Close()
	// Exact unread total over all of the user's notifications (upstream
	// api/notifications: separate count(*) where isRead=0) — the bell must
	// not cap at the 30 rows listed above.
	var unread int
	if err := a.Pool.QueryRow(ctx, `
		select count(*)::int from notifications where "userId"=$1 and "isRead"=0`,
		user.ID).Scan(&unread); err != nil {
		commsFail(c, http.StatusInternalServerError, "خواندن اعلان‌ها انجام نشد.")
		return
	}
	commsOK(c, gin.H{
		"items": items, "unreadCount": unread,
		"examEvents": comms.ExamEventsEnabled(ctx, a.Pool, user.ID),
	})
}

func (a *CommsAPI) notificationsAction(c *gin.Context) {
	user := a.sessionUser(c)
	if user == nil {
		commsFail(c, http.StatusUnauthorized, "برای تغییر اعلان‌ها باید وارد سامانه شوید.")
		return
	}
	var in struct {
		Action     string `json:"action"`
		ID         int64  `json:"id"`
		ExamEvents *bool  `json:"examEvents"`
	}
	if !bindJSON(c, &in) {
		return
	}
	ctx := c.Request.Context()
	switch in.Action {
	case "read-all":
		_, _ = a.Pool.Exec(ctx, `update notifications set "isRead"=1 where "userId"=$1 and "isRead"=0`, user.ID)
	case "read":
		if in.ID <= 0 {
			commsFail(c, http.StatusBadRequest, "شناسه اعلان نامعتبر است.")
			return
		}
		_, _ = a.Pool.Exec(ctx, `update notifications set "isRead"=1 where id=$1 and "userId"=$2`, in.ID, user.ID)
	case "pref":
		if in.ExamEvents == nil {
			commsFail(c, http.StatusBadRequest, "مقدار ترجیح نامعتبر است.")
			return
		}
		val := 0
		if *in.ExamEvents {
			val = 1
		}
		if _, err := a.Pool.Exec(ctx, `
			insert into user_notification_prefs ("userId","examEvents") values ($1,$2)
			on conflict ("userId") do update set "examEvents"=excluded."examEvents", "updatedAt"=now()`,
			user.ID, val); err != nil {
			commsFail(c, http.StatusInternalServerError, "ذخیرهٔ ترجیح انجام نشد.")
			return
		}
		commsOK(c, gin.H{"examEvents": *in.ExamEvents})
		return
	default:
		commsFail(c, http.StatusBadRequest, "عملیات نامعتبر است.")
		return
	}
	commsOK(c, nil)
}
