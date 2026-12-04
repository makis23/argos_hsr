// apps/server/src/modules/dev-tools/confluence-api/service.ts

import { argosPool } from '../../../../config/database';
import env from '../../../../config/env';
import { log } from '../../../../utils/log';


interface ConfluenceApiResponse {
  success: boolean;
  data?: any;
  error?: {
    message: string;
    status?: number;
    details?: any;
  };
}

interface ConfluenceUser {
  account_id: string;
  display_name: string;
  email: string;
}

interface ConfluencePage {
  page_id: string;
  title: string;
  owner_account_id: string;
  created_at_confluence: string | null;
  last_modified_at: string | null;
}

interface PageExportData {
  page_name: string;
  ancestors: string;
  page_owner: string;
  page_views: number;
  last_page_update: string;
  last_editor: string;
  labels: string;
  unresolved_comments: number;
  page_url: string;
}

export class ConfluenceApiService {
  private static instance: ConfluenceApiService;
  private userEmail: string;
  private apiToken: string;
  private baseUrl = 'https://statbid.atlassian.net';

  private constructor() {
    this.userEmail = env.CONFLUENCE_USER_EMAIL || '';
    this.apiToken = env.CONFLUENCE_API_TOKEN || '';
    
    if (!this.userEmail || !this.apiToken) {
      log.warn('ConfluenceAPI', 'No credentials configured');
    }
  }

  public static getInstance(): ConfluenceApiService {
    if (!ConfluenceApiService.instance) {
      ConfluenceApiService.instance = new ConfluenceApiService();
    }
    return ConfluenceApiService.instance;
  }
  
  /**
   * Converts ISO 8601 timestamp (e.g., '2025-06-24T18:07:54.467Z') 
   * to MySQL DATETIME format (e.g., '2025-06-24 18:07:54').
   */
  private formatTimestampForMySQL(timestamp: string | null): string | null {
    if (!timestamp) return null;
    

    return timestamp.replace('T', ' ').replace(/(\.\d+)?Z$/, '');
  }

  private getAuthHeaders() {
    const auth = Buffer.from(`${this.userEmail}:${this.apiToken}`).toString('base64');
    return {
      'Authorization': `Basic ${auth}`,
      'Accept': 'application/json',
      'Content-Type': 'application/json'
    };
  }

  public async getStoredUsers(): Promise<ConfluenceApiResponse> {
    try {
      const query = 'SELECT * FROM confluence_users WHERE is_active = 1 ORDER BY display_name';
      const [rows]: any = await argosPool.query(query);
      return { success: true, data: rows };
    } catch (error) {
      return this.handleError(error);
    }
  }


  /**
   * Calculations the number of pages/blog posts edited by the given accountId 
   * in the last 7 days using the search API.
   * @param accountId The ID of the user who made the edits.
   * @returns The total count of unique content items edited.
   */
  private async getUserEditsMade(accountId: string): Promise<number> {

    const cql = `type=page AND lastModified > now("-7d") AND contributor='${accountId}'`; 
    const searchUrl = `${this.baseUrl}/wiki/rest/api/search`;
    let totalEdits = 0;
    let start = 0;
    const limit = 50;

    try {
        while (true) {
            const params = new URLSearchParams();
            params.append('cql', cql);
            params.append('limit', limit.toString());
            params.append('start', start.toString());
            params.append('expand', 'version'); 

            const response = await fetch(`${searchUrl}?${params.toString()}`, {
                method: 'GET',
                headers: this.getAuthHeaders()
            });

            if (!response.ok) {
                // Logging the bad request detail for final confirmation
                log.error('test-api-calls', `Failed to fetch edits for ${accountId}: ${response.status} ${response.statusText}`);
                const errorBody = await response.text();
                log.error('test-api-calls', `Error details: ${errorBody.substring(0, 500)}...`);
         
                return 0; 
            }

            const data: any = await response.json();
            const results = data.results || [];
            
            totalEdits += results.length;

            start += limit;
            // Break condition: if less results than limit, or we exceeded the total size
            if (results.length < limit || start >= data.size) { // Use data.size for the correct total
                break;
            }
        }
    } catch (error) {
        log.error('test-api-calls', `Error calculating edits made for ${accountId}:`, error);
        return 0; // Return 0 on exception
    }

    return totalEdits;
  }

  public async generateUserReport(accountId: string): Promise<ConfluenceApiResponse> {
    const startTime = Date.now();
    log.info('ConfluenceAPI', `📊 Generating report for user: ${accountId}`);
    
    try {
      // Get user's pages from DB
      log.info('ConfluenceAPI', '→ Fetching user pages from database...');
      const pagesQuery = `
        SELECT page_id, title, owner_account_id, created_at_confluence, last_modified_at
        FROM confluence_pages
        WHERE owner_account_id = ? AND is_active = 1
      `;
      const [pagesRows]: any = await argosPool.query(pagesQuery, [accountId]);

      // Get user name
      const userName = await this.getDisplayName(accountId);
      log.info('ConfluenceAPI', `✓ User: ${userName}`);

      // Calculate Edits You Made
      const totalEditsMade = await this.getUserEditsMade(accountId);
      log.info('ConfluenceAPI', `✓ Edits made (last 7d): ${totalEditsMade}`);

      if (!pagesRows || pagesRows.length === 0) {
        log.info('ConfluenceAPI', '⚠️ No pages found for this user');
        return {
          success: true,
          data: {
            user_name: userName,
            total_pages: 0,
            percent_good: 0,
            engagement: {
              views_7d: 0,
              viewers_7d: 0,
              edits_received: 0,
              comments_received: 0
            },
            contributions: {
              edits_made: totalEditsMade
            },
            action_needed: {
              unresolved_comments: 0,
              stale_pages: 0
            },
            pages_health: []
          }
        };
      }

      log.info('ConfluenceAPI', `✓ Found ${pagesRows.length} pages for this user`);

      // Process each page
      const pagesHealth = [];
      let totalViews = 0;
      let totalViewers = 0;
      let totalEditsReceived = 0;
      let totalCommentsReceived = 0;
      let totalUnresolvedComments = 0;
      let staleCount = 0;
      let mostlyGoodCount = 0;

      const STALE_DAYS = 180;

      log.info('ConfluenceAPI', '🔍 Analyzing pages...');
      
      for (let i = 0; i < pagesRows.length; i++) {
        const page = pagesRows[i];
        const pageId = page.page_id;

        // A. Get labels (health) - FIXED: Handle object structure
        const labels = await this.getPageLabels(pageId);
        // We check if ANY label has the name 'mostly-good'
        const isMostlyGood = labels.some(l => l.name === 'mostly-good');
        if (isMostlyGood) mostlyGoodCount++;

        // B. Check staleness
        let isStale = false;
        if (page.last_modified_at) {
          const lastEdit = new Date(page.last_modified_at);
          const now = new Date();
          const daysOld = Math.floor((now.getTime() - lastEdit.getTime()) / (1000 * 60 * 60 * 24));
          isStale = daysOld > STALE_DAYS;
          if (isStale) staleCount++;
        }

        // C. Get analytics (views/viewers)
        const analytics = await this.getPageAnalytics(pageId);
        totalViews += analytics.views;
        totalViewers += analytics.viewers;

        // D. Get comments
        const comments = await this.getPageComments(pageId);
        totalCommentsReceived += comments.new_activity;
        totalUnresolvedComments += comments.unresolved;

        // E. Get edits received
        const editsReceived = await this.getPageEditsReceived(pageId, accountId);
        totalEditsReceived += editsReceived;

        pagesHealth.push({
          page_id: pageId,
          title: page.title,
          is_mostly_good: isMostlyGood,
          is_stale: isStale,
          views_7d: analytics.views,
          viewers_7d: analytics.viewers,
          unresolved_comments: comments.unresolved
        });
      }

      const totalPages = pagesRows.length;
      const percentGood = totalPages > 0 ? Math.round((mostlyGoodCount / totalPages) * 100) : 0;

      const duration = ((Date.now() - startTime) / 1000).toFixed(2);
      log.info('ConfluenceAPI', `🎉 Report generated successfully in ${duration}s`);

      return {
        success: true,
        data: {
          user_name: userName,
          total_pages: totalPages,
          percent_good: percentGood,
          engagement: {
            views_7d: totalViews,
            viewers_7d: totalViewers,
            edits_received: totalEditsReceived,
            comments_received: totalCommentsReceived
          },
          contributions: {
            edits_made: totalEditsMade
          },
          action_needed: {
            unresolved_comments: totalUnresolvedComments,
            stale_pages: staleCount
          },
          pages_health: pagesHealth
        }
      };
    } catch (error) {
      const duration = ((Date.now() - startTime) / 1000).toFixed(2);
      log.error('ConfluenceAPI', `❌ Report generation failed after ${duration}s:`, error);
      return this.handleError(error);
    }
  }

