// apps/server/src/modules/checks/services/microsoft-ads.ts
//
// Microsoft Advertising (Bing Ads) access for the checks platform: one OAuth access token per
// batch, a SOAP call that throws on anything that is not a clean answer, and a report download
// that never turns a failure into an empty (clean-looking) result.
//
// Why it throws instead of returning flags: a check that catches a fault and carries on reads
// the missing data as "nothing wrong". The legacy duplicate-reporting-label handler did exactly
// that for its whole life (spec 968949784, "The Microsoft half has never worked"). A thrown
// error records the run as failed, which closes nothing.
//
// The responses are parsed with namespace-tolerant regexes (no XML parser in the server). Every
// helper matches `<Name>` and `<x:Name>` alike and decodes HTML entities in text.

import AdmZip from 'adm-zip';
import { decode } from 'html-entities';
import type { CheckRunContext, MicrosoftAccountStatus } from '@argos/types';
import env from '../../../config/env';
import { BingAdsApiService } from '../../dev-tools/bing-ads-api/service';

type MicrosoftAdsService = 'campaign_management' | 'customer_management' | 'reporting';

const SERVICES: Record<MicrosoftAdsService, { url: string; ns: string }> = {
  campaign_management: {
    url: 'https://campaign.api.bingads.microsoft.com/Api/Advertiser/CampaignManagement/v13/CampaignManagementService.svc',
    ns: 'https://bingads.microsoft.com/CampaignManagement/v13',
  },
  customer_management: {
    url: 'https://clientcenter.api.bingads.microsoft.com/Api/CustomerManagement/v13/CustomerManagementService.svc',
    ns: 'https://bingads.microsoft.com/Customer/v13',
  },
  reporting: {
    url: 'https://reporting.api.bingads.microsoft.com/Api/Advertiser/Reporting/v13/ReportingService.svc',
    ns: 'https://bingads.microsoft.com/Reporting/v13',
  },
};

export const SERIALIZATION_ARRAYS_NS = 'http://schemas.microsoft.com/2003/10/Serialization/Arrays';

// ── Access token ─────────────────────────────────────────────────────────────

// Tokens last about an hour; refresh well before that so a long batch never sends a dead one.
const TOKEN_MAX_AGE_MS = 45 * 60_000;
let tokenService: BingAdsApiService | null = null;
let cachedToken: { runId: number; fetchedAt: number; token: Promise<string> } | null = null;

/** One access token per batch (ctx.runId), refreshed after 45 minutes. A failed refresh is not cached. */
export function microsoftAdsAccessToken(ctx: CheckRunContext): Promise<string> {
  const now = Date.now();
  if (cachedToken?.runId !== ctx.runId || now - cachedToken.fetchedAt > TOKEN_MAX_AGE_MS) {
    tokenService ??= new BingAdsApiService();
    const token = tokenService.refreshAccessToken();
    const entry = { runId: ctx.runId, fetchedAt: now, token };
    cachedToken = entry;
    token.catch(() => {
      if (cachedToken === entry) cachedToken = null;
    });
  }
  return cachedToken!.token;
}

// ── XML helpers ──────────────────────────────────────────────────────────────

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Escapes a value for an XML text node or attribute. */
export const xmlEscape = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

/**
 * Inner XML of every `<name>` / `<prefix:name>` element, in document order. Self-closing
 * elements (`<Name i:nil="true"/>`) return ''. Not for elements nested inside themselves.
 */
export function xmlElements(xml: string, name: string): string[] {
  const n = escapeRegex(name);
  const re = new RegExp(`<(?:[\\w.-]+:)?${n}(?:\\s[^>]*?)?(?:/>|>([\\s\\S]*?)</(?:[\\w.-]+:)?${n}\\s*>)`, 'g');
  return [...xml.matchAll(re)].map((m) => m[1] ?? '');
}

/** Decoded, trimmed text of the first `<name>` element; null when absent, nil or empty. */
export function xmlText(xml: string, name: string): string | null {
  const inner = xmlElements(xml, name)[0];
  if (inner === undefined) return null;
  const text = decode(inner).trim();
  return text === '' ? null : text;
}

