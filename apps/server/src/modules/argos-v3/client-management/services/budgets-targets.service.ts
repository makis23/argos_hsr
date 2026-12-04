// apps/server/src/modules/argos-v3/client-management/services/budgets-targets.service.ts
import { argosPool } from '../../../../config/database';
import { RowDataPacket } from 'mysql2';
import { baseClientManagementService } from './base.service';
import { log } from '../../../../utils/log';

/**
 * A COS target is optional. Empty, missing, non-numeric or zero all mean the segment
 * is exCOS — excluded from COS targeting — and are stored as NULL rather than '0',
 * so reports can tell "no target set" apart from a real target.
 *
 * Returns the trimmed original string for a real target, because the column is
 * varchar(255) and existing rows hold decimal strings like '0.2'.
 */
function normalizeTargetInput(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = String(raw).trim();
  if (trimmed === '') return null;
  const n = parseFloat(trimmed);
  return Number.isFinite(n) && n > 0 ? trimmed : null;
}

class BudgetsTargetsService {
  /**
   * Get monthly budgets for a website
   */
  async getMonthlyBudgets(websiteId: number): Promise<Array<{ month: string; amount: number }>> {
    try {
      const [rows] = await argosPool.query<RowDataPacket[]>(`
        SELECT DISTINCT month, budget_amount
        FROM account_monthly_budgets
        WHERE site_id = ?
        ORDER BY month
      `, [websiteId]);

      return rows.map(row => ({
        month: row.month,
        amount: parseFloat(row.budget_amount)
      }));
    } catch (error) {
      log.error('client-management', 'Error fetching monthly budgets:', error);
      throw error;
    }
  }

  /**
   * Save monthly budgets for a website
   */
  async saveMonthlyBudgets(websiteId: number, budgets: Array<{ month: string; amount: number }>): Promise<void> {
    try {
      const [googleAccounts] = await argosPool.query<RowDataPacket[]>(`
        SELECT id FROM google_accounts WHERE site_id = ?
      `, [websiteId]);

      const [bingAccounts] = await argosPool.query<RowDataPacket[]>(`
        SELECT id FROM bing_accounts WHERE site_id = ?
      `, [websiteId]);

      await argosPool.query(`
        DELETE FROM account_monthly_budgets WHERE site_id = ?
      `, [websiteId]);

      for (const budget of budgets) {
        for (const account of googleAccounts) {
          await argosPool.query(`
            INSERT INTO account_monthly_budgets (account_id, channel, site_id, month, budget_amount)
            VALUES (?, 'google', ?, ?, ?)
          `, [account.id.toString(), websiteId, budget.month, budget.amount]);
        }

        for (const account of bingAccounts) {
          await argosPool.query(`
            INSERT INTO account_monthly_budgets (account_id, channel, site_id, month, budget_amount)
            VALUES (?, 'microsoft', ?, ?, ?)
          `, [account.id.toString(), websiteId, budget.month, budget.amount]);
        }
      }

      await baseClientManagementService.updateWebsiteLastModified(websiteId);
      await baseClientManagementService.updateOnboardingCompletion(websiteId);
    } catch (error) {
      log.error('client-management', 'Error saving monthly budgets:', error);
      throw error;
    }
  }

  /**
   * Get monthly budgets by account for a website
   */
  async getMonthlyBudgetsByAccount(websiteId: number): Promise<Array<{ account_id: string; channel: 'google' | 'microsoft'; month: string; amount: number }>> {
    try {
      const [rows] = await argosPool.query<RowDataPacket[]>(`
        SELECT account_id, channel, month, budget_amount
        FROM account_monthly_budgets
        WHERE site_id = ?
        ORDER BY channel, account_id, month
      `, [websiteId]);

      return rows.map(row => ({
        account_id: row.account_id,
        channel: row.channel,
        month: row.month,
        amount: parseFloat(row.budget_amount)
      }));
    } catch (error) {
      log.error('client-management', 'Error fetching monthly budgets by account:', error);
      throw error;
    }
  }

