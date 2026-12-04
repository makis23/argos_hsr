// apps/server/src/modules/jobs/alerts/pmax-platform-shift/services/google-ads.ts
//
// Self-contained Google Ads query for the PMax Platform Delivery Ratio Shift alert (ALT-029).
// Fetches daily per-network (segments.ad_network_type) cost for enabled PMax campaigns over the
// analysis window. Own module-local client per the alert isolation rule — no cross-folder imports
// beyond shared config. Mirrors the query pattern proven in the Inefficient PMax alert (ALT-024).
import { GoogleAdsApi, Customer, enums } from 'google-ads-api';
import env from '../../../../../config/env';

const CONFIG = {
  developer_token: env.GOOGLE_ADS_DEVELOPER_TOKEN,
  client_id: env.GOOGLE_ADS_CLIENT_ID,
  client_secret: env.GOOGLE_ADS_CLIENT_SECRET,
  refresh_token: env.GOOGLE_ADS_REFRESH_TOKEN,
  login_customer_id: env.GOOGLE_ADS_LOGIN_CUSTOMER_ID?.replace(/-/g, ''),
};

// segments.ad_network_type comes back as a numeric enum; map to its stable name (SEARCH,
// SEARCH_PARTNERS, CONTENT, YOUTUBE, GMAIL, DISCOVER, MAPS, ...). Falls back to the raw value.
function networkName(raw: unknown): string {
  const n = Number(raw);
  const name = (enums.AdNetworkType as Record<number, string>)[n];
  return name ?? String(raw ?? 'UNKNOWN');
}

// Google Ads client errors are NOT Error instances — the library throws an object carrying an
// `errors` array (or `failure.errors`), so `String(e)` yields the useless "[object Object]" and the
// real cause (auth revoked, bad customer id, query error) is lost. Extract the error_code enum and
// the API's own message so a failed account is diagnosable from the logs.
function describeGoogleAdsError(e: unknown): string {
  const anyE = e as any;
  const list = Array.isArray(anyE?.errors)
    ? anyE.errors
    : Array.isArray(anyE?.failure?.errors)
      ? anyE.failure.errors
      : null;

  if (list && list.length > 0) {
    // Report up to 3 — a single failure usually carries one, but batched ones carry several.
    return list
      .slice(0, 3)
      .map((err: any) => {
        const codeObj = err?.error_code ?? {};
        const codeKey = Object.keys(codeObj).find((k) => codeObj[k] != null);
        const code = codeKey ? `${codeKey}=${String(codeObj[codeKey])}` : 'unknown_error_code';
        const msg = err?.message ?? '(no message)';
        const field = (err?.location?.field_path_elements ?? [])
          .map((f: any) => f?.field_name)
          .filter(Boolean)
          .join('.');
        return field ? `${code}: ${msg} [${field}]` : `${code}: ${msg}`;
      })
      .join(' | ');
  }

  if (typeof e === 'string') return e;
  if (e instanceof Error && e.message) return e.message;
  if (anyE?.message) return String(anyE.message);
  // Last resort: a bounded JSON dump beats "[object Object]".
  try {
    const j = JSON.stringify(anyE);
    if (j && j !== '{}') return j.length > 500 ? `${j.slice(0, 500)}…` : j;
  } catch {
    /* circular or otherwise non-serializable — fall through to the key summary below */
  }
  // Still nothing useful (e.g. a circular object): name its shape rather than "[object Object]".
  if (anyE && typeof anyE === 'object') {
    const name = anyE.constructor?.name ?? 'Object';
    const keys = Object.keys(anyE).slice(0, 10).join(', ');
    return keys ? `${name} with keys: ${keys}` : `${name} (no enumerable keys)`;
  }
  return String(e);
}

