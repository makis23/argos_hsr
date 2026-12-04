// apps/server/src/modules/dev-tools/engagement-reporting/service.ts
import { Resend } from 'resend';
import { argosPool } from '../../../config/database';
import { RowDataPacket } from 'mysql2/promise';
import env from '../../../config/env';
import type { EngagementSummary, EngagementPaginationInfo } from '@argos/types';
import { log } from '../../../utils/log';

interface EmailData {
  id: string;
  subject: string;
  to: string[];
  from: string;
  created_at: string;
  last_event: string;
}

interface EventData {
  id: string;
  email_id: string;
  type: string;
  created_at: string;
  data: any;
}

interface EngagementMetrics {
  id: string;
  subject: string;
  to: string[];
  from: string;
  created_at: string;
  last_event: string;
  opens: number;
  clicks: number;
  bounces: number;
  complaints: number;
  deliveries: number;
  thumbs_up: number;
  thumbs_down: number;
  total_opens: number;
  last_opened_at: string | null;
  last_clicked_at: string | null;
  feedback_status: 'positive' | 'negative' | 'none';
}

class EngagementReportingService {
  private resend: Resend;
  private lastResendCall: number = 0;
  private readonly RATE_LIMIT_DELAY = 500; // 500ms between calls (2 per second max)

  constructor() {
    this.resend = new Resend(env.RESEND_API_KEY);
  }

  /**
   *Helper function to format ISO date strings into a MySQL-compatible TIMESTAMP format.
   * @param isoDateString The date string in ISO 8601 format (e.g., "2025-09-25T01:19:17.924Z").
   * @returns A formatted string like "YYYY-MM-DD HH:MM:SS".
   */
  private formatToMySQLTimestamp(isoDateString: string): string {
    return new Date(isoDateString).toISOString().slice(0, 19).replace('T', ' ');
  }

  /**
   * Rate limited call to Resend API
   */
  private async callResendWithRateLimit<T>(apiCall: () => Promise<T>): Promise<T> {
    const now = Date.now();
    const timeSinceLastCall = now - this.lastResendCall;
    
    if (timeSinceLastCall < this.RATE_LIMIT_DELAY) {
      const waitTime = this.RATE_LIMIT_DELAY - timeSinceLastCall;
      log.info('EngagementReporting', `Rate limiting: waiting ${waitTime}ms`);
      await new Promise(resolve => setTimeout(resolve, waitTime));
    }
    
    this.lastResendCall = Date.now();
    return apiCall();
  }

