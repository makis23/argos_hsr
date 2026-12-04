// apps/server/src/modules/sem/sem-budgets/services/siteAccountScope.test.ts
import { describe, it, expect } from 'vitest';
import { resolveSiteAccountScope, selectAccountProbeSites } from './siteAccountScope';

// Weaver's real shape: Leather Supply and Livestock share an account, Equine owns one.
const WEAVER = [
  { accountId: '4247630085', siteId: '4553' },
  { accountId: '4247630085', siteId: '4609' },
  { accountId: '7826915815', siteId: '10003' }
];

describe('resolveSiteAccountScope', () => {
  it('treats a site whose account serves only it as label-blind', () => {
    const scope = resolveSiteAccountScope([{ accountId: '7826915815', siteId: '10003' }]);

    expect(scope.labelBlindSites).toEqual(new Set(['10003']));
  });

  it('excludes sites that share an account, since a label is the only thing separating them', () => {
    const scope = resolveSiteAccountScope(WEAVER.slice(0, 2));

    expect(scope.labelBlindSites).toEqual(new Set());
  });

  it('separates the dedicated site from the shared ones on the same client', () => {
    expect(resolveSiteAccountScope(WEAVER).labelBlindSites).toEqual(new Set(['10003']));
  });

  it('excludes a site holding one dedicated and one shared account, because the shared one cannot be scoped', () => {
    const scope = resolveSiteAccountScope([
      { accountId: '111', siteId: '10003' },
      { accountId: '222', siteId: '10003' },
      { accountId: '222', siteId: '4553' }
    ]);

    expect(scope.labelBlindSites).toEqual(new Set());
  });

  it('keeps a site label-blind when the same account/site pair is listed twice', () => {
    const scope = resolveSiteAccountScope([
      { accountId: '111', siteId: '10003' },
      { accountId: '111', siteId: '10003' }
    ]);

    expect(scope.labelBlindSites).toEqual(new Set(['10003']));
  });

  it('reports the accounts owned by label-blind sites, so their unlabelled spend is not double-claimed', () => {
    expect(resolveSiteAccountScope(WEAVER).labelBlindAccountIds).toEqual(new Set(['7826915815']));
  });

  it('reports no owned accounts when every account is shared', () => {
    expect(resolveSiteAccountScope(WEAVER.slice(0, 2)).labelBlindAccountIds).toEqual(new Set());
  });

  it('records every account serving each site', () => {
    const scope = resolveSiteAccountScope(WEAVER);

    expect(scope.accountsBySite.get('4553')).toEqual(new Set(['4247630085']));
    expect(scope.accountsBySite.get('10003')).toEqual(new Set(['7826915815']));
  });

  it('returns nothing for no mappings', () => {
    const scope = resolveSiteAccountScope([]);

    expect(scope.labelBlindSites).toEqual(new Set());
    expect(scope.labelBlindAccountIds).toEqual(new Set());
  });
});

describe('selectAccountProbeSites', () => {
  it('collapses sites sharing an account to one representative', () => {
    const { accountsBySite } = resolveSiteAccountScope(WEAVER);

    expect(selectAccountProbeSites(['4553', '4609', '10003'], accountsBySite)).toEqual(['4553', '10003']);
  });

  it('keeps the first site of a shared group, following the order given', () => {
    const { accountsBySite } = resolveSiteAccountScope(WEAVER);

    expect(selectAccountProbeSites(['4609', '4553', '10003'], accountsBySite)).toEqual(['4609', '10003']);
  });

  it('keeps every site when none share an account', () => {
    const { accountsBySite } = resolveSiteAccountScope([
      { accountId: '111', siteId: 'a' },
      { accountId: '222', siteId: 'b' }
    ]);

    expect(selectAccountProbeSites(['a', 'b'], accountsBySite)).toEqual(['a', 'b']);
  });

  it('skips sites with no Google account at all', () => {
    const { accountsBySite } = resolveSiteAccountScope([{ accountId: '111', siteId: 'a' }]);

    expect(selectAccountProbeSites(['a', 'no-account-site'], accountsBySite)).toEqual(['a']);
  });

  it('treats sites holding the same pair of accounts as one group', () => {
    const { accountsBySite } = resolveSiteAccountScope([
      { accountId: '111', siteId: 'a' },
      { accountId: '222', siteId: 'a' },
      { accountId: '222', siteId: 'b' },
      { accountId: '111', siteId: 'b' }
    ]);

    expect(selectAccountProbeSites(['a', 'b'], accountsBySite)).toEqual(['a']);
  });
});