/** Decoded text of every `<name>` element (empty ones dropped). */
export function xmlTexts(xml: string, name: string): string[] {
  return xmlElements(xml, name)
    .map((inner) => decode(inner).trim())
    .filter((text) => text !== '');
}

/** Decoded value of `attribute` (any prefix) on the first `<element>` tag; null when absent. */
export function xmlAttribute(xml: string, element: string, attribute: string): string | null {
  const tag = xml.match(new RegExp(`<(?:[\\w.-]+:)?${escapeRegex(element)}(\\s[^>]*?)?/?>`));
  const attrs = tag?.[1];
  if (!attrs) return null;
  const value = attrs.match(new RegExp(`(?:^|\\s)(?:[\\w.-]+:)?${escapeRegex(attribute)}\\s*=\\s*("([^"]*)"|'([^']*)')`));
  if (!value) return null;
  return decode(value[2] ?? value[3] ?? '');
}

/** `<a:long>` items in the Serialization/Arrays namespace, as Microsoft's ArrayOflong wants them. */
export const arrayOfLong = (ids: readonly string[]) => ids.map((id) => `<a:long>${xmlEscape(id)}</a:long>`).join('');

// ── SOAP ─────────────────────────────────────────────────────────────────────

export class MicrosoftAdsError extends Error {
  constructor(
    message: string,
    readonly action: string,
    readonly code: string | null = null,
  ) {
    super(message);
    this.name = 'MicrosoftAdsError';
  }
}

/** "code ErrorCode: Message" for each error listed in a fault or PartialErrors block. */
function describeErrors(xml: string): string[] {
  const blocks = [
    ...xmlElements(xml, 'AdApiError'),
    ...xmlElements(xml, 'OperationError'),
    ...xmlElements(xml, 'BatchError'),
    ...xmlElements(xml, 'EditorialError'),
  ];
  return blocks.map((block) => {
    const code = xmlText(block, 'Code');
    const errorCode = xmlText(block, 'ErrorCode');
    const message = xmlText(block, 'Message');
    const index = xmlText(block, 'Index');
    return [index !== null ? `#${index}` : null, code, errorCode ? `${errorCode}:` : null, message].filter(Boolean).join(' ');
  });
}

interface MicrosoftAdsSoapRequest {
  service: MicrosoftAdsService;
  /** The SOAPAction, e.g. 'GetCampaignsByAccountId'. The request element is `${action}Request`. */
  action: string;
  /** Inner XML of the `${action}Request` element. Escape any user-facing values with xmlEscape. */
  body: string;
  accessToken: string;
  /** Sent as CustomerAccountId (Campaign Management and Reporting need it). */
  accountId?: string;
  /** Sent as CustomerId. */
  customerId?: string;
}

/**
 * One SOAP call. Returns the response body, or throws MicrosoftAdsError on a SOAP fault, a
 * non-2xx response, a response with no Body, or any BatchError in PartialErrors (per-item
 * failures arrive with HTTP 200 and would otherwise read as a smaller, clean answer).
 */
