// apps/client/src/modules/dev-tools/feed-data-tool/components/ImportPreviewModal.tsx

import React, { useMemo, useState } from 'react';
import { X, AlertCircle, CheckCircle2, FilePlus2, RefreshCw, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui';
import type { BulkTransformerInput, TransformerImportEnabledPolicy, ParsedCsvRow } from '@argos/types';

interface ImportPreviewModalProps {
  rows: ParsedCsvRow[];
  fileErrors: string[];
  fileName: string;
  importing: boolean;
  onConfirm: (
    transformers: BulkTransformerInput[],
    enabledPolicy: TransformerImportEnabledPolicy
  ) => void;
  onClose: () => void;
  /** Which dialect the file was read as. Named on screen so a misdetection is
   *  visible before anything is created. */
  dialect?: 'feedonomics' | 'native-csv' | 'json';
  /** Set for a Feedonomics import: confirming rewrites the field execution order. */
  replacesFieldOrder?: boolean;
  /** How many fields that new order covers. */
  fieldOrderCount?: number;
}

/** What each detected dialect is called on screen. */
const DIALECT_LABELS: Record<string, string> = {
  feedonomics: 'Feedonomics export',
  'native-csv': 'Feed Data Tool CSV',
  json: 'Feed Data Tool JSON',
};

/** How many bad rows to render before collapsing the rest behind a count. */
const ERROR_PREVIEW_LIMIT = 50;

/** The on/off choices offered before the write, in the order they're shown. */
const ENABLED_POLICY_OPTIONS: {
  value: TransformerImportEnabledPolicy;
  label: string;
  hint: string;
}[] = [
  {
    value: 'file',
    label: "Keep each rule's state from the file",
    hint: 'Rules the file says nothing about are created paused; rules updated in place keep their current state.',
  },
  {
    value: 'enable',
    label: 'Enable all imported rules',
    hint: 'Every rule goes live and applies on the next export run.',
  },
  {
    value: 'pause',
    label: 'Import all paused',
    hint: 'Nothing runs until you enable it — review first, then select and click Enable.',
  },
];

/**
 * Dry run for a spreadsheet import. A thousand-row file is not something to
 * apply on a confirm() and hope — this states exactly how many rules will be
 * created and how many existing ones will be rewritten, and lists every bad row
 * by its spreadsheet row number so the author can fix them all in one pass.
 */
const ImportPreviewModal: React.FC<ImportPreviewModalProps> = ({
  rows,
  fileErrors,
  fileName,
  importing,
  onConfirm,
  onClose,
  dialect,
  replacesFieldOrder = false,
  fieldOrderCount,
}) => {
  const [showAllErrors, setShowAllErrors] = useState(false);
  const [enabledPolicy, setEnabledPolicy] = useState<TransformerImportEnabledPolicy>('file');

  const { valid, invalid, createCount, updateCount } = useMemo(() => {
    const validRows = rows.filter((r) => r.errors.length === 0 && r.transformer);
    const invalidRows = rows.filter((r) => r.errors.length > 0);
    return {
      valid: validRows.map((r) => r.transformer!),
      invalid: invalidRows,
      createCount: validRows.filter((r) => r.transformer!.id === undefined).length,
      updateCount: validRows.filter((r) => r.transformer!.id !== undefined).length,
    };
  }, [rows]);

  /**
   * What the chosen policy actually produces, stated before the confirm. Under
   * 'file', a row with an id and no flag of its own is left alone server-side
   * (COALESCE), so it is neither newly enabled nor newly paused.
   */
  const split = useMemo(() => {
    if (enabledPolicy === 'enable') return { enabled: valid.length, paused: 0, unchanged: 0 };
    if (enabledPolicy === 'pause') return { enabled: 0, paused: valid.length, unchanged: 0 };
    return {
      enabled: valid.filter((t) => t.isEnabled === true).length,
      paused: valid.filter((t) => t.isEnabled === false).length,
      unchanged: valid.filter((t) => typeof t.isEnabled !== 'boolean').length,
    };
  }, [valid, enabledPolicy]);

  const blocked = fileErrors.length > 0;
  const canImport = !blocked && valid.length > 0 && !importing;
  const shownErrors = showAllErrors ? invalid : invalid.slice(0, ERROR_PREVIEW_LIMIT);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
      <div className="bg-ui-background dark:bg-ui-background-dark rounded-xl shadow-xl w-full max-w-2xl max-h-[85vh] flex flex-col border border-border dark:border-border-dark">

        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-border dark:border-border-dark flex-shrink-0">
          <div className="min-w-0">
            <h2 className="text-heading-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
              Review Import
            </h2>
            <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mt-0.5 font-inter truncate">
              {fileName}
              {dialect && DIALECT_LABELS[dialect] ? ` — read as ${DIALECT_LABELS[dialect]}` : ''}
            </p>
          </div>
          <button
            onClick={onClose}
            disabled={importing}
            className="p-1.5 rounded-md hover:bg-container-grey dark:hover:bg-container-grey-dark transition-colors disabled:opacity-40"
          >
            <X className="w-5 h-5 text-text-caption dark:text-text-caption-dark" strokeWidth={1.3} />
          </button>
        </div>

        {(valid.length > 0 || invalid.length > 0) && (
          <div className="px-6 pt-4 flex-shrink-0">
            <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
              {valid.length} of {valid.length + invalid.length} rules translated
              {invalid.length > 0 && `; ${invalid.length} skipped`}
            </p>
          </div>
        )}

        {replacesFieldOrder && (
          <div className="px-6 pt-3 flex-shrink-0">
            <div className="flex items-start gap-2 rounded-md bg-container-warning-muted dark:bg-container-warning-muted-dark border border-brand-warning/20 dark:border-brand-warning-dark/20 px-3 py-2">
              <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0 text-brand-warning dark:text-brand-warning-dark" strokeWidth={1.3} />
              <p className="text-body-sm text-text-primary dark:text-text-primary-dark font-inter">
                This replaces the field execution order for this collection with the
                order in the file
                {fieldOrderCount ? ` (${fieldOrderCount} fields)` : ''}. Existing
                transformers on fields the file does not cover lose their place in
                that order and fall to the default, so they run after every field
                the file lists.
              </p>
            </div>
          </div>
        )}

        <div className="flex-1 overflow-y-auto px-6 py-4 min-h-0 space-y-4">

          {/* File-level problems block everything — the columns aren't there. */}
          {blocked && (
            <div className="px-4 py-3 rounded-lg bg-container-error-muted dark:bg-container-error-muted-dark border border-border-error dark:border-border-error-dark">
              <div className="flex items-center gap-2 mb-2">
                <AlertCircle className="w-5 h-5 text-brand-error dark:text-brand-error-dark flex-shrink-0" strokeWidth={1.3} />
                <p className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
                  This file can't be read as a transformer export
                </p>
              </div>
              <ul className="list-disc pl-9 space-y-1">
                {fileErrors.map((e) => (
                  <li key={e} className="text-body-sm text-text-primary dark:text-text-primary-dark font-inter">
                    {e}
                  </li>
                ))}
              </ul>
              <p className="text-body-xs text-text-caption dark:text-text-caption-dark font-inter mt-2 pl-9">
                Export the collection to CSV first, then edit that file — the column names have to match.
              </p>
            </div>
          )}

          {/* Summary */}
          {!blocked && (
            <div className="grid grid-cols-3 gap-3">
              <div className="rounded-lg border border-border dark:border-border-dark bg-container-grey dark:bg-container-grey-dark px-4 py-3">
                <div className="flex items-center gap-2">
                  <FilePlus2 className="w-4 h-4 text-brand-primary dark:text-brand-primary-dark" strokeWidth={1.3} />
                  <span className="text-heading-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
                    {createCount}
                  </span>
                </div>
                <p className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter mt-1">
                  new transformer{createCount !== 1 ? 's' : ''}
                </p>
              </div>

              <div className="rounded-lg border border-border dark:border-border-dark bg-container-grey dark:bg-container-grey-dark px-4 py-3">
                <div className="flex items-center gap-2">
                  <RefreshCw className="w-4 h-4 text-brand-primary dark:text-brand-primary-dark" strokeWidth={1.3} />
                  <span className="text-heading-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
                    {updateCount}
                  </span>
                </div>
                <p className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter mt-1">
                  updated in place
                </p>
              </div>

              <div className={`rounded-lg border px-4 py-3 ${
                invalid.length > 0
                  ? 'border-border-error dark:border-border-error-dark bg-container-error-muted dark:bg-container-error-muted-dark'
                  : 'border-border dark:border-border-dark bg-container-grey dark:bg-container-grey-dark'
              }`}>
                <div className="flex items-center gap-2">
                  <AlertCircle className={`w-4 h-4 ${
                    invalid.length > 0
                      ? 'text-brand-error dark:text-brand-error-dark'
                      : 'text-text-caption dark:text-text-caption-dark'
                  }`} strokeWidth={1.3} />
                  <span className="text-heading-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
                    {invalid.length}
                  </span>
                </div>
                <p className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter mt-1">
                  row{invalid.length !== 1 ? 's' : ''} skipped
                </p>
              </div>
            </div>
          )}

          {!blocked && invalid.length === 0 && valid.length > 0 && (
            <div className="px-4 py-3 rounded-lg bg-container-success-muted dark:bg-container-success-muted-dark border border-brand-success/20 dark:border-brand-success-dark/20 flex items-center gap-3">
              <CheckCircle2 className="w-5 h-5 text-brand-success dark:text-brand-success-dark flex-shrink-0" strokeWidth={1.3} />
              <p className="text-body-sm text-text-primary dark:text-text-primary-dark font-inter">
                Every row read cleanly. Nothing in this collection is deleted — rows not in the file are left as they are.
              </p>
            </div>
          )}

          {!blocked && valid.length === 0 && (
            <div className="px-4 py-3 rounded-lg bg-container-warning-muted dark:bg-container-warning-muted-dark border border-brand-warning/20 dark:border-brand-warning-dark/20 flex items-center gap-3">
              <AlertCircle className="w-5 h-5 text-brand-warning dark:text-brand-warning-dark flex-shrink-0" strokeWidth={1.3} />
              <p className="text-body-sm text-text-primary dark:text-text-primary-dark font-inter">
                No usable rows in this file — fix the problems below and try again.
              </p>
            </div>
          )}

          {/* On/off state — asked rather than assumed. A JSON import used to
              force every rule paused and a Feedonomics import used to land them
              all live, with no say either way. */}
          {!blocked && valid.length > 0 && (
            <div className="rounded-lg border border-border dark:border-border-dark px-4 py-3">
              <p className="text-body-xs font-medium uppercase tracking-wide text-text-subtitle dark:text-text-subtitle-dark font-inter mb-2.5">
                Status of imported rules
              </p>
              <div className="space-y-2">
                {ENABLED_POLICY_OPTIONS.map((option) => (
                  <label
                    key={option.value}
                    className={`flex gap-2.5 rounded-md px-2.5 py-2 cursor-pointer transition-colors ${
                      enabledPolicy === option.value
                        ? 'bg-container-info-muted dark:bg-container-info-muted-dark'
                        : 'hover:bg-container-grey dark:hover:bg-container-grey-dark'
                    }`}
                  >
                    <input
                      type="radio"
                      name="import-enabled-policy"
                      value={option.value}
                      checked={enabledPolicy === option.value}
                      onChange={() => setEnabledPolicy(option.value)}
                      disabled={importing}
                      className="mt-0.5 accent-brand-primary flex-shrink-0"
                    />
                    <span className="min-w-0">
                      <span className="block text-body-sm text-text-primary dark:text-text-primary-dark font-inter">
                        {option.label}
                      </span>
                      <span className="block text-body-xs text-text-caption dark:text-text-caption-dark font-inter mt-0.5">
                        {option.hint}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
              <p className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter mt-2.5 px-2.5">
                {[
                  `${split.enabled} enabled`,
                  `${split.paused} paused`,
                  ...(split.unchanged > 0
                    ? [`${split.unchanged} left as they are`]
                    : []),
                ].join(' · ')}
              </p>
            </div>
          )}

          {/* Per-row errors */}
          {shownErrors.length > 0 && (
            <div>
              <p className="text-body-xs font-medium uppercase tracking-wide text-text-subtitle dark:text-text-subtitle-dark font-inter mb-2">
                Skipped rows
              </p>
              <div className="space-y-1.5">
                {shownErrors.map((row) => (
                  <div
                    key={row.rowNumber}
                    className="flex gap-3 rounded-lg px-3 py-2 bg-container-error-muted/40 dark:bg-container-error-muted-dark/40"
                  >
                    <span className="text-body-sm font-mono text-text-caption dark:text-text-caption-dark flex-shrink-0 pt-px">
                      row {row.rowNumber}
                    </span>
                    <div className="min-w-0 space-y-0.5">
                      {row.errors.map((e, i) => (
                        <p
                          key={i}
                          className="text-body-sm text-text-primary dark:text-text-primary-dark font-inter break-words"
                        >
                          {e}
                        </p>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
              {!showAllErrors && invalid.length > ERROR_PREVIEW_LIMIT && (
                <button
                  onClick={() => setShowAllErrors(true)}
                  className="mt-2 text-body-sm text-brand-primary dark:text-brand-primary-dark font-inter hover:underline"
                >
                  Show {invalid.length - ERROR_PREVIEW_LIMIT} more
                </button>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-6 py-4 border-t border-border dark:border-border-dark flex-shrink-0">
          <p className="text-body-xs text-text-caption dark:text-text-caption-dark font-inter">
            {invalid.length > 0 && valid.length > 0
              ? `${invalid.length} row${invalid.length !== 1 ? 's' : ''} will be skipped`
              : 'Rows missing from the file are never deleted'}
          </p>
          <div className="flex gap-3">
            <Button variant="secondary" onClick={onClose} disabled={importing}>
              Cancel
            </Button>
            <Button
              variant="primary"
              onClick={() => onConfirm(valid, enabledPolicy)}
              disabled={!canImport}
              leftIcon={importing ? <Loader2 className="w-4 h-4 animate-spin" strokeWidth={1.3} /> : undefined}
            >
              {importing ? 'Importing…' : `Import ${valid.length} rule${valid.length !== 1 ? 's' : ''}`}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default ImportPreviewModal;
