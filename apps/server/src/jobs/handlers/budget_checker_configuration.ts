// apps/server/src/jobs/handlers/budget_checker_configuration.ts
// Budget pacing analysis and Slack alerting for ALL accounts
import { Request, Response } from 'express';
import { GoogleAdsApi } from 'google-ads-api';
import axios from 'axios';
import env from '../../config/env';
import { logJobExecution } from '../utils/jobLogger';
import { isJobEnabled } from '../utils/jobUtils';
import argosPool from '../../config/database';
import { decodeRollback } from '../../utils/rollBackDaysConvertor';

// Configuration
const CONFIG = {
  // Script behavior
  isLive: true, // true in production
  testAccounts: ['529-965-1833', '899-711-9949'], // Test account IDs for preview runs
  threshold: 0.1, // +/- 10% of target is "on target"

  // Google Ads API credentials (from environment)
  googleAds: {
    developer_token: env.GOOGLE_ADS_DEVELOPER_TOKEN,
    client_id: env.GOOGLE_ADS_CLIENT_ID,
    client_secret: env.GOOGLE_ADS_CLIENT_SECRET,
    refresh_token: env.GOOGLE_ADS_REFRESH_TOKEN,
    login_customer_id: env.GOOGLE_ADS_LOGIN_CUSTOMER_ID?.replace(/-/g, ''), // Remove hyphens
  },

  // Slack configuration
  slackSandboxUrl: env.SLACK_JOBS_TEST_WEBHOOK_URL,
  emptyTag: '<@U4BJZP73M>', // Fallback user to tag
};

// Interfaces
interface AccountConfig {
  budget: number;
  siteId: string;
  clientName: string;
  includeInAlerts: boolean;
  siteName: string;
  slack_url: string;
  slack_tag: string;
  bing_ads_id?: string;
  bing_budget?: number;
  bing_end_date?: string;
}

interface PacingData {
  MTDCost: number;
  recentPace: number;        // avg daily spend over last 7 complete days ($0-filled)
  priorPace: number;         // avg daily spend over the 7 days before that
  trendPct: number | null;   // recentPace/priorPace - 1; null when prior week ≈ $0
  dayCount: number;          // days elapsed this month (1st → yesterday)
}

interface ProcessResult {
  accountId: string;
  status: string;
  error?: string;
}

// Helper functions
const numericalize = (val: any): number => parseFloat(String(val || '0').replace(/,/g, '')) || 0;

const money = (val: number): string => '$' + Math.round(val).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");

const getPercentDiff = (current: number, target: number): string => {
  if (target === 0) return 'N/A';
  const diff = current - target;
  const sign = diff > 0 ? '+' : '-';
  const ratio = Math.abs(diff) / target;
  return `${sign}${(ratio * 100).toFixed(0)}%`;
};

const getCurrentMonthName = (): string => new Date().toLocaleString('en-US', { month: 'long' });

const getDaysInMonth = (date: Date = new Date()): number => new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();

// Week-over-week "steady" tolerance for the trend label (independent of CONFIG.threshold).
const TREND_STEADY_BAND = 0.10;

// Local-date → 'YYYY-MM-DD' (matches Google Ads segments.date string form).
function toYMD(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

// `count` date strings ending at (end - skip days), walking backwards.
// windowDates(yesterday, 7)    -> last 7 days incl. yesterday
// windowDates(yesterday, 7, 7) -> the 7 days before that
function windowDates(end: Date, count: number, skip = 0): string[] {
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    const d = new Date(end);
    d.setDate(end.getDate() - skip - i);
    out.push(toYMD(d));
  }
  return out;
}

