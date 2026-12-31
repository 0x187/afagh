// ═══ Wave E: student print forms (admin/students/print-forms).
// Port of lib/print-forms-core.ts + print-forms-server.ts +
// generateStudentPrintFormAction. Official copy shows full values;
// unofficial masks sensitive fields. Every generation writes a
// non-sensitive PRINT_FORM_GENERATED audit entry (afagh-audit-v2 chain). ═══
package edu

import (
	"backend-go/internal/pii"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"time"

	"backend-go/internal/jalali"
	"backend-go/internal/session"
)

const PrintFormVersion = "1.0"

var PrintFormKinds = []string{"REGISTRATION", "COMMITMENT", "CONFIRMATION"}

type PrintFormKindMeta struct {
	Code            string   `json:"code"`
	Title           string   `json:"title"`
	Hint            string   `json:"hint"`
	Intro           string   `json:"intro"`
	Clauses         []string `json:"clauses"`
	SignatureLabels []string `json:"signatureLabels"`
}

var PrintFormKindMetas = map[string]PrintFormKindMeta{
	"REGISTRATION": {
		Code: "REGISTRATION", Title: "فرم ثبت‌نام دانشجو",
		Hint:  "ثبت و تأیید اطلاعات ثبت‌نام دانشجو در دانشگاه.",
		Intro: "این فرم برای ثبت و تأیید اطلاعات ثبت‌نام دانشجو در دانشگاه صادر می‌شود.",
		Clauses: []string{
			"صحت اطلاعات هویتی و تحصیلی درج‌شده در این فرم را تأیید می‌کنم.",
			"متعهد می‌شوم مقررات آموزشی و انضباطی دانشگاه را رعایت کنم.",
			"متعهد می‌شوم شهریه و هزینه‌های قانونی را در مهلت مقرر پرداخت کنم.",
		},
		SignatureLabels: []string{"دانشجو", "کارشناس آموزش", "مدیر آموزش"},
	},
	"COMMITMENT": {
		Code: "COMMITMENT", Title: "فرم تعهد دانشجو",
		Hint:  "ثبت تعهد دانشجو نسبت به مقررات و ضوابط دانشگاه.",
		Intro: "این فرم برای ثبت تعهد دانشجو نسبت به مقررات و ضوابط دانشگاه صادر می‌شود.",
		Clauses: []string{
			"متعهد می‌شوم مقررات آموزشی، انضباطی و مالی دانشگاه را رعایت کنم.",
			"مسئولیت صحت اطلاعات ارائه‌شده به دانشگاه را می‌پذیرم.",
			"متعهد می‌شوم در حفظ اموال و امکانات دانشگاه کوشا باشم و خسارت‌های احتمالی را طبق مقررات جبران کنم.",
		},
		SignatureLabels: []string{"دانشجو", "کارشناس آموزش", "مدیر آموزش"},
	},
	"CONFIRMATION": {
		Code: "CONFIRMATION", Title: "فرم تأییدیهٔ اطلاعات دانشجو",
		Hint:  "تأیید اطلاعات تحصیلی دانشجو بر اساس پروندهٔ دانشگاه.",
		Intro: "بدین‌وسیله صحت اطلاعات تحصیلی دانشجو در پروندهٔ دانشگاه تأیید می‌شود.",
		Clauses: []string{
			"اطلاعات مندرج در این تأییدیه بر اساس پروندهٔ دانشجو در دانشگاه است.",
			"این تأییدیه صرفاً برای ارائه به مراجع ذی‌ربط صادر شده و جایگزین مدرک تحصیلی نیست.",
		},
		SignatureLabels: []string{"دانشجو", "کارشناس آموزش", "مدیر آموزش"},
	},
}

func IsPrintFormKind(v string) bool {
	_, ok := PrintFormKindMetas[v]
	return ok
}

func PrintFormCopyLabel(copy string) string {
	if copy == "UNOFFICIAL" {
		return "نسخهٔ غیررسمی (ماسک‌شده)"
	}
	return "نسخهٔ رسمی"
}

