// apps/server/src/services/authService.ts
import { User, GoogleProfile } from '@argos/types';
import { argosPool } from '../config/database';
import env, { getAllowedDomains } from '../config/env';
import { createHash } from 'crypto';
import { OAuthError } from '../utils/errors';
import { sessionService } from './sessionService';
import { getPermissionsForDomain } from '../config/domainPermissions';
import { diffPermissions } from '../modules/admin/modulePermissions/permissionDiff';
import {
  readPriorPermissions,
  recordPermissionChanges,
} from '../modules/admin/modulePermissions/changeLog';

// Public domains that require individual email whitelisting
const PUBLIC_DOMAINS = ['gmail.com', 'outlook.com', 'hotmail.com', 'yahoo.com'];

export class AuthService {
  private generateSessionToken(userId: string): string {
    const timestamp = new Date().getTime();
    return createHash('sha256')
      .update(`${userId}-${timestamp}-${env.SESSION_SECRET}`)
      .digest('hex');
  }

  /**
   * Checks if a specific email is whitelisted in the database
   */
  private async isEmailWhitelisted(email: string): Promise<boolean> {
    const [rows] = await argosPool.query(
      'SELECT id FROM whitelisted_emails WHERE email = ?',
      [email.toLowerCase()]
    );
    return (rows as any[]).length > 0;
  }

  /**
   * Validates if the user is allowed to access the system
   * - Corporate domains: allowed if domain is in ALLOWED_EMAIL_DOMAINS
   * - Public domains (gmail, etc.): allowed only if email is in whitelisted_emails table
   */
  private async validateEmailAccess(email: string, domain: string): Promise<void> {
    const allowedDomains = getAllowedDomains();

    // Check if domain is in allowed list
    if (!allowedDomains.includes(domain)) {
      throw new OAuthError(`Only ${allowedDomains.join(', ')} email addresses are allowed`);
    }

    // For public domains, require individual email whitelisting
    if (PUBLIC_DOMAINS.includes(domain)) {
      const isWhitelisted = await this.isEmailWhitelisted(email);
      if (!isWhitelisted) {
        throw new OAuthError('Your email address has not been authorized. Please contact an administrator.');
      }
    }
  }

  /**
   * Assigns default permissions to a new user based on their email domain
   */
  private async assignDefaultPermissions(userId: number, emailDomain: string, connection: any): Promise<void> {
    const permissions = getPermissionsForDomain(emailDomain);

    if (permissions.length === 0) {
      console.log(`[Auth] No default permissions configured for domain: ${emailDomain}`);
      return;
    }

    console.log(`[Auth] Assigning ${permissions.length} default permissions for domain: ${emailDomain}`);

    const applied: { userId: number; moduleId: number; access: boolean; admin: boolean }[] = [];

    // Read prior state inside the transaction, BEFORE the inserts below. MySQL
    // shows a transaction its own uncommitted writes, so reading after the
    // loop would return the rows just written and every delta would diff to
    // nothing. Same ordering as PermissionService.updatePermissions.
    const prior = await readPriorPermissions(connection, [userId]);

    for (const perm of permissions) {
      // Resolve module slug to ID
      const [modules] = await connection.query(
        'SELECT id FROM module WHERE slug = ?',
        [perm.moduleSlug]
      );

      if (!(modules as any[]).length) {
        console.warn(`[Auth] Module with slug '${perm.moduleSlug}' not found, skipping permission`);
        continue;
      }

      const moduleId = (modules as any[])[0].id;

      await connection.query(
        `INSERT INTO module_user_rel (user_id, module_id, permission_access, permission_admin)
         VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           permission_access = VALUES(permission_access),
           permission_admin = VALUES(permission_admin)`,
        [userId, moduleId, perm.access ? 1 : 0, perm.admin ? 1 : 0]
      );

      applied.push({
        userId,
        moduleId,
        access: perm.access,
        admin: perm.admin,
      });
    }

    // changedBy is null: no human granted these, the domain rule did.
    const deltas = diffPermissions(prior, applied);
    await recordPermissionChanges(connection, deltas, null, 'signup_default');

    console.log(`[Auth] Default permissions assigned successfully for user ${userId}`);
  }

