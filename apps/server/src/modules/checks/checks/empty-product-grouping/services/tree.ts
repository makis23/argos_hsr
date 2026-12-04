// apps/server/src/modules/checks/checks/empty-product-grouping/services/tree.ts
//
// Rebuilds listing group trees and turns every included unit into the conditions a product must
// meet to land in it. A catch-all ("Everything else") matches what its siblings don't, so its
// condition is "not in" the siblings' values. A node is a catch-all when its row carries no
// value; nothing here depends on how the API encodes an empty case value.
import type { EpgCondition, EpgDimensionKind, EpgLeaf, EpgListingNode, EpgTreeResult } from '@argos/types';
import { normalize } from './match';

const LABELS: Record<EpgDimensionKind, (level: number | null) => string> = {
  brand: () => 'brand',
  item_id: () => 'item ID',
  product_type: (l) => `product type L${l}`,
  custom_attribute: (l) => `custom label ${l}`,
  category: (l) => `category L${l}`,
  channel: () => 'channel',
  channel_exclusivity: () => 'channel exclusivity',
  condition: () => 'condition',
};

export function segmentLabel(kind: EpgDimensionKind, level: number | null): string {
  return LABELS[kind](level);
}

/** What one node contributes to its descendants' paths. */
type Step =
  | { kind: 'root' }
  | { kind: 'unsupported' }
  | { kind: 'match_all' }
  | { kind: 'condition'; condition: EpgCondition; segment: string; isCatchAll: boolean };

const hasValue = (n: EpgListingNode) => n.caseValue !== null && n.caseValue.value !== null;

function stepFor(node: EpgListingNode, siblings: EpgListingNode[]): Step {
  if (node.parentResourceName === null) return { kind: 'root' };

  const cv = node.caseValue;
  if (cv && cv.kind === 'unsupported') return { kind: 'unsupported' };

  if (cv && cv.value !== null) {
    const kind = cv.kind as EpgDimensionKind;
    const value = normalize(kind, cv.value);
    return {
      kind: 'condition',
      condition: { kind, level: cv.level, op: 'eq', values: [value] },
      segment: `${segmentLabel(kind, cv.level)} = ${value}`,
      isCatchAll: false,
    };
  }

  // Catch-all: take the dimension from the valued siblings.
  const valued = siblings.filter((s) => s !== node && hasValue(s));
  if (valued.length === 0) return { kind: 'match_all' };
  const supported = valued.filter((s) => s.caseValue!.kind !== 'unsupported');
  if (supported.length === 0) return { kind: 'unsupported' };

  const { kind, level } = supported[0]!.caseValue! as { kind: EpgDimensionKind; level: number | null };
  const values = supported
    .filter((s) => s.caseValue!.kind === kind && s.caseValue!.level === level)
    .map((s) => normalize(kind, s.caseValue!.value!));
  return {
    kind: 'condition',
    condition: { kind, level, op: 'not_in', values: [...new Set(values)] },
    segment: `${segmentLabel(kind, level)} = everything else`,
    isCatchAll: true,
  };
}

export function buildLeaves(nodes: EpgListingNode[]): EpgTreeResult {
  const byId = new Map(nodes.map((n) => [n.resourceName, n]));
  const children = new Map<string, EpgListingNode[]>();
  for (const n of nodes) {
    if (n.parentResourceName === null) continue;
    const list = children.get(n.parentResourceName) ?? [];
    list.push(n);
    children.set(n.parentResourceName, list);
  }

  const steps = new Map<string, Step>();
  const stepOf = (n: EpgListingNode): Step => {
    let s = steps.get(n.resourceName);
    if (!s) {
      s = stepFor(n, n.parentResourceName ? children.get(n.parentResourceName) ?? [] : []);
      steps.set(n.resourceName, s);
    }
    return s;
  };

  const leaves: EpgLeaf[] = [];
  let skipped = 0;

  for (const leaf of nodes) {
    if (leaf.type !== 'UNIT_INCLUDED') continue;

    // Walk up to the root, collecting each node's step.
    const chain: Step[] = [];
    let cur: EpgListingNode | undefined = leaf;
    let broken = false;
    while (cur) {
      chain.unshift(stepOf(cur));
      if (cur.parentResourceName === null) break;
      cur = byId.get(cur.parentResourceName);
      if (!cur) broken = true; // parent missing from the query (e.g. removed): can't evaluate
    }

    if (broken || chain.some((s) => s.kind === 'unsupported')) {
      skipped++;
      continue;
    }

    const conditionSteps = chain.filter(
      (s): s is Extract<Step, { kind: 'condition' }> => s.kind === 'condition',
    );
    const own = chain[chain.length - 1]!;
    leaves.push({
      node: leaf,
      conditions: conditionSteps.map((s) => s.condition),
      isCatchAll: own.kind === 'condition' && own.isCatchAll,
      path: conditionSteps.length ? conditionSteps.map((s) => s.segment).join(' > ') : 'All products',
    });
  }

  return { leaves, skipped };
}
