// apps/client/src/modules/sem/sem-forecast/components/SemForecastTable.tsx
import React from 'react';

interface ForecastData {
  week: string;
  type: string;
  revenue: number;
  impressions: number;
  clicks: number;
  cost: number;
  revenue_fc?: number;
  impressions_fc?: number;
  clicks_fc?: number;
  cost_fc?: number;
}

interface SemForecastTableProps {
  data: ForecastData[];
}

const SemForecastTable: React.FC<SemForecastTableProps> = ({ data }) => {
  const formatNumber = (num: number | undefined) => {
    if (num === undefined || num === null) return '-';
    return num.toLocaleString(undefined, { maximumFractionDigits: 2 });
  };

  const formatCurrency = (num: number | undefined) => {
    if (num === undefined || num === null) return '-';
    return `$${num.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
  };

  const getRowBackgroundClass = (type: string) => {
    switch (type) {
      case 'Observed':
        return 'bg-container-info-muted dark:bg-container-info-muted-dark';
      case 'Plan':
        return 'bg-container-success-muted dark:bg-container-success-muted-dark';
      default:
        return 'bg-ui-background dark:bg-ui-background-dark';
    }
  };

  return (
    <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm overflow-hidden border border-border dark:border-border-dark">
      <div className="px-6 py-4 border-b border-border dark:border-border-dark">
        <h3 className="text-body-md font-medium text-text-primary dark:text-text-primary-dark font-inter">
          Forecast Data
        </h3>
      </div>
      <div className="overflow-x-auto">
        <table className="min-w-full divide-y divide-border dark:divide-border-dark">
          <thead className="bg-container-grey dark:bg-ui-sidebar-dark">
            <tr>
              {['Week', 'Type', 'Revenue', 'Cost', 'Impressions', 'Clicks'].map((header) => (
                <th key={header} className="px-6 py-3 text-left text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider font-inter">
                  {header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border dark:divide-border-dark">
            {data.map((row, index) => (
              <tr key={index} className={getRowBackgroundClass(row.type)}>
                <td className="px-6 py-4 whitespace-nowrap text-body-sm text-text-primary dark:text-text-primary-dark font-inter">
                  {new Date(row.week).toLocaleDateString()}
                </td>
                <td className="px-6 py-4 whitespace-nowrap">
                  <span className={`px-2 py-1 text-xs font-medium rounded-full font-inter ${
                    row.type === 'Observed' 
                      ? 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200'
                      : 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200'
                  }`}>
                    {row.type}
                  </span>
                </td>
                <td className="px-6 py-4 whitespace-nowrap text-body-sm text-text-primary dark:text-text-primary-dark font-inter">
                  {formatCurrency(row.revenue_fc || row.revenue)}
                </td>
                <td className="px-6 py-4 whitespace-nowrap text-body-sm text-text-primary dark:text-text-primary-dark font-inter">
                  {formatCurrency(row.cost_fc || row.cost)}
                </td>
                <td className="px-6 py-4 whitespace-nowrap text-body-sm text-text-primary dark:text-text-primary-dark font-inter">
                  {formatNumber(row.impressions_fc || row.impressions)}
                </td>
                <td className="px-6 py-4 whitespace-nowrap text-body-sm text-text-primary dark:text-text-primary-dark font-inter">
                  {formatNumber(row.clicks_fc || row.clicks)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default SemForecastTable;