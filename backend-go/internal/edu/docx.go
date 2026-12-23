// ═══ Word (mail-merge) doc templates — port of lib/doc-docx.ts using only
// the standard library (archive/zip + XML text transforms), no new deps.
// Field aliases (Persian/English), Word MERGEFIELD conversion, {{key}}
// filling, {{%qr}} QR image embedding, placeholder scan, sample docx.
package edu

import (
	"archive/zip"
	"bytes"
	"errors"
	"fmt"
	"io"
	"regexp"
	"sort"
	"strings"
)

var docxFieldAliases = []struct {
	Key     string
	Aliases []string
}{
	{"universityName", []string{"نام دانشگاه", "دانشگاه", "universityname"}},
	{"docTitle", []string{"عنوان مدرک", "عنوان سند", "doctitle"}},
	{"fullName", []string{"نام و نام خانوادگی", "نام کامل", "نام", "fullname", "name"}},
	{"nationalCodeMasked", []string{"کد ملی", "nationalcodemasked", "nationalcode"}},
	{"studentCode", []string{"شماره دانشجویی", "شماره دانشجو", "studentcode"}},
	{"major", []string{"رشته تحصیلی", "رشته", "major"}},
	{"degree", []string{"مقطع تحصیلی", "مقطع", "degree"}},
	{"gpa", []string{"معدل کل", "معدل", "gpa"}},
	{"passedUnits", []string{"واحد گذرانده", "واحدهای گذرانده", "passedunits"}},
	{"entryYear", []string{"سال ورود", "ورودی", "entryyear"}},
	{"termTitle", []string{"نیمسال جاری", "نیمسال", "ترم", "termtitle"}},
	{"statusTitle", []string{"وضعیت تحصیلی", "وضعیت", "statustitle"}},
	{"certificateNumber", []string{"شماره گواهی", "شماره گواهینامه", "certificatenumber"}},
	{"serialNo", []string{"شماره سریال", "سریال مدرک", "سریال", "serialno"}},
	{"verifyCode", []string{"کد استعلام", "کد رهگیری", "verifycode"}},
	{"ministryCode", []string{"کد صحت وزارت علوم", "کد صحت", "ministrycode"}},
	{"issuedAtJalali", []string{"تاریخ صدور", "issuedatjalali"}},
	{"verifyUrl", []string{"نشانی استعلام", "verifyurl"}},
	{"qrUrl", []string{"نشانی QR", "qurl", "qrurl"}},
	{"signer1", []string{"امضاکننده ۱", "امضا ۱", "signer1"}},
	{"signer2", []string{"امضاکننده ۲", "امضا ۲", "signer2"}},
	{"signer3", []string{"امضاکننده ۳", "امضا ۳", "signer3"}},
	{"todayJalali", []string{"تاریخ امروز", "todayjalali"}},
}

var docxFieldStripRe = regexp.MustCompile(`[\s\x{200c}\x{200e}\x{200f}_.\-]+`)

func NormalizeFieldName(raw string) string {
	s := docxFieldStripRe.ReplaceAllString(raw, "")
	s = strings.ReplaceAll(s, "ي", "ی")
	s = strings.ReplaceAll(s, "ك", "ک")
	s = strings.NewReplacer("«", "", "»", "", `"`, "").Replace(s)
	return strings.ToLower(s)
}

var docxAliasMap = func() map[string]string {
	m := map[string]string{}
	for _, e := range docxFieldAliases {
		m[NormalizeFieldName(e.Key)] = e.Key
		for _, a := range e.Aliases {
			m[NormalizeFieldName(a)] = e.Key
		}
	}
	return m
}()

func ResolveMergeField(raw string) string {
	n := NormalizeFieldName(raw)
	if n == "" {
		return ""
	}
	return docxAliasMap[n]
}

var (
	fldSimpleRe  = regexp.MustCompile(`(?s)<w:fldSimple\b[^>]*w:instr="([^"]*)"[^>]*>.*?</w:fldSimple>`)
	mergeInstrRe = regexp.MustCompile(`(?i)MERGEFIELD\s+"?([^"\\\s]+)"?`)
	guillemetRe  = regexp.MustCompile(`«([^«»]{1,60})»`)
	anyTagRe     = regexp.MustCompile(`\{\{\s*([^{}]{1,60}?)\s*\}\}`)
	docxPartRe   = regexp.MustCompile(`^word/(document|header\d*|footer\d*)\.xml$`)
	imageTagRe   = regexp.MustCompile(`\{\{%\s*[A-Za-z0-9_]+\s*\}\}|\{%\s*[A-Za-z0-9_]+\s*\}`)
	qrImageTagRe = regexp.MustCompile(`\{\{%\s*qr\s*\}\}|\{%\s*qr\s*\}`)
)

