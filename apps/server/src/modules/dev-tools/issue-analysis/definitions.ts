// apps/server/src/modules/dev-tools/issue-analysis/definitions.ts
//
// What a model is told about each check: its fixed IssueCheckDefinition (read from the check's
// own code), a plain description of the payload fields, which change history is relevant and
// which Merchant Center products to add. Add a profile when a new check starts writing issues;
// a check without one is still analysed, with all change history and no product data.

import type { IssueAnalysisCheckProfile, IssueCheckDefinition, IssueContextCheck } from '@argos/types';
import { listChecks } from '../../checks/core/registry';

/** Google Ads changes that can affect Shopping / PMax serving: campaigns, ad groups, listing groups. */
const SHOPPING_STRUCTURE = ['CAMPAIGN', 'AD_GROUP', 'AD_GROUP_CRITERION', 'ASSET_GROUP', 'ASSET_GROUP_LISTING_GROUP_FILTER'];

const PROFILES: Record<string, IssueAnalysisCheckProfile> = {
  'product_data.gmc_product_disapprovals': {
    payloadNotes: [
      'One issue per Merchant Center account while its Shopping disapprovals are alert-worthy.',
      'payload.countries: per country and channel (online/local) — total products, disapproved products, disapproval rate %, severity.',
      'payload.topIssues: the largest item-level issue codes with the number of products each affects.',
      'payload.disapprovedIssueCodes: every disapproving issue code with its product count.',
      'payload.revenueFromAffectedProducts: conversion value of the disapproved products over the last 30 days (null when unavailable).',
      'payload.baseSeverity / elevatedByRevenue: severity from the rates, and whether revenue at risk raised it.',
      'payload.hasHighPriorityCode: a policy violation code that is always treated as urgent.',
      'Measures: disapproved_products, total_products, disapproval_rate_pct, countries_affected, revenue_at_risk_30d.',
      'issue.firstSeen is when this check first found the problem, not when products were disapproved — the check is new. Use products.onset for when disapprovals actually started.',
    ].join('\n'),
    changeResourceTypes: SHOPPING_STRUCTURE,
    products: 'disapproved',
  },
  'paid_search.empty_product_grouping': {
    payloadNotes: [
      'One issue per Shopping / Performance Max listing group (product group) that matches no eligible products.',
      'payload.kind: "listing_group" for one node, or "item_id_group" for all dead item-ID nodes under one split.',
      'payload.cause: "no_products_matched" (no product in the feed has this value) or "all_products_not_eligible" (products match but none can serve).',
      'payload.path: the listing-group tree path, e.g. custom label and product type values.',
      'payload.isCatchAll: the "everything else" node of a split.',
      'payload.conversionShare: node conversions / account conversions over 30 days (null when metrics were unavailable).',
      'payload.samples / payload.itemIds: products under the node with their status and top item-level issue; products.examples has their Merchant Center history.',
      'payload.source: "shopping" (Standard Shopping ad group) or "pmax" (Performance Max asset group).',
      'issue.firstSeen is when this check first found the problem; the check is new, so the problem may be older.',
    ].join('\n'),
    changeResourceTypes: SHOPPING_STRUCTURE,
    products: 'listed',
  },
  'product_data.feed_product_type_delimiters': {
    payloadNotes: [
      'One issue per Merchant Center account while any product has a product_type starting or ending with ">" (Feed Quality Check rule "product-type-delimiters"), from the BigQuery export snapshot on payload.snapshotDate. A leading or trailing ">" means an empty tier: the value was built by joining fields and one of them was empty.',
      'payload.patterns: affected values grouped by where the empty tier is and the first real tier, e.g. \'starts with ">" · first tier "Other"\'. One dominant pattern usually means one template or transformer builds them all.',
      'payload.samples: up to 50 affected products with the product_type value as sent (value) and title.',
      'Where product_type is built matters: the source platform (e.g. a Shopify category path), a feed file, or a Feed Data Tool transformer that concatenates fields — feedPipeline.transformersChanged shows the rules, including ones that set product_type.',
      'Impact: product_type drives Shopping / PMax product groups and custom segmentation; a broken tier puts products in the wrong group. Google does not flag it itself.',
      'Measures: affected_products, total_products, affected_pct.',
      'issue.firstSeen is when this check first found the problem; the check is new, so the problem may be much older.',
    ].join('\n'),
    changeResourceTypes: [],
    products: 'listed',
  },
  'paid_search.account_not_enabled': {
    payloadNotes: [
      'One issue per Google Ads account that Google has set to CANCELED, SUSPENDED or CLOSED, read from the manager account (customer_client.status). Nothing on the account serves.',
      'payload.status / statusValue: the account status word and its enum number.',
      'payload.campaignsStopped: campaigns whose own status is ENABLED, i.e. what would be serving; null when the account refused the direct query (countUnavailableReason says why — common on cancelled accounts).',
      'payload.firstSeenNotEnabled: the date this check first saw the account stopped. The API does not carry the suspension reason; a person has to read the notice in Google Ads.',
      'payload.websites: every website the account serves. One reinstatement fixes all of them.',
      'Google cancels long-idle accounts on its own, and a client may close an account deliberately; Argos cannot tell intent from the API.',
      'Severity: critical when the stopped-campaign count was read, high when the account refused the count.',
      'Measures: days_not_enabled (since first_seen, 1 on the opening run), campaigns_stopped (absent when unread).',
    ].join('\n'),
    // Account status changes are not in change_event; campaign changes show what was running before.
    changeResourceTypes: ['CAMPAIGN', 'CAMPAIGN_BUDGET'],
    products: null,
  },
  'paid_search.advertiser_verification_incomplete': {
    payloadNotes: [
      'One issue per Google Ads account where Google requires advertiser identity verification and it is not done: status PENDING_USER_ACTION (the client has not started) or FAILURE (Google rejected the submission). Only the client can complete it.',
      'payload.deadline: Google’s completion deadline as returned (account-local time), or null when none is set; deadlineNote explains a missing or unreadable one.',
      'payload.actionUrl: where the client completes verification.',
      'payload.websites: every website the account serves.',
      'The API only answers for accounts on monthly invoicing; card-billed accounts are never checked, so absence of an issue elsewhere is not evidence of compliance.',
      'Severity: high when Google rejected the submission or the deadline is 14 days away or less (overdue included); medium when it is further off or Google set none.',
      'Measures: days_until_deadline (calendar days, negative when overdue, absent with no deadline), days_open (since first_seen, 1 on the opening run).',
    ].join('\n'),
    // Verification is outside Google Ads change history.
    changeResourceTypes: [],
    products: null,
  },
  'paid_search.cpc_spike': {
    payloadNotes: [
      'One issue per enabled non-Performance Max Google Ads campaign whose cost per click over the last 7 days (payload.windowStart–windowEnd, ending yesterday UTC) is at least 30% above its prior 30-day baseline (from payload.baselineStart), on at least 100 clicks, and at least 1.645 standard deviations above the baseline daily CPC (payload.zScore; null = fewer than 7 baseline days with clicks, so the test was skipped; 999 = flat baseline).',
      'payload.cpcCurrent / cpcBaseline / cpcChangePct; payload.extraSpend7d = what the detection clicks cost above the baseline price.',
      'payload.vpcCurrent / vpcBaseline / vpcChangePct: revenue per click. Steady VPC with rising CPC = auction/bid story; falling VPC = revenue side (landing page, pricing, tracking) — do not recommend a bid change then.',
      'payload.trend: first two days vs last two of the window (rising / recovering / stable); payload.consecutiveDaysElevated: trailing days more than 30% above baseline.',
      'payload.cos / targetCos / cosRatio are fractions (0.05 = 5%). targetSource "label" = matched reporting_ label tier (payload.tierName); "blended" = average of every tier on the site (a labelling gap); null = no target.',
      'payload.lagAdjusted: recent revenue was grossed up by conversion_lag_automation factors; false = unadjusted, which overstates cost of sale. payload.cosUnavailableReason set = targets or lag unreadable, severity forced low.',
      'payload.isBrandCampaign (by name): a brand CPC rise often means a competitor bidding on the brand.',
      'A campaign with very few baseline days (zScore null) may simply be new; treat a spike there with caution.',
      'Severity: high = CPC ≥ +50% and COS ≥ 1.5× target; medium = COS above target; low = COS ≥ 0.8× target or no target/revenue.',
      'Measures: extra_spend_7d, cpc_change_pct, cos_ratio (absent without revenue/target), vpc_change_pct (absent when a window earned nothing).',
      'The baseline rolls: a persisting spike is absorbed and the issue closes with nothing fixed. issue.firstSeen is when this check first saw it; the check is new.',
    ].join('\n'),
    changeResourceTypes: ['CAMPAIGN', 'CAMPAIGN_BUDGET', 'AD_GROUP', 'AD_GROUP_CRITERION', 'AD_GROUP_BID_MODIFIER', 'CAMPAIGN_CRITERION'],
    products: null,
  },
  'paid_search.duplicate_reporting_label': {
    payloadNotes: [
      'One issue per Google Ads account where at least one ENABLED campaign carries two or more labels starting "reporting_" (case-sensitive). Each campaign should carry exactly one: it names the COS tier, and every cost-of-sale alert groups spend by it. Two labels put the campaign in two tiers, so tier totals are wrong, and no alert reports an error.',
      'payload.campaigns: the ENABLED campaigns at fault, each with campaignId, campaignName, status, reportingLabels (full names) and spend30d (account currency; null when the cost read failed — spendUnavailableReason says why).',
      'payload.inactiveCampaigns: paused or removed campaigns that also carry duplicates. Not the issue, but resuming one adds it.',
      'payload.labelReaders: alerts and screens known to read reporting_ labels; their tier numbers were distorted while this was open.',
      'The fix is a label edit: keep the label for the tier the campaign belongs to (the campaign name usually says) and remove the other reporting_ label(s). Never remove non-reporting labels.',
      'Label edits are not in Google Ads change history, so who added the second label cannot be shown.',
      'Measures: duplicate_campaign_count (ENABLED campaigns, 1 or more), affected_spend_30d (their combined 30-day cost; absent when unread, 0 when they have not spent).',
      'issue.firstSeen is when this check first found the problem; the check is new, so the labels may have been doubled long before.',
    ].join('\n'),
    changeResourceTypes: ['CAMPAIGN'],
    products: null,
  },
  'paid_search.duplicate_reporting_label_microsoft': {
    payloadNotes: [
      'One issue per Microsoft Ads account where at least one Active campaign carries two or more reporting_ labels, read from Campaign Management v13 (every campaign, no date window). Its spend is counted under more than one tier by every cost-of-sale alert grouping by reporting_ label.',
      'payload.campaigns: the Active campaigns with duplicates — id, name, Microsoft status, every reporting_ label (HTML-decoded), spend30d.',
      'payload.inactiveCampaigns: non-Active campaigns with duplicates (Paused, BudgetPaused, BudgetAndManualPaused, Suspended). They do not raise the issue; BudgetPaused ones can still spend once budget frees up. Resuming any adds it to the issue.',
      'payload.campaignsChecked: campaigns read on the account. payload.spendUnavailableReason: why spend30d is null (the run was partial).',
      'payload.websites: every website the account serves.',
      'The campaign name usually says which tier is right. Microsoft keeps no change history Argos can read, so who added the second label is unknown.',
      'Measures: duplicate_campaign_count (Active campaigns only, 1 or more), affected_spend_30d (sum of their Last30Days spend; absent on a partial run).',
    ].join('\n'),
    // Microsoft Ads has no change history in Argos.
    changeResourceTypes: [],
    products: null,
  },
  'paid_search.conflicting_negative_keywords_google': {
    payloadNotes: [
      'One issue per enabled keyword in an [SB] campaign × each negative keyword in scope whose text matches it (ad group negative, campaign negative, or a shared negative list attached to the campaign).',
      'payload.positive: the keyword — text, matchType (EXACT/PHRASE/BROAD), ad group and campaign ids and names, resourceName (= entityId).',
      'payload.negative: the matching negative — text, matchType, level ("ad_group" | "campaign" | "shared_set"), sharedSetId/sharedSetName for lists, resourceName (= discriminator).',
      'The rule compares keyword text to keyword text, never search queries. It does NOT prove the keyword is blocked: negatives do not match close variants, so many matched keywords keep serving.',
      'payload.impressions30d / servedLastDay / windowLastDay: the keyword’s own traffic over LAST_30_DAYS and whether it served on the window’s last day. Serving means the overlap is not stopping it; zero means tidy-up.',
      'A negative from a shared list applies to every campaign the list is attached to; a broad single-word list negative catching a long-tail keyword is usually fixed on the keyword, not the list.',
      'Measures: impressions_30d (primary; medium when > 0, low when 0), conflicts_on_account.',
      'issue.firstSeen is when this check first found the overlap; the check is new, so it may be older.',
    ].join('\n'),
    changeResourceTypes: ['AD_GROUP_CRITERION', 'CAMPAIGN_CRITERION', 'SHARED_SET', 'CAMPAIGN_SHARED_SET', 'CAMPAIGN', 'AD_GROUP'],
    products: null,
  },
  'paid_search.campaign_without_negative_list_google': {
    payloadNotes: [
      'One issue per ENABLED [SB] Google Ads campaign with no enabled shared NEGATIVE_KEYWORDS list attached (campaign_shared_set). Demand Gen and COS-exempt tiers ("[SB] Tier NoCOS:" / "[SB] Tier ExCOS…:") are not checked.',
      'Only whether a list is attached is tested; the list contents are never read, so a campaign attached to an empty list passes.',
      'payload.campaignId / campaignName / channelType (AdvertisingChannelType name, e.g. SEARCH, PERFORMANCE_MAX).',
      'payload.negativeListsAvailable: names of the enabled negative keyword lists the account owns. Usually the fix is attaching one of these; an empty list means one has to be created first.',
      'payload.cost30d: campaign spend over the last 30 days, in the account currency.',
      'A list may have been detached recently: look for CAMPAIGN_SHARED_SET changes on this campaign.',
      'Measures: cost_30d (primary; severity high at 1,000 or more), negative_lists_available.',
      'issue.firstSeen is when this check first found the problem; the check is new, so the problem may be older.',
    ].join('\n'),
    changeResourceTypes: ['CAMPAIGN_SHARED_SET', 'SHARED_SET', 'CAMPAIGN'],
    products: null,
  },
};

const DEFAULT_PROFILE: IssueAnalysisCheckProfile = { payloadNotes: '', changeResourceTypes: null, products: null };

function allDefinitions(): IssueCheckDefinition[] {
  return listChecks().map((check) => check.meta.issue);
}

export function checkProfile(checkKey: string): IssueAnalysisCheckProfile {
  return PROFILES[checkKey] ?? DEFAULT_PROFILE;
}

export function describeCheck(checkKey: string): IssueContextCheck | null {
  const definition = allDefinitions().find((d) => d.checkKey === checkKey);
  if (!definition) return null;
  return {
    checkKey: definition.checkKey,
    module: definition.module,
    area: definition.area,
    issueClass: definition.issueClass,
    grain: definition.grain,
    sourceSystem: definition.sourceSystem,
    primaryMeasureKey: definition.primaryMeasureKey,
    nextStep: definition.nextStep,
    payloadNotes: checkProfile(checkKey).payloadNotes,
  };
}
