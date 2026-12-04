// apps/server/src/jobs/index.ts
import { Router } from 'express';
import { budgetCheckerConfigurationHandler } from './handlers/budget_checker_configuration';
import { dailyCosV3Handler } from './handlers/daily_cos_v3';
import { authenticateCronRequest } from './middleware/cronAuth';
import { emailReportHandler } from './handlers/email_reporting';

import { attributionModelMismatchGoogleHandler } from '../modules/jobs/alerts/attribution-model-mismatch-google/handler';
import { accountPolicyWarningHandler } from '../modules/jobs/alerts/account-policy-warning/handler';
import { clientHttpResponseHandler } from '../modules/jobs/alerts/client-http-response/handler';
import { alertTemplateHandler } from '../modules/jobs/alerts/template/handler';
import { billingPaymentGoogleHandler } from '../modules/jobs/alerts/billing-payment-google/handler';
import { activeAdsPolicyDisapprovalsHandler } from '../modules/jobs/alerts/active-ads-policy-disapprovals/handler';
import { merchantCenterProductDisapprovalsHandler } from '../modules/jobs/alerts/merchant-center-product-disapprovals/handler';
import { droppedToZeroHandler } from '../modules/jobs/alerts/impressions-dropped-to-zero/handler';
import { highSpendRiskNonBrandHandler } from '../modules/jobs/alerts/high-spend-risk-nonbrand/handler';
import { alertHighPercentageLimitedProductsHandler } from '../modules/jobs/alerts/high-percentage-limited-products/handler';
import { campaignWithoutNegativeListGoogleHandler } from '../modules/jobs/alerts/campaign-without-negative-list-google/handler';
import { gmcAccountWarningHandler } from '../modules/jobs/alerts/gmc-account-warning/handler';
import { missingNegativeListsGoogleHandler } from '../modules/jobs/alerts/missing-negative-lists-google/handler';
import { shoppingCampaignWithoutFeedHandler } from '../modules/jobs/alerts/shopping-campaign-without-feed/handler';
import { missingRequiredCampaignTypesHandler } from '../modules/jobs/alerts/missing-required-campaign-types/handler';
import { cpcSpikeHandler } from '../modules/jobs/alerts/cpc-spike/handler';
import { elevatedSpendHandler } from '../modules/jobs/alerts/elevated-spend/handler';
import { inefficientPmaxHandler } from '../modules/jobs/alerts/inefficient-pmax-spend/handler';
import { cvrDropHandler } from '../modules/jobs/alerts/conversion-rate-drop/handler';
import { budgetConstrainedHandler } from '../modules/jobs/alerts/budget-constrained/handler';
import { conflictingNegativeKeywordsGoogleHandler } from '../modules/jobs/alerts/conflicting-negative-keywords-google/handler';
import { highBudgetRatioHandler } from '../modules/jobs/alerts/high-budget-ratio/handler';
import { billingPaymentMicrosoftHandler } from '../modules/jobs/alerts/billing-payment-microsoft/handler';
import { missingNegativeListsMicrosoftHandler } from '../modules/jobs/alerts/missing-negative-lists-microsoft/handler';

import { campaignWithoutNegativeListMicrosoftHandler } from '../modules/jobs/alerts/campaign-without-negative-list-microsoft/handler';

import { brandSearchUnderperformingHandler } from '../modules/jobs/alerts/brand-search-underperforming/handler';
import { brandSearchEdaHandler } from '../modules/jobs/alerts/brand-search-underperforming/eda-handler';
import { advertiserVerificationIncompleteHandler } from '../modules/jobs/alerts/advertiser-verification-incomplete/handler';
import { cpcDataQualityHandler } from '../modules/jobs/alerts/cpc-data-quality/handler';
import { duplicateReportingLabelHandler } from '../modules/jobs/alerts/duplicate-reporting-label/handler';
import { pmaxPlatformShiftHandler } from '../modules/jobs/alerts/pmax-platform-shift/handler';
import { campaignNotServingHandler } from '../modules/jobs/alerts/campaign-not-serving/handler';
import { emptyProductGroupingHandler } from '../modules/jobs/alerts/empty-product-grouping/handler';
import { shopifyTokenRefreshHandler } from '../modules/jobs/tasks/shopify-token-refresh/handler';
import { brandTermsNonBrandHandler } from '../modules/jobs/alerts/brand-terms-nonbrand/handler';
import { timeSubmissionRemindersHandler } from '../modules/jobs/tasks/time-submission-reminders/handler';
import { permissionChangeDigestHandler } from '../modules/jobs/alerts/permission-change-digest/handler';

