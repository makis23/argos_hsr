// apps/client/src/modules/dev-tools/search-term-grader/components/ConfigurationPanel.tsx
import React, { useState, useEffect, useRef, useMemo } from 'react';
import { Settings, ChevronDown, CheckSquare, Square, X } from 'lucide-react';
import { useSearchTermGrader } from '../contexts/SearchTermGraderContext';
import { useBaseFilters } from '@/contexts/BaseFiltersContext';
import { DATE_RANGE_OPTIONS } from './CustomDateRangeSelector';
import env from '@/config/env';
import type { Campaign } from '@argos/types';

const Tag: React.FC<{ text: string; onRemove: () => void }> = ({ text, onRemove }) => (
  <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-container-info-muted dark:bg-container-info-muted-dark text-brand-primary dark:text-brand-primary-dark mr-2 mb-2 font-inter border border-blue-200 dark:border-blue-800">
    {text}
    <button onClick={onRemove} className="ml-1.5 flex-shrink-0 text-brand-primary hover:text-brand-primary-hover dark:text-brand-primary-dark dark:hover:text-brand-primary-hover-dark focus:outline-none">
      <X className="w-3 h-3" />
    </button>
  </span>
);

interface CampaignRule {
  operator: string;
  value: string;
}

const campaignRuleOperators = {
  'CONTAINS_IGNORE_CASE': 'Contains',
  'DOES_NOT_CONTAIN_IGNORE_CASE': 'Does Not Contain',
};

interface BlacklistRule {
  value: string;
}