  /**
   * Get engagement report - first try from database, then sync only if needed
   */
  async getEngagementReport(page: number = 1, limit: number = 50) {
    try {
      log.info('EngagementReporting', 'Fetching engagement report - always syncing from Resend');
  
      // Always sync from Resend to ensure we have the latest emails
      log.info('EngagementReporting', 'Syncing from Resend...');
      await this.syncFromResendSafely();
  
// Get metrics from database
const offset = (page - 1) * limit;
const [metricsRows] = await argosPool.query<RowDataPacket[]>(`
  SELECT 
    et.id,
    et.subject,
    et.recipient_email,
    et.sender_email,
    CONVERT_TZ(et.sent_date, '+00:00', '+00:00') as sent_date,
    et.status,
    COALESCE(open_counts.total_opens, 0) as total_opens,
    CASE WHEN latest_feedback.click_type = 'thumbs_up' THEN 1 ELSE 0 END as thumbs_up,
    CASE WHEN latest_feedback.click_type = 'thumbs_down' THEN 1 ELSE 0 END as thumbs_down,
    open_counts.last_opened_at,
    all_clicks.last_clicked_at
  FROM email_tracking et
  LEFT JOIN (
    SELECT 
      email_id,
      COUNT(*) as total_opens,
      MAX(opened_at) as last_opened_at
    FROM email_opens 
    GROUP BY email_id
  ) open_counts ON et.id = open_counts.email_id
  LEFT JOIN (
    SELECT 
      email_id,
      MAX(clicked_at) as last_clicked_at
    FROM email_clicks 
    GROUP BY email_id
  ) all_clicks ON et.id = all_clicks.email_id
  
  LEFT JOIN (
      SELECT
          ec.email_id,
          ec.click_type
      FROM email_clicks ec
      INNER JOIN (
          SELECT
              email_id,
              MAX(id) as max_id
          FROM email_clicks
          WHERE click_type IN ('thumbs_up', 'thumbs_down')
          GROUP BY email_id
      ) ec_max ON ec.id = ec_max.max_id
  ) latest_feedback ON et.id = latest_feedback.email_id
  
  ORDER BY et.sent_date DESC
  LIMIT ? OFFSET ?
`, [limit, offset]);







  
      // Get total count for pagination
      const [countRows] = await argosPool.query<RowDataPacket[]>(`
        SELECT COUNT(*) as count FROM email_tracking
      `);
      
      const totalItems = countRows[0]?.count || 0;
      const totalPages = Math.ceil(totalItems / limit);
  
     // Convert database rows to metrics
const metrics: EngagementMetrics[] = metricsRows.map(row => {
  // Convert MySQL TIMESTAMP to ISO string for frontend
  const sentDateISO = row.sent_date ? new Date(row.sent_date + 'Z').toISOString() : new Date().toISOString();
  const lastOpenedISO = row.last_opened_at ? new Date(row.last_opened_at + 'Z').toISOString() : null;
  const lastClickedISO = row.last_clicked_at ? new Date(row.last_clicked_at + 'Z').toISOString() : null;
  
  return {
    id: row.id,
    subject: row.subject || 'No Subject',
    to: [row.recipient_email],
    from: row.sender_email,
    created_at: sentDateISO,
    last_event: row.status,
    opens: row.total_opens > 0 ? 1 : 0,
    clicks: (row.thumbs_up + row.thumbs_down) > 0 ? 1 : 0,
    bounces: row.status === 'bounced' ? 1 : 0,
    complaints: row.status === 'complained' ? 1 : 0,
    deliveries: row.status === 'delivered' ? 1 : 0,
    thumbs_up: row.thumbs_up,
    thumbs_down: row.thumbs_down,
    total_opens: row.total_opens,
    last_opened_at: lastOpenedISO,
    last_clicked_at: lastClickedISO,
    feedback_status: row.thumbs_up > 0 ? 'positive' : row.thumbs_down > 0 ? 'negative' : 'none'
  };
});







      // Calculate summary from database
      const summary = await this.calculateSummaryFromDatabase();
  
      // Get recent events from database
      const events = await this.getRecentEventsFromDatabase(50);
  
      const pagination: EngagementPaginationInfo = {
        currentPage: page,
        totalPages,
        totalItems,
        itemsPerPage: limit
      };
  
      log.info('EngagementReporting', `Returning ${metrics.length} metrics from database`);
      return { metrics, summary, events, pagination };
  
    } catch (err) {
      log.error('EngagementReporting', 'Error fetching engagement report:', err);
      throw new Error('Failed to fetch engagement report');
    }
  }
  
  
  
  
  
  
  






  /**
   * Safely sync from Resend with rate limiting and error handling
   */
  private async syncFromResendSafely(): Promise<void> {
    try {
      log.info('EngagementReporting', 'Syncing from Resend with rate limiting');
      
      const result = await this.callResendWithRateLimit(async () => {
        return await this.resend.emails.list();
      });
      
      const { data, error } = result;
      
      if (error) {
        log.error('EngagementReporting', 'Resend API error:', error);
        return;
      }
  
      const emails = data?.data;
      if (!emails || emails.length === 0) {
        log.info('EngagementReporting', 'No emails found in Resend');
        return;
      }
  
      log.info('EngagementReporting', `Found ${emails.length} emails in Resend, syncing to database...`);
  
      // Store emails in database
      let syncedCount = 0;
      let errorCount = 0;
      
      for (const email of emails) {
        try {
          await this.storeEmailFromResend(email);
          syncedCount++;
        } catch (emailError) {
          log.error('EngagementReporting', `Error storing email ${email.id}:`, emailError);
          errorCount++;
        }
      }
  
      log.info('EngagementReporting', `Sync complete. Synced: ${syncedCount}, Errors: ${errorCount}`);
    } catch (error) {
      log.error('EngagementReporting', 'Error syncing from Resend:', error);
      // Don't throw - we can still work with database data
    }
  }
  
  
  
  
  
  
  

  /**
   * Store email from Resend data
   */