// Core pacing math shared by Google and Bing.
// `end` is the last COMPLETE day (yesterday). `dailyCosts` maps 'YYYY-MM-DD' -> spend.
function computePacing(dailyCosts: Map<string, number>, end: Date): PacingData {
  const firstOfMonth = new Date(end.getFullYear(), end.getMonth(), 1);
  const firstOfMonthYMD = toYMD(firstOfMonth);

  // MTD = spend on dates >= first of month (string compare is safe for YYYY-MM-DD).
  let MTDCost = 0;
  for (const [dateStr, cost] of dailyCosts.entries()) {
    if (dateStr >= firstOfMonthYMD) MTDCost += cost;
  }

  // Earliest observed date → proxy for "account start", so brand-new accounts
  // divide by days that could have spent, not a full 7.
  let firstSeen: string | null = null;
  for (const dateStr of dailyCosts.keys()) {
    if (firstSeen === null || dateStr < firstSeen) firstSeen = dateStr;
  }

  const recentDates = windowDates(end, 7, 0);   // yesterday ... yesterday-6
  const priorDates = windowDates(end, 7, 7);    // yesterday-7 ... yesterday-13

  const sum = (dates: string[]) => dates.reduce((s, ds) => s + (dailyCosts.get(ds) ?? 0), 0);
  const validCount = (dates: string[]) =>
    firstSeen === null ? 0 : dates.filter((ds) => ds >= firstSeen!).length;

  const recentDivisor = validCount(recentDates);
  const priorDivisor = validCount(priorDates);
  const recentPace = recentDivisor > 0 ? sum(recentDates) / recentDivisor : 0;
  const priorPace = priorDivisor > 0 ? sum(priorDates) / priorDivisor : 0;

  const EPS = 0.005;
  const trendPct = priorPace > EPS ? recentPace / priorPace - 1 : null;

  // dayCount = days elapsed this month (1st → yesterday), clamped at 0 (0 on the 1st).
  const msPerDay = 1000 * 60 * 60 * 24;
  const dayCount = Math.max(0, Math.floor((end.getTime() - firstOfMonth.getTime()) / msPerDay) + 1);

  return { MTDCost, recentPace, priorPace, trendPct, dayCount };
}

// Human-readable trend annotation for the Actuals line.
function trendLabel(p: PacingData): string {
  if (p.recentPace === 0) return 'no recent spend';
  if (p.trendPct === null) return '⚡ new/ramping';
  if (Math.abs(p.trendPct) <= TREND_STEADY_BAND) return '→ steady';
  const n = Math.round(Math.abs(p.trendPct) * 100);
  return p.trendPct > 0 ? `↑ up ${n}%` : `↓ down ${n}%`;
}

/**
 * Builds the complete account configuration
 * Now fetches budgets from the account_monthly_budgets table for the current month.
 */
