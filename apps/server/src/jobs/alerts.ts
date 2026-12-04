import { Router } from 'express';
import { Request, Response } from 'express';
import { argosPool } from '../config/database';
import { RowDataPacket } from 'mysql2';
import { getJobs } from './utils/jobUtils';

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
      conditions.push('(j.job_name LIKE ? OR l.notes LIKE ? OR u.name LIKE ?)');
      values.push(`%${search}%`, `%${search}%`, `%${search}%`);
    }

    if (jobName) {
      conditions.push('j.job_name = ?');
      values.push(jobName);
    }

    if (amName) {
      if (amName == 'none') {
        conditions.push('u.name IS NULL');
      } else {
        conditions.push('u.name LIKE ?');
        values.push(`%${amName}%`);
      }
    }

    if (dateFrom) {
      conditions.push('l.created_at >= ?');
      values.push(dateFrom);
    }

    if (dateTo) {
      conditions.push('l.created_at <= ?');
      values.push(dateTo);
    }

    // const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const whereClause =
      conditions.length > 0
        ? `WHERE ${conditions.join(' AND ')} AND j.job_name IS NOT NULL`
        : `WHERE j.job_name IS NOT NULL`;

    // Get total count
    const countQuery = `
      SELECT COUNT(*) as total
      FROM job_execution_logs l
      LEFT JOIN jobs j ON l.job_id = j.id
      LEFT JOIN user u ON l.am_id = u.id
      ${whereClause}
    `;
    const [countResult] = await argosPool.execute(countQuery, values);
    const total = (countResult as any[])[0].total;

    // Get paginated data
    const dataQuery = `
      SELECT 
        l.id,
        l.job_id,
        j.job_name,
        l.notes,
        u.name as am_name,
        u.id as am_id,
        l.created_at,
        l.updated_at
      FROM job_execution_logs l
      LEFT JOIN jobs j ON l.job_id = j.id
      LEFT JOIN user u ON l.am_id = u.id
      ${whereClause}
      ORDER BY l.created_at DESC
      LIMIT ? OFFSET ?
    `;
    const dataValues = [...values, limitNum, offset];
    const [dataResult] = await argosPool.execute(dataQuery, dataValues);

    const hasMore = offset + limitNum < total;

        const statsQuery = `
          select 
          count(*) as total,
          count(case when date(created_at) = curdate() then 1 end) as today,
          count(case when created_at >= date_sub(curdate(), interval 7 day) then 1 end) as last7Days,
          count(am_id) as amAssigned,
          count(notes) as documented
          from job_execution_logs;
        `;
        const [statsResult] = await argosPool.execute(statsQuery, values);
        const today = (statsResult as any[])[0].today || 0;
        const total_stats = (statsResult as any[])[0].total || 0;
        const last7Days = (statsResult as any[])[0].last7Days || 0;
        const amAssigned = (statsResult as any[])[0].amAssigned || 0;
        const documented = (statsResult as any[])[0].documented || 0;

        res.json({
          success: true,
          data: dataResult,
          pagination: {
            page: pageNum,
            limit: limitNum,
            total,
            hasMore
          },
          stats:{
            total: total_stats,
            today,
            last7Days,
            amAssigned,
            documented
          }
        });
  } catch (error) {
    console.error('Error fetching job logs:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch job execution logs',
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
    const { notes, am_id } = req.body;

    if (!id || isNaN(parseInt(id))) {
      return res.status(400).json({
        success: false,
        error: 'Valid job log ID is required',
      });
    }

    // Check if record exists
    const existsQuery = 'SELECT id FROM job_execution_logs WHERE id = ?';
    const [existsResult] = await argosPool.execute(existsQuery, [id]);

    if ((existsResult as any[]).length === 0) {
      return res.status(404).json({
        success: false,
        error: 'Job execution log not found',
      });
    }

    // If am_id is provided, validate that the user exists
    if (am_id !== undefined && am_id !== null) {
      const userExistsQuery = 'SELECT id FROM user WHERE id = ?';
      const [userResult] = await argosPool.execute(userExistsQuery, [am_id]);

      if ((userResult as any[]).length === 0) {
        return res.status(400).json({
          success: false,
          error: 'Invalid user ID provided',
        });
      }
    }

    // Build update query dynamically
    const updates: string[] = [];
    const values: any[] = [];

    if (notes !== undefined) {
      updates.push('notes = ?');
      values.push(notes || null);
    }

    if (am_id !== undefined) {
      updates.push('am_id = ?');
      values.push(am_id || null);
    }

    if (updates.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'No valid fields to update',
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

    // Get updated record with user data
    const selectQuery = `
      SELECT 
        jel.id, 
        jel.notes, 
        jel.am_id,
        j.job_name,
        u.name as am_name,
        u.email as am_email,
        jel.created_at, 
        jel.updated_at
      FROM job_execution_logs jel
      LEFT JOIN jobs j ON jel.job_id = j.id
      LEFT JOIN user u ON jel.am_id = u.id
      WHERE jel.id = ?
    `;
    const [result] = await argosPool.execute(selectQuery, [id]);

    return res.json({
      success: true,
      data: (result as any[])[0],
    });
  } catch (error) {
    console.error('Error updating job log:', error);
    return res.status(500).json({
      success: false,
      error: 'Failed to update job execution log',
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
        error: 'Valid job log ID is required',
      });
    }

    // Check if record exists
    const existsQuery = 'SELECT id FROM job_execution_logs WHERE id = ?';
    const [existsResult] = await argosPool.execute(existsQuery, [id]);

    if ((existsResult as any[]).length === 0) {
      return res.status(404).json({
        success: false,
        error: 'Job execution log not found',
      });
    }

    // Delete the record
    const deleteQuery = 'DELETE FROM job_execution_logs WHERE id = ?';
    await argosPool.execute(deleteQuery, [id]);

    return res.json({
      success: true,
      message: 'Job execution log deleted successfully',
    });
  } catch (error) {
    console.error('Error deleting job log:', error);
    return res.status(500).json({
      success: false,
      error: 'Failed to delete job execution log',
    });
  }
});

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
        j.job_name,
        COUNT(*) as count
      FROM job_execution_logs l
      LEFT JOIN jobs j ON l.job_id = j.id
      GROUP BY l.job_id, j.job_name
      ORDER BY count DESC
    `;
    const [jobDistResult] = await argosPool.execute(jobDistQuery);

    res.json({
      success: true,
      data: {
        ...(statsResult as any[])[0],
        job_distribution: jobDistResult,
      },
    });
  } catch (error) {
    console.error('Error fetching stats:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch statistics',
    });
  }
});

/**
 * GET /api/alerts/users
 * Get list of users for AM assignment
 */
alertsRouter.get('/users', async (req: Request, res: Response) => {
  try {
    const usersQuery = `
      SELECT 
        id,
        name,
        email
      FROM user
      ORDER BY name ASC
    `;

    const [usersResult] = await argosPool.execute(usersQuery);

    res.json({
      success: true,
      data: usersResult,
    });
  } catch (error) {
    console.error('Error fetching users:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch users',
    });
  }
});

alertsRouter.get('/jobs', async (req: Request, res: Response) => {
  try {
    const rows = await getJobs();
    res.json({ success: true, data: rows });
  } catch (error) {
    console.error('Error fetching jobs:', error);
    res.status(500).json({ success: false, error: 'Failed to fetch jobs' });
  }
});

alertsRouter.get('/job/:id', async (req: Request, res: Response) => {
  const { id } = req.params;
  const status = Number(req.query.status);

  if (![0, 1].includes(status)) {
    return res.status(400).json({ success: false, error: 'Status must be 0 or 1' });
  }

  try {
    const [result] = await argosPool.execute('UPDATE jobs SET status = ? WHERE id = ?', [
      status,
      id,
    ] as any[]);
    if ((result as any).affectedRows === 0) {
      return res.status(404).json({ success: false, error: 'Job not found' });
    }
    return res.json({ success: true, message: 'Job status updated', status });
  } catch (error) {
    console.error('Error updating job status:', error);
    return res.status(500).json({ success: false, error: 'Failed to update job status' });
  }
  return;
});

/**
 * PUT /api/alerts/jobs/budget-checker
 * Update startDate and endDate for job with id
 * Body: { id: <job_id>, startDate: string, endDate: string }
 */
alertsRouter.put('/jobs/date-range', async (req: Request, res: Response) => {
  const { id, days, comparison } = req.body;
  if (![6, 7, 8].includes(Number(id))) {
    return res.status(400).json({ success: false, error: 'invalid request' });
  }
  if (id === 8) {
    if (!days || !comparison) {
      return res.status(400).json({ success: false, error: 'All fields are required' });
    }
    try {
      const [result] = await argosPool.execute(
        'UPDATE jobs SET roll_back_days = ?, comparision = ? WHERE id = ?',
        [days, comparison, id],
      );
      if ((result as any).affectedRows === 0) {
        return res.status(404).json({ success: false, error: 'Failed to update date' });
      }
      return res.json({ success: true, message: 'Dates updated', id, days, comparison });
    } catch (error) {
      console.error('Error updating budget-checker dates:', error);
      return res.status(500).json({ success: false, error: 'Failed to update budget-checker dates' });
    }
  }
  else {
    if (!days) {
      return res.status(400).json({ success: false, error: 'All days are required' });
    }
    try {
      const [result] = await argosPool.execute(
        'UPDATE jobs SET roll_back_days = ? WHERE id = ?',
        [days, id],
      );
      if ((result as any).affectedRows === 0) {
        return res.status(404).json({ success: false, error: 'Failed to update date' });
      }
      return res.json({ success: true, message: 'Dates updated', id, days });
    } catch (error) {
      console.error('Error updating budget-checker dates:', error);
      return res.status(500).json({ success: false, error: 'Failed to update dates' });
    }
  }
});

export { alertsRouter };
