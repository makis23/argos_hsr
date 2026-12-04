// apps/client/src/modules/issue-center/storefront-issues/StorefrontIssues.tsx
import React from 'react';
import { ModuleScreen } from '../components/ModuleScreen';

/** Storefront Issues: the shared module screen scoped to `storefront`. */
const StorefrontIssues: React.FC = () => (
  <ModuleScreen module="storefront" title="Storefront Issues" description="Site and storefront problems affecting conversion" />
);

export default StorefrontIssues;