const jobsRouter = Router();

if (process.env.NODE_ENV == 'production') {
  jobsRouter.use(authenticateCronRequest);
}

jobsRouter.get('/client-http-check', clientHttpResponseHandler);
jobsRouter.get('/alert-dropped-to-zero', droppedToZeroHandler);
jobsRouter.get('/budget-checker-config', budgetCheckerConfigurationHandler);
jobsRouter.get('/daily-cos-v3', dailyCosV3Handler);
jobsRouter.get('/email-reporting', emailReportHandler);

jobsRouter.get('/demo-cron', alertTemplateHandler);
jobsRouter.get('/billing-payment-google', billingPaymentGoogleHandler);
jobsRouter.get('/active-ads-policy-disapprovals', activeAdsPolicyDisapprovalsHandler);
jobsRouter.get('/merchant-center-product-disapprovals', merchantCenterProductDisapprovalsHandler);
jobsRouter.get('/high-spend-risk-nonbrand', highSpendRiskNonBrandHandler);
jobsRouter.get('/account-policy-warning', accountPolicyWarningHandler);
jobsRouter.get('/campaign-without-negative-list-google', campaignWithoutNegativeListGoogleHandler);
jobsRouter.get(
  '/alert-high-percentage-limited-products',
  alertHighPercentageLimitedProductsHandler,
);
jobsRouter.get('/attribution-model-mismatch-google', attributionModelMismatchGoogleHandler);
jobsRouter.get('/daily-cpc-spike-v1', cpcSpikeHandler);
jobsRouter.get('/missing-negative-lists-google', missingNegativeListsGoogleHandler);
jobsRouter.get('/gmc-account-warning', gmcAccountWarningHandler);
jobsRouter.get('/shopping-campaign-without-feed', shoppingCampaignWithoutFeedHandler);
jobsRouter.get('/missing-required-campaign-types', missingRequiredCampaignTypesHandler);
jobsRouter.get('/elevated-spend', elevatedSpendHandler);
jobsRouter.get('/daily-pmax-v1', inefficientPmaxHandler);
jobsRouter.get('/daily-cvr-drop-v1', cvrDropHandler);
jobsRouter.get('/budget-constrained', budgetConstrainedHandler);
jobsRouter.get('/high-budget-ratio', highBudgetRatioHandler);
jobsRouter.get('/conflicting-negative-keywords-google', conflictingNegativeKeywordsGoogleHandler);
jobsRouter.get('/billing-payment-microsoft', billingPaymentMicrosoftHandler);
jobsRouter.get('/missing-negative-lists-microsoft', missingNegativeListsMicrosoftHandler);

jobsRouter.get(
  '/campaign-without-negative-list-microsoft',
  campaignWithoutNegativeListMicrosoftHandler,
);

jobsRouter.get('/brand-search-underperforming', brandSearchUnderperformingHandler);
jobsRouter.get('/brand-search-eda', brandSearchEdaHandler);
jobsRouter.get('/brand-terms-nonbrand', brandTermsNonBrandHandler);
jobsRouter.get('/advertiser-verification-incomplete', advertiserVerificationIncompleteHandler);
jobsRouter.get('/weekly-cpc-data-quality-v1', cpcDataQualityHandler);
jobsRouter.get('/duplicate-reporting-label', duplicateReportingLabelHandler);
jobsRouter.get('/pmax-platform-shift', pmaxPlatformShiftHandler);
jobsRouter.get('/campaign-not-serving', campaignNotServingHandler);
jobsRouter.get('/empty-product-grouping', emptyProductGroupingHandler);
jobsRouter.get('/shopify-token-refresh', shopifyTokenRefreshHandler);
jobsRouter.get('/time-submission-reminders', timeSubmissionRemindersHandler);
jobsRouter.get('/permission-change-digest', permissionChangeDigestHandler);

