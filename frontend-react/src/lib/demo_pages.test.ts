import { describe, expect, it } from 'vitest';

import { demoPageApiPath, demoPageForPath } from './demo_pages';

describe('demoPageForPath', () => {
  it('maps every upstream demo route', () => {
    expect(demoPageForPath('/student')).toBe('student/dashboard');
    expect(demoPageForPath('/student/chart')).toBe('student/chart');
    expect(demoPageForPath('/student/exam-card')).toBe('student/exam-card');
    expect(demoPageForPath('/student/finance')).toBe('student/finance');
    expect(demoPageForPath('/student/finance/transcript')).toBe('student/finance-transcript');
    expect(demoPageForPath('/student/transcript')).toBe('student/transcript');
    expect(demoPageForPath('/student/virtual-classes')).toBe('student/virtual-classes');
    expect(demoPageForPath('/student/virtual-classes/recordings')).toBe('student/virtual-classes');
    expect(demoPageForPath('/professor')).toBe('professor/dashboard');
    expect(demoPageForPath('/professor/schedule')).toBe('professor/schedule');
    expect(demoPageForPath('/professor/attendance')).toBe('professor/attendance');
    expect(demoPageForPath('/professor/grades')).toBe('professor/grades');
    expect(demoPageForPath('/professor/availability')).toBe('professor/availability');
    expect(demoPageForPath('/professor/contract')).toBe('professor/contract');
    expect(demoPageForPath('/professor/virtual-classes')).toBe('professor/virtual-classes');
    expect(demoPageForPath('/professor/virtual-classes/recordings')).toBe('professor/virtual-classes');
  });

  it('normalises trailing slash and query, rejects non-demo routes', () => {
    expect(demoPageForPath('/student/chart/')).toBe('student/chart');
    expect(demoPageForPath('/professor/grades?term=1')).toBe('professor/grades');
    expect(demoPageForPath('/admin')).toBeNull();
    expect(demoPageForPath('/student/enroll')).toBeNull();
    expect(demoPageForPath('/login')).toBeNull();
    expect(demoPageForPath('')).toBeNull();
  });
});

describe('demoPageApiPath', () => {
  it('builds the page endpoint, encoding the term filter', () => {
    expect(demoPageApiPath('student/chart')).toBe('/ops/demo/pages/student/chart');
    expect(demoPageApiPath('professor/grades', 'نیمسال دوم')).toBe(
      `/ops/demo/pages/professor/grades?term=${encodeURIComponent('نیمسال دوم')}`,
    );
  });
});
