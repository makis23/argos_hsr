// apps/client/src/modules/dev-tools/ab-testing/CampaignTouchContrastPanel.tsx
import React, { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui';
import env from '@/config/env';
import type { CampaignTouchContrastResult, CampaignTouchRow } from '@argos/types';

function formatPct(n: number | null | undefined): string {
  if (n == null || Number.isNaN(n)) return '—';
  return `${n >= 0 ? '+' : ''}${n.toFixed(0)}%`;
}

function formatUsdDay(n: number): string {
  return `$${Math.round(n).toLocaleString('en-US')}/day`;
}

function campaignLabel(r: CampaignTouchRow): string {
  return r.campaignName?.trim() || `Campaign ${r.campaignId}`;
}

/** One plain sentence: what to do / how to read this week. */
function plainVerdict(r: CampaignTouchContrastResult): string {
  if (!r.usable) {
    if (r.afterDays < 14) {
      return 'Too soon to judge this date — wait until at least two weeks of Ads data after the edits, then try again.';
    }
    if (r.touchedPool.before.convValuePerDay < 1) {
      return 'We can’t compare fairly: the edited campaigns had almost no conversion value before this date.';
    }
    if (r.untouchedPool.campaignCount === 0) {
      return 'Every active campaign was edited that week — there’s no “left alone” group to compare against.';
    }
    if (r.refuseReasons.some((x) => /unresolved|swamp|incomplete/i.test(x))) {
      return 'Too many edits couldn’t be tied to a campaign, so the “edited” list is incomplete. Pick another week.';
    }
    return 'Not enough clean data for this week. Pick an older busy date, or use the seasonal check if its forecast looks solid.';
  }

  const editedPct = r.touchedPool.rawConvValuePct;
  const leftPct = r.untouchedPool.rawConvValuePct;
  const gap = r.didConvValuePct;
  if (editedPct == null || leftPct == null || gap == null) {
    return 'Comparison ran, but one side had no clear before/after read.';
  }

  const editedDown = editedPct < -5;
  const leftDown = leftPct < -5;
  const editedUp = editedPct > 5;
  const leftUp = leftPct > 5;

  if (Math.abs(gap) < 8) {
    return `Edited and left-alone campaigns moved about the same after ${r.treatmentDate}. These edits don’t stand out as the main Ads story.`;
  }

  if (gap > 8) {
    if (editedDown && leftDown) {
      return `Both sides softened after ${r.treatmentDate}, but left-alone fell harder (${formatPct(leftPct)}) than edited (${formatPct(editedPct)}). Look outside this edit week for the Ads drop.`;
    }
    if (editedUp || (!editedDown && leftDown)) {
      return `After ${r.treatmentDate}, edited campaigns held up better than the ones we left alone. The soft stretch looks broader than these edits.`;
    }
    return `Relative to campaigns we didn’t edit, the edited set looked better after ${r.treatmentDate}.`;
  }

  if (editedDown && leftDown) {
    return `After ${r.treatmentDate}, edited campaigns fell more (${formatPct(editedPct)}) than left-alone (${formatPct(leftPct)}). Dig into the edited list below.`;
  }
  if (editedDown && leftUp) {
    return `Edited campaigns fell after ${r.treatmentDate} while left-alone campaigns did not. Dig into the edited list below before changing more.`;
  }
  return `Edited campaigns underperformed the ones we left alone after ${r.treatmentDate}. Use the campaign lists below.`;
}

function plainRefuseBullets(r: CampaignTouchContrastResult): string[] {
  const out: string[] = [];
  for (const reason of r.refuseReasons) {
    if (/after window is only/i.test(reason)) {
      out.push(`Only ${r.afterDays} days after the edits so far (need ~14).`);
    } else if (/^Touched pool had ~\$0/i.test(reason)) {
      out.push('Edited campaigns had almost no Ads conversion value in the month before.');
    } else if (/^Left-alone pool had ~\$0/i.test(reason)) {
      out.push(
        'Left-alone campaigns had almost no Ads conversion value in the month before — their % move is noise, not a control.',
      );
    } else if (/left-alone campaign\(s\) — need at least/i.test(reason)) {
      out.push(
        `Only ${r.untouched.length} campaign(s) were left alone that week — too few to compare against ${r.touched.length} edited.`,
      );
      // Two refusals share this phrase and they are opposites, so match the side the server named.
      // Matching the phrase alone printed the edited-side refusal as "left-alone campaigns held
      // only 97.2%" -- the control's share, and the exact reverse of the finding.
    } else if (/^Left-alone campaigns held .* of before-period conversion value/i.test(reason)) {
      const pct =
        r.controlShareOfBeforeCv != null ? (100 * r.controlShareOfBeforeCv).toFixed(1) : '~0';
      out.push(
        `Almost the whole account was edited that week — left-alone campaigns held only ${pct}% of the conversion value beforehand, so there is no control.`,
      );
    } else if (/^Edited campaigns held .* of before-period conversion value/i.test(reason)) {
      const pct =
        r.touchedShareOfBeforeCv != null ? (100 * r.touchedShareOfBeforeCv).toFixed(1) : '~0';
      out.push(
        `The edits that week touched only ${pct}% of the account's conversion value — a small tail moving is not a read on how the account was managed.`,
      );
    } else if (/edit history for this site starts/i.test(reason)) {
      out.push(
        `Our Ads edit history only goes back to ${r.changeHistoryStart ?? 'later than this window'}, so the month before ${r.treatmentDate} is a blind spot — campaigns counted as left alone may have been edited then.`,
      );
    } else if (/~\$0|no conversion value before/i.test(reason)) {
      out.push('One pool had almost no Ads conversion value in the month before.');
    } else if (/swamp|incomplete/i.test(reason)) {
      out.push(
        `Most edits that week couldn’t be linked to a campaign (${r.unresolvedEditCount} unmapped vs ${r.touched.reduce((s, t) => s + t.materialEditCount, 0)} mapped).`,
      );
    } else if (/no mapped touched/i.test(reason)) {
      out.push('No budget / status / tROAS / CPC edits mapped to campaigns that week.');
    } else if (/no untouched/i.test(reason)) {
      out.push('No left-alone campaigns with activity to compare against.');
    } else {
      out.push(reason);
    }
  }
  return out;
}

type Props = {
  websiteId: number;
  treatmentDate: string;
  weekStart?: string;
  /** No longer used: the panel follows the app theme through design tokens. */
  dark?: boolean;
  muted: string;
  buttonLabel?: string;
  /** Fired when a compare finishes successfully (Synthesis checklist). */
  onResult?: (result: CampaignTouchContrastResult) => void;
};

export default function CampaignTouchContrastPanel({
  websiteId,
  treatmentDate,
  weekStart,
  muted,
  buttonLabel = 'Compare edited vs left alone',
  onResult,
}: Props) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CampaignTouchContrastResult | null>(null);
  const [open, setOpen] = useState(false);

  /**
   * React reuses this component when the parent switches website or busy week, so a result from
   * the previous account survived the switch: 123Inkjets showed a refusal headed "2026-02-08" with
   * Dungarees' 36-edited / 2-left-alone counts under a 2026-08-30 button. Clear on any change of
   * what we are looking at, and let the result's own treatmentDate be the one on screen.
   */
  useEffect(() => {
    setResult(null);
    setError(null);
    setOpen(false);
    setLoading(false);
  }, [websiteId, treatmentDate, weekStart]);

  const run = useCallback(async () => {
    setLoading(true);
    setError(null);
    setOpen(true);
    try {
      const res = await fetch(`${env.API_URL}/api/dev-tools/ab-testing/campaign-touch-contrast`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          websiteId,
          treatmentDate,
          weekStart,
          beforeDays: 28,
          afterDays: 28,
        }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Compare failed');
      const data = json.data as CampaignTouchContrastResult;
      setResult(data);
      onResult?.(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Compare failed');
      setResult(null);
    } finally {
      setLoading(false);
    }
  }, [websiteId, treatmentDate, weekStart, onResult]);

  return (
    <div className="mt-2">
      <Button type="button" variant="secondary" size="sm" onClick={run} isLoading={loading}>
        {loading ? 'Comparing…' : buttonLabel}
      </Button>

      {open && (
        <div className="mt-3 rounded-md border border-border bg-container-grey p-3 text-sm text-text-primary">
          {error && <p className="text-sm text-text-error">{error}</p>}
          {result && (
            <>
              <p className="text-sm font-semibold leading-snug">
                {result.usable ? 'Read on the edits' : 'Can’t use this date'} ·{' '}
                {result.treatmentDate}
              </p>
              <p className="mt-2 text-sm leading-relaxed">{plainVerdict(result)}</p>

              {!result.usable && plainRefuseBullets(result).length > 0 && (
                <ul className={`mt-2 list-disc space-y-1 pl-4 text-xs ${muted}`}>
                  {plainRefuseBullets(result).map((b) => (
                    <li key={b}>{b}</li>
                  ))}
                </ul>
              )}

              {result.usable && (
                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  <div>
                    <div className="text-xs font-semibold uppercase tracking-wide text-brand-primary">
                      Campaigns we edited
                    </div>
                    <p className="mt-1 text-sm font-medium">
                      Ads conversion value {formatPct(result.touchedPool.rawConvValuePct)}
                    </p>
                    <p className={`text-xs ${muted}`}>
                      {formatUsdDay(result.touchedPool.before.convValuePerDay)} before →{' '}
                      {formatUsdDay(result.touchedPool.after.convValuePerDay)} after ·{' '}
                      {result.touchedPool.campaignCount} campaign
                      {result.touchedPool.campaignCount === 1 ? '' : 's'}
                    </p>
                  </div>
                  <div>
                    <div className="text-xs font-semibold uppercase tracking-wide text-brand-primary">
                      Campaigns we left alone
                    </div>
                    <p className="mt-1 text-sm font-medium">
                      Ads conversion value {formatPct(result.untouchedPool.rawConvValuePct)}
                    </p>
                    <p className={`text-xs ${muted}`}>
                      {formatUsdDay(result.untouchedPool.before.convValuePerDay)} before →{' '}
                      {formatUsdDay(result.untouchedPool.after.convValuePerDay)} after ·{' '}
                      {result.untouchedPool.campaignCount} campaign
                      {result.untouchedPool.campaignCount === 1 ? '' : 's'}
                    </p>
                  </div>
                </div>
              )}

              <p className={`mt-3 text-xs ${muted}`}>
                ~{result.beforeDays} days before vs ~{result.afterDays} days after · Google Ads
                conversion value (not store revenue)
              </p>

              {(result.touched.length > 0 || result.untouched.length > 0) && (
                <details className="mt-3">
                  <summary className={`cursor-pointer text-xs ${muted}`}>Campaign names</summary>
                  {result.touched.length > 0 && (
                    <div className="mt-2">
                      <p className={`text-xs font-medium ${muted}`}>Edited</p>
                      <ul className="mt-1 max-h-36 space-y-1 overflow-y-auto text-xs">
                        {result.touched.slice(0, 20).map((row) => (
                          <li key={row.campaignId}>
                            {campaignLabel(row)}
                            {row.channelType ? ` · ${row.channelType}` : ''}
                            {result.usable && row.rawConvValuePct != null
                              ? ` · ${formatPct(row.rawConvValuePct)}`
                              : ''}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {result.untouched.length > 0 && (
                    <div className="mt-2">
                      <p className={`text-xs font-medium ${muted}`}>Left alone</p>
                      <ul className="mt-1 max-h-36 space-y-1 overflow-y-auto text-xs">
                        {result.untouched.slice(0, 20).map((row) => (
                          <li key={row.campaignId}>
                            {campaignLabel(row)}
                            {row.channelType ? ` · ${row.channelType}` : ''}
                            {result.usable && row.rawConvValuePct != null
                              ? ` · ${formatPct(row.rawConvValuePct)}`
                              : ''}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </details>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
