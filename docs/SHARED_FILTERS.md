# Using the Shared Filters

Every screen that picks a client, a website, a date range or a comparison period uses the shared filters, so all of Argos shows the same clients and websites and remembers the same selection. They are built on the UI kit; the live catalogue with examples is **Dev Tools → UI → Filter Panel**.

- Components: `apps/client/src/modules/shared/` — `FilterPanel`, `ClientSelector`, `WebsiteSelector`, `ClientWebsiteSelector`, `DateRangeSelector`, `ComparisonSelector`
- State: `apps/client/src/contexts/BaseFiltersContext.tsx` (`useBaseFilters`)
- Server: `apps/server/src/modules/shared/filters` (`GET /api/shared/filters/clients`, `GET /api/shared/filters/clients?withWebsites=true`, `GET /api/shared/filters/clients/:clientId/websites`)

## In a new feature

The app-wide `BaseFiltersProvider` is mounted once in `App.tsx`, around every route. **Don't add another one** in your feature: it would give your screen a separate selection that doesn't follow the rest of the app.

```tsx
// YourFeature.tsx
import FilterPanel from '@/modules/shared/FilterPanel';
import { useBaseFilters } from '@/contexts/BaseFiltersContext';

const YourFeature: React.FC = () => {
  const { state } = useBaseFilters();
  const { clientId, websiteId, startDate, endDate, comparison } = state;

  useEffect(() => {
    if (clientId && websiteId) {
      // fetch your data with the filter values
    }
  }, [clientId, websiteId, startDate, endDate, comparison]);

  return (
    <Page>
      <PageHeader title="Your feature">
        <FilterPanel bare />
      </PageHeader>
      {/* your content */}
    </Page>
  );
};
```

Hide what you don't need: `<FilterPanel showComparison={false} showDateRange={false} />`, or use the individual components (`<ClientSelector />`, `<WebsiteSelector />`, `<DateRangeSelector />`, `<ComparisonSelector />`). Hidden filters still keep their values in the context.

## Behavior
- Changing the client resets the website.
- With one website it's selected automatically; with several, "All Websites" is (unless `disableAllOption`).
- The selection is saved in localStorage and restored on the next visit.
- Fetch data only once a client and a website are selected.

## Controlled vs. shared selection
- **Uncontrolled** (no `value` / `onChange`): reads and writes the app-wide selection. Use it for report and analysis screens.
- **Controlled** (`value` + `onChange`): the module owns the value. Use it when the choice belongs to a form or a record (a time entry, an A/B test draft). `onSelectOption` gives you the full option (name, `match_id`…) when you store more than the id.

## Narrowing the list (instead of fetching your own)
Never build a client or website list from your own endpoint. Narrow the shared one:

| Prop | Use |
|---|---|
| `scope={{ requires: 'ga4' }}` | Only websites with GA4, and clients that have one (A/B testing, revenue synthesis) |
| `scope={{ status: 'all' }}` | Inactive clients too (time tracking, forecasts) |
| `scope={{ entityTypes: ['external'] }}` | Only some entity types (`external`, `internal`, `lab`) |
| `scope={{ websites: 'any' }}` | Every website of the client, not only those with active Ads or SEO |
| `valueKey="match_id"` | The value is `clients.record_id` instead of `clients.id` |
| `filter={(client) => …}` | A module-specific rule applied after loading |
| `pinned={[…]}` | Values shown first under "Recent" |
| `assigned={[…]}` | Values shown above everything under "My clients" (not repeated under Recent) |
| `selectedLabel="…"` | Name to show when the current value isn't in the list (an old record), so it's never blanked |

Defaults (no `scope`): Active clients of every entity type; websites with active Ads (open Google Ads account) or active SEO. If none of these options fits, extend the shared endpoint additively rather than writing a new one.

## Picking a client and a website in one control
`ClientWebsiteSelector` is one combobox whose rows are client/website **pairs**, for screens that are scoped by both at once. It avoids the two-step of choosing a client, waiting, then choosing a website — and it can't offer a pair that doesn't exist.

```tsx
<ClientWebsiteSelector value={value} counts={counts} onChange={(next) =>
  next.all ? selectAll() : selectPair(next.pair)} />
```

- `value` is `ALL_CLIENTS` or `"{clientId}:{websiteId}"`; `onChange` reports `{ all: true }` or `{ all: false, pair }`.
- It loads from `GET /api/shared/filters/clients?withWebsites=true`, which nests each client's websites in one response so the list needs no second request. Clients with no websites are omitted.
- `counts` is **optional and supplied by the calling module**. The shared endpoint must never query a module's own tables, so a module that wants count chips fetches its own figures and passes them in, keyed by website id.
- Picking a pair writes the real client and website into `BaseFiltersContext`, so the rest of Argos stays in step. An "All clients" mode belongs to the calling module's own state — never write `'ALL'` into the shared context, where other screens would read it as a client id.
- `ClientWebsitePair` and `ClientWebsiteCount` are in `@argos/types` (`packages/types/src/filters`).

## Feature-specific filters
Filters that only one feature needs (e.g. Tiers, Ad Formats, Rolling Average in Metrics and Vitals) live in that feature: its own small context or state, built from kit components. Don't add them to `modules/shared/`.
