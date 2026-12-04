// apps/client/src/modules/clients/module.tsx
import { ModulesConfig, moduleRegistry } from '@argos/types';
import { Users } from 'lucide-react';

// Import feature components
import PortfolioPerformance from './portfolio-performance/PortfolioPerformance';
import PortfolioPerformanceOverTime from './portfolio-performance-over-time/PortfolioPerformanceOverTime';
import EmailSender from './email-sender/EmailSender';
import EngagementReporting from './engagement-reporting/EngagementReporting';
import TeamDirectory from './team-directory/TeamDirectory';
import ClientManagement from '../argos-v3/client-management/ClientManagement';
import ClientForecasts from './client-forecasts/ClientForecasts';


// Clients module configuration
const clientsModule: ModulesConfig = {
  title: 'Clients',
  slug: 'clients',
  icon: Users,
  basePath: '/clients',
  features: [
    {
      name: 'Portfolio Performance',
      path: '/portfolio-performance',
      component: PortfolioPerformance
    },
    {
      name: 'Portfolio Performance Over Time',
      path: '/portfolio-performance-over-time',
      component: PortfolioPerformanceOverTime
    },
    {
      name: 'Email Sender',
      path: '/email-sender',
      component: EmailSender
    },
    {
      name: 'Engagement Reporting',
      path: '/engagement-reporting',
      component: EngagementReporting
    },
    {
      name: 'Team Directory',
      path: '/team-directory',
      component: TeamDirectory
    },
    {
      name: 'Client Management',
      path: '/client-management',
      component: ClientManagement
    },
    {
      name: 'Client Forecasts',
      path: '/client-forecasts',
      component: ClientForecasts
    },
  ]
};

// Self-register this module
moduleRegistry.register(clientsModule);

// Export for potential direct access
export default clientsModule;