  /**
   * Save monthly budgets by account for a website
   */
  async saveMonthlyBudgetsByAccount(websiteId: number, budgets: Array<{ account_id: string; channel: 'google' | 'microsoft'; month: string; amount: number }>): Promise<void> {
    try {
      await argosPool.query(`
        DELETE FROM account_monthly_budgets WHERE site_id = ?
      `, [websiteId]);

      for (const budget of budgets) {
        await argosPool.query(`
          INSERT INTO account_monthly_budgets (account_id, channel, site_id, month, budget_amount)
          VALUES (?, ?, ?, ?, ?)
        `, [budget.account_id, budget.channel, websiteId, budget.month, budget.amount]);
      }

      await baseClientManagementService.updateWebsiteLastModified(websiteId);
      // Force re-check of onboarding completion
      await baseClientManagementService.updateOnboardingCompletion(websiteId);
    } catch (error) {
      log.error('client-management', 'Error saving monthly budgets by account:', error);
      throw error;
    }
  }

  /**
   * Get reporting labels for a website
   */
  async getReportingLabels(websiteId: number): Promise<Array<{ label: string; channel: 'google' | 'microsoft' }>> {
    try {
      const labels: Array<{ label: string; channel: 'google' | 'microsoft' }> = [];
      const labelSet = new Set<string>();

      const [googleAccounts] = await argosPool.query<RowDataPacket[]>(`
        SELECT id FROM google_accounts WHERE site_id = ?
      `, [websiteId]);

      const [bingAccounts] = await argosPool.query<RowDataPacket[]>(`
        SELECT id FROM bing_accounts WHERE site_id = ?
      `, [websiteId]);

      const [existingTargets] = await argosPool.query<RowDataPacket[]>(`
        SELECT DISTINCT tier_name 
        FROM reporting_targets 
        WHERE site_id = ?
      `, [websiteId]);

      if (existingTargets.length > 0) {
        for (const target of existingTargets) {
          if (!labelSet.has(target.tier_name)) {
            labelSet.add(target.tier_name);
            if (googleAccounts.length > 0) {
              labels.push({ label: target.tier_name, channel: 'google' });
            }
            if (bingAccounts.length > 0 && !labels.some(l => l.label === target.tier_name)) {
              labels.push({ label: target.tier_name, channel: 'microsoft' });
            }
          }
        }
      }

      return labels;
    } catch (error) {
      log.error('client-management', 'Error fetching reporting labels:', error);
      throw error;
    }
  }

  /**
   * Get reporting targets for a website
   */
  async getReportingTargets(websiteId: number): Promise<Array<{ tier_name: string; target: string | null; channel: string }>> {
    try {
      const [googleAccounts] = await argosPool.query<RowDataPacket[]>(`
        SELECT id FROM google_accounts WHERE site_id = ?
      `, [websiteId]);

      const [bingAccounts] = await argosPool.query<RowDataPacket[]>(`
        SELECT id FROM bing_accounts WHERE site_id = ?
      `, [websiteId]);

      const [rows] = await argosPool.query<RowDataPacket[]>(`
        SELECT tier_name, target
        FROM reporting_targets
        WHERE site_id = ?
      `, [websiteId]);

      const targets: Array<{ tier_name: string; target: string | null; channel: string }> = [];

      for (const row of rows) {
        if (googleAccounts.length > 0) {
          targets.push({
            tier_name: row.tier_name,
            target: row.target,
            channel: 'google'
          });
        }
        if (bingAccounts.length > 0) {
          targets.push({
            tier_name: row.tier_name,
            target: row.target,
            channel: 'microsoft'
          });
        }
      }

      return targets;
    } catch (error) {
      log.error('client-management', 'Error fetching reporting targets:', error);
      throw error;
    }
  }

  /**
   * Save reporting targets for a website
   */
  async saveReportingTargets(websiteId: number, targets: Array<{ tier_name: string; target: string | null; channel: string }>): Promise<void> {
    try {
      await argosPool.query(`
        DELETE FROM reporting_targets WHERE site_id = ?
      `, [websiteId]);

      const targetMap = new Map<string, string | null>();

      for (const target of targets) {
        if (!targetMap.has(target.tier_name)) {
          targetMap.set(target.tier_name, normalizeTargetInput(target.target));
        }
      }

      for (const [tier_name, target] of targetMap.entries()) {
        await argosPool.query(`
          INSERT INTO reporting_targets (site_id, tier_name, target)
          VALUES (?, ?, ?)
        `, [websiteId, tier_name, target]);
      }

      await baseClientManagementService.updateWebsiteLastModified(websiteId);
      // Force re-check of onboarding completion
      await baseClientManagementService.updateOnboardingCompletion(websiteId);
    } catch (error) {
      log.error('client-management', 'Error saving reporting targets:', error);
      throw error;
    }
  }
}

export const budgetsTargetsService = new BudgetsTargetsService();