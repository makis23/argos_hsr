// apps/client/src/modules/sem/module.tsx
import { ModulesConfig, moduleRegistry } from '@argos/types';
import { Tag } from 'lucide-react';

// Import feature components
import SemSummary from './sem-summary/SemSummary';
import SemPivotTable from './pivot-table/SemPivotTable';
import CombinedProductsCampaigns from './pivot-table/combined/CombinedProductsCampaigns';
import SemDiagnostics from './sem-diagnostics/SemDiagnostics';
import MetricsVitalsPage from './metrics-vitals/MetricsVitalsPage';
import PmaxChannelPerformancePage from './pmax-channel-performance/PmaxChannelPerformancePage';
import CosTrendlinesPage from './cos-trendlines/CosTrendlinesPage';
import ShoppingBreakdown from './google-shopping-breakdown/ShoppingBreakdown';
import RealityCheckPage from './reality-check/RealityCheckPage';
import GMCDifferential from './gmc-differential/GMCDifferentialPage';

import SemForecast from './sem-forecast/SemForecast';
import { ConversionLagPage } from '../dev-tools/conversion-lag/ConversionLagPage';
import SameDaySpendPage from './same-day-spend/SameDaySpendPage';
import SearchTermGraderPage from '../dev-tools/search-term-grader/SearchTermGraderPage';
import ConflictingNegativeKeywords from './conflicting-negative-keywords/ConflictingNegativeKeywords';
import SemBudgets from './sem-budgets/SemBudgets';
import WeeklyRecap from './weekly-recap/WeeklyRecap';
import ReportSchedules from './report-schedules/ReportSchedules';
import LabelCostRevenuePage from './label-cost-revenue/LabelCostRevenuePage';

// SEM module configuration
const semModule: ModulesConfig = {
  title: 'SEM',
  slug: 'sem',
  icon: Tag,
  basePath: '/sem',
  features: [
  
    {
      name: 'SEM Summary',
      path: '/summary',
      component: SemSummary
    },
    {
      name: 'Label Cost & Revenue',
      path: '/label-cost-revenue',
      component: LabelCostRevenuePage
    },
    {
      name: 'Weekly Recap',
      path: '/weekly-recap',
      component: WeeklyRecap
    },
    {
      name: 'Scheduled Reports',
      path: '/report-schedules',
      component: ReportSchedules
    },
    {
      name: 'SEM Forecast',
      path: '/forecast',
      component: SemForecast
    },
    {
      name: 'Pivot Table',
      path: '/pivot-table',
      component: SemPivotTable
    },
    {
      name: 'Combined Products & Campaigns',
      path: '/combined-products-campaigns',
      component: CombinedProductsCampaigns
    },
    {
      name: 'SEM Diagnostics',
      path: '/diagnostics',
      component: SemDiagnostics
    },
    {
      name: 'Metrics & Vitals',
      path: '/metrics-vitals',
      component: MetricsVitalsPage
    },
    {
      name: 'PMax Channel Performance',
      path: '/pmax-channel-performance',
      component: PmaxChannelPerformancePage
    },

    {
      name: 'Search Term Grader',
      path: '/search-term-grader',
      component: SearchTermGraderPage
    },

    /*{
      name: 'Google Shopping Breakdown',
      path: '/google-shopping-breakdown',
      component: ShoppingBreakdown,
      disabled: false
    },*/
   /* {
      name: 'Ads Type & Tier Breakdown',
      path: '/type-and-tier-breakdown',
      component: AdsTypeBreakdownPage
    },*/
    {
      name: 'COS Trendlines',
      path: '/cos-trendlines',
      component: CosTrendlinesPage
    },
    {
      name: 'Conversion Lag Automation',  
      path: '/conversion-lag',
      component: ConversionLagPage
    },
    {
      name: 'Reality Check',
      path: '/reality-check',
      component: RealityCheckPage
    },
    /*{
      name: 'GMC Catalog Differential',
      path: '/gmc-differential',
      component: GMCDifferential
    },*/
    {
      name: 'Same-Day Spend',
      path: '/same-day-spend',
      component: SameDaySpendPage
    },
    // Feed Quality Check now lives in the Product Data module
    // (apps/client/src/modules/product-data/module.tsx).
    {
      name: 'Conflicting Negatives',
      path: '/conflicting-negatives',
      component: ConflictingNegativeKeywords
    },
    {
      name: 'SEM Budgets',
      path: '/budgets',
      component: SemBudgets
    },
  ]
};

// Self-register this module
moduleRegistry.register(semModule);

// Export for potential direct access
export default semModule;