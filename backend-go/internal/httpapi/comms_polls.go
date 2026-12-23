// ═══ Wave D polls (0176) — admin CRUD + student/professor voting ═══
package httpapi

import (
	"context"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"backend-go/internal/comms"
	"backend-go/internal/session"
)

type pollRow struct {
	ID          int64
	Kind        string
	Title       string
	Description string
	Audience    string
	Status      string
	MaxChoices  int
	ShowResults string
	StartsAt    *time.Time
	EndsAt      *time.Time
}

// hydratePolls builds PollDto-shaped maps (viewer==nil => admin, full results).
func (a *CommsAPI) hydratePolls(ctx context.Context, rows []pollRow, viewer *session.User) []map[string]any {
	now := time.Now()
	out := []map[string]any{}
	for _, p := range rows {
		opts, _ := a.queryMaps(ctx, `
			select o.id, o.title,
			       (select count(*) from poll_votes v where v."optionId" = o.id)::int as votes
			  from poll_options o where o."pollId" = $1
			 order by o."sortOrder", o.id`, p.ID)
		total := 0
		for _, o := range opts {
			if n, ok := o["votes"].(int32); ok {
				total += int(n)
			}
		}
		resultsVisible := viewer == nil || comms.CanViewPollResults(p.Status, p.ShowResults, p.EndsAt, now)
		options := []map[string]any{}
		var optionIDs []int64
		for _, o := range opts {
			id, _ := o["id"].(int64)
			if id == 0 {
				if n, ok := o["id"].(int32); ok {
					id = int64(n)
				}
			}
			optionIDs = append(optionIDs, id)
			votes := 0
			if resultsVisible {
				if n, ok := o["votes"].(int32); ok {
					votes = int(n)
				}
			}
			options = append(options, map[string]any{
				"id": id, "title": o["title"], "votes": votes,
				"percent": comms.VotePercent(votes, total),
			})
		}
		myVotes := []int64{}
		if viewer != nil {
			vrows, _ := a.queryMaps(ctx, `
				select "optionId" from poll_votes where "pollId" = $1 and "userId" = $2`, p.ID, viewer.ID)
			for _, r := range vrows {
				switch n := r["optionId"].(type) {
				case int64:
					myVotes = append(myVotes, n)
				case int32:
					myVotes = append(myVotes, int64(n))
				}
			}
		}
		canVote := false
		var voteDenial any
		if viewer != nil {
			if len(optionIDs) == 0 {
				voteDenial = "گزینه‌ای برای این رأی‌گیری ثبت نشده است."
			} else if msg := comms.EvaluateVote(p.Status, p.Audience, p.MaxChoices, p.StartsAt, p.EndsAt,
				viewer.Roles, now, optionIDs[:1], optionIDs, len(myVotes)); msg != "" {
				voteDenial = msg
			} else {
				canVote = true
			}
		}
		totalVotes := 0
		if resultsVisible {
			totalVotes = total
		}
		out = append(out, map[string]any{
			"id": p.ID, "kind": p.Kind, "title": p.Title, "description": p.Description,
			"audience": p.Audience, "status": p.Status,
			"phase":      comms.PollPhase(p.Status, p.StartsAt, p.EndsAt, now),
			"maxChoices": p.MaxChoices, "showResults": p.ShowResults,
			"startsAt": p.StartsAt, "endsAt": p.EndsAt,
			"options": options, "totalVotes": totalVotes, "resultsVisible": resultsVisible,
			"myVoteOptionIds": myVotes, "canVote": canVote, "voteDenial": voteDenial,
			"editableOptions": total == 0, "editableWindow": p.Status == "DRAFT",
			"deletable": p.Status == "DRAFT" && total == 0,
		})
	}
	return out
}