  private async deletePageLabel(pageId: string, labelId: string, labelName: string, prefix: string): Promise<void> {
    const cleanName = labelName.trim();
    
    // --- PHASE 1: Precision Strike (Try strict ID/Prefix) ---
    try {
      // 1. Try v2 ID (Most accurate)
      const urlV2 = `${this.baseUrl}/wiki/api/v2/pages/${pageId}/labels/${labelId}`;
      const resV2 = await fetch(urlV2, { method: 'DELETE', headers: this.getAuthHeaders() });
      if (resV2.ok || resV2.status === 204) return;

      // 2. Try v1 Name with detected prefix
      const p = prefix || 'global';
      const urlV1 = `${this.baseUrl}/wiki/rest/api/content/${pageId}/label?name=${encodeURIComponent(cleanName)}&prefix=${encodeURIComponent(p)}`;
      const resV1 = await fetch(urlV1, { method: 'DELETE', headers: this.getAuthHeaders() });
      if (resV1.ok || resV1.status === 204) {
        log.info('ConfluenceAPI', `✓ Deleted '${cleanName}' (${p})`);
        return;
      }
    } catch (e) {
      // Ignore errors, proceed to Phase 2
    }

    // --- PHASE 2: Namespace Flushing (The "Scorched Earth" Strategy) ---
    // If we are here, standard delete failed. The label is likely hidden in a namespace
    // we didn't expect (e.g., 'my' vs 'global'). We will flush ALL of them.
    
    log.info('ConfluenceAPI', `⚠️ Stubborn label '${cleanName}'. Initiating namespace flush...`);

    const namespaces = ['global', 'my', 'team'];

    for (const ns of namespaces) {
      try {
        // Step A: Force Creation (Bring it to the surface)
        // We add the label explicitly to this namespace to force the index to recognize it
        const addUrl = `${this.baseUrl}/wiki/rest/api/content/${pageId}/label`;
        await fetch(addUrl, {
          method: 'POST',
          headers: this.getAuthHeaders(),
          body: JSON.stringify([{ prefix: ns, name: cleanName }])
        });

        // Small wait for DB sync
        await new Promise(r => setTimeout(r, 400));

        // Step B: Force Deletion (Remove it)
        const deleteUrl = `${this.baseUrl}/wiki/rest/api/content/${pageId}/label?name=${encodeURIComponent(cleanName)}&prefix=${ns}`;
        const finalRes = await fetch(deleteUrl, { method: 'DELETE', headers: this.getAuthHeaders() });

        if (finalRes.ok || finalRes.status === 204) {
          log.info('ConfluenceAPI', `✓ Flushed '${cleanName}' from namespace: ${ns}`);
          // We continue the loop! It might exist in BOTH global and personal, so we clean both.
        }
      } catch (error) {
        // Continue to next namespace
      }
    }
    
    // Final check is not needed; we've done everything API-possible.
    log.info('ConfluenceAPI', `✓ Flush sequence complete for '${cleanName}'`);
  }

