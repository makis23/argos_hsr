// apps/client/src/modules/dev-tools/ui/pages/FilterPanelPage.tsx
import React, { useState } from 'react';
import type { FilterScope } from '@argos/types';
import FilterPanel from '@/modules/shared/FilterPanel';
import ClientSelector from '@/modules/shared/ClientSelector';
import WebsiteSelector from '@/modules/shared/WebsiteSelector';
import DateRangeSelector from '@/modules/shared/DateRangeSelector';
import ComparisonSelector from '@/modules/shared/ComparisonSelector';
import ComponentPageHeader from '../ComponentPageHeader';
import ShowcaseSection from '../components/ShowcaseSection';
import PreviewSurface from '../PreviewSurface';
import VariantExample from '../VariantExample';
import CodeBlock from '../CodeBlock';
import ComparisonTable from '../ComparisonTable';
import InlineCode from '../InlineCode';

// Module-level so the scope object is the same on every render (the selectors key on it anyway).
const GA4_SCOPE: FilterScope = { requires: 'ga4' };
const ALL_STATUSES: FilterScope = { status: 'all' };

const PREVIEW_CODE = `import FilterPanel from '@/modules/shared/FilterPanel';

// client, website, date range and comparison, on the app-wide selection
<FilterPanel />`;

const FULL_CODE = `<FilterPanel />
// hide what the module doesn't use: showClient, showWebsite, showDateRange, showComparison
// (all default true); showAllClientsOption, disableAllOption and disableWebsite as before`;

const CLIENT_WEBSITE_CODE = `import ClientSelector from '@/modules/shared/ClientSelector';
import WebsiteSelector from '@/modules/shared/WebsiteSelector';

<div className="grid grid-cols-1 gap-md-2 md:grid-cols-2">
  <ClientSelector value={clientId} onChange={(id) => { setClientId(id); setWebsiteId(''); }} />
  <WebsiteSelector clientId={clientId} value={websiteId} onChange={setWebsiteId} disableAllOption />
</div>`;

const SCOPED_CODE = `// only clients/websites with GA4 connected (A/B testing);
// FilterPanel takes the same scope prop and passes it to both
<ClientSelector scope={{ requires: 'ga4' }} value={clientId} onChange={(id) => { setClientId(id); setWebsiteId(''); }} />
<WebsiteSelector scope={{ requires: 'ga4' }} clientId={clientId} value={websiteId} onChange={setWebsiteId} />`;

const TIME_CODE = `// every client, active or not, keyed by clients.record_id (match_id);
// onSelectOption hands over the whole client, so the name needs no second fetch
<ClientSelector
  scope={{ status: 'all' }}
  valueKey="match_id"
  value={recordId}
  onChange={setRecordId}
  onSelectOption={(client) => setClientName(client?.name ?? '')}
/>
// editing a saved record? add selectedLabel={entry.clientName} so a client that has
// left the list still shows; filter={(c) => ...} narrows further on the client side`;

const CONTROLLED_CODE = `// uncontrolled (<FilterPanel />) reads and writes the app-wide selection,
// BaseFiltersContext, saved in localStorage. Controlled: the module keeps its own
// value — pass each value AND its handler.
<FilterPanel
  clientId={clientId}
  onClientChange={(id) => { setClientId(id); setWebsiteId(''); }}
  websiteId={websiteId}
  onWebsiteChange={setWebsiteId}
  startDate={dates.startDate}
  endDate={dates.endDate}
  onDateRangeChange={setDates}
  comparison={comparison}
  onComparisonChange={setComparison}
/>`;

const STANDALONE_CODE = `// the date and comparison selectors on their own ('YYYY-MM-DD' strings)
<DateRangeSelector value={dates} onChange={setDates} />
<ComparisonSelector value={comparison} onChange={setComparison} />`;

const yesterdayRange = () => {
  const end = new Date();
  end.setDate(end.getDate() - 1);
  const start = new Date(end);
  start.setDate(end.getDate() - 29);
  const fmt = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return { startDate: fmt(start), endDate: fmt(end) };
};

