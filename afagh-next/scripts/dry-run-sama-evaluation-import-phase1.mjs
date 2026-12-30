#!/usr/bin/env node
/**
 * Dry-run فاز ۱ انتقال ارزشیابی سما (UEMS evl*) به افق‌نکست.
 * فقط گزارش می‌دهد (بدون درج): ساختار + تجمیعی‌ها + قابل‌resolve/unresolved.
 *
 * Usage:
 *   node scripts/dry-run-sama-evaluation-import-phase1.mjs --dir /tmp/sama-eval --db postgres://...
 */
import { createReadStream } from 'node:fs';
import fs from 'node:fs';
import readline from 'node:readline';
import pg from 'pg';

const { Pool } = pg;
const raw = process.argv.slice(2);
const args = {};
for (let i = 0; i < raw.length; i++) {
  if (raw[i].startsWith('--')) {
    const k = raw[i].slice(2);
    args[k] = (raw[i + 1] && !raw[i + 1].startsWith('--')) ? raw[++i] : 'true';
  }
}
const DIR = args.dir || '/tmp/sama-eval';
const UNIVERSITY_ID = Number(args.uni || 1);
const dbUrl = args.db || process.env.DATABASE_URL || 'postgres://afagh:afagh@localhost:5432/afagh_db';
const pool = new Pool({ connectionString: dbUrl });

function normCode(v) { return String(v ?? '').trim(); }
function normGroup(v) {
  const s = String(v ?? '').trim();
  if (s === '') return '';
  const n = Number(s);
  if (Number.isFinite(n)) return String(Math.trunc(n)); // 1.0 -> 1
  return s;
}

async function readJsonl(name) {
  const file = `${DIR}/${name}.jsonl`;
  if (!fs.existsSync(file)) return { rows: [], missing: true };
  const rows = [];
  const rl = readline.createInterface({ input: createReadStream(file), crlfDelay: Infinity });
  for await (const line of rl) {
    const t = line.trim();
    if (!t) continue;
    try { rows.push(JSON.parse(t)); } catch { /* skip bad line */ }
  }
  return { rows, missing: false };
}

async function loadMaps() {
  const client = await pool.connect();
  try {
    const terms = await client.query(
      `SELECT id, "termCode" FROM academic_terms WHERE "universityId" = $1`, [UNIVERSITY_ID]
    );
    const termByCode = new Map(terms.rows.map(r => [normCode(r.termCode), r.id]));

    const staff = await client.query(
      `SELECT id, "staffCode", "personnelNo" FROM staff WHERE "universityId" = $1`, [UNIVERSITY_ID]
    );
    const staffByCode = new Map();
    const staffByPersonnel = new Map();
    for (const r of staff.rows) {
      if (r.staffCode) staffByCode.set(normCode(r.staffCode), r.id);
      if (r.personnelNo) staffByPersonnel.set(normCode(r.personnelNo), r.id);
    }

    const courses = await client.query(
      `SELECT id, code FROM courses WHERE "universityId" = $1`, [UNIVERSITY_ID]
    );
    const courseByCode = new Map(courses.rows.map(r => [normCode(r.code), r.id]));

    const offerings = await client.query(
      `SELECT o.id, o."termId", o."courseId", o."groupNumber", o."professorId", t."termCode", c.code AS "courseCode"
       FROM course_offerings o
       JOIN academic_terms t ON t.id=o."termId"
       JOIN courses c ON c.id=o."courseId"
       WHERE t."universityId" = $1`, [UNIVERSITY_ID]
    );
    const offeringByKey = new Map(); // termCode|courseCode|group -> [offeringIds]
    const offeringByKeyProf = new Map(); // termCode|courseCode|group|profId -> [offeringIds]
    for (const r of offerings.rows) {
      const key = `${normCode(r.termCode)}|${normCode(r.courseCode)}|${normGroup(r.groupNumber)}`;
      if (!offeringByKey.has(key)) offeringByKey.set(key, []);
      offeringByKey.get(key).push(r.id);
      const kp = `${key}|${r.professorId ?? ''}`;
      if (!offeringByKeyProf.has(kp)) offeringByKeyProf.set(kp, []);
      offeringByKeyProf.get(kp).push(r.id);
    }

    const students = await client.query(
      `SELECT id, "studentCode" FROM students WHERE "universityId" = $1`, [UNIVERSITY_ID]
    );
    const studentByNumber = new Map(students.rows.map(r => [normCode(r.studentCode), r.id]));

    // existing imported rows (if any)
    const exPeriods = await client.query(`SELECT "sourceProjectId" FROM evaluation_periods WHERE "sourceSystem"='sama' AND "sourceProjectId" IS NOT NULL`);
    const exForms = await client.query(`SELECT "sourceFormId" FROM evaluation_forms WHERE "sourceSystem"='sama' AND "sourceFormId" IS NOT NULL`);
    const exGroups = await client.query(`SELECT "sourceGroupId" FROM evaluation_question_groups WHERE "sourceSystem"='sama' AND "sourceGroupId" IS NOT NULL`);
    const exQuestions = await client.query(`SELECT "sourceQuestionId" FROM evaluation_questions WHERE "sourceSystem"='sama' AND "sourceQuestionId" IS NOT NULL`);
    const exOptions = await client.query(`SELECT "sourceOptionId" FROM question_options WHERE "sourceSystem"='sama' AND "sourceOptionId" IS NOT NULL`);

    return {
      termByCode, staffByCode, staffByPersonnel, courseByCode, offeringByKey, offeringByKeyProf, studentByNumber,
      ex: {
        periods: new Set(exPeriods.rows.map(r => normCode(r.sourceProjectId))),
        forms: new Set(exForms.rows.map(r => normCode(r.sourceFormId))),
        groups: new Set(exGroups.rows.map(r => normCode(r.sourceGroupId))),
        questions: new Set(exQuestions.rows.map(r => normCode(r.sourceQuestionId))),
        options: new Set(exOptions.rows.map(r => normCode(r.sourceOptionId))),
      },
      counts: { terms: terms.rowCount, staff: staff.rowCount, courses: courses.rowCount, offerings: offerings.rowCount, students: students.rowCount }
    };
  } finally {
    client.release();
  }
}

