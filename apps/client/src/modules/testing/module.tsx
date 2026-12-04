// apps/client/src/modules/testing/module.tsx
import { ModulesConfig, moduleRegistry } from '@argos/types';
import { FlaskConical } from 'lucide-react';

// Feature files remain under modules/dev-tools/ab-testing/ — same cross-folder
// pattern as product-data/module.tsx importing from ../dev-tools/feed-data-tool/.
import AbTestingPage from '../dev-tools/ab-testing/AbTestingPage';

const testingModule: ModulesConfig = {
  title: 'Testing',
  slug: 'testing',   // must match the module row's slug — how the server resolves permissions
  icon: FlaskConical,
  basePath: '/testing',
  features: [
    {
      name: 'A/B Testing',
      path: '/ab-testing',
      component: AbTestingPage
    },
  ]
};

moduleRegistry.register(testingModule);

export default testingModule;
