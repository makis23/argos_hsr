// apps/client/src/modules/dev-tools/feed-data-tool/components/RowActionsMenu.tsx

// Shared per-row actions menu (Â§9.1 / Â§9.3). Replaces the separate
// ImportRowActionsMenu / ExportRowActionsMenu:
//   import:  Run now · Force full re-import (confirm)
//   export:  Run now · Test run (delta) · Test run (full) · Force full re-export
//            (confirm w/ cost note)
//
// Both test runs are the same `manual_test` trigger and neither pushes; they
// differ only in push_mode, which decides whether the preview holds the delta
// against what was last pushed or the whole feed. The labels name that axis —
// calling one of them "no push" read as though the other one did push.
// All actions enqueue Cloud Tasks via the manual-trigger endpoints.

import React, { useState, useRef, useEffect } from 'react';
import { MoreVertical, Play, FlaskConical, RefreshCcw, Loader2, Pencil, Download, GitCompareArrows } from 'lucide-react';
import env from '@/config/env';
import type { FeedDownloadFormat, FileExportFormat } from '@argos/types';
import { downloadFeedFile } from './download-feed-file';
import { waitForRunEnd } from './wait-for-run';

const FEED_POLL_MS = 5000;
// Past Cloud Tasks' 30-minute dispatch deadline, so a run still going by now
// has stalled or is being retried.
const FEED_WAIT_MAX_MS = 40 * 60 * 1000;
const RUN_IN_PROGRESS = 'A run is in progress for this export — try again when it finishes.';

interface RowActionsMenuProps {
  kind: 'import' | 'export';
  rowId: number;
  rowName: string;
  disabled?: boolean;
  /** Export destination — the GMC comparison only applies to `gmc`. */
  destination?: string;
  /** File exports only — an XML export also offers an XML download. */
  fileFormat?: FileExportFormat;
  onCompare?: () => void;
  onEdit?: () => void;
  onTriggered: (result: { runId?: string; alreadyRunning?: boolean }) => void;
}