function addSample(arr, v, limit = 10) { if (arr.length < limit && !arr.includes(v)) arr.push(v); }

function resolveProfessor(profCode, maps) {
  const c = normCode(profCode);
  if (!c) return null;
  return maps.staffByCode.get(c) || maps.staffByPersonnel.get(c) || null;
}

async function main() {
  const maps = await loadMaps();
  console.log('== Afagh reference counts (uni=' + UNIVERSITY_ID + ') ==');
  console.log(maps.counts);
  console.log('== existing imported (source=sama) ==');
  console.log({ periods: maps.ex.periods.size, forms: maps.ex.forms.size, groups: maps.ex.groups.size, questions: maps.ex.questions.size, options: maps.ex.options.size });

  const projects = await readJsonl('evl_projects');
  const forms = await readJsonl('evl_forms');
  const groups = await readJsonl('evl_question_groups');
  const formGroups = await readJsonl('evl_form_question_groups');
  const questions = await readJsonl('evl_questions');
  const options = await readJsonl('evl_answer_options');
  const studentsMap = await readJsonl('evl_students'); // UEMS MAININFO/Students map (StudentID->StudentNumber)
  const professorsMap = await readJsonl('evl_professors'); // UEMS professor map (ProfessorCode->...)

  const uemsStudentById = new Map();
  for (const r of studentsMap.rows) {
    const id = normCode(r.StudentID ?? r.StudentId ?? r.studentId ?? r.ID);
    const no = normCode(r.StudentNumber ?? r.STNO ?? r.stno);
    if (id && no) uemsStudentById.set(id, no);
  }
  const uemsProfByCode = new Map();
  for (const r of professorsMap.rows) {
    const code = normCode(r.ProfessorCode ?? r.professorCode ?? r.Code);
    if (code) uemsProfByCode.set(code, r);
  }

  console.log('\n== Structure files ==');
  console.log({
    projects: projects.rows.length, forms: forms.rows.length, question_groups: groups.rows.length,
    form_question_groups: formGroups.rows.length, questions: questions.rows.length, options: options.rows.length,
    uems_students_map: studentsMap.rows.length, uems_professors_map: professorsMap.rows.length,
    missingFiles: [projects,forms,groups,formGroups,questions,options].filter(x=>x.missing).length
  });

  // structure resolvability (mostly "new" vs "already imported")
  const formIds = new Set(forms.rows.map(r => normCode(r.evlFormId)));
  const groupIds = new Set(groups.rows.map(r => normCode(r.evlQuestionGroupId)));
  const questionIds = new Set(questions.rows.map(r => normCode(r.evlQuestionId)));
  const answerIdsFromOptions = new Set(options.rows.map(r => normCode(r.evlAnswerId)));

  let qGroupMissing = 0, qGroupOk = 0;
  for (const q of questions.rows) {
    const gid = normCode(q.evlQuestionGroupId);
    if (gid && !groupIds.has(gid)) qGroupMissing++; else qGroupOk++;
  }
  let fgFormMissing = 0, fgGroupMissing = 0;
  for (const fg of formGroups.rows) {
    if (!formIds.has(normCode(fg.evlFormId))) fgFormMissing++;
    if (!groupIds.has(normCode(fg.evlQuestionGroupId))) fgGroupMissing++;
  }
  let optQuestionMissing = 0;
  // options belong to evlAnswer; questions reference evlAnswerId. We'll check answer coverage.
  const answerIdsUsedByQuestions = new Set(questions.rows.map(r => normCode(r.evlAnswerId)).filter(Boolean));
  const answerIdsCovered = new Set(options.rows.map(r => normCode(r.evlAnswerId)));
  for (const aid of answerIdsUsedByQuestions) if (!answerIdsCovered.has(aid)) optQuestionMissing++;

  console.log('\n== Structure integrity ==');
  console.log({
    questions: questions.rows.length,
    questions_with_missing_group: qGroupMissing,
    form_question_groups_missing_form: fgFormMissing,
    form_question_groups_missing_group: fgGroupMissing,
    question_answerIds_missing_option_set: optQuestionMissing,
    distinct_answer_sets: answerIdsFromOptions.size,
  });

  // Aggregates
  const aggFiles = [
    ['evl_avg_term_professor', 'TERM_PROFESSOR'],
    ['evl_avg_term_prof_lesson_group', 'OFFERING_PROFESSOR'],
    ['evl_avg_lesson_group_question', 'OFFERING_QUESTION'],
    ['evl_avg_student_lesson_group', 'STUDENT_OFFERING'],
  ];

  for (const [name, scope] of aggFiles) {
    const data = await readJsonl(name);
    if (data.missing) { console.log(`\n== ${name} == MISSING FILE`); continue; }
    let termOk=0, termMissing=0, profOk=0, profMissing=0, courseOk=0, courseMissing=0, offeringOk=0, offeringMissing=0, offeringAmb=0;
    let studentOk=0, studentMissing=0, studentUnmappedToAfagh=0;
    let formOk=0, formMissing=0, questionOk=0, questionMissing=0;
    const samples = { termMissing:[], profMissing:[], courseMissing:[], offeringMissing:[], offeringAmb:[], studentMissing:[], formMissing:[], questionMissing:[] };

    // dedupe offering misses by key for speed in reporting
    const missOfferingKeys = new Set();
    const missCourseKeys = new Set();
    const missProfKeys = new Set();
    const missTermKeys = new Set();

    for (const r of data.rows) {
      const termCode = normCode(r.TermCode ?? r.termCode);
      const profCode = normCode(r.ProfessorCode ?? r.Professorcode ?? r.professorCode);
      const lessonCode = normCode(r.LessonCode ?? r.lessonCode);
      const group = normGroup(r.LessonGroup ?? r.lessonGroup);
      const formId = normCode(r.evlFormId ?? r.EvlFormId);
      const qid = normCode(r.QuestionID ?? r.QuestionId ?? r.questionId);

      const termId = maps.termByCode.get(termCode);
      if (termCode && termId) termOk++; else { termMissing++; missTermKeys.add(termCode); addSample(samples.termMissing, termCode); }

      if (profCode) {
        const pid = resolveProfessor(profCode, maps);
        if (pid) profOk++; else { profMissing++; missProfKeys.add(profCode); addSample(samples.profMissing, profCode); }
      }

      if (lessonCode) {
        const cid = maps.courseByCode.get(lessonCode);
        if (cid) courseOk++; else { courseMissing++; missCourseKeys.add(lessonCode); addSample(samples.courseMissing, lessonCode); }
        const key = `${termCode}|${lessonCode}|${group}`;
        const offs = maps.offeringByKey.get(key);
        if (offs && offs.length === 1) offeringOk++;
        else if (offs && offs.length > 1) { offeringAmb++; addSample(samples.offeringAmb, `${key} (${offs.length})`); }
        else { offeringMissing++; missOfferingKeys.add(key); addSample(samples.offeringMissing, key); }
      }

      if (formId) {
        if (formIds.has(formId) || maps.ex.forms.has(formId)) formOk++; else { formMissing++; addSample(samples.formMissing, formId); }
      }
      if (qid) {
        if (questionIds.has(qid) || maps.ex.questions.has(qid)) questionOk++; else { questionMissing++; addSample(samples.questionMissing, qid); }
      }

      if (name === 'evl_avg_student_lesson_group') {
        const sid = normCode(r.StudentID ?? r.StudentId);
        const stno = uemsStudentById.get(sid);
        if (!sid || !stno) { studentMissing++; addSample(samples.studentMissing, sid); }
        else {
          const afaghStudent = maps.studentByNumber.get(normCode(stno));
          if (afaghStudent) studentOk++; else { studentUnmappedToAfagh++; addSample(samples.studentMissing, `uems:${sid}->stno:${stno}`); }
        }
      }
    }

    const out = {
      scope,
      rows: data.rows.length,
      term: { ok: termOk, missing: termMissing, distinctMissing: missTermKeys.size },
      professor: { ok: profOk, missing: profMissing, distinctMissing: missProfKeys.size },
      course: { ok: courseOk, missing: courseMissing, distinctMissing: missCourseKeys.size },
      offering: { ok: offeringOk, missing: offeringMissing, ambiguous: offeringAmb, distinctMissing: missOfferingKeys.size },
      formRef: { ok: formOk, missing: formMissing },
      questionRef: { ok: questionOk, missing: questionMissing },
    };
    if (name === 'evl_avg_student_lesson_group') {
      out.student = { ok: studentOk, missingStudentIdOrNo: studentMissing, stnoNotInAfagh: studentUnmappedToAfagh };
    }
    console.log(`\n== ${name} ==`);
    console.log(out);
    console.log('samples:', samples);
  }

  await pool.end();
}

main().catch((e) => { console.error(e); process.exit(1); });
