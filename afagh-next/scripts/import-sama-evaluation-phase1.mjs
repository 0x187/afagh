#!/usr/bin/env node
/**
 * فاز ۱ ایمپورت ارزشیابی سما (UEMS evl*) به افق‌نکست.
 * - ساختار: project/form/question-group/question/option
 * - تجمیعی: EvlAvg* -> evaluation_aggregates
 *
 * پیش‌فرض dry-run است. برای درج واقعی: --apply
 *
 * Usage:
 *   node scripts/import-sama-evaluation-phase1.mjs --dir /tmp/sama-eval --uni 1
 *   node scripts/import-sama-evaluation-phase1.mjs --dir /tmp/sama-eval --uni 1 --apply
 */
import { createReadStream, existsSync, mkdirSync, writeFileSync } from 'node:fs';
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
const APPLY = args.apply === 'true';
const REPORT_DIR = args.reportDir || `${DIR}/report`;
const dbUrl = args.db || process.env.DATABASE_URL || 'postgres://afagh:afagh@localhost:5432/afagh_db';
const pool = new Pool({ connectionString: dbUrl });

function normCode(v) { return String(v ?? '').trim(); }
function normGroup(v) {
  const s = String(v ?? '').trim();
  if (s === '') return '';
  const n = Number(s);
  if (Number.isFinite(n)) return String(Math.trunc(n));
  return s;
}
function toInt(v) { const n = Number(v); return Number.isFinite(n) ? Math.trunc(n) : null; }
function toNum(v) { if (v === null || v === undefined || v === '') return null; const n = Number(v); return Number.isFinite(n) ? n : null; }
function toDate(v) {
  if (!v) return null;
  const d = new Date(v);
  return Number.isFinite(d.getTime()) ? d : null;
}

async function readJsonl(name) {
  const file = `${DIR}/${name}.jsonl`;
  if (!fs.existsSync(file)) return [];
  const rows = [];
  const rl = readline.createInterface({ input: createReadStream(file), crlfDelay: Infinity });
  for await (const line of rl) {
    const t = line.trim();
    if (!t) continue;
    try { rows.push(JSON.parse(t)); } catch { /* skip */ }
  }
  return rows;
}

async function loadMaps(client) {
  const terms = await client.query(`SELECT id, "termCode" FROM academic_terms WHERE "universityId" = $1`, [UNIVERSITY_ID]);
  const termByCode = new Map(terms.rows.map(r => [normCode(r.termCode), r.id]));

  const staff = await client.query(`SELECT id, "staffCode", "personnelNo" FROM staff WHERE "universityId" = $1`, [UNIVERSITY_ID]);
  const staffByCode = new Map();
  const staffByPersonnel = new Map();
  for (const r of staff.rows) {
    if (r.staffCode) staffByCode.set(normCode(r.staffCode), r.id);
    if (r.personnelNo) staffByPersonnel.set(normCode(r.personnelNo), r.id);
  }

  const courses = await client.query(`SELECT id, code FROM courses WHERE "universityId" = $1`, [UNIVERSITY_ID]);
  const courseByCode = new Map(courses.rows.map(r => [normCode(r.code), r.id]));

  const offerings = await client.query(`
    SELECT o.id, o."termId", o."courseId", o."groupNumber", o."professorId", t."termCode", c.code AS "courseCode"
    FROM course_offerings o
    JOIN academic_terms t ON t.id=o."termId"
    JOIN courses c ON c.id=o."courseId"
    WHERE t."universityId" = $1`, [UNIVERSITY_ID]);
  const offeringByKey = new Map();
  for (const r of offerings.rows) {
    const key = `${normCode(r.termCode)}|${normCode(r.courseCode)}|${normGroup(r.groupNumber)}`;
    if (!offeringByKey.has(key)) offeringByKey.set(key, []);
    offeringByKey.get(key).push(r.id);
  }

  const students = await client.query(`SELECT id, "studentCode" FROM students WHERE "universityId" = $1`, [UNIVERSITY_ID]);
  const studentByNumber = new Map(students.rows.map(r => [normCode(r.studentCode), r.id]));

  return { termByCode, staffByCode, staffByPersonnel, courseByCode, offeringByKey, studentByNumber };
}

