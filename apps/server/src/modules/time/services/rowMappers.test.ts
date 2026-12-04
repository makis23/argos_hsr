// apps/server/src/modules/time/services/rowMappers.test.ts
import { describe, it, expect } from 'vitest';
import type { RowDataPacket } from 'mysql2/promise';
import { mapCategoryRow, mapProfileRow, mapRateRow, mapRateViewRow } from './rowMappers';

const row = (o: Record<string, unknown>) => o as RowDataPacket;

describe('mapCategoryRow', () => {
  it('maps snake_case columns to the typed shape', () => {
    expect(mapCategoryRow(row({
      id: 3, code: 'seo_module', display_name: 'SEO Module',
      category_type: 'module', system_area: 'Core service',
      is_selectable: 1, display_order: 80,
    }))).toEqual({
      id: 3, code: 'seo_module', displayName: 'SEO Module',
      categoryType: 'module', systemArea: 'Core service',
      isSelectable: true, displayOrder: 80,
    });
  });

  it('converts TINYINT 0 to false rather than leaving it truthy', () => {
    expect(mapCategoryRow(row({
      id: 19, code: 'unclassified_legacy', display_name: 'Unclassified Legacy',
      category_type: 'legacy', system_area: null, is_selectable: 0, display_order: 900,
    })).isSelectable).toBe(false);
  });

  it('keeps a null system_area null rather than coercing to empty string', () => {
    expect(mapCategoryRow(row({
      id: 19, code: 'unclassified_legacy', display_name: 'Unclassified Legacy',
      category_type: 'legacy', system_area: null, is_selectable: 0, display_order: 900,
    })).systemArea).toBeNull();
  });
});

describe('mapProfileRow', () => {
  it('maps a profile with a linked user', () => {
    expect(mapProfileRow(row({
      id: 7, user_id: 5, display_name: 'Andrew Flicker',
      timezone: 'America/Los_Angeles', is_paid_hourly: 0, is_active: 1,
      tracking_start_date: '2026-09-01',
    }))).toEqual({
      id: 7, userId: 5, displayName: 'Andrew Flicker',
      timezone: 'America/Los_Angeles', isPaidHourly: false, isActive: true,
      trackingStartDate: '2026-09-01',
    });
  });

  it('keeps user_id null for a history-only profile', () => {
    // Nine people in the Harvest export have no Argos account (HM-01).
    expect(mapProfileRow(row({
      id: 8, user_id: null, display_name: 'Kyryl Dubinin',
      timezone: 'UTC', is_paid_hourly: 1, is_active: 0, tracking_start_date: null,
    }))).toEqual({
      id: 8, userId: null, displayName: 'Kyryl Dubinin',
      timezone: 'UTC', isPaidHourly: true, isActive: false, trackingStartDate: null,
    });
  });

  it('formats a Date from the driver as a YYYY-MM-DD string', () => {
    // mysql2 returns DATE columns as Date objects unless configured otherwise;
    // the rest of the module treats local dates as strings.
    //
    // Constructed at LOCAL midnight, which is what the driver actually hands
    // back (see the next test). This used to be `Date.UTC(2026, 8, 1)`, which
    // made the assertion depend on the machine's UTC offset: `toLocalDate`
    // reads local components, so a UTC-midnight input renders as the PREVIOUS
    // day in any negative-offset zone and the test failed everywhere west of
    // Greenwich. It survived commit 2c815e1a, which corrected the mapper to
    // read local components and added the sibling test below, but left this
    // one asserting the old behaviour.
    const mapped = mapProfileRow(row({
      id: 9, user_id: 5, display_name: 'X', timezone: 'UTC',
      is_paid_hourly: 0, is_active: 1,
      tracking_start_date: new Date(2026, 8, 1),
    }));
    expect(mapped.trackingStartDate).toBe('2026-09-01');
  });

  it('formats a local-midnight Date (as mysql2 actually returns it) without shifting the day', () => {
    // mysql2 returns DATE columns as a JS Date at LOCAL midnight, not UTC
    // midnight (config/database.ts sets neither `timezone` nor `dateStrings`).
    // new Date(2026, 0, 15) is local midnight on 2026-01-15 — in any
    // positive-UTC-offset zone, toISOString() would render the previous day.
    const mapped = mapProfileRow(row({
      id: 10, user_id: 5, display_name: 'Y', timezone: 'UTC',
      is_paid_hourly: 0, is_active: 1,
      tracking_start_date: new Date(2026, 0, 15),
    }));
    expect(mapped.trackingStartDate).toBe('2026-01-15');
  });
});

