// apps/server/src/modules/checks/services/targets.ts
//
// One target per ads account (Google Ads customer or Microsoft Ads account). Shared by every
// check that runs per account, whatever its grain (account, campaign, keyword…).
//
// Which website a target is filed under: website_id is part of the fingerprint and of the
// closing scope, so a shared account (Weaver, Link Imaging, MonkeySports) is pinned to one
// website. An account with an open or stale issue on the check keeps the website those issues
// were opened under, found through the run that last observed them (its account_ref);
// otherwise it takes the lowest website id in scope. Recomputing the pin every run would move it
// when a website is offboarded, closing the issues and opening new ones with their history lost.
//
// Scope (every account-check spec, calculation step 1): active clients, account rows with a
// start date, and either no end date or one within the last 7 days. Inside those 7 days the
// account stays in scope so a real run can close its open issues (`ended`, see the checks).

import { RowDataPacket } from 'mysql2';
import type { AdsAccountWebsite, GoogleAdsAccountTarget, MicrosoftAdsAccountTarget } from '@argos/types';
import { argosPool } from '../../../config/database';

interface AccountRow extends RowDataPacket {
  account_id: number | string;
  website_id: number;
  website_name: string | null;
  client_id: number;
  client_name: string | null;
  ended_row: number;
}

interface PinRow extends RowDataPacket {
  account_ref: string;
  client_id: number;
  website_id: number;
  website_name: string | null;
  client_name: string | null;
}

interface AccountGroup {
  accountRef: string;
  clientId: number;
  websiteId: number;
  websiteName: string;
  clientName: string;
  ended: boolean;
  websites: AdsAccountWebsite[];
}

export const accountEntityId = (customerId: string) => `customers/${customerId}`;

/** The website each account's open or stale issues on this check are filed under, by account_ref. */
async function pinnedWebsites(checkKey: string): Promise<Map<string, PinRow>> {
  const [pins] = await argosPool.query<PinRow[]>(
    `SELECT r.account_ref, i.client_id, i.website_id, w.name AS website_name, c.name AS client_name
       FROM issues i
       JOIN issue_observations o ON o.observation_id = i.latest_observation_id
       JOIN issue_check_runs r ON r.run_id = o.run_id
       LEFT JOIN websites w ON w.id = i.website_id
       LEFT JOIN clients c ON c.record_id = i.client_id
      WHERE i.check_key = ? AND i.status IN ('open', 'stale')
        AND i.website_id IS NOT NULL AND r.account_ref IS NOT NULL
      ORDER BY i.first_seen`,
    [checkKey],
  );
  const byAccount = new Map<string, PinRow>();
  for (const pin of pins) if (!byAccount.has(pin.account_ref)) byAccount.set(pin.account_ref, pin);
  return byAccount;
}

/** Rows ordered by website id → one group per account, pinned as described above. */
async function groupAccounts(checkKey: string, rows: AccountRow[]): Promise<AccountGroup[]> {
  const pins = await pinnedWebsites(checkKey);
  const byAccount = new Map<string, AccountRow[]>();
  for (const row of rows) {
    const accountRef = String(row.account_id).replace(/\D/g, '');
    if (!accountRef) continue;
    const list = byAccount.get(accountRef) ?? [];
    list.push(row);
    byAccount.set(accountRef, list);
  }

  const groups: AccountGroup[] = [];
  for (const [accountRef, accountRows] of byAccount) {
    const websites: AdsAccountWebsite[] = [];
    for (const row of accountRows) {
      if (!websites.some((w) => w.websiteId === row.website_id)) {
        websites.push({ websiteId: row.website_id, websiteName: row.website_name ?? `Website ${row.website_id}` });
      }
    }
    const lowest = accountRows[0]!; // rows are ordered by website id
    const pin = pins.get(accountRef);
    groups.push({
      accountRef,
      clientId: Number(pin?.client_id ?? lowest.client_id),
      websiteId: Number(pin?.website_id ?? lowest.website_id),
      websiteName: pin?.website_name ?? lowest.website_name ?? `Website ${lowest.website_id}`,
      clientName: pin?.client_name ?? lowest.client_name ?? '',
      ended: accountRows.every((row) => Number(row.ended_row) === 1),
      websites,
    });
  }
  return groups.sort((a, b) => a.websiteName.localeCompare(b.websiteName));
}

export async function listGoogleAdsAccountTargets(checkKey: string): Promise<GoogleAdsAccountTarget[]> {
  const [rows] = await argosPool.query<AccountRow[]>(`
    SELECT ga.id AS account_id, w.id AS website_id, w.name AS website_name,
           c.record_id AS client_id, c.name AS client_name,
           (ga.end_date IS NOT NULL AND ga.end_date <= CURDATE()) AS ended_row
      FROM google_accounts ga
      JOIN websites w ON ga.site_id = w.id
      JOIN clients c ON c.id = w.client_id
     WHERE ga.id IS NOT NULL
       AND ga.start_date IS NOT NULL
       AND c.status = 'Active'
       AND (ga.end_date IS NULL OR ga.end_date >= CURDATE() - INTERVAL 7 DAY)
     ORDER BY w.id
  `);
  return (await groupAccounts(checkKey, rows)).map(({ accountRef, ...group }) => ({
    ...group,
    accountRef,
    customerId: accountRef,
  }));
}

export async function listMicrosoftAdsAccountTargets(checkKey: string): Promise<MicrosoftAdsAccountTarget[]> {
  const [rows] = await argosPool.query<AccountRow[]>(`
    SELECT b.id AS account_id, w.id AS website_id, w.name AS website_name,
           c.record_id AS client_id, c.name AS client_name,
           (b.end_date IS NOT NULL AND b.end_date <= CURDATE()) AS ended_row
      FROM bing_accounts b
      JOIN websites w ON b.site_id = w.id
      JOIN clients c ON c.id = w.client_id
     WHERE b.id IS NOT NULL
       AND b.start_date IS NOT NULL
       AND c.status = 'Active'
       AND (b.end_date IS NULL OR b.end_date >= CURDATE() - INTERVAL 7 DAY)
     ORDER BY w.id
  `);
  return (await groupAccounts(checkKey, rows)).map(({ accountRef, ...group }) => ({
    ...group,
    accountRef,
    accountId: accountRef,
  }));
}
