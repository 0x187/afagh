// ═══ Document templates (0151) — port of lib/doc-template.ts +
// lib/doc-template-server.ts. No row = coded default template; priority:
// active-university def > global def > coded default. QR source is
// configurable (AUTO/CUSTOM/NONE); QR position is chosen in the template
// itself ({{qr}} in HTML, {{%qr}} in Word).
package edu

import (
	"backend-go/internal/pii"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	qrcode "github.com/skip2/go-qrcode"

	"backend-go/internal/jalali"
	"backend-go/internal/qr"
	"backend-go/internal/session"
)

type DocKindMeta struct {
	Code              string
	Title             string
	Group             string
	DataSource        string // STUDENT | DEGREE
	Hint              string
	DefaultQrSource   string
	DefaultQrTemplate string
}

var DocKinds = []DocKindMeta{
	{Code: "ENROLLMENT_CERT", Title: "گواهی اشتغال به تحصیل", Group: "آموزشی", DataSource: "STUDENT",
		Hint:              "برای ارائه به مراجع (بانک، نظام وظیفه، …) — داده از پروندهٔ دانشجو و نیمسال جاری.",
		DefaultQrSource:   "AUTO",
		DefaultQrTemplate: "/verify-certificate/{{certificateNumber}}"},
	{Code: "GRAD_TEMP", Title: "گواهینامهٔ موقت پایان تحصیلات", Group: "فارغ‌التحصیلی", DataSource: "DEGREE",
		Hint:              "پس از تسویه و تأیید پرونده؛ جایگزین دانشنامه نیست.",
		DefaultQrSource:   "AUTO",
		DefaultQrTemplate: "/verify-degree/{{verifyCode}}"},
	{Code: "GRAD_DIPLOMA", Title: "دانشنامهٔ رسمی", Group: "فارغ‌التحصیلی", DataSource: "DEGREE",
		Hint:              "سند نهایی فارغ‌التحصیلی؛ نیازمند کد صحت وزارت علوم.",
		DefaultQrSource:   "AUTO",
		DefaultQrTemplate: "/verify-degree/{{verifyCode}}"},
	{Code: "GRAD_TRANSCRIPT", Title: "ریزنمرات رسمی", Group: "فارغ‌التحصیلی", DataSource: "DEGREE",
		Hint:              "خلاصهٔ سوابق تحصیلی برای ارائه به مراجع.",
		DefaultQrSource:   "AUTO",
		DefaultQrTemplate: "/verify-degree/{{verifyCode}}"},
}

func DocKindByCode(code string) *DocKindMeta {
	for i := range DocKinds {
		if DocKinds[i].Code == code {
			return &DocKinds[i]
		}
	}
	return nil
}

func IsDocKind(code string) bool { return DocKindByCode(code) != nil }

// DegreeTypeToKind maps issued_degrees.degreeType to a doc kind.
func DegreeTypeToKind(t string) string {
	if t == "TEMPORARY" {
		return "GRAD_TEMP"
	}
	if t == "TRANSCRIPT" {
		return "GRAD_TRANSCRIPT"
	}
	return "GRAD_DIPLOMA"
}

type DocTemplateRow struct {
	ID                   int64   `json:"id"`
	Code                 string  `json:"code"`
	Title                string  `json:"title"`
	TemplateKind         string  `json:"templateKind"`
	HasDocx              bool    `json:"hasDocx"`
	DocxFileName         *string `json:"docxFileName"`
	DocxSize             *int    `json:"docxSize"`
	DocxUpdatedAt        *string `json:"docxUpdatedAt"`
	TemplateHTML         string  `json:"templateHtml"`
	Orientation          string  `json:"orientation"`
	PaperSize            string  `json:"paperSize"`
	RequiresMinistryCode bool    `json:"requiresMinistryCode"`
	QrSource             string  `json:"qrSource"`
	QrURLTemplate        *string `json:"qrUrlTemplate"`
	IsActive             bool    `json:"isActive"`
	SortOrder            int     `json:"sortOrder"`
	UniversityID         *int64  `json:"universityId"`
	UpdatedAt            *string `json:"updatedAt"`
}

type DocTemplateView struct {
	Kind                 string          `json:"kind"`
	Label                string          `json:"label"`
	Hint                 string          `json:"hint"`
	DataSource           string          `json:"dataSource"`
	Def                  *DocTemplateRow `json:"def"`
	EffectiveTemplate    string          `json:"effectiveTemplate"`
	EffectiveKind        string          `json:"effectiveKind"`
	HasDocx              bool            `json:"hasDocx"`
	EffectiveOrientation string          `json:"effectiveOrientation"`
	RequiresMinistryCode bool            `json:"requiresMinistryCode"`
	QrSource             string          `json:"qrSource"`
	QrURLTemplate        string          `json:"qrUrlTemplate"`
	IsDefault            bool            `json:"isDefault"`
}

// ── placeholder rendering (doc-template.ts) ──

var docPlaceholderRe = regexp.MustCompile(`\{\{\s*([A-Za-z0-9_]+)\s*\}\}`)

func EscapeDocHTML(v string) string {
	r := strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;", `"`, "&quot;", "'", "&#39;")
	return r.Replace(v)
}

// RenderDocTemplate replaces {{key}} placeholders; unknown keys stay as-is,
// qr is inserted raw (it is generated SVG markup).
func RenderDocTemplate(template string, vars map[string]string) string {
	return docPlaceholderRe.ReplaceAllStringFunc(template, func(whole string) string {
		m := docPlaceholderRe.FindStringSubmatch(whole)
		v, ok := vars[m[1]]
		if !ok {
			return whole
		}
		if m[1] == "qr" {
			return v
		}
		return EscapeDocHTML(v)
	})
}

func MissingPlaceholders(template string, vars map[string]string) []string {
	seen := map[string]bool{}
	for _, m := range docPlaceholderRe.FindAllStringSubmatch(template, -1) {
		if _, ok := vars[m[1]]; !ok {
			seen[m[1]] = true
		}
	}
	out := make([]string, 0, len(seen))
	for k := range seen {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}

// SampleDocVars mirrors sampleDocVars (preview + placeholder validation).
func SampleDocVars(kind string) map[string]string {
	meta := DocKindByCode(kind)
	title := "سند رسمی"
	if meta != nil {
		title = meta.Title
	}
	return map[string]string{
		"universityName":     "دانشگاه آفاق",
		"universityLogo":     "",
		"docTitle":           title,
		"fullName":           "نام و نام خانوادگی نمونه",
		"nationalCodeMasked": "۰۰۱****۱۲۳",
		"studentCode":        "۴۰۱۲۳۴۵۶",
		"major":              "مهندسی کامپیوتر",
		"degree":             "کارشناسی پیوسته",
		"entryYear":          "۱۴۰۰",
		"gpa":                "۱۷٫۲۵",
		"passedUnits":        "۱۴۰",
		"termTitle":          "نیمسال دوم ۱۴۰۵-۱۴۰۴",
		"statusTitle":        "مشغول به تحصیل",
		"certificateNumber":  "CERT-1405-0001",
		"serialNo":           "AF-P2026-0001",
		"verifyCode":         "A1B2C3D4E5F60718293A4B5C6D7E8F90",
		"ministryCode":       "۱۲۳۴۵۶۷۸۹",
		"qrUrl":              "https://example.ac.ir/verify/0000",
		"verifyUrl":          "https://example.ac.ir/verify/0000",
		"issuedAtJalali":     "۱۴۰۵/۰۹/۱۰",
		"todayJalali":        "۱۴۰۵/۰۹/۱۰",
		"qr":                 `<div style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;font-size:8px;color:#555;border:1px dashed #999">QR</div>`,
		"signer1":            "مدیر آموزش",
		"signer2":            "معاون آموزشی",
		"signer3":            "رئیس دانشگاه",
	}
}

