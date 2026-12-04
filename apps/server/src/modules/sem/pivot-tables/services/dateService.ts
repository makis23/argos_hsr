// apps/server/src/modules/shared/data/dateService.ts

/**
 * Service for date-related operations
 * This service is centralized and should be used by all features
 * requiring date calculations to ensure consistency.
 * All dates are handled in Pacific Time (America/Los_Angeles)
 */
class DateService {

  /**
   * Helper to get the last day of a month
   */
  private getLastDayOfMonth(year: number, month: number): number {
    return new Date(year, month + 1, 0).getDate();
  }

  /**
   * Helper to format date as YYYY-MM-DD
   */
  private formatDateString(year: number, month: number, day: number): string {
    const mm = String(month + 1).padStart(2, '0');
    const dd = String(day).padStart(2, '0');
    return `${year}-${mm}-${dd}`;
  }

  /**
   * Parse a date string (YYYY-MM-DD) into year, month (0-indexed), day
   * This avoids any timezone conversions - we treat the string as literal values
   */
  private parseDateString(dateStr: string): { year: number; month: number; day: number } {
    const [year, month, day] = dateStr.split('-').map(Number) as [number, number, number];
    return { year, month: month - 1, day }; // month is 0-indexed
  }

  /**
   * Calculate the number of days between two date strings (inclusive)
   */
  private getDaysDiff(startDate: string, endDate: string): number {
    const start = this.parseDateString(startDate);
    const end = this.parseDateString(endDate);
    
    // Create dates at noon to avoid any DST issues
    const startMs = Date.UTC(start.year, start.month, start.day, 12, 0, 0);
    const endMs = Date.UTC(end.year, end.month, end.day, 12, 0, 0);
    
    return Math.round((endMs - startMs) / (1000 * 60 * 60 * 24)) + 1;
  }