function resolveProfessor(profCode, maps) {
  const c = normCode(profCode);
  if (!c) return null;
  return maps.staffByCode.get(c) || maps.staffByPersonnel.get(c) || null;
}
function resolveOffering(termCode, lessonCode, group, maps) {
  const key = `${normCode(termCode)}|${normCode(lessonCode)}|${normGroup(group)}`;
  const offs = maps.offeringByKey.get(key);
  if (offs && offs.length === 1) return { offeringId: offs[0], key, status: 'ok' };
  if (offs && offs.length > 1) return { offeringId: null, key, status: 'ambiguous' };
  return { offeringId: null, key, status: 'missing' };
}

async function ensureStructure(client, maps, report) {
  const projects = await readJsonl('evl_projects');
  const forms = await readJsonl('evl_forms');
  const groups = await readJsonl('evl_question_groups');
  const formGroups = await readJsonl('evl_form_question_groups');
  const questions = await readJsonl('evl_questions');
  const options = await readJsonl('evl_answer_options');

  // form -> groups map from evlFormQuestionGroup
  const groupsByForm = new Map();
  for (const fg of formGroups) {
    const fid = normCode(fg.evlFormId);
    const gid = normCode(fg.evlQuestionGroupId);
    if (!groupsByForm.has(gid)) groupsByForm.set(gid, fid); // first form link
  }

  const periodIdBySource = new Map();
  const formIdBySource = new Map();
  const groupIdBySource = new Map();
  const questionIdBySource = new Map();
  const optionIdBySource = new Map();

  // load existing
  const exP = await client.query(`SELECT id, "sourceProjectId" FROM evaluation_periods WHERE "sourceSystem"='sama' AND "sourceProjectId" IS NOT NULL`);
  for (const r of exP.rows) periodIdBySource.set(normCode(r.sourceProjectId), r.id);
  const exF = await client.query(`SELECT id, "sourceFormId" FROM evaluation_forms WHERE "sourceSystem"='sama' AND "sourceFormId" IS NOT NULL`);
  for (const r of exF.rows) formIdBySource.set(normCode(r.sourceFormId), r.id);
  const exG = await client.query(`SELECT id, "sourceGroupId" FROM evaluation_question_groups WHERE "sourceSystem"='sama' AND "sourceGroupId" IS NOT NULL`);
  for (const r of exG.rows) groupIdBySource.set(normCode(r.sourceGroupId), r.id);
  const exQ = await client.query(`SELECT id, "sourceQuestionId" FROM evaluation_questions WHERE "sourceSystem"='sama' AND "sourceQuestionId" IS NOT NULL`);
  for (const r of exQ.rows) questionIdBySource.set(normCode(r.sourceQuestionId), r.id);
  const exO = await client.query(`SELECT id, "sourceOptionId" FROM question_options WHERE "sourceSystem"='sama' AND "sourceOptionId" IS NOT NULL`);
  for (const r of exO.rows) optionIdBySource.set(normCode(r.sourceOptionId), r.id);

  let ins = { periods:0, forms:0, groups:0, questions:0, options:0, skip:0 };

  for (const p of projects) {
    const src = normCode(p.evlProjectId);
    if (periodIdBySource.has(src)) { ins.skip++; continue; }
    // try to infer termId: not present in project row; leave null (can be linked later)
    if (APPLY) {
      const r = await client.query(
        `INSERT INTO evaluation_periods (title, "startDate", "endDate", "isActive", "universityId", description, "sourceSystem", "sourceProjectId")
         VALUES ($1,$2,$3,$4,$5,$6,'sama',$7) RETURNING id`,
        [normCode(p.Title) || `پروژه ${src}`, toDate(p.StartDate) || new Date(0), toDate(p.EndDate) || new Date(0), 0, UNIVERSITY_ID, p.Description || null, src]
      );
      periodIdBySource.set(src, r.rows[0].id);
    }
    ins.periods++;
  }

  for (const f of forms) {
    const src = normCode(f.evlFormId);
    if (formIdBySource.has(src)) { ins.skip++; continue; }
    if (APPLY) {
      const r = await client.query(
        `INSERT INTO evaluation_forms (title, "targetType", "universityId", "sourceSystem", "sourceFormId", "isActive", "isUniversityForm")
         VALUES ($1,'PROFESSOR',$2,'sama',$3,$4,$5) RETURNING id`,
        [normCode(f.Title) || `فرم ${src}`, UNIVERSITY_ID, src, f.IsActive ? 1 : 0, f.IsUniversityForm ? 1 : 0]
      );
      formIdBySource.set(src, r.rows[0].id);
    }
    ins.forms++;
  }

  for (const g of groups) {
    const src = normCode(g.evlQuestionGroupId);
    if (groupIdBySource.has(src)) { ins.skip++; continue; }
    const formSrc = groupsByForm.get(src) || null;
    const formId = (formSrc && formIdBySource.has(formSrc)) ? formIdBySource.get(formSrc) : null;
    if (APPLY) {
      const r = await client.query(
        `INSERT INTO evaluation_question_groups ("formId", title, coefficient, "sortOrder", "isActive", "universityId", "sourceSystem", "sourceGroupId")
         VALUES ($1,$2,$3,$4,1,$5,'sama',$6) RETURNING id`,
        [formId, normCode(g.Title) || `گروه ${src}`, toNum(g.Coefficient), toInt(g.SortOrder), UNIVERSITY_ID, src]
      );
      groupIdBySource.set(src, r.rows[0].id);
    }
    ins.groups++;
  }

  for (const q of questions) {
    const src = normCode(q.evlQuestionId);
    if (questionIdBySource.has(src)) { ins.skip++; continue; }
    const groupSrc = normCode(q.evlQuestionGroupId);
    const groupId = groupIdBySource.has(groupSrc) ? groupIdBySource.get(groupSrc) : null;
    // get formId from group
    let formId = null;
    if (groupId && APPLY) {
      const fr = await client.query(`SELECT "formId" FROM evaluation_question_groups WHERE id=$1`, [groupId]);
      formId = fr.rows[0]?.formId ?? null;
    } else if (groupSrc) {
      const fsrc = groupsByForm.get(groupSrc);
      formId = fsrc ? (formIdBySource.get(fsrc) || null) : null;
    }
    if (APPLY) {
      const r = await client.query(
        `INSERT INTO evaluation_questions ("formId", "questionGroupId", "questionText", "questionType", weight, coefficient, "orderIndex", "axisLabel", "isActive", "professorEffect", "sourceSystem", "sourceQuestionId")
         VALUES ($1,$2,$3,'LIKERT',$4,$5,$6,$7,$8,$9,'sama',$10) RETURNING id`,
        [formId, groupId, normCode(q.Description) || `سؤال ${src}`, toNum(q.Coefficient) ?? 1, toNum(q.Coefficient), toInt(q.ItemNo), null, q.IsActive ? 1 : 0, toInt(q.evlProfessorEffect), src]
      );
      questionIdBySource.set(src, r.rows[0].id);
    }
    ins.questions++;
  }

  // group questions by evlAnswerId for option linking context (not needed for insert)
  for (const o of options) {
    const src = normCode(o.evlAnswerOptionId);
    if (optionIdBySource.has(src)) { ins.skip++; continue; }
    // option belongs to an answer set; in our model options attach to question. We need to attach to questions that use this answerId.
    // Strategy: insert option per question that references this evlAnswerId.
    // We'll handle this below.
    ins.options++;
  }

  // options need per-question rows: build answerId -> questionIds
  const questionsByAnswer = new Map();
  for (const q of questions) {
    const aid = normCode(q.evlAnswerId);
    const qsrc = normCode(q.evlQuestionId);
    if (!aid || !qsrc) continue;
    if (!questionsByAnswer.has(aid)) questionsByAnswer.set(aid, []);
    questionsByAnswer.get(aid).push(qsrc);
  }

  let optionRowsInserted = 0;
  for (const o of options) {
    const optSrc = normCode(o.evlAnswerOptionId);
    const aid = normCode(o.evlAnswerId);
    const qsrcs = questionsByAnswer.get(aid) || [];
    for (const qsrc of qsrcs) {
      const qid = questionIdBySource.has(qsrc) ? questionIdBySource.get(qsrc) : null;
      if (!qid) continue;
      // idempotent: check if this sourceOptionId already exists for this question
      if (APPLY) {
        const exists = await client.query(`SELECT id FROM question_options WHERE "sourceSystem"='sama' AND "sourceOptionId"=$1 AND "questionId"=$2 LIMIT 1`, [optSrc, qid]);
        if (exists.rowCount > 0) { optionIdBySource.set(`${optSrc}:${qsrc}`, exists.rows[0].id); continue; }
        const r = await client.query(
          `INSERT INTO question_options ("questionId", "optionLabel", "scoreValue", "sortOrder", weight, "isActive", "sourceSystem", "sourceOptionId")
           VALUES ($1,$2,$3,$4,$5,$6,'sama',$7) RETURNING id`,
          [qid, normCode(o.Title) || optSrc, toNum(o.Score ?? o.Weight), toInt(o.SortOrder), toNum(o.Weight), o.IsActive ? 1 : 0, optSrc]
        );
        optionIdBySource.set(`${optSrc}:${qsrc}`, r.rows[0].id);
        optionRowsInserted++;
      } else {
        optionRowsInserted++;
      }
    }
  }

  report.structure = { ...ins, optionRowsInserted, projects: projects.length, forms: forms.length, question_groups: groups.length, questions: questions.length, answer_options: options.length };
  return { periodIdBySource, formIdBySource, groupIdBySource, questionIdBySource };
}