describe('mapRateRow', () => {
  it('maps a rate row and coerces DECIMAL strings to numbers', () => {
    // mysql2 returns DECIMAL as a string to avoid float loss.
    expect(mapRateRow(row({
      id: 2, profile_id: 7, effective_from: '2026-09-01', role_name: 'Strategist',
      expected_weekly_hours: '40.00', cost_rate: '100.00', billable_rate: '150.00',
    }))).toEqual({
      id: 2, profileId: 7, effectiveFrom: '2026-09-01', roleName: 'Strategist',
      expectedWeeklyHours: 40, costRate: 100, billableRate: 150,
    });
  });

  it('formats a Date effective_from as a string', () => {
    // Local midnight, matching what the driver returns — see the same
    // correction on `mapProfileRow`'s Date test above.
    expect(mapRateRow(row({
      id: 3, profile_id: 7, effective_from: new Date(2026, 0, 1),
      role_name: 'Analyst', expected_weekly_hours: '20.00',
      cost_rate: '50.00', billable_rate: '0.00',
    })).effectiveFrom).toBe('2026-01-01');
  });

  it('formats a local-midnight Date effective_from without shifting the day', () => {
    // Same local-midnight concern as mapProfileRow: effectiveFrom feeds
    // resolveRateFor's lexical date comparison, so a shifted day can select
    // the wrong rate.
    expect(mapRateRow(row({
      id: 4, profile_id: 7, effective_from: new Date(2026, 0, 15),
      role_name: 'Analyst', expected_weekly_hours: '20.00',
      cost_rate: '50.00', billable_rate: '0.00',
    })).effectiveFrom).toBe('2026-01-15');
  });

  it('throws on a string carrying a time component rather than accepting it as a LocalDate', () => {
    // LocalDate is a bare string alias, so a datetime string would otherwise
    // pass straight into resolveRateFor's lexical comparison and select the
    // wrong rate. A driver or column-type change must fail loudly here.
    expect(() => mapRateRow(row({
      id: 6, profile_id: 7, effective_from: '2026-01-15 00:00:00',
      role_name: 'Analyst', expected_weekly_hours: '20.00',
      cost_rate: '50.00', billable_rate: '0.00',
    }))).toThrow(/2026-01-15 00:00:00/);
  });

  it('throws rather than silently defaulting when effective_from is null', () => {
    // resolveRateFor compares dates lexically; an empty-string fallback would
    // sort before every real date and silently select the wrong rate.
    expect(() => mapRateRow(row({
      id: 5, profile_id: 7, effective_from: null,
      role_name: 'Analyst', expected_weekly_hours: '20.00',
      cost_rate: '50.00', billable_rate: '0.00',
    }))).toThrow(/effective_from/);
  });
});

describe('mapRateViewRow', () => {
  const row = {
    id: 3, profile_id: 7, effective_from: new Date(2026, 8, 1),
    role_name: 'Strategist', expected_weekly_hours: '40.00',
    cost_rate: '55.00', billable_rate: '120.00',
  } as unknown as RowDataPacket;

  it('includes cost fields when the caller may see them', () => {
    const view = mapRateViewRow(row, true);
    expect(view.costRate).toBe(55);
    expect(view.billableRate).toBe(120);
  });

  it('omits the cost keys entirely when the caller may not', () => {
    const view = mapRateViewRow(row, false);
    expect('costRate' in view).toBe(false);
    expect('billableRate' in view).toBe(false);
  });

  it('keeps role and expected hours for an unauthorized caller', () => {
    const view = mapRateViewRow(row, false);
    expect(view.roleName).toBe('Strategist');
    expect(view.expectedWeeklyHours).toBe(40);
  });

  it('formats effective_from from local components', () => {
    expect(mapRateViewRow(row, false).effectiveFrom).toBe('2026-09-01');
  });

  it('throws when includeCost is true but the row has no cost columns', () => {
    // Guards against includeCost disagreeing with the columns actually
    // selected (e.g. rateColumnsFor(false) but includeCost: true at the call
    // site) — toNumber(undefined) would otherwise silently become NaN/null.
    const noCostRow = {
      id: 3, profile_id: 7, effective_from: new Date(2026, 8, 1),
      role_name: 'Strategist', expected_weekly_hours: '40.00',
    } as unknown as RowDataPacket;
    expect(() => mapRateViewRow(noCostRow, true)).toThrow(/includeCost/);
  });
});
