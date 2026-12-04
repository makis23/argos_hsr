// apps/server/src/routes/alerts.ts
import { Router } from 'express';
import { Request, Response } from 'express';
import { argosPool } from '../config/database';
import { log } from '../utils/log';

const alertsRouter = Router();

// Apply authentication middleware to all routes (commented out for now)
// alertsRouter.use(authenticateUser);

interface QueryParams {
  page?: string;
  limit?: string;
  search?: string;
  jobName?: string;
  amName?: string;
  dateFrom?: string;
  dateTo?: string;
}

/**
 * GET /api/alerts/job-logs
 * Fetch job execution logs with pagination and filtering
 */
alertsRouter.get('/job-logs', async (req: Request, res: Response) => {
  try {
    const {
      page = '1',
      limit = '20',
      search,
      jobName,
      amName,
      dateFrom,
      dateTo
    } = req.query as QueryParams;

    const pageNum = Math.max(1, parseInt(page));
    const limitNum = Math.min(100, Math.max(1, parseInt(limit)));
    const offset = (pageNum - 1) * limitNum;

    // Build dynamic WHERE clause
    const conditions: string[] = [];
    const values: any[] = [];

    if (search) {
      conditions.push('(job_name LIKE ? OR notes LIKE ? OR am_name LIKE ?)');
      values.push(`%${search}%`, `%${search}%`, `%${search}%`);
    }

    if (jobName) {
      conditions.push('job_name = ?');
      values.push(jobName);
    }

    if (amName) {
      conditions.push('am_name LIKE ?');
      values.push(`%${amName}%`);
    }

    if (dateFrom) {
      conditions.push('created_at >= ?');
      values.push(dateFrom);
    }

    if (dateTo) {
      conditions.push('created_at <= ?');
      values.push(dateTo);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    // Get total count
    const countQuery = `
      SELECT COUNT(*) as total
      FROM job_execution_logs
      ${whereClause}
    `;
    
    const [countResult] = await argosPool.execute(countQuery, values);
    const total = (countResult as any[])[0].total;

    // Get paginated data
    const dataQuery = `
      SELECT 
        id,
        job_name,
        notes,
        am_name,
        created_at,
        updated_at
      FROM job_execution_logs
      ${whereClause}
      ORDER BY created_at DESC
      LIMIT ? OFFSET ?
    `;
    
    const dataValues = [...values, limitNum, offset];
    const [dataResult] = await argosPool.execute(dataQuery, dataValues);

    const hasMore = offset + limitNum < total;

    res.json({
      success: true,
      data: dataResult,
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        hasMore
      }
    });

  } catch (error) {
    log.error('alerts', 'Error fetching job logs:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch job execution logs'
    });
  }
});

/**
 * PUT /api/alerts/job-logs/:id
 * Update a job execution log
 */
alertsRouter.put('/job-logs/:id', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { notes, am_name } = req.body;

    if (!id || isNaN(parseInt(id))) {
      return res.status(400).json({
        success: false,
        error: 'Valid job log ID is required'
      });
    }

    // Check if record exists
    const existsQuery = 'SELECT id FROM job_execution_logs WHERE id = ?';
    const [existsResult] = await argosPool.execute(existsQuery, [id]);
    
    if ((existsResult as any[]).length === 0) {
      return res.status(404).json({
        success: false,
        error: 'Job execution log not found'
      });
    }

    // Build update query dynamically
    const updates: string[] = [];
    const values: any[] = [];

    if (notes !== undefined) {
      updates.push('notes = ?');
      values.push(notes || null);
    }

    if (am_name !== undefined) {
      updates.push('am_name = ?');
      values.push(am_name || null);
    }

    if (updates.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'No valid fields to update'
      });
    }

    // Add updated_at
    updates.push('updated_at = CURRENT_TIMESTAMP');
    values.push(id);

    const updateQuery = `
      UPDATE job_execution_logs 
      SET ${updates.join(', ')}
      WHERE id = ?
    `;

    await argosPool.execute(updateQuery, values);

    // Get updated record
    const selectQuery = `
      SELECT id, job_name, notes, am_name, created_at, updated_at
      FROM job_execution_logs 
      WHERE id = ?
    `;
    const [result] = await argosPool.execute(selectQuery, [id]);

   return res.json({
      success: true,
      data: (result as any[])[0]
    });

  } catch (error) {
    log.error('alerts', 'Error updating job log:', error);
    return res.status(500).json({
      success: false,
      error: 'Failed to update job execution log'
    });
  }
});

/**
 * DELETE /api/alerts/job-logs/:id
 * Delete a job execution log
 */
alertsRouter.delete('/job-logs/:id', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;

    if (!id || isNaN(parseInt(id))) {
      return res.status(400).json({
        success: false,
        error: 'Valid job log ID is required'
      });
    }

    // Check if record exists
    const existsQuery = 'SELECT id FROM job_execution_logs WHERE id = ?';
    const [existsResult] = await argosPool.execute(existsQuery, [id]);
    
    if ((existsResult as any[]).length === 0) {
      return res.status(404).json({
        success: false,
        error: 'Job execution log not found'
      });
    }

    // Delete the record
    const deleteQuery = 'DELETE FROM job_execution_logs WHERE id = ?';
    await argosPool.execute(deleteQuery, [id]);

    return res.json({
      success: true,
      message: 'Job execution log deleted successfully'
    });


  } catch (error) {
    log.error('alerts', 'Error deleting job log:', error);
    return res.status(500).json({
      success: false,
      error: 'Failed to delete job execution log'
    });
  }
});

/**
 * GET /api/alerts/stats
 * Get statistics about job execution logs
 */
alertsRouter.get('/stats', async (req: Request, res: Response) => {
  try {
    // Get overall stats
    const statsQuery = `
      SELECT 
        COUNT(*) as total_executions,
        COUNT(CASE WHEN notes IS NOT NULL AND notes != '' THEN 1 END) as with_notes,
        COUNT(CASE WHEN am_name IS NOT NULL AND am_name != '' THEN 1 END) as with_am,
        COUNT(CASE WHEN DATE(created_at) = CURDATE() THEN 1 END) as today_count,
        COUNT(CASE WHEN DATE(created_at) = DATE_SUB(CURDATE(), INTERVAL 1 DAY) THEN 1 END) as yesterday_count,
        COUNT(CASE WHEN created_at >= DATE_SUB(CURDATE(), INTERVAL 7 DAY) THEN 1 END) as last_7_days
      FROM job_execution_logs
    `;

    const [statsResult] = await argosPool.execute(statsQuery);

    // Get job distribution
    const jobDistQuery = `
      SELECT 
        job_name,
        COUNT(*) as count
      FROM job_execution_logs
      GROUP BY job_name
      ORDER BY count DESC
    `;

    const [jobDistResult] = await argosPool.execute(jobDistQuery);

    res.json({
      success: true,
      data: {
        ...(statsResult as any[])[0],
        job_distribution: jobDistResult
      }
    });

  } catch (error) {
    log.error('alerts', 'Error fetching stats:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch statistics'
    });
  }
});

export { alertsRouter };
