// ═══ Question-bank media (parity cluster 6) ═══
//
// Port of lib/question-media.ts + api/admin/question-bank/media + the
// exam-media branch of api/exam/file:
//   - only the professor uploads (privileged roles are refused, reference
//     policy), jpg/png/webp ≤2MB verified by magic bytes, never by name;
//   - keys are exam-media/<staffId>/<uuid>.<ext> in the archive store;
//   - attaching is locked to the uploader's own prefix (a guessed colleague
//     key is dropped), max 8 images per question;
//   - serving requires the image to be registered in a bank item's mediaJson
//     and the caller to be its owner professor or a student whose attempt
//     snapshot contains it.
package onlineexam

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strconv"
	"strings"

	"backend-go/internal/session"
)

// MaxQuestionMediaBytes is the per-image cap (reference: 2MB).
const MaxQuestionMediaBytes = 2 * 1024 * 1024

// MaxQuestionMediaItems is the per-question image cap (reference: 8).
const MaxQuestionMediaItems = 8

var questionMediaKeyRe = regexp.MustCompile(`^exam-media/(\d+)/[A-Za-z0-9._-]+\.(jpg|jpeg|png|webp)$`)

// QuestionMediaItem is one attached question image.
type QuestionMediaItem struct {
	Key  string `json:"key"`
	Name string `json:"name,omitempty"`
}

// IsQuestionMediaKey reports whether key has the safe archive shape.
func IsQuestionMediaKey(key string) bool { return questionMediaKeyRe.MatchString(key) }

// NormalizeQuestionMedia ports normalizeQuestionMedia: array or {items:[…]},
// valid keys only, name capped at 160 chars, first 8. When ownStaffID is set,
// only that professor's own uploads survive (attach-time ownership lock).
func NormalizeQuestionMedia(raw json.RawMessage, ownStaffID *int64) []QuestionMediaItem {
	out := []QuestionMediaItem{}
	if len(raw) == 0 || string(raw) == "null" {
		return out
	}
	var list []struct {
		Key  string `json:"key"`
		Name string `json:"name"`
	}
	if err := json.Unmarshal(raw, &list); err != nil {
		var wrapped struct {
			Items []struct {
				Key  string `json:"key"`
				Name string `json:"name"`
			} `json:"items"`
		}
		if err := json.Unmarshal(raw, &wrapped); err != nil {
			return out
		}
		list = wrapped.Items
	}
	seen := map[string]bool{}
	for _, item := range list {
		if len(out) >= MaxQuestionMediaItems {
			break
		}
		key := strings.TrimSpace(item.Key)
		if !IsQuestionMediaKey(key) || seen[key] {
			continue
		}
		if ownStaffID != nil && !strings.HasPrefix(key, fmt.Sprintf("exam-media/%d/", *ownStaffID)) {
			continue
		}
		seen[key] = true
		out = append(out, QuestionMediaItem{Key: key, Name: truncateRunes(item.Name, 160)})
	}
	return out
}

// ownQuestionMedia keeps only the importer's own uploads (attach lock).
func ownQuestionMedia(items []QuestionMediaItem, ownStaffID *int64) []QuestionMediaItem {
	if ownStaffID == nil || len(items) == 0 {
		return nil
	}
	raw, _ := json.Marshal(items)
	out := NormalizeQuestionMedia(raw, ownStaffID)
	if len(out) == 0 {
		return nil
	}
	return out
}

