// ═══ Grade-change notifications (GRADE_EDIT_NOTIFY_MSG / GRADE_CHANGE_NOTIFY_PROF) ═══
// Port of the announcement block at the end of adminSetGradeAction
// (admin/grades/actions.ts): both keys are admin-controlled; notification
// never breaks the grade write (fire-and-forget with recovery).
package admin

import (
	"context"
	"strings"

	"backend-go/internal/session"
)

// notifyGradeEdit announces an admin/expert grade write:
//   - GRADE_EDIT_NOTIFY_MSG (default off): message every active ADMIN of the
//     university (event GRADE_EDIT_ALERT, max 20 like Next).
//   - GRADE_CHANGE_NOTIFY_PROF (default on): if the offering is in the
//     current term, message its professor (event GRADE_CHANGED_BY_ADMIN),
//     unless the professor is the actor.
func (s *Service) notifyGradeEdit(ctx context.Context, user *session.User, uniID, targetOfferingID int64, in AdminGradeInput, gradeStr *string) {
	defer func() { _ = recover() }()
	notifyAdmins := s.settingBool(ctx, "GRADE_EDIT_NOTIFY_MSG", false)
	notifyProf := s.settingBool(ctx, "GRADE_CHANGE_NOTIFY_PROF", true)
	if !notifyAdmins && !notifyProf {
		return
	}
	gradeTxt := "—"
	if gradeStr != nil && *gradeStr != "" {
		gradeTxt = *gradeStr
	}
	courseCode, termCode := "", ""
	if in.CourseCode != nil {
		courseCode = strings.TrimSpace(*in.CourseCode)
	}
	if in.TermCode != nil {
		termCode = strings.TrimSpace(*in.TermCode)
	}
	text := "ثبت نمره توسط " + user.Name + ": دانشجو " + in.StudentCode +
		" — درس " + courseCode + " ترم " + termCode + " → نمره " + gradeTxt

	if notifyAdmins {
		rows, err := s.DB.Pool.Query(ctx, `
			select u.id from users u
			  join user_roles ur on ur."userId" = u.id
			  join roles r on r.id = ur."roleId"
			 where r.code = 'ADMIN' and u."isActive" = 1
			   and (u."universityId" = $1 or u."universityId" is null)
			 limit 20`, uniID)
		if err == nil {
			var ids []int64
			for rows.Next() {
				var id int64
				if rows.Scan(&id) == nil {
					ids = append(ids, id)
				}
			}
			rows.Close()
			for _, id := range ids {
				_, _ = s.lpNotifyMultichannel(ctx, id, "GRADE_EDIT_ALERT", "🔔 "+text, nil)
			}
		}
	}

	if notifyProf && targetOfferingID > 0 {
		var professorID *int64
		var isCurrent *int
		err := s.DB.Pool.QueryRow(ctx, `
			select o."professorId", t."isCurrent"
			  from course_offerings o
			  left join academic_terms t on t.id = o."termId"
			 where o.id = $1`, targetOfferingID).Scan(&professorID, &isCurrent)
		if err == nil && isCurrent != nil && *isCurrent == 1 && professorID != nil {
			var staffUserID *int64
			if s.DB.Pool.QueryRow(ctx, `select "userId" from staff where id = $1`, *professorID).
				Scan(&staffUserID) == nil && staffUserID != nil && *staffUserID != user.ID {
				_, _ = s.lpNotifyMultichannel(ctx, *staffUserID, "GRADE_CHANGED_BY_ADMIN",
					"📝 نمره‌ای از درس شما در ترم جاری توسط "+user.Name+
						" تغییر کرد: دانشجو "+in.StudentCode+" — درس "+courseCode+" → نمره "+gradeTxt, nil)
			}
		}
	}
}
