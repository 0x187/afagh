// Printable short-course certificate — port of buildCertificateHtml
// (lib/certificate-engine.ts), which had no caller in Next. The header
// shows UNIVERSITY_NAME and, only when set, UNIVERSITY_NAME_EN +
// "Continuing Education Center". The displayed SHA-256 prefix is the
// stored verificationHash (no salt recomputation); the national ID is
// masked; every interpolated value is HTML-escaped.
package admin

import (
	"context"
	"errors"
	"fmt"
	"html"
	"net/url"
	"strconv"
	"strings"

	"backend-go/internal/qr"
	"backend-go/internal/session"
)

type certificateData struct {
	CertCode         string
	LearnerName      string
	NationalIDMasked string
	CourseName       string
	DurationHours    int
	InstructorName   string
	Grade            float64
	IssueDate        string
	VerificationHash string
	UniversityName   string
	UniversityNameEn string
	VerifyURL        string
	Revoked          bool
}

func maskNationalID(id string) string {
	id = strings.TrimSpace(id)
	if len(id) <= 4 {
		return "****"
	}
	return id[:3] + "****" + id[len(id)-1:]
}

// buildCertificateHTML renders the A4-landscape certificate document.
func buildCertificateHTML(d certificateData) string {
	esc := html.EscapeString
	enBlock := ""
	if strings.TrimSpace(d.UniversityNameEn) != "" {
		enBlock = fmt.Sprintf(`<h4>%s</h4><p style="font-size: 11px; color: #64748b;">Continuing Education Center</p>`,
			esc(d.UniversityNameEn))
	}
	qrSVG := ""
	if svg, err := qr.SVG(d.VerifyURL, qr.Options{Level: "M", Size: 120, Margin: 4}); err == nil {
		qrSVG = svg
	}
	hashPrefix := d.VerificationHash
	if len(hashPrefix) > 20 {
		hashPrefix = hashPrefix[:20]
	}
	revoked := ""
	if d.Revoked {
		revoked = `<div style="color:#b91c1c;font-weight:900;text-align:center;font-size:20px;">این گواهینامه باطل شده است</div>`
	}
	grade := strconv.FormatFloat(d.Grade, 'f', -1, 64)
	return fmt.Sprintf(`<!DOCTYPE html>
<html dir="rtl" lang="fa">
<head>
<meta charset="UTF-8" />
<title>گواهینامه %s</title>
<style>
@page { size: A4 landscape; margin: 0; }
body { margin:0; padding:40px; font-family:'Vazirmatn','Tahoma',sans-serif; background:#f8fafc; color:#0f172a; box-sizing:border-box; width:297mm; height:210mm; }
.cert-card { border:12px double #1e1b4b; border-radius:24px; background:#fff; padding:40px 60px; height:calc(100%% - 80px); display:flex; flex-direction:column; justify-content:space-between; }
.header { display:flex; justify-content:space-between; align-items:center; border-bottom:2px solid #e2e8f0; padding-bottom:20px; }
.title { font-size:28px; font-weight:900; color:#1e1b4b; text-align:center; margin-top:15px; }
.body-text { font-size:18px; line-height:2.2; text-align:justify; margin:20px 0; }
.highlight { color:#1e1b4b; font-weight:bold; text-decoration:underline #f59e0b 3px; }
.footer { display:flex; justify-content:space-between; align-items:center; border-top:2px solid #e2e8f0; padding-top:20px; }
.qr-box { text-align:center; font-size:11px; font-family:monospace; }
.qr-box svg { width:120px; height:120px; display:block; margin:0 auto; }
</style>
</head>
<body>
<div class="cert-card">
<div class="header">
<div><h3>%s</h3><p style="font-size:12px;color:#64748b;">مرکز آموزش‌های تخصصی و آزاد</p></div>
<div style="font-size:32px;font-weight:bold;color:#1e1b4b;">%s</div>
<div style="text-align:left;font-family:sans-serif;" dir="ltr">%s</div>
</div>
<div class="title">گواهینـامـه پـایـان دوره تـخصـصی</div>
%s
<div class="body-text">
بدین‌وسیله گواهی می‌شود سرکار خانم / جناب آقای <span class="highlight">%s</span> با شماره ملی <span style="font-family:monospace;">%s</span>، دوره آموزشی و مهارتی <span class="highlight">«%s»</span> به مدت <b>%d ساعت</b> را با تدریس استاد محترم <b>%s</b> با موفقیت و نمره نهایی <b style="color:#059669;">%s از ۲۰</b> به پایان رسانده است.
</div>
<div class="footer">
<div style="text-align:center;"><p style="font-weight:bold;">مدرس دوره</p><p style="font-size:14px;color:#1e1b4b;margin-top:10px;">%s</p></div>
<div class="qr-box">%s<p style="margin-top:5px;">کد رهگیری: <b>%s</b></p><p style="font-size:8px;color:#94a3b8;">SHA-256: %s...</p><p style="font-size:10px;">تاریخ صدور: %s</p></div>
<div style="text-align:center;"><p style="font-weight:bold;">رئیس مرکز آموزش‌های آزاد</p><div style="margin-top:10px;font-size:12px;border:1px solid #cbd5e1;padding:4px 12px;border-radius:8px;">مهر الکترونیک دانشگاه</div></div>
</div>
</div>
<script>window.addEventListener('load',function(){setTimeout(function(){window.print()},300)});</script>
</body>
</html>`,
		esc(d.CertCode),
		esc(d.UniversityName), esc(d.UniversityName), enBlock,
		revoked,
		esc(d.LearnerName), esc(d.NationalIDMasked), esc(d.CourseName),
		d.DurationHours, esc(d.InstructorName), esc(grade),
		esc(d.InstructorName), qrSVG, esc(d.CertCode), esc(hashPrefix), esc(d.IssueDate))
}

