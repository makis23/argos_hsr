// apps/client/src/modules/product-data/module.tsx
import { ModulesConfig, moduleRegistry } from '@argos/types';
import { Package } from 'lucide-react';

// Feature files remain under modules/dev-tools/feed-data-tool/ — same cross-folder
// pattern as clients/module.tsx importing from ../argos-v3/client-management/.
import FeedDataToolPage from '../dev-tools/feed-data-tool/FeedDataToolPage';
// Feed Quality Check files likewise remain under modules/sem/feed-quality-check/.
// Its API is mounted under /api/product-data (apps/server/src/modules/product-data/routes.ts).
import { FeedQualityCheck } from '../sem/feed-quality-check/FeedQualityCheck';

const productDataModule: ModulesConfig = {
  title: 'Product Data',
  slug: 'product-data',   // must match the module row's slug — how the server resolves permissions
  icon: Package,
  basePath: '/product-data',
  features: [
    {
      name: 'Feed Data Tool',
      path: '/feed-data-tool',
      component: FeedDataToolPage
    },
    {
      name: 'Feed Quality Check',
      path: '/feed-quality',
      component: FeedQualityCheck
    },
  ]
};

moduleRegistry.register(productDataModule);

export default productDataModule;
