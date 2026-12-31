// ═══ سرو امن فایل‌های آزمون از طریق اپ (port of api/exam/file/route.ts) ═══
//
// Answer/webcam files stream through the app with session auth instead of a
// presigned URL on the docker-internal MinIO host (unreachable from the
// browser). Key shapes:
//   - exam-answers/{attemptId}/{aqId}/{uuid}.{ext} ← پاسخ فایلی تشریحی
//   - exam-webcam/{examId}/{attemptId}/{ts}-{rand}.{ext} ← عکس وب‌کم
//
// Access: the attempt's student, or professor/proctor/admin of that exam.
package onlineexam

import (
	"context"
	"regexp"
	"strconv"
	"strings"

	"backend-go/internal/session"
)

var examFileKeyRe = regexp.MustCompile(`^exam-(answers|webcam)/(\d+)/(\d+)/[A-Za-z0-9._-]+\.(jpg|jpeg|png|webp|pdf|doc|docx)$`)

var examFileMIME = map[string]string{
	"jpg":  "image/jpeg",
	"jpeg": "image/jpeg",
	"png":  "image/png",
	"webp": "image/webp",
	"pdf":  "application/pdf",
	"doc":  "application/msword",
	"docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
}

const examFileMaxBytes = 8 * 1024 * 1024

// ExamFileError carries the HTTP status of the Next route's jsonError.
type ExamFileError struct {
	Status int
	Msg    string
}

func (e *ExamFileError) Error() string { return e.Msg }

type ExamFile struct {
	Data        []byte
	ContentType string
	FileName    string
	Inline      bool
}

// ExamFileByKey authorizes and reads one exam file object.
func (s *Service) ExamFileByKey(ctx context.Context, user *session.User, key string) (*ExamFile, error) {
	m := examFileKeyRe.FindStringSubmatch(key)
	if m == nil {
		return nil, &ExamFileError{400, "کلید فایل نامعتبر است."}
	}
	kind, g2, g3, ext := m[1], m[2], m[3], m[4]
	attemptIDStr := g3
	if kind == "answers" {
		attemptIDStr = g2
	}
	attemptID, _ := strconv.ParseInt(attemptIDStr, 10, 64)

	var examID, studentID int64
	if err := s.Pool.QueryRow(ctx, `
		select "examId", "studentId" from online_exam_attempts where id = $1`, attemptID).
		Scan(&examID, &studentID); err != nil {
		return nil, &ExamFileError{404, "تلاش پیدا نشد."}
	}

	// اعتبارسنجی تطابق کلید با رکورد واقعی (جلوگیری از حدس کلید)
	if kind == "answers" {
		aqID, _ := strconv.ParseInt(g3, 10, 64)
		var found bool
		_ = s.Pool.QueryRow(ctx, `select exists(
			select 1 from online_exam_attempt_questions
			 where id = $1 and "attemptId" = $2)`, aqID, attemptID).Scan(&found)
		if !found {
			return nil, &ExamFileError{404, "سؤال تلاش پیدا نشد."}
		}
	} else {
		keyExamID, _ := strconv.ParseInt(g2, 10, 64)
		if keyExamID != examID {
			return nil, &ExamFileError{404, "فایل مربوط به این آزمون نیست."}
		}
		var found bool
		_ = s.Pool.QueryRow(ctx, `select exists(
			select 1 from online_exam_webcam_shots
			 where "objectKey" = $1 and "attemptId" = $2 and "deletedAt" is null)`, key, attemptID).Scan(&found)
		if !found {
			return nil, &ExamFileError{404, "تصویر وب‌کم پیدا نشد."}
		}
	}

	// مجوز: صاحب تلاش OR استاد/مراقب/ادمین مجاز به آزمون
	var own bool
	_ = s.Pool.QueryRow(ctx, `select exists(
		select 1 from students where id = $1 and "userId" = $2)`, studentID, user.ID).Scan(&own)
	allowed := own
	if !allowed {
		if _, err := s.LoadExamForUser(ctx, user, examID); err == nil {
			allowed = true
		}
	}
	if !allowed {
		return nil, &ExamFileError{403, "شما دسترسی لازم برای مشاهدهٔ این فایل را ندارید."}
	}

	if s.Archive == nil {
		return nil, &ExamFileError{503, "دریافت فایل در حال حاضر ممکن نیست؛ چند لحظه بعد دوباره تلاش کنید."}
	}
	data, _, err := s.Archive.Get(ctx, key)
	if err != nil {
		msg := err.Error()
		if strings.Contains(msg, "NoSuchKey") || strings.Contains(msg, "NotFound") ||
			strings.Contains(strings.ToLower(msg), "not found") {
			return nil, &ExamFileError{404, "فایل در فضای ذخیره‌سازی یافت نشد."}
		}
		return nil, &ExamFileError{503, "دریافت فایل در حال حاضر ممکن نیست؛ چند لحظه بعد دوباره تلاش کنید."}
	}
	if len(data) > examFileMaxBytes {
		return nil, &ExamFileError{413, "حجم فایل بیش از حد مجاز است."}
	}
	fileName := key[strings.LastIndex(key, "/")+1:]
	if fileName == "" {
		fileName = "exam-file"
	}
	inline := ext == "jpg" || ext == "jpeg" || ext == "png" || ext == "webp" || ext == "pdf"
	return &ExamFile{
		Data: data, ContentType: examFileMIME[ext], FileName: fileName, Inline: inline,
	}, nil
}
