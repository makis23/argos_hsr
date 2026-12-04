// apps/client/src/modules/dev-tools/revenue-synthesis/RevenueSynthesisPage.tsx
import React, { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, Loader, RefreshCw } from 'lucide-react';
import { useTheme } from '@/contexts/ThemeContext';
import env from '@/config/env';
import type {
  FilterScope,
  SynthesisFilmRow,
  SynthesisGa4ChannelSourceDrill,
  SynthesisPeriodDataFlag,
  SynthesisPeriodWorkspace,
} from '@argos/types';
import { Badge, Button } from '@/components/ui';
import ClientSelector from '@/modules/shared/ClientSelector';
import WebsiteSelector from '@/modules/shared/WebsiteSelector';
import { buildSplitDeepLink, buildTimeSeriesDeepLink } from '../ab-testing/deepLink';
import CampaignTouchContrastPanel from '../ab-testing/CampaignTouchContrastPanel';

/** The page reads GA4 store revenue, so only clients/websites with GA4 connected are offered. */
const GA4_SCOPE: FilterScope = { requires: 'ga4' };

/** Ads segment names, matching the labels the plan uses so the two screens agree. */
const ADS_SEGMENT_LABEL: Record<string, string> = {
  whole_account: 'All Ads',
  product: 'Ads using product data',
  non_product_search: 'Search text ads',
};

function money(n: number): string {
  return `$${Math.round(n).toLocaleString('en-US')}`;
}

function signedMoney(n: number): string {
  return `${n >= 0 ? '+' : '−'}$${Math.abs(Math.round(n)).toLocaleString('en-US')}`;
}

