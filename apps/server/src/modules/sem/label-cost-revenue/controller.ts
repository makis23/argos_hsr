// apps/server/src/modules/sem/label-cost-revenue/controller.ts
import { Request, Response } from 'express';
import type { LabelCostRevenueRequest } from '@argos/types';
import { getLabelCostRevenue } from './service';
import { log } from '../../../utils/log';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const SCOPES: LabelCostRevenueRequest['clientScope'][] = ['ALL_ACTIVE', 'ALL'];

export const getData = async (req: Request, res: Response) => {
  const { clientScope, startDate, endDate } = req.body as Partial<LabelCostRevenueRequest>;
  if (!clientScope || !SCOPES.includes(clientScope) || !startDate || !endDate || !DATE.test(startDate) || !DATE.test(endDate)) {
    return res.status(400).json({ success: false, error: "clientScope ('ALL_ACTIVE' or 'ALL'), startDate and endDate (YYYY-MM-DD) are required" });
  }

  try {
    const data = await getLabelCostRevenue({ clientScope, startDate, endDate });
    return res.json({ success: true, data });
  } catch (error) {
    log.error('label-cost-revenue', 'Failed to build the report', { clientScope, startDate, endDate }, error);
    return res.status(500).json({ success: false, error: 'Failed to fetch label cost and revenue' });
  }
};
