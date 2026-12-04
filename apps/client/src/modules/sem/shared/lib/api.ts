// apps/client/src/modules/sem/shared/lib/api.ts

import env from '@/config/env';
import { getHeaderOptions } from '@/common/appUtils';
import { MethodType, RequestCredentials } from '@/types/api-types';
import type { IPlatformData } from '@argos/types';

export async function fetchSemPivotData(queryParams: URLSearchParams): Promise<any[]> {
  try {
    const response = await fetch(
      `${env.API_URL}/api/sem/sem-pivot?${queryParams.toString()}`,
      getHeaderOptions({
        methodType: MethodType.GET,
        contentType: 'application/json',
        credentials: RequestCredentials.Include,
      }),
    );

    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`);
    }

    const platformsData: IPlatformData[] = await response.json();

    return platformsData;
  } catch (error) {
    console.error('API request failed:', error);
    throw error;
  }
}

export const fetchSemSummaryData = async (queryParams: URLSearchParams, signal?: AbortSignal): Promise<any[]> => {
  try {
    console.log('fetchSemSummaryData: Making API request with params:', Object.fromEntries(queryParams.entries()));
    
    const response = await fetch(`${env.API_URL}/api/sem/sem-summary?${queryParams.toString()}`, {
      method: 'POST',
      credentials: 'include',
      signal,
      headers: {
        'Content-Type': 'application/json',
      }
    });

    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`);
    }

    const data = await response.json();
    
    if (!data.success) {
      throw new Error(data.error || 'API request failed');
    }

    console.log('fetchSemSummaryData: Received response:', {
      success: data.success,
      dataLength: data.data?.length || 0,
      platforms: data.data?.map((p: any) => ({ source: p.source, records: p.data?.length || 0 }))
    });

    return data.data || [];
  } catch (error: any) {
    if (error.name === 'AbortError') {
      console.log('fetchSemSummaryData: Request was aborted');
      throw error;
    }
    
    console.error('fetchSemSummaryData: Error:', error);
    throw new Error(`Failed to fetch SEM summary data: ${error.message}`);
  }
};

export async function waterFallDiagnostics(queryParams: URLSearchParams): Promise<any[]> {
  try {
    console.log(queryParams.toString());
    const response = await fetch(
      `${env.API_URL}/api/sem/sem-waterfall?${queryParams.toString()}`,
      getHeaderOptions({
        methodType: MethodType.GET,
        contentType: 'application/json',
        credentials: RequestCredentials.Include,
      }),
    );

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(errorData.error || `HTTP error! status: ${response.status}`);
    }

    const platformsData: IPlatformData[] = await response.json();

    return platformsData;
  } catch (error) {
    console.error('API request failed:', error);
    throw error;
  }
}