// apps/client/src/modules/dev-tools/ui/InlineCode.tsx
import React from 'react';

/**
 * A code mention inside prose, as a bordered chip so it doesn't run into the sentence.
 * Filled with the page background, since it sits inside the grey (muted) sections.
 */
const InlineCode: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <code className="whitespace-nowrap rounded-md border border-border bg-ui-background px-1.5 py-0.5 font-mono text-body-xs text-text-primary">
    {children}
  </code>
);

export default InlineCode;
