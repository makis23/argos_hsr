// apps/client/src/contexts/ModuleStateContext.tsx
import React, { createContext, useContext, useReducer } from 'react';
import type { AnalysisResult, SearchTermsResult } from '@argos/types';

interface ModuleState {
    feedQualityCheck: {
      results: AnalysisResult | null;
      fileName: string;
      generatedFileName: string;
    };
    searchTermsFinder: {
      results: SearchTermsResult | null;  
      fileName: string;
      generatedFileName: string;
    };


    //add more modules
  }



type ModuleStateAction = 
  | { type: 'SET_FEED_QUALITY_RESULTS'; payload: { 
      results: AnalysisResult | null; 
      fileName: string; 
      generatedFileName: string 
    }}
    | { 
        type: 'SET_SEARCH_TERMS_RESULTS'; 
        payload: { 
          results: SearchTermsResult | null;  
          fileName: string; 
          generatedFileName: string 
        }
      }
    | { type: 'CLEAR_FEED_QUALITY_RESULTS' }
    | { type: 'CLEAR_SEARCH_TERMS_RESULTS' };

    const initialState: ModuleState = {
        feedQualityCheck: {
          results: null,
          fileName: '',
          generatedFileName: ''
        },
        searchTermsFinder: {
          results: null,
          fileName: '',
          generatedFileName: ''
        }
      };
      
      const ModuleStateContext = createContext<{
        state: ModuleState;
        dispatch: React.Dispatch<ModuleStateAction>;
      } | undefined>(undefined);
      
      export function ModuleStateProvider({ children }: { children: React.ReactNode }) {
        const [state, dispatch] = useReducer((state: ModuleState, action: ModuleStateAction): ModuleState => {
          switch (action.type) {
            case 'SET_FEED_QUALITY_RESULTS':
              return {
                ...state,
                feedQualityCheck: {
                  results: action.payload.results,
                  fileName: action.payload.fileName,
                  generatedFileName: action.payload.generatedFileName
                }
              };
            case 'SET_SEARCH_TERMS_RESULTS':
              return {
                ...state,
                searchTermsFinder: {
                  results: action.payload.results,
                  fileName: action.payload.fileName,
                  generatedFileName: action.payload.generatedFileName
                }
              };
            case 'CLEAR_FEED_QUALITY_RESULTS':
              return {
                ...state,
                feedQualityCheck: initialState.feedQualityCheck
              };
            case 'CLEAR_SEARCH_TERMS_RESULTS':
              return {
                ...state,
                searchTermsFinder: initialState.searchTermsFinder
              };
            default:
              return state;
          }
        }, initialState);
      
        return (
          <ModuleStateContext.Provider value={{ state, dispatch }}>
            {children}
          </ModuleStateContext.Provider>
        );
      }
      
      export function useModuleState() {
        const context = useContext(ModuleStateContext);
        if (!context) {
          throw new Error('useModuleState must be used within ModuleStateProvider');
        }
        return context;
      }