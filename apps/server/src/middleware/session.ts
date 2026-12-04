// apps/server/src/middleware/session.ts
import { Request, Response, NextFunction } from 'express';
import { sessionService } from '../services/sessionService';
import { authService } from '../services/authService';
import { log } from '../utils/log';

declare module 'express-session' {
  interface SessionData {
    token?: string;
  }
}

export const sessionMiddleware = async (req: Request, res: Response, next: NextFunction) => {
  const token = req.session.token || req.cookies.session;

  if (!token) {
    return next();
  }

  try {
    const userId = await sessionService.validateSession(token);
    if (userId) {
      const user = await authService.getUserById(userId.toString());
      if (user) {
        req.user = user;
        req.session.token = token;
      }
    }
    next();
  } catch (error) {
    log.error('session', 'Session validation error:', error);
    next();
  }
};
