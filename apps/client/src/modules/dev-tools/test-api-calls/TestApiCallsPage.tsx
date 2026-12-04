// apps/client/src/modules/dev-tools/test-api-calls/TestApiCallsPage.tsx
import React from 'react';
import { TestApiCallsContent } from './TestApiCallsContent';

// No BaseFiltersProvider of its own: the tabs use the app-wide one mounted in App.tsx,
// so the client/website picked here is the same selection the rest of the app uses.
export const TestApiCallsPage: React.FC = () => {
  return <TestApiCallsContent />;
};