  private async storeEmailFromResend(email: any): Promise<void> {
    try {
      const recipient = Array.isArray(email.to) ? email.to[0] : email.to;
      const status = this.mapResendStatusToOurStatus(email.last_event);
      
      // Resend's created_at is in ISO format UTC (e.g., "2025-11-11T02:04:43.924Z")
      // We need to store this as-is in MySQL
      let sentDate: string;
      if (email.created_at) {
        // Just convert ISO to MySQL TIMESTAMP format, keep the UTC time
        const date = new Date(email.created_at);
        sentDate = date.toISOString().slice(0, 19).replace('T', ' ');
      } else {
        log.warn('EngagementReporting', `No created_at date for email ${email.id}, skipping`);
        return;
      }
      
      log.info('EngagementReporting', `Email ${email.id} - Resend UTC: ${email.created_at} -> MySQL: ${sentDate}`);
      
      await argosPool.query(`
        INSERT INTO email_tracking (id, subject, recipient_email, sender_email, sent_date, status, resend_email_id)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          subject = VALUES(subject),
          status = VALUES(status),
          sent_date = VALUES(sent_date),
          updated_at = NOW()
      `, [
        email.id, 
        email.subject || 'No Subject', 
        recipient, 
        email.from || '', 
        sentDate, 
        status,
        email.id
      ]);
      
      log.info('EngagementReporting', `Stored email ${email.id} - "${email.subject}"`);
      
    } catch (error) {
      log.error('EngagementReporting', 'Error storing email from Resend:', error);
      throw error;
    }
  }
  
  
  
  
  
  
  






  
  
  
  
  






  /**
   * Map Resend status to our status
   */
  private mapResendStatusToOurStatus(lastEvent: string): string {
    switch (lastEvent) {
      case 'delivered': return 'delivered';
      case 'bounced': return 'bounced';
      case 'complained': return 'complained';
      case 'opened': return 'delivered';
      case 'clicked': return 'delivered';
      default: return 'sent';
    }
  }

  /**
   * Calculate summary from database
   */
  private async calculateSummaryFromDatabase(): Promise<EngagementSummary> {
    try {
      const [summaryRows] = await argosPool.query<RowDataPacket[]>(`
        SELECT 
          COUNT(*) as totalEmails,
          SUM(CASE WHEN open_counts.total_opens > 0 THEN 1 ELSE 0 END) as emailsWithOpens,
          COALESCE(SUM(open_counts.total_opens), 0) as totalOpens,
          SUM(CASE WHEN click_counts.total_clicks > 0 THEN 1 ELSE 0 END) as emailsWithClicks,
          COALESCE(SUM(click_counts.total_clicks), 0) as totalClicks,
          SUM(CASE WHEN et.status = 'bounced' THEN 1 ELSE 0 END) as totalBounces,
          SUM(CASE WHEN et.status = 'complained' THEN 1 ELSE 0 END) as totalComplaints,
          SUM(CASE WHEN et.status = 'delivered' THEN 1 ELSE 0 END) as totalDeliveries,
          SUM(CASE WHEN latest_feedback.click_type = 'thumbs_up' THEN 1 ELSE 0 END) as thumbsUpCount,
          SUM(CASE WHEN latest_feedback.click_type = 'thumbs_down' THEN 1 ELSE 0 END) as thumbsDownCount
        FROM email_tracking et
        LEFT JOIN (
          SELECT 
            email_id,
            COUNT(*) as total_opens
          FROM email_opens 
          GROUP BY email_id
        ) open_counts ON et.id = open_counts.email_id
        LEFT JOIN (
          SELECT 
            email_id,
            COUNT(*) as total_clicks
          FROM email_clicks 
          GROUP BY email_id
        ) click_counts ON et.id = click_counts.email_id
        
       
        LEFT JOIN (
            SELECT
                ec.email_id,
                ec.click_type
            FROM email_clicks ec
            INNER JOIN (
                SELECT
                    email_id,
                    MAX(id) as max_id
                FROM email_clicks
                WHERE click_type IN ('thumbs_up', 'thumbs_down')
                GROUP BY email_id
            ) ec_max ON ec.id = ec_max.max_id
        ) latest_feedback ON et.id = latest_feedback.email_id
      `);

      const row = summaryRows[0];
      const totalEmails = row?.totalEmails || 0;
      const emailsWithOpens = row?.emailsWithOpens || 0;
      const totalOpens = row?.totalOpens || 0;
      const emailsWithClicks = row?.emailsWithClicks || 0;
      const totalClicks = row?.totalClicks || 0;
      const totalBounces = row?.totalBounces || 0;
      const totalComplaints = row?.totalComplaints || 0;
      const totalDeliveries = row?.totalDeliveries || 0;
      const thumbsUpCount = row?.thumbsUpCount || 0;
      const thumbsDownCount = row?.thumbsDownCount || 0;

      const openRate = totalEmails > 0 ? (emailsWithOpens / totalEmails) * 100 : 0;
      const clickRate = totalEmails > 0 ? (emailsWithClicks / totalEmails) * 100 : 0;
      const bounceRate = totalEmails > 0 ? (totalBounces / totalEmails) * 100 : 0;
      const feedbackRate = totalEmails > 0 ? ((thumbsUpCount + thumbsDownCount) / totalEmails) * 100 : 0;

      return {
        totalEmails,
        totalOpens,
        totalClicks,
        totalBounces,
        totalComplaints,
        totalDeliveries,
        openRate,
        clickRate,
        bounceRate,
        thumbsUpCount,
        thumbsDownCount,
        feedbackRate
      };
    } catch (error) {
      log.error('EngagementReporting', 'Error calculating summary:', error);
      return {
        totalEmails: 0, totalOpens: 0, totalClicks: 0, totalBounces: 0,
        totalComplaints: 0, totalDeliveries: 0, openRate: 0, clickRate: 0, bounceRate: 0,
        thumbsUpCount: 0, thumbsDownCount: 0, feedbackRate: 0
      };
    }
  }

