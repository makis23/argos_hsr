// apps/server/src/modules/argos-v3/client-management/routes.ts
import express, { Router } from 'express';
import {
  clientController,
  competitorsController,
  adsAccountsController,
  budgetsTargetsController,
  googleToolsController,
  accountTeamController,
} from './controllers';
import { emailReportingController } from './controllers/email-reporting.controller';

const router: Router = express.Router();

// Client routes
router.get('/clients', clientController.getClients);
router.post('/clients', clientController.createClient);
router.get('/clients/:clientId/websites', clientController.getClientWebsites);

// Website routes
router.post('/websites', clientController.createWebsite);
router.get('/websites/:websiteId/onboarding-status', clientController.getOnboardingStatus);
router.post('/websites/:websiteId/basic-info', clientController.saveBasicInfo);
router.get('/websites/:websiteId/basic-info', clientController.getWebsiteBasicInfo);
router.post('/websites/:websiteId/seo-start', clientController.saveSeoStartDate);
router.post('/websites/:websiteId/seo-end', clientController.saveSeoEndDate);

// Competitors routes
router.get('/websites/:websiteId/competitors', competitorsController.getCompetitors);
router.post('/websites/:websiteId/competitors', competitorsController.addCompetitor);
router.patch('/competitors/:competitorId', competitorsController.toggleIsPrimary);
router.delete('/competitors/:competitorId', competitorsController.removeCompetitor);

// Ads Accounts routes
router.get('/websites/:websiteId/ads-accounts', adsAccountsController.getAdsAccounts);
router.post('/websites/:websiteId/ads-accounts', adsAccountsController.saveAdsAccounts);
router.post('/ads-accounts/test-connection', adsAccountsController.testConnection);

// Monthly Budgets routes
router.get('/websites/:websiteId/monthly-budgets', budgetsTargetsController.getMonthlyBudgets);
router.post('/websites/:websiteId/monthly-budgets', budgetsTargetsController.saveMonthlyBudgets);
router.get(
  '/websites/:websiteId/monthly-budgets-by-account',
  budgetsTargetsController.getMonthlyBudgetsByAccount,
);
router.post(
  '/websites/:websiteId/monthly-budgets-by-account',
  budgetsTargetsController.saveMonthlyBudgetsByAccount,
);

// Google Tools routes
router.get('/websites/:websiteId/google-tools', googleToolsController.getGoogleTools);
router.post('/websites/:websiteId/google-tools', googleToolsController.saveGoogleTools);
router.post('/google-tools/test-ga4', googleToolsController.testGA4Connection);
router.post('/google-tools/test-gmc', googleToolsController.testGMCConnection);
router.post('/google-tools/test-gsc', googleToolsController.testGSCConnection);

// Reporting Labels and Targets routes
router.get('/websites/:websiteId/reporting-labels', budgetsTargetsController.getReportingLabels);
router.get('/websites/:websiteId/reporting-targets', budgetsTargetsController.getReportingTargets);
router.post(
  '/websites/:websiteId/reporting-targets',
  budgetsTargetsController.saveReportingTargets,
);

// Account Team routes
router.get('/websites/:websiteId/account-team', accountTeamController.getAccountTeam);
router.post('/websites/:websiteId/account-team', accountTeamController.saveAccountTeam);
router.get('/slack/channels', accountTeamController.getSlackChannels);
router.get('/slack/members', accountTeamController.getSlackMembers);

// Email Reporting routes
router.get('/websites/:websiteId/email-reporting', emailReportingController.getEmailReporting);
router.post('/websites/:websiteId/email-reporting', emailReportingController.saveEmailReporting);

router.patch('/clients/:clientId/status', clientController.updateClientStatus);

export const clientManagementRoutes = router;