// ReplaceMergeFieldsWithTags converts Word merge fields / «label» /
// {{label}} aliases to canonical {{key}} tags; unknown fields stay intact.
func ReplaceMergeFieldsWithTags(xml string) string {
	out := fldSimpleRe.ReplaceAllStringFunc(xml, func(whole string) string {
		m := fldSimpleRe.FindStringSubmatch(whole)
		im := mergeInstrRe.FindStringSubmatch(m[1])
		if im == nil {
			return whole
		}
		key := ResolveMergeField(im[1])
		if key == "" {
			return whole
		}
		return `<w:r><w:t xml:space="preserve">{{` + key + `}}</w:t></w:r>`
	})
	out = guillemetRe.ReplaceAllStringFunc(out, func(whole string) string {
		m := guillemetRe.FindStringSubmatch(whole)
		key := ResolveMergeField(m[1])
		if key == "" {
			return whole
		}
		return "{{" + key + "}}"
	})
	out = anyTagRe.ReplaceAllStringFunc(out, func(whole string) string {
		m := anyTagRe.FindStringSubmatch(whole)
		if strings.HasPrefix(strings.TrimSpace(m[1]), "%") {
			return whole // image tag {{%qr}}
		}
		key := ResolveMergeField(m[1])
		if key == "" {
			return whole
		}
		return "{{" + key + "}}"
	})
	return out
}

type docxPart struct {
	name string
	data []byte
}

func readDocxParts(buf []byte) ([]docxPart, error) {
	zr, err := zip.NewReader(bytes.NewReader(buf), int64(len(buf)))
	if err != nil {
		return nil, err
	}
	var parts []docxPart
	for _, f := range zr.File {
		rc, err := f.Open()
		if err != nil {
			return nil, err
		}
		data, err := io.ReadAll(rc)
		_ = rc.Close()
		if err != nil {
			return nil, err
		}
		parts = append(parts, docxPart{name: f.Name, data: data})
	}
	return parts, nil
}

