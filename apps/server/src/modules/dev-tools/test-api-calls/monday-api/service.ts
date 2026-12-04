// apps/server/src/modules/dev-tools/monday-api/service.ts
import env from '../../../../config/env';
import { argosPool } from '../../../../config/database';
import { log as logger } from '../../../../utils/log';

interface MondayApiResponse {
  success: boolean;
  data?: any;
  error?: {
    message: string;
    status?: number;
    details?: any;
  };
}

interface MondayRawResponse {
  data?: any;
  errors?: { message: string }[];
}

export class MondayApiService {
  private static instance: MondayApiService;
  private apiToken: string;
  private apiUrl = 'https://api.monday.com/v2';

  private constructor() {
    this.apiToken = env.MONDAY_API_TOKEN || '';
    if (!this.apiToken) {
      logger.warn('MondayAPI', 'No API token configured');
    }
  }

  public static getInstance(): MondayApiService {
    if (!MondayApiService.instance) {
      MondayApiService.instance = new MondayApiService();
    }
    return MondayApiService.instance;
  }

  // --- TIMEZONE HELPERS (UTC) ---

  private getUTCDateStr(date: Date = new Date()): string {
    return date.toISOString().split('T')[0]!;
  }

  private getWeekStartStr(): string {
    const now = new Date();
    const day = now.getUTCDay(); // 0 (Sun) to 6 (Sat)
    // Calculate difference to get to Monday (if Sun(0), go back 6 days; otherwise go back to 1)
    const diff = now.getUTCDate() - day + (day === 0 ? -6 : 1);
    
    const mondayDate = new Date(now);
    mondayDate.setUTCDate(diff);
    
    return this.getUTCDateStr(mondayDate);
  }

  // Helper to calculate days between two YYYY-MM-DD strings (UTC-based)
  private daysBetween(date1Str: string, date2Str: string): number {
    const d1 = new Date(date1Str);
    const d2 = new Date(date2Str);
    // Reset hours to ensure pure date comparison in UTC
    d1.setUTCHours(0,0,0,0);
    d2.setUTCHours(0,0,0,0);
    const diffTime = d2.getTime() - d1.getTime();
    return Math.ceil(diffTime / (1000 * 60 * 60 * 24)); 
  }

  public async getBoards(): Promise<MondayApiResponse> {
    try {
      const query = `query { boards (limit: 50) { id name } }`;
      const response = await this.executeQuery(query);
      return { success: true, data: response.data.boards };
    } catch (error) {
      return this.handleError(error);
    }
  }

  public async getBoardColumns(boardId: string): Promise<MondayApiResponse> {
    try {
      const query = `
        query {
          boards (ids: [${boardId}]) {
            columns { id title type settings_str }
          }
        }
      `;
      const response = await this.executeQuery(query);
      return { success: true, data: response.data?.boards?.[0]?.columns || [] };
    } catch (error) {
      return this.handleError(error);
    }
  }

