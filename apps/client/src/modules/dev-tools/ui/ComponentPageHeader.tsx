// apps/client/src/modules/dev-tools/ui/ComponentPageHeader.tsx
import React from 'react';

interface ComponentPageHeaderProps {
  name: string;
  description: string;
}

/**
 * The top of every component page: the component's real name and a one-line
 * description. Anything longer belongs in "When to use it".
 */
const ComponentPageHeader: React.FC<ComponentPageHeaderProps> = ({ name, description }) => (
  <div className="space-y-1">
    <h1 className="text-heading-md font-medium text-text-primary">{name}</h1>
    <p className="text-body-sm text-text-subtitle">{description}</p>
  </div>
);

export default ComponentPageHeader;
