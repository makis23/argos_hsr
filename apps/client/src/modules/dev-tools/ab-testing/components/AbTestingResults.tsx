// apps/client/src/modules/dev-tools/ab-testing/components/AbTestingResults.tsx
import React, { useState } from 'react';
import { useTheme } from '@/contexts/ThemeContext';
import { Download, ArrowLeft, FileText, BarChart3, FolderOpen, Database } from 'lucide-react';
import CsvDataTable from './CsvDataTable';


interface AbTestResults {
  report: any;
  plots: Record<string, string>;
  csvFiles: Record<string, string>;
  clientName: string;
}

interface AbTestingResultsProps {
  results: AbTestResults;
  onBack: () => void;
}

type Tab = 'report' | 'plots' | 'product-lists' | 'split-csv';

const AbTestingResults: React.FC<AbTestingResultsProps> = ({ results, onBack }) => {
  const { theme } = useTheme();
  const [activeTab, setActiveTab] = useState<Tab>('report');

  const containerClass = `
    ${theme === 'dark' ? 'bg-gray-900 text-gray-100' : 'bg-gray-50 text-gray-900'}
  `;

  const cardClass = `
    rounded-lg border p-6
    ${theme === 'dark' ? 'bg-gray-800 border-gray-700' : 'bg-white border-gray-200'}
  `;

  const tabClass = (isActive: boolean) => `
    px-6 py-3 font-medium rounded-t-lg transition-all cursor-pointer flex items-center gap-2
    ${isActive
      ? theme === 'dark'
        ? 'bg-gray-800 text-blue-400 border-b-2 border-blue-400'
        : 'bg-white text-blue-600 border-b-2 border-blue-600'
      : theme === 'dark'
        ? 'bg-gray-900 text-gray-400 hover:text-gray-300'
        : 'bg-gray-100 text-gray-600 hover:text-gray-900'
    }
  `;

  const buttonClass = `
    flex items-center gap-2 px-4 py-2 rounded-lg font-medium transition-all
    ${theme === 'dark'
      ? 'bg-gray-700 hover:bg-gray-600 text-gray-100'
      : 'bg-gray-200 hover:bg-gray-300 text-gray-900'
    }
  `;

  const downloadCSV = (content: string, filename: string) => {
    const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    link.setAttribute('href', url);
    link.setAttribute('download', filename);
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };




 
const formatValue = (value: any, format: string) => {
  if (value === null || value === undefined) return 'N/A';
  
  switch (format) {
    case 'currency':
      return `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    case 'percent':
      // Handle very small percentages with scientific notation
      const percentValue = value * 100;
      if (Math.abs(percentValue) < 0.01 && percentValue !== 0) {
        return `${percentValue.toExponential(2)}%`;
      }
      return `${percentValue.toFixed(2)}%`;
    case 'percent_score':
      return `${value.toFixed(2)}%`;
    case 'int':
      return Math.round(value).toLocaleString();
    case 'float':
      return value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    case 'ratio':
      return `${value.toFixed(2)}x`;
    default:
      return value.toString();
  }
};






  const renderReport = () => {
    const { report } = results;
    // FIX 1: Use the clientName passed in results to format the title
    const clientNameUpper = results.clientName.toUpperCase();
    const displayTitle = report.report_title.replace(
        'UNKNOWN CLIENT', 
        clientNameUpper
    ).replace(
        report.client_name.toUpperCase(), 
        clientNameUpper
    );
 
    return (
      <div className="space-y-6">
        {/* Header */}
        <div>
          <h2 className="text-3xl font-bold mb-2">{displayTitle}</h2>
          <p className={theme === 'dark' ? 'text-gray-400' : 'text-gray-600'}>
            {report.executive_summary}
          </p>
          <p className={`text-sm mt-2 ${theme === 'dark' ? 'text-gray-500' : 'text-gray-500'}`}>
            Generated: {report.metadata.generated_at}
          </p>
        </div>

        {/* Part 1: Split Generation */}
        <div className={cardClass}>
          <h3 className="text-xl font-bold mb-4">{report.split_generation.title}</h3>
          
          {/* Test Config */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
            {report.split_generation.test_config.map((item: any, idx: number) => (
              <div key={idx} className={`p-3 rounded ${theme === 'dark' ? 'bg-gray-700/50' : 'bg-gray-50'}`}>
                <span className={`text-sm ${theme === 'dark' ? 'text-gray-400' : 'text-gray-600'}`}>
                  {item.label}:
                </span>
                <span className="ml-2 font-medium">{item.value}</span>
              </div>
            ))}
          </div>

          {/* Data Overview */}
          <div className="mb-6">
            <h4 className="font-semibold mb-3">Data Overview</h4>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {report.split_generation.data_overview.map((item: any, idx: number) => (
                <div key={idx} className={`p-4 rounded ${theme === 'dark' ? 'bg-blue-900/20' : 'bg-blue-50'}`}>
                  <div className={`text-sm ${theme === 'dark' ? 'text-gray-400' : 'text-gray-600'}`}>
                    {item.label}
                  </div>
                  <div className="text-2xl font-bold mt-1">
                    {formatValue(item.value, item.format)}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Split Results */}
          <div className="mb-6">
            <h4 className="font-semibold mb-3">Split Results</h4>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Control Group */}
              <div className={`p-4 rounded border ${theme === 'dark' ? 'border-blue-700 bg-blue-900/10' : 'border-blue-200 bg-blue-50'}`}>
                <h5 className="font-semibold mb-2">{report.split_generation.split_results.control.label}</h5>
                <div className="space-y-1 text-sm">
                  <div>Count: <strong>{report.split_generation.split_results.control.count} {report.split_generation.split_results.control.count_label}</strong></div>
                  <div>Revenue: <strong>{formatValue(report.split_generation.split_results.control.revenue, 'currency')}</strong> ({(report.split_generation.split_results.control.revenue_pct * 100).toFixed(2)}%)</div>
                  <div>Purchases: <strong>{formatValue(report.split_generation.split_results.control.purchases, 'int')}</strong> ({(report.split_generation.split_results.control.purchases_pct * 100).toFixed(2)}%)</div>
                </div>
              </div>

              {/* Test Group */}
              <div className={`p-4 rounded border ${theme === 'dark' ? 'border-green-700 bg-green-900/10' : 'border-green-200 bg-green-50'}`}>
                <h5 className="font-semibold mb-2">{report.split_generation.split_results.test.label}</h5>
                <div className="space-y-1 text-sm">
                  <div>Count: <strong>{report.split_generation.split_results.test.count} {report.split_generation.split_results.test.count_label}</strong></div>
                  <div>Revenue: <strong>{formatValue(report.split_generation.split_results.test.revenue, 'currency')}</strong> ({(report.split_generation.split_results.test.revenue_pct * 100).toFixed(2)}%)</div>
                  <div>Purchases: <strong>{formatValue(report.split_generation.split_results.test.purchases, 'int')}</strong> ({(report.split_generation.split_results.test.purchases_pct * 100).toFixed(2)}%)</div>
                </div>
              </div>
            </div>
          </div>

          {/* Balance Quality */}
          <div>
            <h4 className="font-semibold mb-3">Balance Quality</h4>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {report.split_generation.balance_quality.map((item: any, idx: number) => (
                <div key={idx} className={`p-3 rounded ${theme === 'dark' ? 'bg-gray-700/50' : 'bg-gray-50'}`}>
                  <div className={`text-sm ${theme === 'dark' ? 'text-gray-400' : 'text-gray-600'}`}>
                    {item.label}
                  </div>
                  <div className="text-xl font-bold mt-1">
                    {formatValue(item.value, item.format)}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Part 2: Monitoring Analysis */}
        <div className={cardClass}>
          <h3 className="text-xl font-bold mb-4">{report.monitoring_analysis.title}</h3>
          
          {/* Period Results */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-6">
            {/* Baseline Period */}
            <div>
  <h4 className="font-semibold mb-3">
    {report.monitoring_analysis.period_results.baseline.title}
    {report.monitoring_analysis.test_config && report.monitoring_analysis.test_config[0] && (
      <span className={`ml-2 text-sm font-normal ${theme === 'dark' ? 'text-gray-400' : 'text-gray-600'}`}>
        ({report.monitoring_analysis.test_config[0].value})
      </span>
    )}
  </h4>
              <div className={`p-4 rounded ${theme === 'dark' ? 'bg-gray-700/50' : 'bg-gray-50'}`}>
                <div className="space-y-2 text-sm">
                  <div>
                    <strong>Control:</strong> {formatValue(report.monitoring_analysis.period_results.baseline.control.revenue, 'currency')} revenue, 
                    {' '}{formatValue(report.monitoring_analysis.period_results.baseline.control.purchases, 'int')} purchases
                  </div>
                  <div>
                    <strong>Test:</strong> {formatValue(report.monitoring_analysis.period_results.baseline.test.revenue, 'currency')} revenue, 
                    {' '}{formatValue(report.monitoring_analysis.period_results.baseline.test.purchases, 'int')} purchases
                  </div>
                </div>
              </div>
            </div>

            {/* Test Period */}
           
<div>
  <h4 className="font-semibold mb-3">
    {report.monitoring_analysis.period_results.test.title}
    {report.monitoring_analysis.test_config && report.monitoring_analysis.test_config[1] && (
      <span className={`ml-2 text-sm font-normal ${theme === 'dark' ? 'text-gray-400' : 'text-gray-600'}`}>
        ({report.monitoring_analysis.test_config[1].value})
      </span>
    )}
  </h4>
              <div className={`p-4 rounded ${theme === 'dark' ? 'bg-gray-700/50' : 'bg-gray-50'}`}>
                <div className="space-y-2 text-sm">
                  <div>
                    <strong>Control:</strong> {formatValue(report.monitoring_analysis.period_results.test.control.revenue, 'currency')} revenue 
                    ({report.monitoring_analysis.period_results.test.control.revenue_lift !== null ? formatValue(report.monitoring_analysis.period_results.test.control.revenue_lift, 'percent') : 'N/A'} lift), 
                    {' '}{formatValue(report.monitoring_analysis.period_results.test.control.purchases, 'int')} purchases 
                    ({report.monitoring_analysis.period_results.test.control.purchases_lift !== null ? formatValue(report.monitoring_analysis.period_results.test.control.purchases_lift, 'percent') : 'N/A'} lift)
                  </div>
                  <div>
                    <strong>Test:</strong> {formatValue(report.monitoring_analysis.period_results.test.test.revenue, 'currency')} revenue 
                    ({report.monitoring_analysis.period_results.test.test.revenue_lift !== null ? formatValue(report.monitoring_analysis.period_results.test.test.revenue_lift, 'percent') : 'N/A'} lift), 
                    {' '}{formatValue(report.monitoring_analysis.period_results.test.test.purchases, 'int')} purchases 
                    ({report.monitoring_analysis.period_results.test.test.purchases_lift !== null ? formatValue(report.monitoring_analysis.period_results.test.test.purchases_lift, 'percent') : 'N/A'} lift)
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Statistical Significance */}
          <div className="mb-6">
            <h4 className="font-semibold mb-3">Statistical Significance</h4>
            {report.monitoring_analysis.statistical_significance.map((item: any, idx: number) => (
              <div key={idx} className={`p-3 rounded mb-2 ${theme === 'dark' ? 'bg-gray-700/50' : 'bg-gray-50'}`}>
                <div className="font-medium">{item.label}</div>
                <div className="text-sm mt-1">{item.value}</div>
                {item.note && (
                  <div className={`text-sm mt-1 ${item.significant ? 'text-green-500' : 'text-yellow-500'}`}>
                    {item.note}
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* Bayesian Summary */}
          <div className="mb-6">
            <h4 className="font-semibold mb-3">Bayesian Analysis</h4>
            {report.monitoring_analysis.bayesian_summary.map((item: any, idx: number) => (
              <div key={idx} className={`p-3 rounded mb-2 ${theme === 'dark' ? 'bg-gray-700/50' : 'bg-gray-50'}`}>
                <div className="font-medium">{item.label}</div>
                <div className="text-sm mt-1">{item.value}</div>
                {item.ci_low !== undefined && item.ci_high !== undefined && (
                  <div className="text-sm mt-1">
                    95% CI: [{formatValue(item.ci_low, item.format)}, {formatValue(item.ci_high, item.format)}]
                  </div>
                )}
                {item.note && (
                  <div className={`text-sm mt-1 ${item.significant ? 'text-green-500' : 'text-yellow-500'}`}>
                    {item.note}
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* Shopping Metrics */}
          {report.monitoring_analysis.shopping_metrics && (
            <div className="mb-6">
              <h4 className="font-semibold mb-3">{report.monitoring_analysis.shopping_metrics.title}</h4>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className={`${theme === 'dark' ? 'bg-gray-700' : 'bg-gray-100'}`}>
                    <tr>
                      <th className="px-4 py-2 text-left">Metric</th>
                      <th className="px-4 py-2 text-right">Baseline</th>
                      <th className="px-4 py-2 text-right">Test</th>
                      <th className="px-4 py-2 text-right">Change</th>
                      <th className="px-4 py-2 text-right">% Change</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.monitoring_analysis.shopping_metrics.data.map((item: any, idx: number) => (
                      <tr key={idx} className={`border-t ${theme === 'dark' ? 'border-gray-700' : 'border-gray-200'}`}>
                        <td className="px-4 py-2">{item.metric}</td>
                        <td className="px-4 py-2 text-right">{formatValue(item.baseline, item.format)}</td>
                        <td className="px-4 py-2 text-right">{formatValue(item.test, item.format)}</td>
                        <td className="px-4 py-2 text-right">{formatValue(item.delta, item.format)}</td>
                        <td className={`px-4 py-2 text-right ${item.delta_pct && item.delta_pct > 0 ? 'text-green-500' : item.delta_pct && item.delta_pct < 0 ? 'text-red-500' : ''}`}>
                          {item.delta_pct !== null ? formatValue(item.delta_pct, 'percent') : 'N/A'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>





{/* Top Campaigns */}
{report.monitoring_analysis.top_campaigns && (
  <div className="mb-6">
    <h4 className="font-semibold mb-3">{report.monitoring_analysis.top_campaigns.title}</h4>
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className={`${theme === 'dark' ? 'bg-gray-700' : 'bg-gray-100'}`}>
          <tr>
            <th className="px-4 py-2 text-left">Campaign</th>
            <th className="px-4 py-2 text-left">ID</th>
            <th className="px-4 py-2 text-left">Source</th>
            <th className="px-4 py-2 text-left">Medium</th>
            <th className="px-4 py-2 text-right">Revenue</th>
            <th className="px-4 py-2 text-right">Purchases</th>
            <th className="px-4 py-2 text-right">Sessions</th>
          </tr>
        </thead>
        <tbody>
          {/* FIX 2: Correct keys to match the CampaignSummaryRow interface from the backend */}
          {report.monitoring_analysis.top_campaigns.data.map((item: any, idx: number) => (
            <tr key={idx} className={`border-t ${theme === 'dark' ? 'border-gray-700' : 'border-gray-200'}`}>
              <td className="px-4 py-2">{item.sessionCampaignName}</td>
              <td className="px-4 py-2">{item.sessionCampaignId}</td>
              <td className="px-4 py-2">{item.sessionSource}</td>
              <td className="px-4 py-2">{item.sessionMedium}</td>
              <td className="px-4 py-2 text-right">{formatValue(item.itemRevenue, 'currency')}</td>
              <td className="px-4 py-2 text-right">{formatValue(item.itemsPurchased, 'int')}</td>
              <td className="px-4 py-2 text-right">{formatValue(item.sessions, 'int')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  </div>
)}

{/* Diagnostic Totals */}
{report.monitoring_analysis.shopping_metrics?.diagnostic_totals && (
  <div className="mb-6">
    <h4 className="font-semibold mb-3">Diagnostic Totals</h4>
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
      {report.monitoring_analysis.shopping_metrics.diagnostic_totals.map((item: any, idx: number) => (
        <div key={idx} className={`p-3 rounded ${theme === 'dark' ? 'bg-gray-700/50' : 'bg-gray-50'}`}>
          <div className={`text-sm ${theme === 'dark' ? 'text-gray-400' : 'text-gray-600'}`}>
            {item.label}
          </div>
          <div className="text-xl font-bold mt-1">
            {formatValue(item.value, item.format)}
          </div>
        </div>
      ))}
    </div>
  </div>
)}

{/* Margin of Error */}
{report.monitoring_analysis.margin_of_error && (
  <div className="mb-6">
    <h4 className="font-semibold mb-3">Margin of Error (95% Confidence)</h4>
    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
      <div className={`p-4 rounded ${theme === 'dark' ? 'bg-gray-700/50' : 'bg-gray-50'}`}>
        <h5 className="font-semibold mb-2">Control Group</h5>
        <div className="space-y-1 text-sm">
          <div>Revenue: ±{formatValue(report.monitoring_analysis.margin_of_error.control.revenue, 'currency')}</div>
          <div>Purchases: ±{formatValue(report.monitoring_analysis.margin_of_error.control.purchases, 'float')}</div>
        </div>
      </div>
      <div className={`p-4 rounded ${theme === 'dark' ? 'bg-gray-700/50' : 'bg-gray-50'}`}>
        <h5 className="font-semibold mb-2">Test Group</h5>
        <div className="space-y-1 text-sm">
          <div>Revenue: ±{formatValue(report.monitoring_analysis.margin_of_error.test.revenue, 'currency')}</div>
          <div>Purchases: ±{formatValue(report.monitoring_analysis.margin_of_error.test.purchases, 'float')}</div>
        </div>
      </div>
    </div>
  </div>
)}






        {/* Key Insights */}
        <div className={cardClass}>
          <h3 className="text-xl font-bold mb-4">Key Insights</h3>
          <ul className="space-y-2">
            {report.key_insights.map((insight: string, idx: number) => (
              <li key={idx} className="flex gap-2">
                <span className="text-blue-500">•</span>
                <span>{insight}</span>
              </li>
            ))}
          </ul>
        </div>

        {/* Recommendations */}
        <div className={cardClass}>
          <h3 className="text-xl font-bold mb-4">Recommendations</h3>
          <ul className="space-y-2">
            {report.recommendations.map((rec: string, idx: number) => (
              <li key={idx} className="flex gap-2">
                <span className="text-green-500">•</span>
                <span>{rec}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    );
  };

  const renderPlots = () => {
    const plotEntries = Object.entries(results.plots);
    
    if (plotEntries.length === 0) {
      return (
        <div className={cardClass}>
          <p className={theme === 'dark' ? 'text-gray-400' : 'text-gray-600'}>
            No plots available
          </p>
        </div>
      );
    }

    return (
      <div className="space-y-6">
        {plotEntries.map(([name, base64Data]) => (
          <div key={name} className={cardClass}>
            <h3 className="text-lg font-semibold mb-4">{name.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase())}</h3>
            <img 
              src={`data:image/png;base64,${base64Data}`} 
              alt={name}
              className="w-full rounded-lg"
            />
          </div>
        ))}
      </div>
    );
  };



  const renderProductLists = () => {
    const productListFiles = Object.entries(results.csvFiles).filter(([name]) => 
      name.includes('CONTROL_PRODUCTS') || name.includes('TEST_PRODUCTS') || name.includes('BASELINE') || name.includes('TEST_')
    );
  
    if (productListFiles.length === 0) {
      return (
        <div className={cardClass}>
          <p className={theme === 'dark' ? 'text-gray-400' : 'text-gray-600'}>
            No product lists available
          </p>
        </div>
      );
    }
  
    return (
      <div className="space-y-6">
        {productListFiles.map(([filename, content]) => (
          <CsvDataTable
            key={filename}
            filename={filename}
            csvContent={content}
            onDownload={() => downloadCSV(content, filename)}
          />
        ))}
      </div>
    );
  };
  
  // Replace the renderSplitCSV method (starting around line 392)
  const renderSplitCSV = () => {
    const splitFile = Object.entries(results.csvFiles).find(([name]) => 
      name.includes('SPLIT')
    );
  
    if (!splitFile) {
      return (
        <div className={cardClass}>
          <p className={theme === 'dark' ? 'text-gray-400' : 'text-gray-600'}>
            No split CSV available
          </p>
        </div>
      );
    }
  
    const [filename, content] = splitFile;
  
    return (
      <CsvDataTable
        filename={filename}
        csvContent={content}
        onDownload={() => downloadCSV(content, filename)}
      />
    );
  };
  
  
  
  
  
  
  

  return (
    <div className={containerClass}>
      <div className="mb-6">
        <button onClick={onBack} className={buttonClass}>
          <ArrowLeft className="w-4 h-4" />
          Back to Configuration
        </button>
      </div>

      {/* Tabs */}
      <div className="flex gap-2 mb-6 overflow-x-auto">
        <button
          onClick={() => setActiveTab('report')}
          className={tabClass(activeTab === 'report')}
        >
          <FileText className="w-5 h-5" />
          Report
        </button>
        <button
          onClick={() => setActiveTab('plots')}
          className={tabClass(activeTab === 'plots')}
        >
          <BarChart3 className="w-5 h-5" />
          Plots
        </button>
        <button
          onClick={() => setActiveTab('product-lists')}
          className={tabClass(activeTab === 'product-lists')}
        >
          <FolderOpen className="w-5 h-5" />
          Product Lists
        </button>
        <button
          onClick={() => setActiveTab('split-csv')}
          className={tabClass(activeTab === 'split-csv')}
        >
          <Database className="w-5 h-5" />
          Split CSV
        </button>
      </div>

      {/* Tab Content */}
      <div>
        {activeTab === 'report' && renderReport()}
        {activeTab === 'plots' && renderPlots()}
        {activeTab === 'product-lists' && renderProductLists()}
        {activeTab === 'split-csv' && renderSplitCSV()}
      </div>
    </div>
  );
};

export default AbTestingResults;