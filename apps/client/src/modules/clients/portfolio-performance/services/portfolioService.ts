// apps/client/src/modules/clients/portfolio-performance/services/portfolioService.ts
import { PortfolioChartData, PortfolioFilters } from '@argos/types';
import env from '@/config/env';

export async function fetchPortfolioData(filters: PortfolioFilters): Promise<PortfolioChartData> {
  try {
    const response = await fetch(`${env.API_URL}/api/clients/portfolio-performance`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ filters })
    });
    
    if (!response.ok) {
      throw new Error(`Failed to fetch portfolio data: ${response.status}`);
    }
    
    const result = await response.json();
    
    if (!result.success) {
      throw new Error(result.error || 'Failed to fetch portfolio data');
    }
    
    return result.data;
  } catch (error) {
    console.error('Error fetching portfolio data:', error);
    throw error;
  }
}

export async function fetchLagByAccountIds(
  accountIds: string[]
): Promise<Record<string, { lag_days: number[]; search_lag: number[]; shopping_lag: number[] }>> {
  try {
    const response = await fetch(`${env.API_URL}/api/shared/lag/by-account-ids`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ accountIds })
    });

    if (!response.ok) return {};

    const result = await response.json();
    return result.success ? result.data : {};
  } catch {
    return {};
  }
}