// ── coded default templates (doc-template.ts) ──

const docHead = `
<div style="text-align:center;line-height:1.9">
  <div style="display:flex;justify-content:space-between;align-items:flex-start;font-size:11px;color:#111">
    <div style="font-weight:700">باسمه تعالی</div>
    <div style="font-weight:700">تاریخ: {{todayJalali}}</div>
  </div>
  <div style="margin-top:6px;display:flex;align-items:center;justify-content:center;gap:10px">
    <img src="{{universityLogo}}" alt="" style="height:46px;width:46px;object-fit:contain" onerror="this.style.visibility='hidden'" />
    <div>
      <div style="font-size:12px;font-weight:800">{{universityName}}</div>
      <div style="font-size:10px;color:#444">معاونت آموزشی و تحصیلات تکمیلی</div>
    </div>
  </div>
  <div style="margin-top:10px;border-top:2px solid #111;border-bottom:1px solid #111;padding:4px 0;font-size:15px;font-weight:900">{{docTitle}}</div>
</div>`

const docFoot = `
<div style="margin-top:14px;display:flex;justify-content:space-between;align-items:flex-end;gap:8px;font-size:9px;color:#333">
  <div style="width:22mm;height:22mm;border:1px solid #bbb;display:flex;align-items:center;justify-content:center;background:#fff">{{qr}}</div>
  <div style="flex:1;text-align:center;line-height:1.9">
    <div>استعلام اصالت: <span dir="ltr" style="font-family:Tahoma">{{verifyUrl}}</span></div>
    <div>تاریخ صدور: {{issuedAtJalali}}</div>
  </div>
  <div style="width:22mm"></div>
</div>`

const docSigns = `
<table style="width:100%;margin-top:16px;border-collapse:collapse;font-size:10px;text-align:center">
  <tr>
    <td style="width:33%;padding:4px">امضاکنندهٔ ۱<br /><b>{{signer1}}</b><br /><span style="color:#666">مهر و امضا</span></td>
    <td style="width:33%;padding:4px">امضاکنندهٔ ۲<br /><b>{{signer2}}</b><br /><span style="color:#666">مهر و امضا</span></td>
    <td style="width:33%;padding:4px">امضاکنندهٔ ۳<br /><b>{{signer3}}</b><br /><span style="color:#666">مهر و امضا</span></td>
  </tr>
</table>`

func docWrap(inner string) string {
	return `
<div dir="rtl" style="font-family:Tahoma,Arial,sans-serif;color:#111;border:2px solid #111;padding:10px 12px;min-height:170mm;display:flex;flex-direction:column;justify-content:space-between;background:#fff">
  <div>` + inner + `</div>
  ` + docFoot + `
</div>`
}

const docStudentRows = `
<table style="width:100%;border-collapse:collapse;margin-top:10px;font-size:11px">
  <tr>
    <td style="border:1px solid #999;padding:5px 7px;width:22%;background:#f6f6f6;font-weight:700">نام و نام خانوادگی</td>
    <td style="border:1px solid #999;padding:5px 7px">{{fullName}}</td>
    <td style="border:1px solid #999;padding:5px 7px;width:16%;background:#f6f6f6;font-weight:700">کد ملی</td>
    <td style="border:1px solid #999;padding:5px 7px;width:20%" dir="ltr">{{nationalCodeMasked}}</td>
  </tr>
  <tr>
    <td style="border:1px solid #999;padding:5px 7px;background:#f6f6f6;font-weight:700">شمارهٔ دانشجویی</td>
    <td style="border:1px solid #999;padding:5px 7px" dir="ltr">{{studentCode}}</td>
    <td style="border:1px solid #999;padding:5px 7px;background:#f6f6f6;font-weight:700">سال ورود</td>
    <td style="border:1px solid #999;padding:5px 7px" dir="ltr">{{entryYear}}</td>
  </tr>
  <tr>
    <td style="border:1px solid #999;padding:5px 7px;background:#f6f6f6;font-weight:700">رشته</td>
    <td style="border:1px solid #999;padding:5px 7px">{{major}}</td>
    <td style="border:1px solid #999;padding:5px 7px;background:#f6f6f6;font-weight:700">مقطع</td>
    <td style="border:1px solid #999;padding:5px 7px">{{degree}}</td>
  </tr>
  <tr>
    <td style="border:1px solid #999;padding:5px 7px;background:#f6f6f6;font-weight:700">نیمسال جاری</td>
    <td style="border:1px solid #999;padding:5px 7px">{{termTitle}}</td>
    <td style="border:1px solid #999;padding:5px 7px;background:#f6f6f6;font-weight:700">وضعیت</td>
    <td style="border:1px solid #999;padding:5px 7px">{{statusTitle}}</td>
  </tr>
</table>`