/** Client + website, controlled, as a module that keeps its own selection would wire them. */
const ClientWebsiteExample: React.FC = () => {
  const [clientId, setClientId] = useState('');
  const [websiteId, setWebsiteId] = useState('');
  return (
    <div className="grid w-full grid-cols-1 gap-md-2 md:grid-cols-2">
      <ClientSelector
        value={clientId}
        onChange={(id) => {
          setClientId(id);
          setWebsiteId('');
        }}
      />
      <WebsiteSelector clientId={clientId} value={websiteId} onChange={setWebsiteId} disableAllOption />
    </div>
  );
};

const ScopedExample: React.FC = () => {
  const [clientId, setClientId] = useState('');
  const [websiteId, setWebsiteId] = useState('');
  return (
    <div className="grid w-full grid-cols-1 gap-md-2 md:grid-cols-2">
      <ClientSelector
        scope={GA4_SCOPE}
        value={clientId}
        onChange={(id) => {
          setClientId(id);
          setWebsiteId('');
        }}
      />
      <WebsiteSelector scope={GA4_SCOPE} clientId={clientId} value={websiteId} onChange={setWebsiteId} />
    </div>
  );
};

const TimeStyleExample: React.FC = () => {
  const [recordId, setRecordId] = useState('');
  const [clientName, setClientName] = useState('');
  return (
    <div className="flex w-full max-w-[320px] flex-col gap-sm">
      <ClientSelector
        scope={ALL_STATUSES}
        valueKey="match_id"
        value={recordId}
        onChange={setRecordId}
        onSelectOption={(client) => setClientName(client?.name ?? '')}
      />
      <p className="text-body-xs text-text-caption">
        Value: {recordId ? <InlineCode>{recordId}</InlineCode> : 'none'}
        {clientName && <> · name from onSelectOption: {clientName}</>}
      </p>
    </div>
  );
};

const ControlledExample: React.FC = () => {
  const [clientId, setClientId] = useState('');
  const [websiteId, setWebsiteId] = useState('');
  const [dates, setDates] = useState(yesterdayRange);
  const [comparison, setComparison] = useState('year');
  return (
    <div className="flex w-full flex-col gap-sm">
      <FilterPanel
        clientId={clientId}
        onClientChange={(id) => {
          setClientId(id);
          setWebsiteId('');
        }}
        websiteId={websiteId}
        onWebsiteChange={setWebsiteId}
        startDate={dates.startDate}
        endDate={dates.endDate}
        onDateRangeChange={setDates}
        comparison={comparison}
        onComparisonChange={setComparison}
      />
      <p className="text-body-xs text-text-caption">
        This panel&apos;s own state: client {clientId || 'none'}, website {websiteId || 'none'},{' '}
        {dates.startDate} to {dates.endDate}, comparison {comparison}. The app-wide selection is untouched.
      </p>
    </div>
  );
};

const StandaloneExample: React.FC = () => {
  const [dates, setDates] = useState(yesterdayRange);
  const [comparison, setComparison] = useState('year');
  return (
    <div className="grid w-full grid-cols-1 gap-md-2 md:grid-cols-2">
      <DateRangeSelector value={dates} onChange={setDates} />
      <ComparisonSelector value={comparison} onChange={setComparison} />
    </div>
  );
};

