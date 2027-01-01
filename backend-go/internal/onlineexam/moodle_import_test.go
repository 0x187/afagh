package onlineexam

import (
	"strings"
	"testing"
)

const moodleSampleXML = `<?xml version="1.0" encoding="UTF-8"?>
<quiz>
  <question type="category"><category><text>$course$/top</text></category></question>
  <question type="multichoice">
    <name><text>پایتخت ایران</text></name>
    <questiontext format="html"><text><![CDATA[<p>پایتخت ایران کدام است؟</p>]]></text></questiontext>
    <defaultgrade>2</defaultgrade>
    <generalfeedback format="html"><text><![CDATA[تهران پایتخت است.]]></text></generalfeedback>
    <single>true</single>
    <answer fraction="100" format="html"><text><![CDATA[تهران]]></text></answer>
    <answer fraction="-25" format="html"><text><![CDATA[اصفهان]]></text></answer>
    <answer fraction="0" format="html"><text><![CDATA[شیراز]]></text></answer>
  </question>
  <question type="multichoice">
    <questiontext format="html"><text><![CDATA[کدام‌ها زوج‌اند؟]]></text></questiontext>
    <defaultgrade>4</defaultgrade>
    <single>false</single>
    <shuffleanswers>false</shuffleanswers>
    <answer fraction="50"><text>2</text></answer>
    <answer fraction="50"><text>4</text></answer>
    <answer fraction="-50"><text>3</text></answer>
  </question>
  <question type="truefalse">
    <questiontext format="html"><text><![CDATA[آب در صفر درجه یخ می‌زند.]]></text></questiontext>
    <answer fraction="100"><text>true</text></answer>
    <answer fraction="0"><text>false</text></answer>
  </question>
  <question type="shortanswer">
    <questiontext format="html"><text><![CDATA[واحد نیرو در SI چیست؟]]></text></questiontext>
    <answer fraction="100"><text><![CDATA[نیوتن]]></text></answer>
    <answer fraction="0"><text><![CDATA[ژول]]></text></answer>
  </question>
  <question type="numerical">
    <questiontext format="html"><text><![CDATA[۱۲ × ۳؟]]></text></questiontext>
    <answer fraction="100"><text>36</text><tolerance>0.5</tolerance></answer>
  </question>
  <question type="matching">
    <questiontext format="html"><text><![CDATA[هر کشور را وصل کنید.]]></text></questiontext>
    <subquestion><text><![CDATA[ایران]]></text><answer><text><![CDATA[تهران]]></text></answer></subquestion>
    <subquestion><text><![CDATA[فرانسه]]></text><answer><text><![CDATA[پاریس]]></text></answer></subquestion>
  </question>
  <question type="essay">
    <questiontext format="html"><text><![CDATA[انرژی پتانسیل و جنبشی را مقایسه کنید.]]></text></questiontext>
    <answer fraction="0"><text></text></answer>
  </question>
  <question type="description">
    <questiontext format="html"><text><![CDATA[متن راهنما]]></text></questiontext>
  </question>
  <question type="calculated">
    <questiontext format="html"><text><![CDATA[محاسبهٔ پشتیبانی‌نشده]]></text></questiontext>
    <answer fraction="100"><text>{x}+2</text></answer>
  </question>
</quiz>`

