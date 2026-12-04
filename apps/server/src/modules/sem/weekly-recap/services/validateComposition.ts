// apps/server/src/modules/sem/weekly-recap/services/validateComposition.ts
import { RECAP_SECTION_IDS, RecapComposition, RecapSectionId, RecapSectionRequest } from '@argos/types';
import { SECTION_REGISTRY } from './sections/registry';

/**
 * Check a caller-supplied composition before any data is fetched.
 *
 * Hand-written rather than schema-driven: this route already uses express-validator, and
 * Zod appears only in config/env.ts. A second validation pattern should not be introduced
 * here without the project owner's say-so.
 *
 * Throws with a message safe to return to the caller; never returns a partially valid
 * composition.
 */
export function validateComposition(value: unknown): RecapComposition {
  if (value === null || typeof value !== 'object') {
    throw new Error('composition is required and must be an object');
  }
  const candidate = value as { version?: unknown; sections?: unknown };

  if (candidate.version !== 1) {
    throw new Error(`composition.version must be 1 (received ${JSON.stringify(candidate.version)})`);
  }
  if (!Array.isArray(candidate.sections)) {
    throw new Error('composition.sections must be an array');
  }
  if (candidate.sections.length === 0) {
    throw new Error('composition.sections must contain at least one section');
  }

  const seen = new Set<RecapSectionId>();
  const sections: RecapSectionRequest[] = [];

  for (const raw of candidate.sections) {
    if (raw === null || typeof raw !== 'object') {
      throw new Error('each composition section must be an object');
    }
    const id = (raw as { id?: unknown }).id;
    if (typeof id !== 'string' || !RECAP_SECTION_IDS.includes(id as RecapSectionId)) {
      throw new Error(
        `unknown section ${JSON.stringify(id)} — must be one of: ${RECAP_SECTION_IDS.join(', ')}`
      );
    }
    // No section may repeat today. When a repeatable section arrives (a product breakout
    // rendered once per dimension, say), this becomes a per-entry `repeatable` flag on the
    // registry rather than a blanket rule.
    if (seen.has(id as RecapSectionId)) {
      throw new Error(`section '${id}' appears more than once`);
    }
    seen.add(id as RecapSectionId);

    // Delegates to the section's own validator, so the allow-list check for breakdowns
    // lives beside the builder that consumes them. Its RETURN VALUE is what gets stored —
    // never the caller's object. A composition is persisted verbatim and replayed months
    // later, so an unknown field accepted here is an unknown field in a database row
    // forever, and a migration to remove.
    const options = SECTION_REGISTRY[id as RecapSectionId].validate(raw as RecapSectionRequest);
    sections.push(
      (options === undefined ? { id } : { id, options }) as RecapSectionRequest
    );
  }

  return { version: 1, sections };
}
