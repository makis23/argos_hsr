// apps/server/src/modules/jobs/index.ts
import { Router } from 'express';
import { clientHttpResponseHandler } from './alerts/client-http-response/handler';
import { alertTemplateHandler } from './alerts/template/handler';
import { billingPaymentGoogleHandler } from './alerts/billing-payment-google/handler';
import { droppedToZeroHandler } from './alerts/impressions-dropped-to-zero/handler';
import { highSpendRiskNonBrandHandler } from './alerts/high-spend-risk-nonbrand/handler';
import { alertHighPercentageLimitedProductsHandler } from './alerts/high-percentage-limited-products/handler';
import { accountPolicyWarningHandler } from './alerts/account-policy-warning/handler';
import { campaignWithoutNegativeListGoogleHandler } from './alerts/campaign-without-negative-list-google/handler';
import { attributionModelMismatchGoogleHandler } from './alerts/attribution-model-mismatch-google/handler';
import { gmcAccountWarningHandler } from './alerts/gmc-account-warning/handler';
import { activeAdsPolicyDisapprovalsHandler } from './alerts/active-ads-policy-disapprovals/handler';
import { missingNegativeListsGoogleHandler } from './alerts/missing-negative-lists-google/handler';
import { merchantCenterProductDisapprovalsHandler } from './alerts/merchant-center-product-disapprovals/handler';
import { missingRequiredCampaignTypesHandler } from './alerts/missing-required-campaign-types/handler';
import { shoppingCampaignWithoutFeedHandler } from './alerts/shopping-campaign-without-feed/handler';
import { cpcSpikeHandler } from './alerts/cpc-spike/handler';
import { elevatedSpendHandler } from './alerts/elevated-spend/handler';
import { inefficientPmaxHandler } from './alerts/inefficient-pmax-spend/handler';
import { cvrDropHandler } from './alerts/conversion-rate-drop/handler';
import { budgetConstrainedHandler } from './alerts/budget-constrained/handler';
import { highBudgetRatioHandler } from './alerts/high-budget-ratio/handler';
import { conflictingNegativeKeywordsGoogleHandler } from './alerts/conflicting-negative-keywords-google/handler';
import { billingPaymentMicrosoftHandler } from './alerts/billing-payment-microsoft/handler';
import { missingNegativeListsMicrosoftHandler } from './alerts/missing-negative-lists-microsoft/handler';
import { campaignWithoutNegativeListMicrosoftHandler } from './alerts/campaign-without-negative-list-microsoft/handler';
import { brandSearchUnderperformingHandler } from './alerts/brand-search-underperforming/handler';
import { brandSearchEdaHandler } from './alerts/brand-search-underperforming/eda-handler';
import { brandTermsNonBrandHandler } from './alerts/brand-terms-nonbrand/handler';
import { cpcDataQualityHandler } from './alerts/cpc-data-quality/handler';
import { duplicateReportingLabelHandler } from './alerts/duplicate-reporting-label/handler';
import { googleAdsChangeHistorySyncHandler } from './tasks/google-ads-change-history-sync/handler';
import { conversionLagTaskHandler } from './tasks/conversion-lag/handler';

import { confluenceGcsExportHandler } from './tasks/confluence-gcs-export/handler';
import { shopifyTokenRefreshHandler } from './tasks/shopify-token-refresh/handler';
import { timeSubmissionRemindersHandler } from './tasks/time-submission-reminders/handler';
const jobsModuleRouter = Router();

jobsModuleRouter.get('/client-http-check', clientHttpResponseHandler);
jobsModuleRouter.get('/alert-template', alertTemplateHandler);
jobsModuleRouter.get('/billing-payment-google', billingPaymentGoogleHandler);
jobsModuleRouter.get('/active-ads-policy-disapprovals', activeAdsPolicyDisapprovalsHandler);
jobsModuleRouter.get(
  '/merchant-center-product-disapprovals',
  merchantCenterProductDisapprovalsHandler,
);
jobsModuleRouter.get('/dropped-to-zero', droppedToZeroHandler);
jobsModuleRouter.get('/high-spend-risk-nonbrand', highSpendRiskNonBrandHandler);
jobsModuleRouter.get(
  '/alert-high-percentage-limited-products',
  alertHighPercentageLimitedProductsHandler,
);
jobsModuleRouter.get('/account-policy-warning', accountPolicyWarningHandler);
jobsModuleRouter.get(
  '/campaign-without-negative-list-google',
  campaignWithoutNegativeListGoogleHandler,
);
jobsModuleRouter.get('/attribution-model-mismatch-google', attributionModelMismatchGoogleHandler);
jobsModuleRouter.get('/missing-negative-lists-google', missingNegativeListsGoogleHandler);
jobsModuleRouter.get('/gmc-account-warning', gmcAccountWarningHandler);
jobsModuleRouter.get('/shopping-campaign-without-feed', shoppingCampaignWithoutFeedHandler);
jobsModuleRouter.get('/daily-cpc-spike-v1', cpcSpikeHandler);
jobsModuleRouter.get('/missing-required-campaign-types', missingRequiredCampaignTypesHandler);
jobsModuleRouter.get('/elevated-spend', elevatedSpendHandler);
jobsModuleRouter.get('/daily-pmax-v1', inefficientPmaxHandler);
jobsModuleRouter.get('/daily-cvr-drop-v1', cvrDropHandler);
jobsModuleRouter.get('/budget-constrained', budgetConstrainedHandler);
jobsModuleRouter.get('/high-budget-ratio', highBudgetRatioHandler);
jobsModuleRouter.get(
  '/conflicting-negative-keywords-google',
  conflictingNegativeKeywordsGoogleHandler,
);
jobsModuleRouter.get('/billing-payment-microsoft', billingPaymentMicrosoftHandler);
jobsModuleRouter.get('/missing-negative-lists-microsoft', missingNegativeListsMicrosoftHandler);
jobsModuleRouter.get('/conversion-lag', conversionLagTaskHandler);
jobsModuleRouter.get(
  '/campaign-without-negative-list-microsoft',
  campaignWithoutNegativeListMicrosoftHandler,
);
jobsModuleRouter.get('/brand-search-underperforming', brandSearchUnderperformingHandler);
jobsModuleRouter.get('/brand-search-eda', brandSearchEdaHandler);
jobsModuleRouter.get('/brand-terms-nonbrand', brandTermsNonBrandHandler);
jobsModuleRouter.get('/weekly-cpc-data-quality-v1', cpcDataQualityHandler);
jobsModuleRouter.get('/duplicate-reporting-label', duplicateReportingLabelHandler);

