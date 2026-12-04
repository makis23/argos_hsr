// apps/server/src/modules/dev-tools/test-api-calls/shopify-api/seo-rules.ts
//
// Backend port of the frontend's app/utils/seo-rules.ts. Pure logic; used by
// the bulk-generate-drafts endpoint to pick which scanned items match the
// issue types selected in the Generate-drafts modal.
//
// Keep this in sync with shopify-seo-app/app/utils/seo-rules.ts.

// Import the type from service/types rather than the service barrel — the
// service modules import this file, so going through './service' would make
// the cycle real instead of type-only.

// SEO length standard (single source of truth, kept in sync with the
// statbid-meta-seo frontend seo-rules.ts and the generateSEO prompts):
//   Title       50–70 chars  (60 is the ideal; the brand suffix may take a
//               title to 70 before Google truncates)
//   Description 140–160 chars (the search-snippet sweet spot)
//
// TITLE_MAX matches service/template.ts TITLE_HARD_MAX (70) on purpose: the
// generator keeps "Product name | Brand" whole up to 70 and only drops the
// brand past that, so classifying at 60 re-flagged the app's own output as
// `title_too_short_or_long` the moment it was published.
/** Critical-length gates (2026-08): a present title under 20 chars or
 *  over 100 isn't "needs work", it's evidence of a clone/paste/upload error —
 *  the norm is ~60. The moderate band between these and TITLE_MIN/MAX stays
 *  needsWork. */
import type { SeoRow, IssueKey, Severity, IntrinsicClassification } from '@argos/types';

export const TITLE_CRITICAL_MIN = 20;
export const TITLE_CRITICAL_MAX = 100;
/** Description equivalents of the title gates. The norm is 140-160, so under
 *  50 chars is a stub and over 320 is usually the product body pasted in
 *  whole — both errors rather than weak copy. */
export const DESC_CRITICAL_MIN = 50;
export const DESC_CRITICAL_MAX = 320;
/** Fraction of the product title's significant words that must appear in the
 *  meta title; below this the meta title is flagged as diverging (typical
 *  clone-without-updating-meta symptom — "~70% of the product title missing"). */
export const TITLE_MATCH_MIN_RATIO = 0.3;

export const TITLE_MIN = 50;
export const TITLE_MAX = 70;
export const DESC_MIN = 140;
export const DESC_MAX = 160;


export const ISSUE_LABELS: Record<IssueKey, string> = {
  missing_title: 'Missing meta title',
  missing_description: 'Missing meta description',
  missing_all: 'Missing all metadata',
  title_too_short_or_long: 'Title too short or too long',
  title_extreme_length: 'Title extremely short or long',
  title_name_mismatch: 'Meta title mismatched with product title',
  description_too_short_or_long: 'Description too short or too long',
  description_extreme_length: 'Description extremely short or long',
  duplicate_title: 'Duplicate meta title',
  duplicate_description: 'Duplicate meta descriptions',
  good_title: 'Meta title present and optimised',
  good_description: 'Meta description present and optimised',
};


/** Severity bucket each issue falls into (mirrors the frontend seo-rules.ts). */
export const ISSUE_SEVERITY: Record<IssueKey, Severity> = {
  missing_title: 'critical',
  missing_description: 'critical',
  missing_all: 'critical',
  title_too_short_or_long: 'needsWork',
  // 2026-08: the extremes and duplicates are CRITICAL — a 10-char or
  // 300-char title, a title that ignores the product name, or metadata
  // copy-pasted across products all indicate something broke (clone/upload
  // errors), not merely suboptimal copy.
  title_extreme_length: 'critical',
  title_name_mismatch: 'critical',
  description_too_short_or_long: 'needsWork',
  description_extreme_length: 'critical',
  duplicate_title: 'critical',
  duplicate_description: 'critical',
  good_title: 'good',
  good_description: 'good',
};

/** The single most-severe bucket a row falls into, from its issue keys. */
export function rowSeverity(issues: IssueKey[]): Severity {
  if (issues.some((k) => ISSUE_SEVERITY[k] === 'critical')) return 'critical';
  if (issues.some((k) => ISSUE_SEVERITY[k] === 'needsWork')) return 'needsWork';
  return 'good';
}

