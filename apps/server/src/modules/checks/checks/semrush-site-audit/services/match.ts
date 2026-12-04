// apps/server/src/modules/checks/checks/semrush-site-audit/services/match.ts
//
// Matches a website to its SEMrush project by domain. Argos stores no project ID: both sides are
// normalised the same way at every run, and anything ambiguous is skipped rather than guessed.

import type { SemrushProject, SemrushProjectMatch, SemrushSiteAuditTarget } from '@argos/types';

/** Lowercase, trimmed, without the scheme, a leading `www.` or anything from the first `/`, `?` or `#`. */
export function normaliseDomain(domain: string | null | undefined): string {
  return (domain ?? '')
    .trim()
    .toLowerCase()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//, '')
    .replace(/^www\./, '')
    .replace(/[/?#].*$/, '');
}

/** How many of the given domains normalise to each value. */
export function countSharedDomains(domains: Array<string | null | undefined>): Map<string, number> {
  const counts = new Map<string, number>();
  for (const domain of domains) {
    const d = normaliseDomain(domain);
    if (d) counts.set(d, (counts.get(d) ?? 0) + 1);
  }
  return counts;
}

export function matchProject(
  target: Pick<SemrushSiteAuditTarget, 'domain' | 'sharedDomainCount'>,
  projects: SemrushProject[],
): SemrushProjectMatch {
  const { domain } = target;
  if (!domain) return { skipped: 'no domain in Argos' };
  if (target.sharedDomainCount > 1) return { skipped: `${target.sharedDomainCount} websites share ${domain}` };

  const matches = projects.filter((p) => normaliseDomain(p.url) === domain);
  if (matches.length === 0) return { skipped: `no SEMrush project for ${domain}` };
  if (matches.length > 1) return { skipped: `${matches.length} SEMrush projects match ${domain}` };

  const project = matches[0]!;
  if (!project.tools.some((t) => t.tool === 'siteaudit')) {
    return { skipped: `Site Audit not enabled on project ${project.project_id}` };
  }
  return { project };
}