async function getAccountConfiguration(): Promise<Map<string, AccountConfig>> {
  console.log('Building account configuration from database...');

  const accounts = new Map<string, AccountConfig>();

  // Calculate current month start date (YYYY-MM-01) for the query.
  // Use local-date formatting (toYMD) — NOT toISOString(), which shifts the
  // date back a day in positive-UTC-offset timezones and breaks the exact
  // DATE match against account_monthly_budgets.month.
  const now = new Date();
  const currentMonthStr = toYMD(new Date(now.getFullYear(), now.getMonth(), 1));
  
  console.log(`Fetching budgets for month: ${currentMonthStr}`);

  try {
    console.log('Fetching account configuration from database...');
    
    // Updated Query:
    // 1. Removed Join to cos_targets
    // 2. Added Join to account_monthly_budgets (alias amb_g) for Google Budgets
    // 3. Added Join to account_monthly_budgets (alias amb_m) for Microsoft Budgets
    const query = `
      SELECT 
        ga.id as account_id,
        c.name as client_name,
        c.include_in_alerts,
        ga.site_id,
        ga.am_name,
        w.name as website_name,
        gmc.slack_am_tag,
        w.slack_webhook,
        amb_g.budget_amount as budget,
        amb_m.budget_amount as bing_budget,
        ba.id as bing_ads_id,
        ba.end_date as bing_end_date
      FROM google_accounts ga
      LEFT JOIN gmc_accounts gmc ON ga.gmc_id = gmc.merchant_id
      LEFT JOIN websites w ON ga.site_id = w.id
      LEFT JOIN clients c on w.client_id = c.id
      LEFT JOIN bing_accounts ba ON ga.site_id = ba.site_id
      
      LEFT JOIN account_monthly_budgets amb_g 
        ON ga.id = amb_g.account_id 
        AND amb_g.channel = 'google' 
        AND amb_g.month = ?
      
      LEFT JOIN account_monthly_budgets amb_m 
        ON ba.id = amb_m.account_id 
        AND amb_m.channel = 'microsoft' 
        AND amb_m.month = ?
      WHERE ga.id IS NOT NULL 
        AND ga.site_id IS NOT NULL
        AND c.status = 'active';
    `;

    // Pass the current month string twice (once for each join)
   const [rows] = await argosPool.execute(query, [currentMonthStr, currentMonthStr] as any[]);
    const accountData = rows as any[];

    console.log(`Found ${accountData.length} account configurations in database`);

    for (const row of accountData) {
      const accountId = row.account_id?.toString().replace(/-/g, '') || '';
      const clientName = row.client_name?.toString() || '';
      const includeInAlerts = row.include_in_alerts;
      const siteId = row.site_id?.toString() || '';
      const siteName = row.website_name?.toString() || '';
      const amName = row.am_name?.toString() || '';
      const slackTag = row.slack_am_tag?.toString() || CONFIG.emptyTag;
      const slackWebhook = row.slack_webhook?.toString() || '';
      
      // Budget comes from the new columns
      const budget = numericalize(row.budget || 0);
      const bingBudget = numericalize(row.bing_budget || 0);
      
      const bingAdsId = row.bing_ads_id?.toString() || '';
      const bingEndDate = row.bing_end_date?.toString() || '';

      if (accountId && siteId) {
        // Only log if we found a budget, to reduce noise, or if it's a specific test
        if (budget > 0 || bingBudget > 0) {
            console.log(`Configuring account: ${accountId} (Site ID: ${siteId})`);
            console.log(`  - AM: ${amName}`);
            console.log(`  - Google Budget: ${budget} (Month: ${currentMonthStr})`);
            console.log(`  - Bing Budget: ${bingBudget} (Month: ${currentMonthStr})`);
        }

        accounts.set(accountId, {
          budget: budget,
          siteId: siteId,
          clientName: clientName,
          includeInAlerts: includeInAlerts,
          siteName: siteName,
          slack_url: slackWebhook,
          slack_tag: slackTag,
          bing_ads_id: bingAdsId || undefined,
          bing_budget: bingBudget || undefined,
          bing_end_date: bingEndDate || undefined,
        });
      } else {
        console.log(`Skipping invalid account data: accountId=${accountId}, siteId=${siteId}`);
      }
    }

    console.log(`Loaded and configured ${accounts.size} accounts from database.`);
    return accounts;

  } catch (error) {
    console.error('Error building account configuration from database:', error);
    throw error;
  }
}

