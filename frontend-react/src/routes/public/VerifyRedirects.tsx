import { Navigate } from 'react-router-dom';

// ═══ verify-finance / verify-transcript landings ═══
// The reference pages redirect to the unified /verify page (token
// variants keep their own pages).
export function VerifyToUnifiedPage() {
  return <Navigate to="/verify" replace />;
}
