// apps/server/src/modules/argos-v3/client-management/services/base.service.ts
import { argosPool } from '../../../../config/database';
import { RowDataPacket } from 'mysql2';
import type { OnboardingStatus } from '@argos/types';
import { log } from '../../../../utils/log';

export class BaseClientManagementService {
  /**
   * Update onboarding completion status
   */
  async updateOnboardingCompletion(websiteId: number, userId?: number): Promise<void> {
    try {
      const status = await this.getOnboardingStatus(websiteId);
      const isComplete = status.completionPercentage === 100;

      if (userId) {
        await argosPool.query(`
          UPDATE websites 
          SET onboarding_completed = ?, last_modified_at = NOW(6), last_modified_by = ?
          WHERE id = ?
        `, [isComplete ? 1 : 0, userId, websiteId]);
      } else {
        await argosPool.query(`
          UPDATE websites 
          SET onboarding_completed = ?, last_modified_at = NOW(6)
          WHERE id = ?
        `, [isComplete ? 1 : 0, websiteId]);
      }
    } catch (error) {
      log.error('client-management', 'Error updating onboarding completion:', error);
      throw error;
    }
  }

  /**
   * Update website last modified timestamp
   */
  async updateWebsiteLastModified(websiteId: number, userId?: number): Promise<void> {
    try {
      if (userId) {
        await argosPool.query(`
          UPDATE websites SET last_modified_at = NOW(6), last_modified_by = ? WHERE id = ?
        `, [userId, websiteId]);
      } else {
        await argosPool.query(`
          UPDATE websites SET last_modified_at = NOW(6) WHERE id = ?
        `, [websiteId]);
      }
    } catch (error) {
      log.error('client-management', 'Error updating website last modified:', error);
      throw error;
    }
  }

  /**
   * Update client last modified timestamp
   */
  async updateClientLastModified(clientRecordId: number, userId?: number): Promise<void> {
    try {
      if (userId) {
        await argosPool.query(`
          UPDATE clients SET last_modified_by = ? WHERE record_id = ?
        `, [userId, clientRecordId]);
      }
    } catch (error) {
      log.error('client-management', 'Error updating client last modified:', error);
      throw error;
    }
  }

