// apps/server/src/config/domainPermissions.ts

/**
 * Domain-based permission configuration
 * Maps email domains to default module permissions for new users
 * Uses module slugs (not IDs) for portability across environments
 */

  
  /**
   * Define permission rules for each domain
   * When a new user signs up, they will be assigned permissions based on their email domain
   */
  import type { DomainPermissionRule } from '@argos/types';

export const domainPermissionRules: DomainPermissionRule[] = [
    {
      // StatBid employees.
      //
      // `admin` is granted at access level only, deliberately. Admin rights on
      // the admin module unlock the Permission Manager, Account Status, and
      // Module Manager create/update/delete — the ability to change everyone
      // else's permissions should be granted explicitly, not handed to every
      // new signup. Promote individuals in the Permission Manager as needed.
      domain: 'statbid.com',
      permissions: [
        { moduleSlug: 'admin', access: true, admin: false },
        { moduleSlug: 'reports', access: true, admin: true },
      ],
    },
    {
      // Windsor Plywood users get reports access only
      domain: ['windsorplywood.ca', 'windsorplywood.com'],
      permissions: [
        { moduleSlug: 'reports', access: true, admin: false },
      ],
    },

    {
        // Individually whitelisted external collaborators on public-domain
        // addresses. Reaching this rule already requires a row in
        // whitelisted_emails; see authService.validateEmailAccess.
        domain: ['gmail.com'],
        permissions: [
          { moduleSlug: 'reports', access: true, admin: false },
        ],
      },


    // Add more domain rules here as needed
    // Example for future client:
    // {
    //   domain: 'dungarees.com',
    //   permissions: [
    //     { moduleSlug: 'reports', access: true, admin: false },
    //   ],
    // },
  ];
  
  /**
   * Get permissions for a given email domain
   * @param emailDomain The domain part of the user's email (e.g., 'statbid.com')
   * @returns Array of permission objects or empty array if no rules match
   */
  export function getPermissionsForDomain(emailDomain: string): DomainPermissionRule['permissions'] {
    const rule = domainPermissionRules.find((r) => {
      if (Array.isArray(r.domain)) {
        return r.domain.includes(emailDomain);
      }
      return r.domain === emailDomain;
    });
  
    return rule?.permissions || [];
  }