// apps/client/src/App.tsx
import { useEffect } from 'react';
import { ModuleStateProvider } from '@/contexts/ModuleStateContext';
import { RouterProvider } from 'react-router-dom';
import { router } from './routes';
import { ThemeProvider } from '@/contexts/ThemeContext';
import { ModuleRegistryProvider } from '@/contexts/ModuleRegistryContext';
import { BaseFiltersProvider, useBaseFilters } from '@/contexts/BaseFiltersContext';
import env from '@/config/env';
import { SessionExpiredPrompt } from '@/components/app/SessionExpiredPrompt';

// Component to handle prefetching shared filter data
const DataPrefetcher = () => {
  const { state } = useBaseFilters();

  // Prefetch clients when component mounts
  useEffect(() => {
    const prefetchClientsData = async () => {
      try {
        const response = await fetch(`${env.API_URL}/api/shared/filters/clients`, {
          credentials: 'include',
        });
        
        if (!response.ok) {
          throw new Error('Failed to prefetch clients');
        }
        
        const data = await response.json();
        console.log('Prefetched clients data successfully');
      } catch (error) {
        console.error('Error prefetching clients data:', error);
      }
    };

    prefetchClientsData();
  }, []);

  return null; // This component doesn't render anything
};



const LabelsPrefetcher = () => {
  const { state, dispatch } = useBaseFilters();

  useEffect(() => {
    const prefetchLabels = async () => {
      // Only prefetch if we have a client and website selected
      if (!state.clientId || !state.websiteId) {
        return;
      }

      const key = `${state.clientId}-${state.websiteId}`;
      
      // Check if we already have cached labels
      const existingCache = state.labelsCache[key];
      if (existingCache) {
        const CACHE_DURATION = 5 * 60 * 1000; // 5 minutes
        const isExpired = Date.now() - existingCache.timestamp > CACHE_DURATION;
        if (!isExpired) {
          console.log('Labels already cached for', key);
          return;
        }
      }

      dispatch({ type: 'SET_LOADING_LABELS', payload: true });

      try {
        // Fetch Google labels
        const googleResponse = await fetch(`${env.API_URL}/api/sem/available-labels`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({
            clientId: state.clientId,
            websiteId: state.websiteId,
            platform: 'google'
          }),
        });

        // Fetch Microsoft labels
        const microsoftResponse = await fetch(`${env.API_URL}/api/sem/available-labels`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({
            clientId: state.clientId,
            websiteId: state.websiteId,
            platform: 'microsoft'
          }),
        });

        const googleData = await googleResponse.json();
        const microsoftData = await microsoftResponse.json();

        const googleLabels = googleData.success ? googleData.labels : [];
        const microsoftLabels = microsoftData.success ? microsoftData.labels : [];

        const bothLabels = [
          ...googleLabels.map((label: string) => `${label} (Google Ads)`),
          ...microsoftLabels.map((label: string) => `${label} (Microsoft Ads)`)
        ];

        dispatch({
          type: 'SET_LABELS_CACHE',
          payload: {
            key,
            labels: {
              google: googleLabels,
              microsoft: microsoftLabels,
              both: bothLabels
            }
          }
        });

        console.log('Prefetched labels for', key);
      } catch (error) {
        console.error('Error prefetching labels:', error);
      } finally {
        dispatch({ type: 'SET_LOADING_LABELS', payload: false });
      }
    };

    prefetchLabels();
  }, [state.clientId, state.websiteId, dispatch]);

  return null;
};








export const App = () => {
  return (
    <ThemeProvider>
      <SessionExpiredPrompt />
      <ModuleRegistryProvider>
        <BaseFiltersProvider>
          <DataPrefetcher />
          <LabelsPrefetcher />
          <ModuleStateProvider>
            <RouterProvider router={router} />
          </ModuleStateProvider>
        </BaseFiltersProvider>
      </ModuleRegistryProvider>
    </ThemeProvider>
  );
};

export default App;