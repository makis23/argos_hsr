// apps/client/src/modules/dev-tools/feed-data-tool/components/ExportsTab.tsx

import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Plus, Loader2, Play, Trash2, MoreVertical,
  Upload, Info, Pencil, X, Settings2, Filter, Copy, FileUp,
} from 'lucide-react';
import ExportExclusionsModal from './ExportExclusionsModal';
import env from '@/config/env';
import { Button, Badge } from '@/components/ui';
import AttributeMappingModal from './AttributeMappingModal';
import FileColumnMappingModal from './FileColumnMappingModal';
import RowScheduleSubCard from './RowScheduleSubCard';
import RowActionsMenu from './RowActionsMenu';
import FileDestinationForm, { EMPTY_FILE_DESTINATION } from './FileDestinationForm';
import { splitHostPort } from '@argos/types';

import type {
  FeedExport,
  FeedExportConfig,
  GMCDestinationConfig,
  FileDestinationConfig,
  AttributeMappingConfig,
  AttributeMappingEntry,
  HostedSftpCredentials,
} from '@argos/types';
// ─── Types ───────────────────────────────────────────────────────────────────

const EXCLUSION_OP_LABELS: Record<string, string> = {
  equals: 'equals',
  not_equals: 'does not equal',
  contains: 'contains',
  not_contains: 'does not contain',
  begins_with: 'begins with',
  ends_with: 'ends with',
  is_empty: 'is empty',
  is_not_empty: 'is not empty',
  greater_than: '>',
  less_than: '<',
  greater_than_or_equal: '≥',
  less_than_or_equal: '≤',
  str_len_greater_than: 'length >',
  str_len_less_than: 'length <',
  str_len_equals: 'length =',
  date_within_last_days: 'date within last (days)',
  date_older_than_days: 'date older than (days)',
  date_before: 'date <',
  date_after: 'date >',
  date_equals: 'date =',
  is_valid_date: 'is valid date',
  is_invalid_date: 'is invalid date',
};

const EXCLUSION_NO_VALUE = new Set(['is_empty', 'is_not_empty', 'is_valid_date', 'is_invalid_date']);
 

interface ExportsTabProps {
  collectionId: number;
  /** Opens the Merchant Center comparison for a GMC export. */
  onOpenComparison?: (exp: FeedExport) => void;
}

type Destination = 'gmc' | 'file';

const DESTINATION_LABELS: Record<Destination, string> = {
  gmc: 'Google Merchant Center',
  file: 'File (FTP/SFTP)',
};

const DESTINATION_ICONS: Record<Destination, React.ReactNode> = {
  gmc: (
    <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none">
      <rect width="24" height="24" rx="4" fill="#4285F4" />
      <path d="M12 6L6 10v4l6 4 6-4v-4l-6-4z" fill="white" />
      <path d="M12 14l-6-4v4l6 4v-4z" fill="#34A853" />
      <path d="M12 14l6-4v4l-6 4v-4z" fill="#FBBC04" />
    </svg>
  ),
  file: <FileUp className="w-5 h-5 text-brand-primary dark:text-brand-primary-dark" strokeWidth={1.3} />,
};

// ─── Helpers ─────────────────────────────────────────────────────────────────






function summarizeExclusionLeaf(c: any): string {
  if (!c || typeof c !== 'object' || !('field' in c)) return '';
  const op = EXCLUSION_OP_LABELS[c.operator] ?? c.operator;
  if (EXCLUSION_NO_VALUE.has(c.operator)) return `${c.field} ${op}`;
  return `${c.field} ${op} ${c.value ?? ''}`.trim();
}
 
function summarizeExportFilter(
  raw: unknown
): { logic: 'AND' | 'OR'; items: string[] } | null {
  if (!raw) return null;
  let filter: any = raw;
  if (typeof filter === 'string') {
    try { filter = JSON.parse(filter); } catch { return null; }
  }
  if (!filter || typeof filter !== 'object') return null;
  if (filter.logic === 'ALWAYS') return null;
 
  if ('logic' in filter && Array.isArray(filter.conditions)) {
    const items = filter.conditions.map(summarizeExclusionLeaf).filter(Boolean);
    if (items.length === 0) return null;
    return { logic: filter.logic === 'OR' ? 'OR' : 'AND', items };
  }
  if ('field' in filter) {
    const t = summarizeExclusionLeaf(filter);
    return t ? { logic: 'AND', items: [t] } : null;
  }
  return null;
}
 


function parseDestConfig(
  raw: FeedExportConfig | GMCDestinationConfig | FileDestinationConfig | string | null
): GMCDestinationConfig | FileDestinationConfig | null {
  if (!raw) return null;
  if (typeof raw === 'string') {
    try { return JSON.parse(raw); } catch { return null; }
  }

  return raw as GMCDestinationConfig | FileDestinationConfig;
}

function asFileConfig(exp: FeedExport): FileDestinationConfig | null {
  if (exp.destination !== 'file') return null;
  return parseDestConfig(exp.destination_config as any) as FileDestinationConfig | null;
}

const EMPTY_ATTRIBUTE_MAPPING: AttributeMappingConfig = { mappings: [], productDetails: [] };

/**
 * `feed_export.attribute_mapping` holds the full { mappings, productDetails }
 * config; rows saved before productDetails existed hold a bare
 * AttributeMappingEntry[]. It is a MySQL json column so it normally arrives
 * decoded, but a projection cast to CHAR still arrives as a string — all three
 * shapes have to be normalized here. Treating the object shape as empty is
 * what made every configured export read as "Not configured".
 */