// ParseQuestionMediaColumn ports parseMediaColumn (tabular import «رسانه»
// column): comma/pipe/semicolon separated keys or a JSON array/{items}.
func ParseQuestionMediaColumn(raw string) ([]QuestionMediaItem, string) {
	s := strings.TrimSpace(raw)
	if s == "" {
		return nil, ""
	}
	var items []QuestionMediaItem
	if strings.HasPrefix(s, "[") || strings.HasPrefix(s, "{") {
		var probe any
		if err := json.Unmarshal([]byte(s), &probe); err != nil {
			return nil, "ستون «رسانه» JSON معتبری نیست."
		}
		items = NormalizeQuestionMedia(json.RawMessage(s), nil)
		// Normalize silently drops bad keys; the column contract errors instead.
		var keys []string
		switch v := probe.(type) {
		case []any:
			for _, x := range v {
				if m, ok := x.(map[string]any); ok {
					if k, ok := m["key"].(string); ok && k != "" {
						keys = append(keys, k)
					}
				}
			}
		case map[string]any:
			list, _ := v["items"].([]any)
			if list == nil {
				return nil, "ستون «رسانه» قالب معتبری ندارد."
			}
			for _, x := range list {
				if m, ok := x.(map[string]any); ok {
					if k, ok := m["key"].(string); ok && k != "" {
						keys = append(keys, k)
					}
				}
			}
		default:
			return nil, "ستون «رسانه» قالب معتبری ندارد."
		}
		if len(keys) > MaxQuestionMediaItems {
			return nil, "حداکثر ۸ تصویر برای هر سؤال مجاز است."
		}
		for _, k := range keys {
			if !IsQuestionMediaKey(k) {
				return nil, fmt.Sprintf("کلید رسانه نامعتبر است: «%s» (فقط تصاویر بارگذاری‌شدهٔ استاد پذیرفته می‌شوند).", truncateRunes(k, 80))
			}
		}
		return items, ""
	}
	keys := []string{}
	for _, p := range regexp.MustCompile(`[,|;،]+`).Split(s, -1) {
		if p = strings.TrimSpace(p); p != "" {
			keys = append(keys, p)
		}
	}
	if len(keys) > MaxQuestionMediaItems {
		return nil, "حداکثر ۸ تصویر برای هر سؤال مجاز است."
	}
	for _, k := range keys {
		if !IsQuestionMediaKey(k) {
			return nil, fmt.Sprintf("کلید رسانه نامعتبر است: «%s» (فقط تصاویر بارگذاری‌شدهٔ استاد پذیرفته می‌شوند).", truncateRunes(k, 80))
		}
		items = append(items, QuestionMediaItem{Key: k})
	}
	return items, ""
}

var questionMediaMIME = map[string]string{
	"jpg": "image/jpeg", "jpeg": "image/jpeg", "png": "image/png", "webp": "image/webp",
}

// ValidateQuestionImage checks size, extension allow-list and magic bytes
// (content must match the claimed image type — no SVG/script smuggling).
func ValidateQuestionImage(fileName string, data []byte) (ext, mime string, err error) {
	if len(data) == 0 || len(data) > MaxQuestionMediaBytes {
		return "", "", errors.New("حجم تصویر باید بین ۱ بایت تا ۲ مگابایت باشد.")
	}
	ext = ""
	if dot := strings.LastIndex(fileName, "."); dot >= 0 {
		ext = strings.ToLower(strings.TrimSpace(fileName[dot+1:]))
	}
	mime, ok := questionMediaMIME[ext]
	if !ok {
		return "", "", errors.New("فقط تصاویر JPG/PNG/WebP مجازند.")
	}
	if !questionImageMagicMatches(ext, data) {
		return "", "", errors.New("محتوای فایل با پسوند تصویر مطابقت ندارد.")
	}
	return ext, mime, nil
}

func questionImageMagicMatches(ext string, b []byte) bool {
	switch ext {
	case "jpg", "jpeg":
		return len(b) >= 3 && b[0] == 0xFF && b[1] == 0xD8 && b[2] == 0xFF
	case "png":
		return len(b) >= 8 && b[0] == 0x89 && b[1] == 'P' && b[2] == 'N' && b[3] == 'G' &&
			b[4] == 0x0D && b[5] == 0x0A && b[6] == 0x1A && b[7] == 0x0A
	case "webp":
		return len(b) >= 12 && string(b[0:4]) == "RIFF" && string(b[8:12]) == "WEBP"
	}
	return false
}

func newUUID() (string, error) {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", err
	}
	b[6] = (b[6] & 0x0F) | 0x40
	b[8] = (b[8] & 0x3F) | 0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16]), nil
}

var ErrQuestionMediaForbidden = errors.New("بارگذاری تصویر سؤال فقط برای استاد مجاز است.")

