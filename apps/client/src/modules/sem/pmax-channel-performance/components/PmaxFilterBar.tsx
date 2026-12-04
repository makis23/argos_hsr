// apps/client/src/modules/sem/pmax-channel-performance/components/PmaxFilterBar.tsx
import React from 'react';
import { usePmaxChannel } from '../contexts/PmaxChannelContext';
import MultiSelectDropdown from './MultiSelectDropdown';
import { PmaxProductDataFilter, PmaxVideoFilter, PmaxViewMode } from '@argos/types';

const PRODUCT_DATA_OPTIONS: { id: PmaxProductDataFilter; name: string }[] = [
  { id: 'all', name: 'All ads' },
  { id: 'product_data', name: 'Using product data' },
  { id: 'no_product_data', name: 'Not using product data' },
];

const VIDEO_DATA_OPTIONS: { id: PmaxVideoFilter; name: string }[] = [
  { id: 'all', name: 'All ads' },
  { id: 'video', name: 'Using video assets' },
  { id: 'no_video', name: 'Not using video assets' },
];

const VIEW_MODES: { id: PmaxViewMode; name: string }[] = [
  { id: 'product_data', name: 'By Product Data' },
  { id: 'video', name: 'By Video Usage' },
  { id: 'asset_group', name: 'By Asset Group' },
];

const VIEW_MODE_CAPTIONS: Record<PmaxViewMode, string> = {
  product_data: 'Product data split — asset group detail is unavailable in this view (Google Ads API limitation).',
  video: 'Video usage split — asset group detail is unavailable in this view (Google Ads API limitation).',
  asset_group: 'Asset group detail — this view loses the product-data and video-usage splits (Google Ads API limitation).',
};

const ASSET_GROUP_DISABLED_TEXT: Record<Exclude<PmaxViewMode, 'asset_group'>, string> = {
  product_data: 'Unavailable in Product Data view',
  video: 'Unavailable in Video Usage view',
};

const PmaxFilterBar: React.FC<{ onRun: () => void }> = ({ onRun }) => {
  const { state, dispatch } = usePmaxChannel();
  const { filters, filterOptions, isLoading } = state;

  const assetGroupOptions = (filterOptions?.assetGroups ?? [])
    .filter(ag => filters.campaignIds.length === 0 || filters.campaignIds.includes(ag.campaignId))
    .map(ag => ({ id: ag.id, name: ag.name }));

  const isAssetGroupMode = filters.viewMode === 'asset_group';
  const isProductDataMode = filters.viewMode === 'product_data';
  const isVideoMode = filters.viewMode === 'video';

  return (
    <div className="mt-md-2 font-inter">
      <div className="mb-3 flex items-center gap-2" role="group" aria-label="View mode">
        {VIEW_MODES.map(mode => (
          <button
            key={mode.id}
            type="button"
            onClick={() => dispatch({ type: 'SET_FILTERS', payload: { viewMode: mode.id } })}
            className={`rounded-md px-3 py-1.5 text-body-sm border ${filters.viewMode === mode.id
              ? 'bg-[#346ED9] text-white border-[#346ED9]'
              : 'border-border dark:border-border-dark text-text-primary dark:text-text-primary-dark'}`}
          >
            {mode.name}
          </button>
        ))}
        <span className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark">
          {VIEW_MODE_CAPTIONS[filters.viewMode]}
        </span>
      </div>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7">
        <MultiSelectDropdown
          label="Campaigns"
          options={filterOptions?.campaigns ?? []}
          selected={filters.campaignIds}
          onChange={ids => dispatch({ type: 'SET_FILTERS', payload: { campaignIds: ids } })}
        />
        <MultiSelectDropdown
          label="Asset Groups"
          options={assetGroupOptions}
          selected={filters.assetGroupIds}
          onChange={ids => dispatch({ type: 'SET_FILTERS', payload: { assetGroupIds: ids } })}
          disabled={!isAssetGroupMode}
          disabledText={isAssetGroupMode ? undefined : ASSET_GROUP_DISABLED_TEXT[filters.viewMode as Exclude<PmaxViewMode, 'asset_group'>]}
        />
        <MultiSelectDropdown
          label="Network Types"
          options={(filterOptions?.networkTypes ?? []).map(n => ({ id: n, name: n }))}
          selected={filters.networkTypes}
          onChange={ids => dispatch({ type: 'SET_FILTERS', payload: { networkTypes: ids } })}
        />
        <div>
          <label className="block text-body-sm text-text-subtitle dark:text-text-subtitle-dark mb-1">Product Data</label>
          <select
            value={filters.productData}
            disabled={!isProductDataMode}
            title={isProductDataMode ? undefined : 'Only available in Product Data view'}
            onChange={e => dispatch({ type: 'SET_FILTERS', payload: { productData: e.target.value as PmaxProductDataFilter } })}
            className="w-full rounded-md border border-border dark:border-border-dark bg-ui-background dark:bg-ui-background-dark px-3 py-2 text-body-sm text-text-primary dark:text-text-primary-dark disabled:opacity-50"
          >
            {PRODUCT_DATA_OPTIONS.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        </div>
        <div>
          <label className="block text-body-sm text-text-subtitle dark:text-text-subtitle-dark mb-1">Video Usage</label>
          <select
            value={filters.videoData}
            disabled={!isVideoMode}
            title={isVideoMode ? undefined : 'Only available in Video Usage view'}
            onChange={e => dispatch({ type: 'SET_FILTERS', payload: { videoData: e.target.value as PmaxVideoFilter } })}
            className="w-full rounded-md border border-border dark:border-border-dark bg-ui-background dark:bg-ui-background-dark px-3 py-2 text-body-sm text-text-primary dark:text-text-primary-dark disabled:opacity-50"
          >
            {VIDEO_DATA_OPTIONS.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        </div>
        <MultiSelectDropdown
          label="Conversion Actions"
          options={(filterOptions?.conversionActions ?? []).map(a => ({ id: a, name: a }))}
          selected={filters.conversionActions}
          onChange={ids => dispatch({ type: 'SET_FILTERS', payload: { conversionActions: ids } })}
          emptyText="All (no recount)"
        />
        <MultiSelectDropdown
          label="Reporting Labels"
          options={(filterOptions?.reportingLabels ?? []).map(l => ({ id: l, name: l }))}
          selected={filters.reportingLabels}
          onChange={ids => dispatch({ type: 'SET_FILTERS', payload: { reportingLabels: ids } })}
          emptyText="All"
        />
      </div>
      <div className="mt-3 flex items-center gap-3">
        <button
          type="button"
          onClick={onRun}
          disabled={isLoading}
          className="rounded-md bg-[#346ED9] px-4 py-2 text-body-sm font-medium text-white disabled:opacity-50"
        >
          {isLoading ? 'Loading…' : 'Run Report'}
        </button>
        {filters.conversionActions.length > 0 && (
          <span className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark">
            Conversions &amp; Conv. Value recounted for {filters.conversionActions.length} selected action(s); cost/clicks/impressions unchanged.
          </span>
        )}
      </div>
    </div>
  );
};

export default PmaxFilterBar;
