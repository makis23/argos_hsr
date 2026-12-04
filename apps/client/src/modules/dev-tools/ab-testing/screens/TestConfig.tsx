// apps/client/src/modules/dev-tools/ab-testing/screens/TestConfig.tsx
import React, { useState, useEffect, useRef } from 'react';
import {
  ChevronDown,
  Minus,
  Plus,
  Check,
  AlertTriangle,
  AlertCircle,
  Loader2,
  CheckCircle2,
  FlaskConical,
  X,
} from 'lucide-react';
import { tokens, tint } from '../tokens';
import {
  metricChoices,
  defaultPrimaryMetric,
  defaultSupportingMetrics,
  metricLabel,
  metricLabelInline,
  suggestedSupportingMetrics,
  testLengthRange,
  reportMetricList,
  MAX_SENSIBLE_TEST_DAYS,
} from '../metrics';
import { useHover } from '../hooks';
import { StepIndicator } from '../components/StepIndicator';

import ChipInput from '../components/ChipInput';
import {
  fetchSegmentOptions,
  findSettleDateForMetric,
  validateConfig,
  validateTimeSeries,
} from '../abApi';
import type {
  TestDraft,
  TestRow,
  AbTestValidationResult,
  TimeSeriesValidationResult,
} from '@argos/types/src/ab-testing';
import {
  adsCampaignTypesForDeliverySplit,
  adsProductGroupsAllowed,
  axisCampaignTypes,
  isAdsCampaignTypeDeliveryCompatible,
  isAdsSearchPartnersCompatible,
  SegmentOptionsState,
} from '@argos/types';
import { Button } from '../components/Button';
import { buildDraftTest } from '../saveDraft';
import {
  AdsGeoSegmentFilters,
  AdsProductSegmentFilters,
  AdsTimeSeriesSegmentFilters,
  Ga4SplitSegmentFilters,
  Ga4TimeSeriesSegmentFilters,
} from '../SegmentFilterControls';

interface FieldGroupProps {
  label: string;
  hint?: string;
  children: React.ReactNode;
}

function FieldGroup({ label, hint, children }: FieldGroupProps) {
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
      {hint && (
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
      )}
      {children}
    </div>
  );
}

interface SegOption {
  value: string;
  label: string;
  disabled?: boolean;
  title?: string;
}