export async function microsoftAdsSoap(request: MicrosoftAdsSoapRequest): Promise<string> {
  const { url, ns } = SERVICES[request.service];
  const header = [
    `<h:AuthenticationToken>${xmlEscape(request.accessToken)}</h:AuthenticationToken>`,
    `<h:DeveloperToken>${xmlEscape(env.BING_ADS_DEVELOPER_TOKEN)}</h:DeveloperToken>`,
    request.customerId ? `<h:CustomerId>${xmlEscape(request.customerId)}</h:CustomerId>` : '',
    request.accountId ? `<h:CustomerAccountId>${xmlEscape(request.accountId)}</h:CustomerAccountId>` : '',
  ].join('');
  const envelope =
    `<?xml version="1.0" encoding="utf-8"?>` +
    `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" xmlns:i="http://www.w3.org/2001/XMLSchema-instance" ` +
    `xmlns:a="${SERIALIZATION_ARRAYS_NS}" xmlns:h="${ns}">` +
    `<s:Header>${header}</s:Header>` +
    `<s:Body><${request.action}Request xmlns="${ns}">${request.body}</${request.action}Request></s:Body>` +
    `</s:Envelope>`;

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/xml; charset=utf-8', SOAPAction: request.action },
    body: envelope,
  });
  const text = await response.text();
  const where = request.accountId ? ` (account ${request.accountId})` : '';

  // Faults come with HTTP 500, so read the fault first for a useful message.
  const fault = xmlElements(text, 'Fault')[0];
  if (fault !== undefined) {
    const errors = describeErrors(fault);
    const faultString = xmlText(fault, 'faultstring');
    const code = xmlText(fault, 'Code') ?? xmlText(fault, 'ErrorCode');
    const detail = errors.length > 0 ? errors.join('; ') : (faultString ?? 'no detail');
    throw new MicrosoftAdsError(`${request.action} fault${where}: ${detail}`, request.action, code);
  }
  if (!response.ok) {
    throw new MicrosoftAdsError(`${request.action} HTTP ${response.status}${where}: ${text.slice(0, 300)}`, request.action);
  }
  if (xmlElements(text, `${request.action}Response`).length === 0) {
    throw new MicrosoftAdsError(`${request.action} returned no ${request.action}Response${where}: ${text.slice(0, 300)}`, request.action);
  }
  const partial = xmlElements(text, 'PartialErrors')[0];
  if (partial) {
    const errors = describeErrors(partial);
    if (errors.length > 0) {
      throw new MicrosoftAdsError(`${request.action} partial errors${where}: ${errors.join('; ')}`, request.action);
    }
  }
  return text;
}

// ── Reporting ────────────────────────────────────────────────────────────────

interface MicrosoftAdsReportOptions {
  accountId: string;
  accessToken: string;
  /**
   * The inner XML of `<ReportRequest>` for the report type, e.g. Format, Columns, Scope, Time.
   * Use Format Csv with ExcludeReportHeader and ExcludeReportFooter true, so the CSV starts with
   * the column row.
   */
  reportRequestXml: string;
  /** e.g. 'CampaignPerformanceReportRequest'. */
  reportType: string;
  pollIntervalMs?: number;
  maxPolls?: number;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Submits a report, polls it and returns its rows keyed by column name. Throws on a fault, an
 * Error status, a timeout, a download that fails or isn't a zip with a CSV, and a CSV missing
 * any of `requiredColumns`. A Success with a nil download URL is Microsoft's "no rows" answer
 * and returns [].
 */
export async function runMicrosoftAdsReport(
  options: MicrosoftAdsReportOptions,
  requiredColumns: readonly string[],
): Promise<Record<string, string>[]> {
  const { accountId, accessToken } = options;
  const submit = await microsoftAdsSoap({
    service: 'reporting',
    action: 'SubmitGenerateReport',
    accountId,
    accessToken,
    body: `<ReportRequest i:type="${options.reportType}">${options.reportRequestXml}</ReportRequest>`,
  });
  const reportRequestId = xmlText(submit, 'ReportRequestId');
  if (!reportRequestId) throw new MicrosoftAdsError(`SubmitGenerateReport returned no ReportRequestId (account ${accountId})`, 'SubmitGenerateReport');

  const maxPolls = options.maxPolls ?? 24;
  for (let attempt = 0; attempt < maxPolls; attempt++) {
    await sleep(options.pollIntervalMs ?? 5000);
    const poll = await microsoftAdsSoap({
      service: 'reporting',
      action: 'PollGenerateReport',
      accountId,
      accessToken,
      body: `<ReportRequestId>${xmlEscape(reportRequestId)}</ReportRequestId>`,
    });
    const status = xmlText(poll, 'Status');
    if (status === 'Pending') continue;
    if (status !== 'Success') {
      throw new MicrosoftAdsError(`Report ${reportRequestId} status ${status ?? 'missing'} (account ${accountId})`, 'PollGenerateReport');
    }
    const downloadUrl = xmlText(poll, 'ReportDownloadUrl');
    if (!downloadUrl) return [];
    return parseReportCsv(await downloadReportCsv(downloadUrl, accountId), requiredColumns, accountId);
  }
  throw new MicrosoftAdsError(`Report ${reportRequestId} still pending after ${maxPolls} polls (account ${accountId})`, 'PollGenerateReport');
}

async function downloadReportCsv(url: string, accountId: string): Promise<string> {
  const response = await fetch(url);
  if (!response.ok) throw new MicrosoftAdsError(`Report download HTTP ${response.status} (account ${accountId})`, 'ReportDownload');
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
    throw new MicrosoftAdsError(`Report download is not a zip (account ${accountId})`, 'ReportDownload');
  }
  // @types/adm-zip resolves Buffer against another @types/node version; the bytes are the same.
  const zip = new AdmZip(buffer as unknown as ConstructorParameters<typeof AdmZip>[0]);
  const entry = zip.getEntries().find((e) => e.entryName.toLowerCase().endsWith('.csv'));
  if (!entry) throw new MicrosoftAdsError(`Report zip has no CSV (account ${accountId})`, 'ReportDownload');
  return entry.getData().toString('utf8');
}

