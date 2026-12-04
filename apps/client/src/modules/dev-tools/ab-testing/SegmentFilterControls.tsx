// apps/client/src/modules/dev-tools/ab-testing/SegmentFilterControls.tsx
/**
 * Shared GA4 / Google Ads segmentation controls for TestConfig (TS, Geo, Product).
 */
import React from 'react';
import type { AbSegmentAxes, AbSegmentOption, AbSegmentOptionLists, TestDraft, SegmentOptionsState } from '@argos/types';
import {
  ADS_CAMPAIGN_TYPE_OPTIONS,
  ADS_CONVERSION_ACTION_OPTIONS,
  ADS_DELIVERY_SPLIT_OPTIONS,
  ADS_SEARCH_PARTNERS_OPTIONS,
  GA4_CHANNEL_SEGMENT_OPTIONS,
  SEGMENT_BRAND_OPTIONS,
  SEGMENT_DEVICE_OPTIONS,
  SEGMENT_NEW_VS_RETURNING_OPTIONS,
  adsCampaignTypesForDeliverySplit,
  adsDeliverySplitsForCampaignTypes,
  adsProductGroupsAllowed,
  adsSearchPartnersForCampaignTypes,
  adsSearchPartnersForDelivery,
  axisCampaignTypes,
  axisValueList,
  isAdsCampaignTypeDeliveryCompatible,
  isAdsSearchPartnersCompatible,
} from '@argos/types';
import { tokens } from './tokens';

type UpdateFn = <K extends keyof TestDraft>(key: K, value: TestDraft[K]) => void;


function axesOf(draft: TestDraft): AbSegmentAxes {
  return draft.segmentAxes ?? {};
}

/** True when Search-only / Partners-only can apply (not Shopping / DG / Display / product delivery). */
function adsSearchPartnersCutsApply(
  campaignType?: AbSegmentAxes['adsCampaignType'],
  delivery?: string | null,
): boolean {
  return (
    adsSearchPartnersForCampaignTypes(campaignType).some((p) => p !== 'include') &&
    adsSearchPartnersForDelivery(delivery).some((p) => p !== 'include')
  );
}

function withAvailability<T extends { value: string }>(
  options: T[],
  available: string[] | undefined,
  alwaysAllow: string[] = ['all'],
): (T & { disabled?: boolean })[] {
  // Empty / missing availability = inconclusive probe → leave every cut enabled.
  if (!available?.length) return options;
  const allow = new Set([...alwaysAllow, ...available]);
  return options.map((o) => ({
    ...o,
    disabled: !allow.has(o.value),
  }));
}

/** Like withAvailability, but the currently selected value stays enabled (can clear / switch). */
function withAvailabilityKeepSelected<T extends { value: string }>(
  options: T[],
  available: string[] | undefined,
  selected: string | undefined,
  alwaysAllow: string[] = ['all'],
): (T & { disabled?: boolean })[] {
  const base = withAvailability(options, available, alwaysAllow);
  if (!selected) return base;
  return base.map((o) => (o.value === selected ? { ...o, disabled: false } : o));
}

/** Search Partners control, or a clear N/A note when the cut cannot apply. */
function AdsSearchPartnersField({
  campaignType,
  delivery,
  options,
  value,
  onChange,
}: {
  campaignType?: AbSegmentAxes['adsCampaignType'];
  delivery?: string | null;
  options: { value: string; label: string; disabled?: boolean }[];
  value: string;
  onChange: (v: string) => void;
}) {
  if (!adsSearchPartnersCutsApply(campaignType, delivery)) {
    return (
      <FieldGroup
        label="Search vs Search Partners"
        hint="Does not apply to Shopping, Demand Gen, Display, or product-data delivery — those are not Search-network cuts."
      >
        <p
          style={{
            margin: 0,
            fontFamily: tokens.fontUI,
            fontSize: tokens.fontSize.base,
            color: tokens.textSecondary,
          }}
        >
          Search + Partners (no network split)
        </p>
      </FieldGroup>
    );
  }
  return (
    <FieldGroup
      label="Search vs Search Partners"
      hint="Search-network only. A cut is disabled only when this account has no impressions on that network under the current filters."
    >
      <SegmentedControl options={options} value={value} onChange={onChange} />
    </FieldGroup>
  );
}

function setAxis(update: UpdateFn, draft: TestDraft, patch: Partial<AbSegmentAxes>) {
  update('segmentAxes', { ...axesOf(draft), ...patch });
}

function FieldGroup({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <p
        style={{
          fontFamily: tokens.fontUI,
          fontSize: tokens.fontSize.sm,
          fontWeight: tokens.fontWeight.semibold,
          color: tokens.textPrimary,
          marginBottom: hint ? '2px' : '8px',
        }}
      >
        {label}
      </p>
      {hint ? (
        <p
          style={{
            fontFamily: tokens.fontUI,
            fontSize: tokens.fontSize.hint,
            color: tokens.textSecondary,
            marginBottom: '8px',
            lineHeight: 1.4,
          }}
        >
          {hint}
        </p>
      ) : null}
      {children}
    </div>
  );
}