  /**
   * Add days to a date string and return new date string
   */
  private addDays(dateStr: string, days: number): string {
    const { year, month, day } = this.parseDateString(dateStr);
    // Use UTC to avoid DST issues
    const date = new Date(Date.UTC(year, month, day + days, 12, 0, 0));
    return this.formatDateString(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  }

  /**
   * Get day of week (0 = Sunday, 6 = Saturday) for a date string
   */
  private getDayOfWeek(dateStr: string): number {
    const { year, month, day } = this.parseDateString(dateStr);
    const date = new Date(Date.UTC(year, month, day, 12, 0, 0));
    return date.getUTCDay();
  }

  /**
   * Calculates current and comparison date ranges based on string inputs.
   * All date strings are treated as Pacific Time dates (YYYY-MM-DD format).
   * No timezone conversion is performed - dates are treated as literal calendar dates.
   */
  public calculateComparisonDates(startDate: string, endDate: string, comparison: string) {
    const start = this.parseDateString(startDate);
    const end = this.parseDateString(endDate);
    
    const daysDiff = this.getDaysDiff(startDate, endDate);
  
    let comparisonStartStr: string;
    let comparisonEndStr: string;
  
    switch (comparison) {
      case 'week': {
        comparisonStartStr = this.addDays(startDate, -7);
        comparisonEndStr = this.addDays(endDate, -7);
        break;
      }
        
      case 'month': {
        // Check if the user selected exactly a full calendar month
        const isStartFirstDay = start.day === 1;
        const lastDayOfEndMonth = this.getLastDayOfMonth(end.year, end.month);
        const isEndLastDay = end.day === lastDayOfEndMonth;
        const isSameMonth = start.month === end.month && start.year === end.year;

        if (isStartFirstDay && isEndLastDay && isSameMonth) {
          // FULL MONTH: Compare to the complete previous calendar month
          // e.g., Feb 1-28 (2025) → Jan 1-31 (2025)
          // e.g., Jan 1-31 (2025) → Dec 1-31 (2024)
          
          let prevYear = start.year;
          let prevMonth = start.month - 1;
          
          if (prevMonth < 0) {
            prevMonth = 11;
            prevYear = start.year - 1;
          }
          
          const lastDayPrevMonth = this.getLastDayOfMonth(prevYear, prevMonth);
          
          comparisonStartStr = this.formatDateString(prevYear, prevMonth, 1);
          comparisonEndStr = this.formatDateString(prevYear, prevMonth, lastDayPrevMonth);
        } else {
          // PARTIAL MONTH: Match the same day numbers in the previous month
          // e.g., Jan 1-28 → Dec 1-28
          // e.g., Feb 1-15 → Jan 1-15
          
          // Handle the start date
          let prevStartYear = start.year;
          let prevStartMonth = start.month - 1;
          
          if (prevStartMonth < 0) {
            prevStartMonth = 11;
            prevStartYear = start.year - 1;
          }
          
          // Check if the day exists in previous month, adjust if needed
          const lastDayPrevStartMonth = this.getLastDayOfMonth(prevStartYear, prevStartMonth);
          const adjustedStartDay = Math.min(start.day, lastDayPrevStartMonth);
          
          // Handle the end date
          let prevEndYear = end.year;
          let prevEndMonth = end.month - 1;
          
          if (prevEndMonth < 0) {
            prevEndMonth = 11;
            prevEndYear = end.year - 1;
          }
          
          // Check if the day exists in previous month, adjust if needed
          const lastDayPrevEndMonth = this.getLastDayOfMonth(prevEndYear, prevEndMonth);
          const adjustedEndDay = Math.min(end.day, lastDayPrevEndMonth);
          
          comparisonStartStr = this.formatDateString(prevStartYear, prevStartMonth, adjustedStartDay);
          comparisonEndStr = this.formatDateString(prevEndYear, prevEndMonth, adjustedEndDay);
        }
        break;
      }

      case 'two_years': {
        // Handle leap year edge case (Feb 29 → Feb 28)
        const lastDayStartMonth2YearsAgo = this.getLastDayOfMonth(start.year - 2, start.month);
        const lastDayEndMonth2YearsAgo = this.getLastDayOfMonth(end.year - 2, end.month);
        
        const adjustedStartDay = Math.min(start.day, lastDayStartMonth2YearsAgo);
        const adjustedEndDay = Math.min(end.day, lastDayEndMonth2YearsAgo);
        
        comparisonStartStr = this.formatDateString(start.year - 2, start.month, adjustedStartDay);
        comparisonEndStr = this.formatDateString(end.year - 2, end.month, adjustedEndDay);
        break;
      }
        
      case 'prev_period': {
        comparisonStartStr = this.addDays(startDate, -daysDiff);
        comparisonEndStr = this.addDays(startDate, -1);
        break;
      }
        
      case 'matching_weekday': {
        // YoY Matching Weekday: Find the same weekdays from the previous year
        const currentStartDayOfWeek = this.getDayOfWeek(startDate);
        
        // Start by going back exactly 1 year
        let prevYearStart = this.formatDateString(start.year - 1, start.month, start.day);
        
        // Handle leap year (Feb 29 → Feb 28)
        const lastDayPrevYearMonth = this.getLastDayOfMonth(start.year - 1, start.month);
        if (start.day > lastDayPrevYearMonth) {
          prevYearStart = this.formatDateString(start.year - 1, start.month, lastDayPrevYearMonth);
        }
        
        const lastYearStartDayOfWeek = this.getDayOfWeek(prevYearStart);
        
        // Calculate adjustment to match weekday
        let dayAdjustment = currentStartDayOfWeek - lastYearStartDayOfWeek;
        if (dayAdjustment < 0) {
          dayAdjustment += 7;
        }
        
        comparisonStartStr = this.addDays(prevYearStart, dayAdjustment);
        comparisonEndStr = this.addDays(comparisonStartStr, daysDiff - 1);
        break;
      }
        
      default: { // 'year'
        // Handle Feb 29 in leap year → Feb 28 in non-leap year
        const lastDayPrevYearStartMonth = this.getLastDayOfMonth(start.year - 1, start.month);
        const lastDayPrevYearEndMonth = this.getLastDayOfMonth(end.year - 1, end.month);
        
        const adjustedStartDay = Math.min(start.day, lastDayPrevYearStartMonth);
        const adjustedEndDay = Math.min(end.day, lastDayPrevYearEndMonth);
        
        comparisonStartStr = this.formatDateString(start.year - 1, start.month, adjustedStartDay);
        comparisonEndStr = this.formatDateString(end.year - 1, end.month, adjustedEndDay);
        break;
      }
    }
  
    return {
      currentDates: {
        startDate: startDate,
        endDate: endDate
      },
      comparisonDates: {
        startDate: comparisonStartStr,
        endDate: comparisonEndStr
      }
    };
  }

  /**
   * Creates a date-mapping object to align comparison dates with current dates
   * for charting. All operations are timezone-agnostic.
   */
  public createDateMapping(currentDates: any, comparisonDates: any): { [key: string]: string } {
    const mapping: { [key: string]: string } = {};
    
    const compStart = this.parseDateString(comparisonDates.startDate);
    const compEnd = this.parseDateString(comparisonDates.endDate);
    
    // Calculate total days in comparison period
    const totalDays = this.getDaysDiff(comparisonDates.startDate, comparisonDates.endDate);
    
    for (let i = 0; i < totalDays; i++) {
      const comparisonDateStr = this.addDays(comparisonDates.startDate, i);
      const mappedDateStr = this.addDays(currentDates.startDate, i);
      mapping[comparisonDateStr] = mappedDateStr;
    }
    
    return mapping;
  }
}

export const dateService = new DateService();