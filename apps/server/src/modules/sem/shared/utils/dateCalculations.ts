// apps/server/src/modules/sem/shared/utils/dateCalculations.ts

/**
 * Utility functions for date calculations and comparisons
 */
export class DateCalculationsUtils {
    /**
     * Get comparison dates based on date range and comparison type
     */
    public static getComparisonDates(dateRange: { from: Date; to: Date }, comparisonType: string) {
      const msPerDay = 24 * 60 * 60 * 1000;
  
      const daysDiff = Math.floor((dateRange.to.getTime() - dateRange.from.getTime()) / msPerDay) + 1;
      let compStartDate = new Date(dateRange.from);
      let compEndDate = new Date(dateRange.to);
  
      switch (comparisonType) {
        case 'Year over Year':
          compEndDate.setFullYear(compEndDate.getFullYear() - 1);
          compStartDate = new Date(compEndDate.getTime() - (daysDiff - 1) * msPerDay);
          break;
  
        case 'Month over Month':
          {
            const currentEndMonth = new Date(dateRange.to.getFullYear(), dateRange.to.getMonth(), 1);
            const offsetStart = Math.floor(
              (currentEndMonth.getTime() - dateRange.from.getTime()) / msPerDay,
            );
            const offsetEnd = Math.floor(
              (dateRange.to.getTime() - currentEndMonth.getTime()) / msPerDay,
            );
  
            const previousEndMonth = new Date(
              dateRange.to.getFullYear(),
              dateRange.to.getMonth() - 1,
              1,
            );
            compStartDate = new Date(previousEndMonth.getTime() - offsetStart * msPerDay);
            compEndDate = new Date(previousEndMonth.getTime() + offsetEnd * msPerDay);
          }
          break;
        case 'Week over Week':
          compStartDate.setDate(compStartDate.getDate() - 7);
          compEndDate.setDate(compEndDate.getDate() - 7);
          break;
  
        case 'Two Years Ago':
          compEndDate.setFullYear(compEndDate.getFullYear() - 2);
          compStartDate = new Date(compEndDate.getTime() - (daysDiff - 1) * msPerDay);
          break;
  
        case 'Previous Period':
          {
            const rangeLength =
              Math.floor((dateRange.to.getTime() - dateRange.from.getTime()) / msPerDay) + 1;
            const prevEnd = new Date(dateRange.from.getTime() - msPerDay);
            const prevStart = new Date(prevEnd.getTime() - (rangeLength - 1) * msPerDay);
            compStartDate = prevStart;
            compEndDate = prevEnd;
          }
          break;
  
        case 'Year over Year (Matching Weekday)':
          {
            const getThanksgiving = (year: number) => {
              const nov1 = new Date(year, 10, 1);
              const dayOfWeek = nov1.getDay();
              const offset = dayOfWeek <= 4 ? 4 - dayOfWeek : 11 - dayOfWeek;
              const firstThursday = new Date(nov1.getTime() + offset * msPerDay);
              return new Date(firstThursday.getTime() + 21 * msPerDay);
            };
            const currentYear = dateRange.to.getFullYear();
            const currentThanksgiving = getThanksgiving(currentYear);
            const offsetFromThanksgiving = Math.floor(
              (dateRange.to.getTime() - currentThanksgiving.getTime()) / msPerDay,
            );
            const previousThanksgiving = getThanksgiving(currentYear - 1);
            compEndDate = new Date(
              previousThanksgiving.getTime() + offsetFromThanksgiving * msPerDay,
            );
            compStartDate = new Date(compEndDate.getTime() - (daysDiff - 1) * msPerDay);
          }
          break;
  
        default:
          throw new Error('Invalid comparison type');
      }
  
      return { compStartDate, compEndDate };
    }
  
    /**
     * Format date to YYYY-MM-DD string
     */
    public static formatDate(date: Date): string {
      const yyyy = date.getFullYear();
      const mm = String(date.getMonth() + 1).padStart(2, '0');
      const dd = String(date.getDate()).padStart(2, '0');
      return `${yyyy}-${mm}-${dd}`;
    }
  
    /**
     * Get day difference from current date
     */
    public static getDayDiff(date: Date): number {
      const msInDay = 24 * 60 * 60 * 1000;
      return Math.floor((Date.now() - date.getTime()) / msInDay);
    }
  
    /**
     * Calculate days difference between two dates
     */
    public static calculateDaysDifference(startDate: Date, endDate: Date): number {
      const differenceMs = endDate.getTime() - startDate.getTime();
      return Math.round(differenceMs / (1000 * 60 * 60 * 24));
    }
  
    /**
     * Get comparison date range using dateService logic
     */
    public static getComparisonDateRange(
      startDate: Date,
      endDate: Date,
      comparisonType: string
    ): { from: Date; to: Date } {
      const duration = this.calculateDaysDifference(startDate, endDate);
      
      switch (comparisonType) {
        case 'year':
          return {
            from: new Date(startDate.getFullYear() - 1, startDate.getMonth(), startDate.getDate()),
            to: new Date(endDate.getFullYear() - 1, endDate.getMonth(), endDate.getDate())
          };
        
        case 'two_years':
          return {
            from: new Date(startDate.getFullYear() - 2, startDate.getMonth(), startDate.getDate()),
            to: new Date(endDate.getFullYear() - 2, endDate.getMonth(), endDate.getDate())
          };
        
        case 'month':
          return {
            from: this.subtractMonths(startDate, 1),
            to: this.subtractMonths(endDate, 1)
          };
        
        case 'week':
          return {
            from: new Date(startDate.getTime() - 7 * 24 * 60 * 60 * 1000),
            to: new Date(endDate.getTime() - 7 * 24 * 60 * 60 * 1000)
          };
        
        case 'prev_period':
          return {
            from: new Date(startDate.getTime() - duration * 24 * 60 * 60 * 1000),
            to: new Date(startDate.getTime() - 1 * 24 * 60 * 60 * 1000)
          };
        
        default:
          return {
            from: new Date(startDate.getFullYear() - 1, startDate.getMonth(), startDate.getDate()),
            to: new Date(endDate.getFullYear() - 1, endDate.getMonth(), endDate.getDate())
          };
      }
    }
  
    /**
     * Subtract months from a date, handling month boundaries
     */
    private static subtractMonths(date: Date, months: number): Date {
      const result = new Date(date);
      
      let newMonth = result.getMonth() - months;
      let newYear = result.getFullYear();
      
      while (newMonth < 0) {
        newMonth += 12;
        newYear -= 1;
      }
      
      result.setMonth(newMonth);
      result.setFullYear(newYear);
      
      const originalDay = date.getDate();
      const newDay = result.getDate();
      
      if (newDay !== originalDay) {
        result.setDate(0);
      }
      
      return result;
    }
  }