export interface PmaxNetworkRow {
  date: string;
  // Network as the alert treats it. Google reports SEARCH as one bucket blending product
  // (Shopping) and non-product (text) delivery; per Andrew (2026-08-13) we split it into two
  // first-class networks — 'SEARCH (product)' / 'SEARCH (text)' — and treat them as fully separate
  // everywhere. Other networks pass through unchanged (SEARCH_PARTNERS, CONTENT, YOUTUBE, GMAIL,
  // DISCOVER, MAPS).
  networkType: string;
  cost: number;
  // Performance context (Caio, UAT feedback): the mix shift alone says "something changed" but
  // not whether it hurt. Carried per row so detection can compare baseline vs current.
  conversions: number;
  conversionValue: number;
}

export interface PmaxCampaignNetworkData {
  campaignId: string;
  campaignName: string;
  networkRows: PmaxNetworkRow[];
}

// A failed query previously returned an empty map, which the handler could not tell apart from an
// account that simply has no PMax campaigns — so a broken account looked "checked" and silently
// produced no alert. These flags make that difference explicit to the caller.
export interface PmaxNetworkDataResult {
  campaigns: Map<string, PmaxCampaignNetworkData>;
  // The main per-network query failed: there is no data for this account at all.
  networkQueryFailed: boolean;
  // The shopping_performance_view query failed: SEARCH could not be split into product/text, so
  // SEARCH stays one bucket for this account rather than being mislabelled as text.
  productSplitAvailable: boolean;
  // Human-readable reasons for whatever failed, for the run log.
  errors: string[];
}

// SEARCH is decomposed into these two labels; exported so detection/formatting reference the exact
// strings the data layer emits.
export const SEARCH_PRODUCT = 'SEARCH (product)';
export const SEARCH_TEXT = 'SEARCH (text)';

class GoogleAdsService {
  private client: GoogleAdsApi;

  constructor() {
    this.client = new GoogleAdsApi({
      client_id: CONFIG.client_id!,
      client_secret: CONFIG.client_secret!,
      developer_token: CONFIG.developer_token!,
    });
  }

  private getCustomer(customerId: string): Customer {
    return this.client.Customer({
      customer_id: customerId.replace(/-/g, ''),
      login_customer_id: CONFIG.login_customer_id!,
      refresh_token: CONFIG.refresh_token!,
    });
  }