// Test route for manual job testing
jobsRouter.get('/test/:jobName', async (req, res) => {
  const { jobName } = req.params;

  try {
    let result;
    switch (jobName) {
      case 'client-http-check':
        result = await clientHttpResponseHandler(req, res);
        break;
      case 'alert-dropped-to-zero':
        result = await droppedToZeroHandler(req, res);
        break;
      case 'budget-checker-config':
        result = await budgetCheckerConfigurationHandler(req, res);
        break;
      case 'daily-cos-v3':
        result = await dailyCosV3Handler(req, res);
        break;
      case 'email-reporting':
        result = await emailReportHandler(req, res);
        break;

      case 'demo-cron':
        result = await alertTemplateHandler(req, res);
        break;
      case 'billing-payment-google':
        result = await billingPaymentGoogleHandler(req, res);
        break;
      case 'active-ads-policy-disapprovals':
        result = await activeAdsPolicyDisapprovalsHandler(req, res);
        break;
      case 'merchant-center-product-disapprovals':
        result = await merchantCenterProductDisapprovalsHandler(req, res);
        break;
      case 'alert-high-percentage-limited-products':
        result = await alertHighPercentageLimitedProductsHandler(req, res);
        break;
      case 'high-spend-risk-nonbrand':
        result = await highSpendRiskNonBrandHandler(req, res);
        break;
      case 'account-policy-warning':
        result = await accountPolicyWarningHandler(req, res);
        break;
      case 'campaign-without-negative-list-google':
        result = await campaignWithoutNegativeListGoogleHandler(req, res);
        break;
      case 'attribution-model-mismatch-google':
        result = await attributionModelMismatchGoogleHandler(req, res);
        break;
      case 'gmc-account-warning':
        result = await gmcAccountWarningHandler(req, res);
        break;
      case 'missing-negative-lists-google':
        result = await missingNegativeListsGoogleHandler(req, res);
        break;
      case 'missing-required-campaign-types':
        result = await missingRequiredCampaignTypesHandler(req, res);
        break;
      case 'shopping-campaign-without-feed':
        result = await shoppingCampaignWithoutFeedHandler(req, res);
        break;
      case 'daily-cpc-spike-v1':
        result = await cpcSpikeHandler(req, res);
        break;
      case 'elevated-spend':
        result = await elevatedSpendHandler(req, res);
        break;
      case 'daily-pmax-v1':
        result = await inefficientPmaxHandler(req, res);
        break;
      case 'daily-cvr-drop-v1':
        result = await cvrDropHandler(req, res);
        break;
      case 'budget-constrained':
        result = await budgetConstrainedHandler(req, res);
        break;
      case 'high-budget-ratio':
        result = await highBudgetRatioHandler(req, res);
        break;
      case 'conflicting-negative-keywords-google':
        result = await conflictingNegativeKeywordsGoogleHandler(req, res);
        break;
      case 'billing-payment-microsoft':
        result = await billingPaymentMicrosoftHandler(req, res);
        break;
      case 'missing-negative-lists-microsoft':
        result = await missingNegativeListsMicrosoftHandler(req, res);
        break;

      case 'campaign-without-negative-list-microsoft':
        result = await campaignWithoutNegativeListMicrosoftHandler(req, res);
        break;
      case 'brand-search-underperforming':
        result = await brandSearchUnderperformingHandler(req, res);
        break;
      case 'brand-search-eda':
        result = await brandSearchEdaHandler(req, res);
        break;
      case 'advertiser-verification-incomplete':
        result = await advertiserVerificationIncompleteHandler(req, res);
        break;
      case 'duplicate-reporting-label':
        result = await duplicateReportingLabelHandler(req, res);
        break;
      case 'pmax-platform-shift':
        result = await pmaxPlatformShiftHandler(req, res);
        break;
      case 'campaign-not-serving':
        result = await campaignNotServingHandler(req, res);
        break;
      case 'empty-product-grouping':
        result = await emptyProductGroupingHandler(req, res);
        break;
      case 'shopify-token-refresh':
        result = await shopifyTokenRefreshHandler(req, res);
        break;
      case 'time-submission-reminders':
        result = await timeSubmissionRemindersHandler(req, res);
        break;
      default:
        return res.status(404).json({ error: 'Job not found' });
    }
    return result;
  } catch (error) {
    console.error(`Error running test job ${jobName}:`, error);
    return res.status(500).json({ error: 'Job execution failed' });
  }
});

export { jobsRouter };