async function getBingPacingData(bingAdsId: string, startDate?: string, endDate?: string): Promise<PacingData> {
  const today = new Date();
  const defaultYesterday = new Date(today);
  defaultYesterday.setDate(today.getDate() - 1);
  const end = endDate ? new Date(endDate) : defaultYesterday;
  const firstOfMonth = new Date(end.getFullYear(), end.getMonth(), 1);
  const msPerDay = 1000 * 60 * 60 * 24;
  const fourteenBack = new Date(end.getTime() - 13 * msPerDay);
  const fetchStart = fourteenBack < firstOfMonth ? fourteenBack : firstOfMonth;
  const startDateStr = startDate && new Date(startDate) < fetchStart ? startDate.split('T')[0] : toYMD(fetchStart);
  const endDateStr = toYMD(end);

  try {
   const bingAdsService = new (await import('../../modules/dev-tools/bing-ads-api/service.js')).BingAdsApiService();
    
    const result = await bingAdsService.getCampaignPerformance(
      bingAdsId,
      startDateStr,
      endDateStr
    );

    if (!result.success || !result.data) {
      console.log(`No Bing data available for account ${bingAdsId}`);
      return computePacing(new Map<string, number>(), end);
    }

    // Parse CSV data
    const lines = result.data.split(/\r?\n/);
    let headerIndex = -1;

    for (let i = 0; i < lines.length; i++) {
      if (lines[i]!.trim().startsWith('"TimePeriod"')) {
        headerIndex = i;
        break;
      }
    }

    if (headerIndex === -1) {
      return computePacing(new Map<string, number>(), end);
    }

    const headers = lines[headerIndex]!.replace(/"/g, '').split(',');
    const dailyCosts = new Map<string, number>();

    for (let i = headerIndex + 1; i < lines.length; i++) {
      const trimmedLine = lines[i]!.trim();
      if (trimmedLine.startsWith('"@') || trimmedLine.startsWith('©') || trimmedLine === '') continue;

      const values = parseCsvRow(trimmedLine);
      if (values.length === headers.length) {
        const dateIndex = headers.indexOf('TimePeriod');
        const spendIndex = headers.indexOf('Spend');
        
        if (dateIndex !== -1 && spendIndex !== -1) {
          const date = values[dateIndex];
          const spend = Number(values[spendIndex]?.replace(/,/g, '') || 0);
          
          if (date) {
            if (dailyCosts.has(date)) {
              dailyCosts.set(date, dailyCosts.get(date)! + spend);
            } else {
              dailyCosts.set(date, spend);
            }
          }
        }
      }
    }

    return computePacing(dailyCosts, end);
  } catch (error) {
    console.error(`Error fetching Bing pacing data for ${bingAdsId}:`, error);
    return computePacing(new Map<string, number>(), end);
  }
}

// Helper function to parse CSV rows
function parseCsvRow(rowString: string): string[] {
  const values: string[] = [];
  let currentVal = '';
  let inQuotes = false;

  for (let i = 0; i < rowString.length; i++) {
    const char = rowString[i];

    if (char === '"') {
      inQuotes = !inQuotes;
    } else if (char === ',' && !inQuotes) {
      values.push(currentVal);
      currentVal = '';
    } else {
      currentVal += char;
    }
  }
  values.push(currentVal);

  return values;
}


async function getPacingData(customer: any, startDate?: string, endDate?: string): Promise<PacingData> {
  const today = new Date();
  const defaultYesterday = new Date(today);
  defaultYesterday.setDate(today.getDate() - 1);

  const end = endDate ? new Date(endDate) : defaultYesterday;
  const firstOfMonth = new Date(end.getFullYear(), end.getMonth(), 1);

  // Widen the fetch so the prior-7-day window is covered even early in the month.
  const msPerDay = 1000 * 60 * 60 * 24;
  const fourteenBack = new Date(end.getTime() - 13 * msPerDay);
  const fetchStart = fourteenBack < firstOfMonth ? fourteenBack : firstOfMonth;
  const startDateStr = startDate && new Date(startDate) < fetchStart ? startDate.split('T')[0] : toYMD(fetchStart);
  const endDateStr = toYMD(end);

  const query = `
    SELECT segments.date, metrics.cost_micros
    FROM customer
    WHERE segments.date BETWEEN '${startDateStr}' AND '${endDateStr}'
    ORDER BY segments.date DESC
  `;

  const report = await customer.query(query);
  const dailyCosts = new Map<string, number>();
  for (const row of report) {
    const cost = (row.metrics.cost_micros || 0) / 1000000;
    const dateStr = row.segments.date;
    dailyCosts.set(dateStr, (dailyCosts.get(dateStr) ?? 0) + cost);
  }

  return computePacing(dailyCosts, end);
}

/**
 * Core logic for processing a single account and sending a Slack alert.
 */

async function processAccount(adsClient: GoogleAdsApi, accountId: string, accountConfig: AccountConfig, startDate?: string, endDate?: string): Promise<ProcessResult> {
  try {
    console.log(`Processing account: ${accountId} (Site ID: ${accountConfig.siteId})`);
    const customer = adsClient.Customer({
      customer_id: accountId.replace(/-/g, ''),
      login_customer_id: CONFIG.googleAds.login_customer_id!,
      refresh_token: CONFIG.googleAds.refresh_token!
    });

    // Get Google Ads data
    const googleData = await getPacingData(customer, startDate, endDate);
    const daysLeft = getDaysInMonth() - googleData.dayCount;
    const googleExpectedCost = googleData.MTDCost + (daysLeft * googleData.recentPace);
    const googleBudget = accountConfig.budget;

    // Check if we should process Bing data
    const hasBingAccount = accountConfig.bing_ads_id && 
                          accountConfig.bing_budget && 
                          accountConfig.bing_budget > 0;
    
    let bingActive = false;
    if (hasBingAccount && accountConfig.bing_end_date) {
      const bingEndDate = new Date(accountConfig.bing_end_date);
      const today = new Date();
      bingActive = bingEndDate >= today;
    } else if (hasBingAccount && !accountConfig.bing_end_date) {
      bingActive = true;
    }

    let bingData: PacingData | null = null;
    let bingExpectedCost = 0;
    let bingBudget = 0;

    if (hasBingAccount && bingActive) {
      console.log(`Processing Bing account: ${accountConfig.bing_ads_id}`);
      bingData = await getBingPacingData(accountConfig.bing_ads_id!, startDate, endDate);
      bingExpectedCost = bingData.MTDCost + (daysLeft * bingData.recentPace);
      bingBudget = accountConfig.bing_budget || 0;
    }

    // The context line is labeled "Website:", so show the website (site) name,
    // falling back to the client name only if the site name is missing.
    const name = accountConfig.siteName || accountConfig.clientName;
    
    // Calculate totals
    const totalBudget = googleBudget + bingBudget;
    const totalMTDCost = googleData.MTDCost + (bingData?.MTDCost || 0);
    const totalExpectedCost = googleExpectedCost + bingExpectedCost;

    let slackMessage: any;

    if (googleBudget > 0 || bingBudget > 0) {
      // Build status messages for each platform
      const googleBudgetLeft = googleBudget - googleData.MTDCost;
      const googleTargetPace = daysLeft > 0 ? googleBudgetLeft / daysLeft : 0;
      const googleBudgetCompare = googleBudget > 0 ? (googleExpectedCost - googleBudget) / googleBudget : 0;
      const googleBudgetDiffPercent = getPercentDiff(googleExpectedCost, googleBudget);
      const googleBudgetDiffNumber = googleExpectedCost - googleBudget;

      let googleStatus = `🟢 On track within budget by: (${googleBudgetDiffPercent} | ${money(googleBudgetDiffNumber)})`;
      if (googleData.MTDCost === 0) {
        googleStatus = `⛔ No spend activity yet`;
      } else if (googleBudgetCompare > CONFIG.threshold) {
        googleStatus = `🔴 Ahead of budget by: (${googleBudgetDiffPercent} | ${money(googleBudgetDiffNumber)})`;
      } else if (googleBudgetCompare < -1 * CONFIG.threshold) {
        googleStatus = `🔴 Behind budget by: (${googleBudgetDiffPercent} | ${money(googleBudgetDiffNumber)})`;
      }

      let bingStatus = '';
      let bingBudgetLeft = 0;
      let bingTargetPace = 0;
      let bingBudgetDiffPercent = '';
      let bingBudgetDiffNumber = 0;

      if (bingData && bingBudget > 0) {
        bingBudgetLeft = bingBudget - bingData.MTDCost;
        bingTargetPace = daysLeft > 0 ? bingBudgetLeft / daysLeft : 0;
        const bingBudgetCompare = (bingExpectedCost - bingBudget) / bingBudget;
        bingBudgetDiffPercent = getPercentDiff(bingExpectedCost, bingBudget);
        bingBudgetDiffNumber = bingExpectedCost - bingBudget;

        bingStatus = `🟢 On track within budget by: (${bingBudgetDiffPercent} | ${money(bingBudgetDiffNumber)})`;
        if (bingData.MTDCost === 0) {
          bingStatus = `⛔ No spend activity yet`;
        } else if (bingBudgetCompare > CONFIG.threshold) {
          bingStatus = `🔴 Ahead of budget by: (${bingBudgetDiffPercent} | ${money(bingBudgetDiffNumber)})`;
        } else if (bingBudgetCompare < -1 * CONFIG.threshold) {
          bingStatus = `🔴 Behind budget by: (${bingBudgetDiffPercent} | ${money(bingBudgetDiffNumber)})`;
        }
      }

      // Determine overall status
      const totalBudgetCompare = totalBudget > 0 ? (totalExpectedCost - totalBudget) / totalBudget : 0;
      let overallContext = '';
      if (totalBudgetCompare > 2 * CONFIG.threshold) {
        overallContext = "Significant overspend requires urgent review.";
      } else if (totalBudgetCompare < -2 * CONFIG.threshold) {
        overallContext = "Underspend may risk not fully utilizing allocated budget.";
      }
      if (totalMTDCost === 0) {
        overallContext = "Campaign not yet spending – check campaign activation or pacing issues.";
      }

      // Build Slack message blocks
      const blocks: any[] = [
        {
          type: 'section',
          text: {
            type: 'mrkdwn',
            text: `*Budget Alert (${getCurrentMonthName()})*\n\n`,
          },
        },
        {
          type: 'section',
          text: {
            type: 'mrkdwn',
            text: `*Google Ads*\n${googleStatus}\n`,
          },
        },
      ];

      // Add Bing section if exists
      if (bingData && bingBudget > 0) {
        blocks.push({
          type: 'section',
          text: {
            type: 'mrkdwn',
            text: `*Bing Ads*\n${bingStatus}\n`,
          },
        });
      }

      // Targets section
      let targetsText = `🎯 *Targets*\n(Google Ads) Budget: *${money(googleBudget)}* | Target Pace: *${money(googleTargetPace)}/day*\n`;
      if (bingData && bingBudget > 0) {
        targetsText += `(Bing Ads) Budget: *${money(bingBudget)}* | Target Pace: *${money(bingTargetPace)}/day*\n`;
      }
      
      blocks.push({
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: targetsText,
        },
      });

      // Actuals section
      let actualsText = `📊 *Actuals*\n(Google Ads) MTD Spend: *${money(googleData.MTDCost)}* | 7-day avg: *${money(googleData.recentPace)}/day* (${trendLabel(googleData)})\n`;
      if (bingData && bingBudget > 0) {
        actualsText += `(Bing Ads) MTD Spend: *${money(bingData.MTDCost)}* | 7-day avg: *${money(bingData.recentPace)}/day* (${trendLabel(bingData)})\n`;
      }

      blocks.push({
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: actualsText,
        }
      });

      // Forecast section
      let forecastText = `🔍 *Forecast*\n(Google Ads) Projected EoM Cost: *${money(googleExpectedCost)}*\n`;
      if (bingData && bingBudget > 0) {
        forecastText += `(Bing Ads) Projected EoM Cost: *${money(bingExpectedCost)}*\n`;
      }

      blocks.push({
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: forecastText,
        }
      });

      // Total budget section (only if both platforms exist)
      if (bingData && bingBudget > 0) {
        blocks.push({
          type: 'section',
          text: {
            type: 'mrkdwn',
            text: `💰 *Total Budget: ${money(totalBudget)}*`,
          }
        });
      }

      // Context section
      blocks.push({
        type: 'context',
        elements: [
          {
            type: 'mrkdwn',
            text: `Website: *${name}*. ${overallContext}\nOn track = within +/- 10% of budget.\n7-day avg = Average daily spend over the last 7 complete calendar days (weekends included). Projected EoM = Spend so far + (7-day avg × days left). Trend ↑↓ compares the last 7 days to the previous 7, but does not change the projection.`,
          },
        ],
      });

      blocks.push({
        type: 'divider',
      });

      slackMessage = { blocks };

    } else {
      // No budget set - reporting only
      if (googleData.MTDCost > 0 || (bingData && bingData.MTDCost > 0)) {
        const blocks: any[] = [
          {
            type: 'section',
            text: {
              type: 'mrkdwn',
              text: `*Budget Alert (${getCurrentMonthName()})*\n${'No budget set - reporting actual spend only'}\n\n`,
            },
          },
        ];

        // Actuals
        let actualsText = `📊 *Actuals*\n(Google Ads) MTD Spend: *${money(googleData.MTDCost)}* | 7-day avg: *${money(googleData.recentPace)}/day* (${trendLabel(googleData)})\n`;
        if (bingData && bingData.MTDCost > 0) {
          actualsText += `(Bing Ads) MTD Spend: *${money(bingData.MTDCost)}* | 7-day avg: *${money(bingData.recentPace)}/day* (${trendLabel(bingData)})\n`;
        }

        blocks.push({
          type: 'section',
          text: {
            type: 'mrkdwn',
            text: actualsText,
          }
        });

        // Forecast
        let forecastText = `🔍 *Forecast*\n(Google Ads) Projected EoM Cost: *${money(googleExpectedCost)}*\n`;
        if (bingData && bingData.MTDCost > 0) {
          forecastText += `(Bing Ads) Projected EoM Cost: *${money(bingExpectedCost)}*\n`;
        }

        blocks.push({
          type: 'section',
          text: {
            type: 'mrkdwn',
            text: forecastText,
          }
        });

        blocks.push({
          type: 'context',
          elements: [
            {
              type: 'mrkdwn',
              text: `Website: *${name}*. No budget target has been set for this account.\n7-day avg = Average daily spend over the last 7 complete calendar days (weekends included). Projected EoM = Spend so far + (7-day avg × days left). Trend ↑↓ compares the last 7 days to the previous 7, but does not change the projection.`,
            },
          ],
        });

        blocks.push({
          type: 'divider',
        });

        slackMessage = { blocks };
      } else {
        return { accountId, status: 'NO_SLACK_MESSAGE', error: 'No data to report' };
      }
    }

    // Send Slack message to the account's configured webhook
    const slackUrl = accountConfig.slack_url;
    await axios.post(slackUrl, slackMessage, {
      headers: { 'Content-Type': 'application/json' },
      timeout: 10000
    });

    return { accountId, status: 'OK' };

  } catch (error) {
    console.error(`Failed to process account ${accountId}:`, error);
    return {
      accountId,
      status: 'FAILED',
      error: error instanceof Error ? error.message : 'Unknown error'
    };
  }
}