const docDegreeRows = `
<table style="width:100%;border-collapse:collapse;margin-top:10px;font-size:11px">
  <tr>
    <td style="border:1px solid #999;padding:5px 7px;width:22%;background:#f6f6f6;font-weight:700">نام و نام خانوادگی</td>
    <td style="border:1px solid #999;padding:5px 7px">{{fullName}}</td>
    <td style="border:1px solid #999;padding:5px 7px;width:16%;background:#f6f6f6;font-weight:700">کد ملی</td>
    <td style="border:1px solid #999;padding:5px 7px;width:20%" dir="ltr">{{nationalCodeMasked}}</td>
  </tr>
  <tr>
    <td style="border:1px solid #999;padding:5px 7px;background:#f6f6f6;font-weight:700">شمارهٔ دانشجویی</td>
    <td style="border:1px solid #999;padding:5px 7px" dir="ltr">{{studentCode}}</td>
    <td style="border:1px solid #999;padding:5px 7px;background:#f6f6f6;font-weight:700">سال ورود</td>
    <td style="border:1px solid #999;padding:5px 7px" dir="ltr">{{entryYear}}</td>
  </tr>
  <tr>
    <td style="border:1px solid #999;padding:5px 7px;background:#f6f6f6;font-weight:700">رشته</td>
    <td style="border:1px solid #999;padding:5px 7px">{{major}}</td>
    <td style="border:1px solid #999;padding:5px 7px;background:#f6f6f6;font-weight:700">مقطع</td>
    <td style="border:1px solid #999;padding:5px 7px">{{degree}}</td>
  </tr>
  <tr>
    <td style="border:1px solid #999;padding:5px 7px;background:#f6f6f6;font-weight:700">معدل کل</td>
    <td style="border:1px solid #999;padding:5px 7px">{{gpa}}</td>
    <td style="border:1px solid #999;padding:5px 7px;background:#f6f6f6;font-weight:700">واحد گذرانده</td>
    <td style="border:1px solid #999;padding:5px 7px">{{passedUnits}}</td>
  </tr>
</table>`

const docEnrollBody = `
<p style="margin:12px 0 0;font-size:11.5px;line-height:2;text-align:justify">
  بدین‌وسیله گواهی می‌شود نامبرده در نیمسال <b>{{termTitle}}</b> در این دانشگاه در رشتهٔ
  <b>{{major}}</b> مقطع <b>{{degree}}</b> مشغول به تحصیل است و از نظر آموزشی منعی برای ادامهٔ
  تحصیل وی وجود ندارد. این گواهی صرفاً برای ارائه به مراجع ذی‌ربط صادر شده و ارزش مدرک تحصیلی ندارد.
</p>
<div style="margin-top:8px;font-size:10px;border:1px dashed #666;padding:5px 7px">
  شمارهٔ گواهی: <b dir="ltr" style="font-family:Tahoma">{{certificateNumber}}</b>
</div>`

const docTempBody = `
<p style="margin:12px 0 0;font-size:11.5px;line-height:2;text-align:justify">
  بدین‌وسیله گواهی می‌شود نامبرده با احراز شرایط آموزشی، دورهٔ تحصیلی خود را با موفقیت به پایان
  رسانده است. این گواهینامه صرفاً جهت ارائه به مراجع ذی‌ربط صادر شده و جایگزین دانشنامهٔ رسمی نیست.
</p>`

const docDiplomaBody = `
<p style="margin:12px 0 0;font-size:11.5px;line-height:2;text-align:justify">
  بدین‌وسیله گواهی می‌شود نامبرده با رعایت مقررات آموزشی و پس از احراز کلیهٔ شرایط، دورهٔ تحصیلی
  خود را با موفقیت به پایان رسانده و دانشنامهٔ رسمی وی صادر گردیده است.
</p>
<div style="margin-top:8px;font-size:10px;border:1px dashed #666;padding:5px 7px">
  کد صحت وزارت علوم (سجاد): <b dir="ltr" style="font-family:Tahoma">{{ministryCode}}</b>
</div>`

const docTranscriptBody = `
<p style="margin:12px 0 0;font-size:11.5px;line-height:2;text-align:justify">
  بدین‌وسیله گواهی می‌شود خلاصهٔ سوابق تحصیلی نامبرده به شرح زیر است. ریز نمرات تفصیلی دروس در
  پیوست همین سند ارائه می‌شود.
</p>`

func DefaultDocTemplate(kind string) string {
	switch kind {
	case "ENROLLMENT_CERT":
		return docWrap(docHead + docStudentRows + docEnrollBody + docSigns)
	case "GRAD_TEMP":
		return docWrap(docHead + docDegreeRows + docTempBody + docSigns)
	case "GRAD_TRANSCRIPT":
		return docWrap(docHead + docDegreeRows + docTranscriptBody + docSigns)
	default:
		return docWrap(docHead + docDegreeRows + docDiplomaBody + docSigns)
	}
}

// ── store ──

func normalizeOrientation(v string) string {
	if v == "landscape" {
		return "landscape"
	}
	return "portrait"
}

func normalizeQrSource(v string) string {
	if v == "CUSTOM" || v == "NONE" {
		return v
	}
	return "AUTO"
}

// optionalUniversityID mirrors the templates page: no real university means
// the global definition scope (universityId null), not an error.
func (s *Service) optionalUniversityID(ctx context.Context, user *session.User, uniCookie string) *int64 {
	id, err := s.UniversityID(ctx, user, uniCookie)
	if err != nil {
		return nil
	}
	return &id
}

func (s *Service) universityTitle(ctx context.Context, uniID *int64) string {
	if uniID == nil {
		return ""
	}
	var title *string
	if err := s.Pool.QueryRow(ctx, `select title from universities where id = $1`, *uniID).Scan(&title); err == nil && title != nil {
		return *title
	}
	return ""
}

const docTemplateCols = `id, code, title, "templateKind", ("templateDocx" is not null and coalesce("docxSize",0) > 0),
	"docxFileName", "docxSize", "docxUpdatedAt", "templateHtml", orientation, coalesce("paperSize",'A4'),
	"requiresMinistryCode", "qrSource", "qrUrlTemplate", "isActive", coalesce("sortOrder",100),
	"universityId", "updatedAt"`

type docTemplateScanner interface {
	Scan(dest ...any) error
}

func scanDocTemplateRow(sc docTemplateScanner) (*DocTemplateRow, error) {
	var r DocTemplateRow
	var hasDocx bool
	var ministry, active int
	var docxUpdatedAt, updatedAt *time.Time
	err := sc.Scan(&r.ID, &r.Code, &r.Title, &r.TemplateKind, &hasDocx,
		&r.DocxFileName, &r.DocxSize, &docxUpdatedAt, &r.TemplateHTML, &r.Orientation, &r.PaperSize,
		&ministry, &r.QrSource, &r.QrURLTemplate, &active, &r.SortOrder,
		&r.UniversityID, &updatedAt)
	if err != nil {
		return nil, err
	}
	if !IsDocKind(r.Code) {
		return nil, nil
	}
	if r.TemplateKind != "DOCX" {
		r.TemplateKind = "HTML"
	}
	r.HasDocx = hasDocx
	r.DocxUpdatedAt = timeISO(docxUpdatedAt)
	r.UpdatedAt = timeISO(updatedAt)
	r.Orientation = normalizeOrientation(r.Orientation)
	r.RequiresMinistryCode = ministry == 1
	r.QrSource = normalizeQrSource(r.QrSource)
	r.IsActive = active == 1
	return &r, nil
}