func TestParseMoodleXMLImport(t *testing.T) {
	if !IsMoodleXML("export.xml", []byte(moodleSampleXML)) {
		t.Fatal("moodle xml not detected")
	}
	if IsMoodleXML("template.xlsx", []byte("PK\x03\x04")) {
		t.Fatal("xlsx detected as moodle")
	}
	res := ParseQuestionImport("export.xml", []byte(moodleSampleXML))
	if len(res.HeaderErrors) != 0 {
		t.Fatalf("header errors: %v", res.HeaderErrors)
	}
	if res.Sheet != "Moodle XML" || res.Total != 9 {
		t.Fatalf("sheet/total = %q/%d", res.Sheet, res.Total)
	}
	q := res.Rows[0].Question
	if q == nil || q.Type != "MCQ_SINGLE" || q.Stem != "پایتخت ایران کدام است؟" || q.Score != 2 {
		t.Fatalf("row0 = %+v", q)
	}
	if q.Explanation == nil || *q.Explanation != "تهران پایتخت است." {
		t.Fatalf("explanation = %v", q.Explanation)
	}
	if len(q.AnswerKey.CorrectLabels) != 1 || q.AnswerKey.CorrectLabels[0] != "A" {
		t.Fatalf("key = %+v", q.AnswerKey)
	}
	// -25% of score 2 = 0.5 negative; the negative option is not "correct".
	if q.NegativeScore != 0.5 || q.Options[1].IsCorrect {
		t.Fatalf("negative = %v options=%+v", q.NegativeScore, q.Options)
	}
	multi := res.Rows[1].Question
	if multi == nil || multi.Type != "MCQ_MULTI" || multi.PartialCreditMode != "ALL_OR_NOTHING" || multi.NegativeScore != 2 {
		t.Fatalf("multi = %+v", multi)
	}
	if got := res.Rows[2].Question.AnswerKey.CorrectLabels; len(got) != 1 || got[0] != "TRUE" {
		t.Fatalf("tf key = %v", got)
	}
	if got := res.Rows[3].Question.AnswerKey.AcceptedText; len(got) != 1 || got[0] != "نیوتن" {
		t.Fatalf("short accepted = %v", got)
	}
	num := res.Rows[4].Question.AnswerKey
	if len(num.AcceptedNums) != 1 || num.AcceptedNums[0] != 36 || num.Tolerance != 0.5 {
		t.Fatalf("numeric = %+v", num)
	}
	match := res.Rows[5].Question.AnswerKey
	if match.Pairs["A"] != "تهران" || match.Pairs["B"] != "پاریس" {
		t.Fatalf("matching = %+v", match)
	}
	if !res.Rows[6].OK || res.Rows[6].Question.AnswerKey.Kind != "MANUAL" {
		t.Fatalf("essay row = %+v", res.Rows[6])
	}
	if !res.Rows[7].OK || res.Rows[7].Question.Type != "DESCRIPTION" || res.Rows[7].Question.AnswerKey != nil {
		t.Fatalf("description row = %+v", res.Rows[7])
	}
	if res.Rows[8].OK || !strings.Contains(strings.Join(res.Rows[8].Errors, " "), "پشتیبانی نمی‌شود") {
		t.Fatalf("unsupported row = %+v", res.Rows[8])
	}
}

func TestParseMoodleXMLSecurity(t *testing.T) {
	xxe := `<?xml version="1.0"?><!DOCTYPE quiz [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>` +
		`<quiz><question type="essay"><questiontext><text>&xxe;</text></questiontext></question></quiz>`
	res := ParseMoodleXMLImport([]byte(xxe))
	if len(res.HeaderErrors) == 0 || len(res.Rows) != 0 {
		t.Fatalf("xxe must be rejected: %+v", res)
	}
	laughs := `<?xml version="1.0"?><!DOCTYPE lolz [<!ENTITY lol "lollollollollollollollollollol">` +
		`<!ENTITY lol2 "&lol;&lol;&lol;&lol;&lol;">]><quiz><question type="essay">` +
		`<questiontext><text>&lol2;</text></questiontext></question></quiz>`
	if res := ParseMoodleXMLImport([]byte(laughs)); len(res.HeaderErrors) == 0 {
		t.Fatalf("entity expansion must be rejected: %+v", res)
	}
	if res := ParseMoodleXMLImport([]byte("<notquiz><x>1</x></notquiz>")); len(res.HeaderErrors) == 0 ||
		!strings.Contains(res.HeaderErrors[0], "quiz") {
		t.Fatalf("missing quiz root: %+v", res)
	}
	big := make([]byte, MaxMoodleXMLBytes+1)
	copy(big, []byte("<quiz>"))
	if res := ParseMoodleXMLImport(big); len(res.HeaderErrors) == 0 {
		t.Fatal("oversize must be rejected")
	}
	latin := "<?xml version=\"1.0\" encoding=\"ISO-8859-1\"?><quiz></quiz>"
	if res := ParseMoodleXMLImport([]byte(latin)); len(res.HeaderErrors) == 0 ||
		!strings.Contains(res.HeaderErrors[0], "UTF-8") {
		t.Fatalf("non-utf8 encoding: %+v", res)
	}
}

