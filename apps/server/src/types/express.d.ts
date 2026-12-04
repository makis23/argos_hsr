// apps/server/src/types/express.d.ts
import type { User, TimeCapabilities, BenefitsCapabilities } from '@argos/types';
import type { KeywordDataStream } from '@argos/types/src/seo';
import 'express-session';

// Define the SessionUser interface here as well to avoid circular references
interface SessionUser extends User {
  sessionToken?: string;
}

declare global {
  namespace Express {
    // Use SessionUser instead of directly extending User
    interface User extends SessionUser {}

    interface Request {
      /** Set by attachTimeCapabilities on every /api/time route. */
      timeCapabilities?: TimeCapabilities;
      /** Set by attachBenefitsCapabilities on every /api/benefits route. */
      benefitsCapabilities?: BenefitsCapabilities;
    }
  }
}

// Augment the express-session module
declare module 'express-session' {
  interface SessionData {
    keywordDataStream?: {
      [key: string]: KeywordDataStream;
    };

    /** The time module's own Google Calendar grant (design D1).
     *
     *  Lives here rather than in a table so no schema change is needed and
     *  `passport.ts` stays untouched. `express-mysql-session` persists session
     *  data as JSON, so this costs no column. It dies with the session, which
     *  is why the connection needs re-establishing roughly weekly.
     *
     *  `state` is the CSRF nonce, present only between connect and callback.
     *
     *  `accessToken` is optional rather than a required string because the
     *  connect step seeds this object with only `state` before the user has
     *  been to Google — it is absent for the entire span between the start of
     *  the OAuth round trip and its completion, and a status check must be
     *  able to tell that apart from a real, empty token. */
    timeCalendar?: {
      accessToken?: string;
      refreshToken?: string;
      expiryDate?: number;
      state?: string;
    };
  }
}