function OptionDropdown({
  value,
  onChange,
  options,
  allLabel,
  loading,
  disabled,
}: {
  value: string[];
  onChange: (v: string[]) => void;
  options: (AbSegmentOption & { disabled?: boolean })[];
  allLabel: string;
  loading?: boolean;
  disabled?: boolean;
}) {
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const rootRef = React.useRef<HTMLDivElement | null>(null);
  const selected = value;
  const selectedSet = React.useMemo(() => new Set(selected), [selected]);

  const selectedLabel = (() => {
    if (loading) return 'Loading…';
    if (selected.length === 0) {
      return options.length === 0 ? `${allLabel} — none loaded` : allLabel;
    }
    if (selected.length === 1) {
      const one = selected[0];
      return options.find((o) => o.value === one)?.label ?? one;
    }
    return `${selected.length} selected`;
  })();

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    const extras = selected
      .filter((v) => !options.some((o) => o.value === v))
      .map((v) => ({ value: v, label: `${v} (saved)`, disabled: false }));
    const base = [...extras, ...options];
    if (!q) return base.slice(0, 200);
    return base.filter((o) => o.label.toLowerCase().includes(q)).slice(0, 200);
  }, [options, query, selected]);

  React.useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  const locked = disabled || loading;

  function toggle(v: string, optDisabled?: boolean) {
    if (optDisabled) return;
    if (selectedSet.has(v)) onChange(selected.filter((x) => x !== v));
    else onChange([...selected, v]);
  }

  return (
    <div ref={rootRef} style={{ position: 'relative', width: '100%', maxWidth: 420 }}>
      <button
        type="button"
        disabled={locked}
        onClick={() => {
          if (locked) return;
          setOpen((v) => !v);
          setQuery('');
        }}
        style={{
          height: tokens.inputHeight,
          border: `1px solid ${tokens.border}`,
          borderRadius: tokens.radius.lg,
          padding: '0 12px',
          fontFamily: tokens.fontUI,
          fontSize: tokens.fontSize.base,
          color: tokens.textPrimary,
          background: tokens.surfaceBg,
          outline: 'none',
          cursor: locked ? 'not-allowed' : 'pointer',
          opacity: locked ? 0.6 : 1,
          boxSizing: 'border-box',
          width: '100%',
          textAlign: 'left',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
        }}
      >
        <span
          style={{
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {selectedLabel}
        </span>
        <span style={{ color: tokens.textSecondary, flexShrink: 0 }}>
          {loading
            ? '…'
            : selected.length > 0
              ? `${selected.length}/${options.length || 0}`
              : options.length || '0'}
        </span>
      </button>
      {open && (
        <div
          style={{
            position: 'absolute',
            zIndex: 40,
            top: 'calc(100% + 4px)',
            left: 0,
            right: 0,
            border: `1px solid ${tokens.border}`,
            borderRadius: tokens.radius.lg,
            background: tokens.surfaceBg,
            boxShadow: '0 8px 24px rgba(0,0,0,0.12)',
            overflow: 'hidden',
          }}
        >
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Type to filter… (multi-select)"
            style={{
              width: '100%',
              boxSizing: 'border-box',
              height: tokens.inputHeight,
              border: 'none',
              borderBottom: `1px solid ${tokens.border}`,
              padding: '0 12px',
              fontFamily: tokens.fontUI,
              fontSize: tokens.fontSize.base,
              color: tokens.textPrimary,
              background: tokens.surfaceBg,
              outline: 'none',
            }}
          />
          <div
            style={{
              display: 'flex',
              gap: 8,
              padding: '6px 10px',
              borderBottom: `1px solid ${tokens.border}`,
            }}
          >
            <button
              type="button"
              onClick={() => onChange([])}
              style={{
                border: 'none',
                background: 'transparent',
                padding: 0,
                fontFamily: tokens.fontUI,
                fontSize: tokens.fontSize.sm,
                color: tokens.accentBlue,
                cursor: 'pointer',
              }}
            >
              Clear
            </button>
            <span style={{ color: tokens.textSecondary, fontSize: tokens.fontSize.sm }}>
              Click to toggle · OR within this list
            </span>
          </div>
          <div style={{ maxHeight: 260, overflowY: 'auto' }}>
            {filtered.length === 0 ? (
              <div
                style={{
                  padding: '10px 12px',
                  fontFamily: tokens.fontUI,
                  fontSize: tokens.fontSize.sm,
                  color: tokens.textSecondary,
                }}
              >
                {options.length === 0 ? 'No values loaded for this site yet.' : 'No matches.'}
              </div>
            ) : (
              filtered.map((o) => {
                const on = selectedSet.has(o.value);
                const rowDisabled = !!(o as { disabled?: boolean }).disabled;
                return (
                  <button
                    key={o.value}
                    type="button"
                    onClick={() => toggle(o.value, rowDisabled)}
                    disabled={rowDisabled}
                    title={o.label}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      width: '100%',
                      textAlign: 'left',
                      border: 'none',
                      background: on ? tokens.pageBg : 'transparent',
                      padding: '8px 12px',
                      fontFamily: tokens.fontUI,
                      fontSize: tokens.fontSize.sm,
                      color: rowDisabled ? tokens.textSecondary : tokens.textPrimary,
                      cursor: rowDisabled ? 'not-allowed' : 'pointer',
                      opacity: rowDisabled ? 0.55 : 1,
                    }}
                  >
                    <span
                      aria-hidden
                      style={{
                        width: 14,
                        height: 14,
                        borderRadius: 3,
                        border: `1px solid ${on ? tokens.accentBlue : tokens.border}`,
                        background: on ? tokens.accentBlue : 'transparent',
                        flexShrink: 0,
                        boxSizing: 'border-box',
                      }}
                    />
                    <span
                      style={{
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {o.label}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function setMultiAxis(
  update: UpdateFn,
  draft: TestDraft,
  key: 'landingPage' | 'campaign' | 'productGroup' | 'adsCampaignType',
  values: string[],
) {
  setAxis(update, draft, { [key]: values.length ? values : undefined });
}

function StyledSelect({
  value,
  onChange,
  children,
  disabled,
}: {
  value: string;
  onChange: (v: string) => void;
  children: React.ReactNode;
  disabled?: boolean;
}) {
  return (
    <select
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
      style={{
        height: tokens.inputHeight,
        border: `1px solid ${tokens.border}`,
        borderRadius: tokens.radius.lg,
        padding: '0 12px',
        fontFamily: tokens.fontUI,
        fontSize: tokens.fontSize.base,
        color: tokens.textPrimary,
        background: tokens.surfaceBg,
        outline: 'none',
        cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.6 : 1,
        boxSizing: 'border-box',
        width: '100%',
        maxWidth: 420,
      }}
    >
      {children}
    </select>
  );
}

/** Multi-select campaign-type options (no synthetic "All" — empty selection = All Ads). */
function adsCampaignTypeMultiOptions(
  available: string[] | undefined,
  delivery?: string | null,
  /** Currently selected types stay enabled even if a stale presence probe omitted them. */
  selected?: string[],
): (AbSegmentOption & { disabled?: boolean })[] {
  const byDelivery = new Set<string>(
    adsCampaignTypesForDeliverySplit(delivery).filter((t) => t !== 'all'),
  );
  const allowPresence = available?.length ? new Set(available) : null;
  const selectedSet = new Set(selected ?? []);
  return ADS_CAMPAIGN_TYPE_OPTIONS.filter((o) => o.value !== 'all').map((o) => {
    const incompatible = !byDelivery.has(o.value);
    const noData = !selectedSet.has(o.value) && !!(allowPresence && !allowPresence.has(o.value));
    const disabled = incompatible || noData;
    return {
      value: o.value,
      label: disabled ? `${o.label}${incompatible ? ' (incompatible)' : ' (no data)'}` : o.label,
      disabled,
    };
  });
}

function SegmentedControl({
  options,
  value,
  onChange,
}: {
  options: { value: string; label: string; disabled?: boolean }[];
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div
      style={{
        display: 'inline-flex',
        flexWrap: 'wrap',
        border: `1px solid ${tokens.border}`,
        borderRadius: tokens.radius.lg,
        background: tokens.pageBg,
        overflow: 'hidden',
      }}
    >
      {options.map((opt, idx) => {
        const sel = value === opt.value;
        const locked = !!opt.disabled && !sel;
        return (
          <button
            key={opt.value}
            type="button"
            disabled={locked}
            title={locked ? 'No data for this cut with the current filters/date window' : undefined}
            onClick={() => {
              if (locked) return;
              onChange(opt.value);
            }}
            style={{
              height: '32px',
              padding: '0 12px',
              border: 'none',
              borderLeft: idx > 0 ? `1px solid ${tokens.border}` : 'none',
              background: sel ? tokens.surfaceBg : 'transparent',
              color: locked
                ? tokens.textSecondary
                : sel
                  ? tokens.textPrimary
                  : tokens.textSecondary,
              fontFamily: tokens.fontUI,
              fontSize: tokens.fontSize.sm,
              fontWeight: sel ? tokens.fontWeight.semibold : tokens.fontWeight.medium,
              cursor: locked ? 'not-allowed' : 'pointer',
              opacity: locked ? 0.4 : 1,
            }}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

function Ga4ChannelOptions({ available, selected }: { available?: string[]; selected?: string }) {
  const allow = available?.length ? new Set(['sitewide', ...available]) : null;
  if (selected) allow?.add(selected);
  const bare = GA4_CHANNEL_SEGMENT_OPTIONS.filter((o) => !o.group);
  const groupNames = [
    ...new Set(GA4_CHANNEL_SEGMENT_OPTIONS.filter((o) => o.group).map((o) => o.group!)),
  ];
  return (
    <>
      {bare.map((o) => (
        <option key={o.value} value={o.value} disabled={!!allow && !allow.has(o.value)}>
          {o.label}
          {allow && !allow.has(o.value) ? ' (no data)' : ''}
        </option>
      ))}
      {groupNames.map((g) => (
        <optgroup key={g} label={g}>
          {GA4_CHANNEL_SEGMENT_OPTIONS.filter((o) => o.group === g).map((o) => (
            <option key={o.value} value={o.value} disabled={!!allow && !allow.has(o.value)}>
              {o.label}
              {allow && !allow.has(o.value) ? ' (no data)' : ''}
            </option>
          ))}
        </optgroup>
      ))}
    </>
  );
}

/** Time Series GA4 segment block. */
export function Ga4TimeSeriesSegmentFilters({
  draft,
  update,
  optionState,
}: {
  draft: TestDraft;
  update: UpdateFn;
  optionState?: SegmentOptionsState;
}) {
  const axes = axesOf(draft);
  const channelValue =
    draft.tsSegmentFilterType === 'channel'
      ? (draft.tsSegmentFilterValue ?? 'sitewide')
      : 'sitewide';
  const campaigns = optionState?.lists?.campaigns ?? [];
  const landingPages = optionState?.lists?.landingPages ?? [];
  const productGroups = optionState?.lists?.productGroups ?? [];
  const availDev = optionState?.lists?.availableDevices;
  const availNvr = optionState?.lists?.availableNewVsReturning;
  const deviceOpts = withAvailabilityKeepSelected(
    SEGMENT_DEVICE_OPTIONS,
    availDev,
    axes.device ?? 'all',
  );
  const nvrOpts = withAvailabilityKeepSelected(
    SEGMENT_NEW_VS_RETURNING_OPTIONS,
    availNvr,
    axes.newVsReturning ?? 'all',
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      <FieldGroup
        label="Channel"
        hint="Menus cascade with Device / Campaign / Landing / Product and the before-period dates. Choices with no data under the current cut are disabled."
      >
        <StyledSelect
          value={channelValue}
          onChange={(v) => {
            update('tsSegmentFilterType', v === 'sitewide' ? 'none' : 'channel');
            update('tsSegmentFilterValue', v);
          }}
        >
          <Ga4ChannelOptions
            available={optionState?.lists?.availableChannelValues}
            selected={channelValue}
          />
        </StyledSelect>
      </FieldGroup>

      <FieldGroup label="Device">
        <SegmentedControl
          options={deviceOpts}
          value={axes.device ?? 'all'}
          onChange={(v) => setAxis(update, draft, { device: v as AbSegmentAxes['device'] })}
        />
      </FieldGroup>

      <FieldGroup label="New vs returning">
        <SegmentedControl
          options={nvrOpts}
          value={axes.newVsReturning ?? 'all'}
          onChange={(v) =>
            setAxis(update, draft, { newVsReturning: v as AbSegmentAxes['newVsReturning'] })
          }
        />
      </FieldGroup>

      <FieldGroup
        label="Landing page"
        hint="Multi-select from this site’s GA4 (OR within list). Clear = all pages."
      >
        <OptionDropdown
          value={axisValueList(axes.landingPage)}
          allLabel="All landing pages"
          options={landingPages}
          loading={optionState?.loading}
          onChange={(v) => setMultiAxis(update, draft, 'landingPage', v)}
        />
      </FieldGroup>

      <FieldGroup label="Campaign" hint="Multi-select session campaign names (OR within list).">
        <OptionDropdown
          value={axisValueList(axes.campaign)}
          allLabel="All campaigns"
          options={campaigns}
          loading={optionState?.loading}
          onChange={(v) => setMultiAxis(update, draft, 'campaign', v)}
        />
      </FieldGroup>

      <FieldGroup
        label="Product group"
        hint={
          optionState?.error && /product groups|item category\/brand/i.test(optionState.error)
            ? optionState.error
            : 'Loads from GA4 item category / brand (ecommerce). Empty if the property has no item reports in the lookback.'
        }
      >
        <OptionDropdown
          value={axisValueList(axes.productGroup)}
          allLabel="All product groups"
          options={productGroups}
          loading={optionState?.loading}
          onChange={(v) => setMultiAxis(update, draft, 'productGroup', v)}
        />
      </FieldGroup>
    </div>
  );
}

/** Time Series Google Ads segment block. */
export function AdsTimeSeriesSegmentFilters({
  draft,
  update,
  optionState,
}: {
  draft: TestDraft;
  update: UpdateFn;
  optionState?: SegmentOptionsState;
}) {
  const axes = axesOf(draft);
  const selectedTypes = axisCampaignTypes(axes.adsCampaignType);
  const campaigns = optionState?.lists?.campaigns ?? [];
  const productGroups = optionState?.lists?.productGroups ?? [];
  const deliveryValue = draft.tsSegmentFilterValue || 'whole_account';
  const deliveryCompat = adsDeliverySplitsForCampaignTypes(selectedTypes);
  const deliveryPresence = optionState?.lists?.availableAdsDeliverySplits;
  const deliveryAvail = deliveryPresence?.length
    ? deliveryPresence.filter((d) => deliveryCompat.includes(d))
    : deliveryCompat;
  const deliveryOpts = withAvailabilityKeepSelected(
    ADS_DELIVERY_SPLIT_OPTIONS,
    deliveryAvail,
    deliveryValue,
    ['whole_account'],
  );
  const brandOpts = withAvailabilityKeepSelected(
    SEGMENT_BRAND_OPTIONS,
    optionState?.lists?.availableBrand,
    axes.brand ?? 'all',
  );
  const partnersCompat = adsSearchPartnersForCampaignTypes(selectedTypes).filter((p) =>
    adsSearchPartnersForDelivery(deliveryValue).includes(p),
  );
  const partnersPresence = optionState?.lists?.availableAdsSearchPartners;
  const partnersAvail = partnersPresence?.length
    ? partnersPresence.filter((p) => partnersCompat.includes(p))
    : partnersCompat;
  const partnersOpts = withAvailabilityKeepSelected(
    ADS_SEARCH_PARTNERS_OPTIONS,
    partnersAvail,
    axes.adsSearchPartners ?? 'include',
    ['include'],
  );
  const deviceOpts = withAvailabilityKeepSelected(
    SEGMENT_DEVICE_OPTIONS,
    optionState?.lists?.availableDevices,
    axes.device ?? 'all',
  );
  const productGroupsEnabled = adsProductGroupsAllowed(selectedTypes, deliveryValue);
  const typeOptions = adsCampaignTypeMultiOptions(
    optionState?.lists?.availableAdsCampaignTypes,
    deliveryValue,
    selectedTypes,
  );

  // Saved drafts may still hold Search-only / Partners-only under N/A scopes — clear them.
  React.useEffect(() => {
    if (
      !isAdsSearchPartnersCompatible(axes.adsSearchPartners, selectedTypes, deliveryValue) &&
      axes.adsSearchPartners &&
      axes.adsSearchPartners !== 'include'
    ) {
      setAxis(update, draft, { adsSearchPartners: 'include' });
    }
  }, [axes.adsCampaignType, axes.adsSearchPartners, deliveryValue, draft, update, selectedTypes]);

  function setCampaignTypes(values: string[]) {
    const next = values as Exclude<import('@argos/types').AdsCampaignType, 'all'>[];
    const patch: Partial<AbSegmentAxes> = {
      adsCampaignType: next.length ? next : undefined,
    };
    if (!isAdsSearchPartnersCompatible(axes.adsSearchPartners, next, deliveryValue)) {
      patch.adsSearchPartners = 'include';
    }
    if (!adsProductGroupsAllowed(next, deliveryValue) && axisValueList(axes.productGroup).length) {
      patch.productGroup = undefined;
    }
    setAxis(update, draft, patch);
    if (!isAdsCampaignTypeDeliveryCompatible(next, deliveryValue)) {
      update('tsSegmentFilterType', 'google_ads_segment');
      update('tsSegmentFilterValue', 'whole_account');
    }
  }

  function setDelivery(v: string) {
    update('tsSegmentFilterType', 'google_ads_segment');
    update('tsSegmentFilterValue', v);
    const patch: Partial<AbSegmentAxes> = {};
    const kept = selectedTypes.filter((t) => adsCampaignTypesForDeliverySplit(v).includes(t));
    if (kept.length !== selectedTypes.length) {
      patch.adsCampaignType = kept.length ? kept : undefined;
    }
    const typesForCompat = kept.length !== selectedTypes.length ? kept : selectedTypes;
    if (!isAdsSearchPartnersCompatible(axes.adsSearchPartners, typesForCompat, v)) {
      patch.adsSearchPartners = 'include';
    }
    if (!adsProductGroupsAllowed(typesForCompat, v) && axisValueList(axes.productGroup).length) {
      patch.productGroup = undefined;
    }
    if (Object.keys(patch).length) setAxis(update, draft, patch);
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      <FieldGroup
        label="Campaign type"
        hint="Multi-select Search / Shopping / Performance Max (OR). Empty = All Ads. Not the same as delivery cut — impossible pairs are disabled."
      >
        <OptionDropdown
          value={selectedTypes}
          allLabel="All campaign types"
          options={typeOptions}
          loading={optionState?.loading}
          onChange={setCampaignTypes}
        />
      </FieldGroup>

      <FieldGroup
        label="Delivery cut"
        hint="How the ad is served: all ads, product-data ads, or Search text without products. Enabled cuts must work for every selected campaign type."
      >
        <SegmentedControl options={deliveryOpts} value={deliveryValue} onChange={setDelivery} />
      </FieldGroup>

      <FieldGroup
        label="Brand vs non-brand"
        hint="Brand = campaign name has a Brand label (not NonBrand). Non-brand = everything else, including names with no Brand token."
      >
        <SegmentedControl
          options={brandOpts}
          value={axes.brand ?? 'all'}
          onChange={(v) => setAxis(update, draft, { brand: v as AbSegmentAxes['brand'] })}
        />
      </FieldGroup>

      <FieldGroup
        label="Campaign"
        hint={
          optionState?.error &&
          !/product brand\/type|Product brand|product-data ads/i.test(optionState.error)
            ? optionState.error
            : 'Campaign names from this site’s Google Ads account (with delivery in the lookback).'
        }
      >
        <OptionDropdown
          value={axisValueList(axes.campaign)}
          allLabel="All campaigns"
          options={campaigns}
          loading={optionState?.loading}
          onChange={(v) => setMultiAxis(update, draft, 'campaign', v)}
        />
      </FieldGroup>

      <AdsSearchPartnersField
        campaignType={selectedTypes.length ? selectedTypes : undefined}
        delivery={deliveryValue}
        options={partnersOpts}
        value={axes.adsSearchPartners ?? 'include'}
        onChange={(v) =>
          setAxis(update, draft, { adsSearchPartners: v as AbSegmentAxes['adsSearchPartners'] })
        }
      />

      <FieldGroup label="Device">
        <SegmentedControl
          options={deviceOpts}
          value={axes.device ?? 'all'}
          onChange={(v) => setAxis(update, draft, { device: v as AbSegmentAxes['device'] })}
        />
      </FieldGroup>

      <FieldGroup
        label="Conversion action"
        hint="UI only for now — purchases-only is not yet applied to the Ads series or health checks."
      >
        <SegmentedControl
          options={ADS_CONVERSION_ACTION_OPTIONS}
          value={axes.adsConversionAction ?? 'all'}
          onChange={(v) =>
            setAxis(update, draft, {
              adsConversionAction: v as AbSegmentAxes['adsConversionAction'],
            })
          }
        />
      </FieldGroup>

      <FieldGroup
        label="Product group"
        hint={
          !productGroupsEnabled
            ? 'Product brand/type needs Shopping or Performance Max (or All), and All Ads / product-data delivery — not Search text or Search/Demand Gen/Display-only.'
            : optionState?.error &&
                /product brand\/type|Product brand|product-data ads/i.test(optionState.error)
              ? optionState.error
              : 'Product brand / type from shopping performance (needs product-data delivery, not Search text).'
        }
      >
        <OptionDropdown
          value={axisValueList(axes.productGroup)}
          allLabel="All product groups"
          options={productGroupsEnabled ? productGroups : []}
          loading={optionState?.loading}
          disabled={!productGroupsEnabled}
          onChange={(v) => setMultiAxis(update, draft, 'productGroup', v)}
        />
      </FieldGroup>
    </div>
  );
}

/** Geo / Product GA4 channel + axes. */
export function Ga4SplitSegmentFilters({
  draft,
  update,
  optionState,
}: {
  draft: TestDraft;
  update: UpdateFn;
  optionState?: SegmentOptionsState;
}) {
  const axes = axesOf(draft);
  /**
   * Geo splits cannot be cut by product, for the same reason the Ads ones cannot but by a
   * different mechanism.
   *
   * The geo report asks GA4 for `region` against `totalRevenue`, and the months alongside it for
   * `sessions` and `ecommercePurchases`. Item category and brand are item-scoped; GA4 will not
   * combine them with geography or with event-scoped revenue in one report, so the filter either
   * fails the request or narrows nothing.
   *
   * Derived from the draft rather than taken as a prop: this component serves both split types
   * and the draft already carries which one it is, so there is no call site to keep in step.
   */
  const canCutByProduct = draft.testType !== 'geo';
  const campaigns = optionState?.lists?.campaigns ?? [];
  const landingPages = optionState?.lists?.landingPages ?? [];
  const productGroups = optionState?.lists?.productGroups ?? [];
  const availDev = optionState?.lists?.availableDevices;
  const availNvr = optionState?.lists?.availableNewVsReturning;
  const deviceOpts = withAvailabilityKeepSelected(
    SEGMENT_DEVICE_OPTIONS,
    availDev,
    axes.device ?? 'all',
  );
  const nvrOpts = withAvailabilityKeepSelected(
    SEGMENT_NEW_VS_RETURNING_OPTIONS,
    availNvr,
    axes.newVsReturning ?? 'all',
  );
  React.useEffect(() => {
    if (!canCutByProduct && axisValueList(axes.productGroup).length) {
      setAxis(update, draft, { productGroup: undefined });
    }
  }, [canCutByProduct, axes.productGroup, draft, update]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      <FieldGroup
        label="Channel"
        hint="Balances the split on this channel. Menus cascade with the other filters and date window — unavailable cuts are disabled."
      >
        <StyledSelect
          value={draft.channelFilter || 'sitewide'}
          onChange={(v) => update('channelFilter', v)}
        >
          <Ga4ChannelOptions
            available={optionState?.lists?.availableChannelValues}
            selected={draft.channelFilter || 'sitewide'}
          />
        </StyledSelect>
      </FieldGroup>

      <FieldGroup label="Device">
        <SegmentedControl
          options={deviceOpts}
          value={axes.device ?? 'all'}
          onChange={(v) => setAxis(update, draft, { device: v as AbSegmentAxes['device'] })}
        />
      </FieldGroup>

      <FieldGroup label="New vs returning">
        <SegmentedControl
          options={nvrOpts}
          value={axes.newVsReturning ?? 'all'}
          onChange={(v) =>
            setAxis(update, draft, { newVsReturning: v as AbSegmentAxes['newVsReturning'] })
          }
        />
      </FieldGroup>

      <FieldGroup label="Landing page" hint="Landing pages from this site’s GA4.">
        <OptionDropdown
          value={axisValueList(axes.landingPage)}
          allLabel="All landing pages"
          options={landingPages}
          loading={optionState?.loading}
          onChange={(v) => setMultiAxis(update, draft, 'landingPage', v)}
        />
      </FieldGroup>

      <FieldGroup label="Campaign" hint="Session campaign names from this site’s GA4.">
        <OptionDropdown
          value={axisValueList(axes.campaign)}
          allLabel="All campaigns"
          options={campaigns}
          loading={optionState?.loading}
          onChange={(v) => setMultiAxis(update, draft, 'campaign', v)}
        />
      </FieldGroup>

      <FieldGroup
        label="Product group"
        hint={
          !canCutByProduct
            ? 'Geo tests cannot be cut by product. GA4 item category and brand are item-scoped and will not combine with region and revenue in one report — use a product split to compare product groups, or a time-series test to read one product group over time.'
            : optionState?.error && /product groups|item category\/brand/i.test(optionState.error)
              ? optionState.error
              : 'Loads from GA4 item category / brand (ecommerce). Empty if the property has no item reports in the lookback.'
        }
      >
        {canCutByProduct ? (
          <OptionDropdown
            value={axisValueList(axes.productGroup)}
            allLabel="All product groups"
            options={productGroups}
            loading={optionState?.loading}
            onChange={(v) => setMultiAxis(update, draft, 'productGroup', v)}
          />
        ) : (
          <p
            style={{
              margin: 0,
              fontFamily: tokens.fontUI,
              fontSize: tokens.fontSize.base,
              color: tokens.textSecondary,
            }}
          >
            Not available on geo tests
          </p>
        )}
      </FieldGroup>
    </div>
  );
}

/** Geo Google Ads segment block. */
export function AdsGeoSegmentFilters({
  draft,
  update,
  optionState,
}: {
  draft: TestDraft;
  update: UpdateFn;
  optionState?: SegmentOptionsState;
}) {
  const axes = axesOf(draft);
  const selectedTypes = axisCampaignTypes(axes.adsCampaignType);
  const campaigns = optionState?.lists?.campaigns ?? [];
  const productGroups = optionState?.lists?.productGroups ?? [];
  const deliveryValue = ['product', 'non_product_search'].includes(draft.channelFilter)
    ? draft.channelFilter
    : 'sitewide';
  const deliveryCompat = adsDeliverySplitsForCampaignTypes(selectedTypes).map((v) =>
    v === 'whole_account' ? 'sitewide' : v,
  );
  const deliveryPresence = optionState?.lists?.availableAdsDeliverySplits?.map((v) =>
    v === 'whole_account' ? 'sitewide' : v,
  );
  const deliveryAvail = deliveryPresence?.length
    ? deliveryPresence.filter((d) => deliveryCompat.includes(d))
    : deliveryCompat;
  const deliveryOpts = withAvailabilityKeepSelected(
    [
      { value: 'sitewide', label: 'All Ads' },
      { value: 'product', label: 'Ads using product data' },
      { value: 'non_product_search', label: 'Search text ads (no products)' },
    ],
    deliveryAvail,
    deliveryValue,
    ['sitewide'],
  );
  const brandOpts = withAvailabilityKeepSelected(
    SEGMENT_BRAND_OPTIONS,
    optionState?.lists?.availableBrand,
    axes.brand ?? 'all',
  );
  const deliveryForCompat = deliveryValue === 'sitewide' ? 'whole_account' : deliveryValue;
  const partnersCompat = adsSearchPartnersForCampaignTypes(selectedTypes).filter((p) =>
    adsSearchPartnersForDelivery(deliveryForCompat).includes(p),
  );
  const partnersPresence = optionState?.lists?.availableAdsSearchPartners;
  const partnersAvail = partnersPresence?.length
    ? partnersPresence.filter((p) => partnersCompat.includes(p))
    : partnersCompat;
  const partnersOpts = withAvailabilityKeepSelected(
    ADS_SEARCH_PARTNERS_OPTIONS,
    partnersAvail,
    axes.adsSearchPartners ?? 'include',
    ['include'],
  );
  const deviceOpts = withAvailabilityKeepSelected(
    SEGMENT_DEVICE_OPTIONS,
    optionState?.lists?.availableDevices,
    axes.device ?? 'all',
  );
  const productGroupsEnabled = adsProductGroupsAllowed(selectedTypes, deliveryForCompat);
  const typeOptions = adsCampaignTypeMultiOptions(
    optionState?.lists?.availableAdsCampaignTypes,
    deliveryForCompat,
    selectedTypes,
  );

  React.useEffect(() => {
    if (
      !isAdsSearchPartnersCompatible(axes.adsSearchPartners, selectedTypes, deliveryForCompat) &&
      axes.adsSearchPartners &&
      axes.adsSearchPartners !== 'include'
    ) {
      setAxis(update, draft, { adsSearchPartners: 'include' });
    }
  }, [
    axes.adsCampaignType,
    axes.adsSearchPartners,
    deliveryForCompat,
    draft,
    update,
    selectedTypes,
  ]);

  function setCampaignTypes(values: string[]) {
    const next = values as Exclude<import('@argos/types').AdsCampaignType, 'all'>[];
    const patch: Partial<AbSegmentAxes> = {
      adsCampaignType: next.length ? next : undefined,
    };
    if (!isAdsSearchPartnersCompatible(axes.adsSearchPartners, next, deliveryForCompat)) {
      patch.adsSearchPartners = 'include';
    }
    if (
      !adsProductGroupsAllowed(next, deliveryForCompat) &&
      axisValueList(axes.productGroup).length
    ) {
      patch.productGroup = undefined;
    }
    setAxis(update, draft, patch);
    if (!isAdsCampaignTypeDeliveryCompatible(next, deliveryValue)) {
      update('channelFilter', 'sitewide');
    }
  }

  function setDelivery(v: string) {
    update('channelFilter', v);
    const patch: Partial<AbSegmentAxes> = {};
    const kept = selectedTypes.filter((t) => adsCampaignTypesForDeliverySplit(v).includes(t));
    if (kept.length !== selectedTypes.length) {
      patch.adsCampaignType = kept.length ? kept : undefined;
    }
    const typesForCompat = kept.length !== selectedTypes.length ? kept : selectedTypes;
    if (!isAdsSearchPartnersCompatible(axes.adsSearchPartners, typesForCompat, v)) {
      patch.adsSearchPartners = 'include';
    }
    if (!adsProductGroupsAllowed(typesForCompat, v) && axisValueList(axes.productGroup).length) {
      patch.productGroup = undefined;
    }
    if (Object.keys(patch).length) setAxis(update, draft, patch);
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      <FieldGroup
        label="Campaign type"
        hint="Multi-select (OR). Empty = All Ads. Delivery cuts must work for every selected type."
      >
        <OptionDropdown
          value={selectedTypes}
          allLabel="All campaign types"
          options={typeOptions}
          loading={optionState?.loading}
          onChange={setCampaignTypes}
        />
      </FieldGroup>

      <FieldGroup
        label="Delivery cut"
        hint="Geo uses physical location (LOCATION_OF_PRESENCE) by default. Impossible pairs with Campaign type are disabled."
      >
        <SegmentedControl options={deliveryOpts} value={deliveryValue} onChange={setDelivery} />
      </FieldGroup>

      <FieldGroup
        label="Brand vs non-brand"
        hint="Brand = campaign name has a Brand label (not NonBrand). Non-brand = everything else, including names with no Brand token."
      >
        <SegmentedControl
          options={brandOpts}
          value={axes.brand ?? 'all'}
          onChange={(v) => setAxis(update, draft, { brand: v as AbSegmentAxes['brand'] })}
        />
      </FieldGroup>

      <FieldGroup
        label="Campaign"
        hint={
          optionState?.error &&
          !/product brand\/type|Product brand|product-data ads/i.test(optionState.error)
            ? optionState.error
            : 'Campaign names from this site’s Google Ads account (with delivery in the lookback).'
        }
      >
        <OptionDropdown
          value={axisValueList(axes.campaign)}
          allLabel="All campaigns"
          options={campaigns}
          loading={optionState?.loading}
          onChange={(v) => setMultiAxis(update, draft, 'campaign', v)}
        />
      </FieldGroup>

      <AdsSearchPartnersField
        campaignType={selectedTypes.length ? selectedTypes : undefined}
        delivery={deliveryForCompat}
        options={partnersOpts}
        value={axes.adsSearchPartners ?? 'include'}
        onChange={(v) =>
          setAxis(update, draft, { adsSearchPartners: v as AbSegmentAxes['adsSearchPartners'] })
        }
      />

      <FieldGroup label="Device">
        <SegmentedControl
          options={deviceOpts}
          value={axes.device ?? 'all'}
          onChange={(v) => setAxis(update, draft, { device: v as AbSegmentAxes['device'] })}
        />
      </FieldGroup>

      <FieldGroup
        label="Conversion action"
        hint="UI only for now — purchases-only is not yet applied to the Ads series or health checks."
      >
        <SegmentedControl
          options={ADS_CONVERSION_ACTION_OPTIONS}
          value={axes.adsConversionAction ?? 'all'}
          onChange={(v) =>
            setAxis(update, draft, {
              adsConversionAction: v as AbSegmentAxes['adsConversionAction'],
            })
          }
        />
      </FieldGroup>

      <FieldGroup
        label="Product group"
        hint={
          !productGroupsEnabled
            ? 'Product brand/type needs Shopping or Performance Max (or All), and All Ads / product-data delivery — not Search text.'
            : optionState?.error &&
                /product brand\/type|Product brand|product-data ads/i.test(optionState.error)
              ? optionState.error
              : 'Product brand / type from shopping performance (needs product-data delivery).'
        }
      >
        <OptionDropdown
          value={axisValueList(axes.productGroup)}
          allLabel="All product groups"
          options={productGroupsEnabled ? productGroups : []}
          loading={optionState?.loading}
          disabled={!productGroupsEnabled}
          onChange={(v) => setMultiAxis(update, draft, 'productGroup', v)}
        />
      </FieldGroup>
    </div>
  );
}

/** Product Google Ads — delivery locked to product-data ads. */
export function AdsProductSegmentFilters({
  draft,
  update,
  optionState,
}: {
  draft: TestDraft;
  update: UpdateFn;
  optionState?: SegmentOptionsState;
}) {
  const axes = axesOf(draft);
  const selectedTypes = axisCampaignTypes(axes.adsCampaignType);
  const campaigns = optionState?.lists?.campaigns ?? [];
  const productGroups = optionState?.lists?.productGroups ?? [];
  const brandOpts = withAvailabilityKeepSelected(
    SEGMENT_BRAND_OPTIONS,
    optionState?.lists?.availableBrand,
    axes.brand ?? 'all',
  );
  const deviceOpts = withAvailabilityKeepSelected(
    SEGMENT_DEVICE_OPTIONS,
    optionState?.lists?.availableDevices,
    axes.device ?? 'all',
  );
  const productGroupsEnabled = adsProductGroupsAllowed(selectedTypes, 'product');
  const typeOptions = adsCampaignTypeMultiOptions(
    optionState?.lists?.availableAdsCampaignTypes,
    'product',
    selectedTypes,
  );

  React.useEffect(() => {
    if (axes.adsSearchPartners && axes.adsSearchPartners !== 'include') {
      setAxis(update, draft, { adsSearchPartners: 'include' });
    }
  }, [axes.adsSearchPartners, draft, update]);

  function setCampaignTypes(values: string[]) {
    const allowed = adsCampaignTypesForDeliverySplit('product').filter((t) => t !== 'all');
    const next = (values as Exclude<import('@argos/types').AdsCampaignType, 'all'>[]).filter((t) =>
      allowed.includes(t),
    );
    const patch: Partial<AbSegmentAxes> = {
      adsCampaignType: next.length ? next : undefined,
    };
    if (!adsProductGroupsAllowed(next, 'product') && axisValueList(axes.productGroup).length) {
      patch.productGroup = undefined;
    }
    setAxis(update, draft, patch);
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      <FieldGroup
        label="Delivery cut"
        hint="Product splits are locked to Ads using product data (Shopping + PMax product)."
      >
        <p
          style={{
            margin: 0,
            fontFamily: tokens.fontUI,
            fontSize: tokens.fontSize.base,
            fontWeight: tokens.fontWeight.medium,
            color: tokens.textPrimary,
          }}
        >
          Ads using product data
        </p>
      </FieldGroup>

      <FieldGroup
        label="Campaign type"
        hint="Multi-select Shopping / Performance Max (OR). Search / Demand Gen / Display are incompatible with product delivery."
      >
        <OptionDropdown
          value={selectedTypes}
          allLabel="All campaign types"
          options={typeOptions}
          loading={optionState?.loading}
          onChange={setCampaignTypes}
        />
      </FieldGroup>

      <FieldGroup
        label="Brand vs non-brand"
        hint="Brand = campaign name has a Brand label (not NonBrand). Non-brand = everything else, including names with no Brand token."
      >
        <SegmentedControl
          options={brandOpts}
          value={axes.brand ?? 'all'}
          onChange={(v) => setAxis(update, draft, { brand: v as AbSegmentAxes['brand'] })}
        />
      </FieldGroup>

      <FieldGroup
        label="Campaign"
        hint={
          optionState?.error &&
          !/product brand\/type|Product brand|product-data ads/i.test(optionState.error)
            ? optionState.error
            : 'Campaign names from this site’s Google Ads account (with delivery in the lookback).'
        }
      >
        <OptionDropdown
          value={axisValueList(axes.campaign)}
          allLabel="All campaigns"
          options={campaigns}
          loading={optionState?.loading}
          onChange={(v) => setMultiAxis(update, draft, 'campaign', v)}
        />
      </FieldGroup>

      <AdsSearchPartnersField
        campaignType={selectedTypes.length ? selectedTypes : undefined}
        delivery="product"
        options={ADS_SEARCH_PARTNERS_OPTIONS}
        value="include"
        onChange={() => undefined}
      />

      <FieldGroup label="Device">
        <SegmentedControl
          options={deviceOpts}
          value={axes.device ?? 'all'}
          onChange={(v) => setAxis(update, draft, { device: v as AbSegmentAxes['device'] })}
        />
      </FieldGroup>

      <FieldGroup
        label="Conversion action"
        hint="UI only for now — purchases-only is not yet applied to the Ads series or health checks."
      >
        <SegmentedControl
          options={ADS_CONVERSION_ACTION_OPTIONS}
          value={axes.adsConversionAction ?? 'all'}
          onChange={(v) =>
            setAxis(update, draft, {
              adsConversionAction: v as AbSegmentAxes['adsConversionAction'],
            })
          }
        />
      </FieldGroup>

      <FieldGroup
        label="Product group"
        hint={
          !productGroupsEnabled
            ? 'Product brand/type needs Shopping or Performance Max (or All).'
            : optionState?.error &&
                /product brand\/type|Product brand|product-data ads/i.test(optionState.error)
              ? optionState.error
              : 'Product brand / type from shopping performance.'
        }
      >
        <OptionDropdown
          value={axisValueList(axes.productGroup)}
          allLabel="All product groups"
          options={productGroupsEnabled ? productGroups : []}
          loading={optionState?.loading}
          disabled={!productGroupsEnabled}
          onChange={(v) => setMultiAxis(update, draft, 'productGroup', v)}
        />
      </FieldGroup>
    </div>
  );
}