  /**
   * Get recent events from database
   */
  private async getRecentEventsFromDatabase(limit: number): Promise<EventData[]> {
    try {
      const [eventRows] = await argosPool.query<RowDataPacket[]>(`
        SELECT 
          CONCAT('open_', eo.id) as id,
          eo.email_id,
          'email.opened' as type,
          eo.opened_at as created_at,
          et.subject,
          et.recipient_email as recipient,
          et.sender_email as sender,
          NULL as click_type,
          NULL as clicked_url
        FROM email_opens eo
        JOIN email_tracking et ON eo.email_id = et.id
        
        UNION ALL
        
        SELECT 
          CONCAT('click_', ec.id) as id,
          ec.email_id,
          'email.clicked' as type,
          ec.clicked_at as created_at,
          et.subject,
          et.recipient_email as recipient,
          et.sender_email as sender,
          ec.click_type,
          ec.clicked_url
        FROM email_clicks ec
        JOIN email_tracking et ON ec.email_id = et.id
        
        UNION ALL
        
        SELECT 
          CONCAT('bounce_', eb.id) as id,
          eb.email_id,
          'email.bounced' as type,
          eb.bounced_at as created_at,
          et.subject,
          et.recipient_email as recipient,
          et.sender_email as sender,
          NULL as click_type,
          NULL as clicked_url
        FROM email_bounces eb
        JOIN email_tracking et ON eb.email_id = et.id
        
        UNION ALL
        
        SELECT 
          CONCAT('email_', et.id) as id,
          et.id as email_id,
          CONCAT('email.', et.status) as type,
          et.sent_date as created_at,
          et.subject,
          et.recipient_email as recipient,
          et.sender_email as sender,
          NULL as click_type,
          NULL as clicked_url
        FROM email_tracking et
        
        ORDER BY created_at DESC
        LIMIT ?
      `, [limit]);
  
      return eventRows.map(row => {
        // Convert MySQL TIMESTAMP to ISO string
        const createdAtISO = row.created_at ? new Date(row.created_at + 'Z').toISOString() : new Date().toISOString();
        
        return {
          id: row.id,
          email_id: row.email_id,
          type: row.type,
          created_at: createdAtISO,
          data: {
            subject: row.subject,
            to: row.recipient,
            from: row.sender,
            ...(row.click_type && {
              click: {
                type: row.click_type,
                url: row.clicked_url || ''
              }
            })
          }
        };
      });
    } catch (error) {
      log.error('EngagementReporting', 'Error fetching recent events from database:', error);
      return [];
    }
  }






  // Webhook methods
  async storeEmailOpen(resendId: string, timestamp: string): Promise<void> {
    const emailId = await this.getEmailIdFromResendId(resendId);
    if (!emailId) return;

    try {
      const formattedTimestamp = this.formatToMySQLTimestamp(timestamp);
      await argosPool.query(`
        INSERT INTO email_opens (email_id, opened_at)
        VALUES (?, ?)
      `, [emailId, formattedTimestamp]);
      
      log.info('EngagementReporting', `Stored email open for internal ID: ${emailId}`);
    } catch (error) {
      log.error('EngagementReporting', `Error storing email open for internal ID ${emailId}:`, error);
    }
  }

  async storeEmailClick(resendId: string, url: string, timestamp: string): Promise<void> {
    const emailId = await this.getEmailIdFromResendId(resendId);
    if (!emailId) return;

    try {
      let clickType = 'website_link';
      if (url.includes('thumbs_up')) clickType = 'thumbs_up';
      if (url.includes('thumbs_down')) clickType = 'thumbs_down';
      
      const formattedTimestamp = this.formatToMySQLTimestamp(timestamp);
      
      await argosPool.query(`
        INSERT INTO email_clicks (email_id, click_type, clicked_url, clicked_at)
        VALUES (?, ?, ?, ?)
      `, [emailId, clickType, url, formattedTimestamp]);
      
      log.info('EngagementReporting', `Stored email click for internal ID: ${emailId} - ${clickType}`);
    } catch (error) {
      log.error('EngagementReporting', `Error storing email click for internal ID ${emailId}:`, error);
    }
  }

