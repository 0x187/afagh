import { describe, expect, it } from 'vitest';

import { isMergedOfferingKey } from './online-exam-api';

// Upstream 91dd6896 offering label: 🔗 only for a real merge key.
describe('isMergedOfferingKey', () => {
  it('کلید ادغام واقعی → true', () => {
    expect(isMergedOfferingKey('MERGE-12')).toBe(true);
    expect(isMergedOfferingKey(' abc ')).toBe(true);
  });
  it('خالی/null/undefined → false', () => {
    expect(isMergedOfferingKey('')).toBe(false);
    expect(isMergedOfferingKey('   ')).toBe(false);
    expect(isMergedOfferingKey(null)).toBe(false);
    expect(isMergedOfferingKey(undefined)).toBe(false);
  });
  it('SOLO (جداسازی عمدی) → false', () => {
    expect(isMergedOfferingKey('SOLO-12')).toBe(false);
  });
});
