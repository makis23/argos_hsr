// apps/client/src/modules/dev-tools/issue-analysis/ApiContext.tsx
import React, { createContext, useContext, useMemo } from 'react';
import { createIssueAnalysisApi, type IssueAnalysisApi } from './api';

/**
 * The api instance the detail page and everything under it should call.
 *
 * Child components and modals read it from here rather than importing a module
 * singleton, so the whole subtree follows whichever base it was mounted on —
 * `/api/issue-analysis` under Dev Tools, Issue Center's own mount under Issue
 * Center. Without this a modal would quietly call the Dev Tools address and 403
 * for a user who only has Issue Center.
 */
const ApiContext = createContext<IssueAnalysisApi | null>(null);

export const IssueAnalysisApiProvider: React.FC<{ base: string; children: React.ReactNode }> = ({
  base,
  children,
}) => {
  const api = useMemo(() => createIssueAnalysisApi(base), [base]);
  return <ApiContext.Provider value={api}>{children}</ApiContext.Provider>;
};

export function useIssueAnalysisApi(): IssueAnalysisApi {
  const api = useContext(ApiContext);
  if (!api) throw new Error('useIssueAnalysisApi must be used inside IssueAnalysisApiProvider');
  return api;
}
