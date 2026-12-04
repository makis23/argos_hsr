// apps/server/src/modules/dev-tools/ab-testing/routes.ts
import { Router } from 'express';
import { abTestingController } from './controller';

const router = Router();

router.get('/segment-options', abTestingController.getSegmentOptions.bind(abTestingController));
router.get('/websites', abTestingController.getWebsites.bind(abTestingController));
router.get('/tests', abTestingController.listTests.bind(abTestingController));
router.get('/validate-config', abTestingController.validateConfig.bind(abTestingController));
router.get(
  '/validate-timeseries',
  abTestingController.validateTimeSeries.bind(abTestingController),
);
router.get('/tests/:id/split', abTestingController.getTestSplit.bind(abTestingController));
router.get('/tests/:id/report', abTestingController.getTestReport.bind(abTestingController));
router.get('/tests/:id/yoy', abTestingController.getTestYoy.bind(abTestingController));
router.put('/tests/:id', abTestingController.updateTest.bind(abTestingController));
router.post('/tests/:id/end', abTestingController.endTest.bind(abTestingController));
router.delete('/tests/:id', abTestingController.deleteTest.bind(abTestingController));
router.post(
  '/tests/:id/run-monitoring',
  abTestingController.runMonitoring.bind(abTestingController),
);
router.post('/run-script', abTestingController.runScript.bind(abTestingController));

router.post('/prepare', abTestingController.preparePayload.bind(abTestingController));
router.post('/fetch-product-data', abTestingController.fetchProductData.bind(abTestingController));
router.post(
  '/fetch-baseline-acquisition',
  abTestingController.fetchBaselineAcquisitionMetrics.bind(abTestingController),
);
router.post(
  '/fetch-test-acquisition',
  abTestingController.fetchTestAcquisitionMetrics.bind(abTestingController),
);
router.post(
  '/fetch-campaign-summary',
  abTestingController.fetchCampaignSummary.bind(abTestingController),
);
router.post('/run-analysis', abTestingController.runAnalysis.bind(abTestingController));
router.post('/run-timeseries', abTestingController.runTimeSeries.bind(abTestingController));
router.get(
  '/tests/:id/timeseries-results',
  abTestingController.getTimeSeriesResults.bind(abTestingController),
);
router.post('/timeseries/launch', abTestingController.launchTimeSeries.bind(abTestingController));

router.post(
  '/campaign-touch-contrast',
  abTestingController.campaignTouchContrast.bind(abTestingController),
);

export const abTestingRoutes = router;