function SegmentedControl({
  options,
  value,
  onChange,
}: {
  options: SegOption[];
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div
      style={{
        display: 'inline-flex',
        border: `1px solid ${tokens.border}`,
        borderRadius: tokens.radius.lg,
        background: tokens.pageBg,
        overflow: 'hidden',
      }}
    >
      {options.map((opt, idx) => {
        const sel = value === opt.value;
        return (
          <button
            key={opt.value}
            onClick={opt.disabled ? undefined : () => onChange(opt.value)}
            title={opt.title}
            style={{
              height: '32px',
              padding: '0 14px',
              border: 'none',
              borderLeft: idx > 0 ? `1px solid ${tokens.border}` : 'none',
              background: sel ? tokens.surfaceBg : 'transparent',
              color: sel ? tokens.textPrimary : tokens.textSecondary,
              fontFamily: tokens.fontUI,
              fontSize: tokens.fontSize.sm,
              fontWeight: sel ? tokens.fontWeight.semibold : tokens.fontWeight.medium,
              cursor: opt.disabled ? 'not-allowed' : 'pointer',
              opacity: opt.disabled ? 0.4 : 1,
              boxShadow: sel ? '0 1px 3px rgba(0,0,0,0.1)' : 'none',
              transition: 'all 150ms',
              position: 'relative',
              zIndex: sel ? 1 : 0,
            }}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

function CheckboxChip({
  selected,
  onClick,
  children,
}: {
  selected: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      style={{
        height: '28px',
        padding: '0 10px',
        display: 'inline-flex',
        alignItems: 'center',
        gap: '4px',
        borderRadius: tokens.radius.sm,
        border: `1px solid ${selected ? tokens.accentBlue : tokens.border}`,
        background: selected ? 'rgb(var(--ds-brand-primary) / 0.08)' : tokens.surfaceBg,
        color: selected ? tokens.accentBlue : tokens.textSecondary,
        fontFamily: tokens.fontUI,
        fontSize: tokens.fontSize.hint,
        fontWeight: selected ? tokens.fontWeight.semibold : tokens.fontWeight.medium,
        cursor: 'pointer',
        transition: 'all 150ms',
        flexShrink: 0,
      }}
    >
      {selected && <Check style={{ color: tokens.accentBlue }} size={12} strokeWidth={2.5} />}
      {children}
    </button>
  );
}

function StepperBtn({
  onClick,
  disabled,
  children,
}: {
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  const [hov, hovProps] = useHover();
  return (
    <button
      {...hovProps}
      onClick={disabled ? undefined : onClick}
      style={{
        width: '28px',
        height: '28px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: tokens.radius.md,
        border: `1px solid ${tokens.border}`,
        background: hov && !disabled ? tokens.activeSurface : tokens.surfaceBg,
        cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.4 : 1,
        transition: 'background 150ms',
        flexShrink: 0,
      }}
    >
      {children}
    </button>
  );
}

function PercentInput({
  value,
  onChange,
}: {
  value: number;
  onChange: React.ChangeEventHandler<HTMLInputElement>;
}) {
  const [focused, setFocused] = useState(false);
  return (
    <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
      <input
        type="number"
        min="0"
        max="100"
        value={value}
        onChange={onChange}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={{
          width: '120px',
          height: tokens.inputHeight,
          border: `1px solid ${focused ? tokens.accentBlue : tokens.border}`,
          borderRadius: tokens.radius.lg,
          padding: '0 12px',
          fontFamily: tokens.fontUI,
          fontSize: tokens.fontSize.base,
          color: tokens.textPrimary,
          background: tokens.surfaceBg,
          outline: 'none',
          transition: 'border-color 150ms',
          boxSizing: 'border-box',
        }}
      />
      <span
        style={{
          fontFamily: tokens.fontUI,
          fontSize: tokens.fontSize.base,
          color: tokens.textSecondary,
          userSelect: 'none',
        }}
      >
        %
      </span>
    </div>
  );
}

function StyledSelect({
  value,
  onChange,
  children,
}: {
  value: string;
  onChange: React.ChangeEventHandler<HTMLSelectElement>;
  children: React.ReactNode;
}) {
  const [focused, setFocused] = useState(false);
  return (
    <div style={{ position: 'relative', width: '100%' }}>
      <select
        value={value}
        onChange={onChange}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={{
          width: '100%',
          height: tokens.inputHeight,
          border: `1px solid ${focused ? tokens.accentBlue : tokens.border}`,
          borderRadius: tokens.radius.lg,
          padding: '0 32px 0 12px',
          fontFamily: tokens.fontUI,
          fontSize: tokens.fontSize.base,
          color: tokens.textPrimary,
          background: tokens.surfaceBg,
          outline: 'none',
          cursor: 'pointer',
          appearance: 'none',
          WebkitAppearance: 'none',
          transition: 'border-color 150ms',
          boxSizing: 'border-box',
        }}
      >
        {children}
      </select>
      <div
        style={{
          position: 'absolute',
          right: '10px',
          top: '50%',
          transform: 'translateY(-50%)',
          pointerEvents: 'none',
        }}
      >
        <ChevronDown style={{ color: tokens.textSecondary }} size={14} strokeWidth={2} />
      </div>
    </div>
  );
}

function SlackChannelInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [focused, setFocused] = useState(false);
  return (
    <input
      type="text"
      value={value ?? ''}
      onChange={(e) => onChange(e.target.value)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      placeholder="e.g. dungarees"
      style={{
        width: '100%',
        height: tokens.inputHeight,
        border: `1px solid ${focused ? tokens.accentBlue : tokens.border}`,
        borderRadius: tokens.radius.lg,
        padding: '0 12px',
        fontFamily: tokens.fontUI,
        fontSize: tokens.fontSize.base,
        color: tokens.textPrimary,
        background: tokens.surfaceBg,
        outline: 'none',
        transition: 'border-color 150ms',
        boxSizing: 'border-box',
      }}
    />
  );
}

function SimToggle({
  checked,
  onChange,
  onColor,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  onColor: string;
}) {
  return (
    <div
      onClick={() => onChange(!checked)}
      style={{
        width: '32px',
        height: '18px',
        borderRadius: '9px',
        background: checked ? onColor : tokens.border,
        position: 'relative',
        cursor: 'pointer',
        flexShrink: 0,
        transition: 'background 180ms',
      }}
    >
      <div
        style={{
          position: 'absolute',
          top: '2px',
          left: checked ? '16px' : '2px',
          width: '14px',
          height: '14px',
          borderRadius: '50%',
          background: tokens.surfaceBg,
          boxShadow: '0 1px 3px rgba(0,0,0,0.2)',
          transition: 'left 180ms',
        }}
      />
    </div>
  );
}

const DAYS = [
  { key: 'mon', label: 'Mon' },
  { key: 'tue', label: 'Tue' },
  { key: 'wed', label: 'Wed' },
  { key: 'thu', label: 'Thu' },
  { key: 'fri', label: 'Fri' },
  { key: 'sat', label: 'Sat' },
  { key: 'sun', label: 'Sun' },
];

const DATA_SOURCE_OPTIONS: SegOption[] = [
  { value: 'ga4', label: 'GA4' },
  { value: 'shopify', label: 'Shopify' },
  { value: 'google_ads', label: 'Google Ads' },
  { value: 'gsc', label: 'GSC' },
];

const PRODUCT_LIST_OPTIONS: SegOption[] = [
  { value: 'full', label: 'Full Catalog' },
  { value: 'custom', label: 'Custom List' },
];

const TYPE_LABELS: Record<string, string> = {
  geo: 'Geo Split',
  product: 'Product Split',
  time_series: 'Time Series',
};

const MIN_MONTHS = 12;
const MIN_UNITS_GEO = 10;
const MIN_UNITS_PRODUCT = 20;
const MIN_REVENUE = 10000;
const MIN_TRANSACTIONS = 1000;
const MIN_SESSIONS = 10000;
const DOMINANT_THRESHOLD = 0.25;

interface SimStates {
  insufficientHistory: boolean;
  minUnitCount: boolean;
  revenueTooLow: boolean;
  customListNoIds: boolean;
  dominantUnit: boolean;
  lowCoverage: boolean;
}

type SimCheckStatus = 'loading' | 'pass' | 'fail';

interface TestConfigProps {
  setCurrentScreen: (screen: string) => void;
  testDraft: TestDraft;
  setTestDraft: React.Dispatch<React.SetStateAction<TestDraft>>;
  onAddTest?: (test: TestRow) => void;
}

export function TestConfig({
  setCurrentScreen,
  testDraft,
  setTestDraft,
  onAddTest,
}: TestConfigProps) {
  const [showDraftToast, setShowDraftToast] = useState(false);

  function handleSaveAsDraft() {
    if (onAddTest) onAddTest(buildDraftTest(testDraft));
    setShowDraftToast(true);
    setTimeout(() => {
      setShowDraftToast(false);
      setCurrentScreen('testList');
    }, 1500);
  }

  function update(key: keyof TestDraft, val: unknown) {
    setTestDraft((prev) => {
      const next = { ...prev, [key]: val } as TestDraft;
      // Product splits only have a product grain — lock Ads delivery to product data.
      if (
        (key === 'testType' && val === 'product' && prev.dataSource === 'google_ads') ||
        (key === 'dataSource' && val === 'google_ads' && prev.testType === 'product')
      ) {
        next.channelFilter = 'product';
      }
      return next;
    });
  }

  function updateDataSource(val: string) {
    setTestDraft((prev) => {
      const adsOnlyKeys = new Set(['product', 'non_product_search', 'all']);
      let channelFilter = prev.channelFilter;
      if (val === 'google_ads') {
        if (prev.testType === 'product') {
          channelFilter = 'product';
        } else if (!adsOnlyKeys.has(channelFilter) && channelFilter !== 'sitewide') {
          // Drop GA4 channel keys when switching to Ads; keep Ads delivery-split keys.
          channelFilter = 'sitewide';
        }
      } else if (val === 'ga4') {
        if (adsOnlyKeys.has(channelFilter)) channelFilter = 'sitewide';
      } else {
        channelFilter = 'sitewide';
      }
      return {
        ...prev,
        dataSource: val,
        channelFilter,
        granularity:
          val === 'gsc'
            ? 'country'
            : val !== 'shopify' && prev.granularity === 'zip'
              ? 'state'
              : prev.granularity,
      };
    });
  }

  function toggleDay(day: string) {
    setTestDraft((prev) => ({
      ...prev,
      slackDays: prev.slackDays.includes(day)
        ? prev.slackDays.filter((d) => d !== day)
        : [...prev.slackDays, day],
    }));
  }

  const [validationData, setValidationData] = useState<AbTestValidationResult | null>(null);
  const [validating, setValidating] = useState(false);
  const [validationFailed, setValidationFailed] = useState(false);
  const [tsValidationData, setTsValidationData] = useState<TimeSeriesValidationResult | null>(null);
  // Gap handling: which usable before-period segment(s) to include. 'all' = every non-gap period.
  const [tsPeriodSel, setTsPeriodSel] = useState<'all' | number[]>('all');
  const [validationTrigger, setValidationTrigger] = useState(0);
  const [segmentOptionState, setSegmentOptionState] = useState<SegmentOptionsState>({
    loading: false,
    error: null,
    lists: null,
  });

  const segmentOptionsReq = useRef(0);
  const segmentAxesKey = JSON.stringify(testDraft.segmentAxes ?? {});
  const channelForOptions =
    testDraft.testType === 'time_series'
      ? testDraft.tsSegmentFilterType === 'channel'
        ? (testDraft.tsSegmentFilterValue ?? 'sitewide')
        : 'sitewide'
      : testDraft.channelFilter || 'sitewide';

  useEffect(() => {
    const websiteId = testDraft.websiteId;
    if (!websiteId) {
      setSegmentOptionState({ loading: false, error: null, lists: null });
      return;
    }
    const reqId = ++segmentOptionsReq.current;
    setSegmentOptionState((prev) => ({ ...prev, loading: true, error: null }));

    const timer = window.setTimeout(() => {
      fetchSegmentOptions({
        websiteId,
        dataSource: testDraft.dataSource || 'ga4',
        lookbackMonths: testDraft.beforeLookbackMonths ?? 12,
        treatmentDate: testDraft.treatmentDate || undefined,
        channelFilter: channelForOptions,
        segmentAxes: testDraft.segmentAxes,
        googleAdsSegment:
          testDraft.dataSource === 'google_ads'
            ? testDraft.tsSegmentFilterValue || 'whole_account'
            : undefined,
      })
        .then((res) => {
          if (reqId !== segmentOptionsReq.current) return;
          if (res?.success && res.data) {
            const d = res.data;
            const lists = {
              dataSource: d.dataSource,
              campaigns: Array.isArray(d.campaigns) ? d.campaigns : [],
              landingPages: Array.isArray(d.landingPages) ? d.landingPages : [],
              productGroups: Array.isArray(d.productGroups) ? d.productGroups : [],
              window: d.window,
              warning: d.warning,
              availableDevices: d.availableDevices,
              availableNewVsReturning: d.availableNewVsReturning,
              availableChannelValues: d.availableChannelValues,
              availableAdsCampaignTypes: d.availableAdsCampaignTypes,
              availableAdsSearchPartners: d.availableAdsSearchPartners,
              availableBrand: d.availableBrand,
              availableAdsDeliverySplits: d.availableAdsDeliverySplits,
            };
            setSegmentOptionState({
              loading: false,
              error: d.warning || null,
              lists,
            });

            // Drop selections that no longer exist under the cascaded menus.
            setTestDraft((prev) => {
              const axes = prev.segmentAxes ?? {};
              const next = { ...axes };
              let changed = false;
              let nextDraft: TestDraft | null = null;
              const keep = (vals: string[], opts: { value: string }[]) => {
                const set = new Set(opts.map((o) => o.value));
                return vals.filter((v) => set.has(v));
              };
              // Empty option lists are often inconclusive (API miss / poisoned probe) — do not
              // wipe multi-selects. Incompatible Ads product groups are cleared by the hard rule below.
              if (lists.campaigns.length > 0) {
                const camps = keep(
                  Array.isArray(axes.campaign)
                    ? axes.campaign
                    : axes.campaign
                      ? [axes.campaign]
                      : [],
                  lists.campaigns,
                );
                const prevCamps = Array.isArray(axes.campaign)
                  ? axes.campaign
                  : axes.campaign
                    ? [axes.campaign]
                    : [];
                if (camps.join('\0') !== prevCamps.join('\0')) {
                  next.campaign = camps.length ? camps : undefined;
                  changed = true;
                }
              }
              if (lists.landingPages.length > 0) {
                const lands = keep(
                  Array.isArray(axes.landingPage)
                    ? axes.landingPage
                    : axes.landingPage
                      ? [axes.landingPage]
                      : [],
                  lists.landingPages,
                );
                const prevLands = Array.isArray(axes.landingPage)
                  ? axes.landingPage
                  : axes.landingPage
                    ? [axes.landingPage]
                    : [];
                if (lands.join('\0') !== prevLands.join('\0')) {
                  next.landingPage = lands.length ? lands : undefined;
                  changed = true;
                }
              }
              if (lists.productGroups.length > 0) {
                const prods = keep(
                  Array.isArray(axes.productGroup)
                    ? axes.productGroup
                    : axes.productGroup
                      ? [axes.productGroup]
                      : [],
                  lists.productGroups,
                );
                const prevProds = Array.isArray(axes.productGroup)
                  ? axes.productGroup
                  : axes.productGroup
                    ? [axes.productGroup]
                    : [];
                if (prods.join('\0') !== prevProds.join('\0')) {
                  next.productGroup = prods.length ? prods : undefined;
                  changed = true;
                }
              }
              if (
                lists.availableDevices?.length &&
                axes.device &&
                axes.device !== 'all' &&
                !lists.availableDevices.includes(axes.device)
              ) {
                next.device = 'all';
                changed = true;
              }
              if (
                lists.availableNewVsReturning?.length &&
                axes.newVsReturning &&
                axes.newVsReturning !== 'all' &&
                !lists.availableNewVsReturning.includes(axes.newVsReturning)
              ) {
                next.newVsReturning = 'all';
                changed = true;
              }
              if (lists.availableAdsCampaignTypes?.length) {
                const types = axisCampaignTypes(axes.adsCampaignType);
                const kept = types.filter((t) => lists.availableAdsCampaignTypes!.includes(t));
                if (kept.length !== types.length) {
                  next.adsCampaignType = kept.length ? kept : undefined;
                  changed = true;
                }
              }
              if (
                lists.availableBrand?.length &&
                axes.brand &&
                axes.brand !== 'all' &&
                !lists.availableBrand.includes(axes.brand)
              ) {
                next.brand = 'all';
                changed = true;
              }
              if (
                lists.availableAdsSearchPartners?.length &&
                axes.adsSearchPartners &&
                axes.adsSearchPartners !== 'include' &&
                !lists.availableAdsSearchPartners.includes(axes.adsSearchPartners)
              ) {
                next.adsSearchPartners = 'include';
                changed = true;
              }
              if (lists.availableAdsDeliverySplits?.length && prev.dataSource === 'google_ads') {
                const deliveryAllow = new Set(lists.availableAdsDeliverySplits);
                const tsDelivery = prev.tsSegmentFilterValue || 'whole_account';
                if (
                  prev.testType === 'time_series' &&
                  tsDelivery !== 'whole_account' &&
                  !deliveryAllow.has(tsDelivery)
                ) {
                  nextDraft = {
                    ...(nextDraft ?? prev),
                    tsSegmentFilterValue: 'whole_account',
                  };
                  changed = true;
                }
                const geoDelivery = ['product', 'non_product_search'].includes(prev.channelFilter)
                  ? prev.channelFilter
                  : 'sitewide';
                if (
                  (prev.testType === 'geo' || prev.testType === 'product') &&
                  geoDelivery !== 'sitewide' &&
                  !deliveryAllow.has(geoDelivery)
                ) {
                  nextDraft = {
                    ...(nextDraft ?? prev),
                    channelFilter: 'sitewide',
                  };
                  changed = true;
                }
              }
              // Hard rule: Shopping × Search-text (and other impossible pairs) always prune.
              if (prev.dataSource === 'google_ads') {
                const type = next.adsCampaignType ?? axes.adsCampaignType;
                const partners = next.adsSearchPartners ?? axes.adsSearchPartners;
                if (prev.testType === 'time_series') {
                  const del =
                    (nextDraft ?? prev).tsSegmentFilterValue ||
                    prev.tsSegmentFilterValue ||
                    'whole_account';
                  if (!isAdsCampaignTypeDeliveryCompatible(type, del)) {
                    nextDraft = {
                      ...(nextDraft ?? prev),
                      tsSegmentFilterValue: 'whole_account',
                    };
                    changed = true;
                  }
                  if (!isAdsSearchPartnersCompatible(partners, type, del)) {
                    next.adsSearchPartners = 'include';
                    changed = true;
                  }
                  if (
                    !adsProductGroupsAllowed(type, del) &&
                    (Array.isArray(next.productGroup)
                      ? next.productGroup.length
                      : next.productGroup || axes.productGroup)
                  ) {
                    next.productGroup = undefined;
                    changed = true;
                  }
                } else if (prev.testType === 'geo' || prev.testType === 'product') {
                  const del = ['product', 'non_product_search'].includes(
                    (nextDraft ?? prev).channelFilter || prev.channelFilter,
                  )
                    ? (nextDraft ?? prev).channelFilter || prev.channelFilter
                    : 'sitewide';
                  // Product tool stays on product delivery — only prune type, don't reset channelFilter.
                  const effectiveDel = prev.testType === 'product' ? 'product' : del;
                  if (!isAdsCampaignTypeDeliveryCompatible(type, effectiveDel)) {
                    const kept = axisCampaignTypes(type).filter((t) =>
                      adsCampaignTypesForDeliverySplit(effectiveDel).includes(t),
                    );
                    next.adsCampaignType = kept.length ? kept : undefined;
                    changed = true;
                  }
                  if (!isAdsSearchPartnersCompatible(partners, type, effectiveDel)) {
                    next.adsSearchPartners = 'include';
                    changed = true;
                  }
                  if (
                    !adsProductGroupsAllowed(type, effectiveDel) &&
                    (Array.isArray(next.productGroup)
                      ? next.productGroup.length
                      : next.productGroup || axes.productGroup)
                  ) {
                    next.productGroup = undefined;
                    changed = true;
                  }
                }
              }
              if (!changed) return prev;
              const base = nextDraft ?? prev;
              return { ...base, segmentAxes: next };
            });
          } else {
            setSegmentOptionState({
              loading: false,
              error: res?.error || 'Failed to load segment options',
              lists: null,
            });
          }
        })
        .catch((err: unknown) => {
          if (reqId !== segmentOptionsReq.current) return;
          setSegmentOptionState({
            loading: false,
            error: err instanceof Error ? err.message : 'Failed to load segment options',
            lists: null,
          });
        });
    }, 400);

    return () => {
      window.clearTimeout(timer);
    };
  }, [
    testDraft.websiteId,
    testDraft.dataSource,
    testDraft.treatmentDate,
    testDraft.beforeLookbackMonths,
    channelForOptions,
    segmentAxesKey,
    testDraft.tsSegmentFilterValue,
  ]);

  useEffect(() => {
    if (!testDraft.website || !testDraft.testType) return;
    let cancelled = false;
    setValidating(true);
    setValidationData(null);
    setValidationFailed(false);
    setTsValidationData(null);
    // Google Ads time-series (#779 Tier-3) validates against the ad-platform series for the chosen
    // segment (not the GA4 baseline checks). Runs only the Google Ads validation and skips the
    // GA4 validateConfig path entirely.
    if (testDraft.testType === 'time_series' && testDraft.dataSource === 'google_ads') {
      if (!testDraft.treatmentDate) {
        setValidating(false);
        return;
      }
      (
        validateTimeSeries({
          websiteName: testDraft.website,
          treatmentDate: testDraft.treatmentDate,
          lookbackMonths: testDraft.beforeLookbackMonths ?? 12,
          dataSource: 'google_ads',
          websiteId: testDraft.websiteId,
          googleAdsSegment: testDraft.tsSegmentFilterValue || 'whole_account',
          segmentAxes: testDraft.segmentAxes,
        }) as Promise<{ success?: boolean; data?: TimeSeriesValidationResult }>
      )
        .then((res) => {
          if (!cancelled && res?.success && res.data) setTsValidationData(res.data);
        })
        .catch(() => {
          if (!cancelled) setValidationFailed(true);
        })
        .finally(() => {
          if (!cancelled) setValidating(false);
        });
      return () => {
        cancelled = true;
      };
    }
    // For time series, use 'geo' as the API testType to get basic data availability checks
    const apiTestType = testDraft.testType === 'time_series' ? 'geo' : testDraft.testType;
    const channelFilterForApi =
      testDraft.testType === 'time_series'
        ? testDraft.tsSegmentFilterType === 'channel'
          ? (testDraft.tsSegmentFilterValue ?? 'sitewide')
          : 'sitewide'
        : testDraft.testType === 'product' && testDraft.dataSource === 'google_ads'
          ? 'product'
          : testDraft.channelFilter;

    const baseValidation = (
      validateConfig({
        websiteName: testDraft.website,
        testType: apiTestType,
        dataSource: testDraft.dataSource,
        country: testDraft.testType === 'geo' ? testDraft.country : undefined,
        channelFilter: channelFilterForApi,
        granularity: testDraft.testType === 'geo' ? testDraft.granularity : undefined,
        segmentAxes: testDraft.segmentAxes,
      }) as Promise<{ success?: boolean; data?: AbTestValidationResult }>
    ).then((res) => {
      if (!cancelled && res?.success && res.data) setValidationData(res.data);
    });

    const tsValidation =
      testDraft.testType === 'time_series' && testDraft.treatmentDate
        ? (
            validateTimeSeries({
              websiteName: testDraft.website,
              treatmentDate: testDraft.treatmentDate,
              lookbackMonths: testDraft.beforeLookbackMonths ?? 12,
              channelFilter: channelFilterForApi,
              segmentAxes: testDraft.segmentAxes,
            }) as Promise<{ success?: boolean; data?: TimeSeriesValidationResult }>
          ).then((res) => {
            if (!cancelled && res?.success && res.data) {
              setTsValidationData(res.data);
              // C2: cap the lookback to the history that actually exists before the treatment date.
              const max = res.data.maxLookbackMonths;
              const cap = max && max > 0 ? Math.min(24, max) : 24;
              if ((testDraft.beforeLookbackMonths ?? 12) > cap) update('beforeLookbackMonths', cap);
            }
          })
        : Promise.resolve();

    Promise.all([baseValidation, tsValidation])
      .catch(() => {
        if (!cancelled) setValidationFailed(true);
      })
      .finally(() => {
        if (!cancelled) setValidating(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    testDraft.website,
    testDraft.testType,
    testDraft.dataSource,
    testDraft.country,
    testDraft.channelFilter,
    testDraft.granularity,
    testDraft.treatmentDate,
    testDraft.beforeLookbackMonths,
    testDraft.tsSegmentFilterType,
    testDraft.tsSegmentFilterValue,
    segmentAxesKey,
    validationTrigger,
  ]);

  // Gap handling: when a new time-series validation arrives, reset to "all usable periods" (which
  // already excludes detected gaps) and record the selected ranges on the draft so the run drops
  // gap days. Keyed on the segment set so re-validating with the same data doesn't clobber a choice.
  // Skip while validation is cleared/loading — otherwise remount wiped tsSelectedPeriods to
  // undefined before the probe returned, which made Back to configuration look like a reset.
  const tsSegKey = (tsValidationData?.segments ?? [])
    .map((s) => `${s.startDate}:${s.endDate}`)
    .join('|');
  useEffect(() => {
    if (testDraft.testType !== 'time_series') return;
    if (!tsValidationData) return;
    const segs = tsValidationData.segments ?? [];
    setTsPeriodSel('all');
    update(
      'tsSelectedPeriods',
      segs.length > 0
        ? segs.map((s) => ({ startDate: s.startDate, endDate: s.endDate }))
        : undefined,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tsSegKey, testDraft.testType]);

  const [showSimModal, setShowSimModal] = useState(false);
  const [simStates, setSimStates] = useState<SimStates>({
    insufficientHistory: false,
    minUnitCount: false,
    revenueTooLow: false,
    customListNoIds: false,
    dominantUnit: false,
    lowCoverage: false,
  });
  const [simBtnHov, setSimBtnHov] = useState(false);

  function toggleSim(key: keyof SimStates) {
    setSimStates((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  const isGeo = testDraft.testType === 'geo';
  const isTimeSeries = testDraft.testType === 'time_series';

  // Gap handling: usable before-period segments from validation. >1 means a gap split the window,
  // so the user gets a period picker. tsSelectedIdx/tsSelectedSegs reflect the current choice.
  const tsSegments = tsValidationData?.segments ?? [];
  const hasGapChoice = isTimeSeries && tsSegments.length > 1;
  const tsSelectedIdx = tsPeriodSel === 'all' ? tsSegments.map((s) => s.index) : tsPeriodSel;
  const tsSelectedSegs = tsSegments.filter((s) => tsSelectedIdx.includes(s.index));
  // A gap can sit at the leading edge of the window, leaving exactly one usable period — there is
  // then no choice to offer, so the "Data periods" selector is hidden. The excluded days must still
  // be surfaced: without this the screen advertised e.g. "21 months (638 days)" while 360 of those
  // days were a zero-revenue outage and the real baseline was ~278 days.
  const tsGapDaysExcluded = (tsValidationData?.gapPeriods ?? []).reduce(
    (a: number, g: { days: number }) => a + g.days,
    0,
  );
  const tsUsableBaselineDays = tsSegments.length
    ? tsSelectedSegs.reduce((a: number, sg: { days: number }) => a + sg.days, 0)
    : null;
  const tsGapNoChoice = isTimeSeries && !hasGapChoice && tsGapDaysExcluded > 0;
  function applyPeriodSel(next: number[]) {
    if (next.length === 0) return; // never allow an empty baseline
    setTsPeriodSel(next.length === tsSegments.length ? 'all' : next);
    const segs = tsSegments.filter((s) => next.includes(s.index));
    update(
      'tsSelectedPeriods',
      segs.map((s) => ({ startDate: s.startDate, endDate: s.endDate })),
    );
  }

  // Time series derived values — computed here so the JSX stays clean
  const tsLookback = testDraft.beforeLookbackMonths ?? 3;
  // C2: cap the lookback stepper at the history that actually exists (from the validation probe).
  // Defaults to 24 until the probe returns, or when it can't determine a max.
  const tsMaxLookback = tsValidationData?.maxLookbackMonths
    ? Math.min(24, tsValidationData.maxLookbackMonths)
    : 24;
  const tsForecastOn = testDraft.forecastEnabled ?? false;
  const tsIsAds = testDraft.dataSource === 'google_ads';
  /**
   * The metric the verdict is judged on. Defaults differ by source because the
   * metric a change actually moves differs: on Ads a feed or copy change shows up
   * in matching quality long before it shows up in revenue.
   */
  const tsPrimaryMetric = testDraft.primaryMetric ?? defaultPrimaryMetric(tsIsAds);
  const tsTargetLiftPct = testDraft.targetLiftPct ?? 5;
  /**
   * Context metrics on the report. Pre-ticked with the parts the primary metric decomposes into,
   * because a ratio read alone is ambiguous — but the user can untick them, and then the report
   * shows the primary metric and nothing else.
   */
  const tsSupporting = testDraft.supportingMetrics ?? defaultSupportingMetrics();

  /** The metrics the report will show, which is exactly the set that needs a plan. */
  const tsReportMetrics = reportMetricList(tsPrimaryMetric, tsSupporting);
  /** This metric's target, falling back to the test-wide default. */
  const tsTargetFor = (metric: string) =>
    testDraft.tsMetricTargetLifts?.[metric] ?? tsTargetLiftPct;
  const tsSetMetricTarget = (metric: string, value: number) => {
    update('tsMetricTargetLifts', {
      ...(testDraft.tsMetricTargetLifts ?? {}),
      [metric]: value,
    } as Record<string, number>);
    // Keep the test-wide target in lockstep with the verdict metric — the report still reads it.
    if (metric === tsPrimaryMetric) update('targetLiftPct', value);
  };

  /**
   * End-date proposal — only when the user clicks "Set end date" on a row.
   *
   * A hand-typed date (or dropping the metric) must win immediately over an in-flight scan:
   * bump the generation so the late reply cannot overwrite, clear busy so Run Analysis unlocks.
   */
  const [settleBusyMetric, setSettleBusyMetric] = useState<string | null>(null);
  const [settleProgressPct, setSettleProgressPct] = useState(0);
  const [settleErrorByMetric, setSettleErrorByMetric] = useState<Record<string, string>>({});
  /** Date pickers stay locked until Set end date has finished once for that metric (or a date is already on the draft). */
  const [settleDateUnlocked, setSettleDateUnlocked] = useState<Record<string, boolean>>({});
  const settleGenByMetricRef = useRef<Record<string, number>>({});
  const settleBusyRef = useRef(false);

  const markSettleDateUnlocked = (metric: string) => {
    setSettleDateUnlocked((prev) => (prev[metric] ? prev : { ...prev, [metric]: true }));
  };

  const cancelSettle = (metric?: string) => {
    const targets =
      metric != null
        ? [metric]
        : settleBusyMetric
          ? [settleBusyMetric]
          : Object.keys(settleGenByMetricRef.current);
    for (const m of targets) {
      settleGenByMetricRef.current[m] = (settleGenByMetricRef.current[m] ?? 0) + 1;
    }
    if (metric == null || settleBusyMetric === metric) {
      settleBusyRef.current = false;
      setSettleBusyMetric(null);
      setSettleProgressPct(0);
    }
    if (metric) {
      setSettleErrorByMetric((prev) => {
        if (!prev[metric]) return prev;
        const next = { ...prev };
        delete next[metric];
        return next;
      });
    }
  };

  /**
   * Set one metric's end date, and keep the test-wide end date as the latest of them.
   *
   * `ab_tests` has a single `end_date` column and the list, the report header and the launch
   * payload all read it. Deriving it from the plan rather than asking for it twice keeps every one
   * of those correct without a schema change: the test ends when its last metric does.
   */
  const tsSetMetricEnd = (metric: string, value: string) => {
    // Manual date wins over "Set end date" mid-scan — stop waiting and keep this value.
    cancelSettle(metric);
    markSettleDateUnlocked(metric);
    const next: Record<string, string> = { ...(testDraft.tsMetricEndDates ?? {}) };
    if (value) next[metric] = value;
    else delete next[metric];
    update('tsMetricEndDates', next);
    const all = Object.values(next).filter(Boolean).sort();
    update('tsEndDate', all.length ? all[all.length - 1]! : '');
  };

  /**
   * Change which metrics the report shows, and drop the plan rows belonging to the ones removed.
   *
   * The plan is keyed by metric, so unticking a metric left its end date and target behind. No row
   * displayed them, but the test-wide end date is derived as the latest date in that map -- so a
   * metric that is no longer on the report could still be the thing deciding when the test ends.
   * Changing the primary metric was worse: it clears the supporting list, which left every row of
   * the previous plan in place and unreachable.
   */
  const tsSetReportMetrics = (primary: string, supporting: string[]) => {
    const prevPrimary = testDraft.primaryMetric ?? defaultPrimaryMetric(tsIsAds);
    const keep = new Set(reportMetricList(primary, supporting));
    // Skipping a metric that is mid-scan must unlock Run Analysis the same way a hand date does.
    if (settleBusyMetric && !keep.has(settleBusyMetric)) cancelSettle(settleBusyMetric);
    const dates: Record<string, string> = {};
    Object.entries(testDraft.tsMetricEndDates ?? {}).forEach(([k, v]) => {
      if (keep.has(k) && v) dates[k] = v;
    });
    // New verdict metric needs its own Set end date pass — don't keep a date from when it was
    // only supporting (or from another primary) at a different target.
    if (primary !== prevPrimary) delete dates[primary];
    const targets: Record<string, number> = {};
    Object.entries(testDraft.tsMetricTargetLifts ?? {}).forEach(([k, v]) => {
      if (keep.has(k)) targets[k] = v;
    });
    update('primaryMetric', primary);
    update('supportingMetrics', supporting);
    update('tsMetricEndDates', dates);
    update('tsMetricTargetLifts', targets);
    const all = Object.values(dates).filter(Boolean).sort();
    update('tsEndDate', all.length ? all[all.length - 1]! : '');
  };

  /** A test may be planned into the future, but not past the point where nobody reads it. */
  const tsMaxEndDate = (() => {
    const base = testDraft.treatmentDate
      ? new Date(testDraft.treatmentDate + 'T00:00:00Z')
      : new Date();
    base.setUTCDate(base.getUTCDate() + MAX_SENSIBLE_TEST_DAYS);
    return base.toISOString().slice(0, 10);
  })();
  const tsTreatDate = testDraft.treatmentDate ? new Date(testDraft.treatmentDate) : null;
  const tsEndDt = testDraft.tsEndDate ? new Date(testDraft.tsEndDate) : new Date();
  const tsBeforeEnd = tsTreatDate ? new Date(tsTreatDate.getTime() - 86400000) : null;
  const tsBeforeStart = (() => {
    if (!tsTreatDate) return null;
    const d = new Date(tsTreatDate);
    d.setMonth(d.getMonth() - tsLookback);
    return d;
  })();
  const tsDaysBetween = (a: Date, b: Date) =>
    Math.max(0, Math.round((b.getTime() - a.getTime()) / 86400000) + 1);
  const tsBeforeDays =
    tsBeforeStart && tsBeforeEnd ? tsDaysBetween(tsBeforeStart, tsBeforeEnd) : null;
  const tsAfterDays = tsTreatDate ? tsDaysBetween(tsTreatDate, tsEndDt) : null;
  const tsDaysUntilToday = tsTreatDate
    ? Math.round((new Date().getTime() - tsTreatDate.getTime()) / 86400000)
    : 0;
  const tsFmtDate = (d: Date) =>
    d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const tsDateStyle = {
    fontFamily: tokens.fontUI,
    fontSize: tokens.fontSize.sm,
    fontWeight: tokens.fontWeight.semibold,
    color: tokens.textPrimary,
  };
  const tsLabelStyle = {
    fontFamily: tokens.fontUI,
    fontSize: tokens.fontSize.hint,
    color: tokens.textSecondary,
  };
  // The seasonal model averages each calendar month across the baseline, so 12 months gives it a
  // single observation per month -- one anomalous December becomes the whole December expectation.
  // Dungarees at 12 months came back unreliable (45/100) with no significance test; at 24 it was
  // rough (47/100) and produced p-values. More history is materially better, not merely tidier.
  const tsLookbackQuality =
    tsLookback >= 24
      ? {
          label: 'Recommended — two or more readings per calendar month',
          color: tokens.successGreen,
        }
      : tsLookback >= 12
        ? {
            label: 'Workable — but only one reading per calendar month; 24 months forecasts better',
            color: tokens.warningAmber,
          }
        : tsLookback >= 6
          ? { label: 'Moderate — may miss part of the seasonal cycle', color: tokens.warningAmber }
          : {
              label: 'Short — good for recent trend only, not seasonality',
              color: tokens.warningAmber,
            };
  const testCount = testDraft.numGroups - 1;
  const groupLabel = `${testDraft.numGroups} groups (Control + ${testCount} Test${testCount > 1 ? 's' : ''})`;

  const subtitleParts = [
    testDraft.client,
    testDraft.website,
    TYPE_LABELS[testDraft.testType],
  ].filter((x): x is string => Boolean(x));
  const subtitle =
    subtitleParts.length === 3 ? subtitleParts.join(' — ') : 'Configure your test parameters';

  const warnShopifySessions =
    testDraft.dataSource === 'shopify' && testDraft.splitMetric === 'sessions';
  const warnGSC = testDraft.dataSource === 'gsc';
  // Google Ads now supports time-series, product splits, AND geo splits (#779 Tier-3, Phase 3c),
  // so there's no unsupported Google Ads combo to warn about.
  const hasValidationError = warnShopifySessions || (warnGSC && !isGeo);
  // #779 Tier-3: Google Ads product splits measure conversion value, not GA4 revenue.
  const revNoun = testDraft.dataSource === 'google_ads' ? 'conversion value' : 'revenue';
  // Secondary metric noun: Google Ads = conversions, GA4 geo = transactions (orders), GA4 product =
  // items (itemsPurchased).
  const txnNoun =
    testDraft.dataSource === 'google_ads' ? 'conversions' : isGeo ? 'transactions' : 'items';

  const testGroupCount = testDraft.numGroups - 1;
  const minUnits = (isGeo ? MIN_UNITS_GEO : MIN_UNITS_PRODUCT) * testGroupCount;

  const realUnsupported = validationData != null && !validationData.supported;
  const realInsufficientHistory = !!(
    validationData?.supported &&
    validationData.monthsAvailable != null &&
    validationData.monthsAvailable < MIN_MONTHS
  );
  const realMinUnitCount = !!(
    validationData?.supported &&
    validationData.unitCount != null &&
    validationData.unitCount < minUnits
  );
  const realRevenueTooLow = !!(
    validationData?.supported &&
    testDraft.splitMetric === 'revenue' &&
    validationData.totalRevenue != null &&
    validationData.totalRevenue < MIN_REVENUE
  );
  const realTransactionsTooLow = !!(
    validationData?.supported &&
    testDraft.splitMetric === 'transactions' &&
    validationData.totalTransactions != null &&
    validationData.totalTransactions < MIN_TRANSACTIONS
  );
  const realSessionsTooLow = !!(
    validationData?.supported &&
    testDraft.splitMetric === 'sessions' &&
    validationData.totalSessions != null &&
    validationData.totalSessions < MIN_SESSIONS
  );
  const realDominantUnit = !!(
    validationData?.supported &&
    validationData.dominantUnit != null &&
    (validationData.dominantUnit.pct ?? 0) >= DOMINANT_THRESHOLD
  );
  const realLowCoverage = testDraft.holdout > 50;

  const blockUnsupported = realUnsupported;
  const blockInsufficientHistory = realInsufficientHistory || simStates.insufficientHistory;
  const blockMinUnitCount = realMinUnitCount || simStates.minUnitCount;
  const blockMetricTooLow =
    realRevenueTooLow || realTransactionsTooLow || realSessionsTooLow || simStates.revenueTooLow;
  const blockCustomListNoIds =
    (!isGeo && testDraft.productListType === 'custom' && testDraft.productIds.length === 0) ||
    (simStates.customListNoIds && !isGeo && testDraft.productListType === 'custom');
  const hasBlockingError =
    blockUnsupported ||
    blockInsufficientHistory ||
    blockMinUnitCount ||
    blockMetricTooLow ||
    blockCustomListNoIds;

  const warnDominantUnit = realDominantUnit || simStates.dominantUnit;
  const warnLowCoverage = realLowCoverage || simStates.lowCoverage;

  function checkStatus(realCondition: boolean): SimCheckStatus {
    if (validating || !validationData) return 'loading';
    return realCondition ? 'fail' : 'pass';
  }

  const simCheckStatuses: Partial<Record<keyof SimStates, SimCheckStatus>> = {
    insufficientHistory: checkStatus(realInsufficientHistory),
    minUnitCount: checkStatus(realMinUnitCount),
    revenueTooLow: checkStatus(realRevenueTooLow || realTransactionsTooLow || realSessionsTooLow),
    dominantUnit: checkStatus(realDominantUnit),
    lowCoverage: checkStatus(realLowCoverage),
  };

  interface SimRowProps {
    label: string;
    stateKey: keyof SimStates;
    onColor: string;
    isLast?: boolean;
  }

  function SimRow({ label, stateKey, onColor, isLast = false }: SimRowProps) {
    const st = simCheckStatuses[stateKey];
    return (
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '8px 0',
          borderBottom: isLast ? 'none' : `1px solid ${tokens.divider}`,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <span
            style={{
              fontFamily: tokens.fontUI,
              fontSize: tokens.fontSize.base,
              fontWeight: tokens.fontWeight.regular,
              color: tokens.textPrimary,
            }}
          >
            {label}
          </span>
          {st === 'loading' && (
            <Loader2
              size={11}
              strokeWidth={2}
              style={{
                animation: 'spinIcon 1s linear infinite',
                flexShrink: 0,
                color: tokens.textSecondary,
              }}
            />
          )}
          {st === 'pass' && (
            <span
              style={{
                fontFamily: tokens.fontUI,
                fontSize: '11px',
                fontWeight: 700,
                color: tokens.successGreen,
                letterSpacing: '0.3px',
              }}
            >
              PASS
            </span>
          )}
          {st === 'fail' && (
            <span
              style={{
                fontFamily: tokens.fontUI,
                fontSize: '11px',
                fontWeight: 700,
                color: tokens.dangerRed,
                letterSpacing: '0.3px',
              }}
            >
              FAIL
            </span>
          )}
        </div>
        <SimToggle
          checked={simStates[stateKey]}
          onChange={() => toggleSim(stateKey)}
          onColor={onColor}
        />
      </div>
    );
  }

  const warnBannerStyle: React.CSSProperties = {
    display: 'flex',
    alignItems: 'flex-start',
    gap: '8px',
    background: 'rgb(var(--ds-brand-warning) / 0.08)',
    border: '1px solid rgb(var(--ds-brand-warning) / 0.3)',
    borderRadius: tokens.radius.lg,
    padding: '10px 14px',
    marginTop: '8px',
  };
  const warnTextStyle: React.CSSProperties = {
    fontFamily: tokens.fontUI,
    fontSize: tokens.fontSize.sm,
    fontWeight: tokens.fontWeight.regular,
    color: tokens.warningAmber,
    lineHeight: 1.5,
  };
  const errBannerStyle: React.CSSProperties = {
    display: 'flex',
    alignItems: 'flex-start',
    gap: '10px',
    background: 'rgb(var(--ds-brand-error) / 0.08)',
    border: '1px solid rgb(var(--ds-brand-error) / 0.3)',
    borderRadius: tokens.radius.lg,
    padding: '12px 16px',
  };
  const errTextStyle: React.CSSProperties = {
    fontFamily: tokens.fontUI,
    fontSize: tokens.fontSize.sm,
    fontWeight: tokens.fontWeight.regular,
    color: tokens.dangerRed,
    lineHeight: 1.5,
  };
  const previewBannerStyle: React.CSSProperties = {
    display: 'flex',
    alignItems: 'flex-start',
    gap: '10px',
    background: 'rgba(124,58,237,0.06)',
    border: '1px dashed rgba(124,58,237,0.35)',
    borderRadius: tokens.radius.lg,
    padding: '12px 16px',
  };
  const previewTextStyle: React.CSSProperties = {
    fontFamily: tokens.fontUI,
    fontSize: tokens.fontSize.sm,
    fontWeight: tokens.fontWeight.regular,
    color: tokens.purple,
    lineHeight: 1.5,
  };

  const geoGranOptions: SegOption[] = [
    { value: 'state', label: 'State' },
    {
      value: 'zip',
      label: 'ZIP Code',
      disabled: testDraft.dataSource !== 'shopify',
      title: testDraft.dataSource !== 'shopify' ? 'Available with Shopify only' : undefined,
    },
  ];

  const cardStyle: React.CSSProperties = {
    background: tokens.surfaceBg,
    border: `1px solid ${tokens.border}`,
    borderRadius: tokens.radius.lg,
    padding: '24px',
  };

  const sectionLabelStyle: React.CSSProperties = {
    fontFamily: tokens.fontUI,
    fontSize: tokens.fontSize.md,
    fontWeight: tokens.fontWeight.semibold,
    color: tokens.textPrimary,
    marginBottom: '20px',
  };

  const realCustomListNoIds =
    !isGeo && testDraft.productListType === 'custom' && testDraft.productIds.length === 0;
  const hasRealBlockingError =
    realUnsupported ||
    realInsufficientHistory ||
    realMinUnitCount ||
    realRevenueTooLow ||
    realTransactionsTooLow ||
    realSessionsTooLow ||
    realCustomListNoIds;
  const validationPending =
    !isTimeSeries && testDraft.website && testDraft.testType && !validationData && !validating;
  // Required for new tests only. Tests launched before the rule existed have no end date, and
  // blocking those would make an already-saved test impossible to re-open and re-run.
  const tsEndDateRequired = !testDraft.dbTestId;
  /**
   * The metrics on the report with no end date yet.
   *
   * Every one of them blocks Run Analysis. The button used to grey out saying nothing, and the
   * empty field sits at the bottom of a seven-row table below the fold, so the only way to find
   * it was to check each row by hand.
   */
  const tsMetricsMissingEndDate = isTimeSeries
    ? tsReportMetrics.filter((mk) => !testDraft.tsMetricEndDates?.[mk])
    : [];

  const isDisabled = isTimeSeries
    ? !testDraft.treatmentDate ||
      // Every metric on the report needs a date. It used to check the one global field, which
      // stayed blank once that field was replaced by the per-metric plan -- so a fully configured
      // test could not be run. The list is shared with the message below so the two cannot drift.
      (tsEndDateRequired && tsMetricsMissingEndDate.length > 0) ||
      // Do not run while Set end date is still scanning — a late reply would race the plan.
      // Hand-picking a date or dropping the metric cancels the scan and unlocks this again.
      settleBusyMetric != null
    : hasValidationError ||
      hasRealBlockingError ||
      validating ||
      !!validationPending ||
      validationFailed;

  const noiseSuggestedDate = (metric: string, target: number): string => {
    const noise = tsValidationData?.metricNoise?.[metric];
    if (!testDraft.treatmentDate || !noise || !(target > 0)) return '';
    const r = testLengthRange(noise.cvPct, target);
    if (!r || r.mid > MAX_SENSIBLE_TEST_DAYS) return '';
    const d = new Date(testDraft.treatmentDate + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + r.mid);
    return d.toISOString().slice(0, 10);
  };

  const applyEndDate = (metric: string, date: string) => {
    setTestDraft((prev) => {
      const keep = new Set(
        reportMetricList(prev.primaryMetric ?? tsPrimaryMetric, prev.supportingMetrics ?? []),
      );
      const nextDates: Record<string, string> = { ...(prev.tsMetricEndDates ?? {}) };
      nextDates[metric] = date;
      for (const k of Object.keys(nextDates)) {
        if (!keep.has(k)) delete nextDates[k];
      }
      const all = Object.values(nextDates).filter(Boolean).sort();
      return {
        ...prev,
        tsMetricEndDates: nextDates,
        tsEndDate: all.length ? all[all.length - 1]! : '',
      };
    });
  };

  const setMetricEndDate = (metric: string) => {
    if (!testDraft.treatmentDate || !testDraft.websiteId) return;
    if (settleBusyRef.current) return;
    const target = tsTargetFor(metric);
    if (!(target > 0)) return;

    const today = new Date().toISOString().slice(0, 10);
    const past = testDraft.treatmentDate < today;

    // Future: instant noise plan — no weekly replay.
    if (!past) {
      const suggested = noiseSuggestedDate(metric, target);
      if (!suggested) {
        markSettleDateUnlocked(metric);
        setSettleErrorByMetric((prev) => ({
          ...prev,
          [metric]: tsValidationData?.metricNoise?.[metric]
            ? 'A change that size cannot be measured on this account.'
            : 'Validate the config first so this metric can be sized.',
        }));
        return;
      }
      applyEndDate(metric, suggested);
      markSettleDateUnlocked(metric);
      setSettleErrorByMetric((prev) => {
        if (!prev[metric]) return prev;
        const next = { ...prev };
        delete next[metric];
        return next;
      });
      return;
    }

    const gen = (settleGenByMetricRef.current[metric] ?? 0) + 1;
    settleGenByMetricRef.current[metric] = gen;
    settleBusyRef.current = true;
    setSettleBusyMetric(metric);
    setSettleProgressPct(0);
    setSettleErrorByMetric((prev) => {
      if (!prev[metric]) return prev;
      const next = { ...prev };
      delete next[metric];
      return next;
    });

    findSettleDateForMetric(
      {
        websiteId: testDraft.websiteId,
        websiteName: testDraft.website,
        treatmentDate: testDraft.treatmentDate,
        beforeLookbackMonths: testDraft.beforeLookbackMonths,
        forecastEnabled: true,
        dataSource: testDraft.dataSource,
        googleAdsSegment: testDraft.googleAdsSegment,
        segmentAxes: testDraft.segmentAxes ?? null,
        beforePeriods: testDraft.tsSelectedPeriods ?? undefined,
      },
      metric,
      target,
      (d, t) => {
        if (settleGenByMetricRef.current[metric] !== gen) return;
        setSettleProgressPct(t > 0 ? Math.round((100 * d) / t) : 0);
      },
    )
      .then((point) => {
        if (settleGenByMetricRef.current[metric] !== gen) return;
        if (point.settled && point.date) {
          applyEndDate(metric, point.date);
        } else {
          setSettleErrorByMetric((prev) => ({
            ...prev,
            [metric]:
              'No settled call on the data available for this target. Set a date by hand, raise the target, or drop the metric.',
          }));
        }
      })
      .catch((e: unknown) => {
        if (settleGenByMetricRef.current[metric] !== gen) return;
        setSettleErrorByMetric((prev) => ({
          ...prev,
          [metric]: e instanceof Error ? e.message : 'could not work out dates',
        }));
      })
      .finally(() => {
        if (settleGenByMetricRef.current[metric] !== gen) return;
        markSettleDateUnlocked(metric);
        settleBusyRef.current = false;
        setSettleBusyMetric(null);
        setSettleProgressPct(0);
      });
  };

  /** One plan row — same Set end date path for the primary (e.g. CPC) and every supporting metric. */
  const renderMetricPlanRow = (mk: string, opts?: { verdict?: boolean }) => {
    const noise = tsValidationData?.metricNoise?.[mk];
    const target = tsTargetFor(mk);
    const r = noise ? testLengthRange(noise.cvPct, target) : null;
    const tooLong = r != null && r.mid > MAX_SENSIBLE_TEST_DAYS;
    const current = testDraft.tsMetricEndDates?.[mk] ?? '';
    const rowBusy = settleBusyMetric === mk;
    const rowError = settleErrorByMetric[mk];
    const anyBusy = settleBusyMetric != null;
    // Locked while any row is calculating; after the first Set end date pass (or a date already
    // on the draft from a prior visit) the picker is available for hand edits.
    const dateInactive = anyBusy || (!current && !settleDateUnlocked[mk]);
    return (
      <div key={mk} style={{ marginBottom: '10px' }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
            flexWrap: 'wrap',
          }}
        >
          <span
            style={{
              ...tsLabelStyle,
              minWidth: '150px',
              color: tokens.textPrimary,
              fontWeight: tokens.fontWeight.semibold,
            }}
          >
            {metricLabel(mk, tsIsAds)}
            {opts?.verdict ? ' (verdict)' : ''}
          </span>
          <input
            type="date"
            value={current}
            disabled={dateInactive}
            onChange={(e) => tsSetMetricEnd(mk, e.target.value)}
            min={testDraft.treatmentDate ?? undefined}
            max={tsMaxEndDate}
            style={{
              height: '30px',
              border: `1px solid ${current ? tokens.border : tokens.warningAmber}`,
              borderRadius: tokens.radius.sm,
              padding: '0 8px',
              fontFamily: tokens.fontUI,
              fontSize: tokens.fontSize.hint,
              color: tokens.textPrimary,
              background: tokens.surfaceBg,
              outline: 'none',
              cursor: dateInactive ? 'default' : 'pointer',
              opacity: dateInactive ? 0.55 : 1,
            }}
          />
          <StyledSelect
            value={String(target)}
            onChange={(e) => tsSetMetricTarget(mk, Number(e.target.value))}
          >
            {[2, 3, 5, 10, 15, 20].map((v) => (
              <option key={v} value={String(v)}>
                {v}% or larger
              </option>
            ))}
          </StyledSelect>
          <button
            type="button"
            disabled={rowBusy || (anyBusy && !rowBusy) || !testDraft.treatmentDate}
            onClick={() => setMetricEndDate(mk)}
            style={{
              height: '30px',
              padding: '0 10px',
              border: `1px solid ${tokens.border}`,
              borderRadius: tokens.radius.sm,
              background: tokens.surfaceBg,
              color: tokens.textPrimary,
              fontFamily: tokens.fontUI,
              fontSize: tokens.fontSize.hint,
              fontWeight: tokens.fontWeight.semibold,
              cursor:
                rowBusy || (anyBusy && !rowBusy) || !testDraft.treatmentDate
                  ? 'default'
                  : 'pointer',
              opacity: rowBusy || (anyBusy && !rowBusy) ? 0.55 : 1,
            }}
          >
            Set end date
          </button>
          {rowBusy && <span style={tsLabelStyle}>Calculating {settleProgressPct}%</span>}
        </div>
        {rowError && <p style={{ ...tsLabelStyle, marginTop: '4px' }}>{rowError}</p>}
        {tooLong && (
          <div style={{ ...warnBannerStyle, marginTop: '4px' }}>
            <AlertTriangle
              size={14}
              strokeWidth={2}
              style={{
                flexShrink: 0,
                marginTop: '1px',
                color: tokens.warningAmber,
              }}
            />
            <span style={warnTextStyle}>
              {`A ${target}% change in ${metricLabelInline(mk, tsIsAds)} cannot be measured on this account. It would take about ${Math.round((r?.mid ?? 0) / 365)} years of data. Raise the target, or drop it from the report.`}
            </span>
          </div>
        )}
      </div>
    );
  };

  /**
   * Why Run Analysis is greyed out, in the words of the field that needs filling.
   *
   * Only the time series branch has one: the split branch already shows its blocking errors in
   * the validation panel above.
   */
  const tsBlockedReason = !isTimeSeries
    ? ''
    : !testDraft.treatmentDate
      ? 'Set a treatment date before running the analysis.'
      : settleBusyMetric != null
        ? `Calculating the end date for ${metricLabelInline(settleBusyMetric, tsIsAds)}. Wait for it to finish, or drop that metric from the report.`
        : tsMetricsMissingEndDate.length > 0
          ? `Set an end date for ${tsMetricsMissingEndDate
              .map((mk) => metricLabelInline(mk, tsIsAds))
              .join(
                ', ',
              )} in the measurement plan above (Set end date, or pick by hand). Every metric on the report needs one.`
          : '';

  const dominantName = validationData?.dominantUnit?.name ?? '—';
  const dominantPct =
    validationData?.dominantUnit?.pct != null
      ? (validationData.dominantUnit.pct * 100).toFixed(1)
      : '—';
  const remainingPct =
    validationData?.dominantUnit?.pct != null
      ? ((1 - validationData.dominantUnit.pct) * 100).toFixed(1)
      : '—';

  return (
    <>
      <style>{`@keyframes spinIcon{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}`}</style>
      <StepIndicator
        currentStep={2}
        steps={isTimeSeries ? ['Test Identity', 'Configuration', 'Report'] : undefined}
        onStepClick={(s) =>
          setCurrentScreen(
            s === 1
              ? 'testIdentity'
              : s === 3
                ? isTimeSeries
                  ? 'timeSeriesReport'
                  : 'splitPreview'
                : 'testConfig',
          )
        }
      />

      <div style={{ padding: '32px 32px 60px', maxWidth: '860px' }}>
        <div style={{ marginBottom: '24px' }}>
          <h1
            style={{
              fontFamily: tokens.fontUI,
              fontSize: tokens.fontSize.xl,
              fontWeight: tokens.fontWeight.semibold,
              color: tokens.textPrimary,
              letterSpacing: '-0.48px',
              lineHeight: 1.2,
            }}
          >
            Create New Test
          </h1>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginTop: '6px',
            }}
          >
            <p
              style={{
                fontFamily: tokens.fontUI,
                fontSize: tokens.fontSize.base,
                fontWeight: tokens.fontWeight.regular,
                color: tokens.textSecondary,
                letterSpacing: tokens.letterSpacing,
              }}
            >
              {subtitle}
            </p>
            <button
              onClick={() => {
                if (validating) return;
                if (isTimeSeries) setValidationTrigger((n) => n + 1);
                else setShowSimModal(true);
              }}
              disabled={validating}
              onMouseEnter={() => setSimBtnHov(true)}
              onMouseLeave={() => setSimBtnHov(false)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                height: '28px',
                padding: '0 12px',
                background:
                  simBtnHov && !validating ? 'rgba(124,58,237,0.12)' : 'rgba(124,58,237,0.06)',
                border: '1px solid rgba(124,58,237,0.2)',
                borderRadius: tokens.radius.md,
                cursor: validating ? 'wait' : 'pointer',
                opacity: validating ? 0.6 : 1,
                fontFamily: tokens.fontUI,
                fontSize: tokens.fontSize.hint,
                fontWeight: tokens.fontWeight.medium,
                color: tokens.purple,
                flexShrink: 0,
                marginLeft: '16px',
                transition: 'background 150ms',
              }}
            >
              <FlaskConical
                size={13}
                strokeWidth={2}
                style={{
                  ...(validating ? { animation: 'spinIcon 1s linear infinite' } : undefined),
                  color: tokens.purple,
                }}
              />
              {validating ? 'Validating…' : 'Validate data'}
            </button>
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {isTimeSeries ? (
            <div style={cardStyle}>
              <p style={sectionLabelStyle}>Time Series Configuration</p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
                <FieldGroup
                  label="Data Source"
                  hint="The source used to measure performance before and after the treatment date"
                >
                  <SegmentedControl
                    options={[
                      { value: 'ga4', label: 'GA4' },
                      { value: 'google_ads', label: 'Google Ads' },
                    ]}
                    value={testDraft.dataSource}
                    onChange={(v) => update('dataSource', v)}
                  />
                </FieldGroup>

                <FieldGroup
                  label="Treatment Date"
                  hint="The date the change was made. The tool splits data into before and after this date."
                >
                  <input
                    type="date"
                    value={testDraft.treatmentDate ?? ''}
                    onChange={(e) => update('treatmentDate', e.target.value)}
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
                      cursor: 'pointer',
                      boxSizing: 'border-box',
                    }}
                  />
                  {tsTreatDate && tsDaysUntilToday < 0 && (
                    <div style={{ ...warnBannerStyle, marginTop: '8px' }}>
                      <AlertTriangle
                        size={14}
                        strokeWidth={2}
                        style={{ flexShrink: 0, color: tokens.warningAmber }}
                      />
                      <span style={warnTextStyle}>
                        Treatment date is in the future — no after-period data yet. Reporting
                        activates once data accumulates.
                      </span>
                    </div>
                  )}
                  {tsTreatDate && tsDaysUntilToday >= 0 && tsDaysUntilToday < 14 && (
                    <div style={{ ...warnBannerStyle, marginTop: '8px' }}>
                      <AlertTriangle
                        size={14}
                        strokeWidth={2}
                        style={{ flexShrink: 0, color: tokens.warningAmber }}
                      />
                      <span style={warnTextStyle}>
                        Only {tsDaysUntilToday} day{tsDaysUntilToday !== 1 ? 's' : ''} of
                        after-period data — too early for reliable conclusions. Results will update
                        as data accumulates.
                      </span>
                    </div>
                  )}
                </FieldGroup>

                <FieldGroup
                  label="Before-Period Lookback"
                  hint="How many months of history to use as the baseline. 12 months covers the seasonal cycle once; 24 or more lets the model average each calendar month across years, which forecasts noticeably better. Use the most the property has."
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                    <StepperBtn
                      onClick={() => update('beforeLookbackMonths', Math.max(1, tsLookback - 1))}
                      disabled={tsLookback <= 1}
                    >
                      <Minus style={{ color: tokens.textSecondary }} size={14} strokeWidth={2} />
                    </StepperBtn>
                    <span
                      style={{
                        fontFamily: tokens.fontUI,
                        fontSize: tokens.fontSize.base,
                        color: tokens.textPrimary,
                        minWidth: '80px',
                        textAlign: 'center',
                      }}
                    >
                      {tsLookback} month{tsLookback !== 1 ? 's' : ''}
                    </span>
                    <StepperBtn
                      onClick={() =>
                        update('beforeLookbackMonths', Math.min(tsMaxLookback, tsLookback + 1))
                      }
                      disabled={tsLookback >= tsMaxLookback}
                    >
                      <Plus style={{ color: tokens.textSecondary }} size={14} strokeWidth={2} />
                    </StepperBtn>
                    <span
                      style={{
                        fontFamily: tokens.fontUI,
                        fontSize: tokens.fontSize.hint,
                        color: tsLookbackQuality.color,
                        marginLeft: '4px',
                      }}
                    >
                      {tsLookbackQuality.label}
                    </span>
                  </div>
                  {tsValidationData?.maxLookbackMonths != null &&
                    tsValidationData.maxLookbackMonths > 0 &&
                    tsMaxLookback < 24 && (
                      <p
                        style={{
                          fontFamily: tokens.fontUI,
                          fontSize: tokens.fontSize.hint,
                          color: tokens.textSecondary,
                          marginTop: '6px',
                        }}
                      >
                        Capped at {tsMaxLookback} months — that&apos;s all the history available
                        before this treatment date.
                      </p>
                    )}
                  {tsForecastOn && tsLookback < 12 && (
                    <div style={{ ...warnBannerStyle, marginTop: '8px' }}>
                      <AlertTriangle
                        size={14}
                        strokeWidth={2}
                        style={{ flexShrink: 0, color: tokens.warningAmber }}
                      />
                      <span style={warnTextStyle}>
                        Forecast accuracy is limited with {tsLookback} month
                        {tsLookback !== 1 ? 's' : ''} of lookback. The model cannot learn the full
                        annual seasonal cycle. Use 12 months at minimum, and 24 or more where the
                        property has it — each extra year gives the model another reading of every
                        calendar month.
                      </span>
                    </div>
                  )}
                </FieldGroup>

                {tsGapNoChoice && (
                  <FieldGroup
                    label="Data periods"
                    hint={
                      tsValidationData?.gapDetectionRelaxed
                        ? 'A long quiet stretch (≥30 consecutive $0 days) was excluded on this narrow segment. Shorter $0 days are kept as real sparsity.'
                        : 'A data gap was detected in the before-period (likely a tracking outage). It leaves a single usable stretch, so there is nothing to choose — the gap is excluded automatically.'
                    }
                  >
                    {(tsValidationData?.gapPeriods ?? []).map(
                      (g: { startDate: string; endDate: string; days: number }, i: number) => (
                        <p
                          key={i}
                          style={{
                            fontFamily: tokens.fontUI,
                            fontSize: tokens.fontSize.hint,
                            color: tokens.dangerRed,
                            margin: '0 0 6px',
                          }}
                        >
                          Excluded gap: {g.startDate} → {g.endDate} ({g.days} days)
                        </p>
                      ),
                    )}
                    {tsUsableBaselineDays != null && (
                      <div style={{ ...warnBannerStyle, marginTop: '4px' }}>
                        <AlertTriangle
                          size={14}
                          strokeWidth={2}
                          style={{ flexShrink: 0, color: tokens.warningAmber }}
                        />
                        <span style={warnTextStyle}>
                          Usable baseline is {tsUsableBaselineDays} days (
                          {(tsUsableBaselineDays / 30.44).toFixed(1)} months), not the{' '}
                          {tsBeforeDays ?? '—'} days in the window — {tsGapDaysExcluded} days are
                          excluded as a gap.
                          {tsUsableBaselineDays < 365 &&
                            ' That is under 12 months, so the forecast cannot cover a full annual cycle. Consider a different treatment date or lookback.'}
                        </span>
                      </div>
                    )}
                  </FieldGroup>
                )}

                {hasGapChoice && (
                  <FieldGroup
                    label="Data periods"
                    hint={
                      tsValidationData?.gapDetectionRelaxed
                        ? 'Long quiet stretches (≥30 consecutive $0 days) were treated as gaps on this narrow segment. Shorter $0 days with sessions are kept — those are usually real sparsity, not tracking outages. Choose which usable period(s) to use as the baseline.'
                        : 'A data gap was detected in the before-period (likely a tracking outage). Choose which usable period(s) to use as the baseline — the gap itself is always excluded.'
                    }
                  >
                    {(tsValidationData?.gapPeriods ?? []).map((g, i) => (
                      <p
                        key={i}
                        style={{
                          fontFamily: tokens.fontUI,
                          fontSize: tokens.fontSize.hint,
                          color: tokens.dangerRed,
                          margin: '0 0 6px',
                        }}
                      >
                        Excluded gap: {g.startDate} → {g.endDate} ({g.days} days of $0
                        {testDraft.dataSource === 'google_ads' ? ' conversion value' : ' revenue'})
                      </p>
                    ))}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                      <label
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '8px',
                          cursor: 'pointer',
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={tsPeriodSel === 'all'}
                          onChange={() => applyPeriodSel(tsSegments.map((s) => s.index))}
                        />
                        <span
                          style={{
                            fontFamily: tokens.fontUI,
                            fontSize: tokens.fontSize.base,
                            color: tokens.textPrimary,
                          }}
                        >
                          All available periods
                        </span>
                      </label>
                      {tsSegments.map((s) => (
                        <label
                          key={s.index}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '8px',
                            cursor: 'pointer',
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={tsSelectedIdx.includes(s.index)}
                            onChange={() =>
                              applyPeriodSel(
                                tsSelectedIdx.includes(s.index)
                                  ? tsSelectedIdx.filter((x) => x !== s.index)
                                  : [...tsSelectedIdx, s.index],
                              )
                            }
                          />
                          <span
                            style={{
                              fontFamily: tokens.fontUI,
                              fontSize: tokens.fontSize.base,
                              color: tokens.textPrimary,
                            }}
                          >
                            Period {s.index + 1}: {s.startDate} → {s.endDate} (≈{s.months} months)
                          </span>
                        </label>
                      ))}
                    </div>
                    {(() => {
                      const days = tsSelectedSegs.reduce((a, s) => a + s.days, 0);
                      const months = Math.round((days / 30.44) * 10) / 10;
                      const n = tsSelectedSegs.length;
                      let msg = `Baseline: ≈${months} months across ${n} period${n !== 1 ? 's' : ''}. `;
                      msg +=
                        days >= 365
                          ? 'Covers a full annual cycle — good for the seasonal forecast.'
                          : 'Under 12 months — the seasonal forecast can’t cover a full annual cycle, so it will be less reliable.';
                      if (n > 1)
                        msg +=
                          ' Periods are non-contiguous; seasonality is modeled from calendar-month patterns across them (the gap between them is excluded).';
                      return (
                        <div style={{ ...warnBannerStyle, marginTop: '10px' }}>
                          <AlertTriangle
                            size={14}
                            strokeWidth={2}
                            style={{ flexShrink: 0, color: tokens.warningAmber }}
                          />
                          <span style={warnTextStyle}>{msg}</span>
                        </div>
                      );
                    })()}
                  </FieldGroup>
                )}

                {tsTreatDate && tsBeforeStart && tsBeforeEnd && (
                  <div
                    style={{
                      background: 'rgb(var(--ds-brand-primary) / 0.05)',
                      border: `1px solid rgb(var(--ds-brand-primary) / 0.15)`,
                      borderRadius: tokens.radius.md,
                      padding: '12px 16px',
                      display: 'grid',
                      gridTemplateColumns: '1fr 1fr',
                      gap: '12px',
                    }}
                  >
                    <div>
                      <p style={tsLabelStyle}>Before period</p>
                      <p style={tsDateStyle}>
                        {tsFmtDate(tsBeforeStart)} → {tsFmtDate(tsBeforeEnd)}
                      </p>
                      <p style={tsLabelStyle}>
                        {tsGapDaysExcluded > 0 && tsUsableBaselineDays != null
                          ? `${tsUsableBaselineDays} days usable (${tsBeforeDays} in window, ${tsGapDaysExcluded} excluded as gap)`
                          : `${tsBeforeDays} days of baseline data`}
                      </p>
                    </div>
                    <div>
                      <p style={tsLabelStyle}>After period</p>
                      <p style={tsDateStyle}>
                        {tsFmtDate(tsTreatDate)} →{' '}
                        {testDraft.tsEndDate ? tsFmtDate(tsEndDt) : 'today (open-ended)'}
                      </p>
                      <p style={tsLabelStyle}>
                        {tsAfterDays} day{tsAfterDays !== 1 ? 's' : ''} accumulated
                        {!testDraft.tsEndDate ? ', updates on re-run' : ''}
                      </p>
                    </div>
                  </div>
                )}

                <FieldGroup
                  label={
                    testDraft.dataSource === 'google_ads'
                      ? 'Segmentation'
                      : 'Segmentation (optional)'
                  }
                  hint={
                    testDraft.dataSource === 'google_ads'
                      ? 'Campaign type, delivery cut, and Ads-only filters. Measured in Google Ads conversion value.'
                      : 'Narrow the series by channel and optional session cuts. Uses sessionDefaultChannelGroup.'
                  }
                >
                  {testDraft.dataSource === 'google_ads' ? (
                    <AdsTimeSeriesSegmentFilters
                      draft={testDraft}
                      update={update}
                      optionState={segmentOptionState}
                    />
                  ) : (
                    <Ga4TimeSeriesSegmentFilters
                      draft={testDraft}
                      update={update}
                      optionState={segmentOptionState}
                    />
                  )}
                </FieldGroup>

                <FieldGroup
                  label="Primary metric"
                  hint="The one metric the verdict is judged on — everything else on the report is context. Pick the metric your change actually moves: a feed or ad-copy change reaches matching quality long before it reaches revenue, and revenue is too noisy on most accounts to settle a test at all. Its end date uses the same Set end date control as every other metric."
                >
                  <StyledSelect
                    value={tsPrimaryMetric}
                    onChange={(e) =>
                      // The supporting list is relative to the primary metric, so a leftover tick
                      // from the previous choice would put an unrelated metric on the report --
                      // and its plan row would still be setting the test's end date.
                      tsSetReportMetrics(e.target.value, defaultSupportingMetrics())
                    }
                  >
                    {metricChoices(tsIsAds).map((m) => (
                      <option key={m.value} value={m.value}>
                        {m.label}
                      </option>
                    ))}
                  </StyledSelect>
                  <div style={{ marginTop: '10px' }}>
                    {renderMetricPlanRow(tsPrimaryMetric, { verdict: true })}
                  </div>
                </FieldGroup>

                <FieldGroup
                  label="Also show on the report"
                  hint="Optional context metrics. The verdict never depends on anything chosen here — leave them all off and the report shows the primary metric alone."
                >
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                    {metricChoices(tsIsAds)
                      .filter((m) => m.value !== tsPrimaryMetric)
                      .map((m) => {
                        const on = tsSupporting.includes(m.value);
                        return (
                          <button
                            key={m.value}
                            type="button"
                            onClick={() =>
                              tsSetReportMetrics(
                                tsPrimaryMetric,
                                on
                                  ? tsSupporting.filter((x) => x !== m.value)
                                  : [...tsSupporting, m.value],
                              )
                            }
                            style={{
                              height: '32px',
                              padding: '0 12px',
                              borderRadius: tokens.radius.lg,
                              border: `1px solid ${on ? tokens.accentBlue : tokens.border}`,
                              background: on ? tint('brand-primary', 0.08) : tokens.surfaceBg,
                              color: on ? tokens.accentBlue : tokens.textSecondary,
                              fontFamily: tokens.fontUI,
                              fontSize: tokens.fontSize.sm,
                              fontWeight: on
                                ? tokens.fontWeight.semibold
                                : tokens.fontWeight.medium,
                              cursor: 'pointer',
                              transition: 'all 150ms',
                            }}
                          >
                            {m.label}
                          </button>
                        );
                      })}
                  </div>
                  {tsSupporting.length === 0 &&
                    suggestedSupportingMetrics(tsPrimaryMetric).length > 0 && (
                      <p style={{ ...tsLabelStyle, marginTop: '8px' }}>
                        {metricLabel(tsPrimaryMetric, tsIsAds)} is built from{' '}
                        {suggestedSupportingMetrics(tsPrimaryMetric)
                          .map((x) => metricLabelInline(x, tsIsAds))
                          .join(' and ')}
                        . Add them if you want to see which side moved.
                      </p>
                    )}
                  <p style={{ ...tsLabelStyle, marginTop: '8px' }}>
                    {tsSupporting.length === 0
                      ? `Report will show ${metricLabelInline(tsPrimaryMetric, tsIsAds)} only.`
                      : `Report will show ${metricLabelInline(tsPrimaryMetric, tsIsAds)}, then ${tsSupporting
                          .map((x) => metricLabelInline(x, tsIsAds))
                          .join(', ')}.`}
                  </p>
                </FieldGroup>

                <FieldGroup
                  label="Measurement plan"
                  hint="Supporting metrics on the report. Same Set end date control as the primary above — past treatments use the report verdict, future ones use before-period noise. Nothing recalculates just by opening this screen. Run Analysis needs a date on every report metric."
                >
                  {tsSupporting.length === 0 ? (
                    <p style={tsLabelStyle}>
                      No supporting metrics. Set the primary end date above.
                    </p>
                  ) : (
                    tsSupporting.map((mk) => renderMetricPlanRow(mk))
                  )}
                </FieldGroup>

                <FieldGroup
                  label="Forecast Overlay"
                  hint="Fit a forecast on the before-period and overlay it against actuals in the after-period. The gap between actual and forecast estimates the treatment effect net of seasonal trends. Requires 12+ months of lookback for full accuracy."
                >
                  <SimToggle
                    checked={tsForecastOn}
                    onChange={(v) => update('forecastEnabled', v)}
                    onColor={tokens.accentBlue}
                  />
                </FieldGroup>
              </div>
            </div>
          ) : (
            <div style={cardStyle}>
              <p style={sectionLabelStyle}>Data &amp; Split Configuration</p>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
                <FieldGroup label="Data Source">
                  <SegmentedControl
                    options={DATA_SOURCE_OPTIONS}
                    value={testDraft.dataSource}
                    onChange={updateDataSource}
                  />
                  {warnGSC && (
                    <div style={warnBannerStyle}>
                      <AlertTriangle
                        size={14}
                        strokeWidth={2}
                        style={{ flexShrink: 0, marginTop: '1px', color: tokens.warningAmber }}
                      />
                      <span style={warnTextStyle}>
                        {isGeo
                          ? 'Google Search Console only supports country-level geo splits. State and ZIP level granularity are not available.'
                          : 'Google Search Console does not support product splits. Please switch to GA4 or Shopify.'}
                      </span>
                    </div>
                  )}
                  {warnDominantUnit &&
                    (realDominantUnit ? (
                      <div style={{ ...warnBannerStyle, marginTop: warnGSC ? '6px' : '8px' }}>
                        <AlertTriangle
                          size={14}
                          strokeWidth={2}
                          style={{ flexShrink: 0, marginTop: '1px', color: tokens.warningAmber }}
                        />
                        <span style={warnTextStyle}>
                          Warning: {dominantName} represents {dominantPct}% of total {revNoun} and
                          will be automatically excluded from the split, leaving {remainingPct}% of{' '}
                          {revNoun} in the active groups. A single unit this large cannot be
                          balanced between groups.
                        </span>
                      </div>
                    ) : (
                      <div style={{ ...previewBannerStyle, marginTop: warnGSC ? '6px' : '8px' }}>
                        <AlertTriangle
                          size={14}
                          strokeWidth={2}
                          style={{ flexShrink: 0, marginTop: '1px', color: tokens.purple }}
                        />
                        <span style={previewTextStyle}>
                          Preview — This warning fires when one unit accounts for ≥
                          {DOMINANT_THRESHOLD * 100}% of total {revNoun}. No dominant unit detected
                          for this client.
                        </span>
                      </div>
                    ))}
                  {warnLowCoverage &&
                    (realLowCoverage ? (
                      <div
                        style={{
                          ...warnBannerStyle,
                          marginTop: warnGSC || warnDominantUnit ? '6px' : '8px',
                        }}
                      >
                        <AlertTriangle
                          size={14}
                          strokeWidth={2}
                          style={{ flexShrink: 0, marginTop: '1px', color: tokens.warningAmber }}
                        />
                        <span style={warnTextStyle}>
                          The active split will cover less than 50% of total {revNoun} — holdout is
                          too high. Results will reflect a subset of the business, not overall
                          performance.
                        </span>
                      </div>
                    ) : (
                      <div
                        style={{
                          ...previewBannerStyle,
                          marginTop: warnGSC || warnDominantUnit ? '6px' : '8px',
                        }}
                      >
                        <AlertTriangle
                          size={14}
                          strokeWidth={2}
                          style={{ flexShrink: 0, marginTop: '1px', color: tokens.purple }}
                        />
                        <span style={previewTextStyle}>
                          Preview — This warning fires when holdout exceeds 50%. Current holdout is{' '}
                          {testDraft.holdout}% — no issue.
                        </span>
                      </div>
                    ))}
                </FieldGroup>

                {isGeo ? (
                  <FieldGroup label="Geographic Granularity">
                    {testDraft.dataSource !== 'gsc' && (
                      <SegmentedControl
                        options={geoGranOptions}
                        value={testDraft.granularity}
                        onChange={(val) => update('granularity', val)}
                      />
                    )}
                  </FieldGroup>
                ) : (
                  <FieldGroup label="Product ID List">
                    <div
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '8px',
                        alignItems: 'flex-start',
                      }}
                    >
                      <SegmentedControl
                        options={PRODUCT_LIST_OPTIONS}
                        value={testDraft.productListType}
                        onChange={(val) => update('productListType', val)}
                      />
                      {testDraft.productListType === 'custom' && (
                        <>
                          <ChipInput
                            value={testDraft.productIds}
                            onChange={(val) => update('productIds', val)}
                            placeholder="Add product ID..."
                            tooltipText="Enter individual product IDs and press Enter to add each one. IDs must match exactly as they appear in your data source."
                            allowBulkUpload={true}
                          />
                          {testDraft.productIds.length > 0 && (
                            <button
                              onClick={() => update('productIds', [])}
                              onMouseEnter={(e) => {
                                e.currentTarget.style.textDecoration = 'underline';
                              }}
                              onMouseLeave={(e) => {
                                e.currentTarget.style.textDecoration = 'none';
                              }}
                              style={{
                                background: 'none',
                                border: 'none',
                                padding: 0,
                                fontFamily: tokens.fontUI,
                                fontSize: tokens.fontSize.sm,
                                fontWeight: tokens.fontWeight.medium,
                                color: tokens.textSecondary,
                                cursor: 'pointer',
                                letterSpacing: tokens.letterSpacing,
                                textDecoration: 'none',
                                alignSelf: 'flex-start',
                              }}
                            >
                              Clear all
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </FieldGroup>
                )}

                {isGeo && (
                  <FieldGroup label="Country">
                    <StyledSelect
                      value={testDraft.country}
                      onChange={(e) => update('country', e.target.value)}
                    >
                      <option value="US">United States</option>
                      <option value="CA">Canada</option>
                      <option value="US_CA">US &amp; Canada</option>
                    </StyledSelect>
                  </FieldGroup>
                )}

                {isGeo &&
                  (testDraft.dataSource === 'google_ads' ? (
                    <AdsGeoSegmentFilters
                      draft={testDraft}
                      update={update}
                      optionState={segmentOptionState}
                    />
                  ) : (
                    <Ga4SplitSegmentFilters
                      draft={testDraft}
                      update={update}
                      optionState={segmentOptionState}
                    />
                  ))}

                {testDraft.testType === 'product' &&
                  (testDraft.dataSource === 'google_ads' ? (
                    <AdsProductSegmentFilters
                      draft={testDraft}
                      update={update}
                      optionState={segmentOptionState}
                    />
                  ) : (
                    <Ga4SplitSegmentFilters
                      draft={testDraft}
                      update={update}
                      optionState={segmentOptionState}
                    />
                  ))}

                <FieldGroup
                  label="Split Optimization Metric"
                  hint="The metric the split algorithm will prioritize for balance."
                >
                  <StyledSelect
                    value={testDraft.splitMetric}
                    onChange={(e) => update('splitMetric', e.target.value)}
                  >
                    <option value="revenue">
                      {testDraft.dataSource === 'google_ads' ? 'Conversion value' : 'Revenue'}
                    </option>
                    <option value="transactions">
                      {testDraft.dataSource === 'google_ads'
                        ? 'Conversions'
                        : testDraft.testType === 'geo'
                          ? 'Transactions'
                          : 'Items'}
                    </option>
                    {testDraft.dataSource !== 'google_ads' && (
                      <option value="sessions">Sessions</option>
                    )}
                  </StyledSelect>
                  {warnShopifySessions && (
                    <div style={warnBannerStyle}>
                      <AlertTriangle
                        size={14}
                        strokeWidth={2}
                        style={{ flexShrink: 0, marginTop: '1px', color: tokens.warningAmber }}
                      />
                      <span style={warnTextStyle}>
                        Sessions data is not available for Shopify in v1. Please select Transactions
                        or Revenue, or switch to GA4 as your data source.
                      </span>
                    </div>
                  )}
                </FieldGroup>

                <FieldGroup label="Number of Groups" hint="Control group + number of test groups">
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <StepperBtn
                      onClick={() => update('numGroups', Math.max(2, testDraft.numGroups - 1))}
                      disabled={testDraft.numGroups <= 2}
                    >
                      <Minus style={{ color: tokens.textSecondary }} size={14} strokeWidth={2} />
                    </StepperBtn>
                    <span
                      style={{
                        fontFamily: tokens.fontUI,
                        fontSize: tokens.fontSize.base,
                        fontWeight: tokens.fontWeight.semibold,
                        color: tokens.textPrimary,
                        minWidth: '48px',
                        textAlign: 'center',
                      }}
                    >
                      {testDraft.numGroups}
                    </span>
                    <StepperBtn
                      onClick={() => update('numGroups', Math.min(4, testDraft.numGroups + 1))}
                      disabled={testDraft.numGroups >= 4}
                    >
                      <Plus style={{ color: tokens.textSecondary }} size={14} strokeWidth={2} />
                    </StepperBtn>
                    <span
                      style={{
                        fontFamily: tokens.fontUI,
                        fontSize: tokens.fontSize.base,
                        color: tokens.textSecondary,
                        letterSpacing: tokens.letterSpacing,
                      }}
                    >
                      {groupLabel}
                    </span>
                  </div>
                </FieldGroup>

                <div style={{ display: 'flex', gap: '32px', alignItems: 'flex-start' }}>
                  <FieldGroup
                    label="Holdout"
                    hint="Percentage of regions or products excluded from the test entirely"
                  >
                    <PercentInput
                      value={testDraft.holdout}
                      onChange={(e) => update('holdout', Number(e.target.value))}
                    />
                  </FieldGroup>
                  <div style={{ flex: 1 }}>
                    <FieldGroup
                      label="Target Lift"
                      hint="Used to estimate test duration for 80% statistical power"
                    >
                      <PercentInput
                        value={testDraft.targetLift}
                        onChange={(e) => update('targetLift', Number(e.target.value))}
                      />
                      {testDraft.targetLift > 10 && (
                        <div
                          style={{
                            background: 'rgb(var(--ds-brand-warning) / 0.08)',
                            border: '1px solid rgb(var(--ds-brand-warning) / 0.3)',
                            borderRadius: tokens.radius.lg,
                            padding: '10px 14px',
                            marginTop: '8px',
                          }}
                        >
                          <p
                            style={{
                              fontFamily: tokens.fontUI,
                              fontSize: tokens.fontSize.sm,
                              color: tokens.warningAmber,
                              lineHeight: 1.5,
                            }}
                          >
                            ⚠ A higher lift target shortens estimated duration but assumes an
                            unusually large effect. Confirm this is realistic before sharing with
                            the client.
                          </p>
                        </div>
                      )}
                    </FieldGroup>
                  </div>
                </div>
              </div>
            </div>
          )}

          <div style={cardStyle}>
            <p style={sectionLabelStyle}>Slack Alerts</p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
              <FieldGroup label="Alert Cadence" hint="Select which days the Slack alert will fire">
                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                  {DAYS.map(({ key, label }) => (
                    <CheckboxChip
                      key={key}
                      selected={testDraft.slackDays.includes(key)}
                      onClick={() => toggleDay(key)}
                    >
                      {label}
                    </CheckboxChip>
                  ))}
                </div>
              </FieldGroup>
              <FieldGroup
                label="Slack Channel"
                hint="Enter the Slack channel name (e.g. dungarees, ppc-internal)"
              >
                <SlackChannelInput
                  value={testDraft.slackChannel}
                  onChange={(val) => update('slackChannel', val)}
                />
              </FieldGroup>
            </div>
          </div>
        </div>

        {!isTimeSeries && validating && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '20px' }}>
            <Loader2
              size={14}
              strokeWidth={2}
              style={{
                animation: 'spinIcon 1s linear infinite',
                flexShrink: 0,
                color: tokens.textSecondary,
              }}
            />
            <span
              style={{
                fontFamily: tokens.fontUI,
                fontSize: tokens.fontSize.sm,
                color: tokens.textSecondary,
              }}
            >
              Checking data availability…
            </span>
          </div>
        )}
        {!validating && validationData?.supported && (isTimeSeries || !hasBlockingError) && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: '16px' }}>
            <CheckCircle2 style={{ color: tokens.successGreen }} size={14} strokeWidth={2} />
            <span
              style={{
                fontFamily: tokens.fontUI,
                fontSize: tokens.fontSize.sm,
                color: tokens.successGreen,
              }}
            >
              {isTimeSeries
                ? tsValidationData
                  ? // Time-series: reflect the REAL chosen-lookback before-period (not the fixed
                    // ~13-month geo split check, which always read ~14 months and misled here).
                    `Baseline available — ${Math.round(tsValidationData.daysAvailable / 30.44)} months (${tsValidationData.daysAvailable} days) of history, $${Math.round(tsValidationData.meanDailyRevenue * tsValidationData.daysAvailable).toLocaleString(undefined, { maximumFractionDigits: 0 })} total ${revNoun}${
                      tsGapDaysExcluded > 0 && tsUsableBaselineDays != null
                        ? ` — ${tsUsableBaselineDays} days usable after excluding a ${tsGapDaysExcluded}-day gap`
                        : ''
                    }`
                  : `Checking before-period data availability…`
                : `Data check passed — ${validationData.unitCount} ${isGeo ? 'regions' : 'products'}, ${validationData.monthsAvailable} months of history, $${validationData.totalRevenue?.toLocaleString(undefined, { maximumFractionDigits: 0 })} total ${revNoun}`}
            </span>
          </div>
        )}

        {/* Splits: informational data-gap note. A site-wide gap hits control and test equally, so
            it cancels out of the difference-in-differences lift — it doesn't bias the result, only
            the recommended-duration estimate. (No exclusion for splits, unlike time-series.) */}
        {!isTimeSeries &&
          !validating &&
          validationData?.supported &&
          (validationData.gapPeriods?.length ?? 0) > 0 && (
            <div style={{ ...warnBannerStyle, marginTop: '12px' }}>
              <AlertTriangle
                size={14}
                strokeWidth={2}
                style={{ flexShrink: 0, color: tokens.warningAmber }}
              />
              <span style={warnTextStyle}>
                Heads up: the baseline contains{' '}
                {validationData.gapPeriods!.length === 1
                  ? 'a data gap'
                  : `${validationData.gapPeriods!.length} data gaps`}{' '}
                (likely a tracking outage —{' '}
                {validationData
                  .gapPeriods!.map((g) => `${g.startDate}→${g.endDate}, ${g.days}d`)
                  .join('; ')}
                ). This does not bias the measured lift (a site-wide gap affects the control and
                test groups equally), but the recommended test duration is based on fewer real days.
              </span>
            </div>
          )}

        {isTimeSeries && tsValidationData?.supported && (
          <div
            style={{
              background: tokens.surfaceBg,
              border: `1px solid ${tokens.border}`,
              borderRadius: tokens.radius.lg,
              padding: '16px 20px',
              marginTop: '16px',
              display: 'flex',
              flexDirection: 'column',
              gap: '12px',
            }}
          >
            <p
              style={{
                fontFamily: tokens.fontUI,
                fontSize: tokens.fontSize.sm,
                fontWeight: tokens.fontWeight.semibold,
                color: tokens.textPrimary,
                marginBottom: '4px',
              }}
            >
              Before-period data health
            </p>
            <p
              style={{
                fontFamily: tokens.fontUI,
                fontSize: tokens.fontSize.hint,
                color: tokens.textSecondary,
                marginTop: '-8px',
              }}
            >
              Checked across {tsValidationData.beforePeriodStart} →{' '}
              {tsValidationData.beforePeriodEnd} ({tsValidationData.daysAvailable} days · avg $
              {tsValidationData.meanDailyRevenue.toLocaleString(undefined, {
                maximumFractionDigits: 0,
              })}
              /day)
              {testDraft.dataSource === 'google_ads'
                ? ' · Google Ads conversion value for the selected delivery cut and Ads filters'
                : ' · GA4 revenue for the selected channel and session filters'}
              {tsValidationData.gapDetectionRelaxed
                ? ' · gap rules relaxed for this narrow cut'
                : ''}
            </p>

            {/* Stale data */}
            <div style={{ display: 'flex', gap: '10px', alignItems: 'flex-start' }}>
              <span
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: '50%',
                  flexShrink: 0,
                  marginTop: 4,
                  background: tsValidationData.staleData
                    ? tsValidationData.staleDays > 14
                      ? tokens.dangerRed
                      : tokens.warningAmber
                    : tokens.successGreen,
                  display: 'inline-block',
                }}
              />
              <div>
                <span
                  style={{
                    fontFamily: tokens.fontUI,
                    fontSize: tokens.fontSize.sm,
                    fontWeight: tokens.fontWeight.medium,
                    color: tokens.textPrimary,
                  }}
                >
                  Data freshness
                </span>
                <p
                  style={{
                    fontFamily: tokens.fontUI,
                    fontSize: tokens.fontSize.hint,
                    color: tokens.textSecondary,
                    marginTop: 2,
                  }}
                >
                  {tsValidationData.staleData
                    ? `Last data point is ${tsValidationData.staleDays} days old (${tsValidationData.lastDataDate}). Check that ${testDraft.dataSource === 'google_ads' ? 'Google Ads' : 'GA4'} tracking is active — stale data will make the after-period look flat when it may just be missing.`
                    : `Last data: ${tsValidationData.lastDataDate} — current. The before-period is up to date.`}
                </p>
              </div>
            </div>

            {/* Spike days */}
            <div style={{ display: 'flex', gap: '10px', alignItems: 'flex-start' }}>
              <span
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: '50%',
                  flexShrink: 0,
                  marginTop: 4,
                  background:
                    tsValidationData.spikeDays.length === 0
                      ? tokens.successGreen
                      : tsValidationData.spikeDays.length <= 2
                        ? tokens.warningAmber
                        : tokens.dangerRed,
                  display: 'inline-block',
                }}
              />
              <div>
                <span
                  style={{
                    fontFamily: tokens.fontUI,
                    fontSize: tokens.fontSize.sm,
                    fontWeight: tokens.fontWeight.medium,
                    color: tokens.textPrimary,
                  }}
                >
                  Spike days
                  {tsValidationData.spikeDays.length > 0
                    ? ` — ${tsValidationData.spikeDays.length} detected`
                    : ''}
                </span>
                <p
                  style={{
                    fontFamily: tokens.fontUI,
                    fontSize: tokens.fontSize.hint,
                    color: tokens.textSecondary,
                    marginTop: 2,
                  }}
                >
                  {tsValidationData.spikeDays.length === 0
                    ? 'No anomalous days detected. The baseline is smooth — the forecast will learn a clean seasonal pattern.'
                    : `${tsValidationData.spikeDays.length} day${tsValidationData.spikeDays.length > 1 ? 's' : ''} in the before-period where revenue was more than 2.5× the normal daily range. These inflate the forecast baseline for those calendar months, making the after-period look worse by comparison. If they represent one-off events (large B2B orders, flash promos), consider shortening the lookback to exclude them.`}
                </p>
                {tsValidationData.spikeDays.length > 0 && (
                  <div style={{ marginTop: 6, display: 'flex', flexDirection: 'column', gap: 2 }}>
                    {tsValidationData.spikeDays.map((d) => (
                      <span
                        key={d.date}
                        style={{
                          fontFamily: tokens.fontUI,
                          fontSize: tokens.fontSize.hint,
                          color: tokens.textSecondary,
                        }}
                      >
                        {d.date}: $
                        {d.revenue.toLocaleString(undefined, { maximumFractionDigits: 0 })} (+
                        {d.zScore.toFixed(1)}σ above average)
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Gap periods */}
            <div style={{ display: 'flex', gap: '10px', alignItems: 'flex-start' }}>
              <span
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: '50%',
                  flexShrink: 0,
                  marginTop: 4,
                  background:
                    tsValidationData.gapPeriods.length === 0
                      ? tokens.successGreen
                      : tsValidationData.gapPeriods.some((g) => g.days >= 7)
                        ? tokens.dangerRed
                        : tokens.warningAmber,
                  display: 'inline-block',
                }}
              />
              <div>
                <span
                  style={{
                    fontFamily: tokens.fontUI,
                    fontSize: tokens.fontSize.sm,
                    fontWeight: tokens.fontWeight.medium,
                    color: tokens.textPrimary,
                  }}
                >
                  {testDraft.dataSource === 'google_ads'
                    ? 'Zero-conversion-value gaps'
                    : tsValidationData.gapDetectionRelaxed
                      ? 'Long quiet stretches'
                      : 'Zero-revenue gaps'}
                  {tsValidationData.gapPeriods.length > 0
                    ? ` — ${tsValidationData.gapPeriods.length} found`
                    : ''}
                </span>
                <p
                  style={{
                    fontFamily: tokens.fontUI,
                    fontSize: tokens.fontSize.hint,
                    color: tokens.textSecondary,
                    marginTop: 2,
                  }}
                >
                  {tsValidationData.gapPeriods.length === 0
                    ? tsValidationData.gapDetectionRelaxed
                      ? 'No long outage-like gaps on this segment. Short $0 days (including days with sessions but no purchases) are kept as real data.'
                      : 'No data gaps found. No tracking outages detected in the before-period.'
                    : tsValidationData.gapDetectionRelaxed
                      ? `${tsValidationData.gapPeriods.length} stretch${tsValidationData.gapPeriods.length > 1 ? 'es' : ''} of ≥30 consecutive zero-revenue days on this narrow segment. Shorter $0 / sessions-but-no-purchase days are kept (usually real sparsity, not a tracking outage). Long stretches are still excluded${hasGapChoice ? '; choose usable period(s) under “Data periods” above.' : '.'}`
                      : `${tsValidationData.gapPeriods.length} stretch${tsValidationData.gapPeriods.length > 1 ? 'es' : ''} of consecutive zero-revenue days — likely tracking outages. These are excluded from the analysis automatically${hasGapChoice ? '; choose which usable period(s) to include under “Data periods” above.' : ', leaving a single usable stretch — see “Data periods” above for the effective baseline.'}`}
                </p>
                {tsValidationData.gapPeriods.length > 0 && (
                  <div style={{ marginTop: 6, display: 'flex', flexDirection: 'column', gap: 2 }}>
                    {tsValidationData.gapPeriods.map((g, i) => (
                      <span
                        key={i}
                        style={{
                          fontFamily: tokens.fontUI,
                          fontSize: tokens.fontSize.hint,
                          color: tokens.textSecondary,
                        }}
                      >
                        {g.startDate} → {g.endDate} ({g.days} days of $0)
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {!isTimeSeries && hasBlockingError && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '20px' }}>
            {blockUnsupported && (
              <div style={errBannerStyle}>
                <AlertCircle
                  size={16}
                  strokeWidth={2}
                  style={{ flexShrink: 0, marginTop: '1px', color: tokens.dangerRed }}
                />
                <span style={errTextStyle}>{validationData?.reason}</span>
              </div>
            )}
            {blockInsufficientHistory &&
              (realInsufficientHistory ? (
                <div style={errBannerStyle}>
                  <AlertCircle
                    size={16}
                    strokeWidth={2}
                    style={{ flexShrink: 0, marginTop: '1px', color: tokens.dangerRed }}
                  />
                  <span style={errTextStyle}>
                    Insufficient data history: {validationData?.monthsAvailable ?? '—'} month
                    {validationData?.monthsAvailable !== 1 ? 's' : ''} available. A minimum of{' '}
                    {MIN_MONTHS} months is required for split optimization.
                  </span>
                </div>
              ) : (
                <div style={previewBannerStyle}>
                  <AlertCircle
                    size={16}
                    strokeWidth={2}
                    style={{ flexShrink: 0, marginTop: '1px', color: tokens.purple }}
                  />
                  <span style={previewTextStyle}>
                    Preview — This error fires when fewer than {MIN_MONTHS} months of data are
                    available. This client has {validationData?.monthsAvailable ?? '—'} months —
                    check passes.
                  </span>
                </div>
              ))}
            {blockMinUnitCount &&
              (realMinUnitCount ? (
                <div style={errBannerStyle}>
                  <AlertCircle
                    size={16}
                    strokeWidth={2}
                    style={{ flexShrink: 0, marginTop: '1px', color: tokens.dangerRed }}
                  />
                  <span style={errTextStyle}>
                    Not enough eligible units to create a balanced split.{' '}
                    {validationData?.unitCount ?? '—'} {isGeo ? 'regions' : 'products'} found —
                    minimum is {minUnits}. Try removing filters or expanding the scope.
                  </span>
                </div>
              ) : (
                <div style={previewBannerStyle}>
                  <AlertCircle
                    size={16}
                    strokeWidth={2}
                    style={{ flexShrink: 0, marginTop: '1px', color: tokens.purple }}
                  />
                  <span style={previewTextStyle}>
                    Preview — This error fires when fewer than {minUnits}{' '}
                    {isGeo ? 'regions' : 'products'} are available. This client has{' '}
                    {validationData?.unitCount ?? '—'} — check passes.
                  </span>
                </div>
              ))}
            {blockMetricTooLow &&
              (realRevenueTooLow || realTransactionsTooLow || realSessionsTooLow ? (
                <div style={errBannerStyle}>
                  <AlertCircle
                    size={16}
                    strokeWidth={2}
                    style={{ flexShrink: 0, marginTop: '1px', color: tokens.dangerRed }}
                  />
                  <span style={errTextStyle}>
                    {realRevenueTooLow && (
                      <>
                        Total eligible {revNoun} (
                        {validationData?.totalRevenue != null
                          ? `$${validationData.totalRevenue.toLocaleString(undefined, { maximumFractionDigits: 0 })}`
                          : '—'}
                        ) is below the minimum of ${MIN_REVENUE.toLocaleString()} required for
                        reliable statistical power estimation.
                      </>
                    )}
                    {realTransactionsTooLow && (
                      <>
                        Total {txnNoun} (
                        {validationData?.totalTransactions != null
                          ? validationData.totalTransactions.toLocaleString()
                          : '—'}
                        ) is below the minimum of {MIN_TRANSACTIONS.toLocaleString()} required for
                        reliable statistical power estimation.
                      </>
                    )}
                    {realSessionsTooLow && (
                      <>
                        Total sessions (
                        {validationData?.totalSessions != null
                          ? validationData.totalSessions.toLocaleString()
                          : '—'}
                        ) is below the minimum of {MIN_SESSIONS.toLocaleString()} required for
                        reliable statistical power estimation.
                      </>
                    )}{' '}
                    Consider expanding the date range or removing channel filters.
                  </span>
                </div>
              ) : (
                <div style={previewBannerStyle}>
                  <AlertCircle
                    size={16}
                    strokeWidth={2}
                    style={{ flexShrink: 0, marginTop: '1px', color: tokens.purple }}
                  />
                  <span style={previewTextStyle}>
                    {testDraft.splitMetric === 'revenue' && (
                      <>
                        Preview — This error fires when total eligible {revNoun} falls below $
                        {MIN_REVENUE.toLocaleString()}. This client has{' '}
                        {validationData?.totalRevenue != null
                          ? `$${validationData.totalRevenue.toLocaleString(undefined, { maximumFractionDigits: 0 })}`
                          : '—'}{' '}
                        — check passes.
                      </>
                    )}
                    {testDraft.splitMetric === 'transactions' && (
                      <>
                        Preview — This error fires when total {txnNoun} fall below{' '}
                        {MIN_TRANSACTIONS.toLocaleString()}. This client has{' '}
                        {validationData?.totalTransactions != null
                          ? validationData.totalTransactions.toLocaleString()
                          : '—'}{' '}
                        — check passes.
                      </>
                    )}
                    {testDraft.splitMetric === 'sessions' && (
                      <>
                        Preview — This error fires when total sessions fall below{' '}
                        {MIN_SESSIONS.toLocaleString()}. This client has{' '}
                        {validationData?.totalSessions != null
                          ? validationData.totalSessions.toLocaleString()
                          : '—'}{' '}
                        — check passes.
                      </>
                    )}
                  </span>
                </div>
              ))}
            {blockCustomListNoIds && (
              <div style={errBannerStyle}>
                <AlertCircle
                  size={16}
                  strokeWidth={2}
                  style={{ flexShrink: 0, marginTop: '1px', color: tokens.dangerRed }}
                />
                <span style={errTextStyle}>
                  Add at least one product ID to proceed with a custom list, or switch to Full
                  Catalog.
                </span>
              </div>
            )}
          </div>
        )}

        {validationFailed && (
          <div
            style={{
              marginTop: '16px',
              background: 'rgb(var(--ds-brand-error) / 0.07)',
              border: '1px solid rgb(var(--ds-brand-error) / 0.25)',
              borderRadius: tokens.radius.lg,
              padding: '10px 14px',
              fontFamily: tokens.fontUI,
              fontSize: tokens.fontSize.sm,
              color: tokens.dangerRed,
            }}
          >
            Validation check failed — check server logs. Fix the issue and try reloading.
          </div>
        )}

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginTop: '32px',
          }}
        >
          <Button variant="ghost" onClick={() => setCurrentScreen('testIdentity')}>
            ← Back
          </Button>
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
            <Button variant="outlined" onClick={handleSaveAsDraft}>
              Save as Draft
            </Button>
            <div
              style={{
                opacity: isDisabled ? 0.4 : 1,
                pointerEvents: isDisabled ? 'none' : 'auto',
                cursor: isDisabled ? 'not-allowed' : 'pointer',
              }}
            >
              <Button
                variant="primary"
                onClick={() => {
                  // Running a fresh analysis always yields an editable draft — clear any read-only
                  // flag that leaked in from viewing a launched test's split/report.
                  setTestDraft((prev) => ({ ...prev, readOnly: false }));
                  setCurrentScreen(isTimeSeries ? 'timeSeriesReport' : 'splitPreview');
                }}
              >
                Run Analysis →
              </Button>
            </div>
          </div>
        </div>
        {isTimeSeries && isDisabled && tsBlockedReason && (
          <p
            style={{
              fontFamily: tokens.fontUI,
              fontSize: tokens.fontSize.hint,
              color: tokens.textSecondary,
              textAlign: 'right',
              margin: '8px 0 0',
            }}
          >
            {tsBlockedReason}
          </p>
        )}
      </div>

      {showDraftToast && (
        <div
          style={{
            position: 'fixed',
            bottom: '24px',
            left: '50%',
            transform: 'translateX(-50%)',
            background: tokens.textPrimary,
            color: tokens.surfaceBg,
            padding: '10px 20px',
            borderRadius: tokens.radius.md,
            fontFamily: tokens.fontUI,
            fontSize: tokens.fontSize.sm,
            fontWeight: tokens.fontWeight.medium,
            boxShadow: '0 4px 16px rgba(0,0,0,0.2)',
            zIndex: 1000,
          }}
        >
          Saved as draft
        </div>
      )}

      {showSimModal && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 100,
            background: 'rgba(1,3,7,0.4)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setShowSimModal(false);
          }}
        >
          <div
            style={{
              background: tokens.surfaceBg,
              borderRadius: '12px',
              width: '480px',
              padding: '24px',
              boxShadow: '0 20px 60px rgba(0,0,0,0.15)',
              maxHeight: '90vh',
              overflowY: 'auto',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                justifyContent: 'space-between',
                marginBottom: '6px',
              }}
            >
              <h2
                style={{
                  fontFamily: tokens.fontUI,
                  fontSize: '18px',
                  fontWeight: tokens.fontWeight.semibold,
                  color: tokens.textPrimary,
                  margin: 0,
                }}
              >
                Validate Data
              </h2>
              <button
                onClick={() => setShowSimModal(false)}
                style={{
                  background: 'none',
                  border: 'none',
                  padding: '2px',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  borderRadius: tokens.radius.sm,
                  marginLeft: '12px',
                  flexShrink: 0,
                }}
              >
                <X style={{ color: tokens.textSecondary }} size={20} strokeWidth={2} />
              </button>
            </div>
            <p
              style={{
                fontFamily: tokens.fontUI,
                fontSize: tokens.fontSize.sm,
                fontWeight: tokens.fontWeight.regular,
                color: tokens.textSecondary,
                marginBottom: '20px',
                lineHeight: 1.5,
              }}
            >
              PASS / FAIL reflects real data for this client. Toggle any check to force-show its
              banner and review the UI.
            </p>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
              <div>
                <p
                  style={{
                    fontFamily: tokens.fontUI,
                    fontSize: tokens.fontSize.hint,
                    fontWeight: tokens.fontWeight.semibold,
                    color: tokens.dangerRed,
                    textTransform: 'uppercase',
                    letterSpacing: '0.5px',
                    marginBottom: '6px',
                  }}
                >
                  Blocking Errors
                </p>
                <p
                  style={{
                    fontFamily: tokens.fontUI,
                    fontSize: tokens.fontSize.hint,
                    fontWeight: tokens.fontWeight.regular,
                    color: tokens.textSecondary,
                    marginBottom: '12px',
                  }}
                >
                  These preview the error banners. Run Analysis is only blocked by real data.
                </p>
                <SimRow
                  label="Insufficient data history"
                  stateKey="insufficientHistory"
                  onColor={tokens.dangerRed}
                />
                <SimRow
                  label="Minimum unit count not met"
                  stateKey="minUnitCount"
                  onColor={tokens.dangerRed}
                />
                {!isGeo && testDraft.productListType === 'custom' ? (
                  <>
                    <SimRow
                      label="Metric volume too low"
                      stateKey="revenueTooLow"
                      onColor={tokens.dangerRed}
                    />
                    <SimRow
                      label="Custom list — no valid IDs"
                      stateKey="customListNoIds"
                      onColor={tokens.dangerRed}
                      isLast
                    />
                  </>
                ) : (
                  <SimRow
                    label="Metric volume too low"
                    stateKey="revenueTooLow"
                    onColor={tokens.dangerRed}
                    isLast
                  />
                )}
              </div>

              <div>
                <p
                  style={{
                    fontFamily: tokens.fontUI,
                    fontSize: tokens.fontSize.hint,
                    fontWeight: tokens.fontWeight.semibold,
                    color: tokens.warningAmber,
                    textTransform: 'uppercase',
                    letterSpacing: '0.5px',
                    marginBottom: '6px',
                  }}
                >
                  Pre-run Warnings
                </p>
                <p
                  style={{
                    fontFamily: tokens.fontUI,
                    fontSize: tokens.fontSize.hint,
                    fontWeight: tokens.fontWeight.regular,
                    color: tokens.textSecondary,
                    marginBottom: '12px',
                  }}
                >
                  These show advisory banners but allow proceeding.
                </p>
                <SimRow
                  label={`Dominant unit (≥${DOMINANT_THRESHOLD * 100}% ${revNoun})`}
                  stateKey="dominantUnit"
                  onColor={tokens.warningAmber}
                />
                <SimRow
                  label="Post-holdout coverage below 50%"
                  stateKey="lowCoverage"
                  onColor={tokens.warningAmber}
                  isLast
                />
              </div>
            </div>

            <button
              onClick={() => setShowSimModal(false)}
              onMouseEnter={(e) => {
                e.currentTarget.style.background = tokens.activeSurface;
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.background = tokens.surfaceBg;
              }}
              style={{
                width: '100%',
                height: '36px',
                marginTop: '20px',
                border: `1px solid ${tokens.border}`,
                borderRadius: tokens.radius.md,
                background: tokens.surfaceBg,
                fontFamily: tokens.fontUI,
                fontSize: tokens.fontSize.base,
                fontWeight: tokens.fontWeight.medium,
                color: tokens.textPrimary,
                cursor: 'pointer',
                transition: 'background 150ms',
              }}
            >
              Done
            </button>
          </div>
        </div>
      )}
    </>
  );
}