async function importAggregates(client, maps, refs, report) {
  const students = await readJsonl('evl_students');
  const uemsStudentById = new Map();
  for (const r of students) {
    const id = normCode(r.StudentID ?? r.StudentId ?? r.studentId ?? r.ID);
    const no = normCode(r.StudentNumber ?? r.STNO ?? r.stno);
    if (id && no) uemsStudentById.set(id, no);
  }

  const aggFiles = [
    ['evl_avg_term_professor', 'TERM_PROFESSOR'],
    ['evl_avg_term_prof_lesson_group', 'OFFERING_PROFESSOR'],
    ['evl_avg_lesson_group_question', 'OFFERING_QUESTION'],
    ['evl_avg_student_lesson_group', 'STUDENT_OFFERING'],
  ];

  mkdirSync(REPORT_DIR, { recursive: true });
  const unresolved = [];

  for (const [name, scope] of aggFiles) {
    const rows = await readJsonl(name);
    let ok=0, inserted=0, skippedExisting=0, unresolvedCount=0, profMissing=0, offeringMissing=0, studentMissing=0;
    for (const r of rows) {
      const termCode = normCode(r.TermCode ?? r.termCode);
      const profCode = normCode(r.ProfessorCode ?? r.Professorcode ?? r.professorCode);
      const lessonCode = normCode(r.LessonCode ?? r.lessonCode);
      const group = normGroup(r.LessonGroup ?? r.lessonGroup);
      const formIdSrc = normCode(r.evlFormId ?? r.EvlFormId);
      const qSrc = normCode(r.QuestionID ?? r.QuestionId ?? r.questionId);
      const studentUemsId = normCode(r.StudentID ?? r.StudentId);

      const termId = maps.termByCode.get(termCode) || null;
      const professorId = resolveProfessor(profCode, maps);
      if (profCode && !professorId) profMissing++;
      let offeringId = null;
      let offerStatus = 'na';
      if (lessonCode) {
        const off = resolveOffering(termCode, lessonCode, group, maps);
        offeringId = off.offeringId;
        offerStatus = off.status;
        if (off.status !== 'ok') offeringMissing++;
      }
      const questionId = (qSrc && refs.questionIdBySource.has(qSrc)) ? refs.questionIdBySource.get(qSrc) : null;
      const periodId = null; // EvlAvg tables don't carry projectId; period linkage can be enriched later
      const formId = (formIdSrc && refs.formIdBySource.has(formIdSrc)) ? refs.formIdBySource.get(formIdSrc) : null;
      void formId;

      // student resolution only for STUDENT_OFFERING
      let afaghStudentId = null;
      if (scope === 'STUDENT_OFFERING') {
        const stno = uemsStudentById.get(studentUemsId);
        afaghStudentId = stno ? (maps.studentByNumber.get(normCode(stno)) || null) : null;
        if (!afaghStudentId) studentMissing++;
      }

      const sourceRowId = normCode(
        r.EvlAvgTermProfessorID ?? r.EvlAvgTermProfessorLessonGroupID ?? r.EvlAvgLessonGroupQuestionID ?? r.EvlAvgStudentLessonGroupID ?? r.EvlAvgStudentLessonGroupAvgID
      );
      if (!sourceRowId) { unresolvedCount++; continue; }

      // values
      let avgValue=null, avgValue2=null, countValue=null, countValue2=null;
      if (scope === 'TERM_PROFESSOR') {
        avgValue = toNum(r.ProfessorEvlAvg ?? r.Avg);
        avgValue2 = toNum(r.ProfessorEvlAvgUnit ?? r.Avg2);
        countValue = toInt(r.TimeStat ?? r.Cnt);
      } else if (scope === 'OFFERING_PROFESSOR') {
        avgValue = toNum(r.ProfessorLessonGroupEvlAvg ?? r.Avg);
        avgValue2 = toNum(r.AvgMarkStudentLessonGroup ?? r.LessonAVG);
        countValue = toInt(r.EvlCountIsComplete ?? r.Cnt);
        countValue2 = toInt(r.CountStudentLessonGroup);
      } else if (scope === 'OFFERING_QUESTION') {
        avgValue = toNum(r.LessonGroupQuestionAvg);
      } else if (scope === 'STUDENT_OFFERING') {
        avgValue = toNum(r.StudentLessonAvg ?? r.LessonGroupAvg);
        avgValue2 = toNum(r.TotalAvgOnTimeEvaluation);
      }

      const isResolved = (termId || !termCode) && (!profCode || !!professorId) && (!lessonCode || offerStatus === 'ok') && (scope !== 'STUDENT_OFFERING' || !!afaghStudentId);
      if (!isResolved) {
        unresolvedCount++;
        if (unresolved.length < 50000) unresolved.push({ scope, sourceRowId, termCode, profCode, lessonCode, group, studentUemsId, reason: { hasTerm: !!termId, hasProf: !!professorId, offerStatus, hasStudent: scope==='STUDENT_OFFERING'?!!afaghStudentId:undefined } });
      } else {
        ok++;
      }

      if (APPLY) {
        const res = await client.query(
          `INSERT INTO evaluation_aggregates
            ("periodId","termId","offeringId","professorId","questionId","scope","avgValue","avgValue2","countValue","countValue2","sourceSystem","sourceRowId","universityId")
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'sama',$11,$12)
           ON CONFLICT ("sourceSystem","scope","sourceRowId") DO NOTHING`,
          [periodId, termId, offeringId, professorId, questionId, scope, avgValue, avgValue2, countValue, countValue2, sourceRowId, UNIVERSITY_ID]
        );
        if (res.rowCount === 1) inserted++; else skippedExisting++;
      }
    }

    report.aggregates[name] = { scope, rows: rows.length, resolved: ok, unresolved: unresolvedCount, profMissing, offeringMissing, studentMissing, inserted, skippedExisting };
    console.log(`aggregate ${name}:`, report.aggregates[name]);
  }

  const reportPath = `${REPORT_DIR}/phase1-unresolved.jsonl`;
  fs.writeFileSync(reportPath, unresolved.map(x=>JSON.stringify(x)).join('\n') + (unresolved.length?'\n':''), 'utf-8');
  report.unresolvedReport = reportPath;
  report.unresolvedCount = unresolved.length;
}

async function main() {
  const client = await pool.connect();
  const report = { mode: APPLY ? 'apply' : 'dry-run', universityId: UNIVERSITY_ID, dir: DIR, startedAt: new Date().toISOString(), structure: null, aggregates: {} };
  try {
    const maps = await loadMaps(client);
    console.log('maps:', { terms: maps.termByCode.size, staff: maps.staffByCode.size + maps.staffByPersonnel.size, courses: maps.courseByCode.size, offerings: maps.offeringByKey.size, students: maps.studentByNumber.size });
    const refs = await ensureStructure(client, maps, report);
    console.log('structure:', report.structure);
    await importAggregates(client, maps, refs, report);
  } finally {
    client.release();
    await pool.end();
  }
  report.finishedAt = new Date().toISOString();
  mkdirSync(REPORT_DIR, { recursive: true });
  const out = `${REPORT_DIR}/phase1-import-report.json`;
  writeFileSync(out, JSON.stringify(report, null, 2), 'utf-8');
  console.log('report:', out);
  console.log(JSON.stringify({ mode: report.mode, structure: report.structure, aggregates: report.aggregates, unresolvedCount: report.unresolvedCount }, null, 2));
}

main().catch((e) => { console.error(e); process.exit(1); });
