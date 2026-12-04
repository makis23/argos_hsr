// apps/client/src/modules/sem/weekly-recap/WeeklyRecap.tsx
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  RECAP_SECTION_IDS,
  RecapComposition,
  RecapSectionId,
  RecapSectionRequest,
  WeeklyRecapPayload,
  defaultComposition,
} from '@argos/types';
import { BaseFiltersProvider, useBaseFilters } from '@/contexts/BaseFiltersContext';
import ClientSelector from '../../shared/ClientSelector';
import WebsiteSelector from '../../shared/WebsiteSelector';
import WeekSelector from '../../shared/WeekSelector';
import { fetchWeeklyRecap } from './lib/api';
import { exportRecapPdf } from './lib/pdf/recapPdf';
import CompositionSelector from './components/CompositionSelector';
import SaveScheduleDialog from './components/SaveScheduleDialog';
import { SECTION_UI } from './sections/registry';

const Section: React.FC<{ title: string; subtitle?: string; children: React.ReactNode }> = ({
  title, subtitle, children,
}) => (
  <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
    <h2 className="text-heading-md font-medium text-text-primary dark:text-text-primary-dark font-inter">
      {title}
    </h2>
    {subtitle && (
      <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mt-1 mb-md-2 font-inter">
        {subtitle}
      </p>
    )}
    {children}
  </div>
);

/**
 * The chosen composition, remembered per website.
 *
 * Per website rather than globally, because the useful report differs by client — one wants
 * product tables, another only the summary — and a weekly run should reproduce last week's
 * report without re-picking. Falls back to the default on anything unreadable, so a stale or
 * hand-edited value cannot leave the page stuck. This is a NEW key: the composition builder
 * replaced an older key, `weeklyRecap.breakdowns`, that held only the two product breakdowns.
 * That old key is simply never read again — it is left orphaned in localStorage on purpose
 * rather than migrated, since a one-time re-pick under the new key is cheaper than writing
 * and maintaining a migration for a value shape this page no longer understands.
 */
const COMPOSITION_KEY = 'weeklyRecap.composition';

/**
 * Whether a 'YYYY-MM-DD' string is a Sunday, matching the server's own check.
 *
 * UTC accessors, not local-time ones: getDay() on a locally-parsed date misjudges the day of
 * week in some timezones, which would either block a valid week or let an invalid one
 * through — the exact failure this guard exists to prevent.
 */
function isSunday(iso: string): boolean {
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return false;
  return new Date(Date.UTC(y, m - 1, d, 12, 0, 0)).getUTCDay() === 0;
}

/**
 * Whether one stored section request still has the shape its id requires. Only
 * 'product-performance' currently carries options, so this only needs to check that case —
 * but it is written per-id so a future section with required options is covered too.
 */
function hasValidShape(id: RecapSectionId, raw: unknown): boolean {
  if (id === 'product-performance') {
    const options = (raw as { options?: unknown } | null)?.options;
    if (!options || typeof options !== 'object') return false;
    const { primaryBreakdown, secondaryBreakdown } = options as Record<string, unknown>;
    return typeof primaryBreakdown === 'string' && typeof secondaryBreakdown === 'string';
  }
  return true;
}

function readStoredComposition(websiteId: string): RecapComposition {
  if (!websiteId) return defaultComposition();
  try {
    const all = JSON.parse(window.localStorage.getItem(COMPOSITION_KEY) ?? '{}');
    const mine = all?.[websiteId];
    if (mine?.version !== 1 || !Array.isArray(mine.sections) || mine.sections.length === 0) {
      return defaultComposition();
    }
    // Drop anything this build does not recognise rather than sending it to the server,
    // which would 400 the whole request over one stale id. A recognised id whose stored
    // options are malformed (a hand-edited or pre-migration entry missing `options`) falls
    // back to that section's own default request instead of being dropped or sent as-is —
    // the whole point of this reader is that bad stored state can never leave the page
    // unable to build a report.
    const sections: RecapSectionRequest[] = mine.sections
      .filter(
        (s: { id?: unknown }) => typeof s?.id === 'string' && RECAP_SECTION_IDS.includes(s.id as never)
      )
      .map((s: { id: RecapSectionId }) =>
        hasValidShape(s.id, s) ? (s as unknown as RecapSectionRequest) : SECTION_UI[s.id].defaultRequest()
      );
    return sections.length > 0 ? { version: 1, sections } : defaultComposition();
  } catch {
    return defaultComposition();
  }
}

