// apps/client/src/modules/dev-tools/feed-data-tool/components/ShopifySourceOptions.tsx
//


import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Loader2, Plus, Trash2, RefreshCw, AlertCircle, CheckCircle2, ChevronDown, ChevronUp,
} from 'lucide-react';
import env from '@/config/env';
import { Button, Checkbox, Toggle, Dropdown } from '@/components/ui';
import type { ShopifyConnectionBudget, ShopifyConnectionCause, ShopifyDataType, ShopifyProductFilter, ShopifyOptionsValue } from '@argos/types';

// ─── Types ───────────────────────────────────────────────────────────────────



export const DEFAULT_SHOPIFY_OPTIONS: ShopifyOptionsValue = {
  dataTypes: ['products'],
  extraParentFields: [],
  productFilters: [{ filter: 'published_status', value: 'published' }],
  metafieldsSplitColumns: false,
  variantNamesSplitColumns: true,
  inventoryLevelExplode: false,
  includePresentmentPrices: false,
  useGmcTransitionId: false,
  gmcTransitionCountry: 'US',
  taxRates: [],
};
 

interface ShopSummary {
  shopName: string;
  shopDomain: string;
  currencyCode: string;
  enabledPresentmentCurrencies: string[];
  productCount: number | null;
  locations: Array<{ id: string; name: string }>;
  metafieldDefinitions: Array<{ namespace: string; key: string; name: string; ownerType: string }>;
  productOptionNames: string[];
  grantedScopes: string[] | null;
  canReadProducts: boolean;
  canReadInventory: boolean;
  canReadLocations: boolean;
  deniedFields: string[];
  dataTypeScopes: Record<ShopifyDataType, { allowed: boolean; missingScopes: string[] }>;
  missingScopes: string[];
  scopeError: string | null;
  columns: string[];
  connections: ShopifyConnectionBudget;
  connectionCosts: Record<ShopifyConnectionCause, number>;
}

interface ShopifySourceOptionsProps {
  shopName: string;
  accessToken: string;
  value: ShopifyOptionsValue;
  onChange: (patch: Partial<ShopifyOptionsValue>) => void;
  /**
   * Reports the live connection budget up to the wizard so saving can warn
   * before Shopify rejects the query. Null whenever the shop summary is
   * unavailable — there is no trustworthy count without the store's scopes.
   */
  onBudgetChange?: (budget: ShopifyConnectionBudget | null) => void;
}

// ─── Static option metadata ──────────────────────────────────────────────────
// Names match the Feedonomics connector's connection_info[data_types] exactly.

const DATA_TYPE_OPTIONS: Array<{
  id: ShopifyDataType;
  label: string;
  description: string;
  locked?: boolean;
  requires?: ShopifyDataType;
}> = [
  {
    id: 'products',
    label: 'Products',
    description: 'Product and variant fields. One row per variant — always included.',
    locked: true,
  },
  {
    id: 'meta',
    label: 'Metafields',
    description: 'Product and variant metafields, attached to the variant row.',
  },
  {
    id: 'collections',
    label: 'Collections',
    description: 'Collection membership for each product (IDs, handles and titles).',
  },
  {
    id: 'collections_meta',
    label: 'Collection Metafields',
    description: 'Metafields on the collections a product belongs to.',
    requires: 'collections',
  },
  {
    id: 'inventory_item',
    label: 'Inventory Item',
    description: 'Cost, country of origin, HS code and shipping flags per variant.',
  },
  {
    id: 'inventory_level',
    label: 'Inventory Level',
    description: 'Stock quantity per location for each variant.',
  },
];

const EXTRA_PARENT_FIELDS: Array<{ key: string; label: string }> = [
  { key: 'template_suffix', label: 'Template suffix' },
  { key: 'description', label: 'Body (plain text)' },
  { key: 'total_inventory', label: 'Total inventory' },
  { key: 'tracks_inventory', label: 'Tracks inventory' },
  { key: 'is_gift_card', label: 'Is gift card' },
  { key: 'requires_selling_plan', label: 'Requires selling plan' },
  { key: 'has_only_default_variant', label: 'Has only default variant' },
  { key: 'legacy_resource_id', label: 'Legacy resource ID' },
  { key: 'seo', label: 'SEO title & description' },
  { key: 'category', label: 'Taxonomy category' },
  { key: 'combined_listing_role', label: 'Combined listing role' },
  { key: 'gift_card_template_suffix', label: 'Gift card template suffix' },
];