function shiftDay(ymd: string, days: number): string {
  const d = new Date(`${ymd.slice(0, 10)}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function abRecommendLabel(r: 'run' | 'skip' | 'optional'): string {
  if (r === 'run') return 'Split ready — measure an Ads change';
  if (r === 'optional') return 'Ops first — split later if Ads is the hole';
  return 'Not needed right now';
}

/** One line: what each check is for (non-stats). */
function testToolBlurb(kind: 'compare' | 'seasonal' | 'split'): string {
  if (kind === 'compare') {
    return 'Compare: did campaigns we edited that week do worse than ones we left alone? (Ads $ only.)';
  }
  if (kind === 'seasonal') {
    return 'Seasonal check: after that date, did results beat or miss the usual seasonal pattern?';
  }
  return 'Split: turn Ads off/on in some states (or products) to see if Ads really moves store sales.';
}

function formatUsd(n: number | null | undefined): string {
  if (n == null || Number.isNaN(n)) return '—';
  const sign = n >= 0 ? '+' : '−';
  return `${sign}$${Math.abs(Math.round(n)).toLocaleString('en-US')}`;
}

function formatSharePct(
  n: number | null | undefined,
  role?: 'driver' | 'offset' | 'lift' | 'drag' | 'movement' | null,
): string {
  if (n == null || Number.isNaN(n)) return '—';
  if (role === 'driver') return `${n}% of decline`;
  if (role === 'offset') return `${n}% offset`;
  if (role === 'lift') return `${n}% of growth`;
  if (role === 'drag') return `${n}% drag`;
  // Shown when the net change is too small to divide by — see channelShare on the server.
  if (role === 'movement') return `${n}% of all movement`;
  return `${n}%`;
}

function formatPct(n: number | null | undefined): string {
  if (n == null || Number.isNaN(n)) return '—';
  return `${n >= 0 ? '+' : ''}${n.toFixed(1)}%`;
}

function replyClassLabel(
  c: SynthesisPeriodWorkspace['alertEngagements'][number]['replyClass'],
): string {
  if (c === 'acted') return 'Reply suggests action';
  if (c === 'monitoring') return 'Reply: monitoring';
  if (c === 'false_positive') return 'Reply: false positive / noise';
  if (c === 'mute') return 'Reply: mute';
  if (c === 'other') return 'Reply (unclear)';
  return 'No analyst reply';
}

function slackChannelLabel(
  kind: SynthesisPeriodWorkspace['alertEngagements'][number]['slackChannelKind'],
): string {
  if (kind === 'uat') return '#_alerts_uat';
  if (kind === 'test') return '#test-channel';
  if (kind === 'client') return 'client channel';
  return 'Slack';
}

function formatUsdPlain(n: number | null | undefined): string {
  if (n == null || Number.isNaN(n)) return '—';
  const sign = n >= 0 ? '+' : '−';
  return `${sign}$${Math.abs(Math.round(n)).toLocaleString('en-US')}`;
}

/** Rewrite next steps using the source/medium drill the user opened. */
function enrichNextStepsWithDrill(
  base: NonNullable<SynthesisPeriodWorkspace['nextSteps']>,
  drill: SynthesisGa4ChannelSourceDrill | null,
): NonNullable<SynthesisPeriodWorkspace['nextSteps']> {
  if (!drill?.rows?.length) return base;
  const top = drill.rows[0]!;
  const sm = top.sourceMedium;
  const delta = formatUsdPlain(top.deltaUsd);
  const growing = top.deltaUsd > 0;
  const label = growing ? 'Main lift' : 'Main hole';

  const channel = drill.channel;
  const isOrganicShopping = /organic shopping/i.test(channel);
  const isOrganicSearch = /organic search/i.test(channel);

  let lead: string;
  if (/recurring_order/i.test(sm) || /shopify\s*\/\s*recurring/i.test(sm)) {
    lead = `${label}: ${sm} (${delta}). Check Shopify subscriptions / recurring orders (real move vs tagging).`;
  } else if (/shopify/i.test(sm)) {
    lead = `${label}: ${sm} (${delta}). Check Shopify orders and GA4 tagging.`;
  } else if (isOrganicShopping && /google/i.test(sm)) {
    lead = `${label}: ${sm} (${delta}). ${growing ? 'Free listings / Merchant Center are contributing.' : 'Check free listings / Merchant Center.'}`;
  } else if (isOrganicSearch && /google\s*\/\s*organic/i.test(sm)) {
    lead = `${label}: ${sm} (${delta}). ${growing ? 'SEO / organic is leading growth.' : 'Check SEO / organic rankings and site content.'}`;
  } else if (isOrganicSearch && /bing\s*\/\s*organic/i.test(sm)) {
    lead = `${label}: ${sm} (${delta}). ${growing ? 'Bing organic is contributing.' : 'Check Bing organic / SEO.'}`;
  } else if (/not set|unassigned/i.test(sm)) {
    lead = `${label}: ${sm} (${delta}). ${growing ? 'Review UTMs / (not set) tagging so the lift is trusted.' : 'Fix UTMs / (not set) tagging.'}`;
  } else {
    lead = `${label} inside ${channel}: ${sm} (${delta}).`;
  }

  const doList = [lead];
  // 25%, not 5%: at 5% a $155k drag rode alongside a $2.6M lift as if the two were comparable.
  if (drill.rows[1] && Math.abs(drill.rows[1].deltaUsd) >= Math.abs(top.deltaUsd) * 0.25) {
    const second = drill.rows[1]!;
    doList.push(
      `${second.deltaUsd > 0 ? 'Also up' : 'Also soft'}: ${second.sourceMedium} (${formatUsdPlain(second.deltaUsd)}).`,
    );
  }
  for (const line of base.do) {
    if (/open source|click|start with|protect /i.test(line)) continue;
    if (doList.includes(line)) continue;
    doList.push(line);
  }

  const storeUpCopy = /store is up/i.test(base.summary);
  const abReason = storeUpCopy
    ? base.abTest.reason
    : base.abTest.recommend !== 'run' &&
        /organic shopping|organic search|shopify|recurring|email|direct|referral|affiliat/i.test(
          `${channel} ${sm}`,
        )
      ? `Biggest hole is ${sm} (${channel}). Fix that first — use a split when Paid Search / Shopping / PMax is #1.`
      : base.abTest.reason;

  return {
    ...base,
    summary: `${base.summary} Top inside ${channel}: ${sm}.`,
    do: doList.slice(0, 3),
    abTest: { ...base.abTest, reason: abReason },
  };
}

function filmCauseLine(row: SynthesisFilmRow): string {
  const day = String(row.changeDateTime).slice(0, 10);
  const who = row.userEmail
    ? ` · ${/statbid\.com$/i.test(row.userEmail) ? 'StatBid' : 'client'} ${row.userEmail}`
    : '';
  const channel = row.channelType ? ` · ${row.channelType}` : '';
  const campaign = row.campaignName
    ? ` · ${row.campaignName}${row.campaignId ? ` (${row.campaignId})` : ''}`
    : row.campaignId
      ? ` · campaign ${row.campaignId}`
      : '';
  const desc = row.changeDescription || `${row.operationType} ${row.resourceType}`;
  return `${day} · ${desc}${campaign}${channel}${who}`;
}

function flagLabel(flag: string): string {
  switch (flag) {
    case 'inactive_client':
      return 'Inactive client';
    case 'inactive_ads':
      return 'Inactive Ads';
    case 'sparse_recap':
      return 'Few recap weeks';
    case 'partial_recap':
      return 'Partial recap';
    case 'sparse_changes':
      return 'Few changes';
    case 'partial_changes':
      return 'Partial changes';
    case 'sparse_ads':
      return 'Sparse Ads data';
    case 'sparse_ga4':
      return 'Sparse GA4 cache';
    default:
      return flag.replace(/_/g, ' ');
  }
}

const SEVERE_FLAGS: SynthesisPeriodDataFlag[] = [
  'inactive_client',
  'inactive_ads',
  'sparse_recap',
  'sparse_changes',
  'sparse_ads',
];

function formatAdsWaterfallShare(f: {
  shareOfChangePct?: number | null;
  affectionPct?: number | null;
  dollarsVsLy?: number | null;
}): string {
  const pct = f.shareOfChangePct ?? f.affectionPct;
  if (pct == null || Number.isNaN(pct)) return '—';
  const abs = Math.abs(pct).toFixed(1);
  const dollars = f.dollarsVsLy ?? 0;
  if (dollars < 0) return `${abs}% · pulled CV down`;
  if (dollars > 0) return `${abs}% · pushed CV up`;
  return `${abs}%`;
}

type ChannelRow = {
  channel: string;
  deltaUsd: number;
  yoyPct: number | null;
  shareOfGapPct: number | null;
  shareGapRole: 'driver' | 'offset' | 'lift' | 'drag' | 'movement' | null;
  shareLabel: string | null;
};

function splitChannelRows(rows: ChannelRow[], storeDeclined: boolean) {
  if (storeDeclined) {
    return {
      primary: rows.filter((r) => (r.deltaUsd ?? 0) < 0).sort((a, b) => a.deltaUsd - b.deltaUsd),
      secondary: rows.filter((r) => (r.deltaUsd ?? 0) > 0).sort((a, b) => b.deltaUsd - a.deltaUsd),
      primaryLabel: 'Went down',
      secondaryLabel: 'Went up',
    };
  }
  return {
    primary: rows.filter((r) => (r.deltaUsd ?? 0) > 0).sort((a, b) => b.deltaUsd - a.deltaUsd),
    secondary: rows.filter((r) => (r.deltaUsd ?? 0) < 0).sort((a, b) => a.deltaUsd - b.deltaUsd),
    primaryLabel: 'Went up',
    secondaryLabel: 'Went down',
  };
}

function ChannelTable({
  rows,
  muted,
  dark,
  selectedChannel,
  onSelect,
  initialVisible = 5,
}: {
  rows: ChannelRow[];
  muted: string;
  dark: boolean;
  selectedChannel: string | null;
  onSelect: (channel: string) => void;
  initialVisible?: number;
}) {
  const [expanded, setExpanded] = useState(false);
  if (!rows.length) return null;
  const visible = expanded ? rows : rows.slice(0, initialVisible);
  const hidden = Math.max(0, rows.length - initialVisible);
  return (
    <div>
      <table className="w-full text-sm">
        <thead>
          <tr className={`border-b text-left text-xs ${muted}`}>
            <th className="py-2 pr-3">Channel</th>
            <th className="py-2 pr-3">$ vs LY</th>
            <th className="py-2 pr-3">YoY</th>
            <th className="py-2">Share</th>
          </tr>
        </thead>
        <tbody>
          {visible.map((row) => {
            const selected = selectedChannel === row.channel;
            return (
              <tr
                key={row.channel}
                className={`cursor-pointer border-b border-gray-700/30 ${
                  selected
                    ? dark
                      ? 'bg-blue-950/40'
                      : 'bg-blue-50'
                    : dark
                      ? 'hover:bg-gray-700/40'
                      : 'hover:bg-gray-50'
                }`}
                onClick={() => onSelect(row.channel)}
                title="Open source / medium"
              >
                <td className="py-2 pr-3">
                  <span className={selected ? 'font-medium text-[#346ED9]' : undefined}>
                    {row.channel}
                  </span>
                </td>
                <td className="py-2 pr-3">{formatUsd(row.deltaUsd)}</td>
                <td className="py-2 pr-3">{formatPct(row.yoyPct)}</td>
                <td className="py-2">
                  {row.shareLabel ?? formatSharePct(row.shareOfGapPct, row.shareGapRole)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {hidden > 0 && (
        <button
          type="button"
          className={`mt-1 text-xs font-medium text-[#346ED9] underline`}
          onClick={() => setExpanded((v) => !v)}
        >
          {expanded ? 'Show fewer' : `Show ${hidden} more`}
        </button>
      )}
    </div>
  );
}

function SourceMediumDrillPanel({
  drill,
  loading,
  error,
  muted,
  dark,
  onClose,
}: {
  drill: SynthesisGa4ChannelSourceDrill | null;
  loading: boolean;
  error: string | null;
  muted: string;
  dark: boolean;
  onClose: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const rows = drill?.rows ?? [];
  const initialVisible = 5;
  const visible = expanded ? rows : rows.slice(0, initialVisible);
  const hidden = Math.max(0, rows.length - initialVisible);

  return (
    <div
      className={`mt-4 rounded-md border px-3 py-3 ${
        dark ? 'border-gray-600 bg-gray-900/50' : 'border-gray-200 bg-gray-50'
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className={`text-xs font-semibold uppercase tracking-wide ${muted}`}>Inside channel</p>
          <p className="mt-0.5 text-sm font-medium">{drill?.channel ?? '…'} — source / medium</p>
        </div>
        <button type="button" className={`shrink-0 text-xs underline ${muted}`} onClick={onClose}>
          Close
        </button>
      </div>
      {loading && (
        <p className={`mt-3 flex items-center gap-2 text-sm ${muted}`}>
          <Loader className="h-4 w-4 animate-spin" /> Loading…
        </p>
      )}
      {error && <p className="mt-3 text-sm text-red-500">{error}</p>}
      {!loading && !error && drill && (
        <>
          <p className={`mt-2 text-xs ${muted}`}>
            Channel {formatUsd(drill.channelDeltaUsd)} vs LY
          </p>
          {drill.diagnostics?.length > 0 && (
            <ul
              className={`mt-3 space-y-1.5 rounded border px-3 py-2 text-xs ${
                dark
                  ? 'border-amber-700/50 bg-amber-950/30 text-amber-200'
                  : 'border-amber-300 bg-amber-50 text-amber-900'
              }`}
            >
              {drill.diagnostics.map((d) => (
                <li key={`${d.kind}-${d.message.slice(0, 40)}`}>{d.message}</li>
              ))}
            </ul>
          )}
          {rows.length === 0 ? (
            <p className={`mt-3 text-sm ${muted}`}>No source/medium rows.</p>
          ) : (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className={`border-b text-left text-xs ${muted}`}>
                    <th className="py-2 pr-3">Source / medium</th>
                    <th className="py-2 pr-3">$ vs LY</th>
                    <th className="py-2">Share</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((row) => (
                    <tr key={row.sourceMedium} className="border-b border-gray-700/30">
                      <td className="py-2 pr-3 font-mono text-xs">{row.sourceMedium}</td>
                      <td className="py-2 pr-3">{formatUsd(row.deltaUsd)}</td>
                      <td className="py-2">
                        {row.shareLabel ??
                          formatSharePct(row.shareOfChannelGapPct, row.shareGapRole)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {hidden > 0 && (
                <button
                  type="button"
                  className="mt-1 text-xs font-medium text-[#346ED9] underline"
                  onClick={() => setExpanded((v) => !v)}
                >
                  {expanded ? 'Show fewer' : `Show ${hidden} more`}
                </button>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

const RevenueSynthesisPage: React.FC = () => {
  const { theme } = useTheme();
  const dark = theme === 'dark';
  /** Only drives the website picker; the website (selectedId) is what the page loads. */
  const [selectedClientId, setSelectedClientId] = useState('');
  const [period, setPeriod] = useState<SynthesisPeriodWorkspace | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [drillChannel, setDrillChannel] = useState<string | null>(null);
  /** Last successful drill — kept after panel close so step 4 can use it. */
  const [lastDrill, setLastDrill] = useState<SynthesisGa4ChannelSourceDrill | null>(null);
  const [drillLoading, setDrillLoading] = useState(false);
  const [drillError, setDrillError] = useState<string | null>(null);
  const [exploredDrill, setExploredDrill] = useState(false);
  const [exploredContrast, setExploredContrast] = useState(false);
  /** Ignore stale drill responses after website switch. */
  const drillReqId = useRef(0);

  const pageClass = dark ? 'bg-gray-900 text-gray-100' : 'bg-gray-50 text-gray-900';
  const cardClass = dark
    ? 'rounded-lg border border-gray-700 bg-gray-800 p-4'
    : 'rounded-lg border border-gray-200 bg-white p-4';
  const muted = dark ? 'text-gray-400' : 'text-gray-600';

  const loadPeriod = useCallback(async (websiteId: number) => {
    drillReqId.current += 1;
    setLoading(true);
    setError(null);
    setSelectedId(websiteId);
    setDrillChannel(null);
    setLastDrill(null);
    setDrillError(null);
    setExploredDrill(false);
    setExploredContrast(false);
    try {
      const res = await fetch(
        `${env.API_URL}/api/dev-tools/revenue-synthesis/period/${websiteId}`,
        { credentials: 'include' },
      );
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || `HTTP ${res.status}`);
      setPeriod(json.data);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Failed to load period');
      setPeriod(null);
    } finally {
      setLoading(false);
    }
  }, []);

  const openChannelDrill = useCallback(
    async (channel: string) => {
      if (!selectedId) return;
      if (drillChannel === channel) {
        setDrillChannel(null);
        setDrillError(null);
        return;
      }
      const websiteId = selectedId;
      const reqId = ++drillReqId.current;
      setDrillChannel(channel);
      setDrillError(null);
      setDrillLoading(true);
      try {
        const from = period?.period.window.from;
        const to = period?.period.window.to;
        const qs = new URLSearchParams({ channel });
        if (from) qs.set('from', from);
        if (to) qs.set('to', to);
        const res = await fetch(
          `${env.API_URL}/api/dev-tools/revenue-synthesis/period/${websiteId}/channel-sources?${qs}`,
          { credentials: 'include' },
        );
        const json = await res.json();
        if (reqId !== drillReqId.current) return;
        if (!res.ok || !json.success) throw new Error(json.error || `HTTP ${res.status}`);
        setLastDrill(json.data as SynthesisGa4ChannelSourceDrill);
        setExploredDrill(true);
      } catch (e: unknown) {
        if (reqId !== drillReqId.current) return;
        setDrillError(e instanceof Error ? e.message : 'Failed to load source/medium');
      } finally {
        if (reqId === drillReqId.current) setDrillLoading(false);
      }
    },
    [selectedId, drillChannel, period?.period.window.from, period?.period.window.to],
  );

  const ga4Factors = period?.factors.filter((f) => f.layer === 'ga4_channel') ?? [];
  const adsFactors = period?.factors.filter((f) => f.layer === 'ads') ?? [];
  const channelRows = period?.ga4Channels?.length
    ? period.ga4Channels
    : ga4Factors.map((f) => ({
        channel: f.factor,
        tyRevenue: 0,
        lyRevenue: 0,
        deltaUsd: f.dollarsVsLy ?? 0,
        yoyPct: f.yoyPct,
        shareOfGapPct: f.shareOfChangePct ?? f.affectionPct ?? null,
        shareGapRole: f.shareGapRole ?? null,
        shareLabel: null,
      }));
  const storeDeclined = (period?.period.ga4?.deltaUsd ?? 0) < 0;
  /**
   * GA4 gave us nothing for this window — a quota block, a missing property, a failed call. Say so
   * instead of falling through to "Where the growth came from", which is what a null delta used to
   * produce: a growth frame over an empty table.
   */
  const storeUnavailable = Boolean(period) && period?.period.ga4?.deltaUsd == null;
  const grossChannelMovement = channelRows.reduce((s, r) => s + Math.abs(r.deltaUsd), 0);
  const netChannelMovement = Math.abs(period?.period.ga4?.deltaUsd ?? 0);
  /** Flat store, large offsetting channel moves — the year was a reshuffle, not a decline. */
  const storeReshuffled =
    !storeUnavailable &&
    netChannelMovement > 0 &&
    grossChannelMovement >= netChannelMovement * 3 &&
    Math.abs(period?.period.ga4?.yoyPct ?? 0) <= 5;
  const channelSplit = splitChannelRows(channelRows as ChannelRow[], storeDeclined);

  /**
   * The channel-level number is often unreadable on its own — one source split across casings, a
   * self-referral, a growing unattributed bucket. Open the biggest mover automatically so step 1
   * shows what is actually inside it instead of waiting for a click that may never come.
   */
  const topMoverChannel =
    [...channelRows].sort((a, b) => Math.abs(b.deltaUsd) - Math.abs(a.deltaUsd))[0]?.channel ??
    null;
  const autoDrilledFor = useRef<number | null>(null);
  useEffect(() => {
    if (!selectedId || !topMoverChannel) return;
    if (autoDrilledFor.current === selectedId) return;
    autoDrilledFor.current = selectedId;
    void openChannelDrill(topMoverChannel);
  }, [selectedId, topMoverChannel, openChannelDrill]);
  const showClientSubtitle = period && period.websiteName !== period.clientName;
  const contrastDone = exploredContrast || (period != null && period.topTreatmentDays.length === 0);
  const nextStepsReady = Boolean(exploredDrill && contrastDone && lastDrill);
  const enrichedNextSteps =
    period?.nextSteps && nextStepsReady
      ? enrichNextStepsWithDrill(period.nextSteps, lastDrill)
      : null;
  const watchLines =
    enrichedNextSteps?.dont.filter((line) => {
      const keep = enrichedNextSteps.do.find((d) => /keep .+ intact/i.test(d));
      if (!keep) return true;
      const name = keep.replace(/^Keep\s+/i, '').replace(/\s+intact.*$/i, '');
      if (!name) return true;
      return !new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i').test(line);
    }) ?? [];
  const openDrill = drillChannel && lastDrill?.channel === drillChannel ? lastDrill : null;

  return (
    <div className={`min-h-screen p-6 ${pageClass}`}>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-[#346ED9]">Revenue Driver Synthesis</h1>
          <p className={`mt-1 max-w-xl text-sm ${muted}`}>
            Pick a website. See where store revenue moved vs last year, and whether Google Ads
            belongs in that story.
          </p>
        </div>
        <Button
          leftIcon={<RefreshCw className="w-4 h-4" strokeWidth={1.3} />}
          onClick={() => selectedId && void loadPeriod(selectedId)}
          disabled={!selectedId}
        >
          Refresh
        </Button>
      </div>

      {error && (
        <div
          className={`mb-4 border-l-4 border-red-500 p-3 text-sm ${dark ? 'bg-red-900/20 text-red-300' : 'bg-red-50 text-red-700'}`}
        >
          {error}
        </div>
      )}

      {loading && (
        <div className={`mb-4 flex items-center gap-2 text-sm ${muted}`}>
          <Loader className="h-4 w-4 animate-spin" /> Loading…
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[280px_1fr]">
        <aside className={cardClass}>
          <h2 className="mb-2 text-sm font-semibold">Websites</h2>
          <div className="space-y-md-2">
            <ClientSelector
              scope={GA4_SCOPE}
              value={selectedClientId}
              onChange={(clientId) => {
                setSelectedClientId(clientId);
                setSelectedId(null);
                setPeriod(null);
              }}
              selectedLabel={period?.clientName}
            />
            <WebsiteSelector
              scope={GA4_SCOPE}
              clientId={selectedClientId}
              value={selectedId != null ? String(selectedId) : ''}
              onChange={(websiteId) => {
                const id = Number(websiteId);
                if (Number.isFinite(id) && id > 0) void loadPeriod(id);
              }}
              disableAllOption
              selectedLabel={period?.websiteName}
            />
            {period && period.websiteId === selectedId && (
              <div className="space-y-xs">
                <p className="text-body-xs text-text-subtitle">Website {period.websiteId}</p>
                {period.dataCoverage.flags.length > 0 && (
                  <div className="flex flex-wrap gap-xs">
                    {period.dataCoverage.flags.map((f) => (
                      <Badge
                        key={f}
                        variant={SEVERE_FLAGS.includes(f) ? 'error' : 'warning'}
                        appearance="soft"
                        size="sm"
                        icon={null}
                      >
                        {flagLabel(f)}
                      </Badge>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </aside>

        <main>
          {!period && !loading && (
            <div className={`${cardClass} text-sm ${muted}`}>Pick a website to start.</div>
          )}

          {period && (
            <div className="space-y-4">
              <button
                type="button"
                onClick={() => {
                  setSelectedId(null);
                  setPeriod(null);
                }}
                className={`inline-flex items-center gap-1 text-sm ${muted} hover:text-[#346ED9]`}
              >
                <ArrowLeft className="h-4 w-4" /> All websites
              </button>

              {/* ── Step 1: Store story ── */}
              <div className={`${cardClass} border-l-4 border-[#346ED9]`}>
                <p className={`text-xs font-semibold uppercase tracking-wide text-[#346ED9]`}>
                  1 · Store vs last year
                </p>
                <h2 className="mt-1 text-lg font-semibold">{period.websiteName}</h2>
                {showClientSubtitle && <p className={`text-sm ${muted}`}>{period.clientName}</p>}
                <p className={`text-xs ${muted}`}>
                  {period.period.window.from} → {period.period.window.to} ·{' '}
                  {period.period.window.nWeeks} weeks
                </p>

                <div className="mt-4 grid gap-4 sm:grid-cols-2">
                  <div>
                    <p className={`text-xs uppercase tracking-wide ${muted}`}>GA4 store</p>
                    <p className="text-2xl font-semibold">{formatPct(period.period.ga4?.yoyPct)}</p>
                    <p className={`text-sm ${muted}`}>
                      {formatUsd(period.period.ga4?.deltaUsd ?? null)} vs same weeks LY
                    </p>
                  </div>
                  <div>
                    <p className={`text-xs uppercase tracking-wide ${muted}`}>Ads CV (reporting)</p>
                    <p className="text-2xl font-semibold">{formatPct(period.period.ads?.yoyPct)}</p>
                    <p className={`text-sm ${muted}`}>
                      COS {period.period.ads?.tyCosPct ?? '—'}% vs{' '}
                      {period.period.ads?.lyCosPct ?? '—'}% LY
                    </p>
                  </div>
                </div>

                {/* Which half moved. Sits above the mismatch note and the channel table on
                    purpose: it decides whether the channel table is the right screen at all, and
                    a reader who meets the channel split first has already assumed it is. */}
                {period.period.vitals && (
                  <div
                    className={`mt-4 rounded-md border px-3 py-3 ${period.period.vitals.suspectTraffic ? (dark ? 'border-amber-800/50 bg-amber-950/30' : 'border-amber-200 bg-amber-50') : dark ? 'border-slate-700 bg-slate-900/40' : 'border-slate-200 bg-slate-50'}`}
                  >
                    <div className="grid grid-cols-3 gap-3">
                      <div>
                        <p className={`text-xs uppercase tracking-wide ${muted}`}>Visits</p>
                        <p className="text-lg font-semibold">
                          {formatPct(period.period.vitals.sessionsYoyPct)}
                        </p>
                      </div>
                      <div>
                        <p className={`text-xs uppercase tracking-wide ${muted}`}>Conversion</p>
                        <p className="text-lg font-semibold">
                          {formatPct(period.period.vitals.conversionYoyPct)}
                        </p>
                        <p className={`text-xs ${muted}`}>
                          {period.period.vitals.conversionLyPct ?? '—'}% →{' '}
                          {period.period.vitals.conversionTyPct ?? '—'}%
                        </p>
                      </div>
                      <div>
                        <p className={`text-xs uppercase tracking-wide ${muted}`}>Order value</p>
                        <p className="text-lg font-semibold">
                          {formatPct(period.period.vitals.aovYoyPct)}
                        </p>
                      </div>
                    </div>
                    <p
                      className={`mt-2 text-sm ${period.period.vitals.suspectTraffic ? (dark ? 'text-amber-100' : 'text-amber-900') : muted}`}
                    >
                      {period.period.vitals.plain}
                    </p>
                    {/* Only when the recent stretch and the whole window disagree. A -12.1% year
                        whose latest month is +91.8% is not a declining account, and the annual
                        figure is what reaches the client. */}
                    {period.period.vitals.trajectoryNote && (
                      <p className={`mt-2 text-sm font-medium`}>
                        {period.period.vitals.trajectory === 'improving' ? '↑ ' : '↓ '}
                        {period.period.vitals.trajectoryNote}
                      </p>
                    )}
                  </div>
                )}

                {/* Before the channel table, for the same reason the A/B report puts it above the
                    metrics: a reader who meets the conversion figure first has already concluded
                    something from it. */}
                {period.trafficQuality && (
                  <div
                    className={`mt-4 rounded-md border px-3 py-3 ${dark ? 'border-amber-800/50 bg-amber-950/30 text-amber-100' : 'border-amber-200 bg-amber-50 text-amber-900'}`}
                  >
                    <p className="text-xs font-semibold uppercase tracking-wide">
                      Traffic quality — rate figures affected
                    </p>
                    <p className="mt-1 text-sm">{period.trafficQuality.plain}</p>
                    {period.trafficQuality.stretches.length > 1 && (
                      <p className="mt-1 text-xs">
                        {period.trafficQuality.stretches
                          .map((st) => `${st.from} → ${st.to} (${st.days}d)`)
                          .join(' · ')}
                      </p>
                    )}
                  </div>
                )}

                {period.period.mismatchNote && (
                  <p
                    className={`mt-4 rounded-md border px-3 py-2 text-sm ${dark ? 'border-amber-800/50 bg-amber-950/30 text-amber-100' : 'border-amber-200 bg-amber-50 text-amber-900'}`}
                  >
                    {period.period.mismatchNote}
                  </p>
                )}
              </div>

              {/* Channels — primary drivers */}
              <div className={cardClass}>
                <h3 className="text-base font-semibold">
                  {storeUnavailable
                    ? 'Channel breakdown unavailable'
                    : storeReshuffled
                      ? 'Where the money moved'
                      : storeDeclined
                        ? 'Where the money went missing'
                        : 'Where the growth came from'}
                </h3>
                <p className={`mt-1 text-xs ${muted}`}>
                  {storeUnavailable ? (
                    'GA4 did not return store revenue for this window, so there is nothing to break down. The Ads figures below come from the weekly recap and are unaffected.'
                  ) : (
                    <>
                      Net {formatUsd(period.period.ga4?.deltaUsd ?? null)}
                      {storeReshuffled
                        ? `, but channels moved ${formatUsd(grossChannelMovement).replace(/^[+−-]/, '')} gross`
                        : ''}
                      . Click a channel for source / medium.
                    </>
                  )}
                </p>
                {channelRows.length > 0 ? (
                  <>
                    {channelSplit.primary.length > 0 && (
                      <div className="mt-4 overflow-x-auto">
                        <p className={`mb-1 text-xs font-medium ${muted}`}>
                          {channelSplit.primaryLabel}
                        </p>
                        <ChannelTable
                          rows={channelSplit.primary as ChannelRow[]}
                          muted={muted}
                          dark={dark}
                          selectedChannel={drillChannel}
                          onSelect={(ch) => void openChannelDrill(ch)}
                          initialVisible={5}
                        />
                      </div>
                    )}
                    {channelSplit.secondary.length > 0 && (
                      <div className="mt-4 overflow-x-auto">
                        <p className={`mb-1 text-xs font-medium ${muted}`}>
                          {channelSplit.secondaryLabel}
                        </p>
                        <ChannelTable
                          rows={channelSplit.secondary as ChannelRow[]}
                          muted={muted}
                          dark={dark}
                          selectedChannel={drillChannel}
                          onSelect={(ch) => void openChannelDrill(ch)}
                          initialVisible={3}
                        />
                      </div>
                    )}
                    {(drillChannel || drillLoading || drillError) && (
                      <SourceMediumDrillPanel
                        drill={openDrill}
                        loading={drillLoading}
                        error={drillError}
                        muted={muted}
                        dark={dark}
                        onClose={() => {
                          setDrillChannel(null);
                          setDrillError(null);
                        }}
                      />
                    )}
                  </>
                ) : (
                  <p className={`mt-3 text-sm ${muted}`}>
                    {storeUnavailable
                      ? 'No channel rows — GA4 returned nothing for this window. Check the data notes below for the reason, then reload.'
                      : 'No channel breakdown.'}
                  </p>
                )}
              </div>

              {/* Weekly co-movement. Kept for context but collapsed: nothing downstream gates on
                  it any more — the plan keys on channel movers and dated regime changes — and it
                  is computed on the weeks with both sources, not the full window. */}
              <details className={cardClass}>
                <summary className="cursor-pointer text-xs font-semibold uppercase tracking-wide text-[#346ED9]">
                  Does Google Ads move with the store?
                </summary>
                <p className="mt-2 text-sm font-medium">
                  {period.regression.verdict ||
                    'Not enough shared weeks to compare Ads with the store.'}
                </p>
              </details>

              {/* ── Step 3: dated interventions first, then the busy-week compare ── */}
              <div className={cardClass}>
                <p className={`text-xs font-semibold uppercase tracking-wide text-[#346ED9]`}>
                  3 · Dated changes worth measuring
                </p>

                {/* What the store did on its own, before what we did. It goes first because the
                    whole point of dating it is to ask whether our change came before or after,
                    and a reader who meets our changes first has already assumed they are the
                    subject. */}
                {period.storeChanges?.length > 0 && (
                  <div className="mt-2 space-y-2">
                    <p className={`text-sm ${muted}`}>
                      The store changed on its own here. These are not our edits — they are dated so
                      they can be set beside them.
                    </p>
                    {period.storeChanges.map((sc) => (
                      <div
                        key={sc.date}
                        className={`rounded border px-3 py-2 ${dark ? 'border-slate-700 bg-slate-900/40' : 'border-slate-200 bg-slate-50'}`}
                      >
                        <p className="text-sm font-semibold">
                          {sc.date} · store {sc.direction}{' '}
                          <span className="font-normal">
                            ({formatPct(sc.beforeYoyPct)} → {formatPct(sc.afterYoyPct)} vs last
                            year)
                          </span>
                        </p>
                        <p className={`mt-1 text-sm ${muted}`}>{sc.plain}</p>
                      </div>
                    ))}
                  </div>
                )}

                {/* Real interventions: a field moved across many campaigns, or spend stepped and
                    held. These are the dates a seasonal check should use — unlike the busy weeks
                    below, which rank by how many edits a week contained. */}
                {period.regimeChanges?.length > 0 ? (
                  <div className="mt-2 space-y-2">
                    <p className={`text-sm ${muted}`}>
                      Changes the account actually responded to, best first. Each opens a seasonal
                      check on that date, read wherever the change actually shows up.
                    </p>
                    {/* A date whose outcome never cleared the account's own week-to-week variation
                        can only ever return "no effect", so it is not offered as a test. Saying how
                        many were dropped keeps the list honest — the alternative is a short list
                        that looks like a thin account rather than a filtered one. */}
                    {period.regimeChanges.filter((rc) => rc.confirmation?.verdict === 'below_noise')
                      .length > 0 && (
                      <p className={`text-xs ${muted}`}>
                        {
                          period.regimeChanges.filter(
                            (rc) => rc.confirmation?.verdict === 'below_noise',
                          ).length
                        }{' '}
                        other dated change
                        {period.regimeChanges.filter(
                          (rc) => rc.confirmation?.verdict === 'below_noise',
                        ).length > 1
                          ? 's are'
                          : ' is'}{' '}
                        not listed: nothing moved after
                        {period.regimeChanges.filter(
                          (rc) => rc.confirmation?.verdict === 'below_noise',
                        ).length > 1
                          ? ' them '
                          : ' it '}
                        by more than those campaigns vary week to week anyway.
                      </p>
                    )}
                    {period.regimeChanges
                      .filter((rc) => rc.confirmation?.verdict !== 'below_noise')
                      .slice(0, 3)
                      .map((rc) => (
                        <div
                          key={`${rc.date}-${rc.field}`}
                          className={`rounded border px-3 py-2 ${
                            dark ? 'border-gray-700 bg-gray-900/40' : 'border-gray-200 bg-gray-50'
                          }`}
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-medium">{rc.date}</span>
                            {rc.measurable ? (
                              (() => {
                                // Scoped exactly as the plan scopes it, and capped at the clean
                                // window for the same reason. These links used to open a sitewide
                                // store-revenue check for every date, so clicking a date here and
                                // reading the plan below gave two different answers for the same
                                // change — and for a bidding move, the sitewide one is the wrong
                                // place to look.
                                const readInAds = rc.kind !== 'spend_step' && rc.adsSegment != null;
                                const segLabel = readInAds
                                  ? (ADS_SEGMENT_LABEL[rc.adsSegment!] ?? 'All Ads')
                                  : 'store revenue';
                                const endDate =
                                  rc.contaminatedBy && (rc.cleanWindowDays ?? 0) >= 21
                                    ? shiftDay(rc.contaminatedBy.date, -1)
                                    : undefined;
                                return (
                                  <a
                                    href={buildTimeSeriesDeepLink({
                                      websiteId: period.websiteId,
                                      websiteName: period.websiteName,
                                      clientName: period.clientName,
                                      treatmentDate: rc.date,
                                      endDate,
                                      dataSource: readInAds ? 'google_ads' : 'ga4',
                                      googleAdsSegment: readInAds
                                        ? (rc.adsSegment ?? undefined)
                                        : undefined,
                                      lookbackMonths: 12,
                                      forecastEnabled: true,
                                      testName: `Seasonal check · ${rc.date} · ${segLabel}`,
                                    })}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="text-xs font-medium text-[#346ED9] underline"
                                    title={
                                      readInAds
                                        ? `Seasonal check on Google Ads conversion value (${segLabel}) for this date`
                                        : 'Seasonal check on GA4 store revenue for this date'
                                    }
                                  >
                                    Seasonal check ({segLabel})
                                  </a>
                                );
                              })()
                            ) : (
                              <span className={`text-xs ${muted}`}>
                                Only {rc.afterDays}d after — too soon to measure
                              </span>
                            )}
                          </div>
                          <p className={`mt-0.5 text-xs ${muted}`}>{rc.label}</p>
                          {/* What the account did afterwards, which is why this date is on the list
                            at all. */}
                          {rc.confirmation?.verdict === 'moved' && (
                            <p className={`mt-0.5 text-xs ${muted}`}>{rc.confirmation.plain}</p>
                          )}
                          {/* A second change inside the window gets measured as part of the first. */}
                          {rc.contaminatedBy && (rc.cleanWindowDays ?? 99) < 28 && (
                            <p
                              className={`mt-0.5 text-xs ${dark ? 'text-amber-300' : 'text-amber-700'}`}
                            >
                              Only {rc.cleanWindowDays} clean days — {rc.contaminatedBy.date} brings
                              another change, so a check here measures both.
                            </p>
                          )}
                        </div>
                      ))}
                  </div>
                ) : (
                  <p className={`mt-2 text-sm ${muted}`}>
                    No change big enough to measure in this window — no coordinated campaign move
                    and no sustained spend step that differs from last year.
                  </p>
                )}

                {/* Promoted out of a collapsed footnote. It measures Google Ads conversion value
                    rather than store revenue, which is why it was buried -- but it is the only
                    panel here that answers "did our edits help or hurt" without needing a stable
                    store baseline, because it compares two groups of campaigns over the same
                    weeks. Everything that moved the account moved both. On the three accounts
                    read this week it produced the clearest findings on the page. */}
                <div
                  className={`mt-6 border-t pt-4 ${dark ? 'border-slate-700' : 'border-slate-200'}`}
                >
                  <p className={`text-xs font-semibold uppercase tracking-wide text-[#346ED9]`}>
                    Did our edits help or hurt?
                  </p>
                  <p className={`mt-1 text-sm ${muted}`}>
                    {testToolBlurb('compare')} Measured in Ads conversion value, not store revenue —
                    so it answers what our edits did inside Ads, not what moved the store. It needs
                    no forecast and no stable baseline: both groups live through the same weeks.
                  </p>

                  {period.topTreatmentDays.length > 0 ? (
                    <div className="mt-3 space-y-3">
                      {(() => {
                        const primary = period.topTreatmentDays[0]!;
                        const extras = period.topTreatmentDays.slice(1);
                        return (
                          <>
                            <div>
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-sm font-medium">{primary.day}</span>
                                <a
                                  href={buildTimeSeriesDeepLink({
                                    websiteId: period.websiteId,
                                    websiteName: period.websiteName,
                                    clientName: period.clientName,
                                    treatmentDate: primary.day,
                                    dataSource: 'google_ads',
                                  })}
                                  target="_blank"
                                  rel="noreferrer"
                                  className={`text-xs underline ${muted}`}
                                  title={testToolBlurb('seasonal')}
                                >
                                  Seasonal check
                                </a>
                              </div>
                              <CampaignTouchContrastPanel
                                websiteId={period.websiteId}
                                treatmentDate={primary.day}
                                dark={dark}
                                muted={muted}
                                onResult={() => setExploredContrast(true)}
                              />
                            </div>
                            {extras.length > 0 && (
                              <details className="mt-2">
                                <summary className={`cursor-pointer text-xs ${muted}`}>
                                  {extras.length} more busy week{extras.length === 1 ? '' : 's'}{' '}
                                  (optional)
                                </summary>
                                <div className="mt-3 space-y-3">
                                  {extras.map((d) => (
                                    <div key={d.day}>
                                      <div className="flex flex-wrap items-center gap-2">
                                        <span className="text-sm font-medium">{d.day}</span>
                                        <a
                                          href={buildTimeSeriesDeepLink({
                                            websiteId: period.websiteId,
                                            websiteName: period.websiteName,
                                            clientName: period.clientName,
                                            treatmentDate: d.day,
                                            dataSource: 'google_ads',
                                          })}
                                          target="_blank"
                                          rel="noreferrer"
                                          className={`text-xs underline ${muted}`}
                                        >
                                          Seasonal check
                                        </a>
                                      </div>
                                      <CampaignTouchContrastPanel
                                        websiteId={period.websiteId}
                                        treatmentDate={d.day}
                                        dark={dark}
                                        muted={muted}
                                        onResult={() => setExploredContrast(true)}
                                      />
                                    </div>
                                  ))}
                                </div>
                              </details>
                            )}
                          </>
                        );
                      })()}
                    </div>
                  ) : (
                    <p className={`mt-3 text-sm ${muted}`}>No busy edit days in this window.</p>
                  )}
                </div>
              </div>

              {/* ── Step 4: Next steps + AB ── */}
              {period.nextSteps && (
                <div className={cardClass}>
                  <p className={`text-xs font-semibold uppercase tracking-wide text-[#346ED9]`}>
                    4 · What to do next
                  </p>

                  {/* Ordered plan: cheapest evidence first, each step carrying its cost. Shown
                      before the drill-dependent copy below because the order does not depend on
                      what the analyst has clicked. */}
                  {period.testPlan?.steps?.length > 0 && (
                    <div className="mt-2">
                      <p className="text-sm font-semibold">{period.testPlan.headline}</p>
                      {period.testPlan.gateNotes.map((n) => (
                        <p key={n} className={`mt-1 text-xs ${muted}`}>
                          {n}
                        </p>
                      ))}
                      {/* Real findings we hold no lever for. Separated from the numbered steps so
                          they are not mistaken for work an SEM analyst should pick up. */}
                      {period.testPlan.contextNotes?.map((n) => (
                        <p
                          key={n}
                          className={`mt-2 rounded border px-3 py-2 text-xs ${
                            dark
                              ? 'border-gray-700 bg-gray-900/40 text-gray-300'
                              : 'border-gray-200 bg-gray-50 text-gray-700'
                          }`}
                        >
                          {n}
                        </p>
                      ))}
                      {/* Which tool answers which question. The distinction people get wrong is
                          not statistical — it is that one reads the past and the other has to
                          create the comparison first. */}
                      {period.testPlan.orderNote && (
                        <p className={`mt-2 text-xs leading-relaxed ${muted}`}>
                          {period.testPlan.orderNote}
                        </p>
                      )}
                      <ol className="mt-3 space-y-2">
                        {period.testPlan.steps.map((s) => (
                          <li
                            key={`${s.order}-${s.id}`}
                            className={`rounded border px-3 py-2 ${
                              s.state === 'do_now'
                                ? dark
                                  ? 'border-blue-700 bg-blue-950/30'
                                  : 'border-blue-200 bg-blue-50'
                                : dark
                                  ? 'border-gray-700 bg-gray-900/40'
                                  : 'border-gray-200 bg-gray-50'
                            }`}
                          >
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-medium">
                                {s.order}. {s.label}
                              </span>
                              <span
                                className={`rounded px-1.5 py-0.5 text-[10px] font-medium uppercase ${
                                  s.cost === 'money'
                                    ? dark
                                      ? 'bg-amber-900/50 text-amber-200'
                                      : 'bg-amber-100 text-amber-800'
                                    : dark
                                      ? 'bg-gray-700 text-gray-200'
                                      : 'bg-gray-200 text-gray-700'
                                }`}
                              >
                                {s.cost === 'money' ? 'costs revenue' : 'free'}
                              </span>
                              {s.state === 'later' && (
                                <span className={`text-[10px] uppercase ${muted}`}>
                                  after step {s.order - 1}
                                </span>
                              )}
                            </div>
                            <p className={`mt-1 text-xs ${muted}`}>{s.why}</p>
                            {s.costNote && <p className={`mt-1 text-xs ${muted}`}>{s.costNote}</p>}
                            {/* What the result will look like, before it is run. Someone deciding
                                whether a step is worth its cost needs to know what they get back. */}
                            {s.expects && (
                              <p className={`mt-1 text-xs italic ${muted}`}>{s.expects}</p>
                            )}
                            {s.params?.kind === 'time_series' && (
                              <>
                                <p className={`mt-1 text-xs ${muted}`}>{s.params.note}</p>
                                {/* What the store kept of what Ads added, over this exact window.
                                    Shown before the link because it often answers the question
                                    the seasonal check was going to be run to answer. */}
                                {/* What the check will say, before it is run. The plan's own text
                                    says the holdout is unnecessary if step 1 answers the question,
                                    so the answer belongs on the card that makes the claim. */}
                                {period.checkPreview && (
                                  <div
                                    className={`mt-3 rounded-md border px-3 py-3 ${dark ? 'border-slate-700 bg-slate-900/40' : 'border-slate-200 bg-slate-50'}`}
                                  >
                                    <p className="text-xs font-semibold uppercase tracking-wide">
                                      What this check will say
                                    </p>
                                    <p className="mt-1 text-2xl font-semibold">
                                      {formatPct(period.checkPreview.revenueYoyPct)}
                                      <span className={`ml-2 text-sm font-normal ${muted}`}>
                                        store revenue vs the same days last year
                                      </span>
                                    </p>
                                    <p className={`mt-1 text-sm ${muted}`}>
                                      {period.checkPreview.plain}
                                    </p>
                                  </div>
                                )}

                                {/* Whether this date can isolate anything. Above paid-vs-store
                                    because it governs how that panel should be read too: both
                                    describe the same window, and if the store was already moving
                                    neither is about the change. */}
                                {period.baselineStability &&
                                  period.baselineStability.verdict === 'already_moving' && (
                                    <p
                                      className={`mt-3 rounded-md border px-3 py-2 text-sm ${dark ? 'border-amber-800/50 bg-amber-950/30 text-amber-100' : 'border-amber-200 bg-amber-50 text-amber-900'}`}
                                    >
                                      {period.baselineStability.plain}
                                    </p>
                                  )}

                                {period.paidVsStore && (
                                  <div
                                    className={`mt-2 rounded border px-3 py-2 ${
                                      dark
                                        ? 'border-gray-700 bg-gray-900/60'
                                        : 'border-gray-200 bg-white'
                                    }`}
                                  >
                                    <p className="text-xs font-semibold">
                                      Did the store keep what Ads added?
                                    </p>
                                    <p className="mt-1 text-xs leading-relaxed">
                                      {period.paidVsStore.plain}
                                    </p>
                                    <dl className="mt-2 grid gap-x-3 gap-y-0.5 text-xs sm:grid-cols-[auto_1fr]">
                                      <dt className={muted}>Store revenue</dt>
                                      <dd>
                                        {money(period.paidVsStore.storeTy)} vs{' '}
                                        {money(period.paidVsStore.storeLy)} last year ·{' '}
                                        <span className="font-medium">
                                          {signedMoney(period.paidVsStore.storeDelta)}
                                        </span>
                                      </dd>
                                      <dt className={muted}>Ads conversion value</dt>
                                      <dd>
                                        {money(period.paidVsStore.adsCvTy)} vs{' '}
                                        {money(period.paidVsStore.adsCvLy)} last year ·{' '}
                                        <span className="font-medium">
                                          {signedMoney(period.paidVsStore.adsCvDelta)}
                                        </span>
                                      </dd>
                                      <dt className={muted}>Ads spend</dt>
                                      <dd>
                                        {money(period.paidVsStore.adsCostTy)} vs{' '}
                                        {money(period.paidVsStore.adsCostLy)} last year ·{' '}
                                        <span className="font-medium">
                                          {signedMoney(period.paidVsStore.adsCostDelta)}
                                        </span>
                                      </dd>
                                      {period.paidVsStore.keptPct != null && (
                                        <>
                                          <dt className={muted}>Kept by the store</dt>
                                          <dd className="font-medium">
                                            {Math.round(period.paidVsStore.keptPct)}% of the Ads
                                            gain
                                          </dd>
                                        </>
                                      )}
                                    </dl>
                                    {period.paidVsStore.caveats.map((c) => (
                                      <p key={c} className={`mt-1 text-xs ${muted}`}>
                                        {c}
                                      </p>
                                    ))}
                                  </div>
                                )}
                                <a
                                  href={buildTimeSeriesDeepLink({
                                    websiteId: period.websiteId,
                                    websiteName: period.websiteName,
                                    clientName: period.clientName,
                                    treatmentDate: s.params.treatmentDate,
                                    endDate: s.params.endDate ?? undefined,
                                    dataSource: s.params.dataSource,
                                    googleAdsSegment: s.params.googleAdsSegment ?? undefined,
                                    // The cuts and the metric the plan chose, so the check opens
                                    // as the proposal the step just described.
                                    segmentAxes: s.params.segmentAxes,
                                    primaryMetric: s.params.primaryMetric,
                                    supportingMetrics: s.params.supportingMetrics,
                                    targetLiftPct: s.params.targetLiftPct,
                                    lookbackMonths: s.params.lookbackMonths,
                                    forecastEnabled: true,
                                    testName: s.params.testName,
                                  })}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="mt-2 inline-block text-xs font-medium text-[#346ED9] underline"
                                >
                                  Open seasonal check · {s.params.treatmentDate}
                                  {s.params.endDate ? ` → ${s.params.endDate}` : ''} ·{' '}
                                  {s.params.segment === 'sitewide'
                                    ? 'store revenue'
                                    : s.params.segment}
                                </a>
                              </>
                            )}
                            {s.params?.kind === 'split' && (
                              <>
                                <p className={`mt-1 text-xs ${muted}`}>{s.params.note}</p>
                                {/* What a Google geo exclusion can and cannot switch off. Above the
                                    settings, because it changes what the Target Lift below is
                                    sizing for. */}
                                {period.holdoutControllability &&
                                  !period.holdoutControllability.controllable && (
                                    <p
                                      className={`mt-3 rounded-md border px-3 py-2 text-sm ${dark ? 'border-amber-800/50 bg-amber-950/30 text-amber-100' : 'border-amber-200 bg-amber-50 text-amber-900'}`}
                                    >
                                      {period.holdoutControllability.plain}
                                    </p>
                                  )}
                                {/* The settings, spelled out. The link pre-fills them, but a
                                    holdout costs real revenue for months, so they should be
                                    readable and arguable before anyone opens the wizard. */}
                                {s.params.settings?.length > 0 && (
                                  <dl className="mt-2 grid gap-x-3 gap-y-1 text-xs sm:grid-cols-[auto_1fr]">
                                    {s.params.settings.map((row) => (
                                      <Fragment key={row.label}>
                                        <dt className={`font-medium ${muted}`}>{row.label}</dt>
                                        <dd>{row.value}</dd>
                                      </Fragment>
                                    ))}
                                  </dl>
                                )}
                                <a
                                  href={buildSplitDeepLink({
                                    websiteId: period.websiteId,
                                    websiteName: period.websiteName,
                                    clientName: period.clientName,
                                    channelFilter: s.params.channelFilter,
                                    testType: s.params.testType === 'product' ? 'product' : 'geo',
                                    startDate: s.params.startDate,
                                    expectedEffectCeilingPct: s.params.expectedEffectCeilingPct,
                                    targetLiftPct: s.params.targetLiftPct,
                                    testName: s.params.testName,
                                  })}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="mt-2 inline-block text-xs font-medium text-[#346ED9] underline"
                                >
                                  Set up holdout · {s.params.channelFilter} · start{' '}
                                  {s.params.startDate}
                                </a>
                              </>
                            )}
                          </li>
                        ))}
                      </ol>
                    </div>
                  )}

                  {!enrichedNextSteps ? (
                    <>
                      <p className={`mt-2 text-sm ${muted}`}>
                        {period.topTreatmentDays.length === 0
                          ? 'Unlock after you open a soft channel (no busy edit weeks to compare).'
                          : 'Unlock after you finish both steps below.'}
                      </p>
                      <ul className="mt-3 space-y-2">
                        {period.nextSteps.explore
                          .filter((item) => {
                            if (item.id === 'drill') return true;
                            if (item.id === 'contrast') {
                              return period.topTreatmentDays.length > 0;
                            }
                            return false;
                          })
                          .map((item) => {
                            const done =
                              (item.id === 'drill' && exploredDrill) ||
                              (item.id === 'contrast' && contrastDone);
                            return (
                              <li key={item.id} className="flex gap-2 text-sm">
                                <span className={done ? 'text-emerald-500' : muted} aria-hidden>
                                  {done ? '✓' : '○'}
                                </span>
                                <span>
                                  <span className={done ? muted : undefined}>{item.label}</span>
                                  <span className={`block text-xs ${muted}`}>{item.detail}</span>
                                  {item.id === 'drill' &&
                                    period.nextSteps.focusChannel &&
                                    !exploredDrill && (
                                      <button
                                        type="button"
                                        className="mt-1 text-xs font-medium text-[#346ED9] underline"
                                        onClick={() =>
                                          void openChannelDrill(period.nextSteps.focusChannel!)
                                        }
                                      >
                                        Open {period.nextSteps.focusChannel}
                                      </button>
                                    )}
                                </span>
                              </li>
                            );
                          })}
                      </ul>
                    </>
                  ) : (
                    <>
                      {/* The plan's gate notes already say this. Only show the drill-enriched
                          summary when there is no plan to lead with. */}
                      {!period.testPlan?.steps?.length && (
                        <p className="mt-2 text-sm font-medium leading-relaxed">
                          {enrichedNextSteps.summary}
                        </p>
                      )}

                      <div className="mt-4 grid gap-4 sm:grid-cols-2">
                        <div>
                          <p
                            className={`text-xs font-semibold uppercase tracking-wide ${
                              dark ? 'text-emerald-300' : 'text-emerald-700'
                            }`}
                          >
                            Do
                          </p>
                          <ul className="mt-2 list-disc space-y-1.5 pl-4 text-sm">
                            {enrichedNextSteps.do.map((line) => (
                              <li key={line}>{line}</li>
                            ))}
                          </ul>
                        </div>
                        {watchLines.length > 0 && (
                          <div>
                            <p
                              className={`text-xs font-semibold uppercase tracking-wide ${
                                dark ? 'text-amber-300' : 'text-amber-800'
                              }`}
                            >
                              Watch
                            </p>
                            <ul className="mt-2 list-disc space-y-1.5 pl-4 text-sm">
                              {watchLines.map((line) => (
                                <li key={line}>{line}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>

                      {/* Superseded by the plan when it carries a split step — otherwise the
                          same holdout recommendation is stated twice on one screen. */}
                      {!period.testPlan?.steps?.some((s) => s.id === 'split') && (
                        <div
                          className={`mt-4 rounded-md border px-3 py-3 ${
                            enrichedNextSteps.abTest.recommend === 'run'
                              ? dark
                                ? 'border-blue-800/50 bg-blue-950/30'
                                : 'border-blue-200 bg-blue-50'
                              : dark
                                ? 'border-gray-600 bg-gray-900/40'
                                : 'border-gray-200 bg-gray-50'
                          }`}
                        >
                          <p className="text-sm font-semibold">
                            {abRecommendLabel(enrichedNextSteps.abTest.recommend)}
                          </p>
                          <p className={`mt-1 text-sm leading-relaxed ${muted}`}>
                            {enrichedNextSteps.abTest.reason}
                          </p>
                          {enrichedNextSteps.abTest.recommend === 'run' && (
                            <p className={`mt-2 text-xs ${muted}`}>{testToolBlurb('split')}</p>
                          )}
                          {enrichedNextSteps.abTest.params && (
                            // Open when we are actually recommending the test: the parameters are
                            // the hand-off to the A/B tool, so they should not need a click. Still
                            // collapsed when the split is only "optional".
                            <details
                              className="mt-3"
                              open={enrichedNextSteps.abTest.recommend === 'run'}
                            >
                              <summary className={`cursor-pointer text-xs font-medium ${muted}`}>
                                Suggested setup
                              </summary>
                              <div className="mt-2 overflow-x-auto">
                                <table className="w-full text-sm">
                                  <tbody>
                                    {(
                                      [
                                        ['Type', enrichedNextSteps.abTest.params.testType],
                                        ['Source', enrichedNextSteps.abTest.params.dataSource],
                                        [
                                          'Geo',
                                          `${enrichedNextSteps.abTest.params.geographicGranularity} · ${enrichedNextSteps.abTest.params.country}`,
                                        ],
                                        ['Channel', enrichedNextSteps.abTest.params.channelFilter],
                                        ['Metric', enrichedNextSteps.abTest.params.metric],
                                      ] as [string, string][]
                                    ).map(([k, v]) => (
                                      <tr key={k} className="border-b border-gray-700/20">
                                        <td className={`py-1.5 pr-3 text-xs ${muted}`}>{k}</td>
                                        <td className="py-1.5 font-medium">{v}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                                <p className={`mt-2 text-xs ${muted}`}>
                                  {enrichedNextSteps.abTest.params.note}
                                </p>
                                <a
                                  href="/testing/ab-testing"
                                  target="_blank"
                                  rel="noreferrer"
                                  className="mt-2 inline-block text-xs font-medium text-[#346ED9] underline"
                                >
                                  Open A/B Testing →
                                </a>
                              </div>
                            </details>
                          )}
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}

              {/* ── Collapsed detail ── */}
              <details className={cardClass}>
                <summary className="cursor-pointer text-sm font-semibold">
                  More detail (Ads efficiency, edits, alerts, notes)
                </summary>
                <div className="mt-4 space-y-6">
                  {adsFactors.length > 0 && (
                    <div>
                      <h4 className="mb-1 text-sm font-semibold">Ads efficiency (reporting)</h4>
                      <table className="w-full text-sm">
                        <thead>
                          <tr className={`border-b text-left text-xs ${muted}`}>
                            <th className="py-2 pr-3">Lever</th>
                            <th className="py-2 pr-3">Share</th>
                            <th className="py-2">$ vs LY</th>
                          </tr>
                        </thead>
                        <tbody>
                          {adsFactors.map((f) => (
                            <tr key={f.factor} className="border-b border-gray-700/30">
                              <td className="py-2 pr-3">{f.factor}</td>
                              <td className="py-2 pr-3">{formatAdsWaterfallShare(f)}</td>
                              <td className="py-2">{formatUsd(f.dollarsVsLy)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  <div>
                    <h4 className="mb-1 text-sm font-semibold">Edit weeks & film</h4>
                    {period.changeWeeks.length > 0 ? (
                      <table className="w-full text-sm">
                        <thead>
                          <tr className={`border-b text-left text-xs ${muted}`}>
                            <th className="py-2 pr-3">Week</th>
                            <th className="py-2 pr-3">Edits</th>
                            <th className="py-2 pr-3">Budget</th>
                            <th className="py-2 pr-3">Status</th>
                            <th className="py-2">tROAS</th>
                          </tr>
                        </thead>
                        <tbody>
                          {period.changeWeeks.slice(0, 8).map((w) => (
                            <tr key={w.week} className="border-b border-gray-700/30">
                              <td className="py-2 pr-3">{w.week}</td>
                              <td className="py-2 pr-3">{w.signalCount}</td>
                              <td className="py-2 pr-3">{w.budget}</td>
                              <td className="py-2 pr-3">{w.status}</td>
                              <td className="py-2">{w.troas}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    ) : (
                      <p className={`text-sm ${muted}`}>No major edits.</p>
                    )}
                    {period.film.length > 0 && (
                      <details className="mt-3">
                        <summary className={`cursor-pointer text-xs ${muted}`}>
                          Individual edit lines
                        </summary>
                        <ul className={`mt-2 max-h-48 space-y-1 overflow-y-auto text-xs ${muted}`}>
                          {period.film.slice(0, 40).map((row, i) => (
                            <li key={`${row.changeDateTime}-${i}`}>{filmCauseLine(row)}</li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </div>

                  <div>
                    <h4 className="mb-1 text-sm font-semibold">Performance alerts</h4>
                    {/* The pattern is the finding, not the individual fires: when nearly every
                        reply is "monitoring", the alerts are not changing what anyone does. */}
                    {(period.alertEngagements?.length ?? 0) > 0 &&
                      (() => {
                        const all = period.alertEngagements;
                        const replied = all.filter((e) => e.replyClass !== 'no_reply').length;
                        const monitoring = all.filter((e) => e.replyClass === 'monitoring').length;
                        const acted = all.filter((e) => e.replyClass === 'acted').length;
                        return (
                          <p className={`mb-2 text-sm ${muted}`}>
                            {all.length} alerts · {replied} answered · {monitoring} said monitoring
                            {acted > 0 ? ` · ${acted} led to a change` : ' · none led to a change'}.
                          </p>
                        );
                      })()}
                    {(period.alertEngagements?.length ?? 0) > 0 ? (
                      <ul className="mb-3 max-h-64 space-y-2 overflow-y-auto text-sm">
                        {period.alertEngagements.slice(0, 12).map((e) => (
                          <li
                            key={`${e.muteId}-${e.slackMessageTs}`}
                            className="border-b border-gray-700/20 pb-2 last:border-0"
                          >
                            <div className="font-medium">
                              {e.firedAt.slice(0, 10)} · {e.alertLabel}
                              <span className={`font-normal ${muted}`}>
                                {' '}
                                · {slackChannelLabel(e.slackChannelKind)}
                              </span>
                            </div>
                            <div className={`text-xs ${muted}`}>
                              {replyClassLabel(e.replyClass)}
                              {e.changeCount > 0
                                ? ` · ${e.changeCount} material edit(s) in 7d`
                                : ' · no material edits in 7d'}
                            </div>
                            {e.replySnippets[0] && (
                              <div className={`mt-1 text-xs italic ${muted}`}>
                                “{e.replySnippets[0]}”
                              </div>
                            )}
                          </li>
                        ))}
                      </ul>
                    ) : period.alertRuns?.length > 0 ? (
                      <ul className={`space-y-1 text-sm ${muted}`}>
                        {period.alertRuns.slice(0, 8).map((run) => (
                          <li key={run.logId}>
                            {run.startedAt.slice(0, 10)} · {run.alertLabel}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className={`text-sm ${muted}`}>
                        No alerts matched this site in the period.
                      </p>
                    )}
                  </div>

                  {(period.dataCoverage.flags.length > 0 ||
                    period.dataCoverage.caveats.length > 0) && (
                    <div>
                      <h4 className="mb-1 text-sm font-semibold">Data notes</h4>
                      <ul className={`list-disc space-y-1 pl-5 text-xs ${muted}`}>
                        {period.dataCoverage.caveats.map((c) => (
                          <li key={c}>{c}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              </details>
            </div>
          )}
        </main>
      </div>
    </div>
  );
};

export default RevenueSynthesisPage;