function storeComposition(websiteId: string, composition: RecapComposition): void {
  if (!websiteId) return;
  try {
    const all = JSON.parse(window.localStorage.getItem(COMPOSITION_KEY) ?? '{}');
    all[websiteId] = composition;
    window.localStorage.setItem(COMPOSITION_KEY, JSON.stringify(all));
  } catch {
    // A full or disabled localStorage must not break the report.
  }
}

const WeeklyRecapContent: React.FC = () => {
  const { state: baseState } = useBaseFilters();
  const [payload, setPayload] = useState<WeeklyRecapPayload | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [isSavingSchedule, setIsSavingSchedule] = useState(false);
  const [scheduleSaved, setScheduleSaved] = useState(false);
  const [composition, setComposition] = useState<RecapComposition>(defaultComposition());

  const weekStart = baseState.startDate;
  const websiteId = baseState.websiteId;

  // Load this website's remembered composition when the selection changes.
  useEffect(() => {
    setComposition(readStoredComposition(websiteId));
  }, [websiteId]);

  const load = useCallback(async () => {
    if (!baseState.websiteId || baseState.websiteId === 'ALL') {
      setError('Select a single website — the weekly recap is per-website.');
      setPayload(null);
      return;
    }
    if (composition.sections.length === 0) {
      setError('Select at least one report to include.');
      setPayload(null);
      return;
    }
    /**
     * weekStart comes from the shared filter context, which is not guaranteed to hold a
     * Sunday: its default is 31 days ago, and any other module that writes the global date
     * range can leave an arbitrary start date behind. The week selector renders the most
     * recent completed week whenever the context value is not one of its options, so the
     * control can read "last week" while the context still holds a non-Sunday — and the
     * server rightly rejects that. Say so here rather than sending a request that cannot
     * succeed, because the failure is fixed by touching the Week control, which is not
     * something the server's message can tell you.
     */
    if (!isSunday(weekStart)) {
      setError(
        `The selected week (${weekStart}) does not start on a Sunday, so this report cannot ` +
        'be built — recap weeks run Sunday to Saturday. Pick a week from the Week control ' +
        'above to set a valid one.'
      );
      setPayload(null);
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      storeComposition(baseState.websiteId, composition);
      setPayload(await fetchWeeklyRecap({
        websiteId: baseState.websiteId,
        clientId: baseState.clientId,
        weekStart,
        composition,
      }));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load the weekly recap');
      setPayload(null);
    } finally {
      setIsLoading(false);
    }
  }, [baseState.websiteId, baseState.clientId, weekStart, composition]);

  /**
   * The report body. Read by the PDF export to find the control chart plots it has to
   * rasterize — the rest of the document is drawn from the payload, not from the DOM.
   */
  const reportRef = useRef<HTMLDivElement>(null);

  const exportPdf = useCallback(async () => {
    if (!payload || !reportRef.current) return;
    setIsExporting(true);
    setError(null);
    try {
      await exportRecapPdf(reportRef.current, payload);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to export the recap as a PDF');
    } finally {
      setIsExporting(false);
    }
  }, [payload]);

  // weekStart tracks the week selector's live selection, so once a recap is built the
  // operator can change the website, client or week and leave the tables above still holding
  // the previous selection's numbers. Drop the payload back to the pre-build state instead of
  // showing figures for a selection that is no longer active.
  useEffect(() => {
    setPayload(null);
    setError(null);
    setScheduleSaved(false);
  }, [baseState.websiteId, baseState.clientId, baseState.startDate]);

  return (
    <div className="space-y-md-2">
      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
        <h1 className="text-heading-md font-medium text-text-primary dark:text-text-primary-dark font-inter">
          Weekly Recap
        </h1>
        <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mt-1 font-inter">
          Reports on the selected Sunday–Saturday week: <strong>{weekStart}</strong>.
        </p>
        <div className="mt-md-2 grid grid-cols-1 md:grid-cols-3 gap-md-2">
          <ClientSelector />
          <WebsiteSelector disableAllOption />
          <WeekSelector />
        </div>
        <CompositionSelector composition={composition} onChange={setComposition} />
        <div className="mt-md-2 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={load}
            disabled={isLoading}
            className="px-4 py-2 rounded-md text-white font-inter text-body-sm disabled:opacity-50 bg-brand-primary dark:bg-brand-primary-dark"
          >
            {isLoading ? 'Building recap…' : 'Build recap'}
          </button>
          {/*
            Only offered once there is a recap to export, and it carries everything above
            Stat Bullets — the narrative prompt is a working instruction for whoever runs
            the report, not part of what goes to a client.
          */}
          {payload && (
            <button
              type="button"
              onClick={exportPdf}
              disabled={isExporting}
              className="px-4 py-2 rounded-md font-inter text-body-sm disabled:opacity-50 border border-brand-primary dark:border-brand-primary-dark text-brand-primary dark:text-brand-primary-dark"
            >
              {isExporting ? 'Building PDF…' : 'Export to PDF'}
            </button>
          )}
          {payload && (
            <button
              type="button"
              onClick={() => setIsSavingSchedule(true)}
              className="px-4 py-2 rounded-md font-inter text-body-sm border border-brand-primary dark:border-brand-primary-dark text-brand-primary dark:text-brand-primary-dark"
            >
              Save as schedule
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="rounded-lg p-md-2 border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950">
          <p className="text-body-sm text-red-800 dark:text-red-300 font-inter">{error}</p>
        </div>
      )}

      {payload && (
        <div ref={reportRef} className="space-y-md-2">
          {payload.warnings.length > 0 && (
            <div className="rounded-lg p-md-2 border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950">
              <ul className="space-y-1">
                {payload.warnings.map((w) => (
                  <li key={w} className="text-body-sm text-amber-900 dark:text-amber-300 font-inter">{w}</li>
                ))}
              </ul>
            </div>
          )}

          {payload.sections.map((section) => {
            const entry = SECTION_UI[section.id];
            const { Renderer } = entry;
            return (
              <Section
                key={section.id}
                title={entry.label}
                subtitle={entry.subtitle?.(payload.meta)}
              >
                {/*
                  Warnings sit above the section they concern rather than in one list at the
                  top, so a note about missing Microsoft product data reads beside the table
                  it understates.
                */}
                {section.warnings.length > 0 && (
                  <ul className="mb-md-2 space-y-1">
                    {section.warnings.map((w) => (
                      <li
                        key={w}
                        className="text-body-sm text-amber-800 dark:text-amber-400 font-inter"
                      >
                        {w}
                      </li>
                    ))}
                  </ul>
                )}
                <Renderer
                  section={section}
                  meta={payload.meta}
                  notes={payload.notes}
                  websiteId={baseState.websiteId}
                  clientId={baseState.clientId}
                  onReload={load}
                />
              </Section>
            );
          })}
        </div>
      )}

      {isSavingSchedule && (
        <SaveScheduleDialog
          websiteId={baseState.websiteId}
          composition={composition}
          onClose={() => setIsSavingSchedule(false)}
          onSaved={() => { setIsSavingSchedule(false); setScheduleSaved(true); }}
        />
      )}
      {scheduleSaved && (
        <div className="rounded-lg p-md-2 border border-green-300 dark:border-green-800 bg-green-50 dark:bg-green-950">
          <p className="text-body-sm text-green-800 dark:text-green-300 font-inter">
            Schedule saved. It is disabled until you enable it on the Scheduled Reports page.
          </p>
        </div>
      )}
    </div>
  );
};

const WeeklyRecap: React.FC = () => (
  <BaseFiltersProvider>
    <WeeklyRecapContent />
  </BaseFiltersProvider>
);

export default WeeklyRecap;