type printFieldDef struct {
	key, label string
	sensitive  bool
}

var printFieldDefs = map[string]printFieldDef{
	"fullName":        {"fullName", "نام و نام خانوادگی", false},
	"fatherName":      {"fatherName", "نام پدر", false},
	"nationalCode":    {"nationalCode", "کد ملی", true},
	"birthCertNo":     {"birthCertNo", "شمارهٔ شناسنامه", true},
	"birthCertSeries": {"birthCertSeries", "سری شناسنامه", true},
	"mobile":          {"mobile", "تلفن همراه", true},
	"email":           {"email", "پست الکترونیکی", true},
	"address":         {"address", "نشانی", true},
	"postalCode":      {"postalCode", "کد پستی", true},
	"studentCode":     {"studentCode", "شمارهٔ دانشجویی", false},
	"major":           {"major", "رشته", false},
	"degree":          {"degree", "مقطع", false},
	"entryYear":       {"entryYear", "سال ورود", false},
	"termTitle":       {"termTitle", "نیمسال جاری", false},
	"statusTitle":     {"statusTitle", "وضعیت تحصیلی", false},
}

var printFieldKeysByKind = map[string][]string{
	"REGISTRATION": {"fullName", "fatherName", "nationalCode", "birthCertNo", "birthCertSeries",
		"mobile", "email", "address", "postalCode", "studentCode", "major", "degree", "entryYear"},
	"COMMITMENT": {"fullName", "nationalCode", "mobile", "address", "studentCode",
		"major", "degree", "termTitle", "statusTitle"},
	"CONFIRMATION": {"fullName", "nationalCode", "studentCode", "major", "degree",
		"entryYear", "termTitle", "statusTitle"},
}

func maskTail(s string, keep int) string {
	r := []rune(strings.TrimSpace(s))
	if len(r) == 0 {
		return ""
	}
	if len(r) <= keep {
		return strings.Repeat("*", len(r))
	}
	return strings.Repeat("*", len(r)-keep) + string(r[len(r)-keep:])
}

// MaskPrintFormValue mirrors maskPrintFormSensitiveValue (+ pii-mask.ts).
func MaskPrintFormValue(key, value string) string {
	raw := strings.TrimSpace(value)
	if raw == "" {
		return ""
	}
	switch key {
	case "nationalCode", "mobile", "postalCode":
		return maskTail(raw, 4)
	case "birthCertNo", "birthCertSeries":
		return maskTail(raw, 2)
	case "address", "email":
		return "********"
	default:
		if def, ok := printFieldDefs[key]; ok && def.sensitive {
			return "********"
		}
		return raw
	}
}

type PrintFormStudent struct {
	ID              int64
	UniversityID    int64
	FirstName       string
	LastName        string
	FatherName      *string
	NationalCode    *string
	BirthCertNo     *string
	BirthCertSeries *string
	Mobile          *string
	Email           *string
	Address         *string
	PostalCode      *string
	StudentCode     string
	Major           *string
	Degree          *string
	EntryYear       *int
	TermTitle       *string
	StatusTitle     string
}

func (st *PrintFormStudent) fullName() string {
	return strings.TrimSpace(st.FirstName + " " + st.LastName)
}

func (st *PrintFormStudent) field(key string) string {
	deref := func(p *string) string {
		if p == nil {
			return ""
		}
		return strings.TrimSpace(*p)
	}
	switch key {
	case "fullName":
		return st.fullName()
	case "fatherName":
		return deref(st.FatherName)
	case "nationalCode":
		return deref(st.NationalCode)
	case "birthCertNo":
		return deref(st.BirthCertNo)
	case "birthCertSeries":
		return deref(st.BirthCertSeries)
	case "mobile":
		return deref(st.Mobile)
	case "email":
		return deref(st.Email)
	case "address":
		return deref(st.Address)
	case "postalCode":
		return deref(st.PostalCode)
	case "studentCode":
		return strings.TrimSpace(st.StudentCode)
	case "major":
		return deref(st.Major)
	case "degree":
		return deref(st.Degree)
	case "entryYear":
		if st.EntryYear == nil {
			return ""
		}
		return strconv.Itoa(*st.EntryYear)
	case "termTitle":
		return deref(st.TermTitle)
	case "statusTitle":
		return strings.TrimSpace(st.StatusTitle)
	}
	return ""
}