const PRODUCT_FILTER_OPTIONS: Array<{ value: string; label: string; hint: string }> = [
  { value: 'published_status', label: 'Published status', hint: 'published | unpublished | any' },
  { value: 'status', label: 'Status', hint: 'active | archived | draft' },
  { value: 'vendor', label: 'Vendor', hint: 'Exact vendor name' },
  { value: 'product_type', label: 'Product type', hint: 'Exact product type' },
  { value: 'tag', label: 'Has tag', hint: 'Single tag' },
  { value: 'tag_not', label: 'Does not have tag', hint: 'Single tag' },
  { value: 'gift_card', label: 'Gift card', hint: 'true | false' },
  { value: 'created_at', label: 'Created at', hint: '>2024-01-01' },
  { value: 'updated_at', label: 'Updated at', hint: '>2024-01-01' },
  { value: 'inventory_total', label: 'Inventory total', hint: '>0' },
  { value: 'sku', label: 'SKU', hint: 'Exact or prefix*' },
  { value: 'title', label: 'Title', hint: 'Exact or prefix*' },
];

// ─── Small building blocks ───────────────────────────────────────────────────

const SectionHeader: React.FC<{ title: string; description: string }> = ({ title, description }) => (
  <div className="mb-3">
    <h4 className="text-body-md font-medium text-text-primary dark:text-text-primary-dark font-inter">
      {title}
    </h4>
    <p className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark mt-0.5 font-inter">
      {description}
    </p>
  </div>
);

const ToggleRow: React.FC<{
  label: string;
  description: string;
  enabled: boolean;
  disabled?: boolean;
  disabledReason?: string;
  cost?: number;
  onChange: (v: boolean) => void;
}> = ({ label, description, enabled, disabled, disabledReason, cost, onChange }) => (
  <div className={`flex items-start justify-between gap-4 py-3 ${disabled ? 'opacity-50' : ''}`}>
    <div className="flex-1">
      <p className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
        {label}
        <CostBadge cost={cost} />
      </p>
      <p className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark mt-0.5 font-inter">
        {disabled && disabledReason ? disabledReason : description}
      </p>
    </div>
    <div className="pt-0.5">
      <Toggle enabled={enabled && !disabled} onChange={(v: boolean) => !disabled && onChange(v)} />
    </div>
  </div>
);

