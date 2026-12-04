// apps/server/src/modules/sem/cos-trendlines/services/TargetService.ts
import { argosPool } from '../../../../config/database';
import { RowDataPacket } from 'mysql2/promise';
import { log } from '../../../../utils/log';

/**
 * Service for fetching COS target values from the database
 */
export class TargetService {
  private static instance: TargetService;

  private constructor() {}

  public static getInstance(): TargetService {
    if (!TargetService.instance) {
      TargetService.instance = new TargetService();
    }
    return TargetService.instance;
  }

  /**
   * Get COS target value for a specific label and website from reporting_targets table
   * @param websiteId The website ID to get targets for
   * @param label The label name (processed, without "reporting_" prefix)
   * @param startDate The start date of the range
   * @param endDate The end date of the range
   */
  public async getTargetValuesForLabel(
    websiteId: string | undefined,
    label: string,
    startDate: string,
    endDate: string
  ): Promise<{ date: string; target: number }[]> {
    try {
      // If no specific website is selected, return empty target
      if (!websiteId || websiteId === 'ALL') {
        return this.createEmptyTarget(startDate, endDate);
      }

      // Query the reporting_targets table for this website and label
      const query = `
        SELECT target
        FROM reporting_targets 
        WHERE site_id = ? AND tier_name = ?
        LIMIT 1
      `;

      const [rows] = await argosPool.query<RowDataPacket[]>(query, [websiteId, label]);

      let targetValue = 0;
      if (rows && rows.length > 0) {
        targetValue = parseFloat(rows[0]!.target) || 0;
      }

      // Create daily targets with the same value for all dates
      return this.createDailyTargets(targetValue, startDate, endDate);
    } catch (error) {
      log.error('cos-tredlines', 'Error fetching COS target values for label:', error);
      return this.createEmptyTarget(startDate, endDate);
    }
  }

  /**
   * Create daily targets with the same value for all dates
   */
  private createDailyTargets(targetValue: number, startDate: string, endDate: string): { date: string; target: number }[] {
    const result: { date: string; target: number }[] = [];
    const start = new Date(startDate);
    const end = new Date(endDate);

    for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
      result.push({
        date: d.toISOString().split('T')[0]!,
        target: targetValue
      });
    }

    return result;
  }

  /**
   * Legacy method for backward compatibility - uses tier names
   * @param websiteId The website ID to get targets for
   * @param tierName The tier name (e.g., 'COS Tier A', 'Brand')
   * @param startDate The start date of the range
   * @param endDate The end date of the range
   */
  public async getTargetValues(
    websiteId: string | undefined,
    tierName: string,
    startDate: string,
    endDate: string
  ): Promise<{ date: string; target: number }[]> {
    // For backward compatibility, just call the label method
    return this.getTargetValuesForLabel(websiteId, tierName, startDate, endDate);
  }

  /**
   * Create empty target array for the date range
   */
  private createEmptyTarget(startDate: string, endDate: string): { date: string; target: number }[] {
    const result: { date: string; target: number }[] = [];
    const start = new Date(startDate);
    const end = new Date(endDate);

    for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
      result.push({
        date: d.toISOString().split('T')[0]!,
        target: 0
      });
    }

    return result;
  }
}