// apps/client/src/modules/clients/client-forecasts/components/ForecastUpload.tsx
import { useRef, useState } from 'react';
import type {
  ForecastImportPreview, ForecastLoadResult, ForecastSplitNote, ForecastUnmatchedName,
} from '@argos/types';
import { Alert } from '@/components/ui';
import env from '../../../../config/env';
import { primaryButtonClass, secondaryButtonClass } from '../../../time/shared/timeStyles';
import RefreshNote from '../../../time/forecasting/RefreshNote';

interface ForecastUploadProps {
  /** Called after a successful load so the page can refresh its table. */
  onLoaded?: (result: ForecastLoadResult) => void;
}

async function postJson<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(`${env.API_URL}/api/clients${path}`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok || !result.success) {
    throw new Error(result.error || 'Something went wrong');
  }
  return result.data;
}


/** What each skip reason means, and so what to fix. */
const UNMATCHED_REASON_TEXT: Record<ForecastUnmatchedName['reason'], string> = {
  'not-found': ' — no Argos client has this exact name',
  ambiguous: ' — more than one Argos client has this exact name, so it cannot identify one',
  'website-missing': ' — this client has several websites, so every row needs a Website, Website ID or Multiple',
  'website-not-on-client': " — a Website ID on these rows is not one of this client's websites",
  'no-website': ' — this client has no website in Argos to put the forecast on',
  'website-name-not-found': " — a Website on these rows does not match any of this client's websites in Argos",
};

/** '2026-07-01' -> 'Jul 2026'. */
function monthLabel(month: string): string {
  return new Date(`${month}T00:00:00Z`).toLocaleString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
}

/** One line per 'Multiple' row: who shared it, how, and any month that fell back. */
function splitText(split: ForecastSplitNote): string {
  const how = split.method === 'current-split' ? "in the current forecast's proportions" : 'evenly';
  const notes: string[] = [];
  if (split.evenFallbackMonths.length > 0) {
    notes.push(`split evenly in ${split.evenFallbackMonths.map(monthLabel).join(', ')} (no current split)`);
  }
  if (split.allWebsitesMonths.length > 0) {
    notes.push(`no website had ${split.service} active in ${split.allWebsitesMonths.map(monthLabel).join(', ')}, so all websites shared it`);
  }
  return `${split.service} split ${how} across ${split.websiteNames.join(', ')}`
    + (notes.length > 0 ? `; ${notes.join('; ')}` : '');
}

/**
 * Load client invoice forecasts from the owner's spreadsheet (design §6).
 *
 * Two steps, deliberately: preview then confirm. The preview writes nothing,
 * so an unmatched client name or a duplicated row is discovered before any
 * data lands rather than after.
 */