type PrintFormRow struct {
	Key       string `json:"key"`
	Label     string `json:"label"`
	Value     string `json:"value"`
	Sensitive bool   `json:"sensitive"`
}

func BuildPrintFormRows(kind, copy string, st *PrintFormStudent) []PrintFormRow {
	keys := printFieldKeysByKind[kind]
	if keys == nil {
		keys = printFieldKeysByKind["REGISTRATION"]
	}
	rows := make([]PrintFormRow, 0, len(keys))
	for _, key := range keys {
		def := printFieldDefs[key]
		raw := st.field(key)
		value := "—"
		if raw != "" {
			value = raw
			if copy == "UNOFFICIAL" && def.sensitive {
				if masked := MaskPrintFormValue(key, raw); masked != "" {
					value = masked
				}
			}
		}
		rows = append(rows, PrintFormRow{Key: key, Label: def.label, Value: value, Sensitive: def.sensitive})
	}
	return rows
}

// ValidatePrintForm mirrors validatePrintFormInput error strings.
func ValidatePrintForm(kind, copy string, st *PrintFormStudent) (string, string, []string) {
	var errs []string
	validKind := ""
	if IsPrintFormKind(kind) {
		validKind = kind
	} else {
		errs = append(errs, "نوع فرم نامعتبر است.")
	}
	validCopy := ""
	switch copy {
	case "", "OFFICIAL":
		validCopy = "OFFICIAL"
	case "UNOFFICIAL":
		validCopy = "UNOFFICIAL"
	default:
		errs = append(errs, "نوع نسخهٔ کپی نامعتبر است.")
	}
	if st == nil {
		errs = append(errs, "دانشجو انتخاب نشده است.")
	} else {
		if st.fullName() == "" {
			errs = append(errs, "نام و نام خانوادگی دانشجو الزامی است.")
		}
		if strings.TrimSpace(st.StudentCode) == "" {
			errs = append(errs, "شمارهٔ دانشجویی الزامی است.")
		}
		if st.field("major") == "" {
			errs = append(errs, "رشتهٔ تحصیلی الزامی است.")
		}
		if validCopy == "OFFICIAL" && st.field("nationalCode") == "" {
			errs = append(errs, "کد ملی برای نسخهٔ رسمی الزامی است.")
		}
	}
	return validKind, validCopy, errs
}

type PrintFormMeta struct {
	Kind                string   `json:"kind"`
	Title               string   `json:"title"`
	Copy                string   `json:"copy"`
	CopyLabel           string   `json:"copyLabel"`
	Version             string   `json:"version"`
	GeneratedAtIso      string   `json:"generatedAtIso"`
	GeneratedAtJalali   string   `json:"generatedAtJalali"`
	GeneratedDateJalali string   `json:"generatedDateJalali"`
	WatermarkText       string   `json:"watermarkText"`
	UniversityTitle     string   `json:"universityTitle"`
	SignatureLabels     []string `json:"signatureLabels"`
	Filename            string   `json:"filename"`
	Intro               string   `json:"intro"`
	Hint                string   `json:"hint"`
	Clauses             []string `json:"clauses"`
}

func tehranLocation() *time.Location {
	loc, err := time.LoadLocation("Asia/Tehran")
	if err != nil {
		return time.Local
	}
	return loc
}

