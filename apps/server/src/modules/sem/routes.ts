// apps/server/src/modules/sem/routes.ts

import { Router, Request, Response } from "express";

import { checkModulePermission } from "../admin/modulePermissions/middleware";
import { metricsAndVitalsRoutes } from "./metrics-vitals/routes";
import { pivotTableRoutes } from "./pivot-tables/routes";
import { cosTrendlinesRoutes } from "./cos-tredlines/routes";
import { semSummaryRoutes } from "./sem-summary/routes";
import { semDiagnosticsRoutes } from "./sem-diagnostics/semDiagnosticsRoutes";

import { realityCheckRoutes } from "./reality-check/routes";

import { GMCDifferentialRoutes } from "./gmc-differential/routes";
import sameDaySpendRoutes from "./same-day-spend/routes/sameDaySpendRoutes";


import { semForecastRoutes } from "./forecast/routes";
import { conflictingNegativesRoutes } from './conflicting-negative-keywords/routes';
import { semBudgetsRoutes } from './sem-budgets/routes';
import { pmaxChannelPerformanceRoutes } from "./pmax-channel-performance/routes";
import { weeklyRecapRoutes } from "./weekly-recap/routes";
import { reportScheduleRoutes } from "../report-scheduler/routes";
import { labelCostRevenueRoutes } from "./label-cost-revenue/routes";

const router = Router();

router.use('/summary', semSummaryRoutes);
router.use(semDiagnosticsRoutes);
router.use(cosTrendlinesRoutes);
router.use(metricsAndVitalsRoutes);
router.use(pivotTableRoutes);

router.use(realityCheckRoutes);
router.use('/gmc-differential', GMCDifferentialRoutes);
router.use('/same-day-spend', sameDaySpendRoutes);

router.use('/forecast', semForecastRoutes);
router.use(conflictingNegativesRoutes);
router.use(semBudgetsRoutes);
router.use(pmaxChannelPerformanceRoutes);
router.use('/weekly-recap', weeklyRecapRoutes);
router.use('/report-schedules', reportScheduleRoutes);
router.use('/label-cost-revenue', labelCostRevenueRoutes);

export const semRoutes = router;