  /**
   * Get onboarding status for a website
   */
  async getOnboardingStatus(websiteId: number): Promise<OnboardingStatus> {
    try {
      const [rows] = await argosPool.query<RowDataPacket[]>(`
        SELECT 
          w.seo_only as seo_only,
          w.name IS NOT NULL AND w.name != '' as has_name,
          w.domain IS NOT NULL AND w.domain != '' as has_domain,
          w.platform IS NOT NULL AND w.platform != '' as has_platform,
          COUNT(DISTINCT comp.id) > 0 as has_competitors,
          (COUNT(DISTINCT ga.id) + COUNT(DISTINCT ba.id)) > 0 as has_ads_accounts,
          (SELECT COUNT(*) FROM website_account_team wat
           WHERE wat.website_id = w.id
           AND wat.slack_channel_id IS NOT NULL
           AND wat.csm_slack_id IS NOT NULL) > 0 as has_account_team
        FROM websites w
        LEFT JOIN competitors comp ON comp.site_id = w.id
        LEFT JOIN google_accounts ga ON ga.site_id = w.id
        LEFT JOIN bing_accounts ba ON ba.site_id = w.id
        WHERE w.id = ?
        GROUP BY w.id, w.name, w.domain, w.platform, w.seo_only
      `, [websiteId]);
  
      if (rows.length === 0) {
        return {
          basicInfoComplete: false,
          competitorsComplete: false,
          adsAccountsComplete: false,
          budgetTargetsComplete: false,
          googleToolsComplete: false,
          accountTeamComplete: false,
          emailReportingComplete: false,
          seoOnly: false,
          totalSteps: 7,
          completionPercentage: 0
        };
      }
  
      const row = rows[0]!;
      // An SEO-only client runs no paid ads, so the two ads steps don't apply to
      // it. They are reported as null rather than false: "not applicable" is a
      // different thing from "not done yet", and only the latter is work.
      const seoOnly = Boolean(row.seo_only);
      const basicInfoComplete = row.has_name && row.has_domain && row.has_platform;
      const competitorsComplete = row.has_competitors;
      const adsAccountsComplete = seoOnly ? null : row.has_ads_accounts;
      const accountTeamComplete = row.has_account_team;

      // Check Google Tools - at least one must have actual data
      let googleToolsComplete = false;
      const [websiteRows] = await argosPool.query<RowDataPacket[]>(`
        SELECT ga4 FROM websites WHERE id = ?
      `, [websiteId]);
      
      const hasGA4 = websiteRows.length > 0 && websiteRows[0]?.ga4 && websiteRows[0].ga4.trim() !== '';
      
      const [gmcRows] = await argosPool.query<RowDataPacket[]>(`
        SELECT merchant_id FROM gmc_accounts WHERE site_id = ?
      `, [websiteId]);
      
      const hasGMC = gmcRows.length > 0 && gmcRows[0]?.merchant_id && gmcRows[0].merchant_id.trim() !== '';
      
      const [gscRows] = await argosPool.query<RowDataPacket[]>(`
        SELECT gsc_url FROM google_search_accounts WHERE site_id = ?
      `, [websiteId]);
      
      const hasGSC = gscRows.length > 0 && gscRows[0]?.gsc_url && gscRows[0].gsc_url.trim() !== '';
      
      googleToolsComplete = hasGA4 || hasGMC || hasGSC;

      // Check Email Reporting - either has no_reporting flag OR has meaningful data
      let emailReportingComplete = false;
      const [emailRows] = await argosPool.query<RowDataPacket[]>(`
        SELECT days, time, reporting_email, no_reporting FROM email_schedule WHERE website_id = ?
      `, [websiteId.toString()]);
      
      if (emailRows.length > 0) {
        const emailRow = emailRows[0]!;
        
        // If no_reporting is set, consider it complete
        if (emailRow.no_reporting) {
          emailReportingComplete = true;
        } else {
          // Otherwise check for meaningful data
          const hasDays = emailRow.days && emailRow.days.trim() !== '';
          const hasTime = emailRow.time && emailRow.time.trim() !== '';
          let hasEmails = false;
          
          if (emailRow.reporting_email) {
            try {
              const parsed = typeof emailRow.reporting_email === 'string' 
                ? JSON.parse(emailRow.reporting_email) 
                : emailRow.reporting_email;
              hasEmails = parsed.sem && Array.isArray(parsed.sem) && parsed.sem.length > 0;
            } catch (e) {
              hasEmails = false;
            }
          }
          
          emailReportingComplete = hasDays && hasTime && hasEmails;
        }
      }

      // Check Budget & Targets completion - ONLY TARGETS ARE REQUIRED
      let budgetTargetsComplete: boolean | null = false;

      if (seoOnly) {
        // Not applicable, so the account and target queries below are skipped.
        budgetTargetsComplete = null;
      } else {
        const [googleAccounts] = await argosPool.query<RowDataPacket[]>(`
          SELECT id FROM google_accounts WHERE site_id = ?
        `, [websiteId]);

        const [bingAccounts] = await argosPool.query<RowDataPacket[]>(`
          SELECT id FROM bing_accounts WHERE site_id = ?
        `, [websiteId]);

        const totalAccounts = googleAccounts.length + bingAccounts.length;

        if (totalAccounts === 0) {
          budgetTargetsComplete = false;
        } else {
          // Only check for targets - budgets are optional
          const [targetRows] = await argosPool.query<RowDataPacket[]>(`
            SELECT COUNT(DISTINCT tier_name) as target_count
            FROM reporting_targets
            WHERE site_id = ?
          `, [websiteId]);

          const hasTargets = targetRows[0]?.target_count > 0;

          if (hasTargets) {
            const [validTargets] = await argosPool.query<RowDataPacket[]>(`
              SELECT COUNT(*) as valid_count
              FROM reporting_targets
              WHERE site_id = ? AND target IS NOT NULL AND target != '' AND CAST(target AS DECIMAL(10,4)) > 0
            `, [websiteId]);

            budgetTargetsComplete = validTargets[0]?.valid_count > 0;
          } else {
            budgetTargetsComplete = false;
          }
        }
      }

      // Five steps for an SEO-only website, seven otherwise. The two that don't
      // apply are left out of the denominator as well as the numerator, so a
      // finished SEO-only website reads 100%, not 5 out of 7.
      const totalSteps = seoOnly ? 5 : 7;
      const completed = [
        basicInfoComplete,
        competitorsComplete,
        adsAccountsComplete,
        budgetTargetsComplete,
        googleToolsComplete,
        accountTeamComplete,
        emailReportingComplete,
      ].filter(Boolean).length;
      // Rounded because 100/7 summed seven times is not exactly 100, and
      // updateOnboardingCompletion compares this against 100 exactly.
      const completionPercentage = Math.round((completed / totalSteps) * 100);
  
      return {
        basicInfoComplete,
        competitorsComplete,
        adsAccountsComplete,
        budgetTargetsComplete,
        googleToolsComplete,
        accountTeamComplete,
        emailReportingComplete,
        seoOnly,
        totalSteps,
        completionPercentage
      };
    } catch (error) {
      log.error('client-management', 'Error getting onboarding status:', error);
      throw error;
    }
  }
}

export const baseClientManagementService = new BaseClientManagementService();