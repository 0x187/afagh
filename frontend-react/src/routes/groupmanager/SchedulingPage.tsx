import { AdminSchedulingPage } from '@/routes/admin/SchedulingSuitePages';
import { GmLayout } from './GmLayout';

// ═══ /group-manager/scheduling ═══
// Same planning suite as the admin page, dept-scoped on the server
// (pure DEP_HEAD sees only their departments' courses; phase transition,
// session generation and room quotas stay with the education office).
export function GmSchedulingPage() {
  return (
    <GmLayout>
      <AdminSchedulingPage scope="dept" />
    </GmLayout>
  );
}
