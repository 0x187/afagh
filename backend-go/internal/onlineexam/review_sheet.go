package onlineexam

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"backend-go/internal/session"
)

type ReviewSheetQuestion struct {
	ID            int64           `json:"id"`
	Order         int             `json:"order"`
	Type          string          `json:"type"`
	Stem          string          `json:"stem"`
	Options       []StudentOption `json:"options,omitempty"`
	OwnAnswer     json.RawMessage `json:"ownAnswer,omitempty"`
	CorrectAnswer any             `json:"correctAnswer,omitempty"`
	Score         *float64        `json:"score,omitempty"`
	MaxScore      float64         `json:"maxScore"`
	Correct       *bool           `json:"correct,omitempty"`
	Explanation   *string         `json:"explanation,omitempty"`
}
type ReviewSheet struct {
	AttemptID int64                 `json:"attemptId"`
	ExamID    int64                 `json:"examId"`
	Phase     string                `json:"phase"`
	Questions []ReviewSheetQuestion `json:"questions"`
}

var faOptionLabels = []string{"الف", "ب", "ج", "د", "ه", "و", "ز", "ح"}

func (s *Service) StudentReviewSheet(ctx context.Context, user *session.User, attemptID int64) (*ReviewSheet, error) {
	student, err := s.StudentByUser(ctx, user.ID)
	if err != nil {
		return nil, err
	}
	var examID int64
	var status string
	var submittedAt *time.Time
	if err := s.Pool.QueryRow(ctx, `select "examId",status,"submittedAt" from online_exam_attempts
		where id=$1 and "studentId"=$2`, attemptID, student.ID).Scan(&examID, &status, &submittedAt); err != nil {
		return nil, errors.New("تلاش پیدا نشد.")
	}
	if status == "IN_PROGRESS" || submittedAt == nil {
		return nil, errors.New("برگهٔ بازبینی پس از ارسال تلاش در دسترس است.")
	}
	e, err := s.loadExam(ctx, examID)
	if err != nil {
		return nil, err
	}
	phase := "immediate"
	if e.EndAt != nil && time.Now().After(*e.EndAt) {
		phase = "closed"
	} else if e.Status == "CLOSED" {
		phase = "closed"
	} else if submittedAt != nil && time.Since(*submittedAt) > time.Hour {
		phase = "open"
	}
	matrix := map[string][]string{}
	if len(e.ReviewMatrix) > 0 {
		_ = json.Unmarshal(e.ReviewMatrix, &matrix)
	}
	allowed := map[string]bool{}
	if items, ok := matrix[phase]; ok {
		for _, i := range items {
			allowed[i] = true
		}
	} else {
		// safe default: no score/key before close
		allowed["OWN_ANSWER"] = true
		if phase == "closed" {
			allowed["MARKS"] = true
			allowed["CORRECTNESS"] = true
			allowed["CORRECT_ANSWER"] = true
			allowed["FEEDBACK"] = true
		}
	}
	rows, err := s.Pool.Query(ctx, `select id,"order",score::float8,"snapshotJson","renderOptionsJson",
		"answerJson","finalScore"::float8 from online_exam_attempt_questions
		where "attemptId"=$1 order by "order"`, attemptID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := &ReviewSheet{AttemptID: attemptID, ExamID: examID, Phase: phase, Questions: []ReviewSheetQuestion{}}
	for rows.Next() {
		var q ReviewSheetQuestion
		var snapRaw, renderRaw, answerRaw json.RawMessage
		var finalScore *float64
		if rows.Scan(&q.ID, &q.Order, &q.MaxScore, &snapRaw, &renderRaw, &answerRaw, &finalScore) != nil {
			continue
		}
		var snap QuestionSnapshot
		_ = json.Unmarshal(snapRaw, &snap)
		var render RenderMap
		_ = json.Unmarshal(renderRaw, &render)
		sq := SanitizeQuestion(snap, render)
		q.Type, q.Stem, q.Options = sq.Type, sq.Stem, sq.Options
		for i := range q.Options {
			if i < len(faOptionLabels) {
				q.Options[i].Label = faOptionLabels[i]
			}
		}
		if allowed["OWN_ANSWER"] && len(answerRaw) > 0 {
			q.OwnAnswer = answerRaw
		}
		if allowed["MARKS"] {
			q.Score = finalScore
		}
		if allowed["CORRECT_ANSWER"] && snap.AnswerKey != nil {
			q.CorrectAnswer = snap.AnswerKey
		}
		if allowed["FEEDBACK"] || allowed["GENERAL_FEEDBACK"] {
			q.Explanation = snap.Explanation
		}
		if allowed["CORRECTNESS"] && finalScore != nil {
			c := *finalScore >= q.MaxScore && q.MaxScore > 0
			q.Correct = &c
		}
		out.Questions = append(out.Questions, q)
	}
	return out, rows.Err()
}
