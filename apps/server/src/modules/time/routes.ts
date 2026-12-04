// apps/server/src/modules/time/routes.ts
import { Router } from 'express';
import { timeController } from './controller';
import { attachTimeCapabilities } from './services/requestCapabilities';
import { forecastingRoutes } from './forecastingRoutes';
import { profitabilityRoutes } from './profitabilityRoutes';
import { myClientsRoutes } from './myClientsRoutes';

const router: Router = Router();

// Every route needs capabilities. Module access itself is checked at the mount
// point in routes/index.ts, the same way sem, seo and clients are.
router.use(attachTimeCapabilities);

router.get('/setup', timeController.getSetup);
router.get('/categories', timeController.getCategories);
router.get('/entity-config', timeController.getEntityConfig);
// Spec §7: profile reads live under /admin and require canManageProfiles. The
// handler enforces the capability; the path only reflects the contract.
router.get('/admin/profiles', timeController.getProfiles);
// The profiles screen's own user directory for the new-profile dropdown —
// see AssignableUser in @argos/types for why this is not /api/permissions/users.
router.get('/admin/assignable-users', timeController.getAssignableUsers);
router.post('/admin/categories', timeController.createCategory);
router.patch('/admin/categories/:id', timeController.updateCategory);
router.put('/admin/entity-config/:clientRecordId', timeController.setEntityBillability);
router.post('/admin/profiles', timeController.createProfile);
router.patch('/admin/profiles/:id', timeController.updateProfile);
router.get('/admin/profiles/:id/rates', timeController.listRates);
router.post('/admin/profiles/:id/rates', timeController.addRate);
router.delete('/admin/profiles/:id/rates/:rateId', timeController.deleteRate);
// Profitability by Client, Phase 2: hours forecasts by role. Its own router; canViewCost inside.
router.use('/admin/forecasting', forecastingRoutes);
// Phase 3: the Profitability by Client report. canViewCost inside.
router.use('/admin/profitability', profitabilityRoutes);
// Phase 4: each person's clients, forecast and pace. Hours only; who may see whom is in the service.
router.use('/my-clients', myClientsRoutes);

// Phase 2 — entry and timer. `/entries/recents` is registered BEFORE
// `/entries/:id` so Express does not capture the literal segment as an id.
// Self-service: corrects the caller's OWN profile timezone. Not under /admin and
// needing no management capability, because correcting your own zone is not an
// administrative act — the profile is resolved from the session.
router.patch('/profile/timezone', timeController.setOwnTimezone);

router.get('/entries', timeController.getEntries);
router.get('/entries/recents', timeController.getRecentCombos);
router.post('/entries', timeController.createEntry);
router.patch('/entries/:id', timeController.updateEntry);
router.delete('/entries/:id', timeController.deleteEntry);
router.post('/entries/:id/billability-override', timeController.setBillabilityOverride);
router.delete('/entries/:id/billability-override', timeController.clearBillabilityOverride);
router.get('/timer', timeController.getTimer);
router.post('/timer/start', timeController.startTimer);
router.post('/timer/pause', timeController.pauseTimer);
router.post('/timer/resume', timeController.resumeTimer);
router.post('/timer/stop', timeController.stopTimer);
router.delete('/timer', timeController.discardTimer);

// Phase 3 — weekly workflow. `/weeks/outstanding` is registered BEFORE
// `/weeks/:weekStart` for the same reason `/entries/recents` precedes
// `/entries/:id` above: Express matches in registration order, and the
// reverse would capture the literal 'outstanding' as a weekStart param.
router.get('/weeks/outstanding', timeController.getOutstandingWeeks);
router.get('/weeks/:weekStart', timeController.getWeek);
router.post('/weeks/:weekStart/submit', timeController.submitWeek);
router.post('/weeks/:weekStart/force-submit', timeController.forceSubmitWeek);
router.post('/weeks/:id/reopen', timeController.reopenWeek);
router.post('/payment-batches', timeController.createPaymentBatch);

// Phase 4 — reporting. `export.csv` is a deeper path than `/reports/:view`, so
// the two do not compete; both resolve their view through the same validated
// list in the controller. `/payment-batches` gains a GET beside its existing
// POST — the batch list is what the payment-prep view picks from.
// Registered BEFORE `/reports/:view` so Express does not capture the literal
// 'filter-options' as a view name — the same reason `/entries/recents`
// precedes `/entries/:id` and `/weeks/outstanding` precedes `/weeks/:weekStart`.
router.get('/reports/filter-options', timeController.getReportFilterOptions);
router.get('/payment-batches', timeController.listPaymentBatches);
router.get('/payment-batches/:id/qbo.csv', timeController.getPaymentBatchQboCsv);
router.get('/reports/:view', timeController.getReport);
router.get('/reports/:view/export.csv', timeController.getReportCsv);

// Google Calendar import. `/calendar/events` and the OAuth pair are all
// literal paths, so no ordering hazard with a parameterised sibling — unlike
// `/reports/filter-options`, there is no `/calendar/:something` route.
//
// `/calendar/callback` is NOT registered here. It is Google's redirect
// target, which arrives with no session because the session cookie is
// SameSite=Strict in production — a permission check here could only fail.
// It is registered instead in routes/index.ts, outside this permission gate.
// This module owns `/calendar/complete`, the same-site follow-up POST that
// does the work the callback used to do, with a session and a capability
// check.
router.get('/calendar/status', timeController.getCalendarStatus);
router.get('/calendar/connect', timeController.connectCalendar);
router.post('/calendar/complete', timeController.completeCalendarConnection);
router.get('/calendar/events', timeController.getCalendarEvents);
router.delete('/calendar', timeController.disconnectCalendar);

export const timeRoutes: Router = router;
