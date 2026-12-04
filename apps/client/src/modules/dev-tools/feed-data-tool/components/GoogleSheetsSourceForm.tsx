// apps/client/src/modules/dev-tools/feed-data-tool/components/GoogleSheetsSourceForm.tsx

// Â§9.1 — add/edit form for the google_sheets source. Includes the two-item
// public-sharing checklist (Â§1a.2, exported for wizard reuse), blur
// validation via POST /google-sheets/inspect (which also returns headers
// for the field-mapping step), and the optional tab name.

import React, { useState } from 'react';
import { ExternalLink, CheckCircle2, XCircle, Loader2 } from 'lucide-react';
import env from '@/config/env';
import type { GoogleSheetsFormValue, SheetInspectResult } from '@argos/types';



// ─── Sharing checklist (Â§1a.2) — both must be acknowledged before saving ─────

export const GoogleSheetsSharingChecklist: React.FC<{
  acknowledged: [boolean, boolean];
  onChange: (acknowledged: [boolean, boolean]) => void;
}> = ({ acknowledged, onChange }) => {
  const items = [
    'Sharing is turned On for the spreadsheet.',
    "Link Sharing is set to 'Anyone with the link' or 'Public on the web'.",
  ];
  return (
    <div className="rounded-lg border border-border-warning dark:border-border-warning-dark bg-container-warning-muted dark:bg-container-warning-muted-dark p-3 space-y-2">
      <p className="text-body-xs font-inter text-text-warning dark:text-text-warning-dark font-medium">
        The sheet must be publicly readable — confirm both:
      </p>
      {items.map((label, i) => (
        <label key={i} className="flex items-start gap-2 text-body-sm font-inter text-text-primary dark:text-text-primary-dark cursor-pointer">
          <input
            type="checkbox"
            checked={acknowledged[i]}
            onChange={(e) => {
              const next: [boolean, boolean] = [...acknowledged] as [boolean, boolean];
              next[i] = e.target.checked;
              onChange(next);
            }}
            className="mt-0.5"
          />
          {label}
        </label>
      ))}
    </div>
  );
};

// ─── Form ─────────────────────────────────────────────────────────────────────

interface GoogleSheetsSourceFormProps {
  initialValue?: GoogleSheetsFormValue;
  /** Fires whenever validity changes — headers included on success so the
   *  wizard can feed the field-mapping step exactly like uploaded CSVs. */
  onValidated: (value: GoogleSheetsFormValue | null, inspect: SheetInspectResult | null) => void;
}

const GoogleSheetsSourceForm: React.FC<GoogleSheetsSourceFormProps> = ({
  initialValue,
  onValidated,
}) => {
  const [acknowledged, setAcknowledged] = useState<[boolean, boolean]>(
    initialValue ? [true, true] : [false, false]
  );
  const [sheetUrl, setSheetUrl] = useState(initialValue?.sheetUrl ?? '');
  const [sheetTabName, setSheetTabName] = useState(initialValue?.sheetTabName ?? '');
  const [checking, setChecking] = useState(false);
  const [inspect, setInspect] = useState<SheetInspectResult | null>(null);

  const bothAcknowledged = acknowledged[0] && acknowledged[1];

  const validateUrl = async () => {
    if (!sheetUrl.trim()) {
      setInspect(null);
      onValidated(null, null);
      return;
    }
    setChecking(true);
    try {
      const res = await fetch(`${env.API_URL}/api/dev-tools/feed-data-tool/google-sheets/inspect`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sheetUrl: sheetUrl.trim() }),
      });
      const json = await res.json();
      const result: SheetInspectResult = json.success ? json.data : { valid: false, error: json.error };
      setInspect(result);
      if (result.valid) {
        onValidated(
          {
            sheetUrl: sheetUrl.trim(),
            sheetId: result.sheetId,
            gid: result.gid ?? null,
            sheetTabName: sheetTabName.trim() || null,
          },
          result
        );
      } else {
        onValidated(null, result);
      }
    } catch (e) {
      const result: SheetInspectResult = { valid: false, error: 'Could not validate the sheet.' };
      setInspect(result);
      onValidated(null, result);
    } finally {
      setChecking(false);
    }
  };

  const inputClasses = `w-full bg-container-white dark:bg-container-white-dark border border-border dark:border-border-dark
    rounded-md px-3 py-2 text-body-sm font-inter text-text-primary dark:text-text-primary-dark
    placeholder:text-text-inactive dark:placeholder:text-text-inactive-dark
    focus:outline-none focus:border-border-primary dark:focus:border-border-primary-dark`;

  return (
    <div className="space-y-4">
      <GoogleSheetsSharingChecklist acknowledged={acknowledged} onChange={setAcknowledged} />

      <div className="space-y-1.5">
        <label className="text-body-sm font-inter text-text-primary dark:text-text-primary-dark flex items-center gap-1.5">
          Sheet URL
          {sheetUrl && (
            <a href={sheetUrl} target="_blank" rel="noopener noreferrer" aria-label="Open sheet">
              <ExternalLink className="w-3.5 h-3.5 text-icon-primary" strokeWidth={1.3} />
            </a>
          )}
        </label>
        <input
          type="url"
          value={sheetUrl}
          disabled={!bothAcknowledged}
          onChange={(e) => setSheetUrl(e.target.value)}
          onBlur={validateUrl}
          placeholder="https://docs.google.com/spreadsheets/d/â€¦"
          className={`${inputClasses} ${!bothAcknowledged ? 'opacity-50 cursor-not-allowed' : ''}`}
        />

        {checking && (
          <p className="flex items-center gap-1.5 text-body-xs font-inter text-text-caption dark:text-text-caption-dark">
            <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.3} />
            Checking public accessâ€¦
          </p>
        )}
        {!checking && inspect?.valid && (
          <p className="flex items-center gap-1.5 text-body-xs font-inter text-text-success dark:text-text-success-dark">
            <CheckCircle2 className="w-3.5 h-3.5" strokeWidth={1.3} />
            Sheet is reachable — {inspect.headers?.length ?? 0} columns detected.
          </p>
        )}
        {!checking && inspect && !inspect.valid && (
          <p className="flex items-center gap-1.5 text-body-xs font-inter text-text-error dark:text-text-error-dark">
            <XCircle className="w-3.5 h-3.5" strokeWidth={1.3} />
            {inspect.error}
          </p>
        )}
      </div>

      <div className="space-y-1.5">
        <label className="text-body-sm font-inter text-text-primary dark:text-text-primary-dark">
          Sheet tab name <span className="text-text-caption dark:text-text-caption-dark">(optional)</span>
        </label>
        <input
          type="text"
          value={sheetTabName}
          disabled={!bothAcknowledged}
          onChange={(e) => setSheetTabName(e.target.value)}
          onBlur={validateUrl}
          placeholder="Blank uses the tab from the URL, or the first tab"
          className={`${inputClasses} ${!bothAcknowledged ? 'opacity-50 cursor-not-allowed' : ''}`}
        />
      </div>
    </div>
  );
};

export default GoogleSheetsSourceForm;