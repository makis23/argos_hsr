// apps/client/src/modules/sem/reality-check/components/RealityCheckTable.tsx
import React, { useState, useMemo, useRef, useEffect } from 'react';
import { OverspendTier } from '@argos/types';
import { Search, Download, TrendingUp, TrendingDown, Eye, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';

interface ExtendedOverspendData extends OverspendTier {
  client: string;
  spend: number;
  atRisk: number | null;
  hopeRatio: number | null;
  projCos: number | null;
  adjOverspend: number;
  osTier: string | null;
}

interface RealityCheckTableProps {
  data: ExtendedOverspendData[];
  isLoading: boolean;
  onViewDetails: (tier: ExtendedOverspendData) => void;
}

interface FilterState {
  search: string;
  clients: string[];
  websites: string[];
  channels: string[];
  labels: string[];
  showOnlyOverspend: boolean;
}

const ChannelLogo: React.FC<{ channel: string }> = ({ channel }) => {
    if (channel === 'Google Ads') {
      return (
        <svg className="w-5 h-5 mr-2" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
          <g>
            <path d="M22.92 12.24a11.4 11.4 0 0 0-.22-2.19H12.05v4h6.13a5.55 5.55 0 0 1-2.27 3.6v2.82h3.64c2.13-2 3.37-4.95 3.37-8.23z" fill="#4285F4"/>
            <path d="M12.05 23c3.04 0 5.6-1 7.47-2.73l-3.64-2.82a7.65 7.65 0 0 1-3.83 1.08 7.48 7.48 0 0 1-7.02-5.17H1.2v2.91A12.66 12.66 0 0 0 12.05 23z" fill="#34A853"/>
            <path d="M5.03 13.37a7.3 7.3 0 0 1 0-4.75V5.7H1.2a12.66 12.66 0 0 0 0 11.37l3.83-3.7z" fill="#FBBC04"/>
            <path d="M12.05 4.65c1.71 0 3.25.59 4.47 1.76l3.21-3.21A11.98 11.98 0 0 0 12.05 0 12.66 12.66 0 0 0 1.2 5.7l3.83 3.7a7.48 7.48 0 0 1 7.02-4.75z" fill="#EA4335"/>
          </g>
        </svg>
      );
    }
    if (channel === 'Microsoft Ads') {
      return (
        <svg className="w-5 h-5 mr-2" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
          <path d="M11.4 11.4H0V0h11.4v11.4z" fill="#F25022"/>
          <path d="M24 11.4H12.6V0H24v11.4z" fill="#7FBA00"/>
          <path d="M11.4 24H0V12.6h11.4V24z" fill="#00A4EF"/>
          <path d="M24 24H12.6V12.6H24V24z" fill="#FFB900"/>
        </svg>
      );
    }
    return null;
  };

const MultiSelectDropdown: React.FC<{
    options: string[];
    selected: string[];
    onChange: (selected: string[]) => void;
    placeholder: string;
  }> = ({ options, selected, onChange, placeholder }) => {
    const [isOpen, setIsOpen] = useState(false);
    const ref = useRef<HTMLDivElement>(null);
  
    useEffect(() => {
      const handleClickOutside = (event: MouseEvent) => {
        if (ref.current && !ref.current.contains(event.target as Node)) {
          setIsOpen(false);
        }
      };
      document.addEventListener('mousedown', handleClickOutside);
      return () => document.removeEventListener('mousedown', handleClickOutside);
    }, [ref]);
  
    const handleSelect = (option: string) => {
      const newSelected = selected.includes(option)
        ? selected.filter(item => item !== option)
        : [...selected, option];
      onChange(newSelected);
    };

    const handleSelectAll = (e: React.ChangeEvent<HTMLInputElement>) => {
        onChange(e.target.checked ? options : []);
    };
  
    return (
      <div className="relative" ref={ref}>
        <button
          onClick={() => setIsOpen(!isOpen)}
          className="w-full px-3 py-2 border border-border dark:border-border-dark rounded-lg 
            focus:outline-none focus:ring-2 focus:ring-brand-primary dark:focus:ring-brand-primary-dark
            bg-ui-background dark:bg-ui-sidebar-dark text-text-primary dark:text-text-primary-dark flex justify-between items-center font-inter text-body-sm"
        >
          <span className="truncate">
            {selected.length === 0 ? placeholder : `${selected.length} of ${options.length} selected`}
          </span>
          <ChevronDown className={`w-4 h-4 transition-transform ${isOpen ? 'rotate-180' : ''}`} strokeWidth={1.3} />
        </button>
        {isOpen && (
          <div className="absolute z-10 w-full mt-1 bg-ui-background dark:bg-ui-sidebar-dark border border-border dark:border-border-dark rounded-lg shadow-lg max-h-60 overflow-y-auto">
            <div className="px-3 py-2 border-b border-border dark:border-border-dark">
                <label className="flex items-center cursor-pointer">
                    <input
                        type="checkbox"
                        checked={options.length > 0 && selected.length === options.length}
                        onChange={handleSelectAll}
                        disabled={options.length === 0}
                        className="mr-2 rounded border-border dark:border-border-dark text-brand-primary dark:text-brand-primary-dark focus:ring-brand-primary dark:focus:ring-brand-primary-dark"
                    />
                    <span className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">Select All</span>
                </label>
            </div>
            {options.map(option => (
              <label key={option} className="flex items-center px-3 py-2 hover:bg-container-grey dark:hover:bg-container-grey-dark cursor-pointer">
                <input
                  type="checkbox"
                  checked={selected.includes(option)}
                  onChange={() => handleSelect(option)}
                  className="mr-2 rounded border-border dark:border-border-dark text-brand-primary dark:text-brand-primary-dark focus:ring-brand-primary dark:focus:ring-brand-primary-dark"
                />
                <span className="text-body-sm text-text-primary dark:text-text-primary-dark font-inter">{option}</span>
              </label>
            ))}
          </div>
        )}
      </div>
    );
};

const RealityCheckTable: React.FC<RealityCheckTableProps> = ({ data, isLoading, onViewDetails }) => {
  const [filters, setFilters] = useState<FilterState>({
    search: '',
    clients: [],
    websites: [],
    channels: [],
    labels: [],
    showOnlyOverspend: false
  });
  const [sortConfig, setSortConfig] = useState<{
    key: keyof ExtendedOverspendData;
    direction: 'asc' | 'desc';
  }>({ key: 'adjOverspend', direction: 'desc' });
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(20);

  const filterOptions = useMemo(() => {
    const clients = [...new Set(data.map(item => item.client))].sort();
    const websites = [...new Set(data.map(item => item.website))].sort();
    const channels = [...new Set(data.map(item => item.channel))].sort();
    const labels = [...new Set(data.map(item => item.tier))].sort();
    return { clients, websites, channels, labels };
  }, [data]);

  const filteredAndSortedData = useMemo(() => {
    let filtered = data.filter(item => {
      const matchesSearch = filters.search === '' || 
        item.client.toLowerCase().includes(filters.search.toLowerCase()) ||
        item.website.toLowerCase().includes(filters.search.toLowerCase()) ||
        item.tier.toLowerCase().includes(filters.search.toLowerCase());
      
      const matchesClient = filters.clients.length === 0 || filters.clients.includes(item.client);
      const matchesWebsite = filters.websites.length === 0 || filters.websites.includes(item.website);
      const matchesChannel = filters.channels.length === 0 || filters.channels.includes(item.channel);
      const matchesLabel = filters.labels.length === 0 || filters.labels.includes(item.tier);
      const matchesOverspendFilter = !filters.showOnlyOverspend || item.adjOverspend > 0;

      return matchesSearch && matchesClient && matchesWebsite && matchesChannel && matchesLabel && matchesOverspendFilter;
    });

    filtered.sort((a, b) => {
      const aValue = a[sortConfig.key];
      const bValue = b[sortConfig.key];
      
      if (typeof aValue === 'number' && typeof bValue === 'number') {
        return sortConfig.direction === 'asc' ? aValue - bValue : bValue - aValue;
      }
      
      const aStr = String(aValue);
      const bStr = String(bValue);
      return sortConfig.direction === 'asc' ? aStr.localeCompare(bStr) : bStr.localeCompare(aStr);
    });

    return filtered;
  }, [data, filters, sortConfig]);

  const paginatedData = useMemo(() => {
    const startIndex = (currentPage - 1) * itemsPerPage;
    return filteredAndSortedData.slice(startIndex, startIndex + itemsPerPage);
  }, [filteredAndSortedData, currentPage, itemsPerPage]);

  const totalPages = Math.ceil(filteredAndSortedData.length / itemsPerPage);

  const handleSort = (key: keyof ExtendedOverspendData) => {
    setSortConfig(current => ({
      key,
      direction: current.key === key && current.direction === 'asc' ? 'desc' : 'asc'
    }));
    setCurrentPage(1);
  };

  const handleExport = () => {
    const headers = [
      'Client', 'Website', 'Channel', 'Tier', 'Spend', 'Conv. Value', 
      'COS', 'Target', 'At Risk', 'Hope Ratio', 'Proj COS', 
      'Adj Overspend', 'OS Tier'
    ];
    const csvContent = [
      headers.join(','),
      ...filteredAndSortedData.map(row => [
        row.client,
        row.website,
        row.channel,
        row.tier,
        row.spend.toFixed(2),
        row.revenue.toFixed(2),
        (row.cos * 100).toFixed(2) + '%',
        (row.target * 100).toFixed(2) + '%',
        row.atRisk?.toFixed(2) || '',
        row.hopeRatio?.toFixed(2) || '',
        row.projCos ? (row.projCos * 100).toFixed(2) + '%' : '',
        row.adjOverspend.toFixed(2),
        row.osTier || ''
      ].join(','))
    ].join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `reality-check-portfolio-${new Date().toISOString().split('T')[0]}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const formatCurrency = (value: number) => {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: 0,
      maximumFractionDigits: 0
    }).format(value);
  };

  const formatPercent = (value: number) => {
    return new Intl.NumberFormat('en-US', {
      style: 'percent',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    }).format(value);
  };

  const getSortIcon = (key: keyof ExtendedOverspendData) => {
    if (sortConfig.key !== key) return null;
    return sortConfig.direction === 'asc' ? <TrendingUp className="w-4 h-4" strokeWidth={1.3} /> : <TrendingDown className="w-4 h-4" strokeWidth={1.3} />;
  };

  if (isLoading) {
    return (
      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
        <div className="animate-pulse space-y-md">
          <div className="h-4 bg-container-grey dark:bg-container-grey-dark rounded w-1/4"></div>
          <div className="space-y-3">
            {[...Array(5)].map((_, i) => (
              <div key={i} className="h-4 bg-container-grey dark:bg-container-grey-dark rounded"></div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  const totalOverspend = filteredAndSortedData.reduce((sum, item) => sum + Math.max(0, item.adjOverspend), 0);
  const totalUnderspend = Math.abs(filteredAndSortedData.reduce((sum, item) => sum + Math.min(0, item.adjOverspend), 0));

  return (
    <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm flex flex-col border border-border dark:border-border-dark" style={{ height: '800px' }}>
      <div className="p-md-2 border-b border-border dark:border-border-dark">
        <div className="flex justify-between items-center mb-md">
          <h3 className="text-heading-md font-medium text-text-primary dark:text-text-primary-dark font-inter">
            Portfolio Reality Check ({filteredAndSortedData.length} labels)
          </h3>
          <button
            onClick={handleExport}
            className="flex items-center px-md py-2 bg-button-primary dark:bg-button-primary-dark text-white rounded-lg hover:bg-opacity-90 transition-colors font-inter text-body-sm"
          >
            <Download className="w-4 h-4 mr-2" strokeWidth={1.3} />
            Export CSV
          </button>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-6 gap-md">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-icon-default dark:text-icon-default-dark w-4 h-4" strokeWidth={1.3} />
            <input
              type="text"
              placeholder="Search..."
              value={filters.search}
              onChange={(e) => {
                setFilters(prev => ({ ...prev, search: e.target.value }));
                setCurrentPage(1);
              }}
              className="w-full pl-10 pr-4 py-2 border border-border dark:border-border-dark rounded-lg 
                focus:outline-none focus:ring-2 focus:ring-brand-primary dark:focus:ring-brand-primary-dark
                bg-ui-background dark:bg-ui-sidebar-dark text-text-primary dark:text-text-primary-dark font-inter text-body-sm"
            />
          </div>
          <MultiSelectDropdown
            options={filterOptions.clients}
            selected={filters.clients}
            onChange={(selected) => {
              setFilters(prev => ({ ...prev, clients: selected }));
              setCurrentPage(1);
            }}
            placeholder="All Clients"
          />
          <MultiSelectDropdown
            options={filterOptions.websites}
            selected={filters.websites}
            onChange={(selected) => {
              setFilters(prev => ({ ...prev, websites: selected }));
              setCurrentPage(1);
            }}
            placeholder="All Websites"
          />
          <MultiSelectDropdown
            options={filterOptions.channels}
            selected={filters.channels}
            onChange={(selected) => {
              setFilters(prev => ({ ...prev, channels: selected }));
              setCurrentPage(1);
            }}
            placeholder="All Channels"
          />
        <MultiSelectDropdown
            options={filterOptions.labels}
            selected={filters.labels}
            onChange={(selected) => {
              setFilters(prev => ({ ...prev, labels: selected }));
              setCurrentPage(1);
            }}
            placeholder="All Labels"
          />
          <div className="flex items-center">
            <label className="flex items-center cursor-pointer">
              <input
                type="checkbox"
                checked={filters.showOnlyOverspend}
                onChange={(e) => {
                  setFilters(prev => ({ ...prev, showOnlyOverspend: e.target.checked }));
                  setCurrentPage(1);
                }}
                className="mr-2 rounded border-border dark:border-border-dark text-brand-primary dark:text-brand-primary-dark focus:ring-brand-primary dark:focus:ring-brand-primary-dark"
              />
              <span className="text-body-sm text-text-primary dark:text-text-primary-dark font-inter">Overspend Only</span>
            </label>
          </div>
        </div>
      </div>

      <div className="flex-grow overflow-auto">
        <table className="w-full">
          <thead className="bg-container-grey dark:bg-container-grey-dark sticky top-0">
            <tr>
              <th 
                className="px-md-2 py-3 text-left text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider cursor-pointer hover:bg-container-grey dark:hover:bg-ui-sidebar-dark font-inter"
                onClick={() => handleSort('client')}
              >
                <div className="flex items-center space-x-1">
                  <span>Client</span>
                  {getSortIcon('client')}
                </div>
              </th>
              <th 
                className="px-md-2 py-3 text-left text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider cursor-pointer hover:bg-container-grey dark:hover:bg-ui-sidebar-dark font-inter"
                onClick={() => handleSort('website')}
              >
                <div className="flex items-center space-x-1">
                  <span>Website</span>
                  {getSortIcon('website')}
                </div>
              </th>
              <th 
                className="px-md-2 py-3 text-left text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider cursor-pointer hover:bg-container-grey dark:hover:bg-ui-sidebar-dark font-inter"
                onClick={() => handleSort('channel')}
              >
                <div className="flex items-center space-x-1">
                  <span>Channel</span>
                  {getSortIcon('channel')}
                </div>
              </th>
              <th 
                className="px-md-2 py-3 text-left text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider cursor-pointer hover:bg-container-grey dark:hover:bg-ui-sidebar-dark font-inter"
                onClick={() => handleSort('tier')}
              >
                <div className="flex items-center space-x-1">
                  <span>Label</span>
                  {getSortIcon('tier')}
                </div>
              </th>

              <th 
                className="px-md-2 py-3 text-right text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider cursor-pointer hover:bg-container-grey dark:hover:bg-ui-sidebar-dark font-inter"
                onClick={() => handleSort('spend')}
              >
                <div className="flex items-center justify-end space-x-1">
                  <span>Spend</span>
                  {getSortIcon('spend')}
                </div>
              </th>
              <th 
                className="px-md-2 py-3 text-right text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider cursor-pointer hover:bg-container-grey dark:hover:bg-ui-sidebar-dark font-inter"
                onClick={() => handleSort('revenue')}
              >
                <div className="flex items-center justify-end space-x-1">
                  <span>Conv. Value</span>
                  {getSortIcon('revenue')}
                </div>
              </th>
              <th 
                className="px-md-2 py-3 text-right text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider cursor-pointer hover:bg-container-grey dark:hover:bg-ui-sidebar-dark font-inter"
                onClick={() => handleSort('cos')}
              >
                <div className="flex items-center justify-end space-x-1">
                  <span>COS</span>
                  {getSortIcon('cos')}
                </div>
              </th>
              <th 
                className="px-md-2 py-3 text-right text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider cursor-pointer hover:bg-container-grey dark:hover:bg-ui-sidebar-dark font-inter"
                onClick={() => handleSort('target')}
              >
                <div className="flex items-center justify-end space-x-1">
                  <span>Target</span>
                  {getSortIcon('target')}
                </div>
              </th>
              <th 
                className="px-md-2 py-3 text-right text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider cursor-pointer hover:bg-container-grey dark:hover:bg-ui-sidebar-dark font-inter"
                onClick={() => handleSort('atRisk')}
              >
                <div className="flex items-center justify-end space-x-1">
                  <span>At Risk</span>
                  {getSortIcon('atRisk')}
                </div>
              </th>
              <th 
                className="px-md-2 py-3 text-right text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider cursor-pointer hover:bg-container-grey dark:hover:bg-ui-sidebar-dark font-inter"
                onClick={() => handleSort('hopeRatio')}
              >
                <div className="flex items-center justify-end space-x-1">
                  <span>Hope Ratio</span>
                  {getSortIcon('hopeRatio')}
                </div>
              </th>
              <th 
                className="px-md-2 py-3 text-right text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider cursor-pointer hover:bg-container-grey dark:hover:bg-ui-sidebar-dark font-inter"
                onClick={() => handleSort('projCos')}
              >
                <div className="flex items-center justify-end space-x-1">
                  <span>Proj COS</span>
                  {getSortIcon('projCos')}
                </div>
              </th>
              <th 
                className="px-md-2 py-3 text-right text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider cursor-pointer hover:bg-container-grey dark:hover:bg-ui-sidebar-dark font-inter"
                onClick={() => handleSort('adjOverspend')}
              >
                <div className="flex items-center justify-end space-x-1">
                  <span>Adj Overspend</span>
                  {getSortIcon('adjOverspend')}
                </div>
              </th>
              <th 
                className="px-md-2 py-3 text-right text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider cursor-pointer hover:bg-container-grey dark:hover:bg-ui-sidebar-dark font-inter"
                onClick={() => handleSort('osTier')}
              >
                <div className="flex items-center justify-end space-x-1">
                  <span>OS Tier</span>
                  {getSortIcon('osTier')}
                </div>
              </th>
            </tr>
          </thead>
          <tbody className="bg-ui-background dark:bg-ui-background-dark divide-y divide-border dark:divide-border-dark">
            {paginatedData.length === 0 ? (
              <tr>
                <td colSpan={13} className="px-md-2 py-12 text-center text-text-subtitle dark:text-text-subtitle-dark font-inter text-body-sm">
                  No data matches your current filters
                </td>
              </tr>
            ) : (
              paginatedData.map((item, index) => (
                <tr 
                  key={`${item.client}-${item.website}-${item.channel}-${item.tier}`}
                  className="hover:bg-container-grey dark:hover:bg-container-grey-dark transition-colors"
                >
                  <td className="px-md-2 py-4 whitespace-nowrap text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
                    {item.client}
                  </td>
                  <td className="px-md-2 py-4 whitespace-nowrap text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
                    {item.website}
                  </td>
                  <td className="px-md-2 py-4 whitespace-nowrap text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
                    <div className="flex items-center">
                      <ChannelLogo channel={item.channel} />
                      {item.channel}
                    </div>
                  </td>
                  <td className="px-md-2 py-4 whitespace-nowrap text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
                    {item.tier}
                  </td>
                  <td className="px-md-2 py-4 whitespace-nowrap text-body-sm text-text-subtitle dark:text-text-subtitle-dark text-right font-inter">
                    {formatCurrency(item.spend)}
                  </td>
                  <td className="px-md-2 py-4 whitespace-nowrap text-body-sm text-text-subtitle dark:text-text-subtitle-dark text-right font-inter">
                    {formatCurrency(item.revenue)}
                  </td>
                  <td className="px-md-2 py-4 whitespace-nowrap text-body-sm text-text-subtitle dark:text-text-subtitle-dark text-right font-inter">
                    {formatPercent(item.cos)}
                  </td>
                  <td className="px-md-2 py-4 whitespace-nowrap text-body-sm text-text-subtitle dark:text-text-subtitle-dark text-right font-inter">
                    {formatPercent(item.target)}
                  </td>
                  <td className="px-md-2 py-4 whitespace-nowrap text-body-sm text-text-subtitle dark:text-text-subtitle-dark text-right font-inter">
                    {item.atRisk !== null ? formatCurrency(item.atRisk) : '-'}
                  </td>
                  <td className="px-md-2 py-4 whitespace-nowrap text-body-sm text-text-subtitle dark:text-text-subtitle-dark text-right font-inter">
                    {item.hopeRatio !== null ? item.hopeRatio.toFixed(2) : '-'}
                  </td>
                  <td className="px-md-2 py-4 whitespace-nowrap text-body-sm text-text-subtitle dark:text-text-subtitle-dark text-right font-inter">
                    {item.projCos !== null ? formatPercent(item.projCos) : '-'}
                  </td>
                  <td className="px-md-2 py-4 whitespace-nowrap text-body-sm font-medium text-right font-inter">
                    <div className="flex items-center justify-end">
                      <span className={item.adjOverspend > 0 ? 'text-brand-error dark:text-brand-error-dark' : 'text-brand-success dark:text-brand-success-dark'}>
                        {formatCurrency(item.adjOverspend)}
                      </span>
                      <button
                        onClick={() => onViewDetails(item)}
                        className="ml-2 p-1 text-icon-default dark:text-icon-default-dark hover:text-brand-primary dark:hover:text-brand-primary-dark transition-colors"
                        title="View details"
                      >
                        <Eye className="w-4 h-4" strokeWidth={1.3} />
                      </button>
                    </div>
                  </td>
                  <td className="px-md-2 py-4 whitespace-nowrap text-body-sm text-text-subtitle dark:text-text-subtitle-dark text-right font-inter">
                    {item.osTier || '-'}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="flex-shrink-0 border-t border-border dark:border-border-dark p-md flex justify-between items-center bg-ui-background dark:bg-ui-background-dark">
        <button
          onClick={() => setCurrentPage(prev => Math.max(1, prev - 1))}
          disabled={currentPage === 1}
          className="px-3 py-1 bg-button-primary dark:bg-button-primary-dark text-white rounded-lg disabled:opacity-50 disabled:cursor-not-allowed flex items-center transition-colors font-inter text-body-sm"
        >
          <ChevronLeft className="w-4 h-4 mr-1" strokeWidth={1.3} /> Previous
        </button>

        <div className="flex items-center space-x-md">
          <div className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
            <span>Showing {((currentPage - 1) * itemsPerPage) + 1}-{Math.min(currentPage * itemsPerPage, filteredAndSortedData.length)} of {filteredAndSortedData.length} tiers</span>
          </div>
          
          <div className="relative">
            <select
              value={itemsPerPage}
              onChange={(e) => {
                setItemsPerPage(Number(e.target.value));
                setCurrentPage(1);
              }}
              className="appearance-none bg-container-grey dark:bg-container-grey-dark border border-border dark:border-border-dark rounded px-3 py-1 pr-8 focus:outline-none focus:ring-2 focus:ring-brand-primary dark:focus:ring-brand-primary-dark text-text-subtitle dark:text-text-subtitle-dark cursor-pointer text-body-sm font-inter"
            >
              {[10, 20, 50, 100].map((size) => (
                <option key={size} value={size}>{size} per page</option>
              ))}
            </select>
            <ChevronDown className="absolute right-2 top-1/2 -translate-y-1/2 w-4 h-4 pointer-events-none text-icon-default dark:text-icon-default-dark" strokeWidth={1.3} />
          </div>
          
          <div className="space-x-md-2">
            <span className="text-text-subtitle dark:text-text-subtitle-dark font-inter text-body-sm">
              Total Overspend: <span className="font-medium text-brand-error dark:text-brand-error-dark">
                {formatCurrency(totalOverspend)}
              </span>
            </span>
            <span className="text-text-subtitle dark:text-text-subtitle-dark font-inter text-body-sm">
              Total Underspend: <span className="font-medium text-brand-success dark:text-brand-success-dark">
                {formatCurrency(totalUnderspend)}
              </span>
            </span>
          </div>
        </div>

        <button
          onClick={() => setCurrentPage(prev => Math.min(totalPages, prev + 1))}
          disabled={currentPage === totalPages}
          className="px-3 py-1 bg-button-primary dark:bg-button-primary-dark text-white rounded-lg disabled:opacity-50 disabled:cursor-not-allowed flex items-center transition-colors font-inter text-body-sm"
        >
          Next <ChevronRight className="w-4 h-4 ml-1" strokeWidth={1.3} />
        </button>
      </div>
    </div>
  );
};

export default RealityCheckTable;