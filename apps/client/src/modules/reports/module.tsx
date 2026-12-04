// apps/client/src/modules/reports/module.tsx
import { ModulesConfig, moduleRegistry } from '@argos/types';
import { FileBarChart } from 'lucide-react';

// Import feature components
import HeadOfficeExecutiveSummary from './head-office-executive-summary/HeadOfficeExecutiveSummary';
import MarketingDashboard from './marketing-dashboard/MarketingDashboard';
import StoreSummary from './store-summary/StoreSummary';
import StoreLocationSummary from './store-location-summary/StoreLocationSummary';

// Reports module configuration
const reportsModule: ModulesConfig = {
  title: 'Reports',
  slug: 'reports',
  icon: FileBarChart,
  basePath: '/reports',
  features: [
    {
      name: 'Head Office Executive Summary',
      path: '/head-office-executive-summary',
      component: HeadOfficeExecutiveSummary
    },
    {
      name: 'Marketing Dashboard',
      path: '/marketing-dashboard',
      component: MarketingDashboard
    },
    {
      name: 'Store Summary',
      path: '/store-summary',
      component: StoreSummary
    },
    {
      name: 'Store Location Summary',
      path: '/store-location-summary',
      component: StoreLocationSummary
    }
  ]
};

// Self-register this module
moduleRegistry.register(reportsModule);

// Export for potential direct access
export default reportsModule;