// apps/client/src/components/app/ProtectedModule.tsx
import React, { useEffect } from 'react';
import { Navigate } from 'react-router-dom';
import { usePermissions } from '@/hooks/usePermissions';
import { useModuleRegistry } from '@/contexts/ModuleRegistryContext';
import Loading from '@/components/ui/Loading';
import useActivityTracking from '@/hooks/useActivityTracking';

interface ProtectedModuleProps {
  moduleSlug: string;
  children: React.ReactNode;
  /**
   * The slug this page's usage is recorded against. Supplied by the router
   * from the feature's registered path.
   *
   * When it is missing, nothing is tracked. The previous behaviour was to fall
   * back to the last segment of the live URL, which quietly filed activity
   * against whatever that happened to be — a route parameter, or a slug
   * matching no feature at all.
   */
  featureSlug?: string;
  /**
   * Does reaching this route require the module's admin permission?
   *
   * Hiding a feature from the navigation is not the same as protecting it: the
   * route stays in the router either way, so a bookmark, a shared link or a
   * typed URL would still land on the page. Without this, the only thing such
   * a visitor sees is the access notice the navigation change exists to spare
   * them.
   *
   * Not a security boundary — every route behind it enforces its own
   * capability server-side, and this runs in the browser. It decides what a
   * person is shown, not what they are allowed to do.
   */
  requiresAdmin?: boolean;
}

export const ProtectedModule: React.FC<ProtectedModuleProps> = ({
  moduleSlug,
  children,
  featureSlug,
  requiresAdmin
}) => {
  const { hasAccess, hasAdmin, loading: permissionsLoading } = usePermissions();
  const { getModuleBySlug, isLoading: moduleLoading } = useModuleRegistry();
  // Record usage against the registered slug only. Guessing from the URL is
  // what made the old activity data untrustworthy.
  useActivityTracking(featureSlug ?? '');

  // Get module ID
  const module = getModuleBySlug(moduleSlug);

  if (permissionsLoading || moduleLoading) {
    return <Loading />;
  }

  if (!module) {
    return <Navigate to="/" replace />;
  }

  const hasPermission = hasAccess(module.id);

  if (!hasPermission) {
    return <Navigate to="/" replace />;
  }

  // Same destination as the access redirect above, deliberately. A member who
  // follows a stale link to an admin screen is not in an error state — they
  // are simply somewhere that was never theirs — and sending them home says
  // that more plainly than a page explaining what they cannot do.
  if (requiresAdmin === true && !hasAdmin(module.id)) {
    return <Navigate to="/" replace />;
  }

  return <>{children}</>;
};

export default ProtectedModule;