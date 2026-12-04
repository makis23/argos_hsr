// apps/client/src/modules/dev-tools/feed-data-tool/components/TestRunPreviewButton.tsx


import React, { useState } from 'react';
import { Download, Loader2, ChevronDown } from 'lucide-react';
import env from '@/config/env';
import { downloadFeedFile } from './download-feed-file';

interface TestRunPreviewButtonProps {
  runId: string;
  /** A full test run writes the complete feed file ("Download feed"). */
  pushMode?: 'delta' | 'full' | null;
  /** Delta runs (and full runs from before the feed file) have a JSON preview. */
  hasPreview: boolean;
}

const TestRunPreviewButton: React.FC<TestRunPreviewButtonProps> = ({ runId, pushMode, hasPreview }) => {
  const [downloading, setDownloading] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  const downloadFeed = async () => {
    setMenuOpen(false);
    setDownloading(true);
    try {
      await downloadFeedFile(runId);
    } catch (e) {
      console.error('Failed to download feed file:', e);
      alert(e instanceof Error ? e.message : 'Failed to download feed file');
    } finally {
      setDownloading(false);
    }
  };

  const download = async (format: 'csv' | 'tsv' | 'json') => {
    setMenuOpen(false);
    setDownloading(true);
    try {
      const res = await fetch(
        `${env.API_URL}/api/dev-tools/feed-data-tool/export-runs/${runId}/preview?format=${format}`,
        { credentials: 'include' }
      );
      if (!res.ok) {
        const json = await res.json().catch(() => null);
        throw new Error(json?.error || 'Preview not available');
      }
      const blob = await res.blob();

      // A delta test run that planned no changes is a valid outcome, but it used
      // to arrive as a 0-byte file with no explanation — indistinguishable from
      // a broken download. Delimited formats now carry a header row, so "no data
      // rows" means exactly that; say so instead of saving an empty file.
      if (format !== 'json') {
        const text = await blob.text();
        const dataRows = text.split('\n').filter(line => line.trim() !== '').length - 1;
        if (dataRows < 1) {
          alert(
            'This test run planned no changes, so there is nothing to export.\n\n' +
            'Test runs compare against what was last pushed. To download the ' +
            'complete feed regardless, use "Test run (full)".'
          );
          return;
        }
      }

      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `test-run-${runId}.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e) {
      console.error('Failed to download preview:', e);
      alert(e instanceof Error ? e.message : 'Failed to download preview');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="relative inline-block">
      <button
        type="button"
        onClick={() => setMenuOpen(o => !o)}
        disabled={downloading}
        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-body-xs font-inter
          border border-border-default dark:border-border-default-dark
          text-text-info dark:text-text-info-dark
          hover:bg-container-grey dark:hover:bg-container-grey-dark transition-colors disabled:opacity-50"
      >
        {downloading
          ? <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.3} />
          : <Download className="w-3.5 h-3.5" strokeWidth={1.3} />}
        {hasPreview ? 'Download preview' : 'Download feed'}
        <ChevronDown className="w-3 h-3" strokeWidth={1.3} />
      </button>

      {menuOpen && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setMenuOpen(false)} />
          <div className="absolute right-0 mt-1 w-40 bg-ui-background dark:bg-ui-background-dark rounded-md shadow-lg border border-border-default dark:border-border-default-dark z-50 py-1">
            {pushMode === 'full' && (
              <button
                type="button"
                onClick={downloadFeed}
                className="w-full text-left px-3 py-1.5 text-body-xs text-text-primary hover:bg-container-grey"
              >
                Download feed file
              </button>
            )}
            {hasPreview && (['csv', 'tsv', 'json'] as const).map(fmt => (
              <button
                key={fmt}
                type="button"
                onClick={() => download(fmt)}
                className="w-full text-left px-3 py-1.5 text-body-xs font-inter text-text-primary dark:text-text-primary-dark hover:bg-container-grey dark:hover:bg-container-grey-dark"
              >
                Download as {fmt.toUpperCase()}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
};

export default TestRunPreviewButton;