func TestParseMoodleXMLRowErrors(t *testing.T) {
	xmlText := `<quiz>
	  <question type="multichoice"><questiontext><text>بدون کلید؟</text></questiontext>
	    <answer fraction="0"><text>الف</text></answer><answer fraction="0"><text>ب</text></answer></question>
	  <question type="multichoice"><questiontext><text></text></questiontext>
	    <answer fraction="100"><text>الف</text></answer><answer fraction="0"><text>ب</text></answer></question>
	</quiz>`
	res := ParseMoodleXMLImport([]byte(xmlText))
	if len(res.Rows) != 2 || res.Rows[0].OK || res.Rows[1].OK {
		t.Fatalf("rows = %+v", res.Rows)
	}
}

// Embedded <file> payloads and @@PLUGINFILE@@ image references are ignored,
// exactly as upstream FINAL moodle-xml-import.ts (no file handling at all):
// the question imports from its text, and no base64 or pluginfile reference
// leaks into stem/options/explanation.
func TestParseMoodleXMLEmbeddedFilesIgnored(t *testing.T) {
	const payload = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII="
	xmlText := `<quiz>
	  <question type="multichoice">
	    <questiontext format="html"><text><![CDATA[<p>شکل را ببینید. کدام درست است؟</p><p><img src="@@PLUGINFILE@@/diagram.png" alt="شکل"></p>]]></text><file name="diagram.png" path="/" encoding="base64">` + payload + `</file></questiontext>
	    <generalfeedback format="html"><text><![CDATA[توضیح پاسخ]]></text><file name="note.pdf" path="/" encoding="base64">` + payload + `</file></generalfeedback>
	    <single>true</single>
	    <answer fraction="100" format="html"><text><![CDATA[گزینهٔ درست]]></text><file name="a.png" path="/" encoding="base64">` + payload + `</file></answer>
	    <answer fraction="0" format="html"><text><![CDATA[گزینهٔ نادرست]]></text></answer>
	  </question>
	  <question type="essay">
	    <questiontext format="html"><text><![CDATA[<p><img src="@@PLUGINFILE@@/only.png"></p>]]></text><file name="only.png" path="/" encoding="base64">` + payload + `</file></questiontext>
	  </question>
	</quiz>`
	res := ParseMoodleXMLImport([]byte(xmlText))
	if len(res.HeaderErrors) != 0 || len(res.Rows) != 2 {
		t.Fatalf("header/rows: %+v", res)
	}
	q := res.Rows[0].Question
	if q == nil || !res.Rows[0].OK {
		t.Fatalf("row0 not ok: %+v", res.Rows[0])
	}
	if q.Stem != "شکل را ببینید. کدام درست است؟" {
		t.Errorf("stem = %q", q.Stem)
	}
	blob := q.Stem + "|" + q.Options[0].Body + "|" + q.Options[1].Body
	if q.Explanation != nil {
		blob += "|" + *q.Explanation
	}
	for _, leak := range []string{payload, "PLUGINFILE", "diagram.png", "note.pdf", "a.png"} {
		if strings.Contains(blob, leak) {
			t.Errorf("embedded file leaked %q into %q", leak, blob)
		}
	}
	// Image-only stem: upstream cleanText likewise leaves an empty stem,
	// so the row errors instead of importing a picture question.
	if res.Rows[1].OK || !strings.Contains(strings.Join(res.Rows[1].Errors, " "), "صورت سؤال خالی") {
		t.Fatalf("image-only row = %+v", res.Rows[1])
	}
}
