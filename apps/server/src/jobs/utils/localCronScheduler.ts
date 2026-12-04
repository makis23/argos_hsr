// apps/server/src/jobs/utils/localCronScheduler.ts

import { Request, Response } from 'express';
import { demoCronHandler } from '../handlers/alert_template';
import { startLocalCheckScheduler } from '../../modules/checks/core/dispatcher';

const TEN_MINUTES_MS = 10 * 60 * 1000;
const ONE_MINUTE_MS = 60 * 1000;

// Mock request/response for internal calls
const createMockReqRes = () => {
  const req = {} as Request;
  const res = {
    status: (code: number) => ({
      json: (data: any) => {
        console.log(`[LocalCron] Response (${code}):`, JSON.stringify(data, null, 2));
        return data;
      }
    })
  } as Response;
  return { req, res };
};

export const initializeLocalCronScheduler = () => {
  if (process.env.NODE_ENV === 'production') {
    console.log('[LocalCron] Production environment detected - skipping local scheduler');
    return;
  }

  console.log('[LocalCron] Initializing local cron scheduler for development...');
  console.log('[LocalCron] Demo cron will run 1 minute after startup, then every 10 minutes');

  // First run after 1 minute
  setTimeout(() => {
    console.log('[LocalCron] Running initial demo cron job...');
    const { req, res } = createMockReqRes();
    demoCronHandler(req, res);

    // Then every 10 minutes
    setInterval(() => {
      console.log('[LocalCron] Running scheduled demo cron job...');
      const { req, res } = createMockReqRes();
      demoCronHandler(req, res);
    }, TEN_MINUTES_MS);

  }, ONE_MINUTE_MS);

  // Checks platform: runs checks in-process on their schedule (Slack stays on #test-channel at most).
  startLocalCheckScheduler();

  console.log('[LocalCron] Local cron scheduler initialized');
};
