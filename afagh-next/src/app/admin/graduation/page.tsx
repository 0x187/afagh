import { db } from '@/db';
import { clearance_departments, degree_level_configs, majors } from '@/db/schema';
import { asc, eq, isNull, or, sql } from 'drizzle-orm';
import { requireRole } from '@/lib/auth';
import { listDossiers, pipelineStats, ensureClearanceDepartments, WORKFLOW_STEPS } from '@/lib/graduation-engine';
import { allRequests, serviceCatalog } from '@/lib/alumni';
import { getCurrentUniversity, isRealUniversityId } from '@/lib/university-scope';
import { getNumber, getSetting } from '@/lib/settings';
import { normalizeHHMM, normalizeScanStatusFilter } from '@/lib/graduation-scan-schedule';
import GraduationClient from './GraduationClient';

export const dynamic = 'force-dynamic';

export default async function AdminGraduationPage() {
 await requireRole(['ADMIN', 'GRADUATEAFFAIRS']);
 await ensureClearanceDepartments();

 const currentUniversity = await getCurrentUniversity();
 const currentUniversityId = currentUniversity?.id ?? null;

 const majorScope = isRealUniversityId(currentUniversityId)
  ? or(eq(majors.universityId, currentUniversityId), isNull(majors.universityId))
  : sql`1 = 0`;
 const [rows, stats, departments, alumni, services, majorRows, dailyAtRaw, schedStatusRaw, schedMajorNum] = await Promise.all([
 listDossiers({ universityId: currentUniversityId }),
 pipelineStats({ universityId: currentUniversityId }),
 db.select().from(clearance_departments)
 .where(isRealUniversityId(currentUniversityId) ? or(eq(clearance_departments.universityId, currentUniversityId), isNull(clearance_departments.universityId)) : sql`1 = 0`),
 allRequests(),
 serviceCatalog(),
 db.select({ id: majors.id, name: majors.name, degreeTitle: degree_level_configs.title })
  .from(majors)
  .leftJoin(degree_level_configs, eq(majors.degreeLevelId, degree_level_configs.id))
  .where(sql`${majorScope} AND ${eq(majors.isActive, 1)}`)
  .orderBy(asc(majors.name)),
 getSetting('GRAD_SCAN_DAILY_AT'),
 getSetting('GRAD_SCAN_FILTER_STATUS'),
 getNumber('GRAD_SCAN_FILTER_MAJOR_ID', 0),
 ]);
 const initialScanSettings = {
  dailyAt: normalizeHHMM(dailyAtRaw) ?? '02:30',
  status: normalizeScanStatusFilter(schedStatusRaw),
  majorId: Number.isFinite(schedMajorNum) && schedMajorNum > 0 ? Math.floor(schedMajorNum) : 0,
 };

 return (
 <GraduationClient
 initialRows={rows}
 initialStats={stats}
 initialDepartments={departments.map(d => ({
 id: d.id, code: d.code, title: d.title, autoCheck: d.autoCheck ?? 'NONE',
 apiUrl: d.apiUrl, responsibleRoleCode: d.responsibleRoleCode,
 sortOrder: d.sortOrder ?? 100, isActive: d.isActive === 1, hint: d.hint,
 }))}
 initialAlumniRequests={alumni}
 services={services}
 steps={WORKFLOW_STEPS.map(s => ({ code: s.code, title: s.title, actor: s.actor }))}
 initialMajors={majorRows.map(m => ({ id: m.id, name: m.name, degreeTitle: m.degreeTitle ?? null }))}
 initialScanSettings={initialScanSettings}
 />
 );
}
