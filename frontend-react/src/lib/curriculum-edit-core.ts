// Pure helpers for complete curriculum editing.

export const CURRICULUM_ROLE_OPTIONS = [
  { value: 'CORE', label: 'پایه' },
  { value: 'MAJOR', label: 'اصلی' },
  { value: 'SPECIALIZED', label: 'تخصصی' },
  { value: 'ELECTIVE', label: 'اختیاری' },
  { value: 'GENERAL', label: 'عمومی' },
  { value: 'THESIS', label: 'پایان‌نامه' },
  { value: 'INTERNSHIP', label: 'کارآموزی' },
  { value: 'WORKSHOP', label: 'کارگاه' },
  { value: 'COMPENSATORY', label: 'جبرانی' },
] as const;

export type CurriculumRole = (typeof CURRICULUM_ROLE_OPTIONS)[number]['value'];

export const CURRICULUM_ROLE_LABELS: Record<string, string> = Object.fromEntries(
  CURRICULUM_ROLE_OPTIONS.map((role) => [role.value, role.label]),
);

function normalizeBankType(value: string | null | undefined): string {
  return (value ?? '')
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/ة/g, 'ه')
    .replace(/‌/g, '')
    .trim()
    .toLowerCase();
}

/** Mirrors the backend bank-type → curriculum-role derivation. */
export function deriveCurriculumRole(courseType: string | null | undefined): CurriculumRole {
  const value = normalizeBankType(courseType);
  if (!value) return 'CORE';
  if (value === 'general' || value.includes('عمومی') || value.includes('معارف')) return 'GENERAL';
  if (value.includes('تخصصی')) return 'SPECIALIZED';
  if (value.includes('اصلی')) return 'MAJOR';
  if (value.includes('اختیاری')) return 'ELECTIVE';
  if (value.includes('جبرانی')) return 'COMPENSATORY';
  if (value === 'project' || value.includes('پایاننامه') || value.includes('پروژه')) return 'THESIS';
  if (value.includes('کارآموزی')) return 'INTERNSHIP';
  if (value.includes('کارگاه')) return 'WORKSHOP';
  if (value.includes('پایه')) return 'CORE';
  return 'CORE';
}

export type CurriculumLogicNode = {
  course?: string;
  minGrade?: number;
  unitsPassed?: number;
  minSemester?: number;
  operator?: 'AND' | 'OR' | string;
  conditions?: CurriculumLogicNode[];
};

export type CurriculumRuleRow = {
  course: string;
  minGrade: string;
  unitsPassed: string;
  minSemester: string;
};

export function emptyCurriculumRuleRow(): CurriculumRuleRow {
  return { course: '', minGrade: '', unitsPassed: '', minSemester: '' };
}

function isLeaf(node: CurriculumLogicNode): boolean {
  return !node.conditions || node.conditions.length === 0;
}

/**
 * A tree is editable by the flat row editor only when it is absent, one leaf,
 * or one AND/OR group whose children are all leaves.  Nested trees must be
 * shown and explicitly confirmed before a flat save replaces them.
 */
export function flattenCurriculumRule(node: CurriculumLogicNode | null | undefined): {
  operator: 'AND' | 'OR';
  rows: CurriculumRuleRow[];
  complex: boolean;
} {
  if (!node) return { operator: 'AND', rows: [], complex: false };
  const toRow = (leaf: CurriculumLogicNode): CurriculumRuleRow => ({
    course: leaf.course ?? '',
    minGrade: leaf.minGrade == null ? '' : String(leaf.minGrade),
    unitsPassed: leaf.unitsPassed == null ? '' : String(leaf.unitsPassed),
    minSemester: leaf.minSemester == null ? '' : String(leaf.minSemester),
  });
  if (isLeaf(node)) return { operator: 'AND', rows: [toRow(node)], complex: false };
  const operator = node.operator === 'OR' ? 'OR' : 'AND';
  if ((node.conditions ?? []).some((child) => !isLeaf(child))) {
    return { operator, rows: [], complex: true };
  }
  return { operator, rows: (node.conditions ?? []).map(toRow), complex: false };
}

export function buildCurriculumRule(
  operator: 'AND' | 'OR',
  rows: CurriculumRuleRow[],
): CurriculumLogicNode | null {
  const conditions: CurriculumLogicNode[] = [];
  for (const row of rows) {
    const leaf: CurriculumLogicNode = {};
    const course = row.course.trim();
    if (course) leaf.course = course;
    if (row.minGrade.trim()) leaf.minGrade = Number(row.minGrade);
    if (row.unitsPassed.trim()) leaf.unitsPassed = Number(row.unitsPassed);
    if (row.minSemester.trim()) leaf.minSemester = Number(row.minSemester);
    if (Object.keys(leaf).length > 0) conditions.push(leaf);
  }
  if (conditions.length === 0) return null;
  return { operator, conditions };
}

export function curriculumRuleText(node: CurriculumLogicNode | null | undefined): string {
  if (!node) return '—';
  if (isLeaf(node)) {
    const parts: string[] = [];
    if (node.course) parts.push(node.course);
    if (node.minGrade != null) parts.push(`کف نمره ${node.minGrade}`);
    if (node.unitsPassed != null) parts.push(`${node.unitsPassed} واحد گذرانده`);
    if (node.minSemester != null) parts.push(`از ترم ${node.minSemester}`);
    return parts.join(' · ') || '—';
  }
  const joiner = node.operator === 'OR' ? ' یا ' : ' و ';
  return `(${(node.conditions ?? []).map(curriculumRuleText).join(joiner)})`;
}
