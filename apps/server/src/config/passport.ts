// apps/server/src/config/passport.ts
import passport from 'passport';
import { Strategy as GoogleStrategy } from 'passport-google-oauth20';
import type { Profile, VerifyCallback } from 'passport-google-oauth20';
import { User } from '@argos/types';
import { authService } from '../services/authService';
import env, { getAllowedDomains } from './env';
import { OAuthError } from '../utils/errors';

interface SessionUser extends User {
  sessionToken?: string;
}

declare global {
  namespace Express {
    interface User extends SessionUser {}
  }
}

passport.serializeUser((user: SessionUser, done) => {
  done(null, user.id);
});

passport.deserializeUser(async (id: string, done) => {
  try {
    const user = await authService.getUserById(id);
    done(null, user);
  } catch (err) {
    // User not found (deleted or invalid session) - clear the session
    console.warn(`[Passport] User ${id} not found during deserialization, clearing session`);
    done(null, false);
  }
});

const googleStrategyOptions = {
  clientID: env.GOOGLE_OAUTH_CLIENT_ID,
  clientSecret: env.GOOGLE_OAUTH_CLIENT_SECRET,
  callbackURL: env.GOOGLE_OAUTH_CALLBACK_URL,
} as const;

passport.use(
  new GoogleStrategy(
    googleStrategyOptions,
    async (_accessToken: string, _refreshToken: string, profile: Profile, done: VerifyCallback) => {
      try {
        const email = profile.emails?.[0]?.value;
        
        // Get the domain part of the email
        const emailDomain = email?.split('@')[1];
        
        // Check if the domain is in our allowed list
        const allowedDomains = getAllowedDomains();

        console.log('Email check:', {
          email,
          emailDomain,
          allowedDomains,
          isAllowed: emailDomain && allowedDomains.includes(emailDomain)
        });

        if (!email || !emailDomain || !allowedDomains.includes(emailDomain)) {
          console.warn(`Unauthorized email domain attempt: ${email}`);
          return done(null, false, { message: 'domain' });
        }

        const user = await authService.findOrCreateUser({
          id: profile.id,
          emails: profile.emails || [],
          displayName: profile.displayName,
          photos: profile.photos,
        });

        const sessionToken = await authService.createSession(user.id);

        const authenticatedUser: SessionUser = {
          ...user,
          sessionToken,
        };

        return done(null, authenticatedUser);
      } catch (error) {
        console.error('Authentication error:', error);
        
        // Handle OAuthError specifically (includes whitelist rejection)
        if (error instanceof OAuthError) {
          return done(null, false, { message: 'whitelist' });
        }
        
        if (error instanceof Error) {
          return done(null, false, { message: 'error' });
        }
        return done(null, false, { message: 'error' });
      }
    },
  ),
);

export const sessionManager = {
  async revokeSession(sessionToken: string): Promise<void> {
    try {
      await authService.revokeSession(sessionToken);
    } catch (error) {
      console.error('Logout error:', error);
      throw error;
    }
  },
};

export default passport;