  async storeFeedbackClick(internalEmailId: string, url: string, timestamp: string): Promise<void> {
    if (!internalEmailId) return;

    try {
      let clickType = 'other';
      if (url.includes('thumbs_up')) clickType = 'thumbs_up';
      if (url.includes('thumbs_down')) clickType = 'thumbs_down';
      
      const formattedTimestamp = this.formatToMySQLTimestamp(timestamp);
      
      await argosPool.query(`
        INSERT INTO email_clicks (email_id, click_type, clicked_url, clicked_at)
        VALUES (?, ?, ?, ?)
      `, [internalEmailId, clickType, url, formattedTimestamp]);
      
      log.info('EngagementReporting', `Stored FEEDBACK click for internal ID: ${internalEmailId} - ${clickType}`);
    } catch (error) {
      log.error('EngagementReporting', `Error storing FEEDBACK click for internal ID ${internalEmailId}:`, error);
    }
  }

  async storeEmailBounce(resendId: string, bounceType: string, reason: string, timestamp: string): Promise<void> {
    const emailId = await this.getEmailIdFromResendId(resendId);
    if (!emailId) return;
    
    try {
      // const formattedTimestamp = this.formatToMySQLTimestamp(timestamp);
      // await argosPool.query(`
      //   INSERT INTO email_bounces (email_id, bounce_type, bounce_reason, bounced_at)
      //   VALUES (?, ?, ?, ?)
      // `, [emailId, bounceType, reason, formattedTimestamp]);
      
      log.info('EngagementReporting', `Stored email bounce for internal ID: ${emailId} - ${bounceType}`);
    } catch (error) {
      log.error('EngagementReporting', `Error storing email bounce for internal ID ${emailId}:`, error);
    }
  }

  async updateEmailStatus(resendId: string, status: string): Promise<void> {
    const emailId = await this.getEmailIdFromResendId(resendId);
    if (!emailId) return;

    try {
      await argosPool.query(`
        UPDATE email_tracking 
        SET status = ?, updated_at = NOW()
        WHERE id = ?
      `, [status, emailId]);
      
    } catch (error) {
      log.error('EngagementReporting', `Error updating email status for internal ID ${emailId}:`, error);
    }
  }

  async storeEmailSent(emailData: {
    id: string; // Our internal UUID
    resendId: string; // The ID from Resend's API response
    subject: string;
    recipient: string;
    sender: string;
  }): Promise<void> {
    try {
      // Use current timestamp as the sent date
      const sentDate = new Date().toISOString().slice(0, 19).replace('T', ' ');
      
      await argosPool.query(`
        INSERT INTO email_tracking (id, resend_email_id, subject, recipient_email, sender_email, sent_date, status)
        VALUES (?, ?, ?, ?, ?, ?, 'sent')
        ON DUPLICATE KEY UPDATE
          resend_email_id = VALUES(resend_email_id),
          subject = VALUES(subject),
          recipient_email = VALUES(recipient_email),
          sender_email = VALUES(sender_email),
          sent_date = VALUES(sent_date),
          updated_at = NOW()
      `, [emailData.id, emailData.resendId, emailData.subject, emailData.recipient, emailData.sender, sentDate]);
  
      log.info('EngagementReporting', `Stored email sent record: ${emailData.id} (Resend ID: ${emailData.resendId}) - Sent: ${sentDate}`);
    } catch (error) {
      log.error('EngagementReporting', 'Error storing email sent record:', error);
      throw error;
    }
  }
  
  
  
  
  
  
  


  /**
   * Helper to find our internal UUID using the ID from a Resend webhook.
   * @param resendId The email ID provided by Resend in webhook payloads.
   * @returns Our internal UUID for the email, or null if not found.
   */
  private async getEmailIdFromResendId(resendId: string): Promise<string | null> {
    try {
      const [rows] = await argosPool.query<RowDataPacket[]>(
        'SELECT id FROM email_tracking WHERE resend_email_id = ? LIMIT 1',
        [resendId]
      );
      if (rows.length > 0) {
        return rows[0]!.id;
      }
      log.warn('EngagementReporting', `Could not find internal ID for resend_id: ${resendId}`);
      return null;
    } catch (error) {
      log.error('EngagementReporting', `DB error looking up resend_id ${resendId}:`, error);
      return null;
    }
  }


}

export const engagementReportingService = new EngagementReportingService();