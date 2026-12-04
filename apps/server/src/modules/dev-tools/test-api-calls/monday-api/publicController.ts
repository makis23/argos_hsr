// apps/server/src/modules/dev-tools/monday-api/publicController.ts
import { Request, Response } from 'express';
import { mondayApiService } from './service';
import { log } from '../../../../utils/log';

const TARGET_BOARD_ID = '9555151520'; // SB Workflow board ID
const WIP_STATUSES = ['Production QA', 'Ready for Delivery', 'In Production', 'SB Implementation', 'Client Implementation', 'Live QA'];
const STALE_EXCLUDE_STATUSES = ['Client Accepted', 'Direction Has Changed', 'Performance Review'];

class MondayPublicController {
  
  async getFilteredTasks(req: Request, res: Response): Promise<void> {
    try {
      const { csm, category } = req.query;

      if (!csm || !category) {
        res.status(400).json({
          success: false,
          error: { message: 'Missing required parameters: csm and category' }
        });
        return;
      }

      // Fetch all tasks from Monday
      const result = await mondayApiService.getTasks(TARGET_BOARD_ID);

      if (!result.success || !result.data?.tasks) {
        res.status(500).json({
          success: false,
          error: { message: 'Failed to fetch tasks from Monday' }
        });
        return;
      }

      const allTasks = result.data.tasks;
      const csmName = String(csm).toLowerCase();

      // Filter by CSM
      const csmTasks = allTasks.filter((task: any) => {
        const matchProjectLead = task.project_lead && task.project_lead.toLowerCase().includes(csmName);
        const matchAssignee = task.assignees && task.assignees.some((a: string) => a.toLowerCase().includes(csmName));
        const matchCsm = task.csm && task.csm.toLowerCase().includes(csmName);
        return matchProjectLead || matchAssignee || matchCsm;
      });

      // Filter by category
      let filteredTasks: any[] = [];
      
      switch (category) {
        case 'over7wip':
          filteredTasks = csmTasks.filter((t: any) => 
            t.task_age !== null && t.task_age > 7 && WIP_STATUSES.includes(t.status)
          );
          break;
        
        case 'stale':
          filteredTasks = csmTasks.filter((t: any) => 
            t.task_age !== null && t.task_age > 7 && !STALE_EXCLUDE_STATUSES.includes(t.status)
          );
          break;
        
        case 'no_assignee':
          filteredTasks = csmTasks.filter((t: any) => 
            !t.assignees || t.assignees.length === 0 || t.assignees.length > 1
          );
          break;
        
        case 'no_hours':
          filteredTasks = csmTasks.filter((t: any) => 
            !t.estimated_hours || t.estimated_hours === '0'
          );
          break;
        
        case 'no_value':
          filteredTasks = csmTasks.filter((t: any) => 
            !t.value || t.value === '0'
          );
          break;
        
        case 'no_type':
          filteredTasks = csmTasks.filter((t: any) => !t.type);
          break;
        
        default:
          filteredTasks = [];
      }

      res.status(200).json({
        success: true,
        data: filteredTasks
      });

    } catch (error) {
      log.error('test-api-calls', 'Error in getFilteredTasks:', error);
      res.status(500).json({
        success: false,
        error: { message: error instanceof Error ? error.message : 'Internal server error' }
      });
    }
  }
}

export const mondayPublicController = new MondayPublicController();