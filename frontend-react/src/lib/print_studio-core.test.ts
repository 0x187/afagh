import { describe, expect, it } from 'vitest';

import {
  countWrappedLines, doorSignDayShare, doorSignDayWeights, fitTitlePt,
  maxTitleLines, normalizeDoorSignAxis,
} from './door_sign-fit';
import {
  fitWidthScale, normalizePrintStudioSettings, pageCount, paperSheetPx,
  parseNumberInput, resolvePrintScalePercent, resolveZoom,
} from './print_studio-core';

describe('print studio core', () => {
  it('paper geometry matches ISO 216 @96dpi', () => {
    expect(paperSheetPx('A4', 'landscape')).toEqual({ w: 1123, h: 794 });
    expect(paperSheetPx('A4', 'portrait')).toEqual({ w: 794, h: 1123 });
  });
  it('print scale modes clamp like Next', () => {
    expect(resolvePrintScalePercent({ printScaleMode: 'default', printScalePercent: 50 })).toBe(100);
    expect(resolvePrintScalePercent({ printScaleMode: 'custom', printScalePercent: 500 })).toBe(200);
    expect(resolvePrintScalePercent({ printScaleMode: 'custom', printScalePercent: 1 })).toBe(25);
    expect(fitWidthScale(2000, 1000)).toBe(0.5);
    expect(fitWidthScale(900, 1000)).toBe(1);
    expect(fitWidthScale(10000, 1000)).toBe(0.25);
  });
  it('zoom fit + page count', () => {
    expect(resolveZoom('fit-width', 562, 800, 1124, 794)).toBeCloseTo(0.5);
    expect(resolveZoom(5, 562, 800, 1124, 794)).toBe(3);
    expect(pageCount(2000, 1000, 1)).toBe(2);
    expect(pageCount(2000, 1000, 0.5)).toBe(1);
    expect(pageCount(0, 1000, 1)).toBe(1);
  });
  it('persian number input + settings normalization', () => {
    expect(parseNumberInput('۱۲۵٪')).toBe(125);
    expect(parseNumberInput('')).toBeNull();
    const s = normalizePrintStudioSettings({ paperSize: 'ZZ', fontSize: 999, printScalePercent: 1 });
    expect(s.paperSize).toBe('A4');
    expect(s.fontSize).toBe(160);
    expect(s.printScalePercent).toBe(25);
  });
});

describe('door sign fit', () => {
  it('day weights follow max overlap', () => {
    const w = doorSignDayWeights([[{ columnCount: 3 }], [{ columnCount: 1 }], []]);
    expect(w.slice(0, 3)).toEqual([3, 1, 1]);
    expect(doorSignDayShare([3, 1, 1, 1, 1, 1, 1], 0)).toBeCloseTo(3 / 9);
  });
  it('axis normalization falls back on invalid span', () => {
    expect(normalizeDoorSignAxis(7, 18)).toEqual({ from: 7, to: 18 });
    expect(normalizeDoorSignAxis(20, 8)).toEqual({ from: 8, to: 20 });
    expect(normalizeDoorSignAxis(0, 24)).toEqual({ from: 8, to: 20 });
  });
  it('title fit shrinks for narrow cards and respects mode caps', () => {
    const wide = fitTitlePt('ریاضی عمومی', 80, 30, 2, 'prof', null);
    const narrow = fitTitlePt('حقوق بین الملل خصوصی یک', 25, 14, 3, 'prof', null);
    expect(wide).toBeLessThanOrEqual(13);
    expect(narrow).toBeLessThan(wide);
    expect(narrow).toBeGreaterThanOrEqual(5);
    expect(maxTitleLines(80, 'title')).toBe(2);
    expect(countWrappedLines('یک دو سه', 10, 30)).toBeGreaterThan(1);
  });
});