  async findOrCreateUser(profile: GoogleProfile): Promise<User> {
    if (!profile.emails?.[0]?.value) {
      throw new OAuthError('No email provided from Google profile');
    }

    const email = profile.emails[0].value;
    const domain = email.split('@')[1] || '';

    if (!domain) {
      throw new OAuthError('Invalid email format');
    }

    // Validate email access (handles both corporate and public domains)
    await this.validateEmailAccess(email, domain);

    const connection = await argosPool.getConnection();

    try {
      await connection.beginTransaction();

      // Check if user exists
      const [existingUsers] = await connection.query(
        'SELECT * FROM user WHERE google_id = ? OR email = ?',
        [profile.id, email],
      );

      if ((existingUsers as any[]).length) {
        const user = (existingUsers as any[])[0];

        // Update existing user's profile data
        await connection.query(
          `UPDATE user 
           SET name = ?, 
               profile_picture = ?,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = ?`,
          [profile.displayName, profile.photos?.[0]?.value?.replace('=s96-c', '=s400-c'), user.id],
        );

        await connection.commit();

        return {
          id: user.id.toString(),
          email: user.email,
          name: profile.displayName,
          googleId: profile.id,
          profilePicture: profile.photos?.[0]?.value?.replace('=s96-c', '=s400-c'),
        };
      }

      // Create new user
      const [result] = await connection.query(
        `INSERT INTO user (
          google_id, 
          email, 
          name, 
          profile_picture
        ) VALUES (?, ?, ?, ?)`,
        [
          profile.id,
          email,
          profile.displayName,
          profile.photos?.[0]?.value?.replace('=s96-c', '=s400-c')
        ],
      );

      const userId = (result as any).insertId;

      // Assign default permissions based on email domain
      await this.assignDefaultPermissions(userId, domain, connection);

      await connection.commit();

      return {
        id: userId.toString(),
        email,
        name: profile.displayName,
        googleId: profile.id,
        profilePicture: profile.photos?.[0]?.value?.replace('=s96-c', '=s400-c'),
      };
    } catch (error) {
      await connection.rollback();
      console.error('Error in findOrCreateUser:', error);
      throw error;
    } finally {
      connection.release();
    }
  }

 
  async getUserById(id: string): Promise<User> {
    try {
      const [users] = await argosPool.query(
        'SELECT id, email, name, google_id, profile_picture FROM user WHERE id = ?', 
        [id]
      );

      const user = (users as any[])[0];
      if (!user) {
        throw new Error('User not found');
      }

      return {
        id: user.id.toString(),
        email: user.email,
        name: user.name,
        googleId: user.google_id,
        profilePicture: user.profile_picture,
      };
    } catch (error) {
      console.error('Error in getUserById:', error);
      throw error;
    }
  }

  async createSession(userId: string): Promise<string> {
    const sessionToken = this.generateSessionToken(userId);
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + 7); // 7 days from now

    await argosPool.query(
      'INSERT INTO session (user_id, session_token, expires_at) VALUES (?, ?, ?)', 
      [userId, sessionToken, expiresAt]
    );

    return sessionToken;
  }

  async login(user: User): Promise<string> {
    const token = await sessionService.createSession(parseInt(user.id));
    return token;
  }

  async logout(token: string): Promise<void> {
    await sessionService.deleteSession(token);
  }

  async validateSession(token: string): Promise<User | null> {
    const userId = await sessionService.validateSession(token);
    if (!userId) return null;
    return this.getUserById(userId.toString());
  }

  async revokeSession(sessionToken: string): Promise<void> {
    await argosPool.query('DELETE FROM session WHERE session_token = ?', [sessionToken]);
  }
}

export const authService = new AuthService();