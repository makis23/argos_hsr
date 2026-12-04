// apps/server/src/modules/dev-tools/revenue-synthesis/holdoutControllability.ts
/**
 * Whether the channel the plan wants to hold out is one we can actually switch off.
 *
 * A geo holdout works by excluding regions in Google Ads. GA4's channel groups do not stop at the
 * platform boundary: "Paid Shopping" is every shopping ad the site ran, and on Outdoor Research
 * bing/cpc is 55% of it. Proposing a holdout on that channel promises an answer about a channel
 * while only being able to suppress a minority of it -- the untouched half keeps running in the
 * holdout states, and the measured difference is diluted by exactly the share nobody controlled.
 *
 * The number is not a detail the reader can be expected to supply. It sits one click away, inside
 * the channel drill, on a screen most people open after they have already accepted the proposal.
 *
 * This does not withdraw the proposal. A channel that is two-thirds Google is still worth holding
 * out, and even a diluted test is sometimes the only test available; what it cannot be is read as
 * though the whole channel went dark. So the card carries the share and says what it does to the
 * result, and the decision stays with whoever is paying for it.
 */
import type { SynthesisHoldoutControllability } from '@argos/types';
import { fetchChannelSourceMediumDrill } from './ga4PeriodChannels';
import { log } from '../../../utils/log';

/**
 * Below this Google share, the test measures something narrower than the channel it names.
 *
 * Two-thirds rather than half: at 60/40 the holdout still moves most of the channel and the
 * dilution is a caveat, while at 55/45 -- Outdoor Research's Paid Shopping -- the majority of the
 * "held out" channel carries on trading.
 */
const CONTROLLABLE_SHARE = 0.67;

/** google/cpc and its relatives. Everything else is a platform a Google geo exclusion cannot reach. */
function isGoogleSource(sourceMedium: string): boolean {
  const source = (sourceMedium.split('/')[0] ?? '').trim().toLowerCase();
  return source === 'google';
}

/**
 * The A/B tool's channel label to GA4's channel group name.
 *
 * The plan carries whatever the test wizard calls the channel, and the wizard says "All Paid
 * Search" where GA4 says "Paid Search". The drill is keyed on GA4's name, so the mismatch returned
 * nothing and this check quietly did not run -- on QuickShipToner, whose Paid Search is 85% Bing
 * and is exactly the account the check exists for. Silence from a safety check reads the same as
 * approval, so the cases it cannot resolve are logged rather than dropped.
 */
function toGa4ChannelName(label: string): string {
  return label.replace(/^all\s+/i, '').trim();
}

export async function buildHoldoutControllability(opts: {
  propertyId: string | null;
  /** The channel the plan proposes to hold out. */
  channel: string;
  from: string;
  to: string;
  websiteName?: string | null;
}): Promise<SynthesisHoldoutControllability | null> {
  const { propertyId, channel, from, to, websiteName } = opts;
  if (!propertyId) return null;

  const ga4Channel = toGa4ChannelName(channel);
  const drill = await fetchChannelSourceMediumDrill(propertyId, ga4Channel, from, to, websiteName);
  if (!drill || !drill.rows.length) {
    log.warn('Synthesis', `holdout controllability: no source/medium rows for channel "${channel}" ` +
        `(looked up as "${ga4Channel}") — the platform-mix warning cannot be shown for this plan.`);
    return null;
  }

  // Revenue this year, not the year-on-year move: the question is how much of the channel is
  // running now, which is what a holdout would or would not switch off.
  let google = 0;
  let other = 0;
  const otherPlatforms: string[] = [];
  for (const row of drill.rows) {
    const rev = Math.max(0, row.tyRevenue);
    if (isGoogleSource(row.sourceMedium)) {
      google += rev;
    } else {
      other += rev;
      if (rev > 0) otherPlatforms.push(row.sourceMedium);
    }
  }
  const total = google + other;
  if (total <= 0) return null;

  const googleSharePct = Math.round((google / total) * 1000) / 10;
  const controllable = google / total >= CONTROLLABLE_SHARE;

  const plain = controllable
    ? `Google is ${googleSharePct}% of ${ga4Channel} revenue, so a geo exclusion switches off most of ` +
      `what this channel earns and the measured difference is close to the whole channel.`
    : `Only ${googleSharePct}% of ${ga4Channel} revenue comes through Google, so a Google Ads geo ` +
      `exclusion cannot switch off the rest — ${otherPlatforms.slice(0, 3).join(', ')} keep running ` +
      `in the held-out regions. The test still works, but it measures the Google share alone, and ` +
      `the difference it reports will understate the channel by roughly the part nobody switched off.`;

  return { channel, googleSharePct, controllable, plain };
}
