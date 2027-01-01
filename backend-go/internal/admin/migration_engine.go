// ═══ Entity data-migration engine (port of lib/migration/engine.ts + fields.ts
// + workbook.ts + photos.ts from upstream FINAL) ═══
//
// The specialised staging imports in migration_center.go (grades / tuition
// formulas / legacy financials / code maps) stay untouched; this file adds the
// missing entity engine: inspect → dry-run → commit over the 11 upstream
// entities, photo-archive import, XLSX templates/exports and migration_runs.
//
// Security deltas vs upstream (deliberate, do not "fix" back):
//   - one-time passwords are shown once in the commit response only; the copy
//     persisted in migration_runs.report is redacted, and national codes never
//     appear in samples/warnings.
//   - uploads are size/row/column/zip-entry capped and XLSX entries are read
//     with an uncompressed-size ceiling (zip-bomb guard).
//   - when a destination university is given, every lookup that can be scoped
//     is scoped to it (or to university-less rows), never silently global.
package admin

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"math"
	"path"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"backend-go/internal/authn"
	"backend-go/internal/jalali"
	"backend-go/internal/pii"
	"backend-go/internal/session"
)

// ── Entities & field specs ──────────────────────────────────────────────────

type MigEntityDef struct {
	ID     string `json:"id"`
	Title  string `json:"title"`
	Sample string `json:"sample"`
}

// MigEntities mirrors ENTITIES in engine.ts (order = recommended import order).
var MigEntities = []MigEntityDef{
	{ID: "faculty", Title: "دانشکده‌ها", Sample: "کد دانشکده, نام دانشکده"},
	{ID: "department", Title: "گروه‌های آموزشی", Sample: "کد گروه, نام گروه, کد دانشکده, نام دانشکده"},
	{ID: "major", Title: "رشته‌ها و گرایش‌ها", Sample: "کد رشته, نام رشته, کد مقطع, مقطع, کد گروه آموزشی, نام گروه آموزشی, کد دانشکده, نام دانشکده, گرایش, حداقل واحد, کد استاندارد, تاریخ تاسیس, فعال"},
	{ID: "professor", Title: "اطلاعات استادان", Sample: "کد استادی, کد ملی, نام, نام خانوادگی, لقب, گروه آموزشی, دانشکده, مرتبه علمی, مدرک, طریقه همکاری, تاریخ استخدام, رشته و گرایش, موبایل"},
	{ID: "student", Title: "دانشجویان (هویت + پرونده)", Sample: "کد ملی, نام, نام خانوادگی, شماره دانشجویی, سال ورود, کد رشته, نام رشته, کد مقطع, مقطع, وضعیت, شماره شناسنامه, نام پدر, تاریخ تولد, محل تولد, جنسیت"},
	{ID: "course", Title: "دروس", Sample: "کد درس, نام درس, واحد, واحد نظری, واحد عملی, نوع, کد مقطع, مقطع, کد گروه آموزشی, نام گروه آموزشی"},
	{ID: "term", Title: "ترم‌ها", Sample: "کد ترم, عنوان ترم, ترم جاری"},
	{ID: "enrollment", Title: "ثبت‌نام‌ها و نمرات (آموزشی)", Sample: "شماره دانشجویی, کد درس, کد ترم, نمره, وضعیت نمره"},
	{ID: "ledger", Title: "صورت‌حساب دانشجویان (مالی)", Sample: "شماره دانشجویی, کد ترم, نوع, مبلغ, شرح, تاریخ"},
	{ID: "clearance", Title: "تسویه‌حساب ترمی (مالی)", Sample: "شماره دانشجویی, کد ترم, تسویه"},
	{ID: "curriculum", Title: "چارت/برنامهٔ درسی رشته", Sample: "کد رشته, نام رشته, کد مقطع, مقطع, از ورودی, تا ورودی, کد درس, نام درس, واحد, ترم پیشنهادی, نقش, الزامی"},
}

func MigEntityKnown(id string) bool {
	for _, e := range MigEntities {
		if e.ID == id {
			return true
		}
	}
	return false
}

type MigFieldSpec struct {
	Key      string   `json:"key"`
	Title    string   `json:"title"`
	Aliases  []string `json:"aliases"`
	Required bool     `json:"required,omitempty"`
	Hint     string   `json:"hint,omitempty"`
}

func migF(key, title string, required bool, aliases ...string) MigFieldSpec {
	return MigFieldSpec{Key: key, Title: title, Required: required, Aliases: aliases}
}

// MigFieldSpecs mirrors FIELD_SPECS (fields.ts) plus the three entities
// upstream forgot there (ledger/clearance/curriculum) so inspect works for all.
var MigFieldSpecs = map[string][]MigFieldSpec{
	"faculty": {
		migF("کد دانشکده", "کد دانشکده", false, "کد دانشکده", "کد", "faculty_code", "code"),
		migF("نام دانشکده", "نام دانشکده", true, "نام دانشکده", "دانشکده", "نام", "faculty", "faculty_name", "name"),
	},
	"department": {
		migF("کد گروه", "کد گروه آموزشی", false, "کد گروه", "کد گروه آموزشی", "کد", "department_code", "dept_code", "code"),
		migF("نام گروه", "نام گروه آموزشی", true, "نام گروه", "گروه آموزشی", "گروه", "نام", "department", "department_name", "name"),
		migF("نام دانشکده", "دانشکده", false, "نام دانشکده", "دانشکده", "faculty", "faculty_name"),
		migF("کد دانشکده", "کد دانشکده", false, "کد دانشکده", "faculty_code"),
	},
	"major": {
		migF("کد رشته", "کد رشته", true, "کد رشته", "کدرشته", "major_code", "code"),
		migF("نام رشته", "نام رشته", true, "نام رشته", "رشته", "عنوان رشته", "major", "major_name", "name"),
		migF("کد مقطع", "کد مقطع", false, "کد مقطع", "کد مقطع تحصیلی", "degree_code", "degree_level_code"),
		migF("مقطع", "مقطع تحصیلی", true, "مقطع", "مقطع تحصیلی", "سطح", "degree", "degree_level"),
		migF("کد گروه آموزشی", "کد گروه آموزشی", false, "کد گروه آموزشی", "کد گروه", "department_code", "dept_code"),
		migF("نام گروه آموزشی", "گروه آموزشی", false, "نام گروه آموزشی", "گروه آموزشی", "گروه", "دپارتمان", "department", "dept"),
		migF("کد دانشکده", "کد دانشکده", false, "کد دانشکده", "faculty_code"),
		migF("نام دانشکده", "دانشکده", false, "نام دانشکده", "دانشکده", "faculty"),
		migF("گرایش", "گرایش", false, "گرایش", "نام گرایش", "track", "orientation"),
		migF("کد گرایش", "کد گرایش", false, "کد گرایش", "track_code"),
		migF("حداقل واحد", "حداقل واحد", false, "حداقل واحد", "کل واحد", "واحد کل", "min_units", "total_units"),
		migF("کد استاندارد", "کد استاندارد رشته", false, "کد استاندارد", "کد استاندارد رشته", "standard_code"),
		migF("تاریخ تاسیس", "تاریخ تأسیس", false, "تاریخ تاسیس", "تاریخ تأسیس", "established_date"),
		migF("تاریخ خاتمه", "تاریخ خاتمه/انحلال", false, "تاریخ خاتمه", "تاریخ انحلال", "terminated_date"),
		migF("فعال", "فعال/غیرفعال", false, "فعال", "وضعیت", "is_active", "active"),
		migF("کد استادی مدیر گروه", "مدیر گروه (کد استادی)", false, "کد استادی مدیر گروه", "کد مدیر گروه", "head_staff_code"),
		migF("نام مدیر گروه", "نام مدیر گروه", false, "نام مدیر گروه", "مدیر گروه", "head_name"),
		migF("کارشناس رشته", "کارشناس رشته", false, "کارشناس رشته", "کارشناس", "expert_name"),
		migF("آخرین جلسه شورای گسترش", "آخرین جلسهٔ شورای گسترش", false, "آخرین جلسه شورای گسترش", "شورای گسترش", "last_council_date"),
	},
	"professor": {
		migF("کد استادی", "کد استادی", true, "کد استادی", "کد استاد", "کد پرسنلی", "staff_code", "professor_code", "code", "کد"),
		migF("کد ملی", "کد ملی", false, "کد ملی", "کدملی", "national_code", "nationalcode"),
		migF("لقب", "لقب (دکتر/مهندس)", false, "لقب", "عنوان", "title", "prefix"),
		migF("نام", "نام", false, "نام", "first_name", "firstname"),
		migF("نام خانوادگی", "نام خانوادگی", false, "نام خانوادگی", "نامخانوادگی", "فامیل", "last_name", "lastname"),
		migF("نام و نام خانوادگی", "نام کامل", false, "نام و نام خانوادگی", "نام کامل", "نام استاد", "full_name"),
		migF("نام خانوادگی و نام", "نام کامل برعکس", false, "نام خانوادگی و نام", "فامیل و نام", "lastname_firstname"),
		migF("جنسیت", "جنسیت", false, "جنسیت", "جنس", "gender"),
		migF("گروه آموزشی", "گروه آموزشی", false, "گروه آموزشی", "گروه", "دپارتمان", "department", "dept"),
		migF("دانشکده", "دانشکده", false, "دانشکده", "نام دانشکده", "faculty"),
		migF("مرتبه علمی", "مرتبهٔ علمی", false, "مرتبه علمی", "مرتبه", "academic_rank", "rank"),
		migF("مدرک", "آخرین مدرک", false, "مدرک", "آخرین مدرک", "مدرک تحصیلی", "degree"),
		migF("رشته و گرایش", "رشته و گرایش", false, "رشته و گرایش", "رشته تحصیلی", "field_of_study"),
		migF("رشته", "رشته (ستون جدا)", false, "رشته", "رشته اصلی", "field"),
		migF("طریقه همکاری", "طریقهٔ همکاری", false, "طریقه همکاری", "نحوه همکاری", "نوع همکاری", "cooperation_type"),
		migF("نوع استخدام", "نوع استخدام", false, "نوع استخدام", "نوع استخدامی", "employment_type"),
		migF("شماره مستخدم", "شمارهٔ مستخدم/پرسنلی", false, "شماره مستخدم", "شماره پرسنلی", "personnel_no"),
		migF("تاریخ استخدام", "تاریخ استخدام", false, "تاریخ استخدام", "hire_date"),
		migF("سال اخذ آخرین مدرک", "سال اخذ آخرین مدرک", false, "سال اخذ آخرین مدرک", "سال مدرک", "last_degree_year"),
		migF("دانشگاه محل اخذ مدرک", "دانشگاه محل اخذ آخرین مدرک", false, "دانشگاه محل اخذ آخرین مدرک تحصیلی", "دانشگاه محل اخذ مدرک", "دانشگاه", "last_degree_university"),
		migF("کد کشور آخرین مدرک", "کد کشور آخرین مدرک", false, "کد کشور آخرین مدرک تحصیلی", "کد کشور", "degree_country_code"),
		migF("پایه استادی", "پایهٔ استادی", false, "پایه استادی", "پایه", "academic_base"),
		migF("وضعیت تاهل", "وضعیت تأهل", false, "وضعیت تاهل", "تاهل", "marital_status"),
		migF("کد وضعیت تاهل", "کد وضعیت تأهل", false, "کد وضعیت تاهل", "کد تاهل", "marital_status_code"),
		migF("نام پدر", "نام پدر", false, "نام پدر", "father_name"),
		migF("شماره شناسنامه", "شمارهٔ شناسنامه", false, "شماره شناسنامه", "شناسنامه", "birth_cert_no"),
		migF("تاریخ تولد", "تاریخ تولد", false, "تاریخ تولد", "birth_date"),
		migF("محل تولد", "محل تولد", false, "محل تولد", "place_of_birth"),
		migF("محل صدور", "محل صدور", false, "محل صدور", "place_of_issue"),
		migF("آدرس", "نشانی", false, "آدرس", "نشانی", "address"),
		migF("استان محل تولد", "استان محل تولد", false, "استان محل تولد", "استان", "birth_province"),
		migF("شهر محل تولد", "شهر محل تولد", false, "شهر محل تولد", "شهر", "birth_city"),
		migF("شماره حساب", "شمارهٔ حساب", false, "شماره حساب", "حساب بانکی", "bank_account"),
		migF("تلفن ثابت", "تلفن ثابت", false, "تلفن ثابت", "تلفن", "phone"),
		migF("موبایل", "موبایل", false, "موبایل", "همراه", "تلفن همراه", "mobile"),
		migF("ایمیل", "ایمیل", false, "ایمیل", "آدرس الکترونیکی", "پست الکترونیک", "email"),
		migF("فعال", "فعال/غیرفعال", false, "فعال", "وضعیت", "is_active", "active"),
		migF("نام فایل عکس", "نام فایل عکس", false, "نام فایل عکس", "عکس", "فایل عکس", "تصویر", "photo", "photo_file", "image", "picture"),
	},
	"student": {
		migF("کد ملی", "کد ملی", true, "کد ملی", "کدملی", "national_code", "nationalcode", "ncode"),
		migF("نام", "نام", true, "نام", "first_name", "firstname"),
		migF("نام خانوادگی", "نام خانوادگی", true, "نام خانوادگی", "نامخانوادگی", "last_name", "lastname"),
		migF("شماره دانشجویی", "شمارهٔ دانشجویی", true, "شماره دانشجویی", "شمارهدانشجویی", "student_code", "studentcode"),
		migF("سال ورود", "سال ورود", false, "سال ورود", "ورودی", "entry_year"),
		migF("نیمسال ورود", "نیمسال ورود", false, "نیمسال ورود", "نیمسال ورودی", "entry_term"),
		migF("کد رشته", "کد رشته", false, "کد رشته", "کدرشته", "major_code"),
		migF("نام رشته", "نام رشته", false, "نام رشته", "رشته", "گرایش", "major"),
		migF("کد مقطع", "کد مقطع", false, "کد مقطع", "کد مقطع تحصیلی", "degree_code", "degree_level_code"),
		migF("مقطع", "مقطع", false, "مقطع", "مقطع تحصیلی", "سطح", "degree", "degree_level"),
		migF("وضعیت", "وضعیت دانشجو", false, "وضعیت"),
		migF("شماره شناسنامه", "شمارهٔ شناسنامه", false, "شماره شناسنامه", "شمارهشناسنامه", "birth_cert_no", "shenasname"),
		migF("سریال شناسنامه", "سریال شناسنامه", false, "سریال شناسنامه", "سری شناسنامه", "birth_cert_series", "series"),
		migF("نام پدر", "نام پدر", false, "نام پدر", "نامپدر", "father_name", "father"),
		migF("تاریخ تولد", "تاریخ تولد", false, "تاریخ تولد", "تاریختولد", "birth_date", "birthdate"),
		migF("محل تولد", "محل تولد", false, "محل تولد", "محلتولد", "place_of_birth", "birth_place"),
		migF("محل صدور", "محل صدور", false, "محل صدور", "محلصدور", "place_of_issue"),
		migF("جنسیت", "جنسیت", false, "جنسیت", "جنس", "gender", "sex"),
		migF("آدرس", "نشانی", false, "آدرس", "نشانی", "address"),
		migF("نام فایل عکس", "نام فایل عکس", false, "نام فایل عکس", "عکس", "فایل عکس", "تصویر", "photo", "photo_file", "image", "picture"),
	},
	"course": {
		migF("کد درس", "کد درس", true, "کد درس", "کددرس", "course_code", "code"),
		migF("نام درس", "نام درس", true, "نام درس", "عنوان درس", "درس", "course_title", "title"),
		migF("واحد", "تعداد واحد", false, "واحد", "تعداد واحد", "کل واحد", "units", "total_units"),
		migF("واحد نظری", "واحد نظری", false, "واحد نظری", "واحد تئوری", "نظری", "تئوری", "theory_units", "theoretical_units"),
		migF("واحد عملی", "واحد عملی", false, "واحد عملی", "عملی", "آزمایشگاه", "practical_units", "lab_units"),
		migF("نوع", "نوع درس", false, "نوع", "نوع درس", "course_type", "type"),
		migF("کد مقطع", "کد مقطع", false, "کد مقطع", "کد مقطع تحصیلی", "degree_code", "degree_level_code"),
		migF("مقطع", "مقطع", false, "مقطع", "مقطع درس", "مقطع تحصیلی", "سطح", "degree", "degree_level"),
		migF("کد گروه آموزشی", "کد گروه آموزشی", false, "کد گروه آموزشی", "کد گروه", "department_code", "dept_code"),
		migF("نام گروه آموزشی", "گروه آموزشی", false, "نام گروه آموزشی", "گروه آموزشی", "گروه", "گروه درسی", "دپارتمان", "department", "dept"),
		migF("پیش‌نیاز", "پیش‌نیاز", false, "پیش نیاز", "پیش‌نیاز", "پیش نیاز‌ها", "پیش‌نیاز‌ها", "دروس پیش نیاز", "دروس پیش‌نیاز", "prereq", "prerequisite", "prerequisites"),
		migF("هم‌نیاز", "هم‌نیاز", false, "هم نیاز", "هم‌نیاز", "هم نیاز‌ها", "هم‌نیاز‌ها", "دروس هم نیاز", "corequisite", "coreq"),
		migF("هم‌ارز", "دروس هم‌ارز/معادل", false, "هم ارز", "هم‌ارز", "همارز", "دروس هم ارز", "دروس هم‌ارز", "معادل", "دروس معادل", "درس معادل", "equivalent", "equivalent_courses"),
	},
	"term": {
		migF("کد ترم", "کد ترم", true, "کد ترم", "کدترم", "term_code", "code"),
		migF("عنوان ترم", "عنوان ترم", false, "عنوان ترم", "عنوان", "نام ترم", "term_title", "title"),
		migF("ترم جاری", "ترم جاری؟", false, "ترم جاری", "جاری", "is_current", "current"),
	},
	"enrollment": {
		migF("شماره دانشجویی", "شمارهٔ دانشجویی", true, "شماره دانشجویی", "student_code"),
		migF("کد درس", "کد درس", true, "کد درس", "course_code"),
		migF("کد ترم", "کد ترم", true, "کد ترم", "term_code"),
		migF("نمره", "نمره", false, "نمره", "grade", "نمره نهایی"),
		migF("وضعیت نمره", "وضعیت نمره", false, "وضعیت نمره", "grade_status"),
	},
	"ledger": {
		migF("شماره دانشجویی", "شمارهٔ دانشجویی", true, "شماره دانشجویی", "student_code"),
		migF("کد ترم", "کد ترم", false, "کد ترم", "term_code"),
		migF("نوع", "نوع تراکنش", true, "نوع", "نوع تراکنش", "type"),
		migF("مبلغ", "مبلغ", true, "مبلغ", "amount"),
		migF("شرح", "شرح", false, "شرح", "توضیحات", "description"),
		migF("تاریخ", "تاریخ", false, "تاریخ", "تاریخ تراکنش", "date"),
	},
	"clearance": {
		migF("شماره دانشجویی", "شمارهٔ دانشجویی", true, "شماره دانشجویی", "student_code"),
		migF("کد ترم", "کد ترم", true, "کد ترم", "term_code"),
		migF("تسویه", "تسویه", false, "تسویه", "وضعیت تسویه", "cleared"),
	},
	"curriculum": {
		migF("کد رشته", "کد رشته", false, "کد رشته", "کدرشته", "major_code"),
		migF("نام رشته", "نام رشته", false, "نام رشته", "رشته", "major", "major_name"),
		migF("کد مقطع", "کد مقطع", false, "کد مقطع", "کد مقطع تحصیلی", "degree_code", "degree_level_code"),
		migF("مقطع", "مقطع", false, "مقطع", "مقطع تحصیلی", "degree", "degree_level"),
		migF("از ورودی", "از ورودی", false, "از ورودی", "ازورودی", "ورودی از", "entry_from", "entry_year_from"),
		migF("تا ورودی", "تا ورودی", false, "تا ورودی", "تاورودی", "ورودی تا", "entry_to", "entry_year_to"),
		migF("کد درس", "کد درس", true, "کد درس", "کددرس", "course_code"),
		migF("نام درس", "نام درس", false, "نام درس", "عنوان درس", "نام", "course_title", "title"),
		migF("ترم پیشنهادی", "ترم پیشنهادی", false, "ترم پیشنهادی", "ترم", "ترم تحصیلی", "semester", "recommended_semester"),
		migF("نقش", "نقش درس در چارت", false, "نقش", "نوع درس در چارت", "نقش درس", "role", "role_type"),
		migF("الزامی", "الزامی", false, "الزامی", "درس الزامی", "is_required", "required"),
	},
	// Specialised staging kinds (inspect/template parity with fields.ts).
	"codes": {
		migF("دامنه", "دامنه", true, "دامنه", "نوع", "domain"),
		migF("کد قدیمی", "کد قدیمی", true, "کد قدیمی", "کد سیستم قدیمی", "legacy_code", "old_code"),
		migF("عنوان قدیمی", "عنوان قدیمی", false, "عنوان قدیمی", "عنوان", "شرح", "legacy_title", "title"),
		migF("کد جدید", "کد جدید (سامانه)", false, "کد جدید", "کد سامانه جدید", "target_code", "new_code"),
		migF("یادداشت", "یادداشت", false, "یادداشت", "توضیحات", "note"),
	},
	"tuition-formula": {
		migF("کد فرمول", "کد فرمول", true, "کد فرمول", "کدفرمول", "formula_code", "code"),
		migF("عنوان", "عنوان", false, "عنوان", "شرح", "title"),
		migF("کد ترم", "کد ترم", false, "کد ترم", "ترم", "term_code"),
		migF("کد مقطع", "کد مقطع", false, "کد مقطع", "مقطع", "degree_code"),
		migF("کد رشته", "کد رشته", false, "کد رشته", "رشته", "major_code"),
		migF("از ورودی", "از ورودی", false, "از ورودی", "سال ورود از", "entry_year_from"),
		migF("تا ورودی", "تا ورودی", false, "تا ورودی", "سال ورود تا", "entry_year_to"),
		migF("شهریه ثابت", "شهریهٔ ثابت", false, "شهریه ثابت", "ثابت", "fixed", "fixed_amount"),
		migF("هر واحد نظری", "هر واحد نظری", false, "هر واحد نظری", "واحد نظری", "per_unit_theory"),
		migF("هر واحد عملی", "هر واحد عملی", false, "هر واحد عملی", "واحد عملی", "per_unit_practical"),
		migF("هر واحد عمومی", "هر واحد عمومی", false, "هر واحد عمومی", "واحد عمومی", "per_unit_general"),
		migF("فرمول", "فرمول", false, "فرمول", "عبارت", "expression", "formula"),
		migF("متغیر‌ها", "متغیر‌ها", false, "متغیر‌ها", "variables"),
		migF("یادداشت", "یادداشت", false, "یادداشت", "توضیحات", "note"),
	},
	"legacy-financial": {
		migF("شماره دانشجویی", "شمارهٔ دانشجویی", true, "شماره دانشجویی", "شماره دانشجو", "student_code"),
		migF("نام دانشجو", "نام دانشجو", false, "نام دانشجو", "نام و نام خانوادگی", "student_name"),
		migF("کد ترم", "کد ترم", true, "کد ترم", "ترم", "term_code"),
		migF("کد فرمول", "کد فرمول", false, "کد فرمول", "formula_code"),
		migF("کد مقطع", "کد مقطع", false, "کد مقطع", "مقطع", "degree_code"),
		migF("کد رشته", "کد رشته", false, "کد رشته", "رشته", "major_code"),
		migF("سال ورود", "سال ورود", false, "سال ورود", "ورودی", "entry_year"),
		migF("تعداد واحد", "تعداد واحد", false, "تعداد واحد", "واحد", "units", "total_units"),
		migF("واحد نظری", "واحد نظری", false, "واحد نظری", "theory_units"),
		migF("واحد عملی", "واحد عملی", false, "واحد عملی", "practical_units"),
		migF("واحد عمومی", "واحد عمومی", false, "واحد عمومی", "general_units"),
		migF("شهریه", "شهریهٔ کل (قدیمی)", true, "شهریه", "مبلغ شهریه", "شهریه کل", "tuition", "total"),
		migF("تخفیف", "تخفیف", false, "تخفیف", "discount"),
		migF("پرداختی", "پرداختی", false, "پرداختی", "پرداخت شده", "paid"),
	},
	"grades": {
		migF("شماره دانشجویی", "شمارهٔ دانشجویی", true, "شماره دانشجویی", "شماره دانشجو", "student_code"),
		migF("نام دانشجو", "نام دانشجو", false, "نام دانشجو", "نام و نام خانوادگی", "student_name"),
		migF("کد ترم", "کد ترم", true, "کد ترم", "ترم", "term_code"),
		migF("عنوان ترم", "عنوان ترم", false, "عنوان ترم", "term_title"),
		migF("کد درس", "کد درس", true, "کد درس", "course_code"),
		migF("نام درس", "نام درس", false, "نام درس", "عنوان درس", "course_title"),
		migF("واحد", "واحد", false, "واحد", "تعداد واحد", "units"),
		migF("نمره", "نمره", false, "نمره", "نمره نهایی", "grade", "final_grade"),
		migF("وضعیت نمره", "وضعیت نمره", false, "وضعیت نمره", "وضعیت", "grade_status"),
		migF("استاد", "استاد", false, "استاد", "نام استاد", "professor"),
	},
}