func writeDocxParts(parts []docxPart) ([]byte, error) {
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for _, p := range parts {
		w, err := zw.CreateHeader(&zip.FileHeader{Name: p.name, Method: zip.Deflate})
		if err != nil {
			return nil, err
		}
		if _, err := w.Write(p.data); err != nil {
			return nil, err
		}
	}
	if err := zw.Close(); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

// ScanDocxPlaceholders lists placeholder keys in document/header/footer.
func ScanDocxPlaceholders(buf []byte) ([]string, error) {
	parts, err := readDocxParts(buf)
	if err != nil {
		return nil, err
	}
	keys := map[string]bool{}
	for _, p := range parts {
		if !docxPartRe.MatchString(p.name) {
			continue
		}
		xml := ReplaceMergeFieldsWithTags(string(p.data))
		for _, m := range docPlaceholderRe.FindAllStringSubmatch(xml, -1) {
			keys[m[1]] = true
		}
		for _, m := range regexp.MustCompile(`\{%\s*([A-Za-z0-9_]+)\s*\}`).FindAllStringSubmatch(xml, -1) {
			keys[m[1]] = true
		}
		for _, m := range regexp.MustCompile(`\{\{%\s*([A-Za-z0-9_]+)\s*\}\}`).FindAllStringSubmatch(xml, -1) {
			keys[m[1]] = true
		}
	}
	out := make([]string, 0, len(keys))
	for k := range keys {
		out = append(out, k)
	}
	sort.Strings(out)
	return out, nil
}

func escapeXMLText(v string) string {
	return strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;").Replace(v)
}

// qrDrawingXML is an inline picture run (80x80 pt like the reference
// image module: 80px at 96dpi ≈ 762000 EMU).
func qrDrawingXML(relID string) string {
	const emu = 762000
	return fmt.Sprintf(`</w:t></w:r><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">`+
		`<wp:extent cx="%d" cy="%d"/><wp:effectExtent l="0" t="0" r="0" b="0"/>`+
		`<wp:docPr id="9001" name="QR"/><wp:cNvGraphicFramePr/>`+
		`<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">`+
		`<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">`+
		`<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">`+
		`<pic:nvPicPr><pic:cNvPr id="9001" name="qr.png"/><pic:cNvPicPr/></pic:nvPicPr>`+
		`<pic:blipFill><a:blip r:embed="%s"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>`+
		`<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="%d" cy="%d"/></a:xfrm>`+
		`<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic>`+
		`</a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`+
		`<w:r><w:t xml:space="preserve">`, emu, emu, relID, emu, emu)
}

func ensureDrawingNamespaces(xml string) string {
	// Add wp/r namespace declarations to the root element when missing.
	start := 0
	if strings.HasPrefix(xml, "<?xml") {
		if end := strings.Index(xml, "?>"); end >= 0 {
			start = end + 2
		}
	}
	rel := strings.Index(xml[start:], ">")
	if rel < 0 {
		return xml
	}
	idx := start + rel
	head := xml[start:idx]
	add := ""
	if !strings.Contains(head, "xmlns:wp=") {
		add += ` xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"`
	}
	if !strings.Contains(head, "xmlns:r=") {
		add += ` xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"`
	}
	if add == "" {
		return xml
	}
	return xml[:idx] + add + xml[idx:]
}

func relsPathFor(part string) string {
	// word/document.xml -> word/_rels/document.xml.rels
	dir := part[:strings.LastIndex(part, "/")+1]
	base := part[strings.LastIndex(part, "/")+1:]
	return dir + "_rels/" + base + ".rels"
}

func addImageRel(parts []docxPart, partName, mediaName string) ([]docxPart, string) {
	relsName := relsPathFor(partName)
	relID := "rIdEduQr"
	target := "media/" + mediaName
	relXML := `<Relationship Id="` + relID + `" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="` + target + `"/>`
	for i, p := range parts {
		if p.name == relsName {
			xml := string(p.data)
			if strings.Contains(xml, `Id="`+relID+`"`) {
				return parts, relID
			}
			if strings.Contains(xml, "</Relationships>") {
				xml = strings.Replace(xml, "</Relationships>", relXML+"</Relationships>", 1)
			} else {
				xml += relXML
			}
			parts[i].data = []byte(xml)
			return parts, relID
		}
	}
	parts = append(parts, docxPart{name: relsName, data: []byte(
		`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
			`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
			relXML + `</Relationships>`)})
	return parts, relID
}

func ensurePngContentType(parts []docxPart) []docxPart {
	for i, p := range parts {
		if p.name != "[Content_Types].xml" {
			continue
		}
		xml := string(p.data)
		if strings.Contains(xml, `Extension="png"`) {
			return parts
		}
		xml = strings.Replace(xml, "</Types>",
			`<Default Extension="png" ContentType="image/png"/></Types>`, 1)
		parts[i].data = []byte(xml)
		return parts
	}
	return parts
}

// RenderDocxTemplate fills a Word template. qrPng nil strips image tags.
func RenderDocxTemplate(buf []byte, vars map[string]string, qrPng []byte) ([]byte, error) {
	parts, err := readDocxParts(buf)
	if err != nil {
		return nil, errors.New("فایل ورد قالب باز نشد — مطمئن شوید فایل .docx سالم است (نه .doc).")
	}
	hasDocument := false
	for _, p := range parts {
		if p.name == "word/document.xml" {
			hasDocument = true
		}
	}
	if !hasDocument {
		return nil, errors.New("ساختار قالب ورد معتبر نیست: word/document.xml یافت نشد")
	}

	const mediaName = "qr-edu.png"
	qrPlaced := false
	for i, p := range parts {
		if !docxPartRe.MatchString(p.name) {
			continue
		}
		xml := ReplaceMergeFieldsWithTags(string(p.data))
		if qrPng != nil && qrImageTagRe.MatchString(xml) {
			var relID string
			parts, relID = addImageRel(parts, p.name, mediaName)
			xml = ensureDrawingNamespaces(xml)
			xml = qrImageTagRe.ReplaceAllString(xml, qrDrawingXML(relID))
			qrPlaced = true
		}
		// Remaining image tags (no PNG, or non-qr) are removed.
		xml = imageTagRe.ReplaceAllString(xml, "")
		xml = docPlaceholderRe.ReplaceAllStringFunc(xml, func(whole string) string {
			m := docPlaceholderRe.FindStringSubmatch(whole)
			v := vars[m[1]] // nullGetter: unknown -> ''
			v = escapeXMLText(v)
			v = strings.ReplaceAll(v, "\n", `</w:t><w:br/><w:t xml:space="preserve">`)
			return v
		})
		// parts may have grown (rels appended); re-find index by name.
		for j := range parts {
			if parts[j].name == p.name {
				parts[j].data = []byte(xml)
				break
			}
		}
		_ = i
	}
	if qrPlaced {
		parts = ensurePngContentType(parts)
		found := false
		for _, p := range parts {
			if p.name == "word/media/"+mediaName {
				found = true
			}
		}
		if !found {
			parts = append(parts, docxPart{name: "word/media/" + mediaName, data: qrPng})
		}
	}
	return writeDocxParts(parts)
}

// BuildSampleDocx mirrors buildSampleDocx (guide + main fields).
func BuildSampleDocx(kind string) ([]byte, error) {
	meta := DocKindByCode(kind)
	title := "سند رسمی"
	isStudent := false
	if meta != nil {
		title = meta.Title
		isStudent = meta.DataSource == "STUDENT"
	}
	para := func(runs string, center bool, heading bool) string {
		pPr := ""
		if center || heading {
			pPr = "<w:pPr>"
			if heading {
				pPr += `<w:pStyle w:val="Heading1"/>`
			}
			if center {
				pPr += `<w:jc w:val="center"/>`
			}
			pPr += "</w:pPr>"
		}
		return "<w:p>" + pPr + runs + "</w:p>"
	}
	run := func(text string, bold, italic bool, sizeHalfPt int) string {
		rPr := ""
		if bold || italic || sizeHalfPt > 0 {
			rPr = "<w:rPr>"
			if bold {
				rPr += "<w:b/>"
			}
			if italic {
				rPr += "<w:i/>"
			}
			if sizeHalfPt > 0 {
				rPr += fmt.Sprintf(`<w:sz w:val="%d"/>`, sizeHalfPt)
			}
			rPr += "</w:rPr>"
		}
		return "<w:r>" + rPr + `<w:t xml:space="preserve">` + escapeXMLText(text) + "</w:t></w:r>"
	}

	termOrGpaLabel, termOrGpaField, ending := " با معدل ", "{{gpa}}", " دورهٔ تحصیلی را به پایان رسانده است."
	numberLabel, numberField := "سریال: ", "{{serialNo}}"
	if isStudent {
		termOrGpaLabel, termOrGpaField, ending = " در نیمسال ", "{{termTitle}}", " مشغول به تحصیل است."
		numberLabel, numberField = "شمارهٔ گواهی: ", "{{certificateNumber}}"
	}

	body := para(run("قالب سند: "+title, true, false, 0), true, true) +
		para(run("این فایل نمونه است؛ متن، چیدمان و محل QR را در Word آزادانه تغییر دهید.", false, false, 20), true, false) +
		para(run(" ", false, false, 0), false, false) +
		para(run("فیلدها: ", true, false, 0)+
			run("به‌صورت {{نام فیلد}} بنویسید یا Insert → Field → MergeField با همان نام. ", false, false, 0)+
			run("QR: ", true, false, 0)+
			run("تگ {{%qr}} را هرجا بگذارید، تصویر QR همان‌جا چاپ می‌شود. ", false, false, 0)+
			run("نسخهٔ متنی نشانی: {{qrUrl}}", false, false, 0), false, false) +
		para(run(" ", false, false, 0), false, false) +
		para(run("بدین‌وسیله گواهی می‌شود ", false, false, 24)+
			run("{{fullName}}", true, false, 24)+
			run(" با شمارهٔ دانشجویی ", false, false, 24)+
			run("{{studentCode}}", true, false, 24)+
			run(" در رشتهٔ ", false, false, 24)+
			run("{{major}}", true, false, 24)+
			run(" مقطع ", false, false, 24)+
			run("{{degree}}", true, false, 24)+
			run(termOrGpaLabel, false, false, 24)+
			run(termOrGpaField, true, false, 24)+
			run(ending, false, false, 24), false, false) +
		para(run(" ", false, false, 0), false, false) +
		para(run(numberLabel, true, false, 0)+
			run(numberField, true, false, 0)+
			run("    تاریخ: ", true, false, 0)+
			run("{{issuedAtJalali}}", true, false, 0), false, false) +
		para(run(" ", false, false, 0), false, false) +
		para(run("{{%qr}}", true, false, 0)+
			run("            ", false, false, 0)+
			run("{{signer1}}", true, false, 0)+
			run("      ", false, false, 0)+
			run("{{signer2}}", true, false, 0)+
			run("      ", false, false, 0)+
			run("{{signer3}}", true, false, 0), false, false) +
		para(run("فهرست کامل فیلدها در صفحهٔ «قالب اسناد» سامانه آمده است.", false, true, 18), false, false)

	document := `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
		`<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
		`<w:body>` + body +
		`<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>` +
		`<w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr>` +
		`</w:body></w:document>`
	styles := `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
		`<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
		`<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/>` +
		`<w:rPr><w:b/><w:sz w:val="32"/></w:rPr></w:style></w:styles>`
	contentTypes := `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
		`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
		`<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
		`<Default Extension="xml" ContentType="application/xml"/>` +
		`<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
		`<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>` +
		`</Types>`
	rels := `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
		`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
		`<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>` +
		`</Relationships>`
	docRels := `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
		`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
		`<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
		`</Relationships>`

	return writeDocxParts([]docxPart{
		{name: "[Content_Types].xml", data: []byte(contentTypes)},
		{name: "_rels/.rels", data: []byte(rels)},
		{name: "word/document.xml", data: []byte(document)},
		{name: "word/styles.xml", data: []byte(styles)},
		{name: "word/_rels/document.xml.rels", data: []byte(docRels)},
	})
}
