// apps/server/src/modules/argos-v3/client-management/services/email-reporting.service.ts
import { argosPool } from '../../../../config/database';
import { RowDataPacket, ResultSetHeader } from 'mysql2';
import { baseClientManagementService } from './base.service';
import { log } from '../../../../utils/log';

interface EmailReportingData {
  days: string[];
  time: string;
  emails: string[];
  product_category: string;
  no_reporting?: boolean;
}

class EmailReportingService {
  /**
   * Get email reporting configuration for a website
   */
  async getEmailReporting(websiteId: number): Promise<EmailReportingData | null> {
    try {
      const [rows] = await argosPool.query<RowDataPacket[]>(`
        SELECT days, time, reporting_email, product_category, no_reporting
        FROM email_schedule
        WHERE website_id = ?
        LIMIT 1
      `, [websiteId.toString()]);

      if (rows.length === 0) {
        return null;
      }

      const row = rows[0]!;
      const daysArray = row.days ? row.days.split(',') : [];
      
      let emailsArray: string[] = [];
      if (row.reporting_email) {
        try {
          const parsed = typeof row.reporting_email === 'string' 
            ? JSON.parse(row.reporting_email) 
            : row.reporting_email;
          emailsArray = parsed.sem || [];
        } catch (e) {
          log.error('client-management', 'Error parsing reporting_email JSON:', e);
        }
      }

      return {
        days: daysArray,
        time: row.time || '',
        emails: emailsArray,
        product_category: row.product_category || '',
        no_reporting: row.no_reporting || false
      };
    } catch (error) {
      log.error('client-management', 'Error fetching email reporting:', error);
      throw error;
    }
  }

  /**
   * Save email reporting configuration for a website
   */
  async saveEmailReporting(websiteId: number, data: EmailReportingData): Promise<void> {
    try {
      // If no_reporting is true, save that flag but clear other data
      if (data.no_reporting) {
        const [existing] = await argosPool.query<RowDataPacket[]>(`
          SELECT id FROM email_schedule WHERE website_id = ?
        `, [websiteId.toString()]);

        if (existing.length > 0) {
          await argosPool.query(`
            UPDATE email_schedule
            SET days = '',
                time = '',
                reporting_email = NULL,
                product_category = '',
                no_reporting = 1
            WHERE website_id = ?
          `, [websiteId.toString()]);
        } else {
          await argosPool.query(`
            INSERT INTO email_schedule (website_id, report_type, days, time, reporting_email, product_category, no_reporting)
            VALUES (?, 'SEM', '', '', NULL, '', 1)
          `, [websiteId.toString()]);
        }
      } else {
        // Check if the data is meaningful (has days, time, and emails)
        const hasData = data.days.length > 0 && data.time && data.emails.length > 0;

        if (!hasData) {
          // Delete the record if data is empty/incomplete
          await argosPool.query(`
            DELETE FROM email_schedule WHERE website_id = ?
          `, [websiteId.toString()]);
        } else {
          // Save the data
          const daysString = data.days.join(',');
          const reportingEmailJson = JSON.stringify({ sem: data.emails });

          const [existing] = await argosPool.query<RowDataPacket[]>(`
            SELECT id FROM email_schedule WHERE website_id = ?
          `, [websiteId.toString()]);

          if (existing.length > 0) {
            await argosPool.query(`
              UPDATE email_schedule
              SET days = ?,
                  time = ?,
                  reporting_email = ?,
                  product_category = ?,
                  no_reporting = 0
              WHERE website_id = ?
            `, [
              daysString,
              data.time,
              reportingEmailJson,
              data.product_category,
              websiteId.toString()
            ]);
          } else {
            await argosPool.query(`
              INSERT INTO email_schedule (website_id, report_type, days, time, reporting_email, product_category, no_reporting)
              VALUES (?, 'SEM', ?, ?, ?, ?, 0)
            `, [
              websiteId.toString(),
              daysString,
              data.time,
              reportingEmailJson,
              data.product_category
            ]);
          }
        }
      }

      await baseClientManagementService.updateWebsiteLastModified(websiteId);
      await baseClientManagementService.updateOnboardingCompletion(websiteId);
    } catch (error) {
      log.error('client-management', 'Error saving email reporting:', error);
      throw error;
    }
  }
}

export const emailReportingService = new EmailReportingService();