/** RFC 4180 rows: quoted fields, doubled quotes, commas and newlines inside quotes. */
export function parseCsv(csv: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const text = csv.charCodeAt(0) === 0xfeff ? csv.slice(1) : csv;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        quoted = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((cell) => cell.trim() !== ''));
}

function parseReportCsv(csv: string, requiredColumns: readonly string[], accountId: string): Record<string, string>[] {
  const [header, ...rows] = parseCsv(csv);
  const columns = (header ?? []).map((c) => c.trim());
  const missing = requiredColumns.filter((c) => !columns.includes(c));
  if (missing.length > 0) {
    throw new MicrosoftAdsError(`Report CSV is missing column(s) ${missing.join(', ')} (account ${accountId})`, 'ReportDownload');
  }
  return rows
    .filter((cells) => cells.length === columns.length)
    .map((cells) => Object.fromEntries(columns.map((c, i) => [c, cells[i]!.trim()])));
}

// ── Customer Management ──────────────────────────────────────────────────────

/**
 * GetAccount's status fields, raw. Throws on a fault (1001 included) or a call that did not
 * complete; a missing field comes back null, so each check decides what an unreadable status means.
 */
export async function getAccountStatus(accountId: string, accessToken: string): Promise<MicrosoftAccountStatus> {
  const text = await microsoftAdsSoap({
    service: 'customer_management',
    action: 'GetAccount',
    accessToken,
    body: `<AccountId>${xmlEscape(accountId)}</AccountId>`,
  });
  // The account's own Name and ParentCustomerId precede the nested LinkedAgencies entries.
  const account = xmlElements(text, 'Account')[0] ?? text;
  const pauseReasonRaw = xmlText(account, 'PauseReason');
  return {
    accountId,
    lifeCycleStatus: xmlText(account, 'AccountLifeCycleStatus'),
    financialStatus: xmlText(account, 'AccountFinancialStatus'),
    pauseReason: pauseReasonRaw !== null && /^\d+$/.test(pauseReasonRaw) ? Number(pauseReasonRaw) : null,
    pauseReasonRaw,
    accountName: xmlText(account, 'Name'),
    parentCustomerId: xmlText(account, 'ParentCustomerId'),
    rawExcerpt: (xmlElements(text, 'Body')[0] ?? text).slice(0, 500),
  };
}

/** AccountLifeCycleStatus from GetAccount: Active, Draft, Inactive, Pause, Pending, Suspended. */
export async function getAccountLifeCycleStatus(accountId: string, accessToken: string): Promise<string> {
  const status = (await getAccountStatus(accountId, accessToken)).lifeCycleStatus;
  if (!status) throw new MicrosoftAdsError(`GetAccount returned no AccountLifeCycleStatus (account ${accountId})`, 'GetAccount');
  return status;
}