// ShortTermCertificateHTML renders the printable certificate by number,
// scoped to the active university (like revoke).
func (s *Service) ShortTermCertificateHTML(ctx context.Context, user *session.User, cookie, certNumber string) (string, error) {
	uniID := s.UniversityID(ctx, user, cookie)
	if uniID == nil {
		return "", errors.New("دانشگاه فعال نامشخص است.")
	}
	code := strings.ToUpper(strings.TrimSpace(certNumber))
	if code == "" {
		return "", errors.New("شمارهٔ گواهینامه را وارد کنید.")
	}
	var d certificateData
	var certUni *int64
	var revoked int
	var nationalID string
	err := s.DB.Pool.QueryRow(ctx, `
		select c."certificateNumber", c."verificationHash", c."fullNameFa", c."courseTitleFa",
		       c.grade::float8, c."totalHours", c."issueDate", coalesce(c."isRevoked",0), c."universityId",
		       coalesce(l."nationalId",''), coalesce(co."instructorName",'')
		  from short_term_certificates c
		  join short_term_learners l on l.id = c."learnerId"
		  join short_term_courses co on co.id = c."courseId"
		 where c."certificateNumber" = $1`, code).
		Scan(&d.CertCode, &d.VerificationHash, &d.LearnerName, &d.CourseName,
			&d.Grade, &d.DurationHours, &d.IssueDate, &revoked, &certUni,
			&nationalID, &d.InstructorName)
	if err != nil {
		return "", errors.New("گواهینامه یافت نشد.")
	}
	if certUni != nil && *certUni != *uniID {
		return "", errors.New("گواهینامه متعلق به دانشگاه دیگری است.")
	}
	d.Revoked = revoked != 0
	d.NationalIDMasked = maskNationalID(nationalID)
	d.UniversityName = s.settingValue(ctx, "UNIVERSITY_NAME")
	d.UniversityNameEn = strings.TrimSpace(s.settingValue(ctx, "UNIVERSITY_NAME_EN"))
	base := strings.TrimRight(strings.TrimSpace(s.settingValue(ctx, "PUBLIC_BASE_URL")), "/")
	d.VerifyURL = base + "/verify-certificate/" + url.PathEscape(d.CertCode)
	return buildCertificateHTML(d), nil
}
