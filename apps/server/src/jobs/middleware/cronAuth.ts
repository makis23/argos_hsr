// apps/server/jobs/middleware/cronAuth.ts
import { Request, Response, NextFunction } from 'express';

export const authenticateCronRequest = (req: Request, res: Response, next: NextFunction) => {
  // Check if request is from App Engine Cron service
  const cronHeader = req.get('X-Appengine-Cron');
  
  // In production, verify the request comes from App Engine Cron
  if (process.env.NODE_ENV === 'production') {
    if (!cronHeader || cronHeader !== 'true') {
      res.status(401).json({ error: 'Unauthorized: Not a valid cron request' });
      return;
    }
  }
  
  next();
};
