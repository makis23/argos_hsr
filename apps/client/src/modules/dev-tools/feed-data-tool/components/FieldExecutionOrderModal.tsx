// apps/client/src/modules/dev-tools/feed-data-tool/components/FieldExecutionOrderModal.tsx

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { X, Loader2, GripVertical, Search } from 'lucide-react';
import type { FieldExecutionOrderItem } from '@argos/types';
import env from '@/config/env';
import { Button } from '@/components/ui';

import { getImportColor } from '../utils/importColors';
import { FieldSourceMap } from '../utils/fieldSources';


interface FieldExecutionOrderModalProps {
  collectionId: number;
  availableFields: string[];
  fieldSources: FieldSourceMap;
  onClose: () => void;
  onSave?: () => void;
}

const formatFieldName = (field: string): string => {
  const match = field.match(/^import_\d+_(.+)$/);
  if (match && match[1]) return match[1];
  return field;
};

/**
 * How a field name is compared here, and it has to be the same notion of
 * sameness the ranks are stored under: `feed_field_execution_order.field_name`
 * is a case-insensitive column, so `SKU` (from a manual-feed spreadsheet) and
 * `sku` (from Shopify) share one rank whether the UI likes it or not. Listing
 * them as two rows offered an order that could never be saved.
 */
const rankKey = (field: string): string => field.trim().toLowerCase();

/** One row per rank slot, in the order given, first spelling of a name winning. */
const collapseCaseVariants = (fieldNames: string[]): string[] => {
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const fieldName of fieldNames) {
    const key = rankKey(fieldName);
    if (key === '' || seen.has(key)) continue;
    seen.add(key);
    kept.push(fieldName);
  }
  return kept;
};