const RowActionsMenu: React.FC<RowActionsMenuProps> = ({
  kind,
  rowId,
  rowName,
  disabled,
  destination,
  fileFormat,
  onCompare,
  onEdit,
  onTriggered,
}) => {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, []);

  const trigger = async (body: Record<string, any>, confirmText?: string) => {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(true);
    setOpen(false);
    try {
      const res = await fetch(
        `${env.API_URL}/api/dev-tools/feed-data-tool/${kind}s/${rowId}/run`,
        {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }
      );
      const json = await res.json();
      if (res.status === 409) {
        onTriggered({ alreadyRunning: true });
        return;
      }
      if (!json.success) throw new Error(json.error || 'Failed to start run');
      onTriggered({ runId: json.data?.runId });
    } catch (e) {
      console.error(`Failed to trigger ${kind} run:`, e);
      alert(e instanceof Error ? e.message : 'Failed to start run');
    } finally {
      setBusy(false);
    }
  };

  // Feed download. The feed is built by a full test run on the worker — large
  // feeds take minutes, too long for a web request — so start one, wait for it,
  // then fetch the file it wrote. Leaving the page stops the wait; the file
  // stays on the run in the Runs tab.
  const unmounted = useRef(false);
  // Reset on mount too: StrictMode runs this cleanup once on a dev mount.
  useEffect(() => {
    unmounted.current = false;
    return () => { unmounted.current = true; };
  }, []);

  // XML needs an XML file export's root element and Record/field headers.
  const feedDownloadFormats: FeedDownloadFormat[] = fileFormat === 'xml'
    ? ['csv', 'tsv', 'json', 'xml']
    : ['csv', 'tsv', 'json'];

  const downloadFeed = async (format: FeedDownloadFormat) => {
    setBusy(true);
    setOpen(false);
    try {
      const res = await fetch(
        `${env.API_URL}/api/dev-tools/feed-data-tool/exports/${rowId}/run`,
        {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mode: 'test_full', format }),
        }
      );
      const json = await res.json().catch(() => null);
      if (json?.error === 'already_running') {
        alert(RUN_IN_PROGRESS);
        return;
      }
      if (json?.error === 'disabled') {
        alert('This export is disabled. Enable it to download its feed.');
        return;
      }
      if (!json?.success) throw new Error(json?.error || 'Failed to start the feed download');
      const runId: string = json.data?.runId;
      onTriggered({ runId });

      const result = await waitForRunEnd(
        async () => {
          const runRes = await fetch(
            `${env.API_URL}/api/dev-tools/feed-data-tool/export-runs/${runId}`,
            { credentials: 'include' }
          ).catch(() => null);
          if (!runRes?.ok) return null;
          return (await runRes.json().catch(() => null))?.data ?? null;
        },
        { intervalMs: FEED_POLL_MS, maxMs: FEED_WAIT_MAX_MS, isCancelled: () => unmounted.current }
      );
      if (result.outcome === 'cancelled') return;
      if (result.outcome !== 'done') {
        alert('The feed is still being prepared. When its run finishes, the file will be on it in the Runs tab.');
        return;
      }
      const { run } = result;
      if (run.status === 'abandoned') { alert(RUN_IN_PROGRESS); return; }
      if (run.status === 'skipped_no_data') {
        alert('This collection has no data yet, so there is no feed to download.');
        return;
      }
      if (run.status !== 'success') {
        throw new Error(`Feed download failed: ${run.error || run.status}`);
      }
      await downloadFeedFile(runId);
    } catch (e) {
      console.error('Failed to download feed:', e);
      alert(e instanceof Error ? e.message : 'Failed to download feed');
    } finally {
      if (!unmounted.current) setBusy(false);
    }
  };

  const itemClasses = `w-full flex items-center gap-2 px-3 py-2 text-body-sm font-inter text-left
    text-text-primary dark:text-text-primary-dark hover:bg-container-grey dark:hover:bg-container-grey-dark transition-colors`;

  return (
    <div className="relative" ref={menuRef}>
      <button
        type="button"
        disabled={disabled || busy}
        onClick={() => setOpen(!open)}
        title={busy ? 'Working… a feed download waits here until its run finishes' : undefined}
        className="p-1.5 rounded-md hover:bg-container-grey dark:hover:bg-container-grey-dark transition-colors disabled:opacity-50"
        aria-label="Row actions"
      >
        {busy
          ? <Loader2 className="w-4 h-4 animate-spin text-icon-primary" strokeWidth={1.3} />
          : <MoreVertical className="w-4 h-4 text-icon-inactive" strokeWidth={1.3} />}
      </button>

      {open && (

        <div className="absolute right-0 mt-1 w-56 z-20 rounded-lg border border-border dark:border-border-dark bg-container-white dark:bg-container-white-dark shadow-lg overflow-hidden">
         
         
         
         
         
          {onEdit && (
            <button
              type="button"
              className={itemClasses}
              onClick={() => {
                setOpen(false);
                onEdit();
              }}
            >
              <Pencil className="w-4 h-4 text-icon-primary" strokeWidth={1.3} />
              Edit
            </button>
          )}
         
         
         
          <button
            type="button"
            className={itemClasses}
            onClick={() => trigger(kind === 'export' ? { mode: 'run' } : {})}
          >
            <Play className="w-4 h-4 text-icon-primary" strokeWidth={1.3} />
            Run now
          </button>

          {kind === 'export' && (
            <button
              type="button"
              className={itemClasses}
              onClick={() => trigger({ mode: 'test' })}
              title={'Previews only the rows that changed since the last push. Nothing is sent to the destination. '
                + 'An empty preview means the feed is already up to date — use the full variant to see every row.'}
            >
              <FlaskConical className="w-4 h-4 text-icon-primary" strokeWidth={1.3} />
              Test run (delta)
            </button>
          )}

          {kind === 'export' && (
            <button
              type="button"
              className={itemClasses}
              onClick={() => trigger({ mode: 'test_full' })}
              title={'Previews every row as the destination would receive it, ignoring what was already sent. '
                + 'Nothing is sent to the destination.'}
            >
              <FlaskConical className="w-4 h-4 text-icon-primary" strokeWidth={1.3} />
              Test run (full)
            </button>
          )}

          {kind === 'export' && (
            <>
              {destination === 'gmc' && onCompare && (
                <button
                  type="button"
                  className={itemClasses}
                  onClick={() => { setOpen(false); onCompare(); }}
                >
                  <GitCompareArrows className="w-4 h-4 text-icon-primary" strokeWidth={1.3} />
                  Compare to Merchant Center
                </button>
              )}
              {feedDownloadFormats.map(format => (
                <button
                  key={format}
                  type="button"
                  className={itemClasses}
                  onClick={() => downloadFeed(format)}
                  title={'Builds the whole feed in the background, as a full test run — nothing is sent. '
                    + 'Large feeds take several minutes; it downloads when ready and stays in the Runs tab.'}
                >
                  <Download className="w-4 h-4 text-icon-primary" strokeWidth={1.3} />
                  Download feed ({format.toUpperCase()})
                </button>
              ))}
            </>
          )}

          <button
            type="button"
            className={itemClasses}
            onClick={() =>
              kind === 'import'
                ? trigger(
                    { forceFull: true },
                    `Force a full re-import of "${rowName}"? Staging is cleared and everything is re-fetched from the source.`
                  )
                : trigger(
                    { mode: 'force_full' },
                    `Force a full re-export of "${rowName}"? Every materialized row is pushed, ignoring what was already sent.`
                  )
            }
          >
            <RefreshCcw className="w-4 h-4 text-icon-warning" strokeWidth={1.3} />
            {kind === 'import' ? 'Force full re-import' : 'Force full re-export'}
          </button>
        </div>
      )}
    </div>
  );
};

export default RowActionsMenu;