// UploadQuestionMedia stores one professor question image in the archive.
func (s *Service) UploadQuestionMedia(ctx context.Context, user *session.User, fileName string, data []byte) (*QuestionMediaItem, error) {
	if IsPrivileged(user) {
		return nil, ErrQuestionMediaForbidden
	}
	staff := s.StaffByUser(ctx, user.ID)
	if staff == nil {
		return nil, errors.New("پروندهٔ استاد پیدا نشد.")
	}
	ext, mime, err := ValidateQuestionImage(fileName, data)
	if err != nil {
		return nil, err
	}
	if s.Archive == nil {
		return nil, errors.New("بارگذاری تصویر ناموفق بود (Object Storage در دسترس نیست).")
	}
	id, err := newUUID()
	if err != nil {
		return nil, errors.New("بارگذاری تصویر ناموفق بود.")
	}
	key := fmt.Sprintf("exam-media/%d/%s.%s", staff.ID, id, ext)
	if err := s.Archive.Put(ctx, key, mime, data); err != nil {
		return nil, errors.New("بارگذاری تصویر ناموفق بود (Object Storage در دسترس نیست).")
	}
	return &QuestionMediaItem{Key: key, Name: truncateRunes(fileName, 160)}, nil
}

// QuestionMediaFile is a served question image.
type QuestionMediaFile struct {
	Data        []byte
	ContentType string
	FileName    string
}

// ExamMediaByKey ports the exam-media branch of api/exam/file: the key must
// be registered in some bank item's mediaJson, and the caller must be the
// owner professor or a student whose attempt snapshot contains the image.
// No privileged shortcut (reference policy).
func (s *Service) ExamMediaByKey(ctx context.Context, user *session.User, key string) (*QuestionMediaFile, error) {
	m := questionMediaKeyRe.FindStringSubmatch(key)
	if m == nil {
		return nil, &ExamFileError{400, "کلید فایل نامعتبر است."}
	}
	staffID, _ := strconv.ParseInt(m[1], 10, 64)
	ext := m[2]

	rows, err := s.Pool.Query(ctx, `
		select "ownerStaffId" from question_bank_items
		 where "mediaJson"::text like '%' || $1 || '%' limit 5`, key)
	if err != nil {
		return nil, &ExamFileError{503, "دریافت فایل در حال حاضر ممکن نیست؛ چند لحظه بعد دوباره تلاش کنید."}
	}
	var owners []*int64
	for rows.Next() {
		var owner *int64
		if rows.Scan(&owner) == nil {
			owners = append(owners, owner)
		}
	}
	rows.Close()
	if len(owners) == 0 {
		return nil, &ExamFileError{404, "تصویر پیدا نشد."}
	}

	allowed := false
	if staff := s.StaffByUser(ctx, user.ID); staff != nil && staff.ID == staffID {
		for _, owner := range owners {
			if owner != nil && *owner == staffID {
				allowed = true
			}
		}
	}
	if !allowed {
		if stu, err := s.StudentByUser(ctx, user.ID); err == nil && stu != nil {
			var found bool
			_ = s.Pool.QueryRow(ctx, `
				select exists(
					select 1 from online_exam_attempt_questions aq
					join online_exam_attempts a on a.id = aq."attemptId"
					where a."studentId" = $1 and aq."snapshotJson"::text like '%' || $2 || '%')`,
				stu.ID, key).Scan(&found)
			allowed = found
		}
	}
	if !allowed {
		return nil, &ExamFileError{403, "شما دسترسی لازم برای مشاهدهٔ این تصویر را ندارید."}
	}
	if s.Archive == nil {
		return nil, &ExamFileError{503, "دریافت فایل در حال حاضر ممکن نیست؛ چند لحظه بعد دوباره تلاش کنید."}
	}
	data, _, err := s.Archive.Get(ctx, key)
	if err != nil {
		return nil, &ExamFileError{404, "فایل در فضای ذخیره‌سازی یافت نشد."}
	}
	if len(data) > examFileMaxBytes {
		return nil, &ExamFileError{413, "حجم فایل بیش از حد مجاز است."}
	}
	return &QuestionMediaFile{
		Data: data, ContentType: questionMediaMIME[ext],
		FileName: key[strings.LastIndex(key, "/")+1:],
	}, nil
}
