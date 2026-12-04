// apps/client/src/modules/dev-tools/alerts-manager/AlertsManagerPage.tsx
import { useState } from 'react';
import { AlertsOverview } from './screens/AlertsOverview';
import { AlertsDetail } from './screens/AlertsDetail';

export function AlertsManagerPage() {
  const [selectedCheckId, setSelectedCheckId] = useState<string | null>(null);

  if (selectedCheckId) {
    return <AlertsDetail checkId={selectedCheckId} onBack={() => setSelectedCheckId(null)} />;
  }
  return <AlertsOverview onSelectAlert={setSelectedCheckId} />;
}
