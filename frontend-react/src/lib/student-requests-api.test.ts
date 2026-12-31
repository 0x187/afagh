import { describe, expect, it } from 'vitest';

import { isCancelableStatus } from './student-requests-api';
import { questionMediaUrl } from './question-media-api';

describe('student request cancel guard (mirrors server)', () => {
  it('allows only in-flight statuses', () => {
    for (const s of ['SUBMITTED', 'IN_REVIEW', 'RETURNED']) expect(isCancelableStatus(s)).toBe(true);
    for (const s of ['APPROVED', 'REJECTED', 'CANCELLED', 'EXPIRED', 'READY_TO_PRINT', '']) {
      expect(isCancelableStatus(s)).toBe(false);
    }
  });
});

describe('question media url', () => {
  it('serves through the app with an encoded key', () => {
    expect(questionMediaUrl('exam-media/7/abc.png')).toBe(
      '/api/v2/exam/media-file?key=exam-media%2F7%2Fabc.png',
    );
  });
});