function parseAttributeMapping(
  raw: AttributeMappingConfig | AttributeMappingEntry[] | string | null
): AttributeMappingConfig {
  if (!raw) return EMPTY_ATTRIBUTE_MAPPING;

  let value: unknown = raw;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed === '') return EMPTY_ATTRIBUTE_MAPPING;
    try { value = JSON.parse(trimmed); } catch { return EMPTY_ATTRIBUTE_MAPPING; }
  }

  if (Array.isArray(value)) {
    return { mappings: value as AttributeMappingEntry[], productDetails: [] };
  }
  if (!value || typeof value !== 'object') return EMPTY_ATTRIBUTE_MAPPING;

  const config = value as Partial<AttributeMappingConfig>;
  return {
    mappings: Array.isArray(config.mappings) ? config.mappings : [],
    productDetails: Array.isArray(config.productDetails) ? config.productDetails : [],
  };
}

function formatDate(dateStr: string | null): string {
  if (!dateStr) return 'Never';
  const d = new Date(dateStr);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

// ─── Main Component ─────────────────────────────────────────────────────────

const ExportsTab: React.FC<ExportsTabProps> = ({ collectionId, onOpenComparison }) => {
  const [exports, setExports] = useState<FeedExport[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAddModal, setShowAddModal] = useState(false);


  const [freshnessByExportId, setFreshnessByExportId] = useState<Record<number, string | null>>({});
 
  const [mappingExport, setMappingExport] = useState<FeedExport | null>(null);
  const [editingExport, setEditingExport] = useState<FeedExport | null>(null);
  const [copySourceExport, setCopySourceExport] = useState<FeedExport | null>(null);
  const [exclusionsExport, setExclusionsExport] = useState<FeedExport | null>(null);


  // last_materialized_at lives on feed_collection_lock, so it is the same for
  // every export in this tab — the tab only ever renders one collection. One
  // fetch therefore answers for all rows.
  useEffect(() => {
    if (exports.length === 0) return;
    (async () => {
      try {
        const res = await fetch(
          `${env.API_URL}/api/dev-tools/feed-data-tool/exports/${exports[0]!.id}/freshness`,
          { credentials: 'include' }
        );
        const json = await res.json();
        if (json.success) {
          const map: Record<number, string | null> = {};
          for (const exp of exports) {
            map[exp.id] = json.data?.lastMaterializedAt ?? null;
          }
          setFreshnessByExportId(map);
        }
      } catch (e) {
        console.error('Failed to fetch export freshness:', e);
      }
    })();
  }, [exports]);







  // ── Fetch ──────────────────────────────────────────────────────────────────

  const fetchExports = useCallback(async () => {
    try {
      const res = await fetch(
        `${env.API_URL}/api/dev-tools/feed-data-tool/collections/${collectionId}/exports`,
        { credentials: 'include' }
      );
      const json = await res.json();
      if (json.success) setExports(json.data);
    } catch (e) {
      console.error('Failed to fetch exports:', e);
    } finally {
      setLoading(false);
    }
  }, [collectionId]);

  useEffect(() => { fetchExports(); }, [fetchExports]);



useEffect(() => {
  const timer = setInterval(() => {
    fetchExports();
  }, 60_000);
  return () => clearInterval(timer);
}, [fetchExports]);









  // ── Delete ─────────────────────────────────────────────────────────────────

  const handleDelete = useCallback(async (exportId: number) => {
    if (!confirm('Delete this export destination? This cannot be undone.')) return;
    try {
      await fetch(`${env.API_URL}/api/dev-tools/feed-data-tool/exports/${exportId}`, {
        method: 'DELETE',
        credentials: 'include',
      });
      fetchExports();
    } catch (e) {
      console.error('Failed to delete export:', e);
    }
  }, [fetchExports]);

  // ── Render ─────────────────────────────────────────────────────────────────

  if (loading) {
    return (
      <div className="flex items-center justify-center h-40">
        <Loader2 className="w-6 h-6 animate-spin text-brand-primary dark:text-brand-primary-dark" />
      </div>
    );
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <div>
          <h2 className="text-body-md font-medium font-inter text-text-primary dark:text-text-primary-dark">
            Exports
          </h2>
          <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mt-0.5 font-inter">
            Push your transformed feed to external destinations
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            leftIcon={<Play className="w-4 h-4" strokeWidth={1.3} />}
            onClick={async () => {
              const res = await fetch(
                `${env.API_URL}/api/dev-tools/feed-data-tool/collections/${collectionId}/exports/run-all`,
                { method: 'POST', credentials: 'include' }
              );
              const json = await res.json();
              if (json.success) {
                const enqueued = json.data.filter((r: any) => r.enqueued).length;
                alert(`Enqueued ${enqueued} export run(s). Track them in the Runs tab.`);
              }
            }}
          >
            Run All Exports
          </Button>
          <Button
            variant="primary"
            size="sm"
            leftIcon={<Plus className="w-4 h-4" strokeWidth={1.3} />}
            onClick={() => setShowAddModal(true)}
          >
            Add Export
          </Button>
        </div>
      </div>

      {exports.length === 0 ? (
        <EmptyState onAdd={() => setShowAddModal(true)} />
      ) : (
        <div className="border border-border dark:border-border-dark rounded-lg overflow-visible">
          <table className="w-full">
            <thead>
          
<tr className="border-b border-border dark:border-border-dark bg-container-grey dark:bg-container-grey-dark">
  <th className="text-left px-4 py-2.5 text-body-xs font-medium text-text-caption dark:text-text-caption-dark uppercase tracking-wide font-inter">Name</th>
  <th className="text-left px-4 py-2.5 text-body-xs font-medium text-text-caption dark:text-text-caption-dark uppercase tracking-wide font-inter">Destination</th>
  <th className="text-left px-4 py-2.5 text-body-xs font-medium text-text-caption dark:text-text-caption-dark uppercase tracking-wide font-inter">Mapping</th>
  <th className="text-left px-4 py-2.5 text-body-xs font-medium text-text-caption dark:text-text-caption-dark uppercase tracking-wide font-inter">Exclusions</th>
  <th className="text-left px-4 py-2.5 text-body-xs font-medium text-text-caption dark:text-text-caption-dark uppercase tracking-wide font-inter">Status</th>
  <th className="text-left px-4 py-2.5 text-body-xs font-medium text-text-caption dark:text-text-caption-dark uppercase tracking-wide font-inter">Last Run</th>
  <th className="text-right px-4 py-2.5 text-body-xs font-medium text-text-caption dark:text-text-caption-dark uppercase tracking-wide font-inter">Actions</th>
</tr>
            </thead>
            <tbody>
          {exports.map(exp => (
                <ExportRow
                  key={exp.id}
                  exp={exp}
                  lastMaterializedAt={freshnessByExportId[exp.id] ?? null}
                  onDelete={() => handleDelete(exp.id)}
                  onUpdate={fetchExports}
                  onOpenMapping={() => setMappingExport(exp)}
                  onOpenExclusions={() => setExclusionsExport(exp)}
                  onEdit={() => setEditingExport(exp)}
                  onCopy={() => setCopySourceExport(exp)}
                  onOpenComparison={onOpenComparison}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Add/Edit/Copy Export Modal */}
      {(showAddModal || editingExport || copySourceExport) && (
        <AddExportModal
          collectionId={collectionId}
          exp={editingExport}
          copyFrom={copySourceExport}
          onClose={() => {
            setShowAddModal(false);
            setEditingExport(null);
            setCopySourceExport(null);
          }}
          onSuccess={(createdExport) => {
            const wasNewExport = !editingExport && !copySourceExport;
            setShowAddModal(false);
            setEditingExport(null);
            setCopySourceExport(null);
            fetchExports();
            // A brand-new export has no attribute mapping, and without one it
            // pushes nothing. Prompt for it straight away rather than leaving
            // the user to find the Mapping action on the row. A copy already
            // carries its source's mapping over, so it is not prompted.
            if (wasNewExport && createdExport) setMappingExport(createdExport);
          }}
        />
      )}

      {/* Attribute Mapping Modal */}
    
      {mappingExport && mappingExport.destination === 'file' && (
        <FileColumnMappingModal
          exp={mappingExport}
          collectionId={collectionId}
          onClose={() => setMappingExport(null)}
          onSave={() => fetchExports()}
        />
      )}
      {mappingExport && mappingExport.destination !== 'file' && (
        <AttributeMappingModal
          exportId={mappingExport.id}
          collectionId={collectionId}
          exportName={mappingExport.name}
          onClose={() => setMappingExport(null)}
          onSave={() => fetchExports()}
        />
      )}

      {exclusionsExport && (
        <ExportExclusionsModal
          exportId={exclusionsExport.id}
          collectionId={collectionId}
          exportName={exclusionsExport.name}
          onClose={() => setExclusionsExport(null)}
          onSave={() => fetchExports()}
        />
      )}
    </div>
  );
};

// ─── Empty State ────────────────────────────────────────────────────────────

const EmptyState: React.FC<{ onAdd: () => void }> = ({ onAdd }) => (
  <div className="flex flex-col items-center justify-center h-64 text-center">
    <div className="w-12 h-12 rounded-full bg-container-grey dark:bg-container-grey-dark flex items-center justify-center mb-4">
      <Upload className="w-6 h-6 text-text-caption dark:text-text-caption-dark" strokeWidth={1.3} />
    </div>
    <h3 className="text-body-md font-medium mb-1 font-inter text-text-primary dark:text-text-primary-dark">
      No exports configured
    </h3>
    <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter mb-4">
      Add an export destination to push your transformed feed to Google Merchant Center.
    </p>
    <Button variant="primary" size="sm" leftIcon={<Plus className="w-4 h-4" strokeWidth={1.3} />} onClick={onAdd}>
      Add Export
    </Button>
  </div>
);

// ─── Export Row ──────────────────────────────────────────────────────────────

interface ExportRowProps {
  exp: FeedExport;
  /** Collection-scoped materialize timestamp; null until the fetch resolves. */
  lastMaterializedAt: string | null;
  onDelete: () => void;
  onUpdate: () => void;
  onOpenMapping: () => void;
  onOpenExclusions: () => void;
  onEdit: () => void;
  onCopy: () => void;
  onOpenComparison?: (exp: FeedExport) => void;
}



const ExportRow: React.FC<ExportRowProps> = ({ exp, lastMaterializedAt, onDelete, onUpdate, onOpenMapping, onOpenExclusions, onEdit, onCopy, onOpenComparison }) => {
  const [isOpen, setIsOpen] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
 
  const config = parseDestConfig(exp.destination_config);
  const fileConfig = asFileConfig(exp);
  const gmcConfig = fileConfig ? null : (config as GMCDestinationConfig | null);
  const attributeMapping = parseAttributeMapping(exp.attribute_mapping);
  const mappingCount = attributeMapping.mappings.length;
  const productDetailCount = attributeMapping.productDetails.length;
  const fileColumnCount = fileConfig?.columns?.length ?? 0;
  // Product details alone are a valid mapping (the push builds a payload from
  // them), so they count towards "configured" just like the flat mappings do.
  const mappingLabel = fileConfig
    ? (fileColumnCount > 0 ? `${fileColumnCount} column${fileColumnCount !== 1 ? 's' : ''}` : '')
    : [
        mappingCount > 0 ? `${mappingCount} field${mappingCount !== 1 ? 's' : ''}` : null,
        productDetailCount > 0
          ? `${productDetailCount} detail${productDetailCount !== 1 ? 's' : ''}`
          : null,
      ].filter(Boolean).join(' · ');
  const exclusion = summarizeExportFilter((exp as any).export_filter);
 
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) setIsOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);
 
  const statusBadge = () => {
    switch (exp.status) {
      case 'completed':
        return <Badge variant="success">Completed</Badge>;
      case 'failed':
        return <Badge variant="error">Failed</Badge>;
      case 'running':
        return <Badge variant="info">Running</Badge>;
      default:
        return <Badge variant="neutral">Idle</Badge>;
    }
  };
 
  return (
    <>
      <tr className={`hover:bg-container-grey dark:hover:bg-container-grey-dark ${(exp as any).is_enabled === 0 ? 'opacity-50 border-b border-border dark:border-border-dark' : ''}`}>
        <td className="px-4 py-3">
          <span className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
            {exp.name}
          </span>
          <p className="text-body-xs text-text-caption dark:text-text-caption-dark font-inter font-mono">
            {fileConfig
              ? <>{fileConfig.filePath || '—'}{fileConfig.host ? ` · ${fileConfig.host}:${fileConfig.port}` : ''}</>
              : <>{gmcConfig?.merchantId || '—'}{gmcConfig?.dataSourceId ? ` · DS: ${gmcConfig.dataSourceId}` : ''}</>}
          </p>
        </td>
        <td className="px-4 py-3">
          <div className="flex items-center gap-2">
            {DESTINATION_ICONS[exp.destination as Destination]}
            <span className="text-body-sm text-text-primary dark:text-text-primary-dark font-inter">
              {DESTINATION_LABELS[exp.destination as Destination] || exp.destination}
            </span>
          </div>
        </td>
        <td className="px-4 py-3">
          <button
            onClick={onOpenMapping}
            className="flex items-center gap-1.5 text-body-sm font-inter hover:underline transition-colors"
          >
            <Settings2 className="w-3.5 h-3.5" strokeWidth={1.3} />
            {mappingLabel ? (
              <span className="text-brand-primary dark:text-brand-primary-dark">
                {mappingLabel}
              </span>
            ) : (
              <span className="text-brand-warning dark:text-brand-warning-dark">Not configured</span>
            )}
          </button>
        </td>
        <td className="px-4 py-3 max-w-[16rem]">
          {exclusion ? (
            <button
              onClick={onOpenExclusions}
              className="flex items-start gap-1.5 text-left group"
              title={exclusion.items.join(`  ${exclusion.logic}  `)}
            >
              <Filter className="w-3.5 h-3.5 mt-0.5 text-icon-primary dark:text-icon-primary-dark flex-shrink-0" strokeWidth={1.3} />
              <span className="flex flex-col gap-0.5 min-w-0">
                {exclusion.items.slice(0, 2).map((t, i) => (
                  <span
                    key={i}
                    className="text-body-xs text-text-primary dark:text-text-primary-dark font-inter font-mono leading-tight truncate group-hover:underline"
                  >
                    {i > 0 && (
                      <span className="text-text-caption dark:text-text-caption-dark font-sans">
                        {exclusion.logic}{' '}
                      </span>
                    )}
                    {t}
                  </span>
                ))}
                {exclusion.items.length > 2 && (
                  <span className="text-body-xs text-text-caption dark:text-text-caption-dark font-inter">
                    +{exclusion.items.length - 2} more
                  </span>
                )}
              </span>
            </button>
          ) : (
            <button
              onClick={onOpenExclusions}
              className="flex items-center gap-1.5 text-body-xs text-text-caption dark:text-text-caption-dark font-inter hover:underline"
            >
              <Filter className="w-3.5 h-3.5" strokeWidth={1.3} />
              None
            </button>
          )}
        </td>
        <td className="px-4 py-3">
          <div className="flex items-center gap-2">
            {statusBadge()}
            {exp.last_run_items > 0 && (
              <span className="text-body-xs text-text-caption dark:text-text-caption-dark font-inter">
                {exp.last_run_items.toLocaleString()} items
              </span>
            )}
            {exp.last_run_errors > 0 && (
              <button
                onClick={() => setShowErrors(!showErrors)}
                className="text-body-xs text-brand-error dark:text-brand-error-dark hover:underline font-inter"
              >
                {exp.last_run_errors} errors
              </button>
            )}
          </div>
        </td>
        <td className="px-4 py-3">
          <span className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
            {formatDate(exp.last_run_at)}
          </span>
        </td>
        <td className="px-4 py-3">
          <div className="flex items-center justify-end gap-1">
            <RowActionsMenu
              kind="export"
              rowId={exp.id}
              rowName={exp.name}
              disabled={(exp as any).is_enabled === 0}
              destination={exp.destination}
              fileFormat={fileConfig?.format}
              onCompare={onOpenComparison ? () => onOpenComparison(exp) : undefined}
              onTriggered={({ alreadyRunning }) => {
                if (alreadyRunning) { alert('Already running.'); return; }
                onUpdate();
              }}
            />
            <div className="relative" ref={dropdownRef}>
              <button
                onClick={(e) => { e.stopPropagation(); setIsOpen(!isOpen); }}
                className="p-1.5 rounded-md hover:bg-ui-background dark:hover:bg-ui-background-dark text-text-caption dark:text-text-caption-dark transition-colors"
              >
                <MoreVertical className="w-4 h-4" strokeWidth={1.3} />
              </button>
              {isOpen && (
                <div className="absolute right-0 top-full mt-1 z-50 w-44 bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-lg shadow-lg py-1">
                  <button
                    onClick={() => { onEdit(); setIsOpen(false); }}
                    className="flex items-center gap-2 w-full px-3 py-2 text-body-sm text-text-primary dark:text-text-primary-dark hover:bg-container-grey dark:hover:bg-container-grey-dark font-inter"
                  >
                    <Pencil className="w-3.5 h-3.5" strokeWidth={1.3} /> Edit
                  </button>
                  <button
                    onClick={() => { onOpenMapping(); setIsOpen(false); }}
                    className="flex items-center gap-2 w-full px-3 py-2 text-body-sm text-text-primary dark:text-text-primary-dark hover:bg-container-grey dark:hover:bg-container-grey-dark font-inter"
                  >
                    <Settings2 className="w-3.5 h-3.5" strokeWidth={1.3} /> {exp.destination === 'file' ? 'Field Mapping' : 'Attribute Mapping'}
                  </button>
                  <button
                    onClick={() => { onOpenExclusions(); setIsOpen(false); }}
                    className="flex items-center gap-2 w-full px-3 py-2 text-body-sm text-text-primary dark:text-text-primary-dark hover:bg-container-grey dark:hover:bg-container-grey-dark font-inter"
                  >
                    <Filter className="w-3.5 h-3.5" strokeWidth={1.3} /> Exclusions
                  </button>
                  <button
                    onClick={() => { onCopy(); setIsOpen(false); }}
                    className="flex items-center gap-2 w-full px-3 py-2 text-body-sm text-text-primary dark:text-text-primary-dark hover:bg-container-grey dark:hover:bg-container-grey-dark font-inter"
                  >
                    <Copy className="w-3.5 h-3.5" strokeWidth={1.3} /> Copy Export
                  </button>
                  <button
                    onClick={() => { onDelete(); setIsOpen(false); }}
                    className="flex items-center gap-2 w-full px-3 py-2 text-body-sm text-brand-error dark:text-brand-error-dark hover:bg-container-grey dark:hover:bg-container-grey-dark font-inter"
                  >
                    <Trash2 className="w-3.5 h-3.5" strokeWidth={1.3} /> Delete
                  </button>
                </div>
              )}
            </div>
          </div>
        </td>
      </tr>
      {(exp as any).is_enabled !== 0 && (
        <tr>
          <td colSpan={7} className="p-0 border-b border-border dark:border-border-dark">
            <RowScheduleSubCard
              kind="export"
              rowId={exp.id}
              destination={exp.destination}
              destinationConfig={exp.destination === 'file' ? exp.destination_config : undefined}
              schedule={{
                isScheduleEnabled: !!(exp as any).is_schedule_enabled,
                frequencyHours: (exp as any).frequency_hours ?? null,
                anchorTime: (exp as any).anchor_time ?? null,
                timezone: (exp as any).timezone ?? 'UTC',
                nextRunAt: (exp as any).next_run_at ?? null,
                lastRunAt: (exp as any).last_run_at ?? null,
                lastRunStatus: (exp as any).last_run_status ?? null,
                lastRunDurationMs: (exp as any).last_run_duration_ms ?? null,
                lastRunError: (exp as any).last_run_error ?? null,
              }}
              freshness={{ lastMaterializedAt }}
              deltaSummary={{
                upserted: null,
                deleted: null,
                unchanged: null,
              }}
              onSaved={onUpdate}
            />
          </td>
        </tr>
      )}
      {showErrors && exp.last_error && (
        <tr>
          <td colSpan={7} className="px-4 py-3 bg-container-error-muted/30 dark:bg-container-error-muted-dark/30">
            <pre className="text-body-xs text-brand-error dark:text-brand-error-dark font-mono whitespace-pre-wrap max-h-40 overflow-y-auto">
              {exp.last_error}
            </pre>
          </td>
        </tr>
      )}
    </>
  );
};
// ─── Add Export Modal ────────────────────────────────────────────────────────

interface AddExportModalProps {
  collectionId: number;
  /** Set in edit mode — the export being edited. */
  exp?: FeedExport | null;
  /**
   * Set in copy mode — the export being duplicated. Its destination config
   * prefills the form; attribute mapping, exclusions and schedule are carried
   * over server-side when the copy is saved.
   */
  copyFrom?: FeedExport | null;
  onClose: () => void;
  /**
   * Receives the created export in create mode so the caller can follow up on
   * it; called with nothing in edit and copy mode.
   */
  onSuccess: (createdExport?: FeedExport) => void;
}

const COUNTRY_CURRENCY_DEFAULTS: Record<string, string> = {
  US: 'USD', CA: 'CAD', GB: 'GBP', AU: 'AUD', DE: 'EUR', FR: 'EUR',
  MX: 'MXN', BR: 'BRL', JP: 'JPY', ES: 'EUR', IT: 'EUR', NL: 'EUR',
};

const AddExportModal: React.FC<AddExportModalProps> = ({
  collectionId,
  exp,
  copyFrom,
  onClose,
  onSuccess,
}) => {
  const isEditMode = !!exp;
  const isCopyMode = !exp && !!copyFrom;

  const actionVerb = isEditMode ? 'update' : isCopyMode ? 'copy' : 'create';

  /** The export the form is seeded from — the one being edited, or copied. */
  const sourceExport = exp ?? copyFrom ?? null;

  // Parse the existing destination_config when editing or copying
  const existingConfig: GMCDestinationConfig | null = (() => {
    if (!sourceExport?.destination_config) return null;
    if (typeof sourceExport.destination_config === 'string') {
      try { return JSON.parse(sourceExport.destination_config); } catch { return null; }
    }
    return sourceExport.destination_config as GMCDestinationConfig;
  })();

  const [name, setName] = useState(
    isCopyMode ? `${copyFrom!.name} (copy)` : (exp?.name ?? '')
  );
  const [destination, setDestination] = useState<Destination>(
    (sourceExport?.destination as Destination) ?? 'gmc'
  );

  // The GMC useState initialisers must not seed from a file export's config —
  // its shape is entirely different (host/port/username vs merchantId/etc).
  const gmcExisting = sourceExport?.destination === 'file' ? null : existingConfig;

  const [merchantId, setMerchantId] = useState(gmcExisting?.merchantId ?? '');
  const [dataSourceId, setDataSourceId] = useState(gmcExisting?.dataSourceId ?? '');
  const [contentLanguage, setContentLanguage] = useState(gmcExisting?.contentLanguage ?? 'en');
  const [targetCountry, setTargetCountry] = useState(gmcExisting?.targetCountry ?? 'US');
  const [feedLabel, setFeedLabel] = useState(gmcExisting?.feedLabel ?? 'US');
  const [channel, setChannel] = useState(gmcExisting?.channel ?? 'online');
  const [currency, setCurrency] = useState(gmcExisting?.currency ?? 'USD');
  const [weightUnit, setWeightUnit] = useState<'lb' | 'oz' | 'kg' | 'g'>(
    gmcExisting?.weightUnit ?? 'lb'
  );
  const [dimensionUnit, setDimensionUnit] = useState<'in' | 'cm'>(
    gmcExisting?.dimensionUnit ?? 'in'
  );
  const [reconcileDeletes, setReconcileDeletes] = useState(gmcExisting?.reconcileDeletes === true);
  const [fileConfig, setFileConfig] = useState<FileDestinationConfig>(() => {
    if (sourceExport?.destination !== 'file' || !existingConfig) return EMPTY_FILE_DESTINATION;
    const seeded = { ...EMPTY_FILE_DESTINATION, ...(existingConfig as unknown as FileDestinationConfig) };
    // Copying a hosted export must never show (or carry forward) the source's
    // login — a fresh one is minted server-side on save. Blank them here so
    // the form never displays another export's live credentials.
    if (isCopyMode && seeded.protocol === 'statbid_sftp') {
      return { ...seeded, username: '', password: '' };
    }
    return seeded;
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleCountryChange = (country: string) => {
    setTargetCountry(country);
    setFeedLabel(country);
    const defaultCurrency = COUNTRY_CURRENCY_DEFAULTS[country] || 'USD';
    setCurrency(defaultCurrency);
    if (['US', 'GB'].includes(country)) {
      setWeightUnit('lb');
      setDimensionUnit('in');
    } else {
      setWeightUnit('kg');
      setDimensionUnit('cm');
    }
  };

  const handleSave = async () => {
    if (!name.trim()) { setError('Name is required'); return; }

    let destinationConfig: GMCDestinationConfig | FileDestinationConfig;
    if (destination === 'file') {
      const { host, port } = splitHostPort(fileConfig.host, fileConfig.port);
      // A copy of a hosted export starts with a blank username/password (see
      // the fileConfig initializer) — a fresh login is minted below, so those
      // fields aren't required from the form in that case.
      const isHostedCopy = isCopyMode && fileConfig.protocol === 'statbid_sftp';
      if (!host) { setError('Host is required'); return; }
      if (!isHostedCopy && !fileConfig.username.trim()) { setError('Username is required'); return; }
      if (!isHostedCopy && !fileConfig.password) { setError('Password is required'); return; }
      if (!fileConfig.filePath.trim() || fileConfig.filePath.trim().endsWith('/')) { setError('File name is required'); return; }
      destinationConfig = { ...fileConfig, host, port, username: fileConfig.username.trim(), filePath: fileConfig.filePath.trim() };

      // A copy of a hosted export must never share its source's login — mint
      // a fresh username/password before the request body is built.
      if (isCopyMode && destinationConfig.protocol === 'statbid_sftp') {
        setSaving(true);
        setError(null);
        try {
          const res = await fetch(`${env.API_URL}/api/dev-tools/feed-data-tool/file-destination/hosted-credentials`, {
            method: 'POST',
            credentials: 'include',
          });
          const json = await res.json();
          if (!json.success) throw new Error(json.error || 'Failed to generate hosted credentials for the copy');
          const creds = json.data as HostedSftpCredentials;
          destinationConfig = {
            ...destinationConfig,
            host: creds.host,
            port: creds.port,
            username: creds.username,
            password: creds.password,
            sshPublicKey: undefined,
          };
        } catch (e) {
          setError(e instanceof Error ? e.message : 'Failed to generate hosted credentials for the copy');
          setSaving(false);
          return;
        }
      }
    } else {
      if (!merchantId.trim()) { setError('Merchant ID is required'); return; }
      if (!dataSourceId.trim()) { setError('Data Source ID is required'); return; }
      destinationConfig = {
        merchantId: merchantId.trim(),
        dataSourceId: dataSourceId.trim(),
        contentLanguage,
        targetCountry,
        feedLabel,
        channel,
        currency,
        weightUnit,
        dimensionUnit,
        reconcileDeletes,
      };

      // Editing where products land in Merchant Center: say what happens to the
      // ones already there before saving. The server clears pushed state on a
      // Merchant ID / Data Source change, so the next run sends the full feed.
      if (isEditMode && gmcExisting) {
        const retargeted =
          (gmcExisting.merchantId ?? '').trim() !== destinationConfig.merchantId ||
          (gmcExisting.dataSourceId ?? '').trim() !== destinationConfig.dataSourceId;
        const relabeled =
          (gmcExisting.feedLabel ?? '') !== feedLabel ||
          (gmcExisting.contentLanguage ?? '') !== contentLanguage;
        const notes: string[] = [];
        if (retargeted) {
          notes.push(
            'You are changing the Merchant ID or Data Source ID. The next run will send the full feed to the new data source. ' +
            'Products already in the old data source are not removed.'
          );
        }
        if (relabeled) {
          notes.push(
            'You are changing the feed label or content language. Products under the old label or language stay in Merchant Center, ' +
            'and "Remove products no longer in the feed" will not clean them up.'
          );
        }
        if (notes.length > 0 && !window.confirm(`${notes.join('\n\n')}\n\nSave these changes?`)) return;
      }
    }

    setSaving(true);
    setError(null);

    try {
      // A new file export seeds its columns from the chosen preset.
      if (destination === 'file' && !isEditMode && !isCopyMode && fileConfig.columns.length === 0) {
        const presetRes = await fetch(
          `${env.API_URL}/api/dev-tools/feed-data-tool/collections/${collectionId}/file-column-preset?preset=${encodeURIComponent(fileConfig.mappingPreset)}`,
          { credentials: 'include' }
        );
        const presetJson = await presetRes.json();
        if (!presetJson.success) throw new Error(presetJson.error || 'Failed to load mapping preset');
        destinationConfig = { ...(destinationConfig as FileDestinationConfig), columns: presetJson.data };
      }

      const url = isEditMode
        ? `${env.API_URL}/api/dev-tools/feed-data-tool/exports/${exp!.id}`
        : isCopyMode
          ? `${env.API_URL}/api/dev-tools/feed-data-tool/exports/${copyFrom!.id}/copy`
          : `${env.API_URL}/api/dev-tools/feed-data-tool/collections/${collectionId}/exports`;

      const body = isEditMode || isCopyMode
        ? { name: name.trim(), destinationConfig }
        : { name: name.trim(), destination, destinationConfig };

      const res = await fetch(url, {
        method: isEditMode ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || `Failed to ${actionVerb} export`);
      onSuccess(isEditMode || isCopyMode ? undefined : (json.data as FeedExport));
    } catch (e) {
      setError(e instanceof Error ? e.message : `Failed to ${actionVerb} export`);
    } finally {
      setSaving(false);
    }
  };

  const inputClass = "w-full px-3 py-2 text-body-sm text-text-primary dark:text-text-primary-dark bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-md focus:outline-none focus:ring-2 focus:ring-brand-primary font-inter";
  const labelClass = "block text-body-sm font-medium text-text-primary dark:text-text-primary-dark mb-1.5 font-inter";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-xl w-full max-w-lg mx-4 border border-border dark:border-border-dark max-h-[90vh] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-border dark:border-border-dark flex-shrink-0">
          <h3 className="text-heading-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
            {isEditMode ? 'Edit Export Destination' : isCopyMode ? 'Copy Export Destination' : 'Add Export Destination'}
          </h3>
          <button onClick={onClose} className="p-1 rounded-md hover:bg-container-grey dark:hover:bg-container-grey-dark">
            <X className="w-5 h-5 text-text-caption dark:text-text-caption-dark" strokeWidth={1.3} />
          </button>
        </div>

        {/* Body */}
        <div className="px-6 py-5 space-y-4 overflow-y-auto flex-1">
          {/* Destination picker */}
          <div>
            <label className={labelClass}>Destination</label>
            <div className="grid grid-cols-2 gap-3">
              {(['gmc', 'file'] as Destination[]).map(d => {
                const selected = destination === d;
                const locked = isEditMode || isCopyMode;
                if (locked && !selected) return null;
                return (
                  <button
                    key={d}
                    type="button"
                    disabled={locked}
                    onClick={() => setDestination(d)}
                    className={`flex items-center gap-3 p-3 rounded-lg border text-left ${locked ? 'col-span-2' : ''} ${
                      selected
                        ? 'border-brand-primary dark:border-brand-primary-dark bg-container-info-muted dark:bg-container-info-muted-dark'
                        : 'border-border dark:border-border-dark hover:bg-container-grey dark:hover:bg-container-grey-dark'
                    }`}
                  >
                    {DESTINATION_ICONS[d]}
                    <div>
                      <p className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
                        {DESTINATION_LABELS[d]}
                      </p>
                      <p className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter">
                        {d === 'gmc' ? 'Merchant API v1 — full sync via API data source' : 'Upload a CSV, TSV or XML file to an SFTP, FTP or FTPS server'}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* What a copy carries over from its source */}
          {isCopyMode && (
            <div className="flex items-start gap-2 p-3 rounded-lg bg-container-info-muted dark:bg-container-info-muted-dark border border-border dark:border-border-dark">
              <Info className="w-4 h-4 mt-0.5 flex-shrink-0 text-brand-primary dark:text-brand-primary-dark" strokeWidth={1.3} />
              <p className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter">
                Attribute mapping, exclusions and schedule are copied from{' '}
                <span className="font-medium text-text-primary dark:text-text-primary-dark">{copyFrom!.name}</span>.
                The schedule starts disabled and the copy has no run history.
                {fileConfig.protocol === 'statbid_sftp' &&
                  ' New StatBid SFTP credentials will be generated when you save.'}
              </p>
            </div>
          )}

          {/* Name */}
          <div>
            <label className={labelClass}>
              Export Name <span className="text-brand-error dark:text-brand-error-dark">*</span>
            </label>
            <input
              type="text"
              placeholder={destination === 'file' ? 'e.g., New CRO partner' : 'e.g., Production GMC Feed'}
              value={name}
              onChange={e => setName(e.target.value)}
              className={inputClass}
            />
          </div>

          {destination === 'file' && (
            <FileDestinationForm
              value={fileConfig}
              onChange={setFileConfig}
              showPreset={!isEditMode && !isCopyMode}
            />
          )}

          {destination === 'gmc' && (<>
          {/* Merchant ID */}
          <div>
            <label className={`${labelClass} flex items-center gap-1`}>
              Merchant ID <span className="text-brand-error dark:text-brand-error-dark">*</span>
              <Info className="w-3.5 h-3.5 text-text-caption dark:text-text-caption-dark" />
            </label>
            <input
              type="text"
              placeholder="e.g., 5768991053"
              value={merchantId}
              onChange={e => setMerchantId(e.target.value)}
              className={`${inputClass} font-mono`}
            />
          </div>

          {/* Data Source ID */}
          <div>
            <label className={`${labelClass} flex items-center gap-1`}>
              Data Source ID <span className="text-brand-error dark:text-brand-error-dark">*</span>
              <Info className="w-3.5 h-3.5 text-text-caption dark:text-text-caption-dark" />
            </label>
            <input
              type="text"
              placeholder="e.g., 1234567890"
              value={dataSourceId}
              onChange={e => setDataSourceId(e.target.value)}
              className={`${inputClass} font-mono`}
            />
            <p className="text-xs text-text-caption dark:text-text-caption-dark mt-1.5 font-inter">
              Create an API-type data source in Merchant Center → Settings → Data sources
            </p>
          </div>

          {/* Content Language + Target Country */}
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className={labelClass}>Content Language</label>
              <select
                value={contentLanguage}
                onChange={e => setContentLanguage(e.target.value)}
                className={inputClass}
              >
                <option value="en">English (en)</option>
                <option value="es">Spanish (es)</option>
                <option value="fr">French (fr)</option>
                <option value="de">German (de)</option>
                <option value="pt">Portuguese (pt)</option>
                <option value="ja">Japanese (ja)</option>
              </select>
            </div>
            <div>
              <label className={labelClass}>Target Country</label>
              <select
                value={targetCountry}
                onChange={e => handleCountryChange(e.target.value)}
                className={inputClass}
              >
                <option value="US">United States (US)</option>
                <option value="CA">Canada (CA)</option>
                <option value="GB">United Kingdom (GB)</option>
                <option value="AU">Australia (AU)</option>
                <option value="DE">Germany (DE)</option>
                <option value="FR">France (FR)</option>
                <option value="MX">Mexico (MX)</option>
                <option value="BR">Brazil (BR)</option>
                <option value="JP">Japan (JP)</option>
              </select>
            </div>
          </div>

          {/* Feed Label + Channel */}
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className={labelClass}>Feed Label</label>
              <input
                type="text"
                value={feedLabel}
                onChange={e => setFeedLabel(e.target.value)}
                className={`${inputClass} font-mono`}
              />
              <p className="text-xs text-text-caption dark:text-text-caption-dark mt-1 font-inter">
                Usually matches Target Country
              </p>
            </div>
            <div>
              <label className={labelClass}>Channel</label>
              <select
                value={channel}
                onChange={e => setChannel(e.target.value)}
                className={inputClass}
              >
                <option value="online">Online</option>
                <option value="local">Local</option>
              </select>
            </div>
          </div>

          {/* Separator */}
          <div className="border-t border-border dark:border-border-dark pt-4">
            <p className="text-body-xs font-medium text-text-caption dark:text-text-caption-dark uppercase tracking-wide mb-3 font-inter">
              Feed Units
            </p>
          </div>

          {/* Currency + Weight + Dimension */}
          <div className="grid grid-cols-3 gap-4">
            <div>
              <label className={labelClass}>Currency</label>
              <select
                value={currency}
                onChange={e => setCurrency(e.target.value)}
                className={inputClass}
              >
                <option value="USD">USD</option>
                <option value="CAD">CAD</option>
                <option value="GBP">GBP</option>
                <option value="EUR">EUR</option>
                <option value="AUD">AUD</option>
                <option value="MXN">MXN</option>
                <option value="BRL">BRL</option>
                <option value="JPY">JPY</option>
              </select>
            </div>
            <div>
              <label className={labelClass}>Weight Unit</label>
              <select
                value={weightUnit}
                onChange={e => setWeightUnit(e.target.value as any)}
                className={inputClass}
              >
                <option value="lb">Pounds (lb)</option>
                <option value="oz">Ounces (oz)</option>
                <option value="kg">Kilograms (kg)</option>
                <option value="g">Grams (g)</option>
              </select>
            </div>
            <div>
              <label className={labelClass}>Dimension Unit</label>
              <select
                value={dimensionUnit}
                onChange={e => setDimensionUnit(e.target.value as any)}
                className={inputClass}
              >
                <option value="in">Inches (in)</option>
                <option value="cm">Centimeters (cm)</option>
              </select>
            </div>
          </div>

          {/* Delete reconciliation */}
          <div className="border-t border-border dark:border-border-dark pt-4">
            <label className="flex items-start gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={reconcileDeletes}
                onChange={e => setReconcileDeletes(e.target.checked)}
                className="w-4 h-4 mt-0.5 rounded border-border dark:border-border-dark text-brand-primary dark:text-brand-primary-dark focus:ring-brand-primary"
              />
              <span>
                <span className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
                  Remove products from Merchant Center that are no longer in the feed
                </span>
                <span className="block text-xs text-text-caption dark:text-text-caption-dark mt-1 font-inter">
                  Each run deletes any product in this data source (for this feed label and language) that this export no longer sends. Leave unchecked if anything else writes to this data source.
                </span>
              </span>
            </label>
          </div>
          </>)}

          {/* Error */}
          {error && (
            <div className="bg-container-error-muted dark:bg-container-error-muted-dark border border-border-error dark:border-border-error-dark text-brand-error dark:text-brand-error-dark px-4 py-2 rounded-lg text-body-sm font-inter">
              {error}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex justify-end gap-3 px-6 py-4 border-t border-border dark:border-border-dark flex-shrink-0">
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button variant="primary" onClick={handleSave} disabled={saving}>
            {saving ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : null}
            {isEditMode ? 'Save Changes' : isCopyMode ? 'Create Copy' : 'Create Export'}
          </Button>
        </div>
      </div>
    </div>
  );
};

export default ExportsTab;