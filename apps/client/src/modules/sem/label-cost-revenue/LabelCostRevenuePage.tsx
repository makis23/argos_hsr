// apps/client/src/modules/sem/label-cost-revenue/LabelCostRevenuePage.tsx
import React, { useState } from 'react';
import { Download, Play } from 'lucide-react';
import type {
  LabelCostRevenueClientScope,
  LabelCostRevenueRequest,
  LabelCostRevenueResponse,
  LabelCostRevenueRow,
  LabelCostRevenueUncategorizedCampaign,
} from '@argos/types';
import { Alert, Button, DataTable, Dropdown, FormField, Page, PageHeader, PageToolbar, Section } from '@/components/ui';
import type { DataTableColumn, DropdownOption } from '@/components/ui';
import DateRangeSelector from '@/modules/shared/DateRangeSelector';
import env from '@/config/env';
import { exportLabelCostRevenueCsv } from './lib/exportCsv';

type Row = LabelCostRevenueRow & { key: string };
type CampaignRow = LabelCostRevenueUncategorizedCampaign & { key: string };

const CLIENT_SCOPES: DropdownOption[] = [
  { value: 'ALL_ACTIVE', label: 'All Active Clients' },
  { value: 'ALL', label: 'All Clients' },
];

const toDateString = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

/** The last full calendar month, in local time. */
const lastMonth = () => {
  const now = new Date();
  return {
    startDate: toDateString(new Date(now.getFullYear(), now.getMonth() - 1, 1)),
    endDate: toDateString(new Date(now.getFullYear(), now.getMonth(), 0)),
  };
};

const formatCurrency = (value: number) => value.toLocaleString(undefined, { style: 'currency', currency: 'USD' });

const formatTarget = (value: number | null) =>
  value === null ? 'Not Set' : value.toLocaleString(undefined, { style: 'percent', maximumFractionDigits: 2 });

const PLATFORM_LABELS: Record<Row['platform'], string> = { google: 'Google', microsoft: 'Microsoft' };

const COLUMNS: DataTableColumn<Row>[] = [
  { header: 'Client', accessor: 'clientName', sortable: true },
  { header: 'Website', accessor: 'websiteName', sortable: true },
  { header: 'Channel Account Name', accessor: 'accountName', sortable: true },
  { header: 'Channel', accessor: (row) => PLATFORM_LABELS[row.platform], sortValue: (row) => row.platform, sortable: true },
  { header: 'Label', accessor: 'label', sortable: true },
  { header: 'Cost', accessor: (row) => formatCurrency(row.cost), sortValue: (row) => row.cost, sortable: true, align: 'right' },
  { header: 'Revenue', accessor: (row) => formatCurrency(row.revenue), sortValue: (row) => row.revenue, sortable: true, align: 'right' },
  { header: 'COS Target', accessor: (row) => formatTarget(row.cosTarget), sortValue: (row) => row.cosTarget, sortable: true, align: 'right' },
];

const CAMPAIGN_COLUMNS: DataTableColumn<CampaignRow>[] = [
  { header: 'Client', accessor: 'clientName', sortable: true },
  { header: 'Website', accessor: 'websiteName', sortable: true },
  { header: 'Channel Account Name', accessor: 'accountName', sortable: true },
  { header: 'Channel', accessor: (row) => PLATFORM_LABELS[row.platform], sortValue: (row) => row.platform, sortable: true },
  { header: 'Campaign', accessor: 'campaignName', sortable: true },
  { header: 'Cost', accessor: (row) => formatCurrency(row.cost), sortValue: (row) => row.cost, sortable: true, align: 'right' },
  { header: 'Revenue', accessor: (row) => formatCurrency(row.revenue), sortValue: (row) => row.revenue, sortable: true, align: 'right' },
];