  async getPmaxNetworkData(
    customerId: string,
    startDate: string,
    endDate: string,
  ): Promise<PmaxNetworkDataResult> {
    const customer = this.getCustomer(customerId);
    const errors: string[] = [];
    let networkQueryFailed = false;

    const query = `
      SELECT
        campaign.id,
        campaign.name,
        segments.date,
        segments.ad_network_type,
        metrics.cost_micros,
        metrics.conversions,
        metrics.conversions_value
      FROM campaign
      WHERE campaign.advertising_channel_type = 'PERFORMANCE_MAX'
        AND campaign.status = 'ENABLED'
        AND segments.date BETWEEN '${startDate}' AND '${endDate}'
      ORDER BY campaign.id, segments.date
    `;

    const rows = await customer.query(query).catch((e: unknown) => {
      networkQueryFailed = true;
      const reason = describeGoogleAdsError(e);
      errors.push(`network query: ${reason}`);
      console.error(`⚠️ PMax platform-shift query failed for ${customerId}: ${reason}`);
      return [] as any[];
    });

    // Product/Shopping portion of SEARCH per campaign per date, from shopping_performance_view —
    // the `campaign` resource can't distinguish product vs text within SEARCH (segments.product_*
    // is incompatible with it). shopping_performance_view requires every WHERE-filtered field to
    // also appear in SELECT (advertising_channel_type, status) or it errors. If this query fails
    // we can't trust a split, so SEARCH stays one bucket for that account rather than mislabeling
    // all of it as text.
    let productAvailable = true;
    const productQuery = `
      SELECT
        campaign.id,
        campaign.advertising_channel_type,
        campaign.status,
        segments.date,
        segments.ad_network_type,
        metrics.cost_micros,
        metrics.conversions,
        metrics.conversions_value
      FROM shopping_performance_view
      WHERE campaign.advertising_channel_type = 'PERFORMANCE_MAX'
        AND campaign.status = 'ENABLED'
        AND segments.date BETWEEN '${startDate}' AND '${endDate}'
    `;
    const productRows = await customer.query(productQuery).catch((e: unknown) => {
      productAvailable = false;
      const reason = describeGoogleAdsError(e);
      errors.push(`product-split query: ${reason}`);
      console.error(`⚠️ PMax search-product-split query failed for ${customerId}: ${reason}`);
      return [] as any[];
    });

    // campaignId → (date → product SEARCH cost/conversions/value)
    interface ProductDayTotals {
      cost: number;
      conversions: number;
      conversionValue: number;
    }
    const productByCampaignDate = new Map<string, Map<string, ProductDayTotals>>();
    for (const row of productRows) {
      // Only SEARCH — product/text is the only split we make (other networks pass through whole).
      if (networkName((row as any).segments?.ad_network_type) !== 'SEARCH') continue;
      const campaignId = String((row as any).campaign?.id || '');
      const date = String((row as any).segments?.date || '');
      if (!campaignId || !date) continue;
      const cost = Number((row as any).metrics?.cost_micros || 0) / 1e6;
      const conversions = Number((row as any).metrics?.conversions || 0);
      const conversionValue = Number((row as any).metrics?.conversions_value || 0);
      // Keep the row if it carries any signal — a day can convert on spend booked earlier.
      if (cost <= 0 && conversions <= 0 && conversionValue <= 0) continue;
      if (!productByCampaignDate.has(campaignId)) productByCampaignDate.set(campaignId, new Map());
      const byDate = productByCampaignDate.get(campaignId)!;
      const prev = byDate.get(date) || { cost: 0, conversions: 0, conversionValue: 0 };
      byDate.set(date, {
        cost: prev.cost + cost,
        conversions: prev.conversions + conversions,
        conversionValue: prev.conversionValue + conversionValue,
      });
    }

    const campaignMap = new Map<string, PmaxCampaignNetworkData>();
    for (const row of rows) {
      const campaignId = String((row as any).campaign?.id || '');
      const date = String((row as any).segments?.date || '');
      if (!campaignId || !date) continue;

      const cost = Number((row as any).metrics?.cost_micros || 0) / 1e6;
      const conversions = Number((row as any).metrics?.conversions || 0);
      const conversionValue = Number((row as any).metrics?.conversions_value || 0);
      if (cost <= 0) continue;

      if (!campaignMap.has(campaignId)) {
        campaignMap.set(campaignId, {
          campaignId,
          campaignName: String((row as any).campaign?.name || ''),
          networkRows: [],
        });
      }
      const target = campaignMap.get(campaignId)!.networkRows;
      const net = networkName((row as any).segments?.ad_network_type);

      if (net === 'SEARCH' && productAvailable) {
        // Split this day's SEARCH spend into product (Shopping) and text (everything else). Clamp
        // product to the network total so cross-resource rounding can't make text negative. The
        // same clamped split is applied to conversions and value so per-network performance stays
        // internally consistent with the cost split.
        const prod = productByCampaignDate.get(campaignId)?.get(date);
        const product = Math.min(prod?.cost || 0, cost);
        const text = cost - product;
        const productConv = Math.min(prod?.conversions || 0, conversions);
        const textConv = conversions - productConv;
        const productValue = Math.min(prod?.conversionValue || 0, conversionValue);
        const textValue = conversionValue - productValue;
        if (product > 0) {
          target.push({
            date,
            networkType: SEARCH_PRODUCT,
            cost: product,
            conversions: productConv,
            conversionValue: productValue,
          });
        }
        if (text > 0) {
          target.push({
            date,
            networkType: SEARCH_TEXT,
            cost: text,
            conversions: textConv,
            conversionValue: textValue,
          });
        }
      } else {
        target.push({ date, networkType: net, cost, conversions, conversionValue });
      }
    }

    return {
      campaigns: campaignMap,
      networkQueryFailed,
      productSplitAvailable: productAvailable,
      errors,
    };
  }
}

export const googleAdsService = new GoogleAdsService();