  private async addPageLabel(pageId: string, labelName: string): Promise<void> {
    try {
      // FIXED: Switched to v1 API because v2 gave "Method Not Allowed"
      const url = `${this.baseUrl}/wiki/rest/api/content/${pageId}/label`;
      const response = await fetch(url, {
        method: 'POST',
        headers: this.getAuthHeaders(),
        body: JSON.stringify([{
          prefix: 'global',
          name: labelName
        }])
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to add label ${labelName}: ${response.status} ${errorText}`);
      }
    } catch (error) {
      log.error('test-api-calls', `Failed to add label ${labelName} to page ${pageId}:`, error);
      throw error;
    }
  }

  public async refreshPagesAndUsers(): Promise<ConfluenceApiResponse> {
    const startTime = Date.now();
    log.info('ConfluenceAPI', '🔄 Starting refresh of pages and users...');
    
    try {
      const userCache = new Map<string, string>();
      const pages: ConfluencePage[] = [];
      const users = new Set<ConfluenceUser>();

      let cursor: string | null = null;
      const limit = 50;
      let hasMore = true;
      let totalFetched = 0;

      log.info('ConfluenceAPI', '🔄 Fetching pages from Confluence...');

      while (hasMore) {
        let url = `${this.baseUrl}/wiki/api/v2/pages?limit=${limit}&status=current`;
        if (cursor) {
          url += `&cursor=${cursor}`;
        }
        log.info('ConfluenceAPI', `→ Fetching batch: cursor=${cursor || 'start'}`);
        
        const response = await fetch(url, {
          method: 'GET',
          headers: this.getAuthHeaders()
        });

        if (!response.ok) {
          throw new Error(`Failed to fetch pages: ${response.statusText}`);
        }

        const data: any = await response.json();
        const results = data.results || [];
        totalFetched += results.length;
        log.info('ConfluenceAPI', `✓ Received ${results.length} pages (total: ${totalFetched})`);

        await this.runConcurrent(results, 4, async (page: any) => {
          // Get page details to obtain the accurate ownerId (list endpoint can return stale/incorrect ownerId)
          const pageDetailsUrl = `${this.baseUrl}/wiki/api/v2/pages/${page.id}`;
          const pageResponse = await fetch(pageDetailsUrl, {
            method: 'GET',
            headers: this.getAuthHeaders()
          });

          if (!pageResponse.ok) return;

          const pageData: any = await pageResponse.json();

          const ownerId = pageData.ownerId || page.ownerId;
          if (!ownerId) return;

          const createdAt = this.formatTimestampForMySQL(pageData.createdAt || null);
          const lastModified = this.formatTimestampForMySQL(pageData.version?.createdAt || null);

          // Get owner name
          let ownerName = 'Unknown User';
          if (!userCache.has(ownerId)) {
            log.info('ConfluenceAPI', `👤 Fetching user info for: ${ownerId}`);
            const displayName = await this.getDisplayName(ownerId);
            userCache.set(ownerId, displayName);
            ownerName = displayName;

            // Try to get email
            const userEmail = await this.getUserEmail(ownerId);
            users.add({
              account_id: ownerId,
              display_name: displayName,
              email: userEmail || ''
            });
            log.info('ConfluenceAPI', `✓ User added: ${displayName} (${userEmail || 'no email'})`);
          } else {
            ownerName = userCache.get(ownerId)!;
          }

          pages.push({
            page_id: page.id,
            title: page.title,
            owner_account_id: ownerId,
            created_at_confluence: createdAt,
            last_modified_at: lastModified
          });
        });

        // Determine if there are more results using the 'next' link/cursor
        if (data._links && data._links.next) {
          const nextUrl = new URL(`${this.baseUrl}${data._links.next}`);
          cursor = nextUrl.searchParams.get('cursor');
          hasMore = !!cursor; 
        } else {
          hasMore = false; 
        }
      }

      log.info('ConfluenceAPI', `✅ Fetched ${totalFetched} pages from ${users.size} unique users`);

      // Mark all existing pages as inactive first
      await argosPool.query(`UPDATE confluence_pages SET is_active = 0`);

      // Store users
      if (users.size > 0) {
        log.info('ConfluenceAPI', '💾 Storing users in database...');
        const userValues = Array.from(users).map(u => [
          u.account_id,
          u.display_name,
          u.email,
          true
        ]);

        const userQuery = `
          INSERT INTO confluence_users (account_id, display_name, email, is_active)
          VALUES ?
          ON DUPLICATE KEY UPDATE
            display_name = VALUES(display_name),
            email = VALUES(email),
            is_active = VALUES(is_active)
        `;

        await argosPool.query(userQuery, [userValues]);
        log.info('ConfluenceAPI', `✓ Stored ${users.size} users`);
      }

      // Store pages (marking them as active)
      if (pages.length > 0) {
        log.info('ConfluenceAPI', '💾 Storing pages in database...');
        const pageValues = pages.map(p => [
          p.page_id,
          p.title,
          p.owner_account_id,
          p.created_at_confluence,
          p.last_modified_at,
          true
        ]);

        const pageQuery = `
          INSERT INTO confluence_pages (page_id, title, owner_account_id, created_at_confluence, last_modified_at, is_active)
          VALUES ?
          ON DUPLICATE KEY UPDATE
            title = VALUES(title),
            owner_account_id = VALUES(owner_account_id),
            last_modified_at = VALUES(last_modified_at),
            is_active = VALUES(is_active)
        `;

        await argosPool.query(pageQuery, [pageValues]);
        log.info('ConfluenceAPI', `✓ Stored ${pages.length} pages`);
      }

      const duration = ((Date.now() - startTime) / 1000).toFixed(2);
      log.info('ConfluenceAPI', `🎉 Refresh completed successfully in ${duration}s`);

      return {
        success: true,
        data: {
          users_synced: users.size,
          pages_synced: pages.length
        }
      };
    } catch (error) {
      const duration = ((Date.now() - startTime) / 1000).toFixed(2);
      log.error('ConfluenceAPI', `❌ Refresh failed after ${duration}s:`, error);
      return this.handleError(error);
    }
  }

  public async processLabels(): Promise<ConfluenceApiResponse> {
    const startTime = Date.now();
    log.info('ConfluenceAPI', '🏷️  Starting label processing with enhanced diagnostics...');
    
    try {
      const pagesQuery = `
        SELECT page_id, title
        FROM confluence_pages
        WHERE is_active = 1
      `;
      const [pagesRows]: any = await argosPool.query(pagesQuery);

      if (!pagesRows || pagesRows.length === 0) {
        return { success: true, data: { pages_processed: 0 } };
      }

      log.info('ConfluenceAPI', `✓ Found ${pagesRows.length} active pages to process`);

      const ALLOWED_LABELS = ['mostly-good', 'critical'];
      let processedCount = 0;
      let totalLabelsRemoved = 0;
      let skippedPages = 0;
      let failedDeletions: Array<{pageId: string, pageTitle: string, label: string, reason: string}> = [];

      await this.runConcurrent(pagesRows, 4, async (page: any, i: number) => {
        const pageId = page.page_id;

        log.info('test-api-calls', `\n[ConfluenceAPI] ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
        log.info('ConfluenceAPI', `📄 Processing page ${i + 1}/${pagesRows.length}: ${page.title}`);
        log.info('ConfluenceAPI', `Page ID: ${pageId}`);

        try {
          // Previously a separate verifyPageExists() call was made here before fetching
          // labels — that was an extra round-trip per page with no additional information.
          // getPageLabelsWithDiagnostics() now returns null on a 404 response,
          // so the existence check is handled inline for free.
          const currentLabels = await this.getPageLabelsWithDiagnostics(pageId);
          if (currentLabels === null) {
            log.info('ConfluenceAPI', '⚠️  Page no longer exists or is archived - skipping');
            skippedPages++;
            return;
          }

          if (currentLabels.length === 0) {
            log.info('ConfluenceAPI', 'ℹ️  No labels found on this page');
            return;
          }

          log.info('ConfluenceAPI', `📋 Found ${currentLabels.length} total labels:`);
          currentLabels.forEach((label, idx) => {
            log.info('ConfluenceAPI', `${idx + 1}. "${label.name}" (ID: ${label.id}, Prefix: ${label.prefix}, Type: ${label.labelType || 'unknown'})`);
          });

          // Identify BAD labels
          const labelsToDelete = currentLabels.filter(label =>
            !ALLOWED_LABELS.includes(label.name.toLowerCase())
          );

          if (labelsToDelete.length === 0) {
            log.info('ConfluenceAPI', '✅ All labels are authorized - skipping');
            return;
          }

          log.info('ConfluenceAPI', `⚠️  Found ${labelsToDelete.length} unauthorized labels to remove:`);
          labelsToDelete.forEach((label, idx) => {
            log.info('ConfluenceAPI', `${idx + 1}. "${label.name}"`);
          });

          // Delete each bad label with comprehensive diagnostics
          for (const label of labelsToDelete) {
            log.info('test-api-calls', `\n[ConfluenceAPI]    🎯 Attempting to delete label: "${label.name}"`);

            const deleteResult = await this.deletePageLabelRobust(pageId, label, page.title);

            if (deleteResult.success) {
              log.info('ConfluenceAPI', `✅ Successfully deleted "${label.name}"`);
              totalLabelsRemoved++;
            } else {
              log.info('ConfluenceAPI', `❌ Failed to delete "${label.name}": ${deleteResult.reason}`);
              failedDeletions.push({
                pageId,
                pageTitle: page.title,
                label: label.name,
                reason: deleteResult.reason
              });
            }

            await new Promise(resolve => setTimeout(resolve, 200));
          }

          processedCount++;

        } catch (pageError) {
          log.error('ConfluenceAPI', `❌ Error processing page ${pageId}:`, pageError);
        }
      });

      const duration = ((Date.now() - startTime) / 1000).toFixed(2);
      log.info('test-api-calls', `\n[ConfluenceAPI] ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
      log.info('ConfluenceAPI', `🎉 Label processing completed in ${duration}s`);
      log.info('ConfluenceAPI', '📊 Statistics:');
      log.info('ConfluenceAPI', `- Pages processed: ${processedCount}`);
      log.info('ConfluenceAPI', `- Pages skipped (archived/deleted): ${skippedPages}`);
      log.info('ConfluenceAPI', `- Labels removed: ${totalLabelsRemoved}`);
      log.info('ConfluenceAPI', `- Failed deletions: ${failedDeletions.length}`);

      if (failedDeletions.length > 0) {
        log.info('ConfluenceAPI', '⚠️  Failed deletions details:');
        failedDeletions.forEach((failure, idx) => {
          log.info('ConfluenceAPI', `${idx + 1}. Page: "${failure.pageTitle}" | Label: "${failure.label}" | Reason: ${failure.reason}`);
        });
      }

      return {
        success: true,
        data: {
          pages_processed: processedCount,
          pages_skipped: skippedPages,
          labels_removed: totalLabelsRemoved,
          failed_deletions: failedDeletions
        }
      };
    } catch (error) {
      const duration = ((Date.now() - startTime) / 1000).toFixed(2);
      log.error('ConfluenceAPI', `❌ Label processing failed after ${duration}s:`, error);
      return this.handleError(error);
    }
  }

  public async getExportData(accountId?: string): Promise<ConfluenceApiResponse> {
    const startTime = Date.now();
    log.info('ConfluenceAPI', `📊 Generating export data${accountId ? ` for user: ${accountId}` : ' for all pages'}...`);
    
    try {
      // Get pages from DB (only active ones)
      let pagesQuery = `
        SELECT page_id, title, owner_account_id, created_at_confluence, last_modified_at
        FROM confluence_pages
        WHERE is_active = 1
      `;
      const queryParams: any[] = [];
      
      if (accountId) {
        pagesQuery += ' AND owner_account_id = ?';
        queryParams.push(accountId);
      }
      
      const [pagesRows]: any = await argosPool.query(pagesQuery, queryParams);

      if (!pagesRows || pagesRows.length === 0) {
        log.info('ConfluenceAPI', '⚠️  No active pages found');
        return {
          success: true,
          data: []
        };
      }

      log.info('ConfluenceAPI', `✔ Found ${pagesRows.length} active pages`);

      const exportData: PageExportData[] = [];
      let skippedCount = 0;
      let pagesWithComments = 0;
      const displayNameCache = new Map<string, string>();

      await this.runConcurrent(pagesRows, 4, async (page: any, i: number) => {
        const pageId = page.page_id;

        log.info('test-api-calls', `\n[ConfluenceAPI]    ━━━ Processing page ${i + 1}/${pagesRows.length}: "${page.title}" (ID: ${pageId}) ━━━`);

        // Previously a separate verifyPageExists() call was made here before fetching page
        // details — that was an extra round-trip per page with no additional information.
        // getPageDetails() now returns null for 404 / trashed / archived responses,
        // so the existence check is handled inline for free.
        const pageDetails = await this.getPageDetails(pageId);
        if (!pageDetails) {
          log.info('ConfluenceAPI', '⚠️  Page no longer exists or is archived - skipping');
          skippedCount++;
          return;
        }

        // Get owner name
        const ownerId = page.owner_account_id;
        let ownerName = displayNameCache.get(ownerId);
        if (ownerName === undefined) {
          ownerName = await this.getDisplayName(ownerId);
          displayNameCache.set(ownerId, ownerName);
        }

        // Get analytics
        const analytics = await this.getPageAnalytics(pageId);

        // Get last editor
        const lastEditor = await this.getLastEditor(pageId, displayNameCache);

        // Get labels
        const labels = await this.getPageLabels(pageId);
        const labelsString = labels.map(l => l.name).join(', ');

        // Get unresolved comments
        log.info('ConfluenceAPI', `💬 Fetching comments for "${page.title}"...`);
        const comments = await this.getPageComments(pageId);

        if (comments.unresolved > 0) {
          pagesWithComments++;
          log.info('ConfluenceAPI', `⚠️  PAGE "${page.title}" HAS ${comments.unresolved} UNRESOLVED COMMENTS`);
        } else {
          log.info('ConfluenceAPI', `✅ Page "${page.title}" has no unresolved comments`);
        }

        exportData.push({
          page_name: page.title,
          ancestors: pageDetails.ancestors,
          page_owner: ownerName,
          page_views: analytics.views,
          last_page_update: page.last_modified_at
            ? new Date(page.last_modified_at).toLocaleString('en-US', {
                timeZone: 'America/Mexico_City',
                year: 'numeric',
                month: 'short',
                day: '2-digit',
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
                hour12: false
              })
            : 'N/A',
          last_editor: lastEditor,
          labels: labelsString,
          unresolved_comments: comments.unresolved,
          page_url: pageDetails.url
        });
      });

      const duration = ((Date.now() - startTime) / 1000).toFixed(2);
      log.info('test-api-calls', `\n[ConfluenceAPI] 🎉 Export data generated successfully in ${duration}s`);
      log.info('ConfluenceAPI', `📊 Exported ${exportData.length} pages, skipped ${skippedCount} archived/deleted pages`);
      log.info('ConfluenceAPI', `💬 ${pagesWithComments} pages have unresolved comments`);

      return {
        success: true,
        data: exportData
      };
    } catch (error) {
      const duration = ((Date.now() - startTime) / 1000).toFixed(2);
      log.error('ConfluenceAPI', `❌ Export generation failed after ${duration}s:`, error);
      return this.handleError(error);
    }
  }

  private async verifyPageExists(pageId: string): Promise<boolean> {
    try {
      const url = `${this.baseUrl}/wiki/api/v2/pages/${pageId}`;
      const response = await fetch(url, {
        method: 'GET',
        headers: this.getAuthHeaders()
      });

      if (response.ok) {
        const data: any = await response.json();
        // Check if page is in trash or archived
        const status = data.status?.toLowerCase();
        if (status === 'trashed' || status === 'archived' || status === 'deleted') {
          return false;
        }
        return true;
      }
      
      // 404 or other errors mean page doesn't exist or isn't accessible
      return false;
    } catch (error) {
      log.error('ConfluenceAPI', `Error verifying page ${pageId}:`, error);
      return false;
    }
  }

  private async getPageLabelsWithDiagnostics(pageId: string): Promise<Array<{
    id: string;
    name: string;
    prefix: string;
    labelType?: string;
    rawData?: any;
  }> | null> {
    log.info('ConfluenceAPI', `🔍 Fetching labels for page ${pageId}...`);
    
    const labels: Array<{id: string; name: string; prefix: string; labelType?: string; rawData?: any}> = [];

    // Try v2 API
    try {
      const urlV2 = `${this.baseUrl}/wiki/api/v2/pages/${pageId}/labels`;
      log.info('ConfluenceAPI', `📡 v2 API: ${urlV2}`);
      
      const response = await fetch(urlV2, {
        method: 'GET',
        headers: this.getAuthHeaders()
      });

      log.info('ConfluenceAPI', `📥 v2 Response: ${response.status} ${response.statusText}`);

      if (response.status === 404) {
        return null;
      }

      if (response.ok) {
        const data: any = await response.json();
        const results = data.results || [];

        log.info('ConfluenceAPI', `📋 v2 returned ${results.length} labels`);

        results.forEach((label: any) => {
          log.info('ConfluenceAPI', '🏷️  v2 Label raw data:', JSON.stringify(label, null, 2));
          
          labels.push({
            id: label.id || 'no-id',
            name: label.name || 'no-name',
            prefix: label.prefix || 'no-prefix',
            labelType: 'v2',
            rawData: label
          });
        });
      } else {
        log.info('ConfluenceAPI', '⚠️  v2 API failed, trying v1...');
      }
    } catch (error) {
      log.error('ConfluenceAPI', '❌ v2 API error:', error);
    }

    // Also try v1 API for comparison
    try {
      const urlV1 = `${this.baseUrl}/wiki/rest/api/content/${pageId}/label`;
      log.info('ConfluenceAPI', `📡 v1 API: ${urlV1}`);
      
      const response = await fetch(urlV1, {
        method: 'GET',
        headers: this.getAuthHeaders()
      });

      log.info('ConfluenceAPI', `📥 v1 Response: ${response.status} ${response.statusText}`);

      if (response.ok) {
        const data: any = await response.json();
        const results = data.results || [];
        
        log.info('ConfluenceAPI', `📋 v1 returned ${results.length} labels`);
        
        // Check if v1 has labels that v2 doesn't
        results.forEach((label: any) => {
          const existsInV2 = labels.some(l => l.name === label.name && l.prefix === label.prefix);
          
          if (!existsInV2) {
            log.info('ConfluenceAPI', '🏷️  v1 ONLY Label raw data:', JSON.stringify(label, null, 2));
            
            labels.push({
              id: label.id || 'no-id',
              name: label.name || 'no-name',
              prefix: label.prefix || 'no-prefix',
              labelType: 'v1-only',
              rawData: label
            });
          }
        });
      }
    } catch (error) {
      log.error('ConfluenceAPI', '❌ v1 API error:', error);
    }

    return labels;
  }

  private async deletePageLabelRobust(
    pageId: string, 
    label: {id: string; name: string; prefix: string; labelType?: string; rawData?: any},
    pageTitle: string
  ): Promise<{success: boolean; reason: string}> {
    
    log.info('ConfluenceAPI', '━━━ Deletion Attempt Details ━━━');
    log.info('ConfluenceAPI', `Label: "${label.name}"`);
    log.info('ConfluenceAPI', `ID: ${label.id}`);
    log.info('ConfluenceAPI', `Prefix: ${label.prefix}`);
    log.info('ConfluenceAPI', `Type: ${label.labelType}`);

    const attempts: Array<{method: string; success: boolean; statusCode?: number; error?: string}> = [];

    // ATTEMPT 1: v2 DELETE by ID (most reliable if ID is valid)
    try {
      const urlV2 = `${this.baseUrl}/wiki/api/v2/pages/${pageId}/labels/${label.id}`;
      log.info('ConfluenceAPI', '🔧 Attempt 1: v2 DELETE by ID');
      log.info('ConfluenceAPI', `URL: ${urlV2}`);
      
      const response = await fetch(urlV2, {
        method: 'DELETE',
        headers: this.getAuthHeaders()
      });

      log.info('ConfluenceAPI', `Response: ${response.status} ${response.statusText}`);
      attempts.push({method: 'v2-by-id', success: response.ok || response.status === 204, statusCode: response.status});

      if (response.ok || response.status === 204) {
        // Verify deletion
        const verified = await this.verifyLabelDeleted(pageId, label.name, label.prefix);
        if (verified) {
          log.info('ConfluenceAPI', '✅ VERIFIED: Label successfully deleted');
          return {success: true, reason: 'v2-by-id'};
        } else {
          log.info('ConfluenceAPI', '⚠️  API returned success but label still exists!');
        }
      } else {
        const errorText = await response.text();
        log.info('ConfluenceAPI', `❌ Error response: ${errorText.substring(0, 200)}`);
        attempts[attempts.length - 1]!.error = errorText.substring(0, 100);
      }
    } catch (error) {
      log.info('ConfluenceAPI', '❌ Exception:', error);
      attempts.push({method: 'v2-by-id', success: false, error: String(error)});
    }

    await new Promise(resolve => setTimeout(resolve, 300));

    // ATTEMPT 2: v1 DELETE by name + prefix
    try {
      const urlV1 = `${this.baseUrl}/wiki/rest/api/content/${pageId}/label?name=${encodeURIComponent(label.name)}&prefix=${encodeURIComponent(label.prefix)}`;
      log.info('ConfluenceAPI', '🔧 Attempt 2: v1 DELETE by name+prefix');
      log.info('ConfluenceAPI', `URL: ${urlV1}`);
      
      const response = await fetch(urlV1, {
        method: 'DELETE',
        headers: this.getAuthHeaders()
      });

      log.info('ConfluenceAPI', `Response: ${response.status} ${response.statusText}`);
      attempts.push({method: 'v1-by-name-prefix', success: response.ok || response.status === 204, statusCode: response.status});

      if (response.ok || response.status === 204) {
        const verified = await this.verifyLabelDeleted(pageId, label.name, label.prefix);
        if (verified) {
          log.info('ConfluenceAPI', '✅ VERIFIED: Label successfully deleted');
          return {success: true, reason: 'v1-by-name-prefix'};
        } else {
          log.info('ConfluenceAPI', '⚠️  API returned success but label still exists!');
        }
      } else {
        const errorText = await response.text();
        log.info('ConfluenceAPI', `❌ Error response: ${errorText.substring(0, 200)}`);
        attempts[attempts.length - 1]!.error = errorText.substring(0, 100);
      }
    } catch (error) {
      log.info('ConfluenceAPI', '❌ Exception:', error);
      attempts.push({method: 'v1-by-name-prefix', success: false, error: String(error)});
    }

    await new Promise(resolve => setTimeout(resolve, 300));

    // ATTEMPT 3: Try all common prefixes with v1
    const prefixesToTry = ['global', 'my', 'team', label.prefix].filter((v, i, a) => a.indexOf(v) === i);
    
    for (const prefixAttempt of prefixesToTry) {
      try {
        const urlV1 = `${this.baseUrl}/wiki/rest/api/content/${pageId}/label?name=${encodeURIComponent(label.name)}&prefix=${encodeURIComponent(prefixAttempt)}`;
        log.info('ConfluenceAPI', `🔧 Attempt 3.${prefixesToTry.indexOf(prefixAttempt) + 1}: v1 DELETE with prefix="${prefixAttempt}"`);
        log.info('ConfluenceAPI', `URL: ${urlV1}`);
        
        const response = await fetch(urlV1, {
          method: 'DELETE',
          headers: this.getAuthHeaders()
        });

        log.info('ConfluenceAPI', `Response: ${response.status} ${response.statusText}`);
        attempts.push({method: `v1-prefix-${prefixAttempt}`, success: response.ok || response.status === 204, statusCode: response.status});

        if (response.ok || response.status === 204) {
          const verified = await this.verifyLabelDeleted(pageId, label.name, prefixAttempt);
          if (verified) {
            log.info('ConfluenceAPI', `✅ VERIFIED: Label successfully deleted with prefix "${prefixAttempt}"`);
            return {success: true, reason: `v1-prefix-${prefixAttempt}`};
          }
        }
        
        await new Promise(resolve => setTimeout(resolve, 300));
      } catch (error) {
        log.info('ConfluenceAPI', '❌ Exception:', error);
        attempts.push({method: `v1-prefix-${prefixAttempt}`, success: false, error: String(error)});
      }
    }

    // All attempts failed
    log.info('ConfluenceAPI', '❌ ALL DELETION ATTEMPTS FAILED');
    log.info('ConfluenceAPI', '📊 Attempt Summary:');
    attempts.forEach((attempt, idx) => {
      log.info('ConfluenceAPI', `${idx + 1}. ${attempt.method}: ${attempt.success ? '✓' : '✗'} (${attempt.statusCode || 'exception'})${attempt.error ? ' - ' + attempt.error : ''}`);
    });

    // Final verification
    const stillExists = !(await this.verifyLabelDeleted(pageId, label.name, label.prefix));
    if (stillExists) {
      log.info('ConfluenceAPI', `🔍 FINAL CHECK: Label "${label.name}" still exists on page`);
      
      // Check if this might be a system/protected label
      if (label.rawData) {
        log.info('ConfluenceAPI', '🔬 Raw label data analysis:');
        log.info('ConfluenceAPI', `${JSON.stringify(label.rawData, null, 2)}`);
      }
      
      return {
        success: false, 
        reason: `All ${attempts.length} deletion attempts failed. Label may be system-protected or require special permissions. Status codes: ${attempts.map(a => a.statusCode).join(', ')}`
      };
    } else {
      log.info('ConfluenceAPI', '✅ VERIFICATION: Label no longer exists (deleted by one of the attempts)');
      return {success: true, reason: 'delayed-success'};
    }
  }

  private async verifyLabelDeleted(pageId: string, labelName: string, labelPrefix: string): Promise<boolean> {
    log.info('ConfluenceAPI', `🔍 Verifying deletion of "${labelName}" (${labelPrefix})...`);
    
    try {
      // Check both APIs
      const urlV2 = `${this.baseUrl}/wiki/api/v2/pages/${pageId}/labels`;
      const responseV2 = await fetch(urlV2, {
        method: 'GET',
        headers: this.getAuthHeaders()
      });

      if (responseV2.ok) {
        const data: any = await responseV2.json();
        const results = data.results || [];
        const foundInV2 = results.some((l: any) => 
          l.name === labelName && (l.prefix === labelPrefix || labelPrefix === 'no-prefix')
        );
        
        if (foundInV2) {
          log.info('ConfluenceAPI', '❌ Label still found in v2 API');
          return false;
        }
      }

      const urlV1 = `${this.baseUrl}/wiki/rest/api/content/${pageId}/label`;
      const responseV1 = await fetch(urlV1, {
        method: 'GET',
        headers: this.getAuthHeaders()
      });

      if (responseV1.ok) {
        const data: any = await responseV1.json();
        const results = data.results || [];
        const foundInV1 = results.some((l: any) => 
          l.name === labelName && (l.prefix === labelPrefix || labelPrefix === 'no-prefix')
        );
        
        if (foundInV1) {
          log.info('ConfluenceAPI', '❌ Label still found in v1 API');
          return false;
        }
      }

      log.info('ConfluenceAPI', '✅ Label not found in either API - deletion confirmed');
      return true;
    } catch (error) {
      log.info('ConfluenceAPI', '⚠️  Verification error (assuming not deleted):', error);
      return false;
    }
  }

  private async getPageLabels(pageId: string): Promise<{id: string, name: string, prefix: string}[]> {
    try {
      const url = `${this.baseUrl}/wiki/api/v2/pages/${pageId}/labels`;
      const response = await fetch(url, {
        method: 'GET',
        headers: this.getAuthHeaders()
      });

      if (response.ok) {
        const data: any = await response.json();
        return (data.results || []).map((l: any) => ({
          id: l.id,
          name: l.name,
          prefix: l.prefix || 'global'
        }));
      }
    } catch (error) {
      log.error('test-api-calls', `Failed to get labels for page ${pageId}:`, error);
    }
    return [];
  }

  private async getPageDetails(pageId: string): Promise<{ ancestors: string; url: string } | null> {
    try {
      const url = `${this.baseUrl}/wiki/api/v2/pages/${pageId}?body-format=storage`;
      const response = await fetch(url, {
        method: 'GET',
        headers: this.getAuthHeaders()
      });

      if (!response.ok) {
        return null;
      }

      if (response.ok) {
        const data: any = await response.json();
        const status = data.status?.toLowerCase();
        if (status === 'trashed' || status === 'archived' || status === 'deleted') {
          return null;
        }
        
        // Get ancestors
        let ancestorsPath = '';
        if (data.parentId) {
          ancestorsPath = await this.getAncestorsPath(data.parentId);
        }
        
        // Get URL
        let webLink = data._links?.webui || '';

      
        // The API often returns '/spaces/...' but the browser needs '/wiki/spaces/...'
        if (webLink && !webLink.startsWith('/wiki')) {
           webLink = webLink.startsWith('/') ? `/wiki${webLink}` : `/wiki/${webLink}`;
        }
        
        const pageUrl = webLink 
          ? `${this.baseUrl}${webLink}`
          : `${this.baseUrl}/wiki/pages/${pageId}`;
        
        return {
          ancestors: ancestorsPath,
          url: pageUrl
        };
      }
    } catch (error) {
      log.error('test-api-calls', `Failed to get page details for ${pageId}:`, error);
    }
    
    return {
      ancestors: '',
      url: `${this.baseUrl}/wiki/pages/${pageId}`
    };
  }

  private async getAncestorsPath(pageId: string): Promise<string> {
    try {
      const ancestors: string[] = [];
      let currentPageId = pageId;
      
      // Limit to 10 levels to avoid infinite loops
      for (let i = 0; i < 10; i++) {
        const url = `${this.baseUrl}/wiki/api/v2/pages/${currentPageId}`;
        const response = await fetch(url, {
          method: 'GET',
          headers: this.getAuthHeaders()
        });

        if (response.ok) {
          const data: any = await response.json();
          ancestors.unshift(data.title);
          
          if (!data.parentId) {
            break;
          }
          
          currentPageId = data.parentId;
        } else {
          break;
        }
      }
      
      return ancestors.join(' > ');
    } catch (error) {
      log.error('test-api-calls', `Failed to get ancestors for page ${pageId}:`, error);
      return '';
    }
  }

  private async getLastEditor(pageId: string, nameCache?: Map<string, string>): Promise<string> {
    const resolveName = async (accountId: string): Promise<string> => {
      if (nameCache?.has(accountId)) return nameCache.get(accountId)!;
      const name = await this.getDisplayName(accountId);
      nameCache?.set(accountId, name);
      return name;
    };

    try {
      // First try v2 API
      let url = `${this.baseUrl}/wiki/api/v2/pages/${pageId}/versions?limit=1&sort=-modified-date`;
      let response = await fetch(url, {
        method: 'GET',
        headers: this.getAuthHeaders()
      });

      if (response.ok) {
        const data: any = await response.json();
        const results = data.results || [];

        if (results.length > 0) {
          const authorId = results[0].authorId;
          if (authorId) {
            return await resolveName(authorId);
          }
        }
      }

      // Fallback to v1 API if v2 doesn't work
      url = `${this.baseUrl}/wiki/rest/api/content/${pageId}/version`;
      response = await fetch(url, {
        method: 'GET',
        headers: this.getAuthHeaders()
      });

      if (response.ok) {
        const data: any = await response.json();
        if (data.by && data.by.accountId) {
          return await resolveName(data.by.accountId);
        }
      }
    } catch (error) {
      log.error('test-api-calls', `Failed to get last editor for page ${pageId}:`, error);
    }
    
    return 'Unknown';
  }

  public async getDisplayName(accountId: string): Promise<string> {
    try {
      const url = `${this.baseUrl}/wiki/rest/api/user?accountId=${accountId}`;
      const response = await fetch(url, {
        method: 'GET',
        headers: this.getAuthHeaders()
      });

      if (response.ok) {
        const data: any = await response.json();
        return data.displayName || 'Unknown User';
      }
    } catch (error) {
      log.error('test-api-calls', `Failed to get display name for ${accountId}:`, error);
    }
    return 'Unknown User';
  }

  private async getUserEmail(accountId: string): Promise<string | null> {
    try {
      const url = `${this.baseUrl}/wiki/rest/api/user?accountId=${accountId}`;
      const response = await fetch(url, {
        method: 'GET',
        headers: this.getAuthHeaders()
      });

      if (response.ok) {
        const data: any = await response.json();
        return data.email || null;
      }
    } catch (error) {
      log.error('test-api-calls', `Failed to get email for ${accountId}:`, error);
    }
    return null;
  }


  private async getPageAnalytics(pageId: string): Promise<{ views: number; viewers: number }> {
    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
    const fromDate = sevenDaysAgo.toISOString().split('T')[0];

    let views = 0;
    let viewers = 0;

    try {
      // Get views
      const viewsUrl = `${this.baseUrl}/wiki/rest/api/analytics/content/${pageId}/views?fromDate=${fromDate}`;
      const viewsResponse = await fetch(viewsUrl, {
        method: 'GET',
        headers: this.getAuthHeaders()
      });

      if (viewsResponse.ok) {
        const viewsData: any = await viewsResponse.json();
        views = viewsData.count || 0;
      }

      // Get viewers
      const viewersUrl = `${this.baseUrl}/wiki/rest/api/analytics/content/${pageId}/viewers?fromDate=${fromDate}`;
      const viewersResponse = await fetch(viewersUrl, {
        method: 'GET',
        headers: this.getAuthHeaders()
      });

      if (viewersResponse.ok) {
        const viewersData: any = await viewersResponse.json();
        viewers = viewersData.count || 0;
      }
    } catch (error) {
      log.error('test-api-calls', `Failed to get analytics for page ${pageId}:`, error);
    }

    return { views, viewers };
  }

  private async getPageComments(pageId: string): Promise<{ new_activity: number; unresolved: number }> {
    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
  
    let newActivity = 0;
    const unresolvedSet = new Set<string>(); // Track unique comment IDs to avoid duplicates
    const processedCommentIds = new Set<string>(); // Track all processed IDs
  
    log.info('ConfluenceAPI', `📝 Analyzing comments for page ${pageId}...`);
  
    try {
      // Use v1 API for better comment support
      const url = `${this.baseUrl}/wiki/rest/api/content/${pageId}/child/comment?expand=version,metadata.resolution,extensions.resolution&limit=100`;
      const response = await fetch(url, {
        method: 'GET',
        headers: this.getAuthHeaders()
      });
  
      if (response.ok) {
        const data: any = await response.json();
        const results = data.results || [];
        
        log.info('ConfluenceAPI', `ℹ️  Found ${results.length} total comments (v1 API)`);
        
        for (const comment of results) {
          const commentId = comment.id?.toString();
          if (!commentId) continue;
  
          // Skip if already processed
          if (processedCommentIds.has(commentId)) {
            log.info('ConfluenceAPI', `⚠️  Skipping duplicate comment ID ${commentId}`);
            continue;
          }
          processedCommentIds.add(commentId);
  
          // Check for new activity
          if (comment.version?.when) {
            const createdAt = new Date(comment.version.when);
            if (createdAt >= sevenDaysAgo) {
              newActivity++;
            }
          }
          
          // Check for unresolved
          const metadata = comment.metadata;
          const extensions = comment.extensions;
          
          const hasMetadataResolution = metadata && metadata.resolution;
          const hasExtensionsResolution = extensions && extensions.resolution;
          
          let resolutionStatus = 'unknown';
          let isResolved = false;
          
          if (hasMetadataResolution) {
            resolutionStatus = metadata.resolution.status || 'no-status';
            isResolved = metadata.resolution.status === 'resolved';
          } else if (hasExtensionsResolution) {
            resolutionStatus = extensions.resolution.status || 'no-status';
            isResolved = extensions.resolution.status === 'resolved';
          }
          
          log.info('ConfluenceAPI', `🔍 Comment ID ${commentId}:`);
          log.info('ConfluenceAPI', `- Has metadata.resolution: ${hasMetadataResolution}`);
          log.info('ConfluenceAPI', `- Has extensions.resolution: ${hasExtensionsResolution}`);
          log.info('ConfluenceAPI', `- Resolution status: "${resolutionStatus}"`);
          log.info('ConfluenceAPI', `- Is resolved: ${isResolved}`);
          
          if (!isResolved) {
            unresolvedSet.add(commentId);
            log.info('ConfluenceAPI', '- Added to unresolved set');
          }
        }
  
        log.info('ConfluenceAPI', `✅ v1 API Results: ${newActivity} new, ${unresolvedSet.size} unresolved`);
      } else {
        log.info('ConfluenceAPI', `⚠️  v1 API failed: ${response.status}`);
      }
  
      // Also try inline comments with v2 API
      const inlineUrl = `${this.baseUrl}/wiki/api/v2/pages/${pageId}/inline-comments?limit=100`;
      const inlineResponse = await fetch(inlineUrl, {
        method: 'GET',
        headers: this.getAuthHeaders()
      });
  
      if (inlineResponse.ok) {
        const inlineData: any = await inlineResponse.json();
        const results = inlineData.results || [];
        
        log.info('ConfluenceAPI', `ℹ️  Found ${results.length} inline comments (v2 API)`);
        
        for (const comment of results) {
          const commentId = comment.id?.toString();
          if (!commentId) continue;
  
          // Skip if already processed (duplicate from v1)
          if (processedCommentIds.has(commentId)) {
            log.info('ConfluenceAPI', `⚠️  Skipping duplicate inline comment ID ${commentId} (already in v1)`);
            continue;
          }
          processedCommentIds.add(commentId);
  
          if (comment.version?.createdAt) {
            const createdAt = new Date(comment.version.createdAt);
            if (createdAt >= sevenDaysAgo) {
              newActivity++;
              log.info('ConfluenceAPI', `📅 Inline comment ${commentId} counted as new activity`);
            }
          }
          
          // Check resolution status
          const resolutionStatus = comment.resolutionStatus;
          const resolved = comment.resolved;
          
          log.info('ConfluenceAPI', `🔍 Inline Comment ID ${commentId}:`);
          log.info('ConfluenceAPI', `- resolutionStatus: "${resolutionStatus}"`);
          log.info('ConfluenceAPI', `- resolved field: ${resolved}`);
          
          if (resolutionStatus === 'open' || (!resolutionStatus && !resolved)) {
            unresolvedSet.add(commentId);
            log.info('ConfluenceAPI', '- Added to unresolved set');
          } else {
            log.info('ConfluenceAPI', '- Counted as resolved');
          }
        }
        
        log.info('ConfluenceAPI', `✅ v2 API added: ${results.length} inline comments checked`);
      } else {
        log.info('ConfluenceAPI', `⚠️  v2 API failed: ${inlineResponse.status}`);
      }
    } catch (error) {
      log.error('ConfluenceAPI', `❌ Failed to get comments for page ${pageId}:`, error);
    }
  
    const unresolvedCount = unresolvedSet.size;
    log.info('ConfluenceAPI', `📊 FINAL COUNT - New: ${newActivity}, Unresolved: ${unresolvedCount} (unique comments)`);
    return { new_activity: newActivity, unresolved: unresolvedCount };
  }

  private async getPageEditsReceived(pageId: string, ownerId: string): Promise<number> {
    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

    let editsReceived = 0;

    try {
      const url = `${this.baseUrl}/wiki/api/v2/pages/${pageId}/versions?limit=10&sort=-createdAt`;
      const response = await fetch(url, {
        method: 'GET',
        headers: this.getAuthHeaders()
      });

      if (response.ok) {
        const data: any = await response.json();
        const results = data.results || [];
        
        for (const version of results) {
          const createdAt = new Date(version.createdAt);
          if (createdAt > sevenDaysAgo) {
            const authorId = version.authorId;
            if (authorId && authorId !== ownerId) {
              editsReceived++;
            }
          } else {
            break;
          }
        }
      }
    } catch (error) {
      log.error('test-api-calls', `Failed to get version history for page ${pageId}:`, error);
    }

    return editsReceived;
  }

  private async runConcurrent<T>(
    items: T[],
    concurrency: number,
    fn: (item: T, index: number) => Promise<void>
  ): Promise<void> {
    let index = 0;
    const worker = async () => {
      while (index < items.length) {
        const i = index++;
        await fn(items[i]!, i);
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  }

  public async getSinglePageExportData(pageId: string): Promise<ConfluenceApiResponse> {
    log.info('ConfluenceAPI', `🔍 Single page lookup: ${pageId}`);

    try {
      const url = `${this.baseUrl}/wiki/api/v2/pages/${pageId}`;
      const response = await fetch(url, { method: 'GET', headers: this.getAuthHeaders() });

      if (!response.ok) {
        return {
          success: false,
          error: { message: `Page not found or inaccessible: ${response.status} ${response.statusText}`, status: response.status }
        };
      }

      const pageData: any = await response.json();

      const ownerName = pageData.ownerId ? await this.getDisplayName(pageData.ownerId) : 'Unknown';
      const analytics = await this.getPageAnalytics(pageId);
      const lastEditor = await this.getLastEditor(pageId);
      const labels = await this.getPageLabels(pageId);
      const comments = await this.getPageComments(pageId);

      let ancestorsPath = '';
      if (pageData.parentId) {
        ancestorsPath = await this.getAncestorsPath(pageData.parentId);
      }

      let webLink = pageData._links?.webui || '';
      if (webLink && !webLink.startsWith('/wiki')) {
        webLink = webLink.startsWith('/') ? `/wiki${webLink}` : `/wiki/${webLink}`;
      }
      const pageUrl = webLink ? `${this.baseUrl}${webLink}` : `${this.baseUrl}/wiki/pages/${pageId}`;

      const rawCreatedAt = pageData.createdAt || null;
      const rawVersionCreatedAt = pageData.version?.createdAt || null;

      const formatDate = (iso: string | null) =>
        iso
          ? new Date(iso).toLocaleString('en-US', {
              timeZone: 'America/Mexico_City',
              year: 'numeric', month: 'short', day: '2-digit',
              hour: '2-digit', minute: '2-digit', second: '2-digit',
              hour12: false
            })
          : 'N/A';

      return {
        success: true,
        data: {
          page_name: pageData.title,
          ancestors: ancestorsPath,
          page_owner: ownerName,
          page_views: analytics.views,
          last_page_update: formatDate(rawVersionCreatedAt),
          last_editor: lastEditor,
          labels: labels.map((l: any) => l.name).join(', '),
          unresolved_comments: comments.unresolved,
          page_url: pageUrl,
          _debug: {
            page_created_at: formatDate(rawCreatedAt),
            version_created_at: formatDate(rawVersionCreatedAt),
            raw_page_created_at: rawCreatedAt,
            raw_version_created_at: rawVersionCreatedAt,
          }
        }
      };
    } catch (error) {
      return this.handleError(error);
    }
  }

  private handleError(error: any): ConfluenceApiResponse {
    log.error('ConfluenceAPI', 'Error:', error);
    return {
      success: false,
      error: {
        message: error instanceof Error ? error.message : 'Unknown error',
        status: 500,
        details: error
      }
    };
  }
}

export const confluenceApiService = ConfluenceApiService.getInstance();