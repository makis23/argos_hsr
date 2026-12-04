// apps/server/src/modules/jobs/alerts/brand-terms-nonbrand/services/detection.test.ts
import { describe, expect, it } from 'vitest';
import { deriveBrandToken, isBrandDominant, wordBoundaryMatch } from './detection';

describe('deriveBrandToken', () => {
  it('prefers digit+letter collapsed name over a generic product word (123Inkjets)', () => {
    expect(deriveBrandToken('123Inkjets.com')).toBe('123inkjets');
    expect(deriveBrandToken('123Inkjets')).toBe('123inkjets');
  });

  it('does not let "for ink jets" pass the 123Inkjets brand-term gate', () => {
    const token = deriveBrandToken('123Inkjets.com');
    const kw = 'for ink jets';
    expect(token).toBe('123inkjets');
    expect(kw.replace(/[^a-z0-9]/g, '').includes(token)).toBe(false);
  });

  it('still derives a word token for letter-only brand names', () => {
    expect(deriveBrandToken('Dungarees')).toBe('dungarees');
    expect(deriveBrandToken('BaseballMonkey')).toBe('baseball');
    expect(deriveBrandToken('Simply Seattle')).toBe('seattle');
  });
});

describe('isBrandDominant / wordBoundaryMatch (regression)', () => {
  it('exact brand phrase is brand-dominant', () => {
    expect(wordBoundaryMatch('for ink jets', 'for ink jets')).toBe(true);
    expect(isBrandDominant('for ink jets', 'for ink jets')).toBe(true);
  });
});
