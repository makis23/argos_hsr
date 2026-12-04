// apps/server/src/modules/sem/pivot-tables/services/dateService.ts

/**
 * Service for date-related operations
 */
class DateService {
    /**
     * Get the date range for comparison based on the selected comparison type   
     */


    public getComparisonDateRange(
      startDate: Date,
      endDate: Date,
      comparisonType: string
    ): { from: Date; to: Date } {
      const duration = this.calculateDaysDifference(startDate, endDate);
      
      switch (comparisonType) {
        case 'year':
          // Year over year
          return {
            from: new Date(startDate.getFullYear() - 1, startDate.getMonth(), startDate.getDate()),
            to: new Date(endDate.getFullYear() - 1, endDate.getMonth(), endDate.getDate())
          };
        
        case 'two_years':
          // Two years ago
          return {
            from: new Date(startDate.getFullYear() - 2, startDate.getMonth(), startDate.getDate()),
            to: new Date(endDate.getFullYear() - 2, endDate.getMonth(), endDate.getDate())
          };
        
        case 'month':
          // Month over month
          // Calculate one month earlier, handling month boundaries
          return {
            from: this.subtractMonths(startDate, 1),
            to: this.subtractMonths(endDate, 1)
          };
        
        case 'week':
          // Week over week
          return {
            from: new Date(startDate.getTime() - 7 * 24 * 60 * 60 * 1000),
            to: new Date(endDate.getTime() - 7 * 24 * 60 * 60 * 1000)
          };
        
        case 'prev_period':
          // Previous period (same duration, immediately before)
          return {
            from: new Date(startDate.getTime() - duration * 24 * 60 * 60 * 1000),
            to: new Date(startDate.getTime() - 1 * 24 * 60 * 60 * 1000)
          };
        
        case 'matching_weekday':
          // Year over year, matching weekdays
          return this.getMatchingWeekdaysLastYear(startDate, endDate);
        
        default:
          // Default to year over year
          return {
            from: new Date(startDate.getFullYear() - 1, startDate.getMonth(), startDate.getDate()),
            to: new Date(endDate.getFullYear() - 1, endDate.getMonth(), endDate.getDate())
          };
      }
    }
    
    /**
     * Calculate the difference in days between two dates
     */
    private calculateDaysDifference(startDate: Date, endDate: Date): number {
      const differenceMs = endDate.getTime() - startDate.getTime();
      return Math.round(differenceMs / (1000 * 60 * 60 * 24));
    }
    
    /**
     * Subtract months from a date, handling month boundaries
     */
    private subtractMonths(date: Date, months: number): Date {
      const result = new Date(date);
      
      // Get the current month and year
      let newMonth = result.getMonth() - months;
      let newYear = result.getFullYear();
      
      // Adjust year if needed
      while (newMonth < 0) {
        newMonth += 12;
        newYear -= 1;
      }
      
      result.setMonth(newMonth);
      result.setFullYear(newYear);
      
      // Handle month boundary issues (e.g., Jan 31 -> Feb 28)
      const originalDay = date.getDate();
      const newDay = result.getDate();
      
      if (newDay !== originalDay) {
        // This means we've wrapped around to the next month
        // Set to the last day of the intended month
        result.setDate(0);
      }
      
      return result;
    }
    
    /**
     * Get the date range for the same weekdays in the previous year
     */
    private getMatchingWeekdaysLastYear(startDate: Date, endDate: Date): { from: Date; to: Date } {
      const startWeekday = startDate.getDay();
      const endWeekday = endDate.getDay();
      
      // Get the date one year ago
      const startYearAgo = new Date(
        startDate.getFullYear() - 1,
        startDate.getMonth(),
        startDate.getDate()
      );
      
      // Find the nearest date with the same weekday
      const startMatching = this.findNearestMatchingWeekday(startYearAgo, startWeekday);
      
      // Calculate the duration
      const duration = this.calculateDaysDifference(startDate, endDate);
      
      // Calculate the end date
      const endMatching = new Date(startMatching.getTime() + duration * 24 * 60 * 60 * 1000);
      
      return {
        from: startMatching,
        to: endMatching
      };
    }
    
    /**
     * Find the nearest date with the same weekday
     */
    private findNearestMatchingWeekday(date: Date, targetWeekday: number): Date {
      const result = new Date(date);
      const currentWeekday = result.getDay();
      
      // Calculate days to adjust
      let daysToAdjust = targetWeekday - currentWeekday;
      
      // Ensure we're adjusting to the nearest matching weekday
      if (daysToAdjust > 3) {
        daysToAdjust -= 7;
      } else if (daysToAdjust < -3) {
        daysToAdjust += 7;
      }
      
      // Adjust the date
      result.setDate(result.getDate() + daysToAdjust);
      
      return result;
    }
  }
  
  export const dateService = new DateService();