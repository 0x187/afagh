import { describe, expect, it } from 'vitest';

import {
  buildCurriculumRule,
  curriculumRuleText,
  deriveCurriculumRole,
  flattenCurriculumRule,
} from './curriculum-edit-core';

describe('curriculum edit core', () => {
  it('derives the complete bank role mapping', () => {
    expect(deriveCurriculumRole('درس عمومی')).toBe('GENERAL');
    expect(deriveCurriculumRole('تخصصی')).toBe('SPECIALIZED');
    expect(deriveCurriculumRole('اصلی')).toBe('MAJOR');
    expect(deriveCurriculumRole('جبرانی')).toBe('COMPENSATORY');
    expect(deriveCurriculumRole('پایان‌نامه')).toBe('THESIS');
    expect(deriveCurriculumRole(null)).toBe('CORE');
  });

  it('builds and flattens a flat rule with minSemester', () => {
    const tree = buildCurriculumRule('OR', [
      { course: '101', minGrade: '12', unitsPassed: '', minSemester: '' },
      { course: '', minGrade: '', unitsPassed: '60', minSemester: '5' },
    ]);
    expect(tree).toEqual({
      operator: 'OR',
      conditions: [
        { course: '101', minGrade: 12 },
        { unitsPassed: 60, minSemester: 5 },
      ],
    });
    expect(flattenCurriculumRule(tree)).toEqual({
      operator: 'OR',
      complex: false,
      rows: [
        { course: '101', minGrade: '12', unitsPassed: '', minSemester: '' },
        { course: '', minGrade: '', unitsPassed: '60', minSemester: '5' },
      ],
    });
  });

  it('marks nested trees complex instead of silently flattening them', () => {
    const tree = {
      operator: 'AND',
      conditions: [
        { course: '101' },
        { operator: 'OR', conditions: [{ course: '102' }, { minSemester: 5 }] },
      ],
    };
    expect(flattenCurriculumRule(tree).complex).toBe(true);
    expect(curriculumRuleText(tree)).toContain('از ترم 5');
  });
});