func jalaliDateTimeFa(t time.Time) string {
	lt := t.In(tehranLocation())
	j := jalali.ToJalaliFromTime(lt)
	return jalali.FaDigits(fmt.Sprintf("%d/%02d/%02d - %02d:%02d", j.Y, j.M, j.D, lt.Hour(), lt.Minute()))
}

var printFilenameKindRe = regexp.MustCompile(`[^a-z0-9]+`)

// BuildPrintFormMeta mirrors buildPrintFormMeta (universityTitle defaults to
// «دانشگاه» because the action does not pass one).
func BuildPrintFormMeta(kind, copy string, generatedAt time.Time) PrintFormMeta {
	meta := PrintFormKindMetas[kind]
	if meta.Code == "" {
		meta = PrintFormKindMetas["REGISTRATION"]
	}
	iso := generatedAt.UTC().Format("2006-01-02T15:04:05.000Z")
	dateJalali := jalaliDateFa(generatedAt.In(tehranLocation()))
	copyLabel := PrintFormCopyLabel(copy)
	uniTitle := "دانشگاه"
	watermark := fmt.Sprintf("%s — %s — نسخه %s — %s", uniTitle, meta.Title, jalali.FaDigits(PrintFormVersion), dateJalali)
	if copy == "UNOFFICIAL" {
		watermark = fmt.Sprintf("%s — %s — %s — نسخه %s — %s", uniTitle, meta.Title, copyLabel, jalali.FaDigits(PrintFormVersion), dateJalali)
	}
	kindPart := strings.Trim(printFilenameKindRe.ReplaceAllString(strings.ToLower(kind), "-"), "-")
	if kindPart == "" {
		kindPart = "registration"
	}
	copyPart := "official"
	if copy == "UNOFFICIAL" {
		copyPart = "unofficial"
	}
	stamp := generatedAt.UTC().Format("20060102-150405")
	return PrintFormMeta{
		Kind: kind, Title: meta.Title, Copy: copy, CopyLabel: copyLabel,
		Version: PrintFormVersion, GeneratedAtIso: iso,
		GeneratedAtJalali: jalaliDateTimeFa(generatedAt), GeneratedDateJalali: dateJalali,
		WatermarkText: watermark, UniversityTitle: uniTitle,
		SignatureLabels: meta.SignatureLabels,
		Filename:        fmt.Sprintf("%s-%s_%s.html", kindPart, copyPart, stamp),
		Intro:           meta.Intro, Hint: meta.Hint, Clauses: meta.Clauses,
	}
}

var printStatusLabels = map[string]string{
	"ACTIVE": "مشغول به تحصیل", "GRADUATED": "فارغ‌التحصیل",
	"SUSPENDED": "مهمان/معلق", "WITHDRAWN": "انصراف", "EXPELLED": "اخراج",
	"TRANSFERRED": "انتقال", "NO_SHOW": "عدم مراجعه",
}

type PrintFormHistoryItem struct {
	ID                int64  `json:"id"`
	Kind              string `json:"kind"`
	Copy              string `json:"copy"`
	Version           string `json:"version"`
	GeneratedAtIso    string `json:"generatedAtIso"`
	GeneratedAtJalali string `json:"generatedAtJalali"`
}

type PrintFormData struct {
	Meta    PrintFormMeta       `json:"meta"`
	Rows    []PrintFormRow      `json:"rows"`
	History *PrintFormHistory   `json:"history"`
	Kinds   []PrintFormKindMeta `json:"kinds"`
}

type PrintFormHistory struct {
	Total  int                    `json:"total"`
	Recent []PrintFormHistoryItem `json:"recent"`
}

