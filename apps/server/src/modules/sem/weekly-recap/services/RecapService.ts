// apps/server/src/modules/sem/weekly-recap/services/RecapService.ts
import { RowDataPacket } from 'mysql2/promise';
import {
  MethodologyNote,
  RecapComposition,
  RecapSectionId,
  RecapSectionRequest,
  RecapSectionResult,
  WeeklyRecapPayload,
  defaultComposition,
  BuiltSections,
  RecapContext,
} from '@argos/types';
import { argosPool } from '../../../../config/database';
import { METHODOLOGY_NOTES } from './methodologyNotes';
import { SECTION_REGISTRY } from './sections/registry';
import { weekEnd } from './weeks';
import { log } from '../../../../utils/log';

async function resolveNames(
  websiteId: string
): Promise<{ websiteName: string; clientName: string }> {
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT w.name AS website_name, c.name AS client_name
         FROM websites w
         LEFT JOIN clients c ON w.client_id = c.id
        WHERE w.id = ?`,
      [websiteId]
    );
    const row = rows[0];
    return {
      websiteName: String(row?.website_name ?? `Website ${websiteId}`),
      clientName: String(row?.client_name ?? 'Unknown Client'),
    };
  } catch (error) {
    // Names are cosmetic; never fail the whole report over them.
    log.error('WeeklyRecap', 'Failed to resolve website/client names:', error);
    return { websiteName: `Website ${websiteId}`, clientName: 'Unknown Client' };
  } finally {
    connection.release();
  }
}

/**
 * Build the recap for one composition.
 *
 * Only the requested sections are built — a composition without the control chart never
 * calls ensureSnapshots and never touches the Ads API, so deselecting a section stops
 * paying for it. Builders run in two phases because derived sections read what the
 * independent ones produced.
 */
export async function buildRecap(
  websiteId: string,
  clientId: string | undefined,
  weekStart: string,
  composition: RecapComposition = defaultComposition(),
  // Today's LOCAL calendar date. Not toISOString(), which would give the UTC date and read
  // a day behind in positive-UTC-offset timezones — see Global Constraints.
  todayIso: string = (() => {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  })()
): Promise<WeeklyRecapPayload> {
  // Note markers are assigned once here, globally, so the page (which renders notes filtered
  // by section) and the stat bullets (which list them all) agree on numbering.
  const notes: MethodologyNote[] = METHODOLOGY_NOTES.map((note, index) => ({
    ...note,
    marker: String(index + 1),
  }));

  const names = await resolveNames(websiteId);
  const ctx: RecapContext = {
    websiteId,
    clientId,
    weekStart,
    weekEnd: weekEnd(weekStart),
    todayIso,
    websiteName: names.websiteName,
    clientName: names.clientName,
    notes,
  };

  const requested = composition.sections;
  const isDerived = (r: RecapSectionRequest): boolean =>
    SECTION_REGISTRY[r.id].dependsOn.length > 0;

  /**
   * Run one builder, converting a throw into a rendered-but-empty section. One flaky Ads
   * call must not cost the whole report — a deliberate change from the previous behaviour,
   * where a failing account summary returned a 500.
   */
  const runOne = async (
    request: RecapSectionRequest, built: BuiltSections
  ): Promise<RecapSectionResult> => {
    const entry = SECTION_REGISTRY[request.id];
    try {
      const options = entry.validate(request);
      const output = await entry.build(ctx, options, built);
      return { id: request.id, data: output.data, warnings: output.warnings } as RecapSectionResult;
    } catch (error) {
      log.error('WeeklyRecap', `Section '${request.id}' failed:`, error);
      return {
        id: request.id,
        data: null,
        warnings: [
          `The ${request.id.replace(/-/g, ' ')} section could not be built, so it is blank ` +
          `here. The rest of this report is unaffected. See server logs for detail.`,
        ],
      } as RecapSectionResult;
    }
  };

  const independent = requested.filter((r) => !isDerived(r));
  const derived = requested.filter(isDerived);

  const built: BuiltSections = {};
  const results = new Map<RecapSectionId, RecapSectionResult>();

  const independentResults = await Promise.all(independent.map((r) => runOne(r, built)));
  for (const result of independentResults) {
    results.set(result.id, result);
    // Written even when null, so a derived builder can tell "its builder failed" (null) from
    // "it was never requested" (key absent) — the two call for different narrowing.
    (built as Record<string, unknown>)[result.id] = result.data;
  }

  for (const request of derived) {
    const result = await runOne(request, built);
    results.set(result.id, result);
    (built as Record<string, unknown>)[request.id] = result.data;
  }

  return {
    meta: {
      websiteId: Number(websiteId),
      websiteName: names.websiteName,
      clientName: names.clientName,
      weekStart,
      weekEnd: weekEnd(weekStart),
      generatedAt: new Date().toISOString(),
    },
    // Composition order, not the order they finished in.
    sections: requested.map((r) => results.get(r.id)!),
    notes,
    warnings: [],
  };
}