/** Accepts either a canonical IssueKey or a human label from the UI. */
export function normaliseIssueIdentifier(input: string): IssueKey | null {
  const trimmed = input.trim();
  if ((ISSUE_LABELS as Record<string, string>)[trimmed]) {
    return trimmed as IssueKey;
  }
  const lower = trimmed.toLowerCase();
  for (const [k, v] of Object.entries(ISSUE_LABELS)) {
    if (v.toLowerCase() === lower) return k as IssueKey;
  }
  return null;
}

/**
 * Return each row paired with the IssueKeys it triggers. Duplicate detection
 * runs across the union of rows passed in.
 */
export function classifyRows(
  rows: SeoRow[],
): { row: SeoRow; issues: IssueKey[] }[] {
  const titleGroups = new Map<string, string[]>();
  const descGroups = new Map<string, string[]>();
  for (const row of rows) {
    if (row.metaTitle) {
      const k = row.metaTitle.trim();
      const arr = titleGroups.get(k) ?? [];
      arr.push(row.id);
      titleGroups.set(k, arr);
    }
    if (row.metaDescription) {
      const k = row.metaDescription.trim();
      const arr = descGroups.get(k) ?? [];
      arr.push(row.id);
      descGroups.set(k, arr);
    }
  }
  const duplicateTitleIds = new Set<string>();
  for (const [, ids] of titleGroups) {
    if (ids.length > 1) ids.forEach((id) => duplicateTitleIds.add(id));
  }
  const duplicateDescIds = new Set<string>();
  for (const [, ids] of descGroups) {
    if (ids.length > 1) ids.forEach((id) => duplicateDescIds.add(id));
  }

  return rows.map((row) => {
    const issues: IssueKey[] = [];
    const noT = row.metaTitle.trim() === '';
    const noD = row.metaDescription.trim() === '';

    if (noT && noD) issues.push('missing_all');
    if (noT) issues.push('missing_title');
    if (noD) issues.push('missing_description');

    if (!noT) {
      const len = row.metaTitle.length;
      const offLength = len < TITLE_MIN || len > TITLE_MAX;
      const dup = duplicateTitleIds.has(row.id);
      // Additive critical flags first, then the UNCHANGED original verdicts.
      if (len < TITLE_CRITICAL_MIN || len > TITLE_CRITICAL_MAX) {
        issues.push('title_extreme_length');
      }
      if (row.type === 'product' && titleDivergesFromName(row.name, row.metaTitle)) {
        issues.push('title_name_mismatch');
      }
      if (offLength) issues.push('title_too_short_or_long');
      if (dup) issues.push('duplicate_title');
      if (!offLength && !dup) issues.push('good_title');
    }
    if (!noD) {
      const len = row.metaDescription.length;
      const offLength = len < DESC_MIN || len > DESC_MAX;
      const dup = duplicateDescIds.has(row.id);
      if (len < DESC_CRITICAL_MIN || len > DESC_CRITICAL_MAX) {
        issues.push('description_extreme_length');
      }
      if (offLength) issues.push('description_too_short_or_long');
      if (dup) issues.push('duplicate_description');
      if (!offLength && !dup) issues.push('good_description');
    }

    return { row, issues };
  });
}