// GenerateStudentPrintForm mirrors generateStudentPrintFormAction +
// loadPrintFormStudent + recordPrintFormGenerated + history load.
func (s *Service) GenerateStudentPrintForm(ctx context.Context, user *session.User, uniCookie string, studentID int64, kind, copy string) (*PrintFormData, error) {
	uniID, err := s.UniversityID(ctx, user, uniCookie)
	if err != nil {
		return nil, errors.New("دانشگاه فعال مشخص نیست.")
	}
	if studentID <= 0 {
		return nil, errors.New("دانشجو نامعتبر است.")
	}
	var st PrintFormStudent
	var status string
	err = s.Pool.QueryRow(ctx, `
		select st.id, st."universityId", st."studentCode", st."entryYear", st.status,
		       coalesce(u."firstName",''), coalesce(u."lastName",''),
		       u."fatherName", u."nationalCodeEnc", u."birthCertNo", u."birthCertSeries",
		       u.mobile, u.email, u.address, u."postalCode",
		       m.name, d.title
		  from students st
		  join users u on u.id = st."userId"
		  left join majors m on m.id = st."majorId"
		  left join degree_level_configs d on d.id = st."degreeLevelId"
		 where st."universityId" = $1 and st.id = $2 limit 1`, uniID, studentID).
		Scan(&st.ID, &st.UniversityID, &st.StudentCode, &st.EntryYear, &status,
			&st.FirstName, &st.LastName, &st.FatherName, pii.ScanCode(&st.NationalCode),
			&st.BirthCertNo, &st.BirthCertSeries, &st.Mobile, &st.Email,
			&st.Address, &st.PostalCode, &st.Major, &st.Degree)
	if err != nil || st.UniversityID != uniID {
		return nil, errors.New("دانشجو در دانشگاه فعال یافت نشد.")
	}
	st.StatusTitle = printStatusLabels[status]
	if st.StatusTitle == "" {
		st.StatusTitle = status
	}
	var termTitle *string
	_ = s.Pool.QueryRow(ctx, `
		select title from academic_terms
		 where "universityId" = $1 and "isCurrent" = 1
		 order by "sortOrder" desc nulls last limit 1`, uniID).Scan(&termTitle)
	st.TermTitle = termTitle

	validKind, validCopy, errs := ValidatePrintForm(kind, copy, &st)
	if len(errs) > 0 {
		return nil, errors.New(strings.Join(errs, " "))
	}

	generatedAt := time.Now().UTC()
	if err := s.recordPrintFormGenerated(ctx, user.ID, uniID, validKind, validCopy, studentID, generatedAt); err != nil {
		return nil, errors.New("خطا در تولید فرم چاپی.")
	}
	meta := BuildPrintFormMeta(validKind, validCopy, generatedAt)
	rows := BuildPrintFormRows(validKind, validCopy, &st)
	history := s.printFormHistory(ctx, uniID, studentID, 8)
	kinds := make([]PrintFormKindMeta, 0, len(PrintFormKinds))
	for _, k := range PrintFormKinds {
		kinds = append(kinds, PrintFormKindMetas[k])
	}
	return &PrintFormData{Meta: meta, Rows: rows, History: history, Kinds: kinds}, nil
}

