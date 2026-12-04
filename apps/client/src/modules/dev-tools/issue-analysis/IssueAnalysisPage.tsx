// apps/client/src/modules/dev-tools/issue-analysis/IssueAnalysisPage.tsx
import { useState } from 'react';
import { IssueList } from './screens/IssueList';
import { IssueWorkspace } from './screens/IssueWorkspace';

export function IssueAnalysisPage() {
  const [fingerprint, setFingerprint] = useState<string | null>(null);

  if (fingerprint) {
    return <IssueWorkspace fingerprint={fingerprint} onBack={() => setFingerprint(null)} />;
  }
  return <IssueList onSelect={setFingerprint} />;
}