  /**
   * Main Function: Fetch Tasks
   */
  public async getTasks(boardId: string): Promise<MondayApiResponse> {
    try {
      // 1. ESTABLISH TIME ANCHORS (UTC)
      const currentWeekStartStr = this.getWeekStartStr(); 
      
      const d = new Date(currentWeekStartStr); 
      d.setUTCDate(d.getUTCDate() - 7);
      const lastWeekStartStr = d.toISOString().split('T')[0]!; 

      const historyQueryDate = new Date(lastWeekStartStr);
      historyQueryDate.setUTCDate(historyQueryDate.getUTCDate() - 1);
      const queryFrom = historyQueryDate.toISOString();
      const queryTo = new Date().toISOString();

      logger.info('MondayAPI', `Fetching logs from ${queryFrom} to ${queryTo} (UTC)`);

      // 2. Fetch Historical Trends
      const historicalTrends = await this.getWeeklyHistory();

      // 3. Fetch Board Columns FIRST to map Titles
      const columnsRes = await this.getBoardColumns(boardId);
      const colTitleMap = new Map<string, string>();
      if (columnsRes.success && Array.isArray(columnsRes.data)) {
        columnsRes.data.forEach((c: any) => colTitleMap.set(c.id, c.title));
      }

      // 4. Fetch ALL Items
      const allItems: any[] = [];
      let cursor: string | null = null;
      let hasMore = true;

      while (hasMore) {
        const cursorArgs = cursor ? `, cursor: "${cursor}"` : '';
        // UPDATED QUERY: Added '... on MirrorValue { display_value }' to explicitly fetch mirror text
        const itemsQuery = `
          query {
            boards (ids: [${boardId}]) {
              items_page (limit: 500${cursorArgs}) {
                cursor
                items {
                  id
                  name
                  created_at
                  group { title } 
                  column_values { 
                    id 
                    text 
                    value 
                    type 
                    ... on MirrorValue {
                      display_value
                    }
                  } 
                }
              }
            }
          }
        `;

        const response = await this.executeQuery(itemsQuery);
        const boardData = response.data?.boards?.[0];
        
        if (!boardData) {
            hasMore = false; 
            if (allItems.length === 0) throw new Error('Board not found or empty');
            break;
        }

        const page = boardData.items_page;
        if (page?.items) allItems.push(...page.items);
        cursor = page?.cursor;
        if (!cursor) hasMore = false;
      }

      // 5. Identify Status Column
      let statusColumnId = 'status'; 
      if (allItems.length > 0 && allItems[0].column_values) {
         const exactMatch = allItems[0].column_values.find((c: any) => c.id === 'status');
         if (exactMatch) {
            statusColumnId = 'status';
         } else {
            const typedMatch = allItems[0].column_values.find((c: any) => c.type === 'status' || c.type === 'color');
            if (typedMatch) statusColumnId = typedMatch.id;
         }
      }

      // 6. Fetch History
      const allItemIds = allItems.map(i => i.id);
      const logsMap = (allItemIds.length > 0) 
        ? await this.fetchLogsParallel(boardId, allItemIds, statusColumnId, queryFrom, queryTo)
        : new Map();

      // 7. Process Tasks
      let processedTasks = allItems.map((item: any) => {
        const columnValues = item.column_values || [];

        // --- SMART COLUMN LOOKUP ---
        const getColumnText = (targetId: string, ...fallbackNames: string[]): string => {
            // Priority 1: Check by specific Target ID
            let col = columnValues.find((c: any) => c.id === targetId);
            
            // Helper to extract text from a column object
            const extract = (c: any) => {
                // If it's a mirror, prefer display_value
                if (c.display_value) return c.display_value;
                if (c.text) return c.text;
                return '';
            }

            if (col) {
                const val = extract(col);
                if (val) return val;
            }

            // Priority 2: Check by Column Title (using the Map)
            const foundId = Array.from(colTitleMap.entries()).find(([id, title]) => 
                fallbackNames.some(name => title.toLowerCase().includes(name.toLowerCase()))
            )?.[0];

            if (foundId) {
                col = columnValues.find((c: any) => c.id === foundId);
                if (col) return extract(col);
            }
            
            return '';
        };

        const getPeopleNames = (): string[] => {
            const peopleCols = columnValues.filter((c: any) => 
                c.type === 'people' && 
                !c.id.includes('project_lead') && 
                !c.id.includes('mktskfdr')
            );
            const allNames = new Set<string>();
            peopleCols.forEach((col: any) => {
                if (col.text) {
                    col.text.split(',').forEach((n: string) => {
                        const trimmed = n.trim();
                        if (trimmed) allNames.add(trimmed);
                    });
                }
            });
            return Array.from(allNames);
        };

        let clientName = '';
        let cleanTaskName = item.name;
        const separators = ['|', ' I ', ' l ', ' - ']; 
        for (const sep of separators) {
            if (item.name.includes(sep)) {
                const parts = item.name.split(sep);
                clientName = parts[0].trim();
                cleanTaskName = parts.slice(1).join(sep).trim();
                break;
            }
        }

        // --- GET START DATE ---
        let startDateStr = '';
        let startDateCol = columnValues.find((c: any) => c.id === 'dup__of_date_created8__1');
        
        if (startDateCol) {
            if (startDateCol.text) {
                startDateStr = startDateCol.text;
            } else if (startDateCol.value) {
                try {
                    const v = JSON.parse(startDateCol.value);
                    if (v.date) startDateStr = v.date; 
                } catch(e) {}
            }
        } else {
            // Fallback Search
            startDateCol = columnValues.find((c: any) => {
                if (c.type !== 'date') return false;
                const title = colTitleMap.get(c.id) || '';
                return title.toLowerCase().includes('start');
            });
            if (startDateCol?.text) startDateStr = startDateCol.text;
        }

        // --- GET AGE (Calculated UTC) ---
        let taskAge: number | null = null;
        let ageCol = columnValues.find((c: any) => c.id === 'formula__1');
        if (ageCol && ageCol.text) {
             const parsed = parseFloat(ageCol.text);
             if (!isNaN(parsed)) taskAge = parsed;
        }

        if (taskAge === null && startDateStr) {
            try {
                const todayUTC = this.getUTCDateStr();
                const diff = this.daysBetween(startDateStr, todayUTC);
                taskAge = diff;
            } catch (e) { /* keep null */ }
        }

        // --- HISTORY LOGIC ---
        const itemLogs = logsMap.get(item.id) || [];
        const relevantEvents = itemLogs.filter((log: any) => {
            try {
                const data = JSON.parse(log.data);
                const val = data?.value?.label?.text || data?.value?.label || data?.value?.text;
                return val && String(val).trim().length > 0;
            } catch (e) { return false; }
        });

        relevantEvents.sort((a: any, b: any) => Number(b.created_at) - Number(a.created_at));

        let historyText = 'No relevant changes this week';
        let isThroughputThisWeek = false;

        if (relevantEvents.length > 0) {
            const latestLog = relevantEvents[0];
            try {
                const logData = JSON.parse(latestLog.data);
                const newVal = logData?.value?.label?.text || logData?.value?.label || logData?.value?.text || 'Unknown';
                
                const timeMs = parseInt(latestLog.created_at) / 10000; 
                const logDateObj = new Date(timeMs);
                const logUTCStr = this.getUTCDateStr(logDateObj);
                
                const dateDisplayStr = logDateObj.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
                
                let oldVal = 'Empty';
                if (logData.previous_value) {
                     oldVal = logData.previous_value.label?.text || logData.previous_value.label || logData.previous_value.text || 'Empty';
                }
                historyText = oldVal === 'Empty' ? `Changed to "${newVal}" on ${dateDisplayStr}` : `Changed from "${oldVal}" to "${newVal}" on ${dateDisplayStr}`;
                
                const termStates = ['Client Accepted', 'Performance Review', 'Done', 'Finished'];
                
                if (termStates.some(s => newVal.toLowerCase().includes(s.toLowerCase()))) {
                    if (logUTCStr >= currentWeekStartStr) {
                        isThroughputThisWeek = true;
                    }
                }
            } catch(e) {}
        }
        
        // --- DATA MAPPING ---
        const projectLead = getColumnText('multiple_person_mktskfdr', 'project lead', 'lead');
        const csm = getColumnText('lookup_mkw8xqrj', 'csm', 'account manager');
        
        const estHours = getColumnText('numbers', 'estimated hours', 'production hours');
        const val = getColumnText('numbers__1', 'value');

        return {
            id: item.id,
            name: cleanTaskName,
            status: getColumnText('status', 'status'),
            group: item.group?.title || '', 
            start_date: startDateStr,
            estimated_hours: estHours,
            value: val, 
            type: getColumnText('status_1_mkm1zyx8', 'type'),
            service: getColumnText('status_1', 'service') || 'Consulting',
            project_lead: projectLead,
            csm: csm, // New CSM Field
            client: clientName,
            assignees: getPeopleNames(),
            task_age: taskAge, 
            created_at: item.created_at,
            history_summary: historyText,
            throughput_qualified: isThroughputThisWeek, 
            logs: relevantEvents 
        };
      });

      // --- FILTERING ---
      processedTasks = processedTasks.filter(t => {
        const groupName = t.group.toLowerCase();
        const isFinishedGroup = groupName.includes('finished') || groupName.includes('completed') || groupName.includes('done');
        if (isFinishedGroup && t.logs.length === 0) return false;
        return true; 
      });

      // 8. Calculate Detailed Metrics
      const metrics = this.calculateDetailedMetrics(processedTasks, historicalTrends, currentWeekStartStr, lastWeekStartStr);

      return {
        success: true,
        data: { 
            tasks: processedTasks, 
            status_metrics: metrics.statusMetrics,
            throughput: metrics.throughput,
            summary: metrics.summary 
        }
      };

    } catch (error) {
      return this.handleError(error);
    }
  }