jobsModuleRouter.get('/confluence-gcs-export', confluenceGcsExportHandler);
jobsModuleRouter.get('/google-ads-change-history-sync', googleAdsChangeHistorySyncHandler);
jobsModuleRouter.get('/shopify-token-refresh', shopifyTokenRefreshHandler);
jobsModuleRouter.get('/time-submission-reminders', timeSubmissionRemindersHandler);

export { jobsModuleRouter };
export { clientHttpResponseHandler } from './alerts/client-http-response/handler';
export { alertTemplateHandler } from './alerts/template/handler';
export { billingPaymentGoogleHandler } from './alerts/billing-payment-google/handler';
export { droppedToZeroHandler } from './alerts/impressions-dropped-to-zero/handler';
export { alertHighPercentageLimitedProductsHandler } from './alerts/high-percentage-limited-products/handler';
export { highSpendRiskNonBrandHandler } from './alerts/high-spend-risk-nonbrand/handler';
export { accountPolicyWarningHandler } from './alerts/account-policy-warning/handler';
export { campaignWithoutNegativeListGoogleHandler } from './alerts/campaign-without-negative-list-google/handler';
export { attributionModelMismatchGoogleHandler } from './alerts/attribution-model-mismatch-google/handler';
export { shoppingCampaignWithoutFeedHandler } from './alerts/shopping-campaign-without-feed/handler';
export { gmcAccountWarningHandler } from './alerts/gmc-account-warning/handler';
export { missingNegativeListsGoogleHandler } from './alerts/missing-negative-lists-google/handler';
export { merchantCenterProductDisapprovalsHandler } from './alerts/merchant-center-product-disapprovals/handler';
export { missingRequiredCampaignTypesHandler } from './alerts/missing-required-campaign-types/handler';
export { activeAdsPolicyDisapprovalsHandler } from './alerts/active-ads-policy-disapprovals/handler';
export { cpcSpikeHandler } from './alerts/cpc-spike/handler';
export { elevatedSpendHandler } from './alerts/elevated-spend/handler';
export { inefficientPmaxHandler } from './alerts/inefficient-pmax-spend/handler';
export { cvrDropHandler } from './alerts/conversion-rate-drop/handler';
export { budgetConstrainedHandler } from './alerts/budget-constrained/handler';
export { highBudgetRatioHandler } from './alerts/high-budget-ratio/handler';
export { conflictingNegativeKeywordsGoogleHandler } from './alerts/conflicting-negative-keywords-google/handler';
export { billingPaymentMicrosoftHandler } from './alerts/billing-payment-microsoft/handler';
export { missingNegativeListsMicrosoftHandler } from './alerts/missing-negative-lists-microsoft/handler';
export { campaignWithoutNegativeListMicrosoftHandler } from './alerts/campaign-without-negative-list-microsoft/handler';
export { brandSearchUnderperformingHandler } from './alerts/brand-search-underperforming/handler';
export { brandSearchEdaHandler } from './alerts/brand-search-underperforming/eda-handler';
export { brandTermsNonBrandHandler } from './alerts/brand-terms-nonbrand/handler';
export { cpcDataQualityHandler } from './alerts/cpc-data-quality/handler';
export { duplicateReportingLabelHandler } from './alerts/duplicate-reporting-label/handler';
export { conversionLagTaskHandler } from './tasks/conversion-lag/handler';
export { googleAdsChangeHistorySyncHandler } from './tasks/google-ads-change-history-sync/handler';
export { confluenceGcsExportHandler } from './tasks/confluence-gcs-export/handler';
export { shopifyTokenRefreshHandler } from './tasks/shopify-token-refresh/handler';
export { timeSubmissionRemindersHandler } from './tasks/time-submission-reminders/handler';
