// apps/client/src/modules/clients/portfolio-performance-over-time/contexts/PortfolioOverTimeContext.tsx
import React, { createContext, useContext, useReducer, ReactNode } from 'react';
import {
  PortfolioOverTimeClientStatus,
  PortfolioOverTimeFilters,
  PortfolioOverTimeMetric,
  PortfolioOverTimeRangePreset,
  PortfolioOverTimeResponse,
  PortfolioOverTimeViewLevel,
} from '@argos/types';

const CONVERSION_METRICS: PortfolioOverTimeMetric[] = ['conversions', 'convValue'];

interface PortfolioOverTimeState {
  filters: PortfolioOverTimeFilters;
  rangePreset: PortfolioOverTimeRangePreset;
  /** Filters the currently displayed data was fetched with. Null until the first run. */
  appliedFilters: PortfolioOverTimeFilters | null;
  data: PortfolioOverTimeResponse | null;
  isLoading: boolean;
  error: string | null;
  shouldFetch: boolean;
  conversionLagEnabled: boolean;
}

const toDateString = (date: Date): string => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

/** Google Ads data for today is always incomplete, so ranges end yesterday. */
const getYesterday = (): Date => {
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  return yesterday;
};

export const resolvePresetRange = (
  preset: Exclude<PortfolioOverTimeRangePreset, 'custom'>
): { startDate: string; endDate: string } => {
  const end = getYesterday();

  if (preset === 'ytd') {
    return {
      startDate: toDateString(new Date(end.getFullYear(), 0, 1)),
      endDate: toDateString(end),
    };
  }

  const weeks = preset === 'last52Weeks' ? 52 : 13;
  const start = new Date(end);
  start.setDate(start.getDate() - (weeks * 7 - 1));
  return { startDate: toDateString(start), endDate: toDateString(end) };
};

const initialRange = resolvePresetRange('ytd');

const initialState: PortfolioOverTimeState = {
  filters: {
    viewLevel: 'client',
    metric: 'clicks',
    clientStatus: 'active',
    startDate: initialRange.startDate,
    endDate: initialRange.endDate,
  },
  rangePreset: 'ytd',
  appliedFilters: null,
  data: null,
  isLoading: false,
  error: null,
  shouldFetch: false,
  conversionLagEnabled: false,
};

type PortfolioOverTimeAction =
  | { type: 'SET_VIEW_LEVEL'; payload: PortfolioOverTimeViewLevel }
  | { type: 'SET_METRIC'; payload: PortfolioOverTimeMetric }
  | { type: 'SET_CLIENT_STATUS'; payload: PortfolioOverTimeClientStatus }
  | { type: 'SET_RANGE_PRESET'; payload: PortfolioOverTimeRangePreset }
  | { type: 'SET_DATE_RANGE'; payload: { startDate: string; endDate: string } }
  | { type: 'SET_CONVERSION_LAG_ENABLED'; payload: boolean }
  | { type: 'SET_LOADING'; payload: boolean }
  | { type: 'SET_ERROR'; payload: string | null }
  | { type: 'SET_DATA'; payload: PortfolioOverTimeResponse | null }
  | { type: 'SET_APPLIED_FILTERS'; payload: PortfolioOverTimeFilters }
  | { type: 'SET_SHOULD_FETCH'; payload: boolean };

/**
 * Changing a filter clears the previous result rather than leaving stale numbers
 * on screen under new filter labels. The run itself is deliberate — see the Run
 * button — because a full pull takes tens of seconds.
 */
const clearedResults = {
  appliedFilters: null,
  data: null,
  error: null,
};

function reducer(
  state: PortfolioOverTimeState,
  action: PortfolioOverTimeAction
): PortfolioOverTimeState {
  switch (action.type) {
    case 'SET_VIEW_LEVEL':
      return {
        ...state,
        ...clearedResults,
        filters: { ...state.filters, viewLevel: action.payload },
      };

    case 'SET_METRIC':
      return {
        ...state,
        ...clearedResults,
        filters: { ...state.filters, metric: action.payload },
        // Lag only applies to conversion metrics; drop it when switching away.
        conversionLagEnabled: CONVERSION_METRICS.includes(action.payload)
          ? state.conversionLagEnabled
          : false,
      };

    case 'SET_CLIENT_STATUS':
      return {
        ...state,
        ...clearedResults,
        filters: { ...state.filters, clientStatus: action.payload },
      };

    case 'SET_RANGE_PRESET': {
      if (action.payload === 'custom') {
        return { ...state, ...clearedResults, rangePreset: 'custom' };
      }
      const range = resolvePresetRange(action.payload);
      return {
        ...state,
        ...clearedResults,
        rangePreset: action.payload,
        filters: { ...state.filters, ...range },
      };
    }

    case 'SET_DATE_RANGE':
      return {
        ...state,
        ...clearedResults,
        rangePreset: 'custom',
        filters: { ...state.filters, ...action.payload },
      };

    case 'SET_CONVERSION_LAG_ENABLED':
      // Applied client-side to data already held, so this does not clear results.
      return { ...state, conversionLagEnabled: action.payload };

    case 'SET_LOADING':
      return { ...state, isLoading: action.payload };

    case 'SET_ERROR':
      return { ...state, error: action.payload };

    case 'SET_DATA':
      return { ...state, data: action.payload };

    case 'SET_APPLIED_FILTERS':
      return { ...state, appliedFilters: action.payload };

    case 'SET_SHOULD_FETCH':
      return { ...state, shouldFetch: action.payload };

    default:
      return state;
  }
}

interface PortfolioOverTimeContextValue {
  state: PortfolioOverTimeState;
  dispatch: React.Dispatch<PortfolioOverTimeAction>;
}

const PortfolioOverTimeContext = createContext<PortfolioOverTimeContextValue | undefined>(
  undefined
);

export const PortfolioOverTimeProvider: React.FC<{ children: ReactNode }> = ({
  children,
}) => {
  const [state, dispatch] = useReducer(reducer, initialState);

  return (
    <PortfolioOverTimeContext.Provider value={{ state, dispatch }}>
      {children}
    </PortfolioOverTimeContext.Provider>
  );
};

export const usePortfolioOverTime = (): PortfolioOverTimeContextValue => {
  const context = useContext(PortfolioOverTimeContext);
  if (!context) {
    throw new Error(
      'usePortfolioOverTime must be used within a PortfolioOverTimeProvider'
    );
  }
  return context;
};

export { CONVERSION_METRICS };
