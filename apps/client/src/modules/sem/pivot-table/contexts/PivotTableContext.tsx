// apps/client/src/modules/sem/pivot-table/contexts/PivotTableContext.tsx
import React, { createContext, useContext, useReducer } from 'react';
import { PivotDimension, PivotMetric, PivotRow } from '@argos/types';

// Define state structure
interface PivotTableState {
  rows: PivotRow[];
  dimensions: PivotDimension[];
  metrics: PivotMetric[];
  settings: {
    fontSize: number;
    showComparison: boolean;
    weekStartDay: 'sunday' | 'monday';
  };
  isLoading: boolean;
  error: string | null;
}

// Define action types
type PivotTableAction =
  | { type: 'SET_ROWS'; payload: PivotRow[] }
  | { type: 'SET_DIMENSIONS'; payload: PivotDimension[] }
  | { type: 'SET_METRICS'; payload: PivotMetric[] }
  | { type: 'UPDATE_SETTINGS'; payload: Partial<PivotTableState['settings']> }
  | { type: 'TOGGLE_ROW_EXPANSION'; payload: string }
  | { type: 'SET_LOADING'; payload: boolean }
  | { type: 'SET_ERROR'; payload: string | null }
  | { type: 'RESET_DIMENSIONS' }
  | { type: 'RESET_METRICS' };

// Define context type
interface PivotTableContextType {
  state: PivotTableState;
  dispatch: React.Dispatch<PivotTableAction>;
}

// Create context
const PivotTableContext = createContext<PivotTableContextType | undefined>(undefined);

// Initial dimensions with default included status
const initialDimensions: PivotDimension[] = [
  { id: 'channel', name: 'Channel', included: false },
  { id: 'tier', name: 'Tier', included: false },
  { id: 'brand', name: 'Brand/No Brand', included: false },
  { id: 'advertisingChannelType', name: 'Advertising Channel Type', included: false },
  { id: 'adNetworkType', name: 'Ad Network Type', included: false },
  { id: 'labels', name: 'Labels', included: false },
 /* { id: 'device', name: 'Device', included: false },
  { id: 'network', name: 'Network', included: false },*/
  { id: 'campaign', name: 'Campaign', included: false },
  { id: 'week', name: 'Week', included: false },
  { id: 'month', name: 'Month', included: false },
  { id: 'dayOfWeek', name: 'Day of Week', included: false },
  { id: 'client', name: 'Client', included: true },
  { id: 'website', name: 'Website', included: true }
];

// Initial metrics with default included status
const initialMetrics: PivotMetric[] = [
  { id: 'cost', name: 'Cost', format: 'currency', included: true },
  { id: 'clicks', name: 'Clicks', format: 'number', included: true },
  { id: 'conversions', name: 'Conversions', format: 'number', included: false },
  { id: 'cpc', name: 'CPC', format: 'currency', included: false },
  { id: 'convRate', name: 'Conv. Rate', format: 'percent', included: false },
  { id: 'aov', name: 'AOV', format: 'currency', included: false },
  { id: 'cpa', name: 'CPA', format: 'currency', included: false },
  { id: 'cos', name: 'COS', format: 'percent', included: false },
  { id: 'roas', name: 'ROAS', format: 'decimal', included: false },
  { id: 'conversionValue', name: 'Conv. Value', format: 'currency', included: true }
];

// Initial state
const initialState: PivotTableState = {
  rows: [],
  dimensions: initialDimensions,
  metrics: initialMetrics,
  settings: {
    fontSize: 14,
    showComparison: false,
    weekStartDay: 'sunday'
  },
  isLoading: false,
  error: null
};

// Helper function to toggle row expansion recursively
const toggleRowExpansion = (rows: PivotRow[], rowId: string): PivotRow[] => {
  return rows.map(row => {
    if (row.id === rowId) {
      return { ...row, isExpanded: !row.isExpanded };
    }
    
    if (row.children && row.children.length > 0) {
      return { ...row, children: toggleRowExpansion(row.children, rowId) };
    }
    
    return row;
  });
};

// Create reducer function
const pivotTableReducer = (state: PivotTableState, action: PivotTableAction): PivotTableState => {
  switch (action.type) {
    case 'SET_ROWS':
      return { ...state, rows: action.payload };
      
    case 'SET_DIMENSIONS':
      return { ...state, dimensions: action.payload };
      
    case 'SET_METRICS':
      return { ...state, metrics: action.payload };
      
    case 'UPDATE_SETTINGS':
      return { 
        ...state, 
        settings: { ...state.settings, ...action.payload } 
      };
      
    case 'TOGGLE_ROW_EXPANSION':
      return {
        ...state,
        rows: toggleRowExpansion(state.rows, action.payload)
      };
      
    case 'SET_LOADING':
      return { ...state, isLoading: action.payload };
      
    case 'SET_ERROR':
      return { ...state, error: action.payload };
      
    case 'RESET_DIMENSIONS':
      return { ...state, dimensions: initialDimensions };
      
    case 'RESET_METRICS':
      return { ...state, metrics: initialMetrics };
      
    default:
      return state;
  }
};

// Provider component
const PivotTableProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [state, dispatch] = useReducer(pivotTableReducer, initialState);
  
  return (
    <PivotTableContext.Provider value={{ state, dispatch }}>
      {children}
    </PivotTableContext.Provider>
  );
};

// Custom hook to use the context
const usePivotTable = (): PivotTableContextType => {
  const context = useContext(PivotTableContext);
  if (!context) {
    throw new Error('usePivotTable must be used within a PivotTableProvider');
  }
  return context;
};

export { PivotTableProvider, usePivotTable };