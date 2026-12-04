// apps/server/src/modules/time/services/profitability/forecastInputs.ts
import type { ForecastInputWarning, WebsiteForecastInput } from '@argos/types';

/**
 * The service line behind an Invoice Forecasts service name. Feed Management is SEM (spec §8).
 * Consulting is recognised by prefix because the sheet names each engagement
 * ('Consulting - Shopify'). Null for anything else, which the snapshot reports rather than guesses.
 */
export function lineForService(service: string): 'SEM' | 'SEO' | 'CONSULTING' | null {
  if (service === 'SEM' || service === 'Feed Management') return 'SEM';
  if (service === 'SEO') return 'SEO';
  if (service.startsWith('Consulting')) return 'CONSULTING';
  return null;
}

/**
 * Turn one month's newest forecast rows and hourly contracts into per-website calculation inputs,
 * grouped by client. Pure.
 *
 * A client-level row (website 0, from before forecasts were per website) belongs to the client's
 * only website. On a multi-website client it cannot be placed, so the WHOLE client is left out and
 * warned about: forecasting some of its websites would understate its CSM and its totals.
 */
export function buildForecastInputs(
  rows: Array<{ clientRecordId: number; websiteId: number; service: string; amount: number }>,
  websitesByClient: Map<number, number[]>,
  contracts: Array<{ websiteId: number; line: 'SEM' | 'SEO'; hours: number }>,
): { inputs: Map<number, WebsiteForecastInput[]>; warnings: ForecastInputWarning[] } {
  const warnings: ForecastInputWarning[] = [];
  const skipped = new Set<number>();
  const perClient = new Map<number, Map<number, WebsiteForecastInput>>();
  const inputFor = (clientRecordId: number, websiteId: number): WebsiteForecastInput => {
    const sites = perClient.get(clientRecordId) ?? new Map<number, WebsiteForecastInput>();
    perClient.set(clientRecordId, sites);
    const existing = sites.get(websiteId);
    if (existing) return existing;
    const created: WebsiteForecastInput = { websiteId, semInvoice: 0, seoInvoice: 0, hourly: null };
    sites.set(websiteId, created);
    return created;
  };

  for (const row of rows) {
    const line = lineForService(row.service);
    if (line === null) {
      warnings.push({ clientRecordId: row.clientRecordId, kind: 'unknown-service', detail: row.service });
      continue;
    }
    if (line === 'CONSULTING') continue;
    let websiteId = row.websiteId;
    if (websiteId === 0) {
      const sites = websitesByClient.get(row.clientRecordId) ?? [];
      if (sites.length !== 1) {
        if (!skipped.has(row.clientRecordId)) {
          warnings.push({ clientRecordId: row.clientRecordId, kind: 'no-website-split', detail: row.service });
        }
        skipped.add(row.clientRecordId);
        continue;
      }
      websiteId = sites[0]!;
    }
    const input = inputFor(row.clientRecordId, websiteId);
    if (line === 'SEM') input.semInvoice += row.amount;
    else input.seoInvoice += row.amount;
  }

  const clientOfWebsite = new Map<number, number>();
  for (const [clientRecordId, sites] of websitesByClient) for (const id of sites) clientOfWebsite.set(id, clientRecordId);
  for (const contract of contracts) {
    const clientRecordId = clientOfWebsite.get(contract.websiteId);
    if (clientRecordId === undefined) continue;
    inputFor(clientRecordId, contract.websiteId).hourly = { line: contract.line, hours: contract.hours };
  }

  const inputs = new Map<number, WebsiteForecastInput[]>();
  for (const [clientRecordId, sites] of perClient) {
    if (!skipped.has(clientRecordId)) inputs.set(clientRecordId, [...sites.values()].sort((a, b) => a.websiteId - b.websiteId));
  }
  return { inputs, warnings };
}