const FilterPanelPage: React.FC = () => (
  <div className="w-full space-y-xl">
    <ComponentPageHeader
      name="Filter Panel"
      description="FilterPanel and the client, website, date range and comparison selectors every module uses to choose what it reports on."
    />

    <ShowcaseSection
      title="Live preview"
      tone="plain"
      guidance="These are the real selectors against the real API. Not signed in, they show their error or empty state. This preview uses the app-wide selection, so picking here changes the client and website every module opens with."
    >
      <div className="space-y-sm">
        <PreviewSurface fill>
          <FilterPanel />
        </PreviewSurface>
        <CodeBlock code={PREVIEW_CODE} />
      </div>
    </ShowcaseSection>

    <ShowcaseSection title="Variants" tone="plain">
      <div className="space-y-xxxl">
        <VariantExample name="Full panel" code={FULL_CODE} fill>
          <FilterPanel />
        </VariantExample>

        <VariantExample name="Client and website only" code={CLIENT_WEBSITE_CODE} fill>
          <ClientWebsiteExample />
        </VariantExample>

        <VariantExample name="Scoped: only clients and websites with GA4 (A/B testing)" code={SCOPED_CODE} fill>
          <ScopedExample />
        </VariantExample>

        <VariantExample name="Time tracking style: every status, keyed by match_id" code={TIME_CODE} fill>
          <TimeStyleExample />
        </VariantExample>

        <VariantExample name="Controlled: the module keeps its own value" code={CONTROLLED_CODE} fill>
          <ControlledExample />
        </VariantExample>

        <VariantExample name="Date range and comparison on their own" code={STANDALONE_CODE} fill>
          <StandaloneExample />
        </VariantExample>
      </div>
    </ShowcaseSection>

    <ShowcaseSection title="Code snippet">
      <CodeBlock code={PREVIEW_CODE} />
    </ShowcaseSection>

    <ShowcaseSection title="When to use it" tone="muted">
      <div className="space-y-md-2 text-body-sm leading-relaxed text-text-subtitle">
        <p>
          <span className="font-medium text-text-primary">
            Any screen that picks a client or website uses these, never a hand-built list.
          </span>{' '}
          They load from one endpoint, so every module offers the same clients in the same order, with
          the same search, loading and error states. A hand-built list drifts: it misses new clients,
          shows archived ones, and looks different from the next screen.
        </p>
        <p>
          <span className="font-medium text-text-primary">Narrow with scope, not with your own fetch.</span>{' '}
          <InlineCode>scope</InlineCode> filters on the server: <InlineCode>status</InlineCode>{' '}
          (<InlineCode>active</InlineCode> by default, or <InlineCode>all</InlineCode>),{' '}
          <InlineCode>entityTypes</InlineCode>, <InlineCode>requires: &apos;ga4&apos;</InlineCode> and{' '}
          <InlineCode>websites: &apos;any&apos;</InlineCode>. For a rule only your module knows (only clients
          with time entries), add <InlineCode>filter</InlineCode> on top.
        </p>
        <p>
          <span className="font-medium text-text-primary">Uncontrolled or controlled.</span>{' '}
          Without <InlineCode>value</InlineCode> and <InlineCode>onChange</InlineCode>, a selector reads and
          writes BaseFiltersContext: the app-wide selection, saved in localStorage, so the client someone
          picked in SEM Summary is already picked in Metrics &amp; Vitals. Pass both when the choice belongs to
          one screen only (a form, a record being edited), and the module keeps its own value.
        </p>
        <p>
          <span className="font-medium text-text-primary">Never blank a saved value.</span>{' '}
          When a record points at a client or website that is no longer in the list, pass its name as{' '}
          <InlineCode>selectedLabel</InlineCode> so the field still shows it. Need the name or record id of
          what was picked? <InlineCode>onSelectOption</InlineCode> gives you the whole option, so there is no
          second fetch.
        </p>
        <ComparisonTable
          leftHeader="ClientSelector / WebsiteSelector"
          rightHeader="A plain Dropdown"
          rows={[
            { left: 'Clients and websites', right: 'A short, fixed list the module owns (channels, metrics)' },
            { left: 'Loads the list itself, with loading and error states', right: 'You pass the options' },
            { left: 'Type to filter, for lists of hundreds', right: 'No filter box; a handful of options' },
            { left: 'Can share the app-wide selection', right: 'Always local state' },
          ]}
        />
      </div>
    </ShowcaseSection>

    <ShowcaseSection title="Accessibility" tone="muted">
      <ul className="list-disc space-y-md pl-md-2 text-body-sm leading-relaxed text-text-subtitle">
        <li>
          Each selector is labelled (&quot;Client&quot;, &quot;Website&quot;, &quot;Date Range&quot;,
          &quot;Comparison&quot;) through FormField. With <InlineCode>label={'{null}'}</InlineCode> the label is
          hidden but the field keeps that name for screen readers.
        </li>
        <li>
          The client and website panels open with focus in the search box: type to filter, arrow keys to move,
          Enter to pick, Escape to close and return to the field.
        </li>
        <li>
          A failed load is shown under the field as text and announced, not only as a red ring.
        </li>
        <li>
          While loading, the field is disabled and shows a spinner, so it can&apos;t be opened onto an empty
          list.
        </li>
      </ul>
    </ShowcaseSection>
  </div>
);

export default FilterPanelPage;
