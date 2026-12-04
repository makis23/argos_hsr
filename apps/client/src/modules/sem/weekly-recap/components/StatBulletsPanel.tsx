// apps/client/src/modules/sem/weekly-recap/components/StatBulletsPanel.tsx
import React, { useState } from 'react';

interface Props {
  prompt: string;
  bullets: string;
}

const StatBulletsPanel: React.FC<Props> = ({ prompt, bullets }) => {
  const [copied, setCopied] = useState<'none' | 'both' | 'data'>('none');
  const [showPrompt, setShowPrompt] = useState(false);

  // What a fresh Claude session needs: the instructions, then the data they describe.
  const combined = `${prompt}\n\n=== DATA ===\n\n${bullets}`;

  const copy = async (text: string, which: 'both' | 'data') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(which);
      window.setTimeout(() => setCopied('none'), 2000);
    } catch {
      setCopied('none');
    }
  };

  return (
    <div>
      <div className="flex flex-wrap justify-end gap-2 mb-2">
        <button
          type="button"
          onClick={() => setShowPrompt((v) => !v)}
          className="px-3 py-1.5 rounded-md font-inter text-body-sm border border-border dark:border-border-dark text-text-primary dark:text-text-primary-dark"
        >
          {showPrompt ? 'Hide prompt' : 'Show prompt'}
        </button>
        <button
          type="button"
          onClick={() => copy(bullets, 'data')}
          className="px-3 py-1.5 rounded-md font-inter text-body-sm border border-border dark:border-border-dark text-text-primary dark:text-text-primary-dark"
        >
          {copied === 'data' ? 'Copied' : 'Copy data only'}
        </button>
        <button
          type="button"
          onClick={() => copy(combined, 'both')}
          className="px-3 py-1.5 rounded-md text-white font-inter text-body-sm bg-brand-primary dark:bg-brand-primary-dark"
        >
          {copied === 'both' ? 'Copied prompt + data' : 'Copy prompt + data'}
        </button>
      </div>

      {showPrompt && (
        <pre className="text-body-sm font-mono whitespace-pre-wrap overflow-x-auto mb-2 text-text-subtitle dark:text-text-subtitle-dark p-2 rounded-md border border-border dark:border-border-dark bg-container-grey dark:bg-ui-sidebar-dark">
          {prompt}
        </pre>
      )}

      <pre className="text-body-sm font-mono whitespace-pre-wrap overflow-x-auto text-text-primary dark:text-text-primary-dark p-2 rounded-md border border-border dark:border-border-dark">
        {bullets}
      </pre>
    </div>
  );
};

export default StatBulletsPanel;