const FieldExecutionOrderModal: React.FC<FieldExecutionOrderModalProps> = ({
  collectionId,
  availableFields,
  fieldSources,
  onClose,
  onSave,
}) => {
  const [fields, setFields] = useState<FieldExecutionOrderItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  // ─── Pointer-based drag state (replaces native HTML5 drag) ────────────────
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const autoScrollRef = useRef<number | null>(null);
  const dragStartY = useRef<number>(0);
  const dragCurrentY = useRef<number>(0);

  // ─── Editable rank input state ────────────────────────────────────────────
  const [editingRank, setEditingRank] = useState<{ fieldName: string; value: string } | null>(null);

  useEffect(() => {
    const fetchOrder = async () => {
      // One row per rank slot, so two spellings of the same name never appear
      // as two draggable fields.
      const rankable = collapseCaseVariants(availableFields);
      const asUnranked = () => rankable.map((fieldName, index) => ({ fieldName, executionOrder: index }));

      try {
        const res = await fetch(
          `${env.API_URL}/api/dev-tools/feed-data-tool/collections/${collectionId}/transformers/field-order`,
          { credentials: 'include' }
        );

        const json: { success: boolean; data?: FieldExecutionOrderItem[]; error?: string } =
          await res.json();

        if (json.success && json.data && json.data.length > 0) {
          // Reconcile the saved order against the live field list every time
          // the modal loads: drop fields no longer present in the feed, and
          // append any fields (custom, supplemental/join, transformer-created)
          // added since the order was last saved. Without this, the saved
          // order was permanently frozen to whatever fields existed at the
          // very first save.
          //
          // Matched on `rankKey` rather than the raw name: a rank stored as
          // `SKU` belongs to whichever spelling the live list offers, and an
          // exact-string comparison would drop it and shunt the field to the
          // bottom on every load.
          const liveByKey = new Map(rankable.map(fieldName => [rankKey(fieldName), fieldName]));
          const saved: FieldExecutionOrderItem[] = [];
          const savedKeys = new Set<string>();

          for (const entry of json.data) {
            const key = rankKey(entry.fieldName);
            const live = liveByKey.get(key);
            if (!live || savedKeys.has(key)) continue;
            savedKeys.add(key);
            // The live spelling wins, so the row matches the rest of the UI.
            saved.push({ fieldName: live, executionOrder: entry.executionOrder });
          }

          const missing = rankable.filter(fieldName => !savedKeys.has(rankKey(fieldName)));

          setFields([
            ...saved,
            ...missing.map((fieldName, index) => ({
              fieldName,
              executionOrder: saved.length + index,
            })),
          ]);
        } else {
          setFields(asUnranked());
        }
      } catch (e) {
        console.error('Failed to fetch field order:', e);
        setFields(asUnranked());
      } finally {
        setLoading(false);
      }
    };

    fetchOrder();
  }, [collectionId, availableFields]);

  // ─── Auto-scroll while dragging near edges ────────────────────────────────
  const startAutoScroll = useCallback(() => {
    const tick = () => {
      const container = listRef.current;
      if (!container || dragIndex === null) return;

      const rect = container.getBoundingClientRect();
      const y = dragCurrentY.current;
      const edgeZone = 40;
      const speed = 6;

      if (y < rect.top + edgeZone) {
        container.scrollTop -= speed;
      } else if (y > rect.bottom - edgeZone) {
        container.scrollTop += speed;
      }

      autoScrollRef.current = requestAnimationFrame(tick);
    };
    autoScrollRef.current = requestAnimationFrame(tick);
  }, [dragIndex]);

  const stopAutoScroll = useCallback(() => {
    if (autoScrollRef.current !== null) {
      cancelAnimationFrame(autoScrollRef.current);
      autoScrollRef.current = null;
    }
  }, []);

  // ─── Pointer drag handlers ────────────────────────────────────────────────
  const handlePointerDown = useCallback((e: React.PointerEvent, index: number) => {
    e.preventDefault();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    setDragIndex(index);
    setHoverIndex(index);
    dragStartY.current = e.clientY;
    dragCurrentY.current = e.clientY;
    startAutoScroll();
  }, [startAutoScroll]);

  const handlePointerMove = useCallback((e: React.PointerEvent) => {
    if (dragIndex === null) return;
    dragCurrentY.current = e.clientY;

    // Determine which item we're hovering over
    const container = listRef.current;
    if (!container) return;

    const items = container.querySelectorAll('[data-field-index]');
    for (const item of items) {
      const rect = item.getBoundingClientRect();
      const midY = rect.top + rect.height / 2;
      if (e.clientY < midY) {
        const idx = parseInt(item.getAttribute('data-field-index') || '0');
        if (idx !== hoverIndex) {
          setHoverIndex(idx);
        }
        return;
      }
    }
    // Past the last item
    setHoverIndex(fields.length - 1);
  }, [dragIndex, hoverIndex, fields.length]);

  const handlePointerUp = useCallback(() => {
    if (dragIndex === null || hoverIndex === null) {
      setDragIndex(null);
      setHoverIndex(null);
      stopAutoScroll();
      return;
    }

    if (dragIndex !== hoverIndex) {
      setFields(prev => {
        const newFields = [...prev];
        const dragged = newFields[dragIndex]!;
        newFields.splice(dragIndex, 1);
        newFields.splice(hoverIndex, 0, dragged);
        // Re-index
        return newFields.map((f, i) => ({ ...f, executionOrder: i }));
      });
    }

    setDragIndex(null);
    setHoverIndex(null);
    stopAutoScroll();
  }, [dragIndex, hoverIndex, stopAutoScroll]);

  // ─── Type-in rank handler ─────────────────────────────────────────────────
  const handleRankSubmit = (fieldName: string, newRankStr: string) => {
    const newRank = parseInt(newRankStr);
    if (isNaN(newRank) || newRank < 0) {
      setEditingRank(null);
      return;
    }

    const clampedRank = Math.min(Math.max(0, newRank), fields.length - 1);
    const currentIndex = fields.findIndex(f => f.fieldName === fieldName);
    if (currentIndex === -1 || currentIndex === clampedRank) {
      setEditingRank(null);
      return;
    }

    setFields(prev => {
      const newFields = [...prev];
      const item = newFields[currentIndex]!;
      newFields.splice(currentIndex, 1);
      newFields.splice(clampedRank, 0, item);
      return newFields.map((f, i) => ({ ...f, executionOrder: i }));
    });
    setEditingRank(null);
  };

  const handleSave = async () => {
    setSaving(true);
    setError(null);

    try {
      const res = await fetch(
        `${env.API_URL}/api/dev-tools/feed-data-tool/collections/${collectionId}/transformers/field-order`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ fieldOrder: fields }),  
        }
      );
      const json: { success: boolean; error?: string } = await res.json();
      if (!json.success) throw new Error(json.error || 'Failed to save order');
      onSave?.();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong');
    } finally {
      setSaving(false);
    }
  };

  // ─── Filter fields by search ──────────────────────────────────────────────
  const filteredFields = searchQuery
    ? fields.filter(f => formatFieldName(f.fieldName).toLowerCase().includes(searchQuery.toLowerCase()))
    : fields;

  // Note: when search is active, drag is disabled (you can still type rank)
  const isDragDisabled = searchQuery.length > 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div className="absolute inset-0 bg-black/50" onClick={onClose} />

      <div className="relative bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-xl w-full max-w-lg mx-4 max-h-[85vh] flex flex-col animate-in fade-in zoom-in-95 duration-200">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-border dark:border-border-dark flex-shrink-0">
          <div>
            <h2 className="text-heading-md font-medium text-text-primary dark:text-text-primary-dark font-inter">
              Field Execution Order
            </h2>
            <p className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark mt-0.5 font-inter">
              Drag fields or type a rank number to reorder
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded hover:bg-container-grey dark:hover:bg-container-grey-dark text-text-caption dark:text-text-caption-dark"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Search */}
        <div className="px-6 pt-4 pb-2 flex-shrink-0">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-text-caption dark:text-text-caption-dark" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search fields..."
              className="w-full pl-9 pr-3 py-2 text-body-sm text-text-primary dark:text-text-primary-dark bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-md focus:outline-none focus:ring-2 focus:ring-brand-primary font-inter"
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-text-caption dark:text-text-caption-dark hover:text-text-primary"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-hidden px-6 pb-4">
          {loading ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="w-6 h-6 animate-spin text-brand-primary dark:text-brand-primary-dark" />
            </div>
          ) : (
            <>
              {/* Table Header */}
              <div className="flex items-center px-3 py-2 bg-container-grey dark:bg-container-grey-dark rounded-t-lg text-xs uppercase tracking-wide text-text-subtitle dark:text-text-subtitle-dark font-medium font-inter">
                <div className="w-8" />
                <div className="flex-1">Field Name</div>
                <div className="w-20 text-right">Order</div>
              </div>

              {/* Scrollable list */}
              <div
                ref={listRef}
                className="border border-border dark:border-border-dark rounded-b-lg divide-y divide-border dark:divide-border-dark overflow-y-auto"
                style={{ maxHeight: 'calc(85vh - 280px)' }}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
              >
                {filteredFields.length === 0 ? (
                  <div className="px-4 py-8 text-center text-body-sm text-text-caption dark:text-text-caption-dark font-inter">
                    {searchQuery ? 'No fields match your search.' : 'No fields available.'}
                  </div>
                ) : (
                  filteredFields.map((field, index) => {
                    const isDragging = dragIndex === index;
                    const isHoverTarget = hoverIndex === index && dragIndex !== null && dragIndex !== index;

                    return (
                      <div
                        key={field.fieldName}
                        data-field-index={index}
                        className={`flex items-center px-3 py-3 bg-ui-background dark:bg-ui-background-dark transition-all duration-100 ${
                          isDragging ? 'opacity-50 scale-[0.98]' : ''
                        } ${
                          isHoverTarget ? 'border-t-2 border-t-brand-primary' : ''
                        } ${
                          !isDragDisabled ? 'cursor-grab active:cursor-grabbing' : ''
                        }`}
                      >
                        {/* Drag handle */}
                        <div
                          className={`w-8 text-text-caption dark:text-text-caption-dark ${isDragDisabled ? 'opacity-30' : 'hover:text-text-primary cursor-grab active:cursor-grabbing'}`}
                          onPointerDown={isDragDisabled ? undefined : (e) => handlePointerDown(e, index)}
                        >
                          <GripVertical className="w-4 h-4" />
                        </div>

                   
{/* Field name with source dot + import name */}
<div className="flex-1 min-w-0 flex items-center gap-2 font-inter">
  {(() => {
    const src = fieldSources[field.fieldName];
    const color = src ? getImportColor(src.colorIndex) : null;
    const raw = src?.rawName ?? formatFieldName(field.fieldName);
    return (
      <>
        {color && (
          <span
            className={`w-2 h-2 rounded-full flex-shrink-0 ${color.dot}`}
            title={src?.importName}
          />
        )}
        <span className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark truncate">
          {raw}
        </span>
        {src && (
          <span className="text-body-xs text-text-caption dark:text-text-caption-dark truncate flex-shrink-0">
            · {src.importName}
          </span>
        )}
      </>
    );
  })()}
</div>

                        {/* Editable rank */}
                        <div className="w-20 text-right">
                          {editingRank?.fieldName === field.fieldName ? (
                            <input
                              type="number"
                              min={0}
                              max={fields.length - 1}
                              value={editingRank.value}
                              onChange={(e) => setEditingRank({ fieldName: field.fieldName, value: e.target.value })}
                              onBlur={() => handleRankSubmit(field.fieldName, editingRank.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  handleRankSubmit(field.fieldName, editingRank.value);
                                } else if (e.key === 'Escape') {
                                  setEditingRank(null);
                                }
                              }}
                              autoFocus
                              className="w-16 px-2 py-0.5 text-body-sm text-right bg-ui-background dark:bg-ui-background-dark border border-brand-primary dark:border-brand-primary-dark rounded focus:outline-none font-inter"
                            />
                          ) : (
                            <button
                              onClick={() => setEditingRank({ fieldName: field.fieldName, value: String(field.executionOrder) })}
                              className="inline-block w-16 px-2 py-0.5 text-body-sm text-right text-text-subtitle dark:text-text-subtitle-dark hover:text-brand-primary dark:hover:text-brand-primary-dark hover:bg-container-grey dark:hover:bg-container-grey-dark rounded transition-colors font-inter cursor-text"
                              title="Click to type a new rank"
                            >
                              {field.executionOrder}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </>
          )}

          {/* Field count */}
          {!loading && fields.length > 0 && (
            <div className="flex items-center justify-between mt-3 text-body-xs text-text-caption dark:text-text-caption-dark font-inter">
              <span>
                {searchQuery
                  ? `${filteredFields.length} of ${fields.length} fields`
                  : `${fields.length} fields`
                }
              </span>
              {searchQuery && (
                <span className="text-text-caption dark:text-text-caption-dark">Clear search to drag-reorder</span>
              )}
            </div>
          )}

          {error && (
            <div className="mt-4 bg-container-error-muted dark:bg-container-error-muted-dark border border-border-error dark:border-border-error-dark text-brand-error dark:text-brand-error-dark px-4 py-2 rounded-lg text-body-sm font-inter">
              {error}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex justify-end gap-3 px-6 py-4 border-t border-border dark:border-border-dark flex-shrink-0">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            onClick={handleSave}
            disabled={saving || loading}
            leftIcon={saving ? <Loader2 className="w-4 h-4 animate-spin" /> : undefined}
          >
            {saving ? 'Saving...' : 'Save Order'}
          </Button>
        </div>
      </div>
    </div>
  );
};

export default FieldExecutionOrderModal;