const ChipToggle: React.FC<{
  label: string;
  active: boolean;
  onClick: () => void;
}> = ({ label, active, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    className={`px-2.5 py-1 text-body-xs rounded-full border transition-colors font-inter ${
      active
        ? 'bg-container-info-muted dark:bg-container-info-muted-dark text-brand-primary dark:text-brand-primary-dark border-border-primary dark:border-border-primary-dark'
        : 'bg-container-grey dark:bg-container-grey-dark text-text-caption dark:text-text-caption-dark border-border dark:border-border-dark hover:text-text-primary dark:hover:text-text-primary-dark'
    }`}
  >
    {label}
  </button>
);


/** "+1 connection" next to an option, so the cost is visible before you click. */
const CostBadge: React.FC<{ cost: number | undefined }> = ({ cost }) => {
  if (cost === undefined) return null;
  const free = cost === 0;
  return (
    <span
      className={`ml-2 px-1.5 py-0.5 rounded text-body-xs font-normal align-middle font-inter ${
        free
          ? 'bg-container-grey dark:bg-container-grey-dark text-text-caption dark:text-text-caption-dark'
          : 'bg-container-info-muted dark:bg-container-info-muted-dark text-brand-primary dark:text-brand-primary-dark'
      }`}
      title={
        free
          ? 'Costs no connections against the Shopify bulk-query limit.'
          : `Uses ${cost} of the 5 connections Shopify allows in one bulk query.`
      }
    >
      {free ? 'free' : `+${cost}`}
    </span>
  );
};

/**
 * Shopify rejects a bulk query with more than 5 connections outright, and a
 * rejected import leaves its staging table empty — which blocks every other
 * import on the collection from materializing. Worth showing before you save,
 * not after the run fails.
 */
const ConnectionBudget: React.FC<{ budget: ShopifyConnectionBudget }> = ({ budget }) => {
  const { total, limit, isOverLimit, remaining, names } = budget;
  const atCeiling = !isOverLimit && remaining === 0;

  const tone = isOverLimit
    ? 'border-border-error dark:border-border-error-dark bg-container-error-muted dark:bg-container-error-muted-dark'
    : atCeiling
      ? 'border-border-warning dark:border-border-warning-dark bg-container-warning-muted dark:bg-container-warning-muted-dark'
      : 'border-border dark:border-border-dark bg-container-grey dark:bg-container-grey-dark';

  const textTone = isOverLimit
    ? 'text-brand-error dark:text-brand-error-dark'
    : atCeiling
      ? 'text-brand-warning dark:text-brand-warning-dark'
      : 'text-text-primary dark:text-text-primary-dark';

  return (
    <div className={`mb-3 rounded-md border px-3 py-2.5 ${tone}`}>
      <div className="flex items-center gap-2">
        {isOverLimit && (
          <AlertCircle className="w-4 h-4 text-brand-error dark:text-brand-error-dark shrink-0" strokeWidth={1.3} />
        )}
        <p className={`text-body-sm font-medium font-inter ${textTone}`}>
          {total} of {limit} connections used
          {isOverLimit && ' — over Shopify’s limit'}
          {atCeiling && ' — no room left'}
        </p>
        <div className="flex gap-1 ml-auto">
          {Array.from({ length: Math.max(limit, total) }).map((_, i) => (
            <span
              key={i}
              className={`w-5 h-1.5 rounded-full ${
                i >= limit
                  ? 'bg-brand-error dark:bg-brand-error-dark'
                  : i < total
                    ? (isOverLimit
                        ? 'bg-brand-error dark:bg-brand-error-dark'
                        : atCeiling
                          ? 'bg-brand-warning dark:bg-brand-warning-dark'
                          : 'bg-brand-primary dark:bg-brand-primary-dark')
                    : 'bg-border dark:bg-border-dark'
              }`}
            />
          ))}
        </div>
      </div>
      <p className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark mt-1 font-inter">
        {isOverLimit
          ? 'Shopify will reject every run of this import, and the empty staging table will stop other imports on this collection from updating the view. Turn something off, or move it to its own import.'
          : atCeiling
            ? 'Anything else that costs a connection will push this import over the limit.'
            : 'Shopify allows 5 per bulk query. Product rows, images and variants always cost 3.'}
      </p>
      <p className="text-body-xs text-text-caption dark:text-text-caption-dark mt-1 font-inter">
        {names.join(' · ')}
      </p>
    </div>
  );
};

// ─── Component ───────────────────────────────────────────────────────────────

const ShopifySourceOptions: React.FC<ShopifySourceOptionsProps> = ({
  shopName,
  accessToken,
  value,
  onChange,
  onBudgetChange,
}) => {
  const [summary, setSummary] = useState<ShopSummary | null>(null);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [loadingSummary, setLoadingSummary] = useState(false);
  const [showAllColumns, setShowAllColumns] = useState(false);
  const [taxInput, setTaxInput] = useState('');

  // Debounce so toggling several options in a row does not fan out into a
  // request per keystroke.
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const fetchSummary = useCallback(async () => {
    if (!shopName?.trim() || !accessToken?.trim()) {
      setSummary(null);
      setSummaryError(null);
      return;
    }

    setLoadingSummary(true);
    setSummaryError(null);

    try {
      const res = await fetch(`${env.API_URL}/api/dev-tools/feed-data-tool/shopify-summary`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ sourceConfig: { shopName, accessToken, ...value } }),
      });
      const json = await res.json();

      if (json.success && json.data) {
        setSummary(json.data);
        setSummaryError(null);
      } else {
        setSummary(null);
        setSummaryError(json.error || 'Could not read the shop configuration');
      }
    } catch {
      setSummary(null);
      setSummaryError('Could not reach the server');
    } finally {
      setLoadingSummary(false);
    }
  }, [shopName, accessToken, value]);

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => { fetchSummary(); }, 500);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [fetchSummary]);

  // Hand the live budget to the wizard for the save guard. Null while the
  // summary is missing: without the store's granted scopes any count would be
  // a guess, and a guessed warning is worse than none.
  useEffect(() => {
    onBudgetChange?.(summary?.connections ?? null);
  }, [summary, onBudgetChange]);

  // ── Derived state ──────────────────────────────────────────────────────────
  const has = (t: ShopifyDataType) => value.dataTypes.includes(t);


  

  const toggleDataType = (id: ShopifyDataType) => {
    if (id === 'products') return; // base row set, not optional
 
    const next = has(id)
      ? value.dataTypes.filter(t => t !== id)
      : [...value.dataTypes, id];
 
    // Dropping Collections must drop Collection Metafields with it, or the
    // saved config becomes invalid server-side.
    const cleaned = next.includes('collections')
      ? next
      : next.filter(t => t !== 'collections_meta');
 
    const patch: Partial<ShopifyOptionsValue> = { dataTypes: cleaned };
 
    const hasMetafields = cleaned.includes('meta') || cleaned.includes('collections_meta');
    if (!hasMetafields) {
      patch.metafieldsSplitColumns = false;
    } else if (!has('meta') && !has('collections_meta')) {
      patch.metafieldsSplitColumns = true;
    }
 
    if (!cleaned.includes('inventory_level')) {
      patch.inventoryLevelExplode = false;
    }
 
    onChange(patch);
  };




  const toggleExtraField = (key: string) => {
    onChange({
      extraParentFields: value.extraParentFields.includes(key)
        ? value.extraParentFields.filter(f => f !== key)
        : [...value.extraParentFields, key],
    });
  };

  const updateFilter = (index: number, patch: Partial<ShopifyProductFilter>) => {
    onChange({
      productFilters: value.productFilters.map((f, i) => (i === index ? { ...f, ...patch } : f)),
    });
  };

  const addFilter = () => {
    onChange({ productFilters: [...value.productFilters, { filter: 'status', value: '' }] });
  };

  const removeFilter = (index: number) => {
    onChange({ productFilters: value.productFilters.filter((_, i) => i !== index) });
  };

  const commitTaxCode = () => {
    const code = taxInput.trim().toUpperCase();
    if (!code || value.taxRates.includes(code)) {
      setTaxInput('');
      return;
    }
    onChange({ taxRates: [...value.taxRates, code] });
    setTaxInput('');
  };

  const inputClass =
    'w-full px-3 py-2 text-body-sm text-text-primary dark:text-text-primary-dark ' +
    'bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark ' +
    'rounded-md focus:outline-none focus:ring-2 focus:ring-brand-primary font-inter';

  const cardClass =
    'border border-border dark:border-border-dark rounded-lg p-4 bg-ui-background dark:bg-ui-background-dark';

  const visibleColumns = summary
    ? (showAllColumns ? summary.columns : summary.columns.slice(0, 40))
    : [];

  return (
    <div className="space-y-4 animate-in fade-in duration-200">

      {/* ── Shop summary ─────────────────────────────────────────────────── */}
      <div className={cardClass}>
        <div className="flex items-start justify-between gap-4">
          <SectionHeader
            title="Shop"
            description="Read live from Shopify. Drives the metafield, location and currency columns below."
          />
          <button
            type="button"
            onClick={fetchSummary}
            disabled={loadingSummary}
            className="p-1.5 rounded-md hover:bg-container-grey dark:hover:bg-container-grey-dark transition-colors disabled:opacity-50"
            title="Refresh"
          >
            <RefreshCw
              className={`w-4 h-4 text-text-caption dark:text-text-caption-dark ${loadingSummary ? 'animate-spin' : ''}`}
              strokeWidth={1.3}
            />
          </button>
        </div>

        {loadingSummary && !summary && (
          <div className="flex items-center gap-2 text-body-sm text-text-caption dark:text-text-caption-dark font-inter">
            <Loader2 className="w-4 h-4 animate-spin" strokeWidth={1.3} />
            Reading shop configuration...
          </div>
        )}

        {summaryError && (
          <div className="flex items-start gap-2 bg-container-error-muted dark:bg-container-error-muted-dark border border-border-error dark:border-border-error-dark rounded-md px-3 py-2">
            <AlertCircle className="w-4 h-4 text-brand-error dark:text-brand-error-dark mt-0.5 shrink-0" strokeWidth={1.3} />
            <p className="text-body-xs text-brand-error dark:text-brand-error-dark font-inter">
              {summaryError}
            </p>
          </div>
        )}

        {summary && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[
              { label: 'Products', v: summary.productCount?.toLocaleString() ?? '—' },
              { label: 'Locations', v: String(summary.locations.length) },
              { label: 'Metafield defs', v: String(summary.metafieldDefinitions.length) },
              { label: 'Currency', v: summary.currencyCode },
            ].map(stat => (
              <div key={stat.label}>
                <p className="text-body-xs text-text-caption dark:text-text-caption-dark font-inter">
                  {stat.label}
                </p>
                <p className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter mt-0.5">
                  {stat.v}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>

     
      
      {/* ── Data types ───────────────────────────────────────────────────── */}
      <div className={cardClass}>
        <SectionHeader
          title="Data Types"
          description="What gets pulled. Everything lands as extra columns on the variant row — not as separate rows."
        />
 
        {summary?.connections && <ConnectionBudget budget={summary.connections} />}

        {summary?.scopeError && (
          <div className="flex items-start gap-2 mb-3 bg-container-warning-muted dark:bg-container-warning-muted-dark border border-border-warning dark:border-border-warning-dark rounded-md px-3 py-2">
            <AlertCircle className="w-4 h-4 text-brand-warning dark:text-brand-warning-dark mt-0.5 shrink-0" strokeWidth={1.3} />
            <p className="text-body-xs text-brand-warning dark:text-brand-warning-dark font-inter">
              {summary.scopeError}
            </p>
          </div>
        )}
 
        <div className="divide-y divide-border dark:divide-border-dark">
          {DATA_TYPE_OPTIONS.map(option => {
            const checked = has(option.id);
            const scopeInfo = summary?.dataTypeScopes?.[option.id];
            const scopeMissing = !!scopeInfo && !scopeInfo.allowed;
            const requiresBlocked = !!option.requires && !has(option.requires);
            const blocked = requiresBlocked || (scopeMissing && !checked);
 
            const scopeHint = scopeMissing
              ? `Requires the ${scopeInfo!.missingScopes.join(' and ')} scope${scopeInfo!.missingScopes.length > 1 ? 's' : ''} on the Shopify app.`
              : null;
 
            return (
              <div
                key={option.id}
                className={`flex items-start gap-3 py-3 ${blocked ? 'opacity-50' : ''}`}
              >
                <div className="pt-0.5">
                  <Checkbox
                    checked={option.locked ? true : checked}
                    onChange={() => !option.locked && !blocked && toggleDataType(option.id)}
                  />
                </div>
                <div
                  className={option.locked || blocked ? 'flex-1' : 'flex-1 cursor-pointer'}
                  onClick={() => !option.locked && !blocked && toggleDataType(option.id)}
                >
                  <p className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
                    {option.label}
                    <CostBadge cost={summary?.connectionCosts?.[option.id as ShopifyConnectionCause]} />
                    {option.locked && (
                      <span className="text-text-subtitle dark:text-text-subtitle-dark font-normal"> (always on)</span>
                    )}
                  </p>
                  <p
                    className={`text-body-xs mt-0.5 font-inter ${
                      scopeHint
                        ? 'text-brand-warning dark:text-brand-warning-dark'
                        : 'text-text-subtitle dark:text-text-subtitle-dark'
                    }`}
                  >
                    {scopeHint ?? (requiresBlocked ? 'Enable Collections first.' : option.description)}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* ── Output shape ─────────────────────────────────────────────────── */}
      <div className={cardClass}>
        <SectionHeader
          title="Output Shape"
          description="Whether nested data becomes one JSON column or one column per value."
        />
        <div className="divide-y divide-border dark:divide-border-dark">
          <ToggleRow
            label="Split metafields into columns"
            description="On: metafield_<namespace>_<key> per definition. Off: a single JSON column."
            enabled={value.metafieldsSplitColumns}
            disabled={!has('meta') && !has('collections_meta')}
            disabledReason="Enable the Metafields data type to use this."
            onChange={v => onChange({ metafieldsSplitColumns: v })}
          />
          <ToggleRow
            label="Split variant option names into columns"
            description="On: one column per option name (Color, Size). Off: a single JSON column."
            enabled={value.variantNamesSplitColumns}
            onChange={v => onChange({ variantNamesSplitColumns: v })}
          />
          <ToggleRow
            label="Explode inventory levels"
            description="On: one column per location. Off: a single JSON column."
            enabled={value.inventoryLevelExplode}
            disabled={!has('inventory_level')}
            disabledReason="Enable the Inventory Level data type to use this."
            onChange={v => onChange({ inventoryLevelExplode: v })}
          />
        </div>

        {value.variantNamesSplitColumns && summary && summary.productOptionNames.length > 0 && (
          <div className="mt-3 pt-3 border-t border-border dark:border-border-dark">
            <p className="text-body-xs text-text-caption dark:text-text-caption-dark mb-2 font-inter">
              Option names found in this shop:
            </p>
            <div className="flex flex-wrap gap-1.5">
              {summary.productOptionNames.map(n => (
                <span
                  key={n}
                  className="px-2 py-0.5 text-body-xs rounded-full bg-container-grey dark:bg-container-grey-dark text-text-subtitle dark:text-text-subtitle-dark border border-border dark:border-border-dark font-inter"
                >
                  {n}
                </span>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* ── Product filters ──────────────────────────────────────────────── */}
      <div className={cardClass}>
        <SectionHeader
          title="Product Filters"
          description="Applied at pull time. Without a published_status filter, drafts and archived products come through."
        />

        <div className="space-y-2">
          {value.productFilters.map((filter, index) => {
            const meta = PRODUCT_FILTER_OPTIONS.find(o => o.value === filter.filter);
            return (
              <div key={index} className="flex items-start gap-2">
                <div className="w-52 shrink-0">
                  <Dropdown
                    value={filter.filter}
                    onChange={(v: string) => updateFilter(index, { filter: v })}
                    options={PRODUCT_FILTER_OPTIONS.map(o => ({ value: o.value, label: o.label }))}
                    placeholder="Select a filter"
                  />
                </div>
                <div className="flex-1">
                  <input
                    type="text"
                    value={filter.value}
                    onChange={e => updateFilter(index, { value: e.target.value })}
                    placeholder={meta?.hint ?? 'Value'}
                    className={inputClass}
                  />
                </div>
                <button
                  type="button"
                  onClick={() => removeFilter(index)}
                  className="p-2 rounded-md hover:bg-container-error-muted dark:hover:bg-container-error-muted-dark text-text-caption dark:text-text-caption-dark hover:text-brand-error dark:hover:text-brand-error-dark transition-colors"
                  title="Remove filter"
                >
                  <Trash2 className="w-4 h-4" strokeWidth={1.3} />
                </button>
              </div>
            );
          })}
        </div>

        <div className="mt-3">
          <Button
            variant="secondary"
            size="sm"
            leftIcon={<Plus className="w-4 h-4" strokeWidth={1.3} />}
            onClick={addFilter}
          >
            Add filter
          </Button>
        </div>
      </div>

      {/* ── Extra parent fields ──────────────────────────────────────────── */}
      <div className={cardClass}>
        <SectionHeader
          title="Extra Product Fields"
          description="Available on the API but not pulled by default. Core fields (title, price, images, tags, options) are always included."
        />
        <div className="flex flex-wrap gap-1.5">
          {EXTRA_PARENT_FIELDS.map(f => (
            <ChipToggle
              key={f.key}
              label={f.label}
              active={value.extraParentFields.includes(f.key)}
              onClick={() => toggleExtraField(f.key)}
            />
          ))}
        </div>
      </div>

      {/* ── Advanced ─────────────────────────────────────────────────────── */}
      <div className={cardClass}>
        <SectionHeader
          title="Advanced"
          description="Multi-currency, tax and channel-migration options."
        />

        <div className="divide-y divide-border dark:divide-border-dark">
          <ToggleRow
            cost={summary?.connectionCosts?.includePresentmentPrices}
            label="Include presentment prices"
            description={
              summary && summary.enabledPresentmentCurrencies.length > 0
                ? `Adds a price column per currency: ${summary.enabledPresentmentCurrencies.join(', ')}.`
                : 'Adds a price column per enabled presentment currency.'
            }
            enabled={value.includePresentmentPrices}
            onChange={v => onChange({ includePresentmentPrices: v })}
          />
          <ToggleRow
            label="Use GMC transition ID"
            description="Adds gmc_transition_id matching the item ID Shopify's Google channel emits, so existing Merchant Center history is preserved."
            enabled={value.useGmcTransitionId}
            onChange={v => onChange({ useGmcTransitionId: v })}
          />
        </div>

        {value.useGmcTransitionId && (
          <div className="mt-3 pl-0">
            <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark mb-1.5 font-inter">
              Transition ID country
            </label>
            <input
              type="text"
              value={value.gmcTransitionCountry}
              onChange={e => onChange({ gmcTransitionCountry: e.target.value.toUpperCase().slice(0, 2) })}
              placeholder="US"
              maxLength={2}
              className={`${inputClass} max-w-[120px]`}
            />
            <p className="text-body-xs text-text-caption dark:text-text-caption-dark mt-1.5 font-inter">
              Two-letter country code used in shopify_&lt;country&gt;_&lt;product_id&gt;_&lt;variant_id&gt;.
            </p>
          </div>
        )}

        <div className="mt-4 pt-3 border-t border-border dark:border-border-dark">
          <label className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark mb-1.5 font-inter">
            Tax rates
          </label>
          <div className="flex flex-wrap gap-1.5 mb-2">
            {value.taxRates.map(code => (
              <span
                key={code}
                className="inline-flex items-center gap-1 px-2 py-0.5 text-body-xs rounded-full bg-container-info-muted dark:bg-container-info-muted-dark text-brand-primary dark:text-brand-primary-dark border border-border-primary dark:border-border-primary-dark font-inter"
              >
                {code}
                <button
                  type="button"
                  onClick={() => onChange({ taxRates: value.taxRates.filter(c => c !== code) })}
                  className="hover:opacity-70"
                  title={`Remove ${code}`}
                >
                  <Trash2 className="w-3 h-3" strokeWidth={1.3} />
                </button>
              </span>
            ))}
          </div>
          <input
            type="text"
            value={taxInput}
            onChange={e => setTaxInput(e.target.value.toUpperCase())}
            onKeyDown={e => {
              if (e.key === 'Enter' || e.key === ',') {
                e.preventDefault();
                commitTaxCode();
              }
            }}
            onBlur={commitTaxCode}
            placeholder="Country code, then Enter (e.g. US)"
            maxLength={2}
            className={`${inputClass} max-w-xs`}
          />
          <p className="text-body-xs text-text-caption dark:text-text-caption-dark mt-1.5 font-inter">
            Adds a tax_&lt;country&gt; column per code. Requires the read_shipping scope.
          </p>
        </div>
      </div>

      {/* ── Resulting columns ────────────────────────────────────────────── */}
      <div className={cardClass}>
        <div className="flex items-start justify-between gap-4 mb-3">
          <div>
            <h4 className="text-body-md font-medium text-text-primary dark:text-text-primary-dark font-inter">
              Resulting Columns
            </h4>
            <p className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark mt-0.5 font-inter">
              Computed from this configuration and your shop's metafield definitions.
            </p>
          </div>
          {summary && (
            <span className="inline-flex items-center gap-1.5 text-body-xs text-brand-success dark:text-brand-success-dark font-inter whitespace-nowrap pt-1">
              <CheckCircle2 className="w-4 h-4" strokeWidth={1.3} />
              {summary.columns.length} columns
            </span>
          )}
        </div>

        {!summary && !loadingSummary && (
          <p className="text-body-sm text-text-caption dark:text-text-caption-dark font-inter">
            Enter valid credentials on the Connection tab to preview the columns.
          </p>
        )}

        {summary && (
          <>
            <div className="flex flex-wrap gap-1.5">
              {visibleColumns.map(col => (
                <span
                  key={col}
                  className="px-2 py-0.5 text-body-xs rounded-full bg-container-grey dark:bg-container-grey-dark text-text-subtitle dark:text-text-subtitle-dark border border-border dark:border-border-dark font-inter"
                >
                  {col}
                </span>
              ))}
            </div>
            {summary.columns.length > 40 && (
              <button
                type="button"
                onClick={() => setShowAllColumns(!showAllColumns)}
                className="mt-3 inline-flex items-center gap-1 text-body-xs text-brand-primary dark:text-brand-primary-dark hover:underline font-inter"
              >
                {showAllColumns ? (
                  <>Show fewer <ChevronUp className="w-3.5 h-3.5" strokeWidth={1.3} /></>
                ) : (
                  <>Show all {summary.columns.length} <ChevronDown className="w-3.5 h-3.5" strokeWidth={1.3} /></>
                )}
              </button>
            )}
          </>
        )}
      </div>

      <p className="text-body-xs text-text-caption dark:text-text-caption-dark font-inter">
        This import produces one row per variant. item_group_id holds the product ID so
        variants stay grouped in Google and Meta.
      </p>
    </div>
  );
};

export default ShopifySourceOptions;