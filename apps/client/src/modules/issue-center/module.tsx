// apps/client/src/modules/issue-center/module.tsx
import { ModulesConfig, moduleRegistry } from '@argos/types';
import { ListChecks } from 'lucide-react';

import IssueCenterDashboard from './dashboard/Dashboard';
import AllIssues from './all-issues/AllIssues';
import ProductDataIssues from './product-data-issues/ProductDataIssues';
import PaidSearchIssues from './paid-search-issues/PaidSearchIssues';
import StorefrontIssues from './storefront-issues/StorefrontIssues';
import { withIssueCenterScope } from './IssueCenterScope';
import CheckDetail from './check-detail/CheckDetail';
import IssueDetail from './issue-detail/IssueDetail';

const issueCenterModule: ModulesConfig = {
  title: 'Issue Center',
  slug: 'issue-center',
  icon: ListChecks,
  basePath: '/issue-center',
  features: [
    { name: 'Dashboard', path: '/dashboard', component: withIssueCenterScope(IssueCenterDashboard) },
    { name: 'All Issues', path: '/all-issues', component: withIssueCenterScope(AllIssues) },
    { name: 'Product Data Issues', path: '/product-data-issues', component: withIssueCenterScope(ProductDataIssues) },
    { name: 'Paid Search Issues', path: '/paid-search-issues', component: withIssueCenterScope(PaidSearchIssues) },
    { name: 'Storefront Issues', path: '/storefront-issues', component: withIssueCenterScope(StorefrontIssues) },
    // Reached from an issue row, never from the sidebar.
    {
      name: 'Issue Detail',
      path: '/issues/:fingerprint',
      component: withIssueCenterScope(IssueDetail),
      hiddenInSidebar: true,
    },
    // Reached from a Checks tab row, never from the sidebar.
    {
      name: 'Check Detail',
      path: '/checks/:id',
      component: withIssueCenterScope(CheckDetail),
      hiddenInSidebar: true,
    },
  ],
};

moduleRegistry.register(issueCenterModule);

export default issueCenterModule;