export default function ForecastUpload({ onLoaded }: ForecastUploadProps) {
  const [csv, setCsv] = useState('');
  const [preview, setPreview] = useState<ForecastImportPreview | null>(null);
  const [result, setResult] = useState<ForecastLoadResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Shown beside the file button so it is obvious which file the textarea now
  // holds. Cleared on a manual edit, because the text is then no longer that
  // file's contents.
  const [fileName, setFileName] = useState<string | null>(null);

  // Tracks the textarea's live value so an in-flight request can tell, at
  // resolution time, whether the CSV it was sent for is still on screen.
  // A plain closure over `csv` would only ever see the value from when the
  // request started, which is exactly the stale copy this guards against.
  const csvRef = useRef(csv);
  csvRef.current = csv;

  /**
   * Invariant this function must preserve: the CSV posted to
   * `/forecasts` is always byte-identical to the CSV whose preview is
   * on screen. If the textarea is edited while a preview or load request is
   * in flight, the stale response is discarded instead of being applied —
   * otherwise the screen could show a preview for text the box no longer
   * holds, while Load silently posts the *new* text underneath it.
   */
  async function run(step: 'preview' | 'load') {
    if (busy) return;
    const submitted = csv;
    setBusy(true);
    setError(null);
    try {
      if (step === 'preview') {
        const response = await postJson<ForecastImportPreview>(
          '/forecasts/preview', { csv: submitted },
        );
        if (csvRef.current !== submitted) return;
        setResult(null);
        setPreview(response);
      } else {
        const response = await postJson<ForecastLoadResult>(
          '/forecasts', { csv: submitted },
        );
        if (csvRef.current !== submitted) return;
        setResult(response);
        setPreview(null);
        onLoaded?.(response);
      }
    } catch (err) {
      if (csvRef.current !== submitted) return;
      setError(err instanceof Error ? err.message : 'Something went wrong');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-gray-600 dark:text-gray-400">
        Choose the invoice forecast CSV, or paste its contents below. Include
        the header row. Nothing is saved until you confirm the preview.
      </p>

      <div className="flex flex-wrap items-center gap-3">
        <label className={`${secondaryButtonClass} cursor-pointer`}>
          Choose CSV file…
          {/* The file is read in the browser and dropped into the same `csv`
              state the textarea uses, so the preview/confirm flow and both
              endpoints are untouched — this is an input method, not a second
              import path. Hidden rather than styled because a native file
              input cannot be made to match the other buttons. */}
          <input
            type="file"
            accept=".csv,text/csv"
            disabled={busy}
            className="sr-only"
            onChange={(event) => {
              const file = event.target.files?.[0];
              // Reset immediately so choosing the SAME file twice still fires
              // a change event — otherwise a re-pick after an edit is silently
              // ignored.
              event.target.value = '';
              if (!file) return;
              setError(null);
              file.text()
                .then((text) => {
                  setCsv(text);
                  setPreview(null);
                  setResult(null);
                  setFileName(file.name);
                })
                .catch(() => setError(`Could not read ${file.name}`));
            }}
          />
        </label>
        {fileName !== null && (
          <span className="text-sm text-gray-600 dark:text-gray-400">{fileName}</span>
        )}
      </div>

      <textarea
        value={csv}
        onChange={(event) => {
          setCsv(event.target.value);
          setPreview(null);
          setResult(null);
          setFileName(null);
        }}
        rows={8}
        spellCheck={false}
        disabled={busy}
        aria-label="Forecast sheet CSV"
        className="w-full rounded-md border border-gray-300 bg-white p-3 font-mono text-xs
                   text-gray-900 placeholder-gray-400 focus:border-[#346ED9]
                   focus:outline-none focus:ring-1 focus:ring-[#346ED9] disabled:opacity-50
                   dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100"
        placeholder="Client,Website,Seasonality,Risk Modifier,Catastropic Risk Modifier,Service,Jan 2026,..."
      />

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => run('preview')}
          disabled={busy || csv.trim() === ''}
          className={secondaryButtonClass}
        >
          {busy && preview === null ? 'Reading…' : 'Preview'}
        </button>
        {preview !== null && preview.rowCount > 0 && (
          <button
            type="button"
            onClick={() => run('load')}
            disabled={busy}
            className={primaryButtonClass}
          >
            {`Load ${preview.rowCount} rows for ${preview.matched.length} clients`}
          </button>
        )}
      </div>

      {error !== null && (
        <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700
                      dark:bg-red-950 dark:text-red-300">
          {error}
        </p>
      )}

      {result !== null && (
        <p className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-800
                      dark:bg-green-950 dark:text-green-300">
          {`Loaded ${result.rowsWritten} rows for ${result.clientsWritten} clients.`}
          {result.namesSkipped > 0
            && ` ${result.namesSkipped} sheet name(s) were skipped and not saved.`}
        </p>
      )}
      {result?.forecastRefresh && <RefreshNote refresh={result.forecastRefresh} />}

      {preview !== null && (
        <div className="space-y-3">
          <p className="text-sm text-gray-700 dark:text-gray-300">
            {`${preview.matched.length} clients matched, `}
            {`${preview.rowCount} rows, `}
            {`${preview.monthsCovered.length} months `}
            {preview.monthsCovered.length > 0
              && `(${preview.monthsCovered[0]} to ${preview.monthsCovered.at(-1)})`}
          </p>

          {preview.unmatched.length > 0 && (
            <div className="rounded-md border border-amber-300 bg-amber-50 p-3
                            dark:border-amber-700 dark:bg-amber-950">
              <h3 className="mb-2 text-sm font-semibold text-amber-900 dark:text-amber-200">
                {`${preview.unmatched.length} name(s) will be skipped`}
              </h3>
              <ul className="space-y-1 text-sm text-amber-900 dark:text-amber-200">
                {preview.unmatched.map((entry) => (
                  <li key={entry.sheetName}>
                    <span className="font-medium">{entry.sheetName}</span>
                    {UNMATCHED_REASON_TEXT[entry.reason]}
                    {entry.suggestions.length > 0 && ` (did you mean: ${entry.suggestions.join(', ')}?)`}
                    {` · ${entry.skippedRows} row(s)`}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {preview.splits.length > 0 && (
            <Alert title={`${preview.splits.length} 'Multiple' row(s) will be split across websites`}>
              <ul className="space-y-1">
                {preview.splits.map((split) => (
                  <li key={`${split.sheetName}|${split.service}`}>
                    <span className="font-medium text-text-primary">{split.sheetName}</span>
                    {`: ${splitText(split)}`}
                  </li>
                ))}
              </ul>
            </Alert>
          )}

          <div className="overflow-x-auto">
            <table className="min-w-max text-sm">
              <thead>
                <tr className="border-b border-gray-200 dark:border-gray-700">
                  <th className="px-3 py-2 text-left font-medium text-gray-700 dark:text-gray-200">Client</th>
                  <th className="px-3 py-2 text-right font-medium text-gray-700 dark:text-gray-200">Months</th>
                  <th className="px-3 py-2 text-right font-medium text-gray-700 dark:text-gray-200">Total</th>
                </tr>
              </thead>
              <tbody>
                {preview.matched.map((entry) => (
                  <tr key={entry.clientRecordId}
                      className="border-b border-gray-100 dark:border-gray-800">
                    <td className="px-3 py-2 text-gray-900 dark:text-gray-100">{entry.clientName}</td>
                    <td className="px-3 py-2 text-right text-gray-700 dark:text-gray-300">{entry.monthCount}</td>
                    <td className="px-3 py-2 text-right text-gray-700 dark:text-gray-300">
                      {entry.totalAmount.toLocaleString(undefined, {
                        style: 'currency', currency: 'USD',
                      })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