// recordPrintFormGenerated writes the afagh-audit-v2 hash-chain entry with
// non-sensitive details only, under the shared advisory lock.
func (s *Service) recordPrintFormGenerated(ctx context.Context, actorID, uniID int64, kind, copy string, studentID int64, generatedAt time.Time) error {
	detailsMap := map[string]any{
		"universityId":   uniID,
		"kind":           kind,
		"copy":           copy,
		"studentId":      studentID,
		"version":        PrintFormVersion,
		"generatedAtIso": generatedAt.UTC().Format("2006-01-02T15:04:05.000Z"),
	}
	detailsJSON, _ := json.Marshal(detailsMap)
	envelope, _ := json.Marshal(map[string]any{
		"auditFormat": "afagh-audit-v2",
		"data":        string(detailsJSON),
	})
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, `select pg_advisory_xact_lock(1801675111, 2)`); err != nil {
		return err
	}
	var prevHash *string
	_ = tx.QueryRow(ctx, `select hash from audit_logs order by id desc limit 1`).Scan(&prevHash)
	prev := ""
	if prevHash != nil {
		prev = *prevHash
	}
	createdAt := time.Now().UTC()
	hashInput, _ := json.Marshal([]any{
		"afagh-audit-v2", actorID, "PRINT_FORM_GENERATED", "print_form",
		studentID, string(envelope), nil,
		createdAt.Format("2006-01-02T15:04:05.000Z"), prev,
	})
	sum := sha256.Sum256(hashInput)
	_, err = tx.Exec(ctx, `
		insert into audit_logs ("actorUserId", action, "entityType", "entityId", details, "ipAddress", "createdAt", "prevHash", hash)
		values ($1,'PRINT_FORM_GENERATED','print_form',$2,$3,null,$4,$5,$6)`,
		actorID, studentID, string(envelope), createdAt, prev, hex.EncodeToString(sum[:]))
	if err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (s *Service) printFormHistory(ctx context.Context, uniID, studentID int64, limit int) *PrintFormHistory {
	if limit < 1 {
		limit = 1
	}
	if limit > 50 {
		limit = 50
	}
	var total int
	if err := s.Pool.QueryRow(ctx, `
		select count(*)::int from audit_logs
		 where action = 'PRINT_FORM_GENERATED' and "entityType" = 'print_form' and "entityId" = $1`,
		studentID).Scan(&total); err != nil {
		return nil
	}
	rows, err := s.Pool.Query(ctx, `
		select id, details, "createdAt" from audit_logs
		 where action = 'PRINT_FORM_GENERATED' and "entityType" = 'print_form' and "entityId" = $1
		 order by id desc limit $2`, studentID, limit)
	if err != nil {
		return &PrintFormHistory{Total: total, Recent: []PrintFormHistoryItem{}}
	}
	defer rows.Close()
	recent := []PrintFormHistoryItem{}
	for rows.Next() {
		var id int64
		var details *string
		var createdAt *time.Time
		if err := rows.Scan(&id, &details, &createdAt); err != nil {
			continue
		}
		d := unwrapAuditDetails(details)
		if d == nil {
			continue
		}
		if n, ok := d["universityId"].(float64); !ok || int64(n) != uniID {
			continue
		}
		if v, ok := d["studentId"]; ok && v != nil {
			if n, ok := v.(float64); !ok || int64(n) != studentID {
				continue
			}
		}
		kind, _ := d["kind"].(string)
		if strings.TrimSpace(kind) == "" {
			kind = "REGISTRATION"
		}
		copy := "OFFICIAL"
		if c, _ := d["copy"].(string); c == "UNOFFICIAL" {
			copy = "UNOFFICIAL"
		}
		version, _ := d["version"].(string)
		if strings.TrimSpace(version) == "" {
			version = PrintFormVersion
		}
		iso, _ := d["generatedAtIso"].(string)
		when, perr := time.Parse(time.RFC3339, iso)
		if perr != nil && createdAt != nil {
			when = *createdAt
			iso = when.UTC().Format("2006-01-02T15:04:05.000Z")
		}
		jalaliText := "—"
		if !when.IsZero() {
			jalaliText = jalaliDateTimeFa(when)
		} else {
			iso = ""
		}
		recent = append(recent, PrintFormHistoryItem{
			ID: id, Kind: kind, Copy: copy, Version: version,
			GeneratedAtIso: iso, GeneratedAtJalali: jalaliText,
		})
	}
	return &PrintFormHistory{Total: total, Recent: recent}
}

func unwrapAuditDetails(raw *string) map[string]any {
	if raw == nil || *raw == "" {
		return nil
	}
	var outer map[string]any
	if err := json.Unmarshal([]byte(*raw), &outer); err != nil {
		return nil
	}
	if outer["auditFormat"] == "afagh-audit-v2" {
		switch data := outer["data"].(type) {
		case string:
			var inner map[string]any
			if err := json.Unmarshal([]byte(data), &inner); err != nil {
				return nil
			}
			return inner
		case map[string]any:
			return data
		default:
			return nil
		}
	}
	return outer
}
