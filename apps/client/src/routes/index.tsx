// apps/client/src/routes/index.tsx
import { createBrowserRouter, Navigate, RouteObject, useLocation } from 'react-router-dom';
import env from '@/config/env';
import { AppLayout } from '@/components/layout/AppLayout';
import { Dashboard } from '@/components/app/Dashboard';
import { Login } from '@/components/app/Login';
import { ProtectedRoute } from './ProtectedRoute';
import { ProtectedModule } from '@/components/app/ProtectedModule';

// 1. Import the MondayTasksPage component
import { MondayTasksPage } from '@/pages/MondayTasksPage';

// Import module registry (this will trigger loading all modules)
import moduleRegistry from '@/config/moduleLoader';

// Base routes that don't depend on modules
const baseRoutes: RouteObject[] = [
  {
    path: '/login',
    element: <Login />,
  },
  {
    path: '/auth/callback',
    element: <Navigate to="/" replace />,
    loader: async () => {
      window.location.href = `${env.API_URL}/auth/google/callback`;
      return null;
    },
  },
  {
    path: '/auth/logout',
    element: <Navigate to="/login" replace />,
    loader: async () => {
      try {
        const response = await fetch(`${env.API_URL}/auth/logout`, {
          credentials: 'include',
          mode: 'cors'
        });
        if (!response.ok) {
          throw new Error('Logout failed');
        }
      } catch (error) {
        console.error('Logout error:', error);
      }
      return null;
    },
  },
];

/**
 * The slug a feature is tracked under.
 *
 * Taken from the path the feature registered, not from the URL the person is
 * currently on. Reading the live URL — which is what usage tracking used to do
 * — returns a route parameter or a trailing segment on any nested route, so
 * activity was regularly filed against the wrong feature or against a slug
 * matching nothing at all.
 */
const featureSlugFor = (featurePath: string): string =>
  featurePath.split('/').filter(Boolean).pop() ?? '';

// Function to generate module routes from registry
const generateModuleRoutes = (): RouteObject[] => {
  const moduleRoutes: RouteObject[] = [];
  const modules = moduleRegistry.getModules();
  
  // For each module in our registry
  modules.forEach(module => {
    // Create route objects for each feature
    const featureRoutes = module.features
      .filter(feature => !feature.disabled)
      .map(feature => ({
        path: feature.path.startsWith('/') ? feature.path.substring(1) : feature.path,
        element: (
          <ProtectedModule
            moduleSlug={module.slug}
            featureSlug={featureSlugFor(feature.path)}
            requiresAdmin={feature.requiresAdmin}
          >
            <feature.component />
          </ProtectedModule>
        ),
      }));
    
    // Group features under their module's base path
    if (featureRoutes.length > 0) {
      moduleRoutes.push({
        path: module.basePath.startsWith('/') ? module.basePath.substring(1) : module.basePath,
        children: featureRoutes,
      });
    }
  });
  
  return moduleRoutes;
};

// Old addresses of features that moved between modules. The query string and
// hash are carried over so previously shared deep links still open the same view.
const redirectTo = (pathname: string) =>
  function LegacyRedirect() {
    const { search, hash } = useLocation();
    return <Navigate to={{ pathname, search, hash }} replace />;
  };

const LegacyAbTesting = redirectTo('/testing/ab-testing');
const LegacyFeedQuality = redirectTo('/product-data/feed-quality');

const legacyRedirects: RouteObject[] = [
  { path: 'dev-tools/ab-testing', element: <LegacyAbTesting /> },
  { path: 'sem/quality', element: <LegacyFeedQuality /> },
];

// Create the router with all routes
const routes: RouteObject[] = [
  ...baseRoutes,
  {
    path: '/',
    element: (
      <ProtectedRoute>
        <AppLayout />
      </ProtectedRoute>
    ),
    children: [
      {
        index: true,
        element: <Dashboard />,
      },
      // 2. Monday Tasks route
      {
        path: 'monday-tasks',
        element: <MondayTasksPage />,
      },
      ...generateModuleRoutes(),
      ...legacyRedirects,
    ],
  },
  {
    path: '*',
    element: <Navigate to="/" replace />,
  },
];

export const router = createBrowserRouter(routes);