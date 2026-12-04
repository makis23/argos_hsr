// apps/client/src/modules/dev-tools/ui/pages/DatePickerPage.tsx
import React, { useState } from 'react';
import { subDays, subMonths } from 'date-fns';
import {
  DatePicker,
  DateRangePicker,
  DATE_PRESETS,
  formatRange,
  FormField,
  Button,
  Dropdown,
  SearchInput,
} from '@/components/ui';
import type { DateRange } from '@/components/ui';
import ComponentPageHeader from '../ComponentPageHeader';
import ShowcaseSection from '../components/ShowcaseSection';
import PreviewSurface from '../PreviewSurface';
import VariantExample from '../VariantExample';
import CodeBlock from '../CodeBlock';
import ComparisonTable from '../ComparisonTable';
import InlineCode from '../InlineCode';

const PREVIEW_CODE = `<DateRangePicker value={range} onChange={setRange} />
// presets rail on the left, two months on the right — the default,
// because almost every range anyone asks for is on that rail`;

const SINGLE_CODE = `<DatePicker value={date} onChange={setDate} aria-label="Start date" />`;

const NO_PRESETS_CODE = `// presets={false} when the range is genuinely arbitrary —
// picking a specific billing period, not "the last 30 days"
<DateRangePicker presets={false} numberOfMonths={2} value={range} onChange={setRange} />`;

const MONTHS_CODE = `// one month where the control is narrow — a sidebar, a modal, a phone
<DateRangePicker numberOfMonths={1} value={range} onChange={setRange} />`;

const BOUNDS_CODE = `// there is no data for tomorrow, so don't offer it
<DateRangePicker maxDate={new Date()} value={range} onChange={setRange} />

// and nothing before the account was connected
<DatePicker minDate={accountCreatedAt} maxDate={new Date()} value={date} onChange={setDate} />`;

const STATE_CODE = `<DatePicker disabled value={date} aria-label="Locked date" />
<DateRangePicker invalid value={undefined} aria-label="Invalid period" />`;

const FORM_CODE = `<FormField label="Reporting period" required error={error}>
  {(field) => (
    <DateRangePicker
      aria-label="Reporting period"
      invalid={field.invalid}
      maxDate={new Date()}
      value={range}
      onChange={setRange}
    />
  )}
</FormField>`;

const TOOLBAR_CODE = `// the range sits with the other filters, not above them —
// it is a filter, and all three are 36px so the row lines up
<div className="flex flex-wrap items-center gap-md-2">
  <SearchInput placeholder="Search campaigns…" />
  <Dropdown options={CHANNELS} value={channel} onChange={setChannel} />
  <DateRangePicker maxDate={new Date()} value={range} onChange={setRange} />
</div>`;

const PRESETS_CODE = `// the rail, as shipped — edit DATE_PRESETS in components/ui/date-picker.tsx
export const DATE_PRESETS = [
  { label: 'Last 7 days',  range: () => ({ from: subDays(new Date(), 6),  to: new Date() }) },
  { label: 'Last 14 days', range: () => ({ from: subDays(new Date(), 13), to: new Date() }) },
  { label: 'Last 30 days', range: () => ({ from: subDays(new Date(), 29), to: new Date() }) },
  { label: 'Last 90 days', range: () => ({ from: subDays(new Date(), 89), to: new Date() }) },
  { label: 'This month',   range: () => ({ from: startOfMonth(new Date()), to: new Date() }) },
  { label: 'Year to date', range: () => ({ from: startOfYear(new Date()),  to: new Date() }) },
];`;

const CHANNELS = [
  { value: 'all', label: 'All channels' },
  { value: 'shopping', label: 'Shopping' },
  { value: 'pmax', label: 'Performance Max' },
  { value: 'search', label: 'Search' },
];

const last30 = (): DateRange => ({ from: subDays(new Date(), 29), to: new Date() });