/**
 * Main job handler function.
 */
export async function budgetCheckerConfigurationHandler(req: Request, res: Response): Promise<Response> {
  console.log('🚀 Starting Budget Checker Configuration job...');

  const { startDate, endDate } = decodeRollback('month');

  const status = await isJobEnabled(6);

  if (!status) {
    return res.status(200).json({ message: 'Job is disabled' });
  }

  const startTime = Date.now();

  // Log job execution
   await logJobExecution('budget_checker_config');

  try {
    // Validate Google Ads configuration
    if (!CONFIG.googleAds.developer_token || !CONFIG.googleAds.client_id || !CONFIG.googleAds.client_secret) {
      throw new Error('Missing required Google Ads API credentials');
    }

    // Build comprehensive account configuration
    const accountConfig = await getAccountConfiguration();

    // Initialize Google Ads client
    const adsClient = new GoogleAdsApi({
      client_id: CONFIG.googleAds.client_id!,
      client_secret: CONFIG.googleAds.client_secret!,
      developer_token: CONFIG.googleAds.developer_token!,
    });

    // Get accounts to process - use ALL accounts from configuration (no label filtering needed)
    let accountIdsToProcess: string[];
    if (!CONFIG.isLive) {
      accountIdsToProcess = CONFIG.testAccounts.map(id => id.replace(/-/g, ''));
      console.log('🧪 Test mode - Using test accounts');
    } else {
      // Process ALL accounts from the configuration (no label filtering)
      accountIdsToProcess = Array.from(accountConfig.keys());
      console.log(`📊 Live mode - Processing all ${accountIdsToProcess.length} configured accounts`);
    }

    // All accounts from configuration are valid (no filtering needed)
    const validAccounts = accountIdsToProcess;

    console.log(`Processing ${validAccounts.length} configured accounts.`);

    if (validAccounts.length === 0) {
      const message = 'No valid accounts found to process';
      console.log(message);
      return res.json({
        success: true,
        message,
        accounts_processed: 0,
        accounts_configured: accountConfig.size,
        execution_time_ms: Date.now() - startTime,
        timestamp: new Date().toISOString()
      });
    }

    // Process all accounts
    const promises = validAccounts.map(id => processAccount(adsClient, id, accountConfig.get(id)!, startDate, endDate));
    const results = await Promise.allSettled(promises);

    // Aggregate results
    const processResults: ProcessResult[] = [];
    let successCount = 0;
    let failureCount = 0;
    let accountsWithBudgets = 0;
    let accountsWithoutBudgets = 0;

    for (const result of results) {
      if (result.status === 'fulfilled') {
        processResults.push(result.value);
        if (result.value.status === 'OK') {
          successCount++;
          const config = accountConfig.get(result.value.accountId);
          if (config?.budget && config.budget > 0) {
            accountsWithBudgets++;
          } else {
            accountsWithoutBudgets++;
          }
        } else {
          failureCount++;
        }
      } else {
        failureCount++;
        processResults.push({
          accountId: 'unknown',
          status: 'FAILED',
          error: result.reason?.message || 'Unknown error'
        });
      }
    }

    // Log results
    processResults.forEach(result => {
      if (result.status === 'FAILED') {
        console.error(`❌ Account ${result.accountId} failed: ${result.error}`);
      } else {
        console.log(`✅ Account ${result.accountId} processed successfully`);
      }
    });

    const executionTime = Date.now() - startTime;
    const summary = {
      success: true,
      accounts_processed: processResults.length,
      accounts_success: successCount,
      accounts_failed: failureCount,
      accounts_with_budgets: accountsWithBudgets,
      accounts_without_budgets: accountsWithoutBudgets,
      accounts_configured: accountConfig.size,
      execution_time_ms: executionTime,
      results: processResults,
      timestamp: new Date().toISOString()
    };

    console.log('✅ Budget Checker Configuration job completed successfully');
    console.log(`Summary: ${successCount} succeeded, ${failureCount} failed, ${accountsWithBudgets} with budgets, ${accountsWithoutBudgets} without budgets`);

    return res.json(summary);

  } catch (error) {
    console.error('❌ Budget Checker Configuration job failed:', error);

    const errorSummary = {
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error',
      execution_time_ms: Date.now() - startTime,
      timestamp: new Date().toISOString()
    };

    // Send error notification to Slack in live mode
    if (CONFIG.isLive && CONFIG.slackSandboxUrl) {
      try {
        const errorAlert = {
          text: `🚨 *Budget Checker Configuration Job Failed*\n\nError: ${errorSummary.error}\nTime: ${errorSummary.timestamp}`
        };
        await axios.post(CONFIG.slackSandboxUrl, errorAlert);
      } catch (slackError) {
        console.error('Failed to send error alert to Slack:', slackError);
      }
    }

    return res.status(500).json(errorSummary);
  }
}