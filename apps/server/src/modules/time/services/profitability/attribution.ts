// apps/server/src/modules/time/services/profitability/attribution.ts
import type { AttributedMinutes, AttributionContext, WebsiteRole } from '@argos/types';

/** The time category whose entries count as CSM work for someone holding CSM and another role. */
const CSM_CATEGORY = 'client_success_management';

/** Split `minutes` by weights; evenly when every weight is zero. */
function splitByWeight<T>(minutes: number, items: Array<{ item: T; weight: number }>): Array<{ item: T; minutes: number }> {
  const sum = items.reduce((t, i) => t + i.weight, 0);
  return items.map(({ item, weight }) => ({ item, minutes: sum > 0 ? (minutes * weight) / sum : minutes / items.length }));
}

/**
 * Attribute one time entry's minutes to websites and roles (plan "Hours attribution", D3).
 *
 * The roles that count are the ones the person held on this client's websites ON THE ENTRY DATE
 * (effective_to exclusive). With none, the time is Unassigned, spread across the client's websites
 * by forecast invoice share. On one website with several roles: CSM-category time goes to CSM when
 * they hold it; other time goes to their non-CSM roles, split by those roles' forecast hours.
 *
 * With roles on several websites, the time is split across them by the person's share of the
 * forecast hours of the roles it can go to on each (forecast x their split %), then by website
 * invoice share, then evenly. Time entries record no website,
 * so this is an allocation, not a measurement; weighting by forecast keeps it consistent with how
 * the invoice (and so the forecast) was split across websites, instead of inventing a per-website
 * overrun the way an even split does (D15).
 *
 * Invariant: the returned minutes always sum to the entry's minutes. Cost follows the same split.
 */
export function attributeEntry(
  entry: { userId: number; date: string; minutes: number; categoryCode: string },
  ctx: AttributionContext,
): AttributedMinutes[] {
  const held = ctx.stints.filter((s) =>
    s.userId === entry.userId
    && ctx.websiteIds.includes(s.websiteId)
    && s.effectiveFrom <= entry.date
    && (s.effectiveTo === null || entry.date < s.effectiveTo));

  if (held.length === 0) {
    if (ctx.websiteIds.length === 0) return [{ websiteId: 0, role: 'UNASSIGNED', minutes: entry.minutes }];
    return splitByWeight(entry.minutes, ctx.websiteIds.map((id) => ({ item: id, weight: ctx.invoiceByWebsite.get(id) ?? 0 })))
      .map(({ item, minutes }) => ({ websiteId: item, role: 'UNASSIGNED' as const, minutes }));
  }

  const rolesByWebsite = new Map<number, WebsiteRole[]>();
  for (const s of held) rolesByWebsite.set(s.websiteId, [...(rolesByWebsite.get(s.websiteId) ?? []), s.role]);
  // The person's share of a role on a website: their part of its forecast is forecast x share.
  const shareOf = new Map(held.map((s) => [`${s.websiteId}|${s.role}`, s.splitPct / 100]));
  const myForecast = (websiteId: number, role: WebsiteRole) =>
    (ctx.forecastHours.get(`${websiteId}|${role}`) ?? 0) * (shareOf.get(`${websiteId}|${role}`) ?? 1);

  // The roles this entry can go to on each website.
  const sites = [...rolesByWebsite.entries()].sort((a, b) => a[0] - b[0]).map(([websiteId, roles]) => {
    let candidates = roles;
    if (roles.length > 1 && roles.includes('CSM')) {
      candidates = entry.categoryCode === CSM_CATEGORY ? ['CSM'] : roles.filter((r) => r !== 'CSM');
    }
    const forecast = candidates.reduce((t, role) => t + myForecast(websiteId, role), 0);
    return { websiteId, candidates, forecast };
  });

  const byForecast = sites.some((s) => s.forecast > 0);
  const perSite = splitByWeight(entry.minutes, sites.map((s) => ({
    item: s,
    weight: byForecast ? s.forecast : ctx.invoiceByWebsite.get(s.websiteId) ?? 0,
  })));

  const parts: AttributedMinutes[] = [];
  for (const { item: site, minutes } of perSite) {
    const split = splitByWeight(minutes, site.candidates.map((role) => ({ item: role, weight: myForecast(site.websiteId, role) })));
    for (const part of split) parts.push({ websiteId: site.websiteId, role: part.item, minutes: part.minutes });
  }
  return parts;
}