// ── Report / options ────────────────────────────────────────────────────────

type MigEngineReport struct {
	Entity     string           `json:"entity"`
	FileName   string           `json:"fileName"`
	Sheet      string           `json:"sheet,omitempty"`
	Sheets     []string         `json:"sheets,omitempty"`
	Total      int              `json:"total"`
	Invalid    int              `json:"invalid"`
	WillInsert int              `json:"willInsert"`
	Existing   int              `json:"existing"`
	Errors     []MigRowMsg      `json:"errors"`
	Warnings   []MigRowMsg      `json:"warnings"`
	Sample     []map[string]any `json:"sample"`
}

type MigEngineOptions struct {
	SourceCode   string
	RewriteCodes bool
	UniversityID *int64
	Sheet        string
	ColumnMap    map[string]int
}

const (
	MigEngineMaxUpload  = 25 << 20 // MAX_UPLOAD_BYTES upstream
	MigEngineMaxArchive = 400 << 20
	migEngineMaxRows    = 50000
	migEngineMaxCols    = 64
	migEngineMaxSheets  = 20
)

// ── Tabular parsing (CSV + XLSX, multi-sheet) ───────────────────────────────

type MigEngineTable struct {
	Sheet     string
	Headers   []string
	Rows      [][]string
	ColumnMap map[string]int
}

func (t *MigEngineTable) cell(row int, aliases []string, exact bool) string {
	idx := -1
	if t.ColumnMap != nil {
		for _, a := range aliases {
			if v, ok := t.ColumnMap[a]; ok {
				idx = v
				break
			}
		}
	}
	if idx < 0 {
		if exact {
			for _, a := range aliases {
				key := migHeaderKey(a)
				for i, h := range t.Headers {
					if migHeaderKey(h) == key {
						idx = i
						break
					}
				}
				if idx >= 0 {
					break
				}
			}
		} else {
			idx = migPickCol(t.Headers, aliases)
		}
	}
	if idx < 0 || row < 0 || row >= len(t.Rows) || idx >= len(t.Rows[row]) {
		return ""
	}
	return MigNorm(t.Rows[row][idx])
}

// MigEngineParse parses CSV (delimiter-sniffed) or XLSX (all sheets).
func MigEngineParse(fileName string, data []byte) ([]MigEngineTable, error) {
	if len(data) == 0 {
		return nil, errors.New("فایل خالی است.")
	}
	lower := strings.ToLower(fileName)
	if strings.HasSuffix(lower, ".xlsx") || (len(data) > 2 && data[0] == 'P' && data[1] == 'K') {
		return migParseXLSX(data)
	}
	if strings.HasSuffix(lower, ".xls") {
		return nil, errors.New("قالب قدیمی XLS پشتیبانی نمی‌شود؛ فایل را با قالب XLSX یا CSV ذخیره کنید.")
	}
	text := strings.TrimPrefix(string(data), "\ufeff")
	rows := MigParseCsv(text)
	if len(rows) == 0 {
		return nil, errors.New("در فایل هیچ جدولی پیدا نشد.")
	}
	if len(rows)-1 > migEngineMaxRows {
		return nil, fmt.Errorf("تعداد ردیف‌ها بیش از حد مجاز (%d) است.", migEngineMaxRows)
	}
	headers := make([]string, 0, len(rows[0]))
	for _, h := range rows[0] {
		headers = append(headers, MigNorm(h))
	}
	if len(headers) > migEngineMaxCols {
		headers = headers[:migEngineMaxCols]
	}
	return []MigEngineTable{{Sheet: "CSV", Headers: headers, Rows: rows[1:]}}, nil
}

type migXLSXShared struct {
	Items []struct {
		Texts []string `xml:"t"`
		Runs  []struct {
			Text string `xml:"t"`
		} `xml:"r"`
	} `xml:"si"`
}
type migXLSXSheet struct {
	Rows []struct {
		Cells []struct {
			Ref    string `xml:"r,attr"`
			Type   string `xml:"t,attr"`
			Value  string `xml:"v"`
			Inline *struct {
				Texts []string `xml:"t"`
				Runs  []struct {
					Text string `xml:"t"`
				} `xml:"r"`
			} `xml:"is"`
		} `xml:"c"`
	} `xml:"sheetData>row"`
}
type migXLSXWorkbook struct {
	Sheets []struct {
		Name string `xml:"name,attr"`
		RID  string `xml:"id,attr"`
	} `xml:"sheets>sheet"`
}
type migXLSXRels struct {
	Rels []struct {
		ID     string `xml:"Id,attr"`
		Target string `xml:"Target,attr"`
	} `xml:"Relationship"`
}

func migXLSXCol(ref string) int {
	n := 0
	for _, r := range ref {
		if r >= 'A' && r <= 'Z' {
			n = n*26 + int(r-'A'+1)
		} else if r >= 'a' && r <= 'z' {
			n = n*26 + int(r-'a'+1)
		} else {
			break
		}
	}
	return n - 1
}

func migParseXLSX(data []byte) ([]MigEngineTable, error) {
	zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return nil, errors.New("فایل XLSX خوانده نشد.")
	}
	if len(zr.File) > 500 {
		return nil, errors.New("ساختار فایل XLSX نامعتبر است (ورودی بیش از حد).")
	}
	files := map[string]*zip.File{}
	var totalUncompressed uint64
	for _, f := range zr.File {
		totalUncompressed += f.UncompressedSize64
		if totalUncompressed > 200<<20 {
			return nil, errors.New("حجم بازشدهٔ فایل بیش از حد مجاز است.")
		}
		files[f.Name] = f
	}
	read := func(name string) ([]byte, error) {
		f, ok := files[name]
		if !ok {
			return nil, fmt.Errorf("missing %s", name)
		}
		rc, err := f.Open()
		if err != nil {
			return nil, err
		}
		defer rc.Close()
		return io.ReadAll(io.LimitReader(rc, 100<<20))
	}
	var shared []string
	if raw, err := read("xl/sharedStrings.xml"); err == nil {
		var ss migXLSXShared
		if xml.Unmarshal(raw, &ss) == nil {
			for _, item := range ss.Items {
				var sb strings.Builder
				for _, t := range item.Texts {
					sb.WriteString(t)
				}
				for _, run := range item.Runs {
					sb.WriteString(run.Text)
				}
				shared = append(shared, sb.String())
			}
		}
	}
	// Sheet order/names from workbook.xml + rels; fallback to file order.
	type sheetRef struct{ name, file string }
	var refs []sheetRef
	if raw, err := read("xl/workbook.xml"); err == nil {
		var wb migXLSXWorkbook
		relMap := map[string]string{}
		if relRaw, err := read("xl/_rels/workbook.xml.rels"); err == nil {
			var rels migXLSXRels
			if xml.Unmarshal(relRaw, &rels) == nil {
				for _, r := range rels.Rels {
					relMap[r.ID] = r.Target
				}
			}
		}
		if xml.Unmarshal(raw, &wb) == nil {
			for _, sh := range wb.Sheets {
				target := relMap[sh.RID]
				if target == "" {
					continue
				}
				if !strings.HasPrefix(target, "xl/") {
					target = "xl/" + strings.TrimPrefix(target, "/")
				}
				refs = append(refs, sheetRef{name: sh.Name, file: path.Clean(target)})
			}
		}
	}
	if len(refs) == 0 {
		var names []string
		for name := range files {
			if strings.HasPrefix(name, "xl/worksheets/sheet") && strings.HasSuffix(name, ".xml") {
				names = append(names, name)
			}
		}
		sort.Strings(names)
		for i, n := range names {
			refs = append(refs, sheetRef{name: fmt.Sprintf("Sheet%d", i+1), file: n})
		}
	}
	if len(refs) == 0 {
		return nil, errors.New("در فایل هیچ برگه‌ای پیدا نشد.")
	}
	if len(refs) > migEngineMaxSheets {
		refs = refs[:migEngineMaxSheets]
	}
	var tables []MigEngineTable
	for _, ref := range refs {
		raw, err := read(ref.file)
		if err != nil {
			continue
		}
		var sheet migXLSXSheet
		if xml.Unmarshal(raw, &sheet) != nil {
			continue
		}
		var records [][]string
		for _, row := range sheet.Rows {
			if len(records) > migEngineMaxRows {
				return nil, fmt.Errorf("تعداد ردیف‌ها بیش از حد مجاز (%d) است.", migEngineMaxRows)
			}
			values := map[int]string{}
			maxCol := -1
			for _, cell := range row.Cells {
				ci := migXLSXCol(cell.Ref)
				if ci < 0 {
					ci = len(values)
				}
				if ci >= migEngineMaxCols {
					continue
				}
				var v string
				switch cell.Type {
				case "s":
					if n, err := strconv.Atoi(strings.TrimSpace(cell.Value)); err == nil && n >= 0 && n < len(shared) {
						v = shared[n]
					}
				case "inlineStr":
					if cell.Inline != nil {
						var sb strings.Builder
						for _, t := range cell.Inline.Texts {
							sb.WriteString(t)
						}
						for _, run := range cell.Inline.Runs {
							sb.WriteString(run.Text)
						}
						v = sb.String()
					}
				case "b":
					if cell.Value == "1" {
						v = "TRUE"
					} else {
						v = "FALSE"
					}
				default:
					v = cell.Value
					if strings.HasSuffix(v, ".0") {
						if _, err := strconv.ParseFloat(v, 64); err == nil {
							v = strings.TrimSuffix(v, ".0")
						}
					}
				}
				values[ci] = v
				if ci > maxCol {
					maxCol = ci
				}
			}
			if maxCol < 0 {
				continue
			}
			rec := make([]string, maxCol+1)
			empty := true
			for i := 0; i <= maxCol; i++ {
				rec[i] = values[i]
				if strings.TrimSpace(rec[i]) != "" {
					empty = false
				}
			}
			if !empty {
				records = append(records, rec)
			}
		}
		if len(records) == 0 {
			continue
		}
		headers := make([]string, len(records[0]))
		for i, h := range records[0] {
			headers[i] = MigNorm(h)
		}
		tables = append(tables, MigEngineTable{Sheet: ref.name, Headers: headers, Rows: records[1:]})
	}
	if len(tables) == 0 {
		return nil, errors.New("در فایل هیچ جدولی پیدا نشد.")
	}
	return tables, nil
}

// ── Inspect / choose ────────────────────────────────────────────────────────

type MigInspectField struct {
	Key            string `json:"key"`
	Title          string `json:"title"`
	Required       bool   `json:"required"`
	Hint           string `json:"hint,omitempty"`
	DetectedIndex  int    `json:"detectedIndex"`
	DetectedHeader string `json:"detectedHeader,omitempty"`
}
type MigInspectSheet struct {
	Sheet           string            `json:"sheet"`
	Headers         []string          `json:"headers"`
	RowCount        int               `json:"rowCount"`
	Fields          []MigInspectField `json:"fields"`
	MissingRequired []string          `json:"missingRequired"`
	Sample          [][]string        `json:"sample"`
}
type MigInspectResult struct {
	Kind     string            `json:"kind"`
	FileName string            `json:"fileName"`
	Sheets   []MigInspectSheet `json:"sheets"`
	Best     string            `json:"best,omitempty"`
	Entities []MigEntityDef    `json:"entities,omitempty"`
}

// MigEngineInspect mirrors inspectTables: no DB writes, mapping guess + sample.
// Sample cells that look like national codes are masked.
func MigEngineInspect(kind, fileName string, tables []MigEngineTable) MigInspectResult {
	specs := MigFieldSpecs[kind]
	res := MigInspectResult{Kind: kind, FileName: fileName, Sheets: []MigInspectSheet{}}
	bestScore := -1
	for _, t := range tables {
		sh := MigInspectSheet{Sheet: t.Sheet, Headers: t.Headers, RowCount: len(t.Rows), Fields: []MigInspectField{}, MissingRequired: []string{}, Sample: [][]string{}}
		score := 0
		for _, sp := range specs {
			idx := migPickCol(t.Headers, sp.Aliases)
			f := MigInspectField{Key: sp.Key, Title: sp.Title, Required: sp.Required, Hint: sp.Hint, DetectedIndex: idx}
			if idx >= 0 && idx < len(t.Headers) {
				f.DetectedHeader = t.Headers[idx]
				score++
			} else if sp.Required {
				sh.MissingRequired = append(sh.MissingRequired, sp.Title)
			}
			sh.Fields = append(sh.Fields, f)
		}
		for i := 0; i < len(t.Rows) && i < 5; i++ {
			row := make([]string, len(t.Headers))
			for j := range t.Headers {
				if j < len(t.Rows[i]) {
					row[j] = migMaskCell(t.Rows[i][j])
				}
			}
			sh.Sample = append(sh.Sample, row)
		}
		if score > bestScore {
			bestScore = score
			res.Best = t.Sheet
		}
		res.Sheets = append(res.Sheets, sh)
	}
	return res
}

var migNationalRe = regexp.MustCompile(`^\d{10}$`)

func migMaskCell(v string) string {
	s := MigNorm(v)
	if migNationalRe.MatchString(s) {
		return s[:2] + "******" + s[8:]
	}
	return v
}

// migChooseTable mirrors chooseTable: explicit sheet, else best field match.
func migChooseTable(tables []MigEngineTable, kind, sheetWanted string, columnMap map[string]int) (MigEngineTable, error) {
	if len(tables) == 0 {
		return MigEngineTable{}, errors.New("در فایل هیچ جدولی پیدا نشد.")
	}
	var picked *MigEngineTable
	if sheetWanted != "" {
		for i := range tables {
			if tables[i].Sheet == sheetWanted {
				picked = &tables[i]
				break
			}
		}
		if picked == nil {
			return MigEngineTable{}, errors.New("برگهٔ انتخاب‌شده در فایل نیست.")
		}
	} else {
		specs := MigFieldSpecs[kind]
		best := -1
		for i := range tables {
			score := 0
			for _, sp := range specs {
				if migPickCol(tables[i].Headers, sp.Aliases) >= 0 {
					score++
				}
			}
			if score > best {
				best = score
				picked = &tables[i]
			}
		}
	}
	out := *picked
	if len(columnMap) > 0 {
		// UI sends field-key -> column index; cell() looks up by header alias,
		// so expand each field key to its title + aliases.
		clean := map[string]int{}
		for k, v := range columnMap {
			if v == -1 {
				continue // explicitly unmapped
			}
			if v < 0 || v >= len(out.Headers) {
				return MigEngineTable{}, errors.New("نگاشت ستون‌ها خارج از محدودهٔ فایل است.")
			}
			clean[k] = v
			for _, sp := range MigFieldSpecs[kind] {
				if sp.Key == k {
					clean[sp.Title] = v
					for _, a := range sp.Aliases {
						clean[a] = v
					}
				}
			}
		}
		out.ColumnMap = clean
	}
	return out, nil
}

// ── Prepare (pure validation/normalisation, port of prepare + row parsers) ──

func migCodeOf(v string) string {
	s := MigNorm(v)
	if regexp.MustCompile(`^-?\d+\.0+$`).MatchString(s) {
		return regexp.MustCompile(`\.0+$`).ReplaceAllString(s, "")
	}
	return s
}

func migBoolFa(v string) bool {
	switch strings.ToLower(MigNorm(v)) {
	case "1", "بله", "true", "yes", "y", "✓", "فعال", "تسویه":
		return true
	}
	return false
}

func migCheckNationalCode(code string) string {
	if !regexp.MustCompile(`^\d{10}$`).MatchString(code) {
		return "format"
	}
	same := true
	for i := 1; i < 10; i++ {
		if code[i] != code[0] {
			same = false
		}
	}
	if same {
		return "checksum"
	}
	sum := 0
	for i := 0; i < 9; i++ {
		sum += int(code[i]-'0') * (10 - i)
	}
	r := sum % 11
	check := int(code[9] - '0')
	want := r
	if r >= 2 {
		want = 11 - r
	}
	if want == check {
		return "ok"
	}
	return "checksum"
}

// migDateFa: Jalali or Gregorian date → time (nil when unparsable).
func migDateFa(v string) *time.Time {
	s := strings.NewReplacer("-", "/", ".", "/").Replace(MigNorm(v))
	if s == "" {
		return nil
	}
	if m := regexp.MustCompile(`^(\d{4})/(\d{1,2})/(\d{1,2})$`).FindStringSubmatch(s); m != nil {
		y, _ := strconv.Atoi(m[1])
		mo, _ := strconv.Atoi(m[2])
		d, _ := strconv.Atoi(m[3])
		if y >= 1700 { // Gregorian
			t := time.Date(y, time.Month(mo), d, 8, 30, 0, 0, time.UTC)
			return &t
		}
		g := jalali.ToGregorian(y, mo, d)
		t := time.Date(g.Y, time.Month(g.M), g.D, 8, 30, 0, 0, time.UTC)
		return &t
	}
	if t, err := time.Parse(time.RFC3339, MigNorm(v)); err == nil {
		return &t
	}
	return nil
}

func migJalaliStr(v string) string {
	s := strings.NewReplacer("-", "/", ".", "/").Replace(MigNorm(v))
	if regexp.MustCompile(`^\d{4}/\d{1,2}/\d{1,2}$`).MatchString(s) {
		return s
	}
	return ""
}

func migGender(v string) string {
	switch strings.ToLower(MigNorm(v)) {
	case "مرد", "مذکر", "male", "m", "آقای", "اقای":
		return "MALE"
	case "زن", "مونث", "female", "f", "خانم":
		return "FEMALE"
	}
	if u := strings.ToUpper(MigNorm(v)); u == "MALE" || u == "FEMALE" {
		return u
	}
	return ""
}

func migActive(v string) bool {
	if MigNorm(v) == "" {
		return true
	}
	s := strings.ToLower(MigNorm(v))
	return !(strings.Contains(s, "غیرفعال") || strings.Contains(s, "غير فعال") ||
		strings.Contains(s, "منحل") || strings.Contains(s, "inactive") || s == "0" || s == "خیر")
}

func migSplitFullName(full string, reversed bool) (title, first, last string) {
	parts := strings.Fields(MigNorm(full))
	titles := map[string]bool{"آقای": true, "اقای": true, "جناب": true, "خانم": true, "سرکار": true, "دکتر": true, "مهندس": true, "استاد": true, "حاج": true}
	for len(parts) > 1 && titles[parts[0]] {
		if title != "" {
			title += " "
		}
		title += parts[0]
		parts = parts[1:]
	}
	if len(parts) == 0 {
		return title, "", ""
	}
	if len(parts) == 1 {
		return title, parts[0], parts[0]
	}
	if reversed {
		return title, parts[len(parts)-1], strings.Join(parts[:len(parts)-1], " ")
	}
	return title, parts[0], strings.Join(parts[1:], " ")
}

type migPrepared struct {
	report MigEngineReport
	rows   []map[string]any
}

