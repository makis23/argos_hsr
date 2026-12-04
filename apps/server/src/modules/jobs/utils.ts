// apps/server/src/modules/jobs/utils.ts
import { argosPool } from '../../config/database';

export async function isJobEnabled(jobId: number): Promise<boolean> {
  const [rows] = await argosPool.execute('SELECT status FROM jobs WHERE id = ?', [jobId]);
  return (rows as any).length > 0 && (rows as any)[0].status === 1;
}

export async function logJobExecution(jobName: string): Promise<number> {
  try {
    const [rows] = await argosPool.execute('SELECT id FROM jobs WHERE job_name = ?', [jobName]);
    const jobId = (rows as any[])[0]?.id;
    if (!jobId) throw new Error('Job not found');

    const query = `INSERT INTO job_execution_logs (job_id) VALUES (?)`;
    const [result] = await argosPool.execute(query, [jobId]);
    const logId = (result as any).insertId;

    console.log(`📝 Logged job execution: ${jobName} (ID: ${logId})`);
    return logId;
  } catch (error) {
    console.error('❌ Failed to log job execution:', error);
    return -1;
  }
}