const ConfigurationPanel: React.FC = () => {
  const { state, dispatch } = useSearchTermGrader();
  const { state: baseState } = useBaseFilters();
  const { config, customDateRange, analysisDurationMs } = state;

  const [campaigns, setCampaigns] = useState<Campaign[]>([]); 
  const [isLoadingCampaigns, setIsLoadingCampaigns] = useState(false);
  const [campaignDropdownOpen, setCampaignDropdownOpen] = useState(false);
  const [campaignSearchTerm, setCampaignSearchTerm] = useState(''); 
  const campaignDropdownRef = useRef<HTMLDivElement>(null);

  const [campaignRules, setCampaignRules] = useState<CampaignRule[]>([]);
  const [newRuleOperator, setNewRuleOperator] = useState('DOES_NOT_CONTAIN_IGNORE_CASE');
  const [newRuleValue, setNewRuleValue] = useState('');

  const [blacklistRules, setBlacklistRules] = useState<BlacklistRule[]>([]);
  const [newBlacklistValue, setNewBlacklistValue] = useState('');

  const prevRulesRef = useRef(campaignRules);

  useEffect(() => {
    const blacklist = blacklistRules.map(rule => rule.value.toLowerCase());
    dispatch({
      type: 'SET_CONFIG',
      payload: { blacklist }
    });
  }, [blacklistRules, dispatch]);

  useEffect(() => {
    if (baseState.websiteId && baseState.websiteId !== 'ALL') {
      fetchCampaigns();
    } else {
      setCampaigns([]);
      dispatch({ type: 'SET_CONFIG', payload: { selectedCampaigns: [] } });
    }
  }, [baseState.websiteId, dispatch]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (campaignDropdownRef.current && !campaignDropdownRef.current.contains(event.target as Node)) {
        setCampaignDropdownOpen(false);
        setCampaignSearchTerm(''); 
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, []);

  const filteredCampaigns = useMemo(() => {
    let tempCampaigns = [...campaigns];

    if (campaignRules.length > 0) {
      tempCampaigns = tempCampaigns.filter(campaign => {
        return campaignRules.every(rule => {
          const campaignName = campaign.name.toLowerCase();
          const ruleValue = rule.value.toLowerCase();
          
          if (rule.operator === 'CONTAINS_IGNORE_CASE') {
            return campaignName.includes(ruleValue);
          }
          if (rule.operator === 'DOES_NOT_CONTAIN_IGNORE_CASE') {
            return !campaignName.includes(ruleValue);
          }
          return true;
        });
      });
    }

    if (campaignSearchTerm) {
      const lowerSearchTerm = campaignSearchTerm.toLowerCase();
      tempCampaigns = tempCampaigns.filter(campaign => 
        campaign.name.toLowerCase().includes(lowerSearchTerm)
      );
    }

    return tempCampaigns;
  }, [campaigns, campaignRules, campaignSearchTerm]);

  useEffect(() => {
    if (prevRulesRef.current !== campaignRules) {
      const visibleCampaignNames = filteredCampaigns.map(c => c.name);
      dispatch({
        type: 'SET_CONFIG',
        payload: { selectedCampaigns: visibleCampaignNames }
      });
      prevRulesRef.current = campaignRules;
    }
  }, [campaignRules, filteredCampaigns, dispatch]);
  
  const fetchCampaigns = async () => {
    setIsLoadingCampaigns(true);
    try {
      const response = await fetch(
        `${env.API_URL}/api/dev-tools/search-term-grader/campaigns?websiteId=${baseState.websiteId}`,
        { credentials: 'include' }
      );
  
      if (response.ok) {
        const result = await response.json();
        if (result.success) {
          const campaignsData = result.data || [];
          setCampaigns(campaignsData);
          dispatch({ type: 'SET_CAMPAIGNS', payload: campaignsData });
        }
      }
    } catch (error) {
      console.error('Error fetching campaigns:', error);
    } finally {
      setIsLoadingCampaigns(false);
    }
  };

  const handleConfigChange = (field: string, value: any) => {
    dispatch({
      type: 'SET_CONFIG',
      payload: { [field]: value }
    });
  };

  const handleCampaignToggle = (campaignName: string) => {
    const newSelection = config.selectedCampaigns.includes(campaignName)
      ? config.selectedCampaigns.filter(c => c !== campaignName)
      : [...config.selectedCampaigns, campaignName];
    
    handleConfigChange('selectedCampaigns', newSelection);
  };

  const handleSelectAllCampaigns = () => {
    if (config.selectedCampaigns.length === filteredCampaigns.length) {
      handleConfigChange('selectedCampaigns', []);
    } else {
      const allNames = filteredCampaigns.map(c => c.name);
      handleConfigChange('selectedCampaigns', allNames);
    }
  };

  const getCampaignDisplayText = () => {
    if (campaigns.length === 0) return 'No campaigns available';
    if (config.selectedCampaigns.length === 0) return 'None selected';
    if (config.selectedCampaigns.length === campaigns.length) return 'All Campaigns';
    if (config.selectedCampaigns.length === 1) return config.selectedCampaigns[0];
    return `${config.selectedCampaigns.length} campaigns selected`;
  };
  
  const addCampaignRule = () => {
    if (newRuleValue) {
      setCampaignRules([...campaignRules, { operator: newRuleOperator, value: newRuleValue }]);
      setNewRuleValue('');
    }
  };

  const removeCampaignRule = (indexToRemove: number) => {
    setCampaignRules(campaignRules.filter((_, index) => index !== indexToRemove));
  };

  const addBlacklistRule = () => {
    if (newBlacklistValue) {
      if (!blacklistRules.some(rule => rule.value.toLowerCase() === newBlacklistValue.toLowerCase())) {
        setBlacklistRules([...blacklistRules, { value: newBlacklistValue }]);
      }
      setNewBlacklistValue('');
    }
  };

  const removeBlacklistRule = (indexToRemove: number) => {
    setBlacklistRules(blacklistRules.filter((_, index) => index !== indexToRemove));
  };

  const getDateRangeSummary = () => {
    const selectedOption = DATE_RANGE_OPTIONS.find(opt => opt.value === customDateRange);
    const days = selectedOption?.days || 90;
    
    const endDate = new Date();
    const startDate = new Date();
    startDate.setDate(startDate.getDate() - days);

    return `${startDate.toISOString().split('T')[0]} to ${endDate.toISOString().split('T')[0]}`;
  };

  const formatAnalysisDuration = (ms: number | null | undefined): string => {
    if (ms === null || ms === undefined || Number.isNaN(ms)) return '—';
    if (ms < 1000) return `${Math.round(ms)} ms`;
    const seconds = ms / 1000;
    if (seconds < 60) return `${seconds.toFixed(2)} s`;
    const minutes = Math.floor(seconds / 60);
    const remainder = seconds - minutes * 60;
    return `${minutes}m ${remainder.toFixed(1)}s`;
  };

  // Shared input class styles
  const inputClass = "appearance-none w-full px-md py-2 border border-border dark:border-border-dark rounded-md shadow-sm focus:outline-none focus:ring-2 focus:ring-brand-primary dark:focus:ring-brand-primary-dark focus:border-brand-primary dark:focus:border-brand-primary-dark bg-ui-background dark:bg-ui-background-dark text-text-primary dark:text-text-primary-dark font-inter text-body-sm";
  const labelClass = "block text-body-sm font-medium text-text-subtitle dark:text-text-primary-dark mb-1 font-inter";

  return (
    <>
      {/* Configuration Panel */}
      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 mb-md-2 border border-border dark:border-border-dark">
        <div className="flex items-center mb-md">
          <Settings className="h-5 w-5 text-brand-primary dark:text-brand-primary-dark mr-2" strokeWidth={1.3} />
          <h2 className="text-heading-sm font-semibold text-text-primary dark:text-text-primary-dark font-inter">
            N-gram Configuration
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-md-2">
          {/* N-gram Size */}
          <div>
            <label className={labelClass}>
              N-gram Size
            </label>
            <div className="relative">
                <select
                value={config.nGramSize}
                onChange={(e) => handleConfigChange('nGramSize', parseInt(e.target.value))}
                className={`${inputClass} pr-10`}
                >
                <option value={1}>1 (Unigram)</option>
                <option value={2}>2 (Bigram)</option>
                <option value={3}>3 (Trigram)</option>
                <option value={4}>4 (4-gram)</option>
                </select>
                <ChevronDown className="absolute right-2 top-1/2 transform -translate-y-1/2 w-4 h-4 text-icon-inactive pointer-events-none" />
            </div>
          </div>

          {/* Min COS */}
          <div>
            <label className={labelClass}>
              Min COS (%)
            </label>
            <input
              type="number"
              min={0}
              step={0.1}
              value={config.minCos * 100}
              onChange={(e) => handleConfigChange('minCos', parseFloat(e.target.value) / 100)}
              className={inputClass}
            />
          </div>

          {/* Min Clicks */}
          <div>
            <label className={labelClass}>
              Min Clicks
            </label>
            <input
              type="number"
              min={1}
              value={config.minClicks}
              onChange={(e) => handleConfigChange('minClicks', parseInt(e.target.value))}
              className={inputClass}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-md-2 mt-md-2">
          {/* Campaign Conditions*/}
          <div>
            <label className={labelClass}>
              Advanced Campaign Rules
            </label>
            <div className="flex space-x-2">
              <div className="w-2/5 relative">
                <select
                    id="campaign-rules-operator"
                    className={`${inputClass} pr-8`}
                    value={newRuleOperator}
                    onChange={(e) => setNewRuleOperator(e.target.value)}
                >
                    {Object.entries(campaignRuleOperators).map(([key, label]) => (
                    <option key={key} value={key}>{label}</option>
                    ))}
                </select>
                <ChevronDown className="absolute right-2 top-1/2 transform -translate-y-1/2 w-4 h-4 text-icon-inactive pointer-events-none" />
              </div>
              <input
                id="campaign-rules-value"
                placeholder="e.g., 'Local'"
                className="w-3/5 appearance-none px-md py-2 border border-border dark:border-border-dark rounded-md bg-ui-background dark:bg-ui-background-dark text-text-primary dark:text-text-primary-dark font-inter text-body-sm focus:outline-none focus:ring-2 focus:ring-brand-primary dark:focus:ring-brand-primary-dark"
                value={newRuleValue}
                onChange={(e) => setNewRuleValue(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), addCampaignRule())}
              />
              <button 
                onClick={addCampaignRule} 
                className="px-4 py-2 bg-container-grey dark:bg-ui-sidebar-dark text-text-primary dark:text-text-primary-dark border border-border dark:border-border-dark rounded-md hover:bg-container-grey-hover dark:hover:bg-ui-sidebar-hover-dark font-inter text-body-sm flex-shrink-0 transition-colors"
              >
                Add
              </button>
            </div>
            <div className="mt-2 flex flex-wrap">
              {campaignRules.map((rule, index) => (
                <Tag
                  key={index}
                  text={`${campaignRuleOperators[rule.operator as keyof typeof campaignRuleOperators] || rule.operator}: "${rule.value}"`}
                  onRemove={() => removeCampaignRule(index)}
                />
              ))}
            </div>
          </div>

        
          <div ref={campaignDropdownRef}>
            <label className={labelClass}>
              Campaign Filter
            </label>
            <div className="relative">
              <input
                type="text"
                value={campaignSearchTerm}
                onChange={(e) => setCampaignSearchTerm(e.target.value)}
                onFocus={() => setCampaignDropdownOpen(true)}
                placeholder={getCampaignDisplayText()}
                disabled={!baseState.websiteId || baseState.websiteId === 'ALL' || isLoadingCampaigns}
                className={`${inputClass} pr-8 disabled:opacity-50 disabled:cursor-not-allowed`}
              />
              <ChevronDown className="h-4 w-4 ml-2 flex-shrink-0 absolute right-3 top-1/2 -translate-y-1/2 text-icon-inactive pointer-events-none" />

              {campaignDropdownOpen && (
                <div className="absolute z-10 w-full mt-1 bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-md shadow-lg max-h-60 overflow-y-auto">
                  {/* Select All */}
                  <div
                    className="px-md py-2 hover:bg-container-grey dark:hover:bg-ui-sidebar-dark cursor-pointer border-b border-border dark:border-border-dark"
                    onClick={handleSelectAllCampaigns}
                  >
                    <div className="flex items-center">
                      {config.selectedCampaigns.length === filteredCampaigns.length && filteredCampaigns.length > 0 ? (
                        <CheckSquare className="h-4 w-4 text-brand-primary dark:text-brand-primary-dark mr-2" strokeWidth={1.5} />
                      ) : (
                        <Square className="h-4 w-4 text-icon-inactive mr-2" strokeWidth={1.5} />
                      )}
                      <span className="font-medium text-text-primary dark:text-text-primary-dark text-body-sm font-inter">
                        Select All ({filteredCampaigns.length})
                      </span>
                    </div>
                  </div>

                  {/* Campaign List */}
                  {filteredCampaigns.length > 0 ? (
                    filteredCampaigns.map((campaign) => (
                      <div
                        key={campaign.id}
                        className="px-md py-2 hover:bg-container-grey dark:hover:bg-ui-sidebar-dark cursor-pointer"
                        onClick={() => handleCampaignToggle(campaign.name)}
                      >
                        <div className="flex items-center">
                          {config.selectedCampaigns.includes(campaign.name) ? (
                            <CheckSquare className="h-4 w-4 text-brand-primary dark:text-brand-primary-dark mr-2 flex-shrink-0" strokeWidth={1.5} />
                          ) : (
                            <Square className="h-4 w-4 text-icon-inactive mr-2 flex-shrink-0" strokeWidth={1.5} />
                          )}
                          <span className="text-body-sm text-text-primary dark:text-text-primary-dark truncate font-inter">
                            {campaign.name}
                          </span>
                        </div>
                      </div>
                    ))
                  ) : (
                    <div className="px-md py-2 text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
                      {isLoadingCampaigns ? 'Loading...' : 'No campaigns match.'}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

        </div>

        <div className="mt-md-2">
          {/* Blacklist */}
          <div>
            <label className={labelClass}>
              Blacklist (words to exclude)
            </label>
            <div className="flex space-x-2">
              <input
                type="text"
                value={newBlacklistValue}
                onChange={(e) => setNewBlacklistValue(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), addBlacklistRule())}
                placeholder="e.g., nike"
                className={inputClass}
              />
              <button 
                onClick={addBlacklistRule} 
                className="px-4 py-2 bg-container-grey dark:bg-ui-sidebar-dark text-text-primary dark:text-text-primary-dark border border-border dark:border-border-dark rounded-md hover:bg-container-grey-hover dark:hover:bg-ui-sidebar-hover-dark font-inter text-body-sm flex-shrink-0 transition-colors"
              >
                Add
              </button>
            </div>
            <div className="mt-2 flex flex-wrap">
              {blacklistRules.map((rule, index) => (
                <Tag
                  key={index}
                  text={rule.value}
                  onRemove={() => removeBlacklistRule(index)}
                />
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Configuration Summary */}
      <div className="bg-container-info-muted dark:bg-container-info-muted-dark border border-blue-200 dark:border-blue-800 rounded-lg p-md mb-md-2">
        <h3 className="text-body-sm font-semibold text-brand-primary dark:text-brand-primary-dark mb-2 font-inter">
          Analysis Configuration Summary
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 text-body-sm font-inter">
          <div>
            <span className="text-text-subtitle dark:text-text-subtitle-dark">Date Range:</span>
            <span className="ml-2 font-medium text-text-primary dark:text-text-primary-dark">
              {getDateRangeSummary()}
            </span>
          </div>
          <div>
            <span className="text-text-subtitle dark:text-text-subtitle-dark">N-gram Size:</span>
            <span className="ml-2 font-medium text-text-primary dark:text-text-primary-dark">
              {config.nGramSize} 
              {config.nGramSize === 1 ? ' (Unigram)' : 
               config.nGramSize === 2 ? ' (Bigram)' :
               config.nGramSize === 3 ? ' (Trigram)' : ' (4-gram)'}
            </span>
          </div>
          <div>
            <span className="text-text-subtitle dark:text-text-subtitle-dark">Min COS:</span>
            <span className="ml-2 font-medium text-text-primary dark:text-text-primary-dark">
              {(config.minCos * 100).toFixed(2)}%
            </span>
          </div>
          <div>
            <span className="text-text-subtitle dark:text-text-subtitle-dark">Min Clicks:</span>
            <span className="ml-2 font-medium text-text-primary dark:text-text-primary-dark">
              {config.minClicks}
            </span>
          </div>
          <div>
            <span className="text-text-subtitle dark:text-text-subtitle-dark">Campaigns:</span>
            <span className="ml-2 font-medium text-text-primary dark:text-text-primary-dark">
              {config.selectedCampaigns.length === 0 || config.selectedCampaigns.length === campaigns.length
                ? 'All'
                : `${config.selectedCampaigns.length} selected`}
            </span>
          </div>
          <div>
            <span className="text-text-subtitle dark:text-text-subtitle-dark">Analysis Time:</span>
            <span className="ml-2 font-medium text-text-primary dark:text-text-primary-dark">
              {formatAnalysisDuration(analysisDurationMs)}
            </span>
          </div>
          {config.blacklist.length > 0 && (
            <div>
              <span className="text-text-subtitle dark:text-text-subtitle-dark">Blacklist:</span>
              <span className="ml-2 font-medium text-text-primary dark:text-text-primary-dark">
                {config.blacklist.length} word{config.blacklist.length > 1 ? 's' : ''}
              </span>
            </div>
          )}
        </div>
      </div>
    </>
  );
};

export default ConfigurationPanel;