  // --- CALCULATION HELPERS ---

  private async getWeeklyHistory(): Promise<Map<string, number>> {
    const historyMap = new Map<string, number>();
    try {
        const query = `
            SELECT status_name, AVG(average_age) as rolling_avg 
            FROM monday_daily_status_metrics 
            WHERE snapshot_date >= DATE_SUB(CURDATE(), INTERVAL 7 DAY) 
            GROUP BY status_name
        `;
        const [rows]: any = await argosPool.query(query);
        if (Array.isArray(rows)) {
            rows.forEach(row => historyMap.set(row.status_name, parseFloat(row.rolling_avg)));
        }
    } catch (error) {
        logger.warn('MondayAPI', 'Could not fetch history:', error);
    }
    return historyMap;
  }

  private calculateMedian(values: number[]): number {
    if (values.length === 0) return 0;
    values.sort((a, b) => a - b);
    const half = Math.floor(values.length / 2);
    if (values.length % 2) return values[half]!;
    return (values[half - 1]! + values[half]!) / 2.0;
  }

  private calculateDetailedMetrics(
      tasks: any[], 
      historyMap: Map<string, number>, 
      currentWeekStartStr: string, 
      lastWeekStartStr: string
    ) {
    // 1. Group by Status
    const statusGroups = new Map<string, any[]>();
    tasks.forEach(t => {
        if (!t.status) return;
        if (!statusGroups.has(t.status)) statusGroups.set(t.status, []);
        statusGroups.get(t.status)?.push(t);
    });

    const statusMetrics: any = {};

    statusGroups.forEach((groupTasks, statusName) => {
        // Only consider tasks with VALID numeric age for averages
        const validAges = groupTasks
            .map(t => t.task_age)
            .filter(a => a !== null && typeof a === 'number') as number[];
            
        const count = groupTasks.length;
        const countOver14 = validAges.filter(a => a > 14).length;
        const maxAge = validAges.length > 0 ? Math.max(...validAges) : 0;
        
        const totalAge = validAges.reduce((a, b) => a + b, 0);
        // If no tasks have valid age, averages are 0
        const avgAge = validAges.length > 0 ? Number((totalAge / validAges.length).toFixed(1)) : 0;
        const medianAge = this.calculateMedian(validAges);

        // Trend
        const historicAvg = historyMap.get(statusName) || 0;
        let trend = 'stable'; 
        let trendDiff = 0;

        if (historicAvg > 0) {
            trendDiff = Number((avgAge - historicAvg).toFixed(1));
            if (trendDiff > 0.5) trend = 'up';
            else if (trendDiff < -0.5) trend = 'down';
        }

        statusMetrics[statusName] = {
            count,
            avgAge,
            medianAge,
            maxAge,
            countOver14,
            trend,
            trendDiff
        };
    });

    // 2. Calculate Throughput
    let thisWeekTotal = 0;
    let thisWeekCount = 0;
    let lastWeekTotal = 0;
    let lastWeekCount = 0;

    const termStates = ['Client Accepted', 'Performance Review'];

    tasks.forEach(t => {
        if (!t.logs || t.logs.length === 0) return;
        const val = parseFloat(String(t.value).replace(/[^0-9.]/g, '')) || 0;
        
        const sortedLogs = [...t.logs].sort((a: any, b: any) => Number(b.created_at) - Number(a.created_at));
        
        let creditedThisWeek = false;
        let creditedLastWeek = false;

        for (const log of sortedLogs) {
             try {
                const logData = JSON.parse(log.data);
                const newVal = logData?.value?.label?.text || logData?.value?.label || logData?.value?.text || '';
                
                if (termStates.some(s => newVal.toLowerCase().includes(s.toLowerCase()))) {
                    const timeMs = parseInt(log.created_at) / 10000;
                    const logDateObj = new Date(timeMs);
                    const logUTCStr = this.getUTCDateStr(logDateObj);

                    if (!creditedThisWeek && logUTCStr >= currentWeekStartStr) {
                        thisWeekTotal += val;
                        thisWeekCount++;
                        creditedThisWeek = true;
                    } else if (!creditedLastWeek && logUTCStr >= lastWeekStartStr && logUTCStr < currentWeekStartStr) {
                        lastWeekTotal += val;
                        lastWeekCount++;
                        creditedLastWeek = true;
                    }
                }
             } catch(e) {}
        }
    });

    // 3. Basic Summary
    const validTaskAges = tasks.filter(t => t.task_age !== null && typeof t.task_age === 'number');
    const summary = {
        totalTasks: tasks.length,
        tasksWithAssignees: tasks.filter(t => t.assignees && t.assignees.length > 0).length,
        uniqueStatuses: statusGroups.size,
        avgTaskAge: validTaskAges.length > 0 ? (validTaskAges.reduce((a, t) => a + t.task_age, 0) / validTaskAges.length).toFixed(1) : 0
    };

    return { 
        statusMetrics, 
        throughput: { 
            value: thisWeekTotal, 
            count: thisWeekCount,
            lastWeekValue: lastWeekTotal,
            lastWeekCount: lastWeekCount
        }, 
        summary 
    };
  }

