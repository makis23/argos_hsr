// apps/client/src/modules/issue-center/product-data-issues/ProductDataIssues.tsx
import React from 'react';
import { ModuleScreen } from '../components/ModuleScreen';

/** Product Data Issues: the shared module screen scoped to `product_data`. */
const ProductDataIssues: React.FC = () => (
  <ModuleScreen module="product_data" title="Product Data Issues" description="Feed and Merchant Center problems" />
);

export default ProductDataIssues;
