// apps/client/src/modules/dev-tools/ui/VariantExample.tsx
import React from 'react';
import PreviewSurface from './PreviewSurface';
import CodeBlock from './CodeBlock';

interface VariantExampleProps {
  /** The variant's own name, shown above its preview. */
  name: string;
  /** The real snippet that produces exactly what's rendered below the name. */
  code: string;
  children: React.ReactNode;
  fill?: boolean;
}

/** One variant as a self-contained example: name, live preview, then the snippet that produced it. */
const VariantExample: React.FC<VariantExampleProps> = ({ name, code, children, fill }) => (
  <div className="space-y-sm">
    <h3 className="text-body-sm font-medium text-text-primary">{name}</h3>
    <PreviewSurface fill={fill}>{children}</PreviewSurface>
    <CodeBlock code={code} />
  </div>
);

export default VariantExample;