// MigEnginePrepare is the pure stage shared by dry-run and commit, so the
// preview is exactly what commit will attempt.
func MigEnginePrepare(entity string, table MigEngineTable, fileName string) migPrepared {
	rep := MigEngineReport{Entity: entity, FileName: fileName, Sheet: table.Sheet,
		Errors: []MigRowMsg{}, Warnings: []MigRowMsg{}, Sample: []map[string]any{}}
	if len(table.Rows) == 0 {
		rep.Errors = append(rep.Errors, MigRowMsg{Row: 0, Msg: "فایل خالی یا بدون ردیف داده است."})
		rep.Invalid = 1
		return migPrepared{report: rep}
	}
	rep.Total = len(table.Rows)
	var rows []map[string]any
	get := func(i int, aliases ...string) string { return table.cell(i, aliases, false) }
	getExact := func(i int, aliases ...string) string { return table.cell(i, aliases, true) }
	spec := func(key string) []string {
		for _, sp := range MigFieldSpecs[entity] {
			if sp.Key == key {
				return sp.Aliases
			}
		}
		return []string{key}
	}
	g := func(i int, key string) string { return get(i, spec(key)...) }
	ge := func(i int, key string) string { return getExact(i, spec(key)...) }

	for i := range table.Rows {
		ln := i + 2
		errf := func(format string, args ...any) {
			rep.Errors = append(rep.Errors, MigRowMsg{Row: ln, Msg: fmt.Sprintf(format, args...)})
		}
		warnf := func(format string, args ...any) {
			rep.Warnings = append(rep.Warnings, MigRowMsg{Row: ln, Msg: fmt.Sprintf(format, args...)})
		}
		switch entity {
		case "faculty":
			name := g(i, "نام دانشکده")
			if name == "" {
				errf("نام دانشکده الزامی است.")
				continue
			}
			rows = append(rows, map[string]any{"code": migCodeOf(g(i, "کد دانشکده")), "name": name})
		case "department":
			name := g(i, "نام گروه")
			if name == "" {
				errf("نام گروه آموزشی الزامی است.")
				continue
			}
			code := migCodeOf(g(i, "کد گروه"))
			if code == "" {
				warnf("گروه «%s» بدون «کد گروه» است — تطبیق فقط با نام انجام می‌شود.", name)
			}
			if g(i, "نام دانشکده") == "" && g(i, "کد دانشکده") == "" {
				warnf("گروه «%s» بدون دانشکده است — به دانشکدهٔ پیش‌فرض وصل می‌شود.", name)
			}
			rows = append(rows, map[string]any{"code": code, "name": name,
				"facultyName": g(i, "نام دانشکده"), "facultyCode": migCodeOf(g(i, "کد دانشکده"))})
		case "major":
			code, name := migCodeOf(g(i, "کد رشته")), g(i, "نام رشته")
			if code == "" || name == "" {
				errf("کد رشته و نام رشته الزامی است.")
				continue
			}
			if g(i, "مقطع") == "" && g(i, "کد مقطع") == "" {
				warnf("رشتهٔ «%s» بدون مقطع است — ممکن است با رشتهٔ هم‌نام مقطع دیگر اشتباه شود.", name)
			}
			var minUnits any
			if raw := g(i, "حداقل واحد"); raw != "" {
				if n, ok := MigNum(raw); ok && n > 0 && n <= 400 {
					minUnits = int(math.Round(n))
				} else {
					warnf("حداقل واحد «%s» معتبر نیست — نادیده گرفته شد.", raw)
				}
			}
			for _, lbl := range []string{"تاریخ تاسیس", "تاریخ خاتمه", "آخرین جلسه شورای گسترش"} {
				if v := g(i, lbl); v != "" && migJalaliStr(v) == "" {
					warnf("%s «%s» قالب شمسی ندارد — نادیده گرفته شد.", lbl, v)
				}
			}
			rows = append(rows, map[string]any{
				"code": code, "name": name, "degreeName": g(i, "مقطع"), "degreeCode": migCodeOf(g(i, "کد مقطع")),
				"departmentName": g(i, "نام گروه آموزشی"), "departmentCode": migCodeOf(g(i, "کد گروه آموزشی")),
				"facultyName": g(i, "نام دانشکده"), "facultyCode": migCodeOf(g(i, "کد دانشکده")),
				"trackTitle": g(i, "گرایش"), "trackCode": migCodeOf(g(i, "کد گرایش")), "minUnits": minUnits,
				"standardCode": g(i, "کد استاندارد"), "establishedDate": migJalaliStr(g(i, "تاریخ تاسیس")),
				"terminatedDate": migJalaliStr(g(i, "تاریخ خاتمه")), "isActive": migActive(g(i, "فعال")),
				"headStaffCode": g(i, "کد استادی مدیر گروه"), "headName": g(i, "نام مدیر گروه"),
				"expertName": g(i, "کارشناس رشته"), "lastCouncilDate": migJalaliStr(g(i, "آخرین جلسه شورای گسترش")),
			})
		case "professor":
			staffCode := migCodeOf(g(i, "کد استادی"))
			if staffCode == "" {
				errf("کد استادی الزامی است (کلید یکتای استاد در سامانه).")
				continue
			}
			first, last, title := ge(i, "نام"), ge(i, "نام خانوادگی"), g(i, "لقب")
			if first == "" || last == "" {
				if full := ge(i, "نام و نام خانوادگی"); full != "" {
					t, f, l := migSplitFullName(full, false)
					if first == "" {
						first = f
					}
					if last == "" {
						last = l
					}
					if title == "" {
						title = t
					}
				}
			}
			if first == "" || last == "" {
				if full := ge(i, "نام خانوادگی و نام"); full != "" {
					t, f, l := migSplitFullName(full, true)
					if first == "" {
						first = f
					}
					if last == "" {
						last = l
					}
					if title == "" {
						title = t
					}
				}
			}
			if first == "" || last == "" {
				errf("نام و نام خانوادگی استاد %s خوانده نشد.", staffCode)
				continue
			}
			nc := migCodeOf(g(i, "کد ملی"))
			if nc != "" {
				switch migCheckNationalCode(nc) {
				case "format":
					warnf("کد ملی استاد %s قالب معتبر ندارد — بدون کد ملی ثبت می‌شود.", staffCode)
					nc = ""
				case "checksum":
					warnf("چک‌سام کد ملی استاد %s منطبق نیست (در دادهٔ قدیمی رایج است) — ثبت می‌شود.", staffCode)
				}
			} else {
				warnf("استاد %s کد ملی ندارد — حساب با شناسهٔ جایگزین ساخته می‌شود و امکان ورود ندارد.", staffCode)
			}
			var lastDegreeYear, maritalCode any
			if raw := g(i, "سال اخذ آخرین مدرک"); raw != "" {
				if n, ok := MigNum(raw); ok && n >= 1300 && n <= 1450 {
					lastDegreeYear = int(math.Round(n))
				} else {
					warnf("سال اخذ مدرک «%s» نامعتبر — نادیده گرفته شد.", raw)
				}
			}
			if n, ok := MigNum(g(i, "کد وضعیت تاهل")); ok {
				maritalCode = int(n)
			}
			if bd := g(i, "تاریخ تولد"); bd != "" && migJalaliStr(bd) == "" {
				warnf("تاریخ تولد استاد %s قالب شمسی ندارد — نادیده گرفته شد.", staffCode)
			}
			gender := migGender(g(i, "جنسیت"))
			if gender == "" {
				gender = migGender(title)
			}
			rows = append(rows, map[string]any{
				"staffCode": staffCode, "nationalCode": nc, "firstName": first, "lastName": last, "title": title,
				"departmentName": g(i, "گروه آموزشی"), "facultyName": g(i, "دانشکده"),
				"academicRank": g(i, "مرتبه علمی"), "degree": g(i, "مدرک"), "cooperationType": g(i, "طریقه همکاری"),
				"employmentType": g(i, "نوع استخدام"), "personnelNo": g(i, "شماره مستخدم"),
				"hireDate": migJalaliStr(g(i, "تاریخ استخدام")), "lastDegreeYear": lastDegreeYear,
				"fieldOfStudy": g(i, "رشته و گرایش"), "fieldMain": ge(i, "رشته"),
				"maritalStatus": g(i, "وضعیت تاهل"), "maritalStatusCode": maritalCode,
				"lastDegreeUniversity": g(i, "دانشگاه محل اخذ مدرک"), "lastDegreeCountryCode": g(i, "کد کشور آخرین مدرک"),
				"academicBase": g(i, "پایه استادی"), "birthProvince": g(i, "استان محل تولد"), "birthCity": g(i, "شهر محل تولد"),
				"bankAccountNo": g(i, "شماره حساب"), "phone": g(i, "تلفن ثابت"), "mobile": g(i, "موبایل"),
				"email": g(i, "ایمیل"), "gender": gender, "isActive": migActive(g(i, "فعال")),
				"fatherName": g(i, "نام پدر"), "birthCertNo": g(i, "شماره شناسنامه"),
				"birthDate": migJalaliStr(g(i, "تاریخ تولد")), "placeOfBirth": g(i, "محل تولد"),
				"placeOfIssue": g(i, "محل صدور"), "address": g(i, "آدرس"), "photoFile": g(i, "نام فایل عکس"),
			})
		case "student":
			nc := migCodeOf(g(i, "کد ملی"))
			first, last := ge(i, "نام"), ge(i, "نام خانوادگی")
			code := migCodeOf(g(i, "شماره دانشجویی"))
			if nc == "" || first == "" || last == "" || code == "" {
				errf("کد ملی/نام/نام خانوادگی/شماره دانشجویی الزامی است.")
				continue
			}
			switch migCheckNationalCode(nc) {
			case "format":
				errf("کد ملی دانشجو %s نامعتبر است.", code)
				continue
			case "checksum":
				warnf("چک‌سام کد ملی دانشجو %s منطبق نیست (ثبت می‌شود — در سیستم قدیمی هم رایج است).", code)
			}
			if !regexp.MustCompile(`^\d{8,14}$`).MatchString(code) {
				errf("شماره دانشجویی نامعتبر: %s", code)
				continue
			}
			entryYearF, _ := MigNum(g(i, "سال ورود"))
			entryYear := int(entryYearF)
			if entryYear < 1330 || entryYear > 1410 {
				warnf("سال ورود نامعمول برای دانشجو %s: %d", code, entryYear)
				if entryYear == 0 {
					entryYear = 1400
				}
			}
			entryTermF, _ := MigNum(g(i, "نیمسال ورود"))
			entryTerm := int(entryTermF)
			if entryTerm < 1 || entryTerm > 3 {
				entryTerm = 1
			}
			majorCode, majorName := migCodeOf(g(i, "کد رشته")), g(i, "نام رشته")
			if majorCode == "" && majorName == "" {
				warnf("دانشجو %s نه «کد رشته» دارد نه «نام رشته» — بدون رشته ثبت می‌شود.", code)
			} else if g(i, "مقطع") == "" && g(i, "کد مقطع") == "" && majorCode == "" {
				warnf("رشتهٔ دانشجو %s فقط با نام می‌آید (بدون کد و مقطع) — خطر تطبیق اشتباه هست.", code)
			}
			statusRaw := g(i, "وضعیت")
			if statusRaw == "" {
				statusRaw = "فعال"
			}
			statusMap := map[string]string{"فعال": "ACTIVE", "active": "ACTIVE", "مسدود": "BLOCKED_COMMISSION",
				"blocked": "BLOCKED_COMMISSION", "فارغالتحصیل": "GRADUATED", "graduated": "GRADUATED",
				"اخراج": "EXPELLED", "انصراف": "EXPELLED", "expelled": "EXPELLED", "مرخصی": "ON_LEAVE"}
			key := strings.NewReplacer("‌", "", " ", "").Replace(strings.ToLower(MigNorm(statusRaw)))
			status, ok := statusMap[key]
			if !ok {
				if regexp.MustCompile(`^[A-Z_]+$`).MatchString(statusRaw) {
					status = statusRaw
				} else {
					status = "ACTIVE"
				}
			}
			rows = append(rows, map[string]any{
				"nationalCode": nc, "firstName": first, "lastName": last, "studentCode": code,
				"entryYear": entryYear, "entryTerm": entryTerm, "majorName": majorName, "majorCode": majorCode,
				"degreeName": g(i, "مقطع"), "degreeCode": migCodeOf(g(i, "کد مقطع")), "status": status,
				"birthCertNo": g(i, "شماره شناسنامه"), "birthCertSeries": g(i, "سریال شناسنامه"),
				"placeOfBirth": g(i, "محل تولد"), "placeOfIssue": g(i, "محل صدور"),
				"birthDate": migDateFa(g(i, "تاریخ تولد")), "fatherName": g(i, "نام پدر"),
				"gender": migGender(g(i, "جنسیت")), "address": g(i, "آدرس"), "photoFile": g(i, "نام فایل عکس"),
			})
		case "course":
			code, title := migCodeOf(g(i, "کد درس")), g(i, "نام درس")
			if code == "" || title == "" {
				errf("کد درس و نام درس الزامی است.")
				continue
			}
			units, unitsOk := MigNum(ge(i, "واحد"))
			theory, theoryOk := MigNum(g(i, "واحد نظری"))
			practical, practicalOk := MigNum(g(i, "واحد عملی"))
			if !unitsOk && (theoryOk || practicalOk) {
				units, unitsOk = theory+practical, true
			}
			if !unitsOk || units <= 0 || units > 12 {
				errf("واحد درس %s نامعتبر است.", code)
				continue
			}
			typ := g(i, "نوع")
			if !theoryOk && !practicalOk {
				if regexp.MustCompile(`عمل|آزمایش|کارگاه|practical|lab|workshop`).MatchString(strings.ToLower(MigNorm(typ))) {
					theory, practical = 0, units
				} else {
					theory, practical = units, 0
				}
				warnf("واحد نظری/عملی درس %s در فایل نبود — بر اساس نوع درس تفکیک شد.", code)
			} else if math.Abs(theory+practical-units) > 0.01 {
				warnf("جمع واحد نظری/عملی درس %s با «واحد» نمی‌خواند — ملاک ستون «واحد» است.", code)
			}
			if theory < 0 || practical < 0 {
				errf("واحد نظری/عملی درس %s نمی‌تواند منفی باشد.", code)
				continue
			}
			rows = append(rows, map[string]any{
				"code": code, "title": title, "units": units, "theory": theory, "practical": practical,
				"courseType": typ, "degreeName": g(i, "مقطع"), "degreeCode": migCodeOf(g(i, "کد مقطع")),
				"deptName": g(i, "نام گروه آموزشی"), "deptCode": migCodeOf(g(i, "کد گروه آموزشی")),
				"prereqText": g(i, "پیش‌نیاز"), "coreqText": g(i, "هم‌نیاز"), "equivText": g(i, "هم‌ارز"),
			})
		case "term":
			code := migCodeOf(g(i, "کد ترم"))
			if !regexp.MustCompile(`^\d{3,5}$`).MatchString(code) {
				errf("کد ترم نامعتبر: %s", code)
				continue
			}
			title := g(i, "عنوان ترم")
			if title == "" {
				title = "ترم " + code
			}
			rows = append(rows, map[string]any{"termCode": code, "title": title, "isCurrent": migBoolFa(g(i, "ترم جاری"))})
		case "enrollment":
			sc, cc, tc := migCodeOf(g(i, "شماره دانشجویی")), migCodeOf(g(i, "کد درس")), migCodeOf(g(i, "کد ترم"))
			if sc == "" || cc == "" || tc == "" {
				errf("شماره دانشجویی، کد درس و کد ترم الزامی است.")
				continue
			}
			var grade any
			gradeStatus := "PENDING"
			if raw := g(i, "نمره"); raw != "" {
				if n, ok := MigNum(raw); ok {
					if n < 0 || n > 20 {
						errf("نمره خارج از بازه: %s", raw)
						continue
					}
					grade = n
					gradeStatus = migComputeGradeStatus(n)
				} else if q, ok := MigQualitative[strings.ToLower(MigNorm(raw))]; ok {
					if q.Value != nil {
						grade = *q.Value
					}
					gradeStatus = q.Status
				} else {
					errf("مقدار نمره «%s» شناخته نشد.", raw)
					continue
				}
			}
			if gs := g(i, "وضعیت نمره"); gs != "" {
				gsMap := map[string]string{"قطعی": "FINALIZED", "موقت": "TEMPORARY", "finalized": "FINALIZED", "temporary": "TEMPORARY"}
				if v, ok := gsMap[strings.ToLower(MigNorm(gs))]; ok && grade != nil {
					gradeStatus = v
				} else if regexp.MustCompile(`^[A-Z_]+$`).MatchString(gs) {
					gradeStatus = gs
				}
			}
			rows = append(rows, map[string]any{"studentCode": sc, "courseCode": cc, "termCode": tc,
				"gradeValue": grade, "gradeStatus": gradeStatus})
		case "ledger":
			sc, tc := migCodeOf(g(i, "شماره دانشجویی")), migCodeOf(g(i, "کد ترم"))
			ttRaw := g(i, "نوع")
			amount, amountOk := MigNum(g(i, "مبلغ"))
			txMap := map[string]string{"بدهی": "DEBIT", "قبض": "DEBIT", "debit": "DEBIT", "طلب": "CREDIT",
				"بستانکار": "CREDIT", "پرداخت": "CREDIT", "واریز": "CREDIT", "credit": "CREDIT", "برگشت": "CREDIT"}
			tt, ok := txMap[strings.ToLower(MigNorm(ttRaw))]
			if !ok && regexp.MustCompile(`^[A-Z]+$`).MatchString(ttRaw) {
				tt, ok = ttRaw, true
			}
			if sc == "" {
				errf("شماره دانشجویی الزامی است.")
				continue
			}
			if !ok {
				errf("نوع تراکنش نامعتبر: «%s» (بدهی/پرداخت)", ttRaw)
				continue
			}
			if !amountOk || amount <= 0 {
				errf("مبلغ نامعتبر برای دانشجو %s.", sc)
				continue
			}
			desc := g(i, "شرح")
			if desc == "" {
				desc = "مهاجرت از سیستم قدیمی"
			}
			dt := migDateFa(g(i, "تاریخ"))
			rows = append(rows, map[string]any{"studentCode": sc, "termCode": tc, "transactionType": tt,
				"amount": int64(math.Round(amount)), "description": desc, "createdAt": dt})
		case "clearance":
			sc, tc := migCodeOf(g(i, "شماره دانشجویی")), migCodeOf(g(i, "کد ترم"))
			if sc == "" || tc == "" {
				errf("شماره دانشجویی و کد ترم الزامی است.")
				continue
			}
			rows = append(rows, map[string]any{"studentCode": sc, "termCode": tc, "isCleared": migBoolFa(g(i, "تسویه"))})
		case "curriculum":
			majorCode, majorName := migCodeOf(g(i, "کد رشته")), g(i, "نام رشته")
			courseCode := migCodeOf(g(i, "کد درس"))
			if majorCode == "" && majorName == "" {
				errf("کد یا نام رشته الزامی است.")
				continue
			}
			if courseCode == "" {
				errf("کد درس الزامی است.")
				continue
			}
			var entryFrom, entryTo any
			if raw := g(i, "از ورودی"); raw != "" {
				if n, ok := MigNum(raw); ok && n >= 1300 && n <= 1500 {
					entryFrom = int(n)
				} else {
					errf("«از ورودی» نامعتبر: %s (۱۳۰۰..۱۵۰۰)", raw)
					continue
				}
			}
			if raw := g(i, "تا ورودی"); raw != "" {
				if n, ok := MigNum(raw); ok && n >= 1300 && n <= 1500 {
					entryTo = int(n)
				} else {
					errf("«تا ورودی» نامعتبر: %s (۱۳۰۰..۱۵۰۰)", raw)
					continue
				}
			}
			if entryFrom != nil && entryTo != nil && entryTo.(int) < entryFrom.(int) {
				errf("«تا ورودی» کوچک‌تر از «از ورودی» است.")
				continue
			}
			var sem any
			if n, ok := MigNum(g(i, "ترم پیشنهادی")); ok {
				if n >= 1 && n <= 9 {
					sem = int(n)
				} else {
					warnf("ترم پیشنهادی «%v» خارج از بازهٔ ۱..۹ است — خالی گذاشته می‌شود.", n)
				}
			}
			roleRaw := g(i, "نقش")
			role := ""
			if roleRaw != "" {
				roleMap := map[string]string{"پایه": "CORE", "core": "CORE", "اصلی": "MAJOR", "major": "MAJOR",
					"تخصصی": "SPECIALIZED", "specialized": "SPECIALIZED", "اختیاری": "ELECTIVE", "انتخابی": "ELECTIVE",
					"elective": "ELECTIVE", "عمومی": "GENERAL", "مشترک": "GENERAL", "general": "GENERAL",
					"پایاننامه": "THESIS", "thesis": "THESIS", "کارآموزی": "INTERNSHIP", "کارورزی": "INTERNSHIP",
					"internship": "INTERNSHIP", "کارگاه": "WORKSHOP", "workshop": "WORKSHOP",
					"جبرانی": "COMPENSATORY", "compensatory": "COMPENSATORY"}
				key := strings.NewReplacer("‌", "", " ", "").Replace(strings.ToLower(MigNorm(roleRaw)))
				if v, ok := roleMap[key]; ok {
					role = v
				} else if v, ok := roleMap[strings.ToLower(MigNorm(roleRaw))]; ok {
					role = v
				} else if regexp.MustCompile(`^(CORE|MAJOR|SPECIALIZED|ELECTIVE|GENERAL|THESIS|INTERNSHIP|WORKSHOP|COMPENSATORY)$`).MatchString(strings.ToUpper(roleRaw)) {
					role = strings.ToUpper(roleRaw)
				} else {
					warnf("نقش درس «%s» شناخته نشد — از نوع درس در بانک خوانده می‌شود.", roleRaw)
				}
			}
			isReqRaw := g(i, "الزامی")
			isRequired := true
			if isReqRaw != "" {
				isRequired = migBoolFa(isReqRaw)
			}
			rows = append(rows, map[string]any{
				"majorCode": majorCode, "majorName": majorName, "degreeCode": migCodeOf(g(i, "کد مقطع")),
				"degreeName": g(i, "مقطع"), "entryYearFrom": entryFrom, "entryYearTo": entryTo,
				"courseCode": courseCode, "courseTitle": g(i, "نام درس"),
				"recommendedSemester": sem, "roleType": role, "isRequired": isRequired,
			})
		default:
			errf("نوع داده نامعتبر است.")
		}
	}
	rep.Invalid = len(rep.Errors)
	for i := 0; i < len(rows) && i < 5; i++ {
		rep.Sample = append(rep.Sample, migRedactSample(rows[i]))
	}
	return migPrepared{report: rep, rows: rows}
}

func migRedactSample(row map[string]any) map[string]any {
	out := map[string]any{}
	for k, v := range row {
		switch k {
		case "nationalCode":
			out[k] = migMaskCell(fmt.Sprint(v))
		case "bankAccountNo", "address", "mobile", "email", "phone":
			if fmt.Sprint(v) != "" {
				out[k] = "***"
			} else {
				out[k] = v
			}
		case "birthDate", "createdAt":
			if t, ok := v.(*time.Time); ok && t != nil {
				out[k] = t.Format("2006-01-02")
			} else {
				out[k] = v
			}
		default:
			out[k] = v
		}
	}
	return out
}

func migStr(row map[string]any, key string) string {
	if v, ok := row[key].(string); ok {
		return v
	}
	return ""
}
func migBool(row map[string]any, key string) bool {
	v, _ := row[key].(bool)
	return v
}
func migIntPtr(row map[string]any, key string) *int {
	if v, ok := row[key].(int); ok {
		return &v
	}
	return nil
}

// ── DB helpers ──────────────────────────────────────────────────────────────

