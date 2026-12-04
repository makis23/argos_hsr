// apps/server/src/modules/dev-tools/email-sender/services/ChartGenerationService.ts
import { ChartJSNodeCanvas } from 'chartjs-node-canvas';
import { log } from '../../../../utils/log';

interface ProcessedForecastData {
    week: string;
    type: string;
    revenue?: number;
    impressions?: number;
    clicks?: number;
    cost?: number;
    revenue_fc?: number;
    impressions_fc?: number;
    clicks_fc?: number;
    cost_fc?: number;
    revenue_lcl?: number;
    revenue_ucl?: number;
    revenue_violation?: string | null;
    clicks_lcl?: number;
    clicks_ucl?: number;
    clicks_violation?: string | null;
    impressions_lcl?: number;
    impressions_ucl?: number;
    impressions_violation?: string | null;
    cost_lcl?: number;
    cost_ucl?: number;
    cost_violation?: string | null;
  }

  export class ChartGenerationService {
    private chartRenderer: ChartJSNodeCanvas;

    constructor() {
      const scale = 2; // Increase scale for better quality
      this.chartRenderer = new ChartJSNodeCanvas({
        width: 1400, // Double the width for higher resolution
        height: 1000, // Double the height for higher resolution
        backgroundColour: 'white',
        chartCallback: (ChartJS) => {
          ChartJS.defaults.font.family = 'Inter, Arial, Helvetica, sans-serif';
          ChartJS.defaults.font.size = 24; // Increase font size for higher resolution
          ChartJS.defaults.responsive = false;
          ChartJS.defaults.animation = false;
        }
      });
    }


    async generateChartAsBase64(chartConfig: any): Promise<string> {
      try {
        log.info('ChartGeneration', 'Starting chart generation');
        log.info('ChartGeneration', 'Chart config type:', chartConfig.type);
        log.info('ChartGeneration', 'Chart data labels count:', chartConfig.data?.labels?.length || 0);

        // Ensure animation is disabled for smaller file size
        if (chartConfig.options) {
          chartConfig.options.animation = false;
          chartConfig.options.responsive = false;
        } else {
          chartConfig.options = { animation: false, responsive: false };
        }

        log.info('ChartGeneration', 'Rendering chart to buffer...');
        const imageBuffer = await this.chartRenderer.renderToBuffer(chartConfig, 'image/png');
        log.info('ChartGeneration', 'Chart rendered successfully, buffer size:', imageBuffer.length, 'bytes');

        const base64String = imageBuffer.toString('base64');
        log.info('ChartGeneration', 'Base64 conversion complete, length:', base64String.length, 'characters');

        // Log first few characters to verify it's a valid base64 string
        log.info('ChartGeneration', 'Base64 preview (first 100 chars):', base64String.substring(0, 100));

        // If the Base64 is too large, try to compress further
        if (base64String.length > 50000) {
          log.warn('ChartGeneration', 'Chart Base64 is large:', base64String.length, 'characters');
        }

        return base64String;
      } catch (error) {
        log.error('ChartGeneration', 'Error generating chart Base64:', error);
        log.error('ChartGeneration', 'Chart config was:', JSON.stringify(chartConfig, null, 2));
        return await this.generateFallbackChartBase64('Chart generation failed');
      }
    }





  async createSemForecastChartBase64(data: ProcessedForecastData[]): Promise<string> {
  if (!data || data.length === 0) {
      return this.generateFallbackChartBase64('No SEM forecast data');
  }
      // Sort data by week to ensure proper chronological order
      const sortedData = [...data].sort((a, b) => new Date(a.week).getTime() - new Date(b.week).getTime());
  
      // Filter data to show only the last month of historical data plus all forecast data.
      const firstForecastIndex = sortedData.findIndex(item => item.type === 'Plan');
      let dataForChart = sortedData;
  
      if (firstForecastIndex > -1) {
        const historicalWeeksToShow = 13;
        const startIndex = Math.max(0, firstForecastIndex - historicalWeeksToShow);
        dataForChart = sortedData.slice(startIndex);
      }
  
      const chartData = dataForChart.map(item => {
        const isForecastPeriod = item.type === 'Plan';
        return {
          week: new Date(item.week + 'T00:00:00'),
          actual: isForecastPeriod ? null : (item.revenue !== null && item.revenue !== undefined ? item.revenue : null),
          forecast: (item.revenue_fc !== null && item.revenue_fc !== undefined ? item.revenue_fc : null),
          lcl: (item.revenue_lcl !== null && item.revenue_lcl !== undefined ? item.revenue_lcl : null),
          ucl: (item.revenue_ucl !== null && item.revenue_ucl !== undefined ? item.revenue_ucl : null),
          violation: item.revenue_violation,
          isForecastPeriod
        };
      });
  
      const labels = chartData.map(d => [
          d.week.toLocaleDateString('en-US', { month: 'short' }),
          d.week.toLocaleDateString('en-US', { day: 'numeric' })
      ]);
      const actualValues = chartData.map(d => d.actual);
      const forecastValues = chartData.map(d => d.forecast);
  
      const observedConfidenceUpper = chartData.map(d => !d.isForecastPeriod ? d.ucl : null);
      const observedConfidenceLower = chartData.map(d => !d.isForecastPeriod ? d.lcl : null);
      const forecastConfidenceUpper = chartData.map(d => d.isForecastPeriod ? d.ucl : null);
      const forecastConfidenceLower = chartData.map(d => d.isForecastPeriod ? d.lcl : null);
  
      const limitViolations = chartData.map(d => d.violation === 'Limit' && d.actual !== null ? d.actual : null);
      const trendViolations = chartData.map(d => d.violation === 'Trend' && d.actual !== null ? d.actual : null);
      const mediumShiftViolations = chartData.map(d => d.violation === 'Medium Shift' && d.actual !== null ? d.actual : null);
      const smallShiftViolations = chartData.map(d => d.violation === 'Small Shift' && d.actual !== null ? d.actual : null);
      
      const lastActualDataPoint = actualValues.filter(v => v !== null).pop();
      const correspondingForecastForLastActual = actualValues.map((val, idx) => val !== null ? forecastValues[idx] : null).filter(v => v !== null).pop();
      
      let performanceDiff = 0;
      if(lastActualDataPoint && correspondingForecastForLastActual && correspondingForecastForLastActual > 0) {
          performanceDiff = ((lastActualDataPoint - correspondingForecastForLastActual) / correspondingForecastForLastActual) * 100;
      }
  
      const trendDirection = performanceDiff >= 0 ? 'upward' : 'downward';
      const trendPacing = performanceDiff >= 0 ? 'above' : 'below';
  
      const subtitle1 = `Performance is trending ${trendDirection} and currently pacing ${Math.abs(performanceDiff).toFixed(0)}% ${trendPacing} forecast.`;
      const subtitle2 = 'Forecast is generated using a 2-year historical trend model.';
  
      const chartConfig = {
        type: 'line',
        data: {
          labels: labels,
          datasets: [
            { label: 'Observed Range', data: observedConfidenceUpper, borderColor: 'rgba(59, 130, 246, 0.2)', backgroundColor: 'rgba(59, 130, 246, 0.2)', fill: '+1', borderWidth: 0, pointRadius: 0, order: 5 },
            { label: 'Observed Range Lower', data: observedConfidenceLower, borderColor: 'rgba(59, 130, 246, 0.2)', backgroundColor: 'rgba(59, 130, 246, 0.2)', fill: false, borderWidth: 0, pointRadius: 0, order: 6 },
            { label: 'Forecast Range', data: forecastConfidenceUpper, borderColor: 'rgba(34, 197, 94, 0.2)', backgroundColor: 'rgba(34, 197, 94, 0.2)', fill: '+1', borderWidth: 0, pointRadius: 0, order: 7 },
            { label: 'Forecast Range Lower', data: forecastConfidenceLower, borderColor: 'rgba(34, 197, 94, 0.2)', backgroundColor: 'rgba(34, 197, 94, 0.2)', fill: false, borderWidth: 0, pointRadius: 0, order: 8 },
            { label: 'This Year', data: actualValues, borderColor: 'rgb(29, 78, 216)', backgroundColor: 'rgba(29, 78, 216, 0.1)', fill: false, borderWidth: 6, pointRadius: 0, pointHoverRadius: 8, pointBackgroundColor: 'rgb(29, 78, 216)', order: 1 },
            { label: 'Forecast', data: forecastValues, borderColor: 'rgb(22, 163, 74)', backgroundColor: 'rgba(22, 163, 74, 0.1)', fill: false, borderWidth: 6, borderDash: [10, 10], pointRadius: 0, pointHoverRadius: 8, pointBackgroundColor: 'rgb(22, 163, 74)', order: 2 },
            { label: 'Limit Violations', data: limitViolations, borderColor: 'rgb(239, 68, 68)', backgroundColor: 'rgb(239, 68, 68)', fill: false, borderWidth: 0, pointRadius: 12, showLine: false, order: 0 },
            { label: 'Trend Violations', data: trendViolations, borderColor: 'rgb(249, 115, 22)', backgroundColor: 'rgb(249, 115, 22)', fill: false, borderWidth: 0, pointRadius: 12, showLine: false, order: 0 },
            { label: 'Medium Shift Violations', data: mediumShiftViolations, borderColor: 'rgb(234, 179, 8)', backgroundColor: 'rgb(234, 179, 8)', fill: false, borderWidth: 0, pointRadius: 12, showLine: false, order: 0 },
            { label: 'Small Shift Violations', data: smallShiftViolations, borderColor: 'rgb(59, 130, 246)', backgroundColor: 'rgb(59, 130, 246)', fill: false, borderWidth: 0, pointRadius: 12, showLine: false, order: 0 }
          ]
        },
        options: {
          layout: {
              padding: {
                  bottom: 250
              }
          },
          responsive: false,
          animation: false,
          plugins: {
            title: {
              display: true,
              text: 'SEM Summary Chart: Conversion Value Over Time',
              font: { family: 'Inter, Arial, Helvetica, sans-serif', size: 36, weight: 'bold' },
              padding: { top: 20, bottom: 40 },
              color: '#1e293b',
              align: 'start'
            },
            legend: {
              display: true,
              position: 'top',
              align: 'end',
              labels: { 
                font: { family: 'Inter, Arial, Helvetica, sans-serif', size: 22 },
                usePointStyle: true,
                pointStyle: 'circle',
                boxWidth: 12,
                boxHeight: 12,
                padding: 30,
                filter: function(item: any): boolean {
                  if (item.text.includes('Lower') || item.text.includes('Range')) {
                    return false;
                  }
                  if (item.text.includes('Violations')) {
                    const dataset = chartConfig.data.datasets.find(ds => ds.label === item.text);
                    return dataset ? dataset.data.some(d => d !== null) : false;
                  }
                  return true;
                }
              }
            }
          },
          scales: {
            y: {
              title: {
                display: true,
                text: 'Conversion Value ($)',
                font: { family: 'Inter, Arial, Helvetica, sans-serif', size: 28, weight: 'bold' }
              },
              ticks: {
                font: { family: 'Inter, Arial, Helvetica, sans-serif', size: 24 },
                callback: function(value: any) {
                  const num = Number(value);
                  return num.toLocaleString('en-US');
                }
              }
            },
            x: {
              title: {
                display: true,
                text: 'Date',
                font: { family: 'Inter, Arial, Helvetica, sans-serif', size: 28, weight: 'bold' }
              },
              ticks: {
                font: { family: 'Inter, Arial, Helvetica, sans-serif', size: 24 },
                maxRotation: 0,
                minRotation: 0
              }
            }
          },
          interaction: {
            intersect: false,
            mode: 'index'
          }
        },
        plugins: [{
          id: 'custom_subtitles',
          afterDraw: (chart: { ctx: any; chartArea: { bottom: any; }; width: any; }) => {
            const { ctx, chartArea: { bottom }, width } = chart;
            ctx.save();
            
            ctx.font = 'bold 28px Inter, Arial, Helvetica, sans-serif';
            ctx.fillStyle = '#334155';
            ctx.textAlign = 'center';
ctx.fillText(subtitle1, width / 2, bottom + 150);

ctx.font = '24px Inter, Arial, Helvetica, sans-serif';
ctx.fillStyle = '#64748b';
ctx.fillText(subtitle2, width / 2, bottom + 190); 
            
            ctx.restore();
          }
        }]
      };
    
      return this.generateChartAsBase64(chartConfig);
    }
  





    async createSeoExecutiveSummaryChartBase64(data: any[]): Promise<string> {
      if (!data || data.length === 0) {
          return this.generateFallbackChartBase64('No SEO data');
      }

      // Process data same way as executive summary
      const sortedData = [...data].sort((a, b) => {
        if (!a.week || !b.week) return 0;
        return new Date(a.week).getTime() - new Date(b.week).getTime();
      });

      // Prepare chart data
      const chartData = sortedData.map(item => ({
        week: item.week,
        revenue: !item.isForecastPeriod ? item.revenue : null,
        forecast: item.forecast || item.rev_fc || item.revenue_fc,
        isForecastPeriod: item.type === 'Plan' || item.isForecastPeriod
      }));

      // Filter data to show only the last month of historical data plus all forecast data.
      const firstForecastIndex = chartData.findIndex(item => item.isForecastPeriod);
      let dataForChart = chartData;

      if (firstForecastIndex > -1) {
        // A quarter is 13 weeks. We'll show the last 13 historical weekly data points.
        const historicalWeeksToShow = 13;
        const startIndex = Math.max(0, firstForecastIndex - historicalWeeksToShow);
        dataForChart = chartData.slice(startIndex);
        log.info('ChartGeneration', `Filtering SEO chart to show last 3 months of history plus forecast. Original points: ${chartData.length}, Filtered points: ${dataForChart.length}`);
      }

      const labels = dataForChart.map(d => {
        if (!d.week) return '';
        const date = new Date(d.week + 'T00:00:00');
        return date.toLocaleDateString('en-US', { month: 'short', year: '2-digit' });
      });

      const revenueData = dataForChart.map(d => d.revenue);
      const forecastData = dataForChart.map(d => d.forecast);

      const chartConfig = {
        type: 'line',
        data: {
          labels: labels,
          datasets: [
            {
              label: 'Revenue',
              data: revenueData,
              borderColor: 'rgb(29, 78, 216)',
              backgroundColor: 'rgba(59, 130, 246, 0.2)',
              fill: false,
              borderWidth: 2,
              pointRadius: 2
            },
            {
              label: 'Forecast Model',
              data: forecastData,
              borderColor: 'rgb(22, 163, 74)',
              backgroundColor: 'rgba(22, 163, 74, 0.2)',
              fill: false,
              borderWidth: 2,
              borderDash: [5, 5],
              pointRadius: 2
            }
          ]
        },
        options: {
          responsive: false,
          animation: false,
          plugins: {
            title: {
              display: true,
              text: 'Organic Revenue Forecast',
              font: { family: 'Inter, Arial, Helvetica, sans-serif', size: 16, weight: 'bold' },
              color: '#1e293b'
            },
            legend: {
              display: true,
              position: 'top',
              labels: { 
                font: { family: 'Inter, Arial, Helvetica, sans-serif', size: 11 },
                usePointStyle: true,
                pointStyle: 'circle',
                boxWidth: 12,
                boxHeight: 12
              }
            }
          },
          scales: {
            y: {
              title: {
                display: true,
                text: 'Organic Revenue',
                font: { family: 'Inter, Arial, Helvetica, sans-serif', size: 12, weight: 'bold' }
              },
              ticks: {
                font: { family: 'Inter, Arial, Helvetica, sans-serif', size: 10 },
                callback: function(value: any) {
                  const num = Number(value);
                  if (num >= 1000) {
                    return '$' + (num / 1000).toLocaleString('en-US') + 'k';
                  }
                  return '$' + num.toLocaleString('en-US');
                }
              }
            },
            x: {
              title: {
                display: true,
                text: 'Date',
                font: { family: 'Inter, Arial, Helvetica, sans-serif', size: 12, weight: 'bold' }
              },
              ticks: {
                font: { family: 'Inter, Arial, Helvetica, sans-serif', size: 10 }
              }
            }
          }
        }
      };
    
      return this.generateChartAsBase64(chartConfig);
    }



    async createSemWaterfallChartBase64(waterfallData: any[], options: { startDate: string, endDate: string }): Promise<string> {
      if (!waterfallData || waterfallData.length === 0) {
          return this.generateFallbackChartBase64('No SEM waterfall data');
      }
    
      log.info('ChartGeneration', 'Creating SEM waterfall chart with', waterfallData.length, 'data points');
    
    
      // Process data for stacked waterfall chart 
      const chartLabels = waterfallData.map(item => {
        if(item.name === 'Prev Revenue') return ['Previous Period', 'Revenue'];
        if(item.name === 'Total') return ['Total', 'Revenue'];
        return item.name;
    });
    
      const labels = waterfallData.map(item => item.label || '');
    
      // For negative bars, we need to show them correctly positioned
      // We need two datasets: one for the base/stack position, one for the actual value
      const baseValues = waterfallData.map(item => {
        const value = item.uv || 0;
        const baseValue = item.pv || 0;
        
        if (value < 0) {
          return baseValue + value; 
        }
        return baseValue;
      });
    
      const deltaValues = waterfallData.map(item => {
        const value = item.uv || 0;
        return Math.abs(value);
      });
    
      const chartConfig = {
        type: 'bar',
        data: {
          labels: chartLabels,
          datasets: [
            {
              label: 'Base',
              data: baseValues,
              backgroundColor: 'rgba(0, 0, 0, 0)', 
              borderColor: 'rgba(0, 0, 0, 0)',
              borderWidth: 0,
              barPercentage: 0.8,
              categoryPercentage: 0.8,
            },
            {
              label: 'Value',
              data: deltaValues,
              backgroundColor: waterfallData.map((item, index) => {
                const value = item.uv || 0;
                if (item?.name === "Prev Revenue") {
                  return '#E2E8F0'; 
                }
                if (item?.name === "Total") {
                    return '#334155';
                }
                if (value < 0) {
                  return '#EF4444'; 
                }
                return '#22C55E'; 
              }),
              borderColor: waterfallData.map((item, index) => {
                const value = item.uv || 0;
                if (item?.name === "Prev Revenue") {
                  return '#CBD5E1';
                }
                 if (item?.name === "Total") {
                    return '#1E293B';
                }
                if (value < 0) {
                  return '#DC2626';
                }
                return '#16A34A';
              }),
              borderWidth: 2,
              barPercentage: 0.8,
              categoryPercentage: 0.8,
            }
          ]
        },
        options: {
          responsive: false,
          animation: false,
          layout: {
            padding: {
              top: 80,
              bottom: 80
            }
          },
          plugins: {
            title: {
              display: false,
            },
            legend: {
              display: false
            },
            tooltip: {
                enabled: false
            },
            datalabels: {
              display: false,
            }
          },
          scales: {
            x: {
              stacked: true,
              grid: {
                  display: false,
                  drawBorder: false,
              },
              ticks: {
                font: { 
                    family: 'Inter, Arial, Helvetica, sans-serif',
                    size: 20, 
                    weight: '600'
                },
                color: '#475569',
                padding: 20,
                maxRotation: 0,
                minRotation: 0
              }
            },
            y: {
              stacked: true,
              grid: {
                color: '#E2E8F0',
                drawBorder: false,
              },
              title: {
                display: true,
                text: 'Revenue ($)',
                font: { family: 'Inter, Arial, Helvetica, sans-serif', size: 32, weight: 'bold' },
                color: '#1E293B',
                padding: { bottom: 20 }
              },
              ticks: {
                font: { family: 'Inter, Arial, Helvetica, sans-serif', size: 24 },
                color: '#64748B',
                padding: 30,
                callback: function(value: any) {
                  const num = Number(value);
                  return num.toLocaleString('en-US');
                }
              }
            }
          }
        },



        plugins: [{
          afterDraw: (chart: any) => {
              const ctx = chart.ctx;
              const meta = chart.getDatasetMeta(1);
      
              // Draw data labels over bars
              meta.data.forEach((element: any, index: number) => {
                  const dataPoint = waterfallData[index];
                  if (!dataPoint) return;
      
                  const value = dataPoint.uv;
                  const isTotalOrPrev = dataPoint.name === 'Prev Revenue' || dataPoint.name === 'Total';
                  
                  let yPos;
                  if (isTotalOrPrev) {
                      yPos = element.y - 40;
                  } else if (value < 0) {
                      yPos = element.y + element.height + 40;
                  } else {
                      yPos = element.y - 40;
                  }
      
                  ctx.font = 'bold 14px Inter, Arial, Helvetica, sans-serif'; 
                  ctx.textAlign = 'center';
                  ctx.textBaseline = 'middle';
                  
                  if(isTotalOrPrev){
                      ctx.fillStyle = dataPoint.name === 'Total' ? '#1E293B' : '#334155';
                      const formattedValue = '$' + Math.round(value).toLocaleString('en-US');
                      ctx.fillText(formattedValue, element.x, yPos);
                  } else {
                       ctx.fillStyle = value >= 0 ? '#16A3A4' : '#DC2626';
                       ctx.fillText(dataPoint.label, element.x, yPos);
                  }
              });
      
              /*
              // Draw extra labels under X-axis (Date Range and Total Percentage)
              const xAxis = chart.scales.x;
      
              const prevRevenueElement = meta.data[0];
              if (prevRevenueElement && waterfallData[0]?.name === 'Prev Revenue' && options) {
                  const { startDate: startDateStr, endDate: endDateStr } = options;
                  const startDate = new Date(startDateStr + 'T00:00:00Z');
                  const endDate = new Date(endDateStr + 'T00:00:00Z');
      
                  const comparisonStartDate = new Date(startDate);
                  comparisonStartDate.setUTCFullYear(startDate.getUTCFullYear() - 1);
                  const comparisonEndDate = new Date(endDate);
                  comparisonEndDate.setUTCFullYear(endDate.getUTCFullYear() - 1);
      
                  const formatSimple = (date: Date) => date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
                  const formatFull = (date: Date) => date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
      
                  const formattedDate = `(${formatSimple(comparisonStartDate)} - ${formatFull(comparisonEndDate)})`;
                  
                  const xPos = prevRevenueElement.x;
                  const yPos = xAxis.bottom + 25;
                  ctx.font = '20px Lato, Arial, Helvetica, sans-serif';
                  ctx.fillStyle = '#64748B';
                  ctx.textAlign = 'center';
                  ctx.fillText(formattedDate, xPos, yPos);
              }
      
              const totalRevenueElement = meta.data[meta.data.length - 1];
              const totalDataPoint = waterfallData[waterfallData.length - 1];
              if (totalRevenueElement && totalDataPoint?.name === 'Total') {
                  const xPos = totalRevenueElement.x;
                  const yPos = xAxis.bottom + 25;
                  const totalChangePercent = totalDataPoint.label.match(/\(([^)]+)\)/);
                  if (totalChangePercent && totalChangePercent[1]) {
                      ctx.font = 'bold 20px Lato, Arial, Helvetica, sans-serif';
                      ctx.fillStyle = parseFloat(totalChangePercent[1]) >= 0 ? '#22C55E' : '#EF4444';
                      ctx.fillText(`(${totalChangePercent[1]})`, xPos, yPos);
                  }
              }
              */
          }
      }]
      };
    
      return this.generateChartAsBase64(chartConfig);
    }






    createPerformanceByTierChartConfig(data: any): object {
      const previousRevenue = data?.summary?.totalRevenue / (1 + (data?.summary?.yoyGrowth / 100)) || 420000;
      const totalRevenue = data?.summary?.totalRevenue || 480000;
      const change = totalRevenue - previousRevenue;
      const impressionPoolChange = change * 0.4;
      const cosChange = change * 0.25;
      const conversionRateChange = change * 0.3;
      const aovChange = change * 0.05;
      return {
        type: 'bar',
        data: {
          labels: ['Previous Revenue', 'Search Impressions', 'Spend', 'Conversion Rate', 'AOV', 'Total Revenue'],
          datasets: [{
            data: [
              [0, previousRevenue],
              [previousRevenue, previousRevenue + impressionPoolChange],
              [previousRevenue + impressionPoolChange, previousRevenue + impressionPoolChange + cosChange],
              [previousRevenue + impressionPoolChange + cosChange, previousRevenue + impressionPoolChange + conversionRateChange],
              [previousRevenue + impressionPoolChange + cosChange + conversionRateChange, previousRevenue + impressionPoolChange + cosChange + conversionRateChange + aovChange],
              [0, totalRevenue]
            ],
            backgroundColor: [
              'rgba(209, 213, 219, 1)',
              'rgba(34, 197, 94, 1)',
              'rgba(34, 197, 94, 1)',
              'rgba(34, 197, 94, 1)',
              'rgba(239, 68, 68, 1)',
              'rgba(191, 219, 254, 1)'
            ],
          }]
        },
        options: {
          responsive: false,
          animation: false,
          plugins: {
            title: {
              display: true,
              text: 'Performance',
              font: { family: 'Playfair Display, Georgia, Times New Roman, serif', size: 14 }
            },
            legend: { display: false }
          },
          scales: {
            y: [{
              title: {
                display: true,
                text: 'Revenue ($)',
                font: { family: 'Lato, Arial, Helvetica, sans-serif', size: 10 }
              },
              ticks: {
                font: { family: 'Lato, Arial, Helvetica, sans-serif', size: 9 },
                callback: function(value: any) {
                  
                  return '+' + Number(value).toLocaleString('en-US');
                }
              }
            }]
          }
        }
      };
    }



    async generateFallbackChartBase64(message: string): Promise<string> {
      const fallbackConfig = {
        type: 'bar',
        data: {
          labels: ['No Data Available'],
          datasets: [{
            label: message,
            data: [1],
            backgroundColor: 'rgba(107, 114, 128, 0.5)',
            borderColor: 'rgba(107, 114, 128, 1)',
            borderWidth: 1
          }],
        },
        options: {
          responsive: false,
          animation: false,
          plugins: {
            title: {
              display: true,
              text: message,
              font: { family: 'Inter, Arial, Helvetica, sans-serif', size: 12 }
            },
            legend: {
              display: false,
            }
          },
          scales: {
            y: {
              ticks: {
                beginAtZero: true,
                max: 2,
                display: false
              }
            },
            x: {
              ticks: {
                display: false
              }
            }
          }
        }
      };
      return this.generateChartAsBase64(fallbackConfig);
    }


    private formatDate(dateStr: string | undefined | null): string {
      if (!dateStr) return '';
      const date = new Date(dateStr + 'T00:00:00');
      if (isNaN(date.getTime())) return '';
      return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    }

    private getViolationColor(violation: string | null | undefined): string {
      switch (violation) {
        case 'Limit': return '#ef4444'; 
        case 'Trend': return '#f97316'; 
        case 'Medium Shift': return '#eab308'; 
        case 'Small Shift': return '#3b82f6'; 
        default: return 'transparent';
      }
    }

    private getQuarterTicks(data: any[]): string[] {
      if (!data || data.length === 0) return [];
      const ticks = new Set<string>();
      let currentYear = -1, currentQuarter = -1;
      data.forEach(d => {
        if (!d.week) return;
        const date = new Date(d.week);
        const year = date.getFullYear();
        const month = date.getMonth();
        const quarter = Math.floor(month / 3) + 1;
        if (year !== currentYear || quarter !== currentQuarter) {
          const firstOfQuarter = data.find(item => {
            if (!item.week) return false;
            const itemDate = new Date(item.week);
            return itemDate.getFullYear() === year && Math.floor(itemDate.getMonth() / 3) + 1 === quarter;
          });
          if (firstOfQuarter?.week) ticks.add(firstOfQuarter.week);
          currentYear = year;
          currentQuarter = quarter;
        }
      });
      return Array.from(ticks);
    }
  }