func (a *CommsAPI) loadPolls(ctx context.Context, uni int64, viewerOnly bool, roles []string) []pollRow {
	q := `
		select id, coalesce(kind,'POLL'), coalesce(title,''), coalesce(description,''),
		       coalesce(audience,'STUDENT'), coalesce(status,'DRAFT'), coalesce("maxChoices",1),
		       coalesce("showResults",'AFTER_CLOSE'), "startsAt", "endsAt"
		  from polls where "universityId" = $1`
	if viewerOnly {
		q += ` and status <> 'DRAFT'`
	}
	q += ` order by "startsAt" desc, id desc`
	rows, err := a.Pool.Query(ctx, q, uni)
	if err != nil {
		return nil
	}
	defer rows.Close()
	var out []pollRow
	for rows.Next() {
		var p pollRow
		if rows.Scan(&p.ID, &p.Kind, &p.Title, &p.Description, &p.Audience, &p.Status,
			&p.MaxChoices, &p.ShowResults, &p.StartsAt, &p.EndsAt) != nil {
			continue
		}
		if viewerOnly && !comms.PollAudienceEligible(p.Audience, roles) {
			continue
		}
		out = append(out, p)
	}
	return out
}

func (a *CommsAPI) pollsAdminList(c *gin.Context) {
	user := a.requireRoles(c, []string{"ADMIN"})
	if user == nil {
		return
	}
	uni := a.uniOrFail(c, user, "")
	if uni == nil {
		return
	}
	ctx := c.Request.Context()
	commsOK(c, gin.H{"items": a.hydratePolls(ctx, a.loadPolls(ctx, *uni, false, nil), nil)})
}

func (a *CommsAPI) pollsViewerList(c *gin.Context) {
	user := a.requireRoles(c, []string{"STUDENT", "PROFESSOR"})
	if user == nil {
		return
	}
	if user.UniversityID == nil {
		commsOK(c, gin.H{"items": []any{}})
		return
	}
	ctx := c.Request.Context()
	commsOK(c, gin.H{"items": a.hydratePolls(ctx, a.loadPolls(ctx, *user.UniversityID, true, user.Roles), user)})
}