func (s *Service) migRows(ctx context.Context, q string, args ...any) ([]map[string]any, error) {
	rows, err := s.DB.Pool.Query(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []map[string]any
	fields := rows.FieldDescriptions()
	for rows.Next() {
		vals, err := rows.Values()
		if err != nil {
			continue
		}
		m := map[string]any{}
		for i, f := range fields {
			m[string(f.Name)] = vals[i]
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

func migID(v any) int64 {
	switch n := v.(type) {
	case int64:
		return n
	case int32:
		return int64(n)
	case int:
		return int64(n)
	case float64:
		return int64(n)
	}
	return 0
}
func migS(v any) string {
	if v == nil {
		return ""
	}
	if s, ok := v.(string); ok {
		return s
	}
	return fmt.Sprint(v)
}
func migNormKey(v any) string { return strings.ToLower(MigNorm(migS(v))) }

// uniScope returns a SQL fragment + arg for scoping a universityId column.
// Strict: only that university. Loose: that university or university-less rows
// (shared reference data created before multi-tenancy).
func migUniCond(col string, uni *int64, strict bool, startArg int) (string, []any) {
	if uni == nil {
		return "", nil
	}
	if strict {
		return fmt.Sprintf(" and %s = $%d", col, startArg), []any{*uni}
	}
	return fmt.Sprintf(" and (%s = $%d or %s is null)", col, startArg, col), []any{*uni}
}

func (s *Service) migRewriter(ctx context.Context, sourceCode, domain string, enabled bool) func(string) string {
	if !enabled {
		return func(c string) string { return c }
	}
	resolver, err := s.MigResolverFor(ctx, sourceCode, domain)
	if err != nil {
		return func(c string) string { return c }
	}
	return func(c string) string {
		if opt, ok := resolver[MigNorm(c)]; ok && opt.Code != "" && MigNorm(opt.Code) != MigNorm(c) {
			return opt.Code
		}
		return c
	}
}

func migOneTimePassword() string {
	buf := make([]byte, 18)
	if _, err := rand.Read(buf); err != nil {
		return base64.RawURLEncoding.EncodeToString([]byte(fmt.Sprint(time.Now().UnixNano())))[:24]
	}
	return base64.RawURLEncoding.EncodeToString(buf)[:24]
}

// migInsertUser creates a user with encrypted national code + random OTP.
// Returns (userID, otp, created). Existing user (same blind index, same or
// null university) is returned with created=false and no OTP.
func (s *Service) migInsertUser(ctx context.Context, nc, first, last string, uni *int64, extra map[string]any) (int64, string, bool, error) {
	blind := pii.BlindOrEmpty(nc, "users.nationalCode")
	enc := pii.EncryptOrEmpty(nc)
	if blind == "" || enc == "" {
		return 0, "", false, errors.New("کلید رمزنگاری اطلاعات هویتی (AFAGH_PII_KEY) تنظیم نشده است.")
	}
	var existing int64
	err := s.DB.Pool.QueryRow(ctx,
		`select id from users where "nationalCodeBlindIndex" = $1 and ($2::bigint is null or "universityId" = $2 or "universityId" is null) order by id limit 1`,
		blind, uni).Scan(&existing)
	if err == nil && existing > 0 {
		return existing, "", false, nil
	}
	otp := migOneTimePassword()
	hash, err := authn.HashPassword(otp)
	if err != nil {
		return 0, "", false, err
	}
	cols := []string{`"nationalCodeEnc"`, `"nationalCodeBlindIndex"`, `"firstName"`, `"lastName"`, `"passwordHash"`, `"mustChangePassword"`, `"isActive"`, `"universityId"`}
	vals := []any{enc, blind, first, last, hash, 1, 1, uni}
	allowed := map[string]bool{"mobile": true, "email": true, "birthCertNo": true, "birthCertSeries": true,
		"placeOfBirth": true, "placeOfIssue": true, "birthDate": true, "fatherName": true, "gender": true,
		"address": true, "photoFileName": true}
	for k, v := range extra {
		if !allowed[k] || v == nil || migS(v) == "" {
			continue
		}
		cols = append(cols, `"`+k+`"`)
		vals = append(vals, v)
	}
	ph := make([]string, len(vals))
	for i := range vals {
		ph[i] = fmt.Sprintf("$%d", i+1)
	}
	var id int64
	err = s.DB.Pool.QueryRow(ctx,
		`insert into users (`+strings.Join(cols, ",")+`) values (`+strings.Join(ph, ",")+`) returning id`, vals...).Scan(&id)
	if err != nil {
		// Race / unique clash: re-read.
		if e2 := s.DB.Pool.QueryRow(ctx, `select id from users where "nationalCodeBlindIndex" = $1 order by id limit 1`, blind).Scan(&existing); e2 == nil {
			return existing, "", false, nil
		}
		return 0, "", false, err
	}
	return id, otp, true, nil
}

func (s *Service) migEnsureFaculty(ctx context.Context, name, code string, uni *int64, rep *MigEngineReport) *int64 {
	if name == "" && code == "" {
		return nil
	}
	cond, args := migUniCond(`"universityId"`, uni, false, 1)
	all, err := s.migRows(ctx, `select id, name, coalesce("facultyCode",'') as code from faculties where true`+cond, args...)
	if err != nil {
		return nil
	}
	if code != "" {
		for _, f := range all {
			if migNormKey(f["code"]) == migNormKey(code) {
				id := migID(f["id"])
				return &id
			}
		}
	}
	if name != "" {
		var hits []map[string]any
		for _, f := range all {
			if migNormKey(f["name"]) == migNormKey(name) {
				hits = append(hits, f)
			}
		}
		if len(hits) > 1 {
			rep.Errors = append(rep.Errors, MigRowMsg{Row: 0, Msg: fmt.Sprintf("چند دانشکده به نام «%s» هست و «کد دانشکده» نیامده — تطبیق قطعی ممکن نیست.", name)})
			return nil
		}
		if len(hits) == 1 {
			id := migID(hits[0]["id"])
			if code != "" && migS(hits[0]["code"]) == "" {
				_, _ = s.DB.Pool.Exec(ctx, `update faculties set "facultyCode" = $2 where id = $1`, id, code)
			}
			return &id
		}
	}
	label := name
	if label == "" {
		label = code
	}
	var id int64
	err = s.DB.Pool.QueryRow(ctx,
		`insert into faculties (name, "facultyCode", "universityId") values ($1,$2,$3) returning id`,
		label, nilIfEmpty(code), uni).Scan(&id)
	if err != nil {
		return nil
	}
	rep.Warnings = append(rep.Warnings, MigRowMsg{Row: 0, Msg: fmt.Sprintf("دانشکدهٔ «%s» در سامانه نبود — خودکار ساخته شد.", label)})
	return &id
}

func (s *Service) migEnsureDepartment(ctx context.Context, name, code string, facultyID, uni *int64, rep *MigEngineReport) *int64 {
	if name == "" && code == "" {
		return nil
	}
	cond, args := migUniCond(`"universityId"`, uni, false, 1)
	all, err := s.migRows(ctx, `select id, name, coalesce("departmentCode",'') as code, "facultyId" from departments where true`+cond, args...)
	if err != nil {
		return nil
	}
	if code != "" {
		for _, d := range all {
			if migNormKey(d["code"]) == migNormKey(code) {
				id := migID(d["id"])
				return &id
			}
		}
	}
	if name != "" {
		var hits []map[string]any
		for _, d := range all {
			if migNormKey(d["name"]) != migNormKey(name) {
				continue
			}
			if facultyID != nil && migID(d["facultyId"]) != *facultyID {
				continue
			}
			hits = append(hits, d)
		}
		if len(hits) > 1 {
			rep.Errors = append(rep.Errors, MigRowMsg{Row: 0, Msg: fmt.Sprintf("چند گروه به نام «%s» هست و «کد گروه» نیامده — تطبیق قطعی ممکن نیست.", name)})
			return nil
		}
		if len(hits) == 1 {
			id := migID(hits[0]["id"])
			if code != "" && migS(hits[0]["code"]) == "" {
				_, _ = s.DB.Pool.Exec(ctx, `update departments set "departmentCode" = $2 where id = $1`, id, code)
			}
			return &id
		}
	}
	fid := facultyID
	if fid == nil {
		var first int64
		cond2, args2 := migUniCond(`"universityId"`, uni, false, 1)
		if err := s.DB.Pool.QueryRow(ctx, `select id from faculties where true`+cond2+` order by id limit 1`, args2...).Scan(&first); err == nil {
			fid = &first
		}
	}
	if fid == nil {
		rep.Errors = append(rep.Errors, MigRowMsg{Row: 0, Msg: fmt.Sprintf("گروه «%s» ساخته نشد — هیچ دانشکده‌ای تعریف نشده است؛ اول فایل دانشکده‌ها را وارد کنید.", name)})
		return nil
	}
	label := name
	if label == "" {
		label = code
	}
	var id int64
	err = s.DB.Pool.QueryRow(ctx,
		`insert into departments (name, "facultyId", "departmentCode", "universityId") values ($1,$2,$3,$4) returning id`,
		label, *fid, nilIfEmpty(code), uni).Scan(&id)
	if err != nil {
		return nil
	}
	rep.Warnings = append(rep.Warnings, MigRowMsg{Row: 0, Msg: fmt.Sprintf("گروه آموزشی «%s» در سامانه نبود — خودکار ساخته شد.", label)})
	return &id
}

func (s *Service) migDegreeRows(ctx context.Context) []map[string]any {
	rows, _ := s.migRows(ctx, `select id, code, title from degree_level_configs order by id`)
	return rows
}

// migResolveDegree: code first, then codemap, then title/code text.
func (s *Service) migResolveDegree(ctx context.Context, sourceCode, degreeCode, degreeName string) *int64 {
	degrees := s.migDegreeRows(ctx)
	resolver, _ := s.MigResolverFor(ctx, sourceCode, "DEGREE")
	for _, key := range []string{degreeCode, degreeName} {
		if key == "" {
			continue
		}
		for _, d := range degrees {
			if migNormKey(d["code"]) == migNormKey(key) || migNormKey(d["title"]) == migNormKey(key) {
				id := migID(d["id"])
				return &id
			}
		}
		if opt, ok := resolver[MigNorm(key)]; ok && opt.ID != nil {
			return opt.ID
		}
	}
	return nil
}

// ── Dry-run ─────────────────────────────────────────────────────────────────

// MigEngineDryRun simulates the commit against current DB state (no writes
// except the migration_runs log row, like upstream logDryRun).
func (s *Service) MigEngineDryRun(ctx context.Context, user *session.User, entity, fileName string, tables []MigEngineTable, opts MigEngineOptions) (*MigEngineReport, error) {
	table, err := migChooseTable(tables, entity, opts.Sheet, opts.ColumnMap)
	if err != nil {
		return nil, err
	}
	prep := MigEnginePrepare(entity, table, fileName)
	rep := prep.report
	rep.Sheets = migSheetNames(tables)
	uni := opts.UniversityID

	exists := func(q string, args ...any) bool {
		var n int
		if err := s.DB.Pool.QueryRow(ctx, q, args...).Scan(&n); err != nil {
			return false
		}
		return n > 0
	}
	uniCond := func(col string, arg int) (string, []any) { return migUniCond(col, uni, false, arg) }

	for _, r := range prep.rows {
		switch entity {
		case "faculty":
			cond, args := uniCond(`"universityId"`, 3)
			if exists(`select count(*) from faculties where (coalesce("facultyCode",'') <> '' and lower("facultyCode") = lower($1) or lower(name) = lower($2))`+cond,
				append([]any{migStr(r, "code"), migStr(r, "name")}, args...)...) {
				rep.Existing++
			} else {
				rep.WillInsert++
			}
		case "department":
			cond, args := uniCond(`"universityId"`, 3)
			if exists(`select count(*) from departments where (coalesce("departmentCode",'') <> '' and lower("departmentCode") = lower($1) or lower(name) = lower($2))`+cond,
				append([]any{migStr(r, "code"), migStr(r, "name")}, args...)...) {
				rep.Existing++
			} else {
				rep.WillInsert++
			}
		case "major":
			cond, args := uniCond(`"universityId"`, 2)
			if exists(`select count(*) from majors where lower(coalesce("majorCode",'')) = lower($1)`+cond,
				append([]any{migStr(r, "code")}, args...)...) {
				rep.Existing++
			} else {
				rep.WillInsert++
			}
		case "professor":
			cond, args := uniCond(`"universityId"`, 2)
			if exists(`select count(*) from staff where lower("staffCode") = lower($1)`+cond,
				append([]any{migStr(r, "staffCode")}, args...)...) {
				rep.Existing++
			} else {
				rep.WillInsert++
			}
		case "student":
			blind := pii.BlindOrEmpty(migStr(r, "nationalCode"), "users.nationalCode")
			cond, args := uniCond(`"universityId"`, 2)
			if exists(`select count(*) from students where "studentCode" = $1`+cond,
				append([]any{migStr(r, "studentCode")}, args...)...) ||
				(blind != "" && exists(`select count(*) from users where "nationalCodeBlindIndex" = $1`, blind)) {
				rep.Existing++
				rep.Warnings = append(rep.Warnings, MigRowMsg{Row: 0, Msg: fmt.Sprintf("دانشجو %s از قبل موجود است — نادیده گرفته می‌شود.", migStr(r, "studentCode"))})
			} else {
				rep.WillInsert++
			}
		case "course":
			cond, args := uniCond(`"universityId"`, 2)
			if exists(`select count(*) from courses where lower(code) = lower($1)`+cond,
				append([]any{migStr(r, "code")}, args...)...) {
				rep.Existing++
			} else {
				rep.WillInsert++
			}
		case "term":
			cond, args := uniCond(`"universityId"`, 2)
			if exists(`select count(*) from academic_terms where "termCode" = $1`+cond,
				append([]any{migStr(r, "termCode")}, args...)...) {
				rep.Existing++
			} else {
				rep.WillInsert++
			}
		case "enrollment", "ledger", "clearance":
			cond, args := uniCond(`"universityId"`, 2)
			if !exists(`select count(*) from students where "studentCode" = $1`+cond,
				append([]any{migStr(r, "studentCode")}, args...)...) {
				rep.Invalid++
				rep.Errors = append(rep.Errors, MigRowMsg{Row: 0, Msg: fmt.Sprintf("دانشجو %s در سامانه نیست — اول فایل دانشجویان را مهاجرت کنید.", migStr(r, "studentCode"))})
			} else {
				rep.WillInsert++
			}
		case "curriculum":
			cond, args := migUniCond(`"universityId"`, uni, true, 3)
			majorOK := exists(`select count(*) from majors where (lower(coalesce("majorCode",'')) = lower($1) and $1 <> '' or lower(name) = lower($2))`+cond,
				append([]any{migStr(r, "majorCode"), migStr(r, "majorName")}, args...)...)
			cCond, cArgs := uniCond(`"universityId"`, 2)
			courseOK := exists(`select count(*) from courses where lower(code) = lower($1)`+cCond,
				append([]any{migStr(r, "courseCode")}, cArgs...)...)
			if !majorOK {
				rep.Invalid++
				rep.Errors = append(rep.Errors, MigRowMsg{Row: 0, Msg: fmt.Sprintf("رشته «%s» در سامانه نیست — اول فایل رشته‌ها را مهاجرت کنید.", migFirstNonEmpty(migStr(r, "majorCode"), migStr(r, "majorName")))})
			} else if !courseOK {
				rep.Invalid++
				rep.Errors = append(rep.Errors, MigRowMsg{Row: 0, Msg: fmt.Sprintf("درس %s در سامانه نیست — اول فایل دروس را مهاجرت کنید.", migStr(r, "courseCode"))})
			} else {
				rep.WillInsert++
			}
		}
	}
	migCapReport(&rep)
	s.migLogRun(ctx, user, &rep, "DRY", 0, 0)
	return &rep, nil
}

func migFirstNonEmpty(vals ...string) string {
	for _, v := range vals {
		if v != "" {
			return v
		}
	}
	return ""
}

func migSheetNames(tables []MigEngineTable) []string {
	out := []string{}
	for _, t := range tables {
		out = append(out, t.Sheet)
	}
	return out
}

func migCapReport(rep *MigEngineReport) {
	if len(rep.Errors) > 50 {
		rep.Errors = rep.Errors[:50]
	}
	if len(rep.Warnings) > 50 {
		rep.Warnings = rep.Warnings[:50]
	}
	if rep.Errors == nil {
		rep.Errors = []MigRowMsg{}
	}
	if rep.Warnings == nil {
		rep.Warnings = []MigRowMsg{}
	}
	if rep.Sample == nil {
		rep.Sample = []map[string]any{}
	}
}

// migLogRun persists the run with secrets redacted (OTP warnings stripped).
func (s *Service) migLogRun(ctx context.Context, user *session.User, rep *MigEngineReport, mode string, inserted, existing int) {
	redacted := *rep
	redacted.Warnings = make([]MigRowMsg, len(rep.Warnings))
	for i, w := range rep.Warnings {
		msg := w.Msg
		if strings.Contains(msg, "رمز یکبارمصرف") {
			msg = "رمز یکبارمصرف برای حساب تازه صادر شد (مقدار آن در گزارش ذخیره نمی‌شود)."
		}
		redacted.Warnings[i] = MigRowMsg{Row: w.Row, Msg: msg}
	}
	raw, _ := json.Marshal(redacted)
	status := "OK"
	if mode == "COMMIT" && len(rep.Errors) > 0 && inserted == 0 {
		status = "FAILED"
	}
	var uid any
	if user != nil {
		uid = user.ID
	}
	_, _ = s.DB.Pool.Exec(ctx,
		`insert into migration_runs (entity, "fileName", mode, "totalRows", inserted, "skippedExisting", invalid, report, status, "triggeredByUserId")
		 values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
		rep.Entity, nilIfEmpty(rep.FileName), mode, rep.Total, inserted, existing, rep.Invalid, string(raw), status, uid)
}

// MigEngineRuns lists recent migration_runs (upstream runs route, limit 30).
func (s *Service) MigEngineRuns(ctx context.Context, limit int) ([]map[string]any, error) {
	if limit <= 0 || limit > 100 {
		limit = 30
	}
	rows, err := s.migRows(ctx, `
		select id, entity, coalesce("fileName",'') as "fileName", mode, status,
		       coalesce("totalRows",0) as "totalRows", coalesce(inserted,0) as inserted,
		       coalesce("skippedExisting",0) as "skippedExisting", coalesce(invalid,0) as invalid,
		       "createdAt"::text as "createdAt"
		  from migration_runs order by id desc limit $1`, limit)
	if rows == nil {
		rows = []map[string]any{}
	}
	return rows, err
}

// ── Commit ──────────────────────────────────────────────────────────────────

// MigEngineCommit inserts idempotently per entity and logs migration_runs.
// Existing rows are never overwritten; only empty fields are completed.
func (s *Service) MigEngineCommit(ctx context.Context, user *session.User, entity, fileName string, tables []MigEngineTable, opts MigEngineOptions) (*MigEngineReport, error) {
	table, err := migChooseTable(tables, entity, opts.Sheet, opts.ColumnMap)
	if err != nil {
		return nil, err
	}
	prep := MigEnginePrepare(entity, table, fileName)
	rep := prep.report
	rep.Sheets = migSheetNames(tables)
	src := migCleanSource(opts.SourceCode)
	uni := opts.UniversityID
	inserted, existing := 0, 0

	switch entity {
	case "faculty":
		for _, r := range prep.rows {
			cond, args := migUniCond(`"universityId"`, uni, false, 1)
			all, _ := s.migRows(ctx, `select id, name, coalesce("facultyCode",'') as code from faculties where true`+cond, args...)
			var hit map[string]any
			for _, f := range all {
				if migStr(r, "code") != "" && migNormKey(f["code"]) == migNormKey(migStr(r, "code")) {
					hit = f
					break
				}
			}
			if hit == nil {
				for _, f := range all {
					if migNormKey(f["name"]) == migNormKey(migStr(r, "name")) {
						hit = f
						break
					}
				}
			}
			if hit != nil {
				existing++
				if migStr(r, "code") != "" && migS(hit["code"]) == "" {
					_, _ = s.DB.Pool.Exec(ctx, `update faculties set "facultyCode" = $2 where id = $1`, migID(hit["id"]), migStr(r, "code"))
				}
				continue
			}
			if _, err := s.DB.Pool.Exec(ctx,
				`insert into faculties (name, "facultyCode", "universityId") values ($1,$2,$3)`,
				migStr(r, "name"), nilIfEmpty(migStr(r, "code")), uni); err != nil {
				rep.Errors = append(rep.Errors, MigRowMsg{Row: 0, Msg: "ثبت دانشکده «" + migStr(r, "name") + "» ناموفق بود."})
				continue
			}
			inserted++
		}
	case "department":
		for _, r := range prep.rows {
			facultyID := s.migEnsureFaculty(ctx, migStr(r, "facultyName"), migStr(r, "facultyCode"), uni, &rep)
			cond, args := migUniCond(`"universityId"`, uni, false, 1)
			all, _ := s.migRows(ctx, `select id, name, coalesce("departmentCode",'') as code, "facultyId" from departments where true`+cond, args...)
			var hit map[string]any
			for _, d := range all {
				if migStr(r, "code") != "" && migNormKey(d["code"]) == migNormKey(migStr(r, "code")) {
					hit = d
					break
				}
			}
			if hit == nil {
				for _, d := range all {
					if migNormKey(d["name"]) == migNormKey(migStr(r, "name")) &&
						(facultyID == nil || migID(d["facultyId"]) == *facultyID) {
						hit = d
						break
					}
				}
			}
			if hit != nil {
				existing++
				if migStr(r, "code") != "" && migS(hit["code"]) == "" {
					_, _ = s.DB.Pool.Exec(ctx, `update departments set "departmentCode" = $2 where id = $1`, migID(hit["id"]), migStr(r, "code"))
				}
				if facultyID != nil {
					_, _ = s.DB.Pool.Exec(ctx, `update departments set "facultyId" = $2 where id = $1 and ("facultyId" is null)`, migID(hit["id"]), *facultyID)
				}
				continue
			}
			id := s.migEnsureDepartment(ctx, migStr(r, "name"), migStr(r, "code"), facultyID, uni, &rep)
			if id != nil {
				inserted++
			}
		}
	case "major":
		rewrite := s.migRewriter(ctx, src, "MAJOR", opts.RewriteCodes)
		tracksMade := 0
		for _, r := range prep.rows {
			degreeID := s.migResolveDegree(ctx, src, migStr(r, "degreeCode"), migStr(r, "degreeName"))
			if degreeID == nil {
				rep.Errors = append(rep.Errors, MigRowMsg{Row: 0, Msg: fmt.Sprintf("رشتهٔ «%s» (%s) ثبت نشد — مقطع «%s» شناخته نشد؛ در میز «تطبیق کد‌ها» دامنهٔ «مقطع تحصیلی» را کامل کنید.",
					migStr(r, "name"), migStr(r, "code"), migFirstNonEmpty(migStr(r, "degreeName"), migStr(r, "degreeCode")))})
				continue
			}
			facultyID := s.migEnsureFaculty(ctx, migStr(r, "facultyName"), migStr(r, "facultyCode"), uni, &rep)
			departmentID := s.migEnsureDepartment(ctx, migStr(r, "departmentName"), migStr(r, "departmentCode"), facultyID, uni, &rep)
			finalCode := rewrite(migStr(r, "code"))
			var majorID int64
			err := s.DB.Pool.QueryRow(ctx, `
				insert into majors (name, "degreeLevelId", "departmentId", "facultyId", "majorCode", "universityId",
				                    "minUnits", "standardCode", "establishedDate", "terminatedDate", "isActive",
				                    "headStaffCode", "headName", "expertName", "lastCouncilDate")
				values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
				on conflict do nothing returning id`,
				migStr(r, "name"), *degreeID, departmentID, facultyID, finalCode, uni,
				r["minUnits"], nilIfEmpty(migStr(r, "standardCode")), nilIfEmpty(migStr(r, "establishedDate")),
				nilIfEmpty(migStr(r, "terminatedDate")), migBoolToInt(migBool(r, "isActive")),
				nilIfEmpty(migStr(r, "headStaffCode")), nilIfEmpty(migStr(r, "headName")),
				nilIfEmpty(migStr(r, "expertName")), nilIfEmpty(migStr(r, "lastCouncilDate"))).Scan(&majorID)
			if err == nil && majorID > 0 {
				inserted++
			} else {
				cond, args := migUniCond(`"universityId"`, uni, false, 2)
				cur, _ := s.migRows(ctx, `select id, "departmentId", "facultyId", "minUnits", coalesce("standardCode",'') as "standardCode"
					from majors where lower(coalesce("majorCode",'')) = lower($1)`+cond+` limit 1`,
					append([]any{finalCode}, args...)...)
				if len(cur) == 0 {
					rep.Errors = append(rep.Errors, MigRowMsg{Row: 0, Msg: "ثبت رشتهٔ «" + migStr(r, "name") + "» ناموفق بود."})
					continue
				}
				existing++
				majorID = migID(cur[0]["id"])
				// Complete empty fields only.
				_, _ = s.DB.Pool.Exec(ctx, `
					update majors set
					  "departmentId" = coalesce("departmentId", $2),
					  "facultyId" = coalesce("facultyId", $3),
					  "minUnits" = coalesce("minUnits", $4),
					  "standardCode" = coalesce(nullif("standardCode",''), $5),
					  "establishedDate" = coalesce(nullif("establishedDate",''), $6),
					  "terminatedDate" = coalesce(nullif("terminatedDate",''), $7),
					  "headStaffCode" = coalesce(nullif("headStaffCode",''), $8),
					  "headName" = coalesce(nullif("headName",''), $9),
					  "expertName" = coalesce(nullif("expertName",''), $10),
					  "lastCouncilDate" = coalesce(nullif("lastCouncilDate",''), $11),
					  "universityId" = coalesce("universityId", $12)
					where id = $1`, majorID, departmentID, facultyID, r["minUnits"],
					nilIfEmpty(migStr(r, "standardCode")), nilIfEmpty(migStr(r, "establishedDate")),
					nilIfEmpty(migStr(r, "terminatedDate")), nilIfEmpty(migStr(r, "headStaffCode")),
					nilIfEmpty(migStr(r, "headName")), nilIfEmpty(migStr(r, "expertName")),
					nilIfEmpty(migStr(r, "lastCouncilDate")), uni)
			}
			if migStr(r, "trackTitle") != "" {
				tag, err := s.DB.Pool.Exec(ctx,
					`insert into curriculum_tracks ("majorId", title, code) values ($1,$2,$3) on conflict do nothing`,
					majorID, migStr(r, "trackTitle"), nilIfEmpty(migStr(r, "trackCode")))
				if err == nil && tag.RowsAffected() > 0 {
					tracksMade++
				}
			}
		}
		if tracksMade > 0 {
			rep.Warnings = append(rep.Warnings, MigRowMsg{Row: 0, Msg: fmt.Sprintf("%d گرایش جدید ذیل رشته‌ها ساخته شد.", tracksMade)})
		}
	case "professor":
		for _, r := range prep.rows {
			facultyID := s.migEnsureFaculty(ctx, migStr(r, "facultyName"), "", uni, &rep)
			departmentID := s.migEnsureDepartment(ctx, migStr(r, "departmentName"), "", facultyID, uni, &rep)
			staffCode := migStr(r, "staffCode")
			cond, args := migUniCond(`"universityId"`, uni, false, 2)
			dup, _ := s.migRows(ctx, `select id, "userId" from staff where lower("staffCode") = lower($1)`+cond+` limit 1`,
				append([]any{staffCode}, args...)...)
			if len(dup) > 0 {
				existing++
				_, _ = s.DB.Pool.Exec(ctx, `
					update staff set
					  "departmentId" = coalesce("departmentId", $2), "facultyId" = coalesce("facultyId", $3),
					  "academicRank" = coalesce(nullif("academicRank",''), $4), degree = coalesce(nullif(degree,''), $5),
					  title = coalesce(nullif(title,''), $6), "cooperationType" = coalesce(nullif("cooperationType",''), $7),
					  "personnelNo" = coalesce(nullif("personnelNo",''), $8), "employmentType" = coalesce(nullif("employmentType",''), $9),
					  "hireDate" = coalesce(nullif("hireDate",''), $10), "lastDegreeYear" = coalesce("lastDegreeYear", $11),
					  "fieldOfStudy" = coalesce(nullif("fieldOfStudy",''), $12), "fieldMain" = coalesce(nullif("fieldMain",''), $13),
					  "maritalStatus" = coalesce(nullif("maritalStatus",''), $14), "maritalStatusCode" = coalesce("maritalStatusCode", $15),
					  "lastDegreeCountryCode" = coalesce(nullif("lastDegreeCountryCode",''), $16),
					  "lastDegreeUniversity" = coalesce(nullif("lastDegreeUniversity",''), $17),
					  "academicBase" = coalesce(nullif("academicBase",''), $18),
					  "birthProvince" = coalesce(nullif("birthProvince",''), $19), "birthCity" = coalesce(nullif("birthCity",''), $20),
					  "bankAccountNo" = coalesce(nullif("bankAccountNo",''), $21), phone = coalesce(nullif(phone,''), $22)
					where id = $1`, migID(dup[0]["id"]), departmentID, facultyID,
					nilIfEmpty(migStr(r, "academicRank")), nilIfEmpty(migStr(r, "degree")), nilIfEmpty(migStr(r, "title")),
					nilIfEmpty(migStr(r, "cooperationType")), nilIfEmpty(migStr(r, "personnelNo")),
					nilIfEmpty(migStr(r, "employmentType")), nilIfEmpty(migStr(r, "hireDate")), r["lastDegreeYear"],
					nilIfEmpty(migStr(r, "fieldOfStudy")), nilIfEmpty(migStr(r, "fieldMain")),
					nilIfEmpty(migStr(r, "maritalStatus")), r["maritalStatusCode"],
					nilIfEmpty(migStr(r, "lastDegreeCountryCode")), nilIfEmpty(migStr(r, "lastDegreeUniversity")),
					nilIfEmpty(migStr(r, "academicBase")), nilIfEmpty(migStr(r, "birthProvince")),
					nilIfEmpty(migStr(r, "birthCity")), nilIfEmpty(migStr(r, "bankAccountNo")), nilIfEmpty(migStr(r, "phone")))
				continue
			}
			nc := migStr(r, "nationalCode")
			identity := map[string]any{
				"gender": migStr(r, "gender"), "mobile": migStr(r, "mobile"), "email": migStr(r, "email"),
				"photoFileName": migStr(r, "photoFile"), "fatherName": migStr(r, "fatherName"),
				"birthCertNo": migStr(r, "birthCertNo"), "placeOfBirth": migStr(r, "placeOfBirth"),
				"placeOfIssue": migStr(r, "placeOfIssue"), "address": migStr(r, "address"),
			}
			if bd := migDateFa(migStr(r, "birthDate")); bd != nil {
				identity["birthDate"] = *bd
			}
			var userID int64
			if nc != "" {
				uid, otp, created, err := s.migInsertUser(ctx, nc, migStr(r, "firstName"), migStr(r, "lastName"), uni, identity)
				if err != nil {
					rep.Errors = append(rep.Errors, MigRowMsg{Row: 0, Msg: "ساخت حساب استاد " + staffCode + " ناموفق بود."})
					continue
				}
				if !created {
					var already int
					_ = s.DB.Pool.QueryRow(ctx, `select count(*) from staff where "userId" = $1`, uid).Scan(&already)
					if already > 0 {
						rep.Errors = append(rep.Errors, MigRowMsg{Row: 0, Msg: fmt.Sprintf("کد ملی استاد %s از قبل به کد استادی دیگری وصل است — ثبت نشد.", staffCode)})
						continue
					}
				} else {
					rep.Warnings = append(rep.Warnings, MigRowMsg{Row: 0, Msg: fmt.Sprintf("🔐 رمز یکبارمصرف استاد %s: %s — در اولین ورود تغییر اجباری است و دوباره نمایش داده نمی‌شود.", staffCode, otp)})
				}
				userID = uid
			} else {
				digits := regexp.MustCompile(`\D`).ReplaceAllString(staffCode, "")
				placeholder := ("9" + strings.Repeat("0", max(0, 9-len(digits))) + digits)
				if len(placeholder) > 10 {
					placeholder = placeholder[:10]
				}
				uid, _, created, err := s.migInsertUser(ctx, placeholder, migStr(r, "firstName"), migStr(r, "lastName"), uni, identity)
				if err != nil || !created {
					rep.Errors = append(rep.Errors, MigRowMsg{Row: 0, Msg: fmt.Sprintf("استاد %s بدون کد ملی است و شناسهٔ جایگزین قبلاً استفاده شده — کد ملی را در فایل کامل کنید.", staffCode)})
					continue
				}
				userID = uid
			}
			if _, err := s.DB.Pool.Exec(ctx, `
				insert into staff ("universityId", "userId", "staffCode", "departmentId", "facultyId", "staffType",
				                   "academicRank", degree, title, "isActive", "cooperationType", "personnelNo",
				                   "employmentType", "hireDate", "lastDegreeYear", "fieldOfStudy", "fieldMain",
				                   "maritalStatus", "maritalStatusCode", "lastDegreeCountryCode", "lastDegreeUniversity",
				                   "academicBase", "birthProvince", "birthCity", "bankAccountNo", phone)
				values ($1,$2,$3,$4,$5,'PROFESSOR',$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25)
				on conflict do nothing`, uni, userID, staffCode, departmentID, facultyID,
				nilIfEmpty(migStr(r, "academicRank")), nilIfEmpty(migStr(r, "degree")), nilIfEmpty(migStr(r, "title")),
				migBoolToInt(migBool(r, "isActive")), nilIfEmpty(migStr(r, "cooperationType")),
				nilIfEmpty(migStr(r, "personnelNo")), nilIfEmpty(migStr(r, "employmentType")),
				nilIfEmpty(migStr(r, "hireDate")), r["lastDegreeYear"], nilIfEmpty(migStr(r, "fieldOfStudy")),
				nilIfEmpty(migStr(r, "fieldMain")), nilIfEmpty(migStr(r, "maritalStatus")), r["maritalStatusCode"],
				nilIfEmpty(migStr(r, "lastDegreeCountryCode")), nilIfEmpty(migStr(r, "lastDegreeUniversity")),
				nilIfEmpty(migStr(r, "academicBase")), nilIfEmpty(migStr(r, "birthProvince")),
				nilIfEmpty(migStr(r, "birthCity")), nilIfEmpty(migStr(r, "bankAccountNo")),
				nilIfEmpty(migStr(r, "phone"))); err != nil {
				rep.Errors = append(rep.Errors, MigRowMsg{Row: 0, Msg: "ثبت استاد " + staffCode + " ناموفق بود."})
				continue
			}
			// PROFESSOR role (create if missing, like upstream).
			var roleID int64
			_ = s.DB.Pool.QueryRow(ctx, `
				insert into roles (code, title, "isSystem") values ('PROFESSOR','استاد',1)
				on conflict (code) do update set code = excluded.code returning id`).Scan(&roleID)
			if roleID > 0 {
				_, _ = s.DB.Pool.Exec(ctx, `insert into user_roles ("userId","roleId") values ($1,$2) on conflict do nothing`, userID, roleID)
			}
			inserted++
		}
	case "student":
		majorResolver, _ := s.MigResolverFor(ctx, src, "MAJOR")
		statusResolver, _ := s.MigResolverFor(ctx, src, "STUDENT_STATUS")
		cond, args := migUniCond(`"universityId"`, uni, true, 1)
		majors, _ := s.migRows(ctx, `select id, coalesce("majorCode",'') as code, name, "degreeLevelId" from majors where true`+cond, args...)
		regs, _ := s.migRows(ctx, `select id, "degreeLevelId", "effectiveFromYear", "effectiveToYear" from educational_regulations order by id`)
		for _, r := range prep.rows {
			degreeID := s.migResolveDegree(ctx, src, migStr(r, "degreeCode"), migStr(r, "degreeName"))
			var majorID *int64
			if mc := migStr(r, "majorCode"); mc != "" {
				for _, m := range majors {
					if migNormKey(m["code"]) == migNormKey(mc) {
						id := migID(m["id"])
						majorID = &id
						if degreeID != nil && migID(m["degreeLevelId"]) != *degreeID {
							rep.Warnings = append(rep.Warnings, MigRowMsg{Row: 0, Msg: fmt.Sprintf("کد رشتهٔ دانشجو %s در سامانه مقطع دیگری دارد؛ کد ملاک قرار گرفت.", migStr(r, "studentCode"))})
						}
						break
					}
				}
				if majorID == nil {
					if opt, ok := majorResolver[MigNorm(mc)]; ok && opt.ID != nil {
						majorID = opt.ID
					} else {
						rep.Warnings = append(rep.Warnings, MigRowMsg{Row: 0, Msg: fmt.Sprintf("کد رشتهٔ دانشجو %s در سامانه نیست — رشته‌ها را وارد کنید یا میز تطبیق کد‌ها را کامل کنید.", migStr(r, "studentCode"))})
					}
				}
			}
			if majorID == nil && migStr(r, "majorName") != "" {
				var hits []int64
				for _, m := range majors {
					if migNormKey(m["name"]) == migNormKey(migStr(r, "majorName")) &&
						(degreeID == nil || migID(m["degreeLevelId"]) == *degreeID) {
						hits = append(hits, migID(m["id"]))
					}
				}
				if opt, ok := majorResolver[MigNorm(migStr(r, "majorName"))]; ok && opt.ID != nil {
					majorID = opt.ID
				} else if len(hits) == 1 {
					majorID = &hits[0]
				} else if len(hits) > 1 {
					rep.Errors = append(rep.Errors, MigRowMsg{Row: 0, Msg: fmt.Sprintf("نام رشتهٔ دانشجو %s به چند رشته می‌خورد و «کد رشته» در فایل نیست — تطبیق قطعی ممکن نیست.", migStr(r, "studentCode"))})
				} else {
					rep.Warnings = append(rep.Warnings, MigRowMsg{Row: 0, Msg: fmt.Sprintf("رشتهٔ دانشجو %s تطبیق نخورد — بدون رشته ثبت شد.", migStr(r, "studentCode"))})
				}
			}
			entryYear := r["entryYear"].(int)
			var reg map[string]any
			for _, g := range regs {
				if degreeID != nil && migID(g["degreeLevelId"]) != *degreeID {
					continue
				}
				from := int(migID(g["effectiveFromYear"]))
				to := migID(g["effectiveToYear"])
				if from <= entryYear && (g["effectiveToYear"] == nil || int(to) >= entryYear) {
					reg = g
					break
				}
			}
			if reg == nil {
				for _, g := range regs {
					if degreeID == nil || migID(g["degreeLevelId"]) == *degreeID {
						reg = g
						break
					}
				}
			}
			if reg == nil && len(regs) > 0 {
				reg = regs[0]
			}
			if reg == nil {
				rep.Errors = append(rep.Errors, MigRowMsg{Row: 0, Msg: fmt.Sprintf("آیین‌نامه‌ای برای دانشجو %s یافت نشد — ابتدا مقاطع و آیین‌نامه‌ها را تعریف کنید.", migStr(r, "studentCode"))})
				continue
			}
			status := migStr(r, "status")
			if opt, ok := statusResolver[MigNorm(status)]; ok && opt.Code != "" {
				status = opt.Code
			}
			identity := map[string]any{
				"birthCertNo": migStr(r, "birthCertNo"), "birthCertSeries": migStr(r, "birthCertSeries"),
				"placeOfBirth": migStr(r, "placeOfBirth"), "placeOfIssue": migStr(r, "placeOfIssue"),
				"fatherName": migStr(r, "fatherName"), "gender": migStr(r, "gender"),
				"address": migStr(r, "address"), "photoFileName": migStr(r, "photoFile"),
			}
			if bd, ok := r["birthDate"].(*time.Time); ok && bd != nil {
				identity["birthDate"] = *bd
			}
			userID, otp, created, err := s.migInsertUser(ctx, migStr(r, "nationalCode"),
				migStr(r, "firstName"), migStr(r, "lastName"), uni, identity)
			if err != nil {
				rep.Errors = append(rep.Errors, MigRowMsg{Row: 0, Msg: "ساخت حساب دانشجو " + migStr(r, "studentCode") + " ناموفق بود: " + err.Error()})
				continue
			}
			if !created && migStr(r, "photoFile") != "" {
				_, _ = s.DB.Pool.Exec(ctx, `update users set "photoFileName" = $2 where id = $1 and "photoFileName" is null`,
					userID, migStr(r, "photoFile"))
			}
			var studentID int64
			err = s.DB.Pool.QueryRow(ctx, `
				insert into students ("userId", "studentCode", "majorId", "degreeLevelId", "regulationId",
				                      "entryYear", "entryTerm", status, "universityId")
				values ($1,$2,$3,$4,$5,$6,$7,$8,$9) on conflict do nothing returning id`,
				userID, migStr(r, "studentCode"), majorID, migID(reg["degreeLevelId"]), migID(reg["id"]),
				entryYear, r["entryTerm"], status, uni).Scan(&studentID)
			if err == nil && studentID > 0 {
				inserted++
				if created {
					rep.Warnings = append(rep.Warnings, MigRowMsg{Row: 0, Msg: fmt.Sprintf("🔐 رمز یکبارمصرف دانشجو %s: %s — در اولین ورود تغییر اجباری است و دوباره نمایش داده نمی‌شود.", migStr(r, "studentCode"), otp)})
				}
			} else {
				existing++
			}
		}
	default:
		ins, ex, err := s.migCommitRest(ctx, entity, prep.rows, src, uni, opts, &rep)
		if err != nil {
			return nil, err
		}
		inserted, existing = ins, ex
	}

	rep.WillInsert = inserted
	rep.Existing = existing
	rep.Invalid = len(rep.Errors)
	migCapReport(&rep)
	s.migLogRun(ctx, user, &rep, "COMMIT", inserted, existing)
	return &rep, nil
}

func migBoolToInt(b bool) int {
	if b {
		return 1
	}
	return 0
}

func (s *Service) migCommitRest(ctx context.Context, entity string, rows []map[string]any, src string, uni *int64, opts MigEngineOptions, rep *MigEngineReport) (int, int, error) {
	inserted, existing := 0, 0
	studentByCode := func() map[string]int64 {
		cond, args := migUniCond(`"universityId"`, uni, false, 1)
		all, _ := s.migRows(ctx, `select id, "studentCode" from students where true`+cond, args...)
		m := map[string]int64{}
		for _, st := range all {
			m[migS(st["studentCode"])] = migID(st["id"])
		}
		return m
	}
	termByCode := func() map[string]int64 {
		cond, args := migUniCond(`"universityId"`, uni, false, 1)
		all, _ := s.migRows(ctx, `select id, "termCode" from academic_terms where true`+cond, args...)
		m := map[string]int64{}
		for _, t := range all {
			m[migS(t["termCode"])] = migID(t["id"])
		}
		return m
	}

	switch entity {
	case "course":
		rewrite := s.migRewriter(ctx, src, "COURSE", opts.RewriteCodes)
		typeResolver, _ := s.MigResolverFor(ctx, src, "COURSE_TYPE")
		deptResolver, _ := s.MigResolverFor(ctx, src, "DEPARTMENT")
		cond, args := migUniCond(`"universityId"`, uni, false, 1)
		depts, _ := s.migRows(ctx, `select id, name, coalesce("departmentCode",'') as code from departments where true`+cond, args...)
		enriched, prereqN, coreqN, equivN := 0, 0, 0, 0
		for _, r := range rows {
			// Count every row carrying a parseable requisite (not only newly
			// inserted courses) so a re-run still triggers the structured
			// sync below; the sync itself is idempotent.
			if curriculumEditParseRequisiteText(migStr(r, "prereqText")) != nil {
				prereqN++
			}
			if curriculumEditParseRequisiteText(migStr(r, "coreqText")) != nil {
				coreqN++
			}
			degreeID := s.migResolveDegree(ctx, src, migStr(r, "degreeCode"), migStr(r, "degreeName"))
			var deptID *int64
			if dc := migStr(r, "deptCode"); dc != "" {
				for _, d := range depts {
					if migNormKey(d["code"]) == migNormKey(dc) {
						id := migID(d["id"])
						deptID = &id
						break
					}
				}
				if deptID == nil {
					if opt, ok := deptResolver[MigNorm(dc)]; ok && opt.ID != nil {
						deptID = opt.ID
					} else {
						rep.Warnings = append(rep.Warnings, MigRowMsg{Row: 0, Msg: fmt.Sprintf("کد گروه آموزشی «%s» شناخته نشد — درس %s بدون گروه ثبت شد.", dc, migStr(r, "code"))})
					}
				}
			}
			if deptID == nil && migStr(r, "deptName") != "" {
				var hits []int64
				for _, d := range depts {
					if migNormKey(d["name"]) == migNormKey(migStr(r, "deptName")) {
						hits = append(hits, migID(d["id"]))
					}
				}
				if opt, ok := deptResolver[MigNorm(migStr(r, "deptName"))]; ok && opt.ID != nil {
					deptID = opt.ID
				} else if len(hits) == 1 {
					deptID = &hits[0]
				} else if len(hits) > 1 {
					rep.Errors = append(rep.Errors, MigRowMsg{Row: 0, Msg: fmt.Sprintf("نام گروه درس %s به چند گروه می‌خورد و «کد گروه آموزشی» نیامده — درس بدون گروه ماند.", migStr(r, "code"))})
				} else {
					rep.Warnings = append(rep.Warnings, MigRowMsg{Row: 0, Msg: fmt.Sprintf("گروه آموزشی درس %s تطبیق نخورد — بدون گروه ثبت شد.", migStr(r, "code"))})
				}
			}
			courseType := migStr(r, "courseType")
			if opt, ok := typeResolver[MigNorm(courseType)]; ok && opt.Code != "" {
				courseType = opt.Code
			}
			code := rewrite(migStr(r, "code"))
			equiv := migParseEquivalentCodes(migStr(r, "equivText"), code)
			coreq := migParseCodeList(migStr(r, "coreqText"))
			var id int64
			err := s.DB.Pool.QueryRow(ctx, `
				insert into courses (code, title, units, "theoreticalUnits", "practicalUnits", "courseType",
				                     "departmentId", "degreeLevelId", "universityId", "prereqText", "coRequisites", "equivalentCourseCodes")
				values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) on conflict do nothing returning id`,
				code, migStr(r, "title"), fmt.Sprint(r["units"]), fmt.Sprint(r["theory"]), fmt.Sprint(r["practical"]),
				nilIfEmpty(courseType), deptID, degreeID, uni,
				nilIfEmpty(migStr(r, "prereqText")), nilIfEmpty(coreq), nilIfEmpty(equiv)).Scan(&id)
			if err == nil && id > 0 {
				inserted++
				if equiv != "" {
					equivN++
				}
				continue
			}
			existing++
			tag, _ := s.DB.Pool.Exec(ctx, `
				update courses set
				  "theoreticalUnits" = case when coalesce("theoreticalUnits",0) = 0 then $3::numeric else "theoreticalUnits" end,
				  "practicalUnits" = case when coalesce("practicalUnits",0) = 0 then $4::numeric else "practicalUnits" end,
				  "courseType" = coalesce(nullif("courseType",''), $5),
				  "departmentId" = coalesce("departmentId", $6),
				  "degreeLevelId" = coalesce("degreeLevelId", $7),
				  "prereqText" = coalesce(nullif("prereqText",''), $8),
				  "coRequisites" = coalesce(nullif("coRequisites",''), $9),
				  "equivalentCourseCodes" = coalesce(nullif("equivalentCourseCodes",''), $10)
				where lower(code) = lower($1) and ($2::bigint is null or "universityId" = $2 or "universityId" is null)`,
				code, uni, fmt.Sprint(r["theory"]), fmt.Sprint(r["practical"]), nilIfEmpty(courseType),
				deptID, degreeID, nilIfEmpty(migStr(r, "prereqText")), nilIfEmpty(coreq), nilIfEmpty(equiv))
			if tag.RowsAffected() > 0 {
				enriched++
			}
		}
		if enriched > 0 {
			rep.Warnings = append(rep.Warnings, MigRowMsg{Row: 0, Msg: fmt.Sprintf("%d درسِ موجود با اطلاعات این فایل کامل شد — مقادیر پرشدهٔ قبلی دست نخورد.", enriched)})
		}
		if prereqN+coreqN+equivN > 0 {
			rep.Warnings = append(rep.Warnings, MigRowMsg{Row: 0, Msg: fmt.Sprintf("از جدول دروس خوانده شد: %d درس با پیش‌نیاز، %d با هم‌نیاز و %d با دروس هم‌ارز.", prereqN, coreqN, equivN)})
		}
		// Structured requisite sync (upstream engine.ts:1040-1057 →
		// syncRequisiteRulesFromCourses): materialise courses.prereqText /
		// coRequisites into course_rules for every curriculum version that
		// contains the course. Raw text alone is not the end state.
		if prereqN+coreqN > 0 {
			stats, err := s.migSyncRequisiteRules(ctx, uni)
			migReportRequisiteSync(rep, stats, err, true)
		}
	case "term":
		for _, r := range rows {
			var id int64
			err := s.DB.Pool.QueryRow(ctx, `
				insert into academic_terms ("termCode", title, "isCurrent", "universityId")
				values ($1,$2,$3,$4) on conflict do nothing returning id`,
				migStr(r, "termCode"), migStr(r, "title"), migBoolToInt(migBool(r, "isCurrent")), uni).Scan(&id)
			if err == nil && id > 0 {
				inserted++
				if migBool(r, "isCurrent") {
					if uni != nil {
						_, _ = s.DB.Pool.Exec(ctx, `update academic_terms set "isCurrent" = 0 where "universityId" = $1`, *uni)
					} else {
						_, _ = s.DB.Pool.Exec(ctx, `update academic_terms set "isCurrent" = 0 where "universityId" is null`)
					}
					_, _ = s.DB.Pool.Exec(ctx, `update academic_terms set "isCurrent" = 1 where id = $1`, id)
				}
			} else {
				existing++
			}
		}
	case "enrollment":
		students, terms := studentByCode(), termByCode()
		rewrite := s.migRewriter(ctx, src, "COURSE", opts.RewriteCodes)
		cond, args := migUniCond(`"universityId"`, uni, false, 1)
		courseRows, _ := s.migRows(ctx, `select id, code from courses where true`+cond, args...)
		courses := map[string]int64{}
		for _, c := range courseRows {
			courses[migS(c["code"])] = migID(c["id"])
		}
		for _, r := range rows {
			studentID, okS := students[migStr(r, "studentCode")]
			termID, okT := terms[migStr(r, "termCode")]
			if !okS || !okT {
				rep.Errors = append(rep.Errors, MigRowMsg{Row: 0, Msg: fmt.Sprintf("%s/%s یافت نشد.", migStr(r, "studentCode"), migStr(r, "termCode"))})
				continue
			}
			wanted := rewrite(migStr(r, "courseCode"))
			courseID, ok := courses[wanted]
			if !ok {
				var nid int64
				err := s.DB.Pool.QueryRow(ctx,
					`insert into courses (code, title, units, "universityId") values ($1,$2,'0',$3) on conflict do nothing returning id`,
					wanted, "درس مهاجرتی "+wanted, uni).Scan(&nid)
				if err == nil && nid > 0 {
					courseID = nid
					rep.Warnings = append(rep.Warnings, MigRowMsg{Row: 0, Msg: fmt.Sprintf("درس %s نبود — به‌صورت placeholder ساخته شد.", wanted)})
				} else {
					_ = s.DB.Pool.QueryRow(ctx, `select id from courses where lower(code) = lower($1) limit 1`, wanted).Scan(&courseID)
				}
				if courseID == 0 {
					rep.Errors = append(rep.Errors, MigRowMsg{Row: 0, Msg: "درس " + wanted + " ساخته نشد."})
					continue
				}
				courses[wanted] = courseID
			}
			var offeringID int64
			_ = s.DB.Pool.QueryRow(ctx,
				`select id from course_offerings where "termId" = $1 and "courseId" = $2 order by id limit 1`,
				termID, courseID).Scan(&offeringID)
			if offeringID == 0 {
				err := s.DB.Pool.QueryRow(ctx, `
					insert into course_offerings ("termId", "courseId", capacity, "groupNumber", "enrolledCount", "isActive", "universityId")
					values ($1,$2,999,1,0,1,$3) returning id`, termID, courseID, uni).Scan(&offeringID)
				if err != nil {
					rep.Errors = append(rep.Errors, MigRowMsg{Row: 0, Msg: "ساخت ارائهٔ مهاجرتی ناموفق بود."})
					continue
				}
			}
			var gradeVal any
			if r["gradeValue"] != nil {
				gradeVal = fmt.Sprint(r["gradeValue"])
			}
			var id int64
			err := s.DB.Pool.QueryRow(ctx, `
				insert into enrollments ("studentId", "offeringId", status, "gradeValue", "gradeStatus", "hasEvaluated", "universityId")
				values ($1,$2,'REGISTERED',$3,$4,$5,$6) on conflict do nothing returning id`,
				studentID, offeringID, gradeVal, migStr(r, "gradeStatus"),
				migBoolToInt(r["gradeValue"] != nil), uni).Scan(&id)
			if err == nil && id > 0 {
				inserted++
			} else {
				existing++
			}
		}
	case "ledger":
		students, terms := studentByCode(), termByCode()
		for _, r := range rows {
			studentID, ok := students[migStr(r, "studentCode")]
			if !ok {
				rep.Errors = append(rep.Errors, MigRowMsg{Row: 0, Msg: fmt.Sprintf("دانشجو %s یافت نشد.", migStr(r, "studentCode"))})
				continue
			}
			var termID any
			if id, ok := terms[migStr(r, "termCode")]; ok {
				termID = id
			}
			desc := "[مهاجرت] " + migStr(r, "description")
			var dup int
			_ = s.DB.Pool.QueryRow(ctx, `
				select count(*) from student_ledger
				 where "studentId" = $1 and amount = $2 and description in ($3, $4)`,
				studentID, fmt.Sprint(r["amount"]), migStr(r, "description"), desc).Scan(&dup)
			if dup > 0 {
				existing++
				continue
			}
			var createdAt any
			if t, ok := r["createdAt"].(*time.Time); ok && t != nil {
				createdAt = *t
			}
			if _, err := s.DB.Pool.Exec(ctx, `
				insert into student_ledger ("studentId", "termId", "transactionType", amount, description, "createdAt", "universityId")
				values ($1,$2,$3,$4,$5,coalesce($6::timestamp, now()),$7)`,
				studentID, termID, migStr(r, "transactionType"), fmt.Sprint(r["amount"]), desc, createdAt, uni); err != nil {
				rep.Errors = append(rep.Errors, MigRowMsg{Row: 0, Msg: "ثبت سند مالی دانشجو " + migStr(r, "studentCode") + " ناموفق بود."})
				continue
			}
			inserted++
		}
	case "clearance":
		students, terms := studentByCode(), termByCode()
		for _, r := range rows {
			studentID, okS := students[migStr(r, "studentCode")]
			termID, okT := terms[migStr(r, "termCode")]
			if !okS || !okT {
				rep.Errors = append(rep.Errors, MigRowMsg{Row: 0, Msg: fmt.Sprintf("%s/%s یافت نشد.", migStr(r, "studentCode"), migStr(r, "termCode"))})
				continue
			}
			var existed int
			_ = s.DB.Pool.QueryRow(ctx, `select count(*) from financial_clearances where "studentId" = $1 and "termId" = $2`,
				studentID, termID).Scan(&existed)
			cleared := migBool(r, "isCleared")
			var clearedAt any
			if cleared {
				clearedAt = time.Now()
			}
			if _, err := s.DB.Pool.Exec(ctx, `
				insert into financial_clearances ("studentId", "termId", "isCleared", "clearedAt", "universityId")
				values ($1,$2,$3,$4,$5)
				on conflict ("studentId", "termId") do update set "isCleared" = excluded."isCleared",
				  "clearedAt" = case when excluded."isCleared" = 1 then coalesce(financial_clearances."clearedAt", now()) else null end`,
				studentID, termID, migBoolToInt(cleared), clearedAt, uni); err != nil {
				rep.Errors = append(rep.Errors, MigRowMsg{Row: 0, Msg: "ثبت تسویهٔ دانشجو " + migStr(r, "studentCode") + " ناموفق بود."})
				continue
			}
			if existed > 0 {
				existing++
			} else {
				inserted++
			}
		}
	case "curriculum":
		cond, args := migUniCond(`"universityId"`, uni, true, 1)
		majors, _ := s.migRows(ctx, `select id, coalesce("majorCode",'') as code, name, "degreeLevelId" from majors where true`+cond, args...)
		cCond, cArgs := migUniCond(`"universityId"`, uni, false, 1)
		courseRows, _ := s.migRows(ctx, `select id, code, title, units::text as units, coalesce("courseType",'') as "courseType" from courses where true`+cCond, cArgs...)
		courseByCode := map[string]map[string]any{}
		for _, c := range courseRows {
			courseByCode[migS(c["code"])] = c
		}
		rewrite := s.migRewriter(ctx, src, "COURSE", opts.RewriteCodes)
		type group struct {
			majorID, degreeID int64
			from              int
			to                *int
			label             string
			items             []map[string]any
		}
		groups := map[string]*group{}
		var order []string
		for _, r := range rows {
			var major map[string]any
			if mc := migStr(r, "majorCode"); mc != "" {
				for _, m := range majors {
					if migNormKey(m["code"]) == migNormKey(mc) {
						major = m
						break
					}
				}
			}
			if major == nil && migStr(r, "majorName") != "" {
				for _, m := range majors {
					if migNormKey(m["name"]) == migNormKey(migStr(r, "majorName")) {
						major = m
						break
					}
				}
			}
			if major == nil {
				rep.Errors = append(rep.Errors, MigRowMsg{Row: 0, Msg: fmt.Sprintf("رشته «%s» یافت نشد — ردیف رد شد.",
					migFirstNonEmpty(migStr(r, "majorCode"), migStr(r, "majorName")))})
				continue
			}
			from := 1300
			if p := migIntPtr(r, "entryYearFrom"); p != nil {
				from = *p
			}
			to := migIntPtr(r, "entryYearTo")
			toKey := "null"
			if to != nil {
				toKey = strconv.Itoa(*to)
			}
			key := fmt.Sprintf("%d|%d|%d|%s", migID(major["id"]), migID(major["degreeLevelId"]), from, toKey)
			g, ok := groups[key]
			if !ok {
				g = &group{majorID: migID(major["id"]), degreeID: migID(major["degreeLevelId"]),
					from: from, to: to, label: migS(major["name"])}
				groups[key] = g
				order = append(order, key)
			}
			item := map[string]any{}
			for k, v := range r {
				item[k] = v
			}
			item["courseCode"] = rewrite(migStr(r, "courseCode"))
			g.items = append(g.items, item)
		}
		versionsMade, linked, updated, rolesFromBank := 0, 0, 0, 0
		for _, key := range order {
			g := groups[key]
			roleOf := func(it map[string]any) string {
				if role := migStr(it, "roleType"); role != "" {
					return role
				}
				if c, ok := courseByCode[migStr(it, "courseCode")]; ok {
					return migRoleFromBankType(migS(c["courseType"]))
				}
				return "CORE"
			}
			byRole := map[string]float64{}
			total := 0.0
			for _, it := range g.items {
				c, ok := courseByCode[migStr(it, "courseCode")]
				if !ok {
					continue
				}
				u, _ := strconv.ParseFloat(migS(c["units"]), 64)
				if u <= 0 {
					continue
				}
				byRole[roleOf(it)] += u
				total += u
			}
			for k := range byRole {
				byRole[k] = math.Round(byRole[k]*10) / 10
			}
			total = math.Round(total*10) / 10
			minRoleJSON, _ := json.Marshal(byRole)
			verLabel := fmt.Sprintf("%d به بعد", g.from)
			versionCode := fmt.Sprintf("LEGACY-%d", g.from)
			if g.to != nil {
				verLabel = fmt.Sprintf("%d–%d", g.from, *g.to)
				versionCode = fmt.Sprintf("LEGACY-%d-%d", g.from, *g.to)
			}
			var versionID int64
			_ = s.DB.Pool.QueryRow(ctx, `
				select id from curriculum_versions
				 where "majorId" = $1 and "degreeLevelId" = $2 and "trackId" is null
				   and "entryYearFrom" = $3 and "entryYearTo" is not distinct from $4
				 order by id limit 1`, g.majorID, g.degreeID, g.from, g.to).Scan(&versionID)
			if versionID == 0 {
				err := s.DB.Pool.QueryRow(ctx, `
					insert into curriculum_versions ("majorId", "degreeLevelId", "trackId", "versionCode", title,
					                                 status, "entryYearFrom", "entryYearTo", "totalRequiredUnits",
					                                 "minRoleUnits", "universityId")
					values ($1,$2,null,$3,$4,'DRAFT',$5,$6,$7,$8,$9) returning id`,
					g.majorID, g.degreeID, versionCode,
					fmt.Sprintf("برنامهٔ درسی مهاجرتی %s (ورودی %s)", g.label, verLabel),
					g.from, g.to, fmt.Sprint(total), string(minRoleJSON), uni).Scan(&versionID)
				if err != nil || versionID == 0 {
					rep.Errors = append(rep.Errors, MigRowMsg{Row: 0, Msg: "ساخت نسخهٔ چارت رشتهٔ «" + g.label + "» ناموفق بود."})
					continue
				}
				versionsMade++
			} else {
				_, _ = s.DB.Pool.Exec(ctx, `
					update curriculum_versions set
					  "totalRequiredUnits" = case when coalesce("totalRequiredUnits",0) = 0 then $2::numeric else "totalRequiredUnits" end,
					  "minRoleUnits" = coalesce(nullif("minRoleUnits",''), $3)
					where id = $1`, versionID, fmt.Sprint(total), string(minRoleJSON))
			}
			for _, it := range g.items {
				c, ok := courseByCode[migStr(it, "courseCode")]
				if !ok {
					rep.Warnings = append(rep.Warnings, MigRowMsg{Row: 0, Msg: fmt.Sprintf("درس %s یافت نشد — وصل نشد.", migStr(it, "courseCode"))})
					continue
				}
				if migStr(it, "roleType") == "" {
					rolesFromBank++
				}
				role := roleOf(it)
				isReq := migBool(it, "isRequired")
				var exID int64
				var exRole *string
				var exReq, exSem *int
				_ = s.DB.Pool.QueryRow(ctx, `
					select id, "roleType", "isRequired", "recommendedSemester" from curriculum_courses
					 where "curriculumVersionId" = $1 and "courseId" = $2 limit 1`,
					versionID, migID(c["id"])).Scan(&exID, &exRole, &exReq, &exSem)
				if exID > 0 {
					patch := MigCurriculumCoursePatch(exRole, exReq, exSem, migStr(it, "roleType"), isReq, migIntPtr(it, "recommendedSemester"))
					if len(patch) == 0 {
						existing++
						continue
					}
					sets := []string{}
					vals := []any{exID}
					for col, v := range patch {
						vals = append(vals, v)
						sets = append(sets, fmt.Sprintf(`"%s" = $%d`, col, len(vals)))
					}
					if _, err := s.DB.Pool.Exec(ctx,
						`update curriculum_courses set `+strings.Join(sets, ", ")+` where id = $1`, vals...); err != nil {
						rep.Errors = append(rep.Errors, MigRowMsg{Row: 0, Msg: "به‌روزرسانی درس چارت " + migStr(it, "courseCode") + " ناموفق بود."})
						continue
					}
					updated++
					linked++
					inserted++
					continue
				}
				var id int64
				err := s.DB.Pool.QueryRow(ctx, `
					insert into curriculum_courses ("curriculumVersionId", "courseId", "roleType", units,
					                                "isRequired", "isElective", "isGraduationRequired", "recommendedSemester")
					values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict do nothing returning id`,
					versionID, migID(c["id"]), role, nilIfEmpty(migS(c["units"])),
					migBoolToInt(isReq), migBoolToInt(role == "ELECTIVE"), migBoolToInt(isReq),
					migIntPtr(it, "recommendedSemester")).Scan(&id)
				if err == nil && id > 0 {
					linked++
					inserted++
				} else {
					existing++
				}
			}
		}
		if versionsMade > 0 {
			rep.Warnings = append(rep.Warnings, MigRowMsg{Row: 0, Msg: fmt.Sprintf("%d نسخهٔ چارت با وضعیت «پیش‌نویس (DRAFT)» ساخته شد — پس از بازبینی، خودتان منتشر کنید.", versionsMade)})
		}
		if linked > 0 {
			rep.Warnings = append(rep.Warnings, MigRowMsg{Row: 0, Msg: fmt.Sprintf("%d درس به چارت‌ها وصل شد.", linked)})
		}
		if updated > 0 {
			rep.Warnings = append(rep.Warnings, MigRowMsg{Row: 0, Msg: fmt.Sprintf("%d درسِ موجود با مقادیر جدید فایل به‌روزرسانی شد.", updated)})
		}
		if rolesFromBank > 0 {
			rep.Warnings = append(rep.Warnings, MigRowMsg{Row: 0, Msg: fmt.Sprintf("نقش %d درس در فایل خالی بود — نوع درس از بانک دروس خوانده شد.", rolesFromBank)})
		}
		// Courses imported before any chart existed only kept raw requisite
		// text; now that versions contain courses, materialise the rules.
		// Idempotent and manual rules are preserved, so this is safe on
		// every curriculum commit that linked at least one course.
		if linked > 0 {
			stats, err := s.migSyncRequisiteRules(ctx, uni)
			migReportRequisiteSync(rep, stats, err, false)
		}
	default:
		return 0, 0, errors.New("نوع داده نامعتبر است.")
	}
	return inserted, existing, nil
}

// MigCurriculumCoursePatch mirrors curriculumCoursePatch (engine.ts).
func MigCurriculumCoursePatch(exRole *string, exReq, exSem *int, wantRole string, wantReq bool, wantSem *int) map[string]any {
	patch := map[string]any{}
	if wantSem != nil && (exSem == nil || *exSem != *wantSem) {
		patch["recommendedSemester"] = *wantSem
	}
	if wantRole != "" && (exRole == nil || *exRole != wantRole) {
		patch["roleType"] = wantRole
		patch["isElective"] = migBoolToInt(wantRole == "ELECTIVE")
	}
	curReq := 1
	if exReq != nil {
		curReq = *exReq
	}
	if curReq != migBoolToInt(wantReq) {
		patch["isRequired"] = migBoolToInt(wantReq)
		patch["isGraduationRequired"] = migBoolToInt(wantReq)
	}
	return patch
}

func migRoleFromBankType(courseType string) string {
	switch strings.ToUpper(MigNorm(courseType)) {
	case "CORE", "MAJOR", "SPECIALIZED", "ELECTIVE", "GENERAL", "THESIS", "INTERNSHIP", "WORKSHOP", "COMPENSATORY":
		return strings.ToUpper(MigNorm(courseType))
	}
	s := strings.ToLower(MigNorm(courseType))
	switch {
	case strings.Contains(s, "عمومی") || strings.Contains(s, "مشترک") || strings.Contains(s, "general"):
		return "GENERAL"
	case strings.Contains(s, "اختیاری") || strings.Contains(s, "انتخابی") || strings.Contains(s, "elective"):
		return "ELECTIVE"
	case strings.Contains(s, "تخصصی") || strings.Contains(s, "specialized"):
		return "SPECIALIZED"
	case strings.Contains(s, "اصلی") || strings.Contains(s, "major"):
		return "MAJOR"
	case strings.Contains(s, "پایان") || strings.Contains(s, "thesis"):
		return "THESIS"
	case strings.Contains(s, "کارآموزی") || strings.Contains(s, "کارورزی"):
		return "INTERNSHIP"
	case strings.Contains(s, "کارگاه") || strings.Contains(s, "workshop"):
		return "WORKSHOP"
	case strings.Contains(s, "جبرانی"):
		return "COMPENSATORY"
	default:
		return "CORE"
	}
}

// ── Structured requisite sync (port of lib/requisite-sync.ts) ─────────────
//
// courses.prereqText / courses.coRequisites are the global legacy source;
// course_rules are scoped to a curriculum version ("syllabusId"). This is
// the bridge upstream runs inside the course migration commit: parse the
// raw text into a logic tree, keep only codes that exist in the course
// bank, and insert one PREREQ/COREQ rule per (version, course) that lacks
// one. Existing (manual or previously synced) rules are never overwritten,
// which makes re-running a migration commit idempotent. All reads and
// inserts happen in one transaction, so a failure leaves no partial rules.

type migRequisiteSyncStats struct {
	Versions        int
	CoursesWithPre  int
	CoursesWithCo   int
	PrereqRules     int
	CoreqRules      int
	SkippedExisting int
	UnresolvedCodes []string
}

type migBankCourse struct {
	ID           int64
	Code         string
	PrereqText   string
	CoRequisites string
	UniversityID *int64
}

type migRequisiteScope struct {
	VersionID int64
	CourseID  int64
}

type migRuleInsert struct {
	CourseID     int64
	VersionID    int64
	RuleType     string
	LogicTree    string
	UniversityID *int64
}

// migFilterKnownCodes restricts a parsed tree to codes present in the bank
// (known maps upper-cased code → canonical stored code, so leaf casing
// matches the exact codes the enroll engine keys passed courses by).
// Unknown and self references are dropped and reported, never written as
// broken rules.
func migFilterKnownCodes(node *CurriculumEditLogicNode, known map[string]string, selfCode string, unresolved map[string]bool) *CurriculumEditLogicNode {
	if node == nil {
		return nil
	}
	if node.Operator == "" {
		if node.Course == "" {
			return node // non-course leaf (units/semester) passes through
		}
		canonical, ok := known[strings.ToUpper(strings.TrimSpace(node.Course))]
		if !ok || strings.EqualFold(canonical, selfCode) {
			unresolved[strings.ToUpper(strings.TrimSpace(node.Course))] = true
			return nil
		}
		out := *node
		out.Course = canonical
		return &out
	}
	out := &CurriculumEditLogicNode{Operator: node.Operator, Conditions: []CurriculumEditLogicNode{}}
	for _, child := range node.Conditions {
		if filtered := migFilterKnownCodes(&child, known, selfCode, unresolved); filtered != nil {
			out.Conditions = append(out.Conditions, *filtered)
		}
	}
	if len(out.Conditions) == 0 {
		return nil
	}
	return curriculumEditFlattenRule(out)
}

// migPlanRequisiteSync is the pure planning half of the sync (unit-tested):
// given the bank, the version↔course scope and the set of existing
// "version|course|type" rules, decide exactly which rules to insert.
func migPlanRequisiteSync(bank []migBankCourse, scope []migRequisiteScope, existing map[string]bool) ([]migRuleInsert, migRequisiteSyncStats) {
	stats := migRequisiteSyncStats{UnresolvedCodes: []string{}}
	known := map[string]string{}
	byID := map[int64]migBankCourse{}
	for _, c := range bank {
		known[strings.ToUpper(strings.TrimSpace(c.Code))] = c.Code
		byID[c.ID] = c
	}
	unresolved := map[string]bool{}
	prereqTrees := map[int64]*CurriculumEditLogicNode{}
	coreqTrees := map[int64]*CurriculumEditLogicNode{}
	for _, c := range bank {
		if tree := migFilterKnownCodes(curriculumEditParseRequisiteText(c.PrereqText), known, c.Code, unresolved); tree != nil {
			prereqTrees[c.ID] = tree
			stats.CoursesWithPre++
		}
		if tree := migFilterKnownCodes(curriculumEditParseRequisiteText(c.CoRequisites), known, c.Code, unresolved); tree != nil {
			coreqTrees[c.ID] = tree
			stats.CoursesWithCo++
		}
	}
	for code := range unresolved {
		stats.UnresolvedCodes = append(stats.UnresolvedCodes, code)
	}
	sort.Strings(stats.UnresolvedCodes)
	if len(prereqTrees) == 0 && len(coreqTrees) == 0 {
		return nil, stats
	}

	versions := map[int64]bool{}
	seenScope := map[migRequisiteScope]bool{}
	planned := map[string]bool{}
	var inserts []migRuleInsert
	for _, row := range scope {
		versions[row.VersionID] = true
		if seenScope[row] {
			continue
		}
		seenScope[row] = true
		course, ok := byID[row.CourseID]
		if !ok {
			continue
		}
		for _, item := range []struct {
			ruleType string
			tree     *CurriculumEditLogicNode
		}{{"PREREQ", prereqTrees[row.CourseID]}, {"COREQ", coreqTrees[row.CourseID]}} {
			if item.tree == nil {
				continue
			}
			key := fmt.Sprintf("%d|%d|%s", row.VersionID, row.CourseID, item.ruleType)
			if existing[key] || planned[key] {
				stats.SkippedExisting++
				continue
			}
			raw, err := json.Marshal(item.tree)
			if err != nil {
				continue
			}
			planned[key] = true
			inserts = append(inserts, migRuleInsert{
				CourseID: row.CourseID, VersionID: row.VersionID,
				RuleType: item.ruleType, LogicTree: string(raw),
				UniversityID: course.UniversityID,
			})
			if item.ruleType == "PREREQ" {
				stats.PrereqRules++
			} else {
				stats.CoreqRules++
			}
		}
	}
	stats.Versions = len(versions)
	sort.Slice(inserts, func(i, j int) bool {
		if inserts[i].VersionID != inserts[j].VersionID {
			return inserts[i].VersionID < inserts[j].VersionID
		}
		if inserts[i].CourseID != inserts[j].CourseID {
			return inserts[i].CourseID < inserts[j].CourseID
		}
		return inserts[i].RuleType < inserts[j].RuleType
	})
	return inserts, stats
}

// migSyncRequisiteRules runs the sync for one destination university
// (nil = unscoped, matching the rest of the migration engine) in a single
// transaction: bank + scope + existing rules are read and the missing
// rules inserted atomically.
func (s *Service) migSyncRequisiteRules(ctx context.Context, uni *int64) (migRequisiteSyncStats, error) {
	var stats migRequisiteSyncStats
	tx, err := s.DB.Pool.Begin(ctx)
	if err != nil {
		return stats, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	cond, args := migUniCond(`"universityId"`, uni, false, 1)
	rows, err := tx.Query(ctx, `
		select id, code, coalesce(to_jsonb(courses)->>'prereqText',''),
		       coalesce("coRequisites",''), "universityId"
		  from courses where true`+cond, args...)
	if err != nil {
		return stats, err
	}
	var bank []migBankCourse
	for rows.Next() {
		var c migBankCourse
		if err := rows.Scan(&c.ID, &c.Code, &c.PrereqText, &c.CoRequisites, &c.UniversityID); err != nil {
			rows.Close()
			return stats, err
		}
		if c.UniversityID == nil {
			c.UniversityID = uni
		}
		bank = append(bank, c)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return stats, err
	}
	rows.Close()

	vCond, vArgs := migUniCond(`cv."universityId"`, uni, false, 1)
	srows, err := tx.Query(ctx, `
		select cc."curriculumVersionId", cc."courseId"
		  from curriculum_courses cc
		  join curriculum_versions cv on cv.id = cc."curriculumVersionId"
		 where true`+vCond, vArgs...)
	if err != nil {
		return stats, err
	}
	var scope []migRequisiteScope
	for srows.Next() {
		var row migRequisiteScope
		if err := srows.Scan(&row.VersionID, &row.CourseID); err != nil {
			srows.Close()
			return stats, err
		}
		scope = append(scope, row)
	}
	if err := srows.Err(); err != nil {
		srows.Close()
		return stats, err
	}
	srows.Close()

	existing := map[string]bool{}
	erows, err := tx.Query(ctx, `
		select "syllabusId", "courseId", "ruleType" from course_rules
		 where "syllabusId" is not null and "ruleType" in ('PREREQ','COREQ')`)
	if err != nil {
		return stats, err
	}
	for erows.Next() {
		var versionID, courseID int64
		var ruleType string
		if err := erows.Scan(&versionID, &courseID, &ruleType); err != nil {
			erows.Close()
			return stats, err
		}
		existing[fmt.Sprintf("%d|%d|%s", versionID, courseID, ruleType)] = true
	}
	if err := erows.Err(); err != nil {
		erows.Close()
		return stats, err
	}
	erows.Close()

	inserts, stats := migPlanRequisiteSync(bank, scope, existing)
	// Batched multi-row insert (upstream chunks at 500) inside the same tx.
	for start := 0; start < len(inserts); start += 500 {
		end := min(start+500, len(inserts))
		var sb strings.Builder
		sb.WriteString(`insert into course_rules ("courseId", "syllabusId", "ruleType", "logicTree", "universityId") values `)
		vals := []any{}
		for i, ins := range inserts[start:end] {
			if i > 0 {
				sb.WriteString(",")
			}
			base := len(vals)
			fmt.Fprintf(&sb, "($%d,$%d,$%d,$%d,$%d)", base+1, base+2, base+3, base+4, base+5)
			vals = append(vals, ins.CourseID, ins.VersionID, ins.RuleType, ins.LogicTree, ins.UniversityID)
		}
		if _, err := tx.Exec(ctx, sb.String(), vals...); err != nil {
			return stats, err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return stats, err
	}
	return stats, nil
}

// migReportRequisiteSync folds sync stats into the migration report using
// upstream's messages. announceSkipped is set for the course commit (where
// the user just supplied requisite text); the curriculum commit stays quiet
// when there was nothing new to write.
func migReportRequisiteSync(rep *MigEngineReport, stats migRequisiteSyncStats, err error, announceSkipped bool) {
	if err != nil {
		rep.Errors = append(rep.Errors, MigRowMsg{Row: 0, Msg: "همگام‌سازی ساخت‌یافتهٔ پیش‌نیاز/هم‌نیاز انجام نشد: " + err.Error() + " — متن خام در بانک دروس نگه داشته شد؛ اجرای دوبارهٔ مهاجرت یا دکمهٔ «همگام‌سازی پیش‌نیاز از جدول دروس» در برنامهٔ درسی آن را کامل می‌کند."})
		return
	}
	switch {
	case stats.PrereqRules+stats.CoreqRules > 0:
		msg := fmt.Sprintf("%d قاعدهٔ پیش‌نیاز و %d قاعدهٔ هم‌نیاز از جدول دروس به چارت %d نسخه اضافه شد.", stats.PrereqRules, stats.CoreqRules, stats.Versions)
		if stats.SkippedExisting > 0 {
			msg += fmt.Sprintf(" %d قاعدهٔ موجود دست‌نخورده ماند.", stats.SkippedExisting)
		}
		rep.Warnings = append(rep.Warnings, MigRowMsg{Row: 0, Msg: msg})
	case stats.Versions == 0 && stats.CoursesWithPre+stats.CoursesWithCo > 0:
		rep.Warnings = append(rep.Warnings, MigRowMsg{Row: 0, Msg: "پیش‌نیاز‌ها خوانده شد ولی هنوز هیچ چارتی درس ندارد؛ پس از تعریف چارت، همگام‌سازی قواعد با مهاجرت چارت یا دکمهٔ «همگام‌سازی پیش‌نیاز از جدول دروس» انجام می‌شود."})
	case announceSkipped && stats.SkippedExisting > 0:
		rep.Warnings = append(rep.Warnings, MigRowMsg{Row: 0, Msg: fmt.Sprintf("قواعد پیش‌نیاز/هم‌نیاز از قبل در چارت‌ها بود (%d قاعده) و دست‌نخورده ماند.", stats.SkippedExisting)})
	}
	if len(stats.UnresolvedCodes) > 0 {
		sample := stats.UnresolvedCodes
		if len(sample) > 6 {
			sample = sample[:6]
		}
		rep.Warnings = append(rep.Warnings, MigRowMsg{Row: 0, Msg: fmt.Sprintf("%d کد پیش‌نیاز/هم‌نیاز در بانک دروس نبود یا خودارجاع بود و قاعده‌اش ساخته نشد (نمونه: %s).", len(stats.UnresolvedCodes), strings.Join(sample, "، "))})
	}
}

// migParseCodeList extracts course codes from free text (prereq/coreq cells).
func migParseCodeList(text string) string {
	if MigNorm(text) == "" {
		return ""
	}
	parts := regexp.MustCompile(`[,،;/\s]+`).Split(MigNorm(text), -1)
	seen := map[string]bool{}
	var out []string
	for _, p := range parts {
		p = migCodeOf(strings.Trim(p, "()[]"))
		if p == "" || seen[p] {
			continue
		}
		// Keep tokens that look like codes (contain a digit or a dash).
		if !regexp.MustCompile(`\d`).MatchString(p) && !strings.Contains(p, "-") {
			continue
		}
		seen[p] = true
		out = append(out, p)
	}
	joined := strings.Join(out, ",")
	if len(joined) > 200 {
		joined = joined[:200]
	}
	return joined
}

func migParseEquivalentCodes(text, self string) string {
	joined := migParseCodeList(text)
	if joined == "" {
		return ""
	}
	var out []string
	for _, p := range strings.Split(joined, ",") {
		if p != self {
			out = append(out, p)
		}
	}
	res := strings.Join(out, ",")
	if len(res) > 2000 {
		res = res[:2000]
	}
	return res
}

// ── Templates & exports (port of workbook.ts) ───────────────────────────────

type migTemplateDef struct {
	Title   string
	Headers []string
	Example [][]string
	Help    []string
}

var migTemplates = map[string]migTemplateDef{
	"faculty":    {"دانشکده‌ها", []string{"کد دانشکده", "نام دانشکده"}, [][]string{{"01", "دانشکده فنی و مهندسی"}, {"02", "دانشکده علوم انسانی"}}, []string{"اگر «کد دانشکده» را خالی بگذارید، تطبیق با «نام دانشکده» انجام می‌شود.", "این فایل را پیش از «گروه‌های آموزشی» و «رشته‌ها» وارد کنید."}},
	"department": {"گروه‌های آموزشی", []string{"کد گروه", "نام گروه", "کد دانشکده", "نام دانشکده"}, [][]string{{"0101", "گروه مهندسی کامپیوتر", "01", "دانشکده فنی و مهندسی"}}, []string{"«کد گروه» باید یکتا باشد؛ تطبیق اول با کد است و بعد با نام.", "اگر دانشکده در سامانه نبود، خودکار ساخته می‌شود."}},
	"major": {"رشته‌ها و گرایش‌ها", []string{"کد رشته", "نام رشته", "کد مقطع", "مقطع", "کد گروه آموزشی", "نام گروه آموزشی", "کد دانشکده", "نام دانشکده", "گرایش", "کد گرایش", "حداقل واحد", "کد استاندارد", "تاریخ تاسیس", "تاریخ خاتمه", "فعال", "کد استادی مدیر گروه", "کارشناس رشته", "آخرین جلسه شورای گسترش"},
		[][]string{{"40113", "مهندسی کامپیوتر", "BS", "کارشناسی پیوسته", "0101", "گروه مهندسی کامپیوتر", "01", "دانشکده فنی و مهندسی", "نرم‌افزار", "SW", "140", "1234567", "1390/07/01", "", "فعال", "1001", "زهرا رضایی", "1403/02/15"}},
		[]string{"«کد رشته» یکتاست و سند اصالت رشته است.", "چند سطر با یک کد رشته و گرایش‌های مختلف مجاز است.", "تاریخ‌ها شمسی و به قالب ۱۴۰۲/۰۷/۰۱ باشند."}},
	"professor": {"اطلاعات استادان", []string{"کد استادی", "کد ملی", "لقب", "نام", "نام خانوادگی", "جنسیت", "گروه آموزشی", "دانشکده", "مرتبه علمی", "مدرک", "رشته و گرایش", "طریقه همکاری", "نوع استخدام", "شماره مستخدم", "تاریخ استخدام", "سال اخذ آخرین مدرک", "دانشگاه محل اخذ مدرک", "پایه استادی", "وضعیت تاهل", "استان محل تولد", "شهر محل تولد", "شماره حساب", "تلفن ثابت", "موبایل", "ایمیل", "فعال"},
		[][]string{{"1001", "2740000019", "دکتر", "رضا", "احمدی", "مرد", "گروه مهندسی کامپیوتر", "دانشکده فنی و مهندسی", "استادیار", "دکتری", "مهندسی نرم‌افزار", "حق‌التدریس", "قراردادی", "87654", "1395/07/01", "1393", "دانشگاه تهران", "5", "متاهل", "تهران", "تهران", "", "02144556677", "09121234567", "r.ahmadi@example.ac.ir", "فعال"}},
		[]string{"«کد استادی» کلید یکتای استاد است و الزامی.", "رمز یکبارمصرف هر استاد تازه فقط یک‌بار در گزارش ثبت نهایی نمایش داده می‌شود.", "کد ملی برای ورود لازم است؛ بدون آن حساب ساخته می‌شود ولی امکان ورود ندارد."}},
	"student": {"دانشجویان", []string{"کد ملی", "نام", "نام خانوادگی", "شماره دانشجویی", "سال ورود", "کد مقطع", "مقطع", "کد رشته", "نام رشته", "وضعیت", "شماره شناسنامه", "سریال شناسنامه", "نام پدر", "تاریخ تولد", "محل تولد", "محل صدور", "جنسیت", "آدرس"},
		[][]string{{"0012345678", "زهرا", "کریمی", "31412001", "1402", "BS", "کارشناسی پیوسته", "40113", "مهندسی کامپیوتر", "فعال", "1234567890", "سری ۱۲۳۴۵۶", "محمد", "1381/03/15", "تهران", "تهران", "زن", "تهران، خیابان آزادی"}},
		[]string{"«کد رشته» مهم‌ترین ستون است: تطبیق اول با کد انجام می‌شود.", "رمز یکبارمصرف هر دانشجوی تازه فقط یک‌بار در گزارش ثبت نهایی نمایش داده می‌شود."}},
	"course": {"دروس", []string{"کد درس", "نام درس", "واحد", "واحد نظری", "واحد عملی", "نوع", "کد مقطع", "مقطع", "کد گروه آموزشی", "نام گروه آموزشی"},
		[][]string{{"CE-101", "مبانی برنامه‌نویسی", "3", "3", "0", "نظری", "BS", "کارشناسی", "0101", "مهندسی کامپیوتر"}},
		[]string{"«کد گروه آموزشی» بر نام مقدم است.", "اجرای دوباره، فیلد‌های خالی درس‌های موجود را کامل می‌کند."}},
	"term":       {"ترم‌ها", []string{"کد ترم", "عنوان ترم", "ترم جاری"}, [][]string{{"4021", "نیم‌سال اول ۱۴۰۲-۱۴۰۳", "خیر"}}, []string{"کد ترم ۳ تا ۵ رقمی (۹۹۱ یا ۴۰۲۱)."}},
	"enrollment": {"ثبت‌نام و نمره", []string{"شماره دانشجویی", "کد درس", "کد ترم", "نمره", "وضعیت نمره"}, [][]string{{"31412001", "CE-101", "4021", "17.5", "قطعی"}}, []string{"برای انتقال انبوهِ نمرات، برگهٔ «نمرات» توصیه می‌شود (اول مقایسه، بعد اعمال)."}},
	"ledger":     {"صورت‌حساب مالی", []string{"شماره دانشجویی", "کد ترم", "نوع", "مبلغ", "شرح", "تاریخ"}, [][]string{{"31412001", "4021", "بدهی", "18500000", "شهریه ترم", "1402/07/01"}}, []string{"«نوع»: بدهی یا پرداخت. تاریخ شمسی یا میلادی هر دو پذیرفته می‌شود."}},
	"clearance":  {"تسویه‌حساب", []string{"شماره دانشجویی", "کد ترم", "تسویه"}, [][]string{{"31412001", "4021", "بله"}}, nil},
	"curriculum": {"چارت/برنامهٔ درسی رشته", []string{"کد رشته", "کد مقطع", "از ورودی", "تا ورودی", "کد درس", "ترم پیشنهادی", "نقش", "الزامی"},
		[][]string{{"40113", "BS", "1400", "1402", "CE-101", "1", "پایه", "بله"}, {"40113", "BS", "1400", "1402", "CE-201", "3", "اصلی", "بله"}},
		[]string{"نام درس و واحد از بانک دروس خوانده می‌شود؛ ستون «واحد» نادیده گرفته می‌شود.", "نسخهٔ ساخته‌شده «پیش‌نویس (DRAFT)» است؛ پس از بازبینی منتشر کنید.", "ترتیب: دانشکده ← گروه ← رشته ← درس ← چارت."}},
	"codes": {"تطبیق کد‌ها", []string{"دامنه", "کد قدیمی", "عنوان قدیمی", "کد جدید", "یادداشت"},
		[][]string{{"MAJOR", "1101", "مهندسی کامپیوتر نرم‌افزار", "", "کد جدید را خالی بگذارید تا پیشنهاد خودکار اجرا شود"}},
		[]string{"دامنه یکی از MAJOR/DEGREE/TERM/COURSE/DEPARTMENT و… است."}},
	"tuition-formula": {"فرمول شهریه", []string{"کد فرمول", "عنوان", "کد ترم", "کد مقطع", "کد رشته", "از ورودی", "تا ورودی", "شهریه ثابت", "هر واحد نظری", "هر واحد عملی", "هر واحد عمومی", "فرمول", "متغیر‌ها", "یادداشت"},
		[][]string{{"F-BSC-4021", "کارشناسی نیم‌سال اول ۱۴۰۲", "4021", "K", "", "0", "0", "12500000", "1850000", "2400000", "1200000", "", "", "محاسبهٔ استاندارد"}},
		[]string{"اگر ستون «فرمول» پر باشد همان ارزیابی می‌شود."}},
	"legacy-financial": {"مالی قدیمی", []string{"شماره دانشجویی", "نام دانشجو", "کد ترم", "کد فرمول", "کد مقطع", "کد رشته", "سال ورود", "تعداد واحد", "واحد نظری", "واحد عملی", "واحد عمومی", "شهریه", "تخفیف", "پرداختی"},
		[][]string{{"31412001", "زهرا کریمی", "4021", "F-BSC-4021", "K", "1101", "1402", "18", "14", "2", "2", "45300000", "0", "20000000"}},
		[]string{"ستون «شهریه» مبلغ محاسبه‌شدهٔ سیستم قدیمی است."}},
	"grades": {"نمرات قدیمی", []string{"شماره دانشجویی", "نام دانشجو", "کد ترم", "کد درس", "نام درس", "واحد", "نمره", "وضعیت نمره", "استاد"},
		[][]string{{"31412001", "زهرا کریمی", "4021", "CE-101", "مبانی برنامه‌نویسی", "3", "17.5", "قطعی", "دکتر رضایی"}},
		[]string{"نمره عددی (۰..۲۰) یا کیفی: قبول، مردود، معاف، معادل‌سازی، حذف."}},
}

// MigTemplateKinds lists downloadable templates (11 entities + 4 staging kinds).
func MigTemplateKinds() []MigEntityDef {
	out := []MigEntityDef{}
	for _, e := range MigEntities {
		out = append(out, MigEntityDef{ID: e.ID, Title: migTemplates[e.ID].Title})
	}
	for _, k := range []string{"codes", "tuition-formula", "legacy-financial", "grades"} {
		out = append(out, MigEntityDef{ID: k, Title: migTemplates[k].Title})
	}
	return out
}

// MigBuildTemplate returns an XLSX template (headers + example + help sheet
// folded into trailing rows, since the shared writer is single-sheet).
func MigBuildTemplate(kind string) ([]byte, string, error) {
	def, ok := migTemplates[kind]
	if !ok {
		return nil, "", errors.New("نوع قالب نامعتبر است.")
	}
	rows := [][]string{def.Headers}
	rows = append(rows, def.Example...)
	rows = append(rows, []string{}, []string{"راهنمای تکمیل"})
	for _, h := range def.Help {
		rows = append(rows, []string{h})
	}
	rows = append(rows, []string{"نکته: ارقام فارسی، جداکنندهٔ هزارگان و تاریخ شمسی خودکار تبدیل می‌شوند."},
		[]string{"نکته: ردیف نمونه و راهنما را پاک کنید و دادهٔ خودتان را از ردیف دوم وارد کنید."})
	buf, err := migWriteXLSX([]migSheet{{Name: def.Title, Rows: rows}})
	return buf, "afagh-template-" + kind + ".xlsx", err
}

func migXLSXFromRows(rows [][]string) ([]byte, error) {
	return migWriteXLSX([]migSheet{{Name: "خروجی", Rows: rows}})
}

// MigExport produces the upstream export workbooks: codes / tuition-compare /
// grades / legacy-financial. Single-sheet XLSX (summary rows first for compare).
func (s *Service) MigExport(ctx context.Context, kind, sourceCode, domain, termCode string, runID int64) ([]byte, string, error) {
	src := migCleanSource(sourceCode)
	safeSrc := regexp.MustCompile(`[^A-Za-z0-9_]`).ReplaceAllString(src, "")
	switch kind {
	case "codes":
		q := `select domain, "legacyCode", coalesce("legacyTitle",''), coalesce("targetCode",''),
		             coalesce("targetTitle",''), coalesce(confidence::text,'0'), status, coalesce(note,'')
		        from legacy_code_maps where "sourceCode" = $1`
		args := []any{src}
		if domain != "" {
			q += ` and domain = $2`
			args = append(args, domain)
		}
		q += ` order by domain, "legacyCode" limit 20000`
		rows, err := s.migRows(ctx, q, args...)
		if err != nil {
			return nil, "", err
		}
		out := [][]string{{"دامنه", "کد قدیمی", "عنوان قدیمی", "کد جدید", "عنوان جدید", "امتیاز", "وضعیت", "یادداشت"}}
		for _, r := range rows {
			out = append(out, []string{migS(r["domain"]), migS(r["legacyCode"]), migS(r["legacyTitle"]),
				migS(r["targetCode"]), migS(r["targetTitle"]), migS(r["confidence"]), migS(r["status"]), migS(r["note"])})
		}
		buf, err := migXLSXFromRows(out)
		return buf, "afagh-codemaps-" + safeSrc + ".xlsx", err
	case "tuition-compare":
		if runID <= 0 {
			return nil, "", errors.New("شناسهٔ اجرا لازم است.")
		}
		runs, err := s.migRows(ctx, `select coalesce("sourceCode",'') as "sourceCode", coalesce("termCode",'') as "termCode",
			coalesce(tolerance::text,'0') as tolerance, coalesce("totalRows",0) as "totalRows",
			coalesce(matched,0) as matched, coalesce(mismatched,0) as mismatched, coalesce(unresolved,0) as unresolved,
			coalesce("sumLegacy"::text,'0') as "sumLegacy", coalesce("sumComputed"::text,'0') as "sumComputed",
			coalesce("sumDiff"::text,'0') as "sumDiff" from tuition_compare_runs where id = $1`, runID)
		if err != nil {
			return nil, "", err
		}
		out := [][]string{{"شاخص", "مقدار"}}
		if len(runs) > 0 {
			r := runs[0]
			for _, kv := range [][2]string{{"شناسهٔ اجرا", fmt.Sprint(runID)}, {"سامانهٔ مبدأ", migS(r["sourceCode"])},
				{"ترم", migS(r["termCode"])}, {"رواداری (ریال)", migS(r["tolerance"])}, {"کل ردیف", migS(r["totalRows"])},
				{"منطبق", migS(r["matched"])}, {"دارای اختلاف", migS(r["mismatched"])}, {"بدون فرمول/خطا", migS(r["unresolved"])},
				{"جمع شهریهٔ قدیمی", migS(r["sumLegacy"])}, {"جمع محاسبهٔ فرمول", migS(r["sumComputed"])}, {"اختلاف کل", migS(r["sumDiff"])}} {
				out = append(out, []string{kv[0], kv[1]})
			}
		}
		out = append(out, []string{}, []string{"شماره دانشجویی", "نام", "کد ترم", "کد فرمول", "واحد", "مبلغ قدیمی", "محاسبهٔ فرمول", "اختلاف", "وضعیت", "توضیح"})
		items, err := s.migRows(ctx, `select "studentCode", coalesce("studentName",'') as "studentName",
			coalesce("termCode",'') as "termCode", coalesce("formulaCode",'') as "formulaCode",
			coalesce("totalUnits"::text,'0') as "totalUnits", coalesce("legacyAmount"::text,'0') as "legacyAmount",
			coalesce("computedAmount"::text,'0') as "computedAmount", coalesce(diff::text,'0') as diff,
			status, coalesce(detail,'') as detail
			from tuition_compare_items where "runId" = $1 order by "studentCode" limit 20000`, runID)
		if err != nil {
			return nil, "", err
		}
		for _, r := range items {
			out = append(out, []string{migS(r["studentCode"]), migS(r["studentName"]), migS(r["termCode"]),
				migS(r["formulaCode"]), migS(r["totalUnits"]), migS(r["legacyAmount"]), migS(r["computedAmount"]),
				migS(r["diff"]), migS(r["status"]), migS(r["detail"])})
		}
		buf, err := migXLSXFromRows(out)
		return buf, fmt.Sprintf("afagh-tuition-compare-%d.xlsx", runID), err
	case "grades":
		q := `select "studentCode", coalesce("studentName",'') as "studentName", "termCode", "courseCode",
		             coalesce("courseTitle",'') as "courseTitle", coalesce(units::text,'') as units,
		             coalesce("gradeValue"::text, coalesce("gradeRaw",'')) as grade, "gradeStatus",
		             coalesce("professorName",'') as "professorName", coalesce("compareStatus",'PENDING') as "compareStatus",
		             coalesce("compareNote",'') as "compareNote"
		        from legacy_grades where "sourceCode" = $1`
		args := []any{src}
		if termCode != "" {
			q += ` and "termCode" = $2`
			args = append(args, termCode)
		}
		q += ` order by "studentCode", "termCode", "courseCode" limit 20000`
		rows, err := s.migRows(ctx, q, args...)
		if err != nil {
			return nil, "", err
		}
		out := [][]string{{"شماره دانشجویی", "نام دانشجو", "کد ترم", "کد درس", "نام درس", "واحد", "نمره", "وضعیت نمره", "استاد", "نتیجهٔ مقایسه", "توضیح"}}
		for _, r := range rows {
			out = append(out, []string{migS(r["studentCode"]), migS(r["studentName"]), migS(r["termCode"]),
				migS(r["courseCode"]), migS(r["courseTitle"]), migS(r["units"]), migS(r["grade"]),
				migS(r["gradeStatus"]), migS(r["professorName"]), migS(r["compareStatus"]), migS(r["compareNote"])})
		}
		buf, err := migXLSXFromRows(out)
		return buf, "afagh-legacy-grades-" + safeSrc + ".xlsx", err
	case "legacy-financial":
		recs, err := s.migRows(ctx, `select "studentCode", coalesce("studentName",'') as "studentName", "termCode",
			coalesce("formulaCode",'') as "formulaCode", coalesce("degreeCode",'') as "degreeCode",
			coalesce("majorCode",'') as "majorCode", coalesce("totalUnits"::text,'0') as "totalUnits",
			coalesce("practicalUnits"::text,'0') as "practicalUnits", coalesce("legacyTuition"::text,'0') as "legacyTuition",
			coalesce("legacyDiscount"::text,'0') as "legacyDiscount", coalesce("legacyPaid"::text,'0') as "legacyPaid"
			from legacy_financial_records where "sourceCode" = $1 order by "studentCode" limit 20000`, src)
		if err != nil {
			return nil, "", err
		}
		out := [][]string{{"شماره دانشجویی", "نام دانشجو", "کد ترم", "کد فرمول", "مقطع", "رشته", "واحد", "واحد عملی", "شهریه", "تخفیف", "پرداختی"}}
		for _, r := range recs {
			out = append(out, []string{migS(r["studentCode"]), migS(r["studentName"]), migS(r["termCode"]),
				migS(r["formulaCode"]), migS(r["degreeCode"]), migS(r["majorCode"]), migS(r["totalUnits"]),
				migS(r["practicalUnits"]), migS(r["legacyTuition"]), migS(r["legacyDiscount"]), migS(r["legacyPaid"])})
		}
		formulas, err := s.migRows(ctx, `select "formulaCode", coalesce(title,'') as title, coalesce("termCode",'') as "termCode",
			coalesce("degreeCode",'') as "degreeCode", coalesce("majorCode",'') as "majorCode",
			coalesce("fixedAmount"::text,'0') as "fixedAmount", coalesce("perUnitTheory"::text,'0') as "perUnitTheory",
			coalesce("perUnitPractical"::text,'0') as "perUnitPractical", coalesce("perUnitGeneral"::text,'0') as "perUnitGeneral",
			coalesce(expression,'') as expression
			from legacy_tuition_formulas where "sourceCode" = $1 order by "formulaCode" limit 5000`, src)
		if err != nil {
			return nil, "", err
		}
		out = append(out, []string{}, []string{"کد فرمول", "عنوان", "کد ترم", "مقطع", "رشته", "ثابت", "هر واحد نظری", "هر واحد عملی", "هر واحد عمومی", "فرمول"})
		for _, r := range formulas {
			out = append(out, []string{migS(r["formulaCode"]), migS(r["title"]), migS(r["termCode"]),
				migS(r["degreeCode"]), migS(r["majorCode"]), migS(r["fixedAmount"]), migS(r["perUnitTheory"]),
				migS(r["perUnitPractical"]), migS(r["perUnitGeneral"]), migS(r["expression"])})
		}
		buf, err := migXLSXFromRows(out)
		return buf, "afagh-legacy-financial-" + safeSrc + ".xlsx", err
	default:
		return nil, "", errors.New("نوع خروجی نامعتبر است.")
	}
}

// ── Photo archive import (port of photos.ts + photo-match.ts) ───────────────

var MigPhotoExt = map[string]string{
	"jpg": "image/jpeg", "jpeg": "image/jpeg", "png": "image/png",
	"webp": "image/webp", "gif": "image/gif", "bmp": "image/bmp",
}

const MigMaxPhotoBytes = 5 << 20

type MigPhotoPerson struct {
	UserID        int64
	FullName      string
	NationalCode  string
	PhotoFileName string
	Codes         []string
	HasPhoto      bool
}
type MigPhotoEntry struct {
	Path string
	Size int64
}
type MigPhotoMatch struct {
	Path     string
	UserID   int64
	By       string
	Replaces bool
}
type MigPhotoPlan struct {
	Matches []MigPhotoMatch
	Orphans []map[string]string
	Skipped []map[string]string
	Missing []MigPhotoPerson
}

func migPhotoKeyOf(p string) string {
	base := p
	if i := strings.LastIndex(p, "/"); i >= 0 {
		base = p[i+1:]
	}
	if dot := strings.LastIndex(base, "."); dot > 0 {
		base = base[:dot]
	}
	return strings.ToLower(MigNorm(base))
}
func migPhotoExtOf(p string) string {
	base := p
	if i := strings.LastIndex(p, "/"); i >= 0 {
		base = p[i+1:]
	}
	if dot := strings.LastIndex(base, "."); dot > 0 {
		return strings.ToLower(base[dot+1:])
	}
	return ""
}

// MigPlanPhotoImport is the pure matcher: declared file name > national code >
// internal code; ambiguous names never attach to anyone.
func MigPlanPhotoImport(entries []MigPhotoEntry, people []MigPhotoPerson) MigPhotoPlan {
	byFile, byNC, byCode := map[string][]int64{}, map[string][]int64{}, map[string][]int64{}
	push := func(m map[string][]int64, k string, id int64) {
		if k == "" {
			return
		}
		for _, x := range m[k] {
			if x == id {
				return
			}
		}
		m[k] = append(m[k], id)
	}
	info := map[int64]MigPhotoPerson{}
	for _, p := range people {
		info[p.UserID] = p
		if p.PhotoFileName != "" {
			push(byFile, migPhotoKeyOf(p.PhotoFileName), p.UserID)
		}
		if p.NationalCode != "" {
			push(byNC, strings.ToLower(MigNorm(p.NationalCode)), p.UserID)
		}
		for _, c := range p.Codes {
			push(byCode, strings.ToLower(MigNorm(c)), p.UserID)
		}
	}
	plan := MigPhotoPlan{Matches: []MigPhotoMatch{}, Orphans: []map[string]string{}, Skipped: []map[string]string{}}
	taken := map[int64]string{}
	for _, e := range entries {
		base := e.Path
		if i := strings.LastIndex(e.Path, "/"); i >= 0 {
			base = e.Path[i+1:]
		}
		if strings.HasSuffix(e.Path, "/") || strings.HasPrefix(e.Path, "__MACOSX/") || strings.HasPrefix(base, ".") || base == "" {
			plan.Skipped = append(plan.Skipped, map[string]string{"path": e.Path, "reason": "ورودی غیرفایل یا متادیتای آرشیو"})
			continue
		}
		ext := migPhotoExtOf(e.Path)
		if _, ok := MigPhotoExt[ext]; !ok {
			plan.Skipped = append(plan.Skipped, map[string]string{"path": e.Path, "reason": fmt.Sprintf("پسوند «%s» تصویر مجاز نیست", migFirstNonEmpty(ext, "بدون پسوند"))})
			continue
		}
		if e.Size <= 0 {
			plan.Skipped = append(plan.Skipped, map[string]string{"path": e.Path, "reason": "فایل خالی است"})
			continue
		}
		if e.Size > MigMaxPhotoBytes {
			plan.Skipped = append(plan.Skipped, map[string]string{"path": e.Path, "reason": fmt.Sprintf("حجم %.1f مگابایت بیش از حد مجاز (۵ مگابایت) است", float64(e.Size)/1048576)})
			continue
		}
		k := migPhotoKeyOf(e.Path)
		var ids []int64
		by := ""
		if v, ok := byFile[k]; ok {
			ids, by = v, "photoFileName"
		} else if v, ok := byNC[k]; ok {
			ids, by = v, "nationalCode"
		} else if v, ok := byCode[k]; ok {
			ids, by = v, "code"
		}
		if len(ids) == 0 {
			plan.Orphans = append(plan.Orphans, map[string]string{"path": e.Path, "reason": "هیچ شخصی با این نام فایل، کد ملی یا کد پیدا نشد"})
			continue
		}
		if len(ids) > 1 {
			plan.Orphans = append(plan.Orphans, map[string]string{"path": e.Path, "reason": fmt.Sprintf("به %d نفر می‌خورد — مبهم است و وصل نشد", len(ids))})
			continue
		}
		if prev, ok := taken[ids[0]]; ok {
			plan.Skipped = append(plan.Skipped, map[string]string{"path": e.Path, "reason": fmt.Sprintf("برای همین شخص قبلاً «%s» انتخاب شده بود", prev)})
			continue
		}
		taken[ids[0]] = e.Path
		plan.Matches = append(plan.Matches, MigPhotoMatch{Path: e.Path, UserID: ids[0], By: by, Replaces: info[ids[0]].HasPhoto})
	}
	for _, p := range people {
		if _, ok := taken[p.UserID]; !ok && !p.HasPhoto {
			plan.Missing = append(plan.Missing, p)
		}
	}
	return plan
}

// MigPhotoStore is the object-store seam (archive.Store satisfies it).
type MigPhotoStore interface {
	Put(ctx context.Context, key, mime string, data []byte) error
}

type MigPhotoReport struct {
	FileName      string              `json:"fileName"`
	Mode          string              `json:"mode"`
	TotalEntries  int                 `json:"totalEntries"`
	Matched       int                 `json:"matched"`
	Stored        int                 `json:"stored"`
	Replaced      int                 `json:"replaced"`
	Orphans       []map[string]string `json:"orphans"`
	Skipped       []map[string]string `json:"skipped"`
	MissingCount  int                 `json:"missingCount"`
	MissingSample []map[string]any    `json:"missingSample"`
	Errors        []string            `json:"errors"`
	Sample        []map[string]any    `json:"sample"`
}

func (s *Service) migPhotoPeople(ctx context.Context, scope string, uni *int64) ([]MigPhotoPerson, error) {
	wantStaff := scope == "all" || scope == "professor" || scope == "staff"
	wantStudent := scope == "all" || scope == "student"
	byID := map[int64]*MigPhotoPerson{}
	var order []int64
	add := func(id int64, first, last, ncEnc, photoFile, photoKey string) *MigPhotoPerson {
		if p, ok := byID[id]; ok {
			return p
		}
		p := &MigPhotoPerson{UserID: id, FullName: strings.TrimSpace(first + " " + last),
			PhotoFileName: photoFile, HasPhoto: photoKey != ""}
		if ncEnc != "" {
			if plain, err := pii.DecryptPii(ncEnc); err == nil {
				p.NationalCode = plain
			}
		}
		byID[id] = p
		order = append(order, id)
		return p
	}
	if wantStaff {
		cond, args := migUniCond(`st."universityId"`, uni, false, 1)
		rows, err := s.migRows(ctx, `
			select u.id, u."firstName", u."lastName", coalesce(u."nationalCodeEnc",'') as "nationalCodeEnc",
			       coalesce(u."photoFileName",'') as "photoFileName", coalesce(u."photoKey",'') as "photoKey",
			       st."staffCode", coalesce(st."staffType",'') as "staffType", coalesce(st."personnelNo",'') as "personnelNo"
			  from staff st join users u on u.id = st."userId" where true`+cond, args...)
		if err != nil {
			return nil, err
		}
		for _, r := range rows {
			if scope == "professor" && migS(r["staffType"]) != "" && migS(r["staffType"]) != "PROFESSOR" {
				continue
			}
			p := add(migID(r["id"]), migS(r["firstName"]), migS(r["lastName"]), migS(r["nationalCodeEnc"]),
				migS(r["photoFileName"]), migS(r["photoKey"]))
			if migS(r["staffCode"]) != "" {
				p.Codes = append(p.Codes, migS(r["staffCode"]))
			}
			if migS(r["personnelNo"]) != "" {
				p.Codes = append(p.Codes, migS(r["personnelNo"]))
			}
		}
	}
	if wantStudent {
		cond, args := migUniCond(`st."universityId"`, uni, false, 1)
		rows, err := s.migRows(ctx, `
			select u.id, u."firstName", u."lastName", coalesce(u."nationalCodeEnc",'') as "nationalCodeEnc",
			       coalesce(u."photoFileName",'') as "photoFileName", coalesce(u."photoKey",'') as "photoKey",
			       st."studentCode"
			  from students st join users u on u.id = st."userId" where true`+cond, args...)
		if err != nil {
			return nil, err
		}
		for _, r := range rows {
			p := add(migID(r["id"]), migS(r["firstName"]), migS(r["lastName"]), migS(r["nationalCodeEnc"]),
				migS(r["photoFileName"]), migS(r["photoKey"]))
			if migS(r["studentCode"]) != "" {
				p.Codes = append(p.Codes, migS(r["studentCode"]))
			}
		}
	}
	out := make([]MigPhotoPerson, 0, len(order))
	for _, id := range order {
		out = append(out, *byID[id])
	}
	return out, nil
}

// MigImportPhotoArchive validates the ZIP (entry/size/traversal guards),
// plans matches, and on commit stores objects + updates users.photo*.
func (s *Service) MigImportPhotoArchive(ctx context.Context, store MigPhotoStore, data []byte, fileName, scope string, commit bool, uni *int64) (*MigPhotoReport, error) {
	mode := "DRY"
	if commit {
		mode = "COMMIT"
	}
	rep := &MigPhotoReport{FileName: fileName, Mode: mode, Orphans: []map[string]string{},
		Skipped: []map[string]string{}, MissingSample: []map[string]any{}, Errors: []string{}, Sample: []map[string]any{}}
	zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		rep.Errors = append(rep.Errors, "فایل ZIP خوانده نشد — مطمئن شوید آرشیو سالم است (ZIP، نه RAR/7z).")
		return rep, nil
	}
	if len(zr.File) > 20000 {
		return nil, errors.New("تعداد ورودی‌های آرشیو بیش از حد مجاز است.")
	}
	files := map[string]*zip.File{}
	var entries []MigPhotoEntry
	var totalUncompressed uint64
	for _, f := range zr.File {
		// Traversal / absolute paths never reach the object store or disk.
		clean := path.Clean("/" + strings.ReplaceAll(f.Name, "\\", "/"))
		name := strings.TrimPrefix(clean, "/")
		totalUncompressed += f.UncompressedSize64
		if totalUncompressed > 1<<30 {
			return nil, errors.New("حجم بازشدهٔ آرشیو بیش از حد مجاز است.")
		}
		files[name] = f
		entries = append(entries, MigPhotoEntry{Path: name, Size: int64(f.UncompressedSize64)})
	}
	rep.TotalEntries = len(entries)
	people, err := s.migPhotoPeople(ctx, scope, uni)
	if err != nil {
		return nil, err
	}
	if len(people) == 0 {
		rep.Errors = append(rep.Errors, "هنوز هیچ شخصی در سامانه نیست — اول فایل استادان/دانشجویان را وارد کنید، بعد عکس‌ها را.")
		return rep, nil
	}
	plan := MigPlanPhotoImport(entries, people)
	byID := map[int64]MigPhotoPerson{}
	for _, p := range people {
		byID[p.UserID] = p
	}
	rep.Matched = len(plan.Matches)
	for _, m := range plan.Matches {
		if m.Replaces {
			rep.Replaced++
		}
	}
	rep.Orphans = capMaps(plan.Orphans, 50)
	rep.Skipped = capMaps(plan.Skipped, 50)
	rep.MissingCount = len(plan.Missing)
	for i, p := range plan.Missing {
		if i >= 20 {
			break
		}
		var expected any
		if p.PhotoFileName != "" {
			expected = p.PhotoFileName
		}
		rep.MissingSample = append(rep.MissingSample, map[string]any{"fullName": p.FullName, "expected": expected})
	}
	byLabel := map[string]string{"photoFileName": "نام فایل اعلام‌شده در اکسل", "nationalCode": "کد ملی", "code": "کد شخص"}
	for i, m := range plan.Matches {
		if i >= 20 {
			break
		}
		rep.Sample = append(rep.Sample, map[string]any{"path": m.Path, "person": byID[m.UserID].FullName,
			"by": byLabel[m.By], "replaces": m.Replaces})
	}
	if !commit {
		return rep, nil
	}
	if store == nil {
		rep.Errors = append(rep.Errors, "انبار فایل (MinIO/S3) پیکربندی نشده است؛ عکس‌ها ذخیره نشدند.")
		return rep, nil
	}
	for _, m := range plan.Matches {
		f := files[m.Path]
		if f == nil {
			continue
		}
		rc, err := f.Open()
		if err != nil {
			rep.Errors = append(rep.Errors, "خواندن «"+m.Path+"» ناموفق بود.")
			continue
		}
		data, err := io.ReadAll(io.LimitReader(rc, MigMaxPhotoBytes+1))
		_ = rc.Close()
		if err != nil || int64(len(data)) > MigMaxPhotoBytes {
			rep.Errors = append(rep.Errors, "خواندن «"+m.Path+"» ناموفق بود.")
			continue
		}
		// Magic-byte check: extension alone is not trusted.
		if !migImageMagicOK(migPhotoExtOf(m.Path), data) {
			rep.Errors = append(rep.Errors, "محتوای «"+m.Path+"» با پسوندش نمی‌خواند — ذخیره نشد.")
			continue
		}
		ext := migPhotoExtOf(m.Path)
		mime := MigPhotoExt[ext]
		randBuf := make([]byte, 6)
		_, _ = rand.Read(randBuf)
		key := fmt.Sprintf("photos/%d/%d-%x.%s", m.UserID, time.Now().UnixMilli(), randBuf, ext)
		if err := store.Put(ctx, key, mime, data); err != nil {
			rep.Errors = append(rep.Errors, "ذخیرهٔ «"+m.Path+"» در انبار فایل ناموفق بود؛ اتصال MinIO/S3 را بررسی کنید.")
			break
		}
		base := m.Path
		if i := strings.LastIndex(m.Path, "/"); i >= 0 {
			base = m.Path[i+1:]
		}
		if len(base) > 255 {
			base = base[:255]
		}
		if _, err := s.DB.Pool.Exec(ctx,
			`update users set "photoKey" = $2, "photoMime" = $3, "photoUpdatedAt" = now(), "photoFileName" = $4 where id = $1`,
			m.UserID, key, mime, base); err != nil {
			rep.Errors = append(rep.Errors, "ثبت عکس «"+m.Path+"» در دیتابیس ناموفق بود.")
			continue
		}
		rep.Stored++
	}
	return rep, nil
}

func capMaps(in []map[string]string, n int) []map[string]string {
	if in == nil {
		return []map[string]string{}
	}
	if len(in) > n {
		return in[:n]
	}
	return in
}

func migImageMagicOK(ext string, data []byte) bool {
	if len(data) < 4 {
		return false
	}
	switch ext {
	case "jpg", "jpeg":
		return data[0] == 0xFF && data[1] == 0xD8
	case "png":
		return bytes.HasPrefix(data, []byte{0x89, 'P', 'N', 'G'})
	case "gif":
		return bytes.HasPrefix(data, []byte("GIF8"))
	case "webp":
		return len(data) >= 12 && bytes.HasPrefix(data, []byte("RIFF")) && string(data[8:12]) == "WEBP"
	case "bmp":
		return bytes.HasPrefix(data, []byte("BM"))
	}
	return false
}

// ── Minimal multi-sheet XLSX writer (inline strings) ────────────────────────

type migSheet struct {
	Name string
	Rows [][]string
}

func migColLetters(n int) string {
	s := ""
	n++
	for n > 0 {
		n--
		s = string(rune('A'+n%26)) + s
		n /= 26
	}
	return s
}

func migWriteXLSX(sheets []migSheet) ([]byte, error) {
	if len(sheets) == 0 {
		sheets = []migSheet{{Name: "Sheet1"}}
	}
	esc := func(s string) string {
		r := strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;", `"`, "&quot;")
		return r.Replace(s)
	}
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	write := func(name, body string) error {
		w, err := zw.Create(name)
		if err != nil {
			return err
		}
		_, err = w.Write([]byte(body))
		return err
	}
	var contentTypes, workbook, rels strings.Builder
	contentTypes.WriteString(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` + "\n" +
		`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
		`<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
		`<Default Extension="xml" ContentType="application/xml"/>` +
		`<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>`)
	workbook.WriteString(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` + "\n" +
		`<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ` +
		`xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>`)
	rels.WriteString(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` + "\n" +
		`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`)
	for i, sh := range sheets {
		name := sh.Name
		if name == "" {
			name = fmt.Sprintf("Sheet%d", i+1)
		}
		if len([]rune(name)) > 31 {
			name = string([]rune(name)[:31])
		}
		fmt.Fprintf(&contentTypes, `<Override PartName="/xl/worksheets/sheet%d.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`, i+1)
		fmt.Fprintf(&workbook, `<sheet name="%s" sheetId="%d" r:id="rId%d"/>`, esc(name), i+1, i+1)
		fmt.Fprintf(&rels, `<Relationship Id="rId%d" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet%d.xml"/>`, i+1, i+1)
	}
	contentTypes.WriteString(`</Types>`)
	workbook.WriteString(`</sheets></workbook>`)
	rels.WriteString(`</Relationships>`)
	if err := write("[Content_Types].xml", contentTypes.String()); err != nil {
		return nil, err
	}
	if err := write("_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`+"\n"+
		`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`+
		`<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`); err != nil {
		return nil, err
	}
	if err := write("xl/workbook.xml", workbook.String()); err != nil {
		return nil, err
	}
	if err := write("xl/_rels/workbook.xml.rels", rels.String()); err != nil {
		return nil, err
	}
	for i, sh := range sheets {
		var sb strings.Builder
		sb.WriteString(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` + "\n" +
			`<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>`)
		for ri, row := range sh.Rows {
			fmt.Fprintf(&sb, `<row r="%d">`, ri+1)
			for ci, cell := range row {
				// Formula-injection guard for exported legacy data.
				if strings.HasPrefix(cell, "=") || strings.HasPrefix(cell, "+") ||
					strings.HasPrefix(cell, "-") || strings.HasPrefix(cell, "@") {
					cell = "'" + cell
				}
				fmt.Fprintf(&sb, `<c r="%s%d" t="inlineStr"><is><t xml:space="preserve">%s</t></is></c>`,
					migColLetters(ci), ri+1, esc(cell))
			}
			sb.WriteString(`</row>`)
		}
		sb.WriteString(`</sheetData></worksheet>`)
		if err := write(fmt.Sprintf("xl/worksheets/sheet%d.xml", i+1), sb.String()); err != nil {
			return nil, err
		}
	}
	if err := zw.Close(); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}
