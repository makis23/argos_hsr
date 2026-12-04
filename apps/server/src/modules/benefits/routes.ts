// apps/server/src/modules/benefits/routes.ts
import { Router } from 'express';
import { benefitsController } from './controller';
import { attachBenefitsCapabilities } from './services/capabilities';

const router: Router = Router();

// Every route needs capabilities. Module access itself is checked at the mount
// point in routes/index.ts, the same way time, sem and clients are.
router.use(attachBenefitsCapabilities);

// Member master data (MD-02, MD-04, MD-05, MD-08). Under /admin because these
// are administrative edits; the handlers enforce the capability, the path only
// reflects the contract.
router.get('/admin/member-context', benefitsController.getMemberContexts);
router.get('/admin/coach-options', benefitsController.getCoachOptions);
router.patch('/admin/member-context/:profileId', benefitsController.updateMemberContext);

// The exception queue (EQ-01). GET only — an exception is resolved by fixing
// the record behind it, never by dismissing the row.
router.get('/admin/exceptions', benefitsController.getExceptions);

// Balances (LG-05) and the ledger behind one of them (LG-06). GET only — a
// balance is a sum over transactions, so it is changed by posting a
// transaction, never by editing the figure.
router.get('/admin/balances', benefitsController.getBalances);
// The two roster exports (LG-05, LG-06). Whole-roster, not per-member: the
// drill-down below stays a screen, because a file named for one person is
// not what a payroll or migration check is reconciling.
router.get('/admin/balances/export.csv', benefitsController.exportBalancesCsv);
router.get('/admin/ledger/export.csv', benefitsController.exportLedgerCsv);
router.get('/admin/balances/:profileId/ledger', benefitsController.getProfileLedger);
// NB-06's queue and its two decisions. POST because both write.
router.get('/admin/approvals', benefitsController.getPendingApprovals);
router.post('/admin/approvals/:approvalId/approve', benefitsController.approveNegativeBalance);
router.post('/admin/approvals/:approvalId/decline', benefitsController.declineNegativeBalance);

// PC-10's policy admin — the module's only write path for policy. Before
// this, changing an accrual rate meant hand-written SQL against production.
// PC-04 allows a future-dated version; PC-07 means an applied version is
// superseded rather than overwritten, so there is deliberately no DELETE.
router.get('/admin/policy', benefitsController.getPolicyVersions);
router.get('/admin/policy/:id', benefitsController.getPolicyVersion);
router.post('/admin/policy', benefitsController.createPolicy);
router.put('/admin/policy/:id', benefitsController.updatePolicy);

// CO-16's cascade. POST because it writes ledger rows.
router.post('/admin/cascade/run', benefitsController.runCascade);

// Floating holidays used and remaining for a benefit year (HD-06). GET only —
// usage is derived from paid_holiday time entries, so it is corrected by
// correcting the timesheet, never by editing the count.
router.get('/admin/floating-holidays', benefitsController.getFloatingHolidays);

// The member-facing routes. Last because they are the only ones here that are
// not admin-gated: these are the caller's own records, resolved from the
// session, so no profile id is accepted on either.
router.get('/my/declined-approvals', benefitsController.getMyDeclinedApprovals);
// The individual view (§14, MV-01 to MV-10, HD-06). One request rather than
// several: an authenticated request carries a fixed middleware cost, so the
// number of round trips dominates the cost of any single one of them.
router.get('/my/summary', benefitsController.getMySummary);

export const benefitsRoutes: Router = router;
