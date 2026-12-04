// apps/server/src/modules/dev-tools/ab-testing/controller.ts
import { Request, Response } from 'express';
import { listSegmentOptions } from './segmentOptions';
import { abTestingService } from './service';
import { runCampaignTouchContrast } from './campaignTouchContrast';
import { log } from '../../../utils/log';

class AbTestingController {
  /**
   * Prepare payload for Python server
   */
  async preparePayload(req: Request, res: Response): Promise<void> {
    try {
      const {
        clientId,
        websiteId,
        baselineStartDate,
        baselineEndDate,
        testStartDate,
        testEndDate,
      } = req.body;

      if (
        !clientId ||
        !websiteId ||
        !baselineStartDate ||
        !baselineEndDate ||
        !testStartDate ||
        !testEndDate
      ) {
        res.status(400).json({
          success: false,
          error:
            'Missing required parameters: clientId, websiteId, baselineStartDate, baselineEndDate, testStartDate, testEndDate',
        });
        return;
      }

      const payload = await abTestingService.preparePayload(
        clientId,
        websiteId,
        baselineStartDate,
        baselineEndDate,
        testStartDate,
        testEndDate,
      );

      res.status(200).json({
        success: true,
        payload,
      });
    } catch (error) {
      log.error('ab-testing', 'Error preparing A/B testing payload:', error);
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Internal server error',
      });
    }
  }

  /**
   * Fetch product/geo data CSV (Fetch 1)
   */
  async fetchProductData(req: Request, res: Response): Promise<void> {
    try {
      const { websiteId, baselineStartDate, testEndDate, splitType } = req.body; // Receive splitType

      if (!websiteId || !baselineStartDate || !testEndDate || !splitType) {
        res.status(400).json({
          success: false,
          error:
            'Missing required parameters: websiteId, baselineStartDate, testEndDate, splitType',
        });
        return;
      }

      const data = await abTestingService.fetchProductData(
        websiteId,
        baselineStartDate,
        testEndDate,
        splitType, // Pass splitType to service
      );

      res.status(200).json({
        success: true,
        data,
      });
    } catch (error) {
      log.error('ab-testing', 'Error fetching product data:', error);
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Internal server error',
      });
    }
  }

  /**
   * Fetch acquisition metrics CSV for baseline period (Fetch 2a)
   */
  async fetchBaselineAcquisitionMetrics(req: Request, res: Response): Promise<void> {
    try {
      const { websiteId, baselineStartDate, baselineEndDate } = req.body;

      if (!websiteId || !baselineStartDate || !baselineEndDate) {
        res.status(400).json({
          success: false,
          error: 'Missing required parameters: websiteId, baselineStartDate, baselineEndDate',
        });
        return;
      }

      const data = await abTestingService.fetchAcquisitionMetrics(
        websiteId,
        baselineStartDate,
        baselineEndDate,
      );

      res.status(200).json({
        success: true,
        data,
      });
    } catch (error) {
      log.error('ab-testing', 'Error fetching baseline acquisition metrics:', error);
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Internal server error',
      });
    }
  }

  /**
   * Fetch acquisition metrics CSV for test period (Fetch 2b)
   */
  async fetchTestAcquisitionMetrics(req: Request, res: Response): Promise<void> {
    try {
      const { websiteId, testStartDate, testEndDate } = req.body;

      if (!websiteId || !testStartDate || !testEndDate) {
        res.status(400).json({
          success: false,
          error: 'Missing required parameters: websiteId, testStartDate, testEndDate',
        });
        return;
      }

      const data = await abTestingService.fetchAcquisitionMetrics(
        websiteId,
        testStartDate,
        testEndDate,
      );

      res.status(200).json({
        success: true,
        data,
      });
    } catch (error) {
      log.error('ab-testing', 'Error fetching test acquisition metrics:', error);
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Internal server error',
      });
    }
  }

  /**
   * Fetch campaign summary CSV (Fetch 3)
   */
  async fetchCampaignSummary(req: Request, res: Response): Promise<void> {
    try {
      const { websiteId, baselineStartDate, testEndDate } = req.body;

      if (!websiteId || !baselineStartDate || !testEndDate) {
        res.status(400).json({
          success: false,
          error: 'Missing required parameters: websiteId, baselineStartDate, testEndDate',
        });
        return;
      }

      const data = await abTestingService.fetchCampaignSummary(
        websiteId,
        baselineStartDate,
        testEndDate,
      );

      res.status(200).json({
        success: true,
        data,
      });
    } catch (error) {
      log.error('ab-testing', 'Error fetching campaign summary:', error);
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Internal server error',
      });
    }
  }

  async listTests(req: Request, res: Response): Promise<void> {
    try {
      const websiteId = req.query.websiteId ? Number(req.query.websiteId) : undefined;
      const data = await abTestingService.getTests(websiteId);
      res.status(200).json({ success: true, data });
    } catch (error) {
      log.error('ab-testing', 'Error listing AB tests:', error);
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Internal server error',
      });
    }
  }

  async getTestSplit(req: Request, res: Response): Promise<void> {
    try {
      const testId = Number(req.params.id);
      if (isNaN(testId)) {
        res.status(400).json({ success: false, error: 'Invalid test ID' });
        return;
      }
      const data = await abTestingService.getTestSplit(testId);
      if (!data) {
        res.status(404).json({ success: false, error: 'Test or generation not found' });
        return;
      }
      res.status(200).json({ success: true, data });
    } catch (error) {
      log.error('ab-testing', 'Error fetching test split:', error);
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Internal server error',
      });
    }
  }

  async updateTest(req: Request, res: Response): Promise<void> {
    try {
      const testId = Number(req.params.id);
      if (isNaN(testId)) {
        res.status(400).json({ success: false, error: 'Invalid test ID' });
        return;
      }
      const { startDate, endDate, name } = req.body;
      const hasName = typeof name === 'string' && name.trim().length > 0;
      const hasStart = startDate !== undefined && startDate !== null && startDate !== '';
      // An empty endDate is a value, not an absence: it clears a date recorded in error. Only an
      // omitted key means "leave it alone".
      const hasEnd = endDate !== undefined;
      if (!hasName && !hasStart && !hasEnd) {
        res.status(400).json({
          success: false,
          error: 'Provide a name, startDate or endDate to update',
        });
        return;
      }
      if (
        hasStart &&
        hasEnd &&
        endDate !== null &&
        endDate !== '' &&
        String(endDate) < String(startDate)
      ) {
        res.status(400).json({ success: false, error: 'End date cannot precede the start date' });
        return;
      }
      await abTestingService.updateTest(testId, {
        name: hasName ? String(name).trim() : undefined,
        startDate: hasStart ? String(startDate) : undefined,
        endDate: hasEnd ? (endDate === null || endDate === '' ? null : String(endDate)) : undefined,
      });
      res.status(200).json({ success: true });
    } catch (error) {
      log.error('ab-testing', 'Error updating test:', error);
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Internal server error',
      });
    }
  }

  async endTest(req: Request, res: Response): Promise<void> {
    try {
      const testId = Number(req.params.id);
      if (isNaN(testId)) {
        res.status(400).json({ success: false, error: 'Invalid test ID' });
        return;
      }
      await abTestingService.endTest(testId);
      res.status(200).json({ success: true });
    } catch (error) {
      log.error('ab-testing', 'Error ending test:', error);
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Internal server error',
      });
    }
  }

  async deleteTest(req: Request, res: Response): Promise<void> {
    try {
      const testId = Number(req.params.id);
      if (isNaN(testId)) {
        res.status(400).json({ success: false, error: 'Invalid test ID' });
        return;
      }
      await abTestingService.deleteTest(testId);
      res.status(200).json({ success: true });
    } catch (error) {
      log.error('ab-testing', 'Error deleting test:', error);
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Internal server error',
      });
    }
  }

  async getWebsites(req: Request, res: Response): Promise<void> {
    try {
      const data = await abTestingService.getWebsites();
      res.status(200).json({ success: true, data });
    } catch (error) {
      log.error('ab-testing', 'Error fetching websites:', error);
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Internal server error',
      });
    }
  }

  async validateConfig(req: Request, res: Response): Promise<void> {
    try {
      const {
        websiteName,
        testType,
        dataSource,
        country,
        channelFilter,
        splitMetric,
        granularity,
        segmentAxes,
      } = req.query;
      if (!websiteName || !testType || !dataSource) {
        res
          .status(400)
          .json({ success: false, error: 'websiteName, testType, and dataSource are required' });
        return;
      }
      if (testType !== 'geo' && testType !== 'product') {
        res.status(400).json({ success: false, error: 'testType must be geo or product' });
        return;
      }
      let axes: object | undefined;
      if (segmentAxes) {
        try {
          axes =
            typeof segmentAxes === 'string'
              ? (JSON.parse(String(segmentAxes)) as object)
              : (segmentAxes as object);
        } catch {
          axes = undefined;
        }
      }
      const result = await abTestingService.validateSplitConfig(
        String(websiteName),
        testType as 'geo' | 'product',
        String(dataSource),
        country ? String(country) : undefined,
        channelFilter ? String(channelFilter) : undefined,
        splitMetric ? String(splitMetric) : undefined,
        granularity ? String(granularity) : undefined,
        axes as any,
      );
      res.status(200).json({ success: true, data: result });
    } catch (error) {
      log.error('ab-testing', 'Error validating split config:', error);
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Internal server error',
      });
    }
  }

  async validateTimeSeries(req: Request, res: Response): Promise<void> {
    try {
      const {
        websiteName,
        treatmentDate,
        lookbackMonths,
        channelFilter,
        dataSource,
        websiteId,
        googleAdsSegment,
        segmentAxes,
      } = req.query;
      if (!websiteName || !treatmentDate || !lookbackMonths) {
        res.status(400).json({
          success: false,
          error: 'websiteName, treatmentDate, and lookbackMonths are required',
        });
        return;
      }
      // Google Ads data source (#779 Tier-3): validate against the ad-platform series for the
      // segment instead of GA4. Needs websiteId (site_id) to resolve the Google Ads account.
      if (dataSource === 'google_ads') {
        if (!websiteId) {
          res
            .status(400)
            .json({ success: false, error: 'websiteId is required for Google Ads validation' });
          return;
        }
        const parseAxes = (): object | undefined => {
          if (!segmentAxes) return undefined;
          try {
            return typeof segmentAxes === 'string'
              ? (JSON.parse(String(segmentAxes)) as object)
              : (segmentAxes as object);
          } catch {
            return undefined;
          }
        };
        const result = await abTestingService.validateGoogleAdsTimeSeries(
          String(websiteId),
          String(treatmentDate),
          Number(lookbackMonths),
          (googleAdsSegment ? String(googleAdsSegment) : 'whole_account') as any,
          new Date().toISOString().split('T')[0]!,
          parseAxes() as any,
        );
        res.status(200).json({ success: true, data: result });
        return;
      }
      const result = await abTestingService.validateTimeSeriesData(
        String(websiteName),
        String(treatmentDate),
        Number(lookbackMonths),
        channelFilter ? String(channelFilter) : undefined,
        (() => {
          if (!segmentAxes) return undefined;
          try {
            return typeof segmentAxes === 'string'
              ? (JSON.parse(String(segmentAxes)) as object)
              : (segmentAxes as object);
          } catch {
            return undefined;
          }
        })() as any,
      );
      res.status(200).json({ success: true, data: result });
    } catch (error) {
      log.error('ab-testing', 'Error validating time series config:', error);
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Internal server error',
      });
    }
  }

  async runMonitoring(req: Request, res: Response): Promise<void> {
    try {
      const testId = Number(req.params.id);
      if (isNaN(testId)) {
        res.status(400).json({ success: false, error: 'Invalid test ID' });
        return;
      }
      const startDate = req.body?.startDate ? String(req.body.startDate) : undefined;
      const result = await abTestingService.runMonitoringForTest(testId, startDate);
      res.status(200).json(result);
    } catch (error) {
      log.error('ab-testing', 'Error running monitoring script:', error);
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Internal server error',
      });
    }
  }

  async runScript(req: Request, res: Response): Promise<void> {
    const {
      clientName,
      mode,
      channelFilter,
      country,
      granularity,
      numGroups,
      holdout,
      targetLift,
      splitMetric,
      splitType,
      testName,
      excludedUnits,
      dataSource,
      segmentAxes,
    } = req.body;
    if (!clientName || (mode !== 'split' && mode !== 'monitoring')) {
      res
        .status(400)
        .json({ success: false, error: 'clientName and mode (split|monitoring) are required' });
      return;
    }
    try {
      const userId = req.user?.id ? parseInt(req.user.id) : undefined;
      const axes =
        segmentAxes && typeof segmentAxes === 'object' ? (segmentAxes as object) : undefined;
      const result = await abTestingService.runScript(
        clientName,
        mode as 'split' | 'monitoring',
        channelFilter ? String(channelFilter) : undefined,
        country ? String(country) : undefined,
        granularity ? String(granularity) : undefined,
        numGroups != null ? Number(numGroups) : undefined,
        holdout != null ? Number(holdout) : undefined,
        targetLift != null ? Number(targetLift) : undefined,
        splitMetric ? String(splitMetric) : undefined,
        splitType ? String(splitType) : undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        testName ? String(testName) : undefined,
        Array.isArray(excludedUnits) ? excludedUnits.map(String) : undefined,
        userId,
        dataSource ? String(dataSource) : undefined,
        axes as any,
      );
      res.status(200).json(result);
    } catch (error) {
      log.error('ab-testing', 'Error running analysis script:', error);
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Internal server error',
      });
    }
  }

  async getTestReport(req: Request, res: Response): Promise<void> {
    try {
      const testId = Number(req.params.id);
      if (isNaN(testId)) {
        res.status(400).json({ success: false, error: 'Invalid test ID' });
        return;
      }
      const data = await abTestingService.getTestReport(testId);
      if (!data) {
        res.status(404).json({ success: false, error: 'Test or monitoring data not found' });
        return;
      }
      res.status(200).json({ success: true, data });
    } catch (error) {
      log.error('ab-testing', 'Error fetching test report:', error);
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Internal server error',
      });
    }
  }

  async getTestYoy(req: Request, res: Response): Promise<void> {
    try {
      const testId = Number(req.params.id);
      if (isNaN(testId)) {
        res.status(400).json({ success: false, error: 'Invalid test ID' });
        return;
      }
      const data = await abTestingService.getTestYoy(testId);
      if (!data) {
        res
          .status(404)
          .json({ success: false, error: 'Test not found or GA4 property not configured' });
        return;
      }
      res.status(200).json({ success: true, data });
    } catch (error) {
      log.error('ab-testing', 'Error fetching YoY data:', error);
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Internal server error',
      });
    }
  }

  /**
   * Run complete AB test analysis through Python server
   */
  async runAnalysis(req: Request, res: Response): Promise<void> {
    try {
      const {
        clientId,
        websiteId,
        clientName,
        baselineStartDate,
        baselineEndDate,
        testStartDate,
        testEndDate,
        splitType, // Receive splitType
      } = req.body;

      if (
        !clientId ||
        !websiteId ||
        !clientName ||
        !baselineStartDate ||
        !baselineEndDate ||
        !testStartDate ||
        !testEndDate ||
        !splitType
      ) {
        res.status(400).json({
          success: false,
          error: 'Missing required parameters',
        });
        return;
      }

      const result = await abTestingService.runCompleteAnalysis(
        clientId,
        websiteId,
        clientName,
        baselineStartDate,
        baselineEndDate,
        testStartDate,
        testEndDate,
        splitType, // Pass splitType to service
      );

      res.status(200).json(result);
    } catch (error) {
      log.error('ab-testing', 'Error running AB test analysis:', error);
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Internal server error',
      });
    }
  }

  async runTimeSeries(req: Request, res: Response): Promise<void> {
    try {
      const {
        websiteId,
        websiteName,
        treatmentDate,
        beforeLookbackMonths,
        forecastEnabled,
        channelFilter,
        endDate,
        metrics,
        dataSource,
        googleAdsSegment,
        beforePeriods,
        projectionMonths,
        testId,
        segmentAxes,
      } = req.body;

      if (!websiteId || !websiteName || !treatmentDate) {
        res.status(400).json({
          success: false,
          error: 'Missing required parameters: websiteId, websiteName, treatmentDate',
        });
        return;
      }

      const result = await abTestingService.runTimeSeriesAnalysis({
        websiteId: String(websiteId),
        websiteName: String(websiteName),
        treatmentDate: String(treatmentDate),
        beforeLookbackMonths: Number(beforeLookbackMonths ?? 3),
        forecastEnabled: Boolean(forecastEnabled),
        channelFilter: channelFilter ? String(channelFilter) : undefined,
        endDate: endDate ? String(endDate) : undefined,
        metrics: Array.isArray(metrics) ? metrics : undefined,
        dataSource: dataSource ? String(dataSource) : undefined,
        googleAdsSegment: googleAdsSegment ? (String(googleAdsSegment) as any) : undefined,
        segmentAxes: segmentAxes && typeof segmentAxes === 'object' ? segmentAxes : undefined,
        beforePeriods: Array.isArray(beforePeriods) ? beforePeriods : undefined,
        projectionMonths: projectionMonths != null ? Number(projectionMonths) : undefined,
        testId: testId != null ? Number(testId) : undefined,
      });

      res.status(200).json(result);
    } catch (error) {
      log.error('TimeSeries', 'Error:', error);
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Internal server error',
      });
    }
  }

  /**
   * Stored time-series findings for a test. `?latest=true` collapses to the most recent run per
   * metric; otherwise every run is returned newest first, so an effect can be seen firming up.
   */
  async getTimeSeriesResults(req: Request, res: Response): Promise<void> {
    try {
      const testId = Number(req.params.id);
      if (!Number.isFinite(testId)) {
        res.status(400).json({ success: false, error: 'Invalid test id' });
        return;
      }
      const latestOnly = String(req.query.latest || '') === 'true';
      const data = await abTestingService.getTimeSeriesResults(testId, latestOnly);
      res.status(200).json({ success: true, data });
    } catch (error) {
      log.error('TimeSeries', 'Failed to read stored results:', error);
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Failed to read stored results',
      });
    }
  }

  async launchTimeSeries(req: Request, res: Response): Promise<void> {
    try {
      const {
        websiteId,
        websiteName,
        testName,
        treatmentDate,
        beforeLookbackMonths,
        forecastEnabled,
        dataSource,
        channelValue,
        googleAdsSegment,
        endDate,
        beforePeriods,
        segmentAxes,
        primaryMetric,
        supportingMetrics,
        metricEndDates,
        targetLiftPct,
      } = req.body;

      if (!websiteId || !websiteName || !treatmentDate) {
        res.status(400).json({
          success: false,
          error: 'Missing required parameters: websiteId, websiteName, treatmentDate',
        });
        return;
      }

      const normalizedPeriods = Array.isArray(beforePeriods)
        ? beforePeriods.filter(
            (p: unknown) =>
              p &&
              typeof p === 'object' &&
              typeof (p as { startDate?: unknown }).startDate === 'string' &&
              typeof (p as { endDate?: unknown }).endDate === 'string',
          )
        : undefined;

      const normalizedSupporting = Array.isArray(supportingMetrics)
        ? supportingMetrics.filter(
            (m: unknown): m is string => typeof m === 'string' && m.length > 0,
          )
        : [];

      const normalizedMetricEnds: Record<string, string> = {};
      if (metricEndDates && typeof metricEndDates === 'object' && !Array.isArray(metricEndDates)) {
        for (const [k, v] of Object.entries(metricEndDates as Record<string, unknown>)) {
          if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v)) {
            normalizedMetricEnds[k] = v.slice(0, 10);
          }
        }
      }

      const result = await abTestingService.launchTimeSeries({
        websiteId: Number(websiteId),
        websiteName: String(websiteName),
        testName: String(testName ?? 'Untitled Time Series'),
        treatmentDate: String(treatmentDate),
        beforeLookbackMonths: Number(beforeLookbackMonths ?? 12),
        forecastEnabled: Boolean(forecastEnabled),
        dataSource: dataSource ? String(dataSource) : undefined,
        channelValue: channelValue ? String(channelValue) : null,
        googleAdsSegment: googleAdsSegment ? String(googleAdsSegment) : null,
        endDate: endDate ? String(endDate) : null,
        beforePeriods: normalizedPeriods?.length ? normalizedPeriods : undefined,
        segmentAxes: segmentAxes && typeof segmentAxes === 'object' ? segmentAxes : undefined,
        primaryMetric: primaryMetric ? String(primaryMetric) : null,
        supportingMetrics: normalizedSupporting,
        metricEndDates: Object.keys(normalizedMetricEnds).length > 0 ? normalizedMetricEnds : null,
        targetLiftPct: targetLiftPct != null ? Number(targetLiftPct) : null,
      });

      if (!result.segmentationSaved) {
        log.warn(
          'TimeSeries',
          `Test ${result.testId} launched with segment cuts that could not be stored ` +
            `(ab_tests.segment_axes is missing). Re-running it will measure a wider population.`,
        );
      }
      res.status(200).json({ success: true, ...result });
    } catch (error) {
      log.error('TimeSeries', 'Launch error:', error);
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Internal server error',
      });
    }
  }

  async getSegmentOptions(req: Request, res: Response): Promise<void> {
    try {
      const {
        websiteId,
        dataSource,
        lookbackMonths,
        treatmentDate,
        startDate,
        endDate,
        channelFilter,
        segmentAxes,
        googleAdsSegment,
      } = req.query;
      if (!websiteId) {
        res.status(400).json({ success: false, error: 'websiteId is required' });
        return;
      }
      let axes: object | undefined;
      if (segmentAxes) {
        try {
          axes =
            typeof segmentAxes === 'string'
              ? (JSON.parse(String(segmentAxes)) as object)
              : (segmentAxes as object);
        } catch {
          axes = undefined;
        }
      }
      const data = await listSegmentOptions({
        websiteId: String(websiteId),
        dataSource: dataSource ? String(dataSource) : 'ga4',
        lookbackMonths: lookbackMonths != null ? Number(lookbackMonths) : 12,
        treatmentDate: treatmentDate ? String(treatmentDate) : undefined,
        startDate: startDate ? String(startDate) : undefined,
        endDate: endDate ? String(endDate) : undefined,
        channelFilter: channelFilter ? String(channelFilter) : undefined,
        segmentAxes: axes as any,
        googleAdsSegment: googleAdsSegment ? String(googleAdsSegment) : undefined,
      });
      res.status(200).json({ success: true, data });
    } catch (error) {
      log.error('AB', 'segment-options error:', error);
    }
  }

  /**
   * Touched vs untouched campaign contrast around a treatment date.
   * Live Ads GAQL + change history — Tier C/D association only.
   */
  async campaignTouchContrast(req: Request, res: Response): Promise<void> {
    try {
      const websiteId = Number(req.body?.websiteId);
      const treatmentDate = String(req.body?.treatmentDate || '').slice(0, 10);
      if (!websiteId || !treatmentDate) {
        res.status(400).json({
          success: false,
          error: 'websiteId and treatmentDate are required',
        });
        return;
      }
      const data = await runCampaignTouchContrast({
        websiteId,
        treatmentDate,
        weekStart: req.body?.weekStart ? String(req.body.weekStart).slice(0, 10) : undefined,
        beforeDays: req.body?.beforeDays != null ? Number(req.body.beforeDays) : undefined,
        afterDays: req.body?.afterDays != null ? Number(req.body.afterDays) : undefined,
      });
      res.status(200).json({ success: true, data });
    } catch (error) {
      log.error('TouchContrast', 'error:', error);
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Internal server error',
      });
    }
  }
}

export const abTestingController = new AbTestingController();
