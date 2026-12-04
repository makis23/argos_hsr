// apps/server/src/modules/time/services/entryRules.test.ts
import { describe, it, expect } from 'vitest';
import {
  validateEntryCreate, validateEntryUpdate, validateTimerStart, validateTimerStop,
  validateOverride, validateClear, decideTimerStop, TIMER_CONFIRM_MINUTES,
} from './entryRules';
import { ValidationError } from './writeErrors';

const validCreate = {
  localWorkDate: '2026-08-18',
  clientRecordId: 42,
  categoryId: 7,
  minutes: 90,
  note: '  drafted the recap  ',
};

describe('validateEntryCreate', () => {
  it('accepts a complete entry and trims the note', () => {
    expect(validateEntryCreate(validCreate)).toEqual({
      localWorkDate: '2026-08-18',
      clientRecordId: 42,
      categoryId: 7,
      minutes: 90,
      note: 'drafted the recap',
    });
  });

  it('turns a whitespace-only note into null rather than storing blanks', () => {
    expect(validateEntryCreate({ ...validCreate, note: '   ' }).note).toBeNull();
  });

  it('accepts an omitted note as null (TE-03 — notes are optional)', () => {
    const { note: _dropped, ...withoutNote } = validCreate;
    expect(validateEntryCreate(withoutNote).note).toBeNull();
  });

  it('rejects a non-object body', () => {
    expect(() => validateEntryCreate('nope')).toThrow(ValidationError);
    expect(() => validateEntryCreate(null)).toThrow(ValidationError);
    expect(() => validateEntryCreate([validCreate])).toThrow(ValidationError);
  });

  it('rejects an impossible calendar date that matches the shape', () => {
    expect(() => validateEntryCreate({ ...validCreate, localWorkDate: '2026-02-30' }))
      .toThrow(/real date/);
  });

  it('rejects zero and negative durations (ME-04)', () => {
    expect(() => validateEntryCreate({ ...validCreate, minutes: 0 })).toThrow(/greater than zero/);
    expect(() => validateEntryCreate({ ...validCreate, minutes: -30 })).toThrow(/greater than zero/);
  });

  it('rejects a single entry over 24 hours (TE-09)', () => {
    expect(() => validateEntryCreate({ ...validCreate, minutes: 1441 })).toThrow(/1440/);
  });

  it('accepts a single entry of exactly 24 hours', () => {
    expect(validateEntryCreate({ ...validCreate, minutes: 1440 }).minutes).toBe(1440);
  });

  it('rejects a fractional duration — minutes are integers', () => {
    expect(() => validateEntryCreate({ ...validCreate, minutes: 90.5 })).toThrow(ValidationError);
  });

  it('rejects a missing or non-numeric entity and category', () => {
    expect(() => validateEntryCreate({ ...validCreate, clientRecordId: undefined })).toThrow(/clientRecordId/);
    expect(() => validateEntryCreate({ ...validCreate, categoryId: 'seo' })).toThrow(/categoryId/);
  });
});

describe('validateEntryUpdate', () => {
  it('accepts a patch of one field and omits the rest', () => {
    expect(validateEntryUpdate({ minutes: 45 })).toEqual({ minutes: 45 });
  });

  it('accepts an explicit null note as a clear', () => {
    expect(validateEntryUpdate({ note: null })).toEqual({ note: null });
  });

  it('rejects an empty patch, which would write an audit event for no change', () => {
    expect(() => validateEntryUpdate({})).toThrow(/at least one field/);
  });

  it('applies the same duration bounds as a create', () => {
    expect(() => validateEntryUpdate({ minutes: 0 })).toThrow(/greater than zero/);
    expect(() => validateEntryUpdate({ minutes: 1441 })).toThrow(/1440/);
  });

  it('rejects an unknown field rather than ignoring it', () => {
    expect(() => validateEntryUpdate({ minutes: 45, costRateSnapshot: 1 })).toThrow(/costRateSnapshot/);
  });
});

describe('validateTimerStart', () => {
  it('accepts an entity and category with an optional note', () => {
    expect(validateTimerStart({ clientRecordId: 42, categoryId: 7, note: 'x' }))
      .toEqual({ clientRecordId: 42, categoryId: 7, note: 'x' });
  });

  it('accepts a start with no note (TM-01)', () => {
    expect(validateTimerStart({ clientRecordId: 42, categoryId: 7 }).note).toBeNull();
  });

  it('rejects a start with no category', () => {
    expect(() => validateTimerStart({ clientRecordId: 42 })).toThrow(/categoryId/);
  });
});

