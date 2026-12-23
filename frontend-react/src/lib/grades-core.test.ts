import { describe, expect, it } from 'vitest';

import {
  appealComponentsTotal, bonusTarget, computeClassStats, computeDistribution,
  DEFAULT_RUBRIC, isRubricValid, RUBRIC_PRESETS,
} from './grades-core';

describe('grades-core', () => {
  it('presets all sum to 20', () => {
    for (const p of RUBRIC_PRESETS) expect(isRubricValid(p.rubric)).toBe(true);
    expect(isRubricValid(DEFAULT_RUBRIC)).toBe(true);
    expect(isRubricValid({ ...DEFAULT_RUBRIC, midterm: 6 })).toBe(false);
  });

  it('bonus caps at rubric final / 20 co-taught', () => {
    const st = { finalExamScore: 9.8, theoryProfScore: 19.8, labProfScore: null };
    expect(bonusTarget(st, { isCoTaught: false, coTaughtRole: null }, DEFAULT_RUBRIC))
      .toEqual({ field: 'finalExamScore', value: 10 });
    expect(bonusTarget(st, { isCoTaught: true, coTaughtRole: 'THEORY' }, DEFAULT_RUBRIC))
      .toEqual({ field: 'theoryProfScore', value: 20 });
    expect(bonusTarget(st, { isCoTaught: true, coTaughtRole: 'LAB' }, DEFAULT_RUBRIC))
      .toEqual({ field: 'labProfScore', value: 0.5 });
  });

  it('distribution buckets', () => {
    expect(computeDistribution([20, 17, 16.99, 14, 13.99, 10, 9.99, null]))
      .toEqual({ excellent: 2, good: 2, fair: 2, fail: 1 });
  });

  it('stats average divides by all students', () => {
    expect(computeClassStats([20, 10, null, 5]))
      .toEqual({ passed: 2, failed: 1, average: 8.75 });
    expect(computeClassStats([])).toEqual({ passed: 0, failed: 0, average: 0 });
  });

  it('appeal total caps per DEFAULT_RUBRIC', () => {
    expect(appealComponentsTotal({ midterm: '9', finalExam: '10' })).toBe(15);
    expect(appealComponentsTotal({})).toBeNull();
  });
});
