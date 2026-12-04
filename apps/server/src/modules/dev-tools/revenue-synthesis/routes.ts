// apps/server/src/modules/dev-tools/revenue-synthesis/routes.ts
import express from 'express';
import type {
  SynthesisActionUpsertBody,
  SynthesisActionStatus,
  SynthesisGa4ChannelSourceDrill,
} from '@argos/types';
import { abTestingService } from '../ab-testing/service';
import {
  getDoseBoard,
  getWorkspace,
  isSynthesisLocalEnabled,
  listActions,
  patchAction,
  saveLastTimeSeries,
  upsertAction,
} from './service';
import { getPeriodWorkspace, listPeriodClients } from './periodAttribution';
import { defaultPullWindow, pullGa4WebsiteDaily } from './ga4DailyPull';
import { fetchChannelSourceMediumDrill, formatShareLabel } from './ga4PeriodChannels';
import { getLivePeriodClient } from './periodLiveSpine';
import { log } from '../../../utils/log';

const router = express.Router();

function rejectIfDisabled(_req: express.Request, res: express.Response): boolean {
  if (isSynthesisLocalEnabled()) return false;
  res.status(403).json({
    success: false,
    error: 'Revenue Synthesis API is disabled. Check server configuration.',
  });
  return true;
}

router.get('/board', (_req, res) => {
  if (rejectIfDisabled(_req, res)) return;
  try {
    const board = getDoseBoard();
    res.json({
      success: true,
      localOnly: true,
      data: board,
    });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.get('/clients', async (_req, res) => {
  if (rejectIfDisabled(_req, res)) return;
  try {
    res.json({ success: true, data: await listPeriodClients() });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

/** Fill ga4_website_daily — body: { websiteId?, days?, from?, to? }. */
router.post('/ga4-daily/pull', async (req, res) => {
  if (rejectIfDisabled(req, res)) return;
  try {
    const websiteId = req.body?.websiteId != null ? Number(req.body.websiteId) : undefined;
    const days = req.body?.days != null ? Number(req.body.days) : 90;
    let from = req.body?.from ? String(req.body.from) : undefined;
    let to = req.body?.to ? String(req.body.to) : undefined;
    if (!from || !to) {
      const w = defaultPullWindow(Number.isFinite(days) && days > 0 ? days : 90);
      from = from || w.from;
      to = to || w.to;
    }
    const data = await pullGa4WebsiteDaily({
      from,
      to,
      websiteId: Number.isFinite(websiteId as number) ? websiteId : undefined,
    });
    res.json({ success: true, data });
  } catch (error: any) {
    log.error('revenue-synthesis', 'ga4-daily pull failed', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

router.get('/period/:websiteId', async (req, res) => {
  if (rejectIfDisabled(req, res)) return;
  try {
    const websiteId = Number(req.params.websiteId);
    if (!Number.isFinite(websiteId)) {
      res.status(400).json({ success: false, error: 'Invalid websiteId' });
      return;
    }
    const from = req.query.from ? String(req.query.from) : undefined;
    const to = req.query.to ? String(req.query.to) : undefined;
    const workspace = await getPeriodWorkspace(websiteId, { from, to });
    if (!workspace) {
      res.status(404).json({
        success: false,
        error: `No GA4 website found for website_id=${websiteId}.`,
      });
      return;
    }
    res.json({ success: true, data: workspace });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

/**
 * Drill one GA4 channel into session source/medium (live GA4).
 * Query: channel (required), from?, to? — defaults match period workspace window.
 */
router.get('/period/:websiteId/channel-sources', async (req, res) => {
  if (rejectIfDisabled(req, res)) return;
  try {
    const websiteId = Number(req.params.websiteId);
    const channel = String(req.query.channel || '').trim();
    if (!Number.isFinite(websiteId) || !channel) {
      res.status(400).json({
        success: false,
        error: 'websiteId and channel query param are required.',
      });
      return;
    }
    const client = await getLivePeriodClient(websiteId);
    if (!client?.ga4Property) {
      res.status(404).json({
        success: false,
        error: `No GA4 property for website_id=${websiteId}.`,
      });
      return;
    }
    const from = req.query.from ? String(req.query.from) : client.defaultWindow.from;
    const to = req.query.to ? String(req.query.to) : client.defaultWindow.to;
    const tyEnd = (() => {
      const d = new Date(`${to}T12:00:00Z`);
      d.setUTCDate(d.getUTCDate() + 6);
      return d.toISOString().slice(0, 10);
    })();
    const drill = await fetchChannelSourceMediumDrill(
      client.ga4Property,
      channel,
      from,
      tyEnd,
      client.websiteName,
    );
    if (!drill) {
      res.status(502).json({ success: false, error: 'GA4 source/medium drill failed.' });
      return;
    }
    const data: SynthesisGa4ChannelSourceDrill = {
      websiteId,
      channel: drill.channel,
      ga4ChannelFilter: drill.ga4ChannelFilter,
      window: drill.window,
      channelTyRevenue: drill.channelTyRevenue,
      channelLyRevenue: drill.channelLyRevenue,
      channelDeltaUsd: drill.channelDeltaUsd,
      rows: drill.rows.map((r) => ({
        ...r,
        shareLabel: formatShareLabel(r.shareOfChannelGapPct, r.shareGapRole),
      })),
      diagnostics: drill.diagnostics,
    };
    res.json({ success: true, data });
  } catch (error: any) {
    log.error('revenue-synthesis', 'channel-sources failed', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

router.get('/workspace/:websiteId', async (req, res) => {
  if (rejectIfDisabled(req, res)) return;
  try {
    const websiteId = Number(req.params.websiteId);
    if (!Number.isFinite(websiteId)) {
      res.status(400).json({ success: false, error: 'Invalid websiteId' });
      return;
    }
    const workspace = await getWorkspace(websiteId);
    if (!workspace) {
      res.status(404).json({
        success: false,
        error: `No dose-board row for website_id=${websiteId}. Run refresh scripts first.`,
      });
      return;
    }
    res.json({ success: true, data: workspace });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

/** On-demand AB time series — uses existing ab-testing Python path; caches snapshot locally (not DB). */
router.post('/workspace/:websiteId/run-timeseries', async (req, res) => {
  if (rejectIfDisabled(req, res)) return;
  try {
    const websiteId = Number(req.params.websiteId);
    if (!Number.isFinite(websiteId)) {
      res.status(400).json({ success: false, error: 'Invalid websiteId' });
      return;
    }
    const workspace = await getPeriodWorkspace(websiteId);
    if (!workspace) {
      res.status(404).json({ success: false, error: 'Period workspace not found' });
      return;
    }

    const treatmentDate =
      (req.body?.treatmentDate as string | undefined) ||
      workspace.topTreatmentDays[0]?.day ||
      workspace.period.window.from;
    if (!treatmentDate) {
      res.status(400).json({
        success: false,
        error: 'No treatmentDate — pick a film change date or set worst week first.',
      });
      return;
    }

    const channelFilter = req.body?.channelFilter ? String(req.body.channelFilter) : undefined;
    // GA4 validate looks up property by websites.name — use site name, not client rollup.
    const websiteNameForGa4 = workspace.websiteName || workspace.clientName;
    const forecastEnabled = req.body?.forecastEnabled !== false;
    const metrics = Array.isArray(req.body?.metrics) ? req.body.metrics : undefined;
    // Default 24 mo (same as A/B when history allows); body can override.
    const targetLookback = Number.isFinite(Number(req.body?.beforeLookbackMonths))
      ? Math.max(1, Number(req.body.beforeLookbackMonths))
      : 24;

    async function runWithLookback(lookbackMonths: number) {
      let beforePeriods: { startDate: string; endDate: string }[] | undefined;
      let gapDaysExcluded = 0;
      let usableBaselineDays: number | null = null;
      let spikeDayCount = 0;
      let spikeDates: string[] = [];
      let maxLookbackMonths = lookbackMonths;
      try {
        const validation = await abTestingService.validateTimeSeriesData(
          websiteNameForGa4,
          String(treatmentDate),
          lookbackMonths,
          channelFilter && channelFilter !== 'sitewide' ? channelFilter : undefined,
        );
        if (validation.supported) {
          maxLookbackMonths = Math.max(1, Number(validation.maxLookbackMonths) || lookbackMonths);
          spikeDayCount = validation.spikeDays?.length ?? 0;
          spikeDates = (validation.spikeDays ?? []).map((s) => s.date).slice(0, 5);
          gapDaysExcluded = (validation.gapPeriods ?? []).reduce((a, g) => a + (g.days || 0), 0);
          const segs = validation.segments ?? [];
          if (segs.length > 0) {
            beforePeriods = segs.map((s) => ({ startDate: s.startDate, endDate: s.endDate }));
            usableBaselineDays = segs.reduce((a, s) => a + (s.days || 0), 0);
          }
        } else {
          log.warn('revenue-synthesis', 'validate-timeseries unsupported — running without gap filter:', validation.reason);
        }
      } catch (valErr: unknown) {
        log.warn('revenue-synthesis', 'validate-timeseries failed — running without gap filter:', valErr instanceof Error ? valErr.message : valErr);
      }

      const result = await abTestingService.runTimeSeriesAnalysis({
        websiteId: String(websiteId),
        websiteName: websiteNameForGa4,
        treatmentDate: String(treatmentDate),
        beforeLookbackMonths: lookbackMonths,
        forecastEnabled,
        channelFilter,
        metrics,
        beforePeriods,
      });

      const revenue = result?.results?.revenue as
        | {
            vs_forecast_pct?: number | null;
            vs_forecast_adjusted_pct?: number | null;
            model_quality?: { mape?: number | null; bias_pct?: number | null } | null;
          }
        | undefined;
      const topMq = result?.model_quality as
        | { mape?: number | null; bias_pct?: number | null }
        | null
        | undefined;
      const mape = revenue?.model_quality?.mape ?? topMq?.mape ?? null;

      return {
        result,
        lookbackMonths,
        maxLookbackMonths,
        gapDaysExcluded,
        usableBaselineDays,
        spikeDayCount,
        spikeDates,
        revenue,
        topMq,
        mape: mape != null ? Number(mape) : null,
      };
    }

    // Primary: min(24, available history) — same ceiling as A/B lookback stepper.
    let probe = await runWithLookback(targetLookback);
    const capped = Math.min(targetLookback, probe.maxLookbackMonths || targetLookback);
    const notes: string[] = [];
    if (capped < targetLookback) {
      probe = await runWithLookback(capped);
      notes.push(`Capped lookback to ${capped} mo (available GA4 history before treatment).`);
    }
    let chosen = probe;

    // If MAPE-noisy with spikes, shorten (24→12→6) — A/B advice when spikes inflate baseline.
    if ((chosen.mape == null || chosen.mape > 40) && chosen.spikeDayCount > 0) {
      let improved = false;
      for (const next of [12, 6]) {
        if (chosen.lookbackMonths <= next) continue;
        const retry = await runWithLookback(next);
        if (retry.mape != null && (chosen.mape == null || retry.mape < chosen.mape)) {
          notes.push(
            `${chosen.lookbackMonths} mo was too noisy (MAPE ~${chosen.mape?.toFixed(0) ?? '—'}%) with ${chosen.spikeDayCount} spike days — used ${next} mo instead.`,
          );
          chosen = retry;
          improved = true;
          break;
        }
      }
      if (!improved) {
        notes.push(
          `Tried shorter lookbacks after ${chosen.spikeDayCount} spike day(s); kept ${chosen.lookbackMonths} mo (best MAPE).`,
        );
      }
    }
    const lookbackNote = notes.length ? notes.join(' ') : null;

    const snap = {
      ranAt: new Date().toISOString(),
      treatmentDate: String(treatmentDate),
      success: Boolean(chosen.result?.success !== false && !chosen.result?.error),
      error: (chosen.result?.error as string | undefined) || null,
      lookbackMonths: chosen.lookbackMonths,
      gapDaysExcluded: chosen.gapDaysExcluded,
      usableBaselineDays: chosen.usableBaselineDays,
      spikeDayCount: chosen.spikeDayCount,
      spikeDates: chosen.spikeDates,
      lookbackNote,
      revenue: chosen.revenue
        ? {
            vsForecastPct: chosen.revenue.vs_forecast_pct ?? null,
            vsForecastAdjPct: chosen.revenue.vs_forecast_adjusted_pct ?? null,
            mape: chosen.revenue.model_quality?.mape ?? chosen.topMq?.mape ?? null,
            biasPct: chosen.revenue.model_quality?.bias_pct ?? chosen.topMq?.bias_pct ?? null,
          }
        : null,
      narrative: (chosen.result?.narrative as string | undefined) || null,
    };
    saveLastTimeSeries(websiteId, snap);

    res.json({
      success: true,
      data: snap,
      raw: chosen.result,
    });
  } catch (error: any) {
    log.error('revenue-synthesis', 'run-timeseries failed', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

router.get('/actions', (req, res) => {
  if (rejectIfDisabled(req, res)) return;
  try {
    const websiteId = req.query.websiteId != null ? Number(req.query.websiteId) : undefined;
    res.json({
      success: true,
      data: listActions(Number.isFinite(websiteId as number) ? websiteId : undefined),
    });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.post('/actions', (req, res) => {
  if (rejectIfDisabled(req, res)) return;
  try {
    const body = req.body as SynthesisActionUpsertBody;
    if (!body?.websiteId || !body.safeDose || !body.status) {
      res.status(400).json({ success: false, error: 'websiteId, safeDose, status required' });
      return;
    }
    const action = upsertAction(body);
    res.json({ success: true, data: action });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.patch('/actions/:id', (req, res) => {
  if (rejectIfDisabled(req, res)) return;
  try {
    const patch = req.body as {
      status?: SynthesisActionStatus;
      actionStartDate?: string | null;
      notes?: string;
    };
    const action = patchAction(req.params.id, patch);
    if (!action) {
      res.status(404).json({ success: false, error: 'Action not found' });
      return;
    }
    res.json({ success: true, data: action });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

export const revenueSynthesisRoutes = router;
