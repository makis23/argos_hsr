// apps/server/src/routes/auth.ts
import express, { Router } from 'express';
import passport from '../config/passport';
import { sessionService } from '../services/sessionService';
import env, { getAllowedDomains } from '../config/env';
import { log } from '../utils/log';

const router: Router = express.Router();

router.get('/google', (req, res, next) => {
  log.info('auth', 'Google auth initiated');
  log.info('auth', 'Using callback URL:', env.GOOGLE_OAUTH_CALLBACK_URL);
  passport.authenticate('google', {
    scope: ['profile', 'email'],
  })(req, res, next);
});

router.get('/google/callback', (req, res, next) => {
  log.info('auth', 'Google callback received');
  passport.authenticate('google', (err: Error | null, user: Express.User | false, info: { message?: string } | undefined) => {
    // Handle authentication failure
    if (!user) {
      const errorType = info?.message || 'error';
      log.info('auth', 'Auth failed, redirecting with error:', errorType);
      return res.redirect(`${env.CORS_ORIGIN}/login?error=${errorType}`);
    }

    // Log in the user
    req.logIn(user, (loginErr) => {
      if (loginErr) {
        log.error('auth', 'Login error:', loginErr);
        return res.redirect(`${env.CORS_ORIGIN}/login?error=error`);
      }
      log.info('auth', 'Auth successful, redirecting to:', env.CORS_ORIGIN);
      return res.redirect(env.CORS_ORIGIN);
    });
  })(req, res, next);
});

router.get('/allowed-domains', (req, res) => {
  try {
    const domains = getAllowedDomains();
    res.json({ success: true, domains });
  } catch (error) {
    res.status(500).json({ success: false, error: 'Failed to get allowed domains' });
  }
});

router.get('/logout', async (req, res) => {
  try {
    if (req.user) {
      await sessionService.deleteUserSessions(parseInt(req.user.id));
      req.logout(() => {
        req.session.destroy(() => {
          res.clearCookie('argos.sid');
          res.redirect(`${env.CORS_ORIGIN}/login`);
        });
      });
    } else {
      res.redirect(`${env.CORS_ORIGIN}/login`);
    }
  } catch (error) {
    log.error('auth', 'Logout error:', error);
    res.redirect(`${env.CORS_ORIGIN}/login`);
  }
});

export const authRoutes = router;