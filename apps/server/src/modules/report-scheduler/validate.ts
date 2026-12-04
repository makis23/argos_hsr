// apps/server/src/modules/report-scheduler/validate.ts
import { IsoWeekday, RecapComposition } from '@argos/types';
import { SECTION_REGISTRY } from '../sem/weekly-recap/services/sections/registry';
import { validateComposition } from '../sem/weekly-recap/services/validateComposition';

/**
 * Practical rather than RFC-complete. The purpose is to catch an operator's typo at save
 * time instead of months later inside a job, not to adjudicate exotic addresses.
 */
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateName(value: unknown): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error('name is required');
  }
  const trimmed = value.trim();
  if (trimmed.length > 120) {
    throw new Error('name must be 120 characters or fewer');
  }
  return trimmed;
}

export function validateSendDay(value: unknown): IsoWeekday {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 7) {
    throw new Error('sendDay must be an ISO weekday, 1 (Monday) to 7 (Sunday)');
  }
  return value as IsoWeekday;
}

export function validateRecipients(value: unknown): string[] {
  if (!Array.isArray(value)) {
    throw new Error('recipients must be an array of email addresses');
  }
  const out: string[] = [];
  for (const raw of value) {
    if (typeof raw !== 'string' || !EMAIL.test(raw.trim())) {
      throw new Error(`recipients contains an invalid email address: ${JSON.stringify(raw)}`);
    }
    const trimmed = raw.trim();
    // De-duplicated so a copy-pasted list cannot email the same person twice.
    if (!out.includes(trimmed)) out.push(trimmed);
  }
  if (out.length === 0) {
    throw new Error('at least one recipient is required');
  }
  return out;
}

/**
 * The composition rules for a SCHEDULED report, which are stricter than for one built on
 * screen: a section whose registry entry says it is not schedulable is refused here even
 * though the builder will happily render it.
 *
 * Enforced server-side rather than only in the dialog, so a direct POST cannot schedule a
 * narrative that nobody will read before a client does.
 */
export function validateScheduleComposition(value: unknown): RecapComposition {
  const composition = validateComposition(value);
  const unschedulable = composition.sections
    .map((s) => s.id)
    .filter((id) => !SECTION_REGISTRY[id].schedulable);
  if (unschedulable.length > 0) {
    throw new Error(
      `these sections cannot be scheduled: ${unschedulable.join(', ')}. They need a person ` +
      'to review their output before it reaches a client.'
    );
  }
  return composition;
}
