// apps/server/src/modules/dev-tools/issue-analysis/aliases.ts
//
// Replaces client, website, domain, account and person values with stable aliases before a
// context leaves this server, and decodes a model's reply back. An alias is derived from the
// value's id with an HMAC, so the same client is CLIENT_3FA2C1 in every run and every issue —
// past-cause examples and model comparisons stay consistent. No mapping is stored.

import { createHmac } from 'crypto';
import type { IssueAliasEntry, IssueAliasKind, IssueAliasSeed } from '@argos/types';

const PREFIX: Record<IssueAliasKind, string> = {
  client: 'CLIENT',
  website: 'WEBSITE',
  domain: 'DOMAIN',
  account: 'ACCOUNT',
  person: 'PERSON',
};

/** Shorter values would match inside ordinary words. */
const MIN_VALUE_LENGTH = 3;

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function buildAliasEntries(seeds: IssueAliasSeed[], secret: string): IssueAliasEntry[] {
  const byReal = new Map<string, IssueAliasEntry>();
  for (const seed of seeds) {
    const digest = createHmac('sha256', secret).update(`${seed.kind}:${seed.key}`).digest('hex');
    const alias = `${PREFIX[seed.kind]}_${digest.slice(0, 6).toUpperCase()}`;
    for (const value of seed.values) {
      const real = value.trim();
      if (real.length < MIN_VALUE_LENGTH) continue;
      const lookup = real.toLowerCase();
      if (!byReal.has(lookup)) byReal.set(lookup, { kind: seed.kind, real, alias });
    }
  }
  // Longest first, so "Acme Outdoor" is replaced before "Acme".
  return [...byReal.values()].sort((a, b) => b.real.length - a.real.length);
}

function patternFor(entry: IssueAliasEntry): RegExp {
  const body = escapeRegex(entry.real);
  return entry.kind === 'account'
    ? new RegExp(`(?<![0-9])${body}(?![0-9])`, 'g')
    : new RegExp(`(?<![A-Za-z0-9])${body}(?![A-Za-z0-9])`, 'gi');
}

export function aliasText(text: string, entries: IssueAliasEntry[]): string {
  let out = text;
  for (const entry of entries) out = out.replace(patternFor(entry), entry.alias);
  return out;
}

/** Aliases every string in a JSON-like value; a number equal to an account id becomes its alias. */
export function aliasValue<T>(value: T, entries: IssueAliasEntry[]): T {
  const accounts = new Map(entries.filter((e) => e.kind === 'account').map((e) => [e.real, e.alias]));
  const walk = (node: unknown): unknown => {
    if (typeof node === 'string') return aliasText(node, entries);
    if (typeof node === 'number') return accounts.get(String(node)) ?? node;
    if (Array.isArray(node)) return node.map(walk);
    if (node && typeof node === 'object') {
      return Object.fromEntries(Object.entries(node as Record<string, unknown>).map(([k, v]) => [k, walk(v)]));
    }
    return node;
  };
  return walk(value) as T;
}

/** Turns aliases in a model's reply back into the first real value they stand for. */
export function decodeText(text: string, entries: IssueAliasEntry[]): string {
  const realFor = new Map<string, string>();
  for (const entry of entries) if (!realFor.has(entry.alias)) realFor.set(entry.alias, entry.real);
  if (realFor.size === 0) return text;
  const pattern = new RegExp(`\\b(?:${[...realFor.keys()].map(escapeRegex).join('|')})\\b`, 'g');
  return text.replace(pattern, (alias) => realFor.get(alias) ?? alias);
}

export function decodeValue<T>(value: T, entries: IssueAliasEntry[]): T {
  const walk = (node: unknown): unknown => {
    if (typeof node === 'string') return decodeText(node, entries);
    if (Array.isArray(node)) return node.map(walk);
    if (node && typeof node === 'object') {
      return Object.fromEntries(Object.entries(node as Record<string, unknown>).map(([k, v]) => [k, walk(v)]));
    }
    return node;
  };
  return walk(value) as T;
}
