// apps/server/src/modules/dev-tools/revenue-synthesis/periodAlertEngagement.ts
/**
 * Unite alert fires (alert_mutes Slack pointers) with thread replies and
 * google_ads_change_history in a short window. No new DB tables.
 *
 * Includes #_alerts_uat and client channels (from alert_mutes). Skips #test-channel.
 *
 * Change corroboration is noise-gated: budget / status / tROAS / bidding only.
 * Local JSON: ab_test_run_results/synthesis_v01/alert_reply_change_join/{websiteId}.json
 */
import fs from 'fs';
import path from 'path';
import type { RowDataPacket } from 'mysql2';
import { argosPool } from '../../../config/database';
import { getSlackClient } from '../../jobs/services/slack';
import type {
  SynthesisAlertChangeSample,
  SynthesisAlertReplyClass,
  SynthesisPeriodAlertEngagement,
} from '@argos/types';
import { alertRuleLabel, TRIANGLE_RULE_IDS, SECONDARY_RULE_IDS } from './alertRules';
import { isBulkOrAutomatedAdsUser, SQL_AND_NOT_BULK_ADS_USER } from './changeHistoryFilters';
import env from '../../../config/env';

const CHANGE_WINDOW_DAYS = 7;
const MAX_MUTES = 40;
const MAX_REPLY_SNIPPETS = 4;
const MAX_CHANGE_SAMPLES = 4;
const SLACK_GAP_MS = 350;

/** Shared UAT / staging alerts channel (Elevated, CPC Spike, PMax Shift, …). */
const UAT_CHANNEL_ID = 'C0AS8GT28C8';
/** Local test channel. */
const TEST_CHANNEL_ID = 'C081R7ZJ00Z';

const CACHE_DIR = path.join(
  process.cwd(),
  'ab_test_run_results',
  'synthesis_v01',
  'alert_reply_change_join',
);

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

function slackTsToIso(ts: string): string | null {
  const sec = Number(String(ts).split('.')[0]);
  if (!Number.isFinite(sec) || sec <= 0) return null;
  return new Date(sec * 1000).toISOString();
}

function addDaysIso(iso: string, days: number): string {
  const d = new Date(iso);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString();
}