const DatePickerPage: React.FC = () => {
  const [range, setRange] = useState<DateRange | undefined>(last30);
  const [bare, setBare] = useState<DateRange | undefined>();
  const [narrow, setNarrow] = useState<DateRange | undefined>(last30);
  const [bounded, setBounded] = useState<DateRange | undefined>(last30);
  const [date, setDate] = useState<Date | undefined>(subDays(new Date(), 7));
  const [formRange, setFormRange] = useState<DateRange | undefined>();
  const [toolbarRange, setToolbarRange] = useState<DateRange | undefined>(last30);
  const [channel, setChannel] = useState('all');

  return (
    <div className="w-full space-y-xl">
      <ComponentPageHeader
        name="Date Picker"
        description="One date, or a range with the presets people actually ask for — the single most-used filter in a reporting product."
      />

      <ShowcaseSection title="Live preview" tone="plain">
        <div className="space-y-sm">
          <PreviewSurface>
            <div className="w-full max-w-[320px]">
              <DateRangePicker
                aria-label="Reporting period"
                value={range}
                onChange={setRange}
                maxDate={new Date()}
              />
            </div>
          </PreviewSurface>
          <CodeBlock code={PREVIEW_CODE} />
        </div>
      </ShowcaseSection>

      <ShowcaseSection title="Variants" tone="plain">
        <div className="space-y-xxxl">
          <VariantExample name="One date" code={SINGLE_CODE} fill>
            <div className="w-full max-w-[320px] space-y-md-2">
              <DatePicker
                aria-label="Start date"
                value={date}
                onChange={setDate}
                maxDate={new Date()}
              />
              <DatePicker aria-label="Empty date" placeholder="Pick a date" />
            </div>
          </VariantExample>

          <VariantExample name="Without the presets rail" code={NO_PRESETS_CODE} fill>
            <div className="w-full max-w-[320px]">
              <DateRangePicker
                aria-label="Billing period"
                presets={false}
                value={bare}
                onChange={setBare}
                placeholder="Pick a billing period"
              />
            </div>
          </VariantExample>

          <VariantExample name="One month, for narrow places" code={MONTHS_CODE} fill>
            <div className="w-full max-w-[260px]">
              <DateRangePicker
                aria-label="Period, single month view"
                numberOfMonths={1}
                value={narrow}
                onChange={setNarrow}
                maxDate={new Date()}
              />
            </div>
          </VariantExample>

          <VariantExample name="Bounded — no future, no pre-history" code={BOUNDS_CODE} fill>
            <div className="w-full max-w-[320px] space-y-md-2">
              <DateRangePicker
                aria-label="Bounded period"
                value={bounded}
                onChange={setBounded}
                minDate={subMonths(new Date(), 14)}
                maxDate={new Date()}
              />
              <p className="text-body-xs text-text-caption">
                Open it and try to page past this month, or back beyond 14 months — the days are
                unselectable and the arrows stop. Both matter: disabling the days without capping
                navigation just leaves you scrolling through dead months.
              </p>
            </div>
          </VariantExample>

          <VariantExample name="Disabled and invalid" code={STATE_CODE} fill>
            <div className="w-full max-w-[320px] space-y-md-2">
              <DatePicker aria-label="Locked date" value={date} disabled />
              <DateRangePicker aria-label="Invalid period" value={undefined} invalid />
            </div>
          </VariantExample>

          <VariantExample name="Inside a FormField" code={FORM_CODE} fill>
            <div className="w-full max-w-[320px]">
              <FormField
                label="Reporting period"
                required
                error={formRange?.from ? undefined : 'Pick a period to run the report.'}
                hint="Compared against the previous period of equal length."
              >
                {(field) => (
                  <DateRangePicker
                    aria-label="Reporting period"
                    invalid={field.invalid}
                    maxDate={new Date()}
                    value={formRange}
                    onChange={setFormRange}
                  />
                )}
              </FormField>
            </div>
          </VariantExample>

          <VariantExample name="In a filter toolbar — the real use case" code={TOOLBAR_CODE} fill>
            <div className="flex w-full flex-col gap-md-2">
              <div className="flex flex-wrap items-center gap-md-2">
                <div className="w-[220px]">
                  <SearchInput placeholder="Search campaigns…" aria-label="Search campaigns" />
                </div>
                <div className="w-[180px]">
                  <Dropdown
                    aria-label="Channel"
                    options={CHANNELS}
                    value={channel}
                    onChange={setChannel}
                  />
                </div>
                <div className="w-[240px]">
                  <DateRangePicker
                    aria-label="Reporting period"
                    value={toolbarRange}
                    onChange={setToolbarRange}
                    maxDate={new Date()}
                  />
                </div>
                <Button variant="soft" size="lg">
                  Apply
                </Button>
              </div>
              <p className="text-body-xs text-text-caption">
                Every control in the row is 36px, so they line up without anyone nudging margins.
                Currently showing {formatRange(toolbarRange)}.
              </p>
            </div>
          </VariantExample>

          <VariantExample name="The presets rail" code={PRESETS_CODE} fill>
            <div className="flex w-full flex-wrap gap-sm">
              {DATE_PRESETS.map((p) => (
                <span
                  key={p.label}
                  className="rounded-lg bg-container-grey px-2 py-[6px] text-body-xs text-text-subtitle"
                >
                  {p.label}
                </span>
              ))}
            </div>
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
              Never a plain text input for a date.
            </span>{' '}
            A typed date is ambiguous — 03/04 is two different days depending on where the reader
            sits — and it has to be validated after the fact. The picker hands back a real{' '}
            <InlineCode>Date</InlineCode>, so there is nothing to parse and nothing to get wrong.
          </p>
          <p>
            <span className="font-medium text-text-primary">
              Presets first, calendar second.
            </span>{' '}
            Almost every range anyone asks for here is &quot;last 30 days&quot; or &quot;this month&quot;. Offering only
            a calendar makes the common case the slow one — two clicks and a bit of counting for
            something that should be one click. Keep the rail unless the range is genuinely
            arbitrary, like a specific billing period.
          </p>
          <p>
            <span className="font-medium text-text-primary">
              Cap the future.
            </span>{' '}
            There is no data for tomorrow. A range ending next week produces an empty report and a
            support question, so pass <InlineCode>maxDate={'{new Date()}'}</InlineCode> on anything
            reporting on the past — which is nearly everything here. Bound the other end too where
            you know it: nothing before the account was connected.
          </p>
          <ComparisonTable
            leftHeader="DatePicker"
            rightHeader="DateRangePicker"
            rows={[
              { left: 'One day', right: 'A span' },
              { left: 'A start date, a deadline, a billing day', right: 'Any reporting period' },
              { left: 'Closes as soon as you pick', right: 'Stays open until both ends are set' },
              { left: 'One month shown', right: 'Two months, so a span is visible at once' },
              { left: 'No presets — there is nothing to shortcut', right: 'Presets rail, because the common ranges are known' },
            ]}
          />
          <p>
            <span className="font-medium text-text-primary">
              It&apos;s a filter, so put it with the filters.
            </span>{' '}
            The range belongs in the toolbar beside the search box and the channel dropdown, not
            floating above the page on its own. All three controls are 36px for exactly this reason.
          </p>
          <p>
            <span className="font-medium text-text-primary">
              Two months by default, one where it won&apos;t fit.
            </span>{' '}
            A range is easier to judge when both ends are on screen together. Drop to{' '}
            <InlineCode>numberOfMonths={'{1}'}</InlineCode> in a sidebar, a narrow modal, or on a
            phone, where two months would overflow the panel.
          </p>
          <p>
            <span className="font-medium text-text-primary">
              Put the range in the URL.
            </span>{' '}
            A report someone is looking at is a report they will send to someone else. If the range
            only lives in component state, the link they paste opens on the default period and the
            conversation becomes &quot;no, the other 30 days&quot;.
          </p>
        </div>
      </ShowcaseSection>

      <ShowcaseSection title="Accessibility" tone="muted">
        <ul className="list-disc space-y-md pl-md-2 text-body-sm leading-relaxed text-text-subtitle">
          <li>
            The calendar is a real grid: arrow keys move day to day, Page Up and Page Down change
            month, and Escape closes the panel and returns focus to the trigger.
          </li>
          <li>
            The trigger needs a name — <InlineCode>aria-label</InlineCode>, or a{' '}
            <InlineCode>FormField</InlineCode> label. Without one it announces as a button reading
            out a date with no indication of what that date is for.
          </li>
          <li>
            Dates outside the bounds are genuinely disabled rather than just dimmed, so they&apos;re
            skipped by keyboard navigation instead of being focusable dead ends.
          </li>
          <li>
            The selected range is marked by a tinted band with solid ends, not colour alone — the
            two handles are visibly a different shape from the days between them.
          </li>
          <li>
            Today carries a ring rather than a fill, so it stays distinguishable from the selected
            day when they happen to be the same date.
          </li>
          <li>
            The trigger shows the resolved dates, never just the preset name. &quot;Last 30 days&quot; is
            relative to when you read it; <em>1 Sep – 30 Sep</em> is not.
          </li>
        </ul>
      </ShowcaseSection>
    </div>
  );
};

export default DatePickerPage;