func (s *Service) listDocTemplates(ctx context.Context, uniID *int64) ([]*DocTemplateRow, error) {
	rows, err := s.Pool.Query(ctx, `
		select `+docTemplateCols+` from doc_template_defs
		 where ($1::bigint is null and "universityId" is null)
		    or ($1::bigint is not null and ("universityId" = $1 or "universityId" is null))
		 order by coalesce("sortOrder",100), id`, uniID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []*DocTemplateRow
	for rows.Next() {
		r, err := scanDocTemplateRow(rows)
		if err != nil {
			return nil, err
		}
		if r != nil {
			out = append(out, r)
		}
	}
	return out, rows.Err()
}

type DocTemplatesData struct {
	Views          []DocTemplateView `json:"views"`
	UniversityID   *int64            `json:"universityId"`
	UniversityName string            `json:"universityName"`
}

func (s *Service) DocTemplateViews(ctx context.Context, user *session.User, uniCookie string) (*DocTemplatesData, error) {
	uniID := s.optionalUniversityID(ctx, user, uniCookie)
	views, err := s.docTemplateViews(ctx, uniID)
	if err != nil {
		return nil, err
	}
	return &DocTemplatesData{Views: views, UniversityID: uniID, UniversityName: s.universityTitle(ctx, uniID)}, nil
}

func (s *Service) docTemplateViews(ctx context.Context, uniID *int64) ([]DocTemplateView, error) {
	rows, err := s.listDocTemplates(ctx, uniID)
	if err != nil {
		return nil, err
	}
	views := make([]DocTemplateView, 0, len(DocKinds))
	for _, meta := range DocKinds {
		var own, global *DocTemplateRow
		for _, r := range rows {
			if r.Code != meta.Code {
				continue
			}
			if uniID != nil && r.UniversityID != nil && *r.UniversityID == *uniID {
				own = r
			}
			if r.UniversityID == nil {
				global = r
			}
		}
		def := own
		if def == nil {
			def = global
		}
		v := DocTemplateView{
			Kind: meta.Code, Label: meta.Title, Hint: meta.Hint, DataSource: meta.DataSource,
			Def: def, EffectiveTemplate: DefaultDocTemplate(meta.Code), EffectiveKind: "HTML",
			EffectiveOrientation: "portrait",
			RequiresMinistryCode: meta.Code == "GRAD_DIPLOMA",
			QrSource:             meta.DefaultQrSource,
			QrURLTemplate:        meta.DefaultQrTemplate,
			IsDefault:            def == nil,
		}
		if def != nil {
			v.EffectiveTemplate = def.TemplateHTML
			if def.TemplateKind == "DOCX" && def.HasDocx {
				v.EffectiveKind = "DOCX"
			}
			v.HasDocx = def.HasDocx
			v.EffectiveOrientation = def.Orientation
			v.RequiresMinistryCode = def.RequiresMinistryCode
			v.QrSource = def.QrSource
			if def.QrURLTemplate != nil && *def.QrURLTemplate != "" {
				v.QrURLTemplate = *def.QrURLTemplate
			}
		}
		views = append(views, v)
	}
	return views, nil
}

type EffectiveDocTemplate struct {
	Template             string
	Kind                 string // HTML | DOCX
	HasDocx              bool
	Orientation          string
	RequiresMinistryCode bool
	QrSource             string
	QrURLTemplate        string
	Title                string
	Source               string // UNIVERSITY | GLOBAL | DEFAULT
}

func (s *Service) effectiveDocTemplate(ctx context.Context, kind string, uniID *int64) (*EffectiveDocTemplate, error) {
	var uniArg int64 = -1
	if uniID != nil {
		uniArg = *uniID
	}
	row, err := scanDocTemplateRow(s.Pool.QueryRow(ctx, `
		select `+docTemplateCols+` from doc_template_defs
		 where code = $1 and "isActive" = 1
		 order by case when "universityId" = $2 then 0 when "universityId" is null then 1 else 2 end, id
		 limit 1`, kind, uniArg))
	meta := DocKindByCode(kind)
	if err == nil && row != nil {
		// A def of another university (case 2) must not leak: reference query
		// orders it last but still returns it when nothing else exists.
		// Keep reference behavior only for own/global rows.
		if row.UniversityID == nil || (uniID != nil && *row.UniversityID == *uniID) {
			qrTpl := meta.DefaultQrTemplate
			if row.QrURLTemplate != nil && *row.QrURLTemplate != "" {
				qrTpl = *row.QrURLTemplate
			}
			title := row.Title
			if title == "" {
				title = meta.Title
			}
			kindEff := "HTML"
			if row.TemplateKind == "DOCX" && row.HasDocx {
				kindEff = "DOCX"
			}
			source := "GLOBAL"
			if row.UniversityID != nil {
				source = "UNIVERSITY"
			}
			return &EffectiveDocTemplate{
				Template: row.TemplateHTML, Kind: kindEff, HasDocx: row.HasDocx,
				Orientation: row.Orientation, RequiresMinistryCode: row.RequiresMinistryCode,
				QrSource: row.QrSource, QrURLTemplate: qrTpl, Title: title, Source: source,
			}, nil
		}
	}
	return &EffectiveDocTemplate{
		Template: DefaultDocTemplate(kind), Kind: "HTML", Orientation: "portrait",
		RequiresMinistryCode: kind == "GRAD_DIPLOMA",
		QrSource:             meta.DefaultQrSource, QrURLTemplate: meta.DefaultQrTemplate,
		Title: meta.Title, Source: "DEFAULT",
	}, nil
}

type SaveDocTemplateInput struct {
	Kind                 string `json:"kind"`
	Title                string `json:"title"`
	TemplateHTML         string `json:"templateHtml"`
	TemplateKind         string `json:"templateKind"`
	QrSource             string `json:"qrSource"`
	QrURLTemplate        string `json:"qrUrlTemplate"`
	Orientation          string `json:"orientation"`
	RequiresMinistryCode bool   `json:"requiresMinistryCode"`
	IsActive             *bool  `json:"isActive"`
}

const maxDocTemplate = 60_000

func validateDocTemplate(in SaveDocTemplateInput) (title, template, templateKind, qrSource, qrTpl string, err error) {
	if !IsDocKind(in.Kind) {
		return "", "", "", "", "", errors.New("نوع سند نامعتبر است.")
	}
	title = strings.TrimSpace(in.Title)
	if utf8.RuneCountInString(title) < 3 {
		return "", "", "", "", "", errors.New("عنوان سند باید حداقل ۳ نویسه باشد.")
	}
	if utf8.RuneCountInString(title) > 150 {
		return "", "", "", "", "", errors.New("عنوان سند حداکثر ۱۵۰ نویسه است.")
	}
	templateKind = "HTML"
	if in.TemplateKind == "DOCX" {
		templateKind = "DOCX"
	}
	template = in.TemplateHTML
	if utf8.RuneCountInString(template) > maxDocTemplate {
		return "", "", "", "", "", errors.New("بدنهٔ قالب بیش از حد بزرگ است (سقف ۶۰ هزار نویسه).")
	}
	qrSource = normalizeQrSource(in.QrSource)
	qrTpl = strings.TrimSpace(in.QrURLTemplate)
	if r := []rune(qrTpl); len(r) > 500 {
		qrTpl = string(r[:500])
	}
	if qrSource == "CUSTOM" {
		if qrTpl == "" {
			return "", "", "", "", "", errors.New("در حالت «نشانی سفارشی»، الگوی نشانی QR الزامی است.")
		}
		if !docPlaceholderRe.MatchString(qrTpl) {
			return "", "", "", "", "", errors.New("الگوی نشانی QR باید حداقل یک placeholder داشته باشد (مثل {{verifyCode}}).")
		}
		if unknown := MissingPlaceholders(qrTpl, SampleDocVars(in.Kind)); len(unknown) > 0 {
			return "", "", "", "", "", fmt.Errorf("الگوی QR شامل placeholder ناشناخته است: %s", strings.Join(unknown, "، "))
		}
	}
	if templateKind == "HTML" {
		if strings.TrimSpace(template) == "" {
			return "", "", "", "", "", errors.New("بدنهٔ قالب نمی‌تواند خالی باشد.")
		}
		if !docPlaceholderRe.MatchString(template) {
			return "", "", "", "", "", errors.New("قالب باید حداقل یک placeholder داشته باشد (مثل {{fullName}}).")
		}
		if unknown := MissingPlaceholders(template, SampleDocVars(in.Kind)); len(unknown) > 0 {
			return "", "", "", "", "", fmt.Errorf("قالب شامل placeholder ناشناخته است: %s", strings.Join(unknown, "، "))
		}
	}
	return title, template, templateKind, qrSource, qrTpl, nil
}

func (s *Service) findDocTemplateDef(ctx context.Context, kind string, uniID *int64) (*DocTemplateRow, error) {
	row, err := scanDocTemplateRow(s.Pool.QueryRow(ctx, `
		select `+docTemplateCols+` from doc_template_defs
		 where code = $1 and (("universityId" is null and $2::bigint is null) or "universityId" = $2)
		 limit 1`, kind, uniID))
	if err != nil {
		return nil, nil // no row
	}
	return row, nil
}

func (s *Service) saveDocTemplate(ctx context.Context, in SaveDocTemplateInput, userID int64, uniID *int64) error {
	title, template, templateKind, qrSource, qrTpl, err := validateDocTemplate(in)
	if err != nil {
		return err
	}
	orientation := normalizeOrientation(in.Orientation)
	active := 1
	if in.IsActive != nil && !*in.IsActive {
		active = 0
	}
	ministry := 0
	if in.RequiresMinistryCode {
		ministry = 1
	}
	existing, _ := s.findDocTemplateDef(ctx, in.Kind, uniID)
	effectiveHTML := template
	if strings.TrimSpace(effectiveHTML) == "" {
		if existing != nil && existing.TemplateHTML != "" {
			effectiveHTML = existing.TemplateHTML
		} else {
			effectiveHTML = DefaultDocTemplate(in.Kind)
		}
	}
	var qrTplArg *string
	if qrTpl != "" {
		qrTplArg = &qrTpl
	}
	if existing != nil {
		_, err = s.Pool.Exec(ctx, `
			update doc_template_defs set title=$2, "templateHtml"=$3, "templateKind"=$4,
			  "qrSource"=$5, "qrUrlTemplate"=$6, orientation=$7, "requiresMinistryCode"=$8,
			  "isActive"=$9, "updatedByUserId"=$10, "updatedAt"=now()
			 where id=$1`,
			existing.ID, title, effectiveHTML, templateKind, qrSource, qrTplArg,
			orientation, ministry, active, userID)
		return err
	}
	_, err = s.Pool.Exec(ctx, `
		insert into doc_template_defs (code, title, "templateHtml", "templateKind", "qrSource",
		  "qrUrlTemplate", orientation, "requiresMinistryCode", "isActive", "updatedByUserId", "universityId")
		values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
		in.Kind, title, effectiveHTML, templateKind, qrSource, qrTplArg,
		orientation, ministry, active, userID, uniID)
	return err
}

func (s *Service) SaveDocTemplate(ctx context.Context, user *session.User, uniCookie string, in SaveDocTemplateInput) (*DocTemplatesData, error) {
	if !IsDocKind(in.Kind) {
		return nil, errors.New("نوع سند نامعتبر است.")
	}
	uniID := s.optionalUniversityID(ctx, user, uniCookie)
	if err := s.saveDocTemplate(ctx, in, user.ID, uniID); err != nil {
		return nil, err
	}
	return s.DocTemplateViews(ctx, user, uniCookie)
}

func (s *Service) ResetDocTemplate(ctx context.Context, user *session.User, uniCookie, kind string) (*DocTemplatesData, error) {
	meta := DocKindByCode(kind)
	if meta == nil {
		return nil, errors.New("نوع سند نامعتبر است.")
	}
	uniID := s.optionalUniversityID(ctx, user, uniCookie)
	active := true
	in := SaveDocTemplateInput{
		Kind: kind, Title: meta.Title, TemplateHTML: DefaultDocTemplate(kind),
		TemplateKind: "HTML", QrSource: meta.DefaultQrSource, QrURLTemplate: meta.DefaultQrTemplate,
		Orientation: "portrait", RequiresMinistryCode: kind == "GRAD_DIPLOMA", IsActive: &active,
	}
	if err := s.saveDocTemplate(ctx, in, user.ID, uniID); err != nil {
		return nil, err
	}
	return s.DocTemplateViews(ctx, user, uniCookie)
}

func (s *Service) ToggleDocTemplate(ctx context.Context, user *session.User, uniCookie, kind string, isActive bool) (*DocTemplatesData, error) {
	if !IsDocKind(kind) {
		return nil, errors.New("نوع سند نامعتبر است.")
	}
	uniID := s.optionalUniversityID(ctx, user, uniCookie)
	views, err := s.docTemplateViews(ctx, uniID)
	if err != nil {
		return nil, err
	}
	var view *DocTemplateView
	for i := range views {
		if views[i].Kind == kind {
			view = &views[i]
		}
	}
	if view == nil {
		return nil, errors.New("نوع سند یافت نشد.")
	}
	if view.Def == nil {
		return nil, errors.New("برای این نوع سند تعریفی ذخیره نشده است؛ ابتدا ذخیره کنید.")
	}
	qrTpl := ""
	if view.Def.QrURLTemplate != nil {
		qrTpl = *view.Def.QrURLTemplate
	}
	in := SaveDocTemplateInput{
		Kind: kind, Title: view.Def.Title, TemplateHTML: view.Def.TemplateHTML,
		TemplateKind: view.Def.TemplateKind, QrSource: view.Def.QrSource, QrURLTemplate: qrTpl,
		Orientation: view.Def.Orientation, RequiresMinistryCode: view.Def.RequiresMinistryCode,
		IsActive: &isActive,
	}
	if err := s.saveDocTemplate(ctx, in, user.ID, uniID); err != nil {
		return nil, err
	}
	return s.DocTemplateViews(ctx, user, uniCookie)
}

func (s *Service) SaveDocxTemplate(ctx context.Context, user *session.User, uniCookie, kind string, buf []byte, fileName string) error {
	meta := DocKindByCode(kind)
	if meta == nil {
		return errors.New("نوع سند نامعتبر است.")
	}
	uniID := s.optionalUniversityID(ctx, user, uniCookie)
	if r := []rune(fileName); len(r) > 200 {
		fileName = string(r[:200])
	}
	if fileName == "" {
		fileName = "template.docx"
	}
	existing, _ := s.findDocTemplateDef(ctx, kind, uniID)
	if existing != nil {
		_, err := s.Pool.Exec(ctx, `
			update doc_template_defs set "templateKind"='DOCX', "templateDocx"=$2,
			  "docxFileName"=$3, "docxSize"=$4, "docxUpdatedAt"=now(), "isActive"=1,
			  "updatedByUserId"=$5, "updatedAt"=now() where id=$1`,
			existing.ID, buf, fileName, len(buf), user.ID)
		return err
	}
	ministry := 0
	if kind == "GRAD_DIPLOMA" {
		ministry = 1
	}
	_, err := s.Pool.Exec(ctx, `
		insert into doc_template_defs (code, title, "templateHtml", "templateKind", "templateDocx",
		  "docxFileName", "docxSize", "docxUpdatedAt", "qrSource", "qrUrlTemplate",
		  "requiresMinistryCode", "isActive", "updatedByUserId", "universityId")
		values ($1,$2,$3,'DOCX',$4,$5,$6,now(),$7,$8,$9,1,$10,$11)`,
		kind, meta.Title, DefaultDocTemplate(kind), buf, fileName, len(buf),
		meta.DefaultQrSource, meta.DefaultQrTemplate, ministry, user.ID, uniID)
	return err
}

type LoadedDocx struct {
	Buffer               []byte
	FileName             string
	RequiresMinistryCode bool
}

func (s *Service) LoadDocxTemplate(ctx context.Context, user *session.User, uniCookie, kind string) (*LoadedDocx, error) {
	uniID := s.optionalUniversityID(ctx, user, uniCookie)
	var uniArg int64 = -1
	if uniID != nil {
		uniArg = *uniID
	}
	rows, err := s.Pool.Query(ctx, `
		select "templateKind", "templateDocx", "docxFileName", coalesce("docxSize",0),
		       "requiresMinistryCode", "universityId"
		  from doc_template_defs where code = $1 and "isActive" = 1
		 order by case when "universityId" = $2 then 0 when "universityId" is null then 1 else 2 end, id`,
		kind, uniArg)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var templateKind string
		var buf []byte
		var fileName *string
		var size, ministry int
		var rowUni *int64
		if err := rows.Scan(&templateKind, &buf, &fileName, &size, &ministry, &rowUni); err != nil {
			return nil, err
		}
		if rowUni != nil && (uniID == nil || *rowUni != *uniID) {
			continue
		}
		if templateKind == "DOCX" && len(buf) > 0 && size > 0 {
			name := kind + ".docx"
			if fileName != nil && *fileName != "" {
				name = *fileName
			}
			return &LoadedDocx{Buffer: buf, FileName: name, RequiresMinistryCode: ministry == 1}, nil
		}
	}
	return nil, rows.Err()
}

// ── document data ──

var docStatusLabels = map[string]string{
	"ACTIVE": "مشغول به تحصیل", "GRADUATED": "فارغ‌التحصیل", "SUSPENDED": "مهمان/معلق",
	"WITHDRAWN": "انصراف", "EXPELLED": "اخراج", "TRANSFERRED": "انتقال", "NO_SHOW": "عدم مراجعه",
}

func jalaliDateFa(t time.Time) string {
	j := jalali.ToJalaliFromTime(t)
	return jalali.FaDigits(fmt.Sprintf("%d/%02d/%02d", j.Y, j.M, j.D))
}

// settingWithEnv mirrors settings.ts: DB → AFAGH_<KEY> env → default.
func (s *Service) settingWithEnv(ctx context.Context, key, def string) string {
	var v *string
	if err := s.Pool.QueryRow(ctx, `select value from system_settings where "key" = $1`, key).Scan(&v); err == nil && v != nil && *v != "" {
		return *v
	}
	if env := os.Getenv("AFAGH_" + key); env != "" {
		return env
	}
	if env := os.Getenv(key); env != "" {
		return env
	}
	return def
}

func (s *Service) publicBaseURL(ctx context.Context) string {
	return strings.TrimRight(s.settingWithEnv(ctx, "PUBLIC_BASE_URL", "http://localhost:8080"), "/")
}

// docBrand mirrors getReportPrintBrand('degree', uniId). Note: 'degree' has
// no SIGNER_KEYS entry in the reference, so signers always fall back to the
// coded defaults in buildDocVars.
func (s *Service) docBrand(ctx context.Context, uniID *int64) (title, logo string) {
	if uniID != nil {
		var t, l *string
		if err := s.Pool.QueryRow(ctx, `select title, "logoUrl" from universities where id = $1`, *uniID).Scan(&t, &l); err == nil {
			if t != nil {
				title = strings.TrimSpace(*t)
			}
			if l != nil {
				logo = strings.TrimSpace(*l)
			}
		}
	}
	if title == "" {
		title = strings.TrimSpace(s.settingWithEnv(ctx, "UNIVERSITY_NAME", "دانشگاه آفاق"))
	}
	if title == "" {
		title = "سامانه جامع آفاق"
	}
	if logo == "" {
		logo = strings.TrimSpace(s.settingWithEnv(ctx, "UNIVERSITY_LOGO", ""))
	}
	return title, logo
}

func (s *Service) resolveQrURL(ctx context.Context, kind string, def *EffectiveDocTemplate, vars map[string]string) string {
	if def.QrSource == "NONE" {
		return ""
	}
	tpl := DocKindByCode(kind).DefaultQrTemplate
	if def.QrSource == "CUSTOM" {
		tpl = def.QrURLTemplate
	}
	if strings.TrimSpace(tpl) == "" {
		return ""
	}
	path := strings.TrimSpace(RenderDocTemplate(tpl, vars))
	if path == "" {
		return ""
	}
	if strings.HasPrefix(strings.ToLower(path), "http://") || strings.HasPrefix(strings.ToLower(path), "https://") {
		return path
	}
	base := s.publicBaseURL(ctx)
	if strings.HasPrefix(path, "/") {
		return base + path
	}
	return base + "/" + path
}

type IssuedDegree struct {
	ID                       int64
	StudentID                int64
	DegreeType               string
	SerialNo                 string
	VerifyCode               string
	MinistryVerificationCode *string
	Snapshot                 map[string]any
	IssuedAt                 *time.Time
	UniversityID             *int64
	RevokedAt                *time.Time
	RevokeReason             *string
}

func (s *Service) LoadIssuedDegree(ctx context.Context, degreeID int64, uniID *int64) (*IssuedDegree, error) {
	var d IssuedDegree
	var snapshot []byte
	err := s.Pool.QueryRow(ctx, `
		select id, "studentId", "degreeType", "serialNo", "verifyCode",
		       "ministryVerificationCode", snapshot, "issuedAt", "universityId",
		       "revokedAt", "revokeReason"
		  from issued_degrees where id = $1`, degreeID).
		Scan(&d.ID, &d.StudentID, &d.DegreeType, &d.SerialNo, &d.VerifyCode,
			&d.MinistryVerificationCode, &snapshot, &d.IssuedAt, &d.UniversityID,
			&d.RevokedAt, &d.RevokeReason)
	if err != nil {
		return nil, nil
	}
	if d.UniversityID != nil && uniID != nil && *d.UniversityID != *uniID {
		return nil, nil
	}
	if len(snapshot) > 0 {
		_ = json.Unmarshal(snapshot, &d.Snapshot)
	}
	if d.Snapshot == nil {
		d.Snapshot = map[string]any{}
	}
	return &d, nil
}

func snapString(snap map[string]any, key string) string {
	v, ok := snap[key]
	if !ok || v == nil {
		return "—"
	}
	switch t := v.(type) {
	case string:
		if t == "" {
			return "—"
		}
		return t
	case float64:
		return strconv.FormatFloat(t, 'f', -1, 64)
	default:
		return fmt.Sprint(t)
	}
}

type BuiltDoc struct {
	Vars  map[string]string
	QrURL string
	Def   *EffectiveDocTemplate
}

// BuildDocVars mirrors buildDocVars: degree snapshot or student record.
func (s *Service) BuildDocVars(ctx context.Context, kind string, uniID *int64, degree *IssuedDegree, studentID int64, certificateNumber string) (*BuiltDoc, error) {
	def, err := s.effectiveDocTemplate(ctx, kind, uniID)
	if err != nil {
		return nil, err
	}
	uniTitle, uniLogo := s.docBrand(ctx, uniID)
	vars := map[string]string{
		"universityName": uniTitle,
		"universityLogo": uniLogo,
		"docTitle":       def.Title,
		"signer1":        "مدیر آموزش",
		"signer2":        "معاون آموزشی و تحصیلات تکمیلی",
		"signer3":        "رئیس دانشگاه",
		"todayJalali":    jalaliDateFa(time.Now()),
	}
	if degree != nil {
		snap := degree.Snapshot
		gpa := "—"
		if v, ok := snap["gpa"]; ok && v != nil {
			if f, ok := v.(float64); ok {
				gpa = jalali.FaDigits(strconv.FormatFloat(f, 'f', 2, 64))
			} else {
				gpa = jalali.FaDigits(fmt.Sprint(v))
			}
		}
		ministry := "—"
		if degree.MinistryVerificationCode != nil && *degree.MinistryVerificationCode != "" {
			ministry = jalali.FaDigits(*degree.MinistryVerificationCode)
		}
		issuedAt := time.Now()
		if degree.IssuedAt != nil {
			issuedAt = *degree.IssuedAt
		}
		vars["fullName"] = snapString(snap, "fullName")
		vars["nationalCodeMasked"] = jalali.FaDigits(snapString(snap, "nationalCodeMasked"))
		vars["studentCode"] = jalali.FaDigits(snapString(snap, "studentCode"))
		vars["major"] = snapString(snap, "major")
		vars["degree"] = snapString(snap, "degree")
		vars["entryYear"] = jalali.FaDigits(snapString(snap, "entryYear"))
		vars["gpa"] = gpa
		vars["passedUnits"] = jalali.FaDigits(snapString(snap, "passedUnits"))
		vars["serialNo"] = degree.SerialNo
		vars["verifyCode"] = degree.VerifyCode
		vars["ministryCode"] = ministry
		vars["issuedAtJalali"] = jalaliDateFa(issuedAt)
	} else if studentID > 0 {
		var studentCode, status, firstName, lastName string
		var entryYear *int
		var studentUni *int64
		var nationalCode, majorName, degreeTitle *string
		err := s.Pool.QueryRow(ctx, `
			select coalesce(st."studentCode",''), st."entryYear", coalesce(st.status,''),
			       st."universityId", u."firstName", u."lastName", u."nationalCodeEnc",
			       m.name, d.title
			  from students st
			  join users u on u.id = st."userId"
			  left join majors m on m.id = st."majorId"
			  left join degree_level_configs d on d.id = st."degreeLevelId"
			 where st.id = $1`, studentID).
			Scan(&studentCode, &entryYear, &status, &studentUni, &firstName, &lastName,
				pii.ScanCode(&nationalCode), &majorName, &degreeTitle)
		if err != nil || (studentUni != nil && uniID != nil && *studentUni != *uniID) {
			return nil, errors.New("دانشجو یافت نشد یا به دانشگاه فعال تعلق ندارد.")
		}
		var termTitle *string
		_ = s.Pool.QueryRow(ctx, `
			select title from academic_terms
			 where ($1::bigint is null or "universityId" = $1) and "isCurrent" = 1
			 order by "sortOrder" desc limit 1`, uniID).Scan(&termTitle)
		term := "—"
		if termTitle != nil && *termTitle != "" {
			term = *termTitle
		}
		certNo := strings.TrimSpace(certificateNumber)
		if certNo == "" {
			var cert, tracking *string
			_ = s.Pool.QueryRow(ctx, `
				select "certificateNumber", "trackingCode" from student_requests
				 where "studentId" = $1 order by id desc limit 1`, studentID).Scan(&cert, &tracking)
			if cert != nil {
				certNo = strings.TrimSpace(*cert)
			}
			if certNo == "" && tracking != nil {
				certNo = strings.TrimSpace(*tracking)
			}
		}
		if certNo == "" {
			certNo = "—"
		}
		nc := ""
		if nationalCode != nil {
			nc = *nationalCode
		}
		nc = regexp.MustCompile(`^(\d{3})\d{4}(\d{3})$`).ReplaceAllString(nc, "$1****$2")
		major, degreeT := "—", "—"
		if majorName != nil && *majorName != "" {
			major = *majorName
		}
		if degreeTitle != nil && *degreeTitle != "" {
			degreeT = *degreeTitle
		}
		entry := "—"
		if entryYear != nil {
			entry = jalali.FaDigits(strconv.Itoa(*entryYear))
		}
		statusTitle := docStatusLabels[status]
		if statusTitle == "" {
			statusTitle = status
		}
		vars["fullName"] = strings.TrimSpace(firstName + " " + lastName)
		vars["nationalCodeMasked"] = nc
		vars["studentCode"] = jalali.FaDigits(studentCode)
		vars["major"] = major
		vars["degree"] = degreeT
		vars["entryYear"] = entry
		vars["termTitle"] = term
		vars["statusTitle"] = statusTitle
		vars["certificateNumber"] = certNo
		vars["issuedAtJalali"] = jalaliDateFa(time.Now())
		vars["gpa"] = "—"
		vars["passedUnits"] = "—"
	} else {
		return nil, errors.New("برای ساخت سند، مدرک یا دانشجو لازم است.")
	}

	qrURL := s.resolveQrURL(ctx, kind, def, vars)
	svg := ""
	if qrURL != "" {
		if raw, err := qr.SVG(qrURL, qr.Options{Size: 128, Level: "M"}); err == nil {
			svg = regexp.MustCompile(`width="[^"]*"\s*height="[^"]*"`).
				ReplaceAllString(raw, `width="100%" height="100%"`)
		}
	}
	vars["qrUrl"] = qrURL
	vars["verifyUrl"] = qrURL
	vars["qr"] = svg
	return &BuiltDoc{Vars: vars, QrURL: qrURL, Def: def}, nil
}

// QrPNG mirrors qrPngBuffer (240px, margin 2, level M).
func QrPNG(url string) []byte {
	if url == "" {
		return nil
	}
	code, err := qrcode.New(url, qrcode.Medium)
	if err != nil {
		return nil
	}
	png, err := code.PNG(240)
	if err != nil {
		return nil
	}
	return png
}

func (s *Service) FindStudentIDByCode(ctx context.Context, user *session.User, uniCookie, code string) int64 {
	clean := strings.TrimSpace(code)
	if clean == "" {
		return 0
	}
	uniID := s.optionalUniversityID(ctx, user, uniCookie)
	var id int64
	var studentUni *int64
	err := s.Pool.QueryRow(ctx, `select id, "universityId" from students where "studentCode" = $1 limit 1`, clean).
		Scan(&id, &studentUni)
	if err != nil {
		return 0
	}
	if studentUni != nil && uniID != nil && *studentUni != *uniID {
		return 0
	}
	return id
}

// StudentDocPrint is the print-page payload for STUDENT-source kinds.
type StudentDocPrint struct {
	Kind        string            `json:"kind"`
	Title       string            `json:"title"`
	Hint        string            `json:"hint"`
	DataSource  string            `json:"dataSource"`
	StudentID   int64             `json:"studentId"`
	NotFound    bool              `json:"notFound"`
	HTML        string            `json:"html"`
	IsDocx      bool              `json:"isDocx"`
	Orientation string            `json:"orientation"`
	Source      string            `json:"source"`
	QrURL       string            `json:"qrUrl"`
	Vars        map[string]string `json:"vars"`
	Issuer      *PrintIssuer      `json:"issuer"`
}

func (s *Service) StudentDocPrintData(ctx context.Context, user *session.User, uniCookie, kind string, studentID int64, studentCode string) (*StudentDocPrint, error) {
	meta := DocKindByCode(kind)
	if meta == nil {
		return nil, errors.New("نوع سند نامعتبر است.")
	}
	out := &StudentDocPrint{Kind: kind, Title: meta.Title, Hint: meta.Hint, DataSource: meta.DataSource, Issuer: PrintIssuerOf(user)}
	if meta.DataSource != "STUDENT" {
		return out, nil
	}
	if studentID <= 0 && studentCode != "" {
		studentID = s.FindStudentIDByCode(ctx, user, uniCookie, studentCode)
		if studentID <= 0 {
			out.NotFound = true
			return out, nil
		}
	}
	out.StudentID = studentID
	if studentID <= 0 {
		return out, nil
	}
	uniID := s.optionalUniversityID(ctx, user, uniCookie)
	built, err := s.BuildDocVars(ctx, kind, uniID, nil, studentID, "")
	if err != nil {
		return nil, err
	}
	out.IsDocx = built.Def.Kind == "DOCX" && built.Def.HasDocx
	out.Orientation = built.Def.Orientation
	out.Source = built.Def.Source
	out.QrURL = built.QrURL
	out.Vars = built.Vars
	if !out.IsDocx {
		out.HTML = RenderDocTemplate(built.Def.Template, built.Vars)
	}
	return out, nil
}

// BuildDocVarsForStudent resolves the optional university then builds vars.
func (s *Service) BuildDocVarsForStudent(ctx context.Context, user *session.User, uniCookie, kind string, studentID int64) (*BuiltDoc, error) {
	return s.BuildDocVars(ctx, kind, s.optionalUniversityID(ctx, user, uniCookie), nil, studentID, "")
}
