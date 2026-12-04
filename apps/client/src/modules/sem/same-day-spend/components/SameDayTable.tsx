// apps/client/src/modules/sem/same-day-spend/components/SameDayTable.tsx
import React, { useState } from 'react';
import { ChevronDown, ChevronRight, Search } from 'lucide-react';
import { SameDayCampaignData } from '@argos/types';

interface SameDayTableProps {
  data: SameDayCampaignData[];
  metric: string;
  isToday: boolean;
  maxCompletedHour: number;
}

const SameDayTable: React.FC<SameDayTableProps> = ({ 
  data, 
  metric,
  isToday,
  maxCompletedHour
}) => {
  const [expandedRows, setExpandedRows] = useState<Set<string>>(new Set());
  const [searchTerm, setSearchTerm] = useState('');

  const mapTypeLabel = (typeValue: string) => {
    if (!typeValue) return '';
    switch (typeValue) {
      case 'PERFORMANCE_MAX': return 'PMax (non-PLA)';
      case 'SEARCH': return 'Text';
      case 'SHOPPING': return 'Shopping';
      case 'DISPLAY': return 'Display';
      case 'VIDEO': return 'Video';
      case 'TEXT/OTHER': return 'Text/Other';
      case 'SHOPPING_GOOGLE': return 'Shopping (Google)';
      case 'SHOPPING_MICROSOFT': return 'Shopping (Microsoft)';
      default: return typeValue;
    }
  };

  const formatMetricValue = (value: number, metric: string): string => {
    if (value === 0) return '0';
    
    switch (metric) {
      case 'cost':
      case 'conversionValue':
        return `${value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
      case 'cpc':
        return `$${value.toFixed(2)}`;
      case 'impressions':
      case 'clicks':
      case 'conversions':
        return value.toLocaleString(undefined, { maximumFractionDigits: 0 });
      default:
        return value.toLocaleString();
    }
  };
  
  const handleRowExpand = (rowId: string) => {
    const newExpanded = new Set(expandedRows);
    if (newExpanded.has(rowId)) {
      newExpanded.delete(rowId);
    } else {
      newExpanded.add(rowId);
    }
    setExpandedRows(newExpanded);
  };

  const filterData = (items: SameDayCampaignData[]): SameDayCampaignData[] => {
    if (!searchTerm) return items;
    
    const lowerSearchTerm = searchTerm.toLowerCase();

    return items.filter(item => {
      const matches = item.website.toLowerCase().includes(lowerSearchTerm) ||
                     item.channel.toLowerCase().includes(lowerSearchTerm) || 
                     item.type.toLowerCase().includes(lowerSearchTerm) ||
                     item.campaign.toLowerCase().includes(lowerSearchTerm);
      
      if (item.children && item.children.length > 0) {
        const filteredChildren = filterData(item.children);
        
        if (matches || filteredChildren.length > 0) {
          return {
            ...item,
            children: filteredChildren
          };
        }
        return false;
      }
      
      return matches;
    }).map(item => {
      if (item.children && item.children.length > 0) {
        return {
          ...item,
          children: filterData(item.children)
        };
      }
      return item;
    });
  };

  const renderRows = (rows: SameDayCampaignData[], level: number = 0): React.ReactNode[] => {
    const result: React.ReactNode[] = [];
    
    rows.forEach((row, index) => {
      const rowId = `${row.website}_${row.channel}_${row.type}_${row.campaign}_${level}`; 
      const isExpanded = expandedRows.has(rowId);
      const hasChildren = row.children && row.children.length > 0;

      result.push(
        <tr key={rowId} className={`hover:bg-container-grey dark:hover:bg-container-grey-dark border-b border-border dark:border-border-dark ${
          level > 0 ? 'bg-container-grey/50 dark:bg-container-grey-dark/30' : ''
        }`}>
          <td className="px-md-2 py-md text-body-sm text-text-primary dark:text-text-primary-dark font-inter whitespace-nowrap"
              style={{ paddingLeft: level === 0 ? '24px' : '24px' }}>
            <div className="flex items-center">
              {level === 0 && hasChildren && (
                <button
                  onClick={() => handleRowExpand(rowId)}
                  className="mr-xs p-1 rounded-md text-text-caption dark:text-text-caption-dark hover:bg-container-grey dark:hover:bg-container-grey-dark focus:outline-none"
                >
                  {isExpanded ? <ChevronDown size={16} strokeWidth={1.3} /> : <ChevronRight size={16} strokeWidth={1.3} />}
                </button>
              )}
              {level === 0 && `${row.website} ${hasChildren ? `(${row.children?.length || 0})` : ''}`}
            </div>
          </td>
          
          <td className="px-md-2 py-md text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter whitespace-nowrap"
              style={{ paddingLeft: level === 1 ? '24px' : '12px' }}>
            <div className="flex items-center">
              {level === 1 && hasChildren && (
                <button
                  onClick={() => handleRowExpand(rowId)}
                  className="mr-xs p-1 rounded-md text-text-caption dark:text-text-caption-dark hover:bg-container-grey dark:hover:bg-container-grey-dark focus:outline-none"
                >
                  {isExpanded ? <ChevronDown size={16} strokeWidth={1.3} /> : <ChevronRight size={16} strokeWidth={1.3} />}
                </button>
              )}
              {level === 1 && `${row.channel} ${hasChildren ? `(${row.children?.length || 0})` : ''}`}
            </div>
          </td>

          <td className="px-md-2 py-md text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter whitespace-nowrap"
              style={{ paddingLeft: level === 2 ? '24px' : '12px' }}>
            <div className="flex items-center">
              {level === 2 && hasChildren && (
                <button
                  onClick={() => handleRowExpand(rowId)}
                  className="mr-xs p-1 rounded-md text-text-caption dark:text-text-caption-dark hover:bg-container-grey dark:hover:bg-container-grey-dark focus:outline-none"
                >
                  {isExpanded ? <ChevronDown size={16} strokeWidth={1.3} /> : <ChevronRight size={16} strokeWidth={1.3} />}
                </button>
              )}
              {level === 2 && `${mapTypeLabel(row.type)} ${hasChildren ? `(${row.children?.length || 0})` : ''}`}
            </div>
          </td>

          <td className="px-md-2 py-md text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter max-w-xs truncate whitespace-nowrap"
              style={{ paddingLeft: level === 3 ? '24px' : '12px' }}>
            {level === 3 ? row.campaign : ''}
          </td>

          <td className="px-md-2 py-md text-body-sm text-right text-text-primary dark:text-text-primary-dark font-inter whitespace-nowrap">
            {formatMetricValue(row.current, metric)}
          </td>
          <td className="px-md-2 py-md text-body-sm text-right text-text-subtitle dark:text-text-subtitle-dark font-inter whitespace-nowrap">
            {formatMetricValue(row.previous, metric)}
          </td>
          <td className={`px-md-2 py-md text-body-sm text-right font-inter whitespace-nowrap ${
            row.difference < 0 ? 'text-brand-error dark:text-brand-error-dark' : 'text-brand-success dark:text-brand-success-dark'
          }`}>
            {row.difference < 0 ? '-' : '+'}
            {formatMetricValue(Math.abs(row.difference), metric)}
          </td>
          <td className={`px-md-2 py-md text-body-sm text-right font-inter whitespace-nowrap ${
            row.change < 0 ? 'text-brand-error dark:text-brand-error-dark' : 'text-brand-success dark:text-brand-success-dark'
          }`}>
            {row.change < 0 ? '' : '+'}
            {(row.change * 100).toFixed(1)}%
          </td>
        </tr>
      );

      if (isExpanded && hasChildren && row.children) {
        result.push(...renderRows(row.children, level + 1));
      }
    });

    return result;
  };

  const filteredData = filterData(data);

  const completedHourDisplay = isToday
    ? `${String(maxCompletedHour).padStart(2, '0')}:59`
    : '23:59';
    
  const labelText = isToday
    ? `Campaign data (hourly comparison up to ${completedHourDisplay})`
    : `Campaign data (Full Day Comparison)`;

  return (
    <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm border border-border dark:border-border-dark">
      <div className="p-md-2 border-b border-border dark:border-border-dark">
        <h3 className="text-heading-md font-medium text-text-primary dark:text-text-primary-dark font-inter">
          {labelText}
        </h3>
        {isToday && (
          <p className="text-body-sm text-text-caption dark:text-text-caption-dark mt-1 font-inter">
            Comparing completed hours only.
          </p>
        )}
        <div className="mt-xs flex justify-end">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 w-4 h-4 text-text-inactive dark:text-text-inactive-dark" strokeWidth={1.3} />
            <input
              type="text"
              placeholder="Search..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="pl-10 pr-md py-2 bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-lg 
                         focus:outline-none focus:ring-2 focus:ring-brand-primary dark:focus:ring-brand-primary-dark 
                         text-text-primary dark:text-text-primary-dark text-body-sm font-inter"
            />
          </div>
        </div>
      </div>
      
      <div className="overflow-x-auto">
        <table className="w-full">
          <thead className="bg-container-grey dark:bg-container-grey-dark">
            <tr>
              <th className="px-md-2 py-sm text-left text-body-xs font-medium text-text-caption dark:text-text-caption-dark uppercase tracking-wider font-inter">
                Website
              </th>
              <th className="px-md-2 py-sm text-left text-body-xs font-medium text-text-caption dark:text-text-caption-dark uppercase tracking-wider font-inter">
                Channel
              </th>
              <th className="px-md-2 py-sm text-left text-body-xs font-medium text-text-caption dark:text-text-caption-dark uppercase tracking-wider font-inter">
                Type
              </th>
              <th className="px-md-2 py-sm text-left text-body-xs font-medium text-text-caption dark:text-text-caption-dark uppercase tracking-wider font-inter">
                Campaign
              </th>
              <th className="px-md-2 py-sm text-right text-body-xs font-medium text-text-caption dark:text-text-caption-dark uppercase tracking-wider font-inter">
                Current
              </th>
              <th className="px-md-2 py-sm text-right text-body-xs font-medium text-text-caption dark:text-text-caption-dark uppercase tracking-wider font-inter">
                Previous
              </th>
              <th className="px-md-2 py-sm text-right text-body-xs font-medium text-text-caption dark:text-text-caption-dark uppercase tracking-wider font-inter">
                Difference
              </th>
              <th className="px-md-2 py-sm text-right text-body-xs font-medium text-text-caption dark:text-text-caption-dark uppercase tracking-wider font-inter">
                Change
              </th>
            </tr>
          </thead>
          <tbody className="bg-ui-background dark:bg-ui-background-dark divide-y divide-border dark:divide-border-dark">
            {renderRows(filteredData)}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default SameDayTable;