describe('validateTimerStop', () => {
  it('accepts an empty body as the normal stop', () => {
    expect(validateTimerStop({})).toEqual({});
    expect(validateTimerStop(undefined)).toEqual({});
  });

  it('accepts a confirmation', () => {
    expect(validateTimerStop({ confirm: true })).toEqual({ confirm: true });
  });

  it('accepts a corrected duration inside the single-entry bound', () => {
    expect(validateTimerStop({ correctedMinutes: 480 })).toEqual({ correctedMinutes: 480 });
  });

  it('rejects a corrected duration of zero or over 24 hours', () => {
    expect(() => validateTimerStop({ correctedMinutes: 0 })).toThrow(ValidationError);
    expect(() => validateTimerStop({ correctedMinutes: 1441 })).toThrow(ValidationError);
  });

  it('rejects confirm and correctedMinutes together — they mean different things', () => {
    expect(() => validateTimerStop({ confirm: true, correctedMinutes: 60 }))
      .toThrow(/not both/);
  });
});

describe('validateOverride', () => {
  it('accepts a value with a reason and trims it', () => {
    expect(validateOverride({ effectiveBillable: false, reason: '  internal rework  ' }))
      .toEqual({ effectiveBillable: false, reason: 'internal rework' });
  });

  it('requires a reason (BL-04)', () => {
    expect(() => validateOverride({ effectiveBillable: false })).toThrow(/reason/);
    expect(() => validateOverride({ effectiveBillable: false, reason: '   ' })).toThrow(/reason/);
  });

  it('rejects a reason over the 500-character column', () => {
    expect(() => validateOverride({ effectiveBillable: true, reason: 'x'.repeat(501) }))
      .toThrow(/500/);
  });

  it('accepts a reason of exactly 500 characters', () => {
    expect(validateOverride({ effectiveBillable: true, reason: 'x'.repeat(500) }).reason)
      .toHaveLength(500);
  });

  it('requires effectiveBillable to be a boolean, not a truthy value', () => {
    expect(() => validateOverride({ effectiveBillable: 'yes', reason: 'r' }))
      .toThrow(/effectiveBillable/);
  });
});

describe('validateClear', () => {
  it('requires a reason for the clear too', () => {
    expect(validateClear({ reason: 'raised in error' })).toEqual({ reason: 'raised in error' });
    expect(() => validateClear({})).toThrow(/reason/);
  });
});

describe('decideTimerStop', () => {
  it('splits a normal stop without asking', () => {
    expect(decideTimerStop(480, {})).toEqual({ verdict: 'split', minutes: null, canConfirm: true });
  });

  it('splits a stop landing exactly on the confirmation threshold', () => {
    expect(decideTimerStop(TIMER_CONFIRM_MINUTES, {}).verdict).toBe('split');
  });

  it('asks for confirmation one minute past the threshold', () => {
    const decision = decideTimerStop(TIMER_CONFIRM_MINUTES + 1, {});
    expect(decision.verdict).toBe('needsConfirm');
    expect(decision.canConfirm).toBe(true);
  });

  it('proceeds once the member confirms', () => {
    expect(decideTimerStop(3720, { confirm: true }).verdict).toBe('confirmed');
  });

  it('refuses to confirm a span the splitter cannot handle', () => {
    const spanMinutes = 32 * 24 * 60;
    expect(decideTimerStop(spanMinutes, {}).verdict).toBe('tooLong');
    expect(decideTimerStop(spanMinutes, {}).canConfirm).toBe(false);
    expect(decideTimerStop(spanMinutes, { confirm: true }).verdict).toBe('tooLong');
  });

  it('accepts a corrected duration whatever the span, including an unsplittable one', () => {
    expect(decideTimerStop(3720, { correctedMinutes: 90 }))
      .toEqual({ verdict: 'corrected', minutes: 90, canConfirm: true });
    expect(decideTimerStop(32 * 24 * 60, { correctedMinutes: 90 }).verdict).toBe('corrected');
  });
});