/** Google and Microsoft Ads cost and revenue for every client × reporting label. */
const LabelCostRevenuePage: React.FC = () => {
  const [clientScope, setClientScope] = useState<LabelCostRevenueClientScope>('ALL_ACTIVE');
  const [dates, setDates] = useState(lastMonth);
  // Kept with the result, so an export describes the run on screen even after the filters change.
  const [result, setResult] = useState<{ data: LabelCostRevenueResponse; request: LabelCostRevenueRequest } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    setLoading(true);
    setError(null);
    const request: LabelCostRevenueRequest = { clientScope, ...dates };
    try {
      const response = await fetch(`${env.API_URL}/api/sem/label-cost-revenue/data`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(request),
      });
      const body = await response.json();
      if (!response.ok || !body.success) throw new Error(body.error || 'Failed to load the report');
      setResult({ data: body.data, request });
    } catch (err) {
      setResult(null);
      setError(err instanceof Error ? err.message : 'Failed to load the report');
    } finally {
      setLoading(false);
    }
  };

  const data = result?.data;
  const rows: Row[] = (data?.rows ?? []).map((row) => ({
    ...row,
    key: `${row.platform}:${row.accountId}:${row.websiteId}:${row.label}`,
  }));
  const campaignRows: CampaignRow[] = (data?.uncategorizedCampaigns ?? []).map((row) => ({
    ...row,
    key: `${row.platform}:${row.accountId}:${row.websiteId}:${row.campaignId}`,
  }));

  return (
    <Page>
      <PageHeader title="Label Cost & Revenue" description="Google and Microsoft Ads cost and revenue by client, website, ad account and reporting label, with each label's COS target. For one client, use SEM Summary.">
        <div className="grid w-full grid-cols-1 gap-md-2 md:grid-cols-2">
          <FormField label="Clients">
            {(field) => (
              <Dropdown
                id={field.id}
                options={CLIENT_SCOPES}
                value={clientScope}
                onChange={(value) => setClientScope(value as LabelCostRevenueClientScope)}
              />
            )}
          </FormField>
          <DateRangeSelector value={dates} onChange={setDates} />
        </div>
        <PageToolbar>
          <Button leftIcon={<Play className="w-4 h-4" />} onClick={run} isLoading={loading}>
            Run Report
          </Button>
          {result && !loading && (
            <Button
              variant="secondary"
              leftIcon={<Download className="w-4 h-4" strokeWidth={1.3} />}
              onClick={() => exportLabelCostRevenueCsv(result.data, result.request)}
            >
              Export CSV
            </Button>
          )}
        </PageToolbar>
      </PageHeader>

      {error && <Alert variant="error">{error}</Alert>}
      {data && data.failedClients.length > 0 && (
        <Alert variant="warning" title="Some clients are missing">
          Google Ads data could not be loaded for: {data.failedClients.join(', ')}.
        </Alert>
      )}
      {data && data.multiLabelCampaigns.length > 0 && (
        <Alert variant="warning" title="Campaigns with more than one reporting label">
          These Google campaigns are counted under each of their labels:
          <ul className="mt-xs list-disc pl-md-2">
            {data.multiLabelCampaigns.map((campaign) => (
              <li key={`${campaign.clientName}:${campaign.campaignName}`}>
                {campaign.clientName}: {campaign.campaignName} ({campaign.labels.join(', ')})
              </li>
            ))}
          </ul>
        </Alert>
      )}

      <Section title="Cost and revenue by label" padded={false}>
        <DataTable
          keyField="key"
          data={rows}
          columns={COLUMNS}
          loading={loading}
          pageSize={50}
          itemLabel="labels"
          emptyMessage={result ? 'No cost or revenue in this period' : 'Pick a date range, then run the report'}
        />
      </Section>

      <Section
        title="Uncategorized campaigns"
        description="Campaigns without a reporting_ label: the breakout of every Uncategorized row above"
        padded={false}
      >
        <DataTable
          keyField="key"
          data={campaignRows}
          columns={CAMPAIGN_COLUMNS}
          loading={loading}
          pageSize={50}
          itemLabel="campaigns"
          emptyMessage={result ? 'Every campaign with cost or revenue has a reporting label' : 'Pick a date range, then run the report'}
        />
      </Section>
    </Page>
  );
};

export default LabelCostRevenuePage;
