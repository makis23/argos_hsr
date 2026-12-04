// apps/server/src/modules/time/services/import/classify.test.ts
import { describe, it, expect } from 'vitest';
import type { HarvestRow, ImportRule } from '@argos/types';
import { scopeForClient, classifyRow } from './classify';

function row(overrides: Partial<HarvestRow> = {}): HarvestRow {
  return {
    date: '2026-01-01',
    client: 'Dungarees',
    project: 'SEO',
    task: 'SEO / Content',
    notes: '',
    hours: 1,
    billable: true,
    firstName: 'A',
    lastName: 'B',
    roles: 'Specialist',
    billableRate: null,
    costRate: null,
    ...overrides,
  };
}

function rule(overrides: Partial<ImportRule> = {}): ImportRule {
  return {
    id: 1,
    scope: 'any',
    legacyProject: 'SEO',
    legacyTask: 'SEO / Content',
    categoryCode: 'seo_module',
    confidence: 'high',
    ruleSummary: null,
    isActive: true,
    ...overrides,
  };
}

describe('scopeForClient', () => {
  it('classifies StatBid as internal', () => {
    expect(scopeForClient('StatBid')).toBe('statbid_internal');
  });

  it('classifies any Poolaroo entity as the lab scope', () => {
    expect(scopeForClient('Poolaroo, Inc.')).toBe('poolaroo');
    expect(scopeForClient('Poolaroo')).toBe('poolaroo');
  });

  it('classifies everything else as an external client', () => {
    expect(scopeForClient('Dungarees')).toBe('external_client');
    expect(scopeForClient("Jeff's Internal Client")).toBe('external_client');
  });
});

describe('classifyRow', () => {
  it('marks a high-confidence match as auto', () => {
    expect(classifyRow(row(), [rule()])).toEqual({
      status: 'auto',
      categoryCode: 'seo_module',
      matchedRuleId: 1,
    });
  });

  it('marks a medium-confidence match as review, keeping the suggestion', () => {
    const result = classifyRow(row(), [rule({ confidence: 'medium' })]);
    expect(result.status).toBe('review');
    expect(result.categoryCode).toBe('seo_module');
  });

  it('marks a low-confidence match as review', () => {
    expect(classifyRow(row(), [rule({ confidence: 'low' })]).status).toBe('review');
  });

  it('marks a rule with no category as review with no suggestion', () => {
    const result = classifyRow(row(), [rule({ categoryCode: null })]);
    expect(result).toEqual({ status: 'review', categoryCode: null, matchedRuleId: 1 });
  });

  it('marks a row with no matching rule as unmapped', () => {
    const result = classifyRow(row({ task: 'Growth Projects' }), [rule()]);
    expect(result).toEqual({ status: 'unmapped', categoryCode: null, matchedRuleId: null });
  });

  it('prefers a scope-specific rule over an any-scope rule', () => {
    const anyRule = rule({ id: 1, scope: 'any', categoryCode: 'seo_module' });
    const scoped = rule({ id: 2, scope: 'poolaroo', categoryCode: 'ecommerce_operations' });
    const result = classifyRow(row({ client: 'Poolaroo, Inc.' }), [anyRule, scoped]);
    expect(result.matchedRuleId).toBe(2);
    expect(result.categoryCode).toBe('ecommerce_operations');
  });

  it('falls back to the any-scope rule when no scoped rule matches', () => {
    const anyRule = rule({ id: 1, scope: 'any' });
    const scoped = rule({ id: 2, scope: 'statbid_internal', categoryCode: 'team_success' });
    const result = classifyRow(row({ client: 'Dungarees' }), [anyRule, scoped]);
    expect(result.matchedRuleId).toBe(1);
  });

  it('ignores inactive rules', () => {
    expect(classifyRow(row(), [rule({ isActive: false })]).status).toBe('unmapped');
  });

  it('matches on project and task exactly, not loosely', () => {
    expect(classifyRow(row({ project: 'SEO ' }), [rule()]).status).toBe('unmapped');
  });
});
