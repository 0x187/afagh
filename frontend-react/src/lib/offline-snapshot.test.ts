import { describe, expect, it } from 'vitest';
import {
  OFFLINE_SNAPSHOT_KEY,
  buildOfflineExams,
  parseOfflineSnapshot,
  type OfflineSnapshotCourse,
} from './offline-snapshot';

describe('offline snapshot contract', () => {
  it('keeps the shared key/version with offline.html', () => {
    expect(OFFLINE_SNAPSHOT_KEY).toBe('afagh:offline-snapshot:v1');
  });

  it('parses a valid snapshot and rejects wrong version/garbage', () => {
    const good = JSON.stringify({
      version: 1,
      generatedAt: new Date().toISOString(),
      student: { name: 'تست', studentCode: '001' },
      term: { title: 'نیمسال', termCode: '14051' },
      courses: [],
      exams: [],
    });
    expect(parseOfflineSnapshot(good)?.student.studentCode).toBe('001');
    expect(parseOfflineSnapshot('{"version":2}')).toBeNull();
    expect(parseOfflineSnapshot('not json')).toBeNull();
    expect(parseOfflineSnapshot(null)).toBeNull();
  });

  it('builds sorted flat exams', () => {
    const course = (code: string, examDate: string | null): OfflineSnapshotCourse => ({
      code, title: code, units: 3, courseType: 'تخصصی', professor: '', status: 'REGISTERED',
      classes: [],
      exam: examDate
        ? { examDate, examDateLabel: '', startTime: '08:00', endTime: '10:00', room: '' }
        : null,
    });
    const exams = buildOfflineExams([course('2', '2027-01-10'), course('1', null), course('3', '2027-01-09')]);
    expect(exams.map((e) => e.code)).toEqual(['3', '2']);
  });
});