/** True if `row`'s classified issues intersect any of `wanted`. */
export function rowMatchesAny(
  classified: IssueKey[],
  wanted: Set<IssueKey>,
): boolean {
  for (const k of classified) {
    if (wanted.has(k)) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Bitmask encoding — THE canonical map.
//
// Mirrored by the DDL comment in
// apps/server/scripts/2026-08-13_blob_normalization_ddl.sql. Import these
// constants everywhere (runtime, rollup SQL, backfill script); never
// re-declare bit literals, or two implementations drift silently.
//
// On the RESOURCE tables (shopify_product/_collection/_page/_article) the
// mask holds INTRINSIC issues only — bits 5/6 are always 0 and duplicates
// live in the is_dup_title / is_dup_desc columns, so the corpus-wide
// duplicate recompute is one bulk UPDATE and `severity` (a stored generated
// column) follows for free.
//
// On the DRAFTS table (shopify_activity_log_draft) all 9 bits are used: a
// draft's issue list is a historical snapshot of what it was generated to
// fix, not derived state.
// ---------------------------------------------------------------------------
export const ISSUE_BIT: Record<IssueKey, number> = {
  missing_title: 1,
  missing_description: 2,
  missing_all: 4,
  title_too_short_or_long: 8,
  description_too_short_or_long: 16,
  duplicate_title: 32,
  duplicate_description: 64,
  good_title: 128,
  good_description: 256,
  title_extreme_length: 512,
  title_name_mismatch: 1024,
  description_extreme_length: 2048,
};

/** Bits whose presence makes a row `critical` / `needsWork`.
 *
 *  DOCUMENTATION CONSTANTS — no runtime consumer. The tables' `severity` is a
 *  STORED GENERATED column whose CASE expression hardcodes these values
 *  (`issue_mask & 7` / `& 24`, see the DDL); changing a bit's severity class
 *  therefore requires an ALTER of the generated column, not just an edit
 *  here. These exist so that requirement is discoverable from the code. */
export const CRITICAL_MASK =
  ISSUE_BIT.missing_title |
  ISSUE_BIT.missing_description |
  ISSUE_BIT.missing_all |
  ISSUE_BIT.title_extreme_length |
  ISSUE_BIT.title_name_mismatch |
  ISSUE_BIT.description_extreme_length; // 3591 — duplicates are also critical, via is_dup_* flags
export const NEEDSWORK_MASK =
  ISSUE_BIT.title_too_short_or_long | ISSUE_BIT.description_too_short_or_long; // 24

/**
 * 53-bit string hash (cyrb53), used for `title_hash` / `desc_hash`.
 *
 * Deliberately 53 bits, NOT 64: the shared `argosPool` is created without
 * `supportBigNumbers`, and `config/database.ts` may not be modified, so a
 * BIGINT above 2^53 comes back from the driver as an imprecise JS Number.
 * Round-tripping such a value into `WHERE title_hash IN (…)` would never
 * match and duplicate detection would silently find nothing. Staying inside
 * Number.MAX_SAFE_INTEGER makes the round-trip exact. Collision probability
 * at 75k values is ~6e-7.
 *
 * Hashes the TRIMMED string so grouping matches `classifyRows`, which keys
 * duplicate groups on `metaTitle.trim()`. Never group on the column itself:
 * utf8mb4_0900_ai_ci is case- and accent-insensitive and would invent
 * duplicates the app does not currently report.
 *
 * Returns null for an empty/whitespace-only value — `hash IS NULL` is then
 * exactly the `noT` / `noD` condition, which the duplicate recompute relies
 * on when restoring the `good_*` bit.
 */
export function hash53(value: string): number | null {
  const s = (value ?? '').trim();
  if (s === '') return null;
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}


/**
 * Row-local half of {@link classifyRows}, for one row, with no corpus.
 *
 * The `good_*` bit is set whenever the field is present and in-range; the
 * duplicate half of `classifyRows`' condition (`!offLength && !dup`) is
 * applied later — the duplicate recompute clears the good bit when it sets
 * `is_dup_*`, and {@link issueKeysFromMask} suppresses it at read time. That
 * split is what lets duplicate detection stay a bulk SQL UPDATE.
 *
 * Length is measured on the RAW string (matching `classifyRows`), while the
 * hash is over the trimmed one.
 */
/**
 * Does the meta title diverge from the product's own title? Tokenises the
 * product name into significant words (alphanumeric, 3+ chars) and checks
 * what fraction appear in the meta title. Below TITLE_MATCH_MIN_RATIO the
 * meta title is talking about something else — the classic symptom of a
 * cloned product whose meta fields were never updated. Names with fewer
 * than two significant words are never flagged (too little signal).
 */
export function titleDivergesFromName(name: string, metaTitle: string): boolean {
  const nameTokens = (name ?? '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3);
  if (nameTokens.length < 2) return false;
  const meta = (metaTitle ?? '').toLowerCase();
  const present = nameTokens.filter((w) => meta.includes(w)).length;
  return present / nameTokens.length < TITLE_MATCH_MIN_RATIO;
}

export function classifyIntrinsic(
  metaTitle: string,
  metaDescription: string,
  /** The resource's own display name — enables the divergence check. */
  name = '',
  /** Divergence applies to PRODUCTS only (clone-without-meta symptom);
   *  collection/page/article meta titles legitimately reshape the name. */
  resourceType?: string,
): IntrinsicClassification {
  const t = metaTitle ?? '';
  const d = metaDescription ?? '';
  const noT = t.trim() === '';
  const noD = d.trim() === '';

  let issueMask = 0;
  if (noT && noD) issueMask |= ISSUE_BIT.missing_all;
  if (noT) issueMask |= ISSUE_BIT.missing_title;
  if (noD) issueMask |= ISSUE_BIT.missing_description;

  // The existing verdicts below are UNCHANGED. The critical flags that
  // follow are purely ADDITIVE: a 300-char title is both
  // title_too_short_or_long (the old rule) and title_extreme_length (the new
  // one). No existing issue type's definition is narrowed by them.
  if (!noT) {
    const off = t.length < TITLE_MIN || t.length > TITLE_MAX;
    issueMask |= off ? ISSUE_BIT.title_too_short_or_long : ISSUE_BIT.good_title;
    if (t.length < TITLE_CRITICAL_MIN || t.length > TITLE_CRITICAL_MAX) {
      issueMask |= ISSUE_BIT.title_extreme_length;
    }
    if (resourceType === 'product' && titleDivergesFromName(name, t)) {
      issueMask |= ISSUE_BIT.title_name_mismatch;
    }
  }
  if (!noD) {
    const off = d.length < DESC_MIN || d.length > DESC_MAX;
    issueMask |= off ? ISSUE_BIT.description_too_short_or_long : ISSUE_BIT.good_description;
    if (d.length < DESC_CRITICAL_MIN || d.length > DESC_CRITICAL_MAX) {
      issueMask |= ISSUE_BIT.description_extreme_length;
    }
  }

  return { issueMask, titleHash: hash53(t), descHash: hash53(d) };
}

/**
 * Rebuild the `issues[]` array the API returns.
 *
 * Order matters — it reproduces `classifyRows`' push order exactly, because
 * the frontend derives a row's primary label from this array. Pass the
 * duplicate flags from the row's `is_dup_*` columns (resource tables); for
 * DRAFT rows, whose mask already carries bits 5/6, call with no flags.
 */
export function issueKeysFromMask(
  mask: number,
  isDupTitle = false,
  isDupDesc = false,
): IssueKey[] {
  const dupT = isDupTitle || (mask & ISSUE_BIT.duplicate_title) !== 0;
  const dupD = isDupDesc || (mask & ISSUE_BIT.duplicate_description) !== 0;
  const out: IssueKey[] = [];

  if (mask & ISSUE_BIT.missing_all) out.push('missing_all');
  if (mask & ISSUE_BIT.missing_title) out.push('missing_title');
  if (mask & ISSUE_BIT.missing_description) out.push('missing_description');

  if (mask & ISSUE_BIT.title_extreme_length) out.push('title_extreme_length');
  if (mask & ISSUE_BIT.title_name_mismatch) out.push('title_name_mismatch');
  if (mask & ISSUE_BIT.title_too_short_or_long) out.push('title_too_short_or_long');
  if (dupT) out.push('duplicate_title');
  // `good_title` only survives when the title is neither off-length nor a
  // duplicate — the suppression half of classifyRows:134.
  if (mask & ISSUE_BIT.good_title && !dupT) out.push('good_title');

  if (mask & ISSUE_BIT.description_extreme_length) out.push('description_extreme_length');
  if (mask & ISSUE_BIT.description_too_short_or_long) {
    out.push('description_too_short_or_long');
  }
  if (dupD) out.push('duplicate_description');
  if (mask & ISSUE_BIT.good_description && !dupD) out.push('good_description');

  return out;
}

/** Human `ISSUE_LABELS` strings → mask. Unrecognised labels contribute 0.
 *  Used to encode a draft's `issueTypes` and by the backfill script. */
export function maskFromIssueLabels(labels: readonly string[]): number {
  let mask = 0;
  for (const raw of labels) {
    const key = normaliseIssueIdentifier(raw);
    if (key) mask |= ISSUE_BIT[key];
  }
  return mask;
}

/** Inverse of {@link maskFromIssueLabels} — a draft's stored mask back into
 *  the human labels the frontend matches on. */
export function issueLabelsFromMask(mask: number): string[] {
  return issueKeysFromMask(mask).map((k) => ISSUE_LABELS[k]);
}
