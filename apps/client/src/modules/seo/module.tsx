// apps/client/src/modules/seo/module.tsx
import {ModulesConfig, moduleRegistry } from '@argos/types';
import { Search } from 'lucide-react';

// Import feature components
import ExecSummary from './exec-summary/ExecSummary';

// SEO module configuration
const seoModule: ModulesConfig = {
  title: 'SEO',
  slug: 'seo',
  icon: Search,
  basePath: '/seo',
  features: [
    {
      name: 'Exec Summary',
      path: '/exec-summary',
      component: ExecSummary
    },



  ]
};

// Self-register this module
moduleRegistry.register(seoModule);

// Export for potential direct access
export default seoModule;