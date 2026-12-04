# Alfred Dashboard

**Purpose**

The Alfred Dashboard is a comprehensive analytics interface that provides real-time insights into client performance, revenue tracking, and business metrics across different service types (SEM, SEO, Other). It processes financial data from QuickBooks to generate interactive visualizations and reports for business intelligence and decision-making.

This document explains what the dashboard does, the business logic it follows, what data sources it uses, and what the various charts and metrics mean.

---

## Where this code lives

Primary files:

* `apps/client/src/modules/clients/alfred-dashboard/AlfredDashboard.tsx` — the main dashboard component and UI orchestration
* `apps/client/src/modules/clients/alfred-dashboard/services/alfredDashboardService.ts` — data fetching and processing logic
* `apps/client/src/modules/clients/alfred-dashboard/hooks/useAlfredDashboard.ts` — React hook for state management and data fetching
* `apps/client/src/modules/clients/alfred-dashboard/components/` — individual chart components and UI elements

---

## High-level behavior

1. The dashboard loads with a default 30-day date range and displays a comprehensive analytics interface.
2. Users can select custom date ranges using the DateRangeSelector component.
3. When date ranges change, the dashboard:
   * Fetches financial data from QuickBooks Customer Sales Detail API
   * Processes and categorizes transactions by service type (SEM, SEO, Other)
   * Calculates monthly breakdowns, client counts, retention rates, and other metrics
   * Updates all visualizations in real-time with debounced API calls
4. The dashboard presents data across six main tabs: Revenue, Clients, Retention, LTV, YoY, and Discounts.
5. All calculations are performed client-side for responsive user experience.

---

## Business logic — the important rules

* **Service Type Classification.** Transactions are automatically categorized based on service descriptions and memo fields:
  * **SEM**: Contains "Google Ads" or "Bing Ads" in service detail or memo
  * **SEO**: Contains "SEO" in service detail or memo 
  * **Other**: Everything else, including "Statbid Platform" services

* **Monthly Aggregation.** All data is grouped by month (YYYY-MM format) for consistent time-series analysis and charting.

* **Client Counting.** Unique clients are counted per month per service type using Set data structures to ensure accurate distinct counts.

* **Revenue Processing.** All monetary values are processed as numbers, with proper parsing and validation to handle QuickBooks' string-based financial data.

* **Retention Calculation.** Client retention is calculated by comparing consecutive months:
  * Retention Rate = (Retained Clients in Current Month) / (Total Clients in Previous Month)
  * Only clients active in both months are considered "retained"

* **LTV (Lifetime Value) Calculation.** Based on average revenue per client:
  * Average Revenue = Total Service Revenue / Number of Clients
  * LTV = Average Revenue × Months (projected over 24 months)

* **Discount Extraction.** Discounts are extracted from memo fields using regex patterns:
  * "Tier X Discount Applied: -$X"
  * "Efficiency Guarantee: -$X" 
  * "discount off published rates: -$X"

* **YoY (Year-over-Year) Comparisons.** Currently implemented as month-over-month comparisons with capped growth rates to prevent extreme outliers.

---

## Data sources and where data comes from

* **Primary Source**: QuickBooks Customer Sales Detail API via `/api/quickbooks/customer-sales-detail`
* **API Parameters**:
  * `start_date` and `end_date` (YYYY-MM-DD format)
  * `accounting_method` (Cash or Accrual, defaults to Cash)
* **Authentication**: Uses QuickBooks OAuth tokens with automatic refresh
* **Data Format**: QuickBooks returns structured financial data with customer, service, amount, memo, and date information

---

## Dashboard sections — what you will see

### Summary Cards
High-level metrics displayed at the top:
* Total Revenue across all services
* Total Client Count
* Revenue breakdown by service type (SEM, SEO, Facebook, Other)
* Date range being analyzed

### Revenue Tab
* **Monthly Revenue Chart**: Stacked area chart showing revenue trends by service type over time
* Service breakdown: SEM, SEO, Facebook, Other
* Interactive tooltips with exact values and percentages

### Clients Tab
Two parallel charts for SEM and SEO:
* **Client Count Chart**: Bar chart showing number of unique clients per month
* **Average Invoice Chart**: Line chart showing average invoice size per client per month
* Helps identify client growth trends and pricing patterns

### Retention Tab
* **Retention Rate Chart**: Line chart showing month-over-month client retention rates
* Separate lines for SEM and SEO services
* Values displayed as percentages (0-100%)
* Helps track client satisfaction and service quality

### LTV Tab
* **Lifetime Value Chart**: Line chart showing projected cumulative revenue per client
* Separate projections for SEM and SEO services
* 24-month projection based on current average revenue per client
* Useful for forecasting and client value assessment

### YoY Tab
Three comparison charts:
* **SEM Aggregated YoY**: Overall SEM growth trends
* **SEM Median YoY**: Median SEM client growth
* **Microsoft Ads YoY**: Microsoft Ads specific growth
* Growth rates are capped to prevent extreme outlier display

### Discounts Tab
* **Discount Chart**: Bar chart showing monthly discount amounts
* Extracted from invoice memo fields
* Helps track discount policies and their financial impact

---

## Technical implementation details

### Data Processing Pipeline
1. **Fetch**: QuickBooks API call with date range filters
2. **Extract**: Parse QuickBooks response and categorize transactions
3. **Transform**: Calculate monthly aggregations and derived metrics
4. **Display**: Render data in interactive charts using Recharts library

### Performance Optimizations
* **Debounced API Calls**: 300ms delay prevents excessive API requests during date range selection
* **Client-side Processing**: All calculations performed in browser for responsiveness
* **Memoized Calculations**: React hooks prevent unnecessary recalculations
* **Loading States**: Visual feedback during data fetching

### Error Handling
* **API Errors**: Graceful handling of QuickBooks API failures with user-friendly messages
* **Data Validation**: Robust parsing of financial data with fallback values
* **Network Issues**: Retry logic and timeout handling for API calls

---

## Configuration and customization

### Date Range Selection
* Default: Last 30 days
* Custom ranges supported via DateRangeSelector component
* Real-time updates with debounced API calls

### Service Type Classification
* Configurable in `extractRevenueData()` function
* Uses string matching on service descriptions and memo fields
* Easy to add new service types or modify classification rules

### Chart Styling
* Uses Recharts library with custom theming
* Responsive design for different screen sizes
* Consistent color scheme across all visualizations

---

## Failure modes & how we surface problems

* **QuickBooks API Failures**: Display error message with retry option
* **Invalid Date Ranges**: Prevent submission and show validation errors
* **Data Processing Errors**: Log errors to console and show generic error message
* **Network Issues**: Loading states and timeout handling

---

## Operational notes (run / debug / test)

* **Local Development**: Dashboard runs in React development mode with hot reloading
* **API Dependencies**: Requires QuickBooks API credentials and proper OAuth setup
* **Data Freshness**: Data is fetched in real-time, no caching implemented
* **Browser Compatibility**: Modern browsers with ES6+ support required

---

## What this dashboard *does not* do

* It does not modify QuickBooks data or create new transactions
* It does not provide real-time alerts or notifications
* It does not support data export or reporting features
* It does not integrate with other business systems beyond QuickBooks
* It does not provide predictive analytics or forecasting beyond basic LTV projections

---