  private async fetchLogsParallel(boardId: string, itemIds: string[], columnId: string, from: string, to: string): Promise<Map<string, any[]>> {
    const resultMap = new Map<string, any[]>();
    const CONCURRENCY = 30; 
    
    const fetchSingleItem = async (itemId: string) => {
        const query = `
            query {
                boards (ids: [${boardId}]) {
                    activity_logs (item_ids: [${itemId}], column_ids: ["${columnId}"], from: "${from}", to: "${to}", limit: 10) {
                        id, event, data, created_at
                    }
                }
            }
        `;
        try {
            const res = await this.executeQuery(query);
            const logs = res.data?.boards[0]?.activity_logs || [];
            if (logs.length > 0) resultMap.set(itemId, logs);
        } catch (e) { /* ignore */ }
    };

    for (let i = 0; i < itemIds.length; i += CONCURRENCY) {
        const batch = itemIds.slice(i, i + CONCURRENCY);
        await Promise.all(batch.map(id => fetchSingleItem(id)));
        await new Promise(r => setTimeout(r, 50)); 
    }
    return resultMap;
  }

  public async saveDailySnapshot(boardId: string): Promise<MondayApiResponse> {
    try {
      const response = await this.getTasks(boardId);
      if (!response.success || !response.data?.tasks) throw new Error('Failed to fetch tasks');

      const tasks = response.data.tasks;
      const statusMap = new Map<string, { totalAge: number; count: number }>();

      tasks.forEach((task: any) => {
        if (!task.status) return;
        if (task.task_age === null || typeof task.task_age !== 'number') return;

        const current = statusMap.get(task.status) || { totalAge: 0, count: 0 };
        statusMap.set(task.status, {
            totalAge: current.totalAge + task.task_age,
            count: current.count + 1
        });
      });

      const today = this.getUTCDateStr(); // UTC
      
      const insertValues: any[] = [];
      statusMap.forEach((metrics, statusName) => {
        const avgAge = metrics.count > 0 ? (metrics.totalAge / metrics.count).toFixed(2) : 0;
        insertValues.push([today, statusName, avgAge, metrics.count]);
      });

      if (insertValues.length === 0) return { success: true, data: { message: 'No data to save' } };

      const query = `
        INSERT INTO monday_daily_status_metrics 
        (snapshot_date, status_name, average_age, task_count) 
        VALUES ?
        ON DUPLICATE KEY UPDATE 
        average_age = VALUES(average_age),
        task_count = VALUES(task_count)
      `;

      await argosPool.query(query, [insertValues]);
      return { success: true, data: { inserted_rows: insertValues.length, snapshot_date: today } };

    } catch (error) {
      return this.handleError(error);
    }
  }

  private async executeQuery(query: string): Promise<MondayRawResponse> {
    const response = await fetch(this.apiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': this.apiToken },
      body: JSON.stringify({ query }),
    });
    return (await response.json()) as MondayRawResponse;
  }

  private handleError(error: any): MondayApiResponse {
    logger.error('MondayAPI', 'Error:', error);
    return {
      success: false,
      error: { message: error instanceof Error ? error.message : 'Unknown error', status: 500, details: error }
    };
  }
}

export const mondayApiService = MondayApiService.getInstance();