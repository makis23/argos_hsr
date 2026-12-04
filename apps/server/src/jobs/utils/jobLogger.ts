// apps/server/src/jobs/utils/jobLogger.ts
import { argosPool } from '../../config/database';

interface JobLogEntry {
  job_name: string;
  notes?: string;
  am_id?: number;
}

/**
 * Logs a job execution to the database
 */
export async function logJobExecution(jobName: string): Promise<number> {
  try {


    // First, get job_id from jobs table
    const [rows] = await argosPool.execute('SELECT id FROM jobs WHERE job_name = ?', [jobName]);
    const jobId = (rows as any[])[0]?.id;
    if (!jobId) throw new Error('❌❌❌❌Job not found');
    // Then insert
    const query = `INSERT INTO job_execution_logs (job_id) VALUES (?)`;

    const [result] = await argosPool.execute(query, [jobId]);
    const logId = (result as any).insertId;

    console.log(`📝 Logged job execution: ${jobName} (ID: ${logId})`);
    return logId;
  } catch (error) {
    console.error('❌ Failed to log job execution:', error);
    // Don't throw error - logging failure shouldn't break the job
    return -1;
  }
}

/**
 * Updates job log with notes and AM ID (optional)
 */
export async function updateJobLog(
  logId: number,
  notes?: string,
  amId?: number
): Promise<void> {
  if (logId === -1) return; // Skip if initial logging failed

  try {
    const updates: string[] = [];
    const values: any[] = [];

    if (notes) {
      updates.push(`notes = ?`);
      values.push(notes);
    }

    if (amId) {
      updates.push(`am_id = ?`);
      values.push(amId);
    }

    if (updates.length > 0) {
      updates.push(`updated_at = CURRENT_TIMESTAMP`);
      values.push(logId);

      const query = `
        UPDATE job_execution_logs 
        SET ${updates.join(', ')}
        WHERE id = ?
      `;

      await argosPool.execute(query, values);
      console.log(`📝 Updated job log ID: ${logId}`);
    }
  } catch (error) {
    console.error('❌ Failed to update job log:', error);
    // Don't throw error - logging failure shouldn't break the job
  }
}

/**
 * Gets recent job executions for a specific job
 */
export async function getRecentJobLogs(
  jobName?: string,
  limit: number = 50
): Promise<any[]> {
  try {

    let query = `
    SELECT 
      jel.id, 
      jel.job_id,
      j.job_name, 
      jel.notes, 
      jel.am_id,
      u.name as am_name,
      u.email as am_email,
      jel.created_at, 
      jel.updated_at
    FROM job_execution_logs jel
    LEFT JOIN jobs j ON jel.job_id = j.id
    LEFT JOIN user u ON jel.am_id = u.id
  `;

    const values: any[] = [];

    if (jobName) {
      query += ` WHERE jel.job_name = ?`;
      values.push(jobName);
    }

    query += ` ORDER BY jel.created_at DESC LIMIT ?`;
    values.push(limit);

    const [result] = await argosPool.execute(query, values);
    return result as any[];
  } catch (error) {
    console.error('❌ Failed to get job logs:', error);
    return [];
  }
}