function stripSlack(text: string): string {
  return text
    .replace(/<@[A-Z0-9]+>/gi, '')
    .replace(/<#[A-Z0-9]+\|([^>]+)>/gi, '#$1')
    .replace(/<([^|>]+)\|([^>]+)>/gi, '$2')
    .replace(/<([^>]+)>/gi, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function slackChannelKind(channelId: string): SynthesisPeriodAlertEngagement['slackChannelKind'] {
  if (channelId === UAT_CHANNEL_ID) return 'uat';
  if (channelId === TEST_CHANNEL_ID) return 'test';
  if (channelId && channelId.startsWith('C')) return 'client';
  return 'other';
}

export function classifyAlertReply(texts: string[]): SynthesisAlertReplyClass {
  if (texts.length === 0) return 'no_reply';
  const blob = texts.join(' ').toLowerCase();
  if (/\b(false\s*positive|\bfp\b|not real|data (issue|quality|bug)|bug\b|noise)\b/.test(blob)) {
    return 'false_positive';
  }
  if (/\b(mute|muted|:mute:|:zzz:)\b/.test(blob)) return 'mute';
  if (/\b(monitor|monitoring|watching|keep an eye|wait(ing)? on|no action|holding)\b/.test(blob)) {
    return 'monitoring';
  }
  if (
    /\b(paus(e|ed)|reduc(e|ed)|increas(e|ed)|rais(e|ed)|lower(ed)?|cut\b|fix(ed)?|added|negat|budget|tROAS|troas|bid|updated|changed|disabled|enabled)\b/.test(
      blob,
    )
  ) {
    return 'acted';
  }
  return 'other';
}

/** Material edits only — drop keyword / asset CREATE spam and bulk / auto-apply actors. */
export function isMaterialChange(sample: {
  operationType: string;
  resourceType: string;
  description: string;
  userEmail?: string | null;
}): boolean {
  if (isBulkOrAutomatedAdsUser(sample.userEmail)) return false;
  const op = sample.operationType.toUpperCase();
  const rt = sample.resourceType.toUpperCase();
  const desc = (sample.description || '').toLowerCase();

  if (op === 'UPDATE' && rt === 'CAMPAIGN') {
    return (
      /budget|status|target.?roas|troas|bidding|maximize|portfolio/.test(desc) || desc.length === 0
    );
  }
  if (op === 'UPDATE' && (rt === 'AD_GROUP' || rt === 'AD_GROUP_CRITERION')) {
    return /budget|status|target.?roas|troas|bidding|cpc|bid/.test(desc);
  }
  if (op === 'UPDATE' && rt === 'CAMPAIGN_CRITERION') {
    return /status|bid|target/.test(desc);
  }
  // Structural pause/enable of campaigns
  if (op === 'UPDATE' && /status.*(paused|enabled|removed)|paused|enabled/.test(desc)) {
    return true;
  }
  return false;
}

function cachePath(websiteId: number) {
  return path.join(CACHE_DIR, `${websiteId}.json`);
}

function writeCache(websiteId: number, rows: SynthesisPeriodAlertEngagement[]) {
  try {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    fs.writeFileSync(
      cachePath(websiteId),
      JSON.stringify(
        { websiteId, generatedAt: new Date().toISOString(), engagements: rows },
        null,
        2,
      ),
      'utf8',
    );
  } catch {
    /* non-fatal */
  }
}

async function fetchThreadReplies(
  channelId: string,
  messageTs: string,
): Promise<{ status: 'ok' | 'error'; snippets: string[] }> {
  try {
    const client = getSlackClient();
    const res = await client.conversations.replies({
      channel: channelId,
      ts: messageTs,
      limit: 50,
    });
    const msgs = res.messages || [];
    const human: string[] = [];
    for (const m of msgs) {
      if (!m || m.ts === messageTs) continue;
      const meta = m as { bot_id?: string; subtype?: string };
      if (meta.bot_id || meta.subtype === 'bot_message') continue;
      const text = stripSlack(String(m.text || ''));
      if (!text) continue;
      human.push(text.length > 220 ? `${text.slice(0, 217)}…` : text);
    }
    return { status: 'ok', snippets: human.slice(0, MAX_REPLY_SNIPPETS) };
  } catch {
    return { status: 'error', snippets: [] };
  }
}

async function fetchChangesInWindow(
  websiteId: number,
  fromIso: string,
  toIso: string,
): Promise<SynthesisAlertChangeSample[]> {
  const connection = await argosPool.getConnection();
  try {
    const fromSql = fromIso.slice(0, 19).replace('T', ' ');
    const toSql = toIso.slice(0, 19).replace('T', ' ');
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT change_date_time, operation_type, resource_type, change_description,
              user_email, campaign_id
       FROM google_ads_change_history
       WHERE website_id = ?
         AND change_date_time >= ?
         AND change_date_time < ?
         AND operation_type = 'UPDATE'
         AND resource_type IN ('CAMPAIGN', 'AD_GROUP', 'AD_GROUP_CRITERION', 'CAMPAIGN_CRITERION')
         ${SQL_AND_NOT_BULK_ADS_USER}
       ORDER BY change_date_time ASC
       LIMIT 120`,
      [websiteId, fromSql, toSql],
    );
    return rows.map((r) => ({
      changeDateTime:
        r.change_date_time instanceof Date
          ? r.change_date_time.toISOString()
          : String(r.change_date_time),
      operationType: String(r.operation_type || ''),
      resourceType: String(r.resource_type || ''),
      description: String(r.change_description || '').slice(0, 240),
      userEmail: r.user_email != null ? String(r.user_email) : null,
      campaignId: r.campaign_id != null && r.campaign_id !== '' ? String(r.campaign_id) : null,
    }));
  } finally {
    connection.release();
  }
}

function campaignIdsFromEntity(entityId: string, entityName: string | null): string[] {
  const out = new Set<string>();
  const fromEntity = entityId.match(/(?:campaign|camp)_?(\d{6,})/i);
  if (fromEntity?.[1]) out.add(fromEntity[1]);
  const fromName = (entityName || '').match(/\b(\d{8,})\b/);
  if (fromName?.[1]) out.add(fromName[1]);
  return [...out];
}

function pickChangeSamples(
  material: SynthesisAlertChangeSample[],
  muteCamps: string[],
): SynthesisAlertChangeSample[] {
  if (muteCamps.length === 0) return material.slice(0, MAX_CHANGE_SAMPLES);
  const overlap = material.filter((c) => c.campaignId != null && muteCamps.includes(c.campaignId));
  const rest = material.filter((c) => c.campaignId == null || !muteCamps.includes(c.campaignId));
  return [...overlap, ...rest].slice(0, MAX_CHANGE_SAMPLES);
}

/**
 * Build alert ↔ reply ↔ change engagements for one website × period.
 * Prefers triangle rules; includes other mutes with Slack pointers in-window.
 * Slack channel may be #_alerts_uat or a client channel (#test-channel is skipped).
 */
export async function fetchPeriodAlertEngagements(
  websiteId: number,
  from: string,
  toExclusive: string,
): Promise<SynthesisPeriodAlertEngagement[]> {
  if (env.SYNTHESIS_SKIP_SLACK_REPLIES === '1') {
    return [];
  }

  const connection = await argosPool.getConnection();
  let muteRows: RowDataPacket[];
  try {
    const like = `site_${websiteId}_%`;
    // Any Slack channel recorded on the mute — UAT, client, or test.
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT id, alert_rule_id, entity_id, entity_name, slack_channel_id, slack_message_ts, updated_at
       FROM alert_mutes
       WHERE entity_id LIKE ?
         AND slack_message_ts IS NOT NULL
         AND slack_channel_id IS NOT NULL
         AND slack_channel_id <> ''
       ORDER BY updated_at DESC
       LIMIT 120`,
      [like],
    );
    muteRows = rows;
  } finally {
    connection.release();
  }

  const fromMs = new Date(`${from}T00:00:00.000Z`).getTime();
  const toMs = new Date(`${toExclusive}T00:00:00.000Z`).getTime();

  const candidates: {
    muteId: number;
    alertRuleId: string;
    entityId: string;
    entityName: string | null;
    slackChannelId: string;
    slackMessageTs: string;
    firedAt: string;
    triangle: boolean;
  }[] = [];

  for (const r of muteRows) {
    const channelId = String(r.slack_channel_id || '');
    // Never use #test-channel — experiments only, not real analyst engagement.
    if (channelId === TEST_CHANNEL_ID) continue;
    const ts = String(r.slack_message_ts || '');
    const firedAt = slackTsToIso(ts);
    if (!firedAt) continue;
    const t = new Date(firedAt).getTime();
    if (t < fromMs || t >= toMs) continue;
    const ruleId = String(r.alert_rule_id || '');
    candidates.push({
      muteId: Number(r.id),
      alertRuleId: ruleId,
      entityId: String(r.entity_id),
      entityName: r.entity_name != null ? String(r.entity_name) : null,
      slackChannelId: channelId,
      slackMessageTs: ts,
      firedAt,
      triangle: TRIANGLE_RULE_IDS.has(ruleId),
    });
  }

  candidates.sort((a, b) => {
    // Prefer triangle, then secondary (often client-channel), then other hygiene.
    const rank = (c: { triangle: boolean; alertRuleId: string }) =>
      c.triangle ? 0 : SECONDARY_RULE_IDS.has(c.alertRuleId) ? 1 : 2;
    const ra = rank(a);
    const rb = rank(b);
    if (ra !== rb) return ra - rb;
    return new Date(b.firedAt).getTime() - new Date(a.firedAt).getTime();
  });
  const selected = candidates.slice(0, MAX_MUTES);

  const engagements: SynthesisPeriodAlertEngagement[] = [];
  for (let i = 0; i < selected.length; i++) {
    const c = selected[i]!;
    if (i > 0) await sleep(SLACK_GAP_MS);

    const replies = await fetchThreadReplies(c.slackChannelId, c.slackMessageTs);
    const replyClass = classifyAlertReply(replies.snippets);
    const windowEnd = addDaysIso(c.firedAt, CHANGE_WINDOW_DAYS);
    let allChanges: SynthesisAlertChangeSample[];
    try {
      allChanges = await fetchChangesInWindow(websiteId, c.firedAt, windowEnd);
    } catch {
      allChanges = [];
    }

    const material = allChanges.filter(isMaterialChange);
    const muteCamps = campaignIdsFromEntity(c.entityId, c.entityName);
    const changeCamps = new Set(
      material.map((ch) => ch.campaignId).filter((x): x is string => Boolean(x)),
    );
    const campaignOverlap = muteCamps.filter((id) => changeCamps.has(id));

    engagements.push({
      muteId: c.muteId,
      alertRuleId: c.alertRuleId,
      alertLabel: alertRuleLabel(c.alertRuleId),
      entityId: c.entityId,
      entityName: c.entityName,
      slackChannelId: c.slackChannelId,
      slackChannelKind: slackChannelKind(c.slackChannelId),
      slackMessageTs: c.slackMessageTs,
      firedAt: c.firedAt,
      triangle: c.triangle,
      replyClass,
      replyCount: replies.snippets.length,
      replySnippets: replies.snippets,
      replyFetchStatus: replies.status === 'ok' ? 'ok' : 'error',
      changeCount: material.length,
      changeCountAll: allChanges.length,
      changeWindowDays: CHANGE_WINDOW_DAYS,
      changeSamples: pickChangeSamples(material, muteCamps),
      campaignOverlap,
    });
  }

  writeCache(websiteId, engagements);
  return engagements;
}
