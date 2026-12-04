// apps/client/src/modules/issue-center/paid-search-issues/PaidSearchIssues.tsx
import React from 'react';
import { ModuleScreen } from '../components/ModuleScreen';

/** Paid Search Issues: the shared module screen scoped to `paid_search`. */
const PaidSearchIssues: React.FC = () => (
  <ModuleScreen module="paid_search" title="Paid Search Issues" description="Google and Microsoft Ads account problems" />
);

export default PaidSearchIssues;
