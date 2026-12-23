import { describe, expect, it } from 'vitest';
import { parseAmountInput } from './payment-api';

describe('parseAmountInput', () => {
  it('parses Persian digits and separators', () => {
    expect(parseAmountInput('۱٬۲۵۰٬۰۰۰')).toBe(1250000);
    expect(parseAmountInput('1,250,000')).toBe(1250000);
  });
  it('empty/garbage is NaN (rejected by caller)', () => {
    expect(Number.isNaN(parseAmountInput(''))).toBe(true);
    expect(Number.isNaN(parseAmountInput('abc'))).toBe(true);
  });
});
