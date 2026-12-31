import { describe, expect, it } from 'vitest';

import { buildRumSample, normalizeRumRoute } from './ops_parity';

describe('normalizeRumRoute', () => {
  it('collapses numeric ids and drops the query string', () => {
    expect(normalizeRumRoute('/admin/students/12345?nationalCode=0012345678')).toBe(
      '/admin/students/:id',
    );
  });
  it('collapses uuid and token segments', () => {
    expect(normalizeRumRoute('/x/550e8400-e29b-41d4-a716-446655440000')).toBe('/x/:id');
    expect(normalizeRumRoute('/verify/abcdef0123456789abcdef')).toBe('/verify/:id');
  });
  it('keeps plain routes', () => {
    expect(normalizeRumRoute('/admin/finance')).toBe('/admin/finance');
    expect(normalizeRumRoute('')).toBe('/');
  });
});

describe('buildRumSample', () => {
  it('only carries anonymous rounded metrics', () => {
    const s = buildRumSample({
      pathname: '/student/42', width: 390, lcp: 1234.6, cls: 0.12345, inp: 88.2, ts: 7,
    });
    expect(s).toEqual({ route: '/student/:id', mobile: true, ts: 7, lcp: 1235, cls: 0.123, inp: 88 });
    expect(Object.keys(s).sort()).toEqual(['cls', 'inp', 'lcp', 'mobile', 'route', 'ts']);
  });
});