func (a *CommsAPI) pollsSave(c *gin.Context) {
	user := a.requireRoles(c, []string{"ADMIN"})
	if user == nil {
		return
	}
	uni := a.uniOrFail(c, user, "")
	if uni == nil {
		return
	}
	var in struct {
		ID *int64 `json:"id"`
		comms.PollInput
	}
	if !bindJSON(c, &in) {
		return
	}
	v, errs := comms.ValidatePoll(in.PollInput)
	if len(errs) > 0 {
		commsFail(c, http.StatusBadRequest, strings.Join(errs, " "))
		return
	}
	if in.ID != nil && *in.ID <= 0 {
		commsFail(c, http.StatusBadRequest, "شناسهٔ رأی‌گیری نامعتبر است.")
		return
	}
	if in.ID == nil && v.Status == "CLOSED" {
		commsFail(c, http.StatusBadRequest, "رأی‌گیری جدید نمی‌تواند بسته باشد؛ ابتدا منتشر و سپس ببندید.")
		return
	}
	ctx := c.Request.Context()
	tx, err := a.Pool.Begin(ctx)
	if err != nil {
		commsFail(c, http.StatusInternalServerError, "ذخیرهٔ رأی‌گیری انجام نشد.")
		return
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	var id int64
	if in.ID != nil {
		var status string
		var starts, ends time.Time
		if err := tx.QueryRow(ctx, `
			select coalesce(status,'DRAFT'), "startsAt", "endsAt" from polls
			 where id=$1 and "universityId"=$2`, *in.ID, *uni).Scan(&status, &starts, &ends); err != nil {
			commsFail(c, http.StatusNotFound, "رأی‌گیری یافت نشد یا متعلق به دانشگاه شما نیست.")
			return
		}
		var votes int
		_ = tx.QueryRow(ctx, `select count(*) from poll_votes where "pollId"=$1`, *in.ID).Scan(&votes)
		if votes > 0 {
			commsFail(c, http.StatusConflict, "پس از ثبتِ اولین رأی، گزینه‌ها قفل می‌شوند و قابل ویرایش نیستند.")
			return
		}
		if (!starts.Equal(v.StartsAt) || !ends.Equal(v.EndsAt)) && status != "DRAFT" {
			commsFail(c, http.StatusConflict, "بازهٔ زمانیِ رأی‌گیریِ منتشرشده فقط در پیش‌نویس قابل ویرایش است.")
			return
		}
		// Next edit does not change status (status moves via polls/status).
		if _, err := tx.Exec(ctx, `
			update polls set kind=$3, title=$4, description=$5, audience=$6, "maxChoices"=$7,
			       "showResults"=$8, "startsAt"=$9, "endsAt"=$10, "updatedAt"=now()
			 where id=$1 and "universityId"=$2`,
			*in.ID, *uni, v.Kind, v.Title, v.Description, v.Audience, v.MaxChoices, v.ShowResults, v.StartsAt, v.EndsAt); err != nil {
			commsFail(c, http.StatusInternalServerError, "ذخیرهٔ رأی‌گیری انجام نشد.")
			return
		}
		if _, err := tx.Exec(ctx, `delete from poll_options where "pollId"=$1`, *in.ID); err != nil {
			commsFail(c, http.StatusInternalServerError, "ذخیرهٔ رأی‌گیری انجام نشد.")
			return
		}
		id = *in.ID
	} else {
		if err := tx.QueryRow(ctx, `
			insert into polls ("universityId",kind,title,description,audience,status,"maxChoices","showResults","startsAt","endsAt","createdBy")
			values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning id`,
			*uni, v.Kind, v.Title, v.Description, v.Audience, v.Status, v.MaxChoices, v.ShowResults, v.StartsAt, v.EndsAt, user.ID).Scan(&id); err != nil {
			commsFail(c, http.StatusInternalServerError, "ذخیرهٔ رأی‌گیری انجام نشد.")
			return
		}
	}
	for i, title := range v.Options {
		if _, err := tx.Exec(ctx, `
			insert into poll_options ("pollId","universityId",title,"sortOrder") values ($1,$2,$3,$4)`,
			id, *uni, title, i); err != nil {
			commsFail(c, http.StatusInternalServerError, "ذخیرهٔ رأی‌گیری انجام نشد.")
			return
		}
	}
	action := "POLL_CREATE"
	if in.ID != nil {
		action = "POLL_UPDATE"
	}
	a.auditTx(ctx, tx, int64Ptr(user.ID), action, "poll", id, map[string]any{
		"universityId": *uni, "kind": v.Kind, "audience": v.Audience, "showResults": v.ShowResults,
		"startsAt": v.StartsAt.UTC().Format(time.RFC3339), "endsAt": v.EndsAt.UTC().Format(time.RFC3339),
		"optionCount": len(v.Options), "maxChoices": v.MaxChoices,
	})
	if err := tx.Commit(ctx); err != nil {
		commsFail(c, http.StatusInternalServerError, "ذخیرهٔ رأی‌گیری انجام نشد.")
		return
	}
	commsOK(c, gin.H{"id": id})
}

func (a *CommsAPI) pollsSetStatus(c *gin.Context) {
	user := a.requireRoles(c, []string{"ADMIN"})
	if user == nil {
		return
	}
	uni := a.uniOrFail(c, user, "")
	if uni == nil {
		return
	}
	var in struct {
		ID     int64  `json:"id"`
		Status string `json:"status"`
	}
	if !bindJSON(c, &in) {
		return
	}
	if in.ID <= 0 {
		commsFail(c, http.StatusBadRequest, "شناسهٔ رأی‌گیری نامعتبر است.")
		return
	}
	to := strings.ToUpper(strings.TrimSpace(in.Status))
	if to != "OPEN" && to != "CLOSED" {
		commsFail(c, http.StatusBadRequest, "وضعیت مقصد نامعتبر است.")
		return
	}
	ctx := c.Request.Context()
	tx, err := a.Pool.Begin(ctx)
	if err != nil {
		commsFail(c, http.StatusInternalServerError, "تغییر وضعیت انجام نشد.")
		return
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	var current string
	var ends time.Time
	if err := tx.QueryRow(ctx, `
		select coalesce(status,'DRAFT'), "endsAt" from polls where id=$1 and "universityId"=$2`,
		in.ID, *uni).Scan(&current, &ends); err != nil {
		commsFail(c, http.StatusNotFound, "رأی‌گیری یافت نشد یا متعلق به دانشگاه شما نیست.")
		return
	}
	if !comms.CanTransitionPoll(current, to) {
		commsFail(c, http.StatusConflict, "این تغییر وضعیت مجاز نیست.")
		return
	}
	if to == "OPEN" {
		var optCount int
		_ = tx.QueryRow(ctx, `select count(*) from poll_options where "pollId"=$1`, in.ID).Scan(&optCount)
		if optCount < 2 {
			commsFail(c, http.StatusConflict, "برای انتشار دست‌کم دو گزینه لازم است.")
			return
		}
		if ends.Before(time.Now()) {
			commsFail(c, http.StatusConflict, "مهلت این رأی‌گیری گذشته است؛ ابتدا پنجرهٔ زمانی را ویرایش کنید.")
			return
		}
	}
	if _, err := tx.Exec(ctx, `update polls set status=$3, "updatedAt"=now() where id=$1 and "universityId"=$2`,
		in.ID, *uni, to); err != nil {
		commsFail(c, http.StatusInternalServerError, "تغییر وضعیت انجام نشد.")
		return
	}
	action := "POLL_CLOSE"
	if to == "OPEN" {
		action = "POLL_OPEN"
	}
	a.auditTx(ctx, tx, int64Ptr(user.ID), action, "poll", in.ID, map[string]any{"universityId": *uni, "status": to})
	if err := tx.Commit(ctx); err != nil {
		commsFail(c, http.StatusInternalServerError, "تغییر وضعیت انجام نشد.")
		return
	}
	commsOK(c, gin.H{"id": in.ID, "status": to})
}

func (a *CommsAPI) pollsDelete(c *gin.Context) {
	user := a.requireRoles(c, []string{"ADMIN"})
	if user == nil {
		return
	}
	uni := a.uniOrFail(c, user, "")
	if uni == nil {
		return
	}
	var in struct {
		ID int64 `json:"id"`
	}
	if !bindJSON(c, &in) {
		return
	}
	if in.ID <= 0 {
		commsFail(c, http.StatusBadRequest, "شناسهٔ رأی‌گیری نامعتبر است.")
		return
	}
	ctx := c.Request.Context()
	var status string
	var votes int
	if err := a.Pool.QueryRow(ctx, `
		select coalesce(p.status,'DRAFT'), (select count(*) from poll_votes v where v."pollId"=p.id)
		  from polls p where p.id=$1 and p."universityId"=$2`, in.ID, *uni).Scan(&status, &votes); err != nil {
		commsFail(c, http.StatusNotFound, "رأی‌گیری یافت نشد یا متعلق به دانشگاه شما نیست.")
		return
	}
	if status != "DRAFT" || votes > 0 {
		commsFail(c, http.StatusConflict, "فقط پیش‌نویسِ بدون رأی قابل حذف است؛ رأی‌گیریِ باز یا بسته را ببندید.")
		return
	}
	tx, err := a.Pool.Begin(ctx)
	if err != nil {
		commsFail(c, http.StatusInternalServerError, "حذف رأی‌گیری انجام نشد.")
		return
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	if _, err := tx.Exec(ctx, `delete from polls where id=$1 and "universityId"=$2`, in.ID, *uni); err != nil {
		commsFail(c, http.StatusInternalServerError, "حذف رأی‌گیری انجام نشد.")
		return
	}
	a.auditTx(ctx, tx, int64Ptr(user.ID), "POLL_DELETE", "poll", in.ID, map[string]any{"universityId": *uni})
	if err := tx.Commit(ctx); err != nil {
		commsFail(c, http.StatusInternalServerError, "حذف رأی‌گیری انجام نشد.")
		return
	}
	commsOK(c, nil)
}

func (a *CommsAPI) pollsResults(c *gin.Context) {
	user := a.requireRoles(c, []string{"ADMIN"})
	if user == nil {
		return
	}
	uni := a.uniOrFail(c, user, "")
	if uni == nil {
		return
	}
	var in struct {
		ID int64 `json:"id"`
	}
	if !bindJSON(c, &in) {
		return
	}
	if in.ID <= 0 {
		commsFail(c, http.StatusBadRequest, "شناسهٔ رأی‌گیری نامعتبر است.")
		return
	}
	ctx := c.Request.Context()
	var exists int
	if err := a.Pool.QueryRow(ctx, `select count(*) from polls where id=$1 and "universityId"=$2`, in.ID, *uni).Scan(&exists); err != nil || exists == 0 {
		commsFail(c, http.StatusNotFound, "رأی‌گیری یافت نشد یا متعلق به دانشگاه شما نیست.")
		return
	}
	opts, err := a.queryMaps(ctx, `
		select o.id, o.title, (select count(*) from poll_votes v where v."optionId"=o.id)::int as votes
		  from poll_options o where o."pollId"=$1 order by o."sortOrder", o.id`, in.ID)
	if err != nil {
		commsFail(c, http.StatusInternalServerError, "خواندن نتایج انجام نشد.")
		return
	}
	total := 0
	for _, o := range opts {
		if n, ok := o["votes"].(int32); ok {
			total += int(n)
		}
	}
	for _, o := range opts {
		votes := 0
		if n, ok := o["votes"].(int32); ok {
			votes = int(n)
		}
		o["votes"] = votes
		o["percent"] = comms.VotePercent(votes, total)
	}
	commsOK(c, gin.H{"totalVotes": total, "options": opts})
}

func (a *CommsAPI) pollsVote(c *gin.Context) {
	user := a.requireRoles(c, []string{"STUDENT", "PROFESSOR", "ADMIN"})
	if user == nil {
		return
	}
	if user.UniversityID == nil {
		commsFail(c, http.StatusBadRequest, "دانشگاه فعال نامشخص است.")
		return
	}
	var in struct {
		PollID    int64   `json:"pollId"`
		OptionIDs []int64 `json:"optionIds"`
	}
	if !bindJSON(c, &in) {
		return
	}
	if in.PollID <= 0 {
		commsFail(c, http.StatusBadRequest, "شناسهٔ رأی‌گیری نامعتبر است.")
		return
	}
	ids := comms.DedupeIDs(in.OptionIDs)
	ctx := c.Request.Context()
	var p pollRow
	var pollUni int64
	err := a.Pool.QueryRow(ctx, `
		select id, "universityId", coalesce(audience,'STUDENT'), coalesce(status,'DRAFT'),
		       coalesce("maxChoices",1), "startsAt", "endsAt"
		  from polls where id=$1`, in.PollID).
		Scan(&p.ID, &pollUni, &p.Audience, &p.Status, &p.MaxChoices, &p.StartsAt, &p.EndsAt)
	if err != nil || pollUni != *user.UniversityID {
		commsFail(c, http.StatusNotFound, "نظرسنجی یافت نشد.")
		return
	}
	var known []int64
	orows, _ := a.Pool.Query(ctx, `select id from poll_options where "pollId"=$1 order by "sortOrder", id`, in.PollID)
	if orows != nil {
		for orows.Next() {
			var id int64
			if orows.Scan(&id) == nil {
				known = append(known, id)
			}
		}
		orows.Close()
	}
	var cast int
	_ = a.Pool.QueryRow(ctx, `select count(*) from poll_votes where "pollId"=$1 and "userId"=$2`, in.PollID, user.ID).Scan(&cast)
	if msg := comms.EvaluateVote(p.Status, p.Audience, p.MaxChoices, p.StartsAt, p.EndsAt,
		user.Roles, time.Now(), ids, known, cast); msg != "" {
		commsFail(c, http.StatusBadRequest, msg)
		return
	}
	// Re-check inside the transaction (concurrent tabs); no audit for votes
	// (anonymity contract in Next votePollAction).
	tx, err := a.Pool.Begin(ctx)
	if err != nil {
		commsFail(c, http.StatusInternalServerError, "ثبت رأی انجام نشد؛ لطفاً دوباره تلاش کنید.")
		return
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	var mine int
	_ = tx.QueryRow(ctx, `select count(*) from poll_votes where "pollId"=$1 and "userId"=$2`, in.PollID, user.ID).Scan(&mine)
	if mine > 0 {
		commsFail(c, http.StatusConflict, "شما قبلاً در این رأی‌گیری شرکت کرده‌اید.")
		return
	}
	for _, oid := range ids {
		if _, err := tx.Exec(ctx, `
			insert into poll_votes ("pollId","optionId","userId","universityId") values ($1,$2,$3,$4)`,
			in.PollID, oid, user.ID, *user.UniversityID); err != nil {
			if strings.Contains(err.Error(), "23505") || strings.Contains(err.Error(), "duplicate") {
				commsFail(c, http.StatusConflict, "شما قبلاً در این رأی‌گیری شرکت کرده‌اید.")
			} else {
				commsFail(c, http.StatusInternalServerError, "ثبت رأی انجام نشد؛ لطفاً دوباره تلاش کنید.")
			}
			return
		}
	}
	if err := tx.Commit(ctx); err != nil {
		commsFail(c, http.StatusInternalServerError, "ثبت رأی انجام نشد؛ لطفاً دوباره تلاش کنید.")
		return
	}
